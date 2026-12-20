import { FileDescriptorProto } from "protobufjs/ext/descriptor";
import { describe, expect, it, vi } from "vitest";

import { DataSink } from "./sink";

import type { IFileDescriptorProto } from "protobufjs/ext/descriptor";

import type {
  CompositeDataChannel,
  DataChannel,
  DataTransformer,
  DataTypeImpl,
  StructuredTypeDescriptor,
} from "./abstractions";

const encoder = new TextEncoder();
const encode = (s: string) => encoder.encode(s);

/** Little-endian `double` values. */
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

/** Gets a channel, including sub-channels of composites (which `get` hides). */
const getAny = (sink: DataSink, source: string, name: string) =>
  (sink as unknown as { channels: Map<string, DataChannel> }).channels.get(`${source}:${name}`);

const values = (channel: DataChannel | undefined) => channel?.records?.map((_) => [_.timestamp, _.value]);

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

const trajectory = fileBytes({
  name: "trajectory.proto",
  package: "wpi.proto",
  syntax: "proto3",
  dependency: ["geometry2d.proto"],
  messageType: [
    {
      name: "ProtobufTrajectoryState",
      field: [field("time", 1, "TYPE_DOUBLE"), field("pose", 2, "TYPE_MESSAGE", ".wpi.proto.ProtobufPose2d")],
    },
  ],
});

/** Protobuf encoded `ProtobufTrajectoryState` built with a separate sink-independent repository. */
const encodeState = async (value: Record<string, unknown>) => {
  const { ProtobufRepository } = await import("./formats/protobuf");
  const repository = new ProtobufRepository();
  repository.add(geometry2d);
  repository.add(trajectory);
  return repository.pack("wpi.proto.ProtobufTrajectoryState", value);
};

describe("plain channels", () => {
  for (const [type, value, dataType] of [
    ["boolean", true, "boolean"],
    ["string", "abc", "string"],
    ["double", 1.5, "number"],
    ["float", 2.5, "number"],
    ["int", 3, "number"],
    ["int64", 4, "number"],
    ["boolean[]", [true, false], "booleanArray"],
    ["string[]", ["a", "b"], "stringArray"],
    ["double[]", [1.5, 2], "numberArray"],
    ["float[]", [1.5], "numberArray"],
    ["int[]", [1, 2], "numberArray"],
    ["int64[]", [1, 2, 3], "numberArray"],
    ["raw", new Uint8Array([1, 2]), "binary"],
    ["rpc", new Uint8Array([3]), "binary"],
  ] as Array<[string, DataTypeImpl, string]>) {
    it(`stores '${type}' values as '${dataType}'`, () => {
      const { sink } = createSink();
      sink.add("wpilog", "/value", type);
      expect(sink.enqueue("wpilog", "/value", 100, value)).toBe(true);
      const channel = sink.get("wpilog", "/value");
      expect(channel).toMatchObject({ source: "wpilog", id: "/value", dataType, publishedDataType: type });
      expect(values(channel)).toEqual([[100, value]]);
    });
  }

  it("ignores values for unknown channels", () => {
    const { sink } = createSink();
    expect(sink.enqueue("nt", "/unknown", 100, 1)).toBe(false);
  });

  it("keeps records sorted by timestamp", () => {
    const { sink } = createSink();
    sink.add("nt", "/a", "double");
    sink.enqueue("nt", "/a", 300, 3);
    sink.enqueue("nt", "/a", 100, 1);
    sink.enqueue("nt", "/a", 200, 2);
    sink.enqueue("nt", "/a", 200, 4);
    expect(values(sink.get("nt", "/a"))).toEqual([
      [100, 1],
      [200, 4],
      [300, 3],
    ]);
  });

  it("replaces an existing channel and drops its records when added again", () => {
    const { sink } = createSink();
    sink.add("nt", "/a", "double");
    sink.enqueue("nt", "/a", 100, 1);
    sink.add("nt", "/a", "string");
    expect(sink.get("nt", "/a")).toMatchObject({ dataType: "string" });
    expect(sink.get("nt", "/a")?.records).toBeUndefined();
  });

  it("stores JSON and msgpack values", () => {
    const { sink } = createSink();
    sink.add("nt", "/json", "json");
    sink.add("nt", "/msgpack", "msgpack");
    sink.enqueue("nt", "/json", 100, '{"a":1}');
    sink.enqueue("nt", "/msgpack", 100, new Uint8Array([0x81, 0xa1, 0x62, 0x02]));
    expect(values(sink.get("nt", "/json"))).toEqual([[100, { a: 1 }]]);
    expect(values(sink.get("nt", "/msgpack"))).toEqual([[100, { b: 2 }]]);
  });

  it("drops a JSON null value without logging and without queueing it", () => {
    const { sink, logger } = createSink();
    sink.add("nt", "/json", "json");
    expect(sink.enqueue("nt", "/json", 100, "null")).toBe(false);
    expect(logger).not.toHaveBeenCalled();
    expect(sink.get("nt", "/json")?.records).toBeUndefined();
    expect(sink.get("nt", "/json")?.dlq).toBeUndefined();
  });
});

