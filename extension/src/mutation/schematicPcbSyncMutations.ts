import {
  apiError,
  extractFootprintName,
  inferDocumentType,
  isRecord,
  numeric,
  optionalCall,
  stringOrUndefined,
  toArray
} from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity, type DocumentIdentity } from "../identity.js";
import { collectTabsFromTree, extractProjectDocuments, findUnopenedPages } from "../handlers/documentHandlers.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";
import type { MutationRecord } from "../../../src/mutation/contracts.js";
import { parseProtel2 } from "../../../src/schematic/nativeNetlist.js";
import {
  comparePinNets,
  parseEasyEdaNetlist,
  type PadNets,
  type PinMismatch,
  type SchematicNetlist
} from "../../../src/schematic/pinNets.js";

/** The most wrong pins and renamed nets listed in a report. The counts cover all of them. */
const MAX_LISTED_PINS = 100;

export type ComponentSyncStatus =
  "matched" | "schematic_only" | "pcb_only" | "footprint_mismatch" | "pin_pad_count_mismatch";

export type NetSyncStatus = "matched" | "schematic_only" | "pcb_only";

export type SyncOverallStatus =
  "in_sync" | "names_in_sync" | "components_in_sync" | "drift_detected" | "diverged" | "no_pcb" | "no_schematic";

export interface ComponentSyncItem {
  designator: string;
  status: ComponentSyncStatus;
  schematic?: {
    primitiveId?: string;
    value?: string;
    footprint?: string;
    pinCount?: number;
    sheet?: string;
  };
  pcb?: {
    primitiveId?: string;
    footprint?: string;
    padCount?: number;
    layer?: string | number;
    x?: number;
    y?: number;
  };
  discrepancies: string[];
}

export interface NetSyncItem {
  name: string;
  status: NetSyncStatus;
  inSchematic: boolean;
  inPcb: boolean;
  schematicPinCount?: number;
  pcbPadCount?: number;
  discrepancies: string[];
}

export interface SchematicPcbComparisonReport {
  schematicTarget?: DocumentIdentity;
  pcbTarget?: DocumentIdentity;
  syncStatus: SyncOverallStatus;
  syncScore: number;
  summary: {
    schematicComponentCount: number;
    pcbComponentCount: number;
    matchedComponentCount: number;
    unplacedComponentCount: number;
    untrackedComponentCount: number;
    mismatchedComponentCount: number;
    schematicNetCount: number;
    pcbNetCount: number;
    matchedNetCount: number;
    unroutedSchematicNetCount: number;
    extraPcbNetCount: number;
    mismatchedPinCount: number;
    totalDiscrepancies: number;
  };
  components: ComponentSyncItem[];
  nets: NetSyncItem[];
  /** The net of every pin on both sides. `compared` is false when one of them could not be read. */
  pins:
    | { compared: false; reason: string }
    | {
        compared: true;
        comparedPinCount: number;
        mismatches: PinMismatch[];
        renamedNets: Array<{ schematicNet: string; pcbNet: string }>;
      };
  warnings?: string[];
  recommendations: string[];
}

function readSdkProp(obj: unknown, getters: string[], fields: string[]): unknown {
  if (!isRecord(obj)) return undefined;
  for (const getter of getters) {
    const fn = obj[getter];
    if (typeof fn === "function") {
      try {
        const value = fn.call(obj);
        if (value !== undefined && value !== null) return value;
      } catch {
        // fallback to direct properties
      }
    }
  }
  for (const field of fields) {
    if (obj[field] !== undefined && obj[field] !== null) return obj[field];
  }
  return undefined;
}

function isNonComponentSchematicSymbol(item: Record<string, unknown>): boolean {
  const rawType = stringOrUndefined(readSdkProp(item, ["getState_ComponentType"], ["componentType"]));
  if (!rawType) return false;
  const normalized = rawType.toLowerCase().trim();
  return normalized !== "part" && normalized !== "component";
}

async function readSchematicNetlistText(eda: EasyEdaApi): Promise<string | undefined> {
  if (eda.sch_ManufactureData?.getNetlistFile) {
    const file = await optionalCall(() => eda.sch_ManufactureData.getNetlistFile("mcp-compare", "Protel2"));
    if (file && typeof (file as any).text === "function") {
      const text = await optionalCall(() => (file as any).text());
      if (typeof text === "string" && text.trim()) return text;
    } else if (typeof file === "string" && file.trim()) {
      return file;
    }
  }
  if (eda.sch_Netlist?.getNetlist) {
    const raw = await optionalCall(() => eda.sch_Netlist.getNetlist("Protel2"));
    if (typeof raw === "string" && raw.trim()) return raw;
    if (raw && typeof (raw as any).text === "function") {
      const text = await optionalCall(() => (raw as any).text());
      if (typeof text === "string" && text.trim()) return text;
    }
  }
  return undefined;
}

export function normalizeFootprintName(name?: string): string {
  if (!name) return "";
  return name
    .toLowerCase()
    .replace(/^([rcldq]|res|cap|ind|diode)[_-]/i, "")
    .replace(/[^a-z0-9]/g, "");
}

export function areFootprintsCompatible(schFp?: string, pcbFp?: string): boolean {
  if (!schFp || !pcbFp) return true; // Cannot determine mismatch if one is omitted
  const normSch = normalizeFootprintName(schFp);
  const normPcb = normalizeFootprintName(pcbFp);
  if (normSch === normPcb) return true;
  if (normSch.includes(normPcb) || normPcb.includes(normSch)) return true;
  return false;
}

interface SchematicSideSnapshot {
  schCompMap: Map<
    string,
    {
      primitiveId: string;
      designator: string;
      value?: string;
      footprint?: string;
      pinCount?: number;
      sheet?: string;
    }
  >;
  netNames: Set<string>;
  /** The netlist of all sheets, when the editor gives it. It does so only with a schematic tab in front. */
  netlist?: SchematicNetlist;
  /** False when only net flags and ports could be read, as happens while the PCB tab is active. */
  netsComplete: boolean;
}

interface PcbSideSnapshot {
  pcbCompMap: Map<
    string,
    {
      primitiveId: string;
      designator: string;
      footprint?: string;
      padCount?: number;
      layer?: string | number;
      x?: number;
      y?: number;
    }
  >;
  netNames: Set<string>;
  padNets: PadNets;
  rawComponentCount: number;
}

