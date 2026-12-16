/**
 * `@2702rebels/rig3d/glb`: the rig embedded in a model file. A robot is one `.glb` with its rig inside, which still
 * opens in any glTF viewer (FORMAT.md, "The embedded rig"). Apps read the rig only from there: a rig kept as a
 * separate `<name>.rig.json` while authoring must be put into the model with embedRig before an app can use it.
 *
 *   const doc = extractRig(await file.arrayBuffer()); // the rig in a .glb, or undefined
 *   const bytes = embedRig(glb, doc);                 // a new .glb with the rig in it (null: without)
 *
 * The rig is the rig document itself, stored at the glTF JSON's top-level `extensions.REBELS_rig3d`, with
 * `REBELS_rig3d` in `extensionsUsed` and never in `extensionsRequired`, so loaders that do not know it still show the
 * model. The same holds for a `.gltf`, whose JSON is the file: use embeddedRig and withEmbeddedRig on it.
 *
 * Nothing here checks that a rig is valid: that is docProblems (./format) and createRig (./three). Dependency-free.
 */
import type { RobotJoints } from "./format";

/** The name of the glTF extension that holds the rig. */
export const RIG_EXTENSION = "REBELS_rig3d";

/** A parsed glTF JSON, as far as this module reads it. */
export interface GltfJson {
  extensions?: Record<string, unknown>;
  extensionsUsed?: Array<string>;
  extensionsRequired?: Array<string>;
  [key: string]: unknown;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"

/**
 * The rig in a parsed glTF JSON object, or undefined when it has none. Returns the stored object itself, not a copy,
 * so its identity is stable (useRig compares `doc` by identity). The rig is not checked: see docProblems.
 */
export function embeddedRig(gltfJson: unknown): RobotJoints | undefined {
  if (!isObject(gltfJson)) return undefined;
  const extensions = gltfJson.extensions;
  if (!isObject(extensions)) return undefined;
  const rig = extensions[RIG_EXTENSION];
  return isObject(rig) ? (rig as unknown as RobotJoints) : undefined;
}

/**
 * A new glTF JSON object with the rig set to `doc`, or removed when `doc` is null. The input is not changed (the
 * result shares everything but `extensions` and the extension lists with it). Setting lists the extension in
 * `extensionsUsed` once; removing deletes it and drops `extensions` and `extensionsUsed` when that leaves them empty.
 * Other extensions are left alone. The rig is stored as given and not checked: see docProblems.
 */
export function withEmbeddedRig<T extends object>(gltfJson: T, doc: RobotJoints | null): T {
  if (!isObject(gltfJson)) throw new Error("rig3d: a glTF JSON must be an object");
  const out: GltfJson = { ...gltfJson };
  const extensions: Record<string, unknown> = isObject(out.extensions) ? { ...out.extensions } : {};
  const used = Array.isArray(out.extensionsUsed) ? out.extensionsUsed.filter((n) => n !== RIG_EXTENSION) : [];
  if (doc) {
    extensions[RIG_EXTENSION] = doc;
    used.push(RIG_EXTENSION);
  } else {
    delete extensions[RIG_EXTENSION];
  }
  if (Object.keys(extensions).length) out.extensions = extensions;
  else delete out.extensions;
  if (used.length) out.extensionsUsed = used;
  else delete out.extensionsUsed;
  // The rig is never required; drop it from extensionsRequired if a writer put it there.
  if (Array.isArray(out.extensionsRequired) && out.extensionsRequired.includes(RIG_EXTENSION)) {
    const required = out.extensionsRequired.filter((n) => n !== RIG_EXTENSION);
    if (required.length) out.extensionsRequired = required;
    else delete out.extensionsRequired;
  }
  return out as T;
}

/**
 * The rig embedded in `.glb` bytes, or undefined when it has none. Reads only the JSON chunk (no meshes are parsed).
 * Throws for bytes that are not a GLB. The rig is not checked: see docProblems.
 */
export function extractRig(glb: ArrayBuffer | Uint8Array): RobotJoints | undefined {
  return embeddedRig(readGlb(glb).json);
}

/**
 * New `.glb` bytes with the rig set to `doc`, or removed when `doc` is null (see withEmbeddedRig). The JSON chunk is
 * written again, padded with spaces to a multiple of 4 bytes; the chunks after it (BIN) are copied unchanged. Throws
 * for bytes that are not a GLB. The rig is stored as given and not checked: see docProblems.
 */
export function embedRig(glb: ArrayBuffer | Uint8Array, doc: RobotJoints | null): Uint8Array {
  const { json, rest } = readGlb(glb);
  const text = new TextEncoder().encode(JSON.stringify(withEmbeddedRig(json, doc)));
  const padded = Math.ceil(text.length / 4) * 4;
  const total = 12 + 8 + padded + rest.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, padded, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.length, 20 + padded);
  out.set(rest, 20 + padded);
  return out;
}

/** The parsed JSON chunk of a GLB, and every byte after it (the BIN chunk and any others), as a view. */
function readGlb(glb: ArrayBuffer | Uint8Array): { json: GltfJson; rest: Uint8Array } {
  const bytes = glb instanceof Uint8Array ? glb : new Uint8Array(glb);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error("rig3d: not a GLB (bad magic)");
  const version = view.getUint32(4, true);
  if (version !== 2) throw new Error(`rig3d: unsupported GLB version ${version} (only 2 is supported)`);
  const length = view.getUint32(8, true);
  if (length > bytes.length) throw new Error(`rig3d: truncated GLB (header says ${length} bytes, got ${bytes.length})`);
  if (length < 20) throw new Error("rig3d: GLB has no JSON chunk");
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON) throw new Error("rig3d: GLB's first chunk is not JSON");
  if (20 + jsonLength > length) throw new Error("rig3d: truncated GLB (JSON chunk runs past the end)");
  let json: unknown;
  try {
    // padding is spaces, but some writers use NULs
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)).replace(/\0+$/, ""));
  } catch (e) {
    throw new Error(`rig3d: GLB's JSON chunk is not valid JSON: ${(e as Error).message}`, { cause: e });
  }
  if (!isObject(json)) throw new Error("rig3d: GLB's JSON chunk is not an object");
  return { json, rest: bytes.subarray(20 + jsonLength, length) };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