describe("metadata", () => {
  it("strips standard properties", () => {
    const { sink } = createSink();
    sink.add("nt", "/a", "double", { persistent: true, retained: false, cached: true, unit: "m" });
    sink.add("nt", "/b", "double", { persistent: true, retained: false, cached: true });
    expect(sink.get("nt", "/a")?.metadata).toEqual({ unit: "m" });
    expect(sink.get("nt", "/b")?.metadata).toBeUndefined();
  });

  it("parses JSON object strings and keeps other strings", () => {
    const { sink } = createSink();
    sink.add("wpilog", "/a", "double", '{"unit":"m"}');
    sink.add("wpilog", "/b", "double", "not json");
    sink.add("wpilog", "/c", "double", "42");
    sink.add("wpilog", "/d", "double", "null");
    sink.add("wpilog", "/e", "double", "");
    expect(sink.get("wpilog", "/a")?.metadata).toEqual({ unit: "m" });
    expect(sink.get("wpilog", "/b")?.metadata).toBe("not json");
    // valid JSON that is not an object is kept as the original string
    expect(sink.get("wpilog", "/c")?.metadata).toBe("42");
    expect(sink.get("wpilog", "/d")?.metadata).toBe("null");
    expect(sink.get("wpilog", "/e")?.metadata).toBe("");
  });

  it("passes metadata to transformer channels", () => {
    const { sink } = createSink();
    sink.add("nt", "/pose", "struct:Pose", { persistent: true, source: "x" });
    expect(sink.get("nt", "/pose")?.metadata).toEqual({ source: "x" });
  });
});

