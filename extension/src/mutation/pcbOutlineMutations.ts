import { createPcbPolyline, milToMm } from "../pcbNative.js";
import {
  apiError,
  isNumber,
  isRecord,
  numeric,
  optionalCall,
  sanitize,
  toArray,
  unappliedProperties
} from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";

export type BoardOutlineSegment = {
  primitiveId: string;
  type: "line" | "arc" | "polyline" | "region";
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  lineWidth?: number;
  layer: number | string;
  locked?: boolean;
  raw?: Record<string, unknown>;
};

export type BoardOutlineBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
};

export type BoardOutlineSummary = {
  target: Record<string, unknown>;
  layer: { id: number | string; name: string };
  exists: boolean;
  segmentCount: number;
  bounds: BoardOutlineBounds;
  isClosed: boolean;
  estimatedArea: number;
  perimeter: number;
  segments: BoardOutlineSegment[];
  rawPrimitives?: Record<string, unknown>[];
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

export const EASYEDA_BOARD_OUTLINE_LAYER_ID = 11;

function extractOutlinePolylinePoints(rawPolygon: unknown): Array<{ x: number; y: number }> {
  if (!rawPolygon) return [];
  let candidate: unknown = rawPolygon;
  if (isRecord(candidate)) {
    const polyObj = candidate as Record<string, unknown>;
    if (typeof polyObj.getSource === "function") {
      try {
        candidate = (polyObj.getSource as () => unknown)();
      } catch {
        // ignore
      }
    } else if (polyObj.source !== undefined) {
      candidate = polyObj.source;
    } else if (polyObj.points !== undefined) {
      candidate = polyObj.points;
    } else if (polyObj.polygon !== undefined) {
      candidate = polyObj.polygon;
    }
  }

  const arr = toArray(candidate);
  if (
    arr.length > 0 &&
    Array.isArray(arr[0]) &&
    (arr[0].length > 2 || (arr[0].length === 2 && typeof arr[0][0] !== "number"))
  ) {
    return extractOutlinePolylinePoints(arr[0]);
  }

  // Rectangle descriptor: ['R', x, y, width, height, rotation?, cornerRadius?]
  if (arr.length >= 5 && typeof arr[0] === "string" && arr[0].toUpperCase() === "R") {
    const rx = numeric(arr[1]);
    const ry = numeric(arr[2]);
    const rw = numeric(arr[3]);
    const rh = numeric(arr[4]);
    if (rx !== undefined && ry !== undefined && rw !== undefined && rh !== undefined) {
      return [
        { x: rx, y: ry },
        { x: rx + rw, y: ry },
        { x: rx + rw, y: ry + rh },
        { x: rx, y: ry + rh },
        { x: rx, y: ry }
      ];
    }
  }

  const points: Array<{ x: number; y: number }> = [];
  if (arr.length >= 2 && arr.some((item) => typeof item === "number")) {
    let i = 0;
    while (i < arr.length) {
      const token = arr[i];
      if (typeof token === "string") {
        const upper = token.toUpperCase();
        i += upper === "ARC" || upper === "A" ? 2 : 1;
        continue;
      }
      const x = numeric(arr[i]);
      const y = numeric(arr[i + 1]);
      if (x !== undefined && y !== undefined) {
        points.push({ x, y });
        i += 2;
      } else {
        i += 1;
      }
    }
    return points;
  }

  for (const item of arr) {
    if (Array.isArray(item) && item.length >= 2) {
      const x = numeric(item[0]);
      const y = numeric(item[1]);
      if (x !== undefined && y !== undefined) points.push({ x, y });
    } else if (isRecord(item)) {
      const x = numeric((item as Record<string, unknown>).x ?? (item as Record<string, unknown>).coordX);
      const y = numeric((item as Record<string, unknown>).y ?? (item as Record<string, unknown>).coordY);
      if (x !== undefined && y !== undefined) points.push({ x, y });
    }
  }
  return points;
}

export async function resolveBoardOutlineLayer(eda: EasyEdaApi): Promise<{ id: number | string; name: string }> {
  if (eda.pcb_Layer?.getAllLayers) {
    try {
      const layers = toArray(await eda.pcb_Layer.getAllLayers());
      const normalizedLayers = layers
        .filter((rawLayer): rawLayer is Record<string, any> => isRecord(rawLayer))
        .map((l) => ({
          id: getProp(l, "getState_Id", ["id", "layerId", "layerNo"]),
          name: String(getProp(l, "getState_Name", ["name", "layerName"]) ?? ""),
          type: String(getProp(l, "getState_Type", ["type", "layerType"]) ?? "").toLowerCase()
        }));

      // Pass 1: Match explicitly by outline name/type across all layers first so
      // non-outline layers (e.g. layer 10 = Bottom Assembly Layer) never shadow it.
      for (const l of normalizedLayers) {
        const lowerName = l.name.toLowerCase();
        if (
          lowerName.includes("outline") ||
          lowerName.includes("boardoutline") ||
          l.name.includes("边框") ||
          l.type.includes("outline") ||
          l.type.includes("boardoutline") ||
          l.id === "BoardOutline"
        ) {
          return { id: l.id ?? EASYEDA_BOARD_OUTLINE_LAYER_ID, name: l.name || "BoardOutline" };
        }
      }

      // Pass 2: Fall back to official EasyEDA Pro EPCB_LayerId.BOARD_OUTLINE (11).
      const byOfficialId = normalizedLayers.find((l) => l.id === EASYEDA_BOARD_OUTLINE_LAYER_ID);
      if (byOfficialId) {
        return { id: byOfficialId.id, name: byOfficialId.name || "BoardOutline" };
      }
    } catch {
      // fallback
    }
  }
  return { id: EASYEDA_BOARD_OUTLINE_LAYER_ID, name: "BoardOutline" };
}

function checkSegmentsClosed(segments: BoardOutlineSegment[]): boolean {
  if (segments.length < 3) return false;

  const tolerance = 0.5; // mil
  const pointsMatch = (x1: number, y1: number, x2: number, y2: number) =>
    Math.abs(x1 - x2) <= tolerance && Math.abs(y1 - y2) <= tolerance;

  // Verify that every segment endpoint connects to at least one other segment's endpoint
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    let startConnected = false;
    let endConnected = false;

    for (let j = 0; j < segments.length; j++) {
      if (i === j) continue;
      const other = segments[j];
      if (
        pointsMatch(seg.startX, seg.startY, other.startX, other.startY) ||
        pointsMatch(seg.startX, seg.startY, other.endX, other.endY)
      ) {
        startConnected = true;
      }
      if (
        pointsMatch(seg.endX, seg.endY, other.startX, other.startY) ||
        pointsMatch(seg.endX, seg.endY, other.endX, other.endY)
      ) {
        endConnected = true;
      }
    }

    if (!startConnected || !endConnected) {
      return false;
    }
  }

  return true;
}

