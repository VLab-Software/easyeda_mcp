import { apiError, ensureApi, isRecord, optionalCall, toArray } from "./helpers.js";
import type { EasyEdaApi } from "./types.js";

export interface FoundDevice {
  uuid: string;
  libraryUuid?: string;
  name?: string;
}

/**
 * Finds the library device for an LCSC number or a search text, so that a preview can name the part that will be placed.
 * The search of the editor is fuzzy, so an LCSC number that does not exist is an error and never becomes another part.
 */
export async function findDevice(eda: EasyEdaApi, query: string, isLcscId = false): Promise<FoundDevice> {
  const text = isLcscId ? query.trim().replace(/^(?=\d+$)/, "C") : query.trim();
  let found: unknown;
  if (isLcscId || /^C\d+$/i.test(text)) {
    ensureApi("lib_Device", "getByLcscIds", eda);
    found = toArray(await eda.lib_Device.getByLcscIds([text.toUpperCase()]))[0];
    if (!isRecord(found)) {
      throw apiError("device_not_found", `LCSC part "${text}" was not found. No substitute was used.`);
    }
  } else {
    ensureApi("lib_Device", "search", eda);
    const results = toArray(await eda.lib_Device.search(text)).filter(isRecord);
    found = results.find((item) => String(item.name).toLowerCase() === text.toLowerCase()) ?? results[0];
  }
  if (!isRecord(found) || !found.uuid) {
    throw apiError("device_not_found", `Device matching "${text}" was not found in library.`);
  }
  const libraryUuid = found.libraryUuid ?? (await optionalCall(() => eda.lib_LibrariesList?.getSystemLibraryUuid?.()));
  return {
    uuid: String(found.uuid),
    ...(libraryUuid ? { libraryUuid: String(libraryUuid) } : {}),
    ...(found.name ? { name: String(found.name) } : {})
  };
}

const NET_FLAGS = ["Power", "Ground", "AnalogGround", "ProtectGround"];

export function toNetFlagType(value: unknown): string {
  const name = String(value).trim().toLowerCase();
  const known = NET_FLAGS.find((flag) => flag.toLowerCase() === name);
  if (!known) throw apiError("invalid_params", `Unsupported flagType "${String(value)}". Use ${NET_FLAGS.join(", ")}.`);
  return known;
}
