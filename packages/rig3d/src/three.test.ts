import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";

import { docProblems, type ElevatorType, type RobotJoints } from "./format";
import { elevatorDoc, makeDoc } from "./test/docs";
import { countTriangles, exportFiles, fixture, loadGlb, packGlb, readArrayBuffer } from "./test/support";
import { createPoser, findNode, findRobotNode, findRootNode, isLinkExtras } from "./three";

const TOL = 1e-9;

function expectVec(a: THREE.Vector3, b: THREE.Vector3, tol = TOL): void {
  expect(a.distanceTo(b), `${a.toArray()} vs ${b.toArray()}`).toBeLessThanOrEqual(tol);
}

function expectQuat(a: THREE.Quaternion, b: THREE.Quaternion, tol = TOL): void {
  // q and -q are the same rotation
  const d = Math.min(
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z, a.w - b.w),
    Math.hypot(a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w)
  );
  expect(d, `${a.toArray()} vs ${b.toArray()}`).toBeLessThanOrEqual(tol);
}

const worldPos = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());

/** Synthetic scene in the robot.glb layout: robot (Z-up -> Y-up) > base > {arm, slider}. */
function makeScene() {
  const scene = new THREE.Group();
  const robot = new THREE.Group();
  robot.name = "robot";
  robot.quaternion.set(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
  scene.add(robot);

  const base = new THREE.Group();
  base.name = "base";
  robot.add(base);

  // Arm pivot: offset and tilted, so axis and pivot errors can't hide.
  const arm = new THREE.Group();
  arm.name = "arm";
  arm.position.set(0.2, -0.1, 0.4);
  arm.quaternion.setFromAxisAngle(new THREE.Vector3(1, 1, 0.5).normalize(), 0.7);
  base.add(arm);
  const armGeom = new THREE.BufferGeometry();
  armGeom.setAttribute("position", new THREE.Float32BufferAttribute([0.5, 0, 0, 0.5, 0.05, 0, 0, 0.05, 0.02], 3));
  const armMesh = new THREE.Mesh(armGeom);
  armMesh.name = "arm__visual";
  arm.add(armMesh);

  const slider = new THREE.Group();
  slider.name = "slider";
  slider.position.set(-0.1, 0.2, 0.05);
  slider.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 6);
  base.add(slider);

  const bracket = new THREE.Group();
  bracket.name = "bracket";
  bracket.position.set(0, 0, 0.3);
  base.add(bracket);

  scene.updateMatrixWorld(true);
  return { scene, robot, base, arm, armMesh, slider, bracket };
}

/** robot > base > stage1 > stage2 > carriage, each stage sliding up its own local Z (robot +Z). */
function makeElevatorScene() {
  const scene = new THREE.Group();
  const robot = new THREE.Group();
  robot.name = "robot";
  robot.quaternion.set(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
  scene.add(robot);
  const base = new THREE.Group();
  base.name = "base";
  robot.add(base);
  let parent: THREE.Object3D = base;
  const nodes: Array<THREE.Object3D> = [];
  for (const [i, name] of ["stage1", "stage2", "carriage"].entries()) {
    const n = new THREE.Group();
    n.name = name;
    n.position.set(0.01 * (i + 1), 0, 0.05);
    parent.add(n);
    nodes.push(n);
    parent = n;
  }
  scene.updateMatrixWorld(true);
  return { scene, base, nodes };
}

describe("synthetic scene layout", () => {
  it("robot root maps WPILib Z-up into three.js Y-up with forward = +X", () => {
    const { robot } = makeScene();
    expectVec(new THREE.Vector3(0, 0, 1).applyMatrix4(robot.matrixWorld), new THREE.Vector3(0, 1, 0), 1e-7);
    expectVec(new THREE.Vector3(1, 0, 0).applyMatrix4(robot.matrixWorld), new THREE.Vector3(1, 0, 0), 1e-7);
    expectVec(new THREE.Vector3(0, 1, 0).applyMatrix4(robot.matrixWorld), new THREE.Vector3(0, 0, -1), 1e-7);
  });
});

describe("createPoser", () => {
  it("finds every joint's child node and caches rest", () => {
    const { scene, arm } = makeScene();
    const poser = createPoser(scene, makeDoc());
    expect(poser.problems).toEqual([]);
    expect([...poser.targets.keys()].sort()).toEqual(["arm_pivot", "bracket_mount", "slide"]);
    expect(poser.targets.get("arm_pivot")!.node).toBe(arm);
    expectVec(poser.targets.get("arm_pivot")!.restPosition, arm.position);
  });

  it("revolute: quaternion = rest * axisAngle, rotating about the pivot", () => {
    const { scene, arm, armMesh } = makeScene();
    const poser = createPoser(scene, makeDoc());
    const restQ = arm.quaternion.clone();
    const restP = arm.position.clone();
    const pivot = worldPos(arm);
    const axisWorld = new THREE.Vector3(0, 0, 1).applyQuaternion(arm.getWorldQuaternion(new THREE.Quaternion()));
    const tip = new THREE.Vector3(0.5, 0, 0);
    const tip0 = tip.clone().applyMatrix4(armMesh.matrixWorld);

    const theta = 1.2;
    poser.apply({ arm_pivot: theta });
    scene.updateMatrixWorld(true);

    expectQuat(
      arm.quaternion,
      restQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), theta))
    );
    expectVec(arm.position, restP);
    expectVec(worldPos(arm), pivot);
    const tip1 = tip.clone().applyMatrix4(armMesh.matrixWorld);
    const expected = tip0.clone().sub(pivot).applyAxisAngle(axisWorld, theta).add(pivot);
    expectVec(tip1, expected, 1e-7);
    // Right-hand rule: (r0 x r1) points along +axis.
    const cross = tip0.clone().sub(pivot).cross(tip1.clone().sub(pivot));
    expect(cross.dot(axisWorld)).toBeGreaterThan(0);
  });

  it("continuous: turns exactly like a revolute joint, its value being the angle", () => {
    const spun = makeScene();
    const doc = makeDoc();
    doc.joints.arm_pivot!.type = "continuous";
    createPoser(spun.scene, doc).apply({ arm_pivot: 1.2 });
    const turned = makeScene();
    createPoser(turned.scene, makeDoc()).apply({ arm_pivot: 1.2 });
    expectQuat(spun.arm.quaternion, turned.arm.quaternion);
    expectVec(spun.arm.position, turned.arm.position);
    expect(docProblems(doc)).toEqual([]);
  });

  it("prismatic: position = rest + rest.quaternion.rotate(axis) * v", () => {
    const { scene, slider } = makeScene();
    const poser = createPoser(scene, makeDoc());
    const restQ = slider.quaternion.clone();
    const restP = slider.position.clone();
    const w0 = worldPos(slider);

    poser.apply({ slide: 0.25 });
    scene.updateMatrixWorld(true);

    expectQuat(slider.quaternion, restQ);
    const dir = new THREE.Vector3(0, 1, 0).applyQuaternion(restQ);
    expectVec(slider.position, restP.clone().addScaledVector(dir, 0.25));
    // In the world: moves 0.25 m along the slider's axis expressed in world.
    const dirWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(slider.getWorldQuaternion(new THREE.Quaternion()));
    expectVec(worldPos(slider), w0.clone().addScaledVector(dirWorld, 0.25), 1e-7);
  });

  it("fixed joints stay at rest", () => {
    const { scene, bracket } = makeScene();
    const poser = createPoser(scene, makeDoc());
    const p = bracket.position.clone();
    poser.apply({ bracket_mount: 5 });
    expectVec(bracket.position, p);
    expectQuat(bracket.quaternion, new THREE.Quaternion());
  });

  it("never accumulates: always computed from rest", () => {
    const { scene, arm, slider } = makeScene();
    const poser = createPoser(scene, makeDoc());
    poser.apply({ arm_pivot: 0.4, slide: 0.1 });
    const q1 = arm.quaternion.clone();
    const p1 = slider.position.clone();
    poser.apply({ arm_pivot: 0.4, slide: 0.1 });
    expectQuat(arm.quaternion, q1);
    expectVec(slider.position, p1);

    // a then b == b alone
    poser.apply({ arm_pivot: -0.3, slide: 0.2 });
    poser.apply({ arm_pivot: 1.1, slide: 0.05 });
    const fresh = makeScene();
    createPoser(fresh.scene, makeDoc()).apply({ arm_pivot: 1.1, slide: 0.05 });
    expectQuat(arm.quaternion, fresh.arm.quaternion);
    expectVec(slider.position, fresh.slider.position);
  });

  it("reset and missing values return to rest", () => {
    const { scene, arm, slider } = makeScene();
    const restQ = arm.quaternion.clone();
    const restP = slider.position.clone();
    const poser = createPoser(scene, makeDoc());
    poser.apply({ arm_pivot: 1, slide: 0.2 });
    poser.apply({ slide: 0.2 });
    expectQuat(arm.quaternion, restQ);
    poser.reset();
    expectVec(slider.position, restP);
  });

  it("pose() applies values as given, however far out: a slide at 5 m moves 5 m, an arm at 7 rad turns 7 rad", () => {
    const { scene, arm, slider } = makeScene();
    const restQ = arm.quaternion.clone();
    const restP = slider.position.clone();
    const poser = createPoser(scene, makeDoc());
    const values = poser.pose({ arm_pivot: 7, slide: 5 });
    expect(values.arm_pivot).toBe(7);
    expect(values.slide).toBe(5);
    expectQuat(
      arm.quaternion,
      restQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 7))
    );
    const dir = new THREE.Vector3(0, 1, 0).applyQuaternion(poser.targets.get("slide")!.restQuaternion);
    expectVec(slider.position, restP.clone().addScaledVector(dir, 5));
    expect(slider.position.distanceTo(restP)).toBeCloseTo(5, 12);

    poser.pose({ slide: -2 });
    expectVec(slider.position, restP.clone().addScaledVector(dir, -2));
  });

  it("pose() leaves a fixed joint at rest whatever its input, and a joint without an input at rest", () => {
    const { scene, arm, bracket } = makeScene();
    const restQ = arm.quaternion.clone();
    const restBracket = bracket.position.clone();
    const poser = createPoser(scene, makeDoc());
    expect(poser.pose({ bracket_mount: 3, slide: 0.1 })).toEqual({ arm_pivot: 0, slide: 0.1, bracket_mount: 0 });
    expectVec(bracket.position, restBracket);
    expectQuat(bracket.quaternion, new THREE.Quaternion());
    expectQuat(arm.quaternion, restQ);
  });

  it("pose() moves each stage of an older file's elevator group by its own value: the groups are ignored", () => {
    const { scene, base, nodes } = makeElevatorScene();
    const carriage0 = worldPos(nodes[2]!);
    const up = new THREE.Vector3(0, 1, 0); // robot +Z in the three.js world
    const doc = elevatorDoc("continuous") as unknown as Record<string, unknown> & {
      joints: Record<string, Record<string, unknown>>;
    };
    delete doc.elevators;
    for (const j of Object.values(doc.joints)) {
      delete j.limit_min;
      delete j.limit_max;
      j.kind = "elevator_stage";
      j.group = "elevator";
    }
    doc.groups = {
      elevator: {
        kind: "elevator",
        staging: "continuous",
        stages: ["elevator_stage1", "elevator_stage2", "elevator_stage3"],
        inputs: { height: { units: "m", range: [0, 0.6] } },
      },
    };
    const old = doc as unknown as RobotJoints;

    expect(docProblems(old)).toEqual([]);
    const poser = createPoser(scene, old);
    expect(poser.problems).toEqual([]);

    const values = { elevator_stage1: 0.1, elevator_stage2: 0.2, elevator_stage3: 0.3 };
    expect(poser.pose(values, { elevator: 0.5 })).toEqual(values);
    scene.updateMatrixWorld(true);
    expectVec(
      worldPos(nodes[0]!),
      worldPos(base)
        .add(new THREE.Vector3(0.01, 0.05, 0))
        .addScaledVector(up, 0.1),
      1e-12
    );
    expectVec(worldPos(nodes[2]!), carriage0.clone().addScaledVector(up, 0.6), 1e-12);

    // only the carriage stage: the two outer stages stay down
    poser.pose({ elevator_stage3: 0.25 });
    scene.updateMatrixWorld(true);
    expectVec(worldPos(nodes[1]!), new THREE.Vector3(0.03, 0.1, 0), 1e-12);
    expectVec(worldPos(nodes[2]!), carriage0.clone().addScaledVector(up, 0.25), 1e-12);
  });

  it("pose() moves the stage nodes of a continuous elevator from one elevator value, the final stage first", () => {
    const { scene, nodes } = makeElevatorScene();
    const rest = nodes.map(worldPos);
    const up = new THREE.Vector3(0, 1, 0);
    const doc = elevatorDoc("continuous");
    expect(docProblems(doc)).toEqual([]);
    const poser = createPoser(scene, doc);
    expect(poser.problems).toEqual([]);
    const at = (value: number, stageInputs: Record<string, number> = {}) => {
      const values = poser.pose(stageInputs, { elevator: value });
      scene.updateMatrixWorld(true);
      return values;
    };
    // stage limits 0 to 0.3, 0 to 0.3, 0 to 0.2 m: the carriage takes the first 0.2 m
    expect(at(0.15)).toEqual({ elevator_stage1: 0, elevator_stage2: 0, elevator_stage3: 0.15 });
    expectVec(worldPos(nodes[0]!), rest[0]!, 1e-12);
    expectVec(worldPos(nodes[1]!), rest[1]!, 1e-12);
    expectVec(worldPos(nodes[2]!), rest[2]!.clone().addScaledVector(up, 0.15), 1e-12);
    // then stage 2, whatever the stages' own inputs say
    const values = at(0.35, { elevator_stage1: 9, elevator_stage2: 9, elevator_stage3: 9 });
    expect(values.elevator_stage1).toBe(0);
    expect(values.elevator_stage2).toBeCloseTo(0.15, 12);
    expect(values.elevator_stage3).toBe(0.2);
    expectVec(worldPos(nodes[0]!), rest[0]!, 1e-12);
    expectVec(worldPos(nodes[1]!), rest[1]!.clone().addScaledVector(up, 0.15), 1e-12);
    expectVec(worldPos(nodes[2]!), rest[2]!.clone().addScaledVector(up, 0.35), 1e-12);
    // and stops at the top: 0.8 m in all
    at(2);
    expectVec(worldPos(nodes[0]!), rest[0]!.clone().addScaledVector(up, 0.3), 1e-12);
    expectVec(worldPos(nodes[2]!), rest[2]!.clone().addScaledVector(up, 0.8), 1e-12);
    // without an elevator value every stage is back at the pose in the CAD
    poser.pose({ elevator_stage3: 0.1 });
    scene.updateMatrixWorld(true);
    nodes.forEach((n, i) => expectVec(worldPos(n), rest[i]!, 1e-12));
  });

  it("pose() moves every stage of a cascade elevator the same distance", () => {
    const { scene, nodes } = makeElevatorScene();
    const rest = nodes.map(worldPos);
    const up = new THREE.Vector3(0, 1, 0);
    const poser = createPoser(scene, elevatorDoc("cascade"));
    poser.pose({}, { elevator: 0.3 });
    scene.updateMatrixWorld(true);
    nodes.forEach((n, i) => expectVec(worldPos(n), rest[i]!.clone().addScaledVector(up, 0.1 * (i + 1)), 1e-12));
    // the carriage (max 0.2) stops them all: 3 x 0.2
    poser.pose({}, { elevator: 1 });
    scene.updateMatrixWorld(true);
    expectVec(worldPos(nodes[2]!), rest[2]!.clone().addScaledVector(up, 0.6), 1e-12);
  });

  it("reports missing nodes and still poses the rest", () => {
    const { scene, slider } = makeScene();
    const doc = makeDoc();
    doc.links.arm!.node = "arm_typo";
    doc.joints.ghost = { type: "revolute", parent: "base", child: "nowhere", axis: [0, 0, 1] };
    const poser = createPoser(scene, doc);
    expect(poser.missing).toEqual([
      { joint: "arm_pivot", link: "arm", node: "arm_typo" },
      { joint: "ghost", link: "nowhere", node: undefined },
    ]);
    expect(poser.problems.join("\n")).toMatch(/arm_pivot.*arm_typo.*not found/);
    expect(poser.problems.join("\n")).toMatch(/ghost.*nowhere.*not in links/);
    expect(poser.targets.has("arm_pivot")).toBe(false);
    const restP = slider.position.clone();
    expect(() => poser.pose({ arm_pivot: 1, slide: 0.1 })).not.toThrow();
    expect(slider.position.distanceTo(restP)).toBeCloseTo(0.1, 12);
  });

  it("normalizes non-unit axes and rejects zero axes", () => {
    const { scene, arm } = makeScene();
    const doc = makeDoc();
    doc.joints.arm_pivot!.axis = [0, 0, 2];
    doc.joints.slide!.axis = [0, 0, 0];
    const restQ = arm.quaternion.clone();
    const poser = createPoser(scene, doc);
    expect(poser.problems).toEqual([expect.stringMatching(/slide.*zero/)]);
    poser.apply({ arm_pivot: 0.5 });
    expectQuat(
      arm.quaternion,
      restQ.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.5))
    );
  });
});

