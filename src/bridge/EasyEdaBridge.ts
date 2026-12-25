import { randomUUID } from "node:crypto";
import http from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import type { EditorClient } from "../editor/EditorClient.js";
import {
  type BridgeCallMessage,
  type ClientToServerMessage,
  createDisconnectedStatus,
  evaluateProtocolCompatibility,
  type EditorStatus,
  parseClientMessage
} from "../protocol/messages.js";
import {
  BridgeProtocolCompatibilityError,
  BridgeRpcError,
  BridgeTimeoutError,
  BridgeUnavailableError
} from "./errors.js";

type PendingCall = {
  method: string;
  timeoutMs: number;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: NodeJS.Timeout;
};

export type EasyEdaBridgeOptions = {
  host?: string;
  port?: number;
  /** Delay between bind retries when the port is held by something that cannot be relayed through. */
  retryMs?: number;
  /** Extra origins the editor may connect from, such as a private EasyEDA deployment. */
  allowedOrigins?: string[];
  logger?: Pick<Console, "error" | "warn" | "info">;
};

/** HTTP path a bridge owner answers so other server instances can recognize it before relaying. */
export const BRIDGE_INFO_PATH = "/easyeda-mcp/info";
/** WebSocket path other server instances use to relay calls through the bridge owner. */
export const BRIDGE_PEER_PATH = "/easyeda-mcp/peer";
const BRIDGE_RELAY_VERSION = 1;
/** Extra time a relaying instance waits beyond the owner's own call timeout. */
const RELAY_TIMEOUT_MARGIN_MS = 2_000;
const MAX_INFO_BODY_BYTES = 4_096;
/** The desktop app and the web editor both connect from these sites. */
const EDITOR_DOMAINS = ["easyeda.com", "lceda.cn"];

type SerializedBridgeError = {
  message: string;
  code?: string;
  details?: unknown;
  type?: "unavailable" | "timeout" | "compatibility" | "rpc";
  expectedProtocolVersion?: string;
  actualProtocolVersion?: string;
};

/**
 * Local WebSocket bridge between the MCP server and the EasyEDA Pro extension.
 *
 * Only one process can own the bridge port, but MCP clients often run several
 * instances of this server at once (Claude Desktop starts servers twice; Claude
 * Desktop and Claude Code may run side by side). The bridge operates in three modes:
 *
 * - **owner**: listens on the port, talks to the extension, and accepts relay
 *   connections from peer instances on {@link BRIDGE_PEER_PATH}.
 * - **relay**: the port is held by another compatible instance of this server,
 *   so RPC calls are forwarded through it and its status is mirrored. If the
 *   owner exits, relaying instances compete to take over the port.
 * - **waiting**: the port is held by an unrelated program or an older server
 *   version that cannot relay; the bridge stays up with `port-in-use` status
 *   and retries periodically.
 */
export class EasyEdaBridge implements EditorClient {
  private readonly host: string;
  private readonly port: number;
  private readonly retryMs: number;
  private readonly allowedOrigins: Set<string>;
  private readonly logger: Pick<Console, "error" | "warn" | "info">;
  private httpServer?: http.Server;
  private wss?: WebSocketServer;
  private socket?: WebSocket;
  private relay?: WebSocket;
  private readonly peers = new Set<WebSocket>();
  private readonly pending = new Map<string, PendingCall>();
  private status: EditorStatus = createDisconnectedStatus();
  private retryTimer?: NodeJS.Timeout;
  private stopped?: boolean;

  constructor(options: EasyEdaBridgeOptions = {}) {
    const envHost = process.env.EASYEDA_MCP_WS_HOST?.trim();
    const envPort = process.env.EASYEDA_MCP_WS_PORT?.trim();
    this.host = options.host ?? (envHost || "127.0.0.1");
    const parsedEnvPort = envPort ? Number(envPort) : undefined;
    const validEnvPort =
      parsedEnvPort !== undefined && Number.isInteger(parsedEnvPort) && parsedEnvPort >= 0 && parsedEnvPort <= 65535
        ? parsedEnvPort
        : undefined;
    this.port = options.port ?? validEnvPort ?? 8765;
    this.retryMs = options.retryMs ?? 5_000;
    this.logger = options.logger ?? console;
    const extraOrigins = options.allowedOrigins ?? (process.env.EASYEDA_MCP_ALLOWED_ORIGINS ?? "").split(",");
    this.allowedOrigins = new Set(
      extraOrigins.map(normalizeOrigin).filter((origin): origin is string => origin !== undefined)
    );
  }

