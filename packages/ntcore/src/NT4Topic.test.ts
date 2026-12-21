import { describe, expect, it } from "vitest";

import { NT4Topic } from "./NT4Topic";

describe("NT4Topic", () => {
  it("maps type names to type codes, unknown types are raw", () => {
    expect(new NT4Topic(1, "/a", "boolean").typeCode).toBe(0);
    expect(new NT4Topic(1, "/a", "double").typeCode).toBe(1);
    expect(new NT4Topic(1, "/a", "int").typeCode).toBe(2);
    expect(new NT4Topic(1, "/a", "float").typeCode).toBe(3);
    expect(new NT4Topic(1, "/a", "string").typeCode).toBe(4);
    expect(new NT4Topic(1, "/a", "json").typeCode).toBe(4);
    expect(new NT4Topic(1, "/a", "raw").typeCode).toBe(5);
    expect(new NT4Topic(1, "/a", "struct:Pose2d").typeCode).toBe(5);
    expect(new NT4Topic(1, "/a", "double[]").typeCode).toBe(17);
  });

  describe("canAccept", () => {
    const cases: Array<[string, Array<unknown>, Array<unknown>]> = [
      ["boolean", [true, false], [0, "true", null, undefined, [true]]],
      ["double", [0, 1.5, -2, NaN], ["1", true, null, [1]]],
      ["float", [0, 1.5, -2], ["1", true, null]],
      ["int", [0, 5, -7], [1.5, "1", NaN, null]],
      ["string", ["", "abc"], [1, null, ["a"], {}]],
      ["json", ["{}", '{"a":1}'], [{ a: 1 }, [1], 1, null]],
      ["boolean[]", [[], [true, false]], [[1], true, null, [true, "x"]]],
      ["double[]", [[], [1, 2.5]], [[1, "2"], 1, null]],
      ["float[]", [[], [1, 2.5]], [["2"], 1]],
      ["int[]", [[], [1, -2]], [[1.5], 1, [1, "2"]]],
      ["string[]", [[], ["a", "b"]], [[1], "a", ["a", null]]],
      ["raw", [new Uint8Array([1]), new ArrayBuffer(2), new DataView(new ArrayBuffer(3))], [1, "a", null, {}, [1]]],
      ["struct:Pose2d", [new Uint8Array([1])], [1, "a", {}]],
      ["msgpack", [new Uint8Array()], [true, null, [2]]],
    ];

    it.each(cases)("%s", (type, accepted, rejected) => {
      const topic = new NT4Topic(1, "/t", type);
      for (const value of accepted) {
        expect(topic.canAccept(value), `${type} accepts ${String(value)}`).toBe(true);
      }
      for (const value of rejected) {
        expect(topic.canAccept(value), `${type} rejects ${String(value)}`).toBe(false);
      }
    });
  });

  it("merges properties, null deletes", () => {
    const topic = new NT4Topic(1, "/t", "double", { persistent: true, retained: true, custom: 1 });
    topic.mergeProperties({ retained: null as unknown as boolean, custom: 2, cached: false });
    expect(topic.properties).toEqual({ persistent: true, custom: 2, cached: false });
  });

  it("defaults properties to an empty object and keeps pubuid", () => {
    const topic = new NT4Topic(7, "/t", "double", undefined, 9);
    expect(topic.properties).toEqual({});
    expect(topic.uid).toBe(7);
    expect(topic.pubuid).toBe(9);
  });

  it("updates retained value when timestamp is newer or equal", () => {
    const topic = new NT4Topic(1, "/t", "double");
    topic.updateRetainedValue(1, 100);
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([1, 100]);
    topic.updateRetainedValue(2, 99);
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([1, 100]);
    topic.updateRetainedValue(3, 100);
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([3, 100]);
    topic.updateRetainedValue(4, 101);
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([4, 101]);
  });

  it("removes retained value except the default", () => {
    const topic = new NT4Topic(1, "/t", "double");
    topic.updateRetainedValue(1, 0);
    topic.removeRetainedValue();
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([1, 0]);

    topic.updateRetainedValue(2, 5);
    topic.removeRetainedValue();
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([undefined, undefined]);

    // removing nothing keeps nothing
    topic.removeRetainedValue();
    expect(topic.retainedTimestamp).toBeUndefined();
  });

  it("resets retained timestamp to 1 except the default", () => {
    const topic = new NT4Topic(1, "/t", "double");
    topic.resetRetainedTimestamp();
    expect(topic.retainedTimestamp).toBeUndefined();

    topic.updateRetainedValue(1, 0);
    topic.resetRetainedTimestamp();
    expect(topic.retainedTimestamp).toBe(0);

    topic.updateRetainedValue(2, 1);
    topic.resetRetainedTimestamp();
    expect(topic.retainedTimestamp).toBe(1);

    topic.updateRetainedValue(3, 12345);
    topic.resetRetainedTimestamp();
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([3, 1]);
  });
});
