/**
 * Streaming reader of WPILib Data Log (`.wpilog`) files.
 *
 * The reader is built in layers:
 *
 * 1. {@link WpiLogRecordDecoder} parses the header and frames raw records `(entryId, timestamp, payload)`.
 *    It is fed chunks of any size and carries an incomplete trailing record over to the next chunk.
 * 2. {@link WpiLogReader} interprets control records, tracks open entries and reports start, finish,
 *    metadata and data events to a {@link WpiLogVisitor}.
 * 3. Value decoding lives in `./values` ({@link decodeValue} and friends).
 * 4. {@link readWpiLogHeader}, {@link readWpiLog} and {@link iterateWpiLog} are conveniences over a
 *    complete buffer.
 *
 * **Truncation.** Running out of input in the middle of a record is not an error. The decoder keeps the
 * incomplete bytes (`pending`) and exposes the absolute offset just past the last complete record
 * (`offset`). A log cut short by a power loss is therefore readable up to its last complete record,
 * a growing log can be fed more bytes later, and `offset` (with {@link WpiLogReader.saveState}) lets a
 * new process resume.
 *
 * **Malformed content.** A corrupt header throws. After a valid header nothing throws from the decode
 * loop: malformed records are skipped or tolerated and reported as {@link WpiLogDiagnosticKind}.
 * Records are not required to be in timestamp order, and no order is enforced.
 *
 * **Corruption.** The format has no checksums and no sync markers, so the reader cannot detect corrupt
 * bytes that still frame as records, and it cannot resynchronise after them. In particular a block of zero
 * bytes, as a power cut can leave at the end of a file, decodes as a run of 4-byte control records with
 * empty payloads; each is reported as `invalidControl` and {@link WpiLogRecordDecoder.offset} advances over
 * them. A consumer that needs the end of the last good record stops at the first diagnostic of that kind:
 *
 * ```ts
 * let end: number | undefined;
 * const reader: WpiLogReader = new WpiLogReader({
 *   onDiagnostic(kind, offset) {
 *     if (kind === "invalidControl" && end === undefined) {
 *       end = offset; // start of the first bad record
 *       reader.stop();
 *     }
 *   },
 * });
 * ```
 *
 * The other failure mode is a corrupt size field that declares a huge payload: the decoder then buffers
 * every following byte while it waits for that payload. The `maxPayloadSize` option bounds this; a record
 * declaring a larger payload is reported as `payloadTooLarge` and decoding halts there for good.
 *
 * **Payload lifetime.** Payloads are zero-copy `subarray` views. A view either aliases the chunk passed to
 * `push` or, for a record that straddles two chunks, an internal carry buffer that is reused. A payload is
 * therefore only guaranteed valid until the callback returns; copy it (`new Uint8Array(payload)`) to keep it.
 * The decoders in `./values` never alias their input.
 *
 * Works in Node and browsers: no Node-specific APIs.
 *
 * @module
 */

import {
  createWpiLogDiagnostics,
  WPILOG_HEADER_SIZE,
  WPILOG_MAGIC,
  WPILOG_MAX_PAYLOAD_SIZE,
  WpiLogControlType,
} from "./format";
import { decodeUtf8 } from "./values";

import type { WpiLogDiagnosticKind, WpiLogDiagnostics, WpiLogEntry, WpiLogHeader } from "./format";

/**
 * Callback receiving one framed record.
 *
 * @param entryId entry ID, `0` for control records
 * @param timestamp timestamp in microseconds (an 8-byte value with the top bit set is negative;
 *   values beyond ±2^53 lose precision)
 * @param payload payload view, valid only until the callback returns
 * @param offset absolute byte offset of the record start in the log
 */
export type WpiLogRecordCallback = (entryId: number, timestamp: number, payload: Uint8Array, offset: number) => void;

/**
 * Callback receiving a diagnostic about tolerated malformed content.
 *
 * @param kind kind of the problem
 * @param offset absolute byte offset of the offending record (`0` for the header)
 * @param entryId entry ID the problem concerns, `0` when there is none
 */
export type WpiLogDiagnosticCallback = (kind: WpiLogDiagnosticKind, offset: number, entryId: number) => void;

/** Position from which a {@link WpiLogRecordDecoder} continues decoding. */
export interface WpiLogRecordDecoderState {
  /** Header of the log, absent when the decoder starts at the beginning of the file. */
  readonly header?: WpiLogHeader;

  /** Absolute offset of the next record; the first byte pushed must be the byte at this offset. */
  readonly offset: number;

  /**
   * Indicates that decoding halted at `offset` on a record declaring a payload larger than allowed
   * (see {@link WpiLogRecordDecoderOptions.maxPayloadSize}); a decoder restored from it stays halted.
   */
  readonly halted?: boolean;
}

