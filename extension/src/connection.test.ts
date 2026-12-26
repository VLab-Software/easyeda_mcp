import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBridgeConnection, WS_ID } from "./connection.js";

describe("Extension BridgeConnection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("registers websocket and transitions through connection lifecycle", async () => {
    let _registeredOnMessage: ((event: MessageEvent<string>) => Promise<void>) | undefined;
    let registeredOnOpen: (() => Promise<void>) | undefined;
    const sentMessages: string[] = [];

    const mockApi = {
      sys_WebSocket: {
        register: vi.fn((_id: string, _uri: string, onMsg: any, onOpen: any) => {
          _registeredOnMessage = onMsg;
          registeredOnOpen = onOpen;
        }),
        send: vi.fn((_id: string, data: string) => {
          sentMessages.push(data);
        })
      },
      sys_Dialog: {
        showInformationMessage: vi.fn()
      },
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn(async () => ({ uuid: "doc-1", name: "Board.pcb", documentType: 3 }))
      }
    };

    let connectionChangedCalled = false;
    const conn = createBridgeConnection({
      api: () => mockApi,
      bridgeConfig: {
        host: "127.0.0.1",
        port: 8765,
        openTimeoutMs: 2000,
        heartbeatIntervalMs: 10000,
        reconnectDelayMs: [0, 1000, 2000]
      },
      onMessage: async () => {},
      getCapabilities: () => ({ drcCheck: true }),
      onConnectionChanged: () => {
        connectionChangedCalled = true;
      }
    });

    expect(conn.getState().phase).toBe("idle");

    await conn.ensureConnected({ reason: "test", manual: false });
    expect(conn.getState().phase).toBe("connecting");
    expect(mockApi.sys_WebSocket.register).toHaveBeenCalledWith(
      WS_ID,
      "ws://127.0.0.1:8765/?automatic=1",
      expect.any(Function),
      expect.any(Function)
    );

    // Trigger onOpen
    await registeredOnOpen?.();
    expect(conn.getState().phase).toBe("connected");
    expect(connectionChangedCalled).toBe(true);
    expect(sentMessages.length).toBeGreaterThan(0);

    const hello = JSON.parse(sentMessages[0]);
    expect(hello.kind).toBe("hello");
    expect(hello.capabilities).toEqual({ drcCheck: true });
    expect(hello.status.connected).toBe(true);
  });

  it("handles open timeout and schedules reconnection", async () => {
    const mockApi = {
      sys_WebSocket: {
        register: vi.fn(),
        send: vi.fn()
      },
      sys_Dialog: {
        showInformationMessage: vi.fn()
      }
    };

    const conn = createBridgeConnection({
      api: () => mockApi,
      bridgeConfig: {
        host: "127.0.0.1",
        port: 8765,
        openTimeoutMs: 1500,
        heartbeatIntervalMs: 10000,
        reconnectDelayMs: [0, 1000]
      },
      onMessage: async () => {},
      getCapabilities: () => ({})
    });

    await conn.ensureConnected({ reason: "timeout-test", manual: false });
    expect(conn.getState().phase).toBe("connecting");

    // Advance past timeout
    vi.advanceTimersByTime(1600);

    // After failure with retry left:
    expect(conn.getState().phase).toBe("idle");
    expect(conn.getState().lastError?.code).toBe("bridge_open_timeout");
  });

  describe("with an editor socket", () => {
    /** Behaves like EasyEDA Pro 4.1: send never fails, and register checks or dials again. */
    function editor(server: { up: boolean }) {
      let socket: "open" | "closed" = "closed";
      let dial: ReturnType<typeof setTimeout> | undefined;
      const uris: string[] = [];
      const dialogs = vi.fn();
      const api = {
        sys_WebSocket: {
          register: (_id: string, uri: string, _onMessage: unknown, onOpen: () => void) => {
            if (socket === "open") return onOpen();
            uris.push(uri);
            if (server.up) {
              dial = setTimeout(() => {
                socket = "open";
                onOpen();
              }, 10);
            }
          },
          send: vi.fn(),
          close: () => {
            clearTimeout(dial);
            socket = "closed";
          }
        },
        sys_Dialog: { showInformationMessage: dialogs },
        sys_Log: { warn: vi.fn(), error: vi.fn() },
        dmt_SelectControl: { getCurrentDocumentInfo: async () => undefined }
      };
      vi.stubGlobal("eda", api);
      const conn = createBridgeConnection({
        api: () => api,
        bridgeConfig: {
          host: "127.0.0.1",
          port: 8765,
          openTimeoutMs: 2500,
          heartbeatIntervalMs: 5000,
          reconnectDelayMs: [0, 1000],
          backgroundRetryMs: 5000
        },
        onMessage: async () => {},
        getCapabilities: () => ({})
      });
      const kinds = () => api.sys_WebSocket.send.mock.calls.map((call) => JSON.parse(call[1]).kind);
      return { conn, uris, dialogs, kinds, drop: () => (socket = "closed") };
    }

    it("waits in silence for a server that starts later", async () => {
      const server = { up: false };
      const { conn, dialogs, uris } = editor(server);
      await conn.ensureConnected({ reason: "activation", manual: false });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(conn.getState().phase).not.toBe("connected");
      expect(uris.length).toBeGreaterThan(10);
      server.up = true;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(conn.getState().phase).toBe("connected");
      expect(dialogs).not.toHaveBeenCalled();
    });

    it("notices a server restart and says hello again, once", async () => {
      const { conn, kinds, drop } = editor({ up: true });
      await conn.ensureConnected({ reason: "activation", manual: false });
      await vi.advanceTimersByTimeAsync(90_000);
      expect(kinds().filter((kind) => kind === "hello")).toHaveLength(1);
      drop();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(conn.getState().phase).toBe("connected");
      expect(kinds().filter((kind) => kind === "hello")).toHaveLength(2);
    });

    it("pauses when it keeps losing the connection, and a click skips the pause", async () => {
      const { conn, uris, drop, dialogs } = editor({ up: true });
      await conn.ensureConnected({ reason: "activation", manual: false });
      await vi.advanceTimersByTimeAsync(100);
      const loseFiveTimes = async () => {
        for (let i = 0; i < 5; i++) {
          drop();
          await vi.advanceTimersByTimeAsync(5_100);
        }
      };
      await loseFiveTimes();
      expect(conn.getState().phase).toBe("idle");
      const attempts = uris.length;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(uris).toHaveLength(attempts);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(conn.getState().phase).toBe("connected");

      await loseFiveTimes();
      expect(conn.getState().phase).toBe("idle");
      conn.reconnect();
      await vi.advanceTimersByTimeAsync(100);
      expect(uris.at(-1)).toBe("ws://127.0.0.1:8765");
      expect(conn.getState().phase).toBe("connected");
      expect(dialogs).toHaveBeenCalledTimes(1);
    });

    it("tells the person when a click cannot connect", async () => {
      const { conn, dialogs } = editor({ up: false });
      conn.connect();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(dialogs).toHaveBeenCalledTimes(1);
    });
  });
});
