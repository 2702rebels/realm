import { describe, expect, it } from "vitest";

import {
  docProblems,
  distributeElevator,
  elevatorRange,
  resolveJointValues,
  spinAngle,
  stageLimits,
  type ElevatorType,
  type RobotJoints,
  type StageLimit,
} from "./format";
import { elevatorDoc, makeDoc as makeArmDoc } from "./test/docs";
import elevatorVectors from "./test/fixtures/vectors/elevator.json";
import resolveVectors from "./test/fixtures/vectors/resolve.json";
import { exampleDoc as readExampleDoc } from "./test/support";

// cad-export's samples/robot.rig.example.json
const exampleDoc = readExampleDoc();

const close = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe("spinAngle", () => {
  it("moves the angle by speed * dt and keeps it within one turn", () => {
    close(spinAngle(0, Math.PI, 0.5), Math.PI / 2, 1e-12);
    close(spinAngle(1, ((2 * Math.PI) / 60) * 600, 0.1), (1 + 2 * Math.PI) % (2 * Math.PI), 1e-9); // 600 rpm: one turn in 0.1 s
    close(spinAngle(6, 1, 1), 7 - 2 * Math.PI, 1e-12);
    close(spinAngle(0.5, -1, 1), 2 * Math.PI - 0.5, 1e-12); // backwards wraps to the top of the turn
    expect(spinAngle(0, 0, 1)).toBe(0);
  });

  it("leaves the angle as it is for a step that is not a finite number", () => {
    expect(spinAngle(1, Number.NaN, 0.1)).toBe(1);
    expect(spinAngle(1, Infinity, 0.1)).toBe(1);
  });
});

describe("distributeElevator and elevatorRange (shared vectors)", () => {
  it("has cases of both types", () => {
    const types = new Set(elevatorVectors.cases.map((c) => c.type));
    expect([...types].sort()).toEqual(["cascade", "continuous"]);
    expect(elevatorVectors.cases.length).toBeGreaterThanOrEqual(30);
  });

  for (const c of elevatorVectors.cases) {
    const limits = c.limits as unknown as Array<StageLimit>;
    const type = c.type as ElevatorType;
    it(c.name, () => {
      const got = distributeElevator(type, c.value, limits);
      expect(got.length).toBe(c.expected.length);
      got.forEach((v, i) => close(v, c.expected[i]!, elevatorVectors.tolerance));
      const range = elevatorRange(type, limits);
      expect(range.map((v) => v === null)).toEqual(c.range.map((v) => v === null));
      range.forEach((v, i) => {
        if (v !== null) close(v, c.range[i]!, elevatorVectors.tolerance);
      });
    });
  }
});

describe("resolveJointValues (shared vectors)", () => {
  const doc = exampleDoc as unknown as RobotJoints;

  it("has a value for every joint of the example file in every case", () => {
    for (const c of resolveVectors.cases)
      expect(Object.keys(c.expected).sort(), c.name).toEqual(Object.keys(doc.joints).sort());
  });

  for (const c of resolveVectors.cases) {
    it(c.name, () => {
      const got = resolveJointValues(
        doc,
        c.joint_inputs as Record<string, number>,
        c.elevator_inputs as Record<string, number>
      );
      expect(Object.keys(got).sort()).toEqual(Object.keys(c.expected).sort());
      for (const [k, v] of Object.entries(c.expected)) close(got[k]!, v, resolveVectors.tolerance);
    });
  }
});

describe("distributeElevator", () => {
  it("reads a missing side of a pair, and undefined, as no limit", () => {
    expect(distributeElevator("continuous", 0.8, [[0, 0.5], [0] as unknown as StageLimit])).toEqual([0, 0.8]);
    expect(
      distributeElevator("continuous", 0.8, [
        [0, 0.5],
        [undefined, undefined],
      ])
    ).toEqual([0, 0.8]);
    expect(distributeElevator("cascade", 1, [[null, 0.3], [] as unknown as StageLimit])).toEqual([0.3, 0.3]);
  });

  it("spreads the value so that the stages add up to it while the limits allow it", () => {
    const limits: Array<StageLimit> = [
      [0, 0.5],
      [0, 0.4],
      [0, 0.3],
    ];
    for (const v of [0, 0.1, 0.3, 0.55, 0.9, 1.2]) {
      const sum = distributeElevator("continuous", v, limits).reduce((a, b) => a + b, 0);
      close(sum, v, 1e-12);
      const cascade = distributeElevator("cascade", v, limits);
      if (v / 3 <= 0.3)
        close(
          cascade.reduce((a, b) => a + b, 0),
          v,
          1e-12
        );
    }
  });

  it("throws on an unknown type and without stages, as kinematics.py does", () => {
    expect(() =>
      distributeElevator("telescoping" as ElevatorType, 0.1, [
        [0, 1],
        [0, 1],
      ])
    ).toThrow(/telescoping/);
    expect(() =>
      elevatorRange("telescoping" as ElevatorType, [
        [0, 1],
        [0, 1],
      ])
    ).toThrow(/telescoping/);
    expect(() => distributeElevator("cascade", 0.1, [])).toThrow(/at least one stage/);
  });
});

