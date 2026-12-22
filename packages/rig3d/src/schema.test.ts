/**
 * The published contract (schema/rig.schema.json and FORMAT.md) agrees with the code: the example in FORMAT.md and
 * every rig file of the fixtures pass the schema and docProblems, and the example behaves as FORMAT.md says.
 */
import Ajv2020 from "ajv/dist/2020.js";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { docProblems } from "./format";
import { createRigState } from "./state";
import { exportFiles, fixture, readJson, sampleDir } from "./test/support";

import type { RobotJoints } from "./format";

const read = (rel: string) => fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const schema = JSON.parse(read("../schema/rig.schema.json")) as object;
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const schemaErrors = (doc: unknown) =>
  validate(doc) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);

/** The ```json block of FORMAT.md: the complete minimal example. */
function formatExample(): RobotJoints {
  const blocks = [...read("../FORMAT.md").matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]!);
  expect(blocks.length, "FORMAT.md has one json example").toBe(1);
  return JSON.parse(blocks[0]!) as RobotJoints;
}

const fixtureDocs: Array<[string, unknown]> = [
  ...["single-joint", "double-joint", "arm-slide", "elevator"].map(
    (name) => [name, readJson(exportFiles(sampleDir(name)).doc)] as [string, unknown]
  ),
  ["robot.rig.example.json", readJson(fixture("samples/robot.rig.example.json"))],
  ["hidden-box.rig.json", readJson(fixture("vectors/hidden-box.rig.json"))],
];

describe("schema/rig.schema.json", () => {
  for (const [name, doc] of fixtureDocs) {
    it(`accepts ${name}, which docProblems accepts too`, () => {
      expect(schemaErrors(doc)).toEqual([]);
      expect(docProblems(doc)).toEqual([]);
    });
  }

  it("refuses fields it does not list, a bad name, and a swerve module without its corner", () => {
    const doc = formatExample() as unknown as Record<string, Record<string, Record<string, unknown>>>;
    expect(schemaErrors({ ...doc, extra: 1 })).not.toEqual([]);
    expect(schemaErrors({ ...doc, links: { ...doc.links, "Bad Name": { node: "x", parent: "base" } } })).not.toEqual(
      []
    );
    const swerve = structuredClone(doc);
    delete swerve.joints!.azimuth_fl!.corner;
    expect(schemaErrors(swerve)).not.toEqual([]);
    const typed = structuredClone(doc);
    typed.joints!.azimuth_fl!.type = "prismatic";
    expect(schemaErrors(typed)).not.toEqual([]);
  });

  it("refuses a `source` on a joint or an elevator (removed 2026-12-16), which docProblems lets pass", () => {
    const source = { key: "/Robot/Arm/angle", units: "deg" };
    const joint = structuredClone(formatExample()) as unknown as { joints: Record<string, object> };
    Object.assign(joint.joints.arm_pivot!, { source });
    expect(schemaErrors(joint)).not.toEqual([]);
    expect(docProblems(joint)).toEqual([]);
    const elevator = structuredClone(formatExample()) as unknown as { elevators: Record<string, object> };
    Object.assign(elevator.elevators.elevator!, { source });
    expect(schemaErrors(elevator)).not.toEqual([]);
    expect(docProblems(elevator)).toEqual([]);
  });
});

describe("FORMAT.md's example", () => {
  it("passes the schema and docProblems", () => {
    expect(schemaErrors(formatExample())).toEqual([]);
    expect(docProblems(formatExample())).toEqual([]);
  });

  it("has the controls and the elevator range FORMAT.md names", () => {
    const s = createRigState(formatExample());
    expect(s.controls.map((c) => c.name)).toEqual(["azimuth_fl", "arm_pivot", "intake_roller", "elevator"]);
    const e = s.control("elevator")!;
    expect(e.min).toBe(0);
    expect(e.max).toBeCloseTo(0.95, 12);
    s.set("elevator", 0.3);
    s.update(0);
    expect(s.values()).toMatchObject({ elevator_carriage: 0.3, elevator_stage1: 0 }); // the carriage moves first
  });

  it("an elevator with a joint's name breaks the rule of section 4, which the schema cannot see", () => {
    const doc = formatExample();
    doc.elevators = { arm_pivot: doc.elevators!.elevator! };
    expect(schemaErrors(doc)).toEqual([]);
    expect(docProblems(doc)).toEqual([
      'elevator "arm_pivot" has the name of a joint: joint and elevator names must be distinct',
    ]);
  });
});
