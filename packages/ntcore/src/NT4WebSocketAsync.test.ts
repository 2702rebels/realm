import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NT4WebSocketAsync } from "./NT4WebSocketAsync";
import { FakeWebSocket, flush, installFakes, lastSocket, liveSockets, uninstallFakes } from "./testing/FakeWebSocket";

describe("NT4WebSocketAsync", () => {
  beforeEach(() => {
    installFakes();
  });

  afterEach(() => {
    uninstallFakes();
  });

  it("opens data socket with data subprotocols", async () => {
    const channel = new NT4WebSocketAsync("host", 5810, "client", {});
    const connected = channel.connect();
    const socket = lastSocket();
    expect(socket.url).toBe("ws://host:5810/nt/client");
    expect(socket.protocols).toEqual(["v4.1.networktables.first.wpi.edu", "networktables.first.wpi.edu"]);
    expect(socket.binaryType).toBe("arraybuffer");
    expect(channel.connecting).toBe(true);

    socket.serverOpen("networktables.first.wpi.edu");
    await expect(connected).resolves.toBeUndefined();
    expect(channel.connected).toBe(true);
    expect(channel.protocol).toBe("networktables.first.wpi.edu");
  });

  it("opens RTT socket with RTT subprotocol over secure transport", async () => {
    const channel = new NT4WebSocketAsync("host", 5811, "client", { rtt: true, secure: true });
    void channel.connect();
    expect(lastSocket().url).toBe("wss://host:5811/nt/client");
    expect(lastSocket().protocols).toEqual(["rtt.networktables.first.wpi.edu"]);
  });

  it("rejects when the handshake fails and does not report the close", async () => {
    const onClose = vi.fn();
    const channel = new NT4WebSocketAsync("host", 5810, "client", { onClose });
    const connected = channel.connect();
    lastSocket().serverFail();
    await expect(connected).rejects.toBeDefined();
    await flush();
    expect(onClose).not.toHaveBeenCalled();
    expect(channel.connected).toBe(false);
  });

  it("reports remote close of an open socket", async () => {
    const onClose = vi.fn();
    const channel = new NT4WebSocketAsync("host", 5810, "client", { onClose });
    const connected = channel.connect();
    lastSocket().serverOpen("networktables.first.wpi.edu");
    await connected;
    lastSocket().serverClose(1001);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not report deliberate close, close resolves once the socket closed", async () => {
    const onClose = vi.fn();
    const channel = new NT4WebSocketAsync("host", 5810, "client", { onClose });
    const connected = channel.connect();
    const socket = lastSocket();
    socket.serverOpen("networktables.first.wpi.edu");
    await connected;

    let closed = false;
    void channel.close(4001, "timeout").then(() => (closed = true));
    expect(socket.closeCalls).toEqual([{ code: 4001, reason: "timeout" }]);
    expect(closed).toBe(false);
    await flush();
    expect(closed).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not deliver messages of a closed socket", async () => {
    const onMessage = vi.fn();
    const channel = new NT4WebSocketAsync("host", 5810, "client", { onMessage });
    const connected = channel.connect();
    const socket = lastSocket();
    socket.serverOpen("networktables.first.wpi.edu");
    await connected;
    socket.serverText([]);
    expect(onMessage).toHaveBeenCalledTimes(1);
    void channel.close();
    socket.serverText([]);
    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it("close resolves immediately when the socket is already closed", async () => {
    const channel = new NT4WebSocketAsync("host", 5810, "client", {});
    const connected = channel.connect();
    const socket = lastSocket();
    socket.serverOpen("networktables.first.wpi.edu");
    await connected;

    // the socket closed but the close event has not been processed yet
    socket.readyState = FakeWebSocket.CLOSED;
    let closed = false;
    void channel.close().then(() => (closed = true));
    await Promise.resolve();
    await Promise.resolve();
    expect(closed).toBe(true);
  });

  it("close cannot hang when the socket never fires close", async () => {
    const channel = new NT4WebSocketAsync("host", 5810, "client", {});
    const connected = channel.connect();
    const socket = lastSocket();
    socket.serverOpen("networktables.first.wpi.edu");
    await connected;

    // runtime that never completes the closing handshake
    socket.close = () => {
      socket.readyState = FakeWebSocket.CLOSING;
    };

    let closed = false;
    void channel.close().then(() => (closed = true));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(closed).toBe(true);
  });

  it("close of a never connected channel resolves", async () => {
    const channel = new NT4WebSocketAsync("host", 5810, "client", {});
    await expect(channel.close()).resolves.toBeUndefined();
  });

  it("second connect does not leak the first socket", async () => {
    const channel = new NT4WebSocketAsync("host", 5810, "client", {});
    const first = channel.connect();
    first.catch(() => {});
    const firstSocket = lastSocket();
    void channel.connect();
    await flush();
    expect(firstSocket.readyState).toBe(FakeWebSocket.CLOSED);
    expect(liveSockets()).toEqual([lastSocket()]);
    await expect(first).rejects.toBeDefined();
  });

  it("error after open does not produce unhandled rejection or reject twice", async () => {
    const onClose = vi.fn();
    const channel = new NT4WebSocketAsync("host", 5810, "client", { onClose });
    const connected = channel.connect();
    const socket = lastSocket();
    socket.serverOpen("networktables.first.wpi.edu");
    await expect(connected).resolves.toBeUndefined();
    socket.serverFail();
    await flush();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("close while connecting rejects the pending connect", async () => {
    const channel = new NT4WebSocketAsync("host", 5810, "client", {});
    const connected = channel.connect();
    connected.catch(() => {});
    const socket = lastSocket();
    void channel.close();
    await flush();
    expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
    await expect(connected).rejects.toBeDefined();
  });

  it("sends only while open", async () => {
    const channel = new NT4WebSocketAsync("host", 5810, "client", {});
    channel.sendText([]);
    const connected = channel.connect();
    const socket = lastSocket();
    channel.sendBinary(new Uint8Array([0x90]));
    socket.serverOpen("networktables.first.wpi.edu");
    await connected;
    channel.sendText({ method: "unsubscribe", params: { subuid: 1 } });
    channel.sendBinary(new Uint8Array([0x94, 0x01, 0x02, 0x03, 0x04]));
    expect(socket.sentText).toEqual([{ method: "unsubscribe", params: { subuid: 1 } }]);
    expect(socket.sentBinary).toEqual([[1, 2, 3, 4]]);
  });
});
