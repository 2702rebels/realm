import { encode as encodeMsgpack } from "@msgpack/msgpack";
import { FileDescriptorProto } from "protobufjs/ext/descriptor";
import { describe, expect, it, vi } from "vitest";

import { ProtobufRepository } from "../formats/protobuf";
import { DataSink } from "../sink";
import { loadWpiLog, WpiLogLoader } from "./loader";
import { decodeValue } from "./values";
import { WpiLogWriter } from "./writer";

import type { IFileDescriptorProto } from "protobufjs/ext/descriptor";

import type { CompositeDataChannel, DataChannel } from "../abstractions";
import type { WpiLogEntry } from "./format";

const encoder = new TextEncoder();
// Only the Node test runner supplies Buffer. The package targets both Node and browsers.
declare const Buffer: { from(bytes: Uint8Array): Uint8Array };
const encode = (s: string) => encoder.encode(s);

/** Little endian `double` values. */
const doubles = (...values: Array<number>) => {
  const view = new DataView(new ArrayBuffer(values.length * 8));
  values.forEach((v, i) => view.setFloat64(i * 8, v, true));
  return new Uint8Array(view.buffer);
};

/** Creates a sink with a logger spy. */
const createSink = (options?: ConstructorParameters<typeof DataSink>[0]) => {
  const logger = vi.fn<(message: string, error: unknown) => void>();
  const sink = new DataSink({ logger, ...options });
  return { sink, logger };
};

/** All channels of a sink, including sub-channels of composites (which `get` hides). */
const allChannels = (sink: DataSink) => (sink as unknown as { channels: Map<string, DataChannel> }).channels;

/** Gets a channel, including sub-channels of composites. */
const getAny = (sink: DataSink, source: string, name: string) => allChannels(sink).get(`${source}:${name}`);

const values = (channel: DataChannel | undefined) => channel?.records?.map((_) => [_.timestamp, _.value]);

/** Comparable snapshot of every channel of a sink. */
const dump = (sink: DataSink) =>
  Array.from(allChannels(sink), ([key, c]) => ({
    key,
    dataType: c.dataType,
    publishedDataType: c.publishedDataType,
    structuredType: c.structuredType,
    metadata: c.metadata,
    composite: c.composite?.id,
    records: c.records?.map((r) => ({ timestamp: r.timestamp, value: r.value as unknown })),
    dlq: c.dlq?.map((r) => ({ timestamp: r.timestamp, value: Array.from(r.value) })),
  }));

/** Encodes a protobuf file descriptor. */
const fileBytes = (fd: Record<string, unknown>) =>
  FileDescriptorProto.encode(FileDescriptorProto.fromObject(fd) as IFileDescriptorProto).finish();

const field = (name: string, number: number, type: string, typeName?: string) => ({
  name,
  number,
  label: "LABEL_OPTIONAL",
  type,
  typeName,
  jsonName: name,
});

const geometry2d = fileBytes({
  name: "geometry2d.proto",
  package: "wpi.proto",
  syntax: "proto3",
  messageType: [
    { name: "ProtobufTranslation2d", field: [field("x", 1, "TYPE_DOUBLE"), field("y", 2, "TYPE_DOUBLE")] },
    { name: "ProtobufRotation2d", field: [field("value", 1, "TYPE_DOUBLE")] },
    {
      name: "ProtobufPose2d",
      field: [
        field("translation", 1, "TYPE_MESSAGE", ".wpi.proto.ProtobufTranslation2d"),
        field("rotation", 2, "TYPE_MESSAGE", ".wpi.proto.ProtobufRotation2d"),
      ],
    },
  ],
});

const protoRepository = new ProtobufRepository();
protoRepository.add(geometry2d);

const protoPose = (x: number, y: number, value: number) =>
  protoRepository.pack("wpi.proto.ProtobufPose2d", { translation: { x, y }, rotation: { value } });

const pose = (x: number, y: number, value: number) => ({ translation: { x, y }, rotation: { value } });

/** Writes the struct schemas of `Pose2d` under the given name prefix. */
const writeStructSchemas = (writer: WpiLogWriter, prefix: string, timestamp: number) => {
  for (const [name, schema] of [
    ["Translation2d", "double x;double y"],
    ["Rotation2d", "double value"],
    ["Pose2d", "Translation2d translation;Rotation2d rotation"],
  ] as const) {
    const id = writer.start(`${prefix}/.schema/struct:${name}`, "structschema");
    writer.appendRaw(id, encode(schema), timestamp);
  }
};

/** Mulberry32 seeded PRNG. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/**
 * A log with every kind of channel: standard types, binary, json, msgpack with `bin` values, struct, struct
 * array and protobuf data arriving before their schemas, a composite channel, restarts and metadata.
 */
