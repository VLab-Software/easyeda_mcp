import { apiError, optionalCall, sanitize, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { findComponentInPcb } from "../mutation/pcbComponentMutations.js";
import { readComponentTexts } from "../pcbComponentTexts.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

function normalizeItem(raw: any, kind: string): Record<string, unknown> {
  const item = sanitize(raw) as Record<string, unknown>;
  return {
    kind,
    primitiveId: item.primitiveId ?? item.id ?? item.uuid,
    layer: item.layer,
    x: item.x ?? item.startX,
    y: item.y ?? item.startY,
    text: item.text ?? item.content,
    net: item.net,
    locked: item.primitiveLock ?? item.locked ?? false,
    raw: item
  };
}

export function createPcbAdvancedHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  async function getPcbStackup(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const target = extractDocumentIdentity(documentInfo);
    if (params.target) {
      assertDocumentTargetMatch(params.target, target);
    }

    const layerApi = eda.pcb_Layer;
    if (!layerApi) {
      throw apiError("api_unavailable", "EasyEDA Pro API eda.pcb_Layer is unavailable in this context.");
    }

    const copperLayerCount = await optionalCall(() => layerApi.getTheNumberOfCopperLayers?.());
    const stackup = await optionalCall(() => layerApi.getStackup?.());
    const currentConfigName = await optionalCall(() => layerApi.getCurrentPhysicalStackingConfigurationName?.());
    const currentConfig = await optionalCall(() => layerApi.getCurrentPhysicalStackingConfiguration?.());
    const allConfigs =
      params.includeAllConfigurations === true
        ? await optionalCall(() => layerApi.getAllPhysicalStackingConfigurations?.())
        : undefined;
    const layers = await optionalCall(() => layerApi.getAllLayers?.());

    return {
      target,
      copperLayerCount: sanitize(copperLayerCount),
      stackupAvailable: stackup !== undefined || currentConfig !== undefined,
      currentConfigurationName: sanitize(currentConfigName),
      stackup: sanitize(stackup),
      currentConfiguration: sanitize(currentConfig),
      ...(allConfigs !== undefined ? { allConfigurations: sanitize(allConfigs) } : {}),
      layerCount: toArray(layers).length
    };
  }

  async function runPcbDfm(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const target = extractDocumentIdentity(documentInfo);
    if (params.target) {
      assertDocumentTargetMatch(params.target, target);
    }

    const dfmApi = eda.pcb_Dfm;
    if (!dfmApi) {
      return {
        available: false,
        reason: "eda.pcb_Dfm is unavailable in this EasyEDA Pro version (requires EDA v4.1.93+).",
        target
      };
    }

    const availability = await optionalCall(() => dfmApi.getDfmAvailability?.());
    if (availability && availability.available === false) {
      return {
        available: false,
        reason: availability.reason ?? "DFM checks are not enabled in this EasyEDA Pro build (private edition only).",
        availability: sanitize(availability),
        target
      };
    }

    const rulesList = params.includeRules !== false ? await optionalCall(() => dfmApi.getDfmRules?.()) : undefined;

    if (params.rulesOnly === true) {
      return {
        available: true,
        availability: sanitize(availability),
        rules: sanitize(rulesList),
        target
      };
    }

    if (typeof dfmApi.checkDfm !== "function") {
      return {
        available: false,
        reason: "eda.pcb_Dfm.checkDfm is unavailable in this EasyEDA Pro build.",
        rules: sanitize(rulesList),
        target
      };
    }

    const options =
      Array.isArray(params.rules) && params.rules.length > 0 ? { rules: params.rules.map(String) } : undefined;

    const startedAt = Date.now();
    const checkResult = await dfmApi.checkDfm(options);
    return {
      available: true,
      durationMs: Date.now() - startedAt,
      availability: sanitize(availability),
      ...(rulesList !== undefined ? { rules: sanitize(rulesList) } : {}),
      result: sanitize(checkResult),
      target
    };
  }

  async function getPcbAnnotations(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const target = extractDocumentIdentity(documentInfo);
    if (params.target) {
      assertDocumentTargetMatch(params.target, target);
    }

    const includeStrings = params.includeStrings !== false;
    const includeDimensions = params.includeDimensions !== false;
    const includeFills = params.includeFills !== false;
    const includeImages = params.includeImages !== false;
    const includeRaw = params.includeRaw === true;
    const limit = typeof params.limit === "number" ? Math.min(Math.max(1, params.limit), 1000) : 200;

    const stripRaw = (entry: Record<string, unknown>) => {
      if (includeRaw) return entry;
      const { raw: _raw, ...rest } = entry;
      return rest;
    };

    const strings = includeStrings
      ? toArray(await optionalCall(() => eda.pcb_PrimitiveString?.getAll?.(params.layer)))
          .slice(0, limit)
          .map((item) => stripRaw(normalizeItem(item, "string")))
      : [];

    const dimensions = includeDimensions
      ? toArray(await optionalCall(() => eda.pcb_PrimitiveDimension?.getAll?.(params.layer)))
          .slice(0, limit)
          .map((item) => stripRaw(normalizeItem(item, "dimension")))
      : [];

    const fills = includeFills
      ? toArray(await optionalCall(() => eda.pcb_PrimitiveFill?.getAll?.(params.layer, params.net)))
          .slice(0, limit)
          .map((item) => stripRaw(normalizeItem(item, "fill")))
      : [];

    const images = includeImages
      ? toArray(await optionalCall(() => eda.pcb_PrimitiveImage?.getAll?.(params.layer)))
          .slice(0, limit)
          .map((item) => stripRaw(normalizeItem(item, "image")))
      : [];

    const componentTexts =
      params.includeComponentTexts === true || params.component
        ? await readComponentTexts(eda, {
            componentId: params.component
              ? (await findComponentInPcb(api, String(params.component))).primitiveId
              : undefined,
            key: params.textKey,
            bounds: true,
            limit
          })
        : undefined;

    return {
      target,
      ...(componentTexts ? { componentTexts } : {}),
      counts: {
        ...(componentTexts ? { componentTexts: componentTexts.length } : {}),
        strings: strings.length,
        dimensions: dimensions.length,
        fills: fills.length,
        images: images.length
      },
      strings,
      dimensions,
      fills,
      images
    };
  }

  return {
    getPcbStackup,
    runPcbDfm,
    getPcbAnnotations
  };
}
