/**
 * Writer of WPILib Data Log (`.wpilog`) files, version 1.0.
 *
 * Records use the minimal number of bytes for the entry ID, payload size and timestamp fields, as WPILib
 * does. Output accumulates in memory until {@link WpiLogWriter.flush} hands it over, so large logs can be
 * written out in chunks while small ones are taken in one piece.
 *
 * Works in Node and browsers: no Node-specific APIs.
 *
 * @module
 */

import { WPILOG_HEADER_SIZE, WPILOG_MAGIC, WPILOG_MAX_PAYLOAD_SIZE, WPILOG_VERSION, WpiLogControlType } from "./format";

/** Options of {@link WpiLogWriter}. */
export interface WpiLogWriterOptions {
  /** Extra header string, arbitrary content (for example JSON), encoded as UTF-8. Empty by default. */
  readonly extraHeader?: string;

  /** Initial capacity of the output buffer in bytes. */
  readonly initialCapacity?: number;
}

const utf8encoder = new TextEncoder();

const TWO_POW_32 = 4294967296;
const INT64_MIN = -9223372036854775808;
const INT64_LIMIT = 9223372036854775808;

/** Number of bytes needed for an unsigned 32-bit value. */
function uintLength(value: number) {
  return value < 0x100 ? 1 : value < 0x10000 ? 2 : value < 0x1000000 ? 3 : 4;
}

/** Number of bytes needed for a non-negative safe integer timestamp. */
function timestampLength(value: number) {
  if (value < TWO_POW_32) {
    return uintLength(value);
  }

  const hi = Math.floor(value / TWO_POW_32);
  return 4 + uintLength(hi);
}

/**
 * Streaming `.wpilog` writer.
 *
 * Entry IDs are assigned like WPILib does: incrementally from 1, except that starting a name again after
 * its Finish reuses the ID that name had (which keeps IDs, and so record headers, small). Starting a name
 * that is still open is allowed (the format permits duplicate names) and gets a new ID. The payload of
 * typed appends is not checked against the entry type.
 *
 * ```ts
 * const writer = new WpiLogWriter({ extraHeader: JSON.stringify({ session: "abc" }) });
 * const id = writer.start("/drive/speed", "double");
 * writer.appendDouble(id, 1.5, 20_000);
 * const bytes = writer.flush();
 * ```
 */
export class WpiLogWriter {
  private buffer: Uint8Array<ArrayBuffer>;
  private view: DataView<ArrayBuffer>;
  private length = 0;
  private flushed = 0;
  private nextId = 1;
  private readonly open = new Set<number>();
  private readonly ids = new Map<string, number>();

  /**
   * Writes the file header.
   *
   * @param options extra header string and initial buffer capacity
   */
  constructor(options?: WpiLogWriterOptions) {
    const extra = utf8encoder.encode(options?.extraHeader ?? "");
    this.checkPayloadSize(extra.length);
    this.buffer = new Uint8Array(Math.max(options?.initialCapacity ?? 65536, WPILOG_HEADER_SIZE + extra.length));
    this.view = new DataView(this.buffer.buffer);

    this.buffer.set(WPILOG_MAGIC, 0);
    this.view.setUint16(6, WPILOG_VERSION, true);
    this.view.setUint32(8, extra.length, true);
    this.buffer.set(extra, WPILOG_HEADER_SIZE);
    this.length = WPILOG_HEADER_SIZE + extra.length;
  }

  /** Number of bytes written but not yet taken by {@link flush}. */
  get pending(): number {
    return this.length;
  }

  /** Total number of bytes written, including bytes already taken by {@link flush}. */
  get size(): number {
    return this.flushed + this.length;
  }

  /**
   * Returns the bytes written since the previous call (all bytes on the first call) and clears them.
   *
   * Concatenating the results of all calls yields the complete log.
   */
  flush(): Uint8Array<ArrayBuffer> {
    const result = this.buffer.slice(0, this.length);
    this.flushed += this.length;
    this.length = 0;
    return result;
  }

  /** Indicates whether the entry ID is started and not finished. */
  isOpen(id: number): boolean {
    return this.open.has(id);
  }

