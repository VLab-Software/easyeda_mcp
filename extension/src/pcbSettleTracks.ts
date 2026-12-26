import { settleTracks, type Joint, type Segment } from "../../src/pcb/joints.js";
import { optionalCall, toArray } from "./helpers.js";
import { readState } from "./pcbNative.js";
import type { EasyEdaApi } from "./types.js";

/**
 * Joins, cuts and orders new tracks as the editor would, so that one undo removes them all. Lengths are in mil.
 * `removed` has the ids of tracks and vias that go away before the new tracks are drawn.
 */
export async function settleTracksOnBoard<T extends Segment>(
  eda: EasyEdaApi,
  tracks: T[],
  removed: Set<string> = new Set()
): Promise<T[]> {
  if (tracks.length === 0) return tracks;
  const read = async (className: string, fields: string[]): Promise<any[]> =>
    toArray(await optionalCall(() => eda[className]?.getAll?.()))
      .map((raw) =>
        Object.fromEntries(
          ["primitiveId", "net", ...fields].map((field) => [
            field,
            readState(raw, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field)
          ])
        )
      )
      .filter((item) => !removed.has(String(item.primitiveId)));
  const lines = await read("pcb_PrimitiveLine", ["layer", "startX", "startY", "endX", "endY"]);
  const pads = await read("pcb_PrimitivePad", ["layer", "x", "y"]);
  const vias = await read("pcb_PrimitiveVia", ["x", "y"]);
  return settleTracks(
    tracks,
    [...pads, ...vias.map((via) => ({ ...via, layer: 12 }))] as Joint[],
    lines.map((line) => ({ ...line, width: 0 }))
  );
}