/** Options of {@link WpiLogRecordDecoder}. */
export interface WpiLogRecordDecoderOptions {
  /** Resume from a previously saved position instead of the start of the file. */
  readonly state?: WpiLogRecordDecoderState;

  /** Receives diagnostics (only `spareBit`, `payloadTooLarge` and `invalidUtf8` in the header at this layer). */
  readonly onDiagnostic?: WpiLogDiagnosticCallback;

  /**
   * Largest payload in bytes a record may declare, by default the format maximum (no limit).
   *
   * The format cannot resynchronise, so a corrupt size field makes the decoder buffer every following byte
   * while it waits for the declared payload. With a limit, a record declaring a larger payload is treated as
   * corruption: a `payloadTooLarge` diagnostic is reported once and decoding halts at that record for good
   * ({@link WpiLogRecordDecoder.halted}; `offset` stays at its start, later pushes are ignored). The extra
   * header string is subject to the same limit; a longer one makes the header invalid.
   */
  readonly maxPayloadSize?: number;
}

const CARRY_INITIAL_SIZE = 256;
const CARRY_RETAIN_SIZE = 1 << 20;

const fatalUtf8decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Decodes UTF-8, reporting invalid content through `onInvalid` and falling back to lenient decoding.
 */
function decodeUtf8Checked(bytes: Uint8Array, start: number, end: number, onInvalid: () => void) {
  let ascii = true;
  for (let i = start; i < end; ++i) {
    if (bytes[i]! >= 0x80) {
      ascii = false;
      break;
    }
  }

  if (ascii) {
    return decodeUtf8(bytes, start, end);
  }

  try {
    return fatalUtf8decoder.decode(bytes.subarray(start, end));
  } catch {
    onInvalid();
    return decodeUtf8(bytes, start, end);
  }
}

function readUint32(bytes: Uint8Array, offset: number) {
  return (bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24)) >>> 0;
}

/**
 * Parses the file header at the start of `bytes`.
 *
 * Validates as much as is available, so that a wrong magic is detected from the first byte.
 *
 * @returns the header, or `undefined` when `bytes` ends before the header does
 * @throws Error when the magic is wrong or the major version is not 1
 */
function parseHeader(
  bytes: Uint8Array,
  onInvalidUtf8?: () => void,
  maxExtraLength = WPILOG_MAX_PAYLOAD_SIZE
): WpiLogHeader | undefined {
  const available = Math.min(bytes.length, WPILOG_MAGIC.length);
  for (let i = 0; i < available; ++i) {
    if (bytes[i] !== WPILOG_MAGIC[i]) {
      throw new Error("Invalid WPILOG header: missing 'WPILOG' magic");
    }
  }

  if (bytes.length < 8) {
    return undefined;
  }

  const version = bytes[6]! | (bytes[7]! << 8);
  if (version >> 8 !== 1) {
    throw new Error(`Unsupported WPILOG version ${version >> 8}.${version & 0xff}, only version 1.x is supported`);
  }

  if (bytes.length < WPILOG_HEADER_SIZE) {
    return undefined;
  }

  const extraLength = readUint32(bytes, 8);
  if (extraLength > maxExtraLength) {
    throw new Error(`Invalid WPILOG header: extra header of ${extraLength} bytes exceeds the payload size limit`);
  }

  if (extraLength > bytes.length - WPILOG_HEADER_SIZE) {
    return undefined;
  }

  const size = WPILOG_HEADER_SIZE + extraLength;
  return {
    version,
    extraHeader: decodeUtf8Checked(bytes, WPILOG_HEADER_SIZE, size, onInvalidUtf8 ?? (() => {})),
    size,
  };
}

/**
 * Reads the file header from the start of a buffer.
 *
 * @param data bytes from the start of the log; only the header bytes are needed
 * @returns the header, or `undefined` when `data` is shorter than the header
 * @throws Error when the magic is wrong or the major version is not 1
 */
export function readWpiLogHeader(data: Uint8Array): WpiLogHeader | undefined {
  return parseHeader(data);
}

/**
 * Layer 1: streaming record framing.
 *
 * Feed bytes with {@link push} in order; each complete record is passed to the callback as soon as
 * its last byte arrives. The decoder never keeps a reference to a pushed chunk after `push` returns,
 * so the caller may reuse its read buffer. See the module documentation for payload lifetime.
 *
 * Invariant between calls: `offset + pending` is the absolute offset of the next byte to push.
 */
export class WpiLogRecordDecoder {
  private readonly onRecord: WpiLogRecordCallback;
  private readonly onDiagnostic: WpiLogDiagnosticCallback | undefined;
  private carry: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private carryLength = 0;
  private readonly maxPayloadSize: number;
  private position: number;
  private stopped = false;
  private haltedValue: boolean;
  private error: Error | undefined;
  private headerValue: WpiLogHeader | undefined;

