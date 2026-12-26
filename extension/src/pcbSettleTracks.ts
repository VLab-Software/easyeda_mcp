import { settleTracks, type Joint, type Segment } from "../../src/pcb/joints.js";
import { apiError, ensureApi, optionalCall, toArray } from "./helpers.js";
import { readState } from "./pcbNative.js";
import type { EasyEdaApi } from "./types.js";

export interface BoardTrack extends Segment {
  /** The layer as the caller gave it. */
  givenLayer?: unknown;
}

/** The straight tracks that are on the board now. */
export async function readTracks(eda: EasyEdaApi): Promise<Array<Segment & { primitiveId: string }>> {
  return toArray(await optionalCall(() => eda.pcb_PrimitiveLine?.getAll?.())).map((raw) => {
    const read = (field: string): any => readState(raw, `getState_${field[0].toUpperCase()}${field.slice(1)}`, field);
    return {
      primitiveId: String(read("primitiveId")),
      net: String(read("net") ?? ""),
      layer: read("layer"),
      width: read("lineWidth"),
      startX: read("startX"),
      startY: read("startY"),
      endX: read("endX"),
      endY: read("endY"),
      locked: Boolean(read("primitiveLock"))
    };
  });
}

/**
 * Joins, cuts and orders new tracks as the editor would, so that one undo removes them all. Lengths are in mil.
 * `replaced` has the ids of old tracks that are part of the returned ones and must be deleted before those are drawn.
 * `removed` has the ids of tracks and vias that go away before the new tracks are drawn.
 */
export async function settleTracksOnBoard<T extends Segment>(
  eda: EasyEdaApi,
  tracks: T[],
  removed: Set<string> = new Set()
): Promise<{ tracks: T[]; replaced: string[] }> {
  if (tracks.length === 0) return { tracks, replaced: [] };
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
  const lines = (await readTracks(eda)).filter((line) => !removed.has(line.primitiveId));
  const pads = await read("pcb_PrimitivePad", ["layer", "x", "y"]);
  const vias = await read("pcb_PrimitiveVia", ["x", "y"]);
  const settled = settleTracks(tracks, [...pads, ...vias.map((via) => ({ ...via, layer: 12 }))] as Joint[], lines);
  return { tracks: settled.tracks, replaced: settled.replaced.map((line) => line.primitiveId) };
}

/** Takes away the old tracks that are drawn again as part of longer ones. */
export async function deleteReplaced(eda: EasyEdaApi, ids: string[]): Promise<void> {
  if (ids.length > 0 && (await eda.pcb_PrimitiveLine.delete(ids)) === false) {
    throw apiError("mutation_rejected", `EasyEDA Pro did not delete ${ids.join(", ")}.`);
  }
}

export async function drawTrack(eda: EasyEdaApi, track: BoardTrack): Promise<unknown> {
  const { net, givenLayer: layer = track.layer, startX, startY, endX, endY, width: lineWidth } = track;
  try {
    if (eda.pcb_PrimitiveLine?.create) {
      return await eda.pcb_PrimitiveLine.create(
        net,
        layer,
        startX,
        startY,
        endX,
        endY,
        lineWidth,
        Boolean(track.locked)
      );
    }
    if (eda.pcb_PrimitiveTrack?.create) {
      return await eda.pcb_PrimitiveTrack.create({ net, layer, startX, startY, endX, endY, lineWidth });
    }
  } catch (error) {
    throw apiError(
      "creation_failed",
      `EasyEDA Pro refused the segment (${startX}, ${startY}) to (${endX}, ${endY}) on layer ${layer}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  return ensureApi("pcb_PrimitiveLine", "create", eda);
}
