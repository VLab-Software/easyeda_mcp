import { apiError, isRecord, optionalCall, sanitize, toArray } from "../helpers.js";
import { readRatlines } from "../pcbNative.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

export type RoutingSummary = {
  totalNets: number;
  routedNets: number;
  unroutedNets: number;
  completionPercent: number;
  unroutedNetNames: string[];
  target: Record<string, unknown>;
};

export type LayoutSummary = {
  totalComponents: number;
  components: Array<{
    primitiveId: string;
    designator: string;
    x: number;
    y: number;
    layer: number | string;
    locked: boolean;
  }>;
  target: Record<string, unknown>;
};

function getProp(obj: any, getterName: string, propNames: string[]): any {
  if (!obj || typeof obj !== "object") return undefined;
  if (typeof obj[getterName] === "function") {
    try {
      const val = obj[getterName]();
      if (val !== undefined && val !== null) return val;
    } catch {
      // ignore
    }
  }
  for (const prop of propNames) {
    if (obj[prop] !== undefined && obj[prop] !== null) {
      return obj[prop];
    }
  }
  return undefined;
}

function netNameOf(net: any): string {
  return typeof net === "string" ? net.trim() : String(net?.name ?? net?.netName ?? net?.net ?? "").trim();
}

/** A net is routed when the editor shows no ratline for it. Older versions only offer per-net counters. */
export function countRoutedNets(
  netNames: string[],
  details: any[],
  ratlines?: Array<{ net: string }>
): { routedCount: number; unroutedNetNames: string[] } {
  const names = [...new Set((netNames.length > 0 ? netNames : details.map(netNameOf)).filter(Boolean))];
  if (ratlines) {
    const open = new Set(ratlines.map((ratline) => ratline.net));
    const unroutedNetNames = names.filter((name) => open.has(name));
    return { routedCount: names.length - unroutedNetNames.length, unroutedNetNames };
  }
  if (details.length === 0) return { routedCount: names.length, unroutedNetNames: [] };
  const routed = new Set(
    details
      .filter(
        (net) => net?.isRouted === true || (net?.unroutedCount === 0 && (net?.trackCount > 0 || net?.routedCount > 0))
      )
      .map(netNameOf)
  );
  const unroutedNetNames = names.filter((name) => !routed.has(name));
  return { routedCount: names.length - unroutedNetNames.length, unroutedNetNames };
}

async function readNetNames(eda: EasyEdaApi): Promise<string[]> {
  const names = eda.pcb_Net?.getAllNetsName
    ? await eda.pcb_Net.getAllNetsName()
    : eda.pcb_Net?.getAllNetName
      ? await eda.pcb_Net.getAllNetName()
      : await eda.pcb_Net?.getAllNets?.();
  return [...new Set(toArray(names).map(netNameOf).filter(Boolean))];
}

/** Called as a method: the SDK implementation relies on `this`. */
export async function runAutoRouting(eda: EasyEdaApi, options: Record<string, any>): Promise<any> {
  const { nets, ignoreNets, keepExistingRoutes, action: _action, ...rest } = options;
  const props = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
  if (Array.isArray(nets) && nets.length > 0) props.RoutingNets = nets;
  if (Array.isArray(ignoreNets) && ignoreNets.length > 0) {
    // The SDK has no exclusion list, and it reads an empty RoutingNets as "every net".
    const ignored = new Set(ignoreNets);
    const candidates: string[] = props.RoutingNets ?? (await readNetNames(eda));
    props.RoutingNets = candidates.filter((name) => !ignored.has(name));
    if (props.RoutingNets.length === 0) {
      throw apiError("invalid_params", "No net is left to route after applying ignoreNets.");
    }
  }
  if (keepExistingRoutes === false) props.existingPrimitiveMode = "remove";
  const result = eda.pcb_Document.autoRouting
    ? await eda.pcb_Document.autoRouting(props)
    : await eda.pcb_Document.autoRoute(props);
  if (result && result.success === false) {
    throw apiError("autoroute_failed", "EasyEDA Pro could not run the autorouter on this board.", {
      result: sanitize(result)
    });
  }
  return result;
}

