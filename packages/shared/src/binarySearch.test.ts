import { describe, expect, it } from "vitest";

import { binarySearch } from "./binarySearch";

describe("binary search", () => {
  it("in empty array", () => {
    expect(binarySearch<number>([], 0, (a, b) => a - b)).toEqual(-1);
  });

  it("non-existent element in array without duplicates", () => {
    expect(binarySearch<number>([1, 2, 3, 4, 6, 7, 8, 9], 5, (a, b) => a - b)).toEqual(~4);
  });

  it("non-existent element in array with duplicates", () => {
    expect(binarySearch<number>([1, 2, 3, 4, 4, 6, 6, 7, 8, 9], 5, (a, b) => a - b)).toEqual(~5);
  });

  it("element in array without duplicates", () => {
    expect(binarySearch<number>([1, 2, 3, 4, 5, 6, 7, 8, 9], 5, (a, b) => a - b)).toEqual(4);
  });

  it("element in array with duplicates", () => {
    const result = binarySearch<number>([1, 2, 3, 4, 5, 5, 5, 5, 6, 7, 8, 9], 5, (a, b) => a - b);
    expect(result).toBeGreaterThanOrEqual(4);
    expect(result).toBeLessThanOrEqual(7);
  });
});