const richLog = () => {
  const writer = new WpiLogWriter({ extraHeader: '{"session":"rich"}' });
  const d = writer.start("NT:/drive/speed", "double", '{"unit":"m/s"}', 1);
  const raw = writer.start("NT:/raw", "raw");
  const unknown = writer.start("NT:/custom", "frobnicator");
  const json = writer.start("NT:/json", "json");
  const msgpack = writer.start("NT:/msgpack", "msgpack");
  const structPose = writer.start("NT:/pose", "struct:Pose2d");
  const structPoses = writer.start("NT:/poses", "struct:Pose2d[]");
  const protoPoseId = writer.start("NT:/proto", "proto:wpi.proto.ProtobufPose2d");
  const strings = writer.start("NT:/strings", "string[]");
  const type = writer.start("NT:/SmartDashboard/Field/.type", "string");
  const robot = writer.start("NT:/SmartDashboard/Field/Robot", "double[]");

  for (let i = 0; i < 20; ++i) {
    const ts = 1000 + i * 100;
    writer.appendDouble(d, i * 0.5, ts);
    writer.appendRaw(
      raw,
      new Uint8Array(i + 1).map((_, k) => k + i),
      ts
    );
    writer.appendRaw(unknown, new Uint8Array([i, 255 - i]), ts);
    writer.appendString(json, JSON.stringify({ i, tag: `#${i}` }), ts);
    writer.appendRaw(msgpack, encodeMsgpack({ i, bin: new Uint8Array([i, i + 1, i + 2]) }), ts);
    writer.appendRaw(structPose, doubles(i, -i, i / 10), ts);
    writer.appendRaw(structPoses, doubles(i, 1, 2, -i, 3, 4), ts);
    writer.appendRaw(protoPoseId, protoPose(i, i * 2, i / 4), ts);
    writer.appendStringArray(strings, [`a${i}`, "ñ€"], ts);
    if (i === 0) {
      writer.appendString(type, "Field2d", ts);
    }
    writer.appendDoubleArray(robot, [i, i + 1, i + 2], ts);

    if (i === 5) {
      // schemas arrive after the first data, half with and half without the `NT:` prefix
      writeStructSchemas(writer, "NT:", ts + 1);
    }
    if (i === 8) {
      const schema = writer.start("/.schema/proto:geometry2d.proto", "proto:FileDescriptorProto");
      writer.appendRaw(schema, geometry2d, ts + 1);
    }
    if (i === 10) {
      writer.setMetadata(d, '{"unit":"ft/s"}', ts);
      writer.finish(d, ts + 1);
      writer.start("NT:/drive/speed", "double", '{"unit":"m/s"}', ts + 2);
    }
  }

  return writer.flush();
};

