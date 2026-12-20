import { encode } from "@msgpack/msgpack";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Logger } from "@2702rebels/logger";

import { NT4Client } from "./NT4Client";
import { FakeWebSocket, flush, installFakes, lastSocket, liveSockets, uninstallFakes } from "./testing/FakeWebSocket";

import type { NT4ClientOptions } from "./NT4Client";
import type { PropertiesUpdateMessage } from "./NT4Spec";
import type { Fakes } from "./testing/FakeWebSocket";

const P41 = "v4.1.networktables.first.wpi.edu";
const P40 = "networktables.first.wpi.edu";
const PRTT = "rtt.networktables.first.wpi.edu";

/** MessagePack options used to encode values. */
type ValueEncoding = { forceIntegerToFloat?: boolean; forceFloat32?: boolean } | undefined;

let fakes: Fakes;
let logError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fakes = installFakes();
  Logger.Default.noDebug = true;
  logError = vi.spyOn(Logger.Default, "error").mockImplementation(() => {});
});

afterEach(() => {
  uninstallFakes();
});

function createClient(options: Partial<NT4ClientOptions> = {}) {
  const callbacks = {
    onConnect: vi.fn(),
    onDisconnect: vi.fn(),
    onTopicAnnounced: vi.fn(),
    onTopicRemoved: vi.fn(),
    onTopicUpdated: vi.fn(),
    onDataReceived: vi.fn(),
  };
  const client = new NT4Client("host", "test", { ...callbacks, ...options });
  return { client, ...callbacks };
}

/** Lets the client open the data socket, completes the handshake with the protocol and returns sockets. */
async function connect(client: NT4Client, protocol = P41) {
  client.connect();
  await flush();
  const data = lastSocket();
  data.serverOpen(protocol);
  await flush();
  let rtt: FakeWebSocket | null = null;
  if (protocol === P41) {
    rtt = lastSocket();
    expect(rtt).not.toBe(data);
    rtt.serverOpen(PRTT);
    await flush();
  }
  return { data, rtt: rtt as FakeWebSocket };
}

/** Byte-level MessagePack frame [id, timestamp, type, value] with value encoded using the options. */
function frame(id: number, timestamp: number, type: number, value: unknown, valueOptions?: ValueEncoding) {
  const parts = [Uint8Array.of(0x94), encode(id), encode(timestamp), encode(type), encode(value, { ...valueOptions })];
  return Uint8Array.from(parts.flatMap((p) => [...p]));
}

const announce = (name: string, id: number, type = "double", properties = {}, pubuid?: number) => ({
  method: "announce",
  params: { name, id, type, properties, ...(pubuid != null ? { pubuid } : {}) },
});

