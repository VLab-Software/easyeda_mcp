import { apiError, inferDocumentType, isRecord, optionalCall, sanitize, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity, type DocumentIdentity } from "../identity.js";
import { extensionMutations } from "../mutation/mutationManager.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

export type NormalizedDocumentItem = {
  documentId: string;
  documentName?: string;
  documentType: string;
  projectId?: string;
  projectName?: string;
  isOpen: boolean;
  isActive: boolean;
  tabId?: string;
  splitScreenId?: string;
  identity: DocumentIdentity;
};

export type OpenTabItem = {
  tabId: string;
  documentUuid: string;
  title?: string;
  documentType?: unknown;
  splitScreenId?: string;
};

export function collectTabsFromTree(node: unknown, splitScreenId?: string): OpenTabItem[] {
  const tabs: OpenTabItem[] = [];
  if (!isRecord(node)) return tabs;

  const currentSplitId = typeof node.id === "string" ? node.id : (splitScreenId ?? "root");

  if (Array.isArray(node.tabs)) {
    for (const tab of node.tabs) {
      if (isRecord(tab)) {
        const tabId = typeof tab.tabId === "string" ? tab.tabId : typeof tab.id === "string" ? tab.id : "";
        const documentUuid =
          typeof tab.documentUuid === "string"
            ? tab.documentUuid
            : typeof tab.uuid === "string"
              ? tab.uuid
              : tabId.includes("@")
                ? tabId.split("@")[0]
                : "";
        tabs.push({
          tabId,
          documentUuid,
          title: typeof tab.title === "string" ? tab.title : typeof tab.name === "string" ? tab.name : undefined,
          documentType: tab.documentType,
          splitScreenId: currentSplitId
        });
      }
    }
  }

  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      tabs.push(...collectTabsFromTree(child, typeof child?.id === "string" ? child.id : currentSplitId));
    }
  }

  return tabs;
}

export function extractProjectDocuments(projectData: unknown): Record<string, unknown>[] {
  const docs: Record<string, unknown>[] = [];
  const items = toArray(projectData);

  for (const item of items) {
    if (!isRecord(item)) continue;
    const docUuid = item.uuid ?? item.documentUuid ?? item.id;
    if (docUuid) {
      docs.push(item);
    }
    if (Array.isArray(item.children)) {
      docs.push(...extractProjectDocuments(item.children));
    }
    if (Array.isArray(item.data)) {
      docs.push(...extractProjectDocuments(item.data));
    }
  }

  return docs;
}

/** The editor opens sheets, not schematics, and ignores the ID of a schematic. Its first sheet stands in for it. */
async function toSheetId(eda: EasyEdaApi, documentId: string): Promise<string> {
  if (!documentId) return documentId;
  const schematics = toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicsInfo?.())) as any[];
  const sheet = toArray(schematics.find((item) => item?.uuid === documentId)?.page)[0] as any;
  return sheet?.uuid ? String(sheet.uuid) : documentId;
}

/** Names of the sheets that are not open. The editor does not return their components. */
export async function findUnopenedPages(eda: EasyEdaApi): Promise<string[]> {
  const current = toArray(await optionalCall(() => eda.dmt_Schematic?.getCurrentSchematicAllSchematicPagesInfo?.()));
  // With a PCB in front there may be no current schematic.
  const pages = (
    current.length > 0 ? current : toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicPagesInfo?.()))
  ) as Array<{ uuid?: string; name?: string }>;
  const tree = await optionalCall(() => eda.dmt_EditorControl?.getSplitScreenTree?.());
  if (!tree) return [];
  const open = new Set(collectTabsFromTree(tree).map((tab) => tab.documentUuid));
  return pages.filter((page) => page.uuid && !open.has(page.uuid)).map((page) => page.name ?? String(page.uuid));
}

/**
 * Shrinks a canvas capture to at most maxEdge pixels on its longer side and re-encodes it as JPEG.
 * Falls back to the original capture when the sandbox has no canvas support.
 */
