import { apiError, isRecord, numeric, optionalCall, sanitize, toArray } from "../helpers.js";
import { readRatlines } from "../pcbNative.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { MutationJob } from "../../../src/mutation/MutationLifecycle.js";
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

const OPTIMIZATION: Record<string, number> = { speed: 0, completion: 1, ultra_fast: 2 };

function autoRoutingProps(options: Record<string, any>): Record<string, any> {
  const { nets, ignoreNets, keepExistingRoutes, optimization, action: _action, ...rest } = options;
  const props = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
  if (Array.isArray(nets) && nets.length > 0) props.RoutingNets = nets;
  if (Array.isArray(ignoreNets) && ignoreNets.length > 0) {
    props.ignoreNets = ignoreNets;
    if (props.RoutingNets) {
      props.RoutingNets = props.RoutingNets.filter((name: string) => !ignoreNets.includes(name));
      // The SDK reads an empty RoutingNets as "every net".
      if (props.RoutingNets.length === 0) {
        throw apiError("invalid_params", "No net is left to route after applying ignoreNets.");
      }
    }
  }
  if (keepExistingRoutes === false) props.existingPrimitiveMode = "remove";
  if (optimization !== undefined) props.optimization = OPTIMIZATION[optimization] ?? optimization;
  return props;
}

/** Called as a method: the SDK implementation relies on `this`. */
export async function runAutoRouting(eda: EasyEdaApi, options: Record<string, any>): Promise<any> {
  const props = autoRoutingProps(options);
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

/** EasyEDA Pro 4.1.79 and later run the autorouter as a job that can be followed and canceled. */
const hasRoutingJobs = (eda: EasyEdaApi): boolean =>
  ["startAutoRouting", "getAutoJobStatus", "cancelAutoJob"].every(
    (method) => typeof eda.pcb_Document?.[method] === "function"
  );

const JOB_POLL_MS = 1_000;
/** A job whose state cannot be read this many times in a row is given up as lost. */
const MAX_MISSED_READS = 10;
/** How long to wait for the PCB to be opened again. */
const MAX_AWAY_MS = 30 * 60_000;

const activeDocumentId = async (eda: EasyEdaApi): Promise<string | undefined> =>
  extractDocumentIdentity(await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.())).documentId;

async function countRoutes(eda: EasyEdaApi): Promise<{ tracks: number; vias: number }> {
  const count = async (name: string): Promise<number> =>
    toArray(await optionalCall(() => eda[name]?.getAll?.())).length;
  return { tracks: await count("pcb_PrimitiveLine"), vias: await count("pcb_PrimitiveVia") };
}

/** The last warnings and errors of a job, which say why it failed. */
async function readJobProblems(eda: EasyEdaApi, jobId: string): Promise<string[]> {
  const log = (await optionalCall(() => eda.pcb_Document.getAutoJobLog?.(jobId))) as any;
  return toArray(log?.logs)
    .filter((entry: any) => entry?.level === "warn" || entry?.level === "error")
    .slice(-5)
    .map((entry: any) => String(entry.message));
}

