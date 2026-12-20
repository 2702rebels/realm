import { DataTypeCodes } from "./NT4Spec";

import type { DataType } from "./NT4Spec";
import type { TopicProperties } from "./NT4Types";

/** Contains information about NT4 topic. */
export class NT4Topic {
  /** Topic UID. */
  public readonly uid: number;

  /** Topic name. */
  public readonly name: string;

  /** Topic data type. */
  public readonly type: string;

  /** Topic properties. */
  public readonly properties: TopicProperties;

  /** Publisher UID. */
  public pubuid?: number;

  /** Last retained value. */
  public retainedValue?: unknown;

  /** Timestamp of {@link retainedValue}. */
  public retainedTimestamp?: number;

  constructor(uid: number, name: string, type: string, properties?: TopicProperties, pubuid?: number) {
    this.uid = uid;
    this.name = name;
    this.type = type;
    this.properties = properties ?? {};
    this.pubuid = pubuid;
    this.typeCode = Object.hasOwn(DataTypeCodes, type) ? DataTypeCodes[type as DataType] : DataTypeCodes.raw;
  }

  /** Merges properties with this topic. */
  public mergeProperties(properties: TopicProperties) {
    Object.entries(properties).forEach(([key, value]) => {
      if (value === null) {
        delete this.properties[key];
      } else {
        this.properties[key] = value;
      }
    });
    if (this.properties.cached === false) {
      this.retainedTimestamp = undefined;
      this.retainedValue = undefined;
    }
  }

  /** Updates retained value if the incoming timestamp is newer (greater-than or equal-to). */
  public updateRetainedValue(value: unknown, timestamp: number) {
    if (this.properties.cached !== false && (this.retainedTimestamp == null || timestamp >= this.retainedTimestamp)) {
      this.retainedValue = value;
      this.retainedTimestamp = timestamp;
    }
  }

  /** Removes retained value except for "weak" default value. */
  public removeRetainedValue() {
    if (this.retainedTimestamp != 0) {
      this.retainedValue = undefined;
      this.retainedTimestamp = undefined;
    }
  }

  /** Resets retained value timestamp except for "weak" default value. */
  public resetRetainedTimestamp() {
    if (this.retainedTimestamp != null && this.retainedTimestamp > 1) {
      this.retainedTimestamp = 1;
    }
  }

  /** Determines whether topic can accept the specified value. */
  public canAccept(value: unknown) {
    switch (this.typeCode) {
      // primitives
      case DataTypeCodes.boolean:
        return typeof value === "boolean";
      case DataTypeCodes.double:
      case DataTypeCodes.float:
        return typeof value === "number";
      case DataTypeCodes.int:
        return typeof value === "number" && Number.isInteger(value);
      // JSON topics carry the serialized string (both have the same type code)
      case DataTypeCodes.string:
        return typeof value === "string";
      case DataTypeCodes.raw:
        return value instanceof ArrayBuffer || ArrayBuffer.isView(value);

      // arrays of primitives
      case DataTypeCodes["boolean[]"]:
        return Array.isArray(value) && value.every((v) => typeof v === "boolean");
      case DataTypeCodes["double[]"]:
      case DataTypeCodes["float[]"]:
        return Array.isArray(value) && value.every((v) => typeof v === "number");
      case DataTypeCodes["int[]"]:
        return Array.isArray(value) && value.every((v) => typeof v === "number" && Number.isInteger(v));
      case DataTypeCodes["string[]"]:
        return Array.isArray(value) && value.every((v) => typeof v === "string");

      default:
        return false;
    }
  }

  /** Topic type code. For internal use only. */
  public readonly typeCode: number;
}
