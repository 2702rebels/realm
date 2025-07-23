type Message = string | Error;

export class Logger {
  private readonly consoleLoggingEnabled: boolean;
  public noDebug = false;

  public static readonly Default = new Logger();

  private constructor() {
    this.consoleLoggingEnabled = true;
  }

  public info = <TContext>(message: Message, context?: TContext) => {
    if (this.consoleLoggingEnabled) {
      if (context != null) console.log(`#️⃣ ${message}`, context);
      else console.log(`#️⃣ ${message}`);
    }
  };

  public warn = <TContext>(message: Message, context?: TContext) => {
    if (this.consoleLoggingEnabled) {
      if (context != null) console.warn(`#️⃣ ${message}`, context);
      else console.warn(`#️⃣ ${message}`);
    }
  };

  public debug = <TContext>(message: Message, context?: TContext) => {
    if (this.consoleLoggingEnabled && !this.noDebug) {
      if (context != null) console.debug(`#️⃣ ${message}`, context);
      else console.debug(`#️⃣ ${message}`);
    }
  };

  public error = <TContext>(message: Message, context?: TContext) => {
    if (this.consoleLoggingEnabled) {
      console.error(`💣 ${message}`, context);
    }
  };
}