describe("docProblems before posing", () => {
  it("so that a bad elevator is caught before posing, which would throw on it", () => {
    const { scene } = makeElevatorScene();
    const doc = elevatorDoc("continuous");
    doc.elevators!.elevator!.type = "telescoping" as ElevatorType;
    expect(docProblems(doc)).not.toEqual([]);
    expect(() => createPoser(scene, doc).pose({}, { elevator: 0.1 })).toThrow(/telescoping/);
  });
});

// ------------------------------------------------------------------ real exporter output

// The fixture samples/single-joint is the post-processor's real output (cad-export's samples/single-joint/robot,
// kept in sync there by tests/test_pipeline.py). Set CAD_EXPORT_SAMPLE_DIR to run these tests on another build.
const sampleDir = process.env.CAD_EXPORT_SAMPLE_DIR
  ? path.resolve(process.env.CAD_EXPORT_SAMPLE_DIR)
  : fixture("samples/single-joint");
// <name>.glb + <name>.rig.json, or robot.glb + robot.joints.json from before 2026-12-11 (exportFiles)
const { glb: sampleGlb, doc: sampleDoc } = exportFiles(sampleDir);

describe(`exported sample (${sampleDir})`, () => {
  it("exists (these tests must run, not skip)", () => {
    expect(fs.existsSync(sampleGlb), sampleGlb).toBe(true);
    expect(fs.existsSync(sampleDoc), sampleDoc).toBe(true);
  });

  async function load() {
    const { scene } = await loadGlb(readArrayBuffer(sampleGlb));
    const doc = JSON.parse(fs.readFileSync(sampleDoc, "utf8")) as RobotJoints;
    return { root: scene, doc };
  }

  it("has a valid doc, a root node (found by its extras) and every link node", async () => {
    const { root, doc } = await load();
    expect(docProblems(doc)).toEqual([]);
    const robot = findRootNode(root);
    expect(robot, "robot root node").toBeDefined();
    expectQuat(robot!.quaternion, new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2), 1e-6);
    for (const [name, link] of Object.entries(doc.links)) {
      expect(findNode(root, link.node), `link ${name} node ${link.node}`).toBeDefined();
    }
    expect(createPoser(root, doc).problems).toEqual([]);
  });

  it("posing the first revolute joint +90 deg rotates its mesh about the pivot", async () => {
    const { root, doc } = await load();
    const entry = Object.entries(doc.joints).find(([, j]) => j.type === "revolute");
    expect(entry, "sample has a revolute joint").toBeDefined();
    const [jointName, joint] = entry!;
    const node = findNode(root, doc.links[joint.child]!.node)!;

    // A child mesh vertex: the one farthest from the joint axis, over every mesh node of the link.
    const meshes = visualMeshes(root, doc, joint.child);

    const pivot = worldPos(node);
    const axisWorld = new THREE.Vector3()
      .fromArray(joint.axis)
      .normalize()
      .applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion()));
    let best: { mesh: THREE.Mesh; local: THREE.Vector3; world: THREE.Vector3; r: number } | null = null;
    for (const mesh of meshes) {
      const pos = mesh.geometry.getAttribute("position");
      for (let i = 0; i < pos.count; i++) {
        const local = new THREE.Vector3().fromBufferAttribute(pos, i);
        const world = local.clone().applyMatrix4(mesh.matrixWorld);
        const rel = world.clone().sub(pivot);
        const r = rel
          .clone()
          .sub(axisWorld.clone().multiplyScalar(rel.dot(axisWorld)))
          .length();
        if (!best || r > best.r) best = { mesh, local, world, r };
      }
    }
    expect(best!.r, "vertex off the joint axis").toBeGreaterThan(1e-3);

    const poser = createPoser(root, doc);
    poser.apply({ [jointName]: Math.PI / 2 });
    root.updateMatrixWorld(true);

    const scale = Math.max(1, best!.world.length());
    expectVec(worldPos(node), pivot, 1e-6 * scale);
    const moved = best!.local.clone().applyMatrix4(best!.mesh.matrixWorld);
    const expected = best!.world
      .clone()
      .sub(pivot)
      .applyAxisAngle(axisWorld, Math.PI / 2)
      .add(pivot);
    expectVec(moved, expected, 1e-5 * scale);
  });
});

// ------------------------------------------------------------------ helpers for exported GLBs (samples/*, real exports)

/**
 * Load the model and rig file of `<dir>` (`<name>.glb` + `<name>.rig.json`, or `robot.glb` + `robot.joints.json`:
 * exportFiles), or the two files given; fails (not skips) when either file is missing. A Draco compressed model gets
 * the viewer's Draco loader (testsupport.ts), as in main.ts.
 */
async function loadExport(dir: string, glbPath = exportFiles(dir).glb, docPath = exportFiles(dir).doc) {
  expect(fs.existsSync(glbPath), glbPath).toBe(true);
  expect(fs.existsSync(docPath), docPath).toBe(true);
  const { scene } = await loadGlb(readArrayBuffer(glbPath));
  const doc = JSON.parse(fs.readFileSync(docPath, "utf8")) as RobotJoints;
  return { root: scene, doc };
}

/** A node's name in the glb (GLTFLoader keeps it in userData.name; .name may be de-duplicated). */
const nodeName = (o: THREE.Object3D) => String(o.userData.name ?? o.name);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether `child` (a child of the node of link `link`) is one of the link's mesh nodes (docs/format.md). A node of
 * the exporter says so in its extras (role "visual" and the link), whatever its name: in the default layout a part's
 * node is named by the part. Scenes built in these tests have no extras: there the merged layout's names count,
 * `<node>__visual` (the link's merged mesh) or `<node>__visual_<n>` (one placement of a shape stored once).
 */
function isVisualNode(child: THREE.Object3D, link: string, linkNode: string): boolean {
  const extras = child.userData.cad_export as { role?: unknown; link?: unknown } | undefined;
  if (extras?.role !== undefined) return extras.role === "visual" && extras.link === link;
  return new RegExp(`^${escapeRegExp(linkNode)}__visual(_\\d+)?$`).test(nodeName(child));
}

/**
 * The mesh nodes of one link: every mesh node below the link's node, at any depth (since 2026-12-11 parts sit inside
 * assembly nodes), but not inside the node of another link. Depth first, in the file's order.
 */
function linkMeshNodes(root: THREE.Object3D, doc: RobotJoints, link: string): Array<THREE.Object3D> {
  const name = doc.links[link]!.node;
  const node = findNode(root, name)!;
  const linkNodes = new Set(Object.values(doc.links).map((l) => findNode(root, l.node)));
  const out: Array<THREE.Object3D> = [];
  const visit = (o: THREE.Object3D) => {
    for (const child of o.children) {
      if (linkNodes.has(child)) continue;
      if (isVisualNode(child, link, name)) out.push(child);
      else visit(child);
    }
  };
  visit(node);
  return out;
}

/**
 * Visual meshes of one link: those of its mesh nodes, not the meshes of child links. A mesh node with one primitive
 * is a Mesh; with several, a Group of Meshes with other names.
 */
function visualMeshes(root: THREE.Object3D, doc: RobotJoints, link: string, required = true): Array<THREE.Mesh> {
  const out: Array<THREE.Mesh> = [];
  for (const child of linkMeshNodes(root, doc, link)) {
    child.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
    });
  }
  if (required) expect(out.length, `${link} visual meshes`).toBeGreaterThan(0);
  return out;
}

/** The nearest node above `o` whose extras mark it as a link node (the root node counts), or null. */
function linkNodeAbove(o: THREE.Object3D): THREE.Object3D | null {
  let p = o.parent;
  while (p && !isLinkExtras(p)) p = p.parent;
  return p;
}

