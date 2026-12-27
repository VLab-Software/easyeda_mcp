import { describe, expect, it, vi } from "vitest";
import { executeLibraryWizardMutation, prepareLibraryWizardMutation } from "./libraryMutations.js";
import { prepareSymbolPinMutation } from "./symbolPinMutations.js";

const pcbActive = {
  dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ uuid: "pcb-1", documentType: 3 }) },
  lib_Symbol: { generateSymbolByWizard: vi.fn(async () => false) }
};

describe("library editor guards", () => {
  it("asks for a symbol editor before staging pins or a symbol wizard", async () => {
    await expect(
      prepareSymbolPinMutation(() => pcbActive, { action: "createPin", x: 0, y: 0, pinNumber: "1" })
    ).rejects.toThrow(/Open a symbol/);
    await expect(
      prepareLibraryWizardMutation(() => pcbActive, { wizardType: "symbol", wizardParams: { type: "DIP" } })
    ).rejects.toThrow(/Open a symbol/);
  });

  it("explains a refused wizard", async () => {
    await expect(
      executeLibraryWizardMutation(() => pcbActive, { wizardType: "symbol", wizardParams: { type: "DIP" } })
    ).rejects.toThrow(/refused the wizard parameters/);
  });
});
