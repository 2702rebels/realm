export type DataType =
  "boolean" | "string" | "number" | "booleanArray" | "stringArray" | "numberArray" | "json" | "binary" | "composite";

export type DataTypeImpl =
  | boolean
  | string
  | number
  | Array<boolean>
  | Array<string>
  | Array<number>
  | Record<string, unknown>
  | Array<Record<string, unknown>>
  | Uint8Array;

/** Integer conversion for struct and protobuf fields, including nested messages and arrays. */
export interface StructuredDataOptions {
  /** "auto" (default) returns safe numbers and exact decimal strings otherwise. "number" allows rounding. */
  readonly int64?: "auto" | "number";
}

export interface StructuredTypeDescriptor {
  /**
   * **Type name**
   *
   * Typically the name represents the original type name without any adorners.
   * For example, `struct:Pose3d`, `struct:Pose3d[]` would be represented
   * as `Pose3d`, and `proto:wpi.proto.ProtobufPose3d` as `wpi.proto.ProtobufPose3d`.
   *
   * To determine if the parsed value is an array, consult `array` indicator and
   * use `Array.isArray` method.
   */
  readonly name: string;

  /**
   * **Type format**
   *
   * Represents the origin (protocol) of the deserialized data.
   *
   * Due to WPILIB idiosyncrasies deserialized JSON representation of the same
   * structured type may differ across various serialization protocols.
   */
  readonly format: "protobuf" | "struct" | "composite";

  /**
   * **Array indicator**
   *
   * Indicates that the value contains a top-level array of type.
   */
  readonly isArray?: boolean;
}

export interface DataChannelRecord<T extends DataTypeImpl = DataTypeImpl> {
  /**
   * **Timestamp (microseconds)**
   *
   * Timestamp of the record in microseconds. Typically represents robot time.
   */
  readonly timestamp: number;

  /**
   * **Value**
   *
   * Record value. Depends on the {@link DataChannel.dataType}.
   */
  value: T;
}

export interface DataChannelBase<T extends DataTypeImpl = DataTypeImpl> {
  /**
   * **Channel source**
   *
   * For example, `nt` or `wpilog`. This field is considered opaque.
   */
  readonly source: string;

  /**
   * **Channel identifier**
   *
   * Must be unique within the data source.
   * NT4 — topic name
   * WPILOG — data channel identifier
   */
  readonly id: string;

  /**
   * **Data representation type**
   *
   * This type indicates the processed data representation in the Javascript world.
   * For example, NT4 source may differentiate between numeric types, such as
   * 32-bit integer and 64-bit float, yet both are stored as `number`.
   *
   * Complex types are typically serialized using JSON, msgpack, struct or protobuf
   * protocols and require a corresponding data transformer to be registered in
   * the pipeline to unpack them. If no transformer is present the raw `binary`
   * representation is used where data is stored in a byte array buffer.
   */
  readonly dataType: DataType;

  /**
   * **Raw data type**
   *
   * Raw data type string to be used for publishing. Retains original type specifics
   * that cannot be represented in the JavaScript world, such as differences between
   * various numeric types.
   */
  readonly publishedDataType: string;

  /**
   * **Protocol transformer**
   *
   * Unpacks raw binary data into JSON object according to the serialization protocol.
   */
  readonly transformer?: DataTransformer;

  /**
   * **Structured type descriptor**
   *
   * Applicable to complex types, serialized as struct or protobuf. Must be set
   * by the corresponding transformer.
   */
  structuredType?: StructuredTypeDescriptor;

  /**
   * **Channel metadata**
   *
   * For NT4 metadata is extracted from topic properties beyond the default set.
   * For WPILOG metadata is read and attempted to be parsed as JSON object first
   * and stored as string otherwise.
   *
   * This field represents the most recently seen values as published by the source.
   */
  metadata?: Record<string, unknown> | string;

  /**
   * **Timestamped records**
   *
   * Timestamps are provided by the data source. The array is sorted by the timestamp
   * in ascending order, earlier records have smaller indices.
   */
  records?: Array<DataChannelRecord<T>>;

  /**
   * **Timestamped dead-letter queue**
   *
   * Records that cannot be yet unpacked due to missing type descriptors.
   *
   * Timestamps are provided by the data source. The array is sorted by the timestamp
   * in ascending order, earlier records have smaller indices.
   */
  dlq?: Array<DataChannelRecord<Uint8Array>>;

  /**
   * **Composite channel container**
   *
   * Returns the container composite channel for sub-channels that are part of it.
   */
  composite?: CompositeDataChannel;

