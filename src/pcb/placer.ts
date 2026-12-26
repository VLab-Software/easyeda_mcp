/**
 * Placement of PCB parts. It shortens the connections with simulated annealing, then moves every part to a place where
 * it overlaps nothing. Pure calculation in mil: it reads a board model and returns positions, and never talks to the
 * editor. The result is repeatable: the same board gives the same placement.
 */
import { areaOf, insidePolygon, isClosed, joinContours, pointToSegment, type Box, type Point } from "./geometry.js";

export interface PartPad {
  net: string;
  /** Position on the board, with the part where it is now. */
  x: number;
  y: number;
  /** A pad with a hole takes up both sides of the board. */
  through: boolean;
}

export interface Part {
  designator: string;
  x: number;
  y: number;
  rotation: number;
  /** 1 is the top side and 2 the bottom side. */
  layer: number;
  locked: boolean;
  /** Box around the part, with the part where it is now. */
  box: Box;
  pads: PartPad[];
}

export interface PlacementModel {
  parts: Part[];
  outline: Point[][];
  /** Areas and cut-outs where no part may be. Layer 12 means both sides. */
  forbidden: Array<{ layer: number; polygon: Point[] }>;
  /** Nets joined by a copper zone: their length does not matter. */
  pourNets: string[];
}

export interface PlacerOptions {
  /** Parts to move. All unlocked parts by default. */
  components?: string[];
  /** Parts that stay where they are. */
  keep?: string[];
  spacing?: number;
  edgeSpacing?: number;
  timeLimitMs?: number;
  /** False keeps the rotation of every part. */
  rotate?: boolean;
}

export interface PlacementResult {
  placements: Array<{ designator: string; x: number; y: number; rotation: number }>;
  /** Parts that found no free place and stay where they were. */
  unplaced: string[];
  stats: { movableParts: number; wireLengthBefore: number; wireLengthAfter: number; elapsedMs: number };
}

const SNAP = 5;
const BOTH_SIDES = 12;

interface State {
  x: number;
  y: number;
  /** Quarter turns from the rotation the part has now. */
  turn: number;
}

interface Body {
  part: Part;
  movable: boolean;
  /** Box around the origin of the part for each quarter turn. */
  boxes: Box[];
  /** Box of the pads that go through the board, which the other side must leave free. */
  through?: Box[];
  pads: Array<{ net: number; at: Point[] }>;
  margin: number;
  state: State;
  nets: number[];
}

const turned = ([x, y]: Point, turn: number): Point =>
  turn === 0 ? [x, y] : turn === 1 ? [-y, x] : turn === 2 ? [-x, -y] : [y, -x];

const turnedBox = (box: Box, turn: number): Box => {
  const [a, b] = [turned([box[0], box[1]], turn), turned([box[2], box[3]], turn)];
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
};

