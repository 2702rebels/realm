/**
 * Performs binary search for `value` in the sorted `array`.
 * Returns an index of the first exact match or a negative value
 * representing a bitwise complement of the insertion index.
 *
 * @param array sorted array
 * @param value value
 * @param comparer value comparer to establish order
 * @param transform optional transformer for array values
 * @returns A positive index on match or a negative bitwise complement of the insertion index
 */
export function binarySearch<T, V = T>(
  array: ArrayLike<T>,
  value: V,
  comparer: (a: V, b: V) => number,
  transform?: (v: T) => V
) {
  let i = 0;
  let j = array.length - 1;
  while (i <= j) {
    const m = (i + j) >>> 1;
    const v = array[m]; // value at mid point
    if (v == null) {
      throw new Error(`Unexpected nullish value at index ${m}`);
    }

    const r = comparer(value, transform ? transform(v) : (v as V));
    if (r > 0) {
      i = m + 1;
    } else if (r < 0) {
      j = m - 1;
    } else {
      return m;
    }
  }
  return -i - 1;
}