describe("channels", () => {
  for (const [type, append, value, dataType] of [
    ["boolean", (w: WpiLogWriter, id: number) => w.appendBoolean(id, true, 10), true, "boolean"],
    ["int64", (w: WpiLogWriter, id: number) => w.appendInt64(id, -5, 10), -5, "number"],
    ["int", (w: WpiLogWriter, id: number) => w.appendInt64(id, 7, 10), 7, "number"],
    ["float", (w: WpiLogWriter, id: number) => w.appendFloat(id, 1.5, 10), 1.5, "number"],
    ["double", (w: WpiLogWriter, id: number) => w.appendDouble(id, 0.1, 10), 0.1, "number"],
    ["string", (w: WpiLogWriter, id: number) => w.appendString(id, "ñ€", 10), "ñ€", "string"],
    [
      "boolean[]",
      (w: WpiLogWriter, id: number) => w.appendBooleanArray(id, [true, false], 10),
      [true, false],
      "booleanArray",
    ],
    ["int64[]", (w: WpiLogWriter, id: number) => w.appendInt64Array(id, [1, -2], 10), [1, -2], "numberArray"],
    ["int[]", (w: WpiLogWriter, id: number) => w.appendInt64Array(id, [3], 10), [3], "numberArray"],
    ["float[]", (w: WpiLogWriter, id: number) => w.appendFloatArray(id, [0.5, 2], 10), [0.5, 2], "numberArray"],
    ["double[]", (w: WpiLogWriter, id: number) => w.appendDoubleArray(id, [0.1, 0.2], 10), [0.1, 0.2], "numberArray"],
    ["string[]", (w: WpiLogWriter, id: number) => w.appendStringArray(id, ["a", ""], 10), ["a", ""], "stringArray"],
    [
      "raw",
      (w: WpiLogWriter, id: number) => w.appendRaw(id, new Uint8Array([1, 2]), 10),
      new Uint8Array([1, 2]),
      "binary",
    ],
    ["rpc", (w: WpiLogWriter, id: number) => w.appendRaw(id, new Uint8Array([3]), 10), new Uint8Array([3]), "binary"],
    ["json", (w: WpiLogWriter, id: number) => w.appendString(id, '{"a":[1]}', 10), { a: [1] }, "json"],
    ["msgpack", (w: WpiLogWriter, id: number) => w.appendRaw(id, encodeMsgpack({ b: 2 }), 10), { b: 2 }, "json"],
  ] as const) {
    it(`loads '${type}' into a '${dataType}' channel`, () => {
      const writer = new WpiLogWriter();
      append(writer, writer.start("/value", type));
      const { sink, logger } = createSink();
      const result = loadWpiLog(writer.flush(), sink);
      const channel = sink.get("wpilog", "/value");
      expect(channel).toMatchObject({ source: "wpilog", id: "/value", dataType, publishedDataType: type });
      expect(values(channel)).toEqual([[10, value]]);
      expect(result.statistics).toMatchObject({ entriesAdded: 1, channelsAdded: 1, recordsEnqueued: 1 });
      expect(logger).not.toHaveBeenCalled();
    });
  }

  it("uses the source option and the entry name verbatim", () => {
    const writer = new WpiLogWriter();
    writer.appendDouble(writer.start("NT:/a b/c", "double"), 1, 10);
    const { sink } = createSink();
    loadWpiLog(writer.flush(), sink, { source: "log" });
    expect(values(sink.get("log", "NT:/a b/c"))).toEqual([[10, 1]]);
    expect(sink.get("wpilog", "NT:/a b/c")).toBeUndefined();
  });

  it("renames and skips entries with mapName, called once per Start", () => {
    const writer = new WpiLogWriter();
    const a = writer.start("NT:/a", "double");
    const skipped = writer.start("/skipped", "double");
    writer.appendDouble(a, 1, 10);
    writer.appendRaw(skipped, new Uint8Array(3), 10); // would be a value error if it were decoded
    writer.appendDouble(skipped, 2, 11);
    writer.appendDouble(a, 3, 12);
    writer.finish(a, 13);
    writer.start("NT:/a", "double", "", 14);

    const mapName = vi.fn((entry: WpiLogEntry) => (entry.name.startsWith("NT:") ? entry.name.slice(3) : undefined));
    const { sink } = createSink();
    const result = loadWpiLog(writer.flush(), sink, { mapName });
    expect(mapName).toHaveBeenCalledTimes(3);
    expect(values(sink.get("wpilog", "/a"))).toEqual([
      [10, 1],
      [12, 3],
    ]);
    expect(sink.get("wpilog", "/skipped")).toBeUndefined();
    expect(sink.get("wpilog", "NT:/a")).toBeUndefined();
    expect(result.statistics).toEqual({
      entriesAdded: 2,
      entriesSkipped: 1,
      channelsAdded: 1,
      recordsEnqueued: 2,
      recordsSkipped: 2,
      valueErrors: 0,
      enqueueRejections: 0,
    });
  });
});