/** An arm with a slide, a fixed bracket, and an elevator of two stages that carries nothing. */
function makeDoc(elevatorType: ElevatorType = "continuous"): RobotJoints {
  return {
    version: 1,
    units: { length: "m", angle: "rad" },
    frame: "wpilib",
    root: "base",
    links: {
      base: { node: "base", parent: null },
      arm: { node: "arm", parent: "base", joint: "arm_pivot" },
      slide: { node: "slide", parent: "arm", joint: "arm_extend" },
      bracket: { node: "bracket", parent: "base", joint: "bracket_mount" },
      stage1: { node: "stage1", parent: "base", joint: "stage1" },
      carriage: { node: "carriage", parent: "stage1", joint: "stage2" },
    },
    joints: {
      arm_pivot: { type: "revolute", parent: "base", child: "arm", axis: [0, 0, 1], limit_min: -0.5, limit_max: 2 },
      arm_extend: { type: "prismatic", parent: "arm", child: "slide", axis: [0, 0, 1] },
      bracket_mount: { type: "fixed", parent: "base", child: "bracket", axis: [0, 0, 1] },
      stage1: { type: "prismatic", parent: "base", child: "stage1", axis: [0, 0, 1], limit_min: 0, limit_max: 0.6 },
      stage2: {
        type: "prismatic",
        parent: "stage1",
        child: "carriage",
        axis: [0, 0, 1],
        limit_min: null,
        limit_max: 0.5,
      },
    },
    elevators: { lift: { type: elevatorType, stages: ["stage1", "stage2"] } },
  };
}

describe("stageLimits", () => {
  it("reads limit_min / limit_max of each stage, stage 1 first; null and a missing key are no limit", () => {
    expect(stageLimits(makeDoc(), "lift")).toEqual([
      [0, 0.6],
      [null, 0.5],
    ]);
    const doc = makeDoc();
    delete doc.joints.stage2!.limit_max;
    doc.elevators!.lift!.stages = ["stage2", "stage1"];
    expect(stageLimits(doc, "lift")).toEqual([
      [null, null],
      [0, 0.6],
    ]);
  });

  it("throws for a name that is not an elevator and for a stage that is not a joint", () => {
    expect(() => stageLimits(makeDoc(), "nope")).toThrow(/not an elevator/);
    expect(() => stageLimits(makeDoc(), "toString")).toThrow(/not an elevator/);
    const doc = makeDoc();
    doc.elevators!.lift!.stages = ["stage1", "ghost"];
    expect(() => stageLimits(doc, "lift")).toThrow(/ghost.*not a joint/);
    expect(() => resolveJointValues(doc)).toThrow(/ghost/);
  });
});

