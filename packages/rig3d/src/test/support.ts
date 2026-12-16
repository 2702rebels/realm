/**
 * Helpers for the vitest suites (Node, no DOM). Not published.
 *
 * The fixtures in src/test/fixtures are copies of cad-export's committed output: `samples/<name>/robot` (as
 * fixtures/samples/<name>) and `tests/vectors` (as fixtures/vectors). See fixtures/README.md.
 *
 * Only uncompressed GLBs are loaded here. Loading Draco or meshopt files is the app's business (the cad-export
 * viewer tests it); posing does not depend on how the geometry was stored.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/** src/test/fixtures/<rel>, as a path. */
export function fixture(rel: string): string {
  return fileURLToPath(new URL(`./fixtures/${rel}`, import.meta.url));
}

/** A committed sample's folder: fixtures/samples/<name>. */
export function sampleDir(name: string): string {
  return fixture(`samples/${name}`);
}

/**
 * The model and rig file of an export folder: the one `*.rig.json` and the `.glb` of the same name. When the folder
 * is missing or has no rig file it returns names that do not exist, so the test that reads them fails on a missing
 * file (and the other tests of the file still run).
 */
export function exportFiles(dir: string): { doc: string; glb: string } {
  const rig = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.endsWith(".rig.json")) : undefined;
  const name = rig ? rig.slice(0, -".rig.json".length) : "robot";
  return { doc: path.join(dir, `${name}.rig.json`), glb: path.join(dir, `${name}.glb`) };
}

/**
 * Every export folder the suites run on: the committed samples (fixtures/samples/<name>), plus CAD_EXPORT_SAMPLE_DIR
 * when it is set (another build of the exporter).
 */
export function sampleExportDirs(): Array<string> {
  const dirs = ["single-joint", "double-joint", "arm-slide", "elevator"].map(sampleDir);
  if (process.env.CAD_EXPORT_SAMPLE_DIR) dirs.push(path.resolve(process.env.CAD_EXPORT_SAMPLE_DIR));
  return dirs;
}

export function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
}

/** cad-export's samples/robot.rig.example.json, parsed. */
export function exampleDoc(): unknown {
  return readJson(fixture("samples/robot.rig.example.json"));
}

/** A Node Buffer as an ArrayBuffer of its own (GLTFLoader wants an ArrayBuffer). */
export function arrayBufferOf(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

export function readArrayBuffer(file: string): ArrayBuffer {
  return arrayBufferOf(fs.readFileSync(file));
}

/** Load an uncompressed GLB with GLTFLoader, world matrices updated. */
export async function loadGlb(buffer: ArrayBuffer): Promise<{ scene: THREE.Object3D }> {
  const gltf = await new GLTFLoader().parseAsync(buffer, "");
  gltf.scene.updateMatrixWorld(true);
  return { scene: gltf.scene };
}

/** Pack a glTF JSON (and an optional BIN chunk) as a GLB. */
export function packGlb(json: unknown, bin: Uint8Array = new Uint8Array(0)): ArrayBuffer {
  let jsonBytes = Buffer.from(JSON.stringify(json), "utf8");
  jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc((4 - (jsonBytes.length % 4)) % 4, 0x20)]);
  const binBytes = Buffer.concat([Buffer.from(bin), Buffer.alloc((4 - (bin.length % 4)) % 4, 0)]);
  const chunk = (type: number, data: Buffer) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, data]);
  };
  const body = Buffer.concat([chunk(0x4e4f534a, jsonBytes), ...(binBytes.length ? [chunk(0x004e4942, binBytes)] : [])]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + body.length, 8);
  return arrayBufferOf(Buffer.concat([header, body]));
}

/** Triangles drawn below `root`: every Mesh's index count (or vertex count) / 3. */
export function countTriangles(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    n += (g.index ? g.index.count : g.getAttribute("position").count) / 3;
  });
  return n;
}