  /**
   * @param onRecord receives every complete record, control records included
   * @param options resume state, diagnostics callback and payload size limit
   */
  constructor(onRecord: WpiLogRecordCallback, options?: WpiLogRecordDecoderOptions) {
    this.onRecord = onRecord;
    this.onDiagnostic = options?.onDiagnostic;
    this.maxPayloadSize = options?.maxPayloadSize ?? WPILOG_MAX_PAYLOAD_SIZE;
    this.headerValue = options?.state?.header;
    this.position = options?.state?.offset ?? 0;
    this.haltedValue = options?.state?.halted === true;

    if (this.headerValue === undefined && this.position !== 0) {
      throw new Error("Invalid WPILOG decoder state: a non-zero offset requires the header");
    }

    if (this.headerValue !== undefined && this.position < this.headerValue.size) {
      throw new Error("Invalid WPILOG decoder state: offset points into the header");
    }
  }

  /** Decoded file header, `undefined` until all header bytes have been pushed. */
  get header(): WpiLogHeader | undefined {
    return this.headerValue;
  }

  /**
   * Absolute byte offset just past the last complete record delivered (the resume point).
   *
   * Equals the header size once the header is decoded and `0` before that.
   * Updated when `push` returns, not while a callback runs (callbacks receive the record offset).
   */
  get offset(): number {
    return this.position;
  }

  /** Number of buffered bytes after {@link offset} that do not yet form a complete record (or header). */
  get pending(): number {
    return this.carryLength;
  }

  /**
   * Indicates that decoding halted for good at {@link offset}, on a record declaring a payload larger than
   * {@link WpiLogRecordDecoderOptions.maxPayloadSize}. Nothing is buffered then and `push` does nothing.
   */
  get halted(): boolean {
    return this.haltedValue;
  }

  /** Returns the state from which a new decoder continues at {@link offset} (a halted decoder stays halted). */
  saveState(): WpiLogRecordDecoderState {
    if (this.headerValue === undefined) {
      return { offset: 0 };
    }

    return this.haltedValue
      ? { header: this.headerValue, offset: this.position, halted: true }
      : { header: this.headerValue, offset: this.position };
  }

  /**
   * Stops the current {@link push} after the running callback returns.
   *
   * The bytes that have not been decoded yet, including pending bytes, are dropped. {@link offset} is
   * just past the last delivered record and the next `push` must start with the byte at that offset.
   */
  stop(): void {
    this.stopped = true;
  }

  /**
   * Decodes the next chunk of the log.
   *
   * An exception thrown by the callback propagates; {@link offset} is then the start of the record whose
   * callback threw and the remaining bytes are dropped, as with {@link stop}.
   *
   * @param chunk bytes following the previously pushed bytes (may be empty); ignored once {@link halted}
   * @throws Error when the header is invalid; the decoder then keeps throwing on every call
   */
  push(chunk: Uint8Array): void {
    if (this.error !== undefined) {
      throw this.error;
    }

    if (this.haltedValue) {
      return;
    }

    this.stopped = false;
    try {
      this.pushChunk(chunk);
    } catch (e) {
      this.reset();
      throw e;
    }
  }

  private pushChunk(chunk: Uint8Array) {
    const length = chunk.length;
    let pos = 0;

    if (this.headerValue === undefined) {
      pos = this.pushHeader(chunk);
      if (pos < 0) {
        return;
      }
    }

    if (this.carryLength > 0) {
      // complete records already buffered (after the header or a stopped push)
      if (!this.drainCarry()) {
        return;
      }

      // complete the record that straddles the carry and this chunk
      while (this.carryLength > 0 && pos < length) {
        const required = this.requiredLength();
        const take = Math.min(required - this.carryLength, length - pos);
        this.appendCarry(chunk, pos, pos + take);
        pos += take;

        // with the header complete this decodes the record, otherwise it is a no-op
        if (this.carryLength === required && !this.drainCarry()) {
          return;
        }
      }

      if (this.carryLength > 0) {
        return;
      }
    }

    pos = this.decode(chunk, pos, length);
    if (this.stopped || this.haltedValue) {
      this.reset();
      return;
    }

    if (pos < length) {
      this.appendCarry(chunk, pos, length);
    }
  }

  /**
   * Accumulates and parses the header.
   *
   * @returns the index in `chunk` where records start, or `-1` while the header is incomplete
   */
  private pushHeader(chunk: Uint8Array) {
    const buffered = this.carryLength > 0;
    if (buffered) this.appendCarry(chunk, 0, chunk.length);
    const bytes = buffered ? this.carry.subarray(0, this.carryLength) : chunk;
    let header: WpiLogHeader | undefined;
    let invalidUtf8 = false;
    try {
      header = parseHeader(
        bytes,
        () => {
          invalidUtf8 = true;
        },
        this.maxPayloadSize
      );
    } catch (e) {
      this.error = e as Error;
      throw e;
    }
    if (!header) {
      if (!buffered) this.appendCarry(chunk, 0, chunk.length);
      return -1;
    }

    // Only parsing failures are permanent. A visitor exception leaves the header retriable.
    if (invalidUtf8) this.onDiagnostic?.("invalidUtf8", 0, 0);
    this.headerValue = header;
    this.position = header.size;
    if (this.stopped) {
      this.reset();
      return -1;
    }
    if (buffered) this.consumeCarry(header.size);
    return buffered ? chunk.length : header.size;
  }