describe("resolveJointValues", () => {
  it("passes the inputs of plain joints through unchanged, however far out, also outside their limits", () => {
    const got = resolveJointValues(makeDoc(), { arm_pivot: 7, arm_extend: 5 });
    expect(got).toEqual({ arm_pivot: 7, arm_extend: 5, bracket_mount: 0, stage1: 0, stage2: 0 });
    expect(resolveJointValues(makeDoc(), { arm_pivot: -1e6, arm_extend: -3 })).toMatchObject({
      arm_pivot: -1e6,
      arm_extend: -3,
    });
  });

  it("gives 0 to joints with no input, and to fixed joints whatever their input", () => {
    expect(resolveJointValues(makeDoc())).toEqual({
      arm_pivot: 0,
      arm_extend: 0,
      bracket_mount: 0,
      stage1: 0,
      stage2: 0,
    });
    expect(resolveJointValues(makeDoc(), { bracket_mount: 2, arm_extend: 0.1 })).toMatchObject({
      bracket_mount: 0,
      arm_extend: 0.1,
    });
  });

  it("drives the stages of an elevator from the elevator's value and ignores their own inputs", () => {
    // continuous: the final stage (max 0.5) first, then stage 1
    expect(resolveJointValues(makeDoc(), {}, { lift: 0.3 })).toMatchObject({ stage1: 0, stage2: 0.3 });
    const got = resolveJointValues(makeDoc(), { stage1: 9, stage2: 9, arm_pivot: 1 }, { lift: 0.7 });
    close(got.stage1!, 0.2, 1e-12);
    expect(got.stage2).toBe(0.5);
    expect(got.arm_pivot).toBe(1);
    // the stage without limit_min goes below the pose in the CAD
    expect(resolveJointValues(makeDoc(), {}, { lift: -0.1 })).toMatchObject({ stage1: 0, stage2: -0.1 });
    // stops at the top
    expect(resolveJointValues(makeDoc(), {}, { lift: 5 })).toMatchObject({ stage1: 0.6, stage2: 0.5 });
  });

  it("puts an elevator without an input at 0, and ignores inputs for names that are not elevators", () => {
    expect(resolveJointValues(makeDoc(), { stage2: 0.4 }, { arm_pivot: 1, nope: 2 })).toEqual({
      arm_pivot: 0,
      arm_extend: 0,
      bracket_mount: 0,
      stage1: 0,
      stage2: 0,
    });
  });

  it("drives a cascade elevator: every stage the same distance, stopping at the first limit", () => {
    expect(resolveJointValues(makeDoc("cascade"), {}, { lift: 0.4 })).toMatchObject({ stage1: 0.2, stage2: 0.2 });
    expect(resolveJointValues(makeDoc("cascade"), {}, { lift: 3 })).toMatchObject({ stage1: 0.5, stage2: 0.5 });
    expect(resolveJointValues(makeDoc("cascade"), {}, { lift: -1 })).toMatchObject({ stage1: 0, stage2: 0 });
  });

  it("drives every prismatic joint by its own value in a file without elevators", () => {
    const doc = makeDoc();
    delete doc.elevators;
    expect(resolveJointValues(doc, { stage1: 0.4, stage2: 9 })).toMatchObject({ stage1: 0.4, stage2: 9 });
    doc.elevators = {};
    expect(resolveJointValues(doc, { stage1: 0.4, stage2: 9 }, { lift: 1 })).toMatchObject({ stage1: 0.4, stage2: 9 });
  });

  it("ignores mechanism groups left in a file from an older version: each joint takes its own input", () => {
    const old = makeDoc() as unknown as Record<string, unknown> & { joints: Record<string, Record<string, unknown>> };
    delete old.elevators;
    old.groups = {
      elevator: { kind: "elevator", staging: "continuous", stages: ["stage1", "stage2"], travels: [0.6, 0.5] },
    };
    old.joints.stage1!.group = "elevator";
    old.joints.stage1!.kind = "elevator_stage";
    old.joints.stage2!.group = "elevator";
    old.joints.stage2!.kind = "elevator_stage";
    const got = resolveJointValues(old as unknown as RobotJoints, { stage1: 0.4, stage2: 9 });
    expect(got).toEqual({ arm_pivot: 0, arm_extend: 0, bracket_mount: 0, stage1: 0.4, stage2: 9 });
  });
});

describe("the example file", () => {
  const doc = exampleDoc as unknown as RobotJoints & Record<string, unknown>;

  it("has an elevator over three prismatic stage joints, with limits, and no old groups", () => {
    expect(doc.groups).toBeUndefined();
    const lift = doc.elevators!.elevator!;
    expect(lift.type).toBe("continuous");
    expect(lift.stages).toEqual(["elevator_stage1", "elevator_stage2", "elevator_stage3"]);
    for (const name of lift.stages) {
      const j = doc.joints[name]! as RobotJoints["joints"][string] & Record<string, unknown>;
      expect(j.type, name).toBe("prismatic");
      expect(j.group, name).toBeUndefined();
      expect(typeof j.limit_max, name).toBe("number");
    }
    expect(elevatorRange(lift.type, stageLimits(doc, "elevator"))).toEqual([0, 1.45]);
  });

  it("has a fixed joint, which resolves to 0 whatever its input", () => {
    const fixed = Object.entries(doc.joints).filter(([, j]) => j.type === "fixed");
    expect(fixed.length).toBeGreaterThan(0);
    const got = resolveJointValues(doc, Object.fromEntries(fixed.map(([n]) => [n, 1.5])));
    for (const [n] of fixed) expect(got[n], n).toBe(0);
  });
});

