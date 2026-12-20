import { JsonDataTransformer } from "./formats/json";
import { MsgpackDataTransformer } from "./formats/msgpack";
import { ProtobufDataTransformer } from "./formats/protobuf";
import { StructDataTransformer } from "./formats/struct";
import {
  addTimestampedRecord,
  getTimestampedRecord,
  pruneTimestampedRecords,
  setValueByPath,
  toUint8Array,
} from "./utils";

import type {
  CompositeDataChannel,
  DataChannel,
  DataChannelPublisherOptions,
  DataChannelRecord,
  DataTransformer,
  DataTypeImpl,
  StructuredDataOptions,
} from "./abstractions";

/** Converts raw data type name to {@link DataType}. */
function getDataType(v: string) {
  switch (v.toLocaleLowerCase()) {
    case "boolean":
      return "boolean";
    case "string":
      return "string";
    case "double":
    case "int":
    case "int64":
    case "float":
      return "number";
    case "boolean[]":
      return "booleanArray";
    case "string[]":
      return "stringArray";
    case "double[]":
    case "int[]":
    case "int64[]":
    case "float[]":
      return "numberArray";
    case "json":
    case "msgpack":
      return "json";
    default:
      // case "raw":
      // case "rpc":
      return "binary";
  }
}

/** Gets the raw data type of the value to publish. */
function getRawType(v: unknown): string | undefined {
  if (Array.isArray(v)) {
    if (v.length > 0) {
      const itemType = getRawType(v[0]);
      return itemType ? `${itemType}[]` : undefined;
    }
  } else {
    switch (typeof v) {
      case "boolean":
        return "boolean";
      case "string":
        return "string";
      case "number":
        return "double"; // we can't distinguish between int, float and double
      case "object":
        return "json";
    }
  }
}

type Path = Array<string>;
type CompositeRecord = DataChannelRecord<Record<string, unknown>>;

// Only paths explicitly written at a timestamp stop a historical update. Equal values
// can be separate writes. Tracking by record lets retention discard the paths with it.
const writtenPaths = new WeakMap<CompositeRecord, Array<Path>>();

function overlaps(a: Path, b: Path) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function enqueueDataWithPath(
  channel: CompositeDataChannel,
  timestamp: number,
  data: unknown,
  path: Path,
  changes: Array<Path> = [path]
) {
  const records = (channel.records ??= []);
  const [previous, previousIndex] = getTimestampedRecord(records, timestamp);
  let index = previousIndex;
  if (previous?.timestamp !== timestamp) {
    index = addTimestampedRecord(records, timestamp, {});
    if (index > 0) records[index]!.value = structuredClone(records[index - 1]!.value);
  }

  const record = records[index]!;
  setValueByPath(record.value, path, data);
  const paths = writtenPaths.get(record);
  if (paths) {
    for (const change of changes) {
      if (!paths.some((p) => arraysEquals(p, change))) paths.push(change);
    }
  } else {
    writtenPaths.set(record, changes);
  }

  for (let i = index + 1; i < records.length; i++) {
    const next = records[i]!;
    // A newer explicit write to the same field, its parent or a child takes precedence.
    if (writtenPaths.get(next)?.some((p) => overlaps(p, path))) break;
    setValueByPath(next.value, path, structuredClone(data));
  }
}

/** Enqueues data into the channel. */
function enqueueData(channel: DataChannel, timestamp: number, data: unknown, dlq: boolean) {
  if (dlq) {
    channel.dlq ??= [];
    // store a copy: the caller may reuse the underlying buffer (e.g. WPILOG reader chunks)
    addTimestampedRecord<Uint8Array>(channel.dlq, timestamp, new Uint8Array(toUint8Array(data)));
  } else {
    if (channel.composite != null) {
      const path = channel.composite.channels.get(channel.id);
      if (path == null) {
        throw new Error(`Invariant violation: ${channel.id} must be a sub-channel of ${channel.composite.id}`);
      }

      enqueueDataWithPath(channel.composite, timestamp, data, path);
    } else {
      channel.records ??= [];
      addTimestampedRecord(channel.records, timestamp, data as DataTypeImpl);
    }
  }
}

