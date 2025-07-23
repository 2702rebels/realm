import { describe, expect, it } from "vitest";

import { addTimestampedRecord, setValueByPath } from "./utils";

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

  it("does not replace existing property", () => {
    expect(setValueByPath({ a: { b: 50 } }, ["a", "b"], 60, true)).toEqual({ a: { b: 50 } });
  });

  it("merges new property", () => {
    expect(setValueByPath({ a: [0, 1, 2] }, ["b"], "test", true)).toEqual({ a: [0, 1, 2], b: "test" });
  });
});