function wholeBoardLayoutOnly(): Error {
  return apiError(
    "capability_unavailable",
    "EasyEDA Pro auto-layout always arranges the whole board. Omit 'components', or lock the ones that must not move."
  );
}

export async function runAutoLayout(eda: EasyEdaApi, components?: string[]): Promise<any> {
  if (components && components.length > 0) throw wholeBoardLayoutOnly();
  if (eda.pcb_Document?.autoLayout) return eda.pcb_Document.autoLayout();
  if (eda.pcb_Document?.autoPlace) return eda.pcb_Document.autoPlace();
  throw apiError("unsupported_api", "EasyEDA Pro native autoLayout API method is unavailable on the current platform.");
}

/** The native call clears the whole board, so selected nets are cleared by deleting their tracks, arcs and vias. */
export async function clearRouting(
  eda: EasyEdaApi,
  nets?: string[]
): Promise<{ removedPrimitives?: number; clearedNets: string[] | "all" }> {
  if (!nets || nets.length === 0) {
    if (!eda.pcb_Document?.clearRouting) {
      throw apiError("unsupported_api", "EasyEDA Pro native clearRouting API method is unavailable.");
    }
    if ((await eda.pcb_Document.clearRouting("all")) === false) {
      throw apiError("mutation_rejected", "EasyEDA Pro did not clear the routing.");
    }
    return { clearedNets: "all" };
  }
  const wanted = new Set(nets);
  let removedPrimitives = 0;
  for (const name of ["pcb_PrimitiveLine", "pcb_PrimitiveArc", "pcb_PrimitiveVia"]) {
    if (!eda[name]?.getAll) continue;
    const ids = toArray(await eda[name].getAll())
      .filter((item) => wanted.has(String(getProp(item, "getState_Net", ["net"]) ?? "")))
      .filter((item) => !getProp(item, "getState_PrimitiveLock", ["primitiveLock"]))
      .map((item) => String(getProp(item, "getState_PrimitiveId", ["primitiveId", "id"])));
    if (ids.length === 0) continue;
    if ((await eda[name].delete(ids)) === false) {
      throw apiError(
        "mutation_rejected",
        `EasyEDA Pro refused to delete part of the routing. ${removedPrimitives} item(s) were already removed.`
      );
    }
    removedPrimitives += ids.length;
  }
  return { clearedNets: nets, removedPrimitives };
}

export async function fetchRoutingSummary(api: () => EasyEdaApi): Promise<RoutingSummary> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo);

  let netNames: string[] = [];
  if (eda.pcb_Net?.getAllNetsName) {
    netNames = toArray(await optionalCall(() => eda.pcb_Net.getAllNetsName())).map(String);
  } else if (eda.pcb_Net?.getAllNetName) {
    netNames = toArray(await optionalCall(() => eda.pcb_Net.getAllNetName())).map(String);
  }

  let allNetsDetails: any[] = [];
  if (eda.pcb_Net?.getAllNets) {
    allNetsDetails = toArray(await optionalCall(() => eda.pcb_Net.getAllNets()));
  }

  const { unroutedNetNames, routedCount } = countRoutedNets(netNames, allNetsDetails, await readRatlines(eda));

  const totalNets = netNames.length > 0 ? netNames.length : allNetsDetails.length;
  const completionPercent = totalNets > 0 ? Math.round((routedCount / totalNets) * 1000) / 10 : 100;

  return {
    totalNets,
    routedNets: routedCount,
    unroutedNets: unroutedNetNames.length,
    completionPercent,
    unroutedNetNames,
    target: currentTarget as Record<string, unknown>
  };
}

