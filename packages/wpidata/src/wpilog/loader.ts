/**
 * Loading of WPILib Data Log (`.wpilog`) files into a {@link DataSink}.
 *
 * {@link WpiLogLoader} streams a log through a {@link WpiLogReader} and turns its entries into sink channels,
 * so that a recorded log yields the same {@link DataChannel} records as a live NetworkTables connection.
 * {@link loadWpiLog} is a convenience over a complete buffer.
 *
 * **Channels.** Every entry is added under the `source` option (`"wpilog"` by default) with the entry name as
 * the channel name, unless `mapName` renames or skips it. Names are commonly started more than once in one log
 * (a NetworkTables topic that is unpublished and published again gets a Finish and a new Start):
 *
 * - A Start for a channel the loader has already added with the same type keeps the channel and its records
 *   and only refreshes its metadata ({@link DataSink.add} would replace the channel and drop its records).
 * - A Start with a different type replaces the channel and drops its records: the last declared type wins.
 *   Data of entries still open with the previous type is skipped from then on.
 * - Two open entries with the same channel name (or names that `mapName` maps to one) both feed the channel.
 * - A Finish keeps the channel and its history.
 *
 * **Metadata.** Start metadata is passed to {@link DataSink.add}, which keeps a JSON object as an object and any
 * other text as a string; empty metadata is passed as `undefined`, like a NetworkTables topic without extra
 * properties. A Set Metadata record (or a Start that keeps a channel) replaces `metadata` of the channel in the
 * same way where {@link DataSink.get} reaches it; for a composite channel's `.type` entry the composite channel
 * is updated. Metadata of sub-channels of composite channels and of schema entries cannot be reached through
 * the sink and is not updated.
 *
 * **Values.** Standard types (`boolean`, `int64`, `float`, `double`, `string`, their arrays, and the `int` /
 * `int[]` aliases) are decoded with `./values` and enqueued as JavaScript values. `json` is decoded as UTF-8
 * text and enqueued as a string for the JSON transformer, as NetworkTables delivers it (so an empty payload
 * becomes `{}` as it does there, rather than a parse error). `msgpack`, `struct:*`, `proto:*` and the schema
 * entries (`structschema`, `proto:FileDescriptorProto`) are enqueued as bytes for the sink transformers. Any
 * other type (`raw`, unknown types) is enqueued as bytes and ends up in a binary channel. Nothing the sink
 * retains aliases the reader's buffers or the caller's chunks: bytes are copied unless the transformer fully
 * decodes them during {@link DataSink.enqueue} (`struct:*` and `proto:*` data; the sink copies values it parks
 * in a dead-letter queue).
 *
 * **Errors.** A payload that does not fit its type is counted as a value error and skipped; a value the sink
 * rejects ({@link DataSink.enqueue} returns `false`) is counted as an enqueue rejection. Transformer failures
 * are reported by the sink through its `logger` option. After a valid header nothing throws for bad content;
 * an invalid header throws, and exceptions thrown by `mapName` or sink callbacks propagate.
 *
 * **Timestamps** are passed to the sink unchanged. Records in real logs are not in timestamp order; the sink
 * inserts each record in order within its channel. Two consequences of the sink semantics apply to log data:
 * a second record with the same timestamp on the same channel replaces the first, and the timestamps `0` and
 * `1` are the sink's special "default" and "set while disconnected" slots (always ordered first and never
 * pruned by retention).
 *
 * @module
 */

import { WpiLogReader } from "./reader";
import { decodeString, getValueDecoder } from "./values";

import type { DataChannel } from "../abstractions";
import type { DataSink } from "../sink";
import type { WpiLogDiagnostics, WpiLogEntry, WpiLogHeader } from "./format";
import type { WpiLogReaderState } from "./reader";

/** Options of {@link WpiLogLoader} and {@link loadWpiLog}. */
export interface WpiLogLoaderOptions {
  /** Source under which channels are added to the sink, `"wpilog"` by default. */
  readonly source?: string;