/** Follows the job until it ends. The tracks that the editor shows meanwhile are temporary. */
async function runRoutingJob(
  eda: EasyEdaApi,
  options: Record<string, any>,
  job: MutationJob
): Promise<Record<string, unknown>> {
  const documentId = await activeDocumentId(eda);
  const before = await countRoutes(eda);
  let jobId: string;
  try {
    jobId = String((await eda.pcb_Document.startAutoRouting(autoRoutingProps(options)))?.jobId ?? "");
  } catch (error) {
    if ((error as { code?: string })?.code === "invalid_params") throw error;
    throw apiError(
      "autoroute_failed",
      `EasyEDA Pro did not start the autorouter: ${error instanceof Error ? error.message : String(error)}. Check that the board has a closed outline and that no other autorouting is running.`
    );
  }
  if (!jobId) throw apiError("autoroute_failed", "EasyEDA Pro did not start the autorouter.");

  extensionMutations.reportProgress(0, 100, { jobId, state: "queued" });
  job.onCancel(async () => {
    if ((await eda.pcb_Document.cancelAutoJob(jobId)) === false) {
      throw apiError(
        "cancel_rejected",
        "EasyEDA Pro did not cancel the autorouter. Open its PCB in the editor, if another document is open, and try again."
      );
    }
  });
  job.detach();

  // The editor can leave its "Autorouting" bar behind, and the bar takes every click until the editor restarts.
  const closeBar = () => optionalCall(() => eda.sys_LoadingAndProgressBar?.destroyProgressBar?.());

  let missed = 0;
  let lastProgress = 0;
  let awayMs = 0;
  for (;;) {
    // The job is still alive, but the editor reports it only while its PCB is the open document.
    if ((await activeDocumentId(eda)) !== documentId) {
      if (awayMs >= MAX_AWAY_MS) {
        throw apiError(
          "write_readback_unknown",
          `The PCB was not opened again, so the end of the autorouting job ${jobId} was not seen. Check its routing.`
        );
      }
      extensionMutations.reportProgress(lastProgress, 100, { jobId, state: "waiting_for_pcb" });
      awayMs += JOB_POLL_MS;
      await new Promise((resolve) => setTimeout(resolve, JOB_POLL_MS));
      continue;
    }
    awayMs = 0;
    const status = (await optionalCall(() => eda.pcb_Document.getAutoJobStatus(jobId))) as any;
    if (!status) {
      if (++missed >= MAX_MISSED_READS) {
        await closeBar();
        throw apiError(
          "write_readback_unknown",
          `EasyEDA Pro no longer reports the autorouting job ${jobId}. Check the routing before trying again.`
        );
      }
    } else {
      missed = 0;
      const state = String(status.state);
      lastProgress = numeric(status.progress) ?? lastProgress;
      extensionMutations.reportProgress(lastProgress, 100, { jobId, state });
      if (state === "canceled") {
        // The engine goes on and draws the bar again until it ends, so closing the bar here would not help.
        throw apiError(
          "mutation_canceled",
          "The autorouting was canceled. EasyEDA Pro discarded its result, but its progress bar can stay, and block clicks, until its engine stops."
        );
      }
      if (state === "failed") {
        await closeBar();
        const reasons = [status.error?.message, ...(await readJobProblems(eda, jobId))].filter(Boolean);
        throw apiError("autoroute_failed", `The autorouter failed: ${reasons.join("; ") || "no reason given"}.`);
      }
      if (state === "completed") {
        await closeBar();
        const after = await countRoutes(eda);
        return { jobId, before, after };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, JOB_POLL_MS));
  }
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
  const optimization = params.optimization === undefined ? undefined : String(params.optimization);
  if (optimization !== undefined && !Object.keys(OPTIMIZATION).includes(optimization)) {
    throw apiError("invalid_params", `'optimization' must be one of: ${Object.keys(OPTIMIZATION).join(", ")}.`);
  }
  if (optimization === "ultra_fast" && (nets?.length || ignoreNets?.length)) {
    throw apiError(
      "invalid_params",
      "The ultra_fast autorouter always routes every net. Omit 'nets' and 'ignoreNets'."
    );
  }

  const currentSummary = await fetchRoutingSummary(api);

  if (action === "autoroute") {
    const targetDesc =
      nets && nets.length > 0 ? `${nets.length} specified nets (${nets.join(", ")})` : "all unrouted nets";
    const impact = `Executes native PCB auto-routing for ${targetDesc} (preserving existing routes: ${keepExistingRoutes}).${
      hasRoutingJobs(eda)
        ? " Runs in the background: the confirmation returns at once, easyeda_get_mutation_result shows the progress, and easyeda_cancel_mutation stops it. Keep this PCB as the open document until it ends."
        : ""
    }`;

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
        optimization,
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
        keepExistingRoutes,
        optimization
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
  job: MutationJob = { detach: () => {}, onCancel: () => {} }
): Promise<{ executed: true; readback: Record<string, unknown> }> {
  const eda = api();

  if (op.action === "autoroute") {
    const background = hasRoutingJobs(eda);
    if (!background && op.optimization === "ultra_fast") {
      throw apiError("unsupported_api", "This version of EasyEDA Pro does not offer the ultra_fast autorouter.");
    }
    if (!background && !eda.pcb_Document?.autoRouting && !eda.pcb_Document?.autoRoute) {
      throw apiError(
        "unsupported_api",
        "EasyEDA Pro native autoRouting API method is unavailable on the current platform."
      );
    }

    const nativeResult = background ? await runRoutingJob(eda, op, job) : await runAutoRouting(eda, op);

    const readback = await fetchRoutingSummary(api);
    return {
      executed: true,
      readback: {
        method: "native",
        nativeResult: sanitize(nativeResult),
        unroutedNetNames: readback.unroutedNetNames.slice(0, 50),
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