describe("names that are also properties of every object", () => {
  // An elevator or a joint may be named "constructor" or "toString" (valid lower_snake_case names). Without an
  // input of its own it is at 0: the lookup must not find Object.prototype's members.
  const doc = {
    version: 1,
    units: { length: "m", angle: "rad" },
    frame: "wpilib",
    root: "base",
    links: {
      base: { node: "base", parent: null },
      a: { node: "a", parent: "base", joint: "constructor" },
      b: { node: "b", parent: "a", joint: "valueOf" },
      c: { node: "c", parent: "base", joint: "toString" },
    },
    joints: {
      constructor: { type: "prismatic", parent: "base", child: "a", axis: [0, 0, 1] },
      valueOf: { type: "prismatic", parent: "a", child: "b", axis: [0, 0, 1] },
      toString: { type: "revolute", parent: "base", child: "c", axis: [0, 0, 1] },
    },
    elevators: { hasOwnProperty: { type: "cascade", stages: ["constructor", "valueOf"] } },
  } as unknown as RobotJoints;

  it("an elevator or a joint without an input is at 0, whatever its name", () => {
    expect(resolveJointValues(doc)).toEqual({ constructor: 0, valueOf: 0, toString: 0 });
    expect(resolveJointValues(doc, {}, {})).toEqual({ constructor: 0, valueOf: 0, toString: 0 });
  });

  it("and takes its own input when there is one", () => {
    expect(resolveJointValues(doc, { toString: 1.5 }, { hasOwnProperty: 0.4 })).toEqual({
      constructor: 0.2,
      valueOf: 0.2,
      toString: 1.5,
    });
  });
});