/** Path relative to the root composite. */
function subchannelPath(channel: DataChannel, composite: CompositeDataChannel) {
  // compute path to store channel data within the composite channel record
  // for example,
  // channel.id = `nt:/SmartDashboard/PowerDistribution[0]/Chan0`
  // composite.id = `nt:/SmartDashboard/PowerDistribution[0]`
  // path = [`Chan0`]
  // -or-
  // channel.id = `nt:/SmartDashboard/Module 0/RootSpeed/x`
  // composite.id = `nt:/SmartDashboard/Module 0`
  // path = [`RootSpeed`, `x`]
  return channel.id
    .substring(composite.id.length + 1)
    .split(/\//)
    .map((_) => _.trim())
    .filter((_) => _.length > 0);
}

function convertToSubchannel(channel: DataChannel, composite: CompositeDataChannel) {
  const path = subchannelPath(channel, composite);
  channel.composite = composite;
  composite.channels.set(channel.id, path);
  return path;
}

/** Compares two arrays for value equality. */
function arraysEquals<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (a.length !== b.length) return false;

  for (let i = 0; i < a.length; ++i) {
    if (a[i] !== b[i]) return false;
  }

  return true;
}

/** Returns transformer name for log messages. */
function getTransformerName(transformer: DataTransformer | undefined) {
  return transformer?.constructor?.name ?? "unknown";
}

/** Default console logger for error messages. */
function logError(message: string, error: unknown) {
  console.error(`💣 [DataSink] ${message}`, error);
}

export type NativeChannelPublisher = (topic: string, type: string, value: unknown) => void;

export type DataRetentionPolicy = {
  /** Maximum number of records to retain */
  maxSize?: number;

  /** Time window in seconds to retain */
  maxTimeSeconds?: number;
};

/** Default {@link DataTransformer} used by {@link DataSink} that can be reused across instances. */
const DefaultDataSinkTransformers = [new JsonDataTransformer(), new MsgpackDataTransformer()];

/** A data sink in the data pipeline with support for protocol transformers, data retention, etc. */
export class DataSink {
  private readonly channels: Map<string, DataChannel>;
  private readonly composites: Map<string, CompositeDataChannel>;
  private readonly schemas: Map<string, readonly [transformer: DataTransformer, typeName: string]>;
  private readonly customTransformers: Array<DataTransformer>;
  private readonly structuredOptions: StructuredDataOptions;
  private readonly sources = new Map<
    string,
    {
      struct: StructDataTransformer;
      protobuf: ProtobufDataTransformer;
      transformers: Array<DataTransformer>;
    }
  >();
  private readonly retention?: DataRetentionPolicy;
  private readonly disableCompositeChannels: boolean;
  private readonly onDataChannelAdded?: (channel: DataChannel) => void;
  private readonly onDataChannelRemoved?: (channel: DataChannel) => void;
  private readonly logger: (message: string, error: unknown) => void;
  private timestamp: number;

  constructor(
    options: StructuredDataOptions & {
      /** Additional data transformers. Default transformers for structured and binary types are always used. */
      transformers?: Array<DataTransformer>;
      /** Data retention policy. Default is unlimited retention. */
      retention?: DataRetentionPolicy;
      /** Callback invoked when new data channel is registered. */
      onDataChannelAdded?: (channel: DataChannel) => void;
      /** Callback invoked when existing data channel is removed. */
      onDataChannelRemoved?: (channel: DataChannel) => void;
      /** Disables support for composite (legacy) channels. */
      disableCompositeChannels?: boolean;
      /** Logger callback. Default is logging to console. */
      logger?: (message: string, error: unknown) => void;
    }
  ) {
    this.channels = new Map();
    this.composites = new Map();
    this.schemas = new Map();
    this.retention = options?.retention;
    this.onDataChannelAdded = options?.onDataChannelAdded;
    this.onDataChannelRemoved = options?.onDataChannelRemoved;
    this.disableCompositeChannels = options?.disableCompositeChannels ?? false;
    this.logger = options?.logger ?? logError;
    this.timestamp = 0;

    this.structuredOptions = { int64: options?.int64 };
    this.customTransformers = options?.transformers ?? [];
  }

