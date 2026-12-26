import { optionalCall, toArray } from "./helpers.js";
import { readTracks } from "./pcbSettleTracks.js";
import { readState } from "./pcbNative.js";
import type { EasyEdaApi } from "./types.js";

/** Whether the editor offers undo groups for PCB writes (EasyEDA Pro 4.1.93 and later). */
const hasCommandGroups = (eda: EasyEdaApi): boolean =>
  typeof eda.pcb_Document?.beginCommandGroup === "function" &&
  typeof eda.pcb_Document?.commitCommandGroup === "function" &&
  typeof eda.pcb_Document?.rollbackCommandGroup === "function";

/** The length of copper of each net and layer, and the place of each via. */
async function readCopper(eda: EasyEdaApi): Promise<Map<string, number>> {
  const copper = new Map<string, number>();
  const add = (key: string, amount: number): void => void copper.set(key, (copper.get(key) ?? 0) + amount);
  for (const track of await readTracks(eda)) {
    add(`${track.net}|${track.layer}|${track.width}`, Math.hypot(track.endX - track.startX, track.endY - track.startY));
  }
  for (const via of toArray(await optionalCall(() => eda.pcb_PrimitiveVia?.getAll?.()))) {
    const [x, y] = [readState(via, "getState_X", "x"), readState(via, "getState_Y", "y")].map(Number);
    add(`via ${String(readState(via, "getState_Net", "net") ?? "")}|${x.toFixed(1)}|${y.toFixed(1)}`, 1);
  }
  return copper;
}

const sameCopper = (a: Map<string, number>, b: Map<string, number>): boolean =>
  [...new Set([...a.keys(), ...b.keys()])].every((key) => Math.abs((a.get(key) ?? 0) - (b.get(key) ?? 0)) < 0.5);

/**
 * Runs PCB writes as one undo step. When `run` throws, the writes already made are rolled back.
 * `onFailure` turns the error into the one to report, knowing whether everything was rolled back.
 * The editor can confirm a rollback that leaves tracks behind, so the copper is compared with how it was.
 */
export async function runInCommandGroup<T>(
  eda: EasyEdaApi,
  name: string,
  run: () => Promise<T>,
  onFailure: (error: unknown, rolledBack: boolean) => unknown
): Promise<{ result: T; undoGroup: boolean }> {
  const opened = hasCommandGroups(eda)
    ? ((await optionalCall(() => eda.pcb_Document.beginCommandGroup(name))) as { groupId?: string } | undefined)
    : undefined;
  const groupId = opened?.groupId;
  const copper = groupId ? await readCopper(eda) : undefined;
  let result: T;
  try {
    result = await run();
  } catch (error) {
    const confirmed = groupId
      ? (await optionalCall(() => eda.pcb_Document.rollbackCommandGroup(groupId))) === true
      : false;
    const rolledBack = confirmed && copper !== undefined && sameCopper(copper, await readCopper(eda));
    throw onFailure(error, rolledBack);
  }
  const committed = groupId ? (await optionalCall(() => eda.pcb_Document.commitCommandGroup(groupId))) === true : false;
  return { result, undoGroup: committed };
}