  /**
   * Starts an entry.
   *
   * @param name entry name, not empty
   * @param type type string, not empty (standard ones are listed by `WpiLogStandardType` in `./format`)
   * @param metadata entry metadata, should be JSON
   * @param timestamp timestamp in microseconds
   * @returns the entry ID
   */
  start(name: string, type: string, metadata = "", timestamp = 0): number {
    if (name.length === 0) {
      throw new Error("Entry name must not be empty");
    }

    if (type.length === 0) {
      throw new Error(`Type of entry '${name}' must not be empty`);
    }

    this.checkTimestamp(timestamp);
    const nameBytes = utf8encoder.encode(name);
    const typeBytes = utf8encoder.encode(type);
    const metadataBytes = utf8encoder.encode(metadata);
    const size = 17 + nameBytes.length + typeBytes.length + metadataBytes.length;
    this.checkPayloadSize(size);

    let id = this.ids.get(name);
    if (id === undefined || this.open.has(id)) {
      if (this.nextId > 0xffffffff) {
        throw new Error("Entry IDs are exhausted");
      }
      id = this.nextId++;
      this.ids.set(name, id);
    }

    let p = this.beginRecord(0, size, timestamp);
    this.buffer[p] = WpiLogControlType.Start;
    this.view.setUint32(p + 1, id, true);
    p = this.writeString(p + 5, nameBytes);
    p = this.writeString(p, typeBytes);
    this.writeString(p, metadataBytes);

    this.open.add(id);
    return id;
  }

  /**
   * Finishes an entry; its ID is reused only when the same name is started again.
   *
   * @param id entry ID returned by {@link start}
   * @param timestamp timestamp in microseconds
   */
  finish(id: number, timestamp = 0): void {
    this.checkEntry(id);
    this.checkTimestamp(timestamp);

    const p = this.beginRecord(0, 5, timestamp);
    this.buffer[p] = WpiLogControlType.Finish;
    this.view.setUint32(p + 1, id, true);
    this.open.delete(id);
  }

  /**
   * Replaces the metadata of an entry.
   *
   * @param id entry ID returned by {@link start}
   * @param metadata new metadata, should be JSON
   * @param timestamp timestamp in microseconds
   */
  setMetadata(id: number, metadata: string, timestamp = 0): void {
    this.checkEntry(id);
    this.checkTimestamp(timestamp);
    const metadataBytes = utf8encoder.encode(metadata);
    const size = 9 + metadataBytes.length;
    this.checkPayloadSize(size);

    const p = this.beginRecord(0, size, timestamp);
    this.buffer[p] = WpiLogControlType.SetMetadata;
    this.view.setUint32(p + 1, id, true);
    this.writeString(p + 5, metadataBytes);
  }

  /** Appends a data record with raw payload bytes (any type, e.g. `raw`, `struct:*`, `json`). */
  appendRaw(id: number, payload: Uint8Array, timestamp: number): void {
    this.checkData(id, timestamp);
    this.checkPayloadSize(payload.length);
    const p = this.beginRecord(id, payload.length, timestamp);
    this.buffer.set(payload, p);
  }

  /** Appends a `boolean` value. */
  appendBoolean(id: number, value: boolean, timestamp: number): void {
    this.checkData(id, timestamp);
    const p = this.beginRecord(id, 1, timestamp);
    this.buffer[p] = value ? 1 : 0;
  }

  /** Appends an `int64` value; a `number` must be an integer within the int64 range. */
  appendInt64(id: number, value: number | bigint, timestamp: number): void {
    this.checkData(id, timestamp);
    this.checkInt64(value);
    const p = this.beginRecord(id, 8, timestamp);
    this.writeInt64(p, value);
  }

  /** Appends a `float` value (rounded to single precision). */
  appendFloat(id: number, value: number, timestamp: number): void {
    this.checkData(id, timestamp);
    const p = this.beginRecord(id, 4, timestamp);
    this.view.setFloat32(p, value, true);
  }

  /** Appends a `double` value. */
  appendDouble(id: number, value: number, timestamp: number): void {
    this.checkData(id, timestamp);
    const p = this.beginRecord(id, 8, timestamp);
    this.view.setFloat64(p, value, true);
  }

  /** Appends a `string` value (also suitable for `json` entries). */
  appendString(id: number, value: string, timestamp: number): void {
    this.appendRaw(id, utf8encoder.encode(value), timestamp);
  }

  /** Appends a `boolean[]` value. */
  appendBooleanArray(id: number, values: ArrayLike<boolean>, timestamp: number): void {
    this.checkData(id, timestamp);
    this.checkPayloadSize(values.length);
    const p = this.beginRecord(id, values.length, timestamp);
    for (let i = 0; i < values.length; ++i) {
      this.buffer[p + i] = values[i] ? 1 : 0;
    }
  }

  /** Appends an `int64[]` value; every `number` must be an integer within the int64 range. */
  appendInt64Array(id: number, values: ReadonlyArray<number | bigint>, timestamp: number): void {
    this.checkData(id, timestamp);
    this.checkPayloadSize(values.length * 8);
    for (const value of values) {
      this.checkInt64(value);
    }

    const p = this.beginRecord(id, values.length * 8, timestamp);
    for (let i = 0; i < values.length; ++i) {
      this.writeInt64(p + i * 8, values[i]!);
    }
  }

