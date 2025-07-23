export type Predicate<T> = (t: T) => boolean | undefined | null;

/**
 * Counts number of elements in the sequence.
 */
export function count<T>(source: Iterable<T> | undefined) {
  if (source) {
    if ("length" in source) {
      return source.length as number;
    }

    if ("size" in source) {
      return source.size as number;
    }

    let counter = 0;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    for (const _ of source) {
      counter++;
    }
    return counter;
  }
  return 0;
}

/**
 * Determines whether predicate is `truthy` for some element of the sequence.
 * Returns `false` for empty sequence.
 */
export function some<T>(source: Iterable<T> | undefined, predicate: Predicate<T>) {
  if (source) {
    for (const entry of source) {
      if (predicate(entry)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Determines whether predicate is `truthy` for every element of the sequence.
 * Returns `true` for empty sequence.
 */
export function every<T>(source: Iterable<T> | undefined, predicate: Predicate<T>) {
  if (source) {
    for (const entry of source) {
      if (!predicate(entry)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Returns the first element of the sequence that satisfies the predicate condition.
 * Returns `undefined` if such element cannot be found.
 */
export function find<T>(source: Iterable<T> | undefined, predicate: Predicate<T>) {
  if (source) {
    for (const entry of source) {
      if (predicate(entry)) {
        return entry;
      }
    }
  }
  return undefined;
}

/**
 * Returns the last element of the sequence that satisfies the predicate condition.
 * Returns `undefined` if such element cannot be found.
 */
export function findLast<T>(source: Iterable<T> | undefined, predicate: Predicate<T>) {
  let result: T | undefined;
  if (source) {
    for (const entry of source) {
      if (predicate(entry)) {
        result = entry;
      }
    }
  }
  return result;
}

/**
 * Returns the first element of the sequence.
 * Returns `undefined` for empty sequence.
 */
export function head<T>(source: Iterable<T> | undefined): T | undefined {
  return source ? source[Symbol.iterator]().next().value : undefined;
}

/**
 * Returns the last element of the sequence.
 * Returns `undefined` for empty sequence.
 */
export function tail<T>(source: Iterable<T> | undefined): T | undefined {
  if (source == null) {
    return undefined;
  }

  if (Array.isArray(source)) {
    return source.at(-1);
  }

  let result: T | undefined;
  for (const entry of source) {
    result = entry;
  }
  return result;
}

/**
 * Returns an array populated with the result of the `producer` function
 * applied to each element of the sequence.
 */
export function map<T, V>(
  source: Iterable<T> | undefined,
  producer: (t: T, index: number) => V,
  predicate?: Predicate<T>
) {
  const array: Array<V> = [];
  if (source) {
    let index = 0;
    for (const entry of source) {
      if (predicate == null || predicate(entry)) {
        array.push(producer(entry, index));
        index++;
      }
    }
  }
  return array;
}

/**
 * Returns an array populated by elements of the sequence that satisfy the predicate condition.
 */
export function filter<T>(source: Iterable<T> | undefined, predicate: Predicate<T>) {
  const array: Array<T> = [];
  if (source) {
    for (const entry of source) {
      if (predicate(entry)) {
        array.push(entry);
      }
    }
  }
  return array;
}

/**
 * Returns the "maximum" value across all elements of the sequence
 * using the specified selector function.
 */
export function max<T>(source: Iterable<T> | undefined, selector: (t: T) => number) {
  if (source) {
    let maxValue: number | undefined;
    for (const entry of source) {
      const v = selector(entry);
      if (maxValue == null || maxValue < v) {
        maxValue = v;
      }
    }
    return maxValue;
  }
  return undefined;
}

/**
 * Returns the "minimum" value across all elements of the sequence
 * using the specified selector function.
 */
export function min<T>(source: Iterable<T> | undefined, selector: (t: T) => number) {
  if (source) {
    let minValue: number | undefined;
    for (const entry of source) {
      const v = selector(entry);
      if (minValue == null || minValue > v) {
        minValue = v;
      }
    }
    return minValue;
  }
  return undefined;
}

/**
 * Groups array of items based on the `key` function,
 * optionally sorting items within each group.
 */
export function groupBy<T, K>(source: Iterable<T> | undefined, key: (entry: T) => K, order?: (a: T, b: T) => number) {
  const d = new Map<K, Array<T>>();
  if (source) {
    for (const entry of source) {
      const k = key(entry);
      let bucket = d.get(k);
      if (!bucket) {
        bucket = [];
        d.set(k, bucket);
      }
      bucket.push(entry);
    }

    if (order) {
      d.forEach((items) => items.sort(order));
    }
  }

  return d;
}

/**
 * Groups array of items based on the `key` function,
 * sorting items within each group, and optionally sorting groups.
 */
export function groupBySorted<T, K>(
  source: Iterable<T> | undefined,
  key: (t: T) => K,
  order?: (a: T, b: T) => number,
  orderGroups?: (a: K, b: K) => number
): ReadonlyArray<readonly [K, ReadonlyArray<T>]> {
  const result = Array.from(groupBy(source, key, order));
  return orderGroups ? result.sort((a, b) => orderGroups(a[0], b[0])) : result;
}

/** Increments count associated with the specified by delta. */
export function incrementBy<K>(map: Map<K, number>, key: K, delta = 1) {
  const v = map.get(key);
  map.set(key, v != null ? v + delta : delta);
}

/** Returns an item from the map creating one if necessary. */
export function getOrAdd<K, V>(map: Map<K, V>, key: K, factory: () => V) {
  let value = map.get(key);
  if (!value) {
    value = factory();
    map.set(key, value);
  }
  return value;
}
