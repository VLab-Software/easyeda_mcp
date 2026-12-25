import { collectNativeNetlist } from "./nativeNetlist.js";
import { parseProtel2 } from "../../../src/schematic/nativeNetlist.js";
import {
  assertSnapshotFresh,
  buildSchematicSnapshot,
  findUnconnectedPins,
  getComponentPins,
  listSchematicComponents,
  traceComponent,
  traceNet,
  validateSchematicArea,
  verifyConnections,
  type RawSchematicData,
  type SchematicSnapshot
} from "../../../src/schematic/analysis.js";
import { assertDocumentTargetMatch, extractDocumentIdentity, type DocumentIdentity } from "../identity.js";
import {
  apiError,
  ensureApi,
  optionalCall,
  sanitize,
  simplifyPrimitive,
  stringOrUndefined,
  toArray
} from "../helpers.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";
import { fetchSchematicPortsBusesReport } from "../mutation/schematicPortBusMutations.js";
import { collectTabsFromTree } from "./documentHandlers.js";
import { getPcbComponents, getPcbNetNames } from "./pcbHandlers.js";

export async function getSchematicComponents(api: () => EasyEdaApi): Promise<unknown[]> {
  ensureApi("sch_PrimitiveComponent", "getAll", api());
  return toArray(await api().sch_PrimitiveComponent.getAll(undefined, true));
}

export async function collectSchematicSnapshot(
  api: () => EasyEdaApi,
  options: { includeRaw: boolean; allPages: boolean; expectedTarget?: Partial<DocumentIdentity> }
): Promise<SchematicSnapshot> {
  const eda = api();
  const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
  const target = extractDocumentIdentity(documentInfo, undefined, "native_api");

  if (options.expectedTarget) {
    assertDocumentTargetMatch(options.expectedTarget, target);
  }

  ensureApi("sch_PrimitiveComponent", "getAll", eda);
  const components = toArray(await eda.sch_PrimitiveComponent.getAll(undefined, options.allPages));
  const pinsByComponent: Record<string, unknown[]> = {};

  if (eda.sch_PrimitiveComponent?.getAllPinsByPrimitiveId) {
    for (const component of components) {
      const componentRecord = component && typeof component === "object" ? (component as Record<string, unknown>) : {};
      const primitiveId = stringOrUndefined(componentRecord.primitiveId ?? componentRecord.id ?? componentRecord.uuid);
      if (!primitiveId) {
        continue;
      }
      const pins = await optionalCall(() => eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId));
      pinsByComponent[primitiveId] = toArray(pins);
    }
  }

  const rawData: RawSchematicData = {
    target,
    source: "native_api",
    capturedAt: target.capturedAt,
    components,
    pinsByComponent,
    wires: await optionalCall(() => (eda.sch_PrimitiveWire?.getAll ? eda.sch_PrimitiveWire.getAll() : [])),
    texts: await optionalCall(() => (eda.sch_PrimitiveText?.getAll ? eda.sch_PrimitiveText.getAll() : [])),
    includeRaw: options.includeRaw,
    nativeNetlist: await collectNativeNetlist(eda, options.allPages)
  };
  const afterInfo = await eda.dmt_SelectControl.getCurrentDocumentInfo();
  assertDocumentTargetMatch(target, extractDocumentIdentity(afterInfo, undefined, "native_api"));
  const snapshot = buildSchematicSnapshot(rawData);
  const missing = options.allPages ? await findUnopenedPages(eda) : [];
  if (missing.length > 0) {
    snapshot.warnings.push(
      `EasyEDA Pro only reads sheets that are open. Not included: ${missing.join(", ")}. Open them with ` +
        "easyeda_open_document and repeat the call."
    );
  }
  return snapshot;
}

