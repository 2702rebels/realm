# 🤖 2702 Rebels — Parsers and tools for FRC WPILIB data sources

Implements data transformers for parsing FRC WPILIB specific data encodings used with NetworkTables and WPILOG
protocols. Provides a generic data sink to be used at a receiving end of the data pipeline that supports
transformations, in-memory data retention.

## Struct and protobuf values

Each `DataSink` source has independent struct and protobuf schemas. A late schema resolves queued records for its own
source only. Use a distinct source for each unrelated log or live connection.

By default, 64-bit integer fields (including bit-fields and array elements) decode to numbers in the safe integer range
and exact decimal strings outside it. Both formats accept those strings on repacking. Use
`new DataSink({ int64: "number" })` for numeric-only fields with possible precision loss. The same option is available
on `StructRepository`, `ProtobufRepository` and their transformers. Protobuf objects include default values for ordinary
fields, enum names as strings, and `Uint8Array` for bytes. Absent explicitly optional fields are omitted.

### WPILib 2027

The interfaces in `@2702rebels/wpidata/types/struct` follow the names in each schema. Those in
`@2702rebels/wpidata/types/protobuf` use the JSON names from WPILib's generated descriptors. For example, `MatrixProto`
has `numRows` and `numCols`, and both differential drive kinematics formats use `trackwidth`. The arm, elevator and
simple motor feedforward types no longer include `dt`.

Use `ChassisVelocitiesStruct` and `SwerveModuleVelocityStruct` for current swerve data. The latter has a `velocity`
field. The older `SwerveModuleStateStruct` has a `speed` field. Old logs continue to decode according to their embedded
schemas. The declarations also cover accelerations, trajectory samples, field definitions, colors, ControlWord and
command scheduler messages.

Matrix elements are preserved in wire order.
[Current WPILib writers use row-major order](https://github.com/wpilibsuite/allwpilib/pull/9827). Some older C++
recordings use column-major order. The payload has no layout marker, so the decoder never guesses or transposes the
data.

For a struct array, a complete record must contain a whole number of elements. The sink logs and skips a malformed
sample and continues with the next record. A physically truncated log record still waits for the remaining bytes. WPILOG
and NT4 timestamps are in microseconds.

## WPILib Data Log (`.wpilog`)

Streaming reader, writer and loader for WPILib Data Log files (format 1.0), as written by `DataLogManager`, the
NetworkTables capture and Replay. They work in Node and browsers.

- `wpilog/reader` — `WpiLogReader` takes chunks of any size and reports entry starts, finishes, metadata and data
  records to a visitor; `readWpiLog` and `iterateWpiLog` work on a complete buffer.
- `wpilog/values` — decoders of the standard types (`getValueDecoder`, `decodeValue`, ...).
- `wpilog/writer` — `WpiLogWriter` builds a log in memory and hands it out in pieces with `flush`.
- `wpilog/loader` — `WpiLogLoader` and `loadWpiLog` feed a log into a `DataSink`, producing the same channels a live
  NetworkTables connection does.

Reading a file in chunks and decoding values (Node):

```ts
import { open } from "node:fs/promises";

import { WpiLogReader } from "@2702rebels/wpidata/wpilog/reader";
import { getValueDecoder } from "@2702rebels/wpidata/wpilog/values";

import type { WpiLogValueDecoder } from "@2702rebels/wpidata/wpilog/values";

const decoders = new Map<number, WpiLogValueDecoder>();
const reader = new WpiLogReader({
  onStart: (entry) => decoders.set(entry.id, getValueDecoder(entry.type)),
  onData: (entry, timestamp, payload) => {
    try {
      console.log(entry.name, timestamp, decoders.get(entry.id)!(payload)); // decoded values never alias `payload`
    } catch {
      // the payload does not fit the entry type
    }
  },
});

const file = await open("robot.wpilog");
const buffer = new Uint8Array(1 << 20); // reused for every chunk
for (;;) {
  const { bytesRead } = await file.read(buffer, 0, buffer.length);
  if (bytesRead === 0) break;
  reader.push(buffer.subarray(0, bytesRead));
}
await file.close();
console.log(reader.offset, reader.pending, reader.diagnostics);
```

Writing a log with an extra header:

```ts
import { WpiLogWriter } from "@2702rebels/wpidata/wpilog/writer";

const writer = new WpiLogWriter({ extraHeader: JSON.stringify({ team: 2702, match: "Q12" }) });
const speed = writer.start("NT:/drive/speed", "double", '{"unit":"m/s"}');
const pose = writer.start("NT:/drive/pose", "double[]");
writer.appendDouble(speed, 1.5, 20_000);
writer.appendDoubleArray(pose, [1, 2, 0.5], 20_000);
writer.finish(speed, 40_000);
const bytes = writer.flush(); // call again later to take the bytes written since
```

Loading a log into a `DataSink`, with the `NT:` prefix of NetworkTables capture entries stripped so that views bound to
topic names work (use `WpiLogLoader` and `push` to load a large file in chunks):

```ts
import { DataSink } from "@2702rebels/wpidata/sink";
import { loadWpiLog } from "@2702rebels/wpidata/wpilog/loader";

const sink = new DataSink({});
const result = loadWpiLog(bytes, sink, {
  mapName: (entry) => (entry.name.startsWith("NT:") ? entry.name.slice(3) : entry.name),
});
console.log(sink.get("wpilog", "/drive/speed")?.records, result.statistics, result.unresolvedRecords);
```

Rotated logs may declare schema entries without repeating their definitions. `recordsEnqueued` includes queued records.
Check `unresolvedRecords` after loading. To resolve missing definitions, load just the schema entries from the preceding
part of the same recording into the same sink and source. Use the same name mapping for those entries. The streaming
loader's `unresolvedRecords` getter reflects the current queue, including any records already waiting for that source.

The visitor updates an entry's metadata in place. `iterateWpiLog` preserves each event's metadata as it was at that
point in the log. A saved loader state remembers the name or skip decision made at Start.

Limits to know:

- Payloads passed to reader callbacks are views valid only until the callback returns. Copy them
  (`new Uint8Array(payload)`) to keep them. The decoders in `wpilog/values` and the loader never keep views.
- A log that ends in the middle of a record is not an error: `offset` is the end of the last complete record and
  `pending` counts the bytes after it. Push more bytes to continue, or resume a new reader from `saveState()`.
- The format has no checksums or sync markers, so corruption is not detected: a zero-filled tail (as a power cut can
  leave) reads as empty control records reported as `invalidControl` diagnostics. Set `maxPayloadSize` to bound memory
  when a corrupt size field declares a huge payload.
- `int64` values are decoded as `number` and lose precision beyond ±2^53; use `decodeInt64BigInt` for exact values.
- A `DataSink` keeps one record per timestamp and channel: a second record with the same timestamp replaces the first.
  Timestamps `0` and `1` are the sink's special "default" and "set while disconnected" slots.
