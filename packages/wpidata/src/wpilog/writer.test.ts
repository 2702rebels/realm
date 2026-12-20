import { describe, expect, it } from "vitest";

import { readWpiLog, WpiLogReader } from "./reader";
import { decodeInt64BigInt, decodeValue } from "./values";
import { WpiLogWriter } from "./writer";

import type { WpiLogVisitor } from "./reader";

const hex = (s: string) =>
  new Uint8Array(
    s
      .trim()
      .split(/\s+/)
      .map((h) => parseInt(h, 16))
  );
const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");

const concat = (parts: Array<Uint8Array>) => {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

/** Mulberry32 seeded PRNG. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Visitor recording events as strings, keyed by entry name rather than ID. */
const recorder = () => {
  const events: Array<string> = [];
  const visitor: WpiLogVisitor = {
    onStart: (e, ts) => events.push(`start ${e.name} ${e.type} ${e.metadata} @${ts}`),
    onFinish: (e, ts) => events.push(`finish ${e.name} @${ts}`),
    onMetadata: (e, _, ts) => events.push(`metadata ${e.name} ${e.metadata} @${ts}`),
    onData: (e, ts, payload) => events.push(`data ${e.name} @${ts} ${toHex(payload)}`),
    onDiagnostic: (kind) => events.push(`! ${kind}`),
  };
  return { events, visitor };
};

describe("writer output", () => {
  it("writes the 12-byte header", () => {
    expect(toHex(new WpiLogWriter().flush())).toBe("57 50 49 4c 4f 47 00 01 00 00 00 00");
  });

  it("writes the extra header string", () => {
    const json = JSON.stringify({ id: "ñ" });
    const bytes = new WpiLogWriter({ extraHeader: json }).flush();
    expect(toHex(bytes.subarray(8, 12))).toBe("0b 00 00 00");
    expect(new TextDecoder().decode(bytes.subarray(12))).toBe(json);
  });

  it("writes the spec examples byte for byte", () => {
    const writer = new WpiLogWriter();
    writer.flush();

    const id = writer.start("test", "int64", "", 1000000);
    expect(id).toBe(1);
    expect(writer.flush()).toEqual(
      hex("20 00 1a 40 42 0f 00 01 00 00 00 04 00 00 00 74 65 73 74 05 00 00 00 69 6e 74 36 34 00 00 00 00")
    );

    writer.appendInt64(id, 3, 1000000);
    expect(writer.flush()).toEqual(hex("20 01 08 40 42 0f 03 00 00 00 00 00 00 00"));

    writer.setMetadata(id, '{"source":"NT"}', 1000000);
    expect(writer.flush()).toEqual(
      hex("20 00 18 40 42 0f 02 01 00 00 00 0f 00 00 00 7b 22 73 6f 75 72 63 65 22 3a 22 4e 54 22 7d")
    );

    writer.finish(id, 1000000);
    expect(writer.flush()).toEqual(hex("20 00 05 40 42 0f 01 01 00 00 00"));
  });

  it("uses minimal field widths", () => {
    const widths = (ts: number, size: number) => {
      const writer = new WpiLogWriter();
      const id = writer.start("x", "raw");
      writer.flush();
      writer.appendRaw(id, new Uint8Array(size), ts);
      const bits = writer.flush()[0]!;
      return [(bits & 3) + 1, ((bits >> 2) & 3) + 1, ((bits >> 4) & 7) + 1];
    };

    expect(widths(0, 0)).toEqual([1, 1, 1]);
    expect(widths(255, 255)).toEqual([1, 1, 1]);
    expect(widths(256, 256)).toEqual([1, 2, 2]);
    expect(widths(65535, 65535)).toEqual([1, 2, 2]);
    expect(widths(65536, 65536)).toEqual([1, 3, 3]);
    expect(widths(2 ** 24, 2 ** 24)).toEqual([1, 4, 4]);
    expect(widths(2 ** 32 - 1, 0)).toEqual([1, 1, 4]);
    expect(widths(2 ** 32, 0)).toEqual([1, 1, 5]);
    expect(widths(2 ** 40, 0)).toEqual([1, 1, 6]);
    expect(widths(2 ** 48, 0)).toEqual([1, 1, 7]);
    expect(widths(Number.MAX_SAFE_INTEGER, 0)).toEqual([1, 1, 7]);
  });

  it("uses minimal entry ID widths", () => {
    const writer = new WpiLogWriter();
    let id = 0;
    for (let i = 0; i < 256; ++i) {
      id = writer.start(`e${i}`, "boolean");
    }
    expect(id).toBe(256);
    writer.flush();
    writer.appendBoolean(255, true, 0);
    writer.appendBoolean(256, true, 0);
    expect(toHex(writer.flush())).toBe("00 ff 01 00 01 01 00 01 01 00 01");
  });

  it("reuses the ID of a finished name like WPILib", () => {
    const writer = new WpiLogWriter();
    const a = writer.start("a", "double");
    const b = writer.start("b", "double");
    writer.finish(a);
    expect(writer.start("a", "string")).toBe(a);
    // still open: a duplicate name gets a new ID
    const c = writer.start("b", "double");
    expect(c).toBe(3);
    expect(writer.start("c", "double")).toBe(4);
    writer.finish(b);
    writer.finish(c);
    // the name maps to its most recent ID
    expect(writer.start("b", "double")).toBe(c);
  });

  it("returns the whole log in one piece or in chunks", () => {
    const write = (writer: WpiLogWriter, take: (writer: WpiLogWriter) => void) => {
      const id = writer.start("x", "double");
      for (let i = 0; i < 10000; ++i) {
        writer.appendDouble(id, i / 3, i * 20000);
        if (i % 777 === 0) take(writer);
      }
      writer.finish(id, 2e8);
    };

    const single = new WpiLogWriter({ initialCapacity: 16 });
    write(single, () => {});
    expect(single.pending).toBe(single.size);
    const whole = single.flush();
    expect(whole.length).toBe(single.size);
    expect(single.pending).toBe(0);

    const chunks: Array<Uint8Array> = [];
    const chunked = new WpiLogWriter();
    write(chunked, (w) => chunks.push(w.flush()));
    chunks.push(chunked.flush());
    expect(concat(chunks)).toEqual(whole);
    expect(chunked.size).toBe(whole.length);
  });
});

describe("writer validation", () => {
  it("rejects operations on entries that are not started", () => {
    const writer = new WpiLogWriter();
    expect(() => writer.appendDouble(1, 1, 0)).toThrow(/not started/);
    const id = writer.start("x", "double");
    expect(writer.isOpen(id)).toBe(true);
    writer.finish(id);
    expect(writer.isOpen(id)).toBe(false);
    expect(() => writer.appendDouble(id, 1, 0)).toThrow(/not started/);
    expect(() => writer.finish(id)).toThrow(/not started/);
    expect(() => writer.setMetadata(id, "")).toThrow(/not started/);
    expect(() => writer.appendRaw(0, new Uint8Array(1), 0)).toThrow(/not started/);
  });

  it("rejects invalid timestamps", () => {
    const writer = new WpiLogWriter();
    const id = writer.start("x", "double");
    for (const ts of [-1, 1.5, NaN, Infinity, 2 ** 53]) {
      expect(() => writer.appendDouble(id, 0, ts)).toThrow(/Timestamp/);
      expect(() => writer.start("y", "double", "", ts)).toThrow(/Timestamp/);
      expect(() => writer.finish(id, ts)).toThrow(/Timestamp/);
    }
  });

  it("rejects empty names and types", () => {
    const writer = new WpiLogWriter();
    expect(() => writer.start("", "double")).toThrow(/name/);
    expect(() => writer.start("x", "")).toThrow(/Type/);
  });

  it("rejects int64 values outside the range", () => {
    const writer = new WpiLogWriter();
    const id = writer.start("x", "int64");
    expect(() => writer.appendInt64(id, 1.5, 0)).toThrow(/int64/);
    expect(() => writer.appendInt64(id, 2 ** 63, 0)).toThrow(/int64/);
    expect(() => writer.appendInt64(id, 2n ** 63n, 0)).toThrow(/int64/);
    expect(() => writer.appendInt64Array(id, [1, NaN], 0)).toThrow(/int64/);
  });

  it("rejects payloads larger than 4 GiB minus 1", () => {
    const writer = new WpiLogWriter();
    const id = writer.start("x", "double[]");
    const huge = { length: 2 ** 29 } as ArrayLike<number>;
    expect(() => writer.appendDoubleArray(id, huge, 0)).toThrow(/exceeds the maximum/);
    expect(() => writer.appendBooleanArray(id, { length: 2 ** 32 } as ArrayLike<boolean>, 0)).toThrow(
      /exceeds the maximum/
    );
  });

  it("does not write anything for a rejected operation", () => {
    const writer = new WpiLogWriter();
    const id = writer.start("x", "int64");
    const size = writer.size;
    expect(() => writer.appendInt64(id, 0.5, 0)).toThrow();
    expect(() => writer.appendInt64Array(id, [1, 2, 0.5], 0)).toThrow();
    expect(writer.size).toBe(size);
  });
});

describe("round trip", () => {
  it("round-trips every type", () => {
    const writer = new WpiLogWriter({ extraHeader: '{"k":"v"}' });
    const ids = {
      raw: writer.start("raw", "raw"),
      boolean: writer.start("boolean", "boolean"),
      int64: writer.start("int64", "int64"),
      float: writer.start("float", "float"),
      double: writer.start("double", "double"),
      string: writer.start("string", "string", '{"m":1}'),
      booleanArray: writer.start("boolean[]", "boolean[]"),
      int64Array: writer.start("int64[]", "int64[]"),
      floatArray: writer.start("float[]", "float[]"),
      doubleArray: writer.start("double[]", "double[]"),
      stringArray: writer.start("string[]", "string[]"),
      struct: writer.start("pose", "struct:Pose2d"),
    };

    writer.appendRaw(ids.raw, new Uint8Array([1, 2, 3]), 1);
    writer.appendRaw(ids.raw, new Uint8Array(0), 2);
    writer.appendBoolean(ids.boolean, true, 3);
    writer.appendBoolean(ids.boolean, false, 4);
    writer.appendInt64(ids.int64, -42, 5);
    writer.appendInt64(ids.int64, 2n ** 62n + 1n, 6);
    writer.appendInt64(ids.int64, -(2 ** 60), 7);
    writer.appendFloat(ids.float, 0.5, 8);
    writer.appendDouble(ids.double, -Math.E, 9);
    writer.appendString(ids.string, "", 10);
    writer.appendString(ids.string, "héllo €😀", 11);
    writer.appendBooleanArray(ids.booleanArray, [], 12);
    writer.appendBooleanArray(ids.booleanArray, [true, false, true], 13);
    writer.appendInt64Array(ids.int64Array, [1, -1, 2n ** 40n], 14);
    writer.appendFloatArray(ids.floatArray, new Float32Array([1.5, -2]), 15);
    writer.appendDoubleArray(ids.doubleArray, [0.1, 1e300], 16);
    writer.appendStringArray(ids.stringArray, [], 17);
    writer.appendStringArray(ids.stringArray, ["", "a", "ñ€😀"], 18);
    writer.appendRaw(ids.struct, new Uint8Array(24), 19);

    const values: Array<[string, number, unknown]> = [];
    let big: bigint | undefined;
    const result = readWpiLog(writer.flush(), {
      onData: (entry, ts, payload) => {
        values.push([entry.name, ts, decodeValue(entry.type, payload)]);
        if (ts === 6) big = decodeInt64BigInt(payload);
      },
    });

    expect(result.header?.extraHeader).toBe('{"k":"v"}');
    expect(result.entries.find((e) => e.name === "string")?.metadata).toBe('{"m":1}');
    expect(big).toBe(2n ** 62n + 1n);
    expect(values).toEqual([
      ["raw", 1, new Uint8Array([1, 2, 3])],
      ["raw", 2, new Uint8Array(0)],
      ["boolean", 3, true],
      ["boolean", 4, false],
      ["int64", 5, -42],
      ["int64", 6, 2 ** 62],
      ["int64", 7, -(2 ** 60)],
      ["float", 8, 0.5],
      ["double", 9, -Math.E],
      ["string", 10, ""],
      ["string", 11, "héllo €😀"],
      ["boolean[]", 12, []],
      ["boolean[]", 13, [true, false, true]],
      ["int64[]", 14, [1, -1, 2 ** 40]],
      ["float[]", 15, [1.5, -2]],
      ["double[]", 16, [0.1, 1e300]],
      ["string[]", 17, []],
      ["string[]", 18, ["", "a", "ñ€😀"]],
      ["pose", 19, new Uint8Array(24)],
    ]);
  });

  it("round-trips a large generated log with interleaved Start and Finish", () => {
    const next = random(99);
    const types = ["boolean", "int64", "double", "string", "double[]", "raw"] as const;
    const writer = new WpiLogWriter({ extraHeader: "generated" });
    const expected: Array<string> = [];
    const chunks: Array<Uint8Array> = [];
    const open: Array<{ id: number; name: string; type: (typeof types)[number] }> = [];
    let serial = 0;
    let records = 0;

    const startOne = (ts: number) => {
      const type = types[Math.floor(next() * types.length)]!;
      const name = `/entry/${serial++ % 70}`;
      const metadata = next() < 0.5 ? "" : JSON.stringify({ serial });
      open.push({ id: writer.start(name, type, metadata, ts), name, type });
      expected.push(`start ${name} ${type} ${metadata} @${ts}`);
      records++;
    };

    for (let i = 0; i < 50; ++i) {
      startOne(0);
    }

    while (records < 200000) {
      const ts = Math.floor(next() * 2 ** 40);
      const r = next();
      if (r < 0.002 && open.length > 1) {
        const [entry] = open.splice(Math.floor(next() * open.length), 1);
        writer.finish(entry!.id, ts);
        expected.push(`finish ${entry!.name} @${ts}`);
        records++;
        startOne(ts);
      } else if (r < 0.003) {
        const entry = open[Math.floor(next() * open.length)]!;
        const metadata = `m${records}`;
        writer.setMetadata(entry.id, metadata, ts);
        expected.push(`metadata ${entry.name} ${metadata} @${ts}`);
        records++;
      } else {
        const entry = open[Math.floor(next() * open.length)]!;
        let size: number;
        switch (entry.type) {
          case "boolean":
            writer.appendBoolean(entry.id, next() < 0.5, ts);
            size = 1;
            break;
          case "int64":
            writer.appendInt64(entry.id, Math.floor((next() - 0.5) * 2 ** 50), ts);
            size = 8;
            break;
          case "double":
            writer.appendDouble(entry.id, next(), ts);
            size = 8;
            break;
          case "string":
            size = Math.floor(next() * 300);
            writer.appendString(entry.id, "s".repeat(size), ts);
            break;
          case "double[]":
            writer.appendDoubleArray(entry.id, [next(), next()], ts);
            size = 16;
            break;
          case "raw":
            size = Math.floor(next() * 70000);
            writer.appendRaw(entry.id, new Uint8Array(size), ts);
            break;
        }
        expected.push(`data ${entry.name} @${ts} #${size}`);
        records++;
      }

      if (writer.pending > 1 << 20) {
        chunks.push(writer.flush());
      }
    }
    chunks.push(writer.flush());

    // compare framing (record sizes) and lifecycle through a chunk-fed reader
    const events: Array<string> = [];
    let previous = -1;
    const reader = new WpiLogReader({
      onStart: (e, ts) => events.push(`start ${e.name} ${e.type} ${e.metadata} @${ts}`),
      onFinish: (e, ts) => events.push(`finish ${e.name} @${ts}`),
      onMetadata: (e, _, ts) => events.push(`metadata ${e.name} ${e.metadata} @${ts}`),
      onData: (e, ts, payload, offset) => {
        events.push(`data ${e.name} @${ts} #${payload.length}`);
        previous = offset;
      },
      onDiagnostic: (kind) => events.push(`! ${kind}`),
    });
    for (const chunk of chunks) {
      for (let p = 0; p < chunk.length; p += 65521) {
        reader.push(chunk.subarray(p, p + 65521));
      }
    }

    expect(previous).toBeGreaterThan(0);
    expect(reader.pending).toBe(0);
    expect(reader.diagnostics.unknownEntry).toBe(0);
    expect(events).toEqual(expected);
    expect(reader.offset).toBe(chunks.reduce((n, c) => n + c.length, 0));
  });

  it("round-trips a log through the visitor events", () => {
    const writer = new WpiLogWriter();
    const a = writer.start("a", "string", "x", 5);
    writer.appendString(a, "one", 6);
    writer.setMetadata(a, "y", 7);
    writer.finish(a, 8);
    const b = writer.start("a", "double", "", 9);
    writer.appendDouble(b, 2, 10);

    const { events, visitor } = recorder();
    readWpiLog(writer.flush(), visitor);
    expect(events).toEqual([
      "start a string x @5",
      "data a @6 6f 6e 65",
      "metadata a y @7",
      "finish a @8",
      "start a double  @9",
      "data a @10 00 00 00 00 00 00 00 40",
    ]);
  });
});
