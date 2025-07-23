import type { Maybe } from "./utility";

type CurrencyCode = Intl.NumberFormatOptions["currency"];

export type CurrencyFormatOptions = {
  /**
   * Indicates use of accounting format instead of a standard format
   * where negative values are presented with a minus sign.
   */
  accounting?: boolean;

  /** Currency presentation: `symbol`, `narrowSymbol`, `code` or `name`. */
  presentation?: Intl.NumberFormatOptions["currencyDisplay"];

  /** An optional representation of an empty value. */
  emptyValue?: string | undefined;
};

export type NumberFormatOptions = {
  /** Numeric format notation: `standard`, `scientific`, `engineering`, `compact`. */
  notation?: Intl.NumberFormatOptions["notation"];

  /** Maximum number of fraction digits. */
  maximumFractionDigits?: Intl.NumberFormatOptions["maximumFractionDigits"];

  /** An optional representation of an empty value. */
  emptyValue?: string | undefined;
};

export type DateTimeFormatMode = "date" | "time" | "date-time";
export type DateTimeFormatOptions = {
  /** Formatting mode: `date`, `time`, `date-time`. */
  mode?: DateTimeFormatMode;

  /** Date formatting style when using absolute formatting mode. */
  dateStyle?: Intl.DateTimeFormatOptions["dateStyle"];

  /** Time formatting style when using absolute formatting mode. */
  timeStyle?: Intl.DateTimeFormatOptions["timeStyle"];

  /** An optional representation of an empty value. */
  emptyValue?: string | undefined;
};

export type RelativeTimeFormatResolution = "auto" | "second" | "minute" | "hour" | "day" | "month" | "year";
export type RelativeTimeFormatOptions = {
  /** Indicates that the first character must be upper-cased. */
  uppercase?: boolean;

  /** Resolution used for formatting. */
  resolution?: RelativeTimeFormatResolution;

  /** An optional representation of an empty value. */
  emptyValue?: string | undefined;
};

export type FormatOptions = {
  number?: NumberFormatOptions;
  currency?: CurrencyFormatOptions;
  dateTime?: DateTimeFormatOptions;
  relativeTime?: RelativeTimeFormatOptions;
};

export class Format {
  private readonly locale: string | undefined;
  private readonly dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

  private readonly relativeTimeFormats = new Map<string, Intl.RelativeTimeFormat>();

  private readonly numberFormats = new Map<string, Intl.NumberFormat>();
  private readonly currencyFormats = new Map<string, Intl.NumberFormat>();

  private readonly options: Required<FormatOptions>;

  private static getOrCreateFormat<T, Options>(
    map: Map<string, T>,
    key: string,
    locale: string | undefined,
    options: Options | undefined,
    IntlFormat: new (_locale: string | undefined, _options: Options | undefined) => T
  ) {
    let fmt = map.get(key);
    if (!fmt) {
      fmt = new IntlFormat(locale, options);
      map.set(key, fmt);
    }
    return fmt;
  }