/** A small repeatable random number generator (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export async function placeParts(model: PlacementModel, options: PlacerOptions = {}): Promise<PlacementResult> {
  const started = Date.now();
  const limit = options.timeLimitMs ?? 20_000;
  const spacing = options.spacing ?? 20;
  const edgeSpacing = options.edgeSpacing ?? 40;
  const names = (list: string[] | undefined): Set<string> => new Set((list ?? []).map((name) => name.toUpperCase()));
  const [only, keep] = [names(options.components), names(options.keep)];
  const known = new Set(model.parts.map((part) => part.designator.toUpperCase()));
  const missing = [...only, ...keep].filter((name) => !known.has(name));
  if (missing.length > 0) throw new Error(`Not on this board: ${missing.join(", ")}.`);
  const locked = model.parts.filter((part) => part.locked && only.has(part.designator.toUpperCase()));
  if (locked.length > 0) throw new Error(`Locked, so they cannot move: ${locked.map((p) => p.designator).join(", ")}.`);

  const contours = joinContours(model.outline)
    .filter(isClosed)
    .sort((a, b) => areaOf(b) - areaOf(a));
  const [border, ...cutouts] = contours;
  if (!border) throw new Error("The board needs a closed outline before parts can be placed.");
  const forbidden = [...model.forbidden, ...cutouts.map((polygon) => ({ layer: BOTH_SIDES, polygon }))].map((area) => {
    const [ax, ay] = [area.polygon.map((p) => p[0]), area.polygon.map((p) => p[1])];
    return { ...area, box: [Math.min(...ax), Math.min(...ay), Math.max(...ax), Math.max(...ay)] as Box };
  });
  const [xs, ys] = [border.map((p) => p[0]), border.map((p) => p[1])];
  const board: Box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const size = Math.max(board[2] - board[0], board[3] - board[1]);

  // Nets and parts.
  const netIds = new Map<string, number>();
  const weights: number[] = [];
  const pinCount = new Map<string, number>();
  for (const part of model.parts) for (const pad of part.pads) pinCount.set(pad.net, (pinCount.get(pad.net) ?? 0) + 1);
  const pours = new Set(model.pourNets);
  const isRail = (net: string): boolean => pours.has(net) || (pinCount.get(net) ?? 0) > 8;
  const netId = (net: string): number => {
    let id = netIds.get(net);
    if (id === undefined) {
      id = weights.length;
      netIds.set(net, id);
      weights.push(pours.has(net) ? 0.02 : (pinCount.get(net) ?? 0) > 8 ? 0.2 : 1);
    }
    return id;
  };
  const bodies: Body[] = model.parts.map((part) => {
    const name = part.designator.toUpperCase();
    const local: Box = [part.box[0] - part.x, part.box[1] - part.y, part.box[2] - part.x, part.box[3] - part.y];
    const holes = part.pads.filter((pad) => pad.through).map((pad): Point => [pad.x - part.x, pad.y - part.y]);
    const throughBox: Box | undefined =
      holes.length > 0
        ? [
            Math.min(...holes.map((p) => p[0])) - 35,
            Math.min(...holes.map((p) => p[1])) - 35,
            Math.max(...holes.map((p) => p[0])) + 35,
            Math.max(...holes.map((p) => p[1])) + 35
          ]
        : undefined;
    const quarter = [0, 1, 2, 3];
    return {
      part,
      movable: !part.locked && !keep.has(name) && (only.size === 0 || only.has(name)),
      boxes: quarter.map((turn) => turnedBox(local, turn)),
      ...(throughBox ? { through: quarter.map((turn) => turnedBox(throughBox, turn)) } : {}),
      pads: part.pads
        .filter((pad) => pad.net !== "" && (pinCount.get(pad.net) ?? 0) > 1)
        .map((pad) => ({
          net: netId(pad.net),
          at: quarter.map((turn) => turned([pad.x - part.x, pad.y - part.y], turn))
        })),
      // A part with many pins needs more room around it for its tracks.
      margin: spacing / 2 + Math.min(40, Math.max(0, part.pads.length - 4) * 0.6),
      state: { x: part.x, y: part.y, turn: 0 },
      nets: []
    };
  });
  const movable = bodies.filter((body) => body.movable);
  if (movable.length === 0) throw new Error("No part can move: every part is locked or kept in place.");

  // A bypass capacitor belongs next to the supply pin of a chip. The rail itself is too long to say which one, so each
  // capacitor gets a connection of its own to one of those pins.
  const supplyPins = new Map<string, Array<{ body: Body; at: Point[]; uses: number }>>();
  for (const body of bodies) {
    if (body.part.pads.length < 5) continue;
    for (const pad of body.part.pads) {
      if (!isRail(pad.net)) continue;
      const list = supplyPins.get(pad.net) ?? [];
      const at = [0, 1, 2, 3].map((turn) => turned([pad.x - body.part.x, pad.y - body.part.y], turn));
      list.push({ body, at, uses: 0 });
      supplyPins.set(pad.net, list);
    }
  }
  const lowestPours = (net: string): boolean => pours.has(net) || /^(a|d|p|s)?gnd|^vss|^0v$/i.test(net);
  for (const body of bodies) {
    const pads = body.part.pads.filter((pad) => pad.net !== "");
    if (!/^C\d/i.test(body.part.designator) || pads.length !== 2) continue;
    const rail = pads.find((pad) => supplyPins.has(pad.net) && !/gnd|vss|^0v$/i.test(pad.net));
    const ground = pads.find((pad) => pad !== rail && lowestPours(pad.net));
    if (!rail || !ground) continue;
    const pin = [...supplyPins.get(rail.net)!].sort((a, b) => a.uses - b.uses)[0];
    pin.uses++;
    const id = weights.push(1.5) - 1;
    const local: Point = [rail.x - body.part.x, rail.y - body.part.y];
    body.pads.push({ net: id, at: [0, 1, 2, 3].map((turn) => turned(local, turn)) });
    pin.body.pads.push({ net: id, at: pin.at });
  }
  const members: Array<Array<{ body: Body; at: Point[] }>> = weights.map(() => []);
  for (const body of bodies) {
    for (const pad of body.pads) members[pad.net].push({ body, at: pad.at });
    body.nets = [...new Set(body.pads.map((pad) => pad.net))];
  }

  const netLength = (net: number): number => {
    let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { body, at } of members[net]) {
      const { x, y, turn } = body.state;
      const [px, py] = [x + at[turn][0], y + at[turn][1]];
      if (px < left) left = px;
      if (px > right) right = px;
      if (py < bottom) bottom = py;
      if (py > top) top = py;
    }
    return right - left + top - bottom;
  };
  const wiresOf = (body: Body): number => body.nets.reduce((sum, net) => sum + weights[net] * netLength(net), 0);
  const placed = (box: Box, state: State, margin: number): Box => [
    state.x + box[0] - margin,
    state.y + box[1] - margin,
    state.x + box[2] + margin,
    state.y + box[3] + margin
  ];
  /** How deep two boxes are in each other. */
  const overlap = (a: Box, b: Box): number => {
    const dx = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const dy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return dx > 0.01 && dy > 0.01 ? Math.min(dx, dy) + (dx * dy) / size : 0;
  };
  const collision = (a: Body, b: Body): number => {
    const [p, q] = [a.boxes[a.state.turn], b.boxes[b.state.turn]];
    const [dx, dy, room] = [b.state.x - a.state.x, b.state.y - a.state.y, a.margin + b.margin];
    // Most parts are far from each other, so this comes first.
    if (dx + q[0] - p[2] >= room || p[0] - q[2] - dx >= room || dy + q[1] - p[3] >= room || p[1] - q[3] - dy >= room) {
      return 0;
    }
    const [boxA, boxB] = [placed(p, a.state, a.margin), placed(q, b.state, b.margin)];
    if (a.part.layer === b.part.layer) return overlap(boxA, boxB);
    let sum = 0;
    if (a.through) sum += overlap(placed(a.through[a.state.turn], a.state, 0), boxB);
    if (b.through) sum += overlap(placed(b.through[b.state.turn], b.state, 0), boxA);
    return sum;
  };
  /** How far the box of a part is outside the board or in an area it must leave free. */
  const outside = (body: Body): number => {
    const box = placed(body.boxes[body.state.turn], body.state, 0);
    const reach = edgeSpacing;
    let sum =
      Math.max(0, board[0] + reach - box[0]) +
      Math.max(0, board[1] + reach - box[1]) +
      Math.max(0, box[2] + reach - board[2]) +
      Math.max(0, box[3] + reach - board[3]);
    const [w, h] = [box[2] - box[0], box[3] - box[1]];
    const corners: Point[] = [
      [box[0], box[1]],
      [box[2], box[1]],
      [box[2], box[3]],
      [box[0], box[3]]
    ];
    const spots: Point[] = [...corners, [box[0] + w / 2, box[1] + h / 2]];
    const hits = (polygon: Point[], distance: number): number => {
      let deep = 0;
      // Corners of the area inside the box, and corners of the box near or inside the area.
      for (const [x, y] of polygon) {
        const dx = Math.min(x - box[0] + distance, box[2] + distance - x);
        const dy = Math.min(y - box[1] + distance, box[3] + distance - y);
        if (dx > 0 && dy > 0) deep = Math.max(deep, Math.min(dx, dy));
      }
      for (const spot of spots) {
        if (insidePolygon(spot, polygon)) deep = Math.max(deep, distance + Math.min(w, h) / 2);
      }
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        for (const corner of corners) deep = Math.max(deep, distance - pointToSegment(corner, polygon[j], polygon[i]));
        if (crosses(polygon[j], polygon[i], box)) deep = Math.max(deep, distance + Math.min(w, h) / 4);
      }
      return deep;
    };
    if (border.length > 5) {
      // Not a plain rectangle: every corner has to be inside, and no side of the board may cross the part.
      for (const corner of corners) if (!insidePolygon(corner, border)) sum += Math.min(w, h) / 2 + reach;
      for (let i = 0, j = border.length - 1; i < border.length; j = i++) {
        if (crosses(border[j], border[i], [box[0] - reach, box[1] - reach, box[2] + reach, box[3] + reach]))
          sum += reach;
      }
    }
    for (const area of forbidden) {
      const { box: near } = area;
      if (near[0] > box[2] + 10 || near[2] < box[0] - 10 || near[1] > box[3] + 10 || near[3] < box[1] - 10) continue;
      const side = area.layer === BOTH_SIDES || area.layer === body.part.layer;
      if (side || body.through) sum += hits(area.polygon, 10);
    }
    return sum;
  };

  const others = (body: Body, skip?: Body): number => {
    let sum = 0;
    for (const other of bodies) if (other !== body && other !== skip) sum += collision(body, other);
    return sum;
  };
  const legal = (body: Body): boolean => outside(body) < 0.01 && others(body) < 0.01;
  const totalWires = (): number =>
    [...netIds].reduce((sum, [net, id]) => (pours.has(net) ? sum : sum + netLength(id)), 0);

  const wireLengthBefore = totalWires();
  const random = randomFrom(1);
  const snap = (value: number): number => Math.round(value / SNAP) * SNAP;
  const allBefore = new Map(movable.map((body) => [body, { ...body.state }]));

  // Parts that are not on the board yet start in its middle.
  const middle: Point = [(board[0] + board[2]) / 2, (board[1] + board[3]) / 2];
  for (const body of movable) {
    if (!insidePolygon([body.state.x, body.state.y], border)) {
      body.state.x = snap(middle[0] + (random() - 0.5) * (board[2] - board[0]) * 0.7);
      body.state.y = snap(middle[1] + (random() - 0.5) * (board[3] - board[1]) * 0.7);
    }
  }

  // Annealing. The number of steps is fixed, so that the result does not depend on the speed of the computer unless the
  // time runs out.
  const steps = Math.min(3_000_000, 25_000 * movable.length);
  const average = wireLengthBefore / Math.max(1, netIds.size);
  const hottest = Math.max(50, Math.min(size / 4, average));
  const annealTime = limit * 0.75;
  // Parts that already have a free place are only improved. A hot start would throw a good placement away.
  const hot = movable.every(legal) ? 0.3 : 1;
  let heat = hot;
  for (let step = 0; step < steps; step++) {
    if ((step & 1023) === 0) {
      // Without enough time for every step the cooling follows the clock, so that it always reaches the end. The clock
      // has no say in the first tenth of the time, or a short pause of the computer would change the result.
      const time = (Date.now() - started) / annealTime;
      const progress = time > 0.1 ? Math.max(step / steps, time) : step / steps;
      if (progress >= 1) break;
      heat = hot * (1 - progress);
      await pause();
    }
    const temperature = Math.max(0.5, hottest * heat * heat * heat);
    const pressure = 1 + 12 * (1 - heat / hot) + (hot < 1 ? 4 : 0);
    const body = movable[Math.floor(random() * movable.length)];
    const old = { ...body.state };
    const kind = random();
    if (kind < 0.15 && movable.length > 1) {
      const other = movable[Math.floor(random() * movable.length)];
      if (other === body || other.part.layer !== body.part.layer) continue;
      const oldOther = { ...other.state };
      const cost = (): number =>
        wiresOf(body) +
        wiresOf(other) +
        pressure *
          (outside(body) + outside(other) + others(body, other) + others(other, body) + collision(body, other));
      const before = cost();
      [body.state.x, body.state.y, other.state.x, other.state.y] = [oldOther.x, oldOther.y, old.x, old.y];
      const change = cost() - before;
      if (change > 0 && random() >= Math.exp(-change / temperature)) {
        body.state = old;
        other.state = oldOther;
      }
      continue;
    }
    const before = wiresOf(body) + pressure * (outside(body) + others(body));
    if (kind < 0.35 && options.rotate !== false) body.state.turn = (old.turn + 1 + Math.floor(random() * 3)) % 4;
    else {
      const range = Math.max(SNAP * 4, size * 0.5 * heat);
      body.state.x = snap(old.x + (random() - 0.5) * 2 * range);
      body.state.y = snap(old.y + (random() - 0.5) * 2 * range);
    }
    const change = wiresOf(body) + pressure * (outside(body) + others(body)) - before;
    if (change > 0 && random() >= Math.exp(-change / temperature)) body.state = old;
  }

  // Every part gets a place that breaks no rule, the largest ones first.
  const areaOfBody = (body: Body): number => {
    const box = body.boxes[0];
    return (box[2] - box[0]) * (box[3] - box[1]);
  };
  const unplaced: string[] = [];
  const settled: Body[] = bodies.filter((body) => !body.movable);
  const clashes = (body: Body): boolean =>
    outside(body) >= 0.01 || settled.some((other) => other !== body && collision(body, other) >= 0.01);
  const largestFirst = [...movable].sort((a, b) => areaOfBody(b) - areaOfBody(a));
  for (const body of largestFirst) {
    if (clashes(body)) {
      const origin = { ...body.state };
      let best: { cost: number; state: State } | undefined;
      const turns = options.rotate === false ? [0] : [0, 1, 2, 3];
      const pitch = SNAP * 2;
      for (let ring = 1; ring * pitch < size * 1.5; ring++) {
        const stride = Math.max(1, Math.floor(ring / 12));
        for (let i = -ring; i <= ring; i += stride) {
          for (const [dx, dy] of [
            [i, -ring],
            [i, ring],
            [-ring, i],
            [ring, i]
          ]) {
            for (const turn of turns) {
              body.state = { x: snap(origin.x + dx * pitch), y: snap(origin.y + dy * pitch), turn };
              if (clashes(body)) continue;
              const cost = wiresOf(body);
              if (!best || cost < best.cost) best = { cost, state: { ...body.state } };
            }
          }
        }
        // A little further out there may be a better place than the first free one.
        if (best && ring * pitch > 200) break;
      }
      if (best) body.state = best.state;
      else {
        body.state = { ...allBefore.get(body)! };
        unplaced.push(body.part.designator);
      }
    }
    settled.push(body);
  }

  // Small steps that shorten the connections and keep every rule.
  let improved = unplaced.length === 0;
  while (improved && Date.now() < started + limit) {
    improved = false;
    for (const body of movable) {
      let current = wiresOf(body);
      for (const distance of [40, 10, SNAP]) {
        for (const [dx, dy, turn] of [
          [1, 0, 0],
          [-1, 0, 0],
          [0, 1, 0],
          [0, -1, 0],
          [0, 0, 1],
          [0, 0, 2],
          [0, 0, 3]
        ]) {
          if (turn !== 0 && options.rotate === false) continue;
          const old = { ...body.state };
          body.state = { x: old.x + dx * distance, y: old.y + dy * distance, turn: (old.turn + turn) % 4 };
          const next = wiresOf(body);
          if (next < current - 0.5 && legal(body)) {
            current = next;
            improved = true;
          } else body.state = old;
        }
      }
    }
    await pause();
  }

  const round = (value: number): number => Math.round(value * 1e4) / 1e4;
  return {
    placements: movable
      .filter(({ part, state }) => state.x !== part.x || state.y !== part.y || state.turn !== 0)
      .map(({ part, state }) => ({
        designator: part.designator,
        x: round(state.x),
        y: round(state.y),
        rotation: (((part.rotation + state.turn * 90) % 360) + 360) % 360
      })),
    unplaced,
    stats: {
      movableParts: movable.length,
      wireLengthBefore: Math.round(wireLengthBefore),
      wireLengthAfter: Math.round(totalWires()),
      elapsedMs: Date.now() - started
    }
  };
}

/** Whether a segment passes through a box. */
function crosses(a: Point, b: Point, box: Box): boolean {
  let [from, to] = [0, 1];
  for (const axis of [0, 1]) {
    const delta = b[axis] - a[axis];
    const [low, high] = [box[axis] - a[axis], box[axis + 2] - a[axis]];
    if (Math.abs(delta) < 1e-9) {
      if (low > 0 || high < 0) return false;
      continue;
    }
    from = Math.max(from, Math.min(low / delta, high / delta));
    to = Math.min(to, Math.max(low / delta, high / delta));
  }
  return from < to;
}