describe("entry lifecycle", () => {
  it("routes a reused name according to its latest role as a schema or data channel", () => {
    const writer = new WpiLogWriter();
    const name = "NT:/.schema/struct:P";
    const first = writer.start(name, "structschema");
    writer.appendString(first, "uint8 x", 1);
    writer.finish(first);
    const second = writer.start(name, "int64");
    writer.appendInt64(second, 17, 2);
    writer.finish(second);
    const { sink, logger } = createSink();
    const loader = new WpiLogLoader(sink);
    loader.push(writer.flush());
    expect(values(sink.get("wpilog", name))).toEqual([[2, 17]]);
    writer.appendString(writer.start(name, "structschema"), "uint8 x", 3);
    loader.push(writer.flush());
    expect(sink.get("wpilog", name)).toBeUndefined();
    expect(logger).not.toHaveBeenCalled();
  });

  it("propagates a channel callback failure and retries with the original transformer", () => {
    const writer = new WpiLogWriter();
    writer.appendString(writer.start("/.schema/struct:P", "structschema"), "uint8 x", 1);
    const start = writer.size;
    writer.appendRaw(writer.start("/point", "struct:P"), Uint8Array.of(42), 2);
    const bytes = writer.flush();
    const onDataChannelAdded = vi.fn().mockImplementationOnce(() => {
      throw new Error("consumer failed");
    });
    const { sink, logger } = createSink({ onDataChannelAdded });
    const loader = new WpiLogLoader(sink);
    expect(() => loader.push(bytes)).toThrow("consumer failed");
    expect(loader.offset).toBe(start);
    expect(sink.get("wpilog", "/point")).toBeUndefined();
    expect(onDataChannelAdded).toHaveBeenCalledTimes(1);
    loader.push(bytes.subarray(loader.offset));
    expect(values(sink.get("wpilog", "/point"))).toEqual([[2, { x: 42 }]]);
    expect(logger).not.toHaveBeenCalled();
  });

  it("does not reactivate an old entry when a channel returns to its original type", () => {
    const writer = new WpiLogWriter();
    const obsolete = writer.start("/v", "int64");
    writer.start("/v", "double");
    const current = writer.start("/v", "int64");
    const { sink } = createSink();
    const loader = new WpiLogLoader(sink);
    loader.push(writer.flush());
    const resumed = new WpiLogLoader(sink, { state: loader.saveState() });
    writer.appendInt64(obsolete, 10, 20);
    writer.appendInt64(current, 11, 21);
    resumed.push(writer.flush());
    expect(values(sink.get("wpilog", "/v"))).toEqual([[21, 11]]);
    expect(resumed.statistics.recordsSkipped).toBe(1);
  });

  it("keeps the channel and its records when a name starts again with the same type", () => {
    const writer = new WpiLogWriter();
    let id = writer.start("/a", "double", '{"unit":"m"}');
    writer.appendDouble(id, 1, 10);
    writer.finish(id, 11);
    id = writer.start("/a", "double", '{"unit":"ft"}', 12);
    writer.appendDouble(id, 2, 13);

    const onDataChannelAdded = vi.fn();
    const { sink } = createSink({ onDataChannelAdded });
    const add = vi.spyOn(sink, "add");
    const result = loadWpiLog(writer.flush(), sink);
    expect(add).toHaveBeenCalledTimes(1);
    expect(onDataChannelAdded).toHaveBeenCalledTimes(1);
    const channel = sink.get("wpilog", "/a");
    expect(values(channel)).toEqual([
      [10, 1],
      [13, 2],
    ]);
    expect(channel?.metadata).toEqual({ unit: "ft" });
    expect(result.statistics).toMatchObject({ entriesAdded: 2, channelsAdded: 1, recordsEnqueued: 2 });
  });

  it("replaces the channel when a name starts again with another type", () => {
    const writer = new WpiLogWriter();
    const first = writer.start("/a", "double");
    writer.appendDouble(first, 1, 10);
    // still open: the second Start gets a new ID and the last declared type wins
    const second = writer.start("/a", "string");
    writer.appendString(second, "x", 11);
    writer.appendDouble(first, 2, 12);
    writer.setMetadata(first, '{"stale":true}', 13);

    const { sink } = createSink();
    const result = loadWpiLog(writer.flush(), sink);
    const channel = sink.get("wpilog", "/a");
    expect(channel).toMatchObject({ dataType: "string", publishedDataType: "string", metadata: undefined });
    expect(values(channel)).toEqual([[11, "x"]]);
    expect(result.statistics).toMatchObject({ channelsAdded: 2, recordsEnqueued: 2, recordsSkipped: 1 });
  });

  it("feeds one channel from two open entries with the same name", () => {
    const writer = new WpiLogWriter();
    const a = writer.start("/a", "double");
    const b = writer.start("/a", "double");
    expect(a).not.toBe(b);
    writer.appendDouble(a, 1, 10);
    writer.appendDouble(b, 2, 20);
    writer.finish(a, 21);
    writer.appendDouble(b, 3, 30);

    const { sink } = createSink();
    loadWpiLog(writer.flush(), sink);
    expect(values(sink.get("wpilog", "/a"))).toEqual([
      [10, 1],
      [20, 2],
      [30, 3],
    ]);
  });

  it("keeps the channel and its history after Finish", () => {
    const writer = new WpiLogWriter();
    const a = writer.start("/a", "double");
    writer.appendDouble(a, 1, 10);
    writer.finish(a, 11);

    const { sink } = createSink();
    loadWpiLog(writer.flush(), sink);
    expect(values(sink.get("wpilog", "/a"))).toEqual([[10, 1]]);
  });
});

describe("metadata", () => {
  it("passes Start metadata and applies Set Metadata like the sink does", () => {
    const writer = new WpiLogWriter();
    const json = writer.start("/json", "double", '{"a":1}');
    const text = writer.start("/text", "double", "plain");
    writer.start("/array", "double", "[1]");
    const empty = writer.start("/empty", "double");
    writer.setMetadata(json, '{"a":2}', 1);
    writer.setMetadata(text, "", 1);
    writer.setMetadata(empty, "now", 1);

    const { sink } = createSink();
    loadWpiLog(writer.flush(), sink);
    expect(sink.get("wpilog", "/json")?.metadata).toEqual({ a: 2 });
    expect(sink.get("wpilog", "/text")?.metadata).toBeUndefined();
    expect(sink.get("wpilog", "/array")?.metadata).toBe("[1]");
    expect(sink.get("wpilog", "/empty")?.metadata).toBe("now");
  });

  it("keeps metadata keys that the sink strips from NetworkTables topic properties", () => {
    const writer = new WpiLogWriter();
    const id = writer.start("/a", "double", '{"retained":true,"persistent":false,"cached":true,"unit":"V"}');
    writer.start("/b", "double", '{"retained":true}');

    const { sink } = createSink();
    const loader = new WpiLogLoader(sink);
    loader.push(writer.flush());
    expect(sink.get("wpilog", "/a")?.metadata).toEqual({ retained: true, persistent: false, cached: true, unit: "V" });
    expect(sink.get("wpilog", "/b")?.metadata).toEqual({ retained: true });

    // Set Metadata yields the same shape as Start
    writer.setMetadata(id, '{"cached":false}', 1);
    loader.push(writer.flush());
    expect(sink.get("wpilog", "/a")?.metadata).toEqual({ cached: false });
  });

  it("updates a composite channel through its `.type` entry and ignores sub-channels and schemas", () => {
    const writer = new WpiLogWriter();
    const type = writer.start("/SD/Field/.type", "string", '{"v":1}');
    const robot = writer.start("/SD/Field/Robot", "double[]", '{"v":1}');
    const schema = writer.start("/.schema/struct:T", "structschema", '{"v":1}');
    writer.setMetadata(type, '{"v":2}', 1);
    writer.setMetadata(robot, '{"v":2}', 1);
    writer.setMetadata(schema, '{"v":2}', 1);

    const { sink, logger } = createSink();
    loadWpiLog(writer.flush(), sink);
    expect(sink.get("wpilog", "/SD/Field")?.metadata).toEqual({ v: 2 });
    expect(getAny(sink, "wpilog", "/SD/Field/Robot")?.metadata).toEqual({ v: 1 });
    expect(logger).not.toHaveBeenCalled();
  });
});