describe("struct channels", () => {
  it("isolates schema queues, decoded values and publishers by source", () => {
    const { sink } = createSink();
    const publish = vi.fn();
    for (const source of ["live", "replay"]) {
      sink.add(source, "/.schema/struct:P", "structschema");
      sink.add(source, "/v", "struct:P", undefined, publish);
      sink.enqueue(source, "/v", 10, Uint8Array.of(255));
    }
    sink.enqueue("replay", "/.schema/struct:P", 11, encode("uint8 replay"));
    expect(sink.get("live", "/v")?.dlq).toHaveLength(1);
    expect(sink.get("live", "/v")?.records).toBeUndefined();
    sink.enqueue("live", "/.schema/struct:P", 12, encode("int8 live"));
    sink.enqueue("replay", "/v", 20, Uint8Array.of(255));
    expect(values(sink.get("live", "/v"))).toEqual([[10, { live: -1 }]]);
    expect(values(sink.get("replay", "/v"))).toEqual([
      [10, { replay: 255 }],
      [20, { replay: 255 }],
    ]);
    sink.get("replay", "/v")?.publish?.({ replay: 170 });
    expect(publish).toHaveBeenCalledWith("/v", "struct:P", Uint8Array.of(170));
  });

  it("passes the selected integer conversion to each source", () => {
    for (const int64 of ["auto", "number"] as const) {
      const { sink } = createSink({ int64 });
      sink.add("nt", "/.schema/struct:P", "structschema");
      sink.enqueue("nt", "/.schema/struct:P", 10, encode("uint64 x"));
      sink.add("nt", "/v", "struct:P");
      sink.enqueue("nt", "/v", 11, new Uint8Array(8).fill(255));
      expect(values(sink.get("nt", "/v"))).toEqual([[11, { x: int64 === "auto" ? "18446744073709551615" : 2 ** 64 }]]);
    }
  });

  for (const [source, prefix] of [
    ["nt", ""],
    ["wpilog", "NT:"],
  ] as Array<[string, string]>) {
    describe(`with prefix '${prefix}'`, () => {
      const schema = `${prefix}/.schema/struct:Translation2d`;
      const data = `${prefix}/pose`;

      it("decodes data arriving after the schema", () => {
        const { sink, logger } = createSink();
        sink.add(source, schema, "structschema");
        sink.enqueue(source, schema, 1000, encode("double x;double y"));
        sink.add(source, data, "struct:Translation2d");
        sink.enqueue(source, data, 2000, doubles(1, 2));
        expect(values(sink.get(source, data))).toEqual([[2000, { x: 1, y: 2 }]]);
        expect(sink.get(source, data)?.structuredType).toEqual({
          name: "Translation2d",
          format: "struct",
          isArray: false,
        });
        // schema entries are not data channels
        expect(sink.get(source, schema)).toBeUndefined();
        expect(logger).not.toHaveBeenCalled();
      });

      it("queues data arriving before the schema", () => {
        const { sink, logger } = createSink();
        sink.add(source, data, "struct:Translation2d");
        sink.add(source, schema, "structschema");
        expect(sink.enqueue(source, data, 3000, doubles(3, 4))).toBe(true);
        expect(sink.enqueue(source, data, 2000, doubles(1, 2))).toBe(true);
        expect(sink.get(source, data)?.records).toBeUndefined();
        expect(sink.get(source, data)?.dlq).toHaveLength(2);

        sink.enqueue(source, schema, 1000, encode("double x;double y"));
        expect(values(sink.get(source, data))).toEqual([
          [2000, { x: 1, y: 2 }],
          [3000, { x: 3, y: 4 }],
        ]);
        expect(sink.get(source, data)?.dlq).toBeUndefined();
        expect(logger).not.toHaveBeenCalled();
      });
    });
  }

  it("replays a channel that needs two schemas exactly once, when the last one arrives", () => {
    const { sink, logger } = createSink();
    const onDataChannelAdded = vi.fn();
    sink.add("nt", "/.schema/struct:Pose", "structschema");
    sink.add("nt", "/.schema/struct:Translation", "structschema");
    sink.add("nt", "/pose", "struct:Pose");

    sink.enqueue("nt", "/pose", 300, doubles(3, 3, 3));
    sink.enqueue("nt", "/pose", 100, doubles(1, 1, 1));

    // outer struct first: nested struct still unknown, nothing is lost
    sink.enqueue("nt", "/.schema/struct:Pose", 10, encode("Translation t;double r"));
    expect(sink.get("nt", "/pose")?.records).toBeUndefined();
    expect(sink.get("nt", "/pose")?.dlq).toHaveLength(2);

    sink.enqueue("nt", "/pose", 200, doubles(2, 2, 2));
    expect(sink.get("nt", "/pose")?.dlq).toHaveLength(3);

    sink.enqueue("nt", "/.schema/struct:Translation", 20, encode("double x;double y"));
    expect(values(sink.get("nt", "/pose"))).toEqual([
      [100, { t: { x: 1, y: 1 }, r: 1 }],
      [200, { t: { x: 2, y: 2 }, r: 2 }],
      [300, { t: { x: 3, y: 3 }, r: 3 }],
    ]);
    expect(sink.get("nt", "/pose")?.dlq).toBeUndefined();

    // the same schema published again (reconnect) does not replay anything
    sink.enqueue("nt", "/.schema/struct:Translation", 30, encode("double x;double y"));
    expect(sink.get("nt", "/pose")?.records).toHaveLength(3);
    expect(logger).not.toHaveBeenCalled();
    expect(onDataChannelAdded).not.toHaveBeenCalled();
  });

  it("decodes a struct whose nested struct schema arrived first but was unresolved", () => {
    const { sink, logger } = createSink();
    for (const name of ["Rectangle2d", "Pose2d", "Translation2d", "Rotation2d"]) {
      sink.add("nt", `/.schema/struct:${name}`, "structschema");
    }
    sink.add("nt", "/rect", "struct:Rectangle2d");
    sink.enqueue("nt", "/.schema/struct:Pose2d", 1, encode("Translation2d translation;Rotation2d rotation"));
    sink.enqueue("nt", "/.schema/struct:Rectangle2d", 2, encode("Pose2d center;double xWidth;double yWidth"));
    sink.enqueue("nt", "/rect", 100, doubles(1, 2, 3, 4, 5));
    sink.enqueue("nt", "/.schema/struct:Rotation2d", 3, encode("double value"));
    sink.enqueue("nt", "/.schema/struct:Translation2d", 4, encode("double x;double y"));
    expect(values(sink.get("nt", "/rect"))).toEqual([
      [100, { center: { translation: { x: 1, y: 2 }, rotation: { value: 3 } }, xWidth: 4, yWidth: 5 }],
    ]);
    expect(logger).not.toHaveBeenCalled();
  });

  it("stores a copy of queued data", () => {
    const { sink } = createSink();
    sink.add("wpilog", "/.schema/struct:T", "structschema");
    sink.add("wpilog", "/t", "struct:T");
    const chunk = new Uint8Array(32);
    chunk.set(doubles(7, 8), 4);
    sink.enqueue("wpilog", "/t", 100, chunk.subarray(4, 20));
    // the reader reuses its chunk buffer
    chunk.fill(0);
    sink.enqueue("wpilog", "/.schema/struct:T", 1, encode("double x;double y"));
    expect(values(sink.get("wpilog", "/t"))).toEqual([[100, { x: 7, y: 8 }]]);
  });

  it("decodes top-level struct arrays", () => {
    const { sink } = createSink();
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.enqueue("nt", "/.schema/struct:T", 1, encode("double x;double y"));
    sink.add("nt", "/ts", "struct:T[]");
    sink.enqueue("nt", "/ts", 100, doubles(1, 2, 3, 4));
    sink.enqueue("nt", "/ts", 200, new Uint8Array(0));
    expect(values(sink.get("nt", "/ts"))).toEqual([
      [
        100,
        [
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ],
      ],
      [200, []],
    ]);
    expect(sink.get("nt", "/ts")?.structuredType).toEqual({ name: "T", format: "struct", isArray: true });
  });

  it("logs garbage data and schema", () => {
    const { sink, logger } = createSink();
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.add("nt", "/t", "struct:T");
    expect(sink.enqueue("nt", "/.schema/struct:T", 1, encode("double x[;"))).toBe(false);
    expect(logger).toHaveBeenLastCalledWith(
      "Transformer 'StructDataTransformer' failed to ingest schema data",
      expect.any(Error)
    );

    sink.enqueue("nt", "/.schema/struct:T", 1, encode("double x;double y"));
    expect(sink.enqueue("nt", "/t", 100, new Uint8Array(3))).toBe(false);
    expect(logger).toHaveBeenLastCalledWith(
      "Transformer 'StructDataTransformer' failed to transform data in channel 'nt:/t'",
      expect.any(Error)
    );
    expect(sink.get("nt", "/t")?.records).toBeUndefined();
  });

  it("logs undecodable queued data with the data channel identifier", () => {
    const { sink, logger } = createSink();
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.add("nt", "/t", "struct:T");
    sink.enqueue("nt", "/t", 100, new Uint8Array(3));
    sink.enqueue("nt", "/t", 200, doubles(1, 2));
    sink.enqueue("nt", "/.schema/struct:T", 1, encode("double x;double y"));
    expect(logger).toHaveBeenCalledTimes(1);
    expect(logger).toHaveBeenLastCalledWith(
      "Transformer 'StructDataTransformer' failed to transform data in channel 'nt:/t'",
      expect.any(Error)
    );
    expect(values(sink.get("nt", "/t"))).toEqual([[200, { x: 1, y: 2 }]]);
  });

  it("logs a failed inspection and registers a binary channel", () => {
    const { sink, logger } = createSink();
    sink.add("nt", "/.schema/struct:T", "raw");
    expect(logger).toHaveBeenCalledWith("Transformer 'StructDataTransformer' inspection failed", expect.any(Error));
    expect(sink.get("nt", "/.schema/struct:T")).toMatchObject({ dataType: "binary" });
  });
});

