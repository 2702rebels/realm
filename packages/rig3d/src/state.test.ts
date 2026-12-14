import { describe, expect, it } from "vitest";

import { createRigState } from "./state";
import { makeDoc } from "./test/docs";
import { exampleDoc } from "./test/support";

import type { RobotJoints } from "./format";

/** arm_pivot (revolute, -0.5 to 2 rad, source in degrees), slide (prismatic), spin (continuous), lift (elevator). */
function doc(): RobotJoints {
  const d = makeDoc();
  d.joints.arm_pivot!.limit_min = -0.5;
  d.joints.arm_pivot!.limit_max = 2;
  d.joints.arm_pivot!.source = { key: "/arm/angle", units: "deg" };
  d.joints.slide!.source = { key: "/shared", units: "in" };
  d.links.roller = { joint: "spin", node: "roller", parent: "base" };
  d.joints.spin = {
    axis: [1, 0, 0],
    child: "roller",
    limit_max: 600,
    limit_min: 0,
    parent: "base",
    type: "continuous",
  };
  d.links.stage1 = { joint: "stage1", node: "stage1", parent: "base" };
  d.links.stage2 = { joint: "stage2", node: "stage2", parent: "stage1" };
  d.joints.stage1 = {
    axis: [0, 0, 1],
    child: "stage1",
    limit_max: 0.5,
    limit_min: 0,
    parent: "base",
    type: "prismatic",
  };
  d.joints.stage2 = {
    axis: [0, 0, 1],
    child: "stage2",
    limit_max: 0.4,
    limit_min: 0,
    parent: "stage1",
    type: "prismatic",
  };
  d.elevators = {
    lift: {
      display_name: "Lift",
      source: { invert: true, key: "/shared", units: "in" },
      stages: ["stage1", "stage2"],
      type: "continuous",
    },
  };
  return d;
}

describe("createRigState: controls", () => {
  it("has a control per plain joint and per elevator, not the fixed joint or the stages", () => {
    const s = createRigState(doc());
    expect(s.controls.map((c) => [c.kind, c.name, c.unit, c.min, c.max])).toEqual([
      ["joint", "arm_pivot", "rad", -0.5, 2],
      ["joint", "slide", "m", null, null],
      ["joint", "spin", "rad/s", 0, 600],
      ["elevator", "lift", "m", 0, 0.9],
    ]);
    expect(s.control("lift")!.displayName).toBe("Lift");
    expect(s.control("bracket_mount")).toBeUndefined();
    expect(s.control("stage1")).toBeUndefined();
    expect(s.notes).toEqual([]);
  });

  it("throws for a file that cannot be posed, with docProblems' messages", () => {
    expect(() => createRigState({ ...doc(), version: 2 } as unknown as RobotJoints)).toThrow(/version 2/);
    const bad = doc();
    bad.elevators!.lift!.stages = ["stage1", "ghost"];
    expect(() => createRigState(bad)).toThrow(/stage "ghost" is not in joints/);
  });

  it("notes sections it does not know, and ignores them", () => {
    const d = { ...doc(), linkages: { four_bar: {} } } as unknown as RobotJoints;
    const s = createRigState(d);
    expect(s.notes).toEqual(['rig file section "linkages" is not known to this version of rig3d: it is ignored']);
    expect(createRigState({ ...doc(), groups: {} } as unknown as RobotJoints).notes).toEqual([]);
  });

  it("accepts the example file", () => {
    const s = createRigState(exampleDoc() as RobotJoints);
    expect(s.controls.some((c) => c.kind === "elevator")).toBe(true);
  });
});

describe("createRigState: setting values", () => {
  it("sets joints and elevators by name; the stages take the elevator's share", () => {
    const s = createRigState(doc());
    expect(s.set("arm_pivot", 1)).toBe(true);
    expect(s.set("lift", 0.6)).toBe(true);
    expect(s.update(0.02)).toBe(true);
    expect(s.values()).toMatchObject({ arm_pivot: 1, bracket_mount: 0, slide: 0 });
    expect(s.values().stage1).toBeCloseTo(0.2, 12);
    expect(s.values().stage2).toBeCloseTo(0.4, 12);
    expect(s.target("lift")).toBe(0.6);
    expect(s.target("slide")).toBe(0);
    expect(s.target("nope")).toBeUndefined();
  });

  it("refuses names that are no control and values that are not finite, and changes nothing", () => {
    const s = createRigState(doc());
    s.update(0);
    for (const [name, value] of [
      ["nope", 1],
      ["bracket_mount", 1],
      ["stage1", 1],
      ["arm_pivot", Number.NaN],
      ["arm_pivot", Infinity],
    ] as const) {
      expect(s.set(name, value), name).toBe(false);
    }
    expect(s.update(0.02)).toBe(false);
  });

  it("does not clamp a plain joint to its limits", () => {
    const s = createRigState(doc());
    s.set("arm_pivot", 7);
    s.update(0);
    expect(s.values().arm_pivot).toBe(7);
  });

  it("throws for a file where an elevator has the name of a joint: set() needs one control per name", () => {
    const d = doc();
    d.elevators!.arm_pivot = d.elevators!.lift!;
    delete d.elevators!.lift;
    expect(() => createRigState(d)).toThrow(/elevator "arm_pivot" has the name of a joint/);
  });

  it("maps raw robot values through each source, to every control with that key", () => {
    const s = createRigState(doc());
    expect(s.sources().map((b) => [b.key, b.control.kind, b.control.name])).toEqual([
      ["/arm/angle", "joint", "arm_pivot"],
      ["/shared", "joint", "slide"],
      ["/shared", "elevator", "lift"],
    ]);
    expect(s.setSource("/arm/angle", 90)).toBe(1);
    expect(s.setSource("/shared", -10)).toBe(2);
    expect(s.setSource("/nobody", 1)).toBe(0);
    expect(s.setSource("/arm/angle", Number.NaN)).toBe(0);
    s.update(0);
    expect(s.values().arm_pivot).toBeCloseTo(Math.PI / 2, 12);
    expect(s.values().slide).toBeCloseTo(-0.254, 12);
    expect(s.target("lift")).toBeCloseTo(0.254, 12); // inverted
  });
});