describe("errors", () => {
  it("counts payloads that do not fit their type and continues", () => {
    const writer = new WpiLogWriter();
    const d = writer.start("/d", "double");
    const s = writer.start("/s", "string[]");
    writer.appendDouble(d, 1, 10);
    writer.appendRaw(d, new Uint8Array(3), 11);
    writer.appendRaw(s, new Uint8Array([9, 0, 0, 0]), 12);
    writer.appendDouble(d, 2, 13);

    const { sink, logger } = createSink();
    const result = loadWpiLog(writer.flush(), sink);
    expect(values(sink.get("wpilog", "/d"))).toEqual([
      [10, 1],
      [13, 2],
    ]);
    expect(result.statistics).toMatchObject({ recordsEnqueued: 2, valueErrors: 2, enqueueRejections: 0 });
    expect(logger).not.toHaveBeenCalled();
  });

  it("counts values the sink rejects; transformer failures go to the sink logger", () => {
    const writer = new WpiLogWriter();
    const j = writer.start("/j", "json");
    writer.appendString(j, "null", 10);
    writer.appendString(j, "{broken", 11);
    writer.appendString(j, '{"ok":1}', 12);

    const { sink, logger } = createSink();
    const result = loadWpiLog(writer.flush(), sink);
    expect(values(sink.get("wpilog", "/j"))).toEqual([[12, { ok: 1 }]]);
    expect(result.statistics).toMatchObject({ recordsEnqueued: 1, valueErrors: 0, enqueueRejections: 2 });
    expect(logger).toHaveBeenCalledTimes(1);
  });

  it("loads an empty json payload as an empty object, as NetworkTables delivers it", () => {
    const writer = new WpiLogWriter();
    writer.appendRaw(writer.start("/j", "json"), new Uint8Array(0), 10);

    const { sink, logger } = createSink();
    const result = loadWpiLog(writer.flush(), sink);
    expect(values(sink.get("wpilog", "/j"))).toEqual([[10, {}]]);
    expect(result.statistics.enqueueRejections).toBe(0);
    expect(logger).not.toHaveBeenCalled();
  });

  it("halts on a payload larger than maxPayloadSize", () => {
    const writer = new WpiLogWriter();
    // the Start payload has 22 bytes
    const r = writer.start("/r", "raw");
    writer.appendRaw(r, new Uint8Array(29), 10);
    const before = writer.size;
    writer.appendRaw(r, new Uint8Array(30), 11);
    writer.appendRaw(r, new Uint8Array(1), 12);
    const data = writer.flush();

    const result = loadWpiLog(data, createSink().sink, { maxPayloadSize: 30 });
    expect(result).toMatchObject({ halted: false, offset: data.length, pending: 0 });

    const { sink } = createSink();
    const halted = loadWpiLog(data, sink, { maxPayloadSize: 29 });
    expect(halted).toMatchObject({ halted: true, offset: before, pending: data.length - before });
    expect(halted.diagnostics.payloadTooLarge).toBe(1);
    expect(values(sink.get("wpilog", "/r"))).toEqual([[10, new Uint8Array(29)]]);

    const loader = new WpiLogLoader(createSink().sink, { maxPayloadSize: 29 });
    loader.push(data);
    expect(loader).toMatchObject({ halted: true, offset: before, pending: 0 });
    expect(loader.saveState().reader.halted).toBe(true);
  });
});

