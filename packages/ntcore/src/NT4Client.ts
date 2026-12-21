import { Decoder, Encoder } from "@msgpack/msgpack";

import { Logger } from "@2702rebels/logger";

import { DataTypeCodes, NetworkSpecs } from "./NT4Spec";
import { NT4Subscription } from "./NT4Subscription";
import { NT4Topic } from "./NT4Topic";
import { NT4WebSocketAsync } from "./NT4WebSocketAsync";

import type { DataType, TextDataFrame } from "./NT4Spec";
import type { SubscriptionOptions, TopicProperties } from "./NT4Types";

export type NT4ClientConnectionState = "disconnected" | "connecting" | "connected";

export type NT4ClientOptions = {
  /** Indicates that secure channel should be used. */
  secure?: boolean;

  /**
   * Invoked when the client connects.
   */
  onConnect?: () => void;

  /**
   * Invoked when the client disconnects.
   */
  onDisconnect?: () => void;

  /**
   * Invoked when new topic is announced by the server.
   *
   * @param topic topic announced
   */
  onTopicAnnounced?: (topic: NT4Topic) => void;

  /**
   * Invoked when a topic is removed by the server.
   *
   * @param topic topic removed
   */
  onTopicRemoved?: (topic: NT4Topic) => void;

  /**
   * Invoked when a topic properties are updated by the server.
   *
   * @param topic topic updated
   */
  onTopicUpdated?: (topic: NT4Topic) => void;

  /**
   * Invoked when the topic receives new data.
   *
   * @param topic topic receiving data
   * @param value value received
   * @param timestamp server timestamp in microseconds
   */
  onDataReceived?: (topic: NT4Topic, value: unknown, timestamp: number) => void;

  /**
   * Retry policy that accepts the current number of connection attempts
   * and returns the timeout in milliseconds or -1 to abort.
   *
   * @param attempts number of subsequent connection attempts
   * @returns timeout in milliseconds or -1 to abort
   */
  retryPolicy?: (attempts: number) => number;

  /**
   * Overrides default timeout for ping-pong packets.
   *
   * Defaults:
   * - NT 4.0: 3000 milliseconds
   * - NT 4.1: 1000 milliseconds
   */
  pingTimeoutMilliseconds?: number;
};

/** MessagePack header of an array with 4 elements. */
const MSGPACK_FIXARRAY_4 = Uint8Array.of(0x94);

/** Array elements are primitives. Binary values can be views into a reusable read buffer. */
function snapshotValue(value: unknown) {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  return Array.isArray(value) ? value.slice() : value;
}

