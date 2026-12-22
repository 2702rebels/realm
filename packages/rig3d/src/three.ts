/**
 * `@2702rebels/rig3d/three`: poses a cad-export model (`<name>.glb`) loaded into three.js
 * (cad-export docs/format.md, "Posing the model"). Depends only on three, ./format, ./glb and ./state. Usage:
 *
 *   const poser = createPoser(gltf.scene, doc);
 *   if (poser.problems.length) console.warn(poser.problems.join("\n"));
 *   poser.pose({ arm_pivot: 1.0, arm_extend: 0.2 }); // one SI value per joint (rad / m)
 *   poser.pose({ arm_pivot: 1.0 }, { lift: 0.9 });    // plus one value per elevator (total extension, m)
 *
 * Every call computes node transforms from the cached rest transforms, so
 * calls never accumulate.
 *
 * A rig embedded in the model (FORMAT.md, "The embedded rig") is read with `rigOf(gltf)`.
 */
import * as THREE from "three";

import { resolveJointValues, type Joint, type RobotJoints } from "./format";
import { embeddedRig } from "./glb";
import { createRigState, type RigState, type RigStateOptions } from "./state";

/** One posable joint: the child link node plus its rest transform. */
export interface PoseTarget {
  joint: string;
  def: Joint;
  node: THREE.Object3D;
  restPosition: THREE.Vector3;
  restQuaternion: THREE.Quaternion;
  /** Unit joint axis in the node's local frame at rest. */
  axis: THREE.Vector3;
  /**
   * Unit axis for the quaternion multiply: `axis` passed through the node's
   * scale. Equals `axis` unless the node is mirrored (det < 0 matrix in the glb,
   * loaded by three.js as a negative scale).
   */
  rotationAxis: THREE.Vector3;
  /** +1, or -1 when the parent chain (below `root`) is mirrored. */
  angleSign: number;
}

/** A joint whose child link node could not be found under the root. */
export interface MissingNode {
  joint: string;
  link: string;
  node: string | undefined;
}

export interface Poser {
  /** Posable joints, keyed by joint name. */
  targets: Map<string, PoseTarget>;
  /** Joints that are skipped because their link node is missing. */
  missing: Array<MissingNode>;
  /** Human-readable problems (missing nodes, bad axes). Empty when all is well. */
  problems: Array<string>;
  /**
   * Apply resolved SI joint values (m / rad). Joints absent from `values` go to rest.
   * Values are applied as given.
   */
  apply(values: Record<string, number>): void;
  /**
   * Resolve joint and elevator inputs with resolveJointValues (fixed joints stay at 0,
   * joints without an input go to 0, the stages of an elevator take their values from the
   * elevator's value), apply them, and return the values. The inputs of plain joints are
   * not limited: such a joint goes wherever its value says.
   */
  pose(jointInputs?: Record<string, number>, elevatorInputs?: Record<string, number>): Record<string, number>;
  /** Put every joint back at rest. */
  reset(): void;
}

/** A node's extras.cad_export as GLTFLoader puts it in `userData`, when it is an object. */
function cadExtras(o: THREE.Object3D): Record<string, unknown> | undefined {
  const e: unknown = o.userData?.cad_export;
  return typeof e === "object" && e !== null && !Array.isArray(e) ? (e as Record<string, unknown>) : undefined;
}

/**
 * Whether a node's extras mark it as a link node: `link`, and no `role` (a part
 * node and an assembly node have a role). The root node is a link node too: the
 * root link's node, with `format_version` beside `link`.
 */
export function isLinkExtras(o: THREE.Object3D): boolean {
  const e = cadExtras(o);
  return e !== undefined && e.link !== undefined && e.role === undefined;
}

/** Whether a node's extras are the root node's: they have `format_version`. */
export function isRootExtras(o: THREE.Object3D): boolean {
  return cadExtras(o)?.format_version !== undefined;
}

/**
 * Find a link's node (or any node) by its name in the file, the name that
 * `links.<name>.node` gives. Several nodes may have the name (a part node is
 * named by its part, and parts may be named like anything else), so a node
 * whose extras mark it as a link node wins; otherwise the first node with the
 * name.
 *
 * GLTFLoader changes names: it replaces white space with `_` and drops
 * `[ ] . : /` (a link node `R25-A300 INTAKE` becomes `R25-A300_INTAKE`), and
 * it de-duplicates object names across nodes *and* meshes (a 2-primitive mesh
 * "arm" becomes objects "arm_1", "arm_2", which can collide with a link node
 * named "arm_1"). It keeps each node's name from the file in `userData.name`
 * (meshes don't get one), so that is matched first; `.name` is only matched on
 * objects without one (scenes built by hand).
 *
 * Nothing here depends on where the node is: a link node may sit inside
 * assembly nodes, below other nodes, before or after its parts.
 */
