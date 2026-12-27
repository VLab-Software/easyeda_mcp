import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { EasyEdaBridge } from "./EasyEdaBridge.js";
import { PROTOCOL_VERSION } from "../protocol/messages.js";
import {
  BridgeProtocolCompatibilityError,
  BridgeRpcError,
  BridgeTimeoutError,
  BridgeUnavailableError
} from "./errors.js";

const bridges: EasyEdaBridge[] = [];

afterEach(async () => {
  await Promise.all(bridges.splice(0).map((bridge) => bridge.stop()));
});

describe("EasyEdaBridge", () => {
  it("reports disconnected status before an extension connects", async () => {
    const bridge = await startBridge();

    expect(bridge.getStatus().connected).toBe(false);
    await expect(bridge.call("getContext")).rejects.toBeInstanceOf(BridgeUnavailableError);
  });

  describe("connection origin", () => {
    const silent = { error: () => undefined, warn: () => undefined, info: () => undefined };
    const start = async (allowedOrigins?: string[]) => {
      const bridge = new EasyEdaBridge({ port: 0, logger: silent, allowedOrigins });
      bridges.push(bridge);
      await bridge.start();
      return bridge;
    };
    const opens = (url: string, origin?: string) =>
      new Promise<boolean>((resolve) => {
        const client = new WebSocket(url, origin === undefined ? {} : { origin });
        client.once("open", () => {
          client.terminate();
          resolve(true);
        });
        client.once("error", () => resolve(false));
      });

    it.each(["https://pro.easyeda.com", "https://pro.lceda.cn", "https://easyeda.com", undefined])(
      "accepts the editor and local programs: %s",
      async (origin) => {
        expect(await opens((await start()).endpoint, origin)).toBe(true);
      }
    );

    it.each([
      "https://example.com",
      "https://easyeda.com.example.com",
      "https://noteasyeda.com",
      "http://pro.easyeda.com",
      "https://pro.easyeda.com:8443",
      "http://127.0.0.1:3000",
      "null",
      "file://"
    ])("refuses any other page: %s", async (origin) => {
      expect(await opens((await start()).endpoint, origin)).toBe(false);
    });

    it("keeps the current editor connection when another page is refused", async () => {
      const bridge = await start();
      await connectEchoExtension(bridge.endpoint);
      await waitFor(() => bridge.getStatus().connectionState === "connected");
      expect(await opens(bridge.endpoint, "https://example.com")).toBe(false);
      expect(bridge.getStatus().connectionState).toBe("connected");
      await expect(bridge.call("getContext")).resolves.toBeDefined();
    });

    it("lets a window that connects by itself wait while another one is connected", async () => {
      const bridge = await start();
      const automatic = `${bridge.endpoint}/?automatic=1`;
      expect(await opens(automatic, "https://pro.easyeda.com")).toBe(true);
      await waitFor(() => !bridge.getStatus().connected);
      await connectEchoExtension(bridge.endpoint);
      await waitFor(() => bridge.getStatus().connectionState === "connected");
      expect(await opens(automatic, "https://pro.easyeda.com")).toBe(false);
      expect(bridge.getStatus().connectionState).toBe("connected");
      expect(await opens(bridge.endpoint, "https://pro.easyeda.com")).toBe(true);
    });

    it("accepts configured origins and says how to add one", async () => {
      const bridge = await start(["https://eda.internal.test/"]);
      expect(await opens(bridge.endpoint, "https://eda.internal.test")).toBe(true);
      await waitFor(() => !bridge.getStatus().connected);
      expect(await opens(bridge.endpoint, "https://other.internal.test")).toBe(false);
      expect(bridge.getStatus().message).toMatch(/https:\/\/other\.internal\.test.*EASYEDA_MCP_ALLOWED_ORIGINS/);
    });

    it("accepts only programs on the path shared by server instances", async () => {
      const url = `${(await start()).endpoint}/easyeda-mcp/peer`;
      expect(await opens(url)).toBe(true);
      expect(await opens(url, "https://pro.easyeda.com")).toBe(false);
    });
  });

  describe("when another instance already owns the port", () => {
    it("relays calls through the owner to the extension and mirrors its status", async () => {
      const owner = await startBridge();
      const extension = await connectEchoExtension(owner.endpoint);
      const relay = await startBridgeOn(portOf(owner));

      expect(owner.mode).toBe("owner");
      expect(relay.mode).toBe("relay");
      await waitFor(() => relay.getStatus().connectionState === "connected");
      expect(relay.getStatus()).toMatchObject({
        connected: true,
        documentName: "main pcb"
      });

      const result = await relay.call("findComponent", { query: "R1" });
      expect(result).toEqual({ method: "findComponent", params: { query: "R1" } });

      extension.close();
      await waitFor(() => relay.getStatus().connected === false);
      expect(relay.getStatus().connectionState).toBe("disconnected");
    });

    it("preserves unavailable, timeout, compatibility, and RPC error types across the relay", async () => {
      const owner = await startBridge();
      const relay = await startBridgeOn(portOf(owner));

      // No extension connected -> BridgeUnavailableError
      await expect(relay.call("getContext")).rejects.toBeInstanceOf(BridgeUnavailableError);

      // Incompatible protocol -> BridgeProtocolCompatibilityError
      const badExt = await connectClient(owner.endpoint);
      badExt.send(
        JSON.stringify({
          ...helloMessage(),
          protocolVersion: "9.9.9"
        })
      );
      await waitFor(() => relay.getStatus().connectionState === "blocked");
      await expect(relay.call("getContext")).rejects.toBeInstanceOf(BridgeProtocolCompatibilityError);
      badExt.close();
      await waitFor(() => relay.getStatus().connectionState === "disconnected");

      // RPC error & timeout
      const ext = await connectClient(owner.endpoint);
      ext.send(JSON.stringify(helloMessage()));
      ext.on("message", (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.method === "failRpc") {
          ext.send(
            JSON.stringify({
              kind: "error",
              requestId: msg.requestId,
              error: { code: "api_unavailable", message: "missing API" }
            })
          );
        }
        // "hang" intentionally never replies
      });
      await waitFor(() => relay.getStatus().connectionState === "connected");

      await expect(relay.call("failRpc")).rejects.toBeInstanceOf(BridgeRpcError);
      await expect(relay.call("hang", undefined, 80)).rejects.toBeInstanceOf(BridgeTimeoutError);
      ext.close();
    });

    it("takes over as owner when the original owning instance exits", async () => {
      const owner = await startBridge();
      const relay = await startBridgeOn(portOf(owner), 100);
      expect(relay.mode).toBe("relay");

      await owner.stop();
      await waitFor(() => relay.mode === "owner");
      expect(relay.getStatus().connectionState).toBe("disconnected");
    });

    it("stays in port-in-use waiting mode without connecting to a legacy server, and takes over once freed", async () => {
      const legacy = new WebSocketServer({ host: "127.0.0.1", port: 0 });
      let legacyConnections = 0;
      legacy.on("connection", () => {
        legacyConnections += 1;
      });
      await new Promise<void>((resolve) => legacy.once("listening", resolve));
      const legacyPort = (legacy.address() as { port: number }).port;

      try {
        const waiting = await startBridgeOn(legacyPort, 100);
        expect(waiting.mode).toBe("waiting");
        expect(waiting.getStatus().connectionState).toBe("port-in-use");
        await expect(waiting.call("getContext")).rejects.toThrow(/already in use/);

        await wait(200);
        expect(legacyConnections).toBe(0);

        await new Promise<void>((resolve) => legacy.close(() => resolve()));
        await waitFor(() => waiting.mode === "owner");
        expect(waiting.getStatus().connectionState).toBe("disconnected");
      } finally {
        legacy.close();
      }
    });

    it("identifies itself on the info endpoint (including with query parameters)", async () => {
      const owner = await startBridge();
      const body = await new Promise<string>((resolve, reject) => {
        http
          .get(`http://127.0.0.1:${portOf(owner)}/easyeda-mcp/info?check=1`, (response) => {
            let data = "";
            response.on("data", (chunk) => (data += chunk));
            response.on("end", () => resolve(data));
          })
          .on("error", reject);
      });
      expect(JSON.parse(body)).toMatchObject({ server: "easyeda-pro-mcp", relay: 1 });
    });
  });

  it("round-trips RPC calls through a WebSocket extension client", async () => {
    const bridge = await startBridge();
    const client = await connectClient(bridge.endpoint);
    client.on("message", (data) => {
      const message = JSON.parse(data.toString());
      client.send(
        JSON.stringify({
          kind: "result",
          requestId: message.requestId,
          result: {
            method: message.method,
            params: message.params
          }
        })
      );
    });

    const result = await bridge.call("findComponent", { query: "U1" });

    expect(result).toEqual({
      method: "findComponent",
      params: { query: "U1" }
    });
    client.close();
  });

  it("updates status from hello messages", async () => {
    const bridge = await startBridge();
    const client = await connectClient(bridge.endpoint);
    client.send(
      JSON.stringify({
        kind: "hello",
        client: "easyeda-pro-extension",
        version: "0.1.0",
        protocolVersion: "0.1.0",
        capabilities: {
          websocket: true,
          pcbDocument: true
        },
        status: {
          documentName: "main pcb"
        }
      })
    );

    await wait(20);

    expect(bridge.getStatus()).toMatchObject({
      connected: true,
      extensionVersion: "0.1.0",
      documentName: "main pcb"
    });
    client.close();
  });

  it("blocks calls when the extension protocol is incompatible", async () => {
    const bridge = await startBridge();
    const client = await connectClient(bridge.endpoint);
    client.send(
      JSON.stringify({
        kind: "hello",
        client: "easyeda-pro-extension",
        version: "0.1.0",
        protocolVersion: "9.9.9",
        capabilities: {
          websocket: true
        }
      })
    );

    await wait(20);

    await expect(bridge.call("getContext")).rejects.toBeInstanceOf(BridgeProtocolCompatibilityError);
    client.close();
  });

  it("turns remote errors into BridgeRpcError", async () => {
    const bridge = await startBridge();
    const client = await connectClient(bridge.endpoint);
    client.on("message", (data) => {
      const message = JSON.parse(data.toString());
      client.send(
        JSON.stringify({
          kind: "error",
          requestId: message.requestId,
          error: {
            code: "api_unavailable",
            message: "missing EasyEDA API"
          }
        })
      );
    });

    await expect(bridge.call("zoomBoard")).rejects.toBeInstanceOf(BridgeRpcError);
    client.close();
  });

  it("allows a newer extension connection to replace the old one", async () => {
    const bridge = await startBridge();
    const oldClient = await connectClient(bridge.endpoint);
    const newClient = await connectClient(bridge.endpoint);
    newClient.on("message", (data) => {
      const message = JSON.parse(data.toString());
      newClient.send(
        JSON.stringify({
          kind: "result",
          requestId: message.requestId,
          result: "new-client"
        })
      );
    });

    await wait(20);

    await expect(bridge.call("getContext")).resolves.toBe("new-client");
    oldClient.close();
    newClient.close();
  });

  it("rejects pending calls when a newer extension connection replaces the old one", async () => {
    const bridge = await startBridge();
    const oldClient = await connectClient(bridge.endpoint);
    const pendingCall = bridge.call("getContext");
    pendingCall.catch(() => undefined);

    await wait(20);
    const newClient = await connectClient(bridge.endpoint);
    newClient.on("message", (data) => {
      const message = JSON.parse(data.toString());
      newClient.send(
        JSON.stringify({
          kind: "result",
          requestId: message.requestId,
          result: "new-client"
        })
      );
    });

    await expect(pendingCall).rejects.toBeInstanceOf(BridgeUnavailableError);
    oldClient.close();
    newClient.close();
  });

  it("falls back to default host and port when env vars are blank or invalid", () => {
    const prevHost = process.env.EASYEDA_MCP_WS_HOST;
    const prevPort = process.env.EASYEDA_MCP_WS_PORT;
    try {
      process.env.EASYEDA_MCP_WS_HOST = "   ";
      process.env.EASYEDA_MCP_WS_PORT = "";
      expect(new EasyEdaBridge().endpoint).toBe("ws://127.0.0.1:8765");

      process.env.EASYEDA_MCP_WS_PORT = "not-a-port";
      expect(new EasyEdaBridge().endpoint).toBe("ws://127.0.0.1:8765");

      process.env.EASYEDA_MCP_WS_PORT = "99999";
      expect(new EasyEdaBridge().endpoint).toBe("ws://127.0.0.1:8765");
    } finally {
      if (prevHost === undefined) delete process.env.EASYEDA_MCP_WS_HOST;
      else process.env.EASYEDA_MCP_WS_HOST = prevHost;
      if (prevPort === undefined) delete process.env.EASYEDA_MCP_WS_PORT;
      else process.env.EASYEDA_MCP_WS_PORT = prevPort;
    }
  });

  it("rejects unserializable params cleanly without leaking pending timers", async () => {
    const bridge = await startBridge();
    const client = await connectClient(bridge.endpoint);
    client.send(JSON.stringify({ kind: "hello", version: "0.6.0-beta.0", protocolVersion: PROTOCOL_VERSION }));
    await wait(20);

    const circular: Record<string, unknown> = {};
    circular.self = circular;

    let unhandled: unknown = null;
    const onUnhandled = (reason: unknown) => {
      unhandled = reason;
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      await expect(bridge.call("badParams", circular, 40)).rejects.toBeInstanceOf(BridgeRpcError);
      await wait(80);
      expect(unhandled).toBeNull();
    } finally {
      process.off("unhandledRejection", onUnhandled);
      client.close();
    }
  });
});

