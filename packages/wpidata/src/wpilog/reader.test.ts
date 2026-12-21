import { describe, expect, it } from "vitest";

import { createWpiLogDiagnostics } from "./format";
import { iterateWpiLog, readWpiLog, readWpiLogHeader, WpiLogReader, WpiLogRecordDecoder } from "./reader";
import { WpiLogWriter } from "./writer";

import type { WpiLogEntry } from "./format";
import type { WpiLogVisitor } from "./reader";

const encoder = new TextEncoder();

/** Parses space separated hex bytes. */
const hex = (s: string) =>
  new Uint8Array(
    s.trim().length === 0
      ? []
      : s
          .trim()
          .split(/\s+/)
          .map((h) => parseInt(h, 16))
  );

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");

const concat = (...parts: Array<Uint8Array | ArrayLike<number>>) => {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

/** Little endian bytes of an unsigned (or two's complement) integer. */
const le = (value: bigint | number, length: number) => {
  let v = BigInt.asUintN(length * 8, BigInt(value));
  const result = new Uint8Array(length);
  for (let i = 0; i < length; ++i) {
    result[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return result;
};

/** Builds a record with explicit field widths. */
const record = (
  id: number,
  timestamp: bigint | number,
  payload: Uint8Array,
  widths: { id?: number; size?: number; ts?: number; spare?: boolean } = {}
) => {
  const idLength = widths.id ?? 1;
  const sizeLength = widths.size ?? 1;
  const tsLength = widths.ts ?? 1;
  const bits = (idLength - 1) | ((sizeLength - 1) << 2) | ((tsLength - 1) << 4) | (widths.spare ? 0x80 : 0);
  return concat([bits], le(id, idLength), le(payload.length, sizeLength), le(timestamp, tsLength), payload);
};

const lengthPrefixed = (s: string) => {
  const b = encoder.encode(s);
  return concat(le(b.length, 4), b);
};

const startPayload = (id: number, name: string, type: string, metadata = "") =>
  concat([0], le(id, 4), lengthPrefixed(name), lengthPrefixed(type), lengthPrefixed(metadata));
const finishPayload = (id: number) => concat([1], le(id, 4));
const metadataPayload = (id: number, metadata: string) => concat([2], le(id, 4), lengthPrefixed(metadata));

const startRecord = (id: number, name: string, type: string, metadata = "", ts = 0) =>
  record(0, ts, startPayload(id, name, type, metadata), { size: 4, ts: 4 });
const finishRecord = (id: number, ts = 0) => record(0, ts, finishPayload(id));
const metadataRecord = (id: number, metadata: string, ts = 0) =>
  record(0, ts, metadataPayload(id, metadata), { size: 4 });

const HEADER = hex("57 50 49 4c 4f 47 00 01 00 00 00 00");

const headerWith = (extra: Uint8Array, version = 0x0100) =>
  concat(encoder.encode("WPILOG"), le(version, 2), le(extra.length, 4), extra);

/** Visitor recording every event (diagnostics included) as a string, payloads copied as hex. */
const recorder = () => {
  const events: Array<string> = [];
  const visitor: WpiLogVisitor = {
    onStart: (e, ts, offset) =>
      events.push(`start ${e.id} ${e.name} ${e.type} ${JSON.stringify(e.metadata)} @${ts} #${offset}`),
    onFinish: (e, ts, offset) => events.push(`finish ${e.id} ${e.name} @${ts} #${offset}`),
    onMetadata: (e, previous, ts, offset) =>
      events.push(
        `metadata ${e.id} ${e.name} ${JSON.stringify(previous)}>${JSON.stringify(e.metadata)} @${ts} #${offset}`
      ),
    onData: (e, ts, payload, offset) => events.push(`data ${e.id} ${e.name} @${ts} #${offset} [${toHex(payload)}]`),
    onDiagnostic: (kind, offset, id) => events.push(`! ${kind} #${offset} ${id}`),
  };
  return { events, visitor };
};

const readAll = (data: Uint8Array) => {
  const { events, visitor } = recorder();
  const result = readWpiLog(data, visitor);
  return { events, result };
};

/** Frames raw records of a complete buffer. */
const frame = (data: Uint8Array) => {
  const records: Array<{ id: number; ts: number; payload: Array<number>; offset: number }> = [];
  const decoder = new WpiLogRecordDecoder((id, ts, payload, offset) =>
    records.push({ id, ts, payload: [...payload], offset })
  );
  decoder.push(data);
  return { records, decoder };
};

/** Mulberry32 seeded PRNG. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A log exercising most features: writer output followed by hand-made records. */
const sampleLog = () => {
  const writer = new WpiLogWriter({ extraHeader: '{"session":"ñ"}' });
  const b = writer.start("/b", "boolean", "", 1);
  const d = writer.start("/d", "double", '{"unit":"m"}', 2);
  const s = writer.start("/s", "string[]", "", 3);
  const r = writer.start("/r", "raw", "", 4);
  writer.appendBoolean(b, true, 10);
  writer.appendDouble(d, 1.25, 11);
  writer.appendStringArray(s, ["a", "ñ€"], 2 ** 33);
  writer.appendRaw(
    r,
    new Uint8Array(300).map((_, i) => i),
    2 ** 50
  );
  writer.setMetadata(d, '{"unit":"ft"}', 12);
  writer.appendDouble(d, -2, 5);
  writer.finish(b, 13);
  writer.appendRaw(r, new Uint8Array(0), 14);
  const written = writer.flush();
  return concat(
    written,
    // reuse ID 1 with another name and type
    startRecord(b, "/b2", "int64", "", 15),
    record(b, 16, le(-7n, 8)),
    // data for an unknown ID, spare bit, unknown control type, truncated control
    record(77, 17, hex("01")),
    record(d, 18, le(0, 8), { spare: true }),
    record(0, 19, hex("09")),
    record(0, 20, hex("00 01")),
    // negative 8-byte timestamp
    record(d, -1n, le(0, 8), { ts: 8 }),
    finishRecord(r, 21)
  );
};

describe("header", () => {
  it("reads the 12-byte header without extra string", () => {
    expect(readWpiLogHeader(HEADER)).toEqual({ version: 0x0100, extraHeader: "", size: 12 });
    const { result, events } = readAll(HEADER);
    expect(result).toMatchObject({ header: { size: 12 }, offset: 12, pending: 0, records: 0 });
    expect(events).toEqual([]);
  });

  it("reads the extra header string", () => {
    const json = JSON.stringify({ id: "ñ€😀", windows: [1, 2] });
    const data = headerWith(encoder.encode(json));
    expect(readWpiLogHeader(data)).toEqual({
      version: 0x0100,
      extraHeader: json,
      size: 12 + encoder.encode(json).length,
    });
  });

  it("accepts any minor version of major version 1", () => {
    expect(readWpiLogHeader(headerWith(new Uint8Array(0), 0x0105))?.version).toBe(0x0105);
  });

  it("reports invalid UTF-8 in the extra header", () => {
    const { events, result } = readAll(headerWith(hex("61 ff")));
    expect(result.header?.extraHeader).toBe("a�");
    expect(events).toEqual(["! invalidUtf8 #0 0"]);
  });

  it("allows retry after a header diagnostic callback throws and honours stop at the header", () => {
    const header = headerWith(hex("61 ff"));
    const bytes = concat(header, startRecord(1, "x", "double"));
    let fail = true;
    const reader = new WpiLogReader({
      onDiagnostic() {
        if (fail) throw new Error("visitor");
        reader.stop();
      },
    });
    reader.push(bytes.subarray(0, 5));
    expect(() => reader.push(bytes.subarray(5))).toThrow("visitor");
    expect(reader.offset).toBe(0);
    expect(reader.header).toBeUndefined();
    fail = false;
    reader.push(bytes);
    expect(reader.offset).toBe(header.length);
    expect(reader.getEntry(1)).toBeUndefined();
    reader.push(bytes.subarray(reader.offset));
    expect(reader.getEntry(1)?.name).toBe("x");
  });

  it("rejects a bad magic", () => {
    expect(() => readWpiLogHeader(encoder.encode("WPILOX\x00\x01\x00\x00\x00\x00"))).toThrow(/magic/);
    // detected from the first byte already
    expect(() => readWpiLogHeader(hex("00"))).toThrow(/magic/);
    expect(() => readWpiLog(encoder.encode("hello world, this is not a log"), {})).toThrow(/magic/);
  });

  it("rejects an unsupported major version", () => {
    expect(() => readWpiLogHeader(headerWith(new Uint8Array(0), 0x0200))).toThrow(/version 2\.0/);
    expect(() => readWpiLogHeader(headerWith(new Uint8Array(0), 0x0001))).toThrow(/version 0\.1/);
  });

  it("returns undefined for input shorter than the header", () => {
    for (let n = 0; n < 12; ++n) {
      expect(readWpiLogHeader(HEADER.subarray(0, n))).toBeUndefined();
    }
    const data = headerWith(encoder.encode("extra"));
    expect(readWpiLogHeader(data.subarray(0, data.length - 1))).toBeUndefined();
    expect(readAll(data.subarray(0, 14)).result).toMatchObject({ header: undefined, offset: 0, pending: 14 });
  });

  it("reads a header split across chunks", () => {
    const data = concat(headerWith(encoder.encode('{"a":1}')), record(0, 1, finishPayload(5)));
    for (let split = 0; split <= data.length; ++split) {
      const { events, visitor } = recorder();
      const reader = new WpiLogReader(visitor);
      reader.push(data.subarray(0, split));
      reader.push(data.subarray(split));
      expect(reader.header?.extraHeader).toBe('{"a":1}');
      expect(events).toEqual(["! unknownFinish #19 5"]);
    }
  });

  it("keeps throwing after an invalid header", () => {
    const reader = new WpiLogReader({});
    expect(() => reader.push(hex("57 50 58"))).toThrow(/magic/);
    expect(() => reader.push(HEADER)).toThrow(/magic/);
  });
});

describe("spec examples", () => {
  // the spec lists the type bytes as `69 6e 74 66 64` but labels them `int64`, which is `69 6e 74 36 34`
  const start = hex("20 00 1a 40 42 0f 00 01 00 00 00 04 00 00 00 74 65 73 74 05 00 00 00 69 6e 74 36 34 00 00 00 00");
  const data = hex("20 01 08 40 42 0f 03 00 00 00 00 00 00 00");
  const finish = hex("20 00 05 40 42 0f 01 01 00 00 00");
  const setMetadata = hex("20 00 18 40 42 0f 02 01 00 00 00 0f 00 00 00 7b 22 73 6f 75 72 63 65 22 3a 22 4e 54 22 7d");

  it("frames the 14-byte int64 record", () => {
    const { records } = frame(concat(HEADER, data));
    expect(records).toEqual([{ id: 1, ts: 1000000, payload: [3, 0, 0, 0, 0, 0, 0, 0], offset: 12 }]);
  });

  it("decodes Start, data, Set Metadata and Finish", () => {
    const { events, result } = readAll(concat(HEADER, start, data, setMetadata, finish));
    expect(events).toEqual([
      'start 1 test int64 "" @1000000 #12',
      "data 1 test @1000000 #44 [03 00 00 00 00 00 00 00]",
      'metadata 1 test "">"{\\"source\\":\\"NT\\"}" @1000000 #58',
      "finish 1 test @1000000 #88",
    ]);
    expect(result).toMatchObject({ offset: 99, pending: 0, records: 4, entries: [] });
  });
});

describe("record framing", () => {
  it("decodes every field width", () => {
    const cases: Array<[number, number, bigint | number, number, number]> = [];
    // [id, idLength, timestamp, tsLength, sizeLength]
    for (const [id, idLength] of [
      [1, 1],
      [255, 1],
      [256, 2],
      [65535, 2],
      [65536, 3],
      [16777215, 3],
      [16777216, 4],
      [4294967295, 4],
      [1, 4],
    ] as const) {
      cases.push([id, idLength, 1, 1, 1]);
    }
    for (const [ts, tsLength] of [
      [0, 1],
      [255, 1],
      [256, 2],
      [65536, 3],
      [2 ** 32 - 1, 4],
      [2 ** 32, 5],
      [2 ** 32 + 1, 5],
      [2 ** 40, 6],
      [2 ** 48, 7],
      [2 ** 53 - 1, 7],
      [2 ** 53 - 1, 8],
      [5, 8],
    ] as const) {
      cases.push([2, 1, ts, tsLength, 1]);
    }
    for (const sizeLength of [1, 2, 3, 4]) {
      cases.push([3, 1, 7, 1, sizeLength]);
    }

    for (const [id, idLength, ts, tsLength, sizeLength] of cases) {
      const payload = hex("aa bb");
      const { records } = frame(
        concat(HEADER, record(id, ts, payload, { id: idLength, ts: tsLength, size: sizeLength }))
      );
      expect(records).toEqual([{ id, ts: Number(ts), payload: [0xaa, 0xbb], offset: 12 }]);
    }
  });

  it("decodes payload sizes at the width boundaries", () => {
    for (const [size, sizeLength] of [
      [0, 1],
      [255, 1],
      [256, 2],
      [65535, 2],
      [65536, 3],
    ] as const) {
      const payload = new Uint8Array(size).map((_, i) => i * 7);
      const { records } = frame(concat(HEADER, record(1, 1, payload, { size: sizeLength }), record(2, 2, hex("01"))));
      expect(records.length).toBe(2);
      expect(records[0]!.payload).toEqual([...payload]);
      expect(records[1]!.offset).toBe(12 + 1 + 1 + sizeLength + 1 + size);
    }
  });

  it("decodes negative 8-byte timestamps", () => {
    const { records } = frame(
      concat(HEADER, record(1, -1n, hex(""), { ts: 8 }), record(1, -(2n ** 40n), hex(""), { ts: 8 }))
    );
    expect(records.map((r) => r.ts)).toEqual([-1, -(2 ** 40)]);
  });

  it("decodes records with the spare bit set and reports it", () => {
    const { events } = readAll(
      concat(HEADER, startRecord(1, "a", "boolean"), record(1, 5, hex("01"), { spare: true }))
    );
    expect(events.slice(1)).toEqual(["! spareBit #47 1", "data 1 a @5 #47 [01]"]);
  });

  it("reports a record declaring a 4 GiB payload on short input as incomplete", () => {
    const data = concat(HEADER, record(1, 1, hex("01")), hex("0c 01 ff ff ff ff 01 00 01 02 03"));
    const { records, decoder } = frame(data);
    expect(records.length).toBe(1);
    expect(decoder.offset).toBe(17);
    expect(decoder.pending).toBe(11);
    // more bytes keep it pending without allocating the declared size
    decoder.push(new Uint8Array(1000));
    expect(decoder.pending).toBe(1011);
    expect(readWpiLog(data, {})).toMatchObject({ offset: 17, pending: 11, records: 1 });
  });

  it("supports stop and continuing from the offset", () => {
    const data = concat(HEADER, record(1, 1, hex("01")), record(1, 2, hex("02")), record(1, 3, hex("03")));
    const seen: Array<number> = [];
    const decoder: WpiLogRecordDecoder = new WpiLogRecordDecoder((_, ts) => {
      seen.push(ts);
      if (ts === 2) decoder.stop();
    });
    decoder.push(data.subarray(0, 18));
    decoder.push(data.subarray(18));
    expect(seen).toEqual([1, 2]);
    expect(decoder.offset).toBe(22);
    expect(decoder.pending).toBe(0);
    decoder.push(data.subarray(decoder.offset));
    expect(seen).toEqual([1, 2, 3]);
    expect(decoder.offset).toBe(data.length);
  });
  it("leaves a resumable offset when a callback throws", () => {
    const data = concat(HEADER, record(1, 1, hex("01")), record(1, 2, hex("02")), record(1, 3, hex("03")));
    for (const split of [14, 17, 20, data.length]) {
      const seen: Array<number> = [];
      let fail = true;
      const decoder = new WpiLogRecordDecoder((_, ts) => {
        if (ts === 2 && fail) {
          fail = false;
          throw new Error("callback failed");
        }
        seen.push(ts);
      });
      expect(() => {
        decoder.push(data.subarray(0, split));
        decoder.push(data.subarray(split));
      }).toThrow("callback failed");
      expect(decoder.offset).toBe(17);
      expect(decoder.pending).toBe(0);
      decoder.push(data.subarray(decoder.offset));
      expect(seen).toEqual([1, 2, 3]);
    }
  });
});

describe("entry lifecycle", () => {
  it("restores the prior entry when a replacement Start fails", () => {
    const original = concat(HEADER, startRecord(1, "original", "double"));
    const replacement = startRecord(1, "replacement", "string");
    let fail = true;
    const reader = new WpiLogReader({
      onStart(entry) {
        if (entry.name === "replacement" && fail) throw new Error("replaced");
      },
    });
    reader.push(original);
    const entry = reader.getEntry(1);
    expect(() => reader.push(replacement)).toThrow("replaced");
    expect(reader.getEntry(1)).toBe(entry);
    expect(reader.offset).toBe(original.length);
    fail = false;
    reader.push(replacement);
    expect(reader.getEntry(1)?.name).toBe("replacement");
  });

  it.each(["onStart", "onMetadata", "onFinish"] as const)("rolls back the entry table after a failed %s", (kind) => {
    const writer = new WpiLogWriter();
    const id = writer.start("x", "double", "a");
    writer.setMetadata(id, "b", 10);
    writer.finish(id, 20);
    const bytes = writer.flush();
    const seen: Array<string> = [];
    let fail = true;
    const reader = new WpiLogReader({
      [kind]: (entry: WpiLogEntry, previous: string | number) => {
        if (fail) throw new Error("visitor");
        seen.push(kind === "onMetadata" ? String(previous) : entry.metadata);
      },
    });
    expect(() => reader.push(bytes)).toThrow("visitor");
    const state = reader.saveState();
    expect(state.entries.map((e) => e.metadata)).toEqual(kind === "onStart" ? [] : [kind === "onFinish" ? "b" : "a"]);
    fail = false;
    reader.push(bytes.subarray(state.offset));
    expect(seen).toEqual([kind === "onFinish" ? "b" : "a"]);
    expect(reader.diagnostics).toEqual(createWpiLogDiagnostics());
    expect(reader.offset).toBe(bytes.length);
  });

  it("reuses an ID after Finish with a different name and type", () => {
    const { events, result } = readAll(
      concat(
        HEADER,
        startRecord(1, "a", "double"),
        record(1, 1, le(0, 8)),
        finishRecord(1, 2),
        startRecord(1, "b", "string", "m", 3),
        record(1, 4, encoder.encode("x"))
      )
    );
    expect(events.map((e) => e.replace(/ #\d+/, ""))).toEqual([
      'start 1 a double "" @0',
      "data 1 a @1 [00 00 00 00 00 00 00 00]",
      "finish 1 a @2",
      'start 1 b string "m" @3',
      "data 1 b @4 [78]",
    ]);
    expect(result.entries).toEqual([{ id: 1, name: "b", type: "string", metadata: "m" }]);
  });

  it("starts the same name again under a new ID", () => {
    const { events } = readAll(
      concat(HEADER, startRecord(1, "/t", "int64"), finishRecord(1, 1), startRecord(2, "/t", "int64", "", 2))
    );
    expect(events.map((e) => e.replace(/ #\d+/, ""))).toEqual([
      'start 1 /t int64 "" @0',
      "finish 1 /t @1",
      'start 2 /t int64 "" @2',
    ]);
  });

  it("finishes the open entry implicitly on a duplicate Start", () => {
    const first = startRecord(3, "a", "int64");
    const { events, result } = readAll(concat(HEADER, first, startRecord(3, "b", "double", "", 9)));
    const offset = 12 + first.length;
    expect(events).toEqual([
      'start 3 a int64 "" @0 #12',
      `! duplicateStart #${offset} 3`,
      `finish 3 a @9 #${offset}`,
      `start 3 b double "" @9 #${offset}`,
    ]);
    expect(result.diagnostics.duplicateStart).toBe(1);
  });

  it("skips Finish, Set Metadata and data for unknown IDs", () => {
    const { events, result } = readAll(
      concat(
        HEADER,
        finishRecord(4),
        metadataRecord(5, "x"),
        record(6, 1, hex("01")),
        record(65536, 1, hex("01"), { id: 3 })
      )
    );
    expect(events).toEqual([
      "! unknownFinish #12 4",
      "! unknownSetMetadata #21 5",
      "! unknownEntry #38 6",
      "! unknownEntry #43 65536",
    ]);
    expect(result.diagnostics).toMatchObject({ unknownFinish: 1, unknownSetMetadata: 1, unknownEntry: 2 });
  });

  it("skips data after Finish", () => {
    const { events } = readAll(concat(HEADER, startRecord(1, "a", "raw"), finishRecord(1), record(1, 1, hex("01"))));
    expect(events.at(-1)).toMatch(/^! unknownEntry #\d+ 1$/);
  });

  it("skips unknown control types and malformed control records", () => {
    const malformed = [
      record(0, 1, hex("")), // empty
      record(0, 1, hex("07 01 00 00 00")), // unknown type
      record(0, 1, startPayload(1, "abc", "int64").subarray(0, 16)), // shorter than 17
      record(0, 1, startPayload(1, "abc", "int64").subarray(0, 20)), // name runs past
      record(0, 1, concat(startPayload(1, "abc", "int64").subarray(0, 24), le(9, 4))), // metadata runs past
      record(0, 1, concat([0], le(1, 4), le(0xffffffff, 4), le(0, 8))), // huge name length
      record(0, 1, startPayload(0, "zero", "int64")), // Start for ID 0
      record(0, 1, hex("01 01 00 00")), // Finish too short
      record(0, 1, hex("01 01 00 00 00 00")), // Finish too long
      record(0, 1, hex("02 01 00 00 00 05 00 00")), // Set Metadata too short
      record(0, 1, hex("02 01 00 00 00 05 00 00 00 61")), // Set Metadata runs past
    ];
    const { events, result } = readAll(
      concat(HEADER, startRecord(1, "a", "int64"), ...malformed, record(1, 2, le(1, 8)))
    );
    expect(result.diagnostics).toMatchObject({ invalidControl: 10, unknownControlType: 1 });
    // entry 1 survives all of it
    expect(events.at(-1)).toMatch(/^data 1 a @2 /);
    expect(result.entries.map((e) => e.name)).toEqual(["a"]);
  });

  it("tolerates trailing bytes after Start and Set Metadata", () => {
    const { events } = readAll(
      concat(
        HEADER,
        record(0, 1, concat(startPayload(1, "a", "raw", "m"), hex("ff ff"))),
        record(0, 2, concat(metadataPayload(1, "n"), hex("ff")))
      )
    );
    expect(events.map((e) => e.replace(/ #\d+/, ""))).toEqual(['start 1 a raw "m" @1', 'metadata 1 a "m">"n" @2']);
  });

  it("decodes invalid UTF-8 in names leniently and reports it", () => {
    const payload = concat([0], le(1, 4), le(2, 4), hex("61 ff"), lengthPrefixed("raw"), lengthPrefixed(""));
    const { events } = readAll(concat(HEADER, record(0, 1, payload)));
    expect(events).toEqual(["! invalidUtf8 #12 1", 'start 1 a� raw "" @1 #12']);
  });

  it("accepts data earlier than its Start and Start records out of order", () => {
    const { events } = readAll(
      concat(
        HEADER,
        startRecord(1, "a", "boolean", "", 1000),
        record(1, 10, hex("01")),
        startRecord(2, "b", "boolean", "", 5)
      )
    );
    expect(events.map((e) => e.replace(/ #\d+/, ""))).toEqual([
      'start 1 a boolean "" @1000',
      "data 1 a @10 [01]",
      'start 2 b boolean "" @5',
    ]);
  });

  it("keeps the entry object for the lifetime and updates metadata in place", () => {
    const entries: Array<object> = [];
    readWpiLog(
      concat(HEADER, startRecord(1, "a", "raw", "x"), metadataRecord(1, "y"), record(1, 1, hex("")), finishRecord(1)),
      {
        onStart: (e) => entries.push(e),
        onMetadata: (e) => entries.push(e),
        onData: (e) => entries.push(e),
        onFinish: (e) => entries.push(e),
      }
    );
    expect(new Set(entries).size).toBe(1);
    expect(entries[0]).toEqual({ id: 1, name: "a", type: "raw", metadata: "y" });
  });

  it("keeps large IDs in the table", () => {
    const { events } = readAll(
      concat(
        HEADER,
        startRecord(4294967295, "big", "raw"),
        record(4294967295, 1, hex("01"), { id: 4 }),
        finishRecord(4294967295)
      )
    );
    expect(events.map((e) => e.replace(/ #\d+/, ""))).toEqual([
      'start 4294967295 big raw "" @0',
      "data 4294967295 big @1 [01]",
      "finish 4294967295 big @0",
    ]);
  });
});

describe("streaming", () => {
  const log = sampleLog();
  const reference = readAll(log);

  it("has a meaningful reference", () => {
    expect(reference.result.pending).toBe(0);
    expect(reference.result.diagnostics).toMatchObject({
      unknownEntry: 1,
      spareBit: 1,
      unknownControlType: 1,
      invalidControl: 1,
    });
    expect(reference.events.filter((e) => e.startsWith("data")).length).toBe(9);
  });

  it("produces the same events for every two-chunk split", () => {
    for (let split = 0; split <= log.length; ++split) {
      const { events, visitor } = recorder();
      const reader = new WpiLogReader(visitor);
      reader.push(log.subarray(0, split));
      reader.push(log.subarray(split));
      expect(events).toEqual(reference.events);
      expect(reader.offset).toBe(log.length);
      expect(reader.pending).toBe(0);
    }
  });

  it("produces the same events byte by byte", () => {
    const { events, visitor } = recorder();
    const reader = new WpiLogReader(visitor);
    for (let i = 0; i < log.length; ++i) {
      reader.push(log.subarray(i, i + 1));
      expect(reader.offset + reader.pending).toBe(i + 1);
    }
    expect(events).toEqual(reference.events);
  });

  it("produces the same events for random chunk sizes and reused chunk buffers", () => {
    const next = random(7);
    for (let round = 0; round < 50; ++round) {
      const { events, visitor } = recorder();
      const reader = new WpiLogReader(visitor);
      const buffer = new Uint8Array(64);
      for (let p = 0; p < log.length;) {
        const n = Math.min(log.length - p, 1 + Math.floor(next() * 64));
        buffer.set(log.subarray(p, p + n));
        reader.push(buffer.subarray(0, n));
        // the reader must not keep references to the caller's buffer
        buffer.fill(0xee);
        p += n;
      }
      expect(events).toEqual(reference.events);
    }
  });

  it("reports the resume offset of every truncation and completes when fed the tail", () => {
    const { records, decoder } = frame(log);
    const header = decoder.header!.size;
    const ends = [header, ...records.map((r, i) => records[i + 1]?.offset ?? log.length)];

    for (let length = 0; length <= log.length; ++length) {
      const { events, visitor } = recorder();
      const reader = new WpiLogReader(visitor);
      reader.push(log.subarray(0, length));
      const expected = length < header ? 0 : ends.filter((e) => e <= length).at(-1)!;
      expect(reader.offset).toBe(expected);
      expect(reader.pending).toBe(length - expected);

      const truncated = readWpiLog(log.subarray(0, length), {});
      expect(truncated.offset).toBe(expected);
      expect(truncated.pending).toBe(length - expected);

      reader.push(log.subarray(length));
      expect(events).toEqual(reference.events);
    }
  });

  it("resumes from a saved state in a new reader", () => {
    for (let length = 0; length <= log.length; length += 3) {
      const first = recorder();
      const reader = new WpiLogReader(first.visitor);
      reader.push(log.subarray(0, length));
      const state = JSON.parse(JSON.stringify(reader.saveState()));

      const second = recorder();
      const resumed = new WpiLogReader(second.visitor, { state });
      resumed.push(log.subarray(state.offset));
      expect([...first.events, ...second.events]).toEqual(reference.events);
      expect(resumed.getEntries()).toEqual(readWpiLog(log, {}).entries);
    }
  });

  it("validates the resume state", () => {
    expect(() => new WpiLogReader({}, { state: { offset: 20, entries: [] } })).toThrow(/header/);
    expect(
      () =>
        new WpiLogReader({}, { state: { header: { version: 256, extraHeader: "", size: 12 }, offset: 4, entries: [] } })
    ).toThrow(/header/);
  });

  it("serves payloads that straddle chunks correctly", () => {
    const payload = new Uint8Array(1000).map((_, i) => (i * 13) & 0xff);
    const data = concat(HEADER, startRecord(1, "r", "raw"), record(1, 1, payload, { size: 2 }));
    for (const split of [40, 41, 42, 500, data.length - 1]) {
      const received: Array<Array<number>> = [];
      const reader = new WpiLogReader({ onData: (_, __, p) => received.push([...p]) });
      reader.push(data.subarray(0, split));
      reader.push(data.subarray(split));
      expect(received).toEqual([[...payload]]);
    }
  });
});

describe("convenience", () => {
  const log = sampleLog();

  it("iterates the same events as the visitor", () => {
    const reference = readAll(log).events.filter((e) => !e.startsWith("!"));
    const events = [...iterateWpiLog(log)].map((e) => {
      switch (e.kind) {
        case "start":
          return `start ${e.entry.id} ${e.entry.name} ${e.entry.type} ${JSON.stringify(e.entry.metadata)} @${e.timestamp} #${e.offset}`;
        case "finish":
          return `finish ${e.entry.id} ${e.entry.name} @${e.timestamp} #${e.offset}`;
        case "metadata":
          return `metadata ${e.entry.id} ${e.entry.name} ${JSON.stringify(e.previous)}>${JSON.stringify(e.metadata)} @${e.timestamp} #${e.offset}`;
        case "data":
          return `data ${e.entry.id} ${e.entry.name} @${e.timestamp} #${e.offset} [${toHex(e.payload)}]`;
      }
    });
    expect(events).toEqual(reference);
  });

  it("snapshots each metadata revision, including data events across batches", () => {
    const writer = new WpiLogWriter();
    const id = writer.start("x", "boolean", "a");
    for (let i = 0; i < 1024; i++) writer.appendBoolean(id, true, i);
    writer.setMetadata(id, "b", 1024);
    writer.appendBoolean(id, false, 1025);
    writer.setMetadata(id, "c", 1026);
    writer.finish(id, 1027);
    const events = [...iterateWpiLog(writer.flush())];
    expect(events.slice(-5).map((e) => e.entry.metadata)).toEqual(["a", "b", "b", "c", "c"]);
    expect(events[0]?.entry.metadata).toBe("a");
  });

  it("iterates lazily across batches with payloads aliasing the input", () => {
    const writer = new WpiLogWriter();
    const id = writer.start("x", "int64");
    for (let i = 0; i < 5000; ++i) {
      writer.appendInt64(id, i, i);
    }
    const data = writer.flush();
    const payloads: Array<Uint8Array> = [];
    let count = 0;
    for (const event of iterateWpiLog(data)) {
      if (event.kind === "data") {
        payloads.push(event.payload);
        count++;
      }
    }
    expect(count).toBe(5000);
    expect(payloads.every((p, i) => p.buffer === data.buffer && p[0] === (i & 0xff))).toBe(true);
  });

  it("ignores a truncated tail when iterating", () => {
    const events = [...iterateWpiLog(log.subarray(0, log.length - 3))];
    expect(events.length).toBe([...iterateWpiLog(log)].length - 1);
  });

  it("reads just the header and the first records", () => {
    const first = readWpiLog(log, {}, { maxRecords: 3 });
    expect(first).toMatchObject({ records: 3, stopped: true });
    expect(first.entries.map((e) => e.name)).toEqual(["/b", "/d", "/s"]);
    expect(first.pending).toBe(log.length - first.offset);

    const headerOnly = readWpiLog(log, {}, { maxRecords: 0 });
    expect(headerOnly).toMatchObject({ records: 0, stopped: true, offset: headerOnly.header!.size });

    const all = readWpiLog(log, {}, { maxRecords: 1e9 });
    expect(all).toMatchObject({ stopped: false, pending: 0 });
  });
});

describe("robustness", () => {
  it("never throws or hangs on random bytes after a valid header", () => {
    const next = random(42);
    for (let round = 0; round < 500; ++round) {
      const body = new Uint8Array(Math.floor(next() * 2000)).map(() => Math.floor(next() * 256));
      const data = concat(HEADER, body);
      const result = readWpiLog(data, { onData: () => {}, onDiagnostic: () => {} });
      expect(result.offset + result.pending).toBe(data.length);

      const reader = new WpiLogReader({});
      for (let p = 0; p < data.length; p += 97) {
        reader.push(data.subarray(p, p + 97));
      }
      expect(reader.offset).toBe(result.offset);
    }
  });

  it("never throws on random mutations of a valid log", () => {
    const log = sampleLog();
    const next = random(1234);
    for (let round = 0; round < 500; ++round) {
      const data = log.slice();
      const header = readWpiLogHeader(data)!.size;
      for (let k = 0; k < 1 + Math.floor(next() * 8); ++k) {
        data[header + Math.floor(next() * (data.length - header))] = Math.floor(next() * 256);
      }
      const result = readWpiLog(data, { onDiagnostic: () => {} });
      expect(result.offset + result.pending).toBe(data.length);
    }
  });

  it("decodes a zero-filled tail as malformed control records", () => {
    const { result } = readAll(concat(HEADER, new Uint8Array(40)));
    expect(result).toMatchObject({ offset: 52, pending: 0, records: 10 });
    expect(result.diagnostics.invalidControl).toBe(10);
  });
});

describe("payload size limit", () => {
  const LIMIT = 32;
  const good = [startRecord(1, "a", "raw"), record(1, 1, new Uint8Array(LIMIT).fill(7)), record(1, 2, hex("01"))];
  const corruptAt = concat(HEADER, ...good).length;

  /** Valid records, a record declaring 1000 bytes, then more valid-looking records. */
  const corruptLog = () =>
    concat(HEADER, ...good, hex("04 01 e8 03 03"), new Uint8Array(200).fill(0x55), record(1, 4, hex("01")));

  it("halts at a record declaring a larger payload and reports it once", () => {
    const { events, visitor } = recorder();
    const reader = new WpiLogReader(visitor, { maxPayloadSize: LIMIT });
    reader.push(corruptLog());
    const second = concat(HEADER, ...good.slice(0, 2)).length;
    expect(events).toEqual([
      'start 1 a raw "" @0 #12',
      `data 1 a @1 #${second - LIMIT - 4} [${toHex(new Uint8Array(LIMIT).fill(7))}]`,
      `data 1 a @2 #${second} [01]`,
      `! payloadTooLarge #${corruptAt} 1`,
    ]);
    expect(reader).toMatchObject({ halted: true, offset: corruptAt, pending: 0 });
    expect(reader.diagnostics.payloadTooLarge).toBe(1);

    // nothing is buffered or decoded afterwards
    reader.push(record(1, 5, hex("01")));
    reader.push(new Uint8Array(1 << 16));
    expect(events.length).toBe(4);
    expect(reader).toMatchObject({ halted: true, offset: corruptAt, pending: 0 });
    expect((reader as unknown as { decoder: { carry: Uint8Array } }).decoder.carry.length).toBeLessThan(1024);
  });

  it("halts the same way for every chunking, without growing the buffer", () => {
    const data = corruptLog();
    for (const size of [1, 2, 3, 5, 7, 64]) {
      let records = 0;
      const decoder = new WpiLogRecordDecoder(() => records++, { maxPayloadSize: LIMIT });
      for (let p = 0; p < data.length; p += size) {
        decoder.push(data.subarray(p, p + size));
        // at most one record header (up to 13 bytes) and its payload
        expect(decoder.pending).toBeLessThan(13 + LIMIT);
      }
      decoder.push(new Uint8Array(1 << 20));
      expect(records).toBe(3);
      expect(decoder).toMatchObject({ halted: true, offset: corruptAt, pending: 0 });
      expect((decoder as unknown as { carry: Uint8Array }).carry.length).toBeLessThanOrEqual(256);
    }
  });

  it("decodes a payload of exactly the limit", () => {
    const data = concat(HEADER, ...good);
    const result = readWpiLog(data, {}, { maxPayloadSize: LIMIT });
    expect(result).toMatchObject({ halted: false, records: 3, offset: data.length, pending: 0 });
    expect(readWpiLog(data, {}, { maxPayloadSize: LIMIT - 1 })).toMatchObject({ halted: true, records: 1 });
    // control records are subject to the limit too (this Start payload has 21 bytes)
    expect(readWpiLog(data, {}, { maxPayloadSize: 20 })).toMatchObject({ halted: true, records: 0, offset: 12 });
  });

  it("reports the halt in the one-shot result and when iterating", () => {
    const data = corruptLog();
    const result = readWpiLog(data, {}, { maxPayloadSize: LIMIT });
    expect(result).toMatchObject({ halted: true, records: 3, offset: corruptAt, pending: data.length - corruptAt });
    expect(result.diagnostics.payloadTooLarge).toBe(1);
    expect(readWpiLog(data, {})).toMatchObject({ halted: false });

    const kinds: Array<string> = [];
    const events = [...iterateWpiLog(data, { maxPayloadSize: LIMIT, onDiagnostic: (kind) => kinds.push(kind) })];
    expect(events.map((e) => e.kind)).toEqual(["start", "data", "data"]);
    expect(kinds).toEqual(["payloadTooLarge"]);
  });

  it("restores a halted reader from its saved state", () => {
    const data = corruptLog();
    const reader = new WpiLogReader({}, { maxPayloadSize: LIMIT });
    reader.push(data);
    const state = JSON.parse(JSON.stringify(reader.saveState())) as ReturnType<WpiLogReader["saveState"]>;
    expect(state).toMatchObject({ offset: corruptAt, halted: true });

    const events: Array<number> = [];
    const restored = new WpiLogReader({ onData: (_, ts) => events.push(ts) }, { state });
    expect(restored.halted).toBe(true);
    restored.push(record(1, 9, hex("01")));
    expect(events).toEqual([]);
    expect(restored.offset).toBe(corruptAt);

    // a state saved before the halt is not halted
    expect(new WpiLogReader({}).saveState()).not.toHaveProperty("halted");
  });

  it("rejects an extra header longer than the limit without buffering it", () => {
    const data = concat(headerWith(new Uint8Array(100)), record(1, 1, hex("01")));
    const decoder = new WpiLogRecordDecoder(() => {}, { maxPayloadSize: 64 });
    expect(() => decoder.push(data.subarray(0, 12))).toThrow(/exceeds the payload size limit/);
    expect(() => readWpiLog(data, {}, { maxPayloadSize: 100 })).not.toThrow();
  });
});

describe("corruption", () => {
  it("decodes a zero tail as control records and finds its start by stopping at the first diagnostic", () => {
    const writer = new WpiLogWriter();
    const id = writer.start("/d", "double");
    for (let i = 0; i < 10; ++i) {
      writer.appendDouble(id, i, 1000 + i);
    }
    const good = writer.flush();
    const data = concat(good, new Uint8Array(4096));

    // without precautions the zeros are consumed as 1024 empty control records
    const all = readWpiLog(data, { onDiagnostic: () => {} });
    expect(all).toMatchObject({ offset: data.length, pending: 0 });
    expect(all.diagnostics.invalidControl).toBe(1024);

    // the recipe from the module documentation, fed in chunks
    let end: number | undefined;
    const values: Array<number> = [];
    const reader: WpiLogReader = new WpiLogReader({
      onData: (_, timestamp) => values.push(timestamp),
      onDiagnostic(kind, offset) {
        if (kind === "invalidControl" && end === undefined) {
          end = offset;
          reader.stop();
        }
      },
    });
    for (let p = 0; p < data.length && end === undefined; p += 100) {
      reader.push(data.subarray(p, p + 100));
    }
    expect(end).toBe(good.length);
    expect(values.length).toBe(10);
  });
});
