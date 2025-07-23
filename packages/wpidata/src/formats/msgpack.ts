import { decode, encode } from "@msgpack/msgpack";

import { toUint8Array } from "../utils";

import type { DataChannel, DataTransformer, DataTypeImpl } from "../abstractions";

/** Implements {@link DataTransformer} interface for the `msgpack` serialization protocol. */
export class MsgpackDataTransformer implements DataTransformer {
  public inspect(
    source: string,
    name: string,
    type: string,
    metadata?: string | Record<string, unknown>
  ): DataChannel | string | undefined {
    if (type === "msgpack") {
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
    return decode(toUint8Array(value)) as DataTypeImpl;
  }

  public serialize(value: unknown): Uint8Array {
    return encode(value);
  }

  public canTransform(): boolean {
    return true;
  }
}
