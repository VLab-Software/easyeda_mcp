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
  /** Tracks that differ in this are not joined. */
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
const between = <T extends Segment>(item: T, a: Point, b: Point): T => ({
  ...item,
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
      if (
        other.width !== item.width ||
        Boolean(other.locked) !== Boolean(item.locked) ||
        !inLine(other, item) ||
        !touches(other, item)
      )
        continue;
      const ends = [start(other), end(other), start(item), end(item)];
      let best: [Point, Point] = [ends[0], ends[1]];
      for (const a of ends) {
        for (const b of ends) {
          if (Math.hypot(a[0] - b[0], a[1] - b[1]) > Math.hypot(best[0][0] - best[1][0], best[0][1] - best[1][1])) {
            best = [a, b];
          }
        }
      }
      item = between(other, ...best);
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

/** `joints` and `drawn` are the pads, vias and tracks that are already on the board. */
export function settleTracks<T extends Segment>(tracks: T[], joints: Joint[] = [], drawn: Segment[] = []): T[] {
  const groups = new Map<string, T[]>();
  for (const track of tracks) {
    const key = `${track.layer}|${track.net}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(track);
  }
  return [...groups.values()].flatMap((items) => {
    const { net, layer } = items[0];
    const here = joints
      .filter((joint) => joint.net === net && (joint.layer === layer || joint.layer === 12))
      .map((joint): Point => [joint.x, joint.y]);
    const joined = join(items.filter((item) => lengthOf(item) > NEAR));
    for (const old of drawn.filter((item) => item.net === net && item.layer === layer)) {
      here.push(start(old), end(old));
      for (const item of joined) {
        const cross = crossing(item, old);
        if (cross) here.push(cross);
      }
    }
    return order(
      joined.flatMap((item) =>
        cut(
          item,
          joined.filter((other) => other !== item),
          here
        )
      ),
      here
    );
  });
}
