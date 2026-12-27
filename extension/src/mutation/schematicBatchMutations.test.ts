import { describe, expect, it, vi } from "vitest";
import { buildRoutedCoordinates, parsePinReference, prepareSchematicBatchMutation } from "./schematicBatchMutations.js";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { DrcRules } from "../drcRules.js";

describe("schematicBatchMutations", () => {
  it("parses pin references and builds orthogonal routed coordinates", () => {
    expect(parsePinReference("R1.2")).toEqual({ component: "R1", pin: "2" });
    expect(parsePinReference("U1.GND")).toEqual({ component: "U1", pin: "GND" });
    expect(() => parsePinReference("invalidRef")).toThrow();

    expect(buildRoutedCoordinates({ x: 100, y: 100 }, { x: 200, y: 150 }, "orthogonal_h")).toEqual([
      100, 100, 200, 100, 200, 150
    ]);
    expect(buildRoutedCoordinates({ x: 100, y: 100 }, { x: 200, y: 150 }, "orthogonal_v")).toEqual([
      100, 100, 100, 150, 200, 150
    ]);
    expect(buildRoutedCoordinates({ x: 100, y: 100 }, { x: 200, y: 150 }, "direct")).toEqual([100, 100, 200, 150]);
  });

  it("places components, resolves newly created pins automatically, wires pin-to-pin, and attaches GND flag", async () => {
    const createComp = vi
      .fn()
      .mockResolvedValueOnce({ getState_PrimitiveId: () => "e-r1", getState_Designator: () => "R1" })
      .mockResolvedValueOnce({ getState_PrimitiveId: () => "e-d1", getState_Designator: () => "LED1" });
    const parts = new Map<string, any>();
    const modifyComp = vi.fn(async (id: string, properties: any) => parts.set(id, properties));
    const getAllPinsByPrimitiveId = vi.fn().mockImplementation((id: string) => {
      if (id === "e-r1") {
        return [
          { getState_PinNumber: () => "1", getState_PinName: () => "1", getState_X: () => 100, getState_Y: () => 200 },
          { getState_PinNumber: () => "2", getState_PinName: () => "2", getState_X: () => 140, getState_Y: () => 200 }
        ];
      }
      if (id === "e-d1") {
        return [
          { getState_PinNumber: () => "1", getState_PinName: () => "A", getState_X: () => 220, getState_Y: () => 240 },
          { getState_PinNumber: () => "2", getState_PinName: () => "K", getState_X: () => 260, getState_Y: () => 240 }
        ];
      }
      return [];
    });
    const createWire = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "w-1" });
    const createNetFlag = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "f-1" });
    const createText = vi.fn().mockResolvedValue({ getState_PrimitiveId: () => "t-1" });

    const eda: Record<string, any> = {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "sch-1", name: "Main", documentType: 1 })
      },
      lib_Device: {
        getByLcscIds: vi.fn().mockResolvedValue([{ uuid: "dev-res", name: "1k 0603" }]),
        search: vi.fn().mockResolvedValue([{ uuid: "dev-led", name: "LED 0603" }])
      },
      lib_LibrariesList: {
        getSystemLibraryUuid: vi.fn().mockResolvedValue("sys-lib")
      },
      sch_PrimitiveComponent: {
        getAll: vi.fn().mockResolvedValue([]),
        create: createComp,
        modify: modifyComp,
        get: async (id: string) => ({ primitiveId: id, ...parts.get(id) }),
        getAllPinsByPrimitiveId,
        createNetFlag
      },
      sch_PrimitiveWire: {
        getAll: vi.fn().mockResolvedValue([]),
        create: createWire
      },
      sch_PrimitiveText: {
        create: createText
      }
    };

    const prepared = await prepareSchematicBatchMutation(() => eda, {
      operations: [
        { type: "createComponent", lcscId: "C21190", designator: "R1", value: "1k", x: 120, y: 200 },
        { type: "createComponent", device: "LED 0603", designator: "LED1", x: 240, y: 240 },
        { type: "createWire", fromPin: "R1.2", toPin: "LED1.A", routing: "orthogonal_h", net: "LED_DRV" },
        { type: "createNetFlag", net: "3V3", flagType: "Power", attachToPin: "R1.1" },
        { type: "createNetFlag", net: "GND", flagType: "Ground", attachToPin: "LED1.K", offsetY: -30 },
        { type: "createText", x: 100, y: 300, content: "Status LED" }
      ]
    });

    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
    const applied = (await actions.confirmedAction({
      action: "mutation",
      confirmation: prepared.confirmation,
      params: { mutationId: prepared.mutationId }
    })) as Record<string, any>;

    expect(applied.status).toBe("applied");
    expect(applied.after).toMatchObject({
      totalOperations: 6,
      succeeded: 6,
      failed: 0
    });
    expect(prepared.preview).toMatchObject({ impact: expect.stringContaining('"C21190" is 1k 0603') });
    expect(applied.after.createdComponents[1]).toMatchObject({ device: "LED 0603" });
    // The editor ignores a "value" property; the value is the attribute "Value".
    expect(modifyComp).toHaveBeenNthCalledWith(1, "e-r1", { designator: "R1", otherProperty: { Value: "1k" } });
    // Wire from R1.2 (140,200) -> LED1.A (220,240) using orthogonal_h
    expect(createWire).toHaveBeenNthCalledWith(1, [140, 200, 220, 200, 220, 240], "LED_DRV", undefined, undefined);
    // Stub wire for GND flag with offsetY: -30
    expect(createWire).toHaveBeenNthCalledWith(2, [260, 240, 260, 210], "GND");
    // Power flag directly at R1.1 (100, 200)
    expect(createNetFlag).toHaveBeenNthCalledWith(1, "Power", "3V3", 100, 200, 0, false);
    // Ground flag at offset (260, 210)
    expect(createNetFlag).toHaveBeenNthCalledWith(2, "Ground", "GND", 260, 210, 0, false);
    expect(createText).toHaveBeenCalledTimes(1);
  });

  it("does not substitute a fuzzy match when an LCSC part is missing", async () => {
    const search = vi.fn().mockResolvedValue([{ uuid: "wrong-part" }]);
    const create = vi.fn();
    const eda: Record<string, any> = {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "sch-1", name: "Main", documentType: 1 })
      },
      lib_Device: { getByLcscIds: vi.fn().mockResolvedValue([]), search },
      sch_PrimitiveComponent: { getAll: vi.fn().mockResolvedValue([]), create }
    };
    for (const lcscId of ["C404", "404"]) {
      await expect(
        prepareSchematicBatchMutation(() => eda, {
          operations: [{ type: "createComponent", lcscId, x: 0, y: 0 }]
        })
      ).rejects.toThrow(/C404/);
    }
    expect(search).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("prefers the part with the exact name and refuses an unknown flag type before drawing", async () => {
    const search = vi.fn().mockResolvedValue([
      { uuid: "near", name: "LM358DR2G" },
      { uuid: "exact", name: "LM358" }
    ]);
    const eda: Record<string, any> = {
      dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "sch-1", documentType: 1 }) },
      lib_Device: { search }
    };
    const part = { type: "createComponent", device: "lm358", x: 0, y: 0 };
    const prepared = await prepareSchematicBatchMutation(() => eda, { operations: [part, { ...part, x: 50 }] });
    expect(prepared.preview).toMatchObject({
      requestedAfter: { operations: [{ device: { uuid: "exact" } }, { device: { uuid: "exact" } }] }
    });
    expect(search).toHaveBeenCalledTimes(1);
    await expect(
      prepareSchematicBatchMutation(() => eda, {
        operations: [{ type: "createNetFlag", net: "VCC", flagType: "Supply", x: 0, y: 0 }]
      })
    ).rejects.toThrow(/Unsupported flagType "Supply"/);
  });

  it("reports a stub wire left behind when its net flag is refused", async () => {
    const eda: Record<string, any> = {
      dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "sch-1", documentType: 1 }) },
      sch_PrimitiveComponent: {
        getAll: async () => [{ primitiveId: "c1", designator: "R1", x: 0, y: 0 }],
        getAllPinsByPrimitiveId: async () => [{ pinNumber: "1", x: 0, y: 0 }],
        createNetFlag: async () => undefined
      },
      sch_PrimitiveWire: { getAll: async () => [], create: async () => ({ primitiveId: "stub-1" }) }
    };
    const prepared = await prepareSchematicBatchMutation(() => eda, {
      operations: [{ type: "createNetFlag", net: "GND", attachToPin: "R1.1", offsetY: -20 }]
    });
    await expect(
      createActionHandlers(() => eda, new DrcRules(() => eda)).confirmedAction({
        action: "mutation",
        confirmation: prepared.confirmation,
        params: { mutationId: prepared.mutationId }
      })
    ).rejects.toThrow(/left behind: \["stub-1"\]/);
  });
});
