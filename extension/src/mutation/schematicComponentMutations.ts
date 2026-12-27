import { modifyPart, toPartProperties } from "../partProperties.js";
import { findDevice } from "../deviceLookup.js";
import {
  apiError,
  ensureApi,
  extractFootprintName,
  isNumber,
  isRecord,
  numeric,
  optionalCall,
  stringOrUndefined,
  toArray
} from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "./mutationManager.js";
import type { EasyEdaApi } from "../types.js";
import type { MutationRecord } from "../../../src/mutation/contracts.js";

export type ResolvedComponent = {
  primitiveId: string;
  designator: string;
  componentType?: string;
  value?: string;
  footprint?: string;
  x: number;
  y: number;
  rotation?: number;
  mirror?: boolean;
  raw: Record<string, unknown>;
};

function readComponentState(raw: Record<string, unknown>, getters: string[], fields: string[]): unknown {
  for (const getter of getters) {
    const fn = raw[getter];
    if (typeof fn === "function") {
      try {
        const value = fn.call(raw);
        if (value !== undefined && value !== null) return value;
      } catch {
        // fallback to direct fields
      }
    }
  }
  for (const field of fields) {
    if (raw[field] !== undefined && raw[field] !== null) return raw[field];
  }
  return undefined;
}

function assertRegularComponentSubtype(comp: ResolvedComponent, action: "move" | "update"): void {
  const normalizedType = comp.componentType?.toLowerCase().trim();
  if (!normalizedType || normalizedType === "part" || normalizedType === "component") {
    return;
  }

  if (normalizedType === "netport" || normalizedType === "net_port" || normalizedType === "port") {
    throw apiError(
      "unsupported_component_subtype",
      `Primitive '${comp.primitiveId}' is a schematic net port (componentType: '${comp.componentType}'), not a regular component. EasyEDA Pro rejects sch_PrimitiveComponent.modify on non-component subtypes; use easyeda_prepare_schematic_port instead of component '${action}'.`
    );
  }

  throw apiError(
    "unsupported_component_subtype",
    `Primitive '${comp.primitiveId}' has componentType '${comp.componentType}', which is not a regular component. EasyEDA Pro only allows sch_PrimitiveComponent.modify on regular components.`
  );
}

export type ResolvedComponentPin = {
  primitiveId?: string;
  pinNumber: string;
  pinName: string;
  x: number;
  y: number;
  net?: string;
};

export async function readComponentPins(api: () => EasyEdaApi, primitiveId: string): Promise<ResolvedComponentPin[]> {
  const eda = api();
  if (!eda.sch_PrimitiveComponent?.getAllPinsByPrimitiveId || !primitiveId) return [];
  const rawPins = toArray(await optionalCall(() => eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId)));
  const pins: ResolvedComponentPin[] = [];
  for (const raw of rawPins) {
    if (!isRecord(raw)) continue;
    const x = numeric(readComponentState(raw, ["getState_X"], ["x"]));
    const y = numeric(readComponentState(raw, ["getState_Y"], ["y"]));
    if (x === undefined || y === undefined) continue;
    const pinNumber = String(
      readComponentState(raw, ["getState_PinNumber", "getState_Number"], ["pinNumber", "number", "pin"]) ?? ""
    ).trim();
    const pinName = String(
      readComponentState(raw, ["getState_PinName", "getState_Name"], ["pinName", "name"]) ?? ""
    ).trim();
    const pinId = readComponentState(raw, ["getState_PrimitiveId"], ["primitiveId", "id", "uuid"]);
    const net = readComponentState(raw, ["getState_Net"], ["net"]);
    pins.push({
      ...(pinId ? { primitiveId: String(pinId) } : {}),
      pinNumber: pinNumber || pinName,
      pinName: pinName || pinNumber,
      x,
      y,
      ...(net ? { net: String(net) } : {})
    });
  }
  return pins;
}