describe("createRigState: update", () => {
  it("reports a change only when a joint's value changed", () => {
    const s = createRigState(doc());
    expect(s.update(0)).toBe(true); // the first update always counts
    expect(s.update(0.02)).toBe(false);
    s.set("slide", 0.1);
    expect(s.update(0.02)).toBe(true);
    expect(s.update(0.02)).toBe(false);
    s.set("slide", 0.1);
    expect(s.update(0.02)).toBe(false); // the same value again
  });

  it("turns a continuous joint by its speed, within one turn, and keeps turning while the speed is set", () => {
    const s = createRigState(doc());
    s.set("spin", Math.PI); // rad/s
    s.update(0.5);
    expect(s.values().spin).toBeCloseTo(Math.PI / 2, 12);
    expect(s.update(0.5)).toBe(true);
    expect(s.values().spin).toBeCloseTo(Math.PI, 12);
    s.update(1.5);
    expect(s.values().spin).toBeCloseTo(Math.PI / 2, 12); // 2.5 π wraps to π / 2
    s.set("spin", 0);
    expect(s.update(1)).toBe(false); // stopped where it was
    expect(s.values().spin).toBeCloseTo(Math.PI / 2, 12);
  });

  it("smooths toward a new target with the time constant, and snaps once within 1 µm", () => {
    const s = createRigState(doc(), { smoothing: 0.1 });
    s.update(0);
    s.set("slide", 1);
    s.update(0.1);
    expect(s.values().slide).toBeCloseTo(1 - Math.exp(-1), 12);
    s.update(0.2);
    expect(s.values().slide).toBeCloseTo(1 - Math.exp(-3), 12);
    let n = 0;
    while (s.update(0.1) && n < 1000) n++;
    expect(s.values().slide).toBe(1);
    expect(n).toBeLessThan(20);
    // a zero or bad dt does not move a smoothed value
    s.set("slide", 0);
    expect(s.update(0)).toBe(false);
    expect(s.update(Number.NaN)).toBe(false);
  });

  it("smooths a swerve module's steering the short way round, and every other joint the plain way", () => {
    const d = doc();
    d.joints.arm_pivot!.kind = "swerve_module";
    d.joints.arm_pivot!.corner = "fl";
    d.joints.arm_pivot!.limit_min = null;
    d.joints.arm_pivot!.limit_max = null;
    d.links.turret = { joint: "turret", node: "turret", parent: "base" };
    d.joints.turret = { axis: [0, 0, 1], child: "turret", parent: "base", type: "revolute" };
    const s = createRigState(d, { smoothing: 0.1 });
    const deg = (v: number) => (v * Math.PI) / 180;
    s.set("arm_pivot", deg(179));
    s.set("turret", deg(179));
    s.update(10); // settled
    s.set("arm_pivot", deg(-179));
    s.set("turret", deg(-179));
    s.update(0.1);
    // the module moved 63% of the 2 degrees across the seam; the turret 63% of the 358 degrees back through 0
    expect(s.values().arm_pivot).toBeCloseTo(deg(179 + 2 * (1 - Math.exp(-1))), 9);
    expect(s.values().turret).toBeCloseTo(deg(179 - 358 * (1 - Math.exp(-1))), 9);
    let n = 0;
    while (s.update(0.1) && n < 1000) n++;
    expect(s.values().arm_pivot).toBe(deg(-179)); // settles on the target itself, not 2π away from it
    expect(s.values().turret).toBe(deg(-179));
  });

  it("without smoothing, a swerve module goes straight to its new angle", () => {
    const d = doc();
    d.joints.arm_pivot!.kind = "swerve_module";
    d.joints.arm_pivot!.corner = "fl";
    const s = createRigState(d);
    s.set("arm_pivot", 3);
    s.update(0.02);
    s.set("arm_pivot", -3);
    s.update(0.02);
    expect(s.values().arm_pivot).toBe(-3);
  });

  it("smooths an elevator's value, and a continuous joint's speed", () => {
    const s = createRigState(doc(), { smoothing: 0.1 });
    s.set("lift", 0.3);
    s.set("spin", 10);
    s.update(0.1);
    expect(s.values().stage2).toBeCloseTo(0.3 * (1 - Math.exp(-1)), 12);
    expect(s.values().spin).toBeCloseTo(10 * (1 - Math.exp(-1)) * 0.1, 12);
  });

  it("reset puts every target and angle back to 0", () => {
    const s = createRigState(doc());
    s.set("arm_pivot", 1);
    s.set("spin", 3);
    s.set("lift", 0.5);
    s.update(0.1);
    s.reset();
    expect(s.update(0)).toBe(true);
    expect(Object.values(s.values()).every((v) => v === 0)).toBe(true);
  });
});
