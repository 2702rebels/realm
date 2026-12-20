/**
 * Decoding of `.wpilog` data record payloads into JavaScript values.
 *
 * All functions are pure. A payload whose size does not match its type throws an `Error`; this is
 * an error for that one value, the log itself stays readable.
 *
 * Strings are decoded leniently: invalid UTF-8 sequences become U+FFFD replacement characters,
 * and a leading byte order mark is preserved as U+FEFF. Real logs occasionally contain invalid
 * UTF-8, and losing one character is preferable to losing the value.
 *
 * @module
 */

/** JavaScript representation of a decoded payload, see {@link decodeValue}. */
export type WpiLogValue =
  boolean | number | string | Array<boolean> | Array<number> | Array<string> | Uint8Array<ArrayBuffer>;

/** Function decoding a payload of one type, see {@link getValueDecoder}. */
export type WpiLogValueDecoder = (payload: Uint8Array) => WpiLogValue;

const utf8decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const scratch = new ArrayBuffer(8);
const scratchBytes = new Uint8Array(scratch);
const scratchFloat32 = new Float32Array(scratch);
const scratchFloat64 = new Float64Array(scratch);
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

const TWO_POW_32 = 4294967296;

function sizeError(type: string, expected: string, actual: number) {
  return new Error(`Invalid '${type}' payload: expected ${expected}, got ${actual} bytes`);
}

/** Copies `size` little endian bytes into the scratch buffer in platform byte order. */
function loadScratch(payload: Uint8Array, offset: number, size: number) {
  if (littleEndian) {
    for (let i = 0; i < size; ++i) {
      scratchBytes[i] = payload[offset + i]!;
    }
  } else {
    for (let i = 0; i < size; ++i) {
      scratchBytes[size - 1 - i] = payload[offset + i]!;
    }
  }
}

function readInt64(payload: Uint8Array, offset: number) {
  const lo =
    (payload[offset]! | (payload[offset + 1]! << 8) | (payload[offset + 2]! << 16) | (payload[offset + 3]! << 24)) >>>
    0;
  const hi =
    payload[offset + 4]! | (payload[offset + 5]! << 8) | (payload[offset + 6]! << 16) | (payload[offset + 7]! << 24);
  return hi * TWO_POW_32 + lo;
}

function readUint32(payload: Uint8Array, offset: number) {
  return (
    (payload[offset]! | (payload[offset + 1]! << 8) | (payload[offset + 2]! << 16) | (payload[offset + 3]! << 24)) >>> 0
  );
}

/**
 * Decodes UTF-8 bytes leniently (invalid sequences become U+FFFD, a byte order mark is kept).
 *
 * Short ASCII strings, the common case for names and values, bypass {@link TextDecoder}.
 */
export function decodeUtf8(bytes: Uint8Array, start = 0, end = bytes.length): string {
  const length = end - start;
  if (length <= 32) {
    let ascii = true;
    for (let i = start; i < end; ++i) {
      if (bytes[i]! >= 0x80) {
        ascii = false;
        break;
      }
    }

    if (ascii) {
      let s = "";
      for (let i = start; i < end; ++i) {
        s += String.fromCharCode(bytes[i]!);
      }
      return s;
    }
  }

  return utf8decoder.decode(start === 0 && end === bytes.length ? bytes : bytes.subarray(start, end));
}

/** Decodes a `boolean` payload (1 byte, zero is `false`, anything else is `true`). */
export function decodeBoolean(payload: Uint8Array): boolean {
  if (payload.length !== 1) {
    throw sizeError("boolean", "1 byte", payload.length);
  }

  return payload[0] !== 0;
}

/**
 * Decodes an `int64` payload (8-byte signed) as `number`.
 *
 * Values beyond ±2^53 lose precision (they are rounded to the nearest double);
 * use {@link decodeInt64BigInt} when exact values are needed.
 */
export function decodeInt64(payload: Uint8Array): number {
  if (payload.length !== 8) {
    throw sizeError("int64", "8 bytes", payload.length);
  }

  return readInt64(payload, 0);
}

/** Decodes an `int64` payload (8-byte signed) exactly as `bigint`. */
export function decodeInt64BigInt(payload: Uint8Array): bigint {
  if (payload.length !== 8) {
    throw sizeError("int64", "8 bytes", payload.length);
  }

  return new DataView(payload.buffer, payload.byteOffset, 8).getBigInt64(0, true);
}

/** Decodes a `float` payload (4-byte IEEE-754). */
export function decodeFloat(payload: Uint8Array): number {
  if (payload.length !== 4) {
    throw sizeError("float", "4 bytes", payload.length);
  }

  loadScratch(payload, 0, 4);
  return scratchFloat32[0]!;
}

/** Decodes a `double` payload (8-byte IEEE-754). */
export function decodeDouble(payload: Uint8Array): number {
  if (payload.length !== 8) {
    throw sizeError("double", "8 bytes", payload.length);
  }

  loadScratch(payload, 0, 8);
  return scratchFloat64[0]!;
}