  /** Appends a `float[]` value (elements rounded to single precision). */
  appendFloatArray(id: number, values: ArrayLike<number>, timestamp: number): void {
    this.checkData(id, timestamp);
    this.checkPayloadSize(values.length * 4);
    const p = this.beginRecord(id, values.length * 4, timestamp);
    for (let i = 0; i < values.length; ++i) {
      this.view.setFloat32(p + i * 4, values[i]!, true);
    }
  }

  /** Appends a `double[]` value. */
  appendDoubleArray(id: number, values: ArrayLike<number>, timestamp: number): void {
    this.checkData(id, timestamp);
    this.checkPayloadSize(values.length * 8);
    const p = this.beginRecord(id, values.length * 8, timestamp);
    for (let i = 0; i < values.length; ++i) {
      this.view.setFloat64(p + i * 8, values[i]!, true);
    }
  }

  /** Appends a `string[]` value. */
  appendStringArray(id: number, values: ReadonlyArray<string>, timestamp: number): void {
    this.checkData(id, timestamp);
    const encoded = new Array<Uint8Array>(values.length);
    let size = 4;
    for (let i = 0; i < values.length; ++i) {
      encoded[i] = utf8encoder.encode(values[i]!);
      size += 4 + encoded[i]!.length;
    }
    this.checkPayloadSize(size);

    let p = this.beginRecord(id, size, timestamp);
    this.view.setUint32(p, values.length, true);
    p += 4;
    for (const bytes of encoded) {
      p = this.writeString(p, bytes);
    }
  }

  /** Reserves space for one record, writes its header and returns the payload position. */
  private beginRecord(id: number, size: number, timestamp: number) {
    const idLength = uintLength(id);
    const sizeLength = uintLength(size);
    const tsLength = timestampLength(timestamp);
    this.reserve(1 + idLength + sizeLength + tsLength + size);

    const buffer = this.buffer;
    let p = this.length;
    buffer[p++] = (idLength - 1) | ((sizeLength - 1) << 2) | ((tsLength - 1) << 4);
    for (let i = 0; i < idLength; ++i) {
      buffer[p++] = (id >>> (8 * i)) & 0xff;
    }
    for (let i = 0; i < sizeLength; ++i) {
      buffer[p++] = (size >>> (8 * i)) & 0xff;
    }

    const lo = timestamp % TWO_POW_32;
    const hi = (timestamp - lo) / TWO_POW_32;
    for (let i = 0; i < tsLength; ++i) {
      buffer[p++] = i < 4 ? (lo >>> (8 * i)) & 0xff : (hi >>> (8 * (i - 4))) & 0xff;
    }

    this.length = p + size;
    return p;
  }

  /** Writes a 4-byte length followed by the bytes; returns the position after them. */
  private writeString(p: number, bytes: Uint8Array) {
    this.view.setUint32(p, bytes.length, true);
    this.buffer.set(bytes, p + 4);
    return p + 4 + bytes.length;
  }

  private writeInt64(p: number, value: number | bigint) {
    if (typeof value === "bigint") {
      this.view.setBigInt64(p, value, true);
    } else {
      const hi = Math.floor(value / TWO_POW_32);
      this.view.setUint32(p, value - hi * TWO_POW_32, true);
      this.view.setInt32(p + 4, hi, true);
    }
  }

  private reserve(count: number) {
    const required = this.length + count;
    if (required <= this.buffer.length) {
      return;
    }

    const grown = new Uint8Array(Math.max(required, this.buffer.length * 2));
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
    this.view = new DataView(grown.buffer);
  }

  private checkEntry(id: number) {
    if (!this.open.has(id)) {
      throw new Error(`Entry ${id} is not started`);
    }
  }

  private checkTimestamp(timestamp: number) {
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error(`Timestamp ${timestamp} is not a non-negative safe integer`);
    }
  }

  private checkData(id: number, timestamp: number) {
    this.checkEntry(id);
    this.checkTimestamp(timestamp);
  }

  private checkPayloadSize(size: number) {
    if (size > WPILOG_MAX_PAYLOAD_SIZE) {
      throw new Error(`Payload of ${size} bytes exceeds the maximum of ${WPILOG_MAX_PAYLOAD_SIZE} bytes`);
    }
  }

  private checkInt64(value: number | bigint) {
    if (typeof value === "bigint") {
      if (BigInt.asIntN(64, value) !== value) {
        throw new Error(`Value ${value} is outside of the int64 range`);
      }
    } else if (!Number.isInteger(value) || value < INT64_MIN || value >= INT64_LIMIT) {
      throw new Error(`Value ${value} is not an integer within the int64 range`);
    }
  }
}
