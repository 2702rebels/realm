import { describe, expect, it } from "vitest";

import {
  addTimestampedRecord,
  getTimestampedRecord,
  pruneTimestampedRecords,
  setValueByPath,
  toDataView,
  toUint8Array,
} from "./utils";

import type { DataChannelRecord, DataTypeImpl } from "./abstractions";

const record = (timestamp: number, value: DataTypeImpl): DataChannelRecord<DataTypeImpl> => ({
  timestamp,
  value,
});

describe("addTimestampedRecord", () => {
  it("adds to empty array", () => {
    const records: Array<DataChannelRecord<DataTypeImpl>> = [];
    expect(addTimestampedRecord(records, 100, 42)).toEqual(0);
    expect(records).toEqual([record(100, 42)]);
  });

  it("adds zero timestamp", () => {
    const records = [record(100, 42)];
    expect(addTimestampedRecord(records, 0, 0)).toEqual(0);
    expect(records).toEqual([record(0, 0), record(100, 42)]);
  });

  it("replaces zero timestamp", () => {
    const records = [record(0, 0), record(100, 42)];
    expect(addTimestampedRecord(records, 0, 1)).toEqual(0);
    expect(records).toEqual([record(0, 1), record(100, 42)]);
  });

  it("adds one timestamp", () => {
    const records = [record(100, 42)];
    expect(addTimestampedRecord(records, 1, 1)).toEqual(0);
    expect(records).toEqual([record(1, 1), record(100, 42)]);
  });

  it("replaces one timestamp", () => {
    const records = [record(1, 0), record(100, 42)];
    expect(addTimestampedRecord(records, 1, 1)).toEqual(0);
    expect(records).toEqual([record(1, 1), record(100, 42)]);
  });

  it("adds one timestamp when zero is present", () => {
    const records = [record(0, 0), record(100, 42)];
    expect(addTimestampedRecord(records, 1, 1)).toEqual(1);
    expect(records).toEqual([record(0, 0), record(1, 1), record(100, 42)]);
  });

  it("replaces one timestamp when zero is present", () => {
    const records = [record(0, 0), record(1, 0), record(100, 42)];
    expect(addTimestampedRecord(records, 1, 1)).toEqual(1);
    expect(records).toEqual([record(0, 0), record(1, 1), record(100, 42)]);
  });

  it("adds to the head", () => {
    const records = [record(0, 0), record(1, 1), record(100, 40), record(102, 42)];
    expect(addTimestampedRecord(records, 103, 43)).toEqual(4);
    expect(records).toEqual([record(0, 0), record(1, 1), record(100, 40), record(102, 42), record(103, 43)]);
  });

  it("adds to the middle", () => {
    const records = [record(0, 0), record(1, 1), record(100, 40), record(102, 42)];
    expect(addTimestampedRecord(records, 101, 41)).toEqual(3);
    expect(records).toEqual([record(0, 0), record(1, 1), record(100, 40), record(101, 41), record(102, 42)]);
  });

  it("adds to the tail", () => {
    const records = [record(102, 42)];
    expect(addTimestampedRecord(records, 100, 41)).toEqual(0);
    expect(records).toEqual([record(100, 41), record(102, 42)]);
  });

  it("replaces existing", () => {
    const records = [record(0, 0), record(1, 1), record(100, 40), record(102, 42)];
    expect(addTimestampedRecord(records, 100, 41)).toEqual(2);
    expect(records).toEqual([record(0, 0), record(1, 1), record(100, 41), record(102, 42)]);
  });
});

describe("setValueByPath", () => {
  it("only traverses own properties and leaves inherited fields untouched", () => {
    const inherited = { drive: { x: 2 } };
    const record = Object.create(inherited);
    setValueByPath(record, ["drive", "x"], 7);
    setValueByPath(record, ["toString"], 8, true);
    expect(inherited.drive.x).toBe(2);
    expect(record).toEqual({ drive: { x: 7 }, toString: 8 });
  });

  it("sets immediate property", () => {
    expect(setValueByPath({}, ["a"], 100)).toEqual({ a: 100 });
  });

  it("updates immediate property", () => {
    expect(setValueByPath({ a: 50 }, ["a"], 100)).toEqual({ a: 100 });
  });

  it("merges immediate property", () => {
    expect(setValueByPath({ a: 50 }, ["c"], 100)).toEqual({ a: 50, c: 100 });
  });

  it("sets nested property", () => {
    expect(setValueByPath({}, ["a", "b"], 100)).toEqual({ a: { b: 100 } });
  });

  it("updates sets nested property", () => {
    expect(setValueByPath({ a: { b: 50 } }, ["a", "b"], 100)).toEqual({ a: { b: 100 } });
  });

  it("merges nested property", () => {
    expect(setValueByPath({ a: { b: 50 } }, ["c", "d"], 100)).toEqual({ a: { b: 50 }, c: { d: 100 } });
  });

  it("replaces a value in the way of a nested property", () => {
    expect(setValueByPath({ a: 50 }, ["a", "b"], 100)).toEqual({ a: { b: 100 } });
    expect(setValueByPath({ a: null }, ["a", "b", "c"], 100)).toEqual({ a: { b: { c: 100 } } });
  });

  it("does not replace a value in the way of a nested property when inserting", () => {
    expect(setValueByPath({ a: 50 }, ["a", "b"], 100, true)).toEqual({ a: 50 });
  });

  it("does not replace existing property", () => {
    expect(setValueByPath({ a: { b: 50 } }, ["a", "b"], 60, true)).toEqual({ a: { b: 50 } });
  });

  it("merges new property", () => {
    expect(setValueByPath({ a: [0, 1, 2] }, ["b"], "test", true)).toEqual({ a: [0, 1, 2], b: "test" });
  });
});

