declare const eda: EasyEdaApi;

import { getBridgeConfig, getBridgeUri } from "./bridgeConfig.js";
import { createBridgeConnection, type BridgeConnection } from "./connection.js";
import { detectCapabilities, formatDiagnostics, formatStatusSummary } from "./diagnostics.js";
import { trackActiveDocument } from "./documentGuard.js";
import { createDispatcher } from "./dispatcher.js";
import { DrcRules } from "./drcRules.js";
import { createActionHandlers } from "./handlers/actionHandlers.js";
import { createAdvancedExportHandlers } from "./handlers/advancedExportHandlers.js";
import { createContextHandlers } from "./handlers/contextHandlers.js";
import { createDocumentHandlers } from "./handlers/documentHandlers.js";
import { createExportHandlers } from "./handlers/exportHandlers.js";
import { createLibraryHandlers } from "./handlers/libraryHandlers.js";
import { createNavigationHandlers } from "./handlers/navigationHandlers.js";
import { createPanelHandlers } from "./handlers/panelHandlers.js";
import { createPcbAdvancedHandlers } from "./handlers/pcbAdvancedHandlers.js";
import { createPcbHandlers } from "./handlers/pcbHandlers.js";
import { createProjectStructureHandlers } from "./handlers/projectStructureHandlers.js";
import { createSchematicHandlers } from "./handlers/schematicHandlers.js";
import { createWorkspaceHandlers } from "./handlers/workspaceHandlers.js";
import { log, showMessage } from "./helpers.js";
import { callApi, checkApiMethods, prepareApiCallsMutation } from "./mutation/apiCallMutations.js";
import { extensionMutations } from "./mutation/mutationManager.js";
import { prepareLibraryItemMutation } from "./mutation/libraryItemMutations.js";
import { prepareLibraryWizardMutation } from "./mutation/libraryMutations.js";
import { preparePcbAnnotationMutation } from "./mutation/pcbAnnotationMutations.js";
import { preparePcbBatchMutation } from "./mutation/pcbBatchMutations.js";
import { prepareBoardOutlineMutation } from "./mutation/pcbOutlineMutations.js";
import { preparePcbComponentMutation } from "./mutation/pcbComponentMutations.js";
import { preparePcbCopperKeepoutMutation } from "./mutation/pcbCopperKeepoutMutations.js";
import { preparePcbExternalImportMutation } from "./mutation/pcbExternalImportMutations.js";
import { preparePcbNetConstraintMutation } from "./mutation/pcbNetConstraintMutations.js";
import { preparePcbLayerMutation, preparePcbPadMutation } from "./mutation/pcbPadLayerMutations.js";
import { preparePcbLayoutMutation, preparePcbRoutingMutation } from "./mutation/pcbRoutingMutations.js";
import { preparePcbTrackViaMutation } from "./mutation/pcbTrackViaMutations.js";
import { prepareProjectDocumentMutation } from "./mutation/projectDocumentMutations.js";
import { prepareSchematicAnnotationMutation } from "./mutation/schematicAnnotationMutations.js";
import { prepareSchematicBatchMutation } from "./mutation/schematicBatchMutations.js";
import { prepareSchematicComponentMutation } from "./mutation/schematicComponentMutations.js";
import { compareSchematicPcb, prepareSchematicPcbSyncMutation } from "./mutation/schematicPcbSyncMutations.js";
import { prepareSchematicBusMutation, prepareSchematicPortMutation } from "./mutation/schematicPortBusMutations.js";
import { prepareSchematicWireMutation } from "./mutation/schematicWireMutations.js";
import { prepareSymbolPinMutation } from "./mutation/symbolPinMutations.js";
import { evaluateSpiceFeasibility, generateSpiceNetlist } from "./reporting/spiceFeasibilityReport.js";
import type { EasyEdaApi } from "./types.js";

const getApi = (): EasyEdaApi => (typeof eda !== "undefined" ? eda : (globalThis as any).eda);

const bridgeConfig = getBridgeConfig();
const drcRules = new DrcRules(getApi);

const pcbHandlers = createPcbHandlers(getApi);
const pcbAdvancedHandlers = createPcbAdvancedHandlers(getApi);
const schematicHandlers = createSchematicHandlers(getApi);
const exportHandlers = createExportHandlers(getApi);
const advancedExportHandlers = createAdvancedExportHandlers(getApi);
const navigationHandlers = createNavigationHandlers(getApi, schematicHandlers.findComponent as any);
const actionHandlers = createActionHandlers(getApi, drcRules);
const documentHandlers = createDocumentHandlers(getApi);
const workspaceHandlers = createWorkspaceHandlers(getApi);
const libraryHandlers = createLibraryHandlers(getApi);
const projectStructureHandlers = createProjectStructureHandlers(getApi);
const panelHandlers = createPanelHandlers(getApi);

let bridgeConnection: BridgeConnection;