  public getDateTimeFormat(locale?: string, options?: DateTimeFormatOptions) {
    locale = locale ?? this.locale;
    const mode = options?.mode ?? this.options.dateTime.mode;
    const intlOptions = {
      dateStyle: mode !== "time" ? (options?.dateStyle ?? this.options.dateTime.dateStyle) : undefined,
      timeStyle: mode !== "date" ? (options?.timeStyle ?? this.options.dateTime.timeStyle) : undefined,
    } as const;

    return Format.getOrCreateFormat(
      this.dateTimeFormats,
      `${locale ?? ""}|${intlOptions.dateStyle ?? ""};${intlOptions.timeStyle ?? ""}`,
      locale,
      intlOptions,
      Intl.DateTimeFormat
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  public getRelativeTimeFormat(locale?: string, _?: RelativeTimeFormatOptions) {
    locale = locale ?? this.locale;
    return Format.getOrCreateFormat(
      this.relativeTimeFormats,
      locale ?? "",
      locale,
      {
        numeric: "auto",
        style: "long",
      },
      Intl.RelativeTimeFormat
    );
  }

  public getNumberFormat(locale?: string, options?: NumberFormatOptions) {
    locale = locale ?? this.locale;
    const intlOptions = {
      style: "decimal",
      notation: options?.notation ?? this.options.number.notation,
      maximumFractionDigits: options?.maximumFractionDigits ?? this.options.number.maximumFractionDigits,
    } as const;

    return Format.getOrCreateFormat(
      this.numberFormats,
      `${locale ?? ""}|${intlOptions.notation ?? ""};${intlOptions.maximumFractionDigits ?? ""}`,
      locale,
      intlOptions,
      Intl.NumberFormat
    );
  }

  public getCurrencyFormat(currency: CurrencyCode, locale?: string, options?: CurrencyFormatOptions) {
    locale = locale ?? this.locale;
    const intlOptions = {
      style: "currency",
      currency,
      currencySign: (options?.accounting ?? this.options.currency.accounting) ? "accounting" : "standard",
      currencyDisplay: options?.presentation ?? this.options.currency.presentation,
    } as const;

    return Format.getOrCreateFormat(
      this.currencyFormats,
      `${locale ?? ""}|${currency};${intlOptions.currencySign ?? ""};${intlOptions.currencyDisplay ?? ""}`,
      locale,
      intlOptions,
      Intl.NumberFormat
    );
  }

  /** Default formatter. */
  public static default: Format = new Format();

  constructor(locale?: string, options?: FormatOptions) {
    this.locale = locale;
    this.options = {
      number: { ...options?.number },
      currency: {
        accounting: options?.currency?.accounting ?? false,
        presentation: options?.currency?.presentation ?? "symbol",
        emptyValue: options?.currency?.emptyValue,
      },
      dateTime: {
        mode: options?.dateTime?.mode ?? "date",
        dateStyle: options?.dateTime?.dateStyle ?? "medium",
        timeStyle: options?.dateTime?.timeStyle ?? "medium",
        emptyValue: options?.dateTime?.emptyValue,
      },
      relativeTime: {
        uppercase: options?.relativeTime?.uppercase ?? false,
        resolution: options?.relativeTime?.resolution ?? "auto",
        emptyValue: options?.relativeTime?.emptyValue,
      },
    };
  }

  /** Formats absolute date/time value. */
  public date = (value: Date | undefined | null, options?: DateTimeFormatOptions) => {
    if (value == null) {
      return options?.emptyValue ?? this.options.dateTime.emptyValue;
    }

    return this.getDateTimeFormat(this.locale, options).format(value);
  };

  /** Formats absolute time-only value. */
  public time = (value: Date | undefined | null, options?: DateTimeFormatOptions) => {
    if (value == null) {
      return options?.emptyValue ?? this.options.dateTime.emptyValue;
    }

    return this.getDateTimeFormat(this.locale, {
      ...options,
      mode: "time",
    }).format(value);
  };

  /** Formats date/time value relative to now or the specified origin. */
  public relativeTime = (value: Date | undefined | null, origin?: Date, options?: RelativeTimeFormatOptions) => {
    if (value == null) {
      return options?.emptyValue ?? this.options.dateTime.emptyValue;
    }

    origin = origin ?? new Date();
    let delta = value.getTime() - origin.getTime();

    const THRESHOLD_SECOND = 90 * 1e3; // within 90 seconds
    const THRESHOLD_MINUTE = 60 * 60 * 1e3; // within an hour
    const THRESHOLD_HOUR = 24 * 60 * 60 * 1e3; // within a day (24 hours)
    const THRESHOLD_DAY = 30 * 24 * 60 * 60 * 1e3; // within 30 days
    const THRESHOLD_MONTH = 548 * 24 * 60 * 60 * 1e3; // within ~18 months (548 days)

    let resolution = options?.resolution ?? this.options.relativeTime.resolution ?? "auto";
    if (resolution === "auto") {
      const d = Math.abs(delta);
      if (d <= THRESHOLD_SECOND) {
        resolution = "second";
      } else if (d < THRESHOLD_MINUTE) {
        resolution = "minute";
      } else if (d < THRESHOLD_HOUR) {
        resolution = "hour";
      } else if (d < THRESHOLD_DAY) {
        resolution = "day";
      } else if (d < THRESHOLD_MONTH) {
        resolution = "month";
      } else {
        resolution = "year";
      }
    }

    const fmt = this.getRelativeTimeFormat(this.locale, options);
    const transform =
      (options?.uppercase ?? this.options.relativeTime.uppercase)
        ? (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
        : (s: string) => s;

    if (resolution === "second") {
      return transform(fmt.format(Math.floor(delta / 1e3), "second"));
    }

    if (resolution === "minute") {
      return transform(fmt.format(Math.floor(delta / (60 * 1e3)), "minute"));
    }

    if (resolution === "hour") {
      return transform(fmt.format(Math.round(delta / (60 * 60 * 1e3)), "hour"));
    }

    if (resolution === "day") {
      // discard time portion (floor to the UTC date)
      delta =
        new Date(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()).getTime() -
        origin.setUTCHours(0, 0, 0, 0);
      return transform(fmt.format(Math.floor(delta / (24 * 60 * 60 * 1e3)), "day"));
    }

    const deltaYears = value.getUTCFullYear() - origin.getUTCFullYear();
    const deltaMonths = value.getUTCMonth() - origin.getUTCMonth();

    if (resolution === "month") {
      return transform(fmt.format(deltaYears * 12 + deltaMonths, "month"));
    }

    return transform(fmt.format(deltaYears, "year"));
  };

  /** Formats numeric value. */
  public number = (value: Maybe<number | bigint>, options?: NumberFormatOptions) => {
    if (value == null || Number.isNaN(value)) {
      return options?.emptyValue ?? this.options.number.emptyValue;
    }

    return this.getNumberFormat(this.locale, options).format(value);
  };

  /** Formats monetary value with the specified currency code. */
  public currency = (value: Maybe<number | bigint>, currency: CurrencyCode, options?: CurrencyFormatOptions) => {
    if (value == null || Number.isNaN(value)) {
      return options?.emptyValue ?? this.options.currency.emptyValue;
    }

    return this.getCurrencyFormat(currency, this.locale, options).format(value);
  };
}