describe("connection", () => {
  it("probes the server over http and connects to ws", async () => {
    const { client } = createClient();
    client.connect();
    expect(client.state).toBe("connecting");
    await flush();
    expect(fakes.fetch).toHaveBeenCalledWith("http://host:5810", expect.anything());
    expect(lastSocket().url).toBe("ws://host:5810/nt/test");
  });

  it("probes the server over https when secure", async () => {
    const { client } = createClient({ secure: true });
    client.connect();
    await flush();
    expect(fakes.fetch).toHaveBeenCalledWith("https://host:5811", expect.anything());
    expect(lastSocket().url).toBe("wss://host:5811/nt/test");
  });

  it("rejects client identifier with '@'", () => {
    expect(() => new NT4Client("host", "a@b", {})).toThrow();
  });

  it.each(["throw", "not-ok"] as const)("retries per policy when probe fails (%s), aborts on negative", async (b) => {
    fakes.fetchBehavior = b;
    const retryPolicy = vi.fn((attempts: number) => (attempts < 3 ? attempts * 100 : -1));
    const { client } = createClient({ retryPolicy });
    client.connect();
    await flush();
    expect(fakes.fetch).toHaveBeenCalledTimes(1);
    expect(retryPolicy).toHaveBeenLastCalledWith(1);
    expect(client.state).toBe("connecting");

    await vi.advanceTimersByTimeAsync(99);
    expect(fakes.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fakes.fetch).toHaveBeenCalledTimes(2);
    expect(retryPolicy).toHaveBeenLastCalledWith(2);

    await vi.advanceTimersByTimeAsync(200);
    expect(fakes.fetch).toHaveBeenCalledTimes(3);
    expect(retryPolicy).toHaveBeenLastCalledWith(3);
    expect(client.state).toBe("disconnected");
    expect(FakeWebSocket.instances).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakes.fetch).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("connect after policy abort starts counting attempts from scratch", async () => {
    fakes.fetchBehavior = "throw";
    const retryPolicy = vi.fn((attempts: number) => (attempts < 2 ? 100 : -1));
    const { client } = createClient({ retryPolicy });
    client.connect();
    await vi.advanceTimersByTimeAsync(100);
    expect(client.state).toBe("disconnected");
    expect(retryPolicy.mock.calls).toEqual([[1], [2]]);

    client.connect();
    await flush();
    expect(retryPolicy).toHaveBeenLastCalledWith(1);
    expect(client.state).toBe("connecting");
  });

  it("negotiates 4.1: separate RTT socket, 250ms pings on it, 1s timeout", async () => {
    const { client, onConnect } = createClient();
    const { data, rtt } = await connect(client, P41);
    expect(rtt.protocols).toEqual([PRTT]);
    expect(rtt.url).toBe("ws://host:5810/nt/test");
    expect(client.state).toBe("connected");
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(client.pingTimeoutMilliseconds).toBe(1000);

    expect(rtt.sentRTT).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(rtt.sentRTT).toHaveLength(2);
    expect(data.sentRTT).toHaveLength(0);
    expect(rtt.sentText).toHaveLength(0);
  });

  it("negotiates 4.0: no RTT socket, 1s pings on the data socket, 3s timeout", async () => {
    const { client, onConnect } = createClient();
    const { data } = await connect(client, P40);
    expect(FakeWebSocket.instances).toEqual([data]);
    expect(client.state).toBe("connected");
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(client.pingTimeoutMilliseconds).toBe(3000);

    expect(data.sentRTT).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(data.sentRTT).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(data.sentRTT).toHaveLength(2);
  });

  it("synchronizes time on 4.0", async () => {
    const { client } = createClient();
    const { data } = await connect(client, P40);
    expect(client.serverTimeMicroseconds()).toBeNull();
    data.replyRTT(1_000_000);
    expect(client.serverTimeMicroseconds()).toBe(1_000_000);
  });

  it("times out on 4.0 after 3s without RTT replies", async () => {
    const { client, onDisconnect } = createClient();
    const { data } = await connect(client, P40);
    data.replyRTT(1_000_000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(client.state).toBe("connected");
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.state).toBe("connecting");
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(data.closeCalls[0]).toEqual({ code: 4001, reason: "timeout" });
  });

  it("times out when the server never answers a ping", async () => {
    const { client, onDisconnect } = createClient();
    const { data, rtt } = await connect(client, P41);
    await vi.advanceTimersByTimeAsync(1250);
    expect(client.state).toBe("connecting");
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(data.readyState).not.toBe(FakeWebSocket.OPEN);
    expect(rtt.readyState).not.toBe(FakeWebSocket.OPEN);
  });

  it("falls back to pings on the data socket when the RTT socket fails to open", async () => {
    const { client, onConnect, onDisconnect } = createClient();
    client.connect();
    await flush();
    const data = lastSocket();
    data.serverOpen(P41);
    await flush();
    const rtt = lastSocket();
    rtt.serverFail();
    await flush();

    expect(client.state).toBe("connected");
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(data.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.pingTimeoutMilliseconds).toBe(3000);
    expect(data.sentRTT).toHaveLength(1);
    data.replyRTT(5_000_000);
    expect(client.serverTimeMicroseconds()).toBe(5_000_000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(data.sentRTT).toHaveLength(2);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("reconnects when the server closes the data socket, with backoff and attempts reset", async () => {
    const retryPolicy = vi.fn(() => 500);
    const { client, onConnect, onDisconnect } = createClient({ retryPolicy });
    const { data, rtt } = await connect(client, P41);
    rtt.replyRTT(1_000_000);

    fakes.fetchBehavior = "throw";
    data.serverClose(1001);
    expect(client.state).toBe("connecting");
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(client.serverTimeMicroseconds()).toBeNull();
    expect(client.networkLatencyMicroseconds).toBeNull();
    await flush();
    expect(rtt.readyState).toBe(FakeWebSocket.CLOSED);
    expect(fakes.fetch).toHaveBeenCalledTimes(2);
    expect(retryPolicy).toHaveBeenLastCalledWith(1);

    await vi.advanceTimersByTimeAsync(500);
    expect(fakes.fetch).toHaveBeenCalledTimes(3);
    expect(retryPolicy).toHaveBeenLastCalledWith(2);

    fakes.fetchBehavior = "ok";
    await vi.advanceTimersByTimeAsync(500);
    lastSocket().serverOpen(P41);
    await flush();
    lastSocket().serverOpen(PRTT);
    await flush();
    expect(client.state).toBe("connected");
    expect(onConnect).toHaveBeenCalledTimes(2);
    expect(liveSockets()).toHaveLength(2);

    // attempts were reset after the successful connection
    fakes.fetchBehavior = "throw";
    FakeWebSocket.instances.at(-2)!.serverClose(1001);
    await flush();
    expect(retryPolicy).toHaveBeenLastCalledWith(1);
    expect(onDisconnect).toHaveBeenCalledTimes(2);
  });

  it("RTT socket closed by the server leads to timeout and reconnect", async () => {
    const { client, onDisconnect } = createClient();
    const { data, rtt } = await connect(client, P41);
    rtt.replyRTT(1_000_000);
    rtt.serverClose(1001);
    expect(client.state).toBe("connected");
    await vi.advanceTimersByTimeAsync(1250);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(data.closeCalls[0]).toEqual({ code: 4001, reason: "timeout" });
    expect(client.state).toBe("connecting");
  });

  it("ping timeout closes, notifies once and reconnects", async () => {
    const { client, onDisconnect } = createClient();
    const { data, rtt } = await connect(client, P41);
    rtt.replyRTT(1_000_000);
    await vi.advanceTimersByTimeAsync(1250);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(data.closeCalls[0]).toEqual({ code: 4001, reason: "timeout" });
    await flush();
    expect(fakes.fetch).toHaveBeenCalledTimes(2);
    expect(client.state).toBe("connecting");
    await vi.advanceTimersByTimeAsync(5000);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it("honours ping timeout override", async () => {
    const { client, onDisconnect } = createClient({ pingTimeoutMilliseconds: 5000 });
    const { rtt } = await connect(client, P41);
    expect(client.pingTimeoutMilliseconds).toBe(5000);
    rtt.replyRTT(1_000_000);
    await vi.advanceTimersByTimeAsync(4750);
    expect(onDisconnect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it("setPingTimeoutMilliseconds overrides and resets to protocol default (4.1)", async () => {
    const { client } = createClient();
    await connect(client, P41);
    client.setPingTimeoutMilliseconds(2000);
    expect(client.pingTimeoutMilliseconds).toBe(2000);
    client.setPingTimeoutMilliseconds(undefined);
    expect(client.pingTimeoutMilliseconds).toBe(1000);
  });

  it("setPingTimeoutMilliseconds resets to protocol default (4.0)", async () => {
    const { client } = createClient({ pingTimeoutMilliseconds: 200 });
    await connect(client, P40);
    expect(client.pingTimeoutMilliseconds).toBe(200);
    client.setPingTimeoutMilliseconds(undefined);
    expect(client.pingTimeoutMilliseconds).toBe(3000);
  });

  it("setPingTimeoutMilliseconds applies to the next connection", async () => {
    const { client } = createClient();
    client.setPingTimeoutMilliseconds(7000);
    await connect(client, P41);
    expect(client.pingTimeoutMilliseconds).toBe(7000);
  });
});

describe("disconnect", () => {
  it("cleans up a connected client at once", async () => {
    const { client, onDisconnect } = createClient();
    const { data, rtt } = await connect(client, P41);
    rtt.replyRTT(1_000_000);
    data.serverText([announce("/a", 1)]);

    client.disconnect();
    expect(client.state).toBe("disconnected");
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(client.serverTimeMicroseconds()).toBeNull();
    await flush();
    expect(data.readyState).toBe(FakeWebSocket.CLOSED);
    expect(rtt.readyState).toBe(FakeWebSocket.CLOSED);
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.state).toBe("disconnected");
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(fakes.fetch).toHaveBeenCalledTimes(1);

    // announced topics were dropped: values of the old topic id are not delivered
    data.serverBinary([1, 5, 1, 1.5]);
    expect(logError).not.toHaveBeenCalled();
  });

  it("allows connecting again", async () => {
    const { client, onConnect } = createClient();
    await connect(client, P41);
    client.disconnect();
    await flush();
    const { data } = await connect(client, P41);
    expect(client.state).toBe("connected");
    expect(onConnect).toHaveBeenCalledTimes(2);
    expect(liveSockets()).toHaveLength(2);
    expect(liveSockets()).toContain(data);
  });

  it("does not notify when the connection was never established", async () => {
    const { client, onDisconnect } = createClient();
    client.connect();
    await flush();
    client.disconnect();
    expect(client.state).toBe("disconnected");
    await flush();
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(liveSockets()).toHaveLength(0);
  });

  it("is a no-op when not connected", () => {
    const { client, onDisconnect } = createClient();
    client.disconnect();
    expect(client.state).toBe("disconnected");
    expect(onDisconnect).not.toHaveBeenCalled();
  });

  it("cancels pending probe", async () => {
    fakes.fetchBehavior = "pending";
    const { client } = createClient();
    client.connect();
    await flush();
    client.disconnect();
    fakes.pendingFetches[0]!(true);
    await flush();
    expect(client.state).toBe("disconnected");
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("cancels pending RTT socket", async () => {
    const { client } = createClient();
    client.connect();
    await flush();
    lastSocket().serverOpen(P41);
    await flush();
    client.disconnect();
    await flush();
    expect(client.state).toBe("disconnected");
    expect(liveSockets()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakes.fetch).toHaveBeenCalledTimes(1);
  });

  it("connect from onDisconnect is honoured", async () => {
    const { client, onDisconnect } = createClient();
    onDisconnect.mockImplementation(() => client.connect());
    await connect(client, P41);
    client.disconnect();
    expect(client.state).toBe("connecting");
    await flush();
    expect(fakes.fetch).toHaveBeenCalledTimes(2);
  });

  it("disconnect from onDisconnect stops reconnecting after remote close", async () => {
    const { client, onDisconnect } = createClient();
    onDisconnect.mockImplementation(() => client.disconnect());
    const { data } = await connect(client, P41);
    data.serverClose(1001);
    expect(client.state).toBe("disconnected");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakes.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("connection attempts are exclusive", () => {
  it("connect, disconnect, connect while probing runs a single attempt", async () => {
    fakes.fetchBehavior = "pending";
    const { client } = createClient();
    client.connect();
    await flush();
    client.disconnect();
    client.connect();
    await flush();
    expect(fakes.pendingFetches).toHaveLength(2);
    fakes.pendingFetches[0]!(true);
    fakes.pendingFetches[1]!(true);
    await flush();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(client.state).toBe("connecting");
  });

  it("connect, disconnect, connect during retry backoff runs a single chain", async () => {
    fakes.fetchBehavior = "throw";
    const { client } = createClient({ retryPolicy: () => 1000 });
    client.connect();
    await flush();
    client.disconnect();
    expect(client.state).toBe("disconnected");
    client.connect();
    await flush();
    expect(fakes.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fakes.fetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fakes.fetch).toHaveBeenCalledTimes(4);
  });

  it("connect, disconnect, connect while the data socket is connecting opens one connection", async () => {
    const { client, onConnect } = createClient();
    client.connect();
    await flush();
    const first = lastSocket();
    client.disconnect();
    client.connect();
    await flush();
    expect(first.readyState).toBe(FakeWebSocket.CLOSED);
    const second = lastSocket();
    expect(second).not.toBe(first);
    second.serverOpen(P40);
    await flush();
    expect(client.state).toBe("connected");
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(liveSockets()).toEqual([second]);
    expect(vi.getTimerCount()).toBe(2);
  });

  it("data socket closing while awaiting the RTT socket restarts a single attempt", async () => {
    const { client, onConnect, onDisconnect } = createClient();
    client.connect();
    await flush();
    const data = lastSocket();
    data.serverOpen(P41);
    await flush();
    const rtt = lastSocket();
    data.serverClose(1001);
    expect(client.state).toBe("connecting");
    await flush();
    expect(rtt.readyState).toBe(FakeWebSocket.CLOSED);
    expect(onDisconnect).not.toHaveBeenCalled();

    const data2 = lastSocket();
    expect(data2).not.toBe(rtt);
    data2.serverOpen(P41);
    await flush();
    lastSocket().serverOpen(PRTT);
    await flush();
    expect(client.state).toBe("connected");
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(liveSockets()).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(2);
  });

  it("timeout reconnect does not overlap with another attempt", async () => {
    const { client } = createClient();
    const { rtt } = await connect(client, P41);
    rtt.replyRTT(1);
    // zero-delay timers scheduled by an interval callback run 1ms later
    await vi.advanceTimersByTimeAsync(1251);
    expect(fakes.fetch).toHaveBeenCalledTimes(2);
    lastSocket().serverOpen(P41);
    await flush();
    lastSocket().serverOpen(PRTT);
    await flush();
    expect(client.state).toBe("connected");
    expect(liveSockets()).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(2);
  });
});

describe("time", () => {
  it("uses the best RTT of this connection for the clock and reports the latest latency", async () => {
    const { client } = createClient();
    const { rtt } = await connect(client);
    await vi.advanceTimersByTimeAsync(2);
    rtt.replyRTT(1_000_000);
    const best = client.serverTimeMicroseconds(0);
    await vi.advanceTimersByTimeAsync(248 + 80);
    rtt.replyRTT(2_000_000);
    await vi.advanceTimersByTimeAsync(170 + 40);
    rtt.replyRTT(3_000_000);
    expect(client.networkLatencyMicroseconds).toBe(20_000);
    expect(client.serverTimeMicroseconds(0)).toBe(best);
    client.disconnect();
    const { data } = await connect(client, P40);
    await vi.advanceTimersByTimeAsync(50);
    data.replyRTT(123_000);
    expect(client.serverTimeMicroseconds()).toBe(148_000);
  });

  it("server time is reply time plus half the round trip", async () => {
    const { client } = createClient();
    const { rtt } = await connect(client, P41);
    await vi.advanceTimersByTimeAsync(10); // 10ms round trip
    rtt.replyRTT(1_000_000);
    expect(client.networkLatencyMicroseconds).toBe(5000);
    expect(client.serverTimeMicroseconds()).toBe(1_005_000);
    await vi.advanceTimersByTimeAsync(100);
    expect(client.serverTimeMicroseconds()).toBe(1_105_000);

    const now = Math.round(performance.now() * 1000);
    expect(client.serverTimeMicroseconds(now - 5000)).toBe(1_100_000);
  });

  it("reply with larger round trip does not move the offset", async () => {
    const { client } = createClient();
    const { rtt } = await connect(client, P41);
    await vi.advanceTimersByTimeAsync(10);
    rtt.replyRTT(1_000_000);
    const offset = client.serverTimeMicroseconds()! - Math.round(performance.now() * 1000);

    await vi.advanceTimersByTimeAsync(240); // next probe goes out
    await vi.advanceTimersByTimeAsync(50); // 50ms round trip
    rtt.replyRTT(9_999_999);
    expect(client.networkLatencyMicroseconds).toBe(25_000);
    expect(client.serverTimeMicroseconds()! - Math.round(performance.now() * 1000)).toBe(offset);
  });

  it("ignores RTT reply with a non-numeric value", async () => {
    const { client } = createClient();
    const { rtt } = await connect(client, P41);
    rtt.serverBinary([-1, 1_000_000, 4, "x"]);
    expect(client.serverTimeMicroseconds()).toBeNull();
    expect(logError).toHaveBeenCalled();
  });

  it("RTT probe uses int type code with an integer value and timestamp 0", async () => {
    const { client } = createClient();
    const { rtt } = await connect(client, P41);
    await vi.advanceTimersByTimeAsync(250);
    const probe = rtt.sent.at(-1)!;
    expect(probe.kind).toBe("binary");
    const [id, timestamp, type, value] = probe.messages[0] as [number, number, number, unknown];
    expect([id, timestamp, type]).toEqual([-1, 0, 2]);
    expect(Number.isInteger(value)).toBe(true);
    expect(probe.kind === "binary" && probe.bytes).toEqual(frame(-1, 0, 2, value));
  });
});

describe("subscriptions", () => {
  it("are sent on connect and restored after reconnect", async () => {
    const { client } = createClient();
    const sub = client.subscribe(["/a", "/b"], { prefix: true });
    const { data } = await connect(client, P41);
    expect(data.sentText).toEqual([
      { method: "subscribe", params: { subuid: sub.uid, topics: ["/a", "/b"], options: { prefix: true } } },
    ]);

    data.serverClose(1001);
    await flush();
    const data2 = lastSocket();
    data2.serverOpen(P40);
    await flush();
    expect(data2.sentText).toEqual([
      { method: "subscribe", params: { subuid: sub.uid, topics: ["/a", "/b"], options: { prefix: true } } },
    ]);
  });

  it("are sent at once when connected, measuring RTT first", async () => {
    const { client } = createClient();
    const { data } = await connect(client, P40);
    expect(data.sent[0]?.kind).toBe("binary");
    const sub = client.subscribe("/x" as unknown as Iterable<string>, {});
    expect(data.sentText).toEqual([{ method: "subscribe", params: { subuid: sub.uid, topics: ["/x"], options: {} } }]);
  });

  it("unsubscribe by object and by id", async () => {
    const { client } = createClient();
    const a = client.subscribe(["/a"], {});
    const b = client.subscribe(["/b"], {});
    const { data } = await connect(client, P41);
    expect(client.unsubscribe(a)).toBe(true);
    expect(client.unsubscribe(b.uid)).toBe(true);
    expect(client.unsubscribe(b.uid)).toBe(false);
    expect(data.sentText.slice(2)).toEqual([
      { method: "unsubscribe", params: { subuid: a.uid } },
      { method: "unsubscribe", params: { subuid: b.uid } },
    ]);
  });

  it("unsubscribeAll removes every subscription", async () => {
    const { client } = createClient();
    client.subscribe(["/a"], {});
    client.subscribe(["/b"], {});
    client.unsubscribeAll();
    const { data } = await connect(client, P41);
    expect(data.sentText).toEqual([]);
  });
});

describe("publishers", () => {
  it("rejects server meta-topic publishers while allowing subscriptions and ordinary names containing $", async () => {
    const { client, onDataReceived } = createClient();
    expect(() => client.publishTopic("$clients", "msgpack")).toThrow(/reserved/i);
    expect(client.isTopicPublished("$clients")).toBe(false);
    client.subscribe(["$clients"], {});
    const { data } = await connect(client);
    expect(() => client.publishTopic("$pub$/drive", "msgpack")).toThrow(/reserved/i);
    expect(client.isTopicPublished("$pub$/drive")).toBe(false);
    client.publishTopic("/drive/$name", "string");
    expect(data.sentText).toEqual([
      { method: "subscribe", params: expect.objectContaining({ topics: ["$clients"] }) },
      { method: "publish", params: expect.objectContaining({ name: "/drive/$name" }) },
    ]);
    data.serverText([announce("$clients", 0, "msgpack")]);
    data.serverBinary([0, 100, 5, Uint8Array.of(0x90)]);
    expect(onDataReceived).toHaveBeenCalledWith(
      expect.objectContaining({ name: "$clients" }),
      Uint8Array.of(0x90),
      100
    );
  });

  it("publish twice returns the same topic, sent on connect", async () => {
    const { client } = createClient();
    const t1 = client.publishTopic("/p", "double", { retained: true });
    const t2 = client.publishTopic("/p", "int");
    expect(t2).toBe(t1);
    expect(client.isTopicPublished("/p")).toBe(true);
    const { data } = await connect(client, P41);
    expect(data.sentText).toEqual([
      { method: "publish", params: { pubuid: t1.uid, name: "/p", type: "double", properties: { retained: true } } },
    ]);
  });

  it("unpublish", async () => {
    const { client } = createClient();
    const { data } = await connect(client, P41);
    const topic = client.publishTopic("/p", "double");
    expect(client.unpublishTopic("/p")).toBe(true);
    expect(client.unpublishTopic("/p")).toBe(false);
    expect(client.isTopicPublished("/p")).toBe(false);
    expect(data.sentText).toEqual([
      { method: "publish", params: { pubuid: topic.uid, name: "/p", type: "double", properties: {} } },
      { method: "unpublish", params: { pubuid: topic.uid } },
    ]);
  });

  it("are restored after reconnect", async () => {
    const { client } = createClient();
    const topic = client.publishTopic("/p", "double");
    const { data } = await connect(client, P41);
    data.serverClose(1001);
    await flush();
    lastSocket().serverOpen(P40);
    await flush();
    expect(lastSocket().sentText).toEqual([
      { method: "publish", params: { pubuid: topic.uid, name: "/p", type: "double", properties: {} } },
    ]);
  });

  it("set properties and helpers", async () => {
    const { client } = createClient();
    const topic = client.publishTopic("/p", "double");
    client.setTopicProperties("/p", { custom: 1 });
    expect(topic.properties).toEqual({ custom: 1 });

    const { data } = await connect(client, P41);
    data.serverText([announce("/p", 3, "double", { custom: 1 }, topic.uid), announce("/q", 4)]);
    const announced = client["announcedTopics"].get("/p")!;
    client.setTopicPersistent("/p", true);
    client.setTopicRetained("/q", false);
    expect(topic.properties).toEqual({ custom: 1, persistent: true });
    expect(announced.properties).toEqual({ custom: 1, persistent: true });
    expect(data.sentText.slice(1)).toEqual([
      { method: "setproperties", params: { name: "/p", update: { persistent: true } } },
      { method: "setproperties", params: { name: "/q", update: { retained: false } } },
    ]);
  });
});

describe("values", () => {
  it("preserves the values passed to setValue when the caller reuses arrays before sync or reconnect", async () => {
    const { client } = createClient();
    const raw = client.publishTopic("/raw", "raw");
    const numbers = client.publishTopic("/numbers", "double[]");
    const bytes = Buffer.from([1, 2, 3]);
    const samples = [1.5, 3.5];
    client.setValue("/raw", bytes.subarray(1));
    client.setValue("/numbers", samples);
    bytes.fill(0);
    samples.fill(0);
    const { data, rtt } = await connect(client);
    rtt.replyRTT(100);
    expect(data.sentValues).toEqual([
      [raw.uid, 100, 5, Uint8Array.of(2, 3)],
      [numbers.uid, 100, 17, [1.5, 3.5]],
    ]);
    samples[0] = 4;
    client.setValue("/numbers", samples);
    samples.fill(9);
    client.disconnect();
    const next = await connect(client, P40);
    next.data.replyRTT(200);
    expect(next.data.sentValues).toContainEqual([numbers.uid, 200, 17, [4, 0]]);
  });

  it("does not promote remote values to strong writes or echo a read-only publisher", async () => {
    const { client } = createClient();
    const weak = client.publishTopic("/weak", "double");
    client.publishTopic("/never-set", "double");
    const strong = client.publishTopic("/strong", "double");
    const { data, rtt } = await connect(client);
    rtt.replyRTT(100);
    client.setDefaultValue("/weak", 3);
    client.setValue("/strong", 4);
    client.setDefaultValue("/strong", 5);
    data.serverText([announce("/weak", 1), announce("/never-set", 2), announce("/strong", 3)]);
    data.serverBinary([1, 200, 1, 7], [2, 200, 1, 8], [3, 200, 1, 9]);
    client.disconnect();
    expect(weak.retainedTimestamp).toBe(0);
    const next = await connect(client, P40);
    next.data.replyRTT(900);
    expect(next.data.sentValues).toEqual([
      [weak.uid, 0, 1, 7],
      [strong.uid, 900, 1, 9],
    ]);
  });

  it("keeps a pending write separate from the server's initial cached value", async () => {
    const { client } = createClient();
    const p = client.publishTopic("/p", "double");
    client.setValue("/p", 99);
    const { data, rtt } = await connect(client);
    data.serverText([announce("/p", 3)]);
    data.serverBinary([3, 940_000, 1, 12]);
    rtt.replyRTT(1_000_000);
    expect(data.sentValues).toEqual([[p.uid, 1_000_000, 1, 99]]);
    expect(p.retainedValue).toBe(99);
    data.serverBinary([3, 950_000, 1, 13]);
    expect(p.retainedValue).toBe(99);
  });

  it("does not retain or replay uncached writes, including changes from the server", async () => {
    const { client } = createClient();
    const local = client.publishTopic("/local", "double", { cached: false });
    const remote = client.publishTopic("/remote", "double");
    const changed = client.publishTopic("/changed", "double");
    client.setValue("/remote", 2);
    const { data, rtt } = await connect(client);
    data.serverText([announce("/remote", 2, "double", { cached: false }), announce("/changed", 3)]);
    rtt.replyRTT(500);
    expect(data.sentValues).toEqual([]);
    client.setValue("/local", 1);
    client.setDefaultValue("/changed", 3);
    expect(data.sentValues).toEqual([
      [local.uid, 500, 1, 1],
      [changed.uid, 0, 1, 3],
    ]);
    data.serverText([{ method: "properties", params: { name: "/changed", update: { cached: false } } }]);
    data.serverBinary([2, 700, 1, 4], [3, 700, 1, 5]);
    for (const topic of [local, remote, changed]) expect(topic.retainedValue).toBeUndefined();
    client.disconnect();
    const next = await connect(client, P40);
    next.data.replyRTT(900);
    expect(next.data.sentValues).toEqual([]);
  });

  it("sends uncached writes waiting for sync only on their original connection", async () => {
    const { client } = createClient();
    const topic = client.publishTopic("/event", "int", { cached: false });
    const first = await connect(client);
    client.setValue("/event", 21);
    first.data.serverText([announce("/event", 3, "int", { cached: false })]);
    first.rtt.replyRTT(500);
    expect(first.data.sentValues).toEqual([[topic.uid, 500, 2, 21]]);
    client.disconnect();
    await connect(client);
    client.setValue("/event", 22);
    client.disconnect();
    const third = await connect(client);
    third.rtt.replyRTT(700);
    expect(third.data.sentValues).toEqual([]);
  });

  it("preserves an offline local write when the connection drops before sync", async () => {
    const { client } = createClient();
    const p = client.publishTopic("/p", "double");
    client.setValue("/p", 6);
    const first = await connect(client);
    first.data.serverText([announce("/p", 0)]);
    first.data.serverBinary([0, 500, 1, 9]);
    client.disconnect();
    const next = await connect(client, P40);
    next.data.replyRTT(800);
    expect(next.data.sentValues).toEqual([[p.uid, 800, 1, 6]]);
  });

  it("clears old writes when caching is disabled locally and accepts new ones after re-enabling", async () => {
    const { client } = createClient();
    const topic = client.publishTopic("/p", "double");
    client.setValue("/p", 1);
    client.setTopicProperties("/p", { cached: false });
    client.setValue("/p", 2);
    expect(topic.retainedValue).toBeUndefined();
    client.setTopicProperties("/p", { cached: true });
    const { rtt, data } = await connect(client);
    rtt.replyRTT(100);
    expect(data.sentValues).toEqual([]);
    client.setValue("/p", 3);
    expect(topic.retainedValue).toBe(3);
  });

  it("encodes binary buffers and sliced views as MessagePack bin", async () => {
    const { client } = createClient();
    const topic = client.publishTopic("/bytes", "struct:X");
    const { data } = await connect(client, P40);
    data.replyRTT(50);
    const buf = Uint8Array.of(1, 2, 3).buffer;
    client.setValue("/bytes", buf);
    client.setValue("/bytes", new DataView(buf, 1, 1));
    expect(data.sentValues).toEqual([
      [topic.uid, 50, 5, Uint8Array.of(1, 2, 3)],
      [topic.uid, 50, 5, Uint8Array.of(2)],
    ]);
    expect(() => client.setValue("/bytes", "not binary")).toThrow("not compatible");
  });

  it("setValue before clock sync is retained and sent once at sync with current server time", async () => {
    const { client } = createClient();
    const topic = client.publishTopic("/p", "double");
    client.setValue("/p", 1.5);
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([1.5, 1]);

    const { data, rtt } = await connect(client, P41);
    client.setValue("/p", 2.5);
    expect(data.sentValues).toEqual([]);

    await vi.advanceTimersByTimeAsync(10);
    rtt.replyRTT(1_000_000);
    expect(data.sentValues).toEqual([[topic.uid, 1_005_000, 1, 2.5]]);

    await vi.advanceTimersByTimeAsync(240);
    rtt.replyRTT(2_000_000);
    expect(data.sentValues).toHaveLength(1);

    client.setValue("/p", 3.5);
    expect(data.sentValues.at(-1)).toEqual([topic.uid, client.serverTimeMicroseconds(), 1, 3.5]);
  });

  it("setDefaultValue uses timestamp 0", async () => {
    const { client } = createClient();
    const topic = client.publishTopic("/p", "int");
    const { data, rtt } = await connect(client, P41);
    rtt.replyRTT(1_000_000);
    client.setDefaultValue("/p", 7);
    expect(data.sentValues).toEqual([[topic.uid, 0, 2, 7]]);
    expect(topic.retainedTimestamp).toBe(0);
  });

  it("setValueAt validates topic and value", () => {
    const { client } = createClient();
    expect(() => client.setValueAt("/nope", 1, 5)).toThrow("Topic must be published first");
    client.publishTopic("/p", "int");
    expect(() => client.setValueAt("/p", 1.5, 5)).toThrow("Value is not compatible");
  });

  it("retained values are sent again after a reconnect", async () => {
    const { client } = createClient();
    const topic = client.publishTopic("/p", "double");
    const def = client.publishTopic("/d", "double");
    const { data, rtt } = await connect(client, P41);
    rtt.replyRTT(1_000_000);
    client.setValue("/p", 1.5);
    client.setDefaultValue("/d", 0.5);

    data.serverClose(1001);
    await flush();
    expect(topic.retainedTimestamp).toBe(1);
    const data2 = lastSocket();
    data2.serverOpen(P40);
    await flush();
    expect(data2.sentValues).toEqual([]);
    data2.replyRTT(3_000_000);
    expect(data2.sentValues).toEqual(
      expect.arrayContaining([
        [topic.uid, 3_000_000, 1, 1.5],
        [def.uid, 0, 1, 0.5],
      ])
    );
    expect(data2.sentValues).toHaveLength(2);
  });

  it("retained value is dropped on unannounce, except the default", async () => {
    const { client } = createClient();
    const p = client.publishTopic("/p", "double");
    const d = client.publishTopic("/d", "double");
    const { data, rtt } = await connect(client, P41);
    rtt.replyRTT(1_000_000);
    client.setValue("/p", 1.5);
    client.setDefaultValue("/d", 0.5);
    data.serverText([announce("/p", 1, "double", {}, p.uid), announce("/d", 2, "double", {}, d.uid)]);
    data.serverText([
      { method: "unannounce", params: { name: "/p", id: 1 } },
      { method: "unannounce", params: { name: "/d", id: 2 } },
    ]);
    expect(p.retainedValue).toBeUndefined();
    expect(d.retainedValue).toBe(0.5);
  });

  it("echoes local values to onDataReceived for announced topics only", async () => {
    const { client, onDataReceived } = createClient();
    client.publishTopic("/p", "double");
    client.publishTopic("/q", "double");
    const { data } = await connect(client, P41);
    data.serverText([announce("/p", 1)]);
    client.setValueAt("/p", 1.5, 100);
    client.setValueAt("/q", 2.5, 100);
    expect(onDataReceived).toHaveBeenCalledTimes(1);
    expect(onDataReceived.mock.calls[0]![0].name).toBe("/p");
    expect(onDataReceived.mock.calls[0]!.slice(1)).toEqual([1.5, 100]);
  });

  it("tracks server-side changes of published topics without onDataReceived", async () => {
    const { client } = createClient({ onDataReceived: undefined });
    const topic = client.publishTopic("/p", "double");
    const { data, rtt } = await connect(client, P41);
    rtt.replyRTT(1_000_000);
    client.setValueAt("/p", 1.5, 1_000_000);
    data.serverText([announce("/p", 7, "double", {}, topic.uid)]);
    data.serverBinary([7, 2_000_000, 1, 9.5]);
    expect([topic.retainedValue, topic.retainedTimestamp]).toEqual([9.5, 2_000_000]);
  });

  describe("encodes values according to the topic type", () => {
    const cases: Array<[string, number, unknown, ValueEncoding]> = [
      ["double", 1, 5, { forceIntegerToFloat: true }],
      ["double", 1, 2.5, { forceIntegerToFloat: true }],
      ["float", 3, 5, { forceIntegerToFloat: true, forceFloat32: true }],
      ["float", 3, 2.5, { forceIntegerToFloat: true, forceFloat32: true }],
      ["int", 2, 5, undefined],
      ["int", 2, 2 ** 40, undefined],
      ["double[]", 17, [1, 2.5], { forceIntegerToFloat: true }],
      ["float[]", 19, [1, 2.5], { forceIntegerToFloat: true, forceFloat32: true }],
      ["int[]", 18, [1, -2], undefined],
      ["boolean", 0, true, undefined],
      ["string", 4, "x", undefined],
      ["string[]", 20, ["x"], undefined],
      ["raw", 5, Uint8Array.of(1, 2), undefined],
    ];

    it.each(cases)("%s %j", async (type, code, value, options) => {
      const { client } = createClient();
      const topic = client.publishTopic("/v", type);
      const { data, rtt } = await connect(client, P41);
      rtt.replyRTT(1_000_000);
      client.setValueAt("/v", value, 1_234_567);
      const sent = data.sent.filter((f) => f.kind === "binary");
      expect(sent).toHaveLength(1);
      expect(sent[0]?.kind === "binary" && sent[0].bytes).toEqual(frame(topic.uid, 1_234_567, code, value, options));
    });
  });
});

describe("text frames", () => {
  it("routes a reused topic ID to the new announcement after unannounce", async () => {
    const { client, onDataReceived, onTopicRemoved } = createClient();
    const { data } = await connect(client);
    data.serverText([announce("/old", 0)]);
    data.serverBinary([0, 10, 1, 1.5]);
    data.serverText([
      { method: "unannounce", params: { name: "/old", id: 0 } },
      announce("/new", 0, "string"),
      announce("/old", 1, "int"),
    ]);
    data.serverBinary([0, 20, 4, "current"], [1, 21, 2, 42]);
    expect(onTopicRemoved).toHaveBeenCalledTimes(1);
    expect(onTopicRemoved).toHaveBeenCalledWith(expect.objectContaining({ name: "/old", uid: 0 }));
    expect(onDataReceived.mock.calls.map(([topic, value]) => [topic.name, topic.type, value])).toEqual([
      ["/old", "double", 1.5],
      ["/new", "string", "current"],
      ["/old", "int", 42],
    ]);
    expect(logError).not.toHaveBeenCalled();
  });

  it("merges property broadcasts without ack and acknowledgements of local changes", async () => {
    const { client, onTopicUpdated } = createClient();
    const { data } = await connect(client);
    data.serverText([announce("/topic", 2)]);
    const broadcast: PropertiesUpdateMessage = { name: "/topic", update: { unit: "rad" } };
    data.serverText([{ method: "properties", params: broadcast }]);
    client.setTopicProperties("/topic", { retained: true });
    const reply: PropertiesUpdateMessage = { name: "/topic", update: { retained: true }, ack: true };
    data.serverText([{ method: "properties", params: reply }]);
    expect(onTopicUpdated).toHaveBeenCalledTimes(2);
    expect(onTopicUpdated).toHaveBeenLastCalledWith(
      expect.objectContaining({ properties: { unit: "rad", retained: true } })
    );
  });

  it("stops dispatching the old frame when a callback disconnects", async () => {
    const { client, onTopicAnnounced } = createClient();
    onTopicAnnounced.mockImplementationOnce(() => client.disconnect());
    const { data } = await connect(client, P40);
    data.serverText([announce("/a", 1), announce("/b", 2)]);
    expect(onTopicAnnounced).toHaveBeenCalledTimes(1);
    expect(client["announcedTopics"].size).toBe(0);
  });

  it("ignores invalid announcement and property parameters without discarding the rest of the frame", async () => {
    const { client, onTopicAnnounced, onTopicUpdated } = createClient();
    const { data } = await connect(client, P40);
    data.serverText([
      { method: "announce", params: {} },
      announce("/a", 0),
      { method: "properties", params: { name: "/a", update: null } },
      { method: "properties", params: { name: "/a", update: { unit: "m" } } },
    ]);
    expect(onTopicAnnounced).toHaveBeenCalledTimes(1);
    expect(onTopicUpdated).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledTimes(2);
  });

  it("announce with and without pubuid", async () => {
    const { client, onTopicAnnounced } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([announce("/a", 1, "double", { retained: true }), announce("/b", 2, "int", {}, 42)]);
    expect(onTopicAnnounced).toHaveBeenCalledTimes(2);
    const [a, b] = onTopicAnnounced.mock.calls.map((c) => c[0]);
    expect([a.uid, a.name, a.type, a.properties, a.pubuid]).toEqual([1, "/a", "double", { retained: true }, undefined]);
    expect([b.uid, b.name, b.type, b.pubuid]).toEqual([2, "/b", "int", 42]);
  });

  it("unannounce known topics, ignore unknown", async () => {
    const { client, onTopicRemoved } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([announce("/a", 1)]);
    data.serverText([
      { method: "unannounce", params: { name: "/zzz", id: 9 } },
      { method: "unannounce", params: { name: "/a", id: 1 } },
    ]);
    expect(onTopicRemoved).toHaveBeenCalledTimes(1);
    expect(onTopicRemoved.mock.calls[0]![0].name).toBe("/a");
    data.serverBinary([1, 5, 1, 1.5]);
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("unexpected topic identifier 1"));
  });

  it("properties merge, null deletes, unknown topic ignored", async () => {
    const { client, onTopicUpdated } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([announce("/a", 1, "double", { persistent: true, x: 1 })]);
    data.serverText([
      { method: "properties", params: { name: "/a", ack: true, update: { persistent: null, y: 2 } } },
      { method: "properties", params: { name: "/zzz", update: { y: 2 } } },
    ]);
    expect(onTopicUpdated).toHaveBeenCalledTimes(1);
    expect(onTopicUpdated.mock.calls[0]![0].properties).toEqual({ x: 1, y: 2 });
  });

  it("unknown method is logged, following messages are processed", async () => {
    const { client, onTopicAnnounced } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([{ method: "bogus", params: {} }, announce("/a", 1)]);
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("unexpected method 'bogus'"));
    expect(onTopicAnnounced).toHaveBeenCalledTimes(1);
  });

  it("malformed and non-array JSON are ignored", async () => {
    const { client, onTopicAnnounced } = createClient();
    const { data } = await connect(client, P41);
    expect(() => data.serverText("{not json")).not.toThrow();
    expect(() => data.serverText({ method: "announce" })).not.toThrow();
    expect(logError).toHaveBeenCalledTimes(2);
    data.serverText([announce("/a", 1)]);
    expect(onTopicAnnounced).toHaveBeenCalledTimes(1);
  });

  it("null and non-object messages are ignored", async () => {
    const { client, onTopicAnnounced } = createClient();
    const { data } = await connect(client, P41);
    expect(() =>
      data.serverText([null, 5, "x", { method: "announce" }, { method: "announce", params: null }, announce("/a", 1)])
    ).not.toThrow();
    expect(onTopicAnnounced).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledTimes(5);
  });

  it("text frames on the RTT socket are ignored", async () => {
    const { client, onTopicAnnounced } = createClient();
    const { rtt } = await connect(client, P41);
    rtt.serverText([announce("/a", 1)]);
    expect(onTopicAnnounced).not.toHaveBeenCalled();
  });
});

describe("binary frames", () => {
  it("does not restore clock sync from a stale RTT reply after disconnect inside a data callback", async () => {
    const { client, onDataReceived } = createClient();
    const { data } = await connect(client, P40);
    onDataReceived.mockImplementationOnce(() => client.disconnect());
    data.serverText([announce("/a", 1)]);
    data.serverBinary([1, 5, 1, 4.5], [-1, 200, 2, 0]);
    expect(client.state).toBe("disconnected");
    expect(client.serverTimeMicroseconds()).toBeNull();
  });

  it("several messages in one frame", async () => {
    const { client, onDataReceived } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([announce("/a", 1), announce("/b", 2, "string")]);
    data.serverBinary([1, 10, 1, 1.5], [2, 11, 4, "x"], [1, 12, 1, 2.5]);
    expect(onDataReceived.mock.calls.map((c) => [c[0].name, c[1], c[2]])).toEqual([
      ["/a", 1.5, 10],
      ["/b", "x", 11],
      ["/a", 2.5, 12],
    ]);
  });

  it("unknown topic id is logged, following messages are processed", async () => {
    const { client, onDataReceived } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([announce("/a", 1)]);
    data.serverBinary([99, 10, 1, 1.5], [1, 11, 1, 2.5]);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(onDataReceived).toHaveBeenCalledTimes(1);
  });

  it("topic id 0 is valid", async () => {
    const { client, onDataReceived } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([announce("/zero", 0)]);
    data.serverBinary([0, 10, 1, 1.5]);
    expect(onDataReceived).toHaveBeenCalledTimes(1);
    expect(onDataReceived.mock.calls[0]!.slice(1)).toEqual([1.5, 10]);
  });

  it("negative topic ids other than -1 are rejected", async () => {
    const { client, onDataReceived } = createClient();
    const { data } = await connect(client, P41);
    data.serverBinary([-2, 10, 1, 1.5]);
    expect(onDataReceived).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("malformed frame is caught and later frames are processed", async () => {
    const { client, onDataReceived } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([announce("/a", 1)]);
    // 0xc1 is never used in MessagePack
    expect(() => data.serverBinary(encode([1, 10, 1, 1.5]), Uint8Array.of(0xc1))).not.toThrow();
    expect(logError).toHaveBeenCalledTimes(1);
    expect(onDataReceived).toHaveBeenCalledTimes(1);
    data.serverBinary([1, 11, 1, 2.5]);
    expect(onDataReceived).toHaveBeenCalledTimes(2);
  });

  it("truncated frame is caught", async () => {
    const { client } = createClient();
    const { data } = await connect(client, P41);
    expect(() => data.serverBinary(encode([1, 10, 1, 1.5]).slice(0, 3))).not.toThrow();
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("malformed messages do not discard the following messages of the frame", async () => {
    const { client, onDataReceived } = createClient();
    const { data } = await connect(client, P41);
    data.serverText([announce("/a", 1)]);
    expect(() =>
      data.serverBinary(
        5,
        null,
        [1, 2, 3],
        [1, 2, 3, 4, 5],
        ["1", 10, 1, 1.5],
        [1, "10", 1, 1.5],
        [1, 10, "1", 1.5],
        [1, 12, 1, 2.5]
      )
    ).not.toThrow();
    expect(logError).toHaveBeenCalledTimes(7);
    expect(onDataReceived).toHaveBeenCalledTimes(1);
    expect(onDataReceived.mock.calls[0]!.slice(1)).toEqual([2.5, 12]);
  });
});
