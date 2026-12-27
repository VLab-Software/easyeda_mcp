import { apiError, optionalCall, toArray } from "./helpers.js";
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

interface BoardState {
  copper: Map<string, number>;
  /** Where each part and each text is, with the nets of the pads and the content of the text. */
  parts: Map<string, string>;
  /** How many of each other primitive the board has. */
  counts: Map<string, number>;
}

const COUNTED_CLASSES = ["Arc", "Dimension", "Fill", "Object", "Pad", "Polyline", "Pour", "Region", "String"];

async function readBoardState(eda: EasyEdaApi): Promise<BoardState> {
  const parts = new Map<string, string>();
  for (const part of toArray(await optionalCall(() => eda.pcb_PrimitiveComponent?.getAll?.()))) {
    const read = (field: string): unknown =>
      readState(part, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field);
    const place = [Number(read("x")).toFixed(1), Number(read("y")).toFixed(1), Number(read("rotation")) % 360];
    const nets = toArray(read("pads")).map((pad) => readState(pad, "getState_Net", "net"));
    parts.set(String(read("primitiveId")), [...place, read("layer"), ...nets].join("|"));
  }
  for (const name of ["Attribute", "String"]) {
    for (const text of toArray(await optionalCall(() => eda[`pcb_Primitive${name}`]?.getAll?.()))) {
      const read = (field: string): unknown =>
        readState(text, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field);
      const place = [Number(read("x")).toFixed(1), Number(read("y")).toFixed(1), Number(read("rotation")) % 360];
      parts.set(`${name} ${String(read("primitiveId"))}`, [...place, read("value") ?? read("text")].join("|"));
    }
  }
  const counts = new Map<string, number>();
  for (const name of COUNTED_CLASSES) {
    counts.set(name, toArray(await optionalCall(() => eda[`pcb_Primitive${name}`]?.getAllPrimitiveId?.())).length);
  }
  return { copper: await readCopper(eda), parts, counts };
}

const sameMap = <T>(a: Map<string, T>, b: Map<string, T>): boolean =>
  a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

const sameBoard = (a: BoardState, b: BoardState): boolean =>
  sameCopper(a.copper, b.copper) && sameMap(a.parts, b.parts) && sameMap(a.counts, b.counts);

interface UndoStep {
  before: BoardState;
  after: BoardState;
  mutationId?: string;
  documentId?: string;
}

/** The undo steps made by this extension, oldest first. */
const undoSteps: UndoStep[] = [];
const MAX_UNDO_STEPS = 20;

/** The newest undo step, to be passed to `nameUndoStep` after a mutation. */
export const newestUndoStep = (): object | undefined => undoSteps[undoSteps.length - 1];

/**
 * Ties the undo step that a mutation made to its id. `previous` is the newest step from before the mutation: when it
 * still is the newest one, the mutation made none, and an older step must not get its id.
 */
export function nameUndoStep(mutationId: string, documentId: string | undefined, previous: object | undefined): void {
  const newest = undoSteps[undoSteps.length - 1];
  if (newest && newest !== previous) Object.assign(newest, { mutationId, documentId });
}

/**
 * Undoes a PCB mutation. The editor only undoes its latest group, so this must be the newest one, and the board must
 * still be as that mutation left it. Otherwise the undo could take away something else.
 */
export async function undoPcbMutation(
  eda: EasyEdaApi,
  mutationId: string,
  documentId: string | undefined
): Promise<Record<string, unknown>> {
  if (typeof eda.pcb_Document?.undoLastCommandGroup !== "function") {
    throw apiError(
      "capability_unavailable",
      "This EasyEDA Pro version cannot undo by command. Use Undo in the editor."
    );
  }
  const step = undoSteps.find((candidate) => candidate.mutationId === mutationId);
  if (!step) {
    throw apiError(
      "undo_unavailable",
      "There is no undo step for this mutation. It may not have been a grouped PCB change, or it was already undone."
    );
  }
  if (step.documentId !== documentId) {
    throw apiError("undo_unavailable", "This mutation was made on another document. Open that PCB first.");
  }
  if (step !== undoSteps[undoSteps.length - 1]) {
    const newer = undoSteps.slice(undoSteps.indexOf(step) + 1).map((other) => other.mutationId ?? "unknown");
    throw apiError(
      "undo_unavailable",
      `Undo the newer changes first, the newest one first: ${newer.reverse().join(", ")}.`
    );
  }
  if (!sameBoard(step.after, await readBoardState(eda))) {
    throw apiError(
      "undo_unavailable",
      "The board changed after this mutation, so an undo could remove other work. Nothing was undone. Use Undo in the editor."
    );
  }
  const undone = (await eda.pcb_Document.undoLastCommandGroup()) === true;
  const now = await readBoardState(eda);
  // Some changes, such as the width of a zone, are not among the things compared. Then only the editor's word counts.
  const visible = !sameBoard(step.before, step.after);
  if (sameBoard(step.before, now) && (visible || undone)) {
    undoSteps.pop();
    return {
      mutationId,
      undone: true,
      verified: visible,
      ...(visible ? {} : { note: "EasyEDA Pro reports the undo, but this kind of change could not be checked." })
    };
  }
  if (!undone && sameBoard(step.after, now)) {
    throw apiError("undo_rejected", "EasyEDA Pro did not undo the change. The board is as it was before this call.");
  }
  undoSteps.length = 0;
  throw apiError(
    "undo_incomplete",
    "The board is not as it was before the mutation. Check it, and use Undo or Redo in the editor."
  );
}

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
  const before = groupId ? await readBoardState(eda) : undefined;
  let result: T;
  try {
    result = await run();
  } catch (error) {
    const confirmed = groupId
      ? (await optionalCall(() => eda.pcb_Document.rollbackCommandGroup(groupId))) === true
      : false;
    const rolledBack = confirmed && before !== undefined && sameCopper(before.copper, await readCopper(eda));
    throw onFailure(error, rolledBack);
  }
  const committed = groupId ? (await optionalCall(() => eda.pcb_Document.commitCommandGroup(groupId))) === true : false;
  if (committed && before) {
    undoSteps.push({ before, after: await readBoardState(eda) });
    if (undoSteps.length > MAX_UNDO_STEPS) undoSteps.shift();
  }
  return { result, undoGroup: committed };
}