export async function downscaleCapture(
  capture: unknown,
  maxEdge: number,
  quality: number
): Promise<{
  blob: unknown;
  mimeType: string;
  size?: { width: number; height: number; originalWidth: number; originalHeight: number };
}> {
  const fallbackMime = (capture as any)?.type || "image/png";
  try {
    const g = globalThis as any;
    if (!capture || typeof (capture as any).arrayBuffer !== "function" || typeof g.createImageBitmap !== "function") {
      return { blob: capture, mimeType: fallbackMime };
    }
    const bitmap = await g.createImageBitmap(capture);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const size = { width, height, originalWidth: bitmap.width, originalHeight: bitmap.height };
    if (typeof g.OffscreenCanvas === "function") {
      const canvas = new g.OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
      return { blob, mimeType: "image/jpeg", size };
    }
    if (g.document?.createElement) {
      const canvas = g.document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob: unknown = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob) {
        return { blob, mimeType: "image/jpeg", size };
      }
    }
  } catch {
    // fall through to the untouched capture
  }
  return { blob: capture, mimeType: fallbackMime };
}

const LAYER_SHOWN = 1;
/** The canvas draws the change of layers a moment after the call returns. */
const REPAINT_MS = 900;

/** Runs `capture` with only these PCB layers visible, and then shows again the ones that were visible before. */
export async function withOnlyLayers<T>(
  eda: EasyEdaApi,
  layers: number[],
  capture: () => Promise<T>,
  repaintMs = REPAINT_MS
): Promise<{ result: T; layersRestored: boolean }> {
  const readLayers = async (): Promise<Array<{ id: number; layerStatus: number }>> =>
    toArray(await optionalCall(() => eda.pcb_Layer?.getAllLayers?.())) as Array<{ id: number; layerStatus: number }>;
  const before = await readLayers();
  if (before.length === 0 || typeof eda.pcb_Layer?.setLayerVisible !== "function") {
    throw apiError(
      "capability_unavailable",
      "Layers can only be chosen on a PCB, with a version that can show and hide them."
    );
  }
  const unused = layers.filter((id) => !before.some((layer) => layer.id === id && layer.layerStatus !== 0));
  if (unused.length > 0) throw apiError("invalid_params", `This PCB does not use these layers: ${unused.join(", ")}.`);
  const shown = before.filter((layer) => layer.layerStatus === LAYER_SHOWN).map((layer) => layer.id);

  let result: T;
  let layersRestored: boolean;
  try {
    if ((await eda.pcb_Layer.setLayerVisible(layers, true)) === false) {
      throw apiError("layers_rejected", "EasyEDA Pro did not change the visible layers.");
    }
    await new Promise((resolve) => setTimeout(resolve, repaintMs));
    result = await capture();
  } finally {
    await optionalCall(() => eda.pcb_Layer.setLayerVisible(shown, true));
    const after = (await readLayers()).filter((layer) => layer.layerStatus === LAYER_SHOWN).map((layer) => layer.id);
    layersRestored = after.length === shown.length && shown.every((id) => after.includes(id));
  }
  return { result, layersRestored };
}

export async function convertBlobToDataUrl(blob: unknown): Promise<{ dataUrl: string; base64: string }> {
  if (typeof blob === "string") {
    if (blob.startsWith("data:")) {
      const base64 = blob.split(",")[1] ?? "";
      return { dataUrl: blob, base64 };
    }
    return { dataUrl: `data:image/png;base64,${blob}`, base64: blob };
  }

  const anyBlob = blob as any;
  if (anyBlob && typeof anyBlob.arrayBuffer === "function") {
    const buffer = await anyBlob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const base64 = typeof btoa === "function" ? btoa(binary) : Buffer.from(binary, "binary").toString("base64");
    const mime = anyBlob.type || "image/png";
    return { dataUrl: `data:${mime};base64,${base64}`, base64 };
  }

  if (typeof FileReader !== "undefined" && anyBlob instanceof Blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = reader.result as string;
        const base64 = dataUrl.split(",")[1] ?? "";
        resolve({ dataUrl, base64 });
      };
      reader.onerror = reject;
      reader.readAsDataURL(anyBlob);
    });
  }

  throw apiError("invalid_image_blob", "Returned canvas image is not a valid Blob or string representation.");
}

