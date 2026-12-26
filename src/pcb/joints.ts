/**
 * EasyEDA Pro joins tracks that continue each other and cuts tracks where another one of the same net touches them.
 * Undoing a group of new tracks then leaves those joined or cut pieces on the board. Tracks that are already joined and
 * cut, and come in the right order, are left as they are, so that one undo removes them all. Lengths are in mil.
 */
import { pointToSegment, type Point } from "./geometry.js";

export interface Segment {
  net: string;
  layer: number;
  width: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  /** The editor joins a locked track with a free one, and the result is locked. */
  locked?: boolean;
}

/** A pad or a via of the board, which cuts the tracks of its net. */
export interface Joint {
  net: string;
  /** 12 means every copper layer. */
  layer: number;
  x: number;
  y: number;
}

const NEAR = 0.05;
const start = (item: Segment): Point => [item.startX, item.startY];
const end = (item: Segment): Point => [item.endX, item.endY];
const same = (a: Point, b: Point): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= NEAR;
const sameWidth = (a: Segment, b: Segment): boolean => Math.abs(a.width - b.width) <= 0.02;
const samePlace = (a: Segment, b: Segment): boolean =>
  sameWidth(a, b) &&
  ((same(start(a), start(b)) && same(end(a), end(b))) || (same(start(a), end(b)) && same(end(a), start(b))));
const between = <T extends Segment>(item: T, a: Point, b: Point, like: Segment = item): T => ({
  ...item,
  width: like.width,
  locked: like.locked,
  startX: a[0],
  startY: a[1],
  endX: b[0],
  endY: b[1]
});

/** Whether both lie on one line. */
function inLine(a: Segment, b: Segment): boolean {
  const [long, short] = lengthOf(a) >= lengthOf(b) ? [a, b] : [b, a];
  const dx = (long.endX - long.startX) / lengthOf(long);
  const dy = (long.endY - long.startY) / lengthOf(long);
  const off = (p: Point): number => Math.abs((p[0] - long.startX) * dy - (p[1] - long.startY) * dx);
  return off(start(short)) <= NEAR && off(end(short)) <= NEAR;
}

const lengthOf = (item: Segment): number => Math.hypot(item.endX - item.startX, item.endY - item.startY);

const touches = (a: Segment, b: Segment): boolean =>
  [start(a), end(a)].some((p) => pointToSegment(p, start(b), end(b)) <= NEAR) ||
  [start(b), end(b)].some((p) => pointToSegment(p, start(a), end(a)) <= NEAR);

/** Joins the tracks of one line that touch or overlap. */
function join<T extends Segment>(items: T[]): T[] {
  const result: T[] = [];
  for (let item of items) {
    for (let i = 0; i < result.length; i++) {
      const other = result[i];
      if (!sameWidth(other, item) || !inLine(other, item) || !touches(other, item)) continue;
      const ends = [start(other), end(other), start(item), end(item)];
      let best: [Point, Point] = [ends[0], ends[1]];
      for (const a of ends) {
        for (const b of ends) {
          if (Math.hypot(a[0] - b[0], a[1] - b[1]) > Math.hypot(best[0][0] - best[1][0], best[0][1] - best[1][1])) {
            best = [a, b];
          }
        }
      }
      item = { ...between(other, ...best), locked: Boolean(other.locked || item.locked) };
      result.splice(i, 1);
      i = -1;
    }
    result.push(item);
  }
  return result;
}

function crossing(a: Segment, b: Segment): Point | undefined {
  const [ax, ay] = [a.endX - a.startX, a.endY - a.startY];
  const [bx, by] = [b.endX - b.startX, b.endY - b.startY];
  const det = ax * by - ay * bx;
  if (Math.abs(det) < 1e-9) return undefined;
  const t = ((b.startX - a.startX) * by - (b.startY - a.startY) * bx) / det;
  const u = ((b.startX - a.startX) * ay - (b.startY - a.startY) * ax) / det;
  return t > 0 && t < 1 && u > 0 && u < 1 ? [a.startX + t * ax, a.startY + t * ay] : undefined;
}

/** Cuts a track where another one ends on it or crosses it, and at the joints of the board. */
function cut<T extends Segment>(item: T, others: T[], joints: Point[]): T[] {
  const places = [
    ...joints,
    ...others.flatMap((other) => {
      const cross = crossing(item, other);
      return [start(other), end(other), ...(cross ? [cross] : [])];
    })
  ].filter((p) => pointToSegment(p, start(item), end(item)) <= NEAR);
  const along = (p: Point): number => Math.hypot(p[0] - item.startX, p[1] - item.startY);
  const points = [start(item)];
  for (const p of places.sort((a, b) => along(a) - along(b))) {
    if (!same(p, points[points.length - 1]) && !same(p, end(item))) points.push(p);
  }
  points.push(end(item));
  return points.slice(1).map((p, i) => between(item, points[i], p));
}

