import { describe, expect, it } from "vitest";

import {
  decodeBoolean,
  decodeBooleanArray,
  decodeDouble,
  decodeDoubleArray,
  decodeFloat,
  decodeFloatArray,
  decodeInt64,
  decodeInt64Array,
  decodeInt64BigInt,
  decodeString,
  decodeStringArray,
  decodeUtf8,
  decodeValue,
  getValueDecoder,
} from "./values";

const bytes = (...values: Array<number>) => new Uint8Array(values);
const encoder = new TextEncoder();

const int64 = (value: bigint) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigInt64(0, value, true);
  return new Uint8Array(view.buffer);
};

const float64 = (...values: Array<number>) => {
  const view = new DataView(new ArrayBuffer(values.length * 8));
  values.forEach((v, i) => view.setFloat64(i * 8, v, true));
  return new Uint8Array(view.buffer);
};

const float32 = (...values: Array<number>) => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((v, i) => view.setFloat32(i * 4, v, true));
  return new Uint8Array(view.buffer);
};

const stringArray = (...values: Array<string>) => {
  const parts = values.map((v) => encoder.encode(v));
  const result = new Uint8Array(4 + parts.reduce((n, p) => n + 4 + p.length, 0));
  const view = new DataView(result.buffer);
  view.setUint32(0, values.length, true);
  let p = 4;
  for (const part of parts) {
    view.setUint32(p, part.length, true);
    result.set(part, p + 4);
    p += 4 + part.length;
  }
  return result;
};

/** Embeds a payload at an odd offset of a larger buffer, as payload views do. */
const unaligned = (payload: Uint8Array) => {
  const buffer = new Uint8Array(payload.length + 3);
  buffer.set(payload, 3);
  return buffer.subarray(3);
};

describe("scalar decoders", () => {
  it("decodes boolean", () => {
    expect(decodeBoolean(bytes(0))).toBe(false);
    expect(decodeBoolean(bytes(1))).toBe(true);
    expect(decodeBoolean(bytes(7))).toBe(true);
    expect(() => decodeBoolean(bytes())).toThrow(/boolean/);
    expect(() => decodeBoolean(bytes(1, 0))).toThrow(/boolean/);
  });

  it("decodes int64 as number", () => {
    expect(decodeInt64(int64(0n))).toBe(0);
    expect(decodeInt64(int64(3n))).toBe(3);
    expect(decodeInt64(int64(-1n))).toBe(-1);
    expect(decodeInt64(int64(4294967296n))).toBe(4294967296);
    expect(decodeInt64(int64(-4294967297n))).toBe(-4294967297);
    expect(decodeInt64(unaligned(int64(9007199254740991n)))).toBe(Number.MAX_SAFE_INTEGER);
    expect(decodeInt64(int64(-9007199254740991n))).toBe(Number.MIN_SAFE_INTEGER);
    expect(() => decodeInt64(bytes(1, 2, 3))).toThrow(/int64/);
  });

  it("decodes int64 beyond 2^53 with rounding as number and exactly as bigint", () => {
    const big = 2n ** 53n + 1n;
    expect(decodeInt64(int64(big))).toBe(2 ** 53);
    expect(decodeInt64BigInt(int64(big))).toBe(big);
    expect(decodeInt64(int64(2n ** 63n - 1n))).toBe(2 ** 63);
    expect(decodeInt64BigInt(unaligned(int64(2n ** 63n - 1n)))).toBe(2n ** 63n - 1n);
    expect(decodeInt64(int64(-(2n ** 63n)))).toBe(-(2 ** 63));
    expect(decodeInt64BigInt(int64(-(2n ** 63n)))).toBe(-(2n ** 63n));
    expect(() => decodeInt64BigInt(bytes(1))).toThrow(/int64/);
  });

  it("decodes float and double", () => {
    expect(decodeFloat(float32(1.5))).toBe(1.5);
    expect(decodeFloat(unaligned(float32(-0.25)))).toBe(-0.25);
    expect(decodeFloat(float32(0.1))).toBe(Math.fround(0.1));
    expect(decodeDouble(float64(Math.PI))).toBe(Math.PI);
    expect(decodeDouble(unaligned(float64(-1e300)))).toBe(-1e300);
    expect(decodeDouble(float64(NaN))).toBeNaN();
    expect(decodeDouble(float64(-Infinity))).toBe(-Infinity);
    expect(() => decodeFloat(bytes(1, 2, 3, 4, 5))).toThrow(/float/);
    expect(() => decodeDouble(bytes(1, 2, 3, 4))).toThrow(/double/);
  });

  it("decodes strings", () => {
    expect(decodeString(bytes())).toBe("");
    expect(decodeString(encoder.encode("hello"))).toBe("hello");
    expect(decodeString(unaligned(encoder.encode("añ€😀")))).toBe("añ€😀");
    const long = "x".repeat(100) + "ü";
    expect(decodeString(encoder.encode(long))).toBe(long);
  });

  it("decodes invalid UTF-8 leniently and keeps a byte order mark", () => {
    expect(decodeString(bytes(0x61, 0xff, 0x62))).toBe("a�b");
    expect(decodeString(bytes(0xc3))).toBe("�");
    expect(decodeString(bytes(0xef, 0xbb, 0xbf, 0x61))).toBe("﻿a");
    expect(decodeUtf8(encoder.encode("abcdef"), 1, 4)).toBe("bcd");
  });
});