interface Vertex {
  mesh: THREE.Mesh;
  local: THREE.Vector3;
  world: THREE.Vector3;
}

/** Vertices of a link (every one, or at most `maxPerMesh` evenly spread per mesh): mesh, local and current world position. */
function vertices(
  root: THREE.Object3D,
  doc: RobotJoints,
  link: string,
  maxPerMesh = Infinity,
  required = true
): Array<Vertex> {
  const out: Array<Vertex> = [];
  for (const mesh of visualMeshes(root, doc, link, required)) {
    const pos = mesh.geometry.getAttribute("position");
    const step = Math.max(1, Math.ceil(pos.count / maxPerMesh));
    for (let i = 0; i < pos.count; i += step) {
      const local = new THREE.Vector3().fromBufferAttribute(pos, i);
      out.push({ mesh, local, world: local.clone().applyMatrix4(mesh.matrixWorld) });
    }
  }
  return out;
}

/** Where a vertex is now (after posing and updateMatrixWorld). */
const now = (v: Vertex) => v.local.clone().applyMatrix4(v.mesh.matrixWorld);

/** World-space pivot and axis of a joint, read from its child node (the joint frame) at the current pose. */
function jointAxis(root: THREE.Object3D, doc: RobotJoints, joint: string) {
  const j = doc.joints[joint]!;
  const node = findNode(root, doc.links[j.child]!.node)!;
  const pivot = worldPos(node);
  const axis = new THREE.Vector3()
    .fromArray(j.axis)
    .normalize()
    .applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion()));
  return { node, pivot, axis };
}

const turn = (v: THREE.Vector3, about: { pivot: THREE.Vector3; axis: THREE.Vector3 }, a: number) =>
  v.clone().sub(about.pivot).applyAxisAngle(about.axis, a).add(about.pivot);

// ------------------------------------------------------------------ nested joints: samples/double-joint

// samples/double-joint/robot comes from a fake CAD tree in the current convention (Arm.SLDASM with
// REVOLUTE_shoulder, containing Forearm.SLDASM with REVOLUTE_elbow) planned by the exporter's real plan layer and
// built by the post-processor (kept in sync by tests/test_pipeline.py).
const doubleDir = fixture("samples/double-joint");

describe(`nested joints (${doubleDir})`, () => {
  const TOLV = 1e-5; // float32 vertices, ~1 m scale
  const load = () => loadExport(doubleDir);

  const A = 0.9; // shoulder
  const B = -1.3; // elbow

  it("is the expected nested structure", async () => {
    const { root, doc } = await load();
    expect(docProblems(doc)).toEqual([]);
    expect(createPoser(root, doc).problems).toEqual([]);
    expect(doc.links.shoulder!.parent).toBe("base");
    expect(doc.links.elbow!.parent).toBe("shoulder");
    expect([doc.joints.shoulder!.type, doc.joints.elbow!.type]).toEqual(["revolute", "revolute"]);
    // the elbow node hangs below the shoulder node in the GLB (directly, or inside assembly nodes since 2026-12-11)
    const { node: elbowNode } = jointAxis(root, doc, "elbow");
    expect(linkNodeAbove(elbowNode)).toBe(findNode(root, doc.links.shoulder!.node));
    expect(linkNodeAbove(elbowNode)!.userData.cad_export?.link).toBe("shoulder");
  });

  it("posing the shoulder turns the elbow pivot and every forearm vertex rigidly about the shoulder axis", async () => {
    const { root, doc } = await load();
    const sh = jointAxis(root, doc, "shoulder");
    const el0 = jointAxis(root, doc, "elbow");
    const fore = vertices(root, doc, "elbow");
    const upper = vertices(root, doc, "shoulder");
    expect(el0.pivot.clone().sub(sh.pivot).length(), "elbow pivot off the shoulder axis").toBeGreaterThan(0.1);

    createPoser(root, doc).apply({ shoulder: A });
    root.updateMatrixWorld(true);

    const el1 = jointAxis(root, doc, "elbow");
    expectVec(el1.pivot, turn(el0.pivot, sh, A), TOLV);
    expectVec(el1.axis, el0.axis.clone().applyAxisAngle(sh.axis, A), 1e-7);
    for (const v of [...fore, ...upper]) {
      expectVec(v.local.clone().applyMatrix4(v.mesh.matrixWorld), turn(v.world, sh, A), TOLV);
    }
    // the shoulder pivot itself stays put
    expectVec(jointAxis(root, doc, "shoulder").pivot, sh.pivot, TOLV);
  });

  it("posing the elbow leaves every upper-arm vertex unchanged and turns the forearm about the elbow axis", async () => {
    const { root, doc } = await load();
    const el = jointAxis(root, doc, "elbow");
    const upper = vertices(root, doc, "shoulder");
    const fore = vertices(root, doc, "elbow");

    createPoser(root, doc).apply({ elbow: B });
    root.updateMatrixWorld(true);

    for (const v of upper) expectVec(v.local.clone().applyMatrix4(v.mesh.matrixWorld), v.world, TOLV);
    for (const v of fore) expectVec(v.local.clone().applyMatrix4(v.mesh.matrixWorld), turn(v.world, el, B), TOLV);
    expectVec(jointAxis(root, doc, "elbow").pivot, el.pivot, TOLV);
  });

  it("the two joints compose: shoulder(A) after elbow(B), both about their rest axes", async () => {
    const { root, doc } = await load();
    const sh = jointAxis(root, doc, "shoulder");
    const el = jointAxis(root, doc, "elbow");
    const fore = vertices(root, doc, "elbow");
    const upper = vertices(root, doc, "shoulder");
    const base = vertices(root, doc, "base");

    createPoser(root, doc).apply({ shoulder: A, elbow: B });
    root.updateMatrixWorld(true);

    for (const v of fore) {
      expectVec(v.local.clone().applyMatrix4(v.mesh.matrixWorld), turn(turn(v.world, el, B), sh, A), TOLV);
    }
    for (const v of upper) expectVec(v.local.clone().applyMatrix4(v.mesh.matrixWorld), turn(v.world, sh, A), TOLV);
    for (const v of base) expectVec(v.local.clone().applyMatrix4(v.mesh.matrixWorld), v.world, TOLV);
    // and it is not the same as applying them the other way round about the rest axes (a real composition)
    const v0 = fore[fore.length - 1]!;
    const wrongOrder = turn(turn(v0.world, sh, A), el, B);
    expect(v0.local.clone().applyMatrix4(v0.mesh.matrixWorld).distanceTo(wrongOrder)).toBeGreaterThan(1e-3);
  });
});

// ------------------------------------------------------------------ a slide riding on a pivot: samples/arm-slide

// samples/arm-slide/robot comes from a fake CAD tree (Arm.SLDASM with REVOLUTE_arm_pivot, containing Slide.SLDASM
// with PRISMATIC_arm_extend and no properties: a slide along the arm) planned by the exporter's real
// plan layer and built by the post-processor (kept in sync by tests/test_pipeline.py).
const armSlideDir = fixture("samples/arm-slide");

describe(`a slide riding on a pivot (${armSlideDir})`, () => {
  const TOLV = 1e-5; // float32 vertices, ~1 m scale
  const A = 0.8; // arm_pivot, rad
  const D = 0.2; // arm_extend, m
  const load = () => loadExport(armSlideDir);

  /** Signed angle from a to b about the unit axis n, both taken perpendicular to n. */
  function angleAbout(a: THREE.Vector3, b: THREE.Vector3, n: THREE.Vector3): number {
    const pa = a.clone().addScaledVector(n, -a.dot(n));
    const pb = b.clone().addScaledVector(n, -b.dot(n));
    return Math.atan2(pa.clone().cross(pb).dot(n), pa.dot(pb));
  }

  /** Distance of p from the line through `about.pivot` along `about.axis`. */
  function offAxis(p: THREE.Vector3, about: { pivot: THREE.Vector3; axis: THREE.Vector3 }): number {
    const rel = p.clone().sub(about.pivot);
    return rel.addScaledVector(about.axis, -rel.dot(about.axis)).length();
  }

  it("is robot > base > arm_pivot > arm_extend: a revolute joint carrying a prismatic one", async () => {
    const { root, doc } = await load();
    expect(docProblems(doc)).toEqual([]);
    expect(createPoser(root, doc).problems).toEqual([]);
    // The link nodes from the root down to arm_extend's, by their `link` extras: the root node is base's node (since
    // 2026-12-11) or holds it (before, as a node "robot" of its own); assembly nodes may lie between.
    const chain: Array<string> = [];
    let top: THREE.Object3D | null = null;
    for (let o: THREE.Object3D | null = findNode(root, doc.links.arm_extend!.node)!; o && o !== root; o = o.parent) {
      if (isLinkExtras(o)) chain.unshift(String(o.userData.cad_export.link));
      top = o;
    }
    expect(chain).toEqual(["base", "arm_pivot", "arm_extend"]);
    expect(top).toBe(findRootNode(root));
    expect(Object.keys(doc.links).sort()).toEqual(["arm_extend", "arm_pivot", "base"]);
    expect(doc.links.arm_pivot!.parent).toBe("base");
    expect(doc.links.arm_extend!.parent).toBe("arm_pivot");
    const p = doc.joints.arm_pivot!;
    const e = doc.joints.arm_extend!;
    expect([p.type, p.parent, p.child]).toEqual(["revolute", "base", "arm_pivot"]);
    expect([e.type, e.parent, e.child]).toEqual(["prismatic", "arm_pivot", "arm_extend"]);
    expect(e.axis).toEqual([0, 0, 1]);
    // the slide points along the arm, away from the pivot
    const pv = jointAxis(root, doc, "arm_pivot");
    const sl = jointAxis(root, doc, "arm_extend");
    expect(Math.abs(sl.axis.dot(pv.axis)), "slide axis perpendicular to the pivot axis").toBeLessThan(1e-6);
    expect(sl.axis.dot(sl.pivot.clone().sub(pv.pivot)), "slide points away from the pivot").toBeGreaterThan(0.05);
  });

  it("arm_extend = d moves every slide vertex by d along the slide's axis and leaves the arm and base alone", async () => {
    const { root, doc } = await load();
    const sl = jointAxis(root, doc, "arm_extend");
    // the joint axis is the slide node's local Z at rest, expressed in world
    const localZ = new THREE.Vector3(0, 0, 1).transformDirection(sl.node.matrixWorld);
    expectVec(sl.axis, localZ, 1e-7); // float32 quaternions in the glb: not exactly unit
    const slide = vertices(root, doc, "arm_extend");
    const others = [...vertices(root, doc, "arm_pivot"), ...vertices(root, doc, "base")];
    const restQ = sl.node.getWorldQuaternion(new THREE.Quaternion());

    createPoser(root, doc).apply({ arm_extend: D });
    root.updateMatrixWorld(true);

    for (const v of slide) expectVec(now(v), v.world.clone().addScaledVector(sl.axis, D), TOLV);
    for (const v of others) expectVec(now(v), v.world, TOLV);
    expectQuat(sl.node.getWorldQuaternion(new THREE.Quaternion()), restQ, 1e-9); // slides, does not turn
    expectVec(jointAxis(root, doc, "arm_extend").axis, sl.axis, 1e-9);
  });

  it("arm_pivot = a turns every slide vertex rigidly about the pivot axis, and the slide axis with it", async () => {
    const { root, doc } = await load();
    const pv = jointAxis(root, doc, "arm_pivot");
    const sl0 = jointAxis(root, doc, "arm_extend");
    const slide = vertices(root, doc, "arm_extend");
    const tube = vertices(root, doc, "arm_pivot");
    const base = vertices(root, doc, "base");

    createPoser(root, doc).apply({ arm_pivot: A });
    root.updateMatrixWorld(true);

    for (const v of [...slide, ...tube]) {
      const p = now(v);
      expectVec(p, turn(v.world, pv, A), TOLV);
      const r = offAxis(v.world, pv);
      expect(Math.abs(offAxis(p, pv) - r), "distance to the pivot axis").toBeLessThanOrEqual(TOLV);
      if (r > 1e-3) {
        const ang = angleAbout(v.world.clone().sub(pv.pivot), p.clone().sub(pv.pivot), pv.axis);
        expect(Math.abs(ang - A), "angle about the pivot axis").toBeLessThanOrEqual(1e-4);
      }
      // the component along the axis does not change either
      expect(Math.abs(p.clone().sub(v.world).dot(pv.axis))).toBeLessThanOrEqual(TOLV);
    }
    for (const v of base) expectVec(now(v), v.world, TOLV);
    const sl1 = jointAxis(root, doc, "arm_extend");
    expectVec(sl1.axis, sl0.axis.clone().applyAxisAngle(pv.axis, A), 1e-7);
    expect(Math.abs(angleAbout(sl0.axis, sl1.axis, pv.axis) - A)).toBeLessThanOrEqual(1e-7);
    expectVec(sl1.pivot, turn(sl0.pivot, pv, A), 1e-7);
    expectVec(jointAxis(root, doc, "arm_pivot").pivot, pv.pivot, 1e-9);
  });

  it("both at once equal 'slide first, then turn', in any order, without accumulating", async () => {
    const { root, doc } = await load();
    const pv = jointAxis(root, doc, "arm_pivot");
    const sl = jointAxis(root, doc, "arm_extend");
    const slide = vertices(root, doc, "arm_extend");
    const tube = vertices(root, doc, "arm_pivot");
    const poser = createPoser(root, doc);
    const snapshot = () => {
      root.updateMatrixWorld(true);
      return slide.map(now);
    };

    poser.apply({ arm_extend: D });
    const extended = snapshot();
    poser.apply({ arm_pivot: A, arm_extend: D });
    const both = snapshot();
    slide.forEach((v, i) => {
      expectVec(both[i]!, turn(extended[i]!, pv, A), TOLV);
      expectVec(both[i]!, turn(v.world.clone().addScaledVector(sl.axis, D), pv, A), TOLV);
    });
    for (const v of tube) expectVec(now(v), turn(v.world, pv, A), TOLV); // the tube ignores the slide
    // "turn first, then slide along the REST axis" is a different place (a real composition)
    const v0 = slide[0]!;
    expect(both[0]!.distanceTo(turn(v0.world, pv, A).addScaledVector(sl.axis, D))).toBeGreaterThan(1e-2);

    // the order of the calls and of the keys does not matter, and nothing accumulates
    const sequences: Array<Array<Record<string, number>>> = [
      [{ arm_pivot: A }, { arm_pivot: A, arm_extend: D }],
      [{ arm_extend: D }, { arm_extend: D, arm_pivot: A }],
      [
        { arm_pivot: -0.4, arm_extend: 0.3 },
        { arm_extend: D, arm_pivot: A },
        { arm_extend: D, arm_pivot: A },
      ],
      [{ arm_pivot: A, arm_extend: D }, {}, { arm_pivot: A, arm_extend: D }],
    ];
    for (const steps of sequences) {
      for (const s of steps) poser.apply(s);
      snapshot().forEach((p, i) => expectVec(p, both[i]!, 1e-9));
    }
    poser.reset();
    snapshot().forEach((p, i) => expectVec(p, slide[i]!.world, 1e-9));
  });

  it("pose() applies values as given: the slide at 5 m moves 5 m, the arm at 7 rad turns 7 rad", async () => {
    const { root, doc } = await load();
    const sl = jointAxis(root, doc, "arm_extend");
    const pv = jointAxis(root, doc, "arm_pivot");
    const slide = vertices(root, doc, "arm_extend");
    const poser = createPoser(root, doc);

    expect(poser.pose({ arm_extend: 5 })).toEqual({ arm_extend: 5, arm_pivot: 0 });
    root.updateMatrixWorld(true);
    for (const v of slide) expectVec(now(v), v.world.clone().addScaledVector(sl.axis, 5), TOLV);

    expect(poser.pose({ arm_extend: -0.1, arm_pivot: 7 })).toEqual({ arm_extend: -0.1, arm_pivot: 7 });
    root.updateMatrixWorld(true);
    for (const v of slide) expectVec(now(v), turn(v.world.clone().addScaledVector(sl.axis, -0.1), pv, 7), TOLV);
  });

  it("loads this sample as an older export wrote it (with limits): they are not applied", async () => {
    const { root, doc } = await load();
    // the limits the post-processor wrote into this fixture before the format dropped them
    const old = structuredClone(doc) as RobotJoints & { joints: Record<string, { limits?: Array<number> }> };
    old.joints.arm_pivot!.limits = [-0.523598775598, 1.745329251994];
    old.joints.arm_extend!.limits = [0.0, 0.3048];
    expect(docProblems(old)).toEqual([]);
    const poser = createPoser(root, old);
    expect(poser.problems).toEqual([]);
    const sl = jointAxis(root, old, "arm_extend");
    const slide = vertices(root, old, "arm_extend");
    expect(poser.pose({ arm_extend: 0.5, arm_pivot: 3 })).toEqual({ arm_extend: 0.5, arm_pivot: 3 });
    poser.pose({ arm_extend: 0.5 });
    root.updateMatrixWorld(true);
    for (const v of slide) expectVec(now(v), v.world.clone().addScaledVector(sl.axis, 0.5), TOLV);
  });
});

