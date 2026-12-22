import fs from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";

import { embeddedRig, embedRig, extractRig, RIG_EXTENSION, withEmbeddedRig } from "./glb";
import {
  arrayBufferOf,
  exportFiles,
  packGlb,
  readArrayBuffer,
  readJson,
  sampleDir,
  sampleExportDirs,
} from "./test/support";
import { createRig, findNode, rigOf } from "./three";

import type { RobotJoints } from "./format";

const { glb: elevatorGlb, doc: elevatorDocFile } = exportFiles(sampleDir("elevator"));
/** The elevator sample without its rig: the exporter embeds one, and these tests start from a model that has none. */
const glbBytes = () => embedRig(readArrayBuffer(elevatorGlb), null).buffer as ArrayBuffer;
const sampleDoc = () => readJson(elevatorDocFile) as RobotJoints;

/** The parts of a GLB: header length, JSON chunk (length, parsed) and the bytes after it. */
function parts(glb: Uint8Array | ArrayBuffer) {
  const bytes = glb instanceof Uint8Array ? glb : new Uint8Array(glb);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  return {
    length: view.getUint32(8, true),
    jsonLength,
    json: JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as Record<string, unknown>,
    rest: bytes.subarray(20 + jsonLength),
  };
}

async function load(bytes: Uint8Array | ArrayBuffer) {
  const buffer = bytes instanceof Uint8Array ? arrayBufferOf(Buffer.from(bytes)) : bytes;
  const gltf = await new GLTFLoader().parseAsync(buffer, "");
  gltf.scene.updateMatrixWorld(true);
  return gltf;
}

/** Every link node's world matrix after setting each control to a value inside its range. */
function posedMatrices(scene: THREE.Object3D, doc: RobotJoints): Array<Array<number>> {
  const rig = createRig(scene, doc);
  for (const c of rig.controls) rig.set(c.name, c.max !== null ? (c.min ?? 0) * 0.3 + c.max * 0.7 : 0.4);
  rig.update(0);
  scene.updateMatrixWorld(true);
  return Object.values(doc.links).map((l) => findNode(scene, l.node)!.matrixWorld.toArray());
}

describe("embedRig / extractRig on a real sample", () => {
  it("round-trips the rig", () => {
    const doc = sampleDoc();
    expect(extractRig(glbBytes())).toBeUndefined();
    expect(extractRig(embedRig(glbBytes(), doc))).toEqual(doc);
  });

  it("keeps the BIN chunk byte for byte, pads the JSON chunk to 4 and updates the header length", () => {
    const before = parts(glbBytes());
    const out = embedRig(glbBytes(), sampleDoc());
    const after = parts(out);
    expect(Buffer.from(after.rest).equals(Buffer.from(before.rest))).toBe(true);
    expect(after.jsonLength % 4).toBe(0);
    expect(after.length).toBe(out.byteLength);
    expect(after.json.extensionsUsed).toEqual([RIG_EXTENSION]);
    expect(after.json.extensionsRequired).toBeUndefined();
    // the rest of the JSON is unchanged
    const { extensions: _e, extensionsUsed: _u, ...others } = after.json;
    expect(others).toEqual(before.json);
  });

  it("still loads with GLTFLoader and poses the same as the separate files", async () => {
    const doc = sampleDoc();
    const plain = await load(glbBytes());
    const embedded = await load(embedRig(glbBytes(), doc));
    const got = rigOf(embedded);
    expect(got).toEqual(doc);
    expect(posedMatrices(embedded.scene, got!)).toEqual(posedMatrices(plain.scene, doc));
  });

  it("accepts a Uint8Array view that does not start at its buffer's start", () => {
    const doc = sampleDoc();
    const inner = embedRig(glbBytes(), doc);
    const outer = new Uint8Array(inner.length + 8);
    outer.set(inner, 4);
    const view = outer.subarray(4, 4 + inner.length);
    expect(extractRig(view)).toEqual(doc);
    expect(extractRig(embedRig(view, null))).toBeUndefined();
  });

  it("removes the rig with null, and drops an empty extensions and extensionsUsed", () => {
    const before = parts(glbBytes());
    const removed = embedRig(embedRig(glbBytes(), sampleDoc()), null);
    expect(extractRig(removed)).toBeUndefined();
    const after = parts(removed);
    expect(after.json).toEqual(before.json);
    expect("extensions" in after.json).toBe(false);
    expect("extensionsUsed" in after.json).toBe(false);
    expect(Buffer.from(after.rest).equals(Buffer.from(before.rest))).toBe(true);
    expect(after.length).toBe(removed.byteLength);
  });

  it("embedding twice is the same as once", () => {
    const doc = sampleDoc();
    const once = embedRig(glbBytes(), doc);
    const twice = embedRig(once, doc);
    expect(Buffer.from(twice).equals(Buffer.from(once))).toBe(true);
    expect(parts(twice).json.extensionsUsed).toEqual([RIG_EXTENSION]);
  });

  it("replaces an earlier rig", () => {
    const doc = sampleDoc();
    const other = { ...doc, generator: { tool: "other" } };
    expect(extractRig(embedRig(embedRig(glbBytes(), doc), other))).toEqual(other);
  });

  it("keeps the file's other extensions and their entries", () => {
    const base = parts(glbBytes());
    const json = {
      ...base.json,
      extensions: { EXT_other: { a: 1 } },
      extensionsUsed: ["EXT_other", "KHR_materials_unlit"],
      extensionsRequired: ["KHR_materials_unlit"],
    };
    const glb = packGlb(json, base.rest);
    const doc = sampleDoc();
    const withRig = parts(embedRig(glb, doc));
    expect(withRig.json.extensions).toEqual({ EXT_other: { a: 1 }, [RIG_EXTENSION]: doc });
    expect(withRig.json.extensionsUsed).toEqual(["EXT_other", "KHR_materials_unlit", RIG_EXTENSION]);
    expect(withRig.json.extensionsRequired).toEqual(["KHR_materials_unlit"]);
    const removed = parts(embedRig(embedRig(glb, doc), null));
    expect(removed.json).toEqual(json);
  });

  it("keeps non-ASCII text", () => {
    const doc = sampleDoc();
    const link = Object.keys(doc.links)[0]!;
    doc.links[link]!.display_name = "Bras élévateur – côté gauche 🤖";
    const out = embedRig(glbBytes(), doc);
    expect(extractRig(out)).toEqual(doc);
    expect(parts(out).jsonLength % 4).toBe(0);
  });
});