describe("timestamps", () => {
  it("passes timestamps through, ordering per channel, last record wins on equal timestamps", () => {
    const writer = new WpiLogWriter();
    const d = writer.start("/d", "double");
    writer.appendDouble(d, 3, 300);
    writer.appendDouble(d, 1, 100);
    writer.appendDouble(d, 2, 200);
    writer.appendDouble(d, 4, 200);
    writer.appendDouble(d, 5, 1);
    writer.appendDouble(d, 6, 0);
    writer.appendDouble(d, 7, 2 ** 40);

    const { sink } = createSink();
    const result = loadWpiLog(writer.flush(), sink);
    expect(values(sink.get("wpilog", "/d"))).toEqual([
      [0, 6],
      [1, 5],
      [100, 1],
      [200, 4],
      [300, 3],
      [2 ** 40, 7],
    ]);
    // all seven were accepted, one replaced another
    expect(result.statistics.recordsEnqueued).toBe(7);
  });
});

describe("structured data", () => {
  it.each([false, true])(
    "rejects an incomplete struct array without losing adjacent samples (schema first: %s)",
    (schemasFirst) => {
      const writer = new WpiLogWriter();
      const schema = writer.start("/.schema/struct:Point", "structschema");
      const points = writer.start("/points", "struct:Point[]");
      if (schemasFirst) writer.appendString(schema, "int16 x", 1);
      writer.appendRaw(points, Uint8Array.of(1, 0), 10);
      writer.appendRaw(points, Uint8Array.of(2, 0, 3), 20);
      writer.appendRaw(points, Uint8Array.of(4, 0, 5, 0), 30);
      if (!schemasFirst) writer.appendString(schema, "int16 x", 40);

      const { sink, logger } = createSink();
      const result = loadWpiLog(writer.flush(), sink);
      expect(values(sink.get("wpilog", "/points"))).toEqual([
        [10, [{ x: 1 }]],
        [30, [{ x: 4 }, { x: 5 }]],
      ]);
      expect(result.pending).toBe(0);
      expect(result.unresolvedRecords).toBe(0);
      expect(result.statistics.enqueueRejections).toBe(schemasFirst ? 1 : 0);
      expect(logger).toHaveBeenCalledTimes(1);
      expect(logger).toHaveBeenCalledWith(expect.stringContaining("/points"), expect.any(Error));
    }
  );

  it("reports unresolved records in a rotated log and resolves them with schemas from its own source", () => {
    const { sink } = createSink();
    const part = new WpiLogWriter();
    part.start("NT:/.schema/struct:P", "structschema");
    part.appendString(part.start("NT:/X/.type", "string"), "Panel", 9);
    part.appendRaw(part.start("NT:/X/p", "struct:P"), Uint8Array.of(17), 10);
    const loader = new WpiLogLoader(sink, { source: "log" });
    loader.push(part.flush());
    expect(loader.unresolvedRecords).toBe(1);
    expect(loader.statistics.enqueueRejections).toBe(0);

    // Neither the source nor the topic name is restricted to a single colon-free component.
    const other = new WpiLogWriter();
    other.appendString(other.start("/.schema/struct:P", "structschema"), "int8 other", 2);
    other.appendRaw(other.start("/X/p", "struct:P"), Uint8Array.of(18), 10);
    expect(loadWpiLog(other.flush(), sink, { source: "log:NT" }).unresolvedRecords).toBe(0);
    expect(loader.unresolvedRecords).toBe(1);
    expect(values(sink.get("log:NT", "/X/p"))).toEqual([[10, { other: 18 }]]);

    const first = new WpiLogWriter();
    first.appendString(first.start("NT:/.schema/struct:P", "structschema"), "uint8 x", 2);
    loadWpiLog(first.flush(), sink, { source: "log" });
    expect(loader.unresolvedRecords).toBe(0);
    expect(values(sink.get("log", "NT:/X"))?.at(-1)).toEqual([10, { ".type": "Panel", p: { x: 17 } }]);
  });

  for (const prefix of ["", "NT:"]) {
    for (const schemasFirst of [true, false]) {
      it(`decodes struct, struct array and protobuf with schemas named '${prefix}/.schema/…' ${schemasFirst ? "before" : "after"} the data`, () => {
        const writer = new WpiLogWriter();
        const p = writer.start(`${prefix}/pose`, "struct:Pose2d");
        const ps = writer.start(`${prefix}/poses`, "struct:Pose2d[]");
        const pp = writer.start(`${prefix}/proto`, "proto:wpi.proto.ProtobufPose2d");
        const schemas = () => {
          writeStructSchemas(writer, prefix, 5);
          writer.appendRaw(
            writer.start(`${prefix}/.schema/proto:geometry2d.proto`, "proto:FileDescriptorProto"),
            geometry2d,
            5
          );
        };
        if (schemasFirst) {
          schemas();
        }
        writer.appendRaw(p, doubles(1, 2, 3), 10);
        writer.appendRaw(ps, doubles(1, 2, 3, 4, 5, 6), 10);
        writer.appendRaw(pp, protoPose(7, 8, 9), 10);
        if (!schemasFirst) {
          schemas();
        }

        const { sink, logger } = createSink();
        loadWpiLog(writer.flush(), sink);
        expect(values(sink.get("wpilog", `${prefix}/pose`))).toEqual([[10, pose(1, 2, 3)]]);
        expect(values(sink.get("wpilog", `${prefix}/poses`))).toEqual([[10, [pose(1, 2, 3), pose(4, 5, 6)]]]);
        expect(values(sink.get("wpilog", `${prefix}/proto`))).toEqual([[10, pose(7, 8, 9)]]);
        for (const name of ["pose", "poses", "proto"]) {
          expect(sink.get("wpilog", `${prefix}/${name}`)?.dlq).toBeUndefined();
        }
        // schema entries are not channels
        expect(getAny(sink, "wpilog", `${prefix}/.schema/struct:Pose2d`)).toBeUndefined();
        expect(logger).not.toHaveBeenCalled();
      });
    }
  }

  it("builds composite channels from WPILib NetworkTables capture entries", () => {
    const writer = new WpiLogWriter();
    const type = writer.start("NT:/SmartDashboard/Field/.type", "string");
    const robot = writer.start("NT:/SmartDashboard/Field/Robot", "double[]");
    const other = writer.start("NT:/SmartDashboard/Field/Ball", "double[]");
    writer.appendDoubleArray(robot, [0, 0, 0], 5);
    writer.appendString(type, "Field2d", 10);
    writer.appendDoubleArray(robot, [1, 2, 3], 20);
    writer.appendDoubleArray(other, [4, 5, 6], 30);
    const data = writer.flush();

    for (const [mapName, name] of [
      [undefined, "NT:/SmartDashboard/Field"],
      [(e: WpiLogEntry) => e.name.slice(3), "/SmartDashboard/Field"],
    ] as const) {
      const { sink } = createSink();
      loadWpiLog(data, sink, { mapName });
      const composite = sink.get("wpilog", name) as CompositeDataChannel | undefined;
      expect(composite?.dataType).toBe("composite");
      expect(values(composite)).toEqual([
        [5, { Robot: [0, 0, 0] }],
        [10, { ".type": "Field2d", Robot: [0, 0, 0] }],
        [20, { ".type": "Field2d", Robot: [1, 2, 3] }],
        [30, { ".type": "Field2d", Robot: [1, 2, 3], Ball: [4, 5, 6] }],
      ]);
      expect(sink.get("wpilog", `${name}/Robot`)).toBeUndefined();
    }
  });
});