export async function findComponentInSchematic(api: () => EasyEdaApi, identifier: string): Promise<ResolvedComponent> {
  const eda = api();
  ensureApi("sch_PrimitiveComponent", "getAll", eda);
  const onActivePage = matchComponent(toArray(await eda.sch_PrimitiveComponent.getAll(undefined, false)), identifier);
  if (onActivePage) return onActivePage;

  // The editor rejects writes to a component of another sheet, with errors that do not say why.
  if (matchComponent(toArray(await eda.sch_PrimitiveComponent.getAll(undefined, true)), identifier)) {
    throw apiError(
      "component_on_other_page",
      `Schematic component "${identifier}" is on another sheet. Nothing was changed. Call easyeda_open_document for ` +
        "that sheet, then repeat this call."
    );
  }
  throw apiError("component_not_found", `Schematic component "${identifier}" was not found in the active schematic.`);
}

function matchComponent(rawComponents: unknown[], identifier: string): ResolvedComponent | undefined {
  const trimmed = identifier.trim();
  const upper = trimmed.toUpperCase();

  for (const raw of rawComponents) {
    if (!isRecord(raw)) continue;
    const primitiveId = String(
      readComponentState(raw, ["getState_PrimitiveId"], ["primitiveId", "id", "uuid"]) ?? ""
    ).trim();
    const designator = String(
      readComponentState(
        raw,
        ["getState_Designator", "getState_Name"],
        ["designator", "name", "displayName", "prefix"]
      ) ?? ""
    ).trim();

    if (primitiveId === trimmed || designator.toUpperCase() === upper) {
      const rawComponentType = readComponentState(raw, ["getState_ComponentType"], ["componentType"]);
      const componentType = rawComponentType !== undefined ? String(rawComponentType).trim() : undefined;
      const x = numeric(readComponentState(raw, ["getState_X"], ["x"])) ?? 0;
      const y = numeric(readComponentState(raw, ["getState_Y"], ["y"])) ?? 0;
      const rawValue =
        readComponentState(raw, ["getState_Value"], ["value"]) ??
        (readComponentState(raw, ["getState_OtherProperty"], ["otherProperty"]) as Record<string, unknown> | undefined)
          ?.Value ??
        readComponentState(raw, [], ["comment", "title"]);
      const value = rawValue !== undefined ? String(rawValue) : undefined;
      const rawFootprint = readComponentState(raw, ["getState_Footprint"], ["footprint", "package"]);
      const footprint = extractFootprintName(rawFootprint);
      const rotation = numeric(readComponentState(raw, ["getState_Rotation"], ["rotation"]));
      const rawMirror = readComponentState(raw, ["getState_Mirror"], ["mirror"]);
      const mirror = typeof rawMirror === "boolean" ? rawMirror : undefined;

      return {
        primitiveId,
        designator,
        componentType,
        value,
        footprint,
        x,
        y,
        rotation,
        mirror,
        raw
      };
    }
  }

  return undefined;
}

type SourceComponent = {
  footprint?: string;
  pins: Array<{ pinId: string; pinNumber: string; pinName: string; x: number; y: number }>;
};

/** Reads a component of the open sheet from the source data, which is addressed by project, schematic and sheet. */
async function readSourceComponent(
  eda: EasyEdaApi,
  comp: { primitiveId: string; designator?: string },
  known?: Record<string, string>
): Promise<{ identity: Record<string, string>; detail: SourceComponent }> {
  ensureApi("sch_SourcePrimitiveComponent", "get", eda);
  let identity = known;
  if (!identity) {
    const schematic = (await optionalCall(() => eda.dmt_Schematic?.getCurrentSchematicInfo?.())) as any;
    const page = (await optionalCall(() => eda.dmt_Schematic?.getCurrentSchematicPageInfo?.())) as any;
    if (!schematic?.parentProjectUuid || !schematic?.name || !page?.name) {
      throw apiError(
        "document_unresolved",
        "EasyEDA Pro did not report the project, schematic and sheet that are open."
      );
    }
    identity = { projectId: schematic.parentProjectUuid, schematicName: schematic.name, pageName: page.name };
  }
  const result = await eda.sch_SourcePrimitiveComponent.get({ ...identity, primitiveId: comp.primitiveId });
  if (!result?.ok) {
    throw apiError(
      "component_not_found",
      `${comp.designator || comp.primitiveId} could not be read on the open sheet: ${result?.error?.message ?? "no details"}`
    );
  }
  return {
    identity,
    detail: {
      footprint: stringOrUndefined(result.value?.properties?.Footprint),
      pins: toArray(result.value?.pins) as SourceComponent["pins"]
    }
  };
}