// ------------------------------------------------------------------ every joint of every export moves only its subtree, rigidly

/**
 * Pose each joint that moves, one at a time, and check that its subtree (link nodes and every vertex of their mesh
 * nodes, at most 200 per mesh) moves by the joint's motion about its rest axis, and nothing else moves.
 */
function expectEachJointMovesOnlyItsSubtree(root: THREE.Object3D, doc: RobotJoints): void {
  expect(docProblems(doc)).toEqual([]);
  const poser = createPoser(root, doc);
  expect(poser.problems).toEqual([]);

  const linkNames = Object.keys(doc.links);
  const nodes = new Map(linkNames.map((l) => [l, findNode(root, doc.links[l]!.node)] as const));
  for (const [l, n] of nodes) expect(n, `link ${l} node ${doc.links[l]!.node}`).toBeDefined();
  const children = new Map<string, Array<string>>();
  for (const [l, link] of Object.entries(doc.links)) {
    if (link.parent !== null) children.set(link.parent, [...(children.get(link.parent) ?? []), l]);
  }
  const subtree = (top: string) => {
    const out = new Set<string>();
    const stack = [top];
    while (stack.length) {
      const l = stack.pop()!;
      if (out.has(l)) continue;
      out.add(l);
      stack.push(...(children.get(l) ?? []));
    }
    return out;
  };

  poser.reset();
  root.updateMatrixWorld(true);
  const rest = new Map(linkNames.map((l) => [l, nodes.get(l)!.matrixWorld.clone()] as const));
  const verts = new Map(linkNames.map((l) => [l, vertices(root, doc, l, 200, false)] as const));
  const scale = Math.max(1, ...[...rest.values()].map((m) => new THREE.Vector3().setFromMatrixPosition(m).length()));

  const moving = Object.entries(doc.joints).filter(([, j]) => j.type !== "fixed");
  expect(moving.length, "joints that move").toBeGreaterThan(0);
  for (const [name, j] of moving) {
    const v = 0.6; // rad or m
    // the motion in world space, from the child node (the joint frame) at rest
    const W0 = rest.get(j.child)!;
    const pivot = new THREE.Vector3().setFromMatrixPosition(W0);
    const axis = new THREE.Vector3().fromArray(j.axis).transformDirection(W0);
    const motion =
      j.type === "revolute" || j.type === "continuous" // a continuous joint's value is its angle here
        ? new THREE.Matrix4()
            .makeTranslation(pivot.x, pivot.y, pivot.z)
            .multiply(new THREE.Matrix4().makeRotationAxis(axis, v))
            .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z))
        : new THREE.Matrix4().makeTranslation(axis.x * v, axis.y * v, axis.z * v);
    const moved = subtree(j.child);

    poser.apply({ [name]: v });
    root.updateMatrixWorld(true);
    for (const l of linkNames) {
      const inside = moved.has(l);
      const want = inside ? motion.clone().multiply(rest.get(l)!) : rest.get(l)!;
      const got = nodes.get(l)!.matrixWorld.elements;
      const err = Math.max(...want.elements.map((x, i) => Math.abs(x - got[i]!)));
      expect(
        err,
        `${name} = ${v}: link ${l} node (${inside ? "moves with" : "stays put for"} the joint)`
      ).toBeLessThanOrEqual(1e-7 * scale);
      for (const p of verts.get(l)!) {
        const target = inside ? p.world.clone().applyMatrix4(motion) : p.world;
        const d = now(p).distanceTo(target);
        if (d > 1e-6 * scale) expect(d, `${name} = ${v}: a vertex of link ${l}`).toBeLessThanOrEqual(1e-6 * scale);
      }
    }
    poser.reset();
  }
  root.updateMatrixWorld(true);
  for (const l of linkNames) {
    const err = Math.max(...rest.get(l)!.elements.map((x, i) => Math.abs(x - nodes.get(l)!.matrixWorld.elements[i]!)));
    expect(err, `link ${l} back at rest`).toBeLessThanOrEqual(1e-12 * scale);
  }
}

// Runs on the committed samples and, when CAD_EXPORT_CHECK_DIR is set, on that export folder too (a real robot,
// uncompressed: Draco files are the viewer's to test):
//   $env:CAD_EXPORT_CHECK_DIR="C:\path\to\build\robot"; pnpm vitest run --project @2702rebels/rig3d
const sampleRobot = (name: string) => fixture(`samples/${name}`);
// Written by the Python code with --remove-hidden (hidden_box_raw in tests/test_hidden.py, which checks both files
// against a fresh build): see "pieces that can never be seen, left out" below.
const hiddenFixture = fixture("vectors/hidden-box.glb");
const hiddenDoc = fixture("vectors/hidden-box.rig.json");
/**
 * A rig file as `post --parts merged` writes it for the same raw export: the same file except that every
 * link's node is named by the link (since 2026-12-11 the default layout names link nodes by their component and the
 * root link's node by the CAD file, so the two files differ in `node` only). A file of before is returned as it is.
 */
function asMerged(doc: RobotJoints): RobotJoints {
  const out = structuredClone(doc);
  for (const [name, link] of Object.entries(out.links)) link.node = name;
  return out;
}

const checks: Array<{ label: string; glb: string; doc: string; real?: boolean; merged?: boolean }> = [
  ...[sampleRobot("single-joint"), doubleDir, armSlideDir, sampleRobot("elevator")].map((dir) => ({
    label: dir,
    ...exportFiles(dir),
  })),
  { label: hiddenFixture, glb: hiddenFixture, doc: hiddenDoc },
  // The same files in the merged layout (post --parts merged), with the same rig file but for the link
  // nodes' names (asMerged): tests/test_parts.py keeps them byte for byte what --parts merged writes.
  ...["single-joint", "double-joint", "arm-slide", "elevator"].map((name) => {
    const glb = fixture(`vectors/merged/sample-${name}.glb`);
    return { label: glb, glb, doc: exportFiles(sampleRobot(name)).doc, merged: true };
  }),
  {
    label: fixture("vectors/merged/hidden-box.glb"),
    glb: fixture("vectors/merged/hidden-box.glb"),
    doc: hiddenDoc,
    merged: true,
  },
  ...(process.env.CAD_EXPORT_CHECK_DIR
    ? [path.resolve(process.env.CAD_EXPORT_CHECK_DIR)].map((dir) => ({
        label: dir,
        ...exportFiles(dir),
        real: true,
      }))
    : []),
];

for (const check of checks) {
  const timeout = check.real ? 600_000 : 30_000; // loading a 100 MB robot.glb takes a while

  describe(`every joint moves only its subtree, rigidly (${check.label})`, () => {
    it("has its model and rig file", () => {
      expect(fs.existsSync(check.glb), check.glb).toBe(true);
      expect(fs.existsSync(check.doc), check.doc).toBe(true);
    });

    it(
      "posing one joint moves its subtree by the joint's motion about its rest axis and nothing else",
      async () => {
        const { root, doc } = await loadExport("", check.glb, check.doc);
        expectEachJointMovesOnlyItsSubtree(root, check.merged ? asMerged(doc) : doc);
      },
      timeout
    );

    it(
      "draws as many triangles as its robot node says, and every mesh node is a visual node of a link",
      async () => {
        const { scene } = await loadGlb(readArrayBuffer(check.glb));
        const read = JSON.parse(fs.readFileSync(check.doc, "utf8")) as RobotJoints;
        const doc = check.merged ? asMerged(read) : read;
        const extras = findRootNode(scene)?.userData.cad_export as { triangles?: number } | undefined;
        if (!check.real) expect(extras?.triangles, "robot node triangles").toBe(countTriangles(scene));
        // Every node with a mesh hangs below its link's node, which its extras name: the nearest link node above it is
        // that one (directly, or through assembly nodes since 2026-12-11), so nothing is left out of the vertex checks
        // above. The same holds for an assembly node. Mesh nodes may come before or after link nodes.
        let meshNodes = 0;
        const ofLink = new Map(Object.keys(doc.links).map((l) => [l, new Set(linkMeshNodes(scene, doc, l))] as const));
        scene.traverse((o) => {
          const role = o.userData.cad_export?.role;
          if (role !== "visual" && role !== "assembly") return;
          const link = String(o.userData.cad_export.link);
          expect(doc.links[link], `${nodeName(o)}: link ${link} is in robot.joints.json`).toBeDefined();
          expect(linkNodeAbove(o), `${nodeName(o)}: the nearest link node above it is the node of link ${link}`).toBe(
            findNode(scene, doc.links[link]!.node)
          );
          if (role === "assembly") {
            expect((o as THREE.Mesh).isMesh ?? false, `${nodeName(o)}: an assembly node has no mesh`).toBe(false);
            expect(
              o.matrix.equals(new THREE.Matrix4()),
              `${nodeName(o)}: an assembly node does not move what is in it`
            ).toBe(true);
            return;
          }
          meshNodes++;
          expect(isVisualNode(o, link, doc.links[link]!.node)).toBe(true);
          expect(ofLink.get(link)!.has(o), `${nodeName(o)}: one of the mesh nodes of link ${link}`).toBe(true);
        });
        expect(meshNodes, "mesh nodes").toBeGreaterThan(0);
      },
      timeout
    );
  });
}