  /** Independent sources can define different layouts under the same schema name. */
  private getSource(source: string) {
    let state = this.sources.get(source);
    if (!state) {
      const struct = new StructDataTransformer(this.structuredOptions);
      const protobuf = new ProtobufDataTransformer(this.structuredOptions);
      const transformers = [...DefaultDataSinkTransformers, struct, protobuf, ...this.customTransformers];
      state = { struct, protobuf, transformers };
      this.sources.set(source, state);
    }
    return state;
  }

  /** Constructs channel identifier. */
  private static createId(source: string, name: string) {
    // A source can itself contain a colon, e.g. "log:NT" and "log" with entry "NT:/...".
    if (source.includes(":") || source.includes("%")) source = source.replaceAll("%", "%25").replaceAll(":", "%3A");
    return `${source}:${name}`;
  }

  /** Returns parent composite data channel of the same source if one exists. */
  private getCompositeParent(source: string, id: string) {
    for (const composite of this.composites.values()) {
      if (composite.source === source && id.startsWith(`${composite.id}/`)) {
        return composite;
      }
    }

    return undefined;
  }

  /** A late .type turns an existing subtree into a single chronological history. */
  private adoptSubchannels(parent: CompositeDataChannel) {
    const prefix = `${parent.id}/`;
    const history: Array<{ timestamp: number; value: unknown; path: Path; changes?: Array<Path> }> = [];
    const removed: Array<DataChannel> = [];
    for (const child of [...this.channels.values()]) {
      if (child.source !== parent.source || !child.id.startsWith(prefix)) continue;
      const visible = child.composite == null;
      if (child.dataType === "composite") {
        // Remove the nested routing target. Its leaves and any future channels must
        // all point to the root, just as if the root had been announced first.
        const key = DataSink.createId(child.source, child.id);
        this.composites.delete(key);
        this.channels.delete(key);
        const path = subchannelPath(child, parent);
        for (const record of child.records ?? []) {
          const changes = writtenPaths.get(record)?.map((relative) => [...path, ...relative]);
          history.push({ ...record, path, changes });
        }
        const marker: DataChannel = {
          id: `${child.id}/.type`,
          source: child.source,
          dataType: "string",
          publishedDataType: "string",
          metadata: child.metadata,
        };
        this.channels.set(DataSink.createId(marker.source, marker.id), marker);
        convertToSubchannel(marker, parent);
      } else {
        const path = convertToSubchannel(child, parent);
        for (const record of child.records ?? []) history.push({ ...record, path });
      }
      child.records = undefined;
      if (visible) removed.push(child);
    }

    history.sort((a, b) => a.timestamp - b.timestamp);
    for (const { timestamp, value, path, changes } of history) {
      enqueueDataWithPath(parent, timestamp, value, path, changes);
    }
    return removed;
  }

  /** Registers new data channel. */
  private registerChannel(channel: DataChannel, publish?: NativeChannelPublisher) {
    const id = DataSink.createId(channel.source, channel.id);
    const previous = this.channels.get(id);
    const schema = this.schemas.get(id);
    this.schemas.delete(id);
    this.channels.set(id, channel);

    // register publisher
    channel.publish = publish ? this.createChannelPublisher(channel, publish) : undefined;

    let silent = false;

    // test if this channel should be rolled into an existing composite
    if (!this.disableCompositeChannels) {
      const composite = this.getCompositeParent(channel.source, channel.id);
      if (composite != null) {
        convertToSubchannel(channel, composite);
        silent = true;
      }
    }

    // notify
    if (!silent && this.onDataChannelAdded != null) {
      try {
        this.onDataChannelAdded(channel);
      } catch (error) {
        // Restore the old channel and its history unless the callback itself replaced it.
        if (this.channels.get(id) === channel) {
          if (previous) this.channels.set(id, previous);
          else this.channels.delete(id);
          if (schema) this.schemas.set(id, schema);
        }
        throw error;
      }
    }
  }

