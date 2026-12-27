/** Calculates routes or part positions for the open board and stages them as one change. */
import type { EditorClient } from "../editor/EditorClient.js";
import { placeParts, type PlacementModel, type PlacerOptions } from "./placer.js";
import { routeBoard, type BoardModel, type RouterOptions } from "./router.js";

type PlanModel = BoardModel &
  Pick<PlacementModel, "parts" | "forbidden"> & {
    netWidths: Record<string, number>;
    pairNets: string[];
    ruleSource: string;
    notes: string[];
  };
type Staged = Record<string, unknown> & { preview?: Record<string, unknown> };

/** Room for the many shapes of a large board. */
const READ_TIMEOUT_MS = 60_000;

async function readModel(bridge: EditorClient, target: unknown): Promise<PlanModel> {
  try {
    return (await bridge.call("getPcbPlanModel", { target }, READ_TIMEOUT_MS)) as PlanModel;
  } catch (error) {
    if (!String((error as Error)?.message).includes("Unsupported MCP bridge method")) throw error;
    throw new Error(
      "The EasyEDA MCP extension in EasyEDA Pro is older than this server. Install the current extension to calculate routes or positions.",
      { cause: error }
    );
  }
}

const withImpact = (staged: Staged, notes: string[], calculation: object): Staged => ({
  ...staged,
  preview: {
    ...staged.preview,
    impact: [String(staged.preview?.impact ?? ""), ...notes].filter(Boolean).join(" "),
    calculation
  }
});

export interface RouteRequest extends RouterOptions {
  keepExistingRoutes?: boolean;
  target?: unknown;
}

export async function prepareRoutes(
  bridge: EditorClient,
  { keepExistingRoutes = true, target, ...options }: RouteRequest,
  timeoutMs: number
): Promise<Staged> {
  const model = await readModel(bridge, target);
  const nets = new Set(model.items.filter((item) => item.pad && item.net).map((item) => item.net));
  const unknown = [...(options.nets ?? []), ...Object.keys(options.netWidths ?? {})].filter((net) => !nets.has(net));
  if (unknown.length > 0) throw new Error(`No pad on this board has these nets: ${unknown.join(", ")}.`);

  const remove = { tracks: [] as string[], arcs: [] as string[], vias: [] as string[] };
  if (!keepExistingRoutes) {
    const ignored = new Set(options.ignoreNets ?? []);
    const chosen = options.nets?.length ? new Set(options.nets) : nets;
    const replaced = (item: BoardModel["items"][number]): boolean =>
      (item.kind === "Track" || item.kind === "Via") &&
      Boolean(item.id) &&
      !item.locked &&
      chosen.has(item.net) &&
      !ignored.has(item.net);
    for (const item of model.items.filter(replaced)) {
      const list = item.kind === "Via" ? remove.vias : item.arc ? remove.arcs : remove.tracks;
      list.push(item.id!);
    }
    model.items = model.items.filter((item) => !replaced(item));
  }

  const route = await routeBoard(model, { ...options, netWidths: { ...model.netWidths, ...options.netWidths } });
  if (route.tracks.length + route.vias.length === 0) {
    throw new Error(
      route.openNets.length > 0
        ? `No free path was found for: ${route.openNets.map((item) => item.net).join(", ")}.`
        : "Every net is already connected, so there is nothing to route."
    );
  }
  const staged = (await bridge.call(
    "preparePcbExternalImport",
    { format: "calculated", plan: { tracks: route.tracks, vias: route.vias, remove }, target },
    timeoutMs
  )) as Staged;

  const routed = new Set(route.tracks.map((track) => track.net));
  const pairs = model.pairNets.filter((net) => routed.has(net));
  const list = (values: string[]): string => values.slice(0, 20).join(", ") + (values.length > 20 ? ", ..." : "");
  const notes = [
    `Connected ${route.routedNets.length} net(s).`,
    route.openNets.length > 0 ? `STILL OPEN: ${list(route.openNets.map((item) => item.net))}.` : "",
    route.narrowedNets.length > 0
      ? `Thinner than asked, to fit: ${list(route.narrowedNets.map(({ net, width }) => `${net} (${width} mil)`))}.`
      : "",
    pairs.length > 0
      ? `Differential pair nets were routed one by one, without matching their length or gap: ${list(pairs)}.`
      : "",
    model.pours.length > 0
      ? "Rebuild the copper zones after applying it, then run the DRC."
      : "Run the DRC after applying it."
  ];
  return withImpact(staged, notes.filter(Boolean), {
    routedNets: route.routedNets,
    openNets: route.openNets,
    narrowedNets: route.narrowedNets,
    ...route.stats,
    rules: model.ruleSource,
    notes: model.notes
  });
}

export interface PlacementRequest extends PlacerOptions {
  target?: unknown;
}

export async function preparePlacement(
  bridge: EditorClient,
  { target, ...options }: PlacementRequest,
  timeoutMs: number
): Promise<Staged> {
  const model = await readModel(bridge, target);
  const result = await placeParts({ ...model, pourNets: model.pours.map((pour) => pour.net) }, options);
  if (result.placements.length === 0) throw new Error("No better position was found, so there is nothing to change.");
  const staged = (await bridge.call(
    "preparePcbExternalImport",
    { format: "calculated", plan: { placements: result.placements }, target },
    timeoutMs
  )) as Staged;
  const { wireLengthBefore, wireLengthAfter } = result.stats;
  const moved = new Set(result.placements.map((item) => item.designator));
  const movedNets = new Set(
    model.parts.filter((p) => moved.has(p.designator)).flatMap((p) => p.pads.map((pad) => pad.net))
  );
  const broken = model.items.some((item) => item.kind === "Track" && item.net !== "" && movedNets.has(item.net));
  const notes = [
    `Estimated wire length: ${wireLengthBefore} to ${wireLengthAfter} mil.`,
    result.unplaced.length > 0 ? `NO FREE PLACE for: ${result.unplaced.join(", ")}.` : "",
    broken ? "The existing tracks do not follow the parts." : "",
    "The positions only follow the connections and the spacing: check connectors, heat, antennas and switching loops yourself."
  ];
  return withImpact(staged, notes.filter(Boolean), {
    placements: result.placements,
    unplaced: result.unplaced,
    ...result.stats,
    notes: model.notes
  });
}
