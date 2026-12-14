/** useRig and useRigSources in r3f trees (@react-three/test-renderer: r3f's reconciler and frame loop, no WebGL). */
import { useStore } from "@react-three/fiber";
import ReactThreeTestRenderer from "@react-three/test-renderer";
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { useRig, useRigSources } from "./react";
import { exportFiles, loadGlb, readArrayBuffer, readJson, sampleDir } from "./test/support";
import { findNode } from "./three";

import type { RobotJoints } from "./format";
import type { UseRigOptions, UseRigResult } from "./react";

// React's act() checks for this flag; the test renderer wraps its calls in act.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IN = 0.0254;

async function elevatorSample() {
  const files = exportFiles(sampleDir("elevator"));
  const { scene } = await loadGlb(readArrayBuffer(files.glb));
  const doc = readJson(files.doc) as RobotJoints;
  doc.joints.arm_pivot!.source = { key: "/Robot/Arm/angle", units: "deg" };
  doc.elevators!.elevator!.source = { key: "/Robot/Elevator/height", units: "in" };
  return { doc, scene };
}

type Captured = { current: UseRigResult | null };

function Robot(props: { doc: RobotJoints; got: Captured; options?: UseRigOptions; scene: THREE.Object3D }) {
  const result = useRig(props.scene, props.doc, props.options);
  props.got.current = result;
  return <primitive object={result.scene} />;
}

const carriageOf = (root: THREE.Object3D, doc: RobotJoints) => findNode(root, doc.links.elevator_carriage!.node)!;
const height = (node: THREE.Object3D) => {
  node.updateWorldMatrix(true, false);
  return node.getWorldPosition(new THREE.Vector3()).y; // robot +Z is three.js +Y
};

describe("useRig", () => {
  it("poses its own copy of the model in the frame loop, and leaves the given scene alone", async () => {
    const { doc, scene } = await elevatorSample();
    const got: Captured = { current: null };
    const r = await ReactThreeTestRenderer.create(
      <Robot
        doc={doc}
        got={got}
        scene={scene}
      />
    );
    const { rig, scene: model } = got.current!;
    expect(model).not.toBe(scene);
    expect(rig.problems).toEqual([]);
    const rest = height(carriageOf(model, doc));

    expect(rig.set("elevator", 12 * IN)).toBe(true);
    await r.advanceFrames(1, 1 / 60);
    expect(height(carriageOf(model, doc)) - rest).toBeCloseTo(12 * IN, 6);
    expect(height(carriageOf(scene, doc)) - rest).toBeCloseTo(0, 9);
    await r.unmount();
  });

  it("two robots from one cached scene move independently", async () => {
    const { doc, scene } = await elevatorSample();
    const a: Captured = { current: null };
    const b: Captured = { current: null };
    const r = await ReactThreeTestRenderer.create(
      <>
        <Robot
          doc={doc}
          got={a}
          scene={scene}
        />
        <Robot
          doc={doc}
          got={b}
          scene={scene}
        />
      </>
    );
    expect(a.current!.scene).not.toBe(b.current!.scene);
    const rest = height(carriageOf(a.current!.scene, doc));
    a.current!.rig.set("elevator", 30 * IN);
    b.current!.rig.set("elevator", 10 * IN);
    await r.advanceFrames(1, 1 / 60);
    expect(height(carriageOf(a.current!.scene, doc)) - rest).toBeCloseTo(30 * IN, 6);
    expect(height(carriageOf(b.current!.scene, doc)) - rest).toBeCloseTo(10 * IN, 6);
    await r.unmount();
  });

  it("smooths over frames, and a long idle does not count as motion time", async () => {
    const { doc, scene } = await elevatorSample();
    const got: Captured = { current: null };
    const r = await ReactThreeTestRenderer.create(
      <Robot
        doc={doc}
        got={got}
        options={{ smoothing: 0.1 }}
        scene={scene}
      />
    );
    const { rig } = got.current!;
    await r.advanceFrames(1, 1 / 60); // settle at rest: the rig is now idle
    rig.set("elevator", 10 * IN);
    await r.advanceFrames(1, 30); // 30 s since the last frame: the first step is 1/60 s all the same
    expect(rig.values().elevator_carriage).toBeCloseTo(10 * IN * (1 - Math.exp(-1 / 60 / 0.1)), 9);
    await r.advanceFrames(1, 30); // moving now: steps are capped at 0.1 s
    const after = 1 - Math.exp(-1 / 60 / 0.1) * Math.exp(-1);
    expect(rig.values().elevator_carriage).toBeCloseTo(10 * IN * after, 9);
    await r.advanceFrames(120, 1 / 60); // it snaps once within 1 µm: about 1.25 s for 0.25 m
    expect(rig.values().elevator_carriage).toBe(10 * IN);
    expect(rig.update(1 / 60)).toBe(false);
    await r.unmount();
  });

  it("asks r3f for frames only while something moves (frameloop demand)", async () => {
    const { doc, scene } = await elevatorSample();
    const got: Captured = { current: null };
    const frames = { asked: 0 };
    /** Puts a counting invalidate into r3f's store before its children read it. */
    function CountFrames({ children }: { children: React.ReactNode }) {
      const store = useStore();
      if (!(store.getState().invalidate as { counting?: true }).counting) {
        store.setState({ invalidate: Object.assign(() => void frames.asked++, { counting: true as const }) });
      }
      return <>{children}</>;
    }
    const r = await ReactThreeTestRenderer.create(
      <CountFrames>
        <Robot
          doc={doc}
          got={got}
          options={{ smoothing: 0.05 }}
          scene={scene}
        />
      </CountFrames>
    );
    const { rig } = got.current!;
    await r.advanceFrames(2, 1 / 60);
    frames.asked = 0;
    await r.advanceFrames(5, 1 / 60);
    expect(frames.asked, "at rest").toBe(0);

    rig.set("elevator", 5 * IN);
    expect(frames.asked, "set asks for a frame").toBe(1);
    await r.advanceFrames(10, 1 / 60);
    expect(frames.asked, "every smoothing frame asks for the next").toBe(11);
    await r.advanceFrames(120, 1 / 60);
    frames.asked = 0;
    await r.advanceFrames(5, 1 / 60);
    expect(frames.asked, "settled").toBe(0);
    expect(rig.set("nope", 1)).toBe(false);
    expect(frames.asked, "a refused set asks for nothing").toBe(0);
    await r.unmount();
  });

  it("with clone: false poses the given scene, keeps its rest across a new rig file, and puts it back on unmount", async () => {
    const { doc, scene } = await elevatorSample();
    const got: Captured = { current: null };
    const options = { clone: false };
    const r = await ReactThreeTestRenderer.create(
      <Robot
        doc={doc}
        got={got}
        options={options}
        scene={scene}
      />
    );
    expect(got.current!.scene).toBe(scene);
    const rest = height(carriageOf(scene, doc));
    got.current!.rig.set("elevator", 20 * IN);
    await r.advanceFrames(1, 1 / 60);
    expect(height(carriageOf(scene, doc)) - rest).toBeCloseTo(20 * IN, 6); // it rides on stage 2: the whole 20 in

    // A new rig file object (a reload): the new rig must not take the posed scene for its rest.
    const reloaded = structuredClone(doc);
    await r.update(
      <Robot
        doc={reloaded}
        got={got}
        options={options}
        scene={scene}
      />
    );
    got.current!.rig.set("elevator", 5 * IN);
    await r.advanceFrames(1, 1 / 60);
    expect(height(carriageOf(scene, doc)) - rest).toBeCloseTo(5 * IN, 6);

    await r.unmount();
    expect(height(carriageOf(scene, doc)) - rest).toBeCloseTo(0, 9);
  });
});

