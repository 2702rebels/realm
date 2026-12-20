import { Enum, Field, Root, Service, Type } from "protobufjs";
import descriptor from "protobufjs/ext/descriptor.js";

import { formatInt64, toUint8Array } from "../utils";

import type { IConversionOptions, ReflectionObject } from "protobufjs";
import type { IFileDescriptorProto } from "protobufjs/ext/descriptor.js";

import type {
  DataChannel,
  DataTransformer,
  DataTypeImpl,
  StructuredDataOptions,
  StructuredTypeDescriptor,
} from "../abstractions";

// the descriptor extension is a CommonJS module: its named exports are not visible to Node ES modules,
// and the extensionless "protobufjs/ext/descriptor" resolves to a directory there, which cannot be imported
const { FileDescriptorProto } = descriptor;

const error = (message: string) => {
  return new Error(message);
};

/**
 * Options to convert decoded messages into plain JSON objects.
 *
 * Every field is present as an own property, including fields that hold the default value
 * and are therefore not transmitted (proto3), so the objects survive `structuredClone`,
 * `JSON.stringify`, spread, etc. 64-bit integers use the repository's conversion mode. Enums use their
 * string names, bytes use `Uint8Array` and repeated fields use arrays. Absent message fields are `null`.
 */
const conversionOptions: IConversionOptions = {
  longs: BigInt,
  enums: String,
  defaults: true,
  arrays: true,
  objects: true,
};

/** Convert only actual 64-bit fields, including values inside messages, lists and maps. */
function normalizeIntegers(object: Record<string, unknown>) {
  for (const key of Object.keys(object)) {
    const value = object[key];
    if (typeof value === "bigint") {
      object[key] = formatInt64(value);
    } else if (Array.isArray(value)) {
      // Repeated fields are homogeneous. Skip large arrays of floats, strings and bytes.
      if (typeof value[0] === "bigint") {
        for (let i = 0; i < value.length; i++) value[i] = formatInt64(value[i]);
      } else if (typeof value[0] === "object" && !ArrayBuffer.isView(value[0])) {
        for (const item of value) normalizeIntegers(item);
      }
    } else if (value !== null && typeof value === "object" && !ArrayBuffer.isView(value)) {
      normalizeIntegers(value as Record<string, unknown>);
    }
  }
}

/**
 * Unpacks protobuf serialized data into JSON object.
 *
 * Returns a plain object with every field present, see {@link conversionOptions}.
 *
 * @param name protobuf descriptor name
 * @param data serialized binary data
 * @param repository repository of available descriptors
 */
export function unpack(
  name: string,
  data: Uint8Array<ArrayBufferLike>,
  repository: ProtobufRepository
): Record<string, unknown> {
  const type = repository.root.lookupType(name); // throws on error
  // decode a copy: decoded `bytes` fields are views of the source buffer that may be reused by the caller
  const message = type.decode(new Uint8Array(data));
  if (repository.options.int64 === "number") return type.toObject(message, { ...conversionOptions, longs: Number });
  const result = type.toObject(message, conversionOptions);
  normalizeIntegers(result);
  return result;
}

/**
 * Packs JSON object into serialized protobuf data.
 *
 * Accepts plain objects in the shape returned by {@link unpack} (e.g. enums as names or numbers)
 * as well as message instances.
 *
 * @param name protobuf descriptor name
 * @param value JSON object to pack
 * @param repository repository of available descriptors
 * @returns ArrayBuffer containing serialized data
 */
export function pack(name: string, value: Record<string, unknown>, repository: ProtobufRepository): Uint8Array {
  const type = repository.root.lookupType(name); // throws on error
  return type.encode(type.fromObject(value)).finish();
}

/** Determines whether all field types of the `type` and of its nested types can be resolved. */
function isResolvable(type: Type, visited: Set<Type>): boolean {
  if (visited.has(type)) {
    return true;
  }

  visited.add(type);
  for (const field of type.fieldsArray) {
    try {
      // a failed resolution is not cached by protobufjs, it is retried on the next call
      field.resolve();
    } catch {
      return false;
    }

    if (field.resolvedType instanceof Type && !isResolvable(field.resolvedType, visited)) {
      return false;
    }
  }

  return true;
}

/** Repository of protobuf descriptors. */
export class ProtobufRepository {
  constructor(public readonly options: StructuredDataOptions = {}) {}

  /**
   * Root namespace.
   */
  public root = new Root();

  /** Names of types known to be fully resolvable. */
  private readonly resolvable = new Set<string>();

  /**
   * Determines whether type can be transformed, indicating that
   * the parsed type descriptor is present and all types it references
   * (possibly defined in other file descriptors) are present too.
   *
   * @param name protobuf descriptor name
   */
  public canTransform(name: string) {
    if (this.resolvable.has(name)) {
      return true;
    }

    let type: Type;
    try {
      type = this.root.lookupType(name);
    } catch {
      return false;
    }

    // resolved types stay resolved as file descriptors are only ever added
    if (isResolvable(type, new Set())) {
      this.resolvable.add(name);
      return true;
    }

    return false;
  }