async function resolveReplacementDevice(
  eda: EasyEdaApi,
  device: unknown
): Promise<{ name: string; libraryUuid: string }> {
  let found: any = device;
  if (typeof device === "string") {
    if (!/^C\d+$/i.test(device.trim())) {
      throw apiError(
        "invalid_params",
        "For replaceDevice, 'device' is an LCSC part number (e.g. 'C25744') or an object with libraryUuid and uuid or name."
      );
    }
    ensureApi("lib_Device", "getByLcscIds", eda);
    found = toArray(await eda.lib_Device.getByLcscIds([device.trim().toUpperCase()]))[0];
  } else if (isRecord(device) && device.uuid && device.libraryUuid) {
    ensureApi("lib_Device", "get", eda);
    found = await eda.lib_Device.get(device.uuid, device.libraryUuid);
  }
  if (!found?.name || !found?.libraryUuid) {
    throw apiError("device_not_found", "The replacement device was not found in the library.");
  }
  return { name: String(found.name), libraryUuid: String(found.libraryUuid) };
}

async function prepareReplaceDevice(
  api: () => EasyEdaApi,
  params: Record<string, any>,
  target: ReturnType<typeof extractDocumentIdentity>
): Promise<Record<string, unknown>> {
  const eda = api();
  if (!params.component || !params.device) {
    throw apiError("invalid_params", "Fields 'component' and 'device' are required for replaceDevice.");
  }
  ensureApi("sch_SourcePrimitiveComponent", "replace", eda);
  const comp = await findComponentInSchematic(api, String(params.component));
  const { identity, detail } = await readSourceComponent(eda, comp);
  const device = await resolveReplacementDevice(eda, params.device);
  const label = comp.designator || comp.primitiveId;

  const record = extensionMutations.prepare({
    domain: "schematic",
    action: "replaceDevice",
    target,
    operation: {
      action: "replaceDevice",
      identity,
      primitiveId: comp.primitiveId,
      designator: comp.designator,
      device,
      before: detail
    },
    before: { designator: comp.designator, value: comp.value, footprint: comp.footprint, pins: detail.pins },
    requestedAfter: { device },
    changedKeys: ["device"],
    scope: `component:${label}`,
    impact: `Replaces the device of ${label} with "${device.name}", including its symbol and footprint. Sync to the PCB afterwards.`,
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

async function executeReplaceDevice(
  eda: EasyEdaApi,
  op: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const result = await eda.sch_SourcePrimitiveComponent.replace({
    ...op.identity,
    primitiveId: op.primitiveId,
    ...op.device
  });
  if (!result?.ok) {
    throw apiError(
      "mutation_rejected",
      `EasyEDA Pro did not replace ${op.designator}: ${result?.error?.message ?? "no details"}`
    );
  }
  const primitiveId = String(result.value?.primitiveId ?? op.primitiveId);
  const { detail } = await readSourceComponent(eda, { primitiveId, designator: op.designator }, op.identity);
  const changedPins = (op.before as SourceComponent).pins
    .filter((pin) => !detail.pins.some((now) => now.pinNumber === pin.pinNumber && now.x === pin.x && now.y === pin.y))
    .map((pin) => pin.pinNumber);
  return {
    executed: true,
    readback: {
      primitiveId,
      designator: result.value?.designator,
      device: op.device,
      footprintBefore: op.before.footprint,
      footprintAfter: detail.footprint,
      changedPins,
      ...(changedPins.length
        ? { warning: "These pins moved or no longer exist, so their wires may be disconnected. Check them." }
        : {})
    }
  };
}

/** The pins of a component carry no net, so a pin counts as connected when a wire passes through it. */
function pinNet(pin: ResolvedComponentPin | undefined, wires: unknown[]): string | undefined {
  if (!pin || pin.net) return pin?.net;
  for (const wire of wires) {
    if (!isRecord(wire)) continue;
    // A wire is one polyline of flat numbers, or a list of them.
    const raw = toArray(readComponentState(wire, ["getState_Line"], ["line"]));
    const lines = (Array.isArray(raw[0]) ? raw : [raw]) as number[][];
    for (const line of lines) {
      for (let i = 0; i + 3 < line.length; i += 2) {
        const [x1, y1, x2, y2] = line.slice(i, i + 4);
        const length = Math.hypot(x2 - x1, y2 - y1);
        const detour = Math.hypot(pin.x - x1, pin.y - y1) + Math.hypot(x2 - pin.x, y2 - pin.y) - length;
        if (detour < 0.001) return stringOrUndefined(readComponentState(wire, ["getState_Net"], ["net"])) ?? "wire";
      }
    }
  }
  return undefined;
}

async function prepareNoConnect(
  api: () => EasyEdaApi,
  params: Record<string, any>,
  target: ReturnType<typeof extractDocumentIdentity>
): Promise<Record<string, unknown>> {
  const eda = api();
  const pinNumbers = toArray(params.pins).map((pin) => String(pin).trim());
  if (!params.component || pinNumbers.length === 0 || pinNumbers.some((pin) => !pin)) {
    throw apiError("invalid_params", "Fields 'component' and 'pins' (pin numbers) are required for setNoConnect.");
  }
  ensureApi("sch_SourcePin", "setNoConnect", eda);

  const comp = await findComponentInSchematic(api, String(params.component));
  const { identity, detail } = await readSourceComponent(eda, comp);
  const sourcePins = detail.pins;
  const canvasPins = await readComponentPins(api, comp.primitiveId);
  const wires = toArray(await optionalCall(() => eda.sch_PrimitiveWire?.getAll?.()));
  const pins = [...new Set(pinNumbers)].map((number) => {
    const matches = sourcePins.filter((pin) => String(pin.pinNumber) === number);
    if (matches.length !== 1) {
      throw apiError(
        matches.length ? "ambiguous_pin" : "pin_not_found",
        `${comp.designator} has ${matches.length} pins with number "${number}". Pins: ${sourcePins.map((pin) => pin.pinNumber).join(", ")}`
      );
    }
    return {
      pinId: matches[0].pinId,
      pinNumber: number,
      pinName: matches[0].pinName,
      net: pinNet(
        canvasPins.find((pin) => pin.pinNumber === number),
        wires
      )
    };
  });

  const noConnect = params.noConnect !== false;
  const connected = noConnect ? pins.filter((pin) => pin.net) : [];
  if (connected.length > 0) {
    throw apiError(
      "pin_connected",
      `These pins of ${comp.designator} are on a net, so they cannot be marked as not connected: ${connected
        .map((pin) => `${pin.pinNumber} (${pin.net})`)
        .join(", ")}`
    );
  }

  const record = extensionMutations.prepare({
    domain: "schematic",
    action: "setNoConnect",
    target,
    operation: { action: "setNoConnect", identity, primitiveId: comp.primitiveId, pins, noConnect },
    before: { designator: comp.designator, pins },
    requestedAfter: { noConnect },
    changedKeys: ["noConnect"],
    scope: `component:${comp.designator || comp.primitiveId}`,
    impact: `${noConnect ? "Marks" : "Clears the no-connect mark of"} ${pins.length} pin(s) of ${comp.designator}${noConnect ? " as not connected" : ""}: ${pins.map((pin) => pin.pinNumber).join(", ")}.`,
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

async function executeNoConnect(
  eda: EasyEdaApi,
  op: Record<string, any>
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const done: string[] = [];
  for (const pin of op.pins) {
    const result = await eda.sch_SourcePin.setNoConnect({
      ...op.identity,
      primitiveId: op.primitiveId,
      pinId: pin.pinId,
      noConnect: op.noConnect
    });
    if (!result?.ok || result.value?.noConnect !== op.noConnect) {
      throw apiError(
        "mutation_rejected",
        `EasyEDA Pro did not change pin ${pin.pinNumber}: ${result?.error?.message ?? "no details"}. Pins already changed: ${done.join(", ") || "none"}.`
      );
    }
    done.push(pin.pinNumber);
  }

  // The canvas is refreshed about a second after the source data changes.
  let verified = false;
  for (let attempt = 0; attempt < 6 && !verified; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500));
    const canvasPins = toArray(
      await optionalCall(() => eda.sch_PrimitiveComponent?.getAllPinsByPrimitiveId?.(op.primitiveId))
    ) as any[];
    verified = done.every((number) =>
      canvasPins.some(
        (pin) =>
          String(readComponentState(pin, ["getState_PinNumber"], ["pinNumber"])) === number &&
          readComponentState(pin, ["getState_NoConnected"], ["noConnected"]) === op.noConnect
      )
    );
  }
  return {
    executed: true,
    readback: {
      primitiveId: op.primitiveId,
      pins: done,
      noConnect: op.noConnect,
      verified,
      ...(verified
        ? {}
        : { note: "EasyEDA Pro accepted the change, but the canvas does not show it yet. Run ERC to check." })
    }
  };
}

export async function prepareSchematicComponentMutation(
  api: () => EasyEdaApi,
  params: Record<string, any>
): Promise<Record<string, unknown>> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const currentTarget = extractDocumentIdentity(documentInfo);

  if (params.target) {
    assertDocumentTargetMatch(params.target, currentTarget);
  }

  if (currentTarget.documentType !== "schematic") {
    throw apiError(
      "invalid_target_type",
      `Active document is '${currentTarget.documentType}'. Schematic component mutations require an active schematic document.`
    );
  }

  const action = String(params.action ?? "").toLowerCase();

  if (action === "create") {
    if (!params.device) {
      throw apiError(
        "invalid_params",
        "Field 'device' (search query or device object) is required to create a component."
      );
    }
    if (!isNumber(params.x) || !isNumber(params.y)) {
      throw apiError("invalid_params", "Numeric coordinates 'x' and 'y' are required to place a component.");
    }

    const x = Number(params.x);
    const y = Number(params.y);
    const designator = params.designator ? String(params.designator).trim() : undefined;
    if (params.footprint !== undefined) toPartProperties({ footprint: params.footprint });
    const extra = toPartProperties({
      ...(isRecord(params.properties) ? params.properties : {}),
      ...(designator ? { designator } : {}),
      ...(params.value !== undefined ? { value: String(params.value).trim() } : {})
    });
    const device = typeof params.device === "string" ? await findDevice(eda, params.device) : params.device;
    const deviceName = String(device.name ?? params.device.name ?? "device_object");
    const rotation = isNumber(params.rotation) ? Number(params.rotation) : 0;
    const mirror = Boolean(params.mirror);

    const operation = {
      action: "createComponent",
      device,
      x,
      y,
      designator,
      properties: extra,
      subPartName: params.subPartName ? String(params.subPartName) : undefined,
      rotation,
      mirror,
      addIntoBom: params.addIntoBom !== false,
      addIntoPcb: params.addIntoPcb !== false
    };

    const before = {
      target: currentTarget,
      timestamp: new Date().toISOString()
    };

    const preview = {
      before: { device: null, x: null, y: null },
      requestedAfter: {
        device: deviceName,
        ...(typeof params.device === "string" ? { searchedFor: params.device } : {}),
        x,
        y,
        designator,
        ...extra,
        rotation,
        mirror
      },
      changedKeys: ["device", "x", "y", ...Object.keys(extra)],
      scope: `document:${currentTarget.documentId ?? "active"}`,
      impact: `Creates new component at (${x}, ${y}) with device "${deviceName}"${typeof params.device === "string" ? ` (found for "${params.device}")` : ""}${designator ? ` designator ${designator}` : ""}.`
    };

    const record = extensionMutations.prepare({
      domain: "schematic",
      action: "createComponent",
      target: currentTarget,
      operation,
      before,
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

  if (action === "move") {
    const componentId = String(params.component ?? "").trim();
    if (!componentId) {
      throw apiError(
        "invalid_params",
        "Field 'component' (designator or primitiveId) is required to move a component."
      );
    }

    const comp = await findComponentInSchematic(api, componentId);
    assertRegularComponentSubtype(comp, "move");
    let targetX: number;
    let targetY: number;

    if (isNumber(params.x) && isNumber(params.y)) {
      targetX = Number(params.x);
      targetY = Number(params.y);
    } else if (isNumber(params.dx) && isNumber(params.dy)) {
      targetX = comp.x + Number(params.dx);
      targetY = comp.y + Number(params.dy);
    } else {
      throw apiError(
        "invalid_params",
        "Provide either absolute coordinates ('x', 'y') or relative deltas ('dx', 'dy')."
      );
    }

    const operation = {
      action: "moveComponent",
      primitiveId: comp.primitiveId,
      designator: comp.designator,
      fromX: comp.x,
      fromY: comp.y,
      toX: targetX,
      toY: targetY
    };

    const before = {
      primitiveId: comp.primitiveId,
      designator: comp.designator,
      x: comp.x,
      y: comp.y
    };

    const preview = {
      before: { x: comp.x, y: comp.y },
      requestedAfter: { x: targetX, y: targetY },
      changedKeys: ["x", "y"],
      scope: `component:${comp.designator || comp.primitiveId}`,
      impact: `Moves component ${comp.designator || comp.primitiveId} from (${comp.x}, ${comp.y}) to (${targetX}, ${targetY}).`
    };

    const record = extensionMutations.prepare({
      domain: "schematic",
      action: "moveComponent",
      target: currentTarget,
      operation,
      before,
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

  if (action === "update") {
    const componentId = String(params.component ?? "").trim();
    if (!componentId) {
      throw apiError(
        "invalid_params",
        "Field 'component' (designator or primitiveId) is required to update a component."
      );
    }

    const comp = await findComponentInSchematic(api, componentId);
    assertRegularComponentSubtype(comp, "update");
    const requested: Record<string, unknown> = isRecord(params.properties) ? { ...params.properties } : {};

    if (params.designator !== undefined) requested.designator = String(params.designator).trim();
    if (params.value !== undefined) requested.value = String(params.value).trim();
    if (params.footprint !== undefined) requested.footprint = String(params.footprint).trim();
    if (isNumber(params.rotation)) requested.rotation = Number(params.rotation);
    if (typeof params.mirror === "boolean") requested.mirror = params.mirror;

    const properties = toPartProperties(requested);
    const changedKeys = Object.keys(requested);
    if (changedKeys.length === 0) {
      throw apiError("invalid_params", "No properties provided to update.");
    }

    const operation = {
      action: "updateComponent",
      primitiveId: comp.primitiveId,
      designator: comp.designator,
      properties
    };

    const before: Record<string, unknown> = {
      primitiveId: comp.primitiveId,
      designator: comp.designator,
      value: comp.value,
      footprint: comp.footprint,
      rotation: comp.rotation,
      mirror: comp.mirror
    };

    const requestedAfter: Record<string, unknown> = {
      ...before,
      ...properties
    };

    const preview = {
      before,
      requestedAfter,
      changedKeys,
      scope: `component:${comp.designator || comp.primitiveId}`,
      impact: `Updates properties [${changedKeys.join(", ")}] on component ${comp.designator || comp.primitiveId}.`
    };

    const record = extensionMutations.prepare({
      domain: "schematic",
      action: "updateComponent",
      target: currentTarget,
      operation,
      before,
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

  if (action === "delete") {
    const componentId = String(params.component ?? "").trim();
    if (!componentId) {
      throw apiError(
        "invalid_params",
        "Field 'component' (designator or primitiveId) is required to delete a component."
      );
    }

    const comp = await findComponentInSchematic(api, componentId);

    const operation = {
      action: "deleteComponent",
      primitiveId: comp.primitiveId,
      designator: comp.designator
    };

    const before = {
      primitiveId: comp.primitiveId,
      designator: comp.designator,
      x: comp.x,
      y: comp.y,
      value: comp.value,
      footprint: comp.footprint
    };

    const preview = {
      before,
      requestedAfter: null,
      changedKeys: ["deleted"],
      scope: `component:${comp.designator || comp.primitiveId}`,
      impact: `Deletes component ${comp.designator || comp.primitiveId} (${comp.primitiveId}) from the schematic.`
    };

    const record = extensionMutations.prepare({
      domain: "schematic",
      action: "deleteComponent",
      target: currentTarget,
      operation,
      before,
      requestedAfter: null,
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

  if (action === "createshortcircuitflag" || action === "create_short_circuit_flag") {
    if (!isNumber(params.x) || !isNumber(params.y)) {
      throw apiError("invalid_params", "Numeric coordinates 'x' and 'y' are required for createShortCircuitFlag.");
    }
    const x = Number(params.x);
    const y = Number(params.y);
    const rotation = isNumber(params.rotation) ? Number(params.rotation) : 0;
    const mirror = Boolean(params.mirror);

    const operation = {
      action: "createShortCircuitFlag",
      x,
      y,
      rotation,
      mirror
    };
    const record = extensionMutations.prepare({
      domain: "schematic",
      action: "createShortCircuitFlag",
      target: currentTarget,
      operation,
      before: { target: currentTarget, timestamp: new Date().toISOString() },
      requestedAfter: { x, y, rotation, mirror },
      changedKeys: ["x", "y", "rotation", "mirror"],
      scope: `document:${currentTarget.documentId ?? "active"}`,
      impact: `Places a short-circuit flag at (${x}, ${y}).`,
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

  if (action === "setnoconnect") {
    return prepareNoConnect(api, params, currentTarget);
  }

  if (action === "replacedevice") {
    return prepareReplaceDevice(api, params, currentTarget);
  }

  if (action === "createcbbsymbol" || action === "create_cbb_symbol") {
    const cbb = params.cbb ?? params.device;
    if (!cbb) {
      throw apiError("invalid_params", "Field 'cbb' (or 'device') is required for createCbbSymbol.");
    }
    if (!isNumber(params.x) || !isNumber(params.y)) {
      throw apiError("invalid_params", "Numeric coordinates 'x' and 'y' are required for createCbbSymbol.");
    }
    const x = Number(params.x);
    const y = Number(params.y);
    const rotation = isNumber(params.rotation) ? Number(params.rotation) : 0;
    const mirror = Boolean(params.mirror);

    const operation = {
      action: "createCbbSymbol",
      cbb,
      x,
      y,
      rotation,
      mirror
    };
    const record = extensionMutations.prepare({
      domain: "schematic",
      action: "createCbbSymbol",
      target: currentTarget,
      operation,
      before: { target: currentTarget, timestamp: new Date().toISOString() },
      requestedAfter: { cbb: typeof cbb === "string" ? cbb : "cbb_object", x, y, rotation, mirror },
      changedKeys: ["cbb", "x", "y"],
      scope: `document:${currentTarget.documentId ?? "active"}`,
      impact: `Places a Circuit Building Block (CBB) reuse symbol at (${x}, ${y}).`,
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

  throw apiError(
    "unsupported_action",
    `Unsupported schematic component mutation action "${action}". Use 'create', 'move', 'update', 'delete', 'replaceDevice', 'setNoConnect', 'createShortCircuitFlag', or 'createCbbSymbol'.`
  );
}

export async function executeSchematicComponentMutation(
  record: MutationRecord,
  api: () => EasyEdaApi
): Promise<{ executed: boolean; readback: Record<string, unknown> }> {
  const eda = api();
  const op = record.operation as Record<string, any>;

  if (op.action === "createComponent") {
    ensureApi("sch_PrimitiveComponent", "create", eda);

    const comp = await eda.sch_PrimitiveComponent.create(
      op.device,
      op.x,
      op.y,
      op.subPartName,
      op.rotation,
      op.mirror,
      op.addIntoBom,
      op.addIntoPcb
    );

    const createdPrimitiveId =
      comp?.getState_PrimitiveId?.() ??
      comp?.primitiveId ??
      comp?.id ??
      comp?.uuid ??
      (typeof comp === "string" ? comp : undefined);

    if (!createdPrimitiveId) {
      throw apiError("creation_failed", "Component create call completed without returning a valid primitive ID.");
    }

    if (Object.keys(op.properties ?? {}).length > 0) {
      try {
        await modifyPart(eda, createdPrimitiveId, op.properties);
      } catch (error) {
        throw apiError(
          "readback_verification_failed",
          `The part was placed as ${createdPrimitiveId} and is still there, but: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    // Readback verification
    let readbackComp: ResolvedComponent | undefined;
    try {
      readbackComp = await findComponentInSchematic(api, createdPrimitiveId);
    } catch {
      // If findComponentInSchematic doesn't find it yet, check eda.sch_PrimitiveComponent.get
      if (eda.sch_PrimitiveComponent.get) {
        const raw = await eda.sch_PrimitiveComponent.get(createdPrimitiveId);
        if (raw) {
          readbackComp = {
            primitiveId: createdPrimitiveId,
            designator: String(raw.designator ?? raw.name ?? op.designator ?? ""),
            x: numeric(raw.x) ?? op.x,
            y: numeric(raw.y) ?? op.y,
            raw
          };
        }
      }
    }

    if (!readbackComp) {
      throw apiError(
        "readback_verification_failed",
        `Component ${createdPrimitiveId} could not be verified on readback.`
      );
    }

    const pins = await readComponentPins(api, readbackComp.primitiveId);

    return {
      executed: true,
      readback: {
        primitiveId: readbackComp.primitiveId,
        designator: readbackComp.designator,
        x: readbackComp.x,
        y: readbackComp.y,
        ...(pins.length > 0 ? { pins } : {}),
        verified: true
      }
    };
  }

  if (op.action === "moveComponent") {
    ensureApi("sch_PrimitiveComponent", "modify", eda);
    await eda.sch_PrimitiveComponent.modify(op.primitiveId, { x: op.toX, y: op.toY });

    // Readback verification
    const readback = await findComponentInSchematic(api, op.primitiveId);
    const verified = readback.x === op.toX && readback.y === op.toY;
    if (!verified) {
      throw apiError(
        "readback_verification_failed",
        `Move readback position mismatch: expected (${op.toX}, ${op.toY}), got (${readback.x}, ${readback.y}).`
      );
    }

    const pins = await readComponentPins(api, readback.primitiveId);

    return {
      executed: true,
      readback: {
        primitiveId: readback.primitiveId,
        designator: readback.designator,
        x: readback.x,
        y: readback.y,
        ...(pins.length > 0 ? { pins } : {}),
        verified: true
      }
    };
  }

  if (op.action === "updateComponent") {
    ensureApi("sch_PrimitiveComponent", "modify", eda);
    await modifyPart(eda, op.primitiveId, op.properties);

    // Readback verification
    const readback = await findComponentInSchematic(api, op.primitiveId);
    if (op.properties.designator && readback.designator !== op.properties.designator) {
      throw apiError(
        "readback_verification_failed",
        `Designator update mismatch: expected '${op.properties.designator}', got '${readback.designator}'.`
      );
    }

    return {
      executed: true,
      readback: {
        primitiveId: readback.primitiveId,
        designator: readback.designator,
        properties: op.properties,
        verified: true
      }
    };
  }

  if (op.action === "deleteComponent") {
    ensureApi("sch_PrimitiveComponent", "delete", eda);
    await eda.sch_PrimitiveComponent.delete([op.primitiveId]);

    // Readback verification: ensure primitive no longer exists
    let exists: boolean;
    try {
      await findComponentInSchematic(api, op.primitiveId);
      exists = true;
    } catch {
      exists = false;
    }

    if (exists) {
      throw apiError("readback_verification_failed", `Component ${op.primitiveId} still exists after delete call.`);
    }

    return {
      executed: true,
      readback: {
        primitiveId: op.primitiveId,
        designator: op.designator,
        deleted: true,
        verified: true
      }
    };
  }

  if (op.action === "createShortCircuitFlag") {
    ensureApi("sch_PrimitiveComponent", "createShortCircuitFlag", eda);
    const created = await eda.sch_PrimitiveComponent.createShortCircuitFlag(op.x, op.y, op.rotation, op.mirror);
    const primitiveId = created?.getState_PrimitiveId?.() ?? created?.primitiveId ?? created?.id ?? created?.uuid;
    return {
      executed: created !== false && created !== undefined,
      readback: {
        action: "createShortCircuitFlag",
        primitiveId,
        x: op.x,
        y: op.y,
        rotation: op.rotation,
        mirror: op.mirror
      }
    };
  }

  if (op.action === "setNoConnect") {
    return executeNoConnect(eda, op);
  }

  if (op.action === "replaceDevice") {
    return executeReplaceDevice(eda, op);
  }

  if (op.action === "createCbbSymbol") {
    ensureApi("sch_PrimitiveComponent", "createCbbSymbol", eda);
    const created = await eda.sch_PrimitiveComponent.createCbbSymbol(op.cbb, op.x, op.y, op.rotation, op.mirror);
    const primitiveId = created?.getState_PrimitiveId?.() ?? created?.primitiveId ?? created?.id ?? created?.uuid;
    return {
      executed: created !== false && created !== undefined,
      readback: {
        action: "createCbbSymbol",
        primitiveId,
        x: op.x,
        y: op.y,
        rotation: op.rotation,
        mirror: op.mirror
      }
    };
  }

  throw apiError("unsupported_action", `Unsupported schematic operation action "${op.action}".`);
}
