import { decodeMulti, encode } from "@msgpack/msgpack";
import { vi } from "vitest";

import type { Mock } from "vitest";

/** Message sent by the client, text frames are parsed from JSON and binary frames decoded from MessagePack. */
export type SentFrame =
  | { kind: "text"; messages: Array<{ method: string; params: Record<string, unknown> }> }
  | {
      kind: "binary";
      bytes: Uint8Array;
      messages: Array<[number, number, number, unknown]>;
    };

type Listener = { callback: (ev: Event) => void; once: boolean };

/**
 * Minimal `WebSocket` replacement that behaves like the browser implementation
 * as far as the NT4 client is concerned. The test drives the server side.
 *
 * Listeners are invoked directly, so an exception thrown by a listener
 * propagates to the test that triggered the event.
 */
export class FakeWebSocket {
  public static readonly CONNECTING = 0;
  public static readonly OPEN = 1;
  public static readonly CLOSING = 2;
  public static readonly CLOSED = 3;

  public readonly CONNECTING = 0;
  public readonly OPEN = 1;
  public readonly CLOSING = 2;
  public readonly CLOSED = 3;

  /** All sockets constructed since {@link installFakes}. */
  public static instances: Array<FakeWebSocket> = [];

  public readonly url: string;
  public readonly protocols: Array<string>;
  public protocol = "";
  public readyState = FakeWebSocket.CONNECTING;
  public binaryType: BinaryType = "blob";
  public onopen: ((ev: Event) => void) | null = null;
  public onerror: ((ev: Event) => void) | null = null;
  public onclose: ((ev: Event) => void) | null = null;
  public onmessage: ((ev: MessageEvent) => void) | null = null;

  /** Frames sent by the client. */
  public readonly sent: Array<SentFrame> = [];

  /** Arguments of `close` calls made by the client. */
  public readonly closeCalls: Array<{ code?: number; reason?: string }> = [];

  private readonly listeners = new Map<string, Array<Listener>>();

  constructor(url: string | URL, protocols?: string | Array<string>) {
    this.url = url.toString();
    this.protocols = protocols == null ? [] : typeof protocols === "string" ? [protocols] : [...protocols];
    FakeWebSocket.instances.push(this);
  }

