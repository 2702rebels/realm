/** createRig on real exports (fixtures/samples): posing, update, several robots in one scene. */
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { exportFiles, loadGlb, readArrayBuffer, readJson, sampleDir } from "./test/support";
import { createRig, findNode } from "./three";

import type { RobotJoints } from "./format";

const IN = 0.0254;

async function loadSample(name: string) {
  const files = exportFiles(sampleDir(name));
  const { scene } = await loadGlb(readArrayBuffer(files.glb));
  return { doc: readJson(files.doc) as RobotJoints, scene };
}

const worldPos = (o: THREE.Object3D) => {
  o.updateWorldMatrix(true, false);
  return o.getWorldPosition(new THREE.Vector3());
};

describe("createRig on the elevator sample", () => {
  it("has the elevator and the arm as controls, with their ranges, and no problems", async () => {
    const { doc, scene } = await loadSample("elevator");
    const rig = createRig(scene, doc);
    expect(rig.problems).toEqual([]);
    expect(rig.root).toBe(scene);
    expect(rig.controls.map((c) => [c.kind, c.name])).toEqual([
      ["joint", "arm_pivot"],
      ["elevator", "elevator"],
    ]);
    const e = rig.control("elevator")!;
    expect(e.min).toBe(0);
    expect(e.max).toBeCloseTo(58 * IN, 9);
  });

  it("poses on update, moves the carriage first, and reports no change when nothing moved", async () => {
    const { doc, scene } = await loadSample("elevator");
    const rig = createRig(scene, doc);
    const carriage = findNode(scene, doc.links.elevator_carriage!.node)!;
    const stage1 = findNode(scene, doc.links.elevator_stage1!.node)!;
    const carriage0 = worldPos(carriage);
    const stage10 = worldPos(stage1);

    rig.set("elevator", 12 * IN);
    expect(worldPos(carriage).distanceTo(carriage0)).toBe(0); // nothing moves before update
    expect(rig.update(1 / 60)).toBe(true);
    expect(worldPos(carriage).distanceTo(carriage0)).toBeCloseTo(12 * IN, 6);
    expect(worldPos(stage1).distanceTo(stage10)).toBeCloseTo(0, 9);
    expect(rig.update(1 / 60)).toBe(false);

    rig.reset();
    expect(worldPos(carriage).distanceTo(carriage0)).toBeCloseTo(0, 9);
  });

  it("reports the initial pose, and the pose after reset, on the next update: an app then draws them", async () => {
    const { doc, scene } = await loadSample("elevator");
    const rig = createRig(scene, doc);
    expect(rig.update(1 / 60)).toBe(true);
    expect(rig.update(1 / 60)).toBe(false);
    rig.set("arm_pivot", 1);
    expect(rig.update(1 / 60)).toBe(true);
    expect(rig.update(1 / 60)).toBe(false);
    rig.reset();
    expect(rig.update(1 / 60)).toBe(true);
    expect(rig.update(1 / 60)).toBe(false);
  });

  it("turns the arm by its joint's name, in radians", async () => {
    const { doc, scene } = await loadSample("elevator");
    const rig = createRig(scene, doc);
    const target = rig.poser.targets.get("arm_pivot")!;
    expect(rig.set("arm_pivot", Math.PI / 2)).toBe(true);
    rig.update(0);
    expect(target.node.quaternion.angleTo(target.restQuaternion)).toBeCloseTo(Math.PI / 2, 6);
  });
});

describe("several robots in one scene", () => {
  it("two clones of one model are posed independently", async () => {
    const { doc, scene } = await loadSample("elevator");
    const world = new THREE.Scene();
    const a = scene;
    const b = scene.clone();
    b.position.x = 2;
    world.add(a, b);
    const rigA = createRig(a, doc);
    const rigB = createRig(b, doc);
    expect(rigB.problems).toEqual([]);

    const carriageA = findNode(a, doc.links.elevator_carriage!.node)!;
    const carriageB = findNode(b, doc.links.elevator_carriage!.node)!;
    expect(carriageA).not.toBe(carriageB);
    const restA = worldPos(carriageA);
    const restB = worldPos(carriageB);

    rigA.set("elevator", 30 * IN);
    rigB.set("elevator", 10 * IN);
    rigA.update(0);
    rigB.update(0);
    expect(worldPos(carriageA).distanceTo(restA)).toBeCloseTo(30 * IN, 6);
    expect(worldPos(carriageB).distanceTo(restB)).toBeCloseTo(10 * IN, 6);

    rigB.reset();
    expect(worldPos(carriageA).distanceTo(restA)).toBeCloseTo(30 * IN, 6);
    expect(worldPos(carriageB).distanceTo(restB)).toBeCloseTo(0, 9);
  });

  it("two different robots side by side", async () => {
    const arm = await loadSample("arm-slide");
    const lift = await loadSample("elevator");
    const world = new THREE.Scene();
    world.add(arm.scene, lift.scene);
    const rigs = [createRig(arm.scene, arm.doc), createRig(lift.scene, lift.doc)];
    expect(rigs.map((r) => r.problems)).toEqual([[], []]);
    rigs[0]!.set("arm_extend", 0.2);
    rigs[1]!.set("elevator", 0.5);
    expect(rigs.map((r) => r.update(0))).toEqual([true, true]);
    expect(rigs[0]!.values().arm_extend).toBe(0.2);
    expect(rigs[1]!.values().arm_pivot).toBe(0);
  });
});