  /** Decodes complete records buffered in carry; returns `false` when stopped or halted. */
  private drainCarry() {
    const consumed = this.decode(this.carry, 0, this.carryLength);
    if (this.stopped || this.haltedValue) {
      this.reset();
      return false;
    }

    this.consumeCarry(consumed);
    return true;
  }

  /** Total length of the record at the start of carry, or of its header while the header is incomplete. */
  private requiredLength() {
    const carry = this.carry;
    const bits = carry[0]!;
    const idLength = (bits & 3) + 1;
    const sizeLength = ((bits >> 2) & 3) + 1;
    const headerLength = 1 + idLength + sizeLength + ((bits >> 4) & 7) + 1;
    if (this.carryLength < headerLength) {
      return headerLength;
    }

    return headerLength + readUint(carry, 1 + idLength, sizeLength);
  }

  private appendCarry(source: Uint8Array, start: number, end: number) {
    const count = end - start;
    if (count <= 0) {
      return;
    }

    const required = this.carryLength + count;
    if (required > this.carry.length) {
      // grow with the bytes actually received, never with a declared payload size
      const grown = new Uint8Array(Math.max(required, this.carry.length * 2, CARRY_INITIAL_SIZE));
      grown.set(this.carry.subarray(0, this.carryLength));
      this.carry = grown;
    }

    this.carry.set(source.subarray(start, end), this.carryLength);
    this.carryLength = required;
  }

  private consumeCarry(count: number) {
    if (count <= 0) {
      return;
    }

    if (count < this.carryLength) {
      this.carry.copyWithin(0, count, this.carryLength);
    }
    this.carryLength -= count;
    if (this.carryLength === 0 && this.carry.length > CARRY_RETAIN_SIZE) {
      this.carry = new Uint8Array(0);
    }
  }

  private reset() {
    this.carryLength = 0;
    if (this.carry.length > CARRY_RETAIN_SIZE) {
      this.carry = new Uint8Array(0);
    }
  }

  /**
   * Decodes complete records in `bytes[pos, end)` and advances {@link position}.
   *
   * @returns the index of the first byte not consumed
   */
  private decode(bytes: Uint8Array, pos: number, end: number) {
    const base = this.position - pos;
    const onRecord = this.onRecord;

    try {
      while (pos < end) {
        const bits = bytes[pos]!;
        const idLength = (bits & 3) + 1;
        const sizeLength = ((bits >> 2) & 3) + 1;
        const timestampLength = ((bits >> 4) & 7) + 1;
        let p = pos + 1;
        if (end - p < idLength + sizeLength + timestampLength) {
          break;
        }

        let entryId = bytes[p]!;
        if (idLength > 1) {
          entryId |= bytes[p + 1]! << 8;
          if (idLength > 2) {
            entryId |= bytes[p + 2]! << 16;
            if (idLength > 3) {
              entryId = (entryId | (bytes[p + 3]! << 24)) >>> 0;
            }
          }
        }
        p += idLength;

        let size = bytes[p]!;
        if (sizeLength > 1) {
          size |= bytes[p + 1]! << 8;
          if (sizeLength > 2) {
            size |= bytes[p + 2]! << 16;
            if (sizeLength > 3) {
              size = (size | (bytes[p + 3]! << 24)) >>> 0;
            }
          }
        }
        p += sizeLength;

        let timestamp: number;
        if (timestampLength <= 4) {
          timestamp = readUint(bytes, p, timestampLength);
        } else {
          const lo = readUint(bytes, p, 4);
          let hi = readUint(bytes, p + 4, timestampLength - 4);
          if (timestampLength === 8) {
            // 8-byte timestamps are signed
            hi |= 0;
          }
          timestamp = hi * 4294967296 + lo;
        }
        p += timestampLength;

        if (size > this.maxPayloadSize) {
          // corrupt size field: halt here rather than buffer everything that follows
          this.haltedValue = true;
          this.onDiagnostic?.("payloadTooLarge", base + pos, entryId);
          break;
        }

        if (size > end - p) {
          break;
        }

        if (bits & 0x80) {
          this.onDiagnostic?.("spareBit", base + pos, entryId);
        }

        onRecord(entryId, timestamp, bytes.subarray(p, p + size), base + pos);
        pos = p + size;

        if (this.stopped) {
          break;
        }
      }
    } finally {
      // also when a callback throws: pos is then the start of the record whose callback threw
      this.position = base + pos;
    }

    return pos;
  }
}