/** Right after a tab change the netlist can still be empty, so `attempts` lets the reader wait for it. */
async function readSchematicNetlist(eda: EasyEdaApi, attempts: number): Promise<SchematicNetlist | undefined> {
  if (typeof eda.sch_Netlist?.getNetlist !== "function") return undefined;
  for (let attempt = 1; ; attempt++) {
    const netlist = parseEasyEdaNetlist(await optionalCall(() => eda.sch_Netlist.getNetlist()));
    if (netlist || attempt >= attempts) return netlist;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

/** The net of each pad of a part. Several pads can share one number. */
async function readPadNets(
  eda: EasyEdaApi,
  primitiveId: string,
  inlinePads: unknown
): Promise<Map<string, Set<string>>> {
  const hasNumbers = (pads: unknown[]): boolean =>
    pads.some((pad) => readSdkProp(pad, ["getState_PadNumber"], ["padNumber"]) !== undefined);
  let pads = Array.isArray(inlinePads) ? inlinePads : [];
  if (!hasNumbers(pads) && primitiveId && eda.pcb_PrimitiveComponent?.getAllPinsByPrimitiveId) {
    pads = toArray(await optionalCall(() => eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId)));
  }
  const nets = new Map<string, Set<string>>();
  for (const pad of hasNumbers(pads) ? pads : []) {
    const number = String(readSdkProp(pad, ["getState_PadNumber"], ["padNumber"]) ?? "").trim();
    const net = String(readSdkProp(pad, ["getState_Net"], ["net"]) ?? "").trim();
    nets.set(number, (nets.get(number) ?? new Set()).add(net));
  }
  return nets;
}

async function collectSchematicSide(eda: EasyEdaApi, netlistAttempts = 1): Promise<SchematicSideSnapshot> {
  const netlist = await readSchematicNetlist(eda, netlistAttempts);
  let rawSchComponents: unknown[] = [];
  if (eda.sch_PrimitiveComponent?.getAll) {
    rawSchComponents = toArray(await optionalCall(() => eda.sch_PrimitiveComponent.getAll(undefined, true)));
  }

  let rawSchNets: unknown[] = [];
  if (eda.sch_Net?.getAllNetsName) {
    rawSchNets = toArray(await optionalCall(() => eda.sch_Net.getAllNetsName()));
    if (rawSchNets.length === 0) {
      rawSchNets = toArray(await optionalCall(() => eda.sch_Net.getAllNetsName(undefined, true)));
    }
  }
  if (rawSchNets.length === 0 && eda.sch_Net?.getAllNetName) {
    rawSchNets = toArray(await optionalCall(() => eda.sch_Net.getAllNetName()));
  }
  if (rawSchNets.length === 0 && eda.sch_Net?.getAllNets) {
    rawSchNets = toArray(await optionalCall(() => eda.sch_Net.getAllNets()));
  }

  const netlistNets = new Set<string>();
  const netlistPinsByDesignator = new Map<string, Set<string>>();
  const netlistText = rawSchNets.length === 0 && !netlist ? await readSchematicNetlistText(eda) : undefined;
  if (netlistText) {
    try {
      const parsedNetlist = parseProtel2(netlistText);
      for (const [netName, members] of parsedNetlist) {
        if (netName.trim()) netlistNets.add(netName.trim());
        for (const member of members) {
          const dashIdx = member.lastIndexOf("-");
          if (dashIdx > 0) {
            const ref = member.slice(0, dashIdx).trim().toUpperCase();
            const pin = member.slice(dashIdx + 1).trim();
            if (ref && pin) {
              if (!netlistPinsByDesignator.has(ref)) netlistPinsByDesignator.set(ref, new Set());
              netlistPinsByDesignator.get(ref)!.add(pin);
            }
          }
        }
      }
    } catch {
      // Ignore malformed/unsupported netlist format and continue with direct APIs
    }
  }

  const schCompMap: SchematicSideSnapshot["schCompMap"] = new Map();
  const pinDerivedSchNets = new Set<string>();
  let pinNetCount = 0;

  for (const item of rawSchComponents) {
    if (!isRecord(item)) continue;
    if (isNonComponentSchematicSymbol(item)) {
      const symbolNet = stringOrUndefined(
        readSdkProp(item, ["getState_Net", "getState_Name", "getState_Designator"], ["net", "name", "designator"])
      );
      const rawType = String(readSdkProp(item, ["getState_ComponentType"], ["componentType"]) ?? "").toLowerCase();
      if (symbolNet && (rawType === "netflag" || rawType === "netport" || rawType === "net_port")) {
        pinDerivedSchNets.add(symbolNet);
      }
      continue;
    }
    const primitiveId = String(readSdkProp(item, ["getState_PrimitiveId"], ["primitiveId", "id", "uuid"]) ?? "").trim();
    const designator = String(
      readSdkProp(item, ["getState_Designator", "getState_Name"], ["designator", "name", "displayName"]) ?? ""
    ).trim();
    if (!designator) continue;

    let pinsList: unknown[] = [];
    const inlinePins = readSdkProp(item, ["getState_Pins"], ["pins"]);
    if (Array.isArray(inlinePins) && inlinePins.length > 0) {
      pinsList = inlinePins;
    } else if (eda.sch_PrimitiveComponent?.getAllPinsByPrimitiveId && primitiveId) {
      pinsList = toArray(await optionalCall(() => eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId)));
    }

    for (const pin of pinsList) {
      const pinNet = stringOrUndefined(readSdkProp(pin, ["getState_Net", "getState_NetName"], ["net", "netName"]));
      if (pinNet) {
        pinDerivedSchNets.add(pinNet);
        pinNetCount++;
      }
    }

    const netlistPinCount = netlistPinsByDesignator.get(designator.toUpperCase())?.size;
    const pinCount =
      pinsList.length > 0 ? pinsList.length : netlistPinCount && netlistPinCount > 0 ? netlistPinCount : undefined;

    schCompMap.set(designator.toUpperCase(), {
      primitiveId,
      designator,
      value: stringOrUndefined(readSdkProp(item, ["getState_Value"], ["value", "comment"])),
      footprint: extractFootprintName(readSdkProp(item, ["getState_Footprint"], ["footprint", "package"])),
      pinCount,
      sheet: stringOrUndefined(readSdkProp(item, ["getState_Sheet"], ["sheet", "pageId"]))
    });
  }

  // The part list only covers open sheets. The netlist adds the parts of the others.
  for (const [key, component] of netlist?.components ?? []) {
    for (const { net } of component.pins.values()) if (net) netlistNets.add(net);
    if (!schCompMap.has(key)) {
      schCompMap.set(key, {
        primitiveId: "",
        designator: component.designator,
        footprint: component.footprint,
        pinCount: component.pins.size || undefined
      });
    } else if (component.pins.size > 0) {
      // Pins of a symbol that share a number are one pin, as pads are on the PCB.
      schCompMap.get(key)!.pinCount = component.pins.size;
    }
  }

  const netNames = new Set(
    [...rawSchNets.map((n) => String(n).trim()), ...netlistNets, ...pinDerivedSchNets].filter(Boolean)
  );
  const netsComplete = Boolean(netlist) || rawSchNets.length > 0 || netlistNets.size > 0 || pinNetCount > 0;
  return { schCompMap, netNames, netsComplete, ...(netlist ? { netlist } : {}) };
}

