/* eslint-disable @typescript-eslint/ban-ts-comment */

import { Enum, Field, Root, Service, Type } from "protobufjs";
import { FileDescriptorProto } from "protobufjs/ext/descriptor";

import { toUint8Array } from "../utils";

import type { IFileDescriptorProto } from "protobufjs/ext/descriptor";
import type { DataChannel, DataTransformer, DataTypeImpl, StructuredTypeDescriptor } from "../abstractions";

const error = (message: string) => {
  return new Error(message);
};

/**
 * Unpacks protobuf serialized data into JSON object.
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
  return type.decode(data) as unknown as Record<string, unknown>;
}

/**
 * Packs JSON object into serialized protobuf data.
 *
 * @param name protobuf descriptor name
 * @param value JSON object to pack
 * @param repository repository of available descriptors
 * @returns ArrayBuffer containing serialized data
 */
export function pack(name: string, value: Record<string, unknown>, repository: ProtobufRepository): Uint8Array {
  const type = repository.root.lookupType(name); // throws on error
  return type.encode(value).finish();
}

/** Repository of protobuf descriptors. */
export class ProtobufRepository {
  /**
   * Root namespace.
   */
  public root = new Root();

  /**
   * Determines whether type can be transformed, indicating that
   * the parsed type descriptor is present.
   *
   * @param name protobuf descriptor name
   */
  public canTransform(name: string) {
    try {
      return this.root.lookupType(name) != null;
    } catch {
      return false;
    }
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
   * @param data descriptor binary data
   */
  public add(data: Uint8Array<ArrayBufferLike>): void {
    const fd = FileDescriptorProto.decode(data) as IFileDescriptorProto;
    if (fd.name == null) {
      throw error(`Failed to parse protobuf file descriptor: missing name`);
    }

    // ignore duplicates
    if (this.root.files.includes(fd.name)) {
      return;
      // throw error(`Failed to parse protobuf file descriptor: duplicate '${fd.name}' filename`);
    }

    const filePackage = fd.package ? this.root.define(fd.package) : this.root;

    if (fd.name) {
      filePackage.filename = fd.name;
      this.root.files.push(fd.name);
    }

    if (fd.messageType) {
      for (const messageType of fd.messageType) {
        // @ts-expect-error
        filePackage.add(Type.fromDescriptor(messageType, fd.syntax));
      }
    }

    if (fd.enumType) {
      for (const enumType of fd.enumType) {
        // @ts-expect-error
        filePackage.add(Enum.fromDescriptor(enumType));
      }
    }

    if (fd.extension) {
      for (const extension of fd.extension) {
        // @ts-expect-error
        filePackage.add(Field.fromDescriptor(extension));
      }
    }

    if (fd.service) {
      for (const service of fd.service) {
        // @ts-expect-error
        filePackage.add(Service.fromDescriptor(service));
      }
    }
  }
}

/** Implements {@link DataTransformer} interface for the `protobuf` serialization protocol. */
export class ProtobufDataTransformer implements DataTransformer {
  private readonly repo = new ProtobufRepository();

  public inspect(
    source: string,
    name: string,
    type: string,
    metadata?: string | Record<string, unknown>
  ): DataChannel | string | undefined {
    if (name.startsWith("/.schema/proto:")) {
      if (type !== "proto:FileDescriptorProto") {
        throw new Error(`Unexpected type '${type}' for protobuf schema entry`);
      }

      return name.substring(15);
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