describe("docProblems", () => {
  it("reports an axis that is not three finite numbers", () => {
    for (const axis of [["a", 0, 1], [null, 0, 1], [Number.NaN, 0, 1], [0, 1], "z"]) {
      const doc = makeArmDoc();
      const name = Object.keys(doc.joints)[0]!;
      (doc.joints[name] as { axis: unknown }).axis = axis;
      expect(docProblems(doc), JSON.stringify(axis)).toEqual([
        `joint "${name}": axis must be [x, y, z], three finite numbers`,
      ]);
    }
  });

  it("does not take a member of Object.prototype for a link", () => {
    const doc = makeArmDoc();
    const name = Object.keys(doc.joints)[0]!;
    doc.root = "constructor";
    doc.joints[name]!.child = "toString";
    expect(docProblems(doc)).toEqual([
      'root link "constructor" is not in links',
      `joint "${name}": child link "toString" is not in links`,
    ]);
  });

  it("accepts a valid doc", () => {
    expect(docProblems(makeArmDoc())).toEqual([]);
  });

  it("reports a joint entry that is not an object instead of throwing", () => {
    const doc = makeArmDoc() as unknown as { joints: Record<string, unknown> };
    doc.joints.broken = null;
    doc.joints.listed = ["revolute"];
    const problems = docProblems(doc);
    expect(problems).toContain('joint "broken" is not an object');
    expect(problems).toContain('joint "listed" is not an object');
  });

  it("flags schema mismatches", () => {
    expect(docProblems(null)).toEqual(["the rig file is not an object"]);
    expect(docProblems({ ...makeArmDoc(), version: 2 })[0]).toMatch(/version 2/);
    const bad = makeArmDoc() as unknown as { joints: Record<string, Record<string, unknown>> };
    bad.joints.arm_pivot!.type = "spherical";
    bad.joints.bracket_mount!.child = "nope";
    const problems = docProblems(bad).join("\n");
    expect(problems).toMatch(/arm_pivot.*unknown type/);
    expect(problems).toMatch(/bracket_mount.*nope/);
  });

  it("accepts prismatic joints with nothing extra, and loads limits from an older export (they are ignored)", () => {
    const doc = makeArmDoc() as unknown as { joints: Record<string, Record<string, unknown>> };
    expect(docProblems(doc)).toEqual([]);
    doc.joints.slide!.limits = [0, 0.3];
    doc.joints.arm_pivot!.limits = null;
    expect(docProblems(doc)).toEqual([]);
  });

  it("accepts limit_min / limit_max and well-formed elevators, and the example file", () => {
    expect(docProblems(elevatorDoc("continuous"))).toEqual([]);
    expect(docProblems(elevatorDoc("cascade"))).toEqual([]);
    expect(docProblems({ ...elevatorDoc("cascade"), elevators: {} })).toEqual([]);
    expect(docProblems({ ...elevatorDoc("cascade"), elevators: null })).toEqual([]);
    expect(docProblems(exampleDoc)).toEqual([]);
  });

  it("reports an elevator that names a missing joint, has fewer than 2 stages or an unknown type", () => {
    const withElevator = (elevator: unknown) => ({ ...elevatorDoc("continuous"), elevators: { lift: elevator } });
    expect(docProblems(withElevator({ type: "continuous", stages: ["elevator_stage1", "ghost"] }))).toEqual([
      'elevator "lift": stage "ghost" is not in joints',
    ]);
    expect(docProblems(withElevator({ type: "continuous", stages: ["elevator_stage1", 3, "toString"] }))).toEqual([
      'elevator "lift": stage 3 is not in joints',
      'elevator "lift": stage "toString" is not in joints',
    ]);
    for (const stages of [["elevator_stage1"], [], undefined, "elevator_stage1", { 0: "elevator_stage1" }]) {
      expect(docProblems(withElevator({ type: "cascade", stages })), JSON.stringify(stages)).toEqual([
        'elevator "lift": stages must list at least 2 joints, stage 1 first',
      ]);
    }
    expect(docProblems(withElevator({ type: "telescoping", stages: ["elevator_stage1", "elevator_stage2"] }))).toEqual([
      'elevator "lift": unknown type "telescoping" (cascade or continuous)',
    ]);
    expect(docProblems(withElevator({ type: "Cascade", stages: ["elevator_stage1"] }))).toEqual([
      'elevator "lift": unknown type "Cascade" (cascade or continuous)',
      'elevator "lift": stages must list at least 2 joints, stage 1 first',
    ]);
    expect(docProblems(withElevator({ stages: ["elevator_stage1", "elevator_stage2"] }))).toEqual([
      'elevator "lift": unknown type undefined (cascade or continuous)',
    ]);
    expect(docProblems(withElevator("lift"))).toEqual(['elevator "lift" is not an object']);
    expect(docProblems({ ...elevatorDoc("cascade"), elevators: ["lift"] })).toEqual([
      "'elevators' must be an object of elevators by name",
    ]);
    expect(docProblems({ ...elevatorDoc("cascade"), elevators: 3 })).toEqual([
      "'elevators' must be an object of elevators by name",
    ]);
  });

  it("reports an elevator with the name of a joint, a stage or any other: names must be distinct", () => {
    const sameAsStage = {
      ...elevatorDoc("continuous"),
      elevators: { elevator_stage1: elevatorDoc("continuous").elevators!.elevator! },
    };
    expect(docProblems(sameAsStage)).toEqual([
      'elevator "elevator_stage1" has the name of a joint: joint and elevator names must be distinct',
    ]);
    expect(docProblems(elevatorDoc("cascade"))).toEqual([]); // "elevator" is no joint's name
  });

  it("loads a file that still has mechanism groups from an older version, whatever they look like", () => {
    const doc = makeArmDoc() as unknown as Record<string, unknown> & {
      joints: Record<string, Record<string, unknown>>;
    };
    doc.joints.slide!.group = "elevator";
    doc.joints.slide!.kind = "elevator_stage";
    doc.joints.arm_pivot!.group = "nowhere";
    for (const groups of [
      { elevator: { kind: "elevator", staging: "continuous", stages: ["slide"], travels: [0.3] } },
      { elevator: { kind: "elevator", staging: "continuous", stages: ["slide"], travels: [0.3, 0.2] } },
      { elevator: { kind: "elevator", stages: ["slide"], inputs: { height: { units: "m", range: [0, 0.3] } } } },
      { elevator: { kind: "elevator", stages: ["slide"], travels: [-0.1, "12 in"] } },
      { turret: { kind: "turret" } },
      {},
      null,
    ]) {
      expect(docProblems({ ...doc, groups }), JSON.stringify(groups)).toEqual([]);
    }
  });
});