function isObject(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The latest observed value belongs to the topic. Only local writes establish replay intent. */
class Publisher {
  private strength?: 0 | 1;
  private pending?: { value: unknown; timestamp: number; fromThisConnection: boolean };
  private serverCached = true;

  constructor(readonly topic: NT4Topic) {}

  private get cached() {
    return this.serverCached && this.topic.properties.cached !== false;
  }

  /** An announcement or property update can disable caching after the publisher was created. */
  updateCachePolicy(announced?: NT4Topic) {
    if (announced) this.serverCached = announced.properties.cached !== false;
    if (!this.cached) {
      this.topic.retainedValue = undefined;
      this.topic.retainedTimestamp = undefined;
      if (!this.pending?.fromThisConnection) this.pending = undefined;
      this.strength = undefined;
    }
  }

  receive(value: unknown, timestamp: number) {
    if (this.cached && this.topic.canAccept(value)) this.topic.updateRetainedValue(snapshotValue(value), timestamp);
  }

  write(value: unknown, timestamp: number, connected: boolean, synchronized: boolean) {
    const queue = !synchronized && (connected || this.cached) && (!this.pending || timestamp >= this.pending.timestamp);
    if (this.cached || queue) value = snapshotValue(value);
    if (this.cached) {
      if (this.strength === undefined || timestamp !== 0) this.strength = timestamp === 0 ? 0 : 1;
      this.topic.updateRetainedValue(value, timestamp);
    }

    // An uncached write can wait for the current handshake, but never survives a disconnect.
    if (queue) {
      this.pending = { value, timestamp, fromThisConnection: connected };
    }
  }

  takePending(serverTime: number) {
    const write = this.pending;
    if (!write) return;
    this.pending = undefined;
    const timestamp = write.timestamp === 1 ? serverTime : write.timestamp;
    if (this.cached) this.topic.updateRetainedValue(write.value, timestamp);
    return { value: write.value, timestamp };
  }

  unannounce() {
    this.topic.removeRetainedValue();
    if (this.pending?.timestamp !== 0) this.pending = undefined;
  }

  disconnect() {
    // If the clock never synchronized, the pending local write still takes priority.
    const value = this.pending?.value ?? this.topic.retainedValue;
    this.pending = undefined;
    this.topic.retainedValue = undefined;
    this.topic.retainedTimestamp = undefined;
    if (this.cached && this.strength !== undefined && value !== undefined) {
      this.topic.updateRetainedValue(value, this.strength);
      this.pending = { value, timestamp: this.strength, fromThisConnection: false };
    }
  }
}

/** Determines whether the specified predicate callback returns true for any element of a map. */
function some<K, V>(map: Map<K, V>, predicate: (entry: V) => boolean) {
  for (const v of map.values()) {
    if (predicate(v)) {
      return true;
    }
  }
  return false;
}

/**
 * Implements a NetworkTable4 client that is responsible for establishing and maintaining a connection.
 */
export class NT4Client {
  private readonly port: number;
  private readonly clientId: string;
  private readonly dataChannel: NT4WebSocketAsync;
  private readonly rttChannel: NT4WebSocketAsync;
  private readonly secure: boolean;
  private readonly decoder = new Decoder();
  private readonly encoder = new Encoder();
  private readonly encoderFloat64 = new Encoder({ forceIntegerToFloat: true });
  private readonly encoderFloat32 = new Encoder({ forceIntegerToFloat: true, forceFloat32: true });
  private readonly onConnect?: NT4ClientOptions["onConnect"];
  private readonly onDisconnect?: NT4ClientOptions["onDisconnect"];
  private readonly onTopicAnnounced?: NT4ClientOptions["onTopicAnnounced"];
  private readonly onTopicRemoved?: NT4ClientOptions["onTopicRemoved"];
  private readonly onTopicUpdated?: NT4ClientOptions["onTopicUpdated"];
  private readonly onDataReceived?: NT4ClientOptions["onDataReceived"];
  private readonly retryPolicy: Required<NT4ClientOptions>["retryPolicy"];
  private pingTimeoutOverride_ms?: NT4ClientOptions["pingTimeoutMilliseconds"];

  private subscriptions = new Map<number, NT4Subscription>();
  private publishedTopics = new Map<string, Publisher>();
  private announcedTopics = new Map<string, NT4Topic>();
  private announcedTopicsIndex = new Map<number, NT4Topic>();

  private connectionEstablished = false;
  private connectionInitiated = false;
  private connectionAttempts = 0;
  private connectionState: NT4ClientConnectionState = "disconnected";
  private connectionGeneration = 0;
  private networkLatency_μs: number | null = null;
  private bestLatency_μs = Infinity;
  private serverTimeOffset_μs: number | null = null;
  private pingTimeout_ms = 0;
  private pongTimestamp_μs = 0;
  private pingChannel: NT4WebSocketAsync | null = null;
  private pingIntervalId: ReturnType<typeof setInterval> | null = null;
  private pongIntervalId: ReturnType<typeof setInterval> | null = null;
  private retryTimeoutId: ReturnType<typeof setTimeout> | null = null;

  /** Truncated at 15 seconds exponential backoff retry policy starting at 1 second. */
  public static defaultRetryPolicy(attempts: number) {
    return Math.round(Math.min(15, Math.max(1, 1.2 ** Math.min(15, attempts))) * 1000);
  }

  /**
   * Closes the channels and resets the connection state.
   * Invokes `onDisconnect` if the connection had been established.
   */
  private cleanup() {
    Logger.Default.debug(`[NT4Client] cleaning up`);

    if (this.pingIntervalId) {
      clearInterval(this.pingIntervalId);
      this.pingIntervalId = null;
    }

    if (this.pongIntervalId) {
      clearInterval(this.pongIntervalId);
      this.pongIntervalId = null;
    }

    void this.dataChannel.close();
    void this.rttChannel.close();

    const notify = this.connectionEstablished;

    this.connectionEstablished = false;
    this.connectionState = "disconnected";
    this.pingChannel = null;

    this.announcedTopics.clear();
    this.announcedTopicsIndex.clear();

    for (const publisher of this.publishedTopics.values()) {
      publisher.disconnect();
    }

    this.pongTimestamp_μs = 0;
    this.serverTimeOffset_μs = null;
    this.networkLatency_μs = null;
    this.bestLatency_μs = Infinity;

    // invoked last since the callback may connect or disconnect
    if (notify && this.onDisconnect) {
      this.onDisconnect();
    }
  }

  /** Cancels the connection attempt in progress or scheduled, if any. */
  private cancelConnectionAttempt() {
    this.connectionGeneration++;

    if (this.retryTimeoutId) {
      clearTimeout(this.retryTimeoutId);
      this.retryTimeoutId = null;
    }
  }

  /** Starts a new connection attempt, cancelling the attempt in progress or scheduled, if any. */
  private startConnectionAttempt() {
    this.cancelConnectionAttempt();
    this.connectionState = "connecting";
    void this.connectWithRetry(this.connectionGeneration);
  }

  /** Cleans up the lost connection and starts reconnecting unless the client has been disconnected meanwhile. */
  private reconnect() {
    this.cancelConnectionAttempt();
    this.cleanup();

    if (this.connectionInitiated) {
      this.startConnectionAttempt();
    }
  }

  /**
   * Attempts to establish a connection, continuously retrying using policy.
   *
   * @param generation identifies the attempt, which is abandoned once cancelled or superseded
   */
  private async connectWithRetry(generation: number) {
    // check for cancellation after each await, since disconnect could have been called
    // or another attempt started while we were awaiting and therefore we should abort
    const cancelled = () => {
      if (generation !== this.connectionGeneration) {
        Logger.Default.debug(`[NT4Client] pending cancellation, aborting...`);
        return true;
      }
      return false;
    };

    // probe remote endpoint status (liveness check)
    let response: Response | null = null;
    try {
      response = await fetch(`${this.secure ? "https" : "http"}://${this.serverAddress}:${this.port}`, {
        signal: AbortSignal.timeout(250),
      });
    } catch {
      // swallow exception here; we are checking for response status below
    }

    if (cancelled()) {
      return;
    }

    // if endpoint seems to be alive try to establish websocket connection,
    // otherwise, wait and retry again
    if (response && response.ok) {
      try {
        Logger.Default.debug(`[NT4Client] opening channel to ${this.serverAddress}:${this.port}`);
        await this.dataChannel.connect();
      } catch (exception) {
        if (cancelled()) {
          return;
        }

        Logger.Default.error(`[NT4Client] failed to open channel`, exception);
        this.scheduleRetry(generation);
        return;
      }

      if (cancelled()) {
        return;
      }

      // reset connection attempts once the data channel is successfully connected
      this.connectionAttempts = 0;

      Logger.Default.debug(
        `[NT4Client] connected to ${this.serverAddress}:${this.port}, subprotocol = ${this.dataChannel.protocol}`
      );

      // https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#aliveness
      // v4.1 provides separate RTT channel, v4.0 uses timestamp messages on the data channel
      let rtt = false;
      if (this.dataChannel.protocol === NetworkSpecs.protocol41) {
        Logger.Default.debug(`[NT4Client] server speaks v4.1, creating separate RTT channel`);
        try {
          await this.rttChannel.connect();
          rtt = true;
        } catch (exception) {
          if (!cancelled()) {
            Logger.Default.error(
              `[NT4Client] failed to open RTT channel, using data channel for timestamps`,
              exception
            );
          }
        }

        if (cancelled()) {
          return;
        }
      }

      const pingPeriod_ms = rtt ? NetworkSpecs.pingPeriod41 : NetworkSpecs.pingPeriod40;
      this.pingTimeout_ms =
        this.pingTimeoutOverride_ms ?? (rtt ? NetworkSpecs.pingTimeout41 : NetworkSpecs.pingTimeout40);
      this.pingChannel = rtt ? this.rttChannel : this.dataChannel;

      this.connectionEstablished = true;
      this.connectionState = "connected";

      Logger.Default.debug(`[NT4Client] sending timestamp and re-establishing subscriptions`);

      // send timestamp to establish RTT
      this.sendRTT();

      // and start periodic ping, the connection times out unless the server responds
      this.pongTimestamp_μs = this.getClientTimestamp_μs();
      this.pingIntervalId = setInterval(() => this.sendRTT(), pingPeriod_ms);
      this.pongIntervalId = setInterval(() => this.checkTimeout(), pingPeriod_ms);

      // restore client subscriptions
      for (const subscription of this.subscriptions.values()) {
        this.subscribeCore(subscription);
      }

      // restore client publishers
      // retained values won't be sent until clock is synchronized
      for (const { topic } of this.publishedTopics.values()) {
        this.publishCore(topic);
      }

      if (this.onConnect) {
        this.onConnect();
      }

      return;
    }

    this.scheduleRetry(generation);
  }

  /**
   * Schedules the next connection attempt using policy or gives up.
   *
   * @param generation identifies the attempt being retried
   */
  private scheduleRetry(generation: number) {
    this.connectionAttempts++;
    const timeout = this.retryPolicy(this.connectionAttempts);

    if (timeout < 0) {
      Logger.Default.debug(`[NT4Client] aborting per retry policy after ${this.connectionAttempts} attempts`);
      this.disconnect();
      return;
    }

    Logger.Default.debug(`[NT4Client] retrying connection in ${timeout.toFixed(0)}ms`);
    this.retryTimeoutId = setTimeout(() => {
      this.retryTimeoutId = null;
      void this.connectWithRetry(generation);
    }, timeout);
  }

  /** Invoked once the client-server clock is synchronized. */
  private onClockSynchronized() {
    Logger.Default.debug(`[NT4Client] clock synchronized, offset = ${this.serverTimeOffset_μs}`);

    const now = this.serverTimeMicroseconds()!;
    for (const publisher of this.publishedTopics.values()) {
      const write = publisher.takePending(now);
      if (write) this.sendValueCore(publisher.topic, write.value, write.timestamp);
    }
  }

  /** Consumes received data frame. */
  private processDataFrame(data: string | BufferSource) {
    // A callback can disconnect (and even reconnect) in the middle of a frame.
    const generation = this.connectionGeneration;
    if (typeof data === "string") {
      let array: Array<TextDataFrame> | undefined;
      try {
        array = JSON.parse(data);
        if (!Array.isArray(array)) {
          Logger.Default.error(`[NT4Client] unexpected text frame, JSON must be an array, frame ignored`);
          return;
        }
      } catch (exception) {
        Logger.Default.error(`[NT4Client] unexpected text frame, JSON is malformed, frame ignored`, exception);
        return;
      }

      array.forEach((d) => {
        if (generation !== this.connectionGeneration) return;
        if (typeof d !== "object" || d === null || !("method" in d) || !("params" in d)) {
          Logger.Default.error(`[NT4Client] malformed message in text frame, message ignored`);
          return;
        }

        const { method, params } = d;
        if (typeof method !== "string" || typeof params !== "object" || params === null) {
          Logger.Default.error(`[NT4Client] malformed message in text frame, message ignored`);
          return;
        }

        switch (method) {
          case "announce": {
            if (
              !Number.isSafeInteger(params.id) ||
              params.id < 0 ||
              typeof params.name !== "string" ||
              typeof params.type !== "string" ||
              (params.properties !== undefined && !isObject(params.properties))
            ) {
              Logger.Default.error(`[NT4Client] malformed topic announcement, message ignored`);
              return;
            }
            const topic = new NT4Topic(params.id, params.name, params.type, params.properties, params.pubuid);
            this.announcedTopics.set(topic.name, topic);
            this.announcedTopicsIndex.set(topic.uid, topic);
            this.publishedTopics.get(topic.name)?.updateCachePolicy(topic);

            if (this.onTopicAnnounced) {
              this.onTopicAnnounced(topic);
            }
            return;
          }

          case "unannounce": {
            const topic = this.announcedTopics.get(params.name);

            // ignore topics that we haven't seen being announced
            if (topic) {
              this.publishedTopics.get(topic.name)?.unannounce();
              this.announcedTopics.delete(topic.name);
              this.announcedTopicsIndex.delete(topic.uid);

              if (this.onTopicRemoved) {
                this.onTopicRemoved(topic);
              }
            }
            return;
          }

          case "properties": {
            if (typeof params.name !== "string" || !isObject(params.update)) {
              Logger.Default.error(`[NT4Client] malformed properties update, message ignored`);
              return;
            }
            const topic = this.announcedTopics.get(params.name);
            // ignore topics that we haven't seen being announced
            if (topic) {
              // https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#properties-update-message-properties
              // The client shall handle the update value as follows.
              // If a property is not included in the update map, its value is not changed.
              // If a property is provided in the update map with a value of null, the property is deleted.
              topic.mergeProperties(params.update);
              this.publishedTopics.get(topic.name)?.updateCachePolicy(topic);

              if (this.onTopicUpdated) {
                this.onTopicUpdated(topic);
              }
            }
            return;
          }

          default:
            Logger.Default.error(`[NT4Client] unexpected method '${method}' in text frame message, message ignored`);
            return;
        }
      });
    } else {
      // decode the whole frame first, so that exceptions thrown by callbacks are not mistaken for decoding errors;
      // messages preceding malformed data are still processed
      const messages: Array<unknown> = [];
      try {
        for (const d of this.decoder.decodeMulti(data)) {
          messages.push(d);
        }
      } catch (exception) {
        Logger.Default.error(`[NT4Client] malformed binary frame, remainder of the frame ignored`, exception);
      }

      for (const d of messages) {
        if (generation !== this.connectionGeneration) break;
        this.processBinaryMessage(d);
      }
    }
  }

  /** Consumes a single message of a binary data frame. */
  private processBinaryMessage(d: unknown) {
    // https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#binary-frames
    // each message is an array of 4 elements: topic/publisher ID, timestamp, data type, data value
    if (!Array.isArray(d) || d.length !== 4) {
      Logger.Default.error(`[NT4Client] malformed message in binary frame, message ignored`);
      return;
    }

    const [topicId, timestamp, typeCode, value] = d as [unknown, unknown, unknown, unknown];

    // sanity checks
    if (typeof topicId !== "number") {
      Logger.Default.error(`[NT4Client] unexpected non-numeric topic identifier, message ignored`);
      return;
    }

    if (typeof timestamp !== "number") {
      Logger.Default.error(`[NT4Client] unexpected non-numeric timestamp, message ignored`);
      return;
    }

    if (typeof typeCode !== "number") {
      Logger.Default.error(`[NT4Client] unexpected non-numeric typeCode, message ignored`);
      return;
    }

    if (topicId === -1) {
      // RTT measurement
      if (typeof value !== "number") {
        Logger.Default.error(`[NT4Client] unexpected non-numeric value in RTT frame, message ignored`);
        return;
      }

      const clientTime_μs = this.getClientTimestamp_μs();
      const latency_μs = (clientTime_μs - value) / 2.0; // network latency is estimated as half of RTT

      // if the RTT is less than that from previous measurements, the client shall use
      // the timestamp in the message plus ½ the RTT as the server time equivalent to
      // the current local time
      if (!Number.isFinite(latency_μs) || latency_μs < 0 || !Number.isFinite(timestamp)) return;
      if (latency_μs < this.bestLatency_μs) {
        this.bestLatency_μs = latency_μs;
        const clockSynchronized = this.serverTimeOffset_μs == null;

        // server timestamp is in microseconds
        this.serverTimeOffset_μs = Math.round(timestamp + latency_μs - clientTime_μs);

        if (clockSynchronized) {
          this.onClockSynchronized();
        }
      }

      this.networkLatency_μs = latency_μs;

      // update pong timestamp (used for checking timeouts)
      this.pongTimestamp_μs = clientTime_μs;
    } else if (topicId >= 0) {
      // topic identifiers are unsigned integers, only -1 is reserved
      const topic = this.announcedTopicsIndex.get(topicId);
      if (topic == null) {
        Logger.Default.error(`[NT4Client] unexpected topic identifier ${topicId}, message ignored`);
        return;
      }

      // update locally retained value on topics published by the client
      this.publishedTopics.get(topic.name)?.receive(value, timestamp);

      if (this.onDataReceived) {
        this.onDataReceived(topic, value, timestamp);
      }
    } else {
      Logger.Default.error(`[NT4Client] invalid topic identifier ${topicId}, message ignored`);
    }
  }

  /** Handles general data frame received. */
  private onChannelMessage = (ev: MessageEvent) => {
    this.processDataFrame(ev.data);
  };

  /** Handles RTT data frame received. */
  private onChannelMessageRTT = (ev: MessageEvent) => {
    if (typeof ev.data === "string") {
      Logger.Default.debug(`[NT4Client] unexpected text data frame on RTT channel, frame ignored`);
      return;
    }

    this.processDataFrame(ev.data);
  };

  /** Handles channel closing for whatever reason. */
  private onChannelClose = (ev: CloseEvent) => {
    Logger.Default.debug(`[NT4Client] channel closed`, ev);

    this.reconnect();
  };

  /** Returns current timestamp in microseconds. This is NOT wall clock time. */
  private getClientTimestamp_μs() {
    // monotonically increasing, microsecond precision
    return Math.round(performance.now() * 1000);
  }

  /** Sends data frame to publish the topic. */
  private publishCore(topic: NT4Topic) {
    this.dataChannel.sendText({
      method: "publish",
      params: {
        pubuid: topic.uid,
        name: topic.name,
        type: topic.type,
        properties: topic.properties,
      },
    });
  }

  /** Sends data frame to unpublish the topic. */
  private unpublishCore(topic: NT4Topic) {
    this.dataChannel.sendText({
      method: "unpublish",
      params: {
        pubuid: topic.uid,
      },
    });
  }

  /** Sends data frame to set topic properties. */
  private setPropertiesCore(name: string, properties: TopicProperties) {
    this.dataChannel.sendText({
      method: "setproperties",
      params: {
        name: name,
        update: properties,
      },
    });
  }

  /** Sends data frame to subscribe the subscription. */
  private subscribeCore(subscription: NT4Subscription) {
    this.dataChannel.sendText({
      method: "subscribe",
      params: {
        subuid: subscription.uid,
        topics: Array.from(subscription.topics),
        options: subscription.options,
      },
    });
  }

  /** Sends data frame to unsubscribe the subscription. */
  private unsubscribeCore(subscription: NT4Subscription) {
    this.dataChannel.sendText({
      method: "unsubscribe",
      params: {
        subuid: subscription.uid,
      },
    });
  }

  /** Returns encoder that produces the MessagePack format family the type code requires for values. */
  private getValueEncoder(typeCode: number) {
    // https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#supported-data-types
    // integer-valued numbers must still be sent as float 64 or float 32
    switch (typeCode) {
      case DataTypeCodes.double:
      case DataTypeCodes["double[]"]:
        return this.encoderFloat64;
      case DataTypeCodes.float:
      case DataTypeCodes["float[]"]:
        return this.encoderFloat32;
      default:
        return this.encoder;
    }
  }

  /** Sends data frame to update topic value. */
  private sendValueCore(topic: NT4Topic, value: unknown, timestamp: number) {
    // message envelope (identifier, timestamp, type code) is integer-encoded,
    // the value is encoded according to the topic type
    const parts = [
      MSGPACK_FIXARRAY_4,
      this.encoder.encode(topic.uid),
      this.encoder.encode(timestamp),
      this.encoder.encode(topic.typeCode),
      this.getValueEncoder(topic.typeCode).encode(value),
    ];

    const frame = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      frame.set(part, offset);
      offset += part.length;
    }

    this.dataChannel.sendBinary(frame);
  }

  /**
   * Sends RTT measurement binary frame.
   * Uses RTT channel in NT4.1, data channel in NT4.0 or if the RTT channel could not be opened.
   */
  private sendRTT() {
    // https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#timestamps
    // The topic ID of -1 is reserved for timestamp communication.
    // Clients shall periodically (e.g. every few seconds) send, in a manner that
    // minimizes transmission delays, a MessagePack message with ID of -1, a timestamp of 0,
    // and an implementation-selected type and data value (typically int or float 64)
    // containing its (the client’s) current local time
    const timestamp = this.getClientTimestamp_μs(); // integer
    const frame = this.encoder.encode([-1, 0, DataTypeCodes.int, timestamp]);
    this.pingChannel?.sendBinary(frame);
  }

  /**
   * Determines whether connection times out if no message has been received
   * within the timeout interval since the last pong.
   */
  private checkTimeout() {
    if (!this.connectionEstablished) {
      return;
    }

    const delta_μs = this.getClientTimestamp_μs() - this.pongTimestamp_μs;
    if (delta_μs > this.pingTimeout_ms * 1000) {
      Logger.Default.debug(
        `[NT4Client] no data received in the last ${(delta_μs / 1000).toFixed(0)}ms, connection timed out`
      );

      void this.dataChannel.close(4001, "timeout");
      this.reconnect();
    }
  }

  /** Generates random UID. */
  private generateUID() {
    return Math.floor(Math.random() * 0x7fffffff);
  }

  /** Generates random safe UID avoiding possible clashes. */
  private generateSafeUID(has: (id: number) => boolean) {
    let uid: number;
    for (uid = this.generateUID(); has(uid); uid = this.generateUID());
    return uid;
  }

  /** Determines whether published topic with the specified identifier exists. */
  private readonly hasPublishedTopicWithId = (id: number) => some(this.publishedTopics, (_) => _.topic.uid === id);

  /** Determines whether subscription with the specified identifier exists. */
  private readonly hasSubscriptionWithId = (id: number) => this.subscriptions.has(id);

  /**
   * Constructs an instance of NT4Client without initiating a connection.
   *
   * @param serverAddress NT4 server network address
   * @param clientId this client identifier (cannot contain '@')
   * @param options options
   */
  constructor(serverAddress: string, clientId: string, options: NT4ClientOptions) {
    // https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#websockets-protocol-configuration
    // ...
    // The client name does not need to be unique; multiple connections to the same name are allowed;
    // the server shall ensure the name is unique (for the purposes of meta-topics) by appending a '@'
    // and a unique number (if necessary). To support this, the name provided by the client should not
    // contain an embedded '@'. Clients should provide a way to specify the resource name (in particular,
    // the client name portion).
    if (clientId.includes("@")) {
      throw new Error("Client identifier must not contain '@' character");
    }

    this.serverAddress = serverAddress;
    this.secure = options.secure ?? false;
    this.port = options.secure ? NetworkSpecs.portSecure : NetworkSpecs.portUnsecure;
    this.clientId = clientId;
    this.onConnect = options.onConnect;
    this.onDisconnect = options.onDisconnect;
    this.onTopicAnnounced = options.onTopicAnnounced;
    this.onTopicRemoved = options.onTopicRemoved;
    this.onTopicUpdated = options.onTopicUpdated;
    this.onDataReceived = options.onDataReceived;
    this.retryPolicy = options.retryPolicy ?? NT4Client.defaultRetryPolicy;
    this.pingTimeoutOverride_ms = options.pingTimeoutMilliseconds;

    // data messages channel
    this.dataChannel = new NT4WebSocketAsync(this.serverAddress, this.port, this.clientId, {
      secure: options.secure,
      onMessage: this.onChannelMessage,
      onClose: this.onChannelClose,
    });

    // RTT messages channel (only used in NT4.1)
    this.rttChannel = new NT4WebSocketAsync(this.serverAddress, this.port, this.clientId, {
      rtt: true,
      secure: options.secure,
      onMessage: this.onChannelMessageRTT,
    });
  }

  /**
   * Returns NT4 server network address the client is using.
   */
  public readonly serverAddress: string;

  /**
   * Returns current connection state.
   */
  public get state() {
    return this.connectionState;
  }

  /**
   * Returns current network latency in microseconds if known.
   */
  public get networkLatencyMicroseconds() {
    return this.networkLatency_μs;
  }

  /**
   * Returns server time in microseconds that is current or
   * based on the specified client (local) time.
   *
   * Returns `null` if the server time offset is not established.
   */
  public serverTimeMicroseconds(clientTimeMicroseconds?: number) {
    return this.serverTimeOffset_μs != null
      ? Math.round(
          (clientTimeMicroseconds != null ? clientTimeMicroseconds : this.getClientTimestamp_μs()) +
            this.serverTimeOffset_μs
        )
      : null;
  }

  /**
   * Initiates the connection.
   * Once established the connection will be automatically kept alive by reconnecting.
   */
  public connect() {
    if (this.connectionInitiated) {
      return;
    }

    Logger.Default.debug(`[NT4Client] connection initiated`);
    this.connectionInitiated = true;
    this.connectionAttempts = 0;
    this.startConnectionAttempt();
  }

  /**
   * Terminates the connection.
   * The client can be reconnected manually by calling {@link connect} again.
   */
  public disconnect() {
    if (!this.connectionInitiated) {
      return;
    }

    Logger.Default.debug(`[NT4Client] connection cancelled`);
    this.connectionInitiated = false;
    this.cancelConnectionAttempt();
    this.cleanup();
  }

  /**
   * Creates a new subscription.
   *
   * The subscription can be created regardless of connectivity state.
   * All client subscriptions are automatically restored once connection
   * has been established. This is also true for reconnects following
   * loss of connectivity or deliberate disconnects.
   *
   * Caller can {@link unsubscribe} by passing the return value of this call or
   * invoke {@link unsubscribeAll} to remove all existing client subscriptions.
   *
   * @param topics topics or prefixes to include in the subscription
   * @param options subscription options
   * @returns A subscription instance
   */
  public subscribe(topics: Iterable<string>, options: SubscriptionOptions) {
    const uid = this.generateSafeUID(this.hasSubscriptionWithId);
    const subscription = new NT4Subscription(uid, topics, options);
    this.subscriptions.set(subscription.uid, subscription);

    if (this.connectionEstablished) {
      this.subscribeCore(subscription);
    }

    return subscription;
  }

  /**
   * Unsubscribes an existing subscription.
   *
   * @param arg subscription or subscription identifier
   * @returns `true` if the subscription was successfully unsubscribed, `false` if the subscription was not found
   */
  public unsubscribe(arg: NT4Subscription | number) {
    const subscription = typeof arg === "number" ? this.subscriptions.get(arg) : arg;
    if (!subscription) {
      return false;
    }

    this.subscriptions.delete(subscription.uid);
    if (this.connectionEstablished) {
      this.unsubscribeCore(subscription);
    }

    return true;
  }

  /**
   * Unsubscribes all existing subscriptions.
   */
  public unsubscribeAll() {
    for (const subscription of this.subscriptions.values()) {
      this.unsubscribe(subscription);
    }
  }

  /**
   * Publishes a topic with the specified name and type.
   *
   * This method registers this client as a publisher for the topic.
   * It should be called before {@link setValue} or {@link setValueAt}
   * can be used.
   *
   * Publishing a topic on a disconnected client is allowed.
   * Client will automatically register such publishers once the connection
   * has been established and send default or retained value as appropriate.
   *
   * @param topic topic name
   * @param type data type
   * @param properties properties
   * @throws Error for server-reserved names starting with `$`
   */
  public publishTopic(topic: string, type: DataType | string, properties?: TopicProperties) {
    if (topic.startsWith("$")) {
      throw new Error(`Cannot publish '${topic}': names starting with '$' are reserved for the server`);
    }

    let publishedTopic = this.publishedTopics.get(topic)?.topic;
    if (publishedTopic) {
      return publishedTopic;
    }

    const uid = this.generateSafeUID(this.hasPublishedTopicWithId);
    publishedTopic = new NT4Topic(uid, topic, type, properties, uid);
    const publisher = new Publisher(publishedTopic);
    publisher.updateCachePolicy(this.announcedTopics.get(topic));
    this.publishedTopics.set(publishedTopic.name, publisher);

    if (this.connectionEstablished) {
      this.publishCore(publishedTopic);
    }

    return publishedTopic;
  }

  /**
   * Un-publishes previously published topic.
   *
   * @param topic topic name
   * @returns `true` if the topic was successfully unpublished, `false` if the topic was not published
   */
  public unpublishTopic(topic: string) {
    const publishedTopic = this.publishedTopics.get(topic)?.topic;
    if (!publishedTopic) {
      return false;
    }

    this.publishedTopics.delete(publishedTopic.name);
    if (this.connectionEstablished) {
      this.unpublishCore(publishedTopic);
    }

    return true;
  }

  /**
   * Determines whether client already publishes the topic.
   *
   * @param topic topic name
   */
  public isTopicPublished(topic: string) {
    return this.publishedTopics.has(topic);
  }

  /**
   * Sets properties for the specified topic.
   *
   * @param topic topic name
   * @param properties new properties
   */
  public setTopicProperties(topic: string, properties: TopicProperties) {
    const publisher = this.publishedTopics.get(topic);
    publisher?.topic.mergeProperties(properties);

    const announcedTopic = this.announcedTopics.get(topic);
    if (announcedTopic) {
      announcedTopic.mergeProperties(properties);
    }
    publisher?.updateCachePolicy(announcedTopic);

    if (this.connectionEstablished) {
      this.setPropertiesCore(topic, properties);
    }
  }

  /**
   * Sets persistent flag for the topic.
   *
   * @param topic topic name
   * @param value value to set
   */
  public setTopicPersistent(topic: string, value: boolean) {
    this.setTopicProperties(topic, { persistent: value });
  }

  /**
   * Sets retained flag for the topic.
   *
   * @param topic topic name
   * @param value value to set
   */
  public setTopicRetained(topic: string, value: boolean) {
    this.setTopicProperties(topic, { retained: value });
  }

  /**
   * Sends a value to the published topic using the current time.
   *
   * This client must publish the topic with {@link publishTopic} first.
   *
   * @param topic topic name
   * @param value value to send
   */
  public setValue(topic: string, value: unknown) {
    this.setValueAt(topic, value, this.serverTimeMicroseconds() ?? 1);
  }

  /**
   * Sends a default ("weak") value to the published topic.
   *
   * This client must publish the topic with {@link publishTopic} first.
   *
   * @param topic topic name
   * @param value value to send
   */
  public setDefaultValue(topic: string, value: unknown) {
    this.setValueAt(topic, value, 0);
  }

  /**
   * Sends a value to the published topic using the specified timestamp.
   *
   * This client must publish the topic with {@link publishTopic} first.
   *
   * @param topic topic name
   * @param value value to send
   * @param timestamp timestamp
   */
  public setValueAt(topic: string, value: unknown, timestamp: number) {
    const publisher = this.publishedTopics.get(topic);
    if (!publisher) {
      throw new Error("Topic must be published first");
    }

    const publishedTopic = publisher.topic;
    if (!publishedTopic.canAccept(value)) {
      throw new Error("Value is not compatible with topic underlying type");
    }

    if (value instanceof ArrayBuffer) value = new Uint8Array(value);
    else if (ArrayBuffer.isView(value) && !(value instanceof Uint8Array)) {
      value = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (!this.connectionEstablished && timestamp !== 0) timestamp = 1;
    publisher.write(value, timestamp, this.connectionEstablished, this.serverTimeOffset_μs != null);

    // update locally for announced topics
    if (this.onDataReceived) {
      const announcedTopic = this.announcedTopics.get(topic);
      if (announcedTopic) {
        this.onDataReceived(announcedTopic, value, timestamp);
      }
    }

    if (this.connectionEstablished && this.serverTimeOffset_μs != null) {
      this.sendValueCore(publishedTopic, value, timestamp);
    }
  }

  /**
   * Returns current ping timeout.
   *
   * @returns A value in milliseconds or 0 if the timeout has not been set yet.
   */
  public get pingTimeoutMilliseconds() {
    return this.pingTimeout_ms;
  }

  /**
   * Sets ping timeout.
   *
   * @param value Timeout in milliseconds or `undefined` to use default protocol timeout value.
   */
  public setPingTimeoutMilliseconds(value: number | undefined) {
    Logger.Default.debug(
      value != null
        ? `[NT4Client] ping timeout is set to ${value.toFixed(0)}ms`
        : `[NT4Client] ping timeout is reset to protocol-based default`
    );

    this.pingTimeoutOverride_ms = value;

    // update actual timeout value
    if (value != null) {
      this.pingTimeout_ms = value;
    } else {
      this.pingTimeout_ms =
        this.pingChannel === this.rttChannel ? NetworkSpecs.pingTimeout41 : NetworkSpecs.pingTimeout40;
    }
  }
}
