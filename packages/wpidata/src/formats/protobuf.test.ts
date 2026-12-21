import { FileDescriptorProto } from "protobufjs/ext/descriptor";
import { describe, expect, it } from "vitest";

import { ProtobufDataTransformer, ProtobufRepository } from "./protobuf";

import type { IFileDescriptorProto } from "protobufjs/ext/descriptor";

/** Encodes a file descriptor into its binary representation as published by WPILib. */
const fileBytes = (fd: Record<string, unknown>) =>
  FileDescriptorProto.encode(FileDescriptorProto.fromObject(fd) as IFileDescriptorProto).finish();

const field = (name: string, number: number, type: string, typeName?: string, label = "LABEL_OPTIONAL") => ({
  name,
  number,
  label,
  type,
  typeName,
  jsonName: name,
});

/** Modeled on WPILib `geometry2d.proto`. */
const geometry2d = fileBytes({
  name: "geometry2d.proto",
  package: "wpi.proto",
  syntax: "proto3",
  messageType: [
    {
      name: "ProtobufTranslation2d",
      field: [field("x", 1, "TYPE_DOUBLE"), field("y", 2, "TYPE_DOUBLE")],
    },
    {
      name: "ProtobufRotation2d",
      field: [field("value", 1, "TYPE_DOUBLE")],
    },
    {
      name: "ProtobufPose2d",
      field: [
        field("translation", 1, "TYPE_MESSAGE", ".wpi.proto.ProtobufTranslation2d"),
        field("rotation", 2, "TYPE_MESSAGE", ".wpi.proto.ProtobufRotation2d"),
      ],
    },
  ],
});

/** Second file that imports the first, modeled on WPILib `trajectory.proto`. */
const trajectory = fileBytes({
  name: "trajectory.proto",
  package: "wpi.proto",
  syntax: "proto3",
  dependency: ["geometry2d.proto"],
  messageType: [
    {
      name: "ProtobufTrajectoryState",
      field: [
        field("time", 1, "TYPE_DOUBLE"),
        field("velocity", 2, "TYPE_DOUBLE"),
        field("pose", 3, "TYPE_MESSAGE", ".wpi.proto.ProtobufPose2d"),
      ],
    },
    {
      name: "ProtobufTrajectory",
      field: [field("states", 1, "TYPE_MESSAGE", ".wpi.proto.ProtobufTrajectoryState", "LABEL_REPEATED")],
    },
  ],
});

/** Test-only file exercising the remaining field kinds. */
const extras = fileBytes({
  name: "extras.proto",
  package: "test",
  syntax: "proto3",
  dependency: ["geometry2d.proto"],
  enumType: [
    {
      name: "Mode",
      value: [
        { name: "MODE_UNKNOWN", number: 0 },
        { name: "MODE_AUTO", number: 1 },
        { name: "MODE_TELEOP", number: 2 },
      ],
    },
  ],
  messageType: [
    {
      name: "Extras",
      field: [
        field("big", 1, "TYPE_INT64"),
        field("ubig", 2, "TYPE_UINT64"),
        field("blob", 3, "TYPE_BYTES"),
        field("values", 4, "TYPE_DOUBLE", undefined, "LABEL_REPEATED"),
        field("mode", 5, "TYPE_ENUM", ".test.Mode"),
        field("label", 6, "TYPE_STRING"),
        field("flag", 7, "TYPE_BOOL"),
        field("t", 8, "TYPE_MESSAGE", ".wpi.proto.ProtobufTranslation2d"),
        field("many", 9, "TYPE_MESSAGE", ".wpi.proto.ProtobufTranslation2d", "LABEL_REPEATED"),
      ],
    },
  ],
});

const POSE = "wpi.proto.ProtobufPose2d";
const TRANSLATION = "wpi.proto.ProtobufTranslation2d";
const STATE = "wpi.proto.ProtobufTrajectoryState";

