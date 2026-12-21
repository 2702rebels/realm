import type { SubscriptionOptions, TopicProperties } from "./NT4Types";

/**
 * Network constants.
 */
export const NetworkSpecs = {
  /** NT4 port for unsecure (ws://) connections */
  portUnsecure: 5810,

  /** NT4 port for secure (wss://) connections */
  portSecure: 5811,

  /** Subprotocol v4.1 */
  protocol41: "v4.1.networktables.first.wpi.edu",

  /** Subprotocol v4.0 */
  protocol40: "networktables.first.wpi.edu",

  /** Subprotocol RTT */
  protocolRTT: "rtt.networktables.first.wpi.edu",

  /** v4.0 ping period in milliseconds */
  pingPeriod40: 1000,

  /** v4.0 ping timeout in milliseconds */
  pingTimeout40: 3000,

  /** v4.1 ping period in milliseconds */
  pingPeriod41: 250,

  /** v4.1 ping timeout in milliseconds */
  pingTimeout41: 1000,
};

/**
 * Supported data types mapped to protocol identifiers.
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#supported-data-types
 */
export const DataTypeCodes = {
  boolean: 0,
  double: 1,
  int: 2,
  float: 3,
  string: 4,
  json: 4,
  raw: 5,
  rpc: 5,
  msgpack: 5,
  protobuf: 5,
  "boolean[]": 16,
  "double[]": 17,
  "int[]": 18,
  "float[]": 19,
  "string[]": 20,
} as const;

export type DataType = keyof typeof DataTypeCodes;

/**
 * Publish Request Message (`publish`)
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#publish-request-message-publish
 */
export type PublishRequestMessage = {
  /**
   * **Publish name**
   *
   * The topic name being published.
   */
  name: string;

  /**
   * **Published UID**
   *
   * A client-generated unique identifier for this publisher. Use the same UID later to unpublish.
   * This is also the identifier that the client will use in MessagePack messages for this topic.
   */
  pubuid: number;

  /**
   * **Type of data**
   *
   * The requested data type (as a string).
   * If the topic is newly created (e.g. there are no other publishers) this sets the value type.
   * If the topic was previously published, this is ignored.
   */
  type: string;

  /**
   * **Properties**
   *
   * Initial topic properties.
   * If the topic is newly created (e.g. there are no other publishers) this sets the topic properties.
   * If the topic was previously published, this is ignored.
   */
  properties: TopicProperties;
};

/**
 * Publish Release Message (`unpublish`)
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#publish-release-message-unpublish
 */
export type PublishReleaseMessage = {
  /**
   * **Publisher UID**
   *
   * The same unique identifier passed to the `publish` message.
   */
  pubuid: number;
};

/**
 * Set Properties Message (`setproperties`)
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#set-properties-message-setproperties
 */
export type SetPropertiesMessage = {
  /**
   * **Topic name**
   */
  name: string;

  /**
   * **Properties to update**
   */
  update: TopicProperties;
};

/**
 * Subscribe Message (`subscribe`)
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#subscribe-message-subscribe
 */
export type SubscribeMessage = {
  /**
   * **Array of topic names or prefixes**
   *
   * One or more topic names or prefixes (if the `prefix` option is true) to start receiving messages for.
   */
  topics: Array<string>;

  /**
   * **Subscription UID**
   *
   * A client-generated unique identifier for this subscription. Use the same UID later to unsubscribe.
   */
  subuid: number;

  /**
   * **Options**
   */
  options: SubscriptionOptions;
};

/**
 * Unsubscribe Message (`unsubscribe`)
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#unsubscribe-message-unsubscribe
 */
export type UnsubscribeMessage = {
  /**
   * **Subscription UID**
   *
   * The same unique identifier passed to the `subscribe` message.
   */
  subuid: number;
};

/**
 * Topic Announcement Message (`announce`)
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#topic-announcement-message-announce
 */
export type TopicAnnouncementMessage = {
  /**
   * **Topic name**
   */
  name: string;

  /**
   * **Topic ID**
   *
   * The identifier that the server will use in MessagePack messages for this topic.
   */
  id: number;

  /**
   * **Data type**
   *
   * The data type for the topic (as a string).
   */
  type: string;

  /**
   * **Publisher UID**
   *
   * If this message was sent in response to a publish message,
   * the Publisher UID provided in that message. Otherwise absent.
   */
  pubuid?: number;

  /**
   * **Properties**
   */
  properties: TopicProperties;
};

/**
 * Topic Removed Message (`unannounce`)
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#topic-removed-message-unannounce
 */
export type TopicRemovedMessage = {
  /**
   * **Topic name**
   */
  name: string;

  /**
   * **Topic ID**
   *
   * The identifier that the server was using for value updates.
   */
  id: number;
};

/**
 * Properties Update Message (`properties`)
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#properties-update-message-properties
 */
export type PropertiesUpdateMessage = {
  /**
   * **Topic name**
   */
  name: string;

  /**
   * **Acknowledgement**
   *
   * `True` if this message is in response to a `setproperties` message from the same client.
   * Otherwise absent.
   */
  ack?: boolean;

  /**
   * **Properties to set**
   */
  update: TopicProperties;
};

/**
 * Supported text data frames.
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#text-data-frames
 */
export type TextDataFrame =
  | {
      method: "publish";
      params: PublishRequestMessage;
    }
  | {
      method: "unpublish";
      params: PublishReleaseMessage;
    }
  | {
      method: "setproperties";
      params: SetPropertiesMessage;
    }
  | {
      method: "subscribe";
      params: SubscribeMessage;
    }
  | {
      method: "unsubscribe";
      params: UnsubscribeMessage;
    }
  | {
      method: "announce";
      params: TopicAnnouncementMessage;
    }
  | {
      method: "unannounce";
      params: TopicRemovedMessage;
    }
  | {
      method: "properties";
      params: PropertiesUpdateMessage;
    };
