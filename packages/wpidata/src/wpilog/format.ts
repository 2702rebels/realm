/**
 * Constants and shared types of the WPILib Data Log (`.wpilog`) format, version 1.0.
 *
 * Specification: https://github.com/wpilibsuite/allwpilib/blob/main/datalog/doc/datalog.adoc
 *
 * @module
 */

/** File magic, the ASCII string `WPILOG` as bytes. */
export const WPILOG_MAGIC: ReadonlyArray<number> = [0x57, 0x50, 0x49, 0x4c, 0x4f, 0x47];

/** Format version written by this package: major in the high byte, minor in the low byte (1.0). */
export const WPILOG_VERSION = 0x0100;

/** Size of the fixed part of the file header in bytes (magic, version and extra header length). */
export const WPILOG_HEADER_SIZE = 12;

/** Largest payload a record can carry, in bytes (the payload size field is 32-bit). */
export const WPILOG_MAX_PAYLOAD_SIZE = 0xffffffff;

/** Largest entry ID (the entry ID field is 32-bit). ID `0` is reserved for control records. */
export const WPILOG_MAX_ENTRY_ID = 0xffffffff;

/** Type byte of a control record (the first payload byte of a record with entry ID 0). */
export const WpiLogControlType = {
  /** Start of an entry: entry ID, name, type and metadata. */
  Start: 0,
  /** Finish of an entry: entry ID. */
  Finish: 1,
  /** Replacement of the entry metadata: entry ID and metadata. */
  SetMetadata: 2,
} as const;

/**
 * Type strings with a payload encoding defined by the format specification.
 *
 * Any other type string (`json`, `msgpack`, `struct:*`, `proto:*`, `structschema`, ...) is legal
 * and is treated as opaque bytes by this package.
 */
export type WpiLogStandardType =
  | "raw"
  | "boolean"
  | "int64"
  | "float"
  | "double"
  | "string"
  | "boolean[]"
  | "int64[]"
  | "float[]"
  | "double[]"
  | "string[]";

/** Decoded file header. */
export interface WpiLogHeader {
  /** Format version, major in the high byte and minor in the low byte (`0x0100` is 1.0). */
  readonly version: number;

  /** Extra header string, arbitrary content (decoded as UTF-8, invalid sequences are replaced). */
  readonly extraHeader: string;

  /** Total size of the header in bytes, which is also the offset of the first record. */
  readonly size: number;
}

/**
 * Entry of a log, as described by its Start control record.
 *
 * An entry object represents one lifetime of an entry ID, from its Start to its Finish. A later
 * Start that reuses the ID produces a new object, so object identity distinguishes lifetimes.
 */
export interface WpiLogEntry {
  /** Entry ID, unique among open entries (an ID may be reused after Finish). */
  readonly id: number;

  /** Entry name. Names are not guaranteed to be unique. */
  readonly name: string;

  /** Type string selecting the payload encoding, see {@link WpiLogStandardType}. */
  readonly type: string;

  /**
   * Entry metadata, should be JSON but may be arbitrary text.
   *
   * The reader updates this property in place when it decodes a Set Metadata record.
   */
  readonly metadata: string;
}

/**
 * Kinds of malformed content the reader tolerates after a valid header.
 *
 * - `spareBit` — the spare bit 7 of a record header bitfield is set; the record is decoded normally.
 * - `invalidControl` — a control record payload is empty, truncated, has the wrong size,
 *   or starts entry ID 0; the record is skipped.
 * - `unknownControlType` — a control record with an unknown type byte; the record is skipped.
 * - `duplicateStart` — a Start for an entry ID that is already open; the open entry is finished
 *   implicitly (a finish event is emitted) and the new entry is started.
 * - `unknownFinish` — a Finish for an entry ID that is not open; the record is skipped.
 * - `unknownSetMetadata` — a Set Metadata for an entry ID that is not open; the record is skipped.
 * - `unknownEntry` — a data record for an entry ID that is not open; the record is skipped.
 * - `invalidUtf8` — a name, type, metadata or the extra header string is not valid UTF-8;
 *   it is decoded with replacement characters (U+FFFD) and processed normally.
 * - `payloadTooLarge` — a record declares a payload larger than the `maxPayloadSize` option allows;
 *   this is treated as corruption and decoding halts at that record (reported once).
 */
export type WpiLogDiagnosticKind =
  | "spareBit"
  | "invalidControl"
  | "unknownControlType"
  | "duplicateStart"
  | "unknownFinish"
  | "unknownSetMetadata"
  | "unknownEntry"
  | "invalidUtf8"
  | "payloadTooLarge";

/** Number of occurrences of each {@link WpiLogDiagnosticKind}. */
export type WpiLogDiagnostics = Record<WpiLogDiagnosticKind, number>;

/** Creates a zeroed {@link WpiLogDiagnostics} counter object. */
export function createWpiLogDiagnostics(): WpiLogDiagnostics {
  return {
    spareBit: 0,
    invalidControl: 0,
    unknownControlType: 0,
    duplicateStart: 0,
    unknownFinish: 0,
    unknownSetMetadata: 0,
    unknownEntry: 0,
    invalidUtf8: 0,
    payloadTooLarge: 0,
  };
}
