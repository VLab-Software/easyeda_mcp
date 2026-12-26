import { describe, expect, it, vi } from "vitest";
import { createWorkspaceHandlers } from "./workspaceHandlers.js";

describe("workspaceHandlers", () => {
  it("sets and clears canvas indicator markers", async () => {
    const generateIndicatorMarkers = vi.fn().mockResolvedValue(true);
    const removeIndicatorMarkers = vi.fn().mockResolvedValue(true);
    const handlers = createWorkspaceHandlers(() => ({
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "doc-1", documentType: 3, tabId: "tab-1" })
      },
      dmt_EditorControl: {
        generateIndicatorMarkers,
        removeIndicatorMarkers
      }
    }));

    const setRes = (await handlers.setIndicatorMarkers({
      action: "set",
      markers: [{ type: "circle", x: 100, y: 200, r: 25 }],
      zoom: true
    })) as Record<string, unknown>;
    expect(setRes.generated).toBe(true);
    expect(setRes.markerCount).toBe(1);
    expect(generateIndicatorMarkers).toHaveBeenCalledTimes(1);

    const clearRes = (await handlers.setIndicatorMarkers({ action: "clear" })) as Record<string, unknown>;
    expect(clearRes.cleared).toBe(true);
    expect(removeIndicatorMarkers).toHaveBeenCalledTimes(1);
  });

  it("cross-probes and zooms to selected primitives on PCB", async () => {
    const doCrossProbeSelect = vi.fn().mockResolvedValue(true);
    const zoomToSelectedPrimitives = vi.fn().mockResolvedValue(true);
    const handlers = createWorkspaceHandlers(() => ({
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "pcb-1", documentType: 3 })
      },
      pcb_SelectControl: { doCrossProbeSelect },
      dmt_EditorControl: { zoomToSelectedPrimitives }
    }));

    const res = (await handlers.crossProbeSelect({
      components: ["U1"],
      nets: ["GND"],
      zoomToSelected: true
    })) as Record<string, unknown>;
    expect(res.scope).toBe("pcb");
    expect(res.selected).toBe(true);
    expect(res.zoomed).toBe(true);
    expect(doCrossProbeSelect).toHaveBeenCalledWith(["U1"], undefined, ["GND"], true, true);
  });

  it("handles 3D camera get and set gracefully", async () => {
    const setCamera = vi.fn().mockResolvedValue(true);
    const getCamera = vi.fn().mockResolvedValue({ position: { x: 0, y: 0, z: 100 }, isOrth: true });
    const handlers = createWorkspaceHandlers(() => ({
      pcb_3DPreview: {
        getEngineInfo: vi.fn().mockResolvedValue({ engine: "webgpu" }),
        getCamera,
        setCamera
      }
    }));

    const got = (await handlers.control3dCamera({ action: "get" })) as Record<string, unknown>;
    expect(got.available).toBe(true);
    expect((got.engineInfo as Record<string, unknown>).engine).toBe("webgpu");

    const updated = (await handlers.control3dCamera({
      action: "set",
      position: { x: 10, y: 20, z: 30 },
      isOrth: true
    })) as Record<string, unknown>;
    expect(updated.applied).toBe(true);
    expect(setCamera).toHaveBeenCalledTimes(1);
  });
});
