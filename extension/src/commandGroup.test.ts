import { describe, expect, it, vi } from "vitest";
import { nameUndoStep, runInCommandGroup, undoPcbMutation } from "./commandGroup.js";

type Line = Record<string, unknown>;

/** A board whose undo works as in the editor: it takes back the newest committed group. */
function board() {
  let lines: Line[] = [];
  const history: Line[][] = [];
  let open: Line[] | undefined;
  const line = (x: number): Line => ({
    primitiveId: `l${x}`,
    net: "GND",
    layer: 1,
    lineWidth: 10,
    startX: x,
    startY: 0,
    endX: x,
    endY: 100
  });
  const eda: Record<string, any> = {
    pcb_PrimitiveLine: { getAll: async () => lines },
    pcb_Document: {
      beginCommandGroup: async () => ((open = [...lines]), { groupId: "g" }),
      commitCommandGroup: async () => (history.push(open!), true),
      rollbackCommandGroup: async () => ((lines = open!), true),
      undoLastCommandGroup: vi.fn(async () => ((lines = history.pop() ?? lines), true))
    }
  };
  const draw = async (id: string, x: number): Promise<void> => {
    const add = async (): Promise<void> => void (lines = [...lines, line(x)]);
    await runInCommandGroup(eda, id, add, (error) => error);
    nameUndoStep(id, "pcb-1");
  };
  return { eda, draw, add: (x: number) => void (lines = [...lines, line(x)]), count: () => lines.length };
}

describe("undoPcbMutation", () => {
  it("undoes the newest change first and then the one before", async () => {
    const { eda, draw, count } = board();
    await draw("a", 1);
    await draw("b", 2);
    await expect(undoPcbMutation(eda, "a", "pcb-1")).rejects.toThrow(/newest one first: b/);
    expect(await undoPcbMutation(eda, "b", "pcb-1")).toEqual({ mutationId: "b", undone: true, verified: true });
    await undoPcbMutation(eda, "a", "pcb-1");
    expect(count()).toBe(0);
    await expect(undoPcbMutation(eda, "a", "pcb-1")).rejects.toThrow(/no undo step/);
  });

  it("does not undo when the board changed afterwards or another document is open", async () => {
    const { eda, draw, add } = board();
    await draw("c", 1);
    await expect(undoPcbMutation(eda, "c", "pcb-2")).rejects.toThrow(/another document/);
    add(50);
    await expect(undoPcbMutation(eda, "c", "pcb-1")).rejects.toThrow(/changed after this mutation/);
    expect(eda.pcb_Document.undoLastCommandGroup).not.toHaveBeenCalled();
  });

  it("reports an undo that the editor refuses and one that leaves copper behind", async () => {
    const { eda, draw } = board();
    await draw("d", 1);
    eda.pcb_Document.undoLastCommandGroup = async () => false;
    await expect(undoPcbMutation(eda, "d", "pcb-1")).rejects.toThrow(/did not undo/);
    eda.pcb_Document.undoLastCommandGroup = async () => true;
    await expect(undoPcbMutation(eda, "d", "pcb-1")).rejects.toThrow(/not as it was before/);
  });
});