  /**
   * Returns the channel name for an entry, or `undefined` to skip the entry: its data records are then not
   * decoded at all, which is how a subset of a large log is loaded. Called once per Start. Saved states
   * preserve this decision even if metadata changes. By default the entry name is used verbatim.
   *
   * ```ts
   * // views bound to NetworkTables topic names work on a log written by the NetworkTables capture
   * const mapName = (entry: WpiLogEntry) => (entry.name.startsWith("NT:") ? entry.name.slice(3) : entry.name);
   * ```
   */
  readonly mapName?: (entry: WpiLogEntry) => string | undefined;

  /** Largest payload a record may declare, see `WpiLogRecordDecoderOptions.maxPayloadSize` in `./reader`. */
  readonly maxPayloadSize?: number;

  /**
   * Resume from a state returned by {@link WpiLogLoader.saveState}; the first byte pushed must be the byte at
   * `state.reader.offset`. Use the same `source` and `mapName` as the loader that saved it.
   *
   * The loader does not add the channels listed in the state again: the sink must already hold what the
   * earlier loader put into it up to that offset, at least the channels with their types and the struct and
   * protobuf schemas (the same sink object, or a sink loaded from the same log up to the offset). With an
   * empty sink, load the log from the start instead.
   */
  readonly state?: WpiLogLoaderState;
}

/** Counters of a {@link WpiLogLoader}, since its construction. */
export interface WpiLogLoaderStatistics {
  /** Starts of entries that `mapName` mapped to a channel (a name started again counts again). */
  entriesAdded: number;

  /** Starts of entries that `mapName` skipped. */
  entriesSkipped: number;

  /** Calls to {@link DataSink.add}: new channels and channels replaced by a Start with another type. */
  channelsAdded: number;

  /** Data records the sink accepted, including those awaiting schemas. See `unresolvedRecords`. */
  recordsEnqueued: number;

  /** Data records not decoded: of entries skipped by `mapName`, or superseded by a Start with another type. */
  recordsSkipped: number;

  /** Data records whose payload does not fit the entry type. */
  valueErrors: number;

  /** Data records the sink rejected ({@link DataSink.enqueue} returned `false`). */
  enqueueRejections: number;
}

/** Serializable (JSON-compatible) state from which a new {@link WpiLogLoader} resumes loading. */
export interface WpiLogLoaderState {
  /** State of the underlying reader, including the offset and the open entries. */
  readonly reader: WpiLogReaderState;

  /** Channels added by the loader so far, by channel name, with their current type. */
  readonly channels: ReadonlyArray<{ readonly name: string; readonly type: string }>;

  /** Mapped names of active entries. Skipped entries are omitted. Absent in older snapshots. */
  readonly bindings?: ReadonlyArray<{ readonly id: number; readonly name: string }>;
}

/** Summary returned by {@link loadWpiLog}. */
export interface LoadWpiLogResult {
  /** Decoded header, `undefined` when the input is shorter than the header. */
  readonly header: WpiLogHeader | undefined;

  /** Byte offset just past the last decoded record. */
  readonly offset: number;

  /**
   * Bytes after {@link offset} that were not decoded: the incomplete tail of a truncated log, or the rest of
   * the input after a halt. `0` when the input ends on a record boundary.
   */
  readonly pending: number;

  /** Indicates that loading halted at {@link offset} on a record declaring an oversized payload. */
  readonly halted: boolean;

  /** Counts of tolerated malformed content. */
  readonly diagnostics: WpiLogDiagnostics;

  /** Loader counters. */
  readonly statistics: WpiLogLoaderStatistics;

  /** Records still queued in the sink for this source, including records from previous loads. */
  readonly unresolvedRecords: number;
}

/** Binding of an open entry to its channel. */
interface EntryBinding {
  readonly name: string;
  /** Converts a payload view into the value to enqueue. */
  readonly convert: (payload: Uint8Array) => unknown;
}

const identity = (payload: Uint8Array) => payload;
// Buffer.slice() would retain a view into the caller's reusable Node buffer.
const copy = (payload: Uint8Array) => new Uint8Array(payload);

