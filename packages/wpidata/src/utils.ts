import type { DataChannelRecord, DataTypeImpl, StructuredDataOptions } from "./abstractions";

/** Preserve every bit while keeping ordinary telemetry numeric and JSON-compatible. */
export function formatInt64(value: bigint, mode?: StructuredDataOptions["int64"]) {
  const numeric = Number(value);
  return mode === "number" || Number.isSafeInteger(numeric) ? numeric : value.toString();
}

/** Constructs the {@link DataView} from the buffer source. */
export function toDataView(source: unknown) {
  if (source instanceof DataView) {
    return source;
  }

  if (source instanceof ArrayBuffer) {
    return new DataView(source);
  }

  if (ArrayBuffer.isView(source)) {
    return new DataView(source.buffer, source.byteOffset, source.byteLength);
  }

  throw new Error(`Parameter of type '${typeof source}' cannot be wrapped into DataView`);
}

/** Returns the specified buffer source as {@link Uint8Array} view. */
export function toUint8Array(source: unknown) {
  if (source instanceof ArrayBuffer) {
    return new Uint8Array(source);
  }

  if (ArrayBuffer.isView(source)) {
    return source instanceof Uint8Array ? source : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }

  throw new Error(`Parameter of type '${typeof source}' cannot be represented as Uint8Array`);
}

/**
 * Adds timestamped record to an array of records.
 *
 * The `records` array is assumed to be sorted by the timestamp in ascending order,
 * earlier records have smaller indices.
 *
 * @returns the index at which the record has been inserted or updated
 */
export function addTimestampedRecord<T extends DataTypeImpl>(
  records: Array<DataChannelRecord<T>>,
  timestamp: number,
  value: T
): number {
  if (records.length === 0) {
    records.push({
      timestamp,
      value,
    });

    return 0;
  }

  // records must be sorted by the timestamp in ascending order
  // timestamps of 0 and 1 are special, representing "weak" (set default)
  // and "strong" (set while disconnected) timestamps; otherwise we
  // expect timestamps to be generally newer than existing data

  const tail = records[0]!;
  let index = 0;

  if (timestamp === 0) {
    // replace value at timestamp zero
    if (tail.timestamp === 0) {
      tail.value = value;
    } else {
      records.unshift({
        timestamp,
        value,
      });
    }
  } else if (timestamp === 1) {
    if (tail.timestamp === 1) {
      tail.value = value;
    } else if (tail.timestamp === 0) {
      index = 1;
      if (records.length === 1) {
        records.push({
          timestamp,
          value,
        });
      } else if (records[1]!.timestamp === 1) {
        records[1]!.value = value;
      } else {
        records.splice(1, 0, {
          timestamp,
          value,
        });
      }
    } else {
      records.unshift({
        timestamp,
        value,
      });
    }
  } else {
    for (let i = records.length - 1; i >= 0; --i) {
      const record = records[i]!;
      if (record.timestamp === timestamp) {
        index = i;
        record.value = value;
        return index;
      }
      if (record.timestamp < timestamp) {
        index = i + 1;
        records.splice(i + 1, 0, {
          timestamp,
          value,
        });
        return index;
      }
    }

    records.unshift({
      timestamp,
      value,
    });
  }

  return index;
}

/**
 * Gets nearest (latest) timestamped record and its index.
 *
 * The `records` array is assumed to be sorted by the timestamp in ascending order,
 * earlier records have smaller indices.
 */
export function getTimestampedRecord<T extends DataTypeImpl>(
  records: Array<DataChannelRecord<T>>,
  timestamp: number
): [DataChannelRecord<T>, number] | [undefined, -1] {
  if (records.length === 0) {
    return [undefined, -1];
  }

  // timestamps of 0 and 1 are special
  if (timestamp === 0) {
    return records[0]!.timestamp === 0 ? [records[0]!, 0] : [undefined, -1];
  }

  if (timestamp === 1) {
    if (records[0]!.timestamp === 1) {
      return [records[0]!, 0];
    }

    if (records.length > 1 && records[1]!.timestamp === 1) {
      return [records[1]!, 1];
    }

    return [undefined, -1];
  }

  for (let i = records.length - 1; i >= 0; --i) {
    const record = records[i]!;
    if (record.timestamp <= timestamp) {
      return [record, i];
    }
  }

  return [undefined, -1];
}

/**
 * Reduces timestamps records array by pruning records with older timestamps
 * per `maxSize` and `cutoff` window retention settings.
 *
 * Always retains special records with timestamps 0 and 1, these do not count
 * towards maximum size limit.
 *
 * @param records array of records sorted by the timestamp in ascending order
 * @param maxSize maximum number of entries to retain
 * @param cutoff cutoff timestamp
 */
export function pruneTimestampedRecords(
  records: Array<DataChannelRecord<DataTypeImpl>>,
  maxSize?: number,
  cutoff?: number
) {
  // shortcuts
  if (cutoff == null && (maxSize == null || records.length <= maxSize)) {
    return records;
  }

  // skip special records and find the oldest timestamp
  const tailIndex = records.findIndex((_) => _.timestamp > 1);
  if (tailIndex < 0) {
    return records;
  }

  // apply maximum size policy first
  if (maxSize != null && records.length - tailIndex - maxSize > 0) {
    records.splice(tailIndex, records.length - tailIndex - maxSize);
  }

  // apply time window policy
  if (cutoff != null) {
    const oldest = records[tailIndex]!;
    if (oldest.timestamp >= cutoff) {
      return records;
    }

    let cutoffIndex = tailIndex;
    // do not delete last record even if it is outside of the window
    for (; cutoffIndex < records.length - 1; ++cutoffIndex) {
      if (records[cutoffIndex]!.timestamp >= cutoff) {
        break;
      }
    }

    if (cutoffIndex > tailIndex) {
      records.splice(tailIndex, cutoffIndex - tailIndex);
    }
  }

  return records;
}

/** Sets deeply nested object value. */
export function setValueByPath(
  object: Record<string, unknown>,
  path: Array<string>,
  value: unknown,
  insertOnly = false
) {
  let target = object;
  for (const [i, key] of path.entries()) {
    // Topic names are data. Never follow inherited properties or invoke an inherited setter.
    const own = Object.hasOwn(target, key);
    const current = own ? target[key] : undefined;
    const leaf = i === path.length - 1;
    if (
      !leaf &&
      current !== null &&
      typeof current === "object" &&
      !Array.isArray(current) &&
      !ArrayBuffer.isView(current)
    ) {
      target = current as Record<string, unknown>;
      continue;
    }

    // Arrays and binary views, like scalars, are replaced when a later write needs a subtree.
    if (insertOnly && current !== undefined) break;
    const child = {};
    const next = leaf ? value : child;
    if (own) target[key] = next;
    else Object.defineProperty(target, key, { value: next, writable: true, enumerable: true, configurable: true });
    target = child;
  }

  return object;
}
