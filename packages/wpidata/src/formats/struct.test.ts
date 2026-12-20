import { describe, expect, it } from "vitest";

import { pack, StructDataTransformer, StructRepository, unpack } from "./struct";

import type { ControlWordStruct } from "../types/struct";
import type { StructDescriptor } from "./struct";

const encoder = new TextEncoder();
const encode = (s: string) => encoder.encode(s);

describe("schema parser", () => {
  const repository = new StructRepository();

  it("parses empty schema", () => {
    expect(repository.add("", encode(""))).toHaveProperty("fields", []);
  });

  it("parses trivial schema", () => {
    expect(repository.add("", encode(";"))).toHaveProperty("fields", []);
  });

  it("parses simple declaration", () => {
    expect(repository.add("", encode("int32 a"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
        },
      ],
    });
  });

  it("parses array declaration", () => {
    expect(repository.add("", encode("int32 a[2]"))).toEqual<StructDescriptor>({
      name: "",
      size: 8,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          arraySize: 2,
        },
      ],
    });
  });

  it("parses bit-field declaration", () => {
    expect(repository.add("", encode("int32 a:2"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          bitWidth: 2,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses bit-field declarations with compatible types", () => {
    expect(repository.add("", encode("int32 a:2;uint32 b:30"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          bitWidth: 2,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "uint32",
          offset: 0,
          size: 4,
          bitWidth: 30,
          bitShift: 2,
        },
      ],
    });
  });

  it("parses bit-field declarations with incompatible types", () => {
    expect(repository.add("", encode("int32 a:2;int16 b:2"))).toEqual<StructDescriptor>({
      name: "",
      size: 6,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          bitWidth: 2,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "int16",
          offset: 4,
          size: 2,
          bitWidth: 2,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses bit-field declarations with overflow", () => {
    expect(repository.add("", encode("int8 a:4;int8 b:5"))).toEqual<StructDescriptor>({
      name: "",
      size: 2,
      fields: [
        {
          identifier: "a",
          type: "int8",
          offset: 0,
          size: 1,
          bitWidth: 4,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "int8",
          offset: 1,
          size: 1,
          bitWidth: 5,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses bit-field declarations with boolean and 16-bit", () => {
    expect(repository.add("", encode("bool a:1;int16 b:5"))).toEqual<StructDescriptor>({
      name: "",
      size: 3,
      fields: [
        {
          identifier: "a",
          type: "bool",
          offset: 0,
          size: 1,
          bitWidth: 1,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "int16",
          offset: 1,
          size: 2,
          bitWidth: 5,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses bit-field declarations with two booleans and 16-bit", () => {
    expect(repository.add("", encode("bool a:1;bool b:1;int16 c:5"))).toEqual<StructDescriptor>({
      name: "",
      size: 3,
      fields: [
        {
          identifier: "a",
          type: "bool",
          offset: 0,
          size: 1,
          bitWidth: 1,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "bool",
          offset: 0,
          size: 1,
          bitWidth: 1,
          bitShift: 1,
        },
        {
          identifier: "c",
          type: "int16",
          offset: 1,
          size: 2,
          bitWidth: 5,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses bit-field declarations with 16-bit and boolean", () => {
    expect(repository.add("", encode("int16 a:15;bool b:1"))).toEqual<StructDescriptor>({
      name: "",
      size: 2,
      fields: [
        {
          identifier: "a",
          type: "int16",
          offset: 0,
          size: 2,
          bitWidth: 15,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "bool",
          offset: 0,
          size: 2,
          bitWidth: 1,
          bitShift: 15,
        },
      ],
    });
  });

  it("parses bit-field declarations with 16-bit and boolean with overflow", () => {
    expect(repository.add("", encode("int16 a:16;bool b:1"))).toEqual<StructDescriptor>({
      name: "",
      size: 3,
      fields: [
        {
          identifier: "a",
          type: "int16",
          offset: 0,
          size: 2,
          bitWidth: 16,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "bool",
          offset: 2,
          size: 1,
          bitWidth: 1,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses bit-field declarations with 16-bit, booleans and 16-bit", () => {
    expect(repository.add("", encode("int16 a:2;bool b:1; bool c:1; uint16 d:5"))).toEqual<StructDescriptor>({
      name: "",
      size: 2,
      fields: [
        {
          identifier: "a",
          type: "int16",
          offset: 0,
          size: 2,
          bitWidth: 2,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "bool",
          offset: 0,
          size: 2,
          bitWidth: 1,
          bitShift: 2,
        },
        {
          identifier: "c",
          type: "bool",
          offset: 0,
          size: 2,
          bitWidth: 1,
          bitShift: 3,
        },
        {
          identifier: "d",
          type: "uint16",
          offset: 0,
          size: 2,
          bitWidth: 5,
          bitShift: 4,
        },
      ],
    });
  });

  it("parses bit-field declarations with 64-bit", () => {
    expect(repository.add("", encode("int64 a:16;int64 b:32;int64 c:48"))).toEqual<StructDescriptor>({
      name: "",
      size: 16,
      fields: [
        {
          identifier: "a",
          type: "int64",
          offset: 0,
          size: 8,
          bitWidth: 16,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "int64",
          offset: 0,
          size: 8,
          bitWidth: 32,
          bitShift: 16,
        },
        {
          identifier: "c",
          type: "int64",
          offset: 8,
          size: 8,
          bitWidth: 48,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses bit-field declarations with 64-bit and booleans", () => {
    expect(repository.add("", encode("int64 a:31;int64 b:32;bool x:1;bool y:1;int64 c:48"))).toEqual<StructDescriptor>({
      name: "",
      size: 17,
      fields: [
        {
          identifier: "a",
          type: "int64",
          offset: 0,
          size: 8,
          bitWidth: 31,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "int64",
          offset: 0,
          size: 8,
          bitWidth: 32,
          bitShift: 31,
        },
        {
          identifier: "x",
          type: "bool",
          offset: 0,
          size: 8,
          bitWidth: 1,
          bitShift: 63,
        },
        {
          identifier: "y",
          type: "bool",
          offset: 8,
          size: 1,
          bitWidth: 1,
          bitShift: 0,
        },
        {
          identifier: "c",
          type: "int64",
          offset: 9,
          size: 8,
          bitWidth: 48,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses bit-field declarations with 64-bit and booleans fit tightly", () => {
    expect(repository.add("", encode("int64 a:31;int64 b:31;bool x:1;bool y:1;int64 c:48"))).toEqual<StructDescriptor>({
      name: "",
      size: 16,
      fields: [
        {
          identifier: "a",
          type: "int64",
          offset: 0,
          size: 8,
          bitWidth: 31,
          bitShift: 0,
        },
        {
          identifier: "b",
          type: "int64",
          offset: 0,
          size: 8,
          bitWidth: 31,
          bitShift: 31,
        },
        {
          identifier: "x",
          type: "bool",
          offset: 0,
          size: 8,
          bitWidth: 1,
          bitShift: 62,
        },
        {
          identifier: "y",
          type: "bool",
          offset: 0,
          size: 8,
          bitWidth: 1,
          bitShift: 63,
        },
        {
          identifier: "c",
          type: "int64",
          offset: 8,
          size: 8,
          bitWidth: 48,
          bitShift: 0,
        },
      ],
    });
  });

  it("parses enum declaration", () => {
    expect(repository.add("", encode("enum {x=1} int32 a;"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          enum: new Map<number, string>([[1, "x"]]),
        },
      ],
    });
  });

  it("parses enum declaration without keyword", () => {
    expect(repository.add("", encode("{x=1} int32 a;"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          enum: new Map<number, string>([[1, "x"]]),
        },
      ],
    });
  });

  it("parses enum declaration with no values", () => {
    expect(repository.add("", encode("{} int32 a;"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
        },
      ],
    });
  });

  it("parses enum declaration with multiple values", () => {
    expect(repository.add("", encode("{x=1,y=-2} int32 a;"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          enum: new Map<number, string>([
            [1, "x"],
            [-2, "y"],
          ]),
        },
      ],
    });
  });

  it("parses enum declaration with trailing comma", () => {
    expect(repository.add("", encode("{x=1,y=2,} int32 a;"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          enum: new Map<number, string>([
            [1, "x"],
            [2, "y"],
          ]),
        },
      ],
    });
  });

  it("parses enum declaration with multi-character names", () => {
    expect(
      repository.add("", encode("enum{unknown=0,autonomous=1,teleoperated=2} uint8 a;"))
    ).toEqual<StructDescriptor>({
      name: "",
      size: 1,
      fields: [
        {
          identifier: "a",
          type: "uint8",
          offset: 0,
          size: 1,
          enum: new Map<number, string>([
            [0, "unknown"],
            [1, "autonomous"],
            [2, "teleoperated"],
          ]),
        },
      ],
    });
  });

  it("parses enum declaration with spaces around names and values", () => {
    expect(repository.add("", encode("enum { low = 1 , high_2 = -2 } int32 a;"))).toEqual<StructDescriptor>({
      name: "",
      size: 4,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
          enum: new Map<number, string>([
            [1, "low"],
            [-2, "high_2"],
          ]),
        },
      ],
    });
  });

  it("parses multiple declarations", () => {
    expect(repository.add("", encode("int32 a; int16 b"))).toEqual<StructDescriptor>({
      name: "",
      size: 6,
      fields: [
        {
          identifier: "a",
          type: "int32",
          offset: 0,
          size: 4,
        },
        {
          identifier: "b",
          type: "int16",
          offset: 4,
          size: 2,
        },
      ],
    });
  });

  it("parses nested type with unresolved dependency", () => {
    expect(repository.add("typeA", encode("typeB b"))).toEqual<StructDescriptor>({
      name: "typeA",
      size: 0,
      fields: [
        {
          identifier: "b",
          type: "ref",
          typeRef: "typeB",
          offset: -1,
          size: 0,
        },
      ],
      unresolved: new Set(["typeB"]),
    });
  });

  it("parses nested type and resolves dependency", () => {
    // own repository: the shared one must keep `typeA` unresolved for the circular dependency tests below
    const repo = new StructRepository();
    repo.add("typeA", encode("typeB b"));
    repo.add("typeB", encode("int32 a"));
    expect(repo.descriptors.get("typeA")).not.toHaveProperty("unresolved");
    expect(repo.descriptors.get("typeA")).toHaveProperty("size", 4);
  });

  it("throws on duplicate field name", () => {
    expect(() => repository.add("", encode("int16 a; int8 a"))).toThrow(
      `Failed to parse schema: duplicate 'a' field declaration`
    );
  });

  it("throws on mixed array and bit-field declaration", () => {
    expect(() => repository.add("", encode("int32 a[1]:2"))).toThrow(
      `Failed to parse schema: invalid declaration 'int32 a[1]:2'`
    );
  });

  it("throws on array declaration without size", () => {
    expect(() => repository.add("", encode("int32 a[]"))).toThrow(
      `Failed to parse schema: invalid declaration 'int32 a[]'`
    );
  });

  it("throws on array declaration with zero size", () => {
    expect(() => repository.add("", encode("int32 a[0]"))).toThrow(
      `Failed to parse schema: invalid array size in 'a' field declaration`
    );
  });

  it("throws on array declaration without name", () => {
    expect(() => repository.add("", encode("int32 [2]"))).toThrow(
      `Failed to parse schema: invalid declaration 'int32 [2]'`
    );
  });

  it("throws on bit-field declaration without name", () => {
    expect(() => repository.add("", encode("int32 :2"))).toThrow(
      `Failed to parse schema: invalid declaration 'int32 :2'`
    );
  });

  it("throws on bit-field declaration with negative width", () => {
    expect(() => repository.add("", encode("int32 a:-1"))).toThrow(
      `Failed to parse schema: invalid declaration 'int32 a:-1'`
    );
  });

  it("throws on bit-field declaration with zero width", () => {
    expect(() => repository.add("", encode("int32 a:0"))).toThrow(
      `Failed to parse schema: invalid declaration 'int32 a:0'`
    );
  });

  it("throws on bit-field declaration with excessive width", () => {
    expect(() => repository.add("", encode("int16 a:17"))).toThrow(
      `Failed to parse schema: invalid integer bit-field width 'a' field declaration`
    );
  });

  it("throws on bit-field declaration with unsupported type", () => {
    expect(() => repository.add("", encode("float a:1"))).toThrow(
      `Failed to parse schema: bit-field in non-integer/boolean 'a' field declaration`
    );
  });

  it("throws on bit-field declaration with unknown type", () => {
    expect(() => repository.add("", encode("foo a:1"))).toThrow(
      `Failed to parse schema: bit-field in non-integer/boolean 'a' field declaration`
    );
  });

  it("throws on bit-field declaration with invalid boolean size", () => {
    expect(() => repository.add("", encode("bool a:2"))).toThrow(
      `Failed to parse schema: invalid boolean bit-field width 'a' field declaration`
    );
  });

  it("throws on enum declaration with unsupported type", () => {
    expect(() => repository.add("", encode("enum {x=1} float a"))).toThrow(
      `Failed to parse schema: enum declaration in non-integer 'a' field declaration`
    );
  });

  it("throws on enum declaration with non-integer value", () => {
    expect(() => repository.add("", encode("enum {x=y} int32 a"))).toThrow(
      `Failed to parse schema: invalid declaration 'enum {x=y} int32 a'`
    );
  });

  it("throws on circular dependency", () => {
    expect(() => {
      repository.add("typeA", encode("typeB b"));
      repository.add("typeB", encode("typeA a"));
    }).toThrow(`Failed to parse schema: circular dependency detected between 'typeB' and 'typeA'`);
  });

  it("throws on nested circular dependency", () => {
    expect(() => {
      repository.add("typeA", encode("typeB b"));
      repository.add("typeB", encode("typeC c"));
      repository.add("typeC", encode("typeA a"));
    }).toThrow(`Failed to parse schema: circular dependency detected between 'typeC' and 'typeA'`);
  });
});

describe("unpack: string", () => {
  const repository = new StructRepository();
  repository.add("test", encode("char a[32]"));
  repository.add("test2", encode("char a[2]"));
  repository.add("test3", encode("char a[3]"));
  repository.add("test4", encode("char a[4]"));
  repository.add("test5", encode("char a[5]"));

  const encodeString = (v: string, length: number) => {
    const array = new Uint8Array(length);
    new TextEncoder().encodeInto(v, array);
    return array;
  };

  it("with all zeros", () => {
    expect(unpack("test", encodeString("", 32), repository)["a"]).toEqual("");
  });

  it("with partial value", () => {
    expect(unpack("test", encodeString("abc", 32), repository)["a"]).toEqual("abc");
  });

  it("with embedded null", () => {
    expect(unpack("test", encodeString("ab\0c", 32), repository)["a"]).toEqual("ab\0c");
  });

  it("with overflow", () => {
    expect(unpack("test2", encodeString("abc", 2), repository)["a"]).toEqual("ab");
  });

  it("with partial 2 bytes", () => {
    expect(unpack("test2", encodeString("a\u0234", 2), repository)["a"]).toEqual("a");
  });

  it("with complete 2 bytes", () => {
    expect(unpack("test3", encodeString("a\u0234", 3), repository)["a"]).toEqual("a\u0234");
  });

  it("with partial 3 bytes (two short)", () => {
    expect(unpack("test2", encodeString("a\u1234", 2), repository)["a"]).toEqual("a");
  });

  it("with partial 3 bytes (one short)", () => {
    expect(unpack("test3", encodeString("a\u1234", 3), repository)["a"]).toEqual("a");
  });

  it("with complete 3 bytes", () => {
    expect(unpack("test4", encodeString("a\u1234", 4), repository)["a"]).toEqual("a\u1234");
  });

  it("with partial 4 bytes (three short)", () => {
    expect(unpack("test2", encodeString("a\ud83d\udc00", 2), repository)["a"]).toEqual("a");
  });

  it("with partial 4 bytes (two short)", () => {
    expect(unpack("test3", encodeString("a\ud83d\udc00", 3), repository)["a"]).toEqual("a");
  });

  it("with partial 4 bytes (one short)", () => {
    expect(unpack("test4", encodeString("a\ud83d\udc00", 4), repository)["a"]).toEqual("a");
  });

  it("with complete 4 bytes", () => {
    expect(unpack("test5", encodeString("a\ud83d\udc00", 5), repository)["a"]).toEqual("a\ud83d\udc00");
  });
});

describe("roundtrip", () => {
  const repository = new StructRepository();

  repository.add("test_bool", encode("bool a"));
  repository.add("test_int8", encode("int8 a"));
  repository.add("test_int16", encode("int16 a"));
  repository.add("test_int32", encode("int32 a"));
  repository.add("test_int64", encode("int64 a"));
  repository.add("test_uint8", encode("uint8 a"));
  repository.add("test_uint16", encode("uint16 a"));
  repository.add("test_uint32", encode("uint32 a"));
  repository.add("test_uint64", encode("uint64 a"));
  repository.add("test_float", encode("float a"));
  repository.add("test_double", encode("double a"));
  repository.add("test_char", encode("char a"));
  repository.add("test_char10", encode("char a[10]"));
  repository.add("test_enum", encode("enum {x=1,y=2,z=3} int32 a"));
  repository.add("test_bitfield8", encode("int8 a:2;int8 b:4;int8 c:6"));
  repository.add("test_bitfield16", encode("int16 a:4;int16 b:8;int16 c:12"));
  repository.add("test_bitfield32", encode("int32 a:8;int32 b:16;int32 c:24"));
  repository.add("test_bitfield64", encode("int64 a:16;int64 b:32;int64 c:48"));
  repository.add("test_bitfield8u", encode("uint8 a:2;uint8 b:4;uint8 c:6"));
  repository.add("test_bitfield16u", encode("uint16 a:4;uint16 b:8;uint16 c:12"));
  repository.add("test_bitfield32u", encode("uint32 a:8;uint32 b:16;uint32 c:24"));
  repository.add("test_bitfield64u", encode("uint64 a:16;uint64 b:32;uint64 c:48"));
  repository.add("test_bitfield64bool", encode("uint64 a:40;bool b:1;bool c:1;uint64 d:4"));
  repository.add("test_enum_names", encode("enum{unknown=0,autonomous=1,teleoperated=2,utility=3} uint8 a"));
  repository.add("test_nested", encode("int32 a;test_char10 b;test_enum c"));
  repository.add("test_sample1", encode("uint8 a;uint8 b;uint16 c;uint16 d;uint16 e;int8 f;bool g;"));
  repository.add("test_sample2", encode("uint32 a;char b[10];"));
  repository.add("test_struct1", encode("double a;double b;"));
  repository.add("test_struct2", encode("test_struct1 c;"));
  repository.add("test_struct3", encode("test_struct1 c[4];"));
  repository.add("test_struct4", encode("test_struct3 c[2];"));

  const roundtrip = (name: string, value: Record<string, unknown>) =>
    unpack(name, pack(name, value, repository), repository, { useEnum: true });

  const expectEqualRoundtrip = (name: string, value: Record<string, unknown>) =>
    expect(roundtrip(name, value)).toEqual(value);

  it("bool", () => expectEqualRoundtrip("test_bool", { a: true }));
  it("int8", () => expectEqualRoundtrip("test_int8", { a: -42 }));
  it("int16", () => expectEqualRoundtrip("test_int16", { a: -42 }));
  it("int32", () => expectEqualRoundtrip("test_int32", { a: -42 }));
  it("int64", () => expectEqualRoundtrip("test_int64", { a: -42 }));
  it("uint8", () => expectEqualRoundtrip("test_uint8", { a: 42 }));
  it("uint16", () => expectEqualRoundtrip("test_uint16", { a: 42 }));
  it("uint32", () => expectEqualRoundtrip("test_uint32", { a: 42 }));
  it("uint64", () => expectEqualRoundtrip("test_uint64", { a: 42 }));
  it("float", () => expectEqualRoundtrip("test_float", { a: 1.5 }));
  it("double", () => expectEqualRoundtrip("test_double", { a: 3.14 }));
  it("char", () => expectEqualRoundtrip("test_char", { a: "a" }));
  it("char10", () => expectEqualRoundtrip("test_char10", { a: "0123456789" }));
  it("enum", () => expectEqualRoundtrip("test_enum", { a: "y" }));
  it("bitfield8", () => expectEqualRoundtrip("test_bitfield8", { a: 1, b: 2, c: 3 }));
  it("bitfield16", () => expectEqualRoundtrip("test_bitfield16", { a: 1, b: 2, c: 3 }));
  it("bitfield32", () => expectEqualRoundtrip("test_bitfield32", { a: 1, b: 2, c: 3 }));
  it("bitfield64", () => expectEqualRoundtrip("test_bitfield64", { a: 1, b: 2, c: 3 }));
  it("bitfield8u", () => expectEqualRoundtrip("test_bitfield8u", { a: 1, b: 2, c: 3 }));
  it("bitfield16u", () => expectEqualRoundtrip("test_bitfield16u", { a: 1, b: 2, c: 3 }));
  it("bitfield32u", () => expectEqualRoundtrip("test_bitfield32u", { a: 1, b: 2, c: 3 }));
  it("bitfield64u", () => expectEqualRoundtrip("test_bitfield64u", { a: 1, b: 2, c: 3 }));
  it("negative bitfield8", () => expectEqualRoundtrip("test_bitfield8", { a: -1, b: -2, c: -3 }));
  it("negative bitfield16", () => expectEqualRoundtrip("test_bitfield16", { a: -1, b: -2, c: -3 }));
  it("negative bitfield32", () => expectEqualRoundtrip("test_bitfield32", { a: -1, b: -2, c: -3 }));

  it("negative bitfield64", () => expectEqualRoundtrip("test_bitfield64", { a: -1, b: -2, c: -3 }));

  it("bool bitfields in a 64-bit block", () =>
    expectEqualRoundtrip("test_bitfield64bool", { a: 123456789, b: true, c: false, d: 9 }));
  it("enum with multi-character names", () => expectEqualRoundtrip("test_enum_names", { a: "teleoperated" }));

  it("nested", () => expectEqualRoundtrip("test_nested", { a: 42, b: { a: "abc" }, c: { a: "z" } }));

  it("char10 overflow", () =>
    expect(roundtrip("test_char10", { a: "01234567890abcdef" })).toEqual({ a: "0123456789" }));

  it("char10 utf-16", () => expectEqualRoundtrip("test_char10", { a: " тест " }));

  it("sample1", () => expectEqualRoundtrip("test_sample1", { a: 63, b: 0, c: 0, d: 0, e: 0, f: -1, g: false }));
  it("sample2", () => expectEqualRoundtrip("test_sample2", { a: 123456789, b: "123456789" }));

  it("incomplete values 1", () =>
    expect(roundtrip("test_sample1", { a: 63, c: 1, f: -1 })).toEqual({
      a: 63,
      b: 0,
      c: 1,
      d: 0,
      e: 0,
      f: -1,
      g: false,
    }));

  it("incomplete values 2", () => expect(roundtrip("test_sample2", {})).toEqual({ a: 0, b: "" }));

  it("nested struct", () => expectEqualRoundtrip("test_struct2", { c: { a: 1.1, b: 2.1 } }));
  it("nested struct array", () =>
    expectEqualRoundtrip("test_struct3", {
      c: [
        { a: 1.1, b: 2.1 },
        { a: 1.2, b: 2.2 },
        { a: 1.3, b: 2.3 },
        { a: 1.4, b: 2.4 },
      ],
    }));

  it("throws on nested struct array of invalid size", () => {
    expect(() =>
      roundtrip("test_struct3", {
        c: [
          { a: 1.1, b: 2.1 },
          { a: 1.2, b: 2.2 },
          { a: 1.3, b: 2.3 },
        ],
      })
    ).toThrow(`Failed to pack struct data: field 'c' must be an array of length 4`);
  });

  it("double nested struct array", () =>
    expectEqualRoundtrip("test_struct4", {
      c: [
        {
          c: [
            { a: 1.1, b: 2.1 },
            { a: 1.2, b: 2.2 },
            { a: 1.3, b: 2.3 },
            { a: 1.4, b: 2.4 },
          ],
        },
        {
          c: [
            { a: 3.1, b: 4.1 },
            { a: 3.2, b: 4.2 },
            { a: 3.3, b: 4.3 },
            { a: 3.4, b: 4.4 },
          ],
        },
      ],
    }));
});

describe("WPILib 2027 ControlWord", () => {
  const repository = new StructRepository();
  repository.add(
    "ControlWord",
    encode(
      "uint64 opModeHash:56;enum{unknown=0,autonomous=1,teleoperated=2,utility=3} uint64 robotMode:2;" +
        "bool enabled:1;bool eStop:1;bool fmsAttached:1;bool dsAttached:1;"
    )
  );

  /** Little-endian bytes of the 64-bit control word, as the robot publishes them. */
  const word = (value: bigint) => {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, value, true);
    return bytes;
  };

  it("decodes enabled test (utility) mode with a driver station attached", () =>
    expect(unpack("ControlWord", word((3n << 56n) | (1n << 58n) | (1n << 61n)), repository, { useEnum: true })).toEqual(
      {
        opModeHash: 0,
        robotMode: "utility",
        enabled: true,
        eStop: false,
        fmsAttached: false,
        dsAttached: true,
      }
    ));

  it("round trips all 56 hash bits alongside mode and flags", () => {
    const bytes = word(((1n << 56n) - 1n) | (2n << 56n) | (1n << 58n));
    const value = repository.unpack("ControlWord", bytes, { useEnum: true });
    expect(value).toEqual({
      opModeHash: "72057594037927935",
      robotMode: "teleoperated",
      enabled: true,
      eStop: false,
      fmsAttached: false,
      dsAttached: false,
    } satisfies ControlWordStruct);
    expect(repository.pack("ControlWord", value)).toEqual(bytes);
  });

  it("decodes disabled autonomous mode with an op mode hash", () =>
    expect(unpack("ControlWord", word(42n | (1n << 56n) | (1n << 60n)), repository, { useEnum: true })).toEqual({
      opModeHash: 42,
      robotMode: "autonomous",
      enabled: false,
      eStop: false,
      fmsAttached: true,
      dsAttached: false,
    }));
});

/** Little-endian bytes of an unsigned integer `value` of `byteLength` bytes. */
const le = (value: bigint, byteLength: number) => {
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; ++i) {
    bytes[i] = Number((value >> BigInt(i * 8)) & 0xffn);
  }
  return bytes;
};

/** Reads `bytes` as a little-endian unsigned integer. */
const fromLe = (bytes: Uint8Array) => bytes.reduceRight((acc, b) => (acc << 8n) | BigInt(b), 0n);

/** Creates a repository with the specified schemas added in order. */
const createRepository = (...schemas: Array<[name: string, schema: string]>) => {
  const repository = new StructRepository();
  for (const [name, schema] of schemas) {
    repository.add(name, encode(schema));
  }
  return repository;
};

/** Returns all permutations of `items`. */
const permutations = <T>(items: ReadonlyArray<T>): Array<Array<T>> =>
  items.length <= 1
    ? [[...items]]
    : items.flatMap((item, i) =>
        permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest])
      );

describe("arrays of primitives", () => {
  it("packs typed arrays, including subarrays and BigInt elements", () => {
    const repo = new StructRepository();
    repo.add("T", encode("double a[2];int16 b[2];uint64 c[2]"));
    const bytes = repo.pack("T", {
      a: Float64Array.of(1, 2, 3).subarray(1),
      b: Int16Array.of(-2, 20),
      c: BigUint64Array.of(9n, 9007199254740993n),
    });
    expect(repo.unpack("T", bytes)).toEqual({ a: [2, 3], b: [-2, 20], c: [9, "9007199254740993"] });
    expect(() => repo.pack("T", { a: new DataView(new ArrayBuffer(2)) })).toThrow(/array/i);
  });

  const repository = createRepository(
    ["v", "double data[2]; int32 n"],
    ["flags", "bool b[3]; uint8 tail"],
    ["e", "enum{a=1,b=2} int8 e[3]"],
    ["s", "char s[4]"]
  );

  it("unpacks an array of numbers", () => {
    const view = new DataView(new ArrayBuffer(20));
    view.setFloat64(0, 1.5, true);
    view.setFloat64(8, 2.5, true);
    view.setInt32(16, 7, true);
    expect(unpack("v", view, repository)).toEqual({ data: [1.5, 2.5], n: 7 });
  });

  it("unpacks an array of booleans", () => {
    expect(unpack("flags", new Uint8Array([1, 0, 1, 9]), repository)).toEqual({ b: [true, false, true], tail: 9 });
  });

  it("packs an array of numbers", () => {
    const view = new DataView(pack("v", { data: [1.5, 2.5], n: 7 }, repository).buffer);
    expect([view.getFloat64(0, true), view.getFloat64(8, true), view.getInt32(16, true)]).toEqual([1.5, 2.5, 7]);
  });

  it("packs a missing array as zeros", () => {
    expect(unpack("v", pack("v", { n: 7 }, repository), repository)).toEqual({ data: [0, 0], n: 7 });
  });

  it("packs a short array with zeros for the missing elements", () => {
    expect(unpack("v", pack("v", { data: [1.5] }, repository), repository)).toEqual({ data: [1.5, 0], n: 0 });
  });

  it("packs an array of booleans", () => {
    expect(pack("flags", { b: [true, false, true], tail: 9 }, repository)).toEqual(new Uint8Array([1, 0, 1, 9]));
  });

  it("transforms enum names per element", () => {
    expect(pack("e", { e: ["b", "a", 2] }, repository)).toEqual(new Uint8Array([2, 1, 2]));
    expect(unpack("e", new Uint8Array([2, 1, 3]), repository, { useEnum: true })).toEqual({ e: ["b", "a", 3] });
  });

  it("packs a short string with zero padding", () => {
    expect(pack("s", { s: "a" }, repository)).toEqual(new Uint8Array([0x61, 0, 0, 0]));
  });

  it("round trips WPILib-like matrix struct", () => {
    const repo = createRepository(["Matrix__2_2", "double data[4]"], ["Holder", "Matrix__2_2 m[2]; bool ok"]);
    const value = {
      m: [{ data: [1, 2, 3, 4] }, { data: [-1, -2, -3, -4] }],
      ok: true,
    };
    expect(unpack("Holder", pack("Holder", value, repo), repo)).toEqual(value);
  });
});

describe("dependency resolution", () => {
  it("resolves a struct whose nested type is known but not yet resolved", () => {
    const repository = new StructRepository();
    repository.add("Pose2d", encode("Translation2d translation;Rotation2d rotation"));
    expect(() => repository.add("Rectangle2d", encode("Pose2d center;double xWidth;double yWidth"))).not.toThrow();
    expect(repository.canTransform("Rectangle2d")).toBe(false);

    repository.add("Translation2d", encode("double x;double y"));
    repository.add("Rotation2d", encode("double value"));

    expect(repository.canTransform("Pose2d")).toBe(true);
    expect(repository.canTransform("Rectangle2d")).toBe(true);
    expect(repository.getSize("Rectangle2d")).toBe(40);

    const value = { center: { translation: { x: 1, y: 2 }, rotation: { value: 0.5 } }, xWidth: 3, yWidth: 4 };
    expect(repository.unpack("Rectangle2d", repository.pack("Rectangle2d", value))).toEqual(value);
  });

  const chain: Array<[string, string]> = [
    ["Top", "Mid m; double z"],
    ["Mid", "Leaf l; int8 k"],
    ["Leaf", "double x; double y"],
  ];

  for (const order of permutations(chain)) {
    it(`resolves a three-level chain in order ${order.map(([name]) => name).join(", ")}`, () => {
      const repository = createRepository(...order);
      for (const [name] of chain) {
        expect(repository.canTransform(name)).toBe(true);
      }
      expect(repository.getSize("Top")).toBe(25);
      const value = { m: { l: { x: 1.5, y: -2.5 }, k: -3 }, z: 42 };
      expect(repository.unpack("Top", repository.pack("Top", value))).toEqual(value);
    });
  }

  const diamond: Array<[string, string]> = [
    ["D", "B b; C c"],
    ["B", "A a; int8 x"],
    ["C", "int8 y; A a"],
    ["A", "int16 v"],
  ];

  for (const order of permutations(diamond)) {
    it(`resolves a diamond in order ${order.map(([name]) => name).join(", ")}`, () => {
      const repository = createRepository(...order);
      for (const [name] of diamond) {
        expect(repository.canTransform(name)).toBe(true);
      }
      expect(repository.getSize("D")).toBe(6);
      const value = { b: { a: { v: -7 }, x: 1 }, c: { y: 2, a: { v: 300 } } };
      expect(repository.unpack("D", repository.pack("D", value))).toEqual(value);
    });
  }

  it("does not resolve while a leaf is missing", () => {
    const repository = createRepository(["Top", "Mid m; double z"], ["Mid", "Leaf l; int8 k"]);
    expect(repository.canTransform("Top")).toBe(false);
    expect(repository.canTransform("Mid")).toBe(false);
    expect(() => repository.getSize("Top")).toThrow(`Descriptor for type 'Top' does not exist or is not fully defined`);
    expect(() => repository.unpack("Top", new Uint8Array(25))).toThrow(
      `Failed to unpack struct data: 'Top' type definition has unresolved dependencies`
    );
    expect(() => repository.pack("Top", {})).toThrow(
      `Failed to pack struct data: 'Top' type definition has unresolved dependencies`
    );
  });

  it("throws on a struct that references itself", () => {
    const repository = new StructRepository();
    expect(() => repository.add("S", encode("double x; S next"))).toThrow(
      `Failed to parse schema: circular dependency detected between 'S' and 'S'`
    );
    expect(repository.descriptors.has("S")).toBe(false);
  });

  it("throws on a cycle closed through a type that was unknown when referenced", () => {
    const repository = createRepository(["A", "B b"], ["B", "C c"]);
    expect(() => repository.add("C", encode("int8 x; A a"))).toThrow(
      `Failed to parse schema: circular dependency detected between 'C' and 'A'`
    );
    // the failed schema is not stored, a valid one still resolves the chain
    expect(repository.descriptors.has("C")).toBe(false);
    repository.add("C", encode("int8 x"));
    expect(repository.canTransform("A")).toBe(true);
  });
});

describe("empty struct", () => {
  const repository = createRepository(["E", ""], ["Outer", "E e; int8 x"], ["Before", "Late l"], ["Late", ";"]);

  it("can be transformed", () => {
    expect(repository.canTransform("E")).toBe(true);
    expect(repository.getSize("E")).toBe(0);
  });

  it("unpacks to an empty object", () => {
    expect(repository.unpack("E", new Uint8Array(0))).toEqual({});
  });

  it("packs to an empty buffer", () => {
    expect(repository.pack("E", {})).toEqual(new Uint8Array(0));
  });

  it("can be nested", () => {
    expect(repository.getSize("Outer")).toBe(1);
    expect(repository.unpack("Outer", new Uint8Array([5]))).toEqual({ e: {}, x: 5 });
  });

  it("resolves dependents when it arrives late", () => {
    expect(repository.canTransform("Before")).toBe(true);
    expect(repository.unpack("Before", new Uint8Array(0))).toEqual({ l: {} });
  });

  it("decodes a top-level array of empty structs as an empty array", () => {
    const transformer = new StructDataTransformer();
    transformer.schema("E", encode(""));
    const type = { name: "E", format: "struct", isArray: true } as const;
    expect(transformer.deserialize(new Uint8Array(0), type)).toEqual([]);
    expect(() => transformer.deserialize(new Uint8Array(4), type)).toThrow(/size/i);
    expect(transformer.serialize([{}, {}], { name: "E", format: "struct", isArray: true })).toEqual(new Uint8Array(0));
  });
});

describe("re-adding a schema", () => {
  it("returns the existing descriptor for identical schema text", () => {
    const repository = new StructRepository();
    const first = repository.add("P", encode("int8 a"));
    expect(repository.add("P", encode("int8 a"))).toBe(first);
    expect(repository.descriptors.get("P")).toBe(first);
  });

  it("returns the existing unresolved descriptor for identical schema text", () => {
    const repository = new StructRepository();
    const first = repository.add("P", encode("Q q"));
    expect(repository.add("P", encode("Q q"))).toBe(first);
    repository.add("Q", encode("int16 v"));
    expect(first).not.toHaveProperty("unresolved");
    expect(repository.canTransform("P")).toBe(true);
  });

  it("replaces the descriptor for different schema text", () => {
    const repository = createRepository(["P", "int8 a"], ["Q", "P p"]);
    repository.add("P", encode("int16 a; int16 b"));
    expect(repository.getSize("P")).toBe(4);
    // dependents that resolved against the old definition keep the old layout
    expect(repository.getSize("Q")).toBe(1);
  });

  it("drops an unresolved definition that has been replaced", () => {
    const repository = createRepository(["P", "M m"], ["Q", "P p"], ["P", "int8 a"]);
    expect(repository.getSize("Q")).toBe(1);
    repository.add("M", encode("int32 z"));
    expect(repository.getSize("P")).toBe(1);
    expect(repository.getSize("Q")).toBe(1);
  });
});

describe("bit-fields", () => {
  it("decodes a 64-bit unit field at shift 0 without the high word", () => {
    const repository = createRepository(["t", "uint64 a:8;uint64 b:56"]);
    expect(repository.unpack("t", le((1n << 30n) << 8n, 8))).toEqual({ a: 0, b: 1 << 30 });
  });

  it("decodes an unsigned 32-bit wide field as unsigned", () => {
    const repository = createRepository(["t", "uint32 a:32"]);
    expect(repository.unpack("t", le(0xffffffffn, 4))).toEqual({ a: 4294967295 });
  });

  it("decodes unsigned 32-bit wide fields in a 64-bit unit as unsigned", () => {
    const repository = createRepository(["t", "uint64 x:32;uint64 y:32"]);
    expect(repository.unpack("t", le(0xfffffffffffffffen, 8))).toEqual({ x: 4294967294, y: 4294967295 });
  });

  // systematic decode/encode at widths 1, 31, 32 and the full unit width, at the bottom and at the top of the unit
  for (const unit of [8, 16, 32, 64]) {
    for (const width of [...new Set([1, 31, 32, unit - 1, unit])].filter((_) => _ >= 1 && _ <= unit)) {
      for (const signed of [false, true]) {
        for (const position of ["bottom", "top"] as const) {
          const type = `${signed ? "int" : "uint"}${unit}`;
          const pad = unit - width;
          if (pad === 0 && position === "top") {
            continue;
          }

          const schema =
            pad === 0
              ? `${type} f:${width}`
              : position === "bottom"
                ? `${type} f:${width};${type} pad:${pad}`
                : `${type} pad:${pad};${type} f:${width}`;
          const shift = BigInt(position === "bottom" ? 0 : pad);
          const fieldMask = ((1n << BigInt(width)) - 1n) << shift;
          const topBit = 1n << (BigInt(width - 1) + shift);
          const unitMask = (1n << BigInt(unit)) - 1n;

          // expected decoded value for the field holding all ones / only the top bit
          const fieldMax = (1n << BigInt(width)) - 1n;
          const high = (signed ? -1n : 1n) << BigInt(width - 1);
          const allOnes = signed ? -1 : width > 53 ? fieldMax.toString() : Number(fieldMax);
          const onlyTop = width > 53 ? high.toString() : Number(high);

          it(`${schema}: decodes all ones and the top bit`, () => {
            const repository = createRepository(["t", schema]);
            expect(repository.unpack("t", le(fieldMask, unit / 8))["f"]).toBe(allOnes);
            expect(repository.unpack("t", le(topBit, unit / 8))["f"]).toBe(onlyTop);
            // neighbour bits set do not leak into the field
            expect(repository.unpack("t", le(unitMask & ~fieldMask, unit / 8))["f"]).toBe(0);
          });

          it(`${schema}: encodes all ones and the top bit`, () => {
            const repository = createRepository(["t", schema]);
            expect(fromLe(repository.pack("t", { f: allOnes, pad: 0 }))).toBe(fieldMask);
            expect(fromLe(repository.pack("t", { f: onlyTop, pad: 0 }))).toBe(topBit);
          });
        }
      }
    }
  }

  it("decodes signed 64-bit fields wider than 32 bits", () => {
    const repository = createRepository(["t", "int64 a:48;int64 b:16"]);
    expect(repository.unpack("t", le((1n << 48n) - 3n, 8))).toEqual({ a: -3, b: 0 });
  });

  for (const [unit, schema, value, expected] of [
    [1, "uint8 a:3;int8 b:2;uint8 c:3", { a: 7, b: -1, c: 7 }, 0b111_11_111n],
    [1, "uint8 a:3;int8 b:2;uint8 c:3", { a: 0, b: -1, c: 0 }, 0b000_11_000n],
    [1, "uint8 a:3;int8 b:2;uint8 c:3", { a: 0, b: 0b111, c: 0 }, 0b000_11_000n],
    [2, "uint16 a:5;int16 b:6;uint16 c:5", { a: 0, b: -1, c: 0 }, 0b111111n << 5n],
    [2, "uint16 a:5;int16 b:6;uint16 c:5", { a: 31, b: 0, c: 31 }, 0b11111_000000_11111n],
    [4, "uint32 a:10;int32 b:12;uint32 c:10", { a: 0, b: -1, c: 0 }, 0xfffn << 10n],
    [4, "uint32 a:10;int32 b:12;uint32 c:10", { a: 1023, b: 0, c: 1023 }, (1023n << 22n) | 1023n],
    // `b` straddles the 32-bit boundary inside the 64-bit unit
    [8, "uint64 a:20;uint64 b:24;uint64 c:20", { a: 0, b: 0xffffff, c: 0 }, 0xffffffn << 20n],
    [
      8,
      "uint64 a:20;uint64 b:24;uint64 c:20",
      { a: 0xfffff, b: 0xabcdef, c: 0xfffff },
      0xfffffn | (0xabcdefn << 20n) | (0xfffffn << 44n),
    ],
    [8, "uint64 a:20;uint64 b:24;uint64 c:20", { a: 0, b: 0x1ffffff, c: 0 }, 0xffffffn << 20n],
    [8, "uint64 a:20;int64 b:24;uint64 c:20", { a: 0, b: -1, c: 0 }, 0xffffffn << 20n],
    [8, "uint64 a:4;int64 b:40;uint64 c:20", { a: 0, b: -2, c: 0 }, ((1n << 40n) - 2n) << 4n],
  ] as Array<[number, string, Record<string, number>, bigint]>) {
    it(`encodes ${schema} with ${JSON.stringify(value)} without touching neighbours`, () => {
      const repository = createRepository(["t", schema]);
      const bytes = repository.pack("t", value);
      expect(bytes.byteLength).toBe(unit);
      expect(fromLe(bytes)).toBe(expected);
    });
  }

  it("truncates non-integer 64-bit bit-field values toward zero", () => {
    const repository = createRepository(["t", "int64 a:40;int64 b:24"]);
    expect(repository.unpack("t", repository.pack("t", { a: 1.9, b: -1.9 }))).toEqual({ a: 1, b: -1 });
    expect(repository.unpack("t", repository.pack("t", { a: Number.NaN, b: Infinity }))).toEqual({ a: 0, b: 0 });
  });
});

describe("64-bit integers", () => {
  const repository = createRepository(["i", "int64 a"], ["u", "uint64 a"]);

  it("round trips exact integers and supports explicit numeric conversion", () => {
    const bytes = le(9007199254740993n, 8);
    expect(repository.unpack("u", bytes)).toEqual({ a: "9007199254740993" });
    expect(repository.unpack("u", bytes, { int64: "number" })).toEqual({ a: 9007199254740992 });
    expect(repository.pack("u", { a: "9007199254740993" })).toEqual(bytes);
    expect(repository.pack("i", { a: -9007199254740993n })).toEqual(le(-9007199254740993n, 8));
    expect(repository.unpack("i", le(-9007199254740993n, 8))).toEqual({ a: "-9007199254740993" });
  });

  it("truncates non-integer values toward zero", () => {
    expect(repository.unpack("i", repository.pack("i", { a: 1.5 }))).toEqual({ a: 1 });
    expect(repository.unpack("i", repository.pack("i", { a: -1.7 }))).toEqual({ a: -1 });
    expect(repository.unpack("u", repository.pack("u", { a: 2.9 }))).toEqual({ a: 2 });
  });

  it("encodes non-finite values as zero", () => {
    expect(repository.unpack("i", repository.pack("i", { a: Number.NaN }))).toEqual({ a: 0 });
    expect(repository.unpack("i", repository.pack("i", { a: -Infinity }))).toEqual({ a: 0 });
    expect(repository.unpack("u", repository.pack("u", { a: Infinity }))).toEqual({ a: 0 });
  });
});

describe("spec layout examples", () => {
  it("bool a:1; bool b:1; int8 c:2 is one byte 0000ccba", () => {
    const repository = createRepository(["t", "bool a:1; bool b:1; int8 c:2"]);
    expect(repository.getSize("t")).toBe(1);
    expect(repository.pack("t", { a: true, b: false, c: -1 })).toEqual(new Uint8Array([0b1101]));
    expect(repository.unpack("t", new Uint8Array([0b1110]))).toEqual({ a: false, b: true, c: -1 });
  });

  it("bool a:1; bool b:1; int16 c:2 is three bytes 000000ba 000000cc 00000000", () => {
    const repository = createRepository(["t", "bool a:1; bool b:1; int16 c:2"]);
    expect(repository.getSize("t")).toBe(3);
    expect(repository.pack("t", { a: true, b: true, c: 1 })).toEqual(new Uint8Array([0b11, 0b01, 0]));
    expect(repository.unpack("t", new Uint8Array([0b10, 0b11, 0]))).toEqual({ a: false, b: true, c: -1 });
  });

  it("int16 a:4; uint16 b:5; bool c:1; int16 d:7 is four bytes bbbbaaaa 000000cb 0ddddddd 00000000", () => {
    const repository = createRepository(["t", "int16 a:4; uint16 b:5; bool c:1; int16 d:7"]);
    expect(repository.getSize("t")).toBe(4);
    const value = { a: 5, b: 31, c: true, d: 63 };
    expect(repository.pack("t", value)).toEqual(new Uint8Array([0xf5, 0x03, 0x3f, 0x00]));
    expect(repository.unpack("t", new Uint8Array([0xf5, 0x03, 0x3f, 0x00]))).toEqual(value);
  });

  it("bool bit-field after a non bit-field starts a uint8 unit", () => {
    const repository = createRepository(["t", "int32 x; bool a:1; int32 b:3"]);
    expect(repository.getSize("t")).toBe(9);
  });

  it("parses enum on an integer bit-field", () => {
    const repository = createRepository(["t", "enum {a=1, b=2} uint32 value : 2"]);
    expect(repository.getSize("t")).toBe(4);
    expect(repository.unpack("t", repository.pack("t", { value: "b" }), { useEnum: true })).toEqual({ value: "b" });
  });

  it("parses enum keyword with trailing comma and spaces", () => {
    const repository = createRepository(["t", "enum { a = 1, b = 2, } int8 v"]);
    expect(repository.unpack("t", new Uint8Array([2]), { useEnum: true })).toEqual({ v: "b" });
  });

  for (const [schema, message] of [
    ["enum int8 val", "Failed to parse schema: invalid declaration 'enum int8 val'"],
    ["enum{=2} int8 val", "Failed to parse schema: invalid declaration 'enum{=2} int8 val'"],
    ["enum{a=1,b,c} int8 val", "Failed to parse schema: invalid declaration 'enum{a=1,b,c} int8 val'"],
    ["enum{a=1} bool val", "Failed to parse schema: enum declaration in non-integer 'val' field declaration"],
    ["enum{a=1} double val", "Failed to parse schema: enum declaration in non-integer 'val' field declaration"],
    ["int32 val[2]:2", "Failed to parse schema: invalid declaration 'int32 val[2]:2'"],
    ["double val:2", "Failed to parse schema: bit-field in non-integer/boolean 'val' field declaration"],
    ["char val:2", "Failed to parse schema: bit-field in non-integer/boolean 'val' field declaration"],
    ["bool val:3", "Failed to parse schema: invalid boolean bit-field width 'val' field declaration"],
    ["int16 val:17", "Failed to parse schema: invalid integer bit-field width 'val' field declaration"],
    ["uint64 val:65", "Failed to parse schema: invalid integer bit-field width 'val' field declaration"],
  ] as const) {
    it(`rejects '${schema}'`, () => {
      expect(() => new StructRepository().add("t", encode(schema))).toThrow(message);
    });
  }
});

describe("StructDataTransformer", () => {
  it("inspects schema entries with and without the NT: prefix", () => {
    const transformer = new StructDataTransformer();
    expect(transformer.inspect("nt", "/.schema/struct:Pose2d", "structschema")).toBe("Pose2d");
    expect(transformer.inspect("wpilog", "NT:/.schema/struct:Pose2d", "structschema")).toBe("Pose2d");
    expect(() => transformer.inspect("nt", "/.schema/struct:Pose2d", "raw")).toThrow(
      `Unexpected type 'raw' for struct schema entry`
    );
  });

  it("treats a struct-typed channel whose name contains the schema marker as a data channel", () => {
    const transformer = new StructDataTransformer();
    expect(transformer.inspect("wpilog", "NT:/.schema/struct:Pose2d", "struct:Pose2d")).toMatchObject({
      id: "NT:/.schema/struct:Pose2d",
      structuredType: { name: "Pose2d", format: "struct", isArray: false },
    });
    expect(transformer.inspect("wpilog", "NT:/.schema/struct:Pose2d", "raw")).toBeUndefined();
  });

  it("inspects data channels", () => {
    const transformer = new StructDataTransformer();
    expect(transformer.inspect("nt", "/pose", "struct:Pose2d[]", { a: 1 })).toEqual({
      source: "nt",
      id: "/pose",
      dataType: "json",
      publishedDataType: "struct:Pose2d[]",
      transformer,
      structuredType: { name: "Pose2d", format: "struct", isArray: true },
      metadata: { a: 1 },
    });
    expect(transformer.inspect("nt", "/x", "double")).toBeUndefined();
  });

  it("deserializes and serializes top-level arrays", () => {
    const transformer = new StructDataTransformer();
    transformer.schema("P", encode("int16 x; enum{a=1,b=2} int8 e"));
    const type = { name: "P", format: "struct", isArray: true } as const;
    const value = [
      { x: 1, e: "a" },
      { x: -2, e: "b" },
      { x: 3, e: 7 },
    ];
    const bytes = transformer.serialize(value, type);
    expect(bytes.byteLength).toBe(9);
    // Only the length of the supplied view should count.
    const padded = new Uint8Array(12);
    padded.set(bytes, 1);
    expect(transformer.deserialize(padded.subarray(1, 10), type)).toEqual(value);
    expect(() => transformer.deserialize(padded.subarray(1, 11), type)).toThrow(/size/i);
    expect(() => transformer.deserialize(padded.subarray(1, 3), type)).toThrow(/size/i);
    expect(transformer.deserialize(new Uint8Array(0), type)).toEqual([]);
  });

  it("returns undefined while the type cannot be transformed", () => {
    const transformer = new StructDataTransformer();
    expect(transformer.deserialize(new Uint8Array(4), { name: "P", format: "struct" })).toBeUndefined();
    transformer.schema("P", encode("Q q"));
    expect(transformer.canTransform("P")).toBe(false);
    expect(transformer.deserialize(new Uint8Array(4), { name: "P", format: "struct" })).toBeUndefined();
    expect(() => transformer.serialize({}, { name: "P", format: "struct" })).toThrow(
      `Struct serialization is not supported for 'P'`
    );
  });

  it("forgets schemas on reset", () => {
    const transformer = new StructDataTransformer();
    transformer.schema("P", encode("int8 a"));
    expect(transformer.canTransform("P")).toBe(true);
    transformer.reset();
    expect(transformer.canTransform("P")).toBe(false);
    transformer.schema("P", encode("int16 a"));
    expect(transformer.deserialize(new Uint8Array([1, 1]), { name: "P", format: "struct" })).toEqual({ a: 257 });
  });
});