export function createDocumentHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  async function listDocuments(): Promise<Record<string, unknown>> {
    const eda = api();
    const activeDocInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const activeIdentity = extractDocumentIdentity(activeDocInfo);

    const projectInfo = await optionalCall(() => eda.dmt_Project?.getCurrentProjectInfo?.());
    const splitScreenTree = await optionalCall(() => eda.dmt_EditorControl?.getSplitScreenTree?.());
    const openTabs = collectTabsFromTree(splitScreenTree);

    const docMap = new Map<string, NormalizedDocumentItem>();

    // 1. Ingest documents from project structure
    const projectUuid = isRecord(projectInfo) ? (projectInfo.uuid as string | undefined) : activeIdentity.projectId;
    const projectName = isRecord(projectInfo)
      ? ((projectInfo.name ?? projectInfo.friendlyName) as string | undefined)
      : activeIdentity.projectName;

    const addClosedDoc = (rawDoc: Record<string, unknown>, fallbackType?: "schematic" | "pcb") => {
      const docId = String(rawDoc.uuid ?? rawDoc.documentUuid ?? rawDoc.id ?? "").trim();
      if (!docId || docMap.has(docId)) return;

      const docIdentity = extractDocumentIdentity({
        ...rawDoc,
        ...(fallbackType && rawDoc.documentType === undefined && rawDoc.doctype === undefined
          ? { documentType: fallbackType === "schematic" ? 1 : 3 }
          : {}),
        parentProjectUuid: projectUuid ?? rawDoc.parentProjectUuid,
        projectName: projectName ?? rawDoc.projectName
      });

      docMap.set(docId, {
        documentId: docId,
        documentName: docIdentity.documentName,
        documentType: docIdentity.documentType,
        projectId: docIdentity.projectId,
        projectName: docIdentity.projectName,
        isOpen: false,
        isActive: false,
        identity: docIdentity
      });
    };

    if (isRecord(projectInfo)) {
      const rawProjectDocs = extractProjectDocuments(projectInfo.data);
      for (const rawDoc of rawProjectDocs) {
        addClosedDoc(rawDoc);
      }
    }

    // 1b. Also query official dmt_Schematic / dmt_Pcb listings so closed project documents are discovered
    const allSchematics = toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicsInfo?.()));
    for (const sch of allSchematics) {
      if (isRecord(sch)) {
        addClosedDoc(sch, "schematic");
      }
    }
    const allPcbs = toArray(
      await optionalCall(() => eda.dmt_Pcb?.getAllPcbsInfo?.() ?? (eda.dmt_Pcb as any)?.getAllPcbInfo?.())
    );
    for (const pcb of allPcbs) {
      if (isRecord(pcb)) {
        addClosedDoc(pcb, "pcb");
      }
    }

    // 2. Correlate with open tabs
    for (const tab of openTabs) {
      if (!tab.documentUuid) continue;
      const existing = docMap.get(tab.documentUuid);
      const isCurrentActive =
        activeIdentity.documentId === tab.documentUuid ||
        (Boolean(activeIdentity.tabId) && activeIdentity.tabId === tab.tabId);

      if (existing) {
        existing.isOpen = true;
        existing.isActive = isCurrentActive;
        existing.tabId = tab.tabId;
        existing.splitScreenId = tab.splitScreenId;
        if (isCurrentActive) {
          existing.identity = activeIdentity;
        }
      } else {
        const docIdentity = extractDocumentIdentity({
          uuid: tab.documentUuid,
          name: tab.title,
          documentType: tab.documentType,
          tabId: tab.tabId,
          parentProjectUuid: activeIdentity.projectId,
          projectName: activeIdentity.projectName
        });
        docMap.set(tab.documentUuid, {
          documentId: tab.documentUuid,
          documentName: tab.title ?? docIdentity.documentName,
          documentType: inferDocumentType({ documentType: tab.documentType }) as string,
          projectId: activeIdentity.projectId,
          projectName: activeIdentity.projectName,
          isOpen: true,
          isActive: isCurrentActive,
          tabId: tab.tabId,
          splitScreenId: tab.splitScreenId,
          identity: isCurrentActive ? activeIdentity : docIdentity
        });
      }
    }

    // 3. Ensure active document is present if not already added
    if (activeIdentity.documentId && !docMap.has(activeIdentity.documentId)) {
      docMap.set(activeIdentity.documentId, {
        documentId: activeIdentity.documentId,
        documentName: activeIdentity.documentName,
        documentType: activeIdentity.documentType,
        projectId: activeIdentity.projectId,
        projectName: activeIdentity.projectName,
        isOpen: true,
        isActive: true,
        tabId: activeIdentity.tabId,
        identity: activeIdentity
      });
    }

    const documents = Array.from(docMap.values());

    return {
      activeDocument: activeIdentity,
      project: isRecord(projectInfo)
        ? {
            uuid: projectInfo.uuid,
            name: projectInfo.name
          }
        : undefined,
      total: documents.length,
      openCount: documents.filter((d) => d.isOpen).length,
      documents: sanitize(documents),
      capabilities: {
        canOpenDocument: Boolean(eda.dmt_EditorControl?.openDocument),
        canActivateDocument: Boolean(eda.dmt_EditorControl?.activateDocument),
        canRenderView: Boolean(eda.dmt_EditorControl?.getCurrentRenderedAreaImage)
      }
    };
  }

  async function openDocument(params: Record<string, any>): Promise<Record<string, unknown>> {
    extensionMutations.assertIdle();
    const eda = api();
    const requestedId = String(params.documentId ?? params.target?.documentId ?? params.uuid ?? "");
    const targetDocId = await toSheetId(eda, requestedId);
    const targetTabId = String(params.tabId ?? params.target?.tabId ?? "");
    const splitScreenId = params.splitScreenId ? String(params.splitScreenId) : undefined;
    const activate = params.activate !== false;

    if (!targetDocId && !targetTabId) {
      throw apiError("invalid_params", "Either documentId or tabId must be provided to open a document.");
    }

    const previousDocInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const previousTarget = extractDocumentIdentity(previousDocInfo);

    // Look for existing tab
    const splitScreenTree = await optionalCall(() => eda.dmt_EditorControl?.getSplitScreenTree?.());
    const openTabs = collectTabsFromTree(splitScreenTree);
    const existingTab = openTabs.find(
      (t) => (targetTabId && t.tabId === targetTabId) || (targetDocId && t.documentUuid === targetDocId)
    );

    let methodUsed: string;

    if (existingTab && activate && eda.dmt_EditorControl?.activateDocument) {
      methodUsed = "activateDocument";
      await eda.dmt_EditorControl.activateDocument(existingTab.tabId);
    } else if (eda.dmt_EditorControl?.openDocument) {
      methodUsed = "openDocument";
      const docUuidToOpen = targetDocId || existingTab?.documentUuid;
      if (!docUuidToOpen) {
        throw apiError("document_not_found", `Could not resolve document UUID for tabId ${targetTabId}.`);
      }
      await eda.dmt_EditorControl.openDocument(docUuidToOpen, splitScreenId);
    } else if (existingTab && eda.dmt_EditorControl?.activateDocument) {
      methodUsed = "activateDocument";
      await eda.dmt_EditorControl.activateDocument(existingTab.tabId);
    } else {
      throw apiError(
        "capability_unavailable",
        "Document opening or tab switching (dmt_EditorControl.openDocument / activateDocument) is not available in the connected EasyEDA Pro version."
      );
    }

    // Readback verification
    const currentDocInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const currentTarget = extractDocumentIdentity(currentDocInfo);

    const focusChanged =
      previousTarget.documentId !== currentTarget.documentId ||
      (Boolean(previousTarget.tabId) && Boolean(currentTarget.tabId) && previousTarget.tabId !== currentTarget.tabId);

    const readbackConfirmed = Boolean(
      currentTarget.documentId && (!targetDocId || currentTarget.documentId === targetDocId)
    );

    return {
      opened: readbackConfirmed || (!targetDocId && currentTarget.tabId === targetTabId),
      methodUsed,
      documentId: targetDocId || currentTarget.documentId,
      tabId: currentTarget.tabId ?? existingTab?.tabId,
      previousTarget,
      currentTarget,
      focusChanged,
      readbackConfirmed,
      viewport: {
        note: "Opening or activating a document alters editor input focus and displays the document canvas viewport."
      }
    };
  }

  async function renderDocumentView(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const currentDocInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const currentTarget = extractDocumentIdentity(currentDocInfo);

    // Validate target if caller specified target expectation
    if (params.target) {
      assertDocumentTargetMatch(params.target, currentTarget);
    }

    if (!eda.dmt_EditorControl?.getCurrentRenderedAreaImage) {
      throw apiError(
        "capability_unavailable",
        "Canvas viewport rendering (dmt_EditorControl.getCurrentRenderedAreaImage) is not supported by the connected EasyEDA Pro version."
      );
    }

    const targetTabId = params.tabId ?? currentTarget.tabId;
    const capture = (): Promise<unknown> => eda.dmt_EditorControl.getCurrentRenderedAreaImage(targetTabId);
    const onlyLayers: number[] | undefined = params.layers?.length ? params.layers.map(Number) : undefined;
    if (onlyLayers && targetTabId !== currentTarget.tabId) {
      throw apiError("invalid_params", "Layers can only be chosen for the active tab. Open that PCB first.");
    }
    const { result: rawImageBlob, layersRestored } = onlyLayers
      ? await withOnlyLayers(eda, onlyLayers, capture)
      : { result: await capture(), layersRestored: true };

    if (!rawImageBlob) {
      throw apiError("capture_empty", "getCurrentRenderedAreaImage returned no image data.");
    }

    // A full-size PNG of a poured board is several MB, more than some MCP clients accept.
    const compact = await downscaleCapture(rawImageBlob, 1800, 0.85);
    const { base64 } = await convertBlobToDataUrl(compact.blob);

    return {
      target: currentTarget,
      tabId: targetTabId,
      mimeType: compact.mimeType,
      base64,
      imageSize: compact.size,
      ...(onlyLayers ? { layers: onlyLayers } : {}),
      ...(layersRestored
        ? {}
        : { warning: "The layers that were visible before could not all be shown again. Check the layer panel." }),
      viewport: {
        type: "visible_canvas_area",
        limits: [
          "Captures only the currently rendered area of the active canvas viewport, not off-screen primitives.",
          "Resolution and scale correspond directly to the current zoom and viewport dimensions in EasyEDA Pro.",
          "Requires the editor canvas engine to have completed paint execution."
        ]
      }
    };
  }

  async function closeDocument(params: Record<string, any>): Promise<Record<string, unknown>> {
    extensionMutations.assertIdle();
    if (params.discardUnsavedChanges !== true) {
      throw apiError(
        "confirmation_required",
        "Closing a document discards its unsaved changes. Save first, then pass discardUnsavedChanges=true."
      );
    }
    const eda = api();
    const currentDocInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const currentTarget = extractDocumentIdentity(currentDocInfo);

    let tabId = String(params.tabId ?? "").trim();
    const documentId = String(params.documentId ?? "").trim();

    if (!tabId && documentId) {
      const splitScreenTree = await optionalCall(() => eda.dmt_EditorControl?.getSplitScreenTree?.());
      const openTabs = collectTabsFromTree(splitScreenTree);
      const matched = openTabs.find((t) => t.documentUuid === documentId);
      if (matched?.tabId) {
        tabId = matched.tabId;
      }
    }

    if (!tabId && !documentId) {
      tabId = currentTarget.tabId ?? "";
    }

    if (!tabId) {
      throw apiError(
        "invalid_params",
        "Provide tabId or an open documentId (or have an active tab open) to close a document tab."
      );
    }

    if (!eda.dmt_EditorControl?.closeDocument) {
      throw apiError(
        "capability_unavailable",
        "Document closing (dmt_EditorControl.closeDocument) is not available in the connected EasyEDA Pro version."
      );
    }

    const closed = await eda.dmt_EditorControl.closeDocument(tabId);
    const afterDocInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const afterTarget = extractDocumentIdentity(afterDocInfo);

    return {
      closed: closed !== false,
      tabId,
      previousTarget: currentTarget,
      currentTarget: afterTarget
    };
  }

  return {
    listDocuments,
    openDocument,
    closeDocument,
    renderDocumentView
  };
}
