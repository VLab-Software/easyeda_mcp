import { apiError } from "../helpers.js";
import { MM_PER_MIL } from "../pcbNative.js";

/** Reading of Specctra session files (SES), as written by Freerouting and other autorouters. All results are in mm. */
type Node = Array<string | Node>;

export interface SessionPlacement {
  designator: string;
  x: number;
  y: number;
}

export interface SpecctraSession {
  tracks: Array<{ net: string; layer: string; width: number; points: Array<[number, number]> }>;
  vias: Array<{ net: string; x: number; y: number; diameter?: number }>;
  placements: SessionPlacement[];
  /** Wires drawn with a shape that is not a path. */
  skippedWires: number;
}

const MM_PER_UNIT: Record<string, number> = { mm: 1, cm: 10, um: 0.001, mil: MM_PER_MIL, inch: 25.4 };

function parseTree(text: string): Node {
  const root: Node = [];
  const stack: Node[] = [root];
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    const current = stack[stack.length - 1];
    if (/\s/.test(char)) i++;
    else if (char === "(") {
      const node: Node = [];
      current.push(node);
      stack.push(node);
      i++;
    } else if (char === ")") {
      if (stack.length > 1) stack.pop();
      i++;
    } else if (char === '"' && current[0] === "string_quote") {
      // (string_quote ") declares the quote and does not open a string.
      current.push(char);
      i++;
    } else if (char === '"') {
      const end = text.indexOf('"', i + 1);
      if (end < 0) throw apiError("invalid_format", "Invalid Specctra SES content: a quoted name does not end.");
      current.push(text.slice(i + 1, end));
      i = end + 1;
    } else {
      const start = i;
      while (i < text.length && !/[\s()]/.test(text[i])) i++;
      current.push(text.slice(start, i));
    }
  }
  if (stack.length > 1) {
    throw apiError("invalid_format", "Invalid Specctra SES content: the file ends too early.");
  }
  return root;
}

const isNode = (value: unknown, name?: string): value is Node =>
  Array.isArray(value) && (name === undefined || String(value[0]).toLowerCase() === name);
const children = (node: Node, name: string): Node[] => node.filter((item): item is Node => isNode(item, name));
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function descendants(node: Node, name: string): Node[] {
  return node
    .filter((item): item is Node => isNode(item))
    .flatMap((item) => (isNode(item, name) ? [item] : descendants(item, name)));
}

/** Millimetres per number of the file. `(resolution mil 1000)` means thousandths of a mil. */
function scaleOf(node: Node | undefined, fallback: number): number {
  const resolution = node && children(node, "resolution")[0];
  if (!resolution) return fallback;
  const unit = MM_PER_UNIT[text(resolution[1]).toLowerCase()];
  const divisor = Number(resolution[2]);
  if (!unit || !(divisor > 0)) {
    throw apiError(
      "invalid_format",
      `Invalid Specctra SES content: unknown resolution "${resolution.slice(1).join(" ")}".`
    );
  }
  return unit / divisor;
}

export function readSpecctraSession(content: string): SpecctraSession {
  const session = typeof content === "string" ? children(parseTree(content), "session")[0] : undefined;
  if (!session) {
    throw apiError("invalid_format", "Invalid Specctra SES content: missing '(session' root keyword.");
  }
  const base = scaleOf(session, 0.001);
  const round = (value: number): number => Math.round(value * 1e6) / 1e6;

  const placements: SessionPlacement[] = [];
  for (const placement of children(session, "placement")) {
    const scale = scaleOf(placement, base);
    for (const place of descendants(placement, "place")) {
      const [x, y] = [Number(place[2]) * scale, Number(place[3]) * scale];
      if (text(place[1]) && Number.isFinite(x) && Number.isFinite(y))
        placements.push({ designator: text(place[1]), x, y });
    }
  }

  const result: SpecctraSession = { tracks: [], vias: [], placements, skippedWires: 0 };
  for (const routes of children(session, "routes")) {
    const scale = scaleOf(routes, base);
    const diameters = new Map<string, number>();
    for (const padstack of descendants(routes, "padstack")) {
      const sizes = descendants(padstack, "circle").map((circle) => Number(circle[2]) * scale);
      if (sizes.length > 0) diameters.set(text(padstack[1]), round(Math.max(...sizes)));
    }
    for (const net of descendants(routes, "net")) {
      const name = text(net[1]);
      for (const wire of children(net, "wire")) {
        const path = children(wire, "path")[0];
        const numbers = (path ?? [])
          .slice(2)
          .filter((item) => typeof item === "string")
          .map(Number);
        const [width, ...coordinates] = numbers;
        if (!path || coordinates.length < 4 || !numbers.every(Number.isFinite)) {
          result.skippedWires++;
          continue;
        }
        const points: Array<[number, number]> = [];
        for (let i = 0; i + 1 < coordinates.length; i += 2) {
          points.push([round(coordinates[i] * scale), round(coordinates[i + 1] * scale)]);
        }
        result.tracks.push({ net: name, layer: text(path[1]), width: round(width * scale), points });
      }
      for (const via of children(net, "via")) {
        const numbers = via
          .slice(2)
          .filter((item) => typeof item === "string")
          .map(Number);
        // Several points after one padstack are several vias.
        for (let i = 0; i + 1 < numbers.length; i += 2) {
          const [x, y] = [round(numbers[i] * scale), round(numbers[i + 1] * scale)];
          if (Number.isFinite(x) && Number.isFinite(y)) {
            result.vias.push({ net: name, x, y, diameter: diameters.get(text(via[1])) });
          }
        }
      }
    }
  }
  return result;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Largest difference between the file and the board that still counts as the same place, in mm. */
const PLACE_TOLERANCE = 0.02;

/**
 * EasyEDA Pro writes the DSN with its own origin, so the session comes back shifted.
 * The parts, which are in the session and on the board, tell by how much. Undefined when no part is in both.
 */
export function sessionOffset(
  placements: SessionPlacement[],
  board: Map<string, { x: number; y: number }>
): { dx: number; dy: number; matched: number } | undefined {
  const pairs = placements.flatMap((place) => {
    const part = board.get(place.designator.toUpperCase());
    return part ? [{ name: place.designator, dx: part.x - place.x, dy: part.y - place.y }] : [];
  });
  if (pairs.length === 0) return undefined;
  const [dx, dy] = [median(pairs.map((pair) => pair.dx)), median(pairs.map((pair) => pair.dy))];
  const moved = pairs.filter((pair) => Math.hypot(pair.dx - dx, pair.dy - dy) > PLACE_TOLERANCE);
  if (moved.length > 0) {
    throw apiError(
      "placement_mismatch",
      `The parts are not where they were when the board was exported: ${moved
        .slice(0, 10)
        .map((pair) => pair.name)
        .join(", ")}. Export the DSN again and route it again, or move them back.`
    );
  }
  return { dx, dy, matched: pairs.length };
}
