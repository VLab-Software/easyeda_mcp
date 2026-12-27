import { describe, expect, it, vi } from "vitest";
import { nameUndoStep, newestUndoStep, runInCommandGroup, undoPcbMutation } from "./commandGroup.js";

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
    const previous = newestUndoStep();
    const add = async (): Promise<void> => void (lines = [...lines, line(x)]);
    await runInCommandGroup(eda, id, add, (error) => error);
    nameUndoStep(id, "pcb-1", previous);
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

  it("does not give an older step the id of a mutation that made none", async () => {
    const { eda, add } = board();
    // This change reached the board, but its mutation was reported as failed, so its step has no id.
    await runInCommandGroup(
      eda,
      "failed",
      async () => add(1),
      (error) => error
    );
    nameUndoStep("schematic-edit", "sch-1", newestUndoStep());
    await expect(undoPcbMutation(eda, "schematic-edit", "sch-1")).rejects.toThrow(/no undo step/);
  });

  it("does not call an undo verified when the change cannot be seen", async () => {
    const { eda } = board();
    const change = async (id: string): Promise<void> => {
      const previous = newestUndoStep();
      await runInCommandGroup(
        eda,
        id,
        async () => undefined,
        (error) => error
      );
      nameUndoStep(id, "pcb-1", previous);
    };
    await change("e");
    expect(await undoPcbMutation(eda, "e", "pcb-1")).toMatchObject({ undone: true, verified: false });
    await change("f");
    eda.pcb_Document.undoLastCommandGroup = async () => false;
    await expect(undoPcbMutation(eda, "f", "pcb-1")).rejects.toThrow(/did not undo/);
  });

  it("sees a moved text and a changed pad net", async () => {
    const { eda, draw } = board();
    const text = { primitiveId: "t1", x: 1, y: 1, rotation: 0, value: "R1" };
    const pad = { net: "GND" };
    eda.pcb_PrimitiveAttribute = { getAll: async () => [{ ...text }] };
    eda.pcb_PrimitiveComponent = {
      getAll: async () => [{ primitiveId: "p1", x: 0, y: 0, rotation: 0, layer: 1, pads: [{ ...pad }] }]
    };
    await draw("g", 1);
    text.x = 50;
    await expect(undoPcbMutation(eda, "g", "pcb-1")).rejects.toThrow(/changed after this mutation/);
    text.x = 1;
    pad.net = "VCC";
    await expect(undoPcbMutation(eda, "g", "pcb-1")).rejects.toThrow(/changed after this mutation/);
    pad.net = "GND";
    expect(await undoPcbMutation(eda, "g", "pcb-1")).toMatchObject({ verified: true });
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