const contextHandlers = createContextHandlers(getApi, () => bridgeConnection.getStatus());

const activeDocument = trackActiveDocument(getApi, {
  callApi: (params) => callApi(getApi, params),
  checkApiMethods: (params) => checkApiMethods(getApi, params),
  prepareApiCalls: (params) => prepareApiCallsMutation(getApi, params),
  getDrcRules: (params) => drcRules.read(params),
  prepareDrcEdit: (params) => drcRules.prepare(params),
  getDrcEditResult: (params) => drcRules.result(params),
  prepareBoardOutline: (params) => prepareBoardOutlineMutation(getApi, params),
  prepareCopperKeepout: (params) => preparePcbCopperKeepoutMutation(getApi, params),
  prepareExternalImport: (params) => preparePcbExternalImportMutation(getApi, params),
  prepareNetConstraint: (params) => preparePcbNetConstraintMutation(getApi, params),
  preparePcbAnnotation: (params) => preparePcbAnnotationMutation(getApi, params),
  preparePcbBatch: (params) => preparePcbBatchMutation(getApi, params),
  preparePcbComponent: (params) => preparePcbComponentMutation(getApi, params),
  preparePcbLayer: (params) => preparePcbLayerMutation(getApi, params),
  preparePcbLayout: (params) => preparePcbLayoutMutation(getApi, params),
  preparePcbPad: (params) => preparePcbPadMutation(getApi, params),
  preparePcbRouting: (params) => preparePcbRoutingMutation(getApi, params),
  preparePcbTrackVia: (params) => preparePcbTrackViaMutation(getApi, params),
  prepareLibraryItem: (params) => prepareLibraryItemMutation(getApi, params),
  prepareLibraryWizard: (params) => prepareLibraryWizardMutation(getApi, params),
  prepareSymbolPin: (params) => prepareSymbolPinMutation(getApi, params),
  prepareProjectDocument: (params) => prepareProjectDocumentMutation(getApi, params),
  prepareSchematicAnnotation: (params) => prepareSchematicAnnotationMutation(getApi, params),
  prepareSchematicBatch: (params) => prepareSchematicBatchMutation(getApi, params),
  prepareSchematicComponent: (params) => prepareSchematicComponentMutation(getApi, params),
  prepareSchematicWire: (params) => prepareSchematicWireMutation(getApi, params),
  prepareSchematicPort: (params) => prepareSchematicPortMutation(getApi, params),
  prepareSchematicBus: (params) => prepareSchematicBusMutation(getApi, params),
  // Both may switch tabs to read the other side, which would stop a mutation that is still writing.
  prepareSchematicPcbSync: async (params) => {
    extensionMutations.assertIdle();
    return prepareSchematicPcbSyncMutation(getApi, params);
  },
  compareSchematicPcb: async (params) => {
    extensionMutations.assertIdle();
    return compareSchematicPcb(getApi, params);
  },
  evaluateSpiceFeasibility: (params) => evaluateSpiceFeasibility(getApi, params),
  generateSpiceNetlist: (params) => generateSpiceNetlist(getApi, exportHandlers.saveApiFile as any, params),
  ...contextHandlers,
  ...documentHandlers,
  ...projectStructureHandlers,
  ...workspaceHandlers,
  ...libraryHandlers,
  ...panelHandlers,
  ...schematicHandlers,
  ...navigationHandlers,
  ...exportHandlers,
  ...advancedExportHandlers,
  ...pcbHandlers,
  ...pcbAdvancedHandlers,
  ...actionHandlers
});

bridgeConnection = createBridgeConnection({
  api: getApi,
  bridgeConfig,
  onMessage: (raw) => dispatchMessage(raw),
  getCapabilities: () => detectCapabilities(getApi, () => drcRules.capabilities()),
  onConnectionChanged: () => {
    activeDocument.reset();
    drcRules.connectionChanged();
    extensionMutations.invalidateAll();
  }
});

const dispatchMessage = createDispatcher(activeDocument.handlers, (msg) => bridgeConnection.send(msg));

export function activate(status?: "onStartupFinished", arg?: string): void {
  log("warn", `EasyEDA MCP Bridge activated: ${status ?? "manual"} ${arg ?? ""}`);
  void bridgeConnection.ensureConnected({ reason: "activation", manual: false });
}

export function connect(): void {
  bridgeConnection.connect();
}

export function reconnect(): void {
  bridgeConnection.reconnect();
}

export async function showStatus(): Promise<void> {
  const diagnostics = await bridgeConnection.collectDiagnostics();
  showMessage("EasyEDA MCP Bridge Status", formatStatusSummary(diagnostics, getBridgeUri(bridgeConfig)));
}

export async function runDiagnostics(): Promise<void> {
  const diagnostics = await bridgeConnection.collectDiagnostics();
  showMessage("EasyEDA MCP Bridge Diagnostics", formatDiagnostics(diagnostics, getBridgeUri(bridgeConfig)));
}