/**
 * Returns the conversion of the payloads of an entry before they are enqueued.
 *
 * The sink transformers for `struct:*` and `proto:*` data decode the bytes completely during `enqueue`
 * (protobuf decodes a copy, the dead-letter queue stores a copy), so their payload views are passed as they
 * are. Everything else the sink may keep: `msgpack` decodes `bin` values as views of its input, the protobuf
 * schema decoder may keep views, and binary channels store the bytes. Names a transformer would not claim as
 * data channels (schema markers, composite `.type` entries) are copied as well.
 */
function getConverter(name: string, type: string): (payload: Uint8Array) => unknown {
  switch (type) {
    case "json":
      return decodeString;
    case "boolean":
    case "int64":
    case "int":
    case "float":
    case "double":
    case "string":
    case "boolean[]":
    case "int64[]":
    case "int[]":
    case "float[]":
    case "double[]":
    case "string[]":
      return getValueDecoder(type);
  }

  const decoded = type.startsWith("struct:") || (type.startsWith("proto:") && type !== "proto:FileDescriptorProto");
  return decoded && !name.includes("/.schema/") && !name.endsWith("/.type") ? identity : copy;
}

/** Converts metadata text the way {@link DataSink.add} does; empty metadata is `undefined`. */
function parseMetadata(metadata: string): Record<string, unknown> | string | undefined {
  if (metadata.length === 0) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(metadata);
    if (parsed != null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // not a JSON
  }

  return metadata;
}

const defaultMapName = (entry: WpiLogEntry) => entry.name;

/**
 * Streaming loader of a `.wpilog` log into a {@link DataSink}, see the module documentation.
 *
 * Feed bytes with {@link push} in order, in chunks of any size; the chunk buffer may be reused after `push`
 * returns. A growing log is followed by pushing the bytes appended since the previous call, and
 * {@link saveState} lets a new loader continue where this one stopped.
 */
export class WpiLogLoader {
  private readonly sink: DataSink;
  private readonly source: string;
  private readonly mapName: (entry: WpiLogEntry) => string | undefined;
  private readonly reader: WpiLogReader;
  private readonly channels = new Map<string, string>();
  private readonly bindings = new Map<number, EntryBinding>();
  private readonly stats: WpiLogLoaderStatistics = {
    entriesAdded: 0,
    entriesSkipped: 0,
    channelsAdded: 0,
    recordsEnqueued: 0,
    recordsSkipped: 0,
    valueErrors: 0,
    enqueueRejections: 0,
  };

  /**
   * @param sink sink receiving the channels and records
   * @param options source, name mapping, payload size limit and resume state
   */
  constructor(sink: DataSink, options?: WpiLogLoaderOptions) {
    this.sink = sink;
    this.source = options?.source ?? "wpilog";
    this.mapName = options?.mapName ?? defaultMapName;

    for (const { name, type } of options?.state?.channels ?? []) {
      this.channels.set(name, type);
    }

    this.reader = new WpiLogReader(
      {
        onStart: (entry) => this.start(entry),
        onFinish: (entry) => this.bindings.delete(entry.id),
        onMetadata: (entry) => this.metadata(entry),
        onData: (entry, timestamp, payload) => this.data(entry, timestamp, payload),
      },
      { state: options?.state?.reader, maxPayloadSize: options?.maxPayloadSize }
    );

    // bind the restored open entries to their channels without touching the sink
    const saved = options?.state?.bindings;
    const names = saved && new Map(saved.map(({ id, name }) => [id, name]));
    for (const entry of this.reader.getEntries()) {
      const name = names ? names.get(entry.id) : this.mapName(entry);
      if (name !== undefined && this.channels.get(name) === entry.type) {
        this.bindings.set(entry.id, { name, convert: getConverter(name, entry.type) });
      }
    }
  }

  /** Decoded file header, `undefined` until all header bytes have been pushed. */
  get header(): WpiLogHeader | undefined {
    return this.reader.header;
  }

  /** Absolute byte offset just past the last complete record (the resume point). */
  get offset(): number {
    return this.reader.offset;
  }

  /** Number of buffered bytes after {@link offset} that do not yet form a complete record. */
  get pending(): number {
    return this.reader.pending;
  }

  /** Indicates that loading halted for good on a record declaring an oversized payload (`maxPayloadSize`). */
  get halted(): boolean {
    return this.reader.halted;
  }