async function collectPcbSide(eda: EasyEdaApi): Promise<PcbSideSnapshot> {
  let rawPcbComponents: unknown[] = [];
  if (eda.pcb_PrimitiveComponent?.getAll) {
    rawPcbComponents = toArray(await optionalCall(() => eda.pcb_PrimitiveComponent.getAll()));
  }

  let rawPcbNets: unknown[] = [];
  if (eda.pcb_Net?.getAllNetsName) {
    rawPcbNets = toArray(await optionalCall(() => eda.pcb_Net.getAllNetsName()));
  } else if (eda.pcb_Net?.getAllNetName) {
    rawPcbNets = toArray(await optionalCall(() => eda.pcb_Net.getAllNetName()));
  }

  const pcbPadCountByCompId = new Map<string, number>();
  const pcbPadCountByDesignator = new Map<string, number>();
  if (eda.pcb_PrimitivePad?.getAll) {
    const rawPads = toArray(await optionalCall(() => eda.pcb_PrimitivePad.getAll()));
    for (const pad of rawPads) {
      if (!isRecord(pad)) continue;
      const parentId = stringOrUndefined(
        readSdkProp(pad, ["getState_ParentComponentPrimitiveId"], ["parentComponentPrimitiveId", "componentId"])
      );
      if (parentId) {
        pcbPadCountByCompId.set(parentId, (pcbPadCountByCompId.get(parentId) ?? 0) + 1);
      }
      const parentDes = stringOrUndefined(
        readSdkProp(pad, ["getState_ComponentDesignator"], ["componentDesignator", "designator"])
      );
      if (parentDes) {
        const key = parentDes.toUpperCase();
        pcbPadCountByDesignator.set(key, (pcbPadCountByDesignator.get(key) ?? 0) + 1);
      }
    }
  }

  const pcbCompMap: PcbSideSnapshot["pcbCompMap"] = new Map();
  const padNets: PadNets = new Map();
  for (const item of rawPcbComponents) {
    if (!isRecord(item)) continue;
    const primitiveId = String(readSdkProp(item, ["getState_PrimitiveId"], ["primitiveId", "id", "uuid"]) ?? "").trim();
    const designator = String(
      readSdkProp(item, ["getState_Designator", "getState_Name"], ["designator", "name", "displayName"]) ?? ""
    ).trim();
    if (!designator) continue;

    let padCount: number | undefined;
    const inlinePads = readSdkProp(item, ["getState_Pads", "getState_Pins"], ["pads", "pins"]);
    if (Array.isArray(inlinePads) && inlinePads.length > 0) {
      padCount = inlinePads.length;
    } else if (primitiveId && pcbPadCountByCompId.has(primitiveId)) {
      padCount = pcbPadCountByCompId.get(primitiveId);
    } else if (pcbPadCountByDesignator.has(designator.toUpperCase())) {
      padCount = pcbPadCountByDesignator.get(designator.toUpperCase());
    }

    const nets = await readPadNets(eda, primitiveId, inlinePads);
    padNets.set(designator.toUpperCase(), nets);
    // Several pads can be one pin, such as the thermal pads of a module.
    padCount = [...nets.keys()].filter(Boolean).length || padCount;

    const rawLayer = readSdkProp(item, ["getState_Layer"], ["layer", "layerId"]);
    pcbCompMap.set(designator.toUpperCase(), {
      primitiveId,
      designator,
      footprint: extractFootprintName(readSdkProp(item, ["getState_Footprint"], ["footprint", "package"])),
      padCount,
      layer: rawLayer !== undefined ? (rawLayer as string | number) : undefined,
      x: numeric(readSdkProp(item, ["getState_X"], ["x", "centerX"])),
      y: numeric(readSdkProp(item, ["getState_Y"], ["y", "centerY"]))
    });
  }

  const netNames = new Set(rawPcbNets.map((n) => String(n).trim()).filter(Boolean));
  return { pcbCompMap, netNames, padNets, rawComponentCount: rawPcbComponents.length };
}

/** The documents of the same board as the active one. A project can hold several boards. */
async function linkedDocumentIds(eda: EasyEdaApi, wantedType: "schematic" | "pcb"): Promise<string[]> {
  const board = await optionalCall(() => eda.dmt_Board?.getCurrentBoardInfo?.());
  if (!isRecord(board)) return [];
  const documents = wantedType === "pcb" ? [board.pcb] : isRecord(board.schematic) ? toArray(board.schematic.page) : [];
  return documents
    .map((document) => (isRecord(document) ? stringOrUndefined(document.uuid) : undefined))
    .filter((uuid): uuid is string => uuid !== undefined);
}

