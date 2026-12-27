/**
 * Grid router for the PCB. It connects pads with tracks at 45 and 90 degrees and vias, keeps the spacing rules of the
 * board, and moves its own routes out of the way when a net has no free path (rip-up and reroute). Pure calculation in
 * mil: it reads a board model and returns copper, and never talks to the editor.
 */
import {
  ALL_LAYERS,
  apart,
  areaOf,
  gapBetween,
  insidePolygon,
  isClosed,
  islandsOf,
  joinContours,
  shareLayer,
  withBox,
  type Box,
  type CopperItem,
  type Point,
  type Shape,
  type ShapeKind
} from "./geometry.js";

export interface BoardModel {
  items: CopperItem[];
  outline: Point[][];
  /** Areas where tracks are not allowed. */
  keepouts: Array<{ layer: number; polygon: Point[] }>;
  /** Copper zones. The editor fills them around the routes when they are rebuilt. */
  pours: Array<{ net: string; layer: number; polygon: Point[] }>;
  /** Signal layers, from top to bottom. */
  layers: number[];
  clearances: {
    kinds: ShapeKind[];
    /** Spacing between two kinds of copper. The first table is the rule of the board. */
    tables: number[][][];
    /** Nets with a spacing rule of their own, as an index of `tables`. */
    netTables?: Record<string, number>;
    holeToHole: number;
  };
  track: { min: number; preferred: number };
  via: { diameter: number; holeDiameter: number };
}

export interface RouterOptions {
  /** Nets to route. All nets with open connections by default. */
  nets?: string[];
  ignoreNets?: string[];
  /** Layers to use, out of the signal layers of the board. */
  layers?: number[];
  trackWidth?: number;
  netWidths?: Record<string, number>;
  via?: { diameter: number; holeDiameter: number };
  timeLimitMs?: number;
  /** Distance between grid lines. */
  grid?: number;
}

export interface RoutedTrack {
  net: string;
  layer: number;
  width: number;
  points: Point[];
}

export interface RouteResult {
  tracks: RoutedTrack[];
  vias: Array<{ net: string; x: number; y: number; diameter: number; holeDiameter: number }>;
  routedNets: string[];
  /** Nets that are still open, with the pads of each separate group. */
  openNets: Array<{ net: string; groups: string[][] }>;
  /** Nets that needed a thinner track than the one asked for. */
  narrowedNets: Array<{ net: string; width: number }>;
  stats: { trackLength: number; viaCount: number; ripUps: number; grid: number; elapsedMs: number; timedOut: boolean };
}

/** What one via costs, as a length of track. */
const VIA_COST = 60;
const TURN_COST = 2;
const SHARP_TURN_COST = 60;
/** Tracks across the preferred direction of a layer cost a little more, so that layers do not block each other. */
const CROSS_DIRECTION = 1.15;
const MAX_TRIES = 40;
const MAX_CELLS = 2_500_000;
/** Order of the steps: right, left, up, down, and the diagonals. */
const STEP_X = [1, -1, 0, 0, 1, 1, -1, -1];
const STEP_Y = [0, 0, 1, -1, 1, -1, 1, -1];

/** A binary heap of cells ordered by cost. */
class Heap {
  private keys = new Float64Array(1024);
  private values = new Int32Array(1024);
  size = 0;

  push(key: number, value: number): void {
    if (this.size === this.keys.length) {
      const [keys, values] = [new Float64Array(this.size * 2), new Int32Array(this.size * 2)];
      keys.set(this.keys);
      values.set(this.values);
      [this.keys, this.values] = [keys, values];
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= key) break;
      this.keys[i] = this.keys[parent];
      this.values[i] = this.values[parent];
      i = parent;
    }
    this.keys[i] = key;
    this.values[i] = value;
  }

  pop(): number {
    const top = this.values[0];
    const last = --this.size;
    const [key, value] = [this.keys[last], this.values[last]];
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= last) break;
      if (child + 1 < last && this.keys[child + 1] < this.keys[child]) child++;
      if (this.keys[child] >= key) break;
      this.keys[i] = this.keys[child];
      this.values[i] = this.values[child];
      i = child;
    }
    this.keys[i] = key;
    this.values[i] = value;
    return top;
  }

  clear(): void {
    this.size = 0;
  }
}