describe("protobuf channels", () => {
  it("keeps conflicting file descriptors and pending records independent by source", () => {
    const { sink } = createSink();
    for (const source of ["a", "b"]) {
      sink.add(source, "/.schema/proto:point.proto", "proto:FileDescriptorProto");
      sink.add(source, "/point", "proto:test.Point");
      sink.enqueue(source, "/point", 10, Uint8Array.of(8, 7));
    }
    for (const source of ["a", "b"]) {
      expect(sink.get(source, "/point")?.dlq).toHaveLength(1);
      const descriptor = fileBytes({
        name: "point.proto",
        package: "test",
        syntax: "proto3",
        messageType: [{ name: "Point", field: [field(source, 1, "TYPE_UINT32")] }],
      });
      sink.enqueue(source, "/.schema/proto:point.proto", 2, descriptor);
      expect(values(sink.get(source, "/point"))).toEqual([[10, { [source]: 7 }]]);
    }
  });

  const STATE = "wpi.proto.ProtobufTrajectoryState";

  for (const [source, prefix] of [
    ["nt", ""],
    ["wpilog", "NT:"],
  ] as Array<[string, string]>) {
    it(`replays data once all imported file descriptors arrive (prefix '${prefix}')`, async () => {
      const { sink, logger } = createSink();
      const value = { time: 1, pose: { translation: { x: 0, y: 2 }, rotation: { value: 0 } } };
      sink.add(source, `${prefix}/.schema/proto:trajectory.proto`, "proto:FileDescriptorProto");
      sink.add(source, `${prefix}/.schema/proto:geometry2d.proto`, "proto:FileDescriptorProto");
      sink.add(source, `${prefix}/state`, `proto:${STATE}`);

      sink.enqueue(source, `${prefix}/state`, 200, await encodeState({ ...value, time: 2 }));
      sink.enqueue(source, `${prefix}/.schema/proto:trajectory.proto`, 1, trajectory);
      expect(sink.get(source, `${prefix}/state`)?.dlq).toHaveLength(1);

      sink.enqueue(source, `${prefix}/state`, 100, await encodeState(value));
      expect(sink.get(source, `${prefix}/state`)?.dlq).toHaveLength(2);

      sink.enqueue(source, `${prefix}/.schema/proto:geometry2d.proto`, 2, geometry2d);
      expect(values(sink.get(source, `${prefix}/state`))).toEqual([
        [100, value],
        [200, { ...value, time: 2 }],
      ]);
      expect(sink.get(source, `${prefix}/state`)?.dlq).toBeUndefined();

      sink.enqueue(source, `${prefix}/state`, 300, await encodeState({ time: 3 }));
      expect(sink.get(source, `${prefix}/state`)?.records?.[2]).toEqual({
        timestamp: 300,
        value: { time: 3, pose: null },
      });
      expect(logger).not.toHaveBeenCalled();
    });
  }

  it("stores structured-clone safe values", async () => {
    const { sink } = createSink();
    sink.add("nt", "/.schema/proto:geometry2d.proto", "proto:FileDescriptorProto");
    sink.add("nt", "/.schema/proto:trajectory.proto", "proto:FileDescriptorProto");
    sink.enqueue("nt", "/.schema/proto:geometry2d.proto", 1, geometry2d);
    sink.enqueue("nt", "/.schema/proto:trajectory.proto", 1, trajectory);
    sink.add("nt", "/state", `proto:${STATE}`);
    sink.enqueue("nt", "/state", 100, await encodeState({ time: 0, pose: { translation: { x: 0, y: 1 } } }));
    expect(structuredClone(sink.get("nt", "/state")?.records?.[0]?.value)).toEqual({
      time: 0,
      pose: { translation: { x: 0, y: 1 }, rotation: null },
    });
  });
});

