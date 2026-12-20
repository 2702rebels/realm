# 🤖 2702 Rebels — NetworkTables Client

The NT4 client supports 4.1 with a separate RTT channel and 4.0 with timestamp messages on the data channel. The lowest
round-trip time on the current connection sets the clock offset. `networkLatencyMicroseconds` reports half the most
recent round-trip time.

On reconnect, cached values are sent after clock synchronization. A publisher that only used `setDefaultValue` keeps its
weak timestamp of zero even if another publisher changed the value. Local writes awaiting synchronization take priority
over incoming cached data. With `cached: false`, writes are sent only on the current connection and are discarded on
disconnect.

Binary topics, including custom types, accept `ArrayBuffer` and typed views. A view sends only its own bytes.