describe("getTimestampedRecord", () => {
  it("returns nothing for an empty array", () => {
    expect(getTimestampedRecord([], 100)).toEqual([undefined, -1]);
  });

  it("returns the latest record at or before the timestamp", () => {
    const records = [record(0, 0), record(1, 1), record(100, 40), record(102, 42)];
    expect(getTimestampedRecord(records, 100)).toEqual([record(100, 40), 2]);
    expect(getTimestampedRecord(records, 101)).toEqual([record(100, 40), 2]);
    expect(getTimestampedRecord(records, 1000)).toEqual([record(102, 42), 3]);
  });

  it("falls back to special records for timestamps before regular records", () => {
    expect(getTimestampedRecord([record(1, 1), record(100, 40)], 50)).toEqual([record(1, 1), 0]);
    expect(getTimestampedRecord([record(100, 40)], 50)).toEqual([undefined, -1]);
  });

  it("returns special records only for their exact timestamps", () => {
    const records = [record(0, 0), record(1, 1), record(100, 40)];
    expect(getTimestampedRecord(records, 0)).toEqual([record(0, 0), 0]);
    expect(getTimestampedRecord(records, 1)).toEqual([record(1, 1), 1]);
    expect(getTimestampedRecord([record(1, 1)], 1)).toEqual([record(1, 1), 0]);
    expect(getTimestampedRecord([record(100, 40)], 0)).toEqual([undefined, -1]);
    expect(getTimestampedRecord([record(0, 0), record(100, 40)], 1)).toEqual([undefined, -1]);
  });
});

describe("pruneTimestampedRecords", () => {
  const sample = () => [record(0, 0), record(1, 1), record(100, 1), record(200, 2), record(300, 3), record(400, 4)];

  it("keeps everything without limits", () => {
    expect(pruneTimestampedRecords(sample())).toEqual(sample());
  });

  it("applies maximum size, special records do not count", () => {
    expect(pruneTimestampedRecords(sample(), 2)).toEqual([record(0, 0), record(1, 1), record(300, 3), record(400, 4)]);
    expect(pruneTimestampedRecords(sample(), 4)).toEqual(sample());
    expect(pruneTimestampedRecords(sample(), 10)).toEqual(sample());
  });

  it("applies the time window", () => {
    expect(pruneTimestampedRecords(sample(), undefined, 250)).toEqual([
      record(0, 0),
      record(1, 1),
      record(300, 3),
      record(400, 4),
    ]);
    expect(pruneTimestampedRecords(sample(), undefined, 50)).toEqual(sample());
  });

  it("keeps the most recent record even if it is outside the window", () => {
    expect(pruneTimestampedRecords(sample(), undefined, 1000)).toEqual([record(0, 0), record(1, 1), record(400, 4)]);
  });

  it("applies both limits", () => {
    expect(pruneTimestampedRecords(sample(), 3, 350)).toEqual([record(0, 0), record(1, 1), record(400, 4)]);
    expect(pruneTimestampedRecords(sample(), 1, 50)).toEqual([record(0, 0), record(1, 1), record(400, 4)]);
  });

  it("keeps arrays with only special records", () => {
    expect(pruneTimestampedRecords([record(0, 0), record(1, 1)], 0, 1000)).toEqual([record(0, 0), record(1, 1)]);
  });
});

describe("toDataView", () => {
  const buffer = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]).buffer;

  it("returns a data view as is", () => {
    const view = new DataView(buffer, 2);
    expect(toDataView(view)).toBe(view);
  });

  it("wraps an array buffer", () => {
    const view = toDataView(buffer);
    expect([view.byteOffset, view.byteLength, view.getUint8(0)]).toEqual([0, 8, 0]);
  });

  it("wraps a typed array view with a non-zero offset", () => {
    const view = toDataView(new Uint8Array(buffer, 3, 4));
    expect([view.byteOffset, view.byteLength, view.getUint8(0), view.getUint8(3)]).toEqual([3, 4, 3, 6]);
    const view16 = toDataView(new Uint16Array(buffer, 2, 2));
    expect([view16.byteOffset, view16.byteLength, view16.getUint8(0)]).toEqual([2, 4, 2]);
  });

  it("throws on other values", () => {
    expect(() => toDataView("abc")).toThrow(`Parameter of type 'string' cannot be wrapped into DataView`);
  });
});

describe("toUint8Array", () => {
  const buffer = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]).buffer;

  it("returns a Uint8Array as is", () => {
    const array = new Uint8Array(buffer, 1, 2);
    expect(toUint8Array(array)).toBe(array);
  });

  it("wraps an array buffer", () => {
    expect(toUint8Array(buffer)).toEqual(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
  });

  it("wraps views with a non-zero offset", () => {
    expect(toUint8Array(new DataView(buffer, 3, 2))).toEqual(new Uint8Array([3, 4]));
    expect(toUint8Array(new Uint16Array(buffer, 4, 2))).toEqual(new Uint8Array([4, 5, 6, 7]));
    expect(toUint8Array(new DataView(buffer, 3, 2)).buffer).toBe(buffer);
  });

  it("throws on other values", () => {
    expect(() => toUint8Array(42)).toThrow(`Parameter of type 'number' cannot be represented as Uint8Array`);
    expect(() => toUint8Array(null)).toThrow(`Parameter of type 'object' cannot be represented as Uint8Array`);
  });
});