/** Decodes a `string` payload (UTF-8 without a length prefix), see the module notes on invalid UTF-8. */
export function decodeString(payload: Uint8Array): string {
  return decodeUtf8(payload);
}

/** Decodes a `boolean[]` payload (1 byte per element). */
export function decodeBooleanArray(payload: Uint8Array): Array<boolean> {
  const result = new Array<boolean>(payload.length);
  for (let i = 0; i < payload.length; ++i) {
    result[i] = payload[i] !== 0;
  }

  return result;
}

/** Decodes an `int64[]` payload (8 bytes per element) as numbers, with the precision caveat of {@link decodeInt64}. */
export function decodeInt64Array(payload: Uint8Array): Array<number> {
  if (payload.length % 8 !== 0) {
    throw sizeError("int64[]", "a multiple of 8 bytes", payload.length);
  }

  const result = new Array<number>(payload.length / 8);
  for (let i = 0; i < result.length; ++i) {
    result[i] = readInt64(payload, i * 8);
  }

  return result;
}

/** Decodes a `float[]` payload (4 bytes per element). */
export function decodeFloatArray(payload: Uint8Array): Array<number> {
  if (payload.length % 4 !== 0) {
    throw sizeError("float[]", "a multiple of 4 bytes", payload.length);
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const result = new Array<number>(payload.length / 4);
  for (let i = 0; i < result.length; ++i) {
    result[i] = view.getFloat32(i * 4, true);
  }

  return result;
}

/** Decodes a `double[]` payload (8 bytes per element). */
export function decodeDoubleArray(payload: Uint8Array): Array<number> {
  if (payload.length % 8 !== 0) {
    throw sizeError("double[]", "a multiple of 8 bytes", payload.length);
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const result = new Array<number>(payload.length / 8);
  for (let i = 0; i < result.length; ++i) {
    result[i] = view.getFloat64(i * 8, true);
  }

  return result;
}

/**
 * Decodes a `string[]` payload: 4-byte element count, then per element a 4-byte length and UTF-8 bytes.
 *
 * Throws when the count or a length runs past the payload, or when bytes are left over after the
 * last element (WPILib treats the latter as corrupt as well).
 */
export function decodeStringArray(payload: Uint8Array): Array<string> {
  const size = payload.length;
  if (size < 4) {
    throw sizeError("string[]", "at least 4 bytes", size);
  }

  const count = readUint32(payload, 0);
  // every element needs at least its 4-byte length, check before allocating anything
  if (count > (size - 4) / 4) {
    throw new Error(`Invalid 'string[]' payload: ${count} elements do not fit in ${size} bytes`);
  }

  const result = new Array<string>(count);
  let p = 4;
  for (let i = 0; i < count; ++i) {
    if (p + 4 > size) {
      throw new Error(`Invalid 'string[]' payload: element ${i} runs past the end of the payload`);
    }

    const length = readUint32(payload, p);
    p += 4;
    if (length > size - p) {
      throw new Error(`Invalid 'string[]' payload: element ${i} runs past the end of the payload`);
    }

    result[i] = decodeUtf8(payload, p, p + length);
    p += length;
  }

  if (p !== size) {
    throw new Error(`Invalid 'string[]' payload: ${size - p} bytes left over after the last element`);
  }

  return result;
}

/** Returns a copy of the payload, used for `raw` and for every non-standard type. */
function decodeOpaque(payload: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(payload);
}

/**
 * Returns the decoder for a type string.
 *
 * Standard types decode to JavaScript values; `int` and `int[]` are accepted as aliases of
 * `int64` and `int64[]`. Every other type (`raw`, `json`, `msgpack`, `struct:*`, `proto:*`,
 * `structschema`, ...) decodes to a copy of the payload bytes.
 *
 * Look the decoder up once per entry rather than calling {@link decodeValue} for every record.
 */
export function getValueDecoder(type: string): WpiLogValueDecoder {
  switch (type) {
    case "boolean":
      return decodeBoolean;
    case "int64":
    case "int":
      return decodeInt64;
    case "float":
      return decodeFloat;
    case "double":
      return decodeDouble;
    case "string":
      return decodeString;
    case "boolean[]":
      return decodeBooleanArray;
    case "int64[]":
    case "int[]":
      return decodeInt64Array;
    case "float[]":
      return decodeFloatArray;
    case "double[]":
      return decodeDoubleArray;
    case "string[]":
      return decodeStringArray;
    default:
      return decodeOpaque;
  }
}

/**
 * Decodes a payload according to the entry type string, see {@link getValueDecoder}.
 *
 * The result never aliases the payload: opaque types return a copy of the bytes.
 * Throws when the payload size does not match the type.
 */
export function decodeValue(type: string, payload: Uint8Array): WpiLogValue {
  return getValueDecoder(type)(payload);
}
