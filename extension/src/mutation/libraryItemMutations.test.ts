import { describe, expect, it, vi } from "vitest";
import { executeLibraryItemMutation, prepareLibraryItemMutation } from "./libraryItemMutations.js";
import { executeSymbolPinMutation, prepareSymbolPinMutation } from "./symbolPinMutations.js";
import { createActionHandlers } from "../handlers/actionHandlers.js";
import { DrcRules } from "../drcRules.js";

describe("libraryItemMutations & symbolPinMutations", () => {
  it("creates custom symbol, footprint, and bound device resolving personal library automatically", async () => {
    const createSymbol = vi.fn().mockResolvedValue("sym-uuid-1");
    const createFootprint = vi.fn().mockResolvedValue("fp-uuid-1");
    const createDevice = vi.fn().mockResolvedValue("dev-uuid-1");
    const openInEditor = vi.fn().mockResolvedValue("tab-1");

    const eda: Record<string, any> = {
      dmt_SelectControl: { getCurrentDocumentInfo: vi.fn().mockResolvedValue(undefined) },
      lib_LibrariesList: { getPersonalLibraryUuid: vi.fn().mockResolvedValue("personal-lib-uuid") },
      lib_Symbol: { create: createSymbol, openInEditor },
      lib_Footprint: { create: createFootprint },
      lib_Device: { create: createDevice }
    };

    const prepSym = await prepareLibraryItemMutation(() => eda, {
      action: "createSymbol",
      name: "CUSTOM_SENSOR",
      openAfterCreate: true
    });
    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
    const appliedSym = (await actions.confirmedAction({
      action: "mutation",
      confirmation: prepSym.confirmation,
      params: { mutationId: prepSym.mutationId }
    })) as Record<string, any>;

    expect(appliedSym.status).toBe("applied");
    expect(createSymbol).toHaveBeenCalledWith("personal-lib-uuid", "CUSTOM_SENSOR", [], 2, "", undefined);
    expect(openInEditor).toHaveBeenCalledWith("sym-uuid-1", "personal-lib-uuid");
    expect(appliedSym.after.opened).toBe(true);

    const fpRes = await executeLibraryItemMutation(() => eda, {
      action: "createFootprint",
      name: "CUSTOM_QFN16"
    });
    expect(fpRes.executed).toBe(true);
    expect(fpRes.readback.uuid).toBe("fp-uuid-1");

    const devRes = await executeLibraryItemMutation(() => eda, {
      action: "createDevice",
      name: "MY_SENSOR_DEV",
      association: { symbolUuid: "sym-uuid-1", footprintUuid: "fp-uuid-1" },
      property: { designator: "U?", addIntoBom: true, addIntoPcb: true }
    });
    expect(devRes.executed).toBe(true);
    expect(createDevice).toHaveBeenCalledWith(
      "personal-lib-uuid",
      "MY_SENSOR_DEV",
      [],
      { symbolUuid: "sym-uuid-1", footprintUuid: "fp-uuid-1" },
      "",
      { designator: "U?", addIntoBom: true, addIntoPcb: true }
    );
  });

  it("creates multiple symbol pins in batch and supports deletePin", async () => {
    const createPin = vi
      .fn()
      .mockResolvedValueOnce({ getState_PrimitiveId: () => "pin-1" })
      .mockResolvedValueOnce({ getState_PrimitiveId: () => "pin-2" });
    const deletePin = vi.fn().mockResolvedValue(true);

    const eda: Record<string, any> = {
      dmt_SelectControl: {
        getCurrentDocumentInfo: vi.fn().mockResolvedValue({ uuid: "sym-1", documentType: 2 })
      },
      sch_PrimitivePin: {
        getAll: vi.fn().mockResolvedValue([]),
        create: createPin,
        delete: deletePin
      }
    };

    const prep = await prepareSymbolPinMutation(() => eda, {
      action: "createPins",
      pins: [
        { x: -100, y: 20, pinNumber: "1", pinName: "VCC", rotation: 0 },
        { x: -100, y: 0, pinNumber: "2", pinName: "GND", rotation: 0 }
      ]
    });

    const actions = createActionHandlers(() => eda, new DrcRules(() => eda));
    const applied = (await actions.confirmedAction({
      action: "mutation",
      confirmation: prep.confirmation,
      params: { mutationId: prep.mutationId }
    })) as Record<string, any>;

    expect(applied.status).toBe("applied");
    expect(createPin).toHaveBeenCalledTimes(2);
    expect(applied.after).toMatchObject({
      createdCount: 2,
      pins: [
        { primitiveId: "pin-1", pinNumber: "1", pinName: "VCC", x: -100, y: 20 },
        { primitiveId: "pin-2", pinNumber: "2", pinName: "GND", x: -100, y: 0 }
      ]
    });

    const delRes = await executeSymbolPinMutation(() => eda, { action: "deletePin", primitiveIds: ["pin-1"] });
    expect(delRes.executed).toBe(true);
    expect(deletePin).toHaveBeenCalledWith(["pin-1"]);
  });
});