export async function getBoardOutlineSummary(
  api: () => EasyEdaApi,
  options: {
    expectedTarget?: Record<string, unknown>;
    includeSegments?: boolean;
    includeRaw?: boolean;
  } = {}
): Promise<BoardOutlineSummary> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo);

  if (options.expectedTarget) {
    assertDocumentTargetMatch(options.expectedTarget, currentTarget);
  }

  if (currentTarget.documentType && currentTarget.documentType !== "pcb") {
    throw apiError(
      "invalid_target_type",
      `Active document is '${currentTarget.documentType}'. Board outline inspection requires an active PCB document.`
    );
  }

  const outlineLayer = await resolveBoardOutlineLayer(eda);
  const segments: BoardOutlineSegment[] = [];
  const rawPrimitives: Record<string, unknown>[] = [];

  const isOutlineLayerMatch = (raw: any): boolean => {
    const layer = getProp(raw, "getState_Layer", ["layer", "layerId", "layerNo"]);
    if (layer === outlineLayer.id) return true;
    const layerStr = String(layer ?? "").toLowerCase();
    return (
      layerStr.includes("outline") ||
      layerStr === String(EASYEDA_BOARD_OUTLINE_LAYER_ID) ||
      layer === EASYEDA_BOARD_OUTLINE_LAYER_ID
    );
  };

  // 1. Line primitives
  if (eda.pcb_PrimitiveLine?.getAll) {
    try {
      const lines = toArray(await eda.pcb_PrimitiveLine.getAll());
      for (const line of lines) {
        if (!isRecord(line)) continue;
        if (!isOutlineLayerMatch(line)) continue;

        const primitiveId = String(getProp(line, "getState_PrimitiveId", ["primitiveId", "id", "uuid"]) ?? "");
        const startX = numeric(getProp(line, "getState_StartX", ["startX", "x1"])) ?? 0;
        const startY = numeric(getProp(line, "getState_StartY", ["startY", "y1"])) ?? 0;
        const endX = numeric(getProp(line, "getState_EndX", ["endX", "x2"])) ?? 0;
        const endY = numeric(getProp(line, "getState_EndY", ["endY", "y2"])) ?? 0;
        const lineWidth = numeric(getProp(line, "getState_LineWidth", ["lineWidth", "width"]));
        const layer = getProp(line, "getState_Layer", ["layer", "layerId"]) ?? outlineLayer.id;
        const locked = Boolean(getProp(line, "getState_PrimitiveLock", ["locked", "primitiveLock"]));

        segments.push({
          primitiveId,
          type: "line",
          startX,
          startY,
          endX,
          endY,
          lineWidth,
          layer,
          locked,
          ...(options.includeRaw ? { raw: sanitize(line) as Record<string, unknown> } : {})
        });

        if (options.includeRaw) {
          rawPrimitives.push(sanitize(line) as Record<string, unknown>);
        }
      }
    } catch {
      // ignore
    }
  }

  // 2. Arc primitives
  if (eda.pcb_PrimitiveArc?.getAll) {
    try {
      const arcs = toArray(await eda.pcb_PrimitiveArc.getAll());
      for (const arc of arcs) {
        if (!isRecord(arc)) continue;
        if (!isOutlineLayerMatch(arc)) continue;

        const primitiveId = String(getProp(arc, "getState_PrimitiveId", ["primitiveId", "id", "uuid"]) ?? "");
        const startX = numeric(getProp(arc, "getState_StartX", ["startX", "x1"])) ?? 0;
        const startY = numeric(getProp(arc, "getState_StartY", ["startY", "y1"])) ?? 0;
        const endX = numeric(getProp(arc, "getState_EndX", ["endX", "x2"])) ?? 0;
        const endY = numeric(getProp(arc, "getState_EndY", ["endY", "y2"])) ?? 0;
        const lineWidth = numeric(getProp(arc, "getState_LineWidth", ["lineWidth", "width"]));
        const layer = getProp(arc, "getState_Layer", ["layer", "layerId"]) ?? outlineLayer.id;
        const locked = Boolean(getProp(arc, "getState_PrimitiveLock", ["locked", "primitiveLock"]));

        segments.push({
          primitiveId,
          type: "arc",
          startX,
          startY,
          endX,
          endY,
          lineWidth,
          layer,
          locked,
          ...(options.includeRaw ? { raw: sanitize(arc) as Record<string, unknown> } : {})
        });

        if (options.includeRaw) {
          rawPrimitives.push(sanitize(arc) as Record<string, unknown>);
        }
      }
    } catch {
      // ignore
    }
  }

  // 3. Polyline primitives (official EasyEDA Pro BOARD_OUTLINE primitives)
  if (eda.pcb_PrimitivePolyline?.getAll) {
    try {
      const polylines = toArray(await eda.pcb_PrimitivePolyline.getAll());
      for (const poly of polylines) {
        if (!isRecord(poly)) continue;
        if (!isOutlineLayerMatch(poly)) continue;

        const primitiveId = String(getProp(poly, "getState_PrimitiveId", ["primitiveId", "id", "uuid"]) ?? "");
        const lineWidth = numeric(getProp(poly, "getState_LineWidth", ["lineWidth", "width"]));
        const layer = getProp(poly, "getState_Layer", ["layer", "layerId"]) ?? outlineLayer.id;
        const locked = Boolean(getProp(poly, "getState_PrimitiveLock", ["locked", "primitiveLock"]));
        const rawPolygon = getProp(poly, "getState_Polygon", ["polygon", "points", "path", "coordinates"]);
        const polyPoints = extractOutlinePolylinePoints(rawPolygon);

        for (let i = 0; i < polyPoints.length - 1; i++) {
          const p1 = polyPoints[i];
          const p2 = polyPoints[i + 1];
          if (p1.x === p2.x && p1.y === p2.y) continue;
          segments.push({
            primitiveId,
            type: "polyline",
            startX: p1.x,
            startY: p1.y,
            endX: p2.x,
            endY: p2.y,
            lineWidth,
            layer,
            locked,
            ...(options.includeRaw ? { raw: sanitize(poly) as Record<string, unknown> } : {})
          });
        }

        if (options.includeRaw) {
          rawPrimitives.push(sanitize(poly) as Record<string, unknown>);
        }
      }
    } catch {
      // ignore
    }
  }

  // Calculate geometry & bounds
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;
  let perimeter = 0;

  if (segments.length > 0) {
    minX = Math.min(...segments.map((s) => Math.min(s.startX, s.endX)));
    maxX = Math.max(...segments.map((s) => Math.max(s.startX, s.endX)));
    minY = Math.min(...segments.map((s) => Math.min(s.startY, s.endY)));
    maxY = Math.max(...segments.map((s) => Math.max(s.startY, s.endY)));

    for (const s of segments) {
      const dx = s.endX - s.startX;
      const dy = s.endY - s.startY;
      perimeter += Math.sqrt(dx * dx + dy * dy);
    }
  }

  const width = segments.length > 0 ? Number((maxX - minX).toFixed(4)) : 0;
  const height = segments.length > 0 ? Number((maxY - minY).toFixed(4)) : 0;
  const estimatedArea = Number((width * height).toFixed(4));
  const isClosed = checkSegmentsClosed(segments);

  return {
    target: currentTarget as Record<string, unknown>,
    layer: outlineLayer,
    exists: segments.length > 0,
    segmentCount: segments.length,
    bounds: {
      minX: Number(minX.toFixed(4)),
      minY: Number(minY.toFixed(4)),
      maxX: Number(maxX.toFixed(4)),
      maxY: Number(maxY.toFixed(4)),
      width,
      height
    },
    isClosed,
    estimatedArea,
    perimeter: Number(perimeter.toFixed(4)),
    segments: options.includeSegments !== false ? segments : [],
    ...(options.includeRaw ? { rawPrimitives } : {})
  };
}

