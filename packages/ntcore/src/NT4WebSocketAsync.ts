import { NetworkSpecs } from "./NT4Spec";

import type { TextDataFrame } from "./NT4Spec";

// version 4.1 -- v4.1.networktables.first.wpi.edu
// version 4.0 -- networktables.first.wpi.edu
const PROTOCOL_DATA = [NetworkSpecs.protocol41, NetworkSpecs.protocol40];

// https://github.com/wpilibsuite/allwpilib/blob/main/ntcore/doc/networktables4.adoc#rtt-subprotocol
const PROTOCOL_RTT = [NetworkSpecs.protocolRTT];

/** Maximum time in milliseconds to wait for the socket to report closure. */
const CLOSE_TIMEOUT_MS = 1000;

/**
 * A wrapper for `WebSocket` that implements async `connect` and `close` methods.
 *
 * This class manages the lifecycle of the raw websocket internally, creating and
 * destroying the websocket as necessary when establishing and closing the connection.
 */
export class NT4WebSocketAsync {
  private url: string;
  private rtt: boolean;
  private socket: WebSocket | null = null;
  private onMessage?: (_: MessageEvent) => void;
  private onClose?: (_: CloseEvent) => void;

  /**
   * Creates a `WebSocket` wrapper to be used for NT4 communication channel.
   * This constructor does not initiate the connection, see `connect`.
   *
   * @param address server network address
   * @param port sever port
   * @param clientId client identifier
   * @param options connection options
   */
  constructor(
    address: string,
    port: number,
    clientId: string,
    options: {
      /** Callback invoked when socket receives message. */
      onMessage?: (ev: MessageEvent) => void;
      /** Callback invoked when an established connection closes other than by calling `close`. */
      onClose?: (ev: CloseEvent) => void;
      /** `true` to use secure protocol/port; `false` to use unsecure protocol/port (default). */
      secure?: boolean;
      /** `true` to create RTT subprotocol channel; `false` to create default data channel (default). */
      rtt?: boolean;
    }
  ) {
    const schema = options.secure ? "wss" : "ws";

    this.url = `${schema}://${address}:${port}/nt/${clientId}`;
    this.rtt = options.rtt ?? false;
    this.onMessage = options.onMessage;
    this.onClose = options.onClose;
  }

  private onMessageLocal(ev: MessageEvent, source: WebSocket) {
    if (this.onMessage && this.socket === source) {
      this.onMessage(ev);
    }
  }

  private onCloseLocal(ev: CloseEvent, source: WebSocket) {
    if (this.onClose && this.socket === source) {
      this.onClose(ev);
    }
  }

  /** Returns `true` if the socket is in the connected state. */
  public get connected() {
    return this.socket != null && this.socket.readyState === WebSocket.OPEN;
  }

  /** Returns `true` if the socket is in the connecting state. */
  public get connecting() {
    return this.socket != null && this.socket.readyState === WebSocket.CONNECTING;
  }

  /** Returns the subprotocol negotiated with the server. */
  public get protocol() {
    return this.socket?.protocol;
  }

  /** Sends text data frame (JSON serialized). */
  public sendText(data: TextDataFrame | Array<TextDataFrame>) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(Array.isArray(data) ? data : [data]));
    }
  }

  /** Sends binary data frame. */
  public sendBinary(data: Uint8Array) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(data);
    }
  }

  /**
   * Asynchronously terminates the connection.
   *
   * A deliberate close is not reported to the `onClose` callback. The returned promise
   * resolves once the socket is closed, or after {@link CLOSE_TIMEOUT_MS} if the runtime
   * never reports the closure.
   *
   * @param code optional code
   * @param reason optional reason
   */
  public async close(code?: number, reason?: string): Promise<void> {
    const socket = this.socket;
    if (socket == null) {
      return;
    }

    this.socket = null;

    if (socket.readyState === WebSocket.CLOSED) {
      return;
    }

    // websocket is closing asynchronously, we need to wait
    // for the corresponding onclose to fire:
    // attach another listener here and promisify
    return new Promise((resolve) => {
      const timeoutId = setTimeout(resolve, CLOSE_TIMEOUT_MS);
      socket.addEventListener("close", () => {
        clearTimeout(timeoutId);
        resolve();
      });

      socket.close(code, reason);
    });
  }

  /**
   * Asynchronously initiates the connection, closing the existing socket if any.
   *
   * The promise is rejected if the socket fails or closes before the connection is established;
   * such closure is not reported to the `onClose` callback.
   */
  public async connect(): Promise<void> {
    // never leak the previous socket
    void this.close();

    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url, this.rtt ? PROTOCOL_RTT : PROTOCOL_DATA);
      let opened = false;

      socket.binaryType = "arraybuffer";

      this.socket = socket;

      const fail = (event: Event) => {
        if (this.socket === socket) {
          this.socket = null;
          socket.close();
        }

        reject(event);
      };

      socket.addEventListener("message", (_) => this.onMessageLocal(_, socket));
      socket.addEventListener("close", (_) => {
        if (opened) {
          this.onCloseLocal(_, socket);
        } else {
          fail(_);
        }
      });

      socket.onopen = () => {
        opened = true;
        resolve();
      };

      socket.onerror = (event) => {
        // errors after the connection is established are followed by close
        if (!opened) {
          fail(event);
        }
      };
    });
  }
}