describe("useRigSources", () => {
  function Wired(props: {
    doc: RobotJoints;
    got: Captured;
    scene: THREE.Object3D;
    subscribe: Parameters<typeof useRigSources>[1];
  }) {
    const result = useRig(props.scene, props.doc);
    useRigSources(result.rig, props.subscribe);
    props.got.current = result;
    return <primitive object={result.scene} />;
  }

  it("subscribes once to the rig's keys, feeds numbers to setSource, and stops on unmount", async () => {
    const { doc, scene } = await elevatorSample();
    const got: Captured = { current: null };
    const calls: Array<ReadonlyArray<string>> = [];
    let push: ((key: string, raw: unknown) => void) | null = null;
    let stopped = 0;
    const subscribe = (keys: ReadonlyArray<string>, onValue: (key: string, raw: unknown) => void) => {
      calls.push(keys);
      push = onValue;
      return () => stopped++;
    };
    const r = await ReactThreeTestRenderer.create(
      <Wired
        doc={doc}
        got={got}
        scene={scene}
        subscribe={subscribe}
      />
    );
    expect(calls.at(-1)).toEqual(["/Robot/Arm/angle", "/Robot/Elevator/height"]);

    push!("/Robot/Elevator/height", 12);
    push!("/Robot/Arm/angle", "not a number");
    push!("/Robot/Arm/angle", Number.NaN);
    await r.advanceFrames(1, 1 / 60);
    const { rig } = got.current!;
    expect(rig.target("elevator")).toBeCloseTo(12 * IN, 12);
    expect(rig.target("arm_pivot")).toBe(0);

    // a new subscribe function on re-render does not resubscribe
    await r.update(
      <Wired
        doc={doc}
        got={got}
        scene={scene}
        subscribe={(k, v) => subscribe(k, v)}
      />
    );
    const subscriptions = calls.length;
    await r.unmount();
    expect(stopped).toBe(subscriptions);
  });
});