async function findCounterpartDoc(
  eda: EasyEdaApi,
  wantedType: "schematic" | "pcb",
  preferredId?: string
): Promise<{ documentId: string; tabId?: string } | undefined> {
  const candidates: Array<{ documentId: string; tabId?: string; type: string }> = [];

  const tree = await optionalCall(() => eda.dmt_EditorControl?.getSplitScreenTree?.());
  for (const tab of collectTabsFromTree(tree)) {
    if (!tab.documentUuid) continue;
    candidates.push({
      documentId: tab.documentUuid,
      tabId: tab.tabId || undefined,
      type: inferDocumentType({ documentType: tab.documentType, name: tab.title }) as string
    });
  }

  const projectInfo = await optionalCall(() => eda.dmt_Project?.getCurrentProjectInfo?.());
  if (isRecord(projectInfo)) {
    for (const doc of extractProjectDocuments(projectInfo.data)) {
      const documentId = stringOrUndefined(doc.uuid ?? doc.documentUuid ?? doc.id);
      if (documentId) {
        candidates.push({ documentId, type: inferDocumentType(doc) as string });
      }
    }
  }

  if (wantedType === "schematic") {
    const schematics = toArray(await optionalCall(() => eda.dmt_Schematic?.getAllSchematicsInfo?.()));
    for (const sch of schematics) {
      if (!isRecord(sch)) continue;
      // The editor calls the list `page`. Only a page opens as a tab, not the schematic that holds it.
      const pages = toArray(sch.page ?? sch.pages);
      for (const page of pages) {
        if (isRecord(page)) {
          const pageUuid = stringOrUndefined(page.uuid ?? page.documentUuid ?? page.id);
          if (pageUuid) candidates.push({ documentId: pageUuid, type: "schematic" });
        }
      }
      const schUuid = stringOrUndefined(sch.uuid ?? sch.documentUuid ?? sch.id);
      if (schUuid && pages.length === 0) candidates.push({ documentId: schUuid, type: "schematic" });
    }
  } else {
    const pcbs = toArray(
      await optionalCall(() => eda.dmt_Pcb?.getAllPcbsInfo?.() ?? (eda.dmt_Pcb as any)?.getAllPcbInfo?.())
    );
    for (const pcb of pcbs) {
      if (!isRecord(pcb)) continue;
      const pcbUuid = stringOrUndefined(pcb.uuid ?? pcb.documentUuid ?? pcb.id);
      if (pcbUuid) candidates.push({ documentId: pcbUuid, type: "pcb" });
    }
  }

  const linked = new Set(preferredId ? [] : await linkedDocumentIds(eda, wantedType));
  for (const documentId of linked) candidates.push({ documentId, type: wantedType });
  const matching = candidates.filter((c) => c.type === wantedType);
  const sameBoard = matching.filter((c) => linked.has(c.documentId));
  const chosen =
    (preferredId ? matching.find((c) => c.documentId === preferredId) : undefined) ??
    sameBoard.find((c) => c.tabId) ??
    sameBoard[0] ??
    matching.find((c) => c.tabId) ??
    matching[0];
  if (!chosen) return undefined;
  const openMatch = matching.find((c) => c.documentId === chosen.documentId && c.tabId);
  return { documentId: chosen.documentId, tabId: openMatch?.tabId ?? chosen.tabId };
}

async function focusCounterpart(eda: EasyEdaApi, doc: { documentId: string; tabId?: string }): Promise<boolean> {
  const control = eda.dmt_EditorControl;
  if (!control) return false;
  if (doc.tabId && typeof control.activateDocument === "function") {
    const ok = await optionalCall(async () => {
      await control.activateDocument(doc.tabId);
      return true;
    });
    if (ok) return true;
  }
  if (typeof control.openDocument === "function") {
    const ok = await optionalCall(async () => {
      await control.openDocument(doc.documentId);
      return true;
    });
    if (ok) return true;
  }
  return false;
}

async function waitForDocType(
  eda: EasyEdaApi,
  wantedType: "schematic" | "pcb",
  timeoutMs = 2500
): Promise<DocumentIdentity | undefined> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const info = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const identity = extractDocumentIdentity(info, undefined, "native_api");
    if (identity.documentType === wantedType) return identity;
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  return undefined;
}

async function collectFromCounterpartTab<T>(
  eda: EasyEdaApi,
  original: DocumentIdentity,
  wantedType: "schematic" | "pcb",
  params: Record<string, any>,
  collect: () => Promise<T>
): Promise<{ result?: T; identity?: DocumentIdentity; warning?: string }> {
  const preferredId =
    wantedType === "schematic"
      ? stringOrUndefined(params.schematicTarget?.documentId)
      : stringOrUndefined(params.pcbTarget?.documentId);
  const counterpart = await findCounterpartDoc(eda, wantedType, preferredId);
  if (!counterpart) {
    return {};
  }
  const focused = await focusCounterpart(eda, counterpart);
  if (!focused) {
    return {};
  }

  try {
    const identity = await waitForDocType(eda, wantedType);
    if (!identity) {
      return {
        warning: `Timed out waiting for the ${wantedType} document (${counterpart.documentId}) to activate during cross-document comparison.`
      };
    }
    if (wantedType === "schematic" && params.schematicTarget) {
      assertDocumentTargetMatch(params.schematicTarget, identity);
    }
    if (wantedType === "pcb" && params.pcbTarget) {
      assertDocumentTargetMatch(params.pcbTarget, identity);
    }
    const result = await collect();
    return {
      result,
      identity,
      warning: `Temporarily focused the ${wantedType} document (${counterpart.documentId}) to read document-scoped EasyEDA Pro data and restored the original tab afterwards.`
    };
  } finally {
    if (original.documentId) {
      const restored = await focusCounterpart(eda, { documentId: original.documentId, tabId: original.tabId });
      if (restored && (original.documentType === "schematic" || original.documentType === "pcb")) {
        await waitForDocType(eda, original.documentType, 2000);
      }
    }
  }
}