  /** Counts of tolerated malformed content since construction. */
  get diagnostics(): Readonly<WpiLogDiagnostics> {
    return this.reader.diagnostics;
  }

  /** Loader counters since construction. */
  get statistics(): Readonly<WpiLogLoaderStatistics> {
    return this.stats;
  }

  /** Current count for this source in the sink. Scans the channel list on demand. */
  get unresolvedRecords(): number {
    return this.sink.getUnresolvedRecordCount(this.source);
  }

  /**
   * Returns the state from which a new loader resumes at {@link offset}, see {@link WpiLogLoaderOptions.state}.
   *
   * Call between pushes. The result is a snapshot that can be serialized as JSON.
   */
  saveState(): WpiLogLoaderState {
    return {
      reader: this.reader.saveState(),
      channels: Array.from(this.channels, ([name, type]) => ({ name, type })),
      bindings: Array.from(this.bindings, ([id, { name }]) => ({ id, name })),
    };
  }

  /**
   * Loads the next chunk of the log.
   *
   * @param chunk bytes following the previously pushed bytes (may be empty)
   * @throws Error when the header is invalid
   */
  push(chunk: Uint8Array): void {
    this.reader.push(chunk);
  }

  private start(entry: WpiLogEntry) {
    const name = this.mapName(entry);
    if (name === undefined) {
      this.stats.entriesSkipped++;
      return;
    }

    const previousType = this.channels.get(name);
    if (previousType === entry.type) {
      this.updateMetadata(name, entry.metadata);
    } else {
      // pass the text, not a parsed object: the sink treats an object as NetworkTables topic properties
      // and strips the `persistent`, `retained` and `cached` keys from it
      this.sink.add(this.source, name, entry.type, entry.metadata.length > 0 ? entry.metadata : undefined);
      this.stats.channelsAdded++;
      if (previousType !== undefined) {
        // Superseded entries stay skipped even when the original type returns later.
        for (const [id, binding] of this.bindings) {
          if (binding.name === name) this.bindings.delete(id);
        }
      }
      this.channels.set(name, entry.type);
    }

    this.bindings.set(entry.id, { name, convert: getConverter(name, entry.type) });
    this.stats.entriesAdded++;
  }

  private metadata(entry: WpiLogEntry) {
    const binding = this.bindings.get(entry.id);
    if (binding !== undefined) {
      this.updateMetadata(binding.name, entry.metadata);
    }
  }

  private updateMetadata(name: string, metadata: string) {
    const channel: DataChannel | undefined =
      this.sink.get(this.source, name) ??
      (name.endsWith("/.type") ? this.sink.get(this.source, name.slice(0, -6)) : undefined);
    if (channel !== undefined) {
      channel.metadata = parseMetadata(metadata);
    }
  }

  private data(entry: WpiLogEntry, timestamp: number, payload: Uint8Array) {
    const binding = this.bindings.get(entry.id);
    if (binding === undefined) {
      this.stats.recordsSkipped++;
      return;
    }

    let value: unknown;
    try {
      value = binding.convert(payload);
    } catch {
      this.stats.valueErrors++;
      return;
    }

    if (this.sink.enqueue(this.source, binding.name, timestamp, value)) {
      this.stats.recordsEnqueued++;
    } else {
      this.stats.enqueueRejections++;
    }
  }
}

/**
 * Loads a log from a complete buffer (or a prefix of one) into a sink in a single pass.
 *
 * @param data the log bytes
 * @param sink sink receiving the channels and records
 * @param options source, name mapping and payload size limit
 * @throws Error when the header is invalid
 */
export function loadWpiLog(
  data: Uint8Array,
  sink: DataSink,
  options?: Omit<WpiLogLoaderOptions, "state">
): LoadWpiLogResult {
  const loader = new WpiLogLoader(sink, options);
  loader.push(data);
  return {
    header: loader.header,
    offset: loader.offset,
    pending: data.length - loader.offset,
    halted: loader.halted,
    diagnostics: { ...loader.diagnostics },
    statistics: { ...loader.statistics },
    unresolvedRecords: loader.unresolvedRecords,
  };
}
