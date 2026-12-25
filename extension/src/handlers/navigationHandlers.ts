import { apiError, ensureApi, isNumber, normalizeBBox, optionalCall } from "../helpers.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

type Viewport = { left: number; right: number; top: number; bottom: number };

/**
 * On a PCB, EasyEDA Pro 4.1.128 ignores the region given to zoomToRegion and shows the whole board, and
 * navigateToRegion only pans. zoomTo does work, so the scale is worked out from the area it reports. It reports
 * that area in 10 mil on a PCB, so the unit is measured with a second call.
 */
async function fitRegion(eda: EasyEdaApi, left: number, right: number, top: number, bottom: number): Promise<boolean> {
  const control = eda.dmt_EditorControl;
  const width = Math.abs(right - left);
  const height = Math.abs(top - bottom);
  if (!control?.zoomTo || (width === 0 && height === 0)) return false;

  const x = (left + right) / 2;
  const y = (top + bottom) / 2;
  const probeScale = 400;
  const probeStep = 100;
  const first = (await optionalCall(() => control.zoomTo(x, y, probeScale))) as Viewport | false | undefined;
  const second = (await optionalCall(() => control.zoomTo(x + probeStep, y, probeScale))) as
    Viewport | false | undefined;
  if (!first || !second) return false;

  const unit = probeStep / (second.left - first.left);
  const visibleWidth = Math.abs(first.right - first.left) * unit;
  const visibleHeight = Math.abs(first.top - first.bottom) * unit;
  const margin = 0.9;
  const scale =
    probeScale * margin * Math.min(width ? visibleWidth / width : Infinity, height ? visibleHeight / height : Infinity);
  if (!Number.isFinite(scale) || scale <= 0) return false;
  return Boolean(await optionalCall(() => control.zoomTo(x, y, scale)));
}

export async function zoomToRegion(
  api: () => EasyEdaApi,
  left: number,
  right: number,
  top: number,
  bottom: number
): Promise<void> {
  const eda = api();
  if (await fitRegion(eda, left, right, top, bottom)) return;
  if (eda.dmt_EditorControl?.zoomToRegion) {
    if ((await eda.dmt_EditorControl.zoomToRegion(left, right, top, bottom)) !== false) return;
  }
  ensureApi("pcb_Document", "navigateToRegion", eda);
  await eda.pcb_Document.navigateToRegion(left, right, top, bottom);
}

export function createNavigationHandlers(
  api: () => EasyEdaApi,
  findComponentFn: (params: Record<string, any>) => Promise<Record<string, unknown>>
): Record<string, RpcHandler> {
  async function navigateComponent(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const result = await findComponentFn({ query: params.query, limit: 1 });
    const first = (result.matches as any[])?.[0];
    if (!first) {
      throw apiError("component_not_found", `No component matched "${params.query}".`);
    }

    const primitiveId = first.component.primitiveId ?? first.component.id ?? first.component.uuid;
    if (!primitiveId) {
      return {
        navigated: false,
        reason: "Matched component did not expose a primitive id.",
        match: first,
        betaApi: true
      };
    }

    const primitiveApi = first.source === "pcb" ? eda.pcb_Primitive : eda.sch_Primitive;
    const bbox = await optionalCall(() =>
      primitiveApi?.getPrimitivesBBox ? primitiveApi.getPrimitivesBBox([primitiveId]) : undefined
    );
    const region = normalizeBBox(bbox);
    if (region) {
      // Leave room around the component so that its surroundings are visible.
      const room = Math.max(Math.abs(region.right - region.left), Math.abs(region.top - region.bottom));
      const up = region.top >= region.bottom ? room : -room;
      await zoomToRegion(api, region.left - room, region.right + room, region.top + up, region.bottom - up);
    }

    return {
      navigated: Boolean(region),
      primitiveId,
      region,
      match: first,
      betaApi: true
    };
  }

  async function navigateRegion(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    if (isNumber(params.x) && isNumber(params.y)) {
      if (eda.pcb_Document?.navigateToCoordinates && !(isNumber(params.scaleRatio) && eda.dmt_EditorControl?.zoomTo)) {
        await eda.pcb_Document.navigateToCoordinates(params.x, params.y);
        return { navigated: true, mode: "coordinates", x: params.x, y: params.y };
      }
      if (eda.dmt_EditorControl?.zoomTo) {
        await eda.dmt_EditorControl.zoomTo(params.x, params.y, params.scaleRatio ?? 1);
        return { navigated: true, mode: "zoomTo", x: params.x, y: params.y, betaApi: true };
      }
    }

    for (const key of ["left", "right", "top", "bottom"]) {
      if (!isNumber(params[key])) {
        throw apiError("invalid_region", "Provide either x/y coordinates or left/right/top/bottom region values.");
      }
    }

    await zoomToRegion(api, params.left, params.right, params.top, params.bottom);
    return {
      navigated: true,
      mode: "region",
      region: {
        left: params.left,
        right: params.right,
        top: params.top,
        bottom: params.bottom
      },
      betaApi: true
    };
  }

  async function zoomBoard(): Promise<Record<string, unknown>> {
    const eda = api();
    ensureApi("pcb_Document", "zoomToBoardOutline", eda);
    await eda.pcb_Document.zoomToBoardOutline();
    return {
      zoomed: true,
      betaApi: true
    };
  }

  return {
    navigateComponent,
    navigateRegion,
    zoomBoard
  };
}
