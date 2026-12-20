# 🤖 2702 Rebels — NetworkTables Client

The NT4 client supports 4.1 with a separate RTT channel and 4.0 with timestamp messages on the data channel. The lowest
round-trip time on the current connection sets the clock offset. `networkLatencyMicroseconds` reports half the most
recent round-trip time.

On reconnect, cached values are sent after clock synchronization. A publisher that only used `setDefaultValue` keeps its
weak timestamp of zero even if another publisher changed the value. Local writes awaiting synchronization take priority
over incoming cached data. With `cached: false`, writes are sent only on the current connection and are discarded on
disconnect.

Binary topics, including custom types, accept `ArrayBuffer` and typed views. A view sends only its own bytes.

Topic names beginning with `$` are reserved for the server. Subscribe to them normally to receive metadata.
`publishTopic` throws for these names, including while disconnected. A `$` later in a name is allowed. The client
applies property updates with or without the optional `ack` flag. After an unannouncement the server may reuse the topic
ID, and subsequent values follow the new announcement.