  /** Gets sub-channel by its path. */
  private getSubChannel(channel: CompositeDataChannel, path: ReadonlyArray<string>) {
    for (const [id, p] of channel.channels) {
      if (arraysEquals(path, p)) {
        // sub-channels share the source of the composite channel
        return this.channels.get(DataSink.createId(channel.source, id));
      }
    }

    return undefined;
  }

  /** Creates channel publisher. */
  private createChannelPublisher(channel: DataChannel, publish: NativeChannelPublisher) {
    return (value: unknown, path?: ReadonlyArray<string>, options?: DataChannelPublisherOptions) => {
      if (path != null && channel.dataType === "composite") {
        const subchannel = this.getSubChannel(channel, path);

        // sub-channel may not exist, e.g. it has not been published to yet,
        // in this case publish to the topic constructed by appending the path
        // to the composite channel id and derive the data type from the value
        if (subchannel) {
          // apply transformer
          if (subchannel.transformer != null) {
            value = subchannel.transformer.serialize(value, subchannel.structuredType);
          }

          publish(subchannel.id, subchannel.publishedDataType, value);
        } else {
          const topic = `${channel.id}/${path.join("/")}`;
          let dataType = getRawType(value);

          if (options?.structuredType) {
            switch (options.structuredType.format) {
              case "composite":
                // not supported: must be published via subchannel
                return;

              case "struct":
                value = this.getSource(channel.source).struct.serialize(value, options.structuredType);
                dataType = `struct:${options.structuredType.name}${options.structuredType.isArray ? "[]" : ""}`;
                break;

              case "protobuf":
                value = this.getSource(channel.source).protobuf.serialize(value, options.structuredType);
                dataType = `proto:${options.structuredType.name}`;
                break;
            }
          }

          // do not publish if we cannot figure out the data type
          if (dataType) {
            publish(topic, dataType, value);
          }
        }
      } else {
        // apply transformer
        if (channel.transformer != null) {
          value = channel.transformer.serialize(value, channel.structuredType);
        }

        publish(channel.id, channel.publishedDataType, value);
      }
    };
  }

  /** Returns most recent timestamp in microseconds observed by this instance. */
  public get recentTimestamp() {
    return this.timestamp;
  }

  /** Records still waiting for schemas or other transformer dependencies, including composite leaves. */
  public getUnresolvedRecordCount(source: string) {
    let count = 0;
    for (const channel of this.channels.values()) {
      if (channel.source === source) count += channel.dlq?.length ?? 0;
    }
    return count;
  }

  /**
   * Gets a channel descriptor.
   *
   * @param source source, e.g. `nt` or `wpilog`
   * @param name channel name
   */
  public get(source: string, name: string) {
    const channel = this.channels.get(DataSink.createId(source, name));
    return channel && channel.composite == null ? channel : undefined;
  }

