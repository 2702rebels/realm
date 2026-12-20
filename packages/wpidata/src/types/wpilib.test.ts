import { FileDescriptorProto } from "protobufjs/ext/descriptor";
import { describe, expect, it } from "vitest";

import { ProtobufRepository } from "../formats/protobuf";
import { StructRepository } from "../formats/struct";

import type * as Proto from "./protobuf";
import type * as Struct from "./struct";

const encoder = new TextEncoder();

// WPILib's MatrixStructTest and MatrixProtoTest use the same 2 × 3 row-major payload.
// https://github.com/wpilibsuite/allwpilib/pull/9827
const elements = [1, 2, 3, 4, 5, 6];
// prettier-ignore
const matrixBytes = Uint8Array.of(
  0, 0, 0, 0, 0, 0, 0xf0, 0x3f,
  0, 0, 0, 0, 0, 0, 0, 0x40,
  0, 0, 0, 0, 0, 0, 8, 0x40,
  0, 0, 0, 0, 0, 0, 0x10, 0x40,
  0, 0, 0, 0, 0, 0, 0x14, 0x40,
  0, 0, 0, 0, 0, 0, 0x18, 0x40
);

describe("WPILib 2027 wire formats", () => {
  it("preserves the struct matrix element order in both directions", () => {
    const repo = new StructRepository();
    repo.add("Matrix__2_3", encoder.encode("double data[6]"));
    const value = { data: elements } satisfies Struct.MatrixStruct;
    expect(repo.unpack("Matrix__2_3", matrixBytes)).toEqual(value);
    expect(repo.pack("Matrix__2_3", value)).toEqual(matrixBytes);
  });

  it("uses descriptor JSON names and row-major data for protobuf matrices", () => {
    const repo = new ProtobufRepository();
    const fd = FileDescriptorProto.fromObject({
      name: "wpi/math/protobuf/wpimath.proto",
      package: "wpi.proto",
      syntax: "proto3",
      messageType: [
        {
          name: "ProtobufMatrix",
          field: [
            { name: "num_rows", jsonName: "numRows", number: 1, type: "TYPE_UINT32", label: "LABEL_OPTIONAL" },
            { name: "num_cols", jsonName: "numCols", number: 2, type: "TYPE_UINT32", label: "LABEL_OPTIONAL" },
            { name: "data", jsonName: "data", number: 3, type: "TYPE_DOUBLE", label: "LABEL_REPEATED" },
          ],
        },
      ],
    });
    repo.add(FileDescriptorProto.encode(fd).finish());
    const name = "wpi.proto.ProtobufMatrix";
    const bytes = Uint8Array.of(8, 2, 16, 3, 26, 48, ...matrixBytes);
    const value = { numRows: 2, numCols: 3, data: elements } satisfies Proto.MatrixProto;
    expect(repo.unpack(name, bytes)).toEqual(value);
    expect(new Uint8Array(repo.pack(name, value))).toEqual(bytes);
  });

  it("matches current feedforward and differential drive field names and sizes", () => {
    const repo = new StructRepository();
    const gravity = { ks: 1, kg: 2, kv: 3, ka: 4 } satisfies Struct.ArmFeedforwardStruct &
      Struct.ElevatorFeedforwardStruct &
      Proto.ArmFeedforwardProto &
      Proto.ElevatorFeedforwardProto;
    const motor = { ks: 1, kv: 2, ka: 3 } satisfies Struct.SimpleMotorFeedforwardStruct &
      Proto.SimpleMotorFeedforwardProto;
    const drive = {
      kvLinear: 1,
      kaLinear: 2,
      kvAngular: 3,
      kaAngular: 4,
    } satisfies Struct.DifferentialDriveFeedforwardStruct & Proto.DifferentialDriveFeedforwardProto;
    const kinematics = { trackwidth: 1 } satisfies Struct.DifferentialDriveKinematicsStruct &
      Proto.DifferentialDriveKinematicsProto;
    for (const [name, schema, value] of [
      ["ArmFeedforward", "double ks;double kg;double kv;double ka", gravity],
      ["ElevatorFeedforward", "double ks;double kg;double kv;double ka", gravity],
      ["SimpleMotorFeedforward", "double ks;double kv;double ka", motor],
      ["DifferentialDriveFeedforward", "double kvLinear;double kaLinear;double kvAngular;double kaAngular", drive],
      ["DifferentialDriveKinematics", "double trackwidth", kinematics],
    ] as const) {
      repo.add(name, encoder.encode(schema));
      const bytes = matrixBytes.subarray(0, Object.keys(value).length * 8);
      expect(repo.pack(name, value)).toEqual(bytes);
      expect(repo.unpack(name, bytes)).toEqual(value);
    }
  });

  it("decodes velocity and acceleration as distinct swerve fields", () => {
    const repo = new StructRepository();
    repo.add("SwerveModuleVelocity", encoder.encode("double velocity;Rotation2d angle"));
    repo.add("SwerveModuleAccelerations", encoder.encode("double acceleration;Rotation2d angle"));
    repo.add("Rotation2d", encoder.encode("double value"));
    const bytes = matrixBytes.subarray(0, 16);
    expect(repo.unpack("SwerveModuleVelocity", bytes)).toEqual({
      velocity: 1,
      angle: { value: 2 },
    } satisfies Struct.SwerveModuleVelocityStruct);
    expect(repo.unpack("SwerveModuleAccelerations", bytes)).toEqual({
      acceleration: 1,
      angle: { value: 2 },
    } satisfies Struct.SwerveModuleAccelerationStruct);
  });

  it("keeps the byte and double color representations distinct", () => {
    const repo = new StructRepository();
    repo.add("Color", encoder.encode("double red;double green;double blue"));
    repo.add("Color8Bit", encoder.encode("uint8 red;uint8 green;uint8 blue"));
    const rgb = { red: 1, green: 0, blue: 0 } satisfies Struct.ColorStruct & Struct.Color8BitStruct;
    const bytes = new Uint8Array(24);
    bytes.set(matrixBytes.subarray(0, 8));
    expect(repo.unpack("Color", bytes)).toEqual(rgb);
    expect(repo.unpack("Color8Bit", Uint8Array.of(1, 0, 0))).toEqual(rgb);
  });
});