  get endpoint(): string {
    const address = this.httpServer?.address();
    const activePort = typeof address === "object" && address ? address.port : this.port;
    return `ws://${this.host}:${activePort}`;
  }

  /** "owner" when this instance holds the port, "relay" when forwarding through another instance. */
  get mode(): "owner" | "relay" | "waiting" {
    if (this.wss) {
      return "owner";
    }
    return this.relay?.readyState === WebSocket.OPEN ? "relay" : "waiting";
  }

  getStatus(): EditorStatus {
    return this.status;
  }

  async start(): Promise<void> {
    if (this.wss || this.stopped === false) {
      return;
    }
    this.stopped = false;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    this.rejectAll(new BridgeUnavailableError("EasyEDA Pro bridge is stopping."));
    this.relay?.close();
    this.relay = undefined;
    this.socket?.close();
    for (const peer of this.peers) {
      peer.terminate();
    }
    this.peers.clear();
    await this.closeServer();
    this.socket = undefined;
    this.status = createDisconnectedStatus();
  }

  async call(method: string, params?: unknown, timeoutMs = 10_000): Promise<unknown> {
    if (this.relay?.readyState === WebSocket.OPEN) {
      return this.send(this.relay, method, params, timeoutMs, timeoutMs + RELAY_TIMEOUT_MARGIN_MS);
    }

    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw this.wss ? new BridgeUnavailableError() : new BridgeUnavailableError(this.status.message);
    }

    if (this.status.compatibility && !this.status.compatibility.compatible) {
      throw new BridgeProtocolCompatibilityError(
        this.status.compatibility.reason ?? "EasyEDA Pro extension protocol is incompatible with the MCP server.",
        this.status.compatibility.expectedProtocolVersion,
        this.status.compatibility.actualProtocolVersion
      );
    }

