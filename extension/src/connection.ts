import {
  PROTOCOL_VERSION,
  evaluateProtocolCompatibility,
  type ProtocolCompatibility,
  type BridgeErrorMessage
} from "../../src/protocol/messages.js";
import { EXTENSION_VERSION } from "../../src/version.js";
import { getAutomaticBridgeUri, getBridgeUri, type ExtensionBridgeConfig } from "./bridgeConfig.js";
import {
  collectDiagnostics as collectDiagnosticsHelper,
  diagnosticHints,
  isPermissionLikeError
} from "./diagnostics.js";
import { apiError, ensureApi, log, normalizeError, optionalCall, sanitize, showMessage } from "./helpers.js";
import { extractDocumentIdentity } from "./identity.js";
import type { EasyEdaApi } from "./types.js";

export const WS_ID = "easyeda-mcp-bridge";

/**
 * Servers older than 1.6 let any new window replace the connected one. Two windows would then
 * take the connection from each other all the time, so a window that keeps losing it pauses.
 */
const SHORT_CONNECTION_MS = 15_000;
const MAX_SHORT_CONNECTIONS = 5;
const UNSTABLE_PAUSE_MS = 30_000;

export type ConnectionPhase = "idle" | "connecting" | "connected" | "blocked";

export type ConnectionState = {
  phase: ConnectionPhase;
  attemptIndex: number;
  lastError?: BridgeErrorMessage["error"];
  lastOpenAt?: string;
  lastStatusAt?: string;
  lastHandshakeAt?: string;
  lastAttemptAt?: string;
  shortConnections: number;
  compatibility: ProtocolCompatibility;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  openTimeoutTimer?: ReturnType<typeof setTimeout>;
  heartbeatTimer?: ReturnType<typeof setInterval>;
};

export interface BridgeConnectionOptions {
  api: () => EasyEdaApi;
  bridgeConfig: ExtensionBridgeConfig;
  onMessage: (raw: string) => Promise<void>;
  getCapabilities: () => Record<string, unknown>;
  onConnectionChanged?: () => void;
}

export interface BridgeConnection {
  ensureConnected(options: { reason: string; manual: boolean; resetAttempts?: boolean }): Promise<void>;
  connect(): void;
  reconnect(): void;
  send(message: Record<string, unknown>): void;
  getStatus(): Promise<Record<string, unknown>>;
  emitStatusUpdate(): Promise<void>;
  collectDiagnostics(): Promise<Record<string, unknown>>;
  getState(): Readonly<ConnectionState>;
}