  /**
   * Unpacks protobuf serialized data into JSON object.
   *
   * @param name protobuf descriptor name
   * @param data serialized binary data
   */
  public unpack(name: string, data: Uint8Array<ArrayBufferLike>) {
    return unpack(name, data, this);
  }

  /**
   * Packs JSON object into serialized protobuf data.
   *
   * @param name protobuf descriptor name
   * @param value JSON object to pack
   */
  public pack(name: string, value: Record<string, unknown>) {
    return pack(name, value, this);
  }

  /**
   * Parses protobuf file descriptor and adds it to the repository.
   *
   * File descriptors with a file name that has been added before are ignored.
   * A file descriptor that fails to be added leaves no trace in the repository.
   *
   * @param data descriptor binary data
   */
  public add(data: Uint8Array<ArrayBufferLike>): void {
    const fd = FileDescriptorProto.decode(data) as IFileDescriptorProto;
    if (!fd.name) {
      throw error(`Failed to parse protobuf file descriptor: missing name`);
    }

    // ignore duplicates
    if (this.root.files.includes(fd.name)) {
      return;
      // throw error(`Failed to parse protobuf file descriptor: duplicate '${fd.name}' filename`);
    }

    const filePackage = fd.package ? this.root.define(fd.package) : this.root;
    const added: Array<ReflectionObject> = [];
    const add = (object: ReflectionObject) => {
      filePackage.add(object);
      added.push(object);
    };

    try {
      filePackage.filename = fd.name;
      this.root.files.push(fd.name);

      if (fd.messageType) {
        for (const messageType of fd.messageType) {
          add(Type.fromDescriptor(messageType, fd.syntax));
        }
      }

      if (fd.enumType) {
        for (const enumType of fd.enumType) {
          add(Enum.fromDescriptor(enumType));
        }
      }

      if (fd.extension) {
        for (const extension of fd.extension) {
          add(Field.fromDescriptor(extension));
        }
      }

      if (fd.service) {
        for (const service of fd.service) {
          add(Service.fromDescriptor(service));
        }
      }
    } catch (exception) {
      // roll back, so that a corrected descriptor with the same file name can be added later
      for (const object of added.reverse()) {
        filePackage.remove(object);
      }

      const index = this.root.files.indexOf(fd.name);
      if (index >= 0) {
        this.root.files.splice(index, 1);
      }

      throw exception;
    }
  }
}

/** Implements {@link DataTransformer} interface for the `protobuf` serialization protocol. */
export class ProtobufDataTransformer implements DataTransformer {
  /** Schema entry name marker, e.g. `/.schema/proto:geometry2d.proto` or `NT:/.schema/proto:geometry2d.proto` in WPILOG. */
  private static readonly schemaMarker = "/.schema/proto:";

  private repo: ProtobufRepository;

  constructor(private readonly options: StructuredDataOptions = {}) {
    this.repo = new ProtobufRepository(options);
  }

  /** Forgets all schemas seen so far. */
  public reset() {
    this.repo = new ProtobufRepository(this.options);
  }

  public inspect(
    source: string,
    name: string,
    type: string,
    metadata?: string | Record<string, unknown>
  ): DataChannel | string | undefined {
    const marker = ProtobufDataTransformer.schemaMarker;
    if (name.startsWith(marker)) {
      if (type !== "proto:FileDescriptorProto") {
        throw new Error(`Unexpected type '${type}' for protobuf schema entry`);
      }

      return name.substring(marker.length);
    }

    // schema entries may be prefixed, e.g. `NT:/.schema/proto:geometry2d.proto` in WPILOG written by
    // the NetworkTables capture, these are recognized by their type
    const markerIndex = name.indexOf(marker);
    if (markerIndex > 0 && type === "proto:FileDescriptorProto") {
      return name.substring(markerIndex + marker.length);
    }

    if (type.startsWith("proto:")) {
      return {
        source,
        id: name,
        dataType: "json",
        publishedDataType: type,
        transformer: this,
        structuredType: {
          name: type.slice(6),
          format: "protobuf",
        },
        metadata,
      };
    }

    return undefined;
  }

  public schema(typeName: string, value: unknown) {
    this.repo.add(toUint8Array(value));
  }

  public deserialize(value: unknown, type?: StructuredTypeDescriptor): DataTypeImpl | undefined {
    if (type == null) {
      throw new Error(
        `Transformation requires type to be specified. This situation should not be possible if the transformer is wired correctly.`
      );
    }

    if (this.repo.canTransform(type.name)) {
      return this.repo.unpack(type.name, toUint8Array(value));
    }

    return undefined;
  }

  public serialize(value: unknown, type?: StructuredTypeDescriptor): Uint8Array {
    if (type == null) {
      throw new Error(
        `Transformation requires type to be specified. This situation should not be possible if the transformer is wired correctly.`
      );
    }

    if (value == null || typeof value !== "object") {
      throw new Error("Only JSON objects can be serialized");
    }

    if (this.repo.canTransform(type.name)) {
      return this.repo.pack(type.name, value as Record<string, unknown>);
    }

    throw new Error(`Protobuf serialization is not supported for '${type.name}'`);
  }

  public canTransform(type: string): boolean {
    return this.repo.canTransform(type);
  }
}