    return this.send(this.socket, method, params, timeoutMs, timeoutMs);
  }

  // ---------------------------------------------------------------------------
  // Startup: become owner, else relay through owner, else wait and retry.
  // ---------------------------------------------------------------------------

  private async connect(): Promise<void> {
    if (this.stopped) {
      return;
    }
    if (await this.tryListen()) {
      return;
    }
    if (await this.tryRelay()) {
      return;
    }
    const message = `Port ${this.port} is already in use by another program, or by an older EasyEDA MCP server that cannot share it. Close the other MCP client session (for example another Claude Desktop or Claude Code window) and this server will take over the port automatically. Retrying every ${this.retryMs / 1000}s.`;
    this.setStatus({ ...createDisconnectedStatus(message), connectionState: "port-in-use" });
    this.logger.error(`[easyeda-mcp] ${message}`);
    this.scheduleReconnect(this.retryMs);
  }

  private scheduleReconnect(delayMs: number): void {
    if (this.stopped || this.retryTimer) {
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.connect().catch((error) => this.logger.error(`[easyeda-mcp] ${String(error)}`));
    }, delayMs);
    this.retryTimer.unref?.();
  }

  /** Returns true when this instance now owns the port; false on EADDRINUSE. */
  private async tryListen(): Promise<boolean> {
    const httpServer = http.createServer((req, res) => this.handleHttp(req, res));
    try {
      await new Promise<void>((resolve, reject) => {
        httpServer.once("listening", resolve);
        httpServer.once("error", reject);
        httpServer.listen(this.port, this.host);
      });
    } catch (error) {
      httpServer.close();
      if ((error as NodeJS.ErrnoException)?.code === "EADDRINUSE") {
        return false;
      }
      this.stopped = true;
      throw error;
    }

    if (this.stopped) {
      httpServer.close();
      return true;
    }

    const wss = new WebSocketServer({
      server: httpServer,
      verifyClient: ({ req }: { req: http.IncomingMessage }) => this.acceptsConnection(req)
    });
    wss.on("connection", (socket, request) => {
      if (getRequestPathname(request.url) === BRIDGE_PEER_PATH) {
        this.attachPeer(socket);
      } else {
        this.attachSocket(socket);
      }
    });
    wss.on("error", (error) => this.logger.error(`[easyeda-mcp] WebSocket bridge error: ${String(error)}`));
    httpServer.on("error", (error) => this.logger.error(`[easyeda-mcp] WebSocket bridge error: ${String(error)}`));
    this.httpServer = httpServer;
    this.wss = wss;
    this.setStatus(createDisconnectedStatus());
    this.logger.error(`[easyeda-mcp] WebSocket bridge listening at ${this.endpoint}`);
    return true;
  }

  /**
   * Browsers always send an Origin header and pages cannot change it. Programs such
   * as other instances of this server send none, so the peer path accepts only those.
   */
  private acceptsConnection(request: http.IncomingMessage): boolean {
    const header = request.headers.origin;
    if (header === undefined) {
      return this.acceptsEditor(request);
    }
    const origin = normalizeOrigin(header);
    const isPeer = getRequestPathname(request.url) === BRIDGE_PEER_PATH;
    if (!isPeer && origin !== undefined && (isEditorOrigin(origin) || this.allowedOrigins.has(origin))) {
      return this.acceptsEditor(request);
    }
    const message = `Refused a connection from ${origin ?? "an unknown origin"}. If this is the address of your EasyEDA Pro editor, add it to EASYEDA_MCP_ALLOWED_ORIGINS and restart the MCP server.`;
    this.logger.warn(`[easyeda-mcp] ${message}`);
    if (!isPeer && !this.status.connected) {
      this.setStatus(createDisconnectedStatus(message));
    }
    return false;
  }

  /** An editor window that connects by itself never replaces another one. A click on Connect does. */
  private acceptsEditor(request: http.IncomingMessage): boolean {
    const isAutomatic = request.url?.endsWith("?automatic=1") ?? false;
    return !isAutomatic || this.socket?.readyState !== WebSocket.OPEN;
  }

  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.method === "GET" && getRequestPathname(req.url) === BRIDGE_INFO_PATH) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ server: "easyeda-pro-mcp", relay: BRIDGE_RELAY_VERSION, pid: process.pid }));
      return;
    }
    res.writeHead(426, { "content-type": "text/plain" });
    res.end("Upgrade Required");
  }

  private async closeServer(): Promise<void> {
    const wss = this.wss;
    const httpServer = this.httpServer;
    this.wss = undefined;
    this.httpServer = undefined;
    if (wss) {
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  }

  // ---------------------------------------------------------------------------
  // Relay mode: forward calls through the instance that owns the port.
  // ---------------------------------------------------------------------------

  /**
   * Relays only through an owner that identifies itself on BRIDGE_INFO_PATH.
   * Older servers treat every WebSocket connection as the extension and would
   * drop the real extension, so they are never connected to.
   */
  private async tryRelay(): Promise<boolean> {
    if (!(await this.ownerSupportsRelay())) {
      return false;
    }

    const relay = new WebSocket(`ws://${this.host}:${this.port}${BRIDGE_PEER_PATH}`);
    // Register listener before "open" resolves so the owner's initial status
    // frame is never missed if it arrives in the same chunk as the upgrade.
    relay.on("message", (data) => {
      try {
        this.handleMessage(parseClientMessage(data.toString()), true);
      } catch (error) {
        this.logger.warn(`[easyeda-mcp] Ignored invalid relay message: ${String(error)}`);
      }
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Relay connection timed out.")), 2_000);
        const finish = (err?: Error) => {
          clearTimeout(timer);
          relay.off("open", onOpen);
          relay.off("error", onError);
          relay.off("close", onClose);
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        };
        const onOpen = () => finish();
        const onError = (error: Error) => finish(error);
        const onClose = () => finish(new Error("Relay connection closed before opening."));
        relay.once("open", onOpen);
        relay.once("error", onError);
        relay.once("close", onClose);
      });
    } catch {
      relay.terminate();
      return false;
    }

    if (this.stopped) {
      relay.close();
      return true;
    }

    if (relay.readyState !== WebSocket.OPEN) {
      relay.terminate();
      return false;
    }

    this.relay = relay;
    relay.on("error", () => undefined);
    relay.on("close", () => {
      if (this.relay !== relay) {
        return;
      }
      this.relay = undefined;
      this.rejectAll(
        new BridgeUnavailableError("The MCP server instance that owned the EasyEDA bridge exited. Retry the tool call.")
      );
      this.setStatus(createDisconnectedStatus("Bridge owner exited. Taking over the EasyEDA bridge port."));
      this.logger.error("[easyeda-mcp] Bridge owner exited; taking over the port");
      // Small random delay so several relaying instances do not race in lockstep.
      this.scheduleReconnect(100 + Math.floor(Math.random() * 400));
    });
    this.logger.error(
      `[easyeda-mcp] Port ${this.port} is owned by another EasyEDA MCP server instance; relaying calls through it`
    );
    return true;
  }

  private ownerSupportsRelay(): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (supported: boolean) => {
        if (!settled) {
          settled = true;
          resolve(supported);
        }
      };

      const request = http.get(
        { host: this.host, port: this.port, path: BRIDGE_INFO_PATH, timeout: 1_500 },
        (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk: string) => {
            body += chunk;
            if (body.length > MAX_INFO_BODY_BYTES) {
              request.destroy();
              finish(false);
            }
          });
          response.on("end", () => {
            try {
              const info = JSON.parse(body) as { server?: unknown; relay?: unknown };
              finish(
                response.statusCode === 200 &&
                  info.server === "easyeda-pro-mcp" &&
                  typeof info.relay === "number" &&
                  info.relay >= BRIDGE_RELAY_VERSION
              );
            } catch {
              finish(false);
            }
          });
          response.on("error", () => finish(false));
        }
      );
      request.on("timeout", () => {
        request.destroy();
        finish(false);
      });
      request.on("error", () => finish(false));
    });
  }

  /** Owner side of a relay connection from another server instance. */
  private attachPeer(peer: WebSocket): void {
    this.peers.add(peer);
    this.sendStatus(peer);
    peer.on("message", (data) => {
      let message: Partial<BridgeCallMessage>;
      try {
        message = JSON.parse(data.toString()) as Partial<BridgeCallMessage>;
      } catch {
        return;
      }
      if (message.kind !== "call" || typeof message.requestId !== "string" || typeof message.method !== "string") {
        return;
      }
      const { requestId, method } = message;
      const peerTimeoutMs =
        typeof message.timeoutMs === "number" && Number.isFinite(message.timeoutMs) && message.timeoutMs > 0
          ? Math.min(message.timeoutMs, 300_000)
          : undefined;
      this.call(method, message.params, peerTimeoutMs).then(
        (result) => this.sendTo(peer, { kind: "result", requestId, result }),
        (error: unknown) => this.sendTo(peer, { kind: "error", requestId, error: serializeError(error) })
      );
    });
    peer.on("error", () => undefined);
    peer.on("close", () => {
      this.peers.delete(peer);
    });
  }

  private setStatus(status: EditorStatus): void {
    this.status = status;
    for (const peer of this.peers) {
      this.sendStatus(peer);
    }
  }

  private sendStatus(peer: WebSocket): void {
    this.sendTo(peer, { kind: "status", status: this.status });
  }

  private sendTo(socket: WebSocket, message: unknown): void {
    if (socket.readyState === WebSocket.OPEN) {
      try {
        const payload = JSON.stringify(message);
        socket.send(payload, (error) => {
          if (error) {
            this.logger.warn(`[easyeda-mcp] Failed to write WebSocket frame: ${String(error)}`);
          }
        });
      } catch (error) {
        this.logger.warn(`[easyeda-mcp] Failed to serialize WebSocket message: ${String(error)}`);
      }
    }
  }

  private send(
    socket: WebSocket,
    method: string,
    params: unknown,
    reportedTimeoutMs: number,
    waitTimeoutMs: number
  ): Promise<unknown> {
    const requestId = randomUUID();
    const message: BridgeCallMessage = {
      kind: "call",
      requestId,
      method,
      params,
      timeoutMs: reportedTimeoutMs
    };

    let payload: string;
    try {
      payload = JSON.stringify(message);
    } catch (error) {
      return Promise.reject(
        new BridgeRpcError(`Failed to serialize parameters for method "${method}": ${String(error)}`, "invalid_params")
      );
    }

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new BridgeTimeoutError(method, reportedTimeoutMs));
      }, waitTimeoutMs);

      this.pending.set(requestId, {
        method,
        timeoutMs: reportedTimeoutMs,
        resolve,
        reject,
        timer
      });

      try {
        socket.send(payload, (error) => {
          if (!error) {
            return;
          }
          const entry = this.pending.get(requestId);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(requestId);
            entry.reject(new BridgeUnavailableError(`Failed to send request "${method}": ${error.message}`));
          }
        });
      } catch (error) {
        const entry = this.pending.get(requestId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(requestId);
        }
        reject(new BridgeUnavailableError(`Failed to send request "${method}": ${String(error)}`));
      }
    });
  }

  private attachSocket(socket: WebSocket): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.rejectAll(new BridgeUnavailableError("EasyEDA Pro extension reconnected. Retry the MCP tool call."));
      this.socket.close(1012, "A newer EasyEDA Pro extension connection replaced this one.");
    }

    this.socket = socket;
    this.setStatus({
      connected: true,
      connectionState: "connecting",
      message: "EasyEDA Pro extension connected. Waiting for hello/status.",
      updatedAt: new Date().toISOString()
    });
    this.logger.error("[easyeda-mcp] EasyEDA Pro extension connected");

    socket.on("message", (data) => {
      try {
        this.handleMessage(parseClientMessage(data.toString()), false);
      } catch (error) {
        this.logger.warn(`[easyeda-mcp] Ignored invalid bridge message: ${String(error)}`);
      }
    });

    socket.on("error", (error) => {
      this.logger.error(`[easyeda-mcp] EasyEDA Pro extension socket error: ${String(error)}`);
    });

    socket.on("close", () => {
      if (this.socket === socket) {
        this.socket = undefined;
        this.setStatus(
          createDisconnectedStatus("EasyEDA Pro extension disconnected. Keep the extension open or reopen EasyEDA Pro.")
        );
        this.rejectAll(new BridgeUnavailableError(this.status.message));
      }
      this.logger.error("[easyeda-mcp] EasyEDA Pro extension disconnected");
    });
  }

  private handleMessage(message: ClientToServerMessage, fromRelay: boolean): void {
    if (fromRelay && message.kind === "status") {
      // The owner already evaluated compatibility; mirror its status as-is.
      this.status = { ...(message.status as EditorStatus) };
      return;
    }

    if (message.kind === "hello") {
      const compatibility = evaluateProtocolCompatibility(message.protocolVersion);
      this.setStatus({
        connected: true,
        connectionState: compatibility.compatible ? "connected" : "blocked",
        extensionVersion: message.version,
        protocolVersion: message.protocolVersion,
        compatibility,
        capabilities: message.capabilities,
        ...message.status,
        message: compatibility.compatible ? message.status?.message : compatibility.reason,
        updatedAt: new Date().toISOString()
      });
      return;
    }

    if (message.kind === "status") {
      const reportedProtocolVersion = message.status.protocolVersion ?? this.status.protocolVersion;
      const compatibility = evaluateProtocolCompatibility(reportedProtocolVersion);
      this.setStatus({
        ...this.status,
        ...message.status,
        connected: true,
        connectionState: compatibility.compatible ? "connected" : "blocked",
        compatibility,
        message: compatibility.compatible ? (message.status.message ?? this.status.message) : compatibility.reason,
        updatedAt: new Date().toISOString()
      });
      return;
    }

    if (message.kind === "result") {
      const pending = this.pending.get(message.requestId);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timer);
      this.pending.delete(message.requestId);
      pending.resolve(message.result);
      return;
    }

    if (message.kind === "error") {
      const pending = this.pending.get(message.requestId);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timer);
      this.pending.delete(message.requestId);
      pending.reject(
        fromRelay
          ? deserializeError(message.error as SerializedBridgeError, pending)
          : new BridgeRpcError(message.error.message, message.error.code, message.error.details)
      );
    }
  }

  private rejectAll(error: Error): void {
    for (const [requestId, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(requestId);
    }
  }
}