/** Puts a branch before the second half of the track that it leaves, or the editor would join the two halves. */
function order<T extends Segment>(items: T[], joints: Point[]): T[] {
  const done: T[] = [];
  let waiting = items;
  const at = (list: Segment[], p: Point): Segment[] => list.filter((s) => same(start(s), p) || same(end(s), p));
  const mustWait = (item: Segment, pending: Segment[]): boolean =>
    [start(item), end(item)].some((p) => {
      if (joints.some((joint) => same(joint, p))) return false;
      const drawn = at(done, p);
      const continues = drawn.length > 0 && drawn.every((other) => inLine(other, item));
      return continues && at(pending, p).some((other) => !inLine(other, item));
    });
  while (waiting.length > 0) {
    const next: T[] = [];
    waiting.forEach((item, i) => {
      if (mustWait(item, [...waiting.slice(i + 1), ...next])) next.push(item);
      else done.push(item);
    });
    if (next.length === waiting.length) return [...done, ...next];
    waiting = next;
  }
  return done;
}

/** Whether two tracks of one net and layer share a stretch, not just a point. */
export function overlap(a: Segment, b: Segment): boolean {
  if (a.net !== b.net || !Object.is(a.layer, b.layer) || !inLine(a, b)) return false;
  const shared = [
    ...[start(a), end(a)].filter((p) => pointToSegment(p, start(b), end(b)) <= NEAR),
    ...[start(b), end(b)].filter((p) => pointToSegment(p, start(a), end(a)) <= NEAR)
  ];
  return shared.some((p) => !same(p, shared[0]));
}

/** Whether the editor would make one track of both. */
const joinable = (a: Segment, b: Segment): boolean =>
  a.net === b.net && Object.is(a.layer, b.layer) && sameWidth(a, b) && inLine(a, b) && touches(a, b);

/** The old tracks that the editor would join with the new ones, nearest first. */
function findJoined<T extends Segment>(items: T[], drawn: T[]): T[] {
  const found: T[] = [];
  for (let last = -1; last < found.length;) {
    last = found.length;
    const next = drawn.filter((old) => !found.includes(old) && [...items, ...found].some((one) => joinable(old, one)));
    found.push(...next);
    if (next.length === 0) break;
  }
  return found;
}

/**
 * `joints` and `drawn` are the pads, vias and tracks that are already on the board. A track of `drawn` that the editor
 * would join with a new one is in `replaced`: it has to go first, because it is part of the returned tracks.
 */
export function settleTracks<T extends Segment, D extends Segment = Segment>(
  tracks: T[],
  joints: Joint[] = [],
  drawn: D[] = []
): { tracks: T[]; replaced: D[] } {
  const groups = new Map<string, T[]>();
  for (const track of tracks.filter((item) => lengthOf(item) > NEAR)) {
    const key = `${track.layer}|${track.net}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(track);
  }
  const replaced: D[] = [];
  const settled = [...groups.values()].flatMap((items) => {
    const { net, layer } = items[0];
    const here = joints
      .filter((joint) => joint.net === net && (joint.layer === layer || joint.layer === 12))
      .map((joint): Point => [joint.x, joint.y]);
    const near = drawn.filter((old) => old.net === net && old.layer === layer && lengthOf(old) > NEAR);
    const old = findJoined<Segment>(items, near) as D[];
    // The new ones come first, so that a joined track keeps the other fields of a new one.
    const joined = join([...items, ...old.map((track) => between(items[0], start(track), end(track), track))]);
    for (const other of near.filter((track) => !old.includes(track))) {
      here.push(start(other), end(other));
      for (const item of joined) {
        const cross = crossing(item, other);
        if (cross) here.push(cross);
      }
    }
    const pieces = joined.flatMap((item) =>
      cut(
        item,
        joined.filter((other) => other !== item),
        here
      )
    );
    // An old track that ends at a pad stays as it is, so it needs no replacement.
    const unchanged = new Set<T>();
    for (const track of old) {
      const twin = pieces.find((piece) => !unchanged.has(piece) && samePlace(piece, track));
      if (twin) unchanged.add(twin);
      else replaced.push(track);
    }
    return order(
      pieces.filter((piece) => !unchanged.has(piece)),
      here
    );
  });
  return { tracks: settled, replaced };
}