export function findNode(root: THREE.Object3D, name: string): THREE.Object3D | undefined {
  let link: THREE.Object3D | undefined;
  let first: THREE.Object3D | undefined;
  root.traverse((o) => {
    if (link || o.userData?.name !== name) return;
    if (isLinkExtras(o)) link = o;
    else first ??= o;
  });
  if (link || first) return link ?? first;
  root.traverse((o) => {
    if (link || o.userData?.name !== undefined || o.name !== name) return;
    if (isLinkExtras(o)) link = o;
    else first ??= o;
  });
  return link ?? first;
}

/**
 * The root node (the Z-up to Y-up wrapper, whose extras have `format_version`),
 * whatever its name. Since 2026-12-11 it is named after the robot's CAD file
 * (`RattleSnake`, `Arc Flash`) and is also the root link's node; before, it was
 * a node of its own named `robot`. Several nodes with `format_version` (not
 * written by the exporter): the first, depth first. None: as findNode finds
 * `robot` (a file without the format's extras).
 */
export function findRootNode(root: THREE.Object3D): THREE.Object3D | undefined {
  let found: THREE.Object3D | undefined;
  root.traverse((o) => {
    if (!found && isRootExtras(o)) found = o;
  });
  return found ?? findNode(root, "robot");
}

/** The name of findRootNode in earlier versions of this file. */
export const findRobotNode = findRootNode;

/**
 * A link node's rest transform: the one it had when the first poser bound it, kept in `userData.rig3dRest` from
 * then on. So a second rig on the same model (a new rig file, React re-creating a rig) gets the real rest even when
 * an earlier rig left the model posed, and so does a clone of a posed model (Object3D.clone copies userData).
 */
function restOf(node: THREE.Object3D): { restPosition: THREE.Vector3; restQuaternion: THREE.Quaternion } {
  const stored = node.userData.rig3dRest as { position?: unknown; quaternion?: unknown } | undefined;
  const valid = (v: unknown, n: number): v is Array<number> =>
    Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && Number.isFinite(x));
  if (!stored || !valid(stored.position, 3) || !valid(stored.quaternion, 4)) {
    node.userData.rig3dRest = { position: node.position.toArray(), quaternion: node.quaternion.toArray() };
    return { restPosition: node.position.clone(), restQuaternion: node.quaternion.clone() };
  }
  return {
    restPosition: new THREE.Vector3().fromArray(stored.position),
    restQuaternion: new THREE.Quaternion().fromArray(stored.quaternion),
  };
}

export function createPoser(root: THREE.Object3D, doc: RobotJoints): Poser {
  const targets = new Map<string, PoseTarget>();
  const missing: Array<MissingNode> = [];
  const problems: Array<string> = [];

  for (const [name, def] of Object.entries(doc.joints)) {
    const link = doc.links[def.child];
    const nodeName = link?.node;
    const node = nodeName === undefined ? undefined : findNode(root, nodeName);
    if (!node) {
      missing.push({ joint: name, link: def.child, node: nodeName });
      problems.push(
        link
          ? `joint "${name}": link "${def.child}" node "${nodeName}" not found in the model`
          : `joint "${name}": child link "${def.child}" is not in links`
      );
      continue;
    }
    const axis = new THREE.Vector3().fromArray(def.axis);
    if (!(axis.length() > 1e-9)) {
      problems.push(`joint "${name}": axis ${JSON.stringify(def.axis)} is zero`);
      continue;
    }
    axis.normalize();
    // Mirrored frames (docs/raw-format.md: det < 0 rest transforms are written as a
    // node matrix; three.js loads them as quaternion + negative scale S). The motion
    // must be right-handed about the physical axis in the robot frame:
    //   rest * Rot_a(sign(det P) * v), P = parent chain, and with rest = T R S:
    //   T R S Rot_a(phi) = T R Rot_{S a}(det(S) * phi) S, det(S) * det(W) = det(P).
    // Without mirroring this reduces to rest.quaternion * axisAngle(axis, v).
    const rotationAxis = axis.clone().multiply(node.scale);
    if (!(rotationAxis.length() > 1e-9)) {
      problems.push(`joint "${name}": node "${nodeName}" has a degenerate scale`);
      continue;
    }
    rotationAxis.normalize();
    let parentDet = 1;
    for (let o = node.parent; o && o !== root; o = o.parent) {
      o.updateMatrix();
      parentDet *= o.matrix.determinant();
    }
    targets.set(name, {
      joint: name,
      def,
      node,
      ...restOf(node),
      axis,
      rotationAxis,
      angleSign: parentDet < 0 ? -1 : 1,
    });
  }

  const q = new THREE.Quaternion();
  const d = new THREE.Vector3();

  function apply(values: Record<string, number>): void {
    for (const t of targets.values()) {
      // Own keys only: a joint may be named "constructor".
      const v = Object.hasOwn(values, t.joint) ? (values[t.joint] ?? 0) : 0;
      t.node.position.copy(t.restPosition);
      t.node.quaternion.copy(t.restQuaternion);
      if (t.def.type === "revolute" || t.def.type === "continuous") {
        // A continuous joint's value here is its angle (spinAngle in joints.ts), not its speed.
        t.node.quaternion.multiply(q.setFromAxisAngle(t.rotationAxis, t.angleSign * v));
      } else if (t.def.type === "prismatic") {
        // rest.quaternion.rotate(axis) * v, through the node's (mirroring) scale.
        t.node.position.add(d.copy(t.rotationAxis).applyQuaternion(t.restQuaternion).multiplyScalar(v));
      }
      // fixed: stays at rest
    }
  }

  return {
    targets,
    missing,
    problems,
    apply,
    pose(jointInputs = {}, elevatorInputs = {}) {
      const values = resolveJointValues(doc, jointInputs, elevatorInputs);
      apply(values);
      return values;
    },
    reset() {
      apply({});
    },
  };
}

