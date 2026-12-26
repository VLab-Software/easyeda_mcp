/**
 * Checks planned PCB copper against the board before anything is written. Pure geometry in mil.
 * Based on the plan check that @ch32v003j4m6 offered in issue #81.
 */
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
  points: Point[];
  closed: boolean;
  /** Half the copper width around `points`. */
  radius: number;
  hole?: { x: number; y: number; radius: number };
}

/** An area that forbids tracks. */
export interface Keepout {
  layer: number;
  polygon: Point[];
  fresh: boolean;
}

export interface PlanInput {
  /** Copper as it is now. */
  before: CopperItem[];
  /** Copper once the plan is applied. */
  after: CopperItem[];
  keepouts: Keepout[];
  outline: Point[][];
  /** Nets whose copper the plan changes. */
  touchedNets: Iterable<string>;
  /** Nets joined by a copper zone, whose connections cannot be judged from tracks alone. */
  pourNets: Iterable<string>;
}

export interface Clearances {
  between: (a: ShapeKind, b: ShapeKind) => number;
  holeToHole: number;
  source: string;
  /** False when the rule could not be read and a fixed value is used. */
  known: boolean;
}

export interface PlanReport {
  violationCount: number;
  violations: Array<{
    between: [string, string];
    gap: number;
    required: number;
    layer: number;
    x: number;
    y: number;
    rule: "clearance" | "hole_to_hole" | "board_edge" | "keepout";
  }>;
  openNets: Array<{ net: string; islands: number; islandsBefore: number; groups: string[][] }>;
  looseCopper: string[];
  netsWithCopperZone: string[];
}

type Box = [number, number, number, number];
type Shape = CopperItem & { box: Box };

export const ALL_LAYERS = 12;
/** Conversions between mm and mil change the last digits, so smaller differences are not violations. */
const TOLERANCE = 0.05;
const MAX_LISTED = 50;

function withBox(item: CopperItem): Shape {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of item.points) {
    box[0] = Math.min(box[0], x - item.radius);
    box[1] = Math.min(box[1], y - item.radius);
    box[2] = Math.max(box[2], x + item.radius);
    box[3] = Math.max(box[3], y + item.radius);
  }
  return { ...item, box };
}