describe("composite channels", () => {
  it("preserves the entire adopted history if a removal callback throws", () => {
    const { sink } = createSink({
      onDataChannelRemoved: () => {
        throw new Error("observer");
      },
    });
    sink.add("nt", "X/a", "int");
    sink.add("nt", "X/b", "int");
    sink.enqueue("nt", "X/a", 10, 1);
    sink.enqueue("nt", "X/b", 20, 2);
    expect(() => sink.add("nt", "X/.type", "string")).toThrow("observer");
    sink.add("nt", "X/.type", "string");
    expect(values(sink.get("nt", "X"))).toEqual([
      [10, { a: 1 }],
      [20, { a: 1, b: 2 }],
    ]);
  });

  it("treats arrays and binary values as leaves when a later sub-channel needs an object", () => {
    const { sink } = createSink();
    sink.add("nt", "X/.type", "string");
    sink.add("nt", "X/a", "double[]");
    sink.add("nt", "X/a/length", "int");
    sink.add("nt", "X/b", "raw");
    sink.add("nt", "X/b/length", "int");
    sink.enqueue("nt", "X/a", 10, [1, 2]);
    sink.enqueue("nt", "X/b", 10, Uint8Array.of(3));
    sink.enqueue("nt", "X/a/length", 20, -1);
    sink.enqueue("nt", "X/b/length", 20, 50);
    expect(values(sink.get("nt", "X"))).toEqual([
      [10, { a: [1, 2], b: Uint8Array.of(3) }],
      [20, { a: { length: -1 }, b: { length: 50 } }],
    ]);
  });

  it("propagates late updates up to the next explicit write, even when the value repeats", () => {
    const { sink } = createSink();
    sink.add("nt", "X/.type", "string");
    sink.add("nt", "X/a", "int");
    sink.add("nt", "X/b", "int");
    sink.enqueue("nt", "X/a", 10, 1);
    sink.enqueue("nt", "X/b", 30, 3);
    sink.enqueue("nt", "X/a", 40, 1);
    sink.enqueue("nt", "X/b", 40, 4);
    sink.enqueue("nt", "X/b", 50, 5);
    sink.enqueue("nt", "X/a", 20, 2);
    sink.enqueue("nt", "X/a", 20, 9);
    expect(values(sink.get("nt", "X"))).toEqual([
      [10, { a: 1 }],
      [20, { a: 9 }],
      [30, { a: 9, b: 3 }],
      [40, { a: 1, b: 4 }],
      [50, { a: 1, b: 5 }],
    ]);
  });

  it.each(["a", "b"])("merges histories chronologically when %s was registered first", (first) => {
    const { sink } = createSink();
    sink.add("nt", "X/" + first, "double");
    sink.add("nt", first === "a" ? "X/b" : "X/a", "double");
    sink.enqueue("nt", "X/a", 10, 1);
    sink.enqueue("nt", "X/b", 20, 2);
    sink.enqueue("nt", "X/b", 25, 3);
    sink.enqueue("nt", "X/a", 30, 4);
    sink.add("nt", "X/.type", "string");
    expect(values(sink.get("nt", "X"))).toEqual([
      [10, { a: 1 }],
      [20, { a: 1, b: 2 }],
      [25, { a: 1, b: 3 }],
      [30, { a: 4, b: 3 }],
    ]);
  });

  it("adopts an existing nested composite, preserving old and new sub-channels and type updates", () => {
    const onDataChannelRemoved = vi.fn();
    const { sink } = createSink({ onDataChannelRemoved });
    sink.add("nt", "X/Y/.type", "string");
    sink.add("nt", "X/Y/y", "double");
    sink.enqueue("nt", "X/Y/.type", 10, "Child");
    sink.enqueue("nt", "X/Y/y", 11, 3);
    sink.enqueue("nt", "X/Y/y", 13, 5);
    sink.add("nt", "X/.type", "string");
    expect(onDataChannelRemoved).toHaveBeenCalledTimes(1);
    sink.enqueue("nt", "X/.type", 14, "Root");
    sink.enqueue("nt", "X/Y/.type", 15, "Updated");
    sink.add("nt", "X/Y/x", "double");
    sink.enqueue("nt", "X/Y/x", 16, 4);
    sink.enqueue("nt", "X/Y/y", 17, 7);
    sink.enqueue("nt", "X/Y/x", 12, 2);
    expect(values(sink.get("nt", "X"))).toEqual([
      [10, { Y: { ".type": "Child" } }],
      [11, { Y: { ".type": "Child", y: 3 } }],
      [12, { Y: { ".type": "Child", y: 3, x: 2 } }],
      [13, { Y: { ".type": "Child", y: 5, x: 2 } }],
      [14, { ".type": "Root", Y: { ".type": "Child", y: 5, x: 2 } }],
      [15, { ".type": "Root", Y: { ".type": "Updated", y: 5, x: 2 } }],
      [16, { ".type": "Root", Y: { ".type": "Updated", y: 5, x: 4 } }],
      [17, { ".type": "Root", Y: { ".type": "Updated", y: 7, x: 4 } }],
    ]);
  });

  it("rolls sub-channels into a composite announced first", () => {
    const onDataChannelAdded = vi.fn();
    const onDataChannelRemoved = vi.fn();
    const { sink } = createSink({ onDataChannelAdded, onDataChannelRemoved });
    sink.add("nt", "/SD/Field/.type", "string");
    sink.add("nt", "/SD/Field/Robot", "double[]");

    const composite = sink.get("nt", "/SD/Field") as CompositeDataChannel;
    expect(composite).toMatchObject({ dataType: "composite", id: "/SD/Field" });
    expect(composite.channels).toEqual(new Map([["/SD/Field/Robot", ["Robot"]]]));
    expect(sink.get("nt", "/SD/Field/Robot")).toBeUndefined();
    expect(getAny(sink, "nt", "/SD/Field/Robot")?.composite).toBe(composite);
    expect(onDataChannelAdded).toHaveBeenCalledTimes(1);
    expect(onDataChannelAdded).toHaveBeenCalledWith(composite);
    expect(onDataChannelRemoved).not.toHaveBeenCalled();

    sink.enqueue("nt", "/SD/Field/.type", 10, "Field2d");
    sink.enqueue("nt", "/SD/Field/Robot", 20, [1, 2, 3]);
    expect(composite.structuredType).toEqual({ name: "Field2d", format: "composite" });
    expect(values(composite)).toEqual([
      [10, { ".type": "Field2d" }],
      [20, { ".type": "Field2d", Robot: [1, 2, 3] }],
    ]);
  });

  it("adopts existing channels and their records when the composite is announced last", () => {
    const onDataChannelAdded = vi.fn();
    const onDataChannelRemoved = vi.fn();
    const { sink } = createSink({ onDataChannelAdded, onDataChannelRemoved });
    sink.add("wpilog", "/SD/Field/Robot", "double[]");
    sink.enqueue("wpilog", "/SD/Field/Robot", 5, [0, 0, 0]);
    const robot = sink.get("wpilog", "/SD/Field/Robot")!;
    expect(onDataChannelAdded).toHaveBeenCalledWith(robot);

    sink.add("wpilog", "/SD/Field/.type", "string");
    const composite = sink.get("wpilog", "/SD/Field") as CompositeDataChannel;
    expect(onDataChannelRemoved).toHaveBeenCalledWith(robot);
    expect(robot.composite).toBe(composite);
    expect(sink.get("wpilog", "/SD/Field/Robot")).toBeUndefined();

    sink.enqueue("wpilog", "/SD/Field/.type", 10, "Field2d");
    sink.enqueue("wpilog", "/SD/Field/Robot", 20, [1, 2, 3]);
    expect(values(composite)).toEqual([
      [5, { Robot: [0, 0, 0] }],
      [10, { ".type": "Field2d", Robot: [0, 0, 0] }],
      [20, { ".type": "Field2d", Robot: [1, 2, 3] }],
    ]);
  });

  it("treats nested `.type` entries as sub-channels", () => {
    const { sink } = createSink();
    sink.add("nt", "/SD/Mech/.type", "string");
    sink.add("nt", "/SD/Mech/root/.type", "string");
    sink.add("nt", "/SD/Mech/root/x", "double");
    const composite = sink.get("nt", "/SD/Mech") as CompositeDataChannel;
    expect(composite.channels).toEqual(
      new Map([
        ["/SD/Mech/root/.type", ["root", ".type"]],
        ["/SD/Mech/root/x", ["root", "x"]],
      ])
    );
    sink.enqueue("nt", "/SD/Mech/.type", 10, "Mechanism2d");
    sink.enqueue("nt", "/SD/Mech/root/.type", 10, "MechanismRoot2d");
    sink.enqueue("nt", "/SD/Mech/root/x", 10, 1.5);
    expect(values(composite)).toEqual([[10, { ".type": "Mechanism2d", root: { ".type": "MechanismRoot2d", x: 1.5 } }]]);
  });

  it("does not throw when a sub-channel value is in the way of a nested sub-channel", () => {
    const { sink } = createSink();
    sink.add("nt", "/SD/C/.type", "string");
    sink.add("nt", "/SD/C/a", "double");
    sink.add("nt", "/SD/C/a/b", "double");
    const composite = sink.get("nt", "/SD/C") as CompositeDataChannel;
    expect(sink.enqueue("nt", "/SD/C/a", 10, 1)).toBe(true);
    expect(sink.enqueue("nt", "/SD/C/a/b", 20, 2)).toBe(true);
    // a historical value does not replace the newer `a` object
    expect(sink.enqueue("nt", "/SD/C/a", 15, 3)).toBe(true);
    expect(values(composite)).toEqual([
      [10, { a: 1 }],
      [15, { a: 3 }],
      [20, { a: { b: 2 } }],
    ]);
  });

  it("propagates values at historical timestamps to newer records", () => {
    const { sink } = createSink();
    sink.add("nt", "/SD/C/.type", "string");
    sink.add("nt", "/SD/C/a", "double");
    sink.add("nt", "/SD/C/b", "double");
    const composite = sink.get("nt", "/SD/C") as CompositeDataChannel;
    sink.enqueue("nt", "/SD/C/a", 30, 3);
    sink.enqueue("nt", "/SD/C/b", 40, 4);
    sink.enqueue("nt", "/SD/C/b", 10, 1);
    sink.enqueue("nt", "/SD/C/a", 20, 2);
    expect(values(composite)).toEqual([
      [10, { b: 1 }],
      [20, { a: 2, b: 1 }],
      [30, { a: 3, b: 1 }],
      [40, { a: 3, b: 4 }],
    ]);
  });

  it("can be disabled", () => {
    const { sink } = createSink({ disableCompositeChannels: true });
    sink.add("nt", "/SD/Field/.type", "string");
    sink.add("nt", "/SD/Field/Robot", "double[]");
    sink.enqueue("nt", "/SD/Field/.type", 10, "Field2d");
    expect(sink.get("nt", "/SD/Field")).toBeUndefined();
    expect(values(sink.get("nt", "/SD/Field/.type"))).toEqual([[10, "Field2d"]]);
    expect(sink.get("nt", "/SD/Field/Robot")).toMatchObject({ dataType: "numberArray" });
  });

  it("does not roll channels of another source into a composite", () => {
    const { sink } = createSink();
    sink.add("wpilog", "/SD/Field/Old", "double");
    sink.add("nt", "/SD/Field/.type", "string");
    sink.add("wpilog", "/SD/Field/Robot", "double[]");
    sink.add("wpilog", "/SD/Field/nested/.type", "string");

    const composite = sink.get("nt", "/SD/Field") as CompositeDataChannel;
    expect(composite.channels.size).toBe(0);
    expect(sink.get("wpilog", "/SD/Field/Old")).toMatchObject({ dataType: "number" });
    expect(sink.get("wpilog", "/SD/Field/Robot")).toMatchObject({ dataType: "numberArray" });
    expect(sink.get("wpilog", "/SD/Field/nested")).toMatchObject({ dataType: "composite" });
  });

  it("decodes struct sub-channels including queued values", () => {
    const { sink } = createSink();
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.add("nt", "/SD/C/.type", "string");
    sink.add("nt", "/SD/C/t", "struct:T");
    sink.enqueue("nt", "/SD/C/t", 100, doubles(1, 2));
    sink.enqueue("nt", "/.schema/struct:T", 1, encode("double x;double y"));
    sink.enqueue("nt", "/SD/C/t", 200, doubles(3, 4));
    expect(values(sink.get("nt", "/SD/C"))).toEqual([
      [100, { t: { x: 1, y: 2 } }],
      [200, { t: { x: 3, y: 4 } }],
    ]);
    expect(getAny(sink, "nt", "/SD/C/t")?.records).toBeUndefined();
  });
});

