import { toUint8Array } from "../utils";

import type { DataChannel, DataTransformer, DataTypeImpl } from "../abstractions";

const utf8decoder = new TextDecoder("utf-8", {
  // throw TypeError on invalid data instead of silent substitution
  fatal: true,
});

/** Implements {@link DataTransformer} interface for the `json` serialization protocol. */
export class JsonDataTransformer implements DataTransformer {
  public inspect(
    source: string,
    name: string,
    type: string,
    metadata?: string | Record<string, unknown>
  ): DataChannel | string | undefined {
    if (type === "json") {
      return {
        source,
        id: name,
        dataType: "json",
        publishedDataType: type,
        transformer: this,
        metadata,
      };
    }

    return undefined;
  }

  public schema() {}

  public deserialize(value: unknown): DataTypeImpl | undefined {
    if (typeof value === "string") {
      return value ? JSON.parse(value) : {};
    }

    return JSON.parse(utf8decoder.decode(toUint8Array(value)));
  }

  public serialize(value: unknown): string | Uint8Array {
    if (value == null || typeof value !== "object") {
      throw new Error("Only JSON objects can be serialized");
    }

    return JSON.stringify(value);
  }

  public canTransform(): boolean {
    return true;
  }
}
