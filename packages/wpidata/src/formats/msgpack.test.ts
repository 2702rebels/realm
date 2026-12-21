import { encode } from "@msgpack/msgpack";
import { describe, expect, it } from "vitest";

import { MsgpackDataTransformer } from "./msgpack";

describe("MsgpackDataTransformer", () => {
  const transformer = new MsgpackDataTransformer();

  it("inspects msgpack channels only", () => {
    expect(transformer.inspect("nt", "/a", "msgpack", "meta")).toEqual({
      source: "nt",
      id: "/a",
      dataType: "json",
      publishedDataType: "msgpack",
      transformer,
      metadata: "meta",
    });
    expect(transformer.inspect("nt", "/a", "json")).toBeUndefined();
  });

  it("can always transform", () => {
    expect(transformer.canTransform()).toBe(true);
  });

  it("deserializes binary data, including views with an offset", () => {
    const value = { a: [1, 2.5], b: { c: "d" }, e: true };
    expect(transformer.deserialize(encode(value))).toEqual(value);

    const bytes = new Uint8Array(32);
    const encoded = encode(value);
    bytes.set(encoded, 3);
    expect(transformer.deserialize(bytes.subarray(3, 3 + encoded.byteLength))).toEqual(value);
    expect(transformer.deserialize(bytes.buffer.slice(3, 3 + encoded.byteLength))).toEqual(value);
  });

  it("serializes and round trips", () => {
    const value = { a: [1, 2], b: "x" };
    expect(transformer.deserialize(transformer.serialize(value))).toEqual(value);
  });

  it("throws on garbage", () => {
    expect(() => transformer.deserialize(new Uint8Array([0xc1]))).toThrow();
    expect(() => transformer.deserialize(new Uint8Array([0x92, 0x01]))).toThrow();
    expect(() => transformer.deserialize("text")).toThrow();
  });
});