class Grid {
  readonly nx: number;
  readonly ny: number;
  readonly cells: number;

  constructor(
    readonly box: Box,
    readonly pitch: number
  ) {
    this.nx = Math.floor((box[2] - box[0]) / pitch) + 1;
    this.ny = Math.floor((box[3] - box[1]) / pitch) + 1;
    this.cells = this.nx * this.ny;
  }

  x(cell: number): number {
    return this.box[0] + (cell % this.nx) * this.pitch;
  }
  y(cell: number): number {
    return this.box[1] + Math.floor(cell / this.nx) * this.pitch;
  }

  /** Calls `visit` with the range of cells of each row that is between two x positions. */
  private row(row: number, from: number, to: number, visit: (start: number, end: number) => void): void {
    const start = Math.max(0, Math.ceil((from - this.box[0]) / this.pitch));
    const end = Math.min(this.nx - 1, Math.floor((to - this.box[0]) / this.pitch));
    if (start <= end) visit(row * this.nx + start, row * this.nx + end + 1);
  }

  private rows(low: number, high: number): [number, number] {
    return [
      Math.max(0, Math.ceil((low - this.box[1]) / this.pitch)),
      Math.min(this.ny - 1, Math.floor((high - this.box[1]) / this.pitch))
    ];
  }

  /** Cells closer than `r` to a segment. */
  capsule(a: Point, b: Point, r: number, visit: (start: number, end: number) => void): void {
    const [first, last] = this.rows(Math.min(a[1], b[1]) - r, Math.max(a[1], b[1]) + r);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [nx, ny] = length > 0 ? [(-(b[1] - a[1]) / length) * r, ((b[0] - a[0]) / length) * r] : [0, 0];
    // The straight part of the capsule, whose sides are r away from the segment.
    const corners: Point[] = [
      [a[0] + nx, a[1] + ny],
      [b[0] + nx, b[1] + ny],
      [b[0] - nx, b[1] - ny],
      [a[0] - nx, a[1] - ny]
    ];
    for (let row = first; row <= last; row++) {
      const y = this.box[1] + row * this.pitch;
      let [from, to] = [Infinity, -Infinity];
      for (const [cx, cy] of [a, b]) {
        const half = r * r - (y - cy) * (y - cy);
        if (half < 0) continue;
        from = Math.min(from, cx - Math.sqrt(half));
        to = Math.max(to, cx + Math.sqrt(half));
      }
      if (length > 0) {
        for (let i = 0; i < 4; i++) {
          const [p, q] = [corners[i], corners[(i + 1) % 4]];
          if (Math.min(p[1], q[1]) > y || Math.max(p[1], q[1]) < y || p[1] === q[1]) continue;
          const x = p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]);
          from = Math.min(from, x);
          to = Math.max(to, x);
        }
      }
      if (from <= to) this.row(row, from, to, visit);
    }
  }

  /** Cells inside a polygon. */
  inside(polygon: Point[], visit: (start: number, end: number) => void): void {
    const [first, last] = this.rows(Math.min(...polygon.map((p) => p[1])), Math.max(...polygon.map((p) => p[1])));
    for (let row = first; row <= last; row++) {
      const y = this.box[1] + row * this.pitch;
      const crossings: number[] = [];
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [[xi, yi], [xj, yj]] = [polygon[i], polygon[j]];
        if (yi > y !== yj > y) crossings.push(xi + ((y - yi) / (yj - yi)) * (xj - xi));
      }
      crossings.sort((p, q) => p - q);
      for (let i = 0; i + 1 < crossings.length; i += 2) this.row(row, crossings[i], crossings[i + 1], visit);
    }
  }

  /** Cells closer than `r` to the copper of an item, or inside it. */
  around(item: CopperItem, r: number, visit: (start: number, end: number) => void): void {
    const reach = item.radius + r;
    const { points, closed } = item;
    if (closed) this.inside(points, visit);
    if (reach < 0) return;
    if (points.length === 1) this.capsule(points[0], points[0], reach, visit);
    for (let i = 1; i < points.length; i++) this.capsule(points[i - 1], points[i], reach, visit);
    if (closed) this.capsule(points[points.length - 1], points[0], reach, visit);
  }
}