// ------------------------------------------------------------------ mirrored frames (docs/raw-format.md: det < 0 -> node matrix)

describe("mirrored link frames", () => {
  /** robot > base > arm, where `arm` (or `base`) is loaded from a det < 0 matrix the way GLTFLoader does it. */
  function makeMirrored(mirror: "child" | "parent", axis: [number, number, number]) {
    const scene = new THREE.Group();
    const robot = new THREE.Group();
    robot.name = "robot";
    robot.quaternion.set(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
    scene.add(robot);
    const reflect = new THREE.Matrix4().makeScale(1, -1, 1); // reflection through the XZ plane
    const rigid = (p: THREE.Vector3, axisDir: THREE.Vector3, ang: number) =>
      new THREE.Matrix4().compose(
        p,
        new THREE.Quaternion().setFromAxisAngle(axisDir.normalize(), ang),
        new THREE.Vector3(1, 1, 1)
      );

    const base = new THREE.Group();
    base.name = "base";
    const baseM = rigid(new THREE.Vector3(0.05, 0.02, 0), new THREE.Vector3(0, 0, 1), 0.3);
    if (mirror === "parent") baseM.multiply(reflect);
    base.applyMatrix4(baseM);
    robot.add(base);

    const arm = new THREE.Group();
    arm.name = "arm";
    const armM = rigid(new THREE.Vector3(0.2, -0.1, 0.4), new THREE.Vector3(1, 1, 0.5), 0.7);
    if (mirror === "child") armM.multiply(reflect);
    arm.applyMatrix4(armM);
    base.add(arm);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute([0.5, 0.1, 0.05], 3));
    const mesh = new THREE.Mesh(geom);
    mesh.name = "arm__visual";
    arm.add(mesh);

    const slider = new THREE.Group();
    slider.name = "slider";
    const sliderM = rigid(new THREE.Vector3(-0.1, 0.2, 0.05), new THREE.Vector3(0, 0, 1), Math.PI / 6);
    if (mirror === "child") sliderM.multiply(reflect);
    slider.applyMatrix4(sliderM);
    base.add(slider);

    scene.updateMatrixWorld(true);
    const doc = makeDoc();
    delete doc.links.bracket;
    delete doc.joints.bracket_mount;
    doc.joints.arm_pivot!.axis = axis;
    doc.joints.slide!.axis = axis;
    return { scene, robot, arm, mesh, slider, doc };
  }

  const cases: Array<[string, "child" | "parent", [number, number, number]]> = [
    ["mirrored child, axis X", "child", [1, 0, 0]],
    ["mirrored child, oblique axis", "child", [0.3, 0.5, 0.8]],
    ["mirrored parent, axis Z", "parent", [0, 0, 1]],
    ["mirrored parent, oblique axis", "parent", [0.3, -0.5, 0.8]],
  ];

  for (const [label, mirror, axis] of cases) {
    it(`${label}: revolute turns right-handed about the physical axis, about the pivot`, () => {
      const { scene, robot, arm, mesh, doc } = makeMirrored(mirror, axis);
      // Physical joint axis and pivot in the robot (WPILib) frame.
      const toRobot = () => new THREE.Matrix4().copy(robot.matrixWorld).invert().multiply(arm.matrixWorld);
      const W0 = toRobot();
      const pivot = new THREE.Vector3().setFromMatrixPosition(W0);
      const axisRobot = new THREE.Vector3().fromArray(axis).transformDirection(W0);
      const v = new THREE.Vector3(0.5, 0.1, 0.05);
      const meshToRobot = () => new THREE.Matrix4().copy(robot.matrixWorld).invert().multiply(mesh.matrixWorld);
      const v0 = v.clone().applyMatrix4(meshToRobot());

      const theta = 0.9;
      createPoser(scene, doc).apply({ arm_pivot: theta });
      scene.updateMatrixWorld(true);

      const v1 = v.clone().applyMatrix4(meshToRobot());
      expectVec(new THREE.Vector3().setFromMatrixPosition(toRobot()), pivot, 1e-7);
      const expected = v0.clone().sub(pivot).applyAxisAngle(axisRobot, theta).add(pivot);
      expectVec(v1, expected, 1e-6);
      // The posed local matrix is still rest * (a motion that fixes the joint axis): the axis stays put.
      expectVec(new THREE.Vector3().fromArray(axis).transformDirection(toRobot()), axisRobot, 1e-7);
    });

    it(`${label}: prismatic slides +axis in the physical frame`, () => {
      const { scene, robot, slider, doc } = makeMirrored(mirror, axis);
      const toRobot = () => new THREE.Matrix4().copy(robot.matrixWorld).invert().multiply(slider.matrixWorld);
      const W0 = toRobot();
      const p0 = new THREE.Vector3().setFromMatrixPosition(W0);
      const dir = new THREE.Vector3().fromArray(axis).transformDirection(W0);
      createPoser(scene, doc).apply({ slide: 0.2 });
      scene.updateMatrixWorld(true);
      expectVec(new THREE.Vector3().setFromMatrixPosition(toRobot()), p0.clone().addScaledVector(dir, 0.2), 1e-7);
    });
  }
});

// ------------------------------------------------------------------ GLBs built in the test

describe("an elevator in a glb", () => {
  // robot > base > stage1 > stage2 > carriage, the layout the exporter writes, each link with a visual mesh. The
  // stages are turned about their Z (the sliding direction) by different angles, so that each slides along its
  // own frame's Z, which points the same way for all three.
  const zTurn = (a: number) => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
  const gltfJson = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: "robot", rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], children: [1] },
      { name: "base", children: [2] },
      { name: "stage1", translation: [0.1, 0, 0.05], children: [3, 4] },
      { name: "stage1__visual", mesh: 0 },
      { name: "stage2", translation: [0, 0.02, 0.03], rotation: zTurn(0.4), children: [5, 6] },
      { name: "stage2__visual", mesh: 1 },
      { name: "carriage", translation: [0.01, 0, 0.04], rotation: zTurn(-0.2), children: [7] },
      { name: "carriage__visual", mesh: 2 },
    ],
    meshes: ["stage1", "stage2", "carriage"].map((name) => ({ name, primitives: [{ attributes: { POSITION: 0 } }] })),
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [0.3, 0.2, 0.5] }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36 }],
  };
  const pos = new Float32Array([0, 0, 0, 0.3, 0, 0, 0, 0.2, 0.5]);

  async function load(type: ElevatorType) {
    const gltf = await new GLTFLoader().parseAsync(packGlb(gltfJson, Buffer.from(pos.buffer)), "");
    gltf.scene.updateMatrixWorld(true);
    return { root: gltf.scene, doc: elevatorDoc(type) };
  }

  it("moves the vertices of each stage by the stage's share of one elevator value", async () => {
    const { root, doc } = await load("continuous");
    expect(docProblems(doc)).toEqual([]);
    const poser = createPoser(root, doc);
    expect(poser.problems).toEqual([]);
    const up = jointAxis(root, doc, "elevator_stage1").axis;
    expectVec(up, new THREE.Vector3(0, 1, 0), 1e-7); // robot +Z
    for (const j of ["elevator_stage2", "elevator_stage3"]) expectVec(jointAxis(root, doc, j).axis, up, 1e-7);
    const verts = ["stage1", "stage2", "carriage"].map((l) => vertices(root, doc, l));

    // limits 0.3, 0.3, 0.2 m, continuous: at 0.45 the carriage is at its 0.2 and stage 2 has taken 0.25
    const values = poser.pose({}, { elevator: 0.45 });
    root.updateMatrixWorld(true);
    expect(values.elevator_stage1).toBe(0);
    expect(values.elevator_stage2).toBeCloseTo(0.25, 12);
    expect(values.elevator_stage3).toBe(0.2);
    const moved = [0, 0.25, 0.45]; // each stage carries the stages it rides on
    verts.forEach((vs, i) =>
      vs.forEach((v) => expectVec(now(v), v.world.clone().addScaledVector(up, moved[i]!), 1e-6))
    );

    poser.pose({}, { elevator: 0 });
    root.updateMatrixWorld(true);
    for (const v of verts.flat()) expectVec(now(v), v.world, 1e-9);
  });

  it("moves every stage the same distance for a cascade elevator", async () => {
    const { root, doc } = await load("cascade");
    const poser = createPoser(root, doc);
    const up = jointAxis(root, doc, "elevator_stage1").axis;
    const verts = ["stage1", "stage2", "carriage"].map((l) => vertices(root, doc, l));
    poser.pose({ elevator_stage1: 5 }, { elevator: 0.45 });
    root.updateMatrixWorld(true);
    verts.forEach((vs, i) =>
      vs.forEach((v) => expectVec(now(v), v.world.clone().addScaledVector(up, 0.15 * (i + 1)), 1e-6))
    );
  });
});

// ------------------------------------------------------------------ GLTFLoader name de-duplication