describe("ProtobufRepository", () => {
  it("preserves signed and unsigned 64-bit values through JSON and repacking", () => {
    const repository = new ProtobufRepository();
    repository.add(geometry2d);
    repository.add(extras);
    const integers = { big: "-9007199254740993", ubig: "18446744073709551615" };
    const bytes = repository.pack("test.Extras", integers);
    const value = repository.unpack("test.Extras", bytes);
    expect(value).toMatchObject(integers);
    expect(
      repository.unpack("test.Extras", repository.pack("test.Extras", JSON.parse(JSON.stringify(value))))
    ).toMatchObject(integers);
    const numeric = new ProtobufRepository({ int64: "number" });
    numeric.add(geometry2d);
    numeric.add(extras);
    expect(numeric.unpack("test.Extras", bytes)["big"]).toBe(Number(integers.big));
  });

  it("preserves large repeated integers in nested messages and leaves ordinary strings unchanged", () => {
    const repository = new ProtobufRepository();
    repository.add(
      fileBytes({
        name: "nested.proto",
        package: "test",
        syntax: "proto3",
        messageType: [
          {
            name: "Inner",
            field: [field("ids", 1, "TYPE_INT64", undefined, "LABEL_REPEATED"), field("label", 2, "TYPE_STRING")],
          },
          { name: "Outer", field: [field("inner", 1, "TYPE_MESSAGE", ".test.Inner")] },
        ],
      })
    );
    const value = {
      inner: { ids: [12, Number.MAX_SAFE_INTEGER, "9007199254740993", "-9223372036854775808"], label: "123" },
    };
    expect(repository.unpack("test.Outer", repository.pack("test.Outer", value))).toEqual(value);
  });

  it("round trips a message", () => {
    const repository = new ProtobufRepository();
    repository.add(geometry2d);
    expect(repository.canTransform(POSE)).toBe(true);
    const value = { translation: { x: 1, y: 2 }, rotation: { value: 0.5 } };
    expect(repository.unpack(POSE, repository.pack(POSE, value))).toEqual(value);
  });

  it("cannot transform a type until the file descriptors of its dependencies arrive", () => {
    const repository = new ProtobufRepository();
    repository.add(trajectory);
    expect(repository.canTransform(STATE)).toBe(false);
    expect(repository.canTransform("wpi.proto.ProtobufTrajectory")).toBe(false);
    expect(repository.canTransform("wpi.proto.Unknown")).toBe(false);

    // a failed attempt must not be cached
    expect(() => repository.unpack(STATE, new Uint8Array(0))).toThrow();

    repository.add(geometry2d);
    expect(repository.canTransform(STATE)).toBe(true);
    expect(repository.canTransform("wpi.proto.ProtobufTrajectory")).toBe(true);

    const value = { time: 1.5, velocity: 2, pose: { translation: { x: 3, y: 0 }, rotation: { value: 0 } } };
    expect(repository.unpack(STATE, repository.pack(STATE, value))).toEqual(value);
  });

  it("returns plain objects with every field as an own property", () => {
    const repository = new ProtobufRepository();
    repository.add(geometry2d);
    const value = repository.unpack(TRANSLATION, repository.pack(TRANSLATION, { x: 0, y: 1.5 }));
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.keys(value)).toEqual(["x", "y"]);
    expect(structuredClone(value)).toEqual({ x: 0, y: 1.5 });
    expect(JSON.parse(JSON.stringify(value))).toEqual({ x: 0, y: 1.5 });
    expect({ ...value }).toEqual({ x: 0, y: 1.5 });
  });

  it("returns defaults for every kind of field", () => {
    const repository = new ProtobufRepository();
    repository.add(geometry2d);
    repository.add(extras);
    const value = repository.unpack("test.Extras", new Uint8Array(0));
    expect(structuredClone(value)).toEqual({
      big: 0,
      ubig: 0,
      blob: new Uint8Array(0),
      values: [],
      mode: "MODE_UNKNOWN",
      label: "",
      flag: false,
      t: null,
      many: [],
    });
  });

  it("converts 64-bit integers to numbers, enums to names and round trips the plain shape", () => {
    const repository = new ProtobufRepository();
    repository.add(geometry2d);
    repository.add(extras);
    const input = {
      big: -(2 ** 40),
      ubig: 2 ** 50,
      blob: new Uint8Array([1, 2, 3]),
      values: [0, 1.5],
      mode: "MODE_TELEOP",
      label: "abc",
      flag: true,
      t: { x: 0, y: 2 },
      many: [
        { x: 1, y: 0 },
        { x: 0, y: 0 },
      ],
    };
    const value = repository.unpack("test.Extras", repository.pack("test.Extras", input));
    expect(value).toEqual(input);
    expect(value["blob"]).toBeInstanceOf(Uint8Array);
    // enum given as number is accepted too
    expect(repository.unpack("test.Extras", repository.pack("test.Extras", { mode: 1 }))["mode"]).toBe("MODE_AUTO");
  });

  it("does not alias the source buffer for bytes fields", () => {
    const repository = new ProtobufRepository();
    repository.add(geometry2d);
    repository.add(extras);
    const bytes = repository.pack("test.Extras", { blob: new Uint8Array([7, 8, 9]) });
    const value = repository.unpack("test.Extras", bytes);
    bytes.fill(0);
    expect(value["blob"]).toEqual(new Uint8Array([7, 8, 9]));
  });

  it("ignores a file descriptor with a file name seen before", () => {
    const repository = new ProtobufRepository();
    repository.add(geometry2d);
    expect(() => repository.add(geometry2d)).not.toThrow();
    expect(() =>
      repository.add(fileBytes({ name: "geometry2d.proto", package: "other", messageType: [{ name: "X" }] }))
    ).not.toThrow();
    expect(repository.canTransform("other.X")).toBe(false);
  });

  it("throws on a file descriptor without a name", () => {
    const repository = new ProtobufRepository();
    expect(() => repository.add(fileBytes({ package: "p", messageType: [{ name: "X" }] }))).toThrow(
      `Failed to parse protobuf file descriptor: missing name`
    );
  });

  it("throws on garbage", () => {
    const repository = new ProtobufRepository();
    expect(() => repository.add(new Uint8Array([0x0a, 0x05, 0x61]))).toThrow();
    expect(() => repository.add(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toThrow();
  });

  it("does not let a file descriptor that failed half-way poison its file name", () => {
    const repository = new ProtobufRepository();
    repository.add(geometry2d);
    // `ProtobufRotation2d` is a duplicate of a type in `geometry2d.proto`
    expect(() =>
      repository.add(
        fileBytes({
          name: "other.proto",
          package: "wpi.proto",
          messageType: [{ name: "NewType", field: [field("a", 1, "TYPE_INT32")] }, { name: "ProtobufRotation2d" }],
        })
      )
    ).toThrow();
    expect(repository.canTransform("wpi.proto.NewType")).toBe(false);
    expect(repository.root.files).toEqual(["geometry2d.proto"]);

    repository.add(
      fileBytes({
        name: "other.proto",
        package: "wpi.proto",
        messageType: [{ name: "NewType", field: [field("a", 1, "TYPE_INT32")] }, { name: "Other" }],
      })
    );
    expect(repository.canTransform("wpi.proto.NewType")).toBe(true);
    expect(repository.canTransform("wpi.proto.Other")).toBe(true);
    expect(repository.unpack("wpi.proto.NewType", repository.pack("wpi.proto.NewType", { a: 5 }))).toEqual({ a: 5 });
  });
});

describe("ProtobufDataTransformer", () => {
  it("inspects schema entries with and without the NT: prefix", () => {
    const transformer = new ProtobufDataTransformer();
    expect(transformer.inspect("nt", "/.schema/proto:geometry2d.proto", "proto:FileDescriptorProto")).toBe(
      "geometry2d.proto"
    );
    expect(transformer.inspect("wpilog", "NT:/.schema/proto:geometry2d.proto", "proto:FileDescriptorProto")).toBe(
      "geometry2d.proto"
    );
    expect(() => transformer.inspect("nt", "/.schema/proto:geometry2d.proto", "raw")).toThrow(
      `Unexpected type 'raw' for protobuf schema entry`
    );
  });

  it("inspects data channels", () => {
    const transformer = new ProtobufDataTransformer();
    expect(transformer.inspect("nt", "/pose", `proto:${POSE}`, "meta")).toEqual({
      source: "nt",
      id: "/pose",
      dataType: "json",
      publishedDataType: `proto:${POSE}`,
      transformer,
      structuredType: { name: POSE, format: "protobuf" },
      metadata: "meta",
    });
    // data channel whose name happens to contain the schema marker
    expect(transformer.inspect("wpilog", "NT:/.schema/proto:x", `proto:${POSE}`)).toMatchObject({
      id: "NT:/.schema/proto:x",
      structuredType: { name: POSE, format: "protobuf" },
    });
    expect(transformer.inspect("nt", "/x", "double")).toBeUndefined();
  });

  it("deserializes and serializes", () => {
    const transformer = new ProtobufDataTransformer();
    const type = { name: STATE, format: "protobuf" } as const;
    expect(transformer.deserialize(new Uint8Array(0), type)).toBeUndefined();
    expect(() => transformer.serialize({}, type)).toThrow(`Protobuf serialization is not supported for '${STATE}'`);

    transformer.schema("trajectory.proto", trajectory);
    expect(transformer.canTransform(STATE)).toBe(false);
    expect(transformer.deserialize(new Uint8Array(0), type)).toBeUndefined();

    transformer.schema("geometry2d.proto", geometry2d);
    expect(transformer.canTransform(STATE)).toBe(true);
    const value = { time: 0, velocity: 1, pose: { translation: { x: 0, y: 0 }, rotation: { value: 3 } } };
    expect(transformer.deserialize(transformer.serialize(value, type), type)).toEqual(value);
    expect(() => transformer.serialize(42, type)).toThrow("Only JSON objects can be serialized");
    expect(() => transformer.deserialize(new Uint8Array([0xff, 0xff]), type)).toThrow();
  });

  it("forgets schemas on reset", () => {
    const transformer = new ProtobufDataTransformer();
    transformer.schema("geometry2d.proto", geometry2d);
    expect(transformer.canTransform(POSE)).toBe(true);
    transformer.reset();
    expect(transformer.canTransform(POSE)).toBe(false);
  });
});