export function createBridgeConnection(options: BridgeConnectionOptions): BridgeConnection {
  const { api, bridgeConfig, onMessage, getCapabilities, onConnectionChanged } = options;

  const connectionState: ConnectionState = {
    phase: "idle",
    attemptIndex: 0,
    shortConnections: 0,
    compatibility: evaluateProtocolCompatibility(PROTOCOL_VERSION)
  };

  function clearOpenTimeout(): void {
    if (connectionState.openTimeoutTimer) {
      clearTimeout(connectionState.openTimeoutTimer);
      connectionState.openTimeoutTimer = undefined;
    }
  }

  function resetConnectionTimers(): void {
    clearOpenTimeout();
    if (connectionState.reconnectTimer) {
      clearTimeout(connectionState.reconnectTimer);
      connectionState.reconnectTimer = undefined;
    }
    if (connectionState.heartbeatTimer) {
      clearInterval(connectionState.heartbeatTimer);
      connectionState.heartbeatTimer = undefined;
    }
  }

  function send(message: Record<string, unknown>): void {
    ensureApi("sys_WebSocket", "send", api());
    try {
      api().sys_WebSocket.send(WS_ID, JSON.stringify(message));
    } catch (error) {
      handleConnectionFailure(normalizeError(error), {
        manual: false,
        shouldRetry: true
      });
      throw error;
    }
  }

  async function getStatus(): Promise<Record<string, unknown>> {
    const documentInfo = await optionalCall(() => api().dmt_SelectControl?.getCurrentDocumentInfo?.());
    const documentIdentity = extractDocumentIdentity(documentInfo);
    return {
      connected: connectionState.phase === "connected",
      connectionState: connectionState.phase,
      extensionVersion: EXTENSION_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      compatibility: connectionState.compatibility,
      capabilities: getCapabilities(),
      documentIdentity,
      activeDocumentType: documentIdentity.documentType,
      projectName: documentIdentity.projectName,
      documentName: documentIdentity.documentName,
      message: connectionState.lastError?.message,
      documentInfo: sanitize(documentInfo),
      updatedAt: new Date().toISOString()
    };
  }

  async function emitStatusUpdate(): Promise<void> {
    send({
      kind: "status",
      compatibility: connectionState.compatibility,
      status: await getStatus()
    });
    connectionState.lastStatusAt = new Date().toISOString();
  }

  function startHeartbeat(): void {
    if (connectionState.heartbeatTimer) {
      clearInterval(connectionState.heartbeatTimer);
    }
    connectionState.heartbeatTimer = setInterval(() => {
      if (!isSocketOpen()) {
        handleConnectionLost();
        return;
      }
      void emitStatusUpdate().catch((error) => {
        handleConnectionFailure(normalizeError(error), {
          manual: false,
          shouldRetry: true
        });
      });
    }, bridgeConfig.heartbeatIntervalMs);
  }

  /**
   * The editor reports neither a closed socket nor a failed send. Registering the same id again
   * is its documented check: an open connection runs the callback at once, a closed one is dialed again.
   */
  function isSocketOpen(): boolean {
    let checking = true;
    let open = false;
    try {
      api().sys_WebSocket.register(WS_ID, getAutomaticBridgeUri(bridgeConfig), receive, async () => {
        if (checking) {
          open = true;
        } else if (connectionState.phase !== "idle") {
          await handleOpen(false);
        }
      });
    } catch {
      open = false;
    }
    checking = false;
    return open;
  }

  function handleConnectionLost(): void {
    const openedAt = Date.parse(connectionState.lastOpenAt ?? "");
    const isShort = Date.now() - openedAt < SHORT_CONNECTION_MS;
    connectionState.shortConnections = isShort ? connectionState.shortConnections + 1 : 0;
    onConnectionChanged?.();
    resetConnectionTimers();
    connectionState.attemptIndex = 0;
    if (connectionState.shortConnections >= MAX_SHORT_CONNECTIONS) {
      connectionState.phase = "idle";
      try {
        api().sys_WebSocket.close?.(WS_ID);
      } catch (error) {
        log("warn", "Could not close the unstable connection.", error);
      }
      connectionState.lastError = normalizeError(
        apiError(
          "bridge_connection_unstable",
          "The connection kept closing, so the next automatic attempt waits 30 seconds. Another editor window may be using it."
        )
      );
      log("warn", connectionState.lastError.message);
      connectionState.shortConnections = 0;
      scheduleRetry(UNSTABLE_PAUSE_MS);
      return;
    }
    connectionState.phase = "connecting";
    startOpenTimeout(false);
  }

  function scheduleRetry(delayMs: number): void {
    if (connectionState.reconnectTimer) clearTimeout(connectionState.reconnectTimer);
    connectionState.reconnectTimer = setTimeout(() => {
      connectionState.reconnectTimer = undefined;
      void ensureConnected({ reason: "retry", manual: false });
    }, delayMs);
  }

  function startOpenTimeout(manual: boolean): void {
    connectionState.openTimeoutTimer = setTimeout(() => {
      const error = apiError(
        "bridge_open_timeout",
        `Timed out waiting for EasyEDA MCP Bridge to open ${getBridgeUri(bridgeConfig)}.`
      );
      handleConnectionFailure(normalizeError(error), { manual, shouldRetry: true });
    }, bridgeConfig.openTimeoutMs);
  }

  async function receive(event: MessageEvent<string>): Promise<void> {
    await onMessage(event.data);
  }

  async function handleOpen(manual: boolean): Promise<void> {
    onConnectionChanged?.();
    resetConnectionTimers();
    connectionState.phase = "connected";
    connectionState.lastOpenAt = new Date().toISOString();
    connectionState.lastHandshakeAt = connectionState.lastOpenAt;
    connectionState.lastError = undefined;
    connectionState.compatibility = evaluateProtocolCompatibility(PROTOCOL_VERSION);
    connectionState.attemptIndex = 0;
    startHeartbeat();
    send({
      kind: "hello",
      client: "easyeda-pro-extension",
      version: EXTENSION_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      compatibility: connectionState.compatibility,
      capabilities: getCapabilities(),
      status: await getStatus()
    });
    if (manual) {
      showMessage("EasyEDA MCP Bridge", `Connected to ${getBridgeUri(bridgeConfig)}.`);
    }
  }

  function handleConnectionFailure(
    error: BridgeErrorMessage["error"],
    failureOptions: { manual: boolean; shouldRetry: boolean }
  ): void {
    onConnectionChanged?.();
    clearOpenTimeout();
    if (connectionState.heartbeatTimer) {
      clearInterval(connectionState.heartbeatTimer);
      connectionState.heartbeatTimer = undefined;
    }

    connectionState.lastError = error;
    connectionState.compatibility = evaluateProtocolCompatibility(PROTOCOL_VERSION);
    connectionState.phase = isPermissionLikeError(error) ? "blocked" : "idle";

    if (failureOptions.shouldRetry) {
      const nextAttempt = connectionState.attemptIndex + 1;
      const delayMs =
        bridgeConfig.reconnectDelayMs[nextAttempt] ??
        bridgeConfig.backgroundRetryMs ??
        bridgeConfig.heartbeatIntervalMs;
      connectionState.attemptIndex = nextAttempt;
      scheduleRetry(delayMs);
    }

    // Only answer a click. The server is often closed while people draw, so automatic attempts stay silent.
    if (failureOptions.manual) {
      showMessage("EasyEDA MCP Bridge", [error.message, "", ...diagnosticHints(error, bridgeConfig)].join("\n"));
    }
  }

  async function startBridge(startOptions: { reason: string; manual: boolean }): Promise<void> {
    ensureApi("sys_WebSocket", "register", api());
    resetConnectionTimers();
    connectionState.phase = "connecting";
    connectionState.lastAttemptAt = new Date().toISOString();

    const wsUri = startOptions.manual ? getBridgeUri(bridgeConfig) : getAutomaticBridgeUri(bridgeConfig);
    const attemptIndex = connectionState.attemptIndex;
    startOpenTimeout(startOptions.manual);

    try {
      api().sys_WebSocket.register(WS_ID, wsUri, receive, () => handleOpen(startOptions.manual));
    } catch (error) {
      handleConnectionFailure(normalizeError(error), {
        manual: startOptions.manual,
        shouldRetry: true
      });
      return;
    }

    if (startOptions.manual || attemptIndex === 0) {
      log("warn", `Bridge connection attempt started for ${startOptions.reason} -> ${wsUri}`);
    }
  }

  async function ensureConnected(connectOptions: {
    reason: string;
    manual: boolean;
    resetAttempts?: boolean;
  }): Promise<void> {
    if (connectOptions.resetAttempts) {
      connectionState.attemptIndex = 0;
      connectionState.shortConnections = 0;
    }

    if (connectionState.phase === "connecting" && !connectOptions.manual) {
      return;
    }

    if (connectionState.phase === "connected" && !connectOptions.manual) {
      return;
    }

    await startBridge(connectOptions);
  }

  return {
    ensureConnected,
    connect(): void {
      void ensureConnected({ reason: "manual-connect", manual: true, resetAttempts: true });
    },
    reconnect(): void {
      onConnectionChanged?.();
      resetConnectionTimers();
      connectionState.phase = "idle";
      connectionState.attemptIndex = 0;
      void ensureConnected({ reason: "manual-reconnect", manual: true, resetAttempts: true });
    },
    send,
    getStatus,
    emitStatusUpdate,
    collectDiagnostics: () => collectDiagnosticsHelper(api, bridgeConfig, connectionState),
    getState: () => connectionState
  };
}