function pointToSegment(p: Point, a: Point, b: Point): number {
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

function edges(shape: CopperItem): Array<[Point, Point]> {
  const { points, closed } = shape;
  if (points.length === 1) return [[points[0], points[0]]];
  const result: Array<[Point, Point]> = [];
  for (let i = 1; i < points.length; i++) result.push([points[i - 1], points[i]]);
  if (closed) result.push([points[points.length - 1], points[0]]);
  return result;
}

function gapBetween(a: CopperItem, b: CopperItem): number {
  if (a.closed && insidePolygon(b.points[0], a.points)) return 0;
  if (b.closed && insidePolygon(a.points[0], b.points)) return 0;
  const others = edges(b);
  let smallest = Infinity;
  for (const [p, q] of edges(a)) {
    for (const [r, s] of others) smallest = Math.min(smallest, segmentGap(p, q, r, s));
  }
  return Math.max(0, smallest - a.radius - b.radius);
}

const apart = (a: Box, b: Box, margin: number): boolean =>
  a[0] - margin > b[2] || b[0] - margin > a[2] || a[1] - margin > b[3] || b[1] - margin > a[3];

const shareLayer = (a: { layer: number }, b: { layer: number }): boolean =>
  a.layer === b.layer || a.layer === ALL_LAYERS || b.layer === ALL_LAYERS;

const round = (value: number): number => Math.round(value * 100) / 100;

/** Groups the touching copper of one net. */
function islandsOf(items: Shape[]): Shape[][] {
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

const padIslands = (islands: Shape[][]): string[][] =>
  islands
    .map((group) => group.filter((item) => item.pad).map((item) => item.label))
    .filter((labels) => labels.length > 0);

const samePlace = (a: Point, b: Point): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.5;
const isClosed = (points: Point[]): boolean => points.length > 3 && samePlace(points[0], points[points.length - 1]);

function areaOf(points: Point[]): number {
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

export function checkPlan(input: PlanInput, clearances: Clearances): PlanReport {
  const items = input.after.map(withBox);
  const violations: PlanReport["violations"] = [];
  const report = (
    rule: PlanReport["violations"][number]["rule"],
    a: Shape,
    b: { label: string; box: Box },
    gap: number,
    required: number
  ): void => {
    violations.push({
      between: [a.label, b.label],
      gap: round(gap),
      required: round(required),
      layer: a.layer,
      x: round((Math.max(a.box[0], b.box[0]) + Math.min(a.box[2], b.box[2])) / 2),
      y: round((Math.max(a.box[1], b.box[1]) + Math.min(a.box[3], b.box[3])) / 2),
      rule
    });
  };

  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      if (!a.fresh && !b.fresh) continue;
      if (a.pad && b.pad && a.owner && a.owner === b.owner) continue;
      if (a.hole && b.hole) {
        const gap = Math.hypot(a.hole.x - b.hole.x, a.hole.y - b.hole.y) - a.hole.radius - b.hole.radius;
        if (gap < clearances.holeToHole - TOLERANCE) {
          report("hole_to_hole", a, b, Math.max(0, gap), clearances.holeToHole);
          continue;
        }
      }
      if ((a.net !== "" && a.net === b.net) || !shareLayer(a, b)) continue;
      const required = clearances.between(a.kind, b.kind);
      if (apart(a.box, b.box, required)) continue;
      const gap = gapBetween(a, b);
      if (gap < required - TOLERANCE) report("clearance", a, b, gap, required);
    }
  }

  const contours = joinContours(input.outline);
  // The largest closed contour is the board; the others inside it are cut-outs.
  const closed = contours.filter(isClosed).sort((a, b) => areaOf(b) - areaOf(a));
  const [border, ...cutouts] = closed;
  const asArea = (points: Point[], label: string, layer: number, closed: boolean): Shape =>
    withBox({ kind: "Board Outline", net: "", layer, label, fresh: false, points, closed, radius: 0 });
  const frames = contours.map((points) => asArea(points, "board outline", ALL_LAYERS, false));
  const keepouts = input.keepouts.map((area) => ({
    fresh: area.fresh,
    shape: asArea(area.polygon, "keepout area", area.layer, true)
  }));
  for (const item of items) {
    if (item.fresh) {
      const required = clearances.between(item.kind, "Board Outline");
      const outside = (point: Point): boolean =>
        (border !== undefined && !insidePolygon(point, border)) || cutouts.some((hole) => insidePolygon(point, hole));
      if (item.points.some(outside)) {
        report("board_edge", item, { label: "outside the board", box: item.box }, 0, required);
      } else {
        for (const frame of frames) {
          const gap = gapBetween(item, frame);
          if (gap < required - TOLERANCE) report("board_edge", item, frame, gap, required);
        }
      }
    }
    if (item.kind !== "Track") continue;
    for (const { fresh, shape } of keepouts) {
      if ((!fresh && !item.fresh) || !shareLayer(item, shape) || apart(item.box, shape.box, 0)) continue;
      if (gapBetween(item, shape) <= 0) report("keepout", item, shape, 0, 0);
    }
  }

  const poured = new Set(input.pourNets);
  const touched = [...new Set(input.touchedNets)].filter(Boolean).sort();
  const before = input.before.map(withBox);
  const openNets: PlanReport["openNets"] = [];
  const looseCopper: string[] = [];
  for (const net of touched) {
    if (poured.has(net)) continue;
    const islands = islandsOf(items.filter((item) => item.net === net));
    const groups = padIslands(islands);
    if (groups.length > 1) {
      openNets.push({
        net,
        islands: groups.length,
        islandsBefore: padIslands(islandsOf(before.filter((item) => item.net === net))).length,
        groups: groups.slice(0, 12).map((labels) => labels.slice(0, 12))
      });
    }
    for (const group of islands) if (!group.some((item) => item.pad)) looseCopper.push(group[0].label);
  }

  violations.sort((a, b) => a.gap - a.required - (b.gap - b.required));
  return {
    violationCount: violations.length,
    violations: violations.slice(0, MAX_LISTED),
    openNets: openNets.slice(0, MAX_LISTED),
    looseCopper: looseCopper.slice(0, MAX_LISTED),
    netsWithCopperZone: touched.filter((net) => poured.has(net))
  };
}

/** Straight pieces that follow an arc given by its ends and its signed angle in degrees. */
export function arcPoints(start: Point, end: Point, angle: number): Point[] {
  const chord = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const sweep = (angle * Math.PI) / 180;
  if (chord === 0 || Math.abs(Math.sin(sweep / 2)) < 1e-9) return [start, end];
  const middle: Point = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  // Distance from the chord to the centre, to the left of the direction of travel for a positive angle.
  const offset = chord / 2 / Math.tan(sweep / 2);
  const centre: Point = [
    middle[0] - ((end[1] - start[1]) / chord) * offset,
    middle[1] + ((end[0] - start[0]) / chord) * offset
  ];
  const radius = Math.hypot(start[0] - centre[0], start[1] - centre[1]);
  const first = Math.atan2(start[1] - centre[1], start[0] - centre[0]);
  const steps = Math.max(2, Math.ceil(Math.abs(angle) / 6));
  const points: Point[] = [start];
  for (let i = 1; i < steps; i++) {
    const a = first + (sweep * i) / steps;
    points.push([centre[0] + radius * Math.cos(a), centre[1] + radius * Math.sin(a)]);
  }
  points.push(end);
  return points;
}

/** `x`, `y` is the top left corner, and the rectangle turns around it. */
function rectangleContour([x, y, width, height, rotation = 0, corner = 0]: number[]): Point[] | undefined {
  if (![x, y, width, height, rotation, corner].every(Number.isFinite)) return undefined;
  const r = Math.max(0, Math.min(corner, width / 2, height / 2));
  const flat: Point[] =
    r === 0
      ? [
          [0, 0],
          [width, 0],
          [width, -height],
          [0, -height]
        ]
      : [
          ...arcPoints([0, -r], [r, 0], -90),
          ...arcPoints([width - r, 0], [width, -r], -90),
          ...arcPoints([width, -height + r], [width - r, -height], -90),
          ...arcPoints([r, -height], [0, -height + r], -90)
        ];
  const a = (rotation * Math.PI) / 180;
  const placed = [...flat, flat[0]].map(([dx, dy]): Point => [
    x + dx * Math.cos(a) - dy * Math.sin(a),
    y + dx * Math.sin(a) + dy * Math.cos(a)
  ]);
  return placed;
}

/** Reads one contour of an EasyEDA polygon source. Undefined when it has a form that is not supported here. */
export function parseContour(source: unknown): Point[] | undefined {
  if (!Array.isArray(source)) return undefined;
  if (Array.isArray(source[0])) return source.length === 1 ? parseContour(source[0]) : undefined;
  if (source[0] === "CIRCLE") {
    const [x, y, radius] = source.slice(1).map(Number);
    if (![x, y, radius].every(Number.isFinite)) return undefined;
    return Array.from({ length: 73 }, (_, i): Point => {
      const a = (2 * Math.PI * (i % 72)) / 72;
      return [x + radius * Math.cos(a), y + radius * Math.sin(a)];
    });
  }
  if (source[0] === "R") return rectangleContour(source.slice(1).map(Number));
  const points: Point[] = [];
  let i = 0;
  let mode = "L";
  while (i < source.length) {
    if (typeof source[i] === "string") {
      mode = source[i++] as string;
      if (mode !== "L" && mode !== "ARC") return undefined;
      continue;
    }
    const last = points[points.length - 1];
    if (mode === "ARC") {
      const [angle, x, y] = source.slice(i, i + 3) as number[];
      if (!last || ![angle, x, y].every(Number.isFinite)) return undefined;
      points.push(...arcPoints(last, [x, y], angle).slice(1));
      i += 3;
    } else {
      const [x, y] = source.slice(i, i + 2) as number[];
      if (![x, y].every(Number.isFinite)) return undefined;
      points.push([x, y]);
      i += 2;
    }
  }
  return points.length >= 2 ? points : undefined;
}

const MIL_PER_UNIT: Record<string, number> = { mm: 1 / 0.0254, mil: 1, inch: 1000, cm: 10 / 0.0254 };
const FALLBACK_CLEARANCE = 6;

/** Turns the board's spacing rules (lower triangle, rows named) into a lookup in mil. Uses the default rule unless one is named. */
export function clearancesFromRules(rules: unknown, ruleName?: string): Clearances {
  const spacing = (rules as any)?.config?.Spacing;
  const pick = (group: unknown): any =>
    group && typeof group === "object" ? Object.values(group).find((rule: any) => rule?.isSetDefault) : undefined;
  const other = pick(spacing?.["Other Spacing"]);
  const holeToHole = Number(other?.form?.hole2Hole ?? 0) * (MIL_PER_UNIT[String(other?.unit)] ?? 0);
  const rule = ruleName ? spacing?.["Safe Spacing"]?.[ruleName] : pick(spacing?.["Safe Spacing"]);
  const names: string[] = Array.isArray(rule?.row) ? rule.row : [];
  const tables: unknown[] = rule?.tables ? Object.values(rule.tables).map((table: any) => table?.content) : [];
  const scale = MIL_PER_UNIT[String(rule?.unit)];
  if (names.length === 0 || tables.length === 0 || !scale) {
    return {
      between: () => FALLBACK_CLEARANCE,
      holeToHole,
      source: `the board's spacing rule could not be read, so ${FALLBACK_CLEARANCE} mil was used`,
      known: false
    };
  }
  return {
    between: (a, b) => {
      const [i, j] = [names.indexOf(a), names.indexOf(b)];
      const values = tables
        .map((table: any) => table?.[Math.max(i, j)]?.[Math.min(i, j)])
        .filter((value): value is number => typeof value === "number");
      return values.length > 0 ? Math.max(...values) * scale : FALLBACK_CLEARANCE;
    },
    holeToHole,
    source: ruleName ? `spacing rule "${ruleName}"` : "default spacing rule of the board",
    known: true
  };
}
