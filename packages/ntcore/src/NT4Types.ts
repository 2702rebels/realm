/**
 * Topic properties, including well-known properties
 *
 * https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#properties
 */
export type TopicProperties = Record<string, unknown> & {
  /**
   * **Persistent flag**
   *
   * If `true`, the last set value will be periodically saved to persistent storage on the server
   * and be restored during server startup. Topics with this property set to `true` will not
   * be deleted by the server when the last publisher stops publishing.
   */
  persistent?: boolean;

  /**
   * **Retained flag**
   *
   * Topics with this property set to `true` will not be deleted by the server when
   * the last publisher stops publishing.
   */
  retained?: boolean;

  /**
   * **Cached flag**
   *
   * If `false`, the server and clients will not store the value of the topic.
   * This means that only value updates will be available for the topic.
   */
  cached?: boolean;
};

/**
 * Subscription options, including well-known options
 */
export type SubscriptionOptions = Record<string, unknown> & {
  /**
   * **Periodic sweep time (in seconds)**
   *
   * How frequently the server should send changes. The server may send more frequently than this
   * (e.g. use a combined minimum period for all values) or apply a restricted range to this value
   * The default if unspecified is 100 ms (same as NT 3.0).
   */
  periodic?: number;

  /**
   * **All changes flag**
   *
   * If `true`, the server should send all value changes over the wire. If `false`, only
   * the most recent value is sent (same as NT 3.0 behavior). If not specified, defaults to `false`.
   */
  all?: boolean;

  /**
   * **No value changes flag**
   *
   * If `true`, the server should not send any value changes over the wire regardless of other options.
   * This is useful for only getting topic announcements. If `false`, value changes are sent in accordance
   * with other options. If not specified, defaults to `false`.
   */
  topicsonly?: boolean;

  /**
   * **Prefix flag**
   *
   * If `true`, any topic starting with the name in the subscription topics list is subscribed to,
   * not just exact matches. If not specified, defaults to `false`.
   */
  prefix?: boolean;
};
