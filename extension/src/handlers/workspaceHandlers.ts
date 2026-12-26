import { apiError, ensureApi, inferDocumentType, optionalCall, sanitize, toArray } from "../helpers.js";
import { assertDocumentTargetMatch, extractDocumentIdentity } from "../identity.js";
import { extensionMutations } from "../mutation/mutationManager.js";
import type { EasyEdaApi, RpcHandler } from "../types.js";

export function createWorkspaceHandlers(api: () => EasyEdaApi): Record<string, RpcHandler> {
  async function setIndicatorMarkers(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const target = extractDocumentIdentity(documentInfo);
    if (params.target) {
      assertDocumentTargetMatch(params.target, target);
    }

    const action = String(params.action ?? "set");
    const tabId = typeof params.tabId === "string" && params.tabId.trim() ? params.tabId.trim() : undefined;

    if (action === "clear") {
      ensureApi("dmt_EditorControl", "removeIndicatorMarkers", eda);
      const removed = await eda.dmt_EditorControl.removeIndicatorMarkers(tabId);
      return {
        action: "clear",
        cleared: removed !== false,
        tabId: tabId ?? target.tabId,
        target
      };
    }

    const markers = toArray(params.markers);
    if (markers.length === 0) {
      throw apiError(
        "invalid_params",
        "markers array must contain at least one indicator marker when action is 'set'."
      );
    }

    ensureApi("dmt_EditorControl", "generateIndicatorMarkers", eda);
    const color = params.color ?? { r: 255, g: 60, b: 60, alpha: 0.9 };
    const lineWidth = typeof params.lineWidth === "number" ? params.lineWidth : 2;
    const zoom = params.zoom === true;

    const generated = await eda.dmt_EditorControl.generateIndicatorMarkers(markers, color, lineWidth, zoom, tabId);
    return {
      action: "set",
      generated: Boolean(generated),
      markerCount: markers.length,
      zoom,
      tabId: tabId ?? target.tabId,
      target
    };
  }

  async function crossProbeSelect(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const documentInfo = await optionalCall(() => eda.dmt_SelectControl?.getCurrentDocumentInfo?.());
    const target = extractDocumentIdentity(documentInfo);
    if (params.target) {
      assertDocumentTargetMatch(params.target, target);
    }

    const scope =
      params.scope === "schematic" || params.scope === "pcb"
        ? params.scope
        : inferDocumentType(documentInfo) === "pcb"
          ? "pcb"
          : "schematic";

    const selectControl = scope === "pcb" ? eda.pcb_SelectControl : eda.sch_SelectControl;
    const selectControlName = scope === "pcb" ? "pcb_SelectControl" : "sch_SelectControl";

    if (params.clear === true) {
      ensureApi(selectControlName, "clearSelected", eda);
      const cleared = await selectControl.clearSelected();
      return {
        scope,
        action: "clear",
        cleared: cleared !== false,
        target
      };
    }

    const primitiveIds = toArray(params.primitiveIds).map(String).filter(Boolean);
    const components = toArray(params.components).map(String).filter(Boolean);
    const pins = toArray(params.pins).map(String).filter(Boolean);
    const nets = toArray(params.nets).map(String).filter(Boolean);

    if (primitiveIds.length === 0 && components.length === 0 && pins.length === 0 && nets.length === 0) {
      throw apiError(
        "invalid_params",
        "Provide at least one of primitiveIds, components, pins, nets, or set clear=true."
      );
    }

    let selected: unknown;
    let methodUsed: string;
    if (primitiveIds.length > 0 && selectControl?.doSelectPrimitives) {
      methodUsed = `${selectControlName}.doSelectPrimitives`;
      selected = await selectControl.doSelectPrimitives(primitiveIds);
    } else if (selectControl?.doCrossProbeSelect) {
      methodUsed = `${selectControlName}.doCrossProbeSelect`;
      selected = await selectControl.doCrossProbeSelect(
        components.length > 0 ? components : undefined,
        pins.length > 0 ? pins : undefined,
        nets.length > 0 ? nets : undefined,
        true,
        true
      );
    } else {
      throw apiError(
        "api_unavailable",
        `EasyEDA Pro API eda.${selectControlName}.doCrossProbeSelect/doSelectPrimitives is unavailable.`
      );
    }

    let zoomed = false;
    if (params.zoomToSelected === true && eda.dmt_EditorControl?.zoomToSelectedPrimitives) {
      const zoomRes = await optionalCall(() =>
        eda.dmt_EditorControl.zoomToSelectedPrimitives(typeof params.tabId === "string" ? params.tabId : undefined)
      );
      zoomed = zoomRes !== false && zoomRes !== undefined;
    }

    return {
      scope,
      methodUsed,
      selected: selected !== false,
      counts: {
        primitiveIds: primitiveIds.length,
        components: components.length,
        pins: pins.length,
        nets: nets.length
      },
      zoomed,
      target
    };
  }

  async function manageWorkspaceView(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const action = String(params.action ?? "");
    const tabId = typeof params.tabId === "string" && params.tabId.trim() ? params.tabId.trim() : undefined;
    // Everything but zooming may change the active tab, which would stop a mutation that is still writing.
    if (action !== "zoom_all") extensionMutations.assertIdle();
    const splitScreenId =
      typeof params.splitScreenId === "string" && params.splitScreenId.trim() ? params.splitScreenId.trim() : undefined;

    let result: unknown;
    switch (action) {
      case "open_2d_preview":
        ensureApi("dmt_EditorControl", "openPcb2DPreview", eda);
        result = await eda.dmt_EditorControl.openPcb2DPreview(tabId, splitScreenId);
        break;
      case "open_3d_preview":
        ensureApi("dmt_EditorControl", "openPcb3DPreview", eda);
        result = await eda.dmt_EditorControl.openPcb3DPreview(tabId, splitScreenId);
        break;
      case "create_split_screen":
        ensureApi("dmt_EditorControl", "createSplitScreen", eda);
        if (!tabId) {
          throw apiError("invalid_params", "tabId is required for create_split_screen.");
        }
        result = await eda.dmt_EditorControl.createSplitScreen(params.direction ?? "horizontal", tabId);
        break;
      case "tile_all":
        ensureApi("dmt_EditorControl", "tileAllDocumentToSplitScreen", eda);
        result = await eda.dmt_EditorControl.tileAllDocumentToSplitScreen();
        break;
      case "merge_all":
        ensureApi("dmt_EditorControl", "mergeAllDocumentFromSplitScreen", eda);
        result = await eda.dmt_EditorControl.mergeAllDocumentFromSplitScreen();
        break;
      case "close_tab":
        ensureApi("dmt_EditorControl", "closeDocument", eda);
        if (!tabId) {
          throw apiError("invalid_params", "tabId is required for close_tab.");
        }
        if (params.discardUnsavedChanges !== true) {
          throw apiError(
            "confirmation_required",
            "Closing a tab discards its unsaved changes. Save first, then pass discardUnsavedChanges=true."
          );
        }
        result = await eda.dmt_EditorControl.closeDocument(tabId);
        break;
      case "zoom_all":
        ensureApi("dmt_EditorControl", "zoomToAllPrimitives", eda);
        result = await eda.dmt_EditorControl.zoomToAllPrimitives(tabId);
        break;
      default:
        throw apiError("invalid_params", `Unsupported workspace view action: ${action}`);
    }

    const splitScreenTree = await optionalCall(() => eda.dmt_EditorControl?.getSplitScreenTree?.());
    return {
      action,
      ok: result !== false,
      result: sanitize(result),
      splitScreenTree: sanitize(splitScreenTree)
    };
  }

  async function control3dCamera(params: Record<string, any>): Promise<Record<string, unknown>> {
    const eda = api();
    const action = String(params.action ?? "get");

    if (!eda.pcb_3DPreview) {
      return {
        available: false,
        action,
        reason: "eda.pcb_3DPreview is unavailable in this EasyEDA Pro version or no 3D preview tab is active."
      };
    }

    if (action === "get") {
      // Without an open 3D preview tab the editor never answers these calls.
      const answer = await Promise.race([
        Promise.all([
          optionalCall(() => eda.pcb_3DPreview.getEngineInfo?.()),
          optionalCall(() => eda.pcb_3DPreview.getCamera?.())
        ]),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 4000))
      ]);
      if (!answer) {
        return {
          available: false,
          action,
          reason:
            "The 3D preview did not answer. Open it with easyeda_manage_workspace_view (open_3d_preview) and try again."
        };
      }
      const [engineInfo, camera] = answer;
      return {
        available: true,
        action: "get",
        engineInfo: sanitize(engineInfo),
        camera: sanitize(camera)
      };
    }

    if (action === "set") {
      ensureApi("pcb_3DPreview", "setCamera", eda);
      const pose: Record<string, unknown> = {};
      if (params.position) pose.position = params.position;
      if (params.target) pose.target = params.target;
      if (params.up) pose.up = params.up;
      if (typeof params.scale === "number") pose.scale = params.scale;
      if (typeof params.isOrth === "boolean") pose.isOrth = params.isOrth;
      if (Object.keys(pose).length === 0) {
        throw apiError(
          "invalid_params",
          "Provide at least one camera pose property (position, target, up, scale, isOrth)."
        );
      }
      const applied = await eda.pcb_3DPreview.setCamera(pose);
      const currentCamera = await optionalCall(() => eda.pcb_3DPreview.getCamera?.());
      return {
        available: true,
        action: "set",
        applied: applied !== false,
        requestedPose: pose,
        camera: sanitize(currentCamera)
      };
    }

    throw apiError("invalid_params", `Unsupported 3D camera action: ${action}`);
  }

  return {
    setIndicatorMarkers,
    crossProbeSelect,
    manageWorkspaceView,
    control3dCamera
  };
}
