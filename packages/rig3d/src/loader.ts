/**
 * `@2702rebels/rig3d/loader`: loads a robot, one `.glb` with its rig embedded in it (FORMAT.md, "The embedded rig").
 *
 *   const { scene, doc } = await loadRobot("/models/RattleSnake.glb");
 *   scene3d.add(scene);
 *   if (doc) rig = createRig(scene, doc);
 *
 * The rig is read from the model only: nothing beside it is looked for, and a model without a rig gives an undefined
 * `doc`. A rig kept as a separate `<name>.rig.json` must first be put into the model (embedRig in ./glb).
 *
 * A separate entry from ./three so that importing ./three never pulls in GLTFLoader. The rig is not checked here:
 * createRig throws for one that cannot be posed (docProblems).
 */
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";

import { rigOf } from "./three";

import type * as THREE from "three";

import type { RobotJoints } from "./format";

/** Where a robot's model comes from: a URL, or the bytes of a `.glb` (or `.gltf` JSON). */
export type RobotSource = string | URL | ArrayBuffer | Uint8Array | Blob;

export interface LoadRobotOptions {
  /**
   * The loader to use: the app's own GLTFLoader, set up for Draco, Meshopt or KTX2 as its models need. Default: a plain
   * `new GLTFLoader()`.
   */
  loader?: GLTFLoader;
}

export interface LoadedRobot {
  gltf: GLTF;
  /** `gltf.scene`. */
  scene: THREE.Group;
  /** The rig embedded in the model, or undefined when it has none. */
  doc: RobotJoints | undefined;
}

/** Load a robot's model with GLTFLoader and read the rig embedded in it. Throws when the model cannot be loaded. */
export async function loadRobot(source: RobotSource, options: LoadRobotOptions = {}): Promise<LoadedRobot> {
  const loader = options.loader ?? new GLTFLoader();
  const gltf =
    typeof source === "string" || source instanceof URL
      ? await loader.loadAsync(typeof source === "string" ? source : source.href)
      : await loader.parseAsync(await bytesOf(source), "");
  return { doc: rigOf(gltf), gltf, scene: gltf.scene };
}

async function bytesOf(source: ArrayBuffer | Uint8Array | Blob): Promise<ArrayBuffer> {
  if (source instanceof ArrayBuffer) return source;
  if (source instanceof Uint8Array) {
    return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer;
  }
  return source.arrayBuffer();
}