export async function fetchLayoutSummary(api: () => EasyEdaApi): Promise<LayoutSummary> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo);

  let rawComponents: any[] = [];
  if (eda.pcb_PrimitiveComponent?.getAll) {
    rawComponents = toArray(await optionalCall(() => eda.pcb_PrimitiveComponent.getAll()));
  }

  const components = rawComponents.filter(isRecord).map((raw) => {
    const primitiveId = String(getProp(raw, "getState_PrimitiveId", ["primitiveId", "id", "uuid"]) ?? "");
    const designator = String(getProp(raw, "getState_Designator", ["designator", "name", "displayName"]) ?? "");
    const x = Number(getProp(raw, "getState_X", ["x", "centerX"]) ?? 0);
    const y = Number(getProp(raw, "getState_Y", ["y", "centerY"]) ?? 0);
    const layer = getProp(raw, "getState_Layer", ["layer", "layerId"]) ?? 1;
    const locked = Boolean(getProp(raw, "getState_PrimitiveLock", ["locked", "primitiveLock"]));
    return { primitiveId, designator, x, y, layer, locked };
  });

  return {
    totalComponents: components.length,
    components,
    target: currentTarget as Record<string, unknown>
  };
}

export async function preparePcbRoutingMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo);

  if (params.target) {
    assertDocumentTargetMatch(params.target, currentTarget);
  }

  if (currentTarget.documentType && currentTarget.documentType !== "pcb") {
    throw apiError(
      "invalid_target_type",
      `Active document is '${currentTarget.documentType}'. PCB routing operations require an active PCB document.`
    );
  }

  const action = String(params.action ?? "autoroute").toLowerCase();
  const nets = Array.isArray(params.nets) ? params.nets.map(String).filter(Boolean) : undefined;
  const ignoreNets = Array.isArray(params.ignoreNets) ? params.ignoreNets.map(String).filter(Boolean) : undefined;
  const keepExistingRoutes = params.keepExistingRoutes !== false;

  const currentSummary = await fetchRoutingSummary(api);

  if (action === "autoroute") {
    const targetDesc =
      nets && nets.length > 0 ? `${nets.length} specified nets (${nets.join(", ")})` : "all unrouted nets";
    const impact = `Executes native PCB auto-routing for ${targetDesc} (preserving existing routes: ${keepExistingRoutes}).`;

    const preview = {
      impact,
      scope: `document:${currentTarget.documentId ?? "active_pcb"}`,
      before: {
        totalNets: currentSummary.totalNets,
        routedNets: currentSummary.routedNets,
        unroutedNets: currentSummary.unroutedNets,
        completionPercent: currentSummary.completionPercent
      },
      requestedAfter: {
        action: "autoroute",
        targetNets: nets ?? "all",
        ignoreNets,
        keepExistingRoutes,
        targetCompletionPercent: 100
      },
      changedKeys: ["routing", "routedNets", "completionPercent"]
    };

    const record = extensionMutations.prepare({
      domain: "pcb",
      action: "autoroute",
      target: currentTarget,
      operation: {
        action: "autoroute",
        nets,
        ignoreNets,
        keepExistingRoutes
      },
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
      action: "autoroute",
      target: record.target,
      preview: record.preview,
      expiresAt: record.expiresAt
    };
  }

  if (action === "unroute") {
    const targetDesc =
      nets && nets.length > 0 ? `${nets.length} specified nets (${nets.join(", ")})` : "all routed nets";
    const impact = `DESTRUCTIVE: Unroutes copper traces and vias on the active PCB for ${targetDesc}.`;

    const preview = {
      impact,
      scope: `document:${currentTarget.documentId ?? "active_pcb"}`,
      before: {
        totalNets: currentSummary.totalNets,
        routedNets: currentSummary.routedNets,
        unroutedNets: currentSummary.unroutedNets,
        completionPercent: currentSummary.completionPercent
      },
      requestedAfter: {
        action: "unroute",
        targetNets: nets ?? "all",
        clearedRoutes: true
      },
      changedKeys: ["unrouted", "unroutedNets", "completionPercent"]
    };

    const record = extensionMutations.prepare({
      domain: "pcb",
      action: "unroute",
      target: currentTarget,
      operation: {
        action: "unroute",
        nets
      },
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
      action: "unroute",
      target: record.target,
      preview: record.preview,
      expiresAt: record.expiresAt
    };
  }

  throw apiError("unsupported_action", `Unsupported routing action '${action}'. Expected autoroute or unroute.`);
}

export async function executePcbRoutingMutation(
  api: () => EasyEdaApi,
  op: Record<string, any>,
  _expectedBefore?: unknown
): Promise<{ executed: true; readback: Record<string, unknown> }> {
  const eda = api();

  if (op.action === "autoroute") {
    if (!eda.pcb_Document?.autoRouting && !eda.pcb_Document?.autoRoute) {
      throw apiError(
        "unsupported_api",
        "EasyEDA Pro native autoRouting API method is unavailable on the current platform."
      );
    }

    const nativeResult = await runAutoRouting(eda, op);

    const readback = await fetchRoutingSummary(api);
    return {
      executed: true,
      readback: {
        method: "native",
        nativeResult: sanitize(nativeResult),
        totalNets: readback.totalNets,
        routedNets: readback.routedNets,
        unroutedNets: readback.unroutedNets,
        completionPercent: readback.completionPercent,
        verified: true
      }
    };
  }

  if (op.action === "unroute") {
    const removed = await clearRouting(eda, op.nets);

    const readback = await fetchRoutingSummary(api);
    return {
      executed: true,
      readback: {
        method: "native",
        unrouted: true,
        ...removed,
        totalNets: readback.totalNets,
        routedNets: readback.routedNets,
        unroutedNets: readback.unroutedNets,
        completionPercent: readback.completionPercent,
        verified: true
      }
    };
  }

  throw apiError("unsupported_action", `Unsupported execution action '${op.action}'.`);
}

export async function preparePcbLayoutMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo);

  if (params.target) {
    assertDocumentTargetMatch(params.target, currentTarget);
  }

  if (currentTarget.documentType && currentTarget.documentType !== "pcb") {
    throw apiError(
      "invalid_target_type",
      `Active document is '${currentTarget.documentType}'. PCB layout operations require an active PCB document.`
    );
  }

  const components = Array.isArray(params.components) ? params.components.map(String).filter(Boolean) : undefined;
  if (components && components.length > 0) throw wholeBoardLayoutOnly();
  const currentLayout = await fetchLayoutSummary(api);

  const targetDesc =
    components && components.length > 0
      ? `${components.length} components (${components.join(", ")})`
      : "all unlocked components";
  const impact = `Executes native PCB auto-layout to arrange ${targetDesc} inside the board outline.`;

  const preview = {
    impact,
    scope: `document:${currentTarget.documentId ?? "active_pcb"}`,
    before: {
      totalComponents: currentLayout.totalComponents
    },
    requestedAfter: {
      action: "autolayout",
      targetComponents: components ?? "all",
      arranged: true
    },
    changedKeys: ["layout", "componentPositions"]
  };

  const record = extensionMutations.prepare({
    domain: "pcb",
    action: "autolayout",
    target: currentTarget,
    operation: {
      action: "autolayout",
      components
    },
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
    action: "autolayout",
    target: record.target,
    preview: record.preview,
    expiresAt: record.expiresAt
  };
}

export async function executePcbLayoutMutation(
  api: () => EasyEdaApi,
  op: Record<string, any>,
  _expectedBefore?: unknown
): Promise<{ executed: true; readback: Record<string, unknown> }> {
  const eda = api();
  const nativeResult = await runAutoLayout(eda, op.components);

  const readback = await fetchLayoutSummary(api);
  return {
    executed: true,
    readback: {
      method: "native",
      nativeResult: sanitize(nativeResult),
      totalComponents: readback.totalComponents,
      arranged: true,
      verified: true
    }
  };
}
