import { optionalCall } from "./helpers.js";
import type { EasyEdaApi } from "./types.js";

/** Whether the editor offers undo groups for PCB writes (EasyEDA Pro 4.1.93 and later). */
const hasCommandGroups = (eda: EasyEdaApi): boolean =>
  typeof eda.pcb_Document?.beginCommandGroup === "function" &&
  typeof eda.pcb_Document?.commitCommandGroup === "function" &&
  typeof eda.pcb_Document?.rollbackCommandGroup === "function";

/**
 * Runs PCB writes as one undo step. When `run` throws, the writes already made are rolled back.
 * `onFailure` turns the error into the one to report, knowing whether the editor confirmed the rollback.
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
  let result: T;
  try {
    result = await run();
  } catch (error) {
    const rolledBack = groupId
      ? (await optionalCall(() => eda.pcb_Document.rollbackCommandGroup(groupId))) === true
      : false;
    throw onFailure(error, rolledBack);
  }
  const committed = groupId ? (await optionalCall(() => eda.pcb_Document.commitCommandGroup(groupId))) === true : false;
  return { result, undoGroup: committed };
}