export async function compareSchematicPcb(
  api: () => EasyEdaApi,
  params: Record<string, any> = {}
): Promise<SchematicPcbComparisonReport> {
  const eda = api();

  // 1. Identify active document and project documents
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const activeIdentity = extractDocumentIdentity(documentInfo, undefined, "native_api");

  let schematicTarget: DocumentIdentity | undefined;
  let pcbTarget: DocumentIdentity | undefined;

  if (activeIdentity.documentType === "schematic") {
    schematicTarget = activeIdentity;
  } else if (activeIdentity.documentType === "pcb") {
    pcbTarget = activeIdentity;
  }

  // Check expected target guards if supplied
  if (params.schematicTarget && schematicTarget) {
    assertDocumentTargetMatch(params.schematicTarget, schematicTarget);
  }
  if (params.pcbTarget && pcbTarget) {
    assertDocumentTargetMatch(params.pcbTarget, pcbTarget);
  }

  const warnings: string[] = [];
  const allowDocumentSwitch = params.allowDocumentSwitch !== false;

  // 2 & 3. Fetch Schematic and PCB Data, automatically reading the counterpart tab when
  // EasyEDA Pro's document-scoped APIs return empty for the unfocused document.
  let schSide: SchematicSideSnapshot;
  let pcbSide: PcbSideSnapshot;

  if (activeIdentity.documentType === "pcb") {
    pcbSide = await collectPcbSide(eda);
    schSide = await collectSchematicSide(eda);
    // Components can be read from the PCB tab, but nets often need the schematic tab in front.
    const netlistMissing = !schSide.netlist && typeof eda.sch_Netlist?.getNetlist === "function";
    const netsMissing = (!schSide.netsComplete || netlistMissing) && pcbSide.netNames.size > 0;
    if (allowDocumentSwitch && (netsMissing || (schSide.schCompMap.size === 0 && schSide.netNames.size === 0))) {
      const switched = await collectFromCounterpartTab(eda, activeIdentity, "schematic", params, () =>
        collectSchematicSide(eda, 10)
      );
      if (switched.result) {
        schSide = {
          ...switched.result,
          schCompMap: new Map([...switched.result.schCompMap, ...schSide.schCompMap])
        };
        schematicTarget = switched.identity;
      }
      if (switched.warning) warnings.push(switched.warning);
    }
  } else {
    schSide = await collectSchematicSide(eda);
    pcbSide = await collectPcbSide(eda);
    const padsMissing =
      Boolean(schSide.netlist) &&
      pcbSide.pcbCompMap.size > 0 &&
      [...pcbSide.padNets.values()].every((pads) => pads.size === 0);
    if (
      allowDocumentSwitch &&
      activeIdentity.documentType === "schematic" &&
      (padsMissing || (pcbSide.pcbCompMap.size === 0 && pcbSide.netNames.size === 0))
    ) {
      const switched = await collectFromCounterpartTab(eda, activeIdentity, "pcb", params, () => collectPcbSide(eda));
      if (switched.result) {
        pcbSide = switched.result;
        pcbTarget = switched.identity;
      }
      if (switched.warning) warnings.push(switched.warning);
    }
  }

  const unopened = schSide.netlist ? [] : await findUnopenedPages(eda);
  if (unopened.length > 0) {
    warnings.push(
      `EasyEDA Pro only reads sheets that are open. Not compared: ${unopened.join(", ")}. Their components may show ` +
        "as pcb_only although they are in the schematic. Open these sheets and compare again before deleting anything."
    );
  }

  const { schCompMap } = schSide;
  const { pcbCompMap } = pcbSide;

  // If no PCB components and no PCB nets, and active doc is schematic, check if PCB document exists
  const pcbFound =
    pcbSide.rawComponentCount > 0 || pcbSide.netNames.size > 0 || (pcbTarget && pcbTarget.documentType === "pcb");

  // 4. Compare Components
  const allDesignatorKeys = Array.from(new Set([...schCompMap.keys(), ...pcbCompMap.keys()])).sort();
  const componentResults: ComponentSyncItem[] = [];

  let matchedCompCount = 0;
  let unplacedCompCount = 0;
  let untrackedCompCount = 0;
  let mismatchedCompCount = 0;

  for (const key of allDesignatorKeys) {
    const sch = schCompMap.get(key);
    const pcb = pcbCompMap.get(key);
    const designator = sch?.designator ?? pcb?.designator ?? key;
    const discrepancies: string[] = [];

    if (sch && !pcb) {
      // A part that the schematic keeps off the board is not missing from it.
      if (schSide.netlist?.components.get(key)?.onBoard === false) continue;
      discrepancies.push(`Component '${designator}' exists in schematic but is not placed on the PCB.`);
      componentResults.push({
        designator,
        status: "schematic_only",
        schematic: sch,
        discrepancies
      });
      unplacedCompCount++;
      continue;
    }

    if (!sch && pcb) {
      discrepancies.push(`Component '${designator}' exists on PCB but has no definition in the schematic.`);
      componentResults.push({
        designator,
        status: "pcb_only",
        pcb,
        discrepancies
      });
      untrackedCompCount++;
      continue;
    }

    if (sch && pcb) {
      let isMismatch = false;

      // Check footprint compatibility
      if (sch.footprint && pcb.footprint && !areFootprintsCompatible(sch.footprint, pcb.footprint)) {
        discrepancies.push(
          `Footprint mismatch: schematic specifies '${sch.footprint}' but PCB has '${pcb.footprint}'.`
        );
        isMismatch = true;
      }

      // Check pin count vs pad count (only when both counts are positive / resolved)
      if (
        sch.pinCount !== undefined &&
        sch.pinCount > 0 &&
        pcb.padCount !== undefined &&
        pcb.padCount > 0 &&
        sch.pinCount !== pcb.padCount
      ) {
        discrepancies.push(
          `Pin/Pad count mismatch: schematic symbol has ${sch.pinCount} pins but PCB footprint has ${pcb.padCount} pads.`
        );
        isMismatch = true;
      }

      if (isMismatch) {
        mismatchedCompCount++;
        componentResults.push({
          designator,
          status:
            sch.footprint && pcb.footprint && !areFootprintsCompatible(sch.footprint, pcb.footprint)
              ? "footprint_mismatch"
              : "pin_pad_count_mismatch",
          schematic: sch,
          pcb,
          discrepancies
        });
      } else {
        matchedCompCount++;
        componentResults.push({
          designator,
          status: "matched",
          schematic: sch,
          pcb,
          discrepancies: []
        });
      }
    }
  }

  // 5. Compare Nets
  const schNetNames = schSide.netNames;
  const pcbNetNames = pcbSide.netNames;
  const schematicNetsUnavailableOnPcbTab =
    activeIdentity.documentType === "pcb" && !schSide.netsComplete && pcbNetNames.size > 0;

  if (schematicNetsUnavailableOnPcbTab) {
    warnings.push(
      "Schematic net names could not be queried while the PCB tab is active (sch_Net.getAllNetsName and native Protel2 netlist returned empty). Net comparison was skipped to avoid false 'pcb_only' reports; switch to a schematic tab for full netlist comparison."
    );
  }

  const schNetByUpper = new Map<string, string>();
  for (const name of schNetNames) {
    const upper = name.toUpperCase();
    if (!schNetByUpper.has(upper)) {
      schNetByUpper.set(upper, name);
    }
  }
  const pcbNetByUpper = new Map<string, string>();
  for (const name of pcbNetNames) {
    const upper = name.toUpperCase();
    if (!pcbNetByUpper.has(upper)) {
      pcbNetByUpper.set(upper, name);
    }
  }

  const allNetNames = schematicNetsUnavailableOnPcbTab
    ? []
    : Array.from(new Set([...schNetByUpper.keys(), ...pcbNetByUpper.keys()])).sort();

  const netResults: NetSyncItem[] = [];
  let matchedNetCount = 0;
  let unroutedNetCount = 0;
  let extraPcbNetCount = 0;

  for (const netUpper of allNetNames) {
    const origSchNet = schNetByUpper.get(netUpper);
    const origPcbNet = pcbNetByUpper.get(netUpper);
    const name = origSchNet ?? origPcbNet ?? netUpper;
    const inSchematic = Boolean(origSchNet);
    const inPcb = Boolean(origPcbNet);
    const discrepancies: string[] = [];

    if (inSchematic && !inPcb) {
      discrepancies.push(`Net '${name}' is declared in schematic but does not exist in PCB netlist.`);
      unroutedNetCount++;
      netResults.push({
        name,
        status: "schematic_only",
        inSchematic: true,
        inPcb: false,
        discrepancies
      });
    } else if (!inSchematic && inPcb) {
      discrepancies.push(`Net '${name}' exists on PCB but is not present in the schematic.`);
      extraPcbNetCount++;
      netResults.push({
        name,
        status: "pcb_only",
        inSchematic: false,
        inPcb: true,
        discrepancies
      });
    } else {
      matchedNetCount++;
      netResults.push({
        name,
        status: "matched",
        inSchematic: true,
        inPcb: true,
        discrepancies: []
      });
    }
  }

  // 6. Compare the net of every pin
  const padsRead = [...pcbSide.padNets.values()].some((pads) => pads.size > 0);
  const pinNets = schSide.netlist && padsRead ? comparePinNets(schSide.netlist, pcbSide.padNets) : undefined;
  const mismatchedPinCount = pinNets?.mismatches.length ?? 0;
  const duplicates = schSide.netlist?.duplicates ?? [];
  if (duplicates.length > 0) {
    warnings.push(
      `More than one schematic part uses these designators, so their pins were not compared: ${duplicates.join(", ")}.`
    );
  }
  const pins: SchematicPcbComparisonReport["pins"] = pinNets
    ? {
        compared: true,
        comparedPinCount: pinNets.comparedPins,
        mismatches: pinNets.mismatches.slice(0, MAX_LISTED_PINS),
        renamedNets: pinNets.renamedNets.slice(0, MAX_LISTED_PINS)
      }
    : {
        compared: false,
        reason: schSide.netlist
          ? "The pads of the PCB could not be read."
          : "The schematic netlist could not be read. It needs a schematic tab in front."
      };

  // 7. Calculate Synchronicity Status & Score
  const totalDiscrepancies =
    unplacedCompCount +
    untrackedCompCount +
    mismatchedCompCount +
    unroutedNetCount +
    extraPcbNetCount +
    mismatchedPinCount;

  // From the start page both sides read as empty, which must not pass for two equal sides.
  if (schCompMap.size === 0 && pcbCompMap.size === 0 && !["schematic", "pcb"].includes(activeIdentity.documentType)) {
    throw apiError(
      "no_design_document",
      "Nothing was compared: no schematic or PCB is in front. Open one of them with easyeda_open_document and compare again."
    );
  }

  let syncStatus: SyncOverallStatus;
  let syncScore: number;

  if (!pcbFound && (schCompMap.size > 0 || activeIdentity.documentType === "schematic")) {
    syncStatus = "no_pcb";
    syncScore = 0;
  } else if (
    schCompMap.size === 0 &&
    activeIdentity.documentType === "pcb" &&
    (pcbCompMap.size > 0 || !schematicTarget)
  ) {
    syncStatus = "no_schematic";
    syncScore = 0;
    warnings.push(
      "No schematic components were returned while the PCB tab is active. Switch to a schematic document tab or verify the project schematic is open."
    );
  } else if (schCompMap.size === 0 && pcbCompMap.size === 0) {
    syncStatus = "in_sync";
    syncScore = 100;
  } else {
    const comparableSchNets = schematicNetsUnavailableOnPcbTab ? 0 : schNetNames.size;
    const comparablePcbNets = schematicNetsUnavailableOnPcbTab ? 0 : pcbNetNames.size;
    const comparedEntities = schCompMap.size + pcbCompMap.size + comparableSchNets + comparablePcbNets;
    const totalEntities = comparedEntities + mismatchedPinCount;
    const matchedEntities = matchedCompCount * 2 + matchedNetCount * 2;
    syncScore =
      totalEntities > 0 ? Math.max(0, Math.min(100, Math.round((matchedEntities / totalEntities) * 100))) : 100;

    if (totalDiscrepancies === 0) {
      // Without the schematic nets only the components were compared.
      syncStatus = schematicNetsUnavailableOnPcbTab
        ? "components_in_sync"
        : pins.compared || pcbCompMap.size === 0
          ? "in_sync"
          : "names_in_sync";
    } else if (totalDiscrepancies <= 2 && mismatchedCompCount === 0 && mismatchedPinCount === 0) {
      syncStatus = "drift_detected";
    } else {
      syncStatus = "diverged";
    }
  }

  // 8. Formulate actionable recommendations
  const recommendations: string[] = [];

  if (syncStatus === "no_pcb") {
    recommendations.push(
      "No active PCB document was detected for this schematic project. Run 'easyeda_prepare_schematic_pcb_sync' with action='createPcbFromSchematic' to generate a PCB board."
    );
  } else if (syncStatus === "no_schematic") {
    recommendations.push(
      "Schematic data was not readable from the active PCB tab. Switch to a schematic tab in EasyEDA Pro and rerun 'easyeda_compare_schematic_pcb'."
    );
  } else {
    if (unplacedCompCount > 0) {
      recommendations.push(
        `Forward ${unplacedCompCount} unplaced schematic components to the PCB by running 'easyeda_prepare_schematic_pcb_sync' with action='syncToPcb'.`
      );
    }
    if (unroutedNetCount > 0) {
      recommendations.push(`Import ${unroutedNetCount} new schematic nets to PCB by performing a sync to PCB.`);
    }
    if (mismatchedCompCount > 0) {
      recommendations.push(
        `Resolve ${mismatchedCompCount} component footprint/pinout discrepancies between schematic and PCB before routing.`
      );
    }
    if (untrackedCompCount > 0) {
      recommendations.push(
        `Review ${untrackedCompCount} PCB components that have no corresponding symbol in the schematic.`
      );
    }
    if (mismatchedPinCount > 0) {
      recommendations.push(
        `Correct ${mismatchedPinCount} pins whose net on the PCB is not the one of the schematic, before you make the board. ` +
          "pins.mismatches lists them. A sync to PCB brings the nets of the schematic."
      );
    }
    if (syncStatus === "names_in_sync") {
      recommendations.push(
        "Part and net names match, but the net of each pin was not compared, so a pin can still be on the wrong net."
      );
    }
    if (syncStatus === "components_in_sync") {
      recommendations.push(
        "Components match, but the nets were not compared. Open a schematic tab and rerun 'easyeda_compare_schematic_pcb'."
      );
    }
    if (syncStatus === "in_sync") {
      recommendations.push("Schematic and PCB are fully synchronized. No action required.");
    }
  }

  return {
    schematicTarget,
    pcbTarget,
    syncStatus,
    syncScore,
    summary: {
      schematicComponentCount: schCompMap.size,
      pcbComponentCount: pcbCompMap.size,
      matchedComponentCount: matchedCompCount,
      unplacedComponentCount: unplacedCompCount,
      untrackedComponentCount: untrackedCompCount,
      mismatchedComponentCount: mismatchedCompCount,
      schematicNetCount: schNetNames.size,
      pcbNetCount: pcbNetNames.size,
      matchedNetCount: matchedNetCount,
      unroutedSchematicNetCount: unroutedNetCount,
      extraPcbNetCount: extraPcbNetCount,
      mismatchedPinCount,
      totalDiscrepancies
    },
    components: componentResults,
    nets: netResults,
    pins,
    ...(warnings.length > 0 ? { warnings } : {}),
    recommendations
  };
}

export async function prepareSchematicPcbSyncMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo, undefined, "native_api");

  const action = String(params.action ?? "").trim();
  const validActions = [
    "synctopcb",
    "sync_to_pcb",
    "importchanges",
    "updatepcb",
    "synctoschematic",
    "sync_to_schematic",
    "updateschematic",
    "backannotate",
    "createpcbfromschematic",
    "create_pcb_from_schematic",
    "createpcb",
    "createboard"
  ];

  const normalizedAction = action.toLowerCase();
  if (!validActions.includes(normalizedAction)) {
    throw apiError("invalid_parameters", "Action must be 'syncToPcb', 'syncToSchematic', or 'createPcbFromSchematic'.");
  }

  // Canonical action name
  let canonicalAction: "syncToPcb" | "syncToSchematic" | "createPcbFromSchematic" = "syncToPcb";
  if (["synctoschematic", "sync_to_schematic", "updateschematic", "backannotate"].includes(normalizedAction)) {
    canonicalAction = "syncToSchematic";
  } else if (
    ["createpcbfromschematic", "create_pcb_from_schematic", "createpcb", "createboard"].includes(normalizedAction)
  ) {
    canonicalAction = "createPcbFromSchematic";
  }

  // Run before comparison
  const beforeComparison = await compareSchematicPcb(api, params);

  let impact: string;
  let scope: string;
  let operation: Record<string, unknown>;

  if (canonicalAction === "createPcbFromSchematic") {
    const boardName = stringOrUndefined(params.boardName ?? params.name) ?? "Board";
    const layerCount = numeric(params.layerCount) ?? 2;
    const width = numeric(params.width) ?? 100;
    const height = numeric(params.height) ?? 80;

    operation = {
      action: "createPcbFromSchematic",
      boardName,
      layerCount,
      width,
      height
    };

    impact = `Creates new PCB board '${boardName}' (${layerCount} copper layers, ${width}x${height}mm) populated with ${beforeComparison.summary.schematicComponentCount} components and ${beforeComparison.summary.schematicNetCount} nets from the active schematic.`;
    scope = `schematic:${beforeComparison.schematicTarget?.documentId ?? "active"}`;
  } else if (canonicalAction === "syncToPcb") {
    const named = (status: ComponentSyncStatus): string[] =>
      beforeComparison.components.filter((c) => c.status === status).map((c) => c.designator);
    const pcbOnly = named("pcb_only");
    const otherFootprint = named("footprint_mismatch");
    operation = {
      action: "syncToPcb",
      pcbOnlyComponents: pcbOnly,
      footprintMismatches: otherFootprint,
      unplacedComponents: beforeComparison.components
        .filter((c) => c.status === "schematic_only")
        .map((c) => c.designator),
      unroutedNets: beforeComparison.nets.filter((n) => n.status === "schematic_only").map((n) => n.name)
    };

    const compCount = beforeComparison.summary.unplacedComponentCount;
    const netCount = beforeComparison.summary.unroutedSchematicNetCount;
    impact = `Synchronizes schematic to PCB: pushes ${compCount} unplaced component(s) and ${netCount} net(s) to the PCB document.`;
    if (beforeComparison.summary.mismatchedPinCount > 0) {
      impact += ` ${beforeComparison.summary.mismatchedPinCount} pin(s) are on another net than in the schematic.`;
    }
    if (pcbOnly.length > 0) {
      impact += ` These ${pcbOnly.length} part(s) exist only on the PCB, and the import removes them: ${pcbOnly.join(", ")}.`;
    }
    if (otherFootprint.length > 0) {
      impact += ` The footprint can be replaced on: ${otherFootprint.join(", ")}.`;
    }
    scope = `pcb:${beforeComparison.pcbTarget?.documentId ?? "active"}`;
  } else {
    // syncToSchematic
    operation = {
      action: "syncToSchematic",
      untrackedPcbComponents: beforeComparison.components
        .filter((c) => c.status === "pcb_only")
        .map((c) => c.designator)
    };

    impact = `Back-annotates PCB changes to schematic: updates footprint assignments and checks ${beforeComparison.summary.untrackedComponentCount} untracked PCB component(s).`;
    scope = `schematic:${beforeComparison.schematicTarget?.documentId ?? "active"}`;
  }

  const preview = {
    before: {
      syncStatus: beforeComparison.syncStatus,
      syncScore: beforeComparison.syncScore,
      summary: beforeComparison.summary
    },
    requestedAfter: {
      action: canonicalAction,
      expectedSyncStatus: "in_sync",
      expectedSyncScore: 100
    },
    changedKeys: ["syncStatus", "components", "nets"],
    scope,
    impact
  };

  const record = extensionMutations.prepare({
    domain: "sync",
    action: canonicalAction,
    target: currentTarget,
    operation,
    before: preview.before,
    requestedAfter: preview.requestedAfter,
    changedKeys: preview.changedKeys,
    scope: preview.scope,
    impact: preview.impact,
    ttlMs: 5 * 60_000
  });

  return {
    mutationId: record.mutationId,
    confirmation: record.confirmation,
    action: record.action,
    target: record.target,
    preview: record.preview,
    expiresAt: record.expiresAt
  };
}