/** Below 1 mil the width was most likely meant in mm. */
const thinLineNote = (lineWidth: number): string =>
  lineWidth < 1 ? ` The line is only ${lineWidth} mil wide: lineWidth is in mil, and 10 mil is about 0.254 mm.` : "";

export async function prepareBoardOutlineMutation(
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
      `Active document is '${currentTarget.documentType}'. Board outline mutations require an active PCB document.`
    );
  }

  const action = String(params.action ?? "set_rectangle").toLowerCase();
  const outlineLayer = await resolveBoardOutlineLayer(eda);
  const beforeSummary = await getBoardOutlineSummary(api);

  if (action === "set_rectangle" || action === "create") {
    const x = isNumber(params.x) ? Number(params.x) : 0;
    const y = isNumber(params.y) ? Number(params.y) : 0;
    const width = numeric(params.width);
    const height = numeric(params.height);

    if (width === undefined || width <= 0) {
      throw apiError("missing_parameters", "Board outline rectangle requires positive 'width'.");
    }
    if (height === undefined || height <= 0) {
      throw apiError("missing_parameters", "Board outline rectangle requires positive 'height'.");
    }

    const lineWidth = isNumber(params.lineWidth) ? Number(params.lineWidth) : 10;
    const clearExisting = params.clearExisting !== false;

    const requestedBounds = {
      minX: x,
      minY: y,
      maxX: x + width,
      maxY: y + height,
      width,
      height
    };

    const impact = `Sets rectangular board outline ${width}x${height} mil (${milToMm(width).toFixed(2)}x${milToMm(height).toFixed(2)} mm) at (${x}, ${y}) on layer ${outlineLayer.name} (clearing existing: ${clearExisting}).${thinLineNote(lineWidth)}`;
    const preview = {
      impact,
      scope: `document:${currentTarget.documentId ?? "active_pcb"}`,
      before: {
        exists: beforeSummary.exists,
        bounds: beforeSummary.bounds,
        segmentCount: beforeSummary.segmentCount,
        isClosed: beforeSummary.isClosed
      },
      requestedAfter: {
        exists: true,
        bounds: requestedBounds,
        segmentCount: 4,
        isClosed: true
      },
      changedKeys: ["bounds", "width", "height", "segmentCount", "isClosed"]
    };

    const record = extensionMutations.prepare({
      domain: "pcb",
      action: "setBoardOutline",
      target: currentTarget,
      operation: {
        action: "set_rectangle",
        x,
        y,
        width,
        height,
        lineWidth,
        clearExisting,
        layerId: outlineLayer.id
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
      action: "setBoardOutline",
      target: record.target,
      preview: record.preview,
      expiresAt: record.expiresAt
    };
  }

  if (action === "set_polygon") {
    const rawPoints = toArray(params.points);
    if (rawPoints.length < 3) {
      throw apiError("missing_parameters", "Board outline polygon requires 'points' array with at least 3 vertices.");
    }

    const points = rawPoints.map((p: any) => ({
      x: numeric(p?.x) ?? 0,
      y: numeric(p?.y) ?? 0
    }));

    const lineWidth = isNumber(params.lineWidth) ? Number(params.lineWidth) : 10;
    const clearExisting = params.clearExisting !== false;

    const minX = Math.min(...points.map((p) => p.x));
    const maxX = Math.max(...points.map((p) => p.x));
    const minY = Math.min(...points.map((p) => p.y));
    const maxY = Math.max(...points.map((p) => p.y));

    const requestedBounds = {
      minX,
      minY,
      maxX,
      maxY,
      width: Number((maxX - minX).toFixed(4)),
      height: Number((maxY - minY).toFixed(4))
    };

    const impact = `Sets polygonal board outline with ${points.length} vertices on layer ${outlineLayer.name} (clearing existing: ${clearExisting}).${thinLineNote(lineWidth)}`;
    const preview = {
      impact,
      scope: `document:${currentTarget.documentId ?? "active_pcb"}`,
      before: {
        exists: beforeSummary.exists,
        bounds: beforeSummary.bounds,
        segmentCount: beforeSummary.segmentCount,
        isClosed: beforeSummary.isClosed
      },
      requestedAfter: {
        exists: true,
        bounds: requestedBounds,
        segmentCount: points.length,
        isClosed: true
      },
      changedKeys: ["bounds", "vertices", "segmentCount", "isClosed"]
    };

    const record = extensionMutations.prepare({
      domain: "pcb",
      action: "setBoardOutline",
      target: currentTarget,
      operation: {
        action: "set_polygon",
        points,
        lineWidth,
        clearExisting,
        layerId: outlineLayer.id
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
      action: "setBoardOutline",
      target: record.target,
      preview: record.preview,
      expiresAt: record.expiresAt
    };
  }

  if (action === "clear") {
    if (!beforeSummary.exists || beforeSummary.segmentCount === 0) {
      throw apiError("no_effective_change", "Active board already has no board outline to clear.");
    }

    const impact = `Clears all ${beforeSummary.segmentCount} board outline segments from layer ${outlineLayer.name}.`;
    const preview = {
      impact,
      scope: `document:${currentTarget.documentId ?? "active_pcb"}`,
      before: {
        exists: true,
        bounds: beforeSummary.bounds,
        segmentCount: beforeSummary.segmentCount
      },
      requestedAfter: {
        exists: false,
        segmentCount: 0
      },
      changedKeys: ["cleared"]
    };

    const record = extensionMutations.prepare({
      domain: "pcb",
      action: "clearBoardOutline",
      target: currentTarget,
      operation: {
        action: "clear",
        layerId: outlineLayer.id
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
      action: "clearBoardOutline",
      target: record.target,
      preview: record.preview,
      expiresAt: record.expiresAt
    };
  }

  if (action === "modify_segment") {
    const primitiveId = String(params.primitiveId ?? "").trim();
    if (!primitiveId) {
      throw apiError("missing_parameters", "modify_segment action requires 'primitiveId'.");
    }

    const existingSeg = beforeSummary.segments.find((s) => s.primitiveId === primitiveId);
    if (!existingSeg) {
      throw apiError("segment_not_found", `Board outline segment "${primitiveId}" was not found.`);
    }

    const updates: Record<string, any> = {};
    if (isNumber(params.startX)) updates.startX = Number(params.startX);
    if (isNumber(params.startY)) updates.startY = Number(params.startY);
    if (isNumber(params.endX)) updates.endX = Number(params.endX);
    if (isNumber(params.endY)) updates.endY = Number(params.endY);
    if (isNumber(params.lineWidth)) updates.lineWidth = Number(params.lineWidth);

    if (Object.keys(updates).length === 0) {
      throw apiError("no_effective_change", "No coordinate or property changes provided for segment modification.");
    }

    const impact = `Modifies board outline segment ${primitiveId} with updates: ${JSON.stringify(updates)}.`;
    const preview = {
      impact,
      scope: `document:${currentTarget.documentId ?? "active_pcb"}`,
      before: {
        primitiveId,
        startX: existingSeg.startX,
        startY: existingSeg.startY,
        endX: existingSeg.endX,
        endY: existingSeg.endY
      },
      requestedAfter: {
        primitiveId,
        ...updates
      },
      changedKeys: Object.keys(updates)
    };

    const record = extensionMutations.prepare({
      domain: "pcb",
      action: "modifyBoardOutline",
      target: currentTarget,
      operation: {
        action: "modify_segment",
        primitiveId,
        updates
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
      action: "modifyBoardOutline",
      target: record.target,
      preview: record.preview,
      expiresAt: record.expiresAt
    };
  }

  throw apiError(
    "unsupported_action",
    `Unsupported board outline action '${action}'. Expected set_rectangle, set_polygon, clear, or modify_segment.`
  );
}

async function deleteOutlineSegments(eda: EasyEdaApi, segments: BoardOutlineSegment[]): Promise<void> {
  const lineIds = Array.from(
    new Set(
      segments
        .filter((s) => s.type === "line")
        .map((s) => s.primitiveId)
        .filter(Boolean)
    )
  );
  const arcIds = Array.from(
    new Set(
      segments
        .filter((s) => s.type === "arc")
        .map((s) => s.primitiveId)
        .filter(Boolean)
    )
  );
  const polyIds = Array.from(
    new Set(
      segments
        .filter((s) => s.type === "polyline")
        .map((s) => s.primitiveId)
        .filter(Boolean)
    )
  );

  if (lineIds.length > 0 && eda.pcb_PrimitiveLine?.delete) {
    await eda.pcb_PrimitiveLine.delete(lineIds);
  }
  if (arcIds.length > 0 && eda.pcb_PrimitiveArc?.delete) {
    await eda.pcb_PrimitiveArc.delete(arcIds);
  }
  if (polyIds.length > 0 && eda.pcb_PrimitivePolyline?.delete) {
    await eda.pcb_PrimitivePolyline.delete(polyIds);
  }
}

export async function executeBoardOutlineMutation(
  api: () => EasyEdaApi,
  op: Record<string, any>,
  _expectedBefore?: unknown
): Promise<{ executed: true; readback: Record<string, unknown> }> {
  const eda = api();
  const outlineLayer = await resolveBoardOutlineLayer(eda);

  if (op.action === "clear") {
    const existing = await getBoardOutlineSummary(api);
    if (existing.segments.length > 0) {
      await deleteOutlineSegments(eda, existing.segments);
    }

    const readback = await getBoardOutlineSummary(api);
    if (readback.segmentCount > 0) {
      throw apiError("readback_verification_failed", "Board outline segments still present after clear.");
    }

    return {
      executed: true,
      readback: {
        cleared: true,
        segmentCount: 0,
        verified: true
      }
    };
  }

  if (op.action === "set_rectangle" || op.action === "set_polygon") {
    // 2. Build vertices
    let points: { x: number; y: number }[];
    if (op.action === "set_rectangle") {
      const { x, y, width, height } = op;
      points = [
        { x, y },
        { x: x + width, y },
        { x: x + width, y: y + height },
        { x, y: y + height }
      ];
    } else {
      points = op.points;
    }

    // Create the new outline before removing the old one, so that a failure never leaves the board without one.
    const existing = op.clearExisting ? await getBoardOutlineSummary(api) : undefined;
    const source: Array<number | string> = [points[0].x, points[0].y, "L"];
    for (const point of [...points.slice(1), points[0]]) source.push(point.x, point.y);
    const created = await createPcbPolyline(eda, {
      layer: op.layerId ?? outlineLayer.id,
      source,
      lineWidth: op.lineWidth ?? 10
    });
    if (!created) {
      throw apiError("mutation_rejected", "EasyEDA Pro did not create the board outline. The previous one was kept.");
    }
    if (existing && existing.segments.length > 0) {
      await deleteOutlineSegments(eda, existing.segments);
    }

    // 4. Zoom to board outline if supported
    if (eda.pcb_Document?.zoomToBoardOutline) {
      await optionalCall(() => eda.pcb_Document.zoomToBoardOutline());
    }

    // 5. Readback verification
    const readback = await getBoardOutlineSummary(api);
    if (readback.segmentCount !== points.length) {
      throw apiError(
        "readback_verification_failed",
        `Board outline segment count mismatch. Expected ${points.length}, found ${readback.segmentCount}.`
      );
    }

    if (op.action === "set_rectangle") {
      const widthMatch = Math.abs(readback.bounds.width - op.width) <= 1;
      const heightMatch = Math.abs(readback.bounds.height - op.height) <= 1;
      if (!widthMatch || !heightMatch) {
        throw apiError(
          "readback_verification_failed",
          `Board outline dimensions mismatch. Expected ${op.width}x${op.height} mil, got ${readback.bounds.width}x${readback.bounds.height} mil.`
        );
      }
    }

    return {
      executed: true,
      readback: {
        bounds: readback.bounds,
        segmentCount: readback.segmentCount,
        isClosed: readback.isClosed,
        perimeter: readback.perimeter,
        verified: true
      }
    };
  }

  if (op.action === "modify_segment") {
    if (eda.pcb_PrimitivePolyline?.get && (await optionalCall(() => eda.pcb_PrimitivePolyline.get(op.primitiveId)))) {
      const { startX, startY, endX, endY, ...style } = op.updates;
      if ([startX, startY, endX, endY].some((value) => value !== undefined)) {
        throw apiError(
          "invalid_params",
          "This outline is one closed polyline. To change its shape, use set_rectangle or set_polygon."
        );
      }
      await eda.pcb_PrimitivePolyline.modify(op.primitiveId, style);
      const found = await eda.pcb_PrimitivePolyline.get(op.primitiveId);
      assertOutlineApplied(Array.isArray(found) ? found[0] : found, style);
      return { executed: true, readback: { primitiveId: op.primitiveId, updates: style, verified: true } };
    }
    if (!eda.pcb_PrimitiveLine?.modify) {
      throw apiError("unsupported_api", "EasyEDA Pro API method pcb_PrimitiveLine.modify is unavailable.");
    }

    await eda.pcb_PrimitiveLine.modify(op.primitiveId, op.updates);

    const readback = await getBoardOutlineSummary(api);
    const updated = readback.segments.find((s) => s.primitiveId === op.primitiveId);
    if (!updated) {
      throw apiError("readback_verification_failed", `Modified segment "${op.primitiveId}" not found in readback.`);
    }
    assertOutlineApplied(updated, op.updates);

    return {
      executed: true,
      readback: {
        primitiveId: op.primitiveId,
        updatedSegment: updated,
        verified: true
      }
    };
  }

  throw apiError("unsupported_action", `Unsupported execution action '${op.action}'.`);
}

/** The editor accepts some values without an error and then ignores them. */
function assertOutlineApplied(primitive: unknown, updates: Record<string, unknown>): void {
  if (!isRecord(primitive)) {
    throw apiError("readback_verification_failed", "The outline could not be read back after the change.");
  }
  const ignored = unappliedProperties(primitive, updates);
  if (ignored.length > 0) {
    throw apiError("readback_verification_failed", `EasyEDA Pro did not apply ${ignored.join(", ")} to the outline.`);
  }
}