/**
 * One robot in a scene: its controls (createRigState) bound to its model (createPoser). Create one per loaded model;
 * rigs share nothing, so a scene can hold several robots, also clones of one model (`gltf.scene.clone()` keeps the
 * names and extras a rig finds nodes by).
 *
 *   const rig = createRig(gltf.scene, doc, { smoothing: 0.03 });
 *   rig.set("arm_pivot", 1.0);                     // a plain joint, by name, SI (rad)
 *   rig.set("elevator", 0.762);                    // an elevator, by name: its total extension (m)
 *   // each frame:
 *   if (rig.update(dt)) render();                  // true when the pose changed
 */
export interface Rig extends RigState {
  /** The model's root, as given. */
  readonly root: THREE.Object3D;
  /** The poser that moves the link nodes (its targets hold each joint's node and rest transform). */
  readonly poser: Poser;
  /** Joints that cannot move because their link node is not in the model, and bad axes (createPoser). */
  readonly problems: ReadonlyArray<string>;
  /**
   * As RigState.update, and poses the model when the values changed. Also true on the first update and on the first
   * one after `reset`, which pose the model themselves: an app that renders only on true then draws that pose.
   */
  update(dt: number): boolean;
  /** As RigState.reset, and poses the model at once, without waiting for update. */
  reset(): void;
}

/**
 * Bind a rig file to a loaded model. Throws for a rig file that cannot be posed (docProblems); a joint whose node is
 * missing is reported in `problems` and the rest still move. The model is posed once, with every control at 0.
 */
export function createRig(root: THREE.Object3D, doc: RobotJoints, options: RigStateOptions = {}): Rig {
  const state = createRigState(doc, options);
  const poser = createPoser(root, doc);
  /** The model was posed outside update, which has not reported it yet. */
  let unreported = false;
  const poseNow = () => {
    state.update(0);
    poser.apply(state.values());
    unreported = true;
  };
  poseNow();
  return {
    ...state,
    poser,
    problems: poser.problems,
    reset() {
      state.reset();
      poseNow();
    },
    root,
    update(dt) {
      const changed = state.update(dt);
      if (changed) poser.apply(state.values());
      const report = changed || unreported;
      unreported = false;
      return report;
    },
  };
}

/** What rigOf reads of a model loaded by three's GLTFLoader (or drei's useGLTF): its parser's JSON and its userData. */
export interface LoadedGltf {
  parser?: { json?: unknown };
  userData?: Record<string, unknown>;
}

/**
 * The rig embedded in a model loaded by three's GLTFLoader (or drei's useGLTF), or undefined when it has none
 * (FORMAT.md, "The embedded rig"). Read from `gltf.parser.json`, else from `gltf.userData.gltfExtensions`, where three
 * puts the file's unknown top-level extensions. Returns the same object on every call, so it can be passed to useRig
 * as is. The rig is not checked: createRig throws for one that cannot be posed (docProblems).
 *
 *   const gltf = useGLTF(url);
 *   const doc = rigOf(gltf);
 */
export function rigOf(gltf: LoadedGltf): RobotJoints | undefined {
  const fromJson = embeddedRig(gltf.parser?.json);
  if (fromJson) return fromJson;
  const extensions = gltf.userData?.gltfExtensions;
  return embeddedRig({ extensions });
}
