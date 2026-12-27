import { describe, expect, it, vi } from "vitest";
import { createLibraryHandlers } from "./libraryHandlers.js";

describe("libraryHandlers", () => {
  it("looks up devices in batch by LCSC IDs", async () => {
    const getByLcscIds = vi.fn().mockResolvedValue([{ uuid: "dev-1", supplierId: "C1523" }]);
    const handlers = createLibraryHandlers(() => ({
      lib_Device: { getByLcscIds }
    }));

    const res = (await handlers.batchLookupDevices({ lcscIds: ["C1523", "C17168"] })) as Record<string, unknown>;
    expect(res.mode).toBe("lcsc_ids");
    expect(res.requestedCount).toBe(2);
    expect(res.matchedCount).toBe(1);
    expect(getByLcscIds).toHaveBeenCalledWith(["C1523", "C17168"], undefined, false);
  });

  it("lists libraries and searches CBBs", async () => {
    const handlers = createLibraryHandlers(() => ({
      lib_LibrariesList: {
        getSystemLibraryUuid: vi.fn().mockResolvedValue("sys-lib"),
        getPersonalLibraryUuid: vi.fn().mockResolvedValue("my-lib"),
        getProjectLibraryUuid: vi.fn().mockResolvedValue("proj-lib"),
        getFavoriteLibraryUuid: vi.fn().mockResolvedValue("fav-lib"),
        getAllLibrariesList: vi.fn().mockResolvedValue([{ uuid: "sys-lib", name: "System" }]),
        getLibrariesReadyState: vi.fn().mockResolvedValue({ ready: true })
      },
      lib_Cbb: {
        search: vi.fn().mockResolvedValue([{ uuid: "cbb-1", name: "USB-C Power" }])
      }
    }));

    const res = (await handlers.listLibrariesAndCbbs({ assetType: "cbb", query: "USB-C" })) as Record<string, unknown>;
    expect((res.wellKnownLibraries as Record<string, unknown>).system).toBe("sys-lib");
    expect((res.search as Record<string, unknown>).count).toBe(1);
  });

  it("inspects footprint geometry and metadata", async () => {
    const handlers = createLibraryHandlers(() => ({
      lib_LibrariesList: { getSystemLibraryUuid: vi.fn().mockResolvedValue("sys-lib") },
      lib_Footprint: {
        get: vi.fn().mockResolvedValue({ uuid: "fp-1", name: "SOIC-8" }),
        getGeometry: vi.fn().mockResolvedValue({ width: 5, height: 6 })
      }
    }));

    const res = (await handlers.inspectLibraryAsset({ assetType: "footprint", uuid: "fp-1" })) as Record<
      string,
      unknown
    >;
    expect(res.assetType).toBe("footprint");
    expect((res.geometry as Record<string, unknown>).width).toBe(5);
  });
});