async function findUnopenedPages(eda: EasyEdaApi): Promise<string[]> {
  const pages = toArray(
    await optionalCall(() => eda.dmt_Schematic?.getCurrentSchematicAllSchematicPagesInfo?.())
  ) as Array<{ uuid?: string; name?: string }>;
  const tree = await optionalCall(() => eda.dmt_EditorControl?.getSplitScreenTree?.());
  if (!tree) return [];
  const open = new Set(collectTabsFromTree(tree).map((tab) => tab.documentUuid));
  return pages.filter((page) => page.uuid && !open.has(page.uuid)).map((page) => page.name ?? String(page.uuid));
}

export function createSchematicHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  let cachedSnapshot: SchematicSnapshot | undefined;

  async function getOrFetchSnapshot(params: Record<string, any>, includeRawDefault = true): Promise<SchematicSnapshot> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const currentTarget = extractDocumentIdentity(documentInfo, undefined, "native_api");

    if (params.snapshotId && cachedSnapshot && cachedSnapshot.snapshotId === params.snapshotId) {
      assertSnapshotFresh(cachedSnapshot, { currentTarget, maxAgeMs: 5 * 60_000 });
      return cachedSnapshot;
    }

    if (params.expectedTarget) {
      assertDocumentTargetMatch(params.expectedTarget, currentTarget);
    }

    const fresh = await collectSchematicSnapshot(api, {
      includeRaw: params.includeRaw ?? includeRawDefault,
      allPages: params.allPages !== false,
      expectedTarget: params.expectedTarget
    });
    cachedSnapshot = fresh;
    return fresh;
  }

  async function schematicSnapshot(params: Record<string, any>): Promise<SchematicSnapshot> {
    return getOrFetchSnapshot(params, params.includeRaw !== false);
  }

  async function listSchematicComponentsTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const snapshot = await getOrFetchSnapshot(params, params.includeRaw === true);
    const components = listSchematicComponents(snapshot, stringOrUndefined(params.query), Number(params.limit ?? 100));
    return {
      snapshotId: snapshot.snapshotId,
      target: snapshot.target,
      completeness: snapshot.completeness,
      source: snapshot.source,
      capturedAt: snapshot.capturedAt,
      components,
      count: components.length,
      totalComponents: snapshot.counts.components,
      confidence: snapshot.confidence,
      warnings: snapshot.warnings,
      betaApi: true
    };
  }

  async function getComponentPinsTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const snapshot = await getOrFetchSnapshot(params, params.includeRaw === true);
    const result = getComponentPins(snapshot, String(params.query ?? ""));
    return {
      snapshotId: snapshot.snapshotId,
      target: snapshot.target,
      completeness: snapshot.completeness,
      source: snapshot.source,
      capturedAt: snapshot.capturedAt,
      ...result,
      betaApi: true
    };
  }

  function requireNetName(params: Record<string, any>): string {
    const name = String(params.net ?? params.query ?? "").trim();
    if (!name) {
      throw apiError("missing_net", "net is required to trace a schematic net.");
    }
    return name;
  }

  async function traceNetTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const snapshot = await getOrFetchSnapshot(params, params.includeRaw === true);
    const result = traceNet(snapshot, requireNetName(params));
    return {
      snapshotId: snapshot.snapshotId,
      target: snapshot.target,
      completeness: snapshot.completeness,
      source: snapshot.source,
      capturedAt: snapshot.capturedAt,
      ...result,
      betaApi: true
    };
  }

  async function traceComponentTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const snapshot = await getOrFetchSnapshot(params, params.includeRaw === true);
    const result = traceComponent(snapshot, String(params.query ?? ""));
    return {
      snapshotId: snapshot.snapshotId,
      target: snapshot.target,
      completeness: snapshot.completeness,
      source: snapshot.source,
      capturedAt: snapshot.capturedAt,
      ...result,
      betaApi: true
    };
  }

  async function findUnconnectedPinsTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const snapshot = await getOrFetchSnapshot(params, params.includeRaw === true);
    const result = findUnconnectedPins(snapshot, {
      includePowerPins: params.includePowerPins !== false,
      limit: Number(params.limit ?? 100)
    });
    return {
      snapshotId: snapshot.snapshotId,
      target: snapshot.target,
      completeness: snapshot.completeness,
      source: snapshot.source,
      capturedAt: snapshot.capturedAt,
      ...result,
      betaApi: true
    };
  }

  async function validateSchematicAreaTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const snapshot = await getOrFetchSnapshot(params, params.includeRaw === true);
    const result = validateSchematicArea(snapshot, {
      components: Array.isArray(params.components) ? params.components.map(String) : undefined,
      nets: Array.isArray(params.nets) ? params.nets.map(String) : undefined,
      includeGlobalChecks: params.includeGlobalChecks !== false
    });
    return {
      snapshotId: snapshot.snapshotId,
      target: snapshot.target,
      completeness: snapshot.completeness,
      source: snapshot.source,
      capturedAt: snapshot.capturedAt,
      ...result,
      snapshotCounts: snapshot.counts,
      snapshotWarnings: snapshot.warnings,
      betaApi: true
    };
  }

  async function verifyConnectionsTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const snapshot = await getOrFetchSnapshot(params, params.includeRaw === true);
    const result = verifyConnections(snapshot, Array.isArray(params.checks) ? params.checks : [], {
      maxHops: Number(params.maxHops ?? 4)
    });
    return {
      snapshotId: snapshot.snapshotId,
      target: snapshot.target,
      completeness: snapshot.completeness,
      source: snapshot.source,
      capturedAt: snapshot.capturedAt,
      ...result,
      snapshotCounts: snapshot.counts,
      snapshotWarnings: snapshot.warnings,
      betaApi: true
    };
  }

  async function findComponent(params: Record<string, any>): Promise<Record<string, unknown>> {
    const query = String(params.query ?? "").toLowerCase();
    const limit = Number(params.limit ?? 20);
    const pcb = (await optionalCall(() => getPcbComponents(api))) ?? [];
    const schematic = (await optionalCall(() => getSchematicComponents(api))) ?? [];
    const all = [
      ...toArray(pcb).map((item) => ({ source: "pcb", item })),
      ...toArray(schematic).map((item) => ({ source: "schematic", item }))
    ];
    const matches = all.filter(({ item }) => JSON.stringify(item).toLowerCase().includes(query)).slice(0, limit);

    return {
      query,
      count: matches.length,
      matches: matches.map(({ source, item }) => ({ source, component: simplifyPrimitive(item) })),
      betaApi: true
    };
  }

  async function findNet(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const query = String(params.query ?? "").toLowerCase();
    const limit = Number(params.limit ?? 20);
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const currentTarget = extractDocumentIdentity(documentInfo, undefined, "native_api");

    const nets: Array<{
      name: string;
      source: "native_schematic" | "native_pcb" | "inferred_schematic";
      detail?: unknown;
      length?: unknown;
    }> = [];

    // Query native schematic nets if available
    if (eda.sch_Net && (eda.sch_Net.getAllNetsName || eda.sch_Net.getAllNetName || eda.sch_Net.getAllNets)) {
      const rawSchNets: unknown[] = toArray(
        eda.sch_Net.getAllNetsName
          ? await optionalCall(() => eda.sch_Net.getAllNetsName())
          : eda.sch_Net.getAllNetName
            ? await optionalCall(() => eda.sch_Net.getAllNetName())
            : await optionalCall(() => eda.sch_Net.getAllNets())
      );
      for (const item of rawSchNets) {
        const name = typeof item === "string" ? item : String((item as any)?.name ?? (item as any)?.net ?? "");
        if (name && name.toLowerCase().includes(query)) {
          nets.push({
            name,
            source: "native_schematic",
            detail: sanitize(item)
          });
          if (nets.length >= limit) break;
        }
      }
    }

    // Fallback 1: native Protel2 netlist when sch_Net.getAllNetsName() returns no matches on a schematic
    if (nets.length < limit && currentTarget.documentType === "schematic") {
      const nativeData = await optionalCall(() => collectNativeNetlist(eda, false));
      if (nativeData?.status === "available" && nativeData.text) {
        try {
          const parsed = parseProtel2(nativeData.text);
          for (const [netName, members] of parsed) {
            const cleanName = netName.trim();
            if (cleanName && cleanName.toLowerCase().includes(query) && !nets.some((n) => n.name === cleanName)) {
              nets.push({
                name: cleanName,
                source: "native_schematic",
                detail: {
                  source: "native_netlist",
                  memberCount: members.length,
                  members: members.slice(0, 20)
                }
              });
              if (nets.length >= limit) break;
            }
          }
        } catch {
          // Fall through to snapshot inference
        }
      }
    }

    // Fallback 2: if native sch_Net and Protel2 returned fewer than limit matches, search snapshot-inferred nets
    if (nets.length < limit && currentTarget.documentType === "schematic" && eda.sch_PrimitiveComponent?.getAll) {
      const snapshot = await optionalCall(() => getOrFetchSnapshot({ allPages: true, includeRaw: false }, false));
      if (snapshot?.nets) {
        for (const net of snapshot.nets) {
          if (net.name.toLowerCase().includes(query) && !nets.some((n) => n.name === net.name)) {
            nets.push({
              name: net.name,
              source: "inferred_schematic",
              detail: {
                confidence: net.confidence,
                pinCount: net.inferredConnectivity?.pinCount ?? net.connectedPins.length,
                wireCount: net.inferredConnectivity?.wireCount ?? net.wires.length,
                labelCount: net.inferredConnectivity?.labelCount ?? net.labels.length
              }
            });
            if (nets.length >= limit) break;
          }
        }
      }
    }

    // Query PCB nets if limit permits
    if (nets.length < limit) {
      const pcbNetNames = toArray(await optionalCall(() => getPcbNetNames(api)))
        .filter((name) => String(name).toLowerCase().includes(query))
        .slice(0, limit - nets.length);

      for (const name of pcbNetNames) {
        const strName = String(name);
        if (!nets.some((n) => n.name === strName)) {
          const detail = await optionalCall(() => (eda.pcb_Net?.getNet ? eda.pcb_Net.getNet(strName) : undefined));
          const length = await optionalCall(() =>
            eda.pcb_Net?.getNetLength ? eda.pcb_Net.getNetLength(strName) : undefined
          );
          nets.push({
            name: strName,
            source: "native_pcb",
            detail: sanitize(detail),
            length
          });
        }
      }
    }

    return {
      query,
      count: nets.length,
      nets,
      target: currentTarget,
      betaApi: true
    };
  }

  async function getSchematicNetsTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const currentTarget = extractDocumentIdentity(documentInfo, undefined, "native_api");

    const expectedTarget = params.expectedTarget ?? params.target;
    if (expectedTarget) {
      assertDocumentTargetMatch(expectedTarget, currentTarget);
    }

    if (currentTarget.documentType && currentTarget.documentType !== "schematic") {
      throw apiError("wrong_document", "Schematic net query requires an active schematic document.");
    }

    const hasNativeNetApi = Boolean(
      eda.sch_Net?.getAllNetsName || eda.sch_Net?.getAllNetName || eda.sch_Net?.getAllNets
    );

    if (!hasNativeNetApi) {
      return {
        available: false,
        status: "unavailable",
        source: "native_api",
        target: currentTarget,
        capturedAt: currentTarget.capturedAt,
        reason:
          "Native schematic net API (sch_Net.getAllNetsName) is not available in the connected EasyEDA Pro version.",
        totalNets: 0,
        nets: [],
        confidence: "none",
        completeness: "empty",
        warnings: ["Native schematic net API is unavailable in the connected EasyEDA Pro version."],
        betaApi: true
      };
    }

    let rawNets: unknown[];
    if (eda.sch_Net.getAllNetsName) {
      rawNets = toArray(await eda.sch_Net.getAllNetsName(params.pageId ?? params.pageIndex, params.allPages !== false));
    } else if (eda.sch_Net.getAllNetName) {
      rawNets = toArray(await eda.sch_Net.getAllNetName(params.pageId ?? params.pageIndex, params.allPages !== false));
    } else {
      rawNets = toArray(await eda.sch_Net.getAllNets(params.pageId ?? params.pageIndex, params.allPages !== false));
    }

    let netNames = Array.from(
      new Set(
        rawNets
          .map((n) => {
            if (typeof n === "string") return n.trim();
            if (n && typeof n === "object") {
              const rec = n as Record<string, unknown>;
              return String(rec.name ?? rec.net ?? rec.netName ?? "").trim();
            }
            return "";
          })
          .filter((name) => name.length > 0)
      )
    ).sort();

    const warnings: string[] = [];
    let source: "native_api" | "native_netlist" | "inferred_from_snapshot" = "native_api";
    let status: "complete" | "inconclusive" = "complete";
    let confidence: "high" | "partial" | "low" = "high";
    let completeness: "full" | "partial" | "empty" = "full";

    // Fallback 1: native Protel2 netlist when sch_Net.getAllNetsName() returns empty
    if (netNames.length === 0) {
      const nativeData = await optionalCall(() => collectNativeNetlist(eda, false));
      if (nativeData?.status === "available" && nativeData.text) {
        try {
          const parsed = parseProtel2(nativeData.text);
          const fromNetlist = Array.from(parsed.keys())
            .map((k) => k.trim())
            .filter(Boolean)
            .sort();
          if (fromNetlist.length > 0) {
            netNames = fromNetlist;
            source = "native_netlist";
            warnings.push(
              "eda.sch_Net.getAllNetsName() returned 0 nets; recovered native net names from Protel2 netlist export."
            );
          }
        } catch {
          // Fall through to snapshot inference
        }
      }
    }

    // Fallback 2: infer nets from schematic wires, netflags, netports, and labels
    if (netNames.length === 0 && eda.sch_PrimitiveComponent?.getAll) {
      const snapshot = await optionalCall(() =>
        getOrFetchSnapshot({ allPages: params.allPages !== false, includeRaw: false }, false)
      );
      if (snapshot && snapshot.nets.length > 0) {
        netNames = Array.from(new Set(snapshot.nets.map((n) => n.name.trim()).filter(Boolean))).sort();
        source = "inferred_from_snapshot";
        confidence = snapshot.confidence === "high" ? "high" : "partial";
        warnings.push(
          `eda.sch_Net.getAllNetsName() returned 0 nets; derived ${netNames.length} net(s) from schematic wires, netflags, and labels.`
        );
      }
    }

    if (netNames.length === 0) {
      const rawComponents = await optionalCall(() =>
        eda.sch_PrimitiveComponent?.getAll ? eda.sch_PrimitiveComponent.getAll(undefined, false) : []
      );
      const componentCount = Array.isArray(rawComponents) ? rawComponents.length : 0;
      if (componentCount > 0) {
        status = "inconclusive";
        confidence = "low";
        completeness = "partial";
        warnings.push(
          `Native net query returned 0 nets while ${componentCount} components exist on the schematic sheet.`
        );
      } else {
        completeness = "empty";
      }
    }

    return {
      available: true,
      status,
      source,
      target: currentTarget,
      capturedAt: currentTarget.capturedAt,
      totalNets: netNames.length,
      nets: netNames,
      confidence,
      completeness,
      warnings,
      rawResult: params.includeRaw ? sanitize(rawNets) : undefined,
      betaApi: true
    };
  }

  async function runSchematicErcTool(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const currentTarget = extractDocumentIdentity(documentInfo, undefined, "native_api");

    const expectedTarget = params.expectedTarget ?? params.target;
    if (expectedTarget) {
      assertDocumentTargetMatch(expectedTarget, currentTarget);
    }

    if (currentTarget.documentType && currentTarget.documentType !== "schematic") {
      throw apiError("wrong_document", "Schematic ERC requires an active schematic document.");
    }

    const hasNativeErcApi = Boolean(eda.sch_Drc?.check);
    if (!hasNativeErcApi) {
      return {
        available: false,
        status: "unavailable",
        source: "native_api",
        target: currentTarget,
        capturedAt: currentTarget.capturedAt,
        reason: "Native schematic ERC API (sch_Drc.check) is not available in the connected EasyEDA Pro version.",
        passed: false,
        violationsCount: 0,
        errorsCount: 0,
        warningsCount: 0,
        violations: [],
        warnings: ["Native schematic ERC check is unavailable in the connected EasyEDA Pro version."],
        betaApi: true
      };
    }

    const strict = params.strict !== false;
    const startedAt = Date.now();
    let rawResult: unknown;
    try {
      rawResult = await eda.sch_Drc.check(strict, false, true);
    } catch {
      rawResult = await eda.sch_Drc.check(strict);
    }
    const durationMs = Date.now() - startedAt;

    let violations: unknown[] = [];
    let passed: boolean;
    let errorsCount = 0;
    let warningsCount = 0;
    const warnings: string[] = [];
    let status: "passed" | "violations_found" | "inconclusive";

    if (Array.isArray(rawResult)) {
      violations = rawResult;
      errorsCount = rawResult.length;
      passed = errorsCount === 0;
      status = passed ? "passed" : "violations_found";
    } else if (rawResult && typeof rawResult === "object") {
      const rawObj = rawResult as Record<string, any>;
      if (Array.isArray(rawObj.errors)) {
        errorsCount = rawObj.errors.length;
        violations = violations.concat(rawObj.errors);
      }
      if (Array.isArray(rawObj.warnings)) {
        warningsCount = rawObj.warnings.length;
        violations = violations.concat(
          rawObj.warnings.map((w: unknown) =>
            w && typeof w === "object" && !("severity" in w) && !("level" in w) && !("type" in w)
              ? { ...(w as Record<string, unknown>), severity: "warning" }
              : typeof w === "string"
                ? { message: w, severity: "warning" }
                : w
          )
        );
      }
      if (Array.isArray(rawObj.violations)) {
        violations = rawObj.violations;
        errorsCount = violations.length;
      }
      if (typeof rawObj.passed === "boolean") {
        passed = rawObj.passed;
      } else if (typeof rawObj.success === "boolean") {
        passed = rawObj.success;
      } else {
        passed = errorsCount === 0;
      }
      status = passed ? "passed" : "violations_found";
    } else if (typeof rawResult === "boolean") {
      passed = rawResult;
      errorsCount = rawResult ? 0 : 1;
      status = passed ? "passed" : "violations_found";
      if (!passed) {
        violations.push({
          message: "Native schematic ERC failed without detailed violation records.",
          severity: "error"
        });
      }
    } else {
      status = "inconclusive";
      passed = false;
      warnings.push("Native ERC returned unparseable or inconclusive result.");
    }

    const formattedViolations = violations.map((v) => {
      if (typeof v === "string") {
        return {
          message: v,
          severity: "error" as const
        };
      }
      if (v && typeof v === "object") {
        const rec = v as Record<string, any>;
        const rule = stringOrUndefined(rec.rule ?? rec.ruleCode ?? rec.code ?? rec.type);
        const rawSeverity = String(rec.severity ?? rec.level ?? rec.type ?? "").toLowerCase();
        const severity: "error" | "warning" = ["warning", "warn"].includes(rawSeverity) ? "warning" : "error";

        const primitiveRecords = Array.isArray(rec.primitives) ? rec.primitives : [];
        const extractedPrimIds = primitiveRecords
          .map((p: any) =>
            p && typeof p === "object" ? stringOrUndefined(p.primitiveId ?? p.id) : stringOrUndefined(p)
          )
          .filter((id): id is string => Boolean(id));
        const directPrimIds = toArray(rec.primitiveIds ?? (rec.primitiveId ? [rec.primitiveId] : [])).map(String);
        const primitiveIds = Array.from(new Set([...directPrimIds, ...extractedPrimIds]));

        const primitiveNames = primitiveRecords
          .map((p: any) => (p && typeof p === "object" ? stringOrUndefined(p.name ?? p.designator) : undefined))
          .filter((name): name is string => Boolean(name));

        const explicitMsg = stringOrUndefined(
          rec.message ?? rec.desc ?? rec.description ?? rec.text ?? rec.explanation
        );
        const message =
          explicitMsg ??
          (rule
            ? `${rule}${primitiveNames.length > 0 ? `: ${primitiveNames.join(", ")}` : primitiveIds.length > 0 ? `: ${primitiveIds.join(", ")}` : ""}`
            : JSON.stringify(rec));

        const firstSheet = primitiveRecords.find((p: any) => p && typeof p === "object" && p.sheet)?.sheet;
        return {
          rule,
          message,
          severity,
          primitiveIds,
          pageId: stringOrUndefined(rec.pageId ?? rec.sheetId ?? rec.sheet ?? firstSheet),
          raw: sanitize(rec)
        };
      }
      return {
        message: String(v),
        severity: "error" as const
      };
    });

    if (Array.isArray(rawResult)) {
      errorsCount = formattedViolations.filter((v) => v.severity === "error").length;
      warningsCount = formattedViolations.filter((v) => v.severity === "warning").length;
      passed = errorsCount === 0;
      status = formattedViolations.length === 0 ? "passed" : passed ? "passed" : "violations_found";
    } else if (rawResult && typeof rawResult === "object") {
      errorsCount = Math.max(
        formattedViolations.filter((v) => v.severity === "error").length,
        Array.isArray((rawResult as Record<string, any>).errors) ? (rawResult as Record<string, any>).errors.length : 0
      );
      warningsCount = Math.max(
        formattedViolations.filter((v) => v.severity === "warning").length,
        Array.isArray((rawResult as Record<string, any>).warnings)
          ? (rawResult as Record<string, any>).warnings.length
          : 0
      );
      if (
        typeof (rawResult as Record<string, any>).passed !== "boolean" &&
        typeof (rawResult as Record<string, any>).success !== "boolean"
      ) {
        passed = errorsCount === 0;
        status = passed ? "passed" : "violations_found";
      }
    }

    return {
      available: true,
      status,
      source: "native_api",
      target: currentTarget,
      capturedAt: currentTarget.capturedAt,
      passed,
      violationsCount: formattedViolations.length,
      errorsCount,
      warningsCount,
      violations: formattedViolations,
      warnings,
      durationMs,
      rawResult: sanitize(rawResult),
      betaApi: true
    };
  }

  return {
    schematicSnapshot,
    listSchematicComponents: listSchematicComponentsTool,
    listSchematicComponentsTool,
    getComponentPins: getComponentPinsTool,
    getComponentPinsTool,
    traceNet: traceNetTool,
    traceNetTool,
    traceComponent: traceComponentTool,
    traceComponentTool,
    findUnconnectedPins: findUnconnectedPinsTool,
    findUnconnectedPinsTool,
    validateSchematicArea: validateSchematicAreaTool,
    validateSchematicAreaTool,
    verifyConnections: verifyConnectionsTool,
    verifyConnectionsTool,
    findComponent,
    findNet,
    getSchematicNets: getSchematicNetsTool,
    getSchematicNetsTool,
    runSchematicErc: runSchematicErcTool,
    runSchematicErcTool,
    getSchematicPortsBuses: (params) => fetchSchematicPortsBusesReport(api, params)
  };
}