describe("withEmbeddedRig / embeddedRig", () => {
  const doc = { version: 1 } as unknown as RobotJoints;

  it("does not change its input", () => {
    const json = { asset: { version: "2.0" }, extensions: { EXT_a: {} }, extensionsUsed: ["EXT_a"] };
    const copy = structuredClone(json);
    const out = withEmbeddedRig(json, doc);
    expect(json).toEqual(copy);
    expect(embeddedRig(out)).toBe(doc);
    expect(withEmbeddedRig(out, null)).toEqual(json);
  });

  it("returns the stored object itself", () => {
    const json = withEmbeddedRig({ asset: { version: "2.0" } }, doc);
    expect(embeddedRig(json)).toBe(embeddedRig(json));
    expect(embeddedRig(json)).toBe(doc);
  });

  it("takes the rig out of extensionsRequired", () => {
    const json = {
      extensions: { [RIG_EXTENSION]: doc },
      extensionsUsed: [RIG_EXTENSION],
      extensionsRequired: [RIG_EXTENSION],
    };
    expect(withEmbeddedRig(json, doc)).toEqual({
      extensions: { [RIG_EXTENSION]: doc },
      extensionsUsed: [RIG_EXTENSION],
    });
  });

  it("finds nothing in files without a rig", () => {
    expect(embeddedRig({})).toBeUndefined();
    expect(embeddedRig({ extensions: { EXT_a: {} } })).toBeUndefined();
    expect(embeddedRig(null)).toBeUndefined();
    expect(embeddedRig({ extensions: { [RIG_EXTENSION]: "not an object" } })).toBeUndefined();
  });
});

describe("bad input", () => {
  const good = () => new Uint8Array(glbBytes());

  it("bad magic", () => {
    const b = good();
    b[0] = 0;
    expect(() => extractRig(b)).toThrow(/not a GLB/);
    expect(() => embedRig(new TextEncoder().encode('{"asset":{}}'), null)).toThrow(/not a GLB/);
    expect(() => extractRig(new Uint8Array(4))).toThrow(/not a GLB/);
  });

  it("unsupported version", () => {
    const b = good();
    new DataView(b.buffer).setUint32(4, 1, true);
    expect(() => extractRig(b)).toThrow(/version 1/);
  });

  it("truncated", () => {
    expect(() => extractRig(good().subarray(0, 100))).toThrow(/truncated/);
    const b = good();
    new DataView(b.buffer).setUint32(12, 1_000_000, true);
    expect(() => extractRig(b)).toThrow(/truncated/);
  });

  it("no JSON chunk", () => {
    const b = good();
    new DataView(b.buffer).setUint32(16, 0x004e4942, true); // BIN
    expect(() => extractRig(b)).toThrow(/not JSON/);
    const header = good().slice(0, 12);
    new DataView(header.buffer).setUint32(8, 12, true);
    expect(() => extractRig(header)).toThrow(/no JSON chunk/);
  });

  it("a JSON chunk that is not JSON", () => {
    const b = good();
    b[20] = 0x7a; // "z"
    expect(() => extractRig(b)).toThrow(/not valid JSON/);
  });
});

describe("rigOf", () => {
  it("reads the rig of a loaded model, the same object every time", async () => {
    const doc = sampleDoc();
    const gltf = await load(embedRig(glbBytes(), doc));
    const a = rigOf(gltf);
    expect(a).toEqual(doc);
    expect(rigOf(gltf)).toBe(a);
    // three also puts the extension in userData
    expect((gltf.userData.gltfExtensions as Record<string, unknown>)[RIG_EXTENSION]).toBe(a);
  });

  it("falls back to userData.gltfExtensions, and is undefined without a rig", async () => {
    const doc = sampleDoc();
    expect(rigOf({ userData: { gltfExtensions: { [RIG_EXTENSION]: doc } } })).toBe(doc);
    expect(rigOf({})).toBeUndefined();
    expect(rigOf(await load(glbBytes()))).toBeUndefined();
  });
});

// The samples keep the exporter's <name>.rig.json beside each .glb as the expected value: the rig embedded in the
// model must equal it. Samples without an embedded rig have nothing to compare.
describe("embedded rig of exported samples", () => {
  for (const dir of sampleExportDirs()) {
    const { glb, doc } = exportFiles(dir);
    const embedded = fs.existsSync(glb) ? extractRig(fs.readFileSync(glb)) : undefined;
    it.skipIf(!embedded)(`${dir}: equals the .rig.json`, () => {
      expect(embedded).toEqual(readJson(doc));
    });
  }
});