export async function executeSchematicPcbSyncMutation(
  record: MutationRecord,
  api: () => EasyEdaApi
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const op = record.operation as Record<string, any>;

  if (op.action === "createPcbFromSchematic") {
    let createdResult: unknown;
    if (eda.pcb_Document?.create) {
      createdResult = await eda.pcb_Document.create({
        name: op.boardName,
        layerCount: op.layerCount,
        width: op.width,
        height: op.height
      });
    } else if (eda.sch_Document?.createPcb) {
      createdResult = await eda.sch_Document.createPcb(op.boardName);
    } else if (eda.dmt_Document?.createBoard) {
      createdResult = await eda.dmt_Document.createBoard({
        name: op.boardName,
        type: "pcb"
      });
    } else {
      throw apiError(
        "capability_unavailable",
        "PCB creation from schematic (pcb_Document.create / sch_Document.createPcb) is not supported in the connected EasyEDA Pro version."
      );
    }

    const afterComparison = await compareSchematicPcb(api);

    return {
      executed: true,
      readback: {
        action: op.action,
        boardName: op.boardName,
        layerCount: op.layerCount,
        createdResult,
        afterSyncStatus: afterComparison.syncStatus,
        afterSyncScore: afterComparison.syncScore,
        verified: true
      }
    };
  }

  if (op.action === "syncToPcb") {
    const unseen = (await compareSchematicPcb(api)).components
      .filter((c) => c.status === "pcb_only" && !toArray(op.pcbOnlyComponents).includes(c.designator))
      .map((c) => c.designator);
    if (unseen.length > 0) {
      throw apiError(
        "stale_preview",
        `These parts are now only on the PCB and were not in the preview: ${unseen.join(", ")}. Nothing was imported. Prepare the sync again.`
      );
    }
    let syncResult: unknown;
    if (eda.pcb_Document?.importChanges) {
      // The second argument skips the confirmation window and waits until the import has finished.
      syncResult = await eda.pcb_Document.importChanges(undefined, true);
    } else if (eda.sch_Document?.updatePcb) {
      syncResult = await eda.sch_Document.updatePcb();
    } else if (eda.dmt_Document?.importChanges) {
      syncResult = await eda.dmt_Document.importChanges();
    } else {
      throw apiError(
        "capability_unavailable",
        "Schematic to PCB sync (pcb_Document.importChanges / sch_Document.updatePcb) is not available in the connected EasyEDA Pro version."
      );
    }

    if (syncResult === false) {
      throw apiError("mutation_rejected", "EasyEDA Pro did not import the schematic changes into the PCB.");
    }

    const landed = (report: SchematicPcbComparisonReport): boolean =>
      report.summary.unplacedComponentCount === 0 && report.summary.mismatchedPinCount === 0;
    let afterComparison = await compareSchematicPcb(api);
    if (!landed(afterComparison)) {
      // The editor can take a moment to show what it imported.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      afterComparison = await compareSchematicPcb(api);
    }
    const { pins } = afterComparison;

    return {
      executed: true,
      readback: {
        action: op.action,
        syncResult,
        afterSyncStatus: afterComparison.syncStatus,
        afterSyncScore: afterComparison.syncScore,
        remainingDiscrepancies: afterComparison.summary.totalDiscrepancies,
        pinsCompared: pins.compared,
        ...(pins.compared && pins.mismatches.length > 0 ? { wrongPins: pins.mismatches.slice(0, 20) } : {}),
        ...(afterComparison.syncStatus === "in_sync"
          ? {}
          : {
              note:
                afterComparison.syncStatus === "components_in_sync"
                  ? "Components match. Nets were not compared, because the schematic nets could not be read. Open a schematic sheet and run easyeda_compare_schematic_pcb."
                  : "Differences remain after the import. Run easyeda_compare_schematic_pcb for the details."
            }),
        verified: afterComparison.summary.schematicComponentCount > 0 && landed(afterComparison)
      }
    };
  }

  if (op.action === "syncToSchematic") {
    let backAnnotateResult: unknown;
    if (eda.pcb_Document?.updateSchematic) {
      backAnnotateResult = await eda.pcb_Document.updateSchematic();
    } else if (eda.sch_Document?.backAnnotate) {
      backAnnotateResult = await eda.sch_Document.backAnnotate();
    } else {
      throw apiError(
        "capability_unavailable",
        "Back-annotation from PCB to schematic (pcb_Document.updateSchematic) is not available in the connected EasyEDA Pro version."
      );
    }

    const afterComparison = await compareSchematicPcb(api);

    return {
      executed: true,
      readback: {
        action: op.action,
        backAnnotateResult,
        afterSyncStatus: afterComparison.syncStatus,
        afterSyncScore: afterComparison.syncScore,
        remainingDiscrepancies: afterComparison.summary.totalDiscrepancies,
        verified: afterComparison.syncStatus === "in_sync"
      }
    };
  }

  throw apiError("unsupported_action", `Unsupported schematic-pcb sync action "${op.action}".`);
}