describe("streaming", () => {
  it("owns raw, MessagePack and deferred struct bytes from a reusable Node Buffer", () => {
    const writer = new WpiLogWriter();
    writer.appendRaw(writer.start("/raw", "raw"), Uint8Array.of(7), 10);
    writer.appendRaw(writer.start("/bin", "msgpack"), encodeMsgpack({ bytes: Uint8Array.of(42) }), 10);
    writer.appendRaw(writer.start("/point", "struct:P"), Uint8Array.of(9), 10);
    const { sink } = createSink();
    const loader = new WpiLogLoader(sink);
    const chunk = Buffer.from(writer.flush());
    const magic = decodeValue("raw", chunk.subarray(0, 6));
    loader.push(chunk);
    chunk.fill(0);
    writer.appendString(writer.start("/.schema/struct:P", "structschema"), "uint8 x", 20);
    loader.push(writer.flush());
    expect(magic).toEqual(encode("WPILOG"));
    expect(values(sink.get("wpilog", "/raw"))).toEqual([[10, Uint8Array.of(7)]]);
    expect(values(sink.get("wpilog", "/bin"))).toEqual([[10, { bytes: Uint8Array.of(42) }]]);
    expect(values(sink.get("wpilog", "/point"))).toEqual([[10, { x: 9 }]]);
  });

  it("resumes with the original names and skipped entries despite metadata changes", () => {
    const writer = new WpiLogWriter();
    const kept = writer.start("/a", "int64", "chosen");
    const skipped = writer.start("/b", "int64", "");
    writer.setMetadata(kept, "", 10);
    writer.setMetadata(skipped, "chosen", 10);
    const { sink } = createSink();
    const mapName = vi.fn((entry: WpiLogEntry) => entry.metadata || undefined);
    const first = new WpiLogLoader(sink, { mapName });
    first.push(writer.flush());
    const state = JSON.parse(JSON.stringify(first.saveState()));
    const resumed = new WpiLogLoader(sink, { state, mapName });
    writer.appendInt64(kept, 71, 20);
    writer.appendInt64(skipped, 42, 21);
    resumed.push(writer.flush());
    expect(values(sink.get("wpilog", "chosen"))).toEqual([[20, 71]]);
    expect(mapName).toHaveBeenCalledTimes(2);
    expect(resumed.statistics.recordsSkipped).toBe(1);
  });

  it("never lets the sink alias the chunk buffer", () => {
    const data = richLog();
    const reference = createSink();
    const expected = loadWpiLog(data.slice(), reference.sink);
    expect(reference.logger).not.toHaveBeenCalled();
    expect(expected.statistics.valueErrors + expected.statistics.enqueueRejections).toBe(0);

    // sanity: the log exercises the dead-letter queue, binary, msgpack `bin` and composite channels
    const snapshot = dump(reference.sink);
    expect(values(reference.sink.get("wpilog", "NT:/msgpack"))![0]).toEqual([
      1000,
      { i: 0, bin: new Uint8Array([0, 1, 2]) },
    ]);
    expect(snapshot.find((c) => c.key === "wpilog:NT:/raw")?.records?.length).toBe(20);
    expect(snapshot.find((c) => c.key === "wpilog:NT:/SmartDashboard/Field")?.dataType).toBe("composite");
    expect(values(reference.sink.get("wpilog", "NT:/pose"))?.length).toBe(20);
    expect(values(reference.sink.get("wpilog", "NT:/proto"))?.length).toBe(20);

    for (const size of [5, 13, 64, 1000]) {
      const next = random(size);
      const { sink, logger } = createSink();
      const loader = new WpiLogLoader(sink);
      const buffer = new Uint8Array(size);
      const parked = new Set<string>();
      for (let p = 0; p < data.length; p += size) {
        const chunk = data.subarray(p, p + size);
        buffer.set(chunk);
        loader.push(buffer.subarray(0, chunk.length));
        for (let i = 0; i < buffer.length; ++i) {
          buffer[i] = Math.floor(next() * 256);
        }
        for (const name of ["NT:/pose", "NT:/poses", "NT:/proto"]) {
          if ((sink.get("wpilog", name)?.dlq?.length ?? 0) > 0) {
            parked.add(name);
          }
        }
      }

      // struct and protobuf data waited in the dead-letter queue for their schemas
      expect(parked.size).toBe(3);

      expect(loader).toMatchObject({ offset: data.length, pending: 0 });
      expect(logger).not.toHaveBeenCalled();
      expect(dump(sink)).toEqual(snapshot);
      expect(loader.statistics).toEqual(expected.statistics);
    }
  });

  it("loads the same at every split point of a small log", () => {
    const data = richLog().subarray(0, 1500);
    const { sink } = createSink();
    const expected = loadWpiLog(data, sink);
    const snapshot = dump(sink);

    for (let split = 0; split <= data.length; ++split) {
      const target = createSink().sink;
      const loader = new WpiLogLoader(target);
      loader.push(data.subarray(0, split));
      loader.push(data.subarray(split));
      expect(loader.offset).toBe(expected.offset);
      expect(dump(target)).toEqual(snapshot);
    }
  });

  it("stops at a truncated record and continues when more bytes arrive", () => {
    const data = richLog();
    const { sink } = createSink();
    loadWpiLog(data, sink);
    const snapshot = dump(sink);

    for (const cut of [5, 100, 777, 2048, data.length - 1]) {
      const target = createSink().sink;
      const prefix = data.slice(0, cut);
      const truncated = loadWpiLog(prefix, target);
      expect(truncated.offset + truncated.pending).toBe(cut);
      expect(truncated.halted).toBe(false);

      const loader = new WpiLogLoader(createSink().sink);
      loader.push(prefix);
      expect(loader.offset).toBe(truncated.offset);
      expect(loader.pending).toBe(truncated.pending);
    }

    // a growing log: push what was appended since the previous call
    const target = createSink().sink;
    const loader = new WpiLogLoader(target);
    for (const end of [5, 100, 777, 2048, data.length]) {
      loader.push(data.subarray(loader.offset + loader.pending, end));
    }
    expect(loader).toMatchObject({ offset: data.length, pending: 0 });
    expect(dump(target)).toEqual(snapshot);
  });

  it("restores a saved state into a new loader with a sink that holds the earlier channels", () => {
    const data = richLog();
    const { sink } = createSink();
    loadWpiLog(data, sink);
    const snapshot = dump(sink);

    for (const fraction of [0.1, 0.35, 0.5, 0.9]) {
      const cut = Math.floor(data.length * fraction);
      const first = new WpiLogLoader(createSink().sink);
      first.push(data.subarray(0, cut));
      const state = JSON.parse(JSON.stringify(first.saveState())) as ReturnType<WpiLogLoader["saveState"]>;
      const offset = state.reader.offset;

      // a fresh sink holding what the first loader put into it: the log loaded up to the offset
      const target = createSink();
      loadWpiLog(data.subarray(0, offset), target.sink);
      const add = vi.spyOn(target.sink, "add");
      const restored = new WpiLogLoader(target.sink, { state });
      restored.push(data.subarray(offset, offset + 333));
      restored.push(data.subarray(offset + 333));
      expect(restored).toMatchObject({ offset: data.length, pending: 0 });
      // restored channels are not added again, a later Start of the same name and type does not add either
      for (const [, name] of add.mock.calls) {
        expect(state.channels.map((c) => c.name)).not.toContain(name);
      }
      expect(dump(target.sink)).toEqual(snapshot);
      expect(target.logger).not.toHaveBeenCalled();
    }
  });
});