  public addEventListener(type: string, callback: (ev: Event) => void, options?: boolean | AddEventListenerOptions) {
    const once = typeof options === "object" && options.once === true;
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), { callback, once }]);
  }

  public removeEventListener(type: string, callback: (ev: Event) => void) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((l) => l.callback !== callback)
    );
  }

  /** Number of listeners registered for the event type. */
  public listenerCount(type: string) {
    return this.listeners.get(type)?.length ?? 0;
  }

  private fire(type: string, ev: Event) {
    for (const listener of this.listeners.get(type) ?? []) {
      if (listener.once) {
        this.removeEventListener(type, listener.callback);
      }
      listener.callback.call(this, ev);
    }
    const handler = (this as unknown as Record<string, ((ev: Event) => void) | null>)[`on${type}`];
    handler?.call(this, ev);
  }

  private fireClose(code: number, reason = "") {
    this.readyState = FakeWebSocket.CLOSED;
    this.fire("close", Object.assign(new Event("close"), { code, reason, wasClean: code !== 1006 }));
  }

  public send(data: string | ArrayBufferLike | ArrayBufferView) {
    if (this.readyState === FakeWebSocket.CONNECTING) {
      throw new DOMException("Still in CONNECTING state.", "InvalidStateError");
    }

    if (this.readyState !== FakeWebSocket.OPEN) {
      return;
    }

    if (typeof data === "string") {
      this.sent.push({ kind: "text", messages: JSON.parse(data) });
    } else {
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
        : new Uint8Array(data as ArrayBuffer).slice();
      this.sent.push({
        kind: "binary",
        bytes,
        messages: [...decodeMulti(bytes)] as Array<[number, number, number, unknown]>,
      });
    }
  }

  public close(code?: number, reason?: string) {
    this.closeCalls.push({ code, reason });

    if (this.readyState === FakeWebSocket.CLOSING || this.readyState === FakeWebSocket.CLOSED) {
      return;
    }

    if (this.readyState === FakeWebSocket.CONNECTING) {
      // browsers fail the connection: error followed by close, both asynchronously
      this.readyState = FakeWebSocket.CLOSING;
      setTimeout(() => {
        this.readyState = FakeWebSocket.CLOSED;
        this.fire("error", new Event("error"));
        this.fireClose(1006);
      }, 0);
      return;
    }

    this.readyState = FakeWebSocket.CLOSING;
    setTimeout(() => this.fireClose(code ?? 1005, reason), 0);
  }

  // ---- server side controls ----

  /** Completes the handshake with the specified negotiated subprotocol. */
  public serverOpen(protocol: string) {
    this.protocol = protocol;
    this.readyState = FakeWebSocket.OPEN;
    this.fire("open", new Event("open"));
  }

  /** Fails the handshake (or the connection): error followed by close. */
  public serverFail() {
    this.readyState = FakeWebSocket.CLOSED;
    this.fire("error", new Event("error"));
    this.fireClose(1006);
  }

  /** Closes the connection from the server side. */
  public serverClose(code = 1000, reason = "") {
    this.fireClose(code, reason);
  }

  /** Delivers a text frame; non-string data is serialized to JSON. */
  public serverText(data: unknown) {
    this.fire("message", new MessageEvent("message", { data: typeof data === "string" ? data : JSON.stringify(data) }));
  }

  /** Delivers a binary frame consisting of the specified MessagePack messages (or raw bytes). */
  public serverBinary(...messages: Array<unknown>) {
    const parts = messages.map((m) => (m instanceof Uint8Array ? m : encode(m)));
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    this.fire("message", new MessageEvent("message", { data: bytes.buffer }));
  }

  /** Text messages sent by the client (flattened). */
  public get sentText() {
    return this.sent.flatMap((f) => (f.kind === "text" ? f.messages : []));
  }

  /** Binary messages sent by the client (flattened). */
  public get sentBinary() {
    return this.sent.flatMap((f) => (f.kind === "binary" ? f.messages : []));
  }

  /** Binary messages sent by the client excluding RTT probes. */
  public get sentValues() {
    return this.sentBinary.filter((m) => m[0] !== -1);
  }

  /** RTT probes sent by the client. */
  public get sentRTT() {
    return this.sentBinary.filter((m) => m[0] === -1);
  }

  /** Replies to the last RTT probe as the server would, with the specified server time. */
  public replyRTT(serverTime_μs: number) {
    const probe = this.sentRTT.at(-1);
    if (!probe) {
      throw new Error("no RTT probe was sent");
    }
    this.serverBinary([-1, serverTime_μs, probe[2], probe[3]]);
  }
}

export type FetchBehavior = "ok" | "not-ok" | "throw" | "pending";

/** Installed fakes. */
export type Fakes = {
  fetch: Mock<(input: string) => Promise<Response>>;
  /** Behavior of subsequent `fetch` calls. */
  fetchBehavior: FetchBehavior;
  /** Resolvers of pending `fetch` calls (for `"pending"` behavior). */
  pendingFetches: Array<(ok: boolean) => void>;
};

/** Installs fake `WebSocket`, `fetch` and timers. */
export function installFakes(): Fakes {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];

  const fakes: Fakes = {
    fetchBehavior: "ok",
    pendingFetches: [],
    fetch: vi.fn(async (input: string) => {
      void input;
      switch (fakes.fetchBehavior) {
        case "ok":
          return { ok: true } as Response;
        case "not-ok":
          return { ok: false } as Response;
        case "throw":
          throw new TypeError("fetch failed");
        case "pending":
          return new Promise<Response>((resolve) => {
            fakes.pendingFetches.push((ok) => resolve({ ok } as Response));
          });
      }
    }),
  };

  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal("fetch", fakes.fetch);
  return fakes;
}

/** Removes the fakes. */
export function uninstallFakes() {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

/** Lets pending promises and zero-delay timers run. */
export async function flush() {
  await vi.advanceTimersByTimeAsync(0);
}

/** Returns the last constructed socket. */
export function lastSocket() {
  const socket = FakeWebSocket.instances.at(-1);
  if (!socket) {
    throw new Error("no socket was constructed");
  }
  return socket;
}

/** Returns the sockets that are not closed. */
export function liveSockets() {
  return FakeWebSocket.instances.filter((s) => s.readyState !== FakeWebSocket.CLOSED);
}