describe("link node lookup", () => {
  it("finds the glTF node by its original name, not a mesh GLTFLoader renamed to collide with it", async () => {
    // Links "arm" and "arm_1". The arm's visual mesh is named "arm" (as the exporter names meshes after
    // links); GLTFLoader renames that mesh object to "arm_1", which collides with the link node "arm_1".
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const gltfJson = {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [
        { name: "robot", rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], children: [1] },
        { name: "base", children: [2] },
        { name: "arm", translation: [0.1, 0, 0.2], children: [3, 4] },
        { name: "arm__visual", mesh: 0 },
        { name: "arm_1", translation: [0.3, 0, 0], rotation: [0, 0, Math.sin(0.2), Math.cos(0.2)] },
      ],
      meshes: [{ name: "arm", primitives: [{ attributes: { POSITION: 0 } }, { attributes: { POSITION: 0 } }] }], // 2 primitives: a Group of Meshes
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      buffers: [{ byteLength: 36 }],
    };
    const gltf = await new GLTFLoader().parseAsync(packGlb(gltfJson, Buffer.from(pos.buffer)), "");
    const doc = makeDoc();
    doc.links = {
      base: { node: "base", parent: null },
      arm: { node: "arm", parent: "base", joint: "arm_pivot" },
      arm_1: { node: "arm_1", parent: "arm", joint: "wrist" },
    };
    doc.joints = {
      arm_pivot: { type: "revolute", parent: "base", child: "arm", axis: [0, 0, 1] },
      wrist: { type: "revolute", parent: "arm", child: "arm_1", axis: [0, 0, 1] },
    };
    const poser = createPoser(gltf.scene, doc);
    expect(poser.problems).toEqual([]);
    const wrist = poser.targets.get("wrist")!.node;
    expect((wrist as THREE.Mesh).isMesh ?? false).toBe(false);
    expect(wrist.userData.name).toBe("arm_1");
    expect(findNode(gltf.scene, "arm_1")).toBe(wrist);
    expect(findNode(gltf.scene, "nope")).toBeUndefined();
  });

  // A part's node is named by the part, and nothing stops a file from naming a part like a link or like the robot
  // node (the exporter gives such a part a fallback name; other files may not). The extras decide.
  async function partsNamedLikeLinks(partsFirst: boolean) {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const visual = (link: string) => ({ extras: { cad_export: { role: "visual", link } } });
    const linkExtras = (link: string, joint?: string) => ({
      extras: { cad_export: { link, ...(joint ? { joint } : {}) } },
    });
    const nodes = [
      {
        name: "robot",
        rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
        children: [1],
        extras: { cad_export: { format_version: 1 } },
      },
      { name: "base", children: partsFirst ? [2, 3, 4] : [4, 2, 3], ...linkExtras("base") },
      { name: "arm", mesh: 0, translation: [0.5, 0, 0], ...visual("base") }, // a part of base named "arm"
      { name: "robot", mesh: 0, translation: [0, 0.5, 0], ...visual("base") }, // a part of base named "robot"
      { name: "arm", translation: [0.1, 0, 0.2], children: [5], ...linkExtras("arm", "arm_pivot") },
      { name: "arm", mesh: 0, ...visual("arm") }, // a part of arm named like its link
    ];
    const gltfJson = {
      asset: { version: "2.0" },
      scene: 0,
      // a node named robot without format_version, first in the scene
      scenes: [{ nodes: [6, 0] }],
      nodes: [...nodes, { name: "robot" }],
      meshes: [{ name: "part", primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      buffers: [{ byteLength: 36 }],
    };
    return (await new GLTFLoader().parseAsync(packGlb(gltfJson, Buffer.from(pos.buffer)), "")).scene;
  }

  for (const partsFirst of [true, false]) {
    it(`a link's node wins over part nodes of the same name (parts ${partsFirst ? "before" : "after"} the link)`, async () => {
      const scene = await partsNamedLikeLinks(partsFirst);
      const arm = findNode(scene, "arm")!;
      expect(arm.userData.cad_export).toEqual({ link: "arm", joint: "arm_pivot" });
      const robot = findRootNode(scene)!;
      expect(robot.userData.cad_export).toEqual({ format_version: 1 });
      expect(findNode(scene, "base")!.userData.cad_export).toEqual({ link: "base" });

      const doc = makeDoc();
      doc.links = { base: { node: "base", parent: null }, arm: { node: "arm", parent: "base", joint: "arm_pivot" } };
      doc.joints = { arm_pivot: { type: "revolute", parent: "base", child: "arm", axis: [0, 0, 1] } };
      const poser = createPoser(scene, doc);
      expect(poser.problems).toEqual([]);
      expect(poser.targets.get("arm_pivot")!.node).toBe(arm);
      // the parts stay where the file puts them; the link turns, with its own part
      const parts: Array<THREE.Object3D> = [];
      scene.traverse((o) => {
        if (o.userData.cad_export?.role === "visual") parts.push(o);
      });
      const before = parts.map((p) => p.position.clone());
      poser.apply({ arm_pivot: 1 });
      parts.forEach((p, i) => expectVec(p.position, before[i]!, 0));
      expect(arm.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(1, 9);
    });
  }

  it("without link extras a node is found by its name, the first one, as before", () => {
    const root = new THREE.Group();
    const a = new THREE.Group();
    a.name = "arm";
    const b = new THREE.Group();
    b.name = "arm";
    root.add(a, b);
    expect(findNode(root, "arm")).toBe(a);
    b.userData.cad_export = { link: "arm" };
    expect(findNode(root, "arm")).toBe(b);
    // a part (role) never counts as the link, even with a link key
    b.userData.cad_export = { role: "visual", link: "arm" };
    expect(findNode(root, "arm")).toBe(a);
    const robot = new THREE.Group();
    robot.name = "robot";
    root.add(robot);
    expect(findRootNode(root)).toBe(robot);
    expect(findRobotNode(root)).toBe(robot); // the older name of the same function
  });
});

// ------------------------------------------------------------------ shapes stored once, placed by several mesh nodes

describe("the robot.glb layout of shapes stored once (several mesh nodes per link, shared geometry, no normals)", () => {
  // The layout of docs/format.md as the post-processor writes it (SPEC 4.5): base has its merged mesh
  // (base__visual) and two placements of shape 1 (base__visual_1 without a transform, base__visual_2 with one); arm
  // has two placements, the first in a second colour (shape_1__mesh_2, the SAME accessors). Positions and indices
  // only. No committed sample has shared shapes (every sample part is a small box), so the file is built here.
  const q = (axis: [number, number, number], a: number) =>
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis).normalize(), a).toArray();
  const box = new Float32Array([
    -0.1, -0.1, 0, 0.1, -0.1, 0, 0.1, 0.1, 0, -0.1, 0.1, 0, -0.1, -0.1, 0.05, 0.1, -0.1, 0.05, 0.1, 0.1, 0.05, -0.1,
    0.1, 0.05,
  ]);
  const boxIdx = new Uint16Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
  ]);
  // A wedge with three different dimensions, so a wrong rotation of a placement shows.
  const wedge = new Float32Array([0, 0, 0, 0.08, 0, 0, 0, 0.05, 0, 0, 0, 0.03, 0.08, 0, 0.03, 0, 0.05, 0.03]);
  const wedgeIdx = new Uint16Array([0, 2, 1, 3, 4, 5, 0, 1, 4, 0, 4, 3, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 4]);
  const bin = Buffer.concat(
    [box, boxIdx, wedge, wedgeIdx].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))
  );
  const views = [box, boxIdx, wedge, wedgeIdx].reduce<
    Array<{ buffer: number; byteOffset: number; byteLength: number; target: number }>
  >((out, a, i) => {
    const byteOffset = out.length ? out[out.length - 1]!.byteOffset + out[out.length - 1]!.byteLength : 0;
    return [...out, { buffer: 0, byteOffset, byteLength: a.byteLength, target: i % 2 ? 34963 : 34962 }];
  }, []);
  const visual = (link: string) => ({ cad_export: { role: "visual", link } });
  const placements = {
    base__visual_2: { translation: [0.2, 0.05, 0.01], rotation: q([1, 2, 3], 0.9) },
    arm__visual_1: { translation: [0.05, 0, 0.02], rotation: q([0, 1, 0], -1.2) },
    arm__visual_2: { translation: [-0.04, 0.03, 0], rotation: q([3, -1, 2], 2.1) },
  };
  const gltfJson = {
    asset: { version: "2.0", generator: "cad-export" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      {
        name: "robot",
        rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
        children: [1],
        extras: { cad_export: { format_version: 1, quality: "full", triangles: 12 + 4 * 8 } },
      },
      {
        name: "base",
        translation: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        children: [2, 3, 4, 5],
        extras: { cad_export: { link: "base" } },
      },
      { name: "base__visual", mesh: 0, extras: visual("base") },
      { name: "base__visual_1", mesh: 1, extras: visual("base") },
      { name: "base__visual_2", mesh: 1, ...placements.base__visual_2, extras: visual("base") },
      {
        name: "arm",
        translation: [0.3, 0, 0.1],
        rotation: q([0, 0, 1], 0.5),
        children: [6, 7],
        extras: { cad_export: { link: "arm", joint: "arm_pivot" } },
      },
      { name: "arm__visual_1", mesh: 2, ...placements.arm__visual_1, extras: visual("arm") },
      { name: "arm__visual_2", mesh: 1, ...placements.arm__visual_2, extras: visual("arm") },
    ],
    meshes: [
      { name: "base__mesh", primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4, material: 0 }] },
      { name: "shape_1__mesh", primitives: [{ attributes: { POSITION: 2 }, indices: 3, mode: 4, material: 0 }] },
      { name: "shape_1__mesh_2", primitives: [{ attributes: { POSITION: 2 }, indices: 3, mode: 4, material: 1 }] },
    ],
    materials: [
      {
        name: "red",
        pbrMetallicRoughness: { baseColorFactor: [0.8, 0.1, 0.1, 1], metallicFactor: 0, roughnessFactor: 0.8 },
      },
      {
        name: "blue",
        pbrMetallicRoughness: { baseColorFactor: [0.1, 0.2, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.8 },
      },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-0.1, -0.1, 0], max: [0.1, 0.1, 0.05] },
      { bufferView: 1, componentType: 5123, count: 36, type: "SCALAR" },
      { bufferView: 2, componentType: 5126, count: 6, type: "VEC3", min: [0, 0, 0], max: [0.08, 0.05, 0.03] },
      { bufferView: 3, componentType: 5123, count: 24, type: "SCALAR" },
    ],
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  };
  const doc: RobotJoints = {
    version: 1,
    units: { length: "m", angle: "rad" },
    frame: "wpilib",
    root: "base",
    links: { base: { node: "base", parent: null }, arm: { node: "arm", parent: "base", joint: "arm_pivot" } },
    joints: { arm_pivot: { type: "revolute", parent: "base", child: "arm", axis: [0, 0, 1] } },
  };
  const glb = () => packGlb(gltfJson, bin);

  it("loads: one Mesh per mesh node, every placement on one BufferGeometry, no normals, flat shading", async () => {
    const { scene } = await loadGlb(glb());
    const byName = (n: string) => findNode(scene, n) as THREE.Mesh;
    const shared = ["base__visual_1", "base__visual_2", "arm__visual_1", "arm__visual_2"].map(byName);
    for (const m of [byName("base__visual"), ...shared]) {
      expect(m.isMesh, nodeName(m)).toBe(true);
      expect(m.geometry.getAttribute("normal"), `${nodeName(m)} normals`).toBeUndefined();
      expect(m.geometry.index, `${nodeName(m)} indices`).not.toBeNull();
      expect((m.material as THREE.MeshStandardMaterial).flatShading, `${nodeName(m)} flat shading`).toBe(true);
    }
    // GLTFLoader reuses one geometry for primitives on the same accessors, the second colour included.
    for (const m of shared) expect(m.geometry).toBe(shared[0]!.geometry);
    expect(byName("base__visual").geometry).not.toBe(shared[0]!.geometry);
    expect((byName("arm__visual_1").material as THREE.MeshStandardMaterial).color.getHex()).not.toBe(
      (byName("arm__visual_2").material as THREE.MeshStandardMaterial).color.getHex()
    );
  });

  it("counts every placement in the triangles drawn", async () => {
    const { scene } = await loadGlb(glb());
    expect(countTriangles(scene)).toBe(12 + 4 * 8);
  });

  it("each link's mesh nodes are its own: base has 3, arm has 2", async () => {
    const { scene } = await loadGlb(glb());
    scene.updateMatrixWorld(true);
    expect(visualMeshes(scene, doc, "base").map(nodeName)).toEqual([
      "base__visual",
      "base__visual_1",
      "base__visual_2",
    ]);
    expect(visualMeshes(scene, doc, "arm").map(nodeName)).toEqual(["arm__visual_1", "arm__visual_2"]);
  });

  it("every placement lands where its node transform puts it (robot * link * node), computed from the JSON", async () => {
    const { scene } = await loadGlb(glb());
    const trs = (n: { translation?: Array<number>; rotation?: Array<number> }) =>
      new THREE.Matrix4().compose(
        new THREE.Vector3().fromArray(n.translation ?? [0, 0, 0]),
        new THREE.Quaternion().fromArray(n.rotation ?? [0, 0, 0, 1]),
        new THREE.Vector3(1, 1, 1)
      );
    const nodesByName = new Map(gltfJson.nodes.map((n) => [n.name, n] as const));
    const chain = (...names: Array<string>) =>
      names.reduce((m, n) => m.multiply(trs(nodesByName.get(n)!)), new THREE.Matrix4());
    const expected: Record<string, THREE.Matrix4> = {
      base__visual_1: chain("robot", "base", "base__visual_1"),
      base__visual_2: chain("robot", "base", "base__visual_2"),
      arm__visual_1: chain("robot", "base", "arm", "arm__visual_1"),
      arm__visual_2: chain("robot", "base", "arm", "arm__visual_2"),
    };
    for (const [name, m] of Object.entries(expected)) {
      const mesh = findNode(scene, name) as THREE.Mesh;
      for (let i = 0; i < 6; i++) {
        const local = new THREE.Vector3().fromArray(wedge, 3 * i);
        expectVec(local.clone().applyMatrix4(mesh.matrixWorld), local.clone().applyMatrix4(m), 1e-12);
      }
    }
  });

  it("posing the arm moves both of its placements rigidly about the pivot, and neither base placement", async () => {
    const { scene } = await loadGlb(glb());
    expectEachJointMovesOnlyItsSubtree(scene, doc);

    scene.updateMatrixWorld(true);
    const arm = vertices(scene, doc, "arm");
    const base = vertices(scene, doc, "base");
    expect(arm.length).toBe(12);
    expect(base.length).toBe(8 + 6 + 6);
    const about = jointAxis(scene, doc, "arm_pivot");
    createPoser(scene, doc).pose({ arm_pivot: 1.1 });
    scene.updateMatrixWorld(true);
    for (const v of arm) expectVec(now(v), turn(v.world, about, 1.1), 1e-7);
    for (const v of base) expectVec(now(v), v.world, 1e-12);
  });
});

