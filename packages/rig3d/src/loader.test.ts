import fs from "node:fs";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { embedRig } from "./glb";
import { loadRobot } from "./loader";
import { exportFiles, readJson, sampleDir } from "./test/support";

import type { RobotJoints } from "./format";

const files = exportFiles(sampleDir("single-joint"));
/** The sample without its rig: the exporter embeds one, and these tests choose what is embedded. */
const plainGlb = () => embedRig(new Uint8Array(fs.readFileSync(files.glb)), null);
const sampleDoc = () => readJson(files.doc) as RobotJoints;
const embeddedDoc = (): RobotJoints => ({ ...sampleDoc(), generator: { tool: "embedded" } });

/** A fake server: path -> response. Unknown paths are 404s. Records the requested URLs. */
function serve(routes: Record<string, () => Response>) {
  const requested: Array<string> = [];
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    requested.push(url.pathname + url.search);
    const route = routes[url.pathname];
    return route ? route() : new Response("not found", { status: 404, statusText: "Not Found" });
  });
  vi.stubGlobal("fetch", fetch);
  // three's FileLoader reports progress with ProgressEvent, which Node does not have
  if (typeof ProgressEvent === "undefined") {
    vi.stubGlobal(
      "ProgressEvent",
      class extends Event {
        constructor(type: string, init: Record<string, unknown> = {}) {
          super(type);
          Object.assign(this, init);
        }
      }
    );
  }
  return requested;
}

const bin = (bytes: Uint8Array) => () =>
  new Response(Buffer.from(bytes), { headers: { "content-type": "model/gltf-binary" } });
const json = (value: unknown) => () =>
  new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadRobot from bytes", () => {
  it("a .glb with an embedded rig", async () => {
    const doc = embeddedDoc();
    const robot = await loadRobot(embedRig(plainGlb(), doc));
    expect(robot.doc).toEqual(doc);
    expect(robot.scene).toBe(robot.gltf.scene);
  });

  it("ArrayBuffer, Uint8Array view and Blob", async () => {
    const doc = embeddedDoc();
    const bytes = embedRig(plainGlb(), doc);
    const padded = new Uint8Array(bytes.length + 16);
    padded.set(bytes, 8);
    const sources = [
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      padded.subarray(8, 8 + bytes.length),
      new Blob([Buffer.from(bytes)]),
    ];
    for (const source of sources) {
      const robot = await loadRobot(source as ArrayBuffer | Uint8Array | Blob);
      expect(robot.doc).toEqual(doc);
    }
  });

  it("no rig: doc is undefined and nothing is fetched", async () => {
    const requested = serve({});
    const robot = await loadRobot(plainGlb());
    expect(robot.doc).toBeUndefined();
    expect(robot.scene).toBe(robot.gltf.scene);
    expect(requested).toEqual([]);
  });

  it("uses the loader it is given", async () => {
    const loader = new GLTFLoader();
    const parse = vi.spyOn(loader, "parseAsync");
    await loadRobot(plainGlb(), { loader });
    expect(parse).toHaveBeenCalledTimes(1);
  });
});

describe("loadRobot from a URL", () => {
  const model = "http://test/models/Robot.glb?v=2";

  it("reads the embedded rig and fetches only the model", async () => {
    const doc = embeddedDoc();
    const requested = serve({
      "/models/Robot.glb": bin(embedRig(plainGlb(), doc)),
      "/models/Robot.rig.json": json(sampleDoc()),
    });
    const robot = await loadRobot(model);
    expect(robot.doc).toEqual(doc);
    expect(requested).toEqual(["/models/Robot.glb?v=2"]);
  });

  it("no embedded rig: a .rig.json beside the model is not looked for", async () => {
    const requested = serve({ "/models/Robot.glb": bin(plainGlb()), "/models/Robot.rig.json": json(sampleDoc()) });
    const robot = await loadRobot(new URL(model));
    expect(robot.doc).toBeUndefined();
    expect(requested).toEqual(["/models/Robot.glb?v=2"]);
  });

  it("a model that cannot be loaded throws", async () => {
    serve({});
    await expect(loadRobot(model)).rejects.toThrow();
  });
});