  /**
   * Adds a channel descriptor.
   *
   * @param source source, e.g. `nt` or `wpilog`
   * @param name channel name
   * @param type channel type
   * @param properties channel properties
   * @param publish channel publisher
   */
  public add(
    source: string,
    name: string,
    type: string,
    properties?: Record<string, unknown> | string,
    publish?: NativeChannelPublisher
  ) {
    // construct metadata
    let metadata: Record<string, unknown> | string | undefined;
    if (properties != null) {
      if (typeof properties === "string") {
        // use JSON object representation if possible, otherwise keep the original string
        metadata = properties;
        try {
          const parsed: unknown = JSON.parse(properties);
          if (parsed != null && typeof parsed === "object" && !Array.isArray(parsed)) {
            metadata = parsed as Record<string, unknown>;
          }
        } catch {
          // not a JSON
        }
      } else if (typeof properties === "object") {
        // remove standard properties when constructing metadata
        const { persistent, retained, cached, ...other } = properties;
        if (Object.keys(other).length > 0) {
          metadata = other;
        }
      }
    }

    const dataType = getDataType(type);

    // special handling of composite channels that are identified by the presence of `.type` topic;
    // allows handling of legacy sendable data structures that are dispersed across individual topics
    // as a single unified json-typed channel
    if (!this.disableCompositeChannels && name.endsWith("/.type")) {
      const id = DataSink.createId(source, name.slice(0, -6));
      const existing = this.composites.get(id);
      if (existing) {
        existing.metadata = metadata;
        existing.publish = publish ? this.createChannelPublisher(existing, publish) : undefined;
        return;
      }
      // ignore deeply nested `.type` entries, instead treat them as
      // regular sub-channels that are rolled into the parent composite
      const composite = this.getCompositeParent(source, name);
      if (composite) {
        const channel: DataChannel = {
          source,
          id: name,
          dataType,
          publishedDataType: type,
          metadata,
        };

        // register publisher
        channel.publish = publish ? this.createChannelPublisher(channel, publish) : undefined;

        const id = DataSink.createId(channel.source, channel.id);
        this.channels.set(id, channel);

        convertToSubchannel(channel, composite);
      } else {
        const channel: CompositeDataChannel = {
          source,
          id: name.slice(0, -6),
          dataType: "composite",
          publishedDataType: "", // not applicable
          metadata,
          channels: new Map(),
        };

        // register publisher
        channel.publish = publish ? this.createChannelPublisher(channel, publish) : undefined;

        const removed = this.adoptSubchannels(channel);
        this.composites.set(id, channel);
        this.channels.set(id, channel);

        // Make the complete history reachable before notifying observers.
        for (const child of removed) this.onDataChannelRemoved?.(child);
        if (this.onDataChannelAdded != null) {
          this.onDataChannelAdded(channel);
        }
      }
    } else {
      for (const transformer of this.getSource(source).transformers) {
        let result: DataChannel | string | undefined;
        try {
          result = transformer.inspect(source, name, type, metadata);
        } catch (exception) {
          this.logger(`Transformer '${getTransformerName(transformer)}' inspection failed`, exception);
          continue;
        }
        if (result == null) continue;
        // Registration runs consumer callbacks. Let failures reach the caller so a log can be retried.
        if (typeof result === "string") {
          const id = DataSink.createId(source, name);
          const previous = this.channels.get(id);
          if (previous) {
            if (previous.composite) previous.composite.channels.delete(name);
            else this.onDataChannelRemoved?.(previous);
            this.channels.delete(id);
          }
          this.schemas.set(id, [transformer, result]);
        } else {
          this.registerChannel(result, publish);
        }
        return;
      }

      this.registerChannel(
        {
          source,
          id: name,
          dataType,
          publishedDataType: type,
          metadata,
        },
        publish
      );
    }
  }

