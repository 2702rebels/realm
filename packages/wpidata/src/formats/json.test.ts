import { describe, expect, it } from "vitest";

import { JsonDataTransformer } from "./json";

const encoder = new TextEncoder();

describe("JsonDataTransformer", () => {
  const transformer = new JsonDataTransformer();

  it("inspects json channels only", () => {
    expect(transformer.inspect("nt", "/a", "json", { m: 1 })).toEqual({
      source: "nt",
      id: "/a",
      dataType: "json",
      publishedDataType: "json",
      transformer,
      metadata: { m: 1 },
    });
    expect(transformer.inspect("nt", "/a", "string")).toBeUndefined();
    expect(transformer.inspect("nt", "/a", "msgpack")).toBeUndefined();
  });

  it("can always transform", () => {
    expect(transformer.canTransform()).toBe(true);
  });

  it("deserializes strings", () => {
    expect(transformer.deserialize('{"a":[1,2],"b":{"c":"d"}}')).toEqual({ a: [1, 2], b: { c: "d" } });
    expect(transformer.deserialize("")).toEqual({});
    expect(transformer.deserialize("null")).toBeNull();
  });

  it("deserializes UTF-8 binary data, including views with an offset", () => {
    expect(transformer.deserialize(encoder.encode('{"a":"тест"}'))).toEqual({ a: "тест" });
    const bytes = encoder.encode('xx{"a":1}yy');
    expect(transformer.deserialize(bytes.subarray(2, 9))).toEqual({ a: 1 });
    expect(transformer.deserialize(new DataView(bytes.buffer, 2, 7))).toEqual({ a: 1 });
  });

  it("throws on garbage", () => {
    expect(() => transformer.deserialize("{")).toThrow();
    expect(() => transformer.deserialize(new Uint8Array([0xff, 0xfe]))).toThrow();
    expect(() => transformer.deserialize(42)).toThrow();
  });

  it("serializes objects and round trips", () => {
    const value = { a: [1, 2], b: { c: "d" } };
    const serialized = transformer.serialize(value);
    expect(serialized).toBe('{"a":[1,2],"b":{"c":"d"}}');
    expect(transformer.deserialize(serialized)).toEqual(value);
  });

  it("refuses to serialize non-objects", () => {
    expect(() => transformer.serialize("a")).toThrow("Only JSON objects can be serialized");
    expect(() => transformer.serialize(null)).toThrow("Only JSON objects can be serialized");
  });
});