  /**
   * **Publishes value to the channel**
   *
   * @param value value to publish
   * @param path optional path to the sub-channel
   * @param options additional publisher options
   */
  publish?: (value: unknown, path?: ReadonlyArray<string>, options?: DataChannelPublisherOptions) => void;
}

export interface BooleanDataChannel extends DataChannelBase<boolean> {
  readonly dataType: "boolean";
}

export interface StringDataChannel extends DataChannelBase<string> {
  readonly dataType: "string";
}

export interface NumberDataChannel extends DataChannelBase<number> {
  readonly dataType: "number";
}

export interface BooleanArrayDataChannel extends DataChannelBase<Array<boolean>> {
  readonly dataType: "booleanArray";
}

export interface StringArrayDataChannel extends DataChannelBase<Array<string>> {
  readonly dataType: "stringArray";
}

export interface NumberArrayDataChannel extends DataChannelBase<Array<number>> {
  readonly dataType: "numberArray";
}

export interface JsonDataChannel extends DataChannelBase<Record<string, unknown>> {
  readonly dataType: "json";
}

export interface BinaryDataChannel extends DataChannelBase<Uint8Array> {
  readonly dataType: "binary";
}

export interface CompositeDataChannel extends DataChannelBase<Record<string, unknown>> {
  readonly dataType: "composite";

  /**
   * **Sub-channel identifiers and record paths**
   *
   * Identifiers of individual data channels that comprise this composite channel
   * and their respective paths for the data to be written in the JSON record.
   */
  channels: Map<string, Array<string>>;
}

/**
 * Represents an abstract data channel extracted from one of the supported data sources,
 * such as NetworkTables or WPILOG.
 *
 * A channel tracks one or more data values as a set of timestamped records.
 */
export type DataChannel =
  | BooleanDataChannel
  | StringDataChannel
  | NumberDataChannel
  | BooleanArrayDataChannel
  | StringArrayDataChannel
  | NumberArrayDataChannel
  | JsonDataChannel
  | BinaryDataChannel
  | CompositeDataChannel;

/**
 * Represents a transformer in the data pipeline.
 *
 * Transformers enable conversion of raw binary data into one of the supported
 * {@link DataType} formats. For example, unpacking `struct`, `protobuf` or `msgpack`
 * binary data requires a corresponding transformer.
 *
 * Some transforms, e.g. `struct` or `protobuf` may require schema, transported
 * separately from the data block entries.
 */
export interface DataTransformer {
  /**
   * Inspects a channel to determine whether it represents a schema or a data channel
   * that must run through this transformer.
   *
   * This method must return either a {@link DataChannel} instance indicating a data
   * channel, which must have {@link DataChannel.transformer} field set, or a string
   * containing the schema type name indicating a schema channel. Otherwise,
   * a value of `undefined` must be returned.
   *
   * @param source source
   * @param name channel name
   * @param type channel type
   * @param metadata channel metadata
   * @returns data channel, schema type name or `undefined`
   */
  inspect(
    source: string,
    name: string,
    type: string,
    metadata?: Record<string, unknown> | string
  ): DataChannel | string | undefined;

  /**
   * Ingests raw schema data for the specified type name. This method will be invoked
   * when the data arrives on a schema channel previously identified by {@link inspect}.
   *
   * @param typeName schema type name previously returned by {@link inspect}
   * @param value raw schema data
   */
  schema(typeName: string, value: unknown): void;

  /**
   * Deserializes raw data. If the data cannot be transformed yet due to missing
   * schema dependencies, this method must return `undefined` and the data will
   * stored in the dead-letter queue to retry automatically at a later time.
   *
   * @param value raw value to deserialize
   * @param type an optional {@link DataChannel.structuredType} descriptor
   * @returns a deserialized value on success or `undefined` otherwise
   */
  deserialize(value: unknown, type?: StructuredTypeDescriptor): DataTypeImpl | undefined;

  /**
   * Serializes data into a raw format for publishing.
   *
   * @param value value to serialize
   * @param type an optional {@link DataChannel.structuredType} descriptor
   * @returns a serialized representation of the value
   */
  serialize(value: unknown, type?: StructuredTypeDescriptor): string | Uint8Array;

  /**
   * Determines whether data with the specified `type` can be transformed.
   *
   * The transformer may not be able to transform certain types if it is missing
   * corresponding type descriptors yet to arrive via schema channel.
   *
   * @param type type name
   */
  canTransform(type: string): boolean;
}

export interface DataChannelPublisherOptions {
  /** Published structured type */
  structuredType?: StructuredTypeDescriptor;
}