describe("publishers", () => {
  it("publishes plain values", () => {
    const { sink } = createSink();
    const publish = vi.fn();
    sink.add("nt", "/a", "double", undefined, publish);
    sink.add("nt", "/b", "double");
    sink.get("nt", "/a")?.publish?.(5);
    expect(publish).toHaveBeenCalledWith("/a", "double", 5);
    expect(sink.get("nt", "/b")?.publish).toBeUndefined();
  });

  it("serializes values with the channel transformer", () => {
    const { sink } = createSink();
    const publish = vi.fn();
    sink.add("nt", "/j", "json", undefined, publish);
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.enqueue("nt", "/.schema/struct:T", 1, encode("double x;double y"));
    sink.add("nt", "/t", "struct:T", undefined, publish);
    sink.get("nt", "/j")?.publish?.({ a: 1 });
    sink.get("nt", "/t")?.publish?.({ x: 1, y: 2 });
    expect(publish).toHaveBeenNthCalledWith(1, "/j", "json", '{"a":1}');
    expect(publish).toHaveBeenNthCalledWith(2, "/t", "struct:T", doubles(1, 2));
  });

  it("publishes to composite sub-channels by path", () => {
    const { sink } = createSink();
    const publish = vi.fn();
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.enqueue("nt", "/.schema/struct:T", 1, encode("double x;double y"));
    sink.add("nt", "/SD/C/.type", "string", undefined, publish);
    sink.add("nt", "/SD/C/a", "int", undefined, publish);
    sink.add("nt", "/SD/C/t", "struct:T", undefined, publish);
    sink.enqueue("nt", "/SD/C/.type", 1, "Thing");
    const composite = sink.get("nt", "/SD/C")!;

    composite.publish?.(3, ["a"]);
    expect(publish).toHaveBeenLastCalledWith("/SD/C/a", "int", 3);

    // sub-channel is serialized with its own structured type
    composite.publish?.({ x: 5, y: 6 }, ["t"]);
    expect(publish).toHaveBeenLastCalledWith("/SD/C/t", "struct:T", doubles(5, 6));
  });

  it("publishes to unknown composite sub-channel paths", () => {
    const { sink } = createSink();
    const publish = vi.fn();
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.enqueue("nt", "/.schema/struct:T", 1, encode("double x;double y"));
    sink.add("nt", "/SD/C/.type", "string", undefined, publish);
    const composite = sink.get("nt", "/SD/C")!;

    composite.publish?.(true, ["new", "flag"]);
    expect(publish).toHaveBeenLastCalledWith("/SD/C/new/flag", "boolean", true);
    composite.publish?.([1, 2], ["arr"]);
    expect(publish).toHaveBeenLastCalledWith("/SD/C/arr", "double[]", [1, 2]);

    composite.publish?.({ x: 1, y: 2 }, ["t"], { structuredType: { name: "T", format: "struct" } });
    expect(publish).toHaveBeenLastCalledWith("/SD/C/t", "struct:T", doubles(1, 2));

    publish.mockClear();
    composite.publish?.({}, ["c"], { structuredType: { name: "X", format: "composite" } });
    composite.publish?.([], ["empty"]);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe("retention", () => {
  const fill = (sink: DataSink) => {
    sink.add("nt", "/a", "double");
    for (const timestamp of [0, 1, 1_000_000, 2_000_000, 3_000_000, 4_000_000]) {
      sink.enqueue("nt", "/a", timestamp, timestamp);
    }
  };

  const timestamps = (sink: DataSink) => sink.get("nt", "/a")?.records?.map((_) => _.timestamp);

  it("is unlimited by default", () => {
    const { sink } = createSink();
    fill(sink);
    sink.enforceRetention();
    expect(timestamps(sink)).toEqual([0, 1, 1_000_000, 2_000_000, 3_000_000, 4_000_000]);
  });

  it("applies maximum size", () => {
    const { sink } = createSink({ retention: { maxSize: 2 } });
    fill(sink);
    sink.enforceRetention();
    expect(timestamps(sink)).toEqual([0, 1, 3_000_000, 4_000_000]);
  });

  it("applies time window relative to the most recent timestamp", () => {
    const { sink } = createSink({ retention: { maxTimeSeconds: 1.5 } });
    fill(sink);
    sink.enforceRetention();
    expect(timestamps(sink)).toEqual([0, 1, 3_000_000, 4_000_000]);
  });

  it("applies time window relative to the specified timestamp", () => {
    const { sink } = createSink({ retention: { maxTimeSeconds: 1.5 } });
    fill(sink);
    sink.enforceRetention(3_000_000);
    expect(timestamps(sink)).toEqual([0, 1, 2_000_000, 3_000_000, 4_000_000]);
  });

  it("applies both limits", () => {
    const { sink } = createSink({ retention: { maxSize: 1, maxTimeSeconds: 10 } });
    fill(sink);
    sink.enforceRetention();
    expect(timestamps(sink)).toEqual([0, 1, 4_000_000]);
  });

  it("treats zero maximum size as unlimited when combined with a time window", () => {
    const { sink } = createSink({ retention: { maxSize: 0, maxTimeSeconds: 10 } });
    fill(sink);
    sink.enforceRetention();
    expect(timestamps(sink)).toEqual([0, 1, 1_000_000, 2_000_000, 3_000_000, 4_000_000]);
  });

  it("prunes queued records", () => {
    const { sink } = createSink({ retention: { maxSize: 1 } });
    sink.add("nt", "/t", "struct:T");
    sink.enqueue("nt", "/t", 100, new Uint8Array(1));
    sink.enqueue("nt", "/t", 200, new Uint8Array(2));
    sink.enforceRetention();
    expect(sink.get("nt", "/t")?.dlq?.map((_) => _.timestamp)).toEqual([200]);
  });
});

describe("sink state", () => {
  it("tracks the most recent timestamp", () => {
    const { sink } = createSink();
    expect(sink.recentTimestamp).toBe(0);
    sink.add("nt", "/a", "double");
    sink.enqueue("nt", "/a", 200, 1);
    sink.enqueue("nt", "/a", 100, 1);
    sink.enqueue("nt", "/unknown", 300, 1);
    expect(sink.recentTimestamp).toBe(300);
    sink.purge();
    expect(sink.recentTimestamp).toBe(0);
  });

  it("purges channels and schemas", () => {
    const { sink } = createSink();
    sink.add("nt", "/a", "double");
    sink.add("nt", "/SD/C/.type", "string");
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.enqueue("nt", "/.schema/struct:T", 1, encode("int8 a"));
    sink.add("nt", "/.schema/proto:geometry2d.proto", "proto:FileDescriptorProto");
    sink.enqueue("nt", "/.schema/proto:geometry2d.proto", 1, geometry2d);
    sink.purge();

    expect(sink.get("nt", "/a")).toBeUndefined();
    expect(sink.get("nt", "/SD/C")).toBeUndefined();
    // schema channel is forgotten: the value is not ingested as schema
    expect(sink.enqueue("nt", "/.schema/struct:T", 1, encode("int8 a"))).toBe(false);

    // schemas of the previous robot are forgotten: data waits for the new schemas
    sink.add("nt", "/t", "struct:T");
    sink.enqueue("nt", "/t", 100, new Uint8Array([1, 1]));
    sink.add("nt", "/p", "proto:wpi.proto.ProtobufRotation2d");
    sink.enqueue("nt", "/p", 100, new Uint8Array(0));
    expect(sink.get("nt", "/t")?.records).toBeUndefined();
    expect(sink.get("nt", "/t")?.dlq).toHaveLength(1);
    expect(sink.get("nt", "/p")?.records).toBeUndefined();
    expect(sink.get("nt", "/p")?.dlq).toHaveLength(1);

    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.enqueue("nt", "/.schema/struct:T", 1, encode("int16 a"));
    expect(values(sink.get("nt", "/t"))).toEqual([[100, { a: 257 }]]);
  });

  it("notifies about added channels", () => {
    const onDataChannelAdded = vi.fn();
    const { sink } = createSink({ onDataChannelAdded });
    sink.add("nt", "/a", "double");
    sink.add("nt", "/.schema/struct:T", "structschema");
    sink.add("nt", "/t", "struct:T");
    expect(onDataChannelAdded.mock.calls.map(([channel]) => channel.id)).toEqual(["/a", "/t"]);
  });
});

describe("custom transformers", () => {
  /** Transformer that cannot decode values starting with zero yet. */
  class PickyTransformer implements DataTransformer {
    public ready = false;

    public inspect(source: string, name: string, type: string) {
      if (name === "/.schema/picky") {
        return "picky";
      }

      return type === "picky"
        ? {
            source,
            id: name,
            dataType: "json" as const,
            publishedDataType: type,
            transformer: this,
            structuredType: { name: "picky", format: "struct" } as StructuredTypeDescriptor,
          }
        : undefined;
    }

    public schema() {
      this.ready = true;
    }

    public deserialize(value: unknown) {
      const bytes = value as Uint8Array;
      return this.ready && bytes[0] !== 0 ? { v: bytes[0]! } : undefined;
    }

    public serialize() {
      return new Uint8Array(0);
    }

    public canTransform() {
      return this.ready;
    }
  }

  it("keeps queued records that still cannot be decoded", () => {
    const { sink, logger } = createSink({ transformers: [new PickyTransformer()] });
    sink.add("nt", "/.schema/picky", "raw");
    sink.add("nt", "/p", "picky");
    sink.enqueue("nt", "/p", 100, new Uint8Array([0]));
    sink.enqueue("nt", "/p", 200, new Uint8Array([2]));
    sink.enqueue("nt", "/.schema/picky", 1, new Uint8Array(0));
    expect(values(sink.get("nt", "/p"))).toEqual([[200, { v: 2 }]]);
    expect(sink.get("nt", "/p")?.dlq?.map((_) => _.timestamp)).toEqual([100]);
    expect(logger).not.toHaveBeenCalled();
  });
});