async function startBridge(): Promise<EasyEdaBridge> {
  const bridge = new EasyEdaBridge({
    port: 0,
    logger: {
      error: () => undefined,
      warn: () => undefined,
      info: () => undefined
    }
  });
  await bridge.start();
  bridges.push(bridge);
  return bridge;
}

async function connectClient(endpoint: string): Promise<WebSocket> {
  const client = new WebSocket(endpoint);
  await new Promise<void>((resolve, reject) => {
    client.once("open", resolve);
    client.once("error", reject);
  });
  return client;
}

const quietLogger = { error: () => undefined, warn: () => undefined, info: () => undefined };

async function startBridgeOn(port: number, retryMs = 5_000): Promise<EasyEdaBridge> {
  const bridge = new EasyEdaBridge({ host: "127.0.0.1", port, retryMs, logger: quietLogger });
  bridges.push(bridge);
  await bridge.start();
  return bridge;
}

function portOf(bridge: EasyEdaBridge): number {
  return Number(new URL(bridge.endpoint).port);
}

function helloMessage() {
  return {
    kind: "hello",
    client: "easyeda-pro-extension",
    version: "0.5.1",
    protocolVersion: "0.1.0",
    capabilities: { websocket: true, pcbDocument: true },
    status: { documentName: "main pcb" }
  };
}

async function connectEchoExtension(endpoint: string): Promise<WebSocket> {
  const client = await connectClient(endpoint);
  client.on("message", (data) => {
    const message = JSON.parse(data.toString());
    const result =
      message.params === undefined ? { method: message.method } : { method: message.method, params: message.params };
    client.send(JSON.stringify({ kind: "result", requestId: message.requestId, result }));
  });
  client.send(JSON.stringify(helloMessage()));
  return client;
}

async function waitFor(condition: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for condition.");
    }
    await wait(10);
  }
}

async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