describe("array decoders", () => {
  it("decodes boolean[]", () => {
    expect(decodeBooleanArray(bytes())).toEqual([]);
    expect(decodeBooleanArray(bytes(1, 0, 2))).toEqual([true, false, true]);
  });

  it("decodes int64[]", () => {
    expect(decodeInt64Array(bytes())).toEqual([]);
    const payload = new Uint8Array([...int64(1n), ...int64(-2n), ...int64(2n ** 40n)]);
    expect(decodeInt64Array(unaligned(payload))).toEqual([1, -2, 2 ** 40]);
    expect(() => decodeInt64Array(bytes(1, 2, 3))).toThrow(/int64\[\]/);
  });

  it("decodes float[] and double[]", () => {
    expect(decodeFloatArray(bytes())).toEqual([]);
    expect(decodeFloatArray(unaligned(float32(1, -2.5, 3)))).toEqual([1, -2.5, 3]);
    expect(() => decodeFloatArray(bytes(1, 2, 3))).toThrow(/float\[\]/);
    expect(decodeDoubleArray(bytes())).toEqual([]);
    expect(decodeDoubleArray(unaligned(float64(1, -2.5, 1e-300)))).toEqual([1, -2.5, 1e-300]);
    expect(() => decodeDoubleArray(bytes(1, 2, 3, 4, 5, 6, 7, 8, 9))).toThrow(/double\[\]/);
  });

  it("decodes string[]", () => {
    expect(decodeStringArray(stringArray())).toEqual([]);
    expect(decodeStringArray(stringArray(""))).toEqual([""]);
    expect(decodeStringArray(unaligned(stringArray("a", "", "ñ€😀", "xyz")))).toEqual(["a", "", "ñ€😀", "xyz"]);
  });

  it("rejects malformed string[]", () => {
    // shorter than the count
    expect(() => decodeStringArray(bytes(1, 0, 0))).toThrow(/string\[\]/);
    // count runs past the payload
    expect(() => decodeStringArray(bytes(2, 0, 0, 0, 0, 0, 0, 0))).toThrow(/elements do not fit/);
    // huge count, not allocated
    expect(() => decodeStringArray(bytes(0xff, 0xff, 0xff, 0xff))).toThrow(/elements do not fit/);
    // element length runs past the payload
    expect(() => decodeStringArray(bytes(1, 0, 0, 0, 5, 0, 0, 0, 0x61))).toThrow(/runs past/);
    expect(() => decodeStringArray(bytes(1, 0, 0, 0, 0xff, 0xff, 0xff, 0xff))).toThrow(/runs past/);
    // second element length missing
    expect(() => decodeStringArray(bytes(2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0))).toThrow(/runs past/);
    // bytes left over
    expect(() => decodeStringArray(bytes(1, 0, 0, 0, 0, 0, 0, 0, 0x61))).toThrow(/left over/);
  });
});

describe("decodeValue", () => {
  it("decodes every standard type", () => {
    expect(decodeValue("boolean", bytes(1))).toBe(true);
    expect(decodeValue("int64", int64(-5n))).toBe(-5);
    expect(decodeValue("float", float32(2))).toBe(2);
    expect(decodeValue("double", float64(2.5))).toBe(2.5);
    expect(decodeValue("string", encoder.encode("s"))).toBe("s");
    expect(decodeValue("boolean[]", bytes(0, 1))).toEqual([false, true]);
    expect(decodeValue("int64[]", int64(7n))).toEqual([7]);
    expect(decodeValue("float[]", float32(1, 2))).toEqual([1, 2]);
    expect(decodeValue("double[]", float64(1, 2))).toEqual([1, 2]);
    expect(decodeValue("string[]", stringArray("a", "b"))).toEqual(["a", "b"]);
  });

  it("accepts int and int[] aliases", () => {
    expect(decodeValue("int", int64(42n))).toBe(42);
    expect(decodeValue("int[]", new Uint8Array([...int64(1n), ...int64(-1n)]))).toEqual([1, -1]);
    expect(getValueDecoder("int")).toBe(getValueDecoder("int64"));
  });

  it("returns a copy of the bytes for raw and non-standard types", () => {
    const payload = unaligned(bytes(1, 2, 3));
    for (const type of ["raw", "json", "msgpack", "struct:Pose2d", "struct:Pose2d[]", "proto:a.B", "structschema"]) {
      const value = decodeValue(type, payload) as Uint8Array;
      expect(value).toBeInstanceOf(Uint8Array);
      expect([...value]).toEqual([1, 2, 3]);
      expect(value.buffer).not.toBe(payload.buffer);
    }
  });

  it("throws for a wrong payload size", () => {
    expect(() => decodeValue("double", bytes(1))).toThrow(/double/);
    expect(() => decodeValue("int", bytes(1))).toThrow(/int64/);
  });
});
