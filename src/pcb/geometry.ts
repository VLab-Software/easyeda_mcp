/** Copper shapes of a PCB and the geometry shared by the plan check and the router. Lengths are in mil. */
export type Point = [number, number];
export type ShapeKind =
  "Track" | "SMD Pad" | "TH Pad" | "Via" | "Fill Region/Teardrop" | "Slot Region" | "Board Outline";

export interface CopperItem {
  kind: ShapeKind;
  net: string;
  /** 12 means every copper layer. */
  layer: number;
  label: string;
  /** Placed or changed by the plan. Conflicts between two items that were already there are not reported. */
  fresh: boolean;
  /** Component of a pad, when it has one. */
  owner?: string;
  pad?: boolean;
  /** Primitive of a track, arc or via that is on the board. */
  id?: string;
  arc?: boolean;
  locked?: boolean;
  points: Point[];
  closed: boolean;
  /** Half the copper width around `points`. */
  radius: number;
  hole?: { x: number; y: number; radius: number };
}

export type Box = [number, number, number, number];
export type Shape = CopperItem & { box: Box };

export const ALL_LAYERS = 12;
/** Conversions between mm and mil change the last digits, so smaller differences are not violations. */
export const TOLERANCE = 0.05;

export function withBox(item: CopperItem): Shape {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of item.points) {
    box[0] = Math.min(box[0], x - item.radius);
    box[1] = Math.min(box[1], y - item.radius);
    box[2] = Math.max(box[2], x + item.radius);
    box[3] = Math.max(box[3], y + item.radius);
  }
  return { ...item, box };
}

export function pointToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

const cross = (o: Point, a: Point, b: Point): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function segmentGap(a: Point, b: Point, c: Point, d: Point): number {
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b));
}

export function insidePolygon(p: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function edges(shape: CopperItem): Array<[Point, Point]> {
  const { points, closed } = shape;
  if (points.length === 1) return [[points[0], points[0]]];
  const result: Array<[Point, Point]> = [];
  for (let i = 1; i < points.length; i++) result.push([points[i - 1], points[i]]);
  if (closed) result.push([points[points.length - 1], points[0]]);
  return result;
}

export function gapBetween(a: CopperItem, b: CopperItem): number {
  if (a.closed && insidePolygon(b.points[0], a.points)) return 0;
  if (b.closed && insidePolygon(a.points[0], b.points)) return 0;
  const others = edges(b);
  let smallest = Infinity;
  for (const [p, q] of edges(a)) {
    for (const [r, s] of others) smallest = Math.min(smallest, segmentGap(p, q, r, s));
  }
  return Math.max(0, smallest - a.radius - b.radius);
}

export const apart = (a: Box, b: Box, margin: number): boolean =>
  a[0] - margin > b[2] || b[0] - margin > a[2] || a[1] - margin > b[3] || b[1] - margin > a[3];

export const shareLayer = (a: { layer: number }, b: { layer: number }): boolean =>
  a.layer === b.layer || a.layer === ALL_LAYERS || b.layer === ALL_LAYERS;

/** Groups the touching copper of one net. */
export function islandsOf(items: Shape[]): Shape[][] {
  const parent = items.map((_, index) => index);
  const root = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]];
    return index;
  };
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const [a, b] = [items[i], items[j]];
      if (!shareLayer(a, b) || apart(a.box, b.box, TOLERANCE) || root(i) === root(j)) continue;
      if (gapBetween(a, b) <= TOLERANCE) parent[root(i)] = root(j);
    }
  }
  const groups = new Map<number, Shape[]>();
  items.forEach((item, index) => {
    const key = root(index);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  });
  return [...groups.values()];
}

const samePlace = (a: Point, b: Point): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.5;
export const isClosed = (points: Point[]): boolean =>
  points.length > 3 && samePlace(points[0], points[points.length - 1]);

export function areaOf(points: Point[]): number {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += points[j][0] * points[i][1] - points[i][0] * points[j][1];
  }
  return Math.abs(sum / 2);
}

/** Joins the separate lines and arcs that some boards use for their outline. */
export function joinContours(pieces: Point[][]): Point[][] {
  const result: Point[][] = [];
  const left = pieces.filter((piece) => piece.length > 1);
  while (left.length > 0) {
    let path = left.shift() as Point[];
    while (!isClosed(path)) {
      const end = path[path.length - 1];
      const start = path[0];
      const index = left.findIndex((piece) =>
        [piece[0], piece[piece.length - 1]].some((point) => samePlace(point, end) || samePlace(point, start))
      );
      if (index < 0) break;
      const [piece] = left.splice(index, 1);
      if (samePlace(piece[0], end)) path = [...path, ...piece.slice(1)];
      else if (samePlace(piece[piece.length - 1], end)) path = [...path, ...piece.slice(0, -1).reverse()];
      else if (samePlace(piece[piece.length - 1], start)) path = [...piece.slice(0, -1), ...path];
      else path = [...piece.slice(1).reverse(), ...path];
    }
    result.push(path);
  }
  return result;
}