// ------------------------------------------------------------------ an elevator driven by one value: samples/elevator

// samples/elevator/robot is the post-processor's output for the sample of cad-conventions.md section 6: three stages
// side by side in an Elevator sub-assembly (continuous, limits 0 to 20 in, 0 to 20 in and 0 to 18 in) and an arm
// whose subsystem rides on the carriage. One elevator value moves all of it.
const elevatorDir = fixture("samples/elevator");

for (const elevatorGlb of [exportFiles(elevatorDir).glb])
  describe(`an elevator driven by one value (${elevatorGlb})`, () => {
    const TOLV = 1e-5; // float32 vertices, ~1 m scale
    const IN = 0.0254;
    const STAGES = ["elevator_stage1", "elevator_stage2", "elevator_carriage"] as const;

    it("is a three-stage continuous elevator with an arm on its carriage", async () => {
      const { root, doc } = await loadExport(elevatorDir, elevatorGlb);
      expect(docProblems(doc)).toEqual([]);
      expect(createPoser(root, doc).problems).toEqual([]);
      expect(doc.elevators).toEqual({ elevator: { type: "continuous", stages: [...STAGES] } });
      const limits = STAGES.map((s) => [doc.joints[s]!.limit_min, doc.joints[s]!.limit_max]);
      [
        [0, 20],
        [0, 20],
        [0, 18],
      ].forEach(([lo, hi], i) => {
        expect(limits[i]![0]).toBeCloseTo(lo! * IN, 9);
        expect(limits[i]![1]).toBeCloseTo(hi! * IN, 9);
      });
      expect(doc.links.arm_pivot!.parent).toBe("elevator_carriage");
      // every stage slides the same way
      const up = jointAxis(root, doc, STAGES[0]).axis;
      for (const s of STAGES) expectVec(jointAxis(root, doc, s).axis, up, 1e-6);
    });

    // elevator value, then where stage 1, stage 2 and the carriage are (inches): the carriage moves first
    for (const [value, s1, s2, s3] of [
      [12, 0, 0, 12],
      [30, 0, 12, 18],
      [48, 10, 20, 18],
      [58, 20, 20, 18],
      [70, 20, 20, 18],
      [-5, 0, 0, 0],
    ] as const) {
      it(`elevator = ${value} in puts the stages at ${s1}, ${s2} and ${s3} in, and what is above a stage rides along`, async () => {
        const { root, doc } = await loadExport(elevatorDir, elevatorGlb);
        const up = jointAxis(root, doc, STAGES[0]).axis.clone();
        const links = ["base", ...STAGES, "arm_pivot"] as const;
        const verts = new Map(links.map((l) => [l, vertices(root, doc, l)] as const));

        // the stages' own inputs are ignored: the elevator drives them
        const values = createPoser(root, doc).pose(
          { elevator_stage1: 9, elevator_carriage: -9 },
          { elevator: value * IN }
        );
        root.updateMatrixWorld(true);

        expect(values.elevator_stage1).toBeCloseTo(s1 * IN, 9);
        expect(values.elevator_stage2).toBeCloseTo(s2 * IN, 9);
        expect(values.elevator_carriage).toBeCloseTo(s3 * IN, 9);
        expect(values.arm_pivot).toBe(0);
        const moved = {
          base: 0,
          elevator_stage1: s1,
          elevator_stage2: s1 + s2,
          elevator_carriage: s1 + s2 + s3,
          arm_pivot: s1 + s2 + s3,
        };
        for (const l of links) {
          for (const v of verts.get(l)!) expectVec(now(v), v.world.clone().addScaledVector(up, moved[l] * IN), TOLV);
        }
      });
    }

    it("the arm still turns about its own pivot while the elevator carries it", async () => {
      const { root, doc } = await loadExport(elevatorDir, elevatorGlb);
      const up = jointAxis(root, doc, STAGES[0]).axis.clone();
      const pivot = jointAxis(root, doc, "arm_pivot");
      const arm = vertices(root, doc, "arm_pivot");
      createPoser(root, doc).pose({ arm_pivot: 0.6 }, { elevator: 30 * IN });
      root.updateMatrixWorld(true);
      const lifted = { pivot: pivot.pivot.clone().addScaledVector(up, 30 * IN), axis: pivot.axis };
      for (const v of arm) expectVec(now(v), turn(v.world.clone().addScaledVector(up, 30 * IN), lifted, 0.6), TOLV);
    });
  });

// ------------------------------------------------------------------ pieces that can never be seen, left out: tests/vectors/hidden-box.glb

// The post-processor's output with --remove-hidden for a small robot: base is a closed box 200 x 100 x 200 mm with a
// 40 mm cube sealed in it, which the exporter left out (no straight line from the cube gets out of the box); arm is a
// bar 300 mm long above the box, on a revolute joint about the vertical through the box's middle.
describe(`pieces that can never be seen, left out (${hiddenFixture})`, () => {
  it("draws the box and the arm only, and its root node says the hidden pieces are left out", async () => {
    const { scene } = await loadGlb(readArrayBuffer(hiddenFixture));
    expect(countTriangles(scene)).toBe(12 + 12); // the box and the arm; the cube's 12 are not in the file
    expect(findRootNode(scene)!.userData.cad_export.hidden).toBe("removed");
  });

  it("base draws the box alone: one mesh, 12 triangles, every vertex a corner of the box", async () => {
    const { root, doc } = await loadExport("", hiddenFixture, hiddenDoc);
    const meshes = visualMeshes(root, doc, "base");
    expect(meshes.length).toBe(1);
    expect(
      countTriangles(findNode(root, doc.links.base!.node)!) - countTriangles(findNode(root, doc.links.arm!.node)!)
    ).toBe(12);
    // In the robot frame (X forward, Y left, Z up) the box spans -0.1 to 0.1 m in X and Y and 0 to 0.1 m in Z.
    const toRobot = findRootNode(root)!.matrixWorld.clone().invert();
    const base = vertices(root, doc, "base");
    expect(base.length).toBe(8);
    for (const v of base) {
      const p = v.world.clone().applyMatrix4(toRobot);
      expect(Math.abs(Math.abs(p.x) - 0.1), `${p.toArray()}`).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(Math.abs(p.y) - 0.1), `${p.toArray()}`).toBeLessThanOrEqual(1e-6);
      expect(Math.min(Math.abs(p.z), Math.abs(p.z - 0.1)), `${p.toArray()}`).toBeLessThanOrEqual(1e-6);
    }
  });

  it("the joint still poses the model: arm_pivot turns the arm about its pivot and leaves the box where it is", async () => {
    const { root, doc } = await loadExport("", hiddenFixture, hiddenDoc);
    expect(docProblems(doc)).toEqual([]);
    const about = jointAxis(root, doc, "arm_pivot");
    expectVec(about.pivot, new THREE.Vector3(0, 0.13, 0), 1e-6); // above the box's middle (three.js is Y-up)
    expectVec(about.axis, new THREE.Vector3(0, 1, 0), 1e-6);
    const arm = vertices(root, doc, "arm");
    const base = vertices(root, doc, "base");
    expect(arm.length).toBe(8);
    createPoser(root, doc).pose({ arm_pivot: 1.1 });
    root.updateMatrixWorld(true);
    for (const v of arm) expectVec(now(v), turn(v.world, about, 1.1), 1e-7);
    for (const v of base) expectVec(now(v), v.world, 1e-12);
    expect(Math.max(...arm.map((v) => now(v).distanceTo(v.world))), "the far end of the arm swings").toBeGreaterThan(
      0.2
    );
  });
});

// ------------------------------------------------------------------ the tree that follows the CAD tree (2026-12-11)