/** Reads a little endian unsigned integer of 1 to 4 bytes. */
function readUint(bytes: Uint8Array, offset: number, length: number) {
  switch (length) {
    case 1:
      return bytes[offset]!;
    case 2:
      return bytes[offset]! | (bytes[offset + 1]! << 8);
    case 3:
      return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
    default:
      return (
        (bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24)) >>> 0
      );
  }
}

/**
 * Receives the events of a {@link WpiLogReader}. All callbacks are optional.
 *
 * `offset` is the absolute byte offset of the record that caused the event. Callbacks must not
 * call `push` on the reader that invokes them.
 */
export interface WpiLogVisitor {
  /** An entry was started. The entry object stays the same until the entry is finished. */
  onStart?(entry: WpiLogEntry, timestamp: number, offset: number): void;

  /**
   * An entry was finished, by a Finish record or implicitly by a duplicate Start
   * (then `offset` and `timestamp` are those of the duplicate Start).
   */
  onFinish?(entry: WpiLogEntry, timestamp: number, offset: number): void;

  /** The metadata of an entry was replaced; `entry.metadata` already holds the new value. */
  onMetadata?(entry: WpiLogEntry, previous: string, timestamp: number, offset: number): void;

  /** A data record of an open entry; `payload` is valid only until the callback returns. */
  onData?(entry: WpiLogEntry, timestamp: number, payload: Uint8Array, offset: number): void;

  /** Malformed content was tolerated, see {@link WpiLogDiagnosticKind}. */
  onDiagnostic?(kind: WpiLogDiagnosticKind, offset: number, entryId: number): void;
}

/** Serializable (JSON-compatible) state from which a new {@link WpiLogReader} resumes decoding. */
export interface WpiLogReaderState extends WpiLogRecordDecoderState {
  /** Entries open at {@link WpiLogRecordDecoderState.offset}. */
  readonly entries: ReadonlyArray<WpiLogEntry>;
}

/** Options of {@link WpiLogReader}. */
export interface WpiLogReaderOptions {
  /**
   * Resume from a state returned by {@link WpiLogReader.saveState}; the first byte pushed must be
   * the byte at `state.offset`. Entries are restored silently (no start events).
   */
  readonly state?: WpiLogReaderState;

  /** Largest payload a record may declare, see {@link WpiLogRecordDecoderOptions.maxPayloadSize}. */
  readonly maxPayloadSize?: number;
}

type MutableEntry = { -readonly [K in keyof WpiLogEntry]: WpiLogEntry[K] };

const noop = () => {};

/** IDs below this bound are kept in an array, larger ones in a map. */
const DENSE_ID_LIMIT = 1 << 16;

/** Layer 2: table of open entries and interpretation of control records. */
class EntryTracker {
  readonly diagnostics: WpiLogDiagnostics = createWpiLogDiagnostics();
  private readonly dense: Array<WpiLogEntry | undefined> = [];
  private readonly sparse = new Map<number, WpiLogEntry>();
  private readonly onStart: NonNullable<WpiLogVisitor["onStart"]>;
  private readonly onFinish: NonNullable<WpiLogVisitor["onFinish"]>;
  private readonly onMetadata: NonNullable<WpiLogVisitor["onMetadata"]>;
  private readonly onData: NonNullable<WpiLogVisitor["onData"]>;
  private readonly onDiagnostic: WpiLogVisitor["onDiagnostic"];

  constructor(visitor: WpiLogVisitor, entries?: ReadonlyArray<WpiLogEntry>) {
    this.onStart = visitor.onStart?.bind(visitor) ?? noop;
    this.onFinish = visitor.onFinish?.bind(visitor) ?? noop;
    this.onMetadata = visitor.onMetadata?.bind(visitor) ?? noop;
    this.onData = visitor.onData?.bind(visitor) ?? noop;
    this.onDiagnostic = visitor.onDiagnostic?.bind(visitor);

    for (const entry of entries ?? []) {
      this.set(entry.id, { id: entry.id, name: entry.name, type: entry.type, metadata: entry.metadata });
    }
  }

  get(id: number): WpiLogEntry | undefined {
    return id < DENSE_ID_LIMIT ? this.dense[id] : this.sparse.get(id);
  }

  entries(): Array<WpiLogEntry> {
    const result: Array<WpiLogEntry> = [];
    for (const entry of this.dense) {
      if (entry !== undefined) {
        result.push(entry);
      }
    }
    for (const entry of this.sparse.values()) {
      result.push(entry);
    }
    return result;
  }

  readonly diagnostic: WpiLogDiagnosticCallback = (kind, offset, entryId) => {
    this.diagnostics[kind]++;
    this.onDiagnostic?.(kind, offset, entryId);
  };

