import type { Maybe } from "./utility";

export class Collator {
  private readonly collator: Intl.Collator;

  /** Default collator. */
  public static default: Collator = new Collator();

  constructor(locale?: string) {
    this.collator = new Intl.Collator(locale);
  }

  /** Compares two string values. */
  public string = (a: Maybe<string>, b: Maybe<string>) => {
    if (a == null) {
      return b == null ? 0 : -1;
    }
    if (b == null) {
      return 1;
    }
    return this.collator.compare(a, b);
  };

  /** Compares two numeric values. */
  public number = (a: Maybe<number>, b?: Maybe<number>) => {
    if (a == null || Number.isNaN(a)) {
      return b == null || Number.isNaN(b) ? 0 : -1;
    }
    if (b == null || Number.isNaN(b)) {
      return 1;
    }
    return a === b ? 0 : a < b ? -1 : 1;
  };

  /** Compares two boolean values. */
  public bool = (a: Maybe<boolean>, b: Maybe<boolean>) => {
    if (a == null) {
      return b == null ? 0 : -1;
    }
    if (b == null) {
      return 1;
    }
    return Number(a) - Number(b);
  };

  /** Compares two `Date` values. */
  public date = (a: Maybe<Date>, b: Maybe<Date>) => {
    if (a == null) {
      return b == null ? 0 : -1;
    }
    if (b == null) {
      return 1;
    }
    return a.getTime() - b.getTime();
  };
}