// The node tree of post --parts named since 2026-12-11 (docs/format.md): the root node is named after the robot's
// CAD file and is also the root link's node; assembly nodes (role "assembly", no mesh, no transform) follow the CAD
// tree; a link node is named by its component (names with spaces and "^", which three.js changes) and sits inside the
// assembly nodes of its path; a link that the motion needs elsewhere is moved directly under its parent link, last;
// mesh nodes sit anywhere below their link's node, before or after link nodes. The same robot in the tree of before
// (a node "robot", link nodes named by the link, every mesh node directly under its link's node) is made from it by
// `flatTree`: both must load, pose and put every vertex in the same place.
describe("the tree that follows the CAD tree: nested assembly nodes, link nodes named by their component", () => {
  const q = (axis: [number, number, number], a: number) =>
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis).normalize(), a).toArray();
  const box = new Float32Array([
    -0.02, -0.01, 0, 0.03, -0.01, 0, 0.03, 0.02, 0, -0.02, 0.02, 0, -0.02, -0.01, 0.04, 0.03, -0.01, 0.04, 0.03, 0.02,
    0.04, -0.02, 0.02, 0.04,
  ]);
  const boxIdx = new Uint16Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
  ]);
  const bin = Buffer.concat([Buffer.from(box.buffer), Buffer.from(boxIdx.buffer)]);
  const ROOT_ROTATION = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

  type Node = {
    name: string;
    children?: Array<number>;
    mesh?: number;
    translation?: Array<number>;
    rotation?: Array<number>;
    extras?: { cad_export: Record<string, unknown> };
  };
  const part = (
    name: string,
    link: string,
    component: string,
    translation: Array<number>,
    rotation?: Array<number>
  ): Node => ({
    name,
    mesh: 0,
    translation,
    ...(rotation ? { rotation } : {}),
    extras: { cad_export: { role: "visual", link, component } },
  });
  const assembly = (name: string, link: string, component: string, children: Array<number>): Node => ({
    name,
    children,
    extras: { cad_export: { role: "assembly", link, component } },
  });
  const linkNode = (
    name: string,
    link: string,
    joint: string,
    component: string,
    translation: Array<number>,
    rotation: Array<number>,
    children: Array<number>
  ): Node => ({
    name,
    translation,
    rotation,
    children,
    extras: { cad_export: { link, joint, component } },
  });

  // Arc Flash (root node, link base)
  //   R26-A000 (assembly)
  //     R26-A100 Drive (assembly)
  //       REV-21-3005 (assembly)
  //         Assem2^REV-21-3005_fr (link azimuth_fr): Wheel, then the assembly Hub (Hub Plate)
  //       R26-0101 Rail
  //     R26-A200 Elevator (assembly)
  //       R26-A202 Stage 2 (link stage_2, before the base's part of this assembly)
  //         Stage Tube
  //         R26-A300 INTAKE (link intake, moved: in CAD directly under R26-A000), last
  //           Roller
  //       Bearing
  //   R26-A300_INTAKE (a part of base, named like the link node's name as three.js changes it)
  const nodes: Array<Node> = [
    {
      name: "Arc Flash",
      rotation: ROOT_ROTATION,
      children: [1, 14],
      extras: { cad_export: { format_version: 1, quality: "full", triangles: 7 * 12, parts: "named", link: "base" } },
    }, // 0
    assembly("R26-A000", "base", "R26-A000-1", [2, 8]), // 1
    assembly("R26-A100 Drive", "base", "R26-A000-1/R26-A100 Drive-1", [3, 7]), // 2
    assembly("REV-21-3005", "base", "R26-A000-1/R26-A100 Drive-1/REV-21-3005-1", [4]), // 3
    linkNode(
      "Assem2^REV-21-3005_fr",
      "azimuth_fr",
      "azimuth_fr",
      "R26-A000-1/R26-A100 Drive-1/REV-21-3005-1/Assem2^REV-21-3005-1",
      [0.3, 0.25, 0.02],
      q([0, 0, 1], 0.3),
      [5, 15]
    ), // 4
    part(
      "Wheel",
      "azimuth_fr",
      "R26-A000-1/R26-A100 Drive-1/REV-21-3005-1/Assem2^REV-21-3005-1/Wheel-1",
      [0.01, 0, -0.03],
      q([1, 0, 0], Math.PI / 2)
    ), // 5
    part(
      "Hub Plate",
      "azimuth_fr",
      "R26-A000-1/R26-A100 Drive-1/REV-21-3005-1/Assem2^REV-21-3005-1/Hub-1/Hub Plate-1",
      [0, 0.02, 0.01]
    ), // 6
    part("R26-0101 Rail", "base", "R26-A000-1/R26-A100 Drive-1/R26-0101 Rail-1", [0.1, -0.2, 0], q([0, 0, 1], -0.4)), // 7
    assembly("R26-A200 Elevator", "base", "R26-A000-1/R26-A200 Elevator-1", [9, 13]), // 8
    linkNode(
      "R26-A202 Stage 2",
      "stage_2",
      "stage_2",
      "R26-A000-1/R26-A200 Elevator-1/R26-A202 Stage 2-1",
      [0, -0.1, 0.2],
      q([1, 0, 0], 0.2),
      [10, 11]
    ), // 9
    part("Stage Tube", "stage_2", "R26-A000-1/R26-A200 Elevator-1/R26-A202 Stage 2-1/Stage Tube-1", [0.02, 0.01, 0.05]), // 10
    linkNode(
      "R26-A300 INTAKE",
      "intake",
      "intake_pivot",
      "R26-A000-1/R26-A300 INTAKE-1",
      [0.05, 0, 0.4],
      q([0, 0, 1], 0.5),
      [12]
    ), // 11
    part("Roller", "intake", "R26-A000-1/R26-A300 INTAKE-1/Roller-1", [0.15, 0.02, 0], q([0, 1, 0], 0.7)), // 12
    part("Bearing", "base", "R26-A000-1/R26-A200 Elevator-1/Bearing-1", [-0.05, 0.1, 0.12]), // 13
    part("R26-A300_INTAKE", "base", "R26-A300_INTAKE-1", [-0.2, 0, 0.03]), // 14
    assembly("Hub", "azimuth_fr", "R26-A000-1/R26-A100 Drive-1/REV-21-3005-1/Assem2^REV-21-3005-1/Hub-1", [6]), // 15
  ];
  const doc: RobotJoints = {
    version: 1,
    units: { length: "m", angle: "rad" },
    frame: "wpilib",
    root: "base",
    links: {
      base: { node: "Arc Flash", parent: null },
      azimuth_fr: { node: "Assem2^REV-21-3005_fr", parent: "base", joint: "azimuth_fr" },
      stage_2: { node: "R26-A202 Stage 2", parent: "base", joint: "stage_2" },
      intake: { node: "R26-A300 INTAKE", parent: "stage_2", joint: "intake_pivot" },
    },
    joints: {
      azimuth_fr: { type: "revolute", parent: "base", child: "azimuth_fr", axis: [0, 0, 1] },
      stage_2: { type: "prismatic", parent: "base", child: "stage_2", axis: [0, 0, 1], limit_min: 0, limit_max: 0.5 },
      intake_pivot: { type: "revolute", parent: "stage_2", child: "intake", axis: [0, 1, 0] },
    },
  };
  const gltf = (list: Array<Node>) => ({
    asset: { version: "2.0", generator: "cad-export" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: list,
    meshes: [{ name: "shape_1__mesh", primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-0.02, -0.01, 0], max: [0.03, 0.02, 0.04] },
      { bufferView: 1, componentType: 5123, count: 36, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: box.byteLength, target: 34962 },
      { buffer: 0, byteOffset: box.byteLength, byteLength: boxIdx.byteLength, target: 34963 },
    ],
    buffers: [{ byteLength: bin.length }],
  });

  /**
   * The same robot in the tree of before 2026-12-11: a node "robot" (the root rotation and the format's extras), a
   * node per link named by the link, its mesh nodes directly under it and then its child links. Assembly nodes are
   * identity, so leaving them out moves nothing.
   */
  function flatTree(): { nodes: Array<Node>; doc: RobotJoints } {
    const out: Array<Node> = [];
    const linkOf = (i: number) => String(nodes[i]!.extras!.cad_export.link);
    const isLink = (i: number) => nodes[i]!.extras!.cad_export.role === undefined;
    const below = (i: number, want: (j: number) => boolean): Array<number> =>
      (nodes[i]!.children ?? []).flatMap((c) => (want(c) ? [c] : isLink(c) ? [] : below(c, want)));
    const addLink = (i: number): number => {
      const n = nodes[i]!;
      const at = out.length;
      const link = linkOf(i);
      out.push(
        i === 0
          ? { name: link, extras: { cad_export: { link } } }
          : {
              name: link,
              translation: n.translation,
              rotation: n.rotation,
              extras: { cad_export: { link, joint: n.extras!.cad_export.joint } },
            }
      );
      const children: Array<number> = [];
      for (const m of below(i, (j) => nodes[j]!.mesh !== undefined)) {
        children.push(out.length);
        out.push(nodes[m]!);
      }
      for (const l of below(i, isLink)) children.push(addLink(l));
      out[at]!.children = children;
      return at;
    };
    const { link: rootLink, ...wrapperExtras } = nodes[0]!.extras!.cad_export;
    void rootLink;
    out.push({ name: "robot", rotation: ROOT_ROTATION, children: [1], extras: { cad_export: wrapperExtras } });
    addLink(0);
    const old = structuredClone(doc);
    for (const [name, l] of Object.entries(old.links)) l.node = name;
    return { nodes: out, doc: old };
  }

  const load = async (list: Array<Node>) => (await loadGlb(packGlb(gltf(list), bin))).scene;
  const componentOf = (o: THREE.Object3D) => String(o.userData.cad_export?.component);
  const meshNodesOf = (root: THREE.Object3D) => {
    const out = new Map<string, THREE.Object3D>();
    root.traverse((o) => {
      if (o.userData.cad_export?.role === "visual") out.set(componentOf(o), o);
    });
    return out;
  };

  it("the old tree made from it has the layout of before: robot > base > (parts, links), links named by the link", () => {
    const flat = flatTree();
    expect(flat.nodes[0]!.name).toBe("robot");
    expect(flat.nodes.map((n) => n.name)).toEqual([
      "robot",
      "base",
      "R26-0101 Rail",
      "Bearing",
      "R26-A300_INTAKE",
      "azimuth_fr",
      "Wheel",
      "Hub Plate",
      "stage_2",
      "Stage Tube",
      "intake",
      "Roller",
    ]);
    expect(flat.nodes.filter((n) => n.extras?.cad_export.role === "assembly")).toEqual([]);
  });

  it("finds the root node by its extras: the root link's node, with the root rotation and the format's extras", async () => {
    const { scene } = await loadGlb(packGlb(gltf(nodes), bin));
    const root = findRootNode(scene)!;
    expect(root.userData.name).toBe("Arc Flash");
    expect(root.name).toBe("Arc_Flash"); // three.js changes the name; userData.name keeps the file's
    expect(root).toBe(findNode(scene, doc.links.base!.node));
    expect(isLinkExtras(root)).toBe(true);
    expectQuat(root.quaternion, new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2), 1e-7);
    expect(root.userData.cad_export).toMatchObject({ format_version: 1, quality: "full", triangles: 84 });
    expect(countTriangles(scene)).toBe(84);
    // no node "robot" in this tree
    expect(findNode(scene, "robot")).toBeUndefined();
  });

  it("finds every link node by the name in robot.joints.json, though three.js changed it, and never a part instead", async () => {
    const scene = await load(nodes);
    // getObjectByName with the json's name fails: three.js replaced the space
    expect(scene.getObjectByName("R26-A300 INTAKE")).toBeUndefined();
    expect(scene.getObjectByName("Arc Flash")).toBeUndefined();
    for (const [link, l] of Object.entries(doc.links)) {
      const node = findNode(scene, l.node)!;
      expect(node, l.node).toBeDefined();
      expect(node.userData.name).toBe(l.node);
      expect(node.userData.cad_export.link, l.node).toBe(link);
      expect(isLinkExtras(node), l.node).toBe(true);
    }
    // the part named like the changed name of a link node is the part, found by its own name
    const intake = findNode(scene, "R26-A300 INTAKE")!;
    const namesake = findNode(scene, "R26-A300_INTAKE")!;
    expect(namesake).not.toBe(intake);
    expect(namesake.userData.cad_export.role).toBe("visual");
    // "^" is kept by three.js, the name is found all the same
    expect(findNode(scene, "Assem2^REV-21-3005_fr")!.userData.cad_export.link).toBe("azimuth_fr");
    // an assembly node is never taken for a link node
    expect(findNode(scene, "REV-21-3005")!.userData.cad_export.role).toBe("assembly");
  });

  it("each link's mesh nodes are the ones below its node, inside assembly nodes, not those of the links in it", async () => {
    const scene = await load(nodes);
    const components = (link: string) => linkMeshNodes(scene, doc, link).map(componentOf).sort();
    expect(components("base")).toEqual([
      "R26-A000-1/R26-A100 Drive-1/R26-0101 Rail-1",
      "R26-A000-1/R26-A200 Elevator-1/Bearing-1",
      "R26-A300_INTAKE-1",
    ]);
    expect(components("azimuth_fr")).toEqual([
      "R26-A000-1/R26-A100 Drive-1/REV-21-3005-1/Assem2^REV-21-3005-1/Hub-1/Hub Plate-1",
      "R26-A000-1/R26-A100 Drive-1/REV-21-3005-1/Assem2^REV-21-3005-1/Wheel-1",
    ]);
    expect(components("stage_2")).toEqual(["R26-A000-1/R26-A200 Elevator-1/R26-A202 Stage 2-1/Stage Tube-1"]);
    expect(components("intake")).toEqual(["R26-A000-1/R26-A300 INTAKE-1/Roller-1"]);
    // the nearest link node above every mesh node and every assembly node is the node of the link its extras name
    scene.traverse((o) => {
      const e = o.userData.cad_export;
      if (e?.role !== "visual" && e?.role !== "assembly") return;
      expect(linkNodeAbove(o), String(o.userData.name)).toBe(findNode(scene, doc.links[String(e.link)]!.node));
    });
  });

  it("every joint moves only its subtree, rigidly, in the new tree and in the old one", async () => {
    expect(docProblems(doc)).toEqual([]);
    expectEachJointMovesOnlyItsSubtree(await load(nodes), doc);
    const flat = flatTree();
    expectEachJointMovesOnlyItsSubtree(await load(flat.nodes), flat.doc);
  });

  it("puts every part in the same place as the old tree, at rest and in any pose", async () => {
    const scene = await load(nodes);
    const flat = flatTree();
    const old = await load(flat.nodes);
    const a = meshNodesOf(scene);
    const b = meshNodesOf(old);
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
    expect(a.size).toBe(7);
    const same = (what: string) => {
      scene.updateMatrixWorld(true);
      old.updateMatrixWorld(true);
      for (const [component, o] of a) {
        const got = o.matrixWorld.elements;
        const err = Math.max(...b.get(component)!.matrixWorld.elements.map((x, i) => Math.abs(x - got[i]!)));
        expect(err, `${what}: ${component}`).toBeLessThanOrEqual(1e-12);
      }
    };
    same("rest");
    const poseA = createPoser(scene, doc);
    const poseB = createPoser(old, flat.doc);
    expect(poseA.problems).toEqual([]);
    expect(poseB.problems).toEqual([]);
    const poses: Array<Record<string, number>> = [
      { azimuth_fr: 1.2 },
      { stage_2: 0.3, intake_pivot: -0.8 },
      { azimuth_fr: -2, stage_2: 0.1, intake_pivot: 0.4 },
    ];
    for (const values of poses) {
      poseA.pose(values);
      poseB.pose(values);
      same(JSON.stringify(values));
    }
    // and the parts did move: the intake rides on stage 2 and turns about its own pivot
    poseA.reset();
    scene.updateMatrixWorld(true);
    const roller = vertices(scene, doc, "intake");
    poseA.pose({ stage_2: 0.3 });
    scene.updateMatrixWorld(true);
    const up = jointAxis(scene, doc, "stage_2").axis;
    for (const v of roller) expectVec(now(v), v.world.clone().addScaledVector(up, 0.3), 1e-7);
  });
});

describe("a joint named like a member of Object.prototype", () => {
  it("goes to rest on reset, and when apply gets no value for it", () => {
    const doc = makeDoc();
    doc.joints = { constructor: { ...doc.joints.slide! } } as RobotJoints["joints"];
    doc.links.slider!.joint = "constructor";
    const scene = new THREE.Group();
    const slider = new THREE.Group();
    slider.name = "slider";
    slider.position.set(1, 2, 3);
    scene.add(slider);
    const poser = createPoser(scene, doc);
    expect(poser.problems).toEqual([]);
    poser.apply({ constructor: 0.5 } as unknown as Record<string, number>);
    expect(slider.position.toArray()).toEqual([1, 2.5, 3]);
    poser.reset();
    expect(slider.position.toArray()).toEqual([1, 2, 3]);
  });
});