  readonly record: WpiLogRecordCallback = (entryId, timestamp, payload, offset) => {
    if (entryId !== 0) {
      const entry = entryId < DENSE_ID_LIMIT ? this.dense[entryId] : this.sparse.get(entryId);
      if (entry !== undefined) {
        this.onData(entry, timestamp, payload, offset);
      } else {
        this.diagnostic("unknownEntry", offset, entryId);
      }
      return;
    }

    this.control(timestamp, payload, offset);
  };

  private set(id: number, entry: WpiLogEntry | undefined) {
    if (id < DENSE_ID_LIMIT) {
      this.dense[id] = entry;
    } else if (entry === undefined) {
      this.sparse.delete(id);
    } else {
      this.sparse.set(id, entry);
    }
  }

  /** Reads a 4-byte length-prefixed string at `p`; returns its end or `-1` when it runs past the payload. */
  private stringEnd(payload: Uint8Array, p: number) {
    if (payload.length - p < 4) {
      return -1;
    }

    const end = p + 4 + readUint32(payload, p);
    return end > payload.length ? -1 : end;
  }

  private control(timestamp: number, payload: Uint8Array, offset: number) {
    if (payload.length === 0) {
      this.diagnostic("invalidControl", offset, 0);
      return;
    }

    switch (payload[0]) {
      case WpiLogControlType.Start: {
        // same minimum size as WPILib: type, ID and three string lengths
        if (payload.length < 17) {
          this.diagnostic("invalidControl", offset, 0);
          return;
        }

        const id = readUint32(payload, 1);
        const nameEnd = this.stringEnd(payload, 5);
        const typeEnd = nameEnd < 0 ? -1 : this.stringEnd(payload, nameEnd);
        const metadataEnd = typeEnd < 0 ? -1 : this.stringEnd(payload, typeEnd);
        if (id === 0 || metadataEnd < 0) {
          this.diagnostic("invalidControl", offset, id);
          return;
        }

        const onInvalidUtf8 = () => this.diagnostic("invalidUtf8", offset, id);
        const entry: WpiLogEntry = {
          id,
          name: decodeUtf8Checked(payload, 9, nameEnd, onInvalidUtf8),
          type: decodeUtf8Checked(payload, nameEnd + 4, typeEnd, onInvalidUtf8),
          metadata: decodeUtf8Checked(payload, typeEnd + 4, metadataEnd, onInvalidUtf8),
        };

        const existing = this.get(id);
        try {
          if (existing !== undefined) {
            this.diagnostic("duplicateStart", offset, id);
            this.set(id, undefined);
            this.onFinish(existing, timestamp, offset);
          }
          this.set(id, entry);
          this.onStart(entry, timestamp, offset);
        } catch (error) {
          // The decoder leaves its offset before this control record on failure.
          this.set(id, existing);
          throw error;
        }
        return;
      }

      case WpiLogControlType.Finish: {
        // exactly type and ID, as WPILib requires
        if (payload.length !== 5) {
          this.diagnostic("invalidControl", offset, 0);
          return;
        }

        const id = readUint32(payload, 1);
        const entry = this.get(id);
        if (entry === undefined) {
          this.diagnostic("unknownFinish", offset, id);
          return;
        }

        this.set(id, undefined);
        try {
          this.onFinish(entry, timestamp, offset);
        } catch (error) {
          this.set(id, entry);
          throw error;
        }
        return;
      }

      case WpiLogControlType.SetMetadata: {
        if (payload.length < 9) {
          this.diagnostic("invalidControl", offset, 0);
          return;
        }

        const id = readUint32(payload, 1);
        const metadataEnd = this.stringEnd(payload, 5);
        if (metadataEnd < 0) {
          this.diagnostic("invalidControl", offset, id);
          return;
        }

        const entry = this.get(id) as MutableEntry | undefined;
        if (entry === undefined) {
          this.diagnostic("unknownSetMetadata", offset, id);
          return;
        }

        const previous = entry.metadata;
        entry.metadata = decodeUtf8Checked(payload, 9, metadataEnd, () => this.diagnostic("invalidUtf8", offset, id));
        try {
          this.onMetadata(entry, previous, timestamp, offset);
        } catch (error) {
          entry.metadata = previous;
          throw error;
        }
        return;
      }

      default:
        this.diagnostic("unknownControlType", offset, 0);
    }
  }
}

/**
 * Layer 2: streaming log reader with entry tracking.
 *
 * Feed bytes with {@link push} in order. Control records maintain the table of open entries; data records
 * of open entries are passed to {@link WpiLogVisitor.onData}. If a callback throws, the entry table and offset
 * remain at the start of that record. Retrying may invoke callbacks for that record again.
 * Entry IDs may be reused after a Finish, and
 * an entry name may appear again under a new ID; each Start produces a new {@link WpiLogEntry} object.
 */