type Routed = Shape & { via?: { diameter: number; holeDiameter: number } };

/** The largest and smallest side of the box of an item that has only straight sides, or its diameter. */
const smallestSide = (item: Shape): number => {
  if (item.points.length === 1) return item.radius * 2;
  const sides = item.points.map((p, i) => {
    const q = item.points[(i + 1) % item.points.length];
    return Math.hypot(q[0] - p[0], q[1] - p[1]);
  });
  const longEnough = sides.filter((side) => side > 0.5);
  return item.closed ? Math.min(...longEnough) + item.radius * 2 : item.radius * 2;
};

/** Leaves the event loop free, so that the connection to the editor stays alive during a long calculation. */
const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export async function routeBoard(board: BoardModel, options: RouterOptions = {}): Promise<RouteResult> {
  const started = Date.now();
  const deadline = started + (options.timeLimitMs ?? 40_000);
  const layers = options.layers?.length ? board.layers.filter((id) => options.layers!.includes(id)) : board.layers;
  if (layers.length === 0) throw new Error("None of the layers to use is a signal layer of this board.");
  const via = options.via ?? board.via;
  const { kinds, tables, netTables = {}, holeToHole } = board.clearances;
  /** The larger spacing of the rules of both nets. */
  const spacing = (a: ShapeKind, b: ShapeKind, netA: string, netB = ""): number => {
    const [i, j] = [kinds.indexOf(a), kinds.indexOf(b)];
    return Math.max(tables[netTables[netA] ?? 0][i][j], tables[netTables[netB] ?? 0][i][j]);
  };

  const contours = joinContours(board.outline);
  const closed = contours.filter(isClosed).sort((a, b) => areaOf(b) - areaOf(a));
  const [border, ...cutouts] = closed;
  if (!border) throw new Error("The board needs a closed outline before it can be routed.");
  const frame = withBox({
    kind: "Board Outline",
    net: "",
    layer: 0,
    label: "",
    fresh: false,
    points: border,
    closed: false,
    radius: 0
  });
  const area = (frame.box[2] - frame.box[0]) * (frame.box[3] - frame.box[1]);
  const pitch = Math.max(options.grid ?? 4, Math.sqrt((area * layers.length) / (MAX_CELLS * 2)));
  const grid = new Grid(frame.box, pitch);
  const { nx, ny, cells } = grid;
  // Between two grid points a diagonal step comes a little closer to an obstacle than its ends.
  const sag = pitch * Math.SQRT1_2;
  const reachOf = (distance: number): number => Math.hypot(distance, sag);

  const fixed = board.items.map(withBox);
  const routed = new Map<string, Routed[]>();
  const ownWidth = (net: string): number => options.netWidths?.[net] ?? options.trackWidth ?? board.track.preferred;
  const narrowed = new Map<string, number>();
  const poursOf = (net: string): BoardModel["pours"] => board.pours.filter((pour) => pour.net === net);

  /** Cells that no copper of this width may use: outside the board, near its edge, and in keepouts. */
  const bases = new Map<string, Uint8Array[]>();
  function baseFor(width: number, net: string): Uint8Array[] {
    const key = `${width}/${netTables[net] ?? 0}`;
    const known = bases.get(key);
    if (known) return known;
    const blocked = (half: number, kind: ShapeKind, layer: number | undefined, extra: number): Uint8Array => {
      const map = new Uint8Array(cells).fill(1);
      const block = (start: number, end: number): void => void map.fill(1, start, end);
      grid.inside(border, (start, end) => map.fill(0, start, end));
      for (const hole of cutouts) grid.inside(hole, block);
      const distance = Math.hypot(half + spacing(kind, "Board Outline", net), extra);
      for (const contour of contours) {
        for (let i = 1; i < contour.length; i++) grid.capsule(contour[i - 1], contour[i], distance, block);
      }
      for (const keepout of board.keepouts) {
        if (layer !== undefined && keepout.layer !== layer && keepout.layer !== ALL_LAYERS) continue;
        const shape = { points: keepout.polygon, closed: true, radius: 0 } as CopperItem;
        grid.around(shape, half + 0.1, block);
      }
      return map;
    };
    const maps = [
      ...layers.map((layer) => blocked(width / 2, "Track", layer, sag)),
      blocked(via.diameter / 2, "Via", undefined, 0)
    ];
    bases.set(key, maps);
    return maps;
  }

  const layerCount = layers.length;
  const total = cells * layerCount;
  const hard = Array.from({ length: layerCount + 1 }, () => new Uint8Array(cells));
  const soft = Array.from({ length: layerCount + 1 }, () => new Float32Array(cells));
  const history = layers.map(() => new Float32Array(cells));
  const cost = new Float32Array(total);
  const parent = new Int32Array(total);
  /** Which search wrote `cost` and `parent` of a cell, so that they do not have to be cleared. */
  const visited = new Int32Array(total);
  const target = new Int32Array(total);
  const heap = new Heap();
  let search = 0;
  let ripUps = 0;

  /** Marks the cells where the copper of `net` would come too close to an item. */
  function block(item: Routed, net: string, half: number, penalty: number | undefined): void {
    const mark = (index: number, reach: number, shape: CopperItem = item): void =>
      grid.around(shape, reach, (start, end) => {
        if (penalty === undefined) hard[index].fill(1, start, end);
        else soft[index].fill(penalty, start, end);
      });
    const same = net !== "" && item.net === net;
    if (!same) {
      layers.forEach((layer, index) => {
        if (item.layer === layer || item.layer === ALL_LAYERS)
          mark(index, reachOf(half + spacing("Track", item.kind, net, item.net)));
      });
      mark(layerCount, via.diameter / 2 + spacing("Via", item.kind, net, item.net));
    } else if (item.pad && item.layer !== ALL_LAYERS) {
      // No via in a pad: solder would run into it.
      mark(layerCount, via.diameter / 2 + 1);
    }
    if (item.hole) {
      const drilled = {
        points: [[item.hole.x, item.hole.y]],
        closed: false,
        radius: item.hole.radius
      } as unknown as CopperItem;
      mark(layerCount, via.holeDiameter / 2 + holeToHole, drilled);
    }
  }

  const layerIndex = (layer: number): number => layers.indexOf(layer);
  /** Grid cells well inside the copper of an item, where a track may start or end. */
  function landing(item: Shape, visit: (cell: number) => void): void {
    const each = (start: number, end: number): void => {
      for (let i = start; i < end; i++) visit(i);
    };
    let found = 0;
    const count = (start: number, end: number): void => {
      found += end - start;
      each(start, end);
    };
    if (item.closed) {
      // The middle of the pad: the pad without the part near its sides.
      const margin = Math.min(smallestSide(item) * 0.3, 20);
      const flags = new Set<number>();
      grid.inside(item.points, (start, end) => {
        for (let i = start; i < end; i++) flags.add(i);
      });
      for (let i = 0; i < item.points.length; i++) {
        const next = item.points[(i + 1) % item.points.length];
        grid.capsule(item.points[i], next, Math.max(0, margin - item.radius), (start, end) => {
          for (let k = start; k < end; k++) flags.delete(k);
        });
      }
      found = flags.size;
      flags.forEach(visit);
    } else {
      grid.around(item, Math.max(-item.radius * 0.4, sag * 1.01 - item.radius), count);
    }
    if (found === 0) {
      const middle = item.points.reduce((sum, p): Point => [sum[0] + p[0], sum[1] + p[1]], [0, 0] as Point);
      const [x, y] = [middle[0] / item.points.length, middle[1] / item.points.length];
      const [column, row] = [Math.round((x - grid.box[0]) / pitch), Math.round((y - grid.box[1]) / pitch)];
      if (column >= 0 && row >= 0 && column < nx && row < ny) visit(row * nx + column);
    }
  }

  const itemsOf = (net: string): Routed[] => [...fixed.filter((item) => item.net === net), ...(routed.get(net) ?? [])];
  const touchesPour = (item: Shape, pours: BoardModel["pours"]): boolean =>
    pours.some(
      (pour) =>
        (item.layer === ALL_LAYERS || item.layer === pour.layer) &&
        item.points.some((p) => insidePolygon(p, pour.polygon))
    );

  /** The separate pieces of a net that have to be joined, and whether one of them is joined by a copper zone. */
  function groupsOf(net: string): { groups: Shape[][]; poured: Shape[] } {
    const pours = poursOf(net);
    const groups: Shape[][] = [];
    const poured: Shape[] = [];
    for (const group of islandsOf(itemsOf(net) as Shape[])) {
      if (!group.some((item) => item.pad)) continue;
      if (group.some((item) => touchesPour(item, pours))) poured.push(...group);
      else groups.push(group);
    }
    return { groups, poured };
  }
  const isOpen = (net: string): boolean => {
    const { groups, poured } = groupsOf(net);
    return groups.length + (poured.length > 0 || poursOf(net).length > 0 ? 1 : 0) > 1;
  };

  /** Finds the cheapest path from one group to the others, and returns its copper. */
  function connect(
    net: string,
    width: number,
    source: Shape[],
    targets: Shape[],
    zones: BoardModel["pours"]
  ): Routed[] | undefined {
    search++;
    heap.clear();
    const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    const each = (item: Shape, visit: (node: number) => void): void => {
      layers.forEach((layer, index) => {
        if (item.layer === layer || item.layer === ALL_LAYERS) landing(item, (cell) => visit(index * cells + cell));
      });
    };
    for (const item of targets) {
      each(item, (node) => {
        target[node] = search;
        const cell = node % cells;
        const [column, row] = [cell % nx, Math.floor(cell / nx)];
        if (column < box[0]) box[0] = column;
        if (column > box[2]) box[2] = column;
        if (row < box[1]) box[1] = row;
        if (row > box[3]) box[3] = row;
      });
    }
    // A zone can be reached from anywhere above it, so there is no distance to aim for.
    const zoneAt = (cell: number): boolean => {
      const p: Point = [grid.x(cell), grid.y(cell)];
      return zones.some((zone) => insidePolygon(p, zone.polygon));
    };
    const zoneLayers = new Set(zones.map((zone) => layerIndex(zone.layer)));
    const remaining = (cell: number): number => {
      if (zones.length > 0) return 0;
      const [column, row] = [cell % nx, Math.floor(cell / nx)];
      const dx = Math.max(box[0] - column, column - box[2], 0);
      const dy = Math.max(box[1] - row, row - box[3], 0);
      return (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)) * pitch;
    };
    const offer = (node: number, value: number, from: number): void => {
      if (visited[node] === search && cost[node] <= value + 1e-4) return;
      visited[node] = search;
      cost[node] = value;
      parent[node] = from;
      heap.push(value + remaining(node % cells), node);
    };
    for (const item of source) {
      each(item, (node) => {
        if (!hard[Math.floor(node / cells)][node % cells]) offer(node, 0, -1);
      });
    }

    let end = -1;
    let drop = false;
    const viaHard = hard[layerCount];
    const viaSoft = soft[layerCount];
    /** The path into a zone through a via, which competes with the paths still open. */
    let bestDrop = Infinity;
    let dropAt = -1;
    let popped = 0;
    while (heap.size > 0) {
      const node = heap.pop();
      const index = Math.floor(node / cells);
      const cell = node % cells;
      const here = cost[node];
      if (here >= bestDrop) {
        end = dropAt;
        drop = true;
        break;
      }
      if (target[node] === search || (zoneLayers.has(index) && parent[node] !== -1 && zoneAt(cell))) {
        end = node;
        break;
      }
      // Now and then, so that a hard search does not run far past the time limit.
      if ((++popped & 0xffff) === 0 && Date.now() > deadline + 2_000) return undefined;
      const [column, row] = [cell % nx, Math.floor(cell / nx)];
      const from = parent[node];
      const last = from >= 0 && Math.floor(from / cells) === index ? cell - (from % cells) : 0;
      for (let step = 0; step < 8; step++) {
        const [x, y] = [column + STEP_X[step], row + STEP_Y[step]];
        if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
        const next = y * nx + x;
        if (hard[index][next]) continue;
        let turn = 0;
        if (last !== 0 && next - cell !== last) {
          const [lx, ly] = [column - ((cell - last) % nx), row - Math.floor((cell - last) / nx)];
          const dot = lx * STEP_X[step] + ly * STEP_Y[step];
          turn = dot > 0 ? TURN_COST : SHARP_TURN_COST;
        }
        const length = step < 4 ? pitch : pitch * Math.SQRT2;
        const across = layerCount > 1 && (index % 2 === 0 ? step === 2 || step === 3 : step < 2) ? CROSS_DIRECTION : 1;
        offer(index * cells + next, here + length * (across + soft[index][next] + history[index][next]) + turn, node);
      }
      if (viaHard[cell]) continue;
      const viaCost = here + VIA_COST * (1 + viaSoft[cell]);
      if (zones.length > 0 && viaCost < bestDrop && zoneAt(cell)) {
        bestDrop = viaCost;
        dropAt = node;
      }
      for (let other = 0; other < layerCount; other++) {
        if (other !== index && !hard[other][cell]) offer(other * cells + cell, viaCost, node);
      }
    }
    if (end < 0 && dropAt >= 0) {
      end = dropAt;
      drop = true;
    }
    if (end < 0) return undefined;

    const path: number[] = [];
    for (let node = end; node >= 0; node = parent[node]) path.push(node);
    const at = (node: number): Point => [grid.x(node % cells), grid.y(node % cells)];
    const copper: Routed[] = [];
    const addVia = ([x, y]: Point): void => {
      copper.push({
        ...withBox({
          kind: "Via",
          net,
          layer: ALL_LAYERS,
          label: "via",
          fresh: true,
          points: [[x, y]],
          closed: false,
          radius: via.diameter / 2,
          hole: { x, y, radius: via.holeDiameter / 2 }
        }),
        via
      });
    };
    if (drop) addVia(at(end));
    for (let i = 0; i + 1 < path.length;) {
      const index = Math.floor(path[i] / cells);
      if (Math.floor(path[i + 1] / cells) !== index) {
        addVia(at(path[i]));
        i++;
        continue;
      }
      const points: Point[] = [at(path[i])];
      let j = i + 1;
      while (j < path.length && Math.floor(path[j] / cells) === index) {
        const straight = j + 1 < path.length && path[j + 1] - path[j] === path[j] - path[j - 1];
        if (!straight) points.push(at(path[j]));
        j++;
      }
      for (let k = 1; k < points.length; k++) {
        copper.push(
          withBox({
            kind: "Track",
            net,
            layer: layers[index],
            label: "track",
            fresh: true,
            points: [points[k - 1], points[k]],
            closed: false,
            radius: width / 2
          })
        );
      }
      i = j - 1;
    }
    return copper;
  }

  /** Marks the obstacles for one net. The routes of the router itself can be crossed at a price when `penalty` is given. */
  function prepare(net: string, width: number, penalty: number | undefined): void {
    baseFor(width, net).forEach((map, index) => hard[index].set(map));
    for (const map of soft) map.fill(0);
    for (const item of fixed) block(item, net, width / 2, undefined);
    for (const [other, items] of routed)
      for (const item of items) block(item, net, width / 2, other === net ? undefined : penalty);
  }

  /** Joins every open piece of a net. Returns false when a piece has no path. */
  function routeNet(net: string, width: number, penalty: number | undefined): boolean {
    prepare(net, width, penalty);
    const zones = poursOf(net);
    let complete = true;
    const skipped = new Set<CopperItem>();
    for (;;) {
      const { groups, poured } = groupsOf(net);
      const open = groups.filter((group) => !group.some((item) => skipped.has(item)));
      const hasZone = zones.length > 0;
      if (open.length === 0 || (!hasZone && groups.length < 2)) break;
      open.sort((a, b) => a.length - b.length);
      const source = open[0];
      const targets = [...groups.filter((group) => group !== source).flat(), ...poured];
      const copper = connect(net, width, source, targets, zones);
      if (!copper) {
        complete = false;
        // The other pieces may still find each other.
        for (const item of source) skipped.add(item);
        continue;
      }
      if (copper.length === 0) {
        // The path is one cell long: the pieces already meet there.
        for (const item of source) skipped.add(item);
        continue;
      }
      const list = routed.get(net) ?? [];
      list.push(...copper);
      routed.set(net, list);
      for (const item of copper) block(item, net, width / 2, undefined);
    }
    return complete;
  }

  const lengthOf = (items: Routed[]): number =>
    items.reduce(
      (sum, item) =>
        sum +
        (item.via
          ? VIA_COST
          : Math.hypot(item.points[1][0] - item.points[0][0], item.points[1][1] - item.points[0][1])),
      0
    );
  /** Nets whose routes the new copper of `net` comes too close to. */
  function conflictsOf(net: string): string[] {
    const mine = routed.get(net) ?? [];
    const result: string[] = [];
    for (const [other, items] of routed) {
      if (other === net) continue;
      const hit = mine.some((a) =>
        items.some((b) => {
          if (a.hole && b.hole) {
            const gap = Math.hypot(a.hole.x - b.hole.x, a.hole.y - b.hole.y) - a.hole.radius - b.hole.radius;
            if (gap < holeToHole - 0.01) return true;
          }
          const required = spacing(a.kind, b.kind, net, other) - 0.01;
          return shareLayer(a, b) && !apart(a.box, b.box, required) && gapBetween(a, b) < required;
        })
      );
      if (hit) result.push(other);
    }
    return result;
  }

  const wanted = new Set(options.nets ?? []);
  const ignored = new Set(options.ignoreNets ?? []);
  const nets = [...new Set(fixed.filter((item) => item.pad && item.net).map((item) => item.net))].filter(
    (net) => (wanted.size === 0 || wanted.has(net)) && !ignored.has(net) && isOpen(net)
  );
  // Short nets first: they have fewer ways around. Nets with a zone need only a via near each pad, so they go last.
  const spanOf = (net: string): number => {
    const boxes = fixed.filter((item) => item.net === net && item.pad).map((item) => item.box);
    const [left, bottom] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1]))];
    const [right, top] = [Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
    return right - left + top - bottom + (poursOf(net).length > 0 ? 1e6 : 0);
  };
  const span = new Map(nets.map((net) => [net, spanOf(net)]));
  const order = [...nets].sort((a, b) => span.get(a)! - span.get(b)!);

  let best: { open: number; length: number; routes: Map<string, Routed[]> } | undefined;
  const keepBest = (): void => {
    const open = nets.filter(isOpen).length;
    const length = [...routed.values()].reduce((sum, items) => sum + lengthOf(items), 0);
    if (!best || open < best.open || (open === best.open && length < best.length)) {
      best = { open, length, routes: new Map([...routed].map(([net, items]) => [net, [...items]])) };
    }
  };

  const queue = [...order];
  const tries = new Map<string, number>();
  while (queue.length > 0 && Date.now() < deadline) {
    const net = queue.shift()!;
    const attempt = (tries.get(net) ?? 0) + 1;
    tries.set(net, attempt);
    routed.delete(net);
    let width = narrowed.get(net) ?? ownWidth(net);
    // Crossing other routes gets dearer with every try, so that two nets do not push each other away forever.
    const penalty = Math.min(3 + 2 * attempt, 25);
    if (!routeNet(net, width, penalty)) {
      // No path even across the routes of other nets: the track is too wide for the gaps between the pads.
      const thinner = [Math.min(width, board.track.preferred), board.track.min].find((value) => value < width - 0.01);
      if (thinner !== undefined) {
        routed.delete(net);
        width = thinner;
        narrowed.set(net, width);
        routeNet(net, width, penalty);
      }
    }
    for (const other of conflictsOf(net)) {
      ripUps++;
      for (const item of routed.get(other) ?? []) {
        layers.forEach((layer, index) => {
          if (item.layer !== layer && item.layer !== ALL_LAYERS) return;
          grid.around(item, 0, (start, end) => {
            for (let i = start; i < end; i++) history[index][i] += 0.3;
          });
        });
      }
      routed.delete(other);
      if (!queue.includes(other) && (tries.get(other) ?? 0) < MAX_TRIES) queue.push(other);
    }
    if (queue.length < 3) keepBest();
    await pause();
  }
  keepBest();
  routed.clear();
  for (const [net, items] of best!.routes) routed.set(net, items);

  // Last chance for nets that were pushed out, then a second pass that shortens what is there. Nothing is crossed now.
  const finish = deadline + 3_000;
  for (const net of order) {
    if (Date.now() > finish) break;
    const width = narrowed.get(net) ?? ownWidth(net);
    const old = routed.get(net);
    const wasOpen = isOpen(net);
    if (!wasOpen && Date.now() > deadline) continue;
    routed.delete(net);
    const complete = routeNet(net, width, undefined);
    const now = routed.get(net) ?? [];
    const better = complete
      ? wasOpen || lengthOf(now) < lengthOf(old ?? [])
      : wasOpen && now.length > (old?.length ?? 0);
    if (!better) {
      if (old) routed.set(net, old);
      else routed.delete(net);
    }
    await pause();
  }

  const all = [...routed.values()].flat();
  const tracks = all.filter((item) => !item.via);
  const open = nets.filter(isOpen);
  return {
    tracks: tracks.map((item) => ({ net: item.net, layer: item.layer, width: item.radius * 2, points: item.points })),
    vias: all.flatMap((item) =>
      item.via ? [{ net: item.net, x: item.points[0][0], y: item.points[0][1], ...item.via }] : []
    ),
    routedNets: nets.filter((net) => !open.includes(net)),
    openNets: open.map((net) => {
      const { groups, poured } = groupsOf(net);
      return {
        net,
        groups: [...groups, ...(poured.length > 0 ? [poured] : [])].map((group) =>
          group.filter((item) => item.pad).map((item) => item.label)
        )
      };
    }),
    narrowedNets: [...narrowed].filter(([net]) => routed.has(net)).map(([net, width]) => ({ net, width })),
    stats: {
      trackLength: Math.round(
        tracks.reduce(
          (sum, item) => sum + Math.hypot(item.points[1][0] - item.points[0][0], item.points[1][1] - item.points[0][1]),
          0
        )
      ),
      viaCount: all.length - tracks.length,
      ripUps,
      grid: Math.round(pitch * 100) / 100,
      elapsedMs: Date.now() - started,
      timedOut: Date.now() > deadline
    }
  };
}
