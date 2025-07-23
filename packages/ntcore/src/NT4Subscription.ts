import type { SubscriptionOptions } from "./NT4Types";

/** Contains information about NT4 subscription. */
export class NT4Subscription {
  /** Subscription UID. */
  public readonly uid: number;

  /** Subscription options. */
  public readonly options: SubscriptionOptions;

  /** Subscribed topic names or prefixes. */
  public readonly topics: Set<string>;

  constructor(uid: number, topics: Iterable<string>, options?: SubscriptionOptions) {
    this.uid = uid;
    this.topics = new Set(typeof topics === "string" ? [topics] : topics);
    this.options = options ?? {};
  }
}