export class WpiLogReader {
  private readonly tracker: EntryTracker;
  private readonly decoder: WpiLogRecordDecoder;

  /**
   * @param visitor receives the events
   * @param options resume state and payload size limit
   */
  constructor(visitor: WpiLogVisitor, options?: WpiLogReaderOptions) {
    this.tracker = new EntryTracker(visitor, options?.state?.entries);
    this.decoder = new WpiLogRecordDecoder(this.tracker.record, {
      state: options?.state,
      onDiagnostic: this.tracker.diagnostic,
      maxPayloadSize: options?.maxPayloadSize,
    });
  }

  /** Decoded file header, `undefined` until all header bytes have been pushed. */
  get header(): WpiLogHeader | undefined {
    return this.decoder.header;
  }

  /** Absolute byte offset just past the last complete record (the resume point), see {@link WpiLogRecordDecoder.offset}. */
  get offset(): number {
    return this.decoder.offset;
  }

  /** Number of buffered bytes after {@link offset} that do not yet form a complete record. */
  get pending(): number {
    return this.decoder.pending;
  }

  /** Indicates that decoding halted for good on an oversized payload, see {@link WpiLogRecordDecoder.halted}. */
  get halted(): boolean {
    return this.decoder.halted;
  }

  /** Counts of tolerated malformed content since construction. */
  get diagnostics(): Readonly<WpiLogDiagnostics> {
    return this.tracker.diagnostics;
  }

  /** Returns the open entry with the given ID. */
  getEntry(id: number): WpiLogEntry | undefined {
    return this.tracker.get(id);
  }

  /** Returns the currently open entries, ordered by ID. */
  getEntries(): Array<WpiLogEntry> {
    return this.tracker.entries().sort((a, b) => a.id - b.id);
  }

  /**
   * Returns the state from which a new reader resumes at {@link offset}.
   *
   * Call between pushes, not from a callback. The result is a snapshot that can be serialized as JSON.
   */
  saveState(): WpiLogReaderState {
    const entries = this.getEntries().map((e) => ({ id: e.id, name: e.name, type: e.type, metadata: e.metadata }));
    return { ...this.decoder.saveState(), entries };
  }

  /** Stops the current {@link push} after the running callback returns, see {@link WpiLogRecordDecoder.stop}. */
  stop(): void {
    this.decoder.stop();
  }

  /**
   * Decodes the next chunk of the log.
   *
   * @param chunk bytes following the previously pushed bytes (may be empty)
   * @throws Error when the header is invalid
   */
  push(chunk: Uint8Array): void {
    this.decoder.push(chunk);
  }
}

/** Options of {@link readWpiLog}. */
export interface ReadWpiLogOptions {
  /** Stop after this many records (control and data records, including skipped ones). */
  readonly maxRecords?: number;

  /** Largest payload a record may declare, see {@link WpiLogRecordDecoderOptions.maxPayloadSize}. */
  readonly maxPayloadSize?: number;
}

/** Summary returned by {@link readWpiLog}. */
export interface ReadWpiLogResult {
  /** Decoded header, `undefined` when the input is shorter than the header. */
  readonly header: WpiLogHeader | undefined;

  /** Byte offset just past the last decoded record. */
  readonly offset: number;

  /**
   * Bytes after {@link offset} that were not decoded: the incomplete tail of a truncated log,
   * or the rest of the input when `maxRecords` was reached. `0` when the input ends on a record boundary.
   */
  readonly pending: number;

  /** Number of records decoded (control and data records, including skipped ones). */
  readonly records: number;

  /** Indicates that decoding stopped because `maxRecords` was reached. */
  readonly stopped: boolean;

  /**
   * Indicates that decoding halted at {@link offset} on a record declaring a payload larger than
   * `maxPayloadSize` (corruption); {@link pending} then counts the bytes from that record on.
   */
  readonly halted: boolean;

  /** Counts of tolerated malformed content. */
  readonly diagnostics: WpiLogDiagnostics;

  /** Entries open at {@link offset}, ordered by ID. */
  readonly entries: Array<WpiLogEntry>;
}

/**
 * Reads a log from a complete buffer (or a prefix of one) in a single pass.
 *
 * Payload views passed to the visitor alias `data` (a single buffer needs no carry), so they stay
 * valid as long as `data` is not modified.
 *
 * Use `maxRecords` to read just the header and the first records, e.g. to identify a log from its
 * first block.
 *
 * @throws Error when the header is invalid
 */