/** Returns the origin in canonical form, or undefined for "null", malformed and non-web origins. */
function normalizeOrigin(value: string): string | undefined {
  try {
    const { origin } = new URL(value.trim());
    return origin === "null" ? undefined : origin;
  } catch {
    return undefined;
  }
}

function isEditorOrigin(origin: string): boolean {
  const { protocol, hostname, port } = new URL(origin);
  return (
    protocol === "https:" &&
    port === "" &&
    EDITOR_DOMAINS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))
  );
}

function getRequestPathname(url?: string): string {
  try {
    return new URL(url ?? "/", "http://127.0.0.1").pathname;
  } catch {
    return url ?? "/";
  }
}

function serializeError(error: unknown): SerializedBridgeError {
  if (error instanceof BridgeUnavailableError) {
    return { type: "unavailable", message: error.message };
  }
  if (error instanceof BridgeTimeoutError) {
    return { type: "timeout", message: error.message };
  }
  if (error instanceof BridgeProtocolCompatibilityError) {
    return {
      type: "compatibility",
      message: error.message,
      expectedProtocolVersion: error.expectedProtocolVersion,
      actualProtocolVersion: error.actualProtocolVersion
    };
  }
  if (error instanceof BridgeRpcError) {
    return { type: "rpc", message: error.message, code: error.code, details: error.details };
  }
  return { type: "rpc", message: error instanceof Error ? error.message : String(error) };
}

function deserializeError(error: SerializedBridgeError, pending: PendingCall): Error {
  switch (error.type) {
    case "unavailable":
      return new BridgeUnavailableError(error.message);
    case "timeout":
      return new BridgeTimeoutError(pending.method, pending.timeoutMs);
    case "compatibility":
      return new BridgeProtocolCompatibilityError(
        error.message,
        error.expectedProtocolVersion ?? "",
        error.actualProtocolVersion
      );
    default:
      return new BridgeRpcError(error.message, error.code, error.details);
  }
}