  /**
   * Enqueues a timestamped value for a named data channel.
   *
   * Values that cannot be transformed yet due to missing schemas are stored in the
   * dead-letter queue of the channel and processed once the schemas arrive. Values that
   * transform into `null` (e.g. JSON `null` literal) are not recorded.
   *
   * @param source source, e.g. `nt` or `wpilog`
   * @param name channel name
   * @param timestamp timestamp in microseconds
   * @param value raw value
   * @returns `true` if the value has been recorded or queued, `false` otherwise
   */
  public enqueue(source: string, name: string, timestamp: number, value: unknown): boolean {
    // update the most recent timestamp
    this.timestamp = Math.max(this.timestamp, timestamp);

    const id = DataSink.createId(source, name);
    const schema = this.schemas.get(id);
    if (schema) {
      // received data on the schema channel with a registered transformer
      const [transformer, typeName] = schema;
      try {
        transformer.schema(typeName, value);
      } catch (exception) {
        // ignore garbage
        this.logger(`Transformer '${getTransformerName(transformer)}' failed to ingest schema data`, exception);
        return false;
      }

      // process records in DLQ
      this.channels.forEach((channel) => {
        if (
          channel.source === source &&
          channel.transformer === transformer &&
          channel.dlq != null &&
          channel.dlq.length > 0 &&
          channel.structuredType != null &&
          channel.transformer.canTransform(channel.structuredType.name)
        ) {
          // records that still cannot be transformed remain in DLQ
          const pending: Array<DataChannelRecord<Uint8Array>> = [];
          for (const record of channel.dlq) {
            try {
              const v = transformer.deserialize(record.value, channel.structuredType);
              if (v === undefined) {
                pending.push(record);
              } else if (v !== null) {
                enqueueData(channel, record.timestamp, v, false);
              }
            } catch (exception) {
              // ignore garbage
              this.logger(
                `Transformer '${getTransformerName(transformer)}' failed to transform data in channel '${DataSink.createId(channel.source, channel.id)}'`,
                exception
              );
            }
          }
          channel.dlq = pending.length > 0 ? pending : undefined;
        }
      });

      return true;
    }

    if (!this.disableCompositeChannels && name.endsWith("/.type")) {
      const channel = this.composites.get(id.slice(0, -6));
      if (channel != null) {
        if (typeof value === "string") {
          channel.structuredType = {
            name: value,
            format: "composite",
          };

          enqueueDataWithPath(channel, timestamp, value, [".type"]);
        }

        return true;
      }

      // fallthrough for deeply nested `.type` channels
    }

    const channel = this.channels.get(id);
    if (channel == null) {
      return false;
    }

    let v = value;

    // apply transformer
    try {
      if (channel.transformer != null) {
        v = channel.transformer.deserialize(v, channel.structuredType);
        if (v === undefined) {
          enqueueData(channel, timestamp, value, true); // add to DLQ
          return true;
        }

        if (v === null) {
          // e.g. JSON `null` literal, records cannot represent it
          return false;
        }
      }
    } catch (exception) {
      // ignore garbage
      this.logger(
        `Transformer '${getTransformerName(channel.transformer)}' failed to transform data in channel '${id}'`,
        exception
      );
      return false;
    }

    enqueueData(channel, timestamp, v, false);
    return true;
  }

  /**
   * Prunes old records based on the retention policy if configured.
   *
   * The `currentTimestamp` represents time in the robot clock, not
   * wall clock, typically you want to supply the most recent timestamp
   * reported by live connection protocol, such as NetworkTables.
   * Defaults to {@link recentTimestamp} field.
   *
   * @param currentTimestamp timestamp in microseconds representing current time
   */
  public enforceRetention(currentTimestamp?: number) {
    if (this.retention == null) {
      return;
    }

    const timestamp = currentTimestamp ?? this.timestamp;
    // zero or negative maximum size means unlimited
    const maxSize = this.retention.maxSize != null && this.retention.maxSize > 0 ? this.retention.maxSize : undefined;
    const cutoff =
      this.retention.maxTimeSeconds != null ? Math.max(0, timestamp - this.retention.maxTimeSeconds * 1e6) : undefined;

    if (maxSize != null || cutoff != null) {
      this.channels.forEach((channel) => {
        if (channel.records != null) {
          pruneTimestampedRecords(channel.records, maxSize, cutoff);
        }

        if (channel.dlq != null) {
          pruneTimestampedRecords(channel.dlq, maxSize, cutoff);
        }
      });
    }
  }

  /** Purges this sink and all its records, including struct and protobuf schemas seen so far. */
  public purge() {
    this.channels.clear();
    this.composites.clear();
    this.schemas.clear();
    this.sources.clear();
    this.timestamp = 0;
  }
}