export function readWpiLog(data: Uint8Array, visitor: WpiLogVisitor, options?: ReadWpiLogOptions): ReadWpiLogResult {
  const tracker = new EntryTracker(visitor);
  const maxRecords = options?.maxRecords ?? Infinity;
  let records = 0;
  let stopped = false;

  const decoder = new WpiLogRecordDecoder(
    maxRecords === Infinity
      ? (entryId, timestamp, payload, offset) => {
          records++;
          tracker.record(entryId, timestamp, payload, offset);
        }
      : (entryId, timestamp, payload, offset) => {
          tracker.record(entryId, timestamp, payload, offset);
          if (++records >= maxRecords) {
            stopped = true;
            decoder.stop();
          }
        },
    { onDiagnostic: tracker.diagnostic, maxPayloadSize: options?.maxPayloadSize }
  );

  if (maxRecords > 0) {
    decoder.push(data);
  } else {
    stopped = true;
    // header only
    decoder.push(data.subarray(0, Math.min(data.length, headerLength(data))));
  }

  return {
    header: decoder.header,
    offset: decoder.offset,
    pending: data.length - decoder.offset,
    records,
    stopped,
    halted: decoder.halted,
    diagnostics: tracker.diagnostics,
    entries: tracker.entries().sort((a, b) => a.id - b.id),
  };
}

/** Returns the header length declared by `data`, or its length when the header is incomplete. */
function headerLength(data: Uint8Array) {
  return data.length < WPILOG_HEADER_SIZE ? data.length : WPILOG_HEADER_SIZE + readUint32(data, 8);
}

/** Event produced by {@link iterateWpiLog}. */
export type WpiLogEvent =
  | { readonly kind: "start"; readonly entry: WpiLogEntry; readonly timestamp: number; readonly offset: number }
  | { readonly kind: "finish"; readonly entry: WpiLogEntry; readonly timestamp: number; readonly offset: number }
  | {
      readonly kind: "metadata";
      readonly entry: WpiLogEntry;
      readonly metadata: string;
      readonly previous: string;
      readonly timestamp: number;
      readonly offset: number;
    }
  | {
      readonly kind: "data";
      readonly entry: WpiLogEntry;
      readonly timestamp: number;
      readonly payload: Uint8Array;
      readonly offset: number;
    };

/** Options of {@link iterateWpiLog}. */
export interface IterateWpiLogOptions {
  /** Receives diagnostics about tolerated malformed content. */
  readonly onDiagnostic?: WpiLogDiagnosticCallback;

  /** Largest payload a record may declare, see {@link WpiLogRecordDecoderOptions.maxPayloadSize}. */
  readonly maxPayloadSize?: number;
}

const ITERATE_BATCH_SIZE = 1024;

/**
 * Lazily iterates the events of a log in a complete buffer (or a prefix of one).
 *
 * Convenience over {@link WpiLogReader}, allocating one object per event; prefer the visitor API on
 * hot paths. Events share an entry snapshot until its metadata changes. Payloads alias `data`.
 * A truncated tail, and the rest of the log after a halt on an oversized
 * payload, are silently ignored; use {@link readWpiLog} to learn about them.
 *
 * @throws Error when the header is invalid
 */
export function* iterateWpiLog(data: Uint8Array, options?: IterateWpiLogOptions): Generator<WpiLogEvent, void> {
  let batch: Array<WpiLogEvent> = [];
  // The visitor updates metadata in place, possibly before this batch is yielded.
  const snapshots = new Map<number, WpiLogEntry>();
  const reader: WpiLogReader = new WpiLogReader(
    {
      onStart(current, timestamp, offset) {
        const entry = { ...current };
        snapshots.set(entry.id, entry);
        batch.push({ kind: "start", entry, timestamp, offset });
        if (batch.length >= ITERATE_BATCH_SIZE) reader.stop();
      },
      onFinish(current, timestamp, offset) {
        const entry = snapshots.get(current.id)!;
        snapshots.delete(current.id);
        batch.push({ kind: "finish", entry, timestamp, offset });
        if (batch.length >= ITERATE_BATCH_SIZE) reader.stop();
      },
      onMetadata(current, previous, timestamp, offset) {
        const entry = { ...current };
        snapshots.set(entry.id, entry);
        batch.push({ kind: "metadata", entry, metadata: entry.metadata, previous, timestamp, offset });
        if (batch.length >= ITERATE_BATCH_SIZE) reader.stop();
      },
      onData(current, timestamp, payload, offset) {
        const entry = snapshots.get(current.id)!;
        batch.push({ kind: "data", entry, timestamp, payload, offset });
        if (batch.length >= ITERATE_BATCH_SIZE) reader.stop();
      },
      onDiagnostic: options?.onDiagnostic,
    },
    { maxPayloadSize: options?.maxPayloadSize }
  );

  for (;;) {
    const start = reader.offset;
    reader.push(data.subarray(start));
    // every pushed byte is either decoded, dropped by stop, or an incomplete tail
    const more =
      !reader.halted && reader.pending === 0 && reader.offset < data.length && batch.length >= ITERATE_BATCH_SIZE;
    const events = batch;
    batch = [];
    yield* events;
    if (!more) {
      return;
    }
  }
}
