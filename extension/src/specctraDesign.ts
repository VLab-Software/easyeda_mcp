import { clearancesFromRules, type ShapeKind } from "./pcbPlanCheck.js";
import { isRecord, optionalCall, toArray } from "./helpers.js";
import type { EasyEdaApi } from "./types.js";

const MIL_PER_UNIT: Record<string, number> = {
  mil: 1,
  mm: 1 / 0.0254,
  cm: 10 / 0.0254,
  inch: 1000,
  um: 0.001 / 0.0254
};
const ROUTED: ShapeKind[] = ["Track", "SMD Pad", "TH Pad", "Via"];
const SAFE_SPACING = "Safe Spacing";

/** Raises the clearance of the net classes of a DSN to `required` (in mil). Never lowers one. */
export function raiseClassClearances(
  dsn: string,
  required: (net: string) => number | undefined
): { dsn: string; raised: string[] } {
  const unit = MIL_PER_UNIT[dsn.match(/\(unit\s+(\w+)\s*\)/)?.[1]?.toLowerCase() ?? "mil"];
  if (!unit) return { dsn, raised: [] };
  const raised: string[] = [];
  // Each piece after the first is one class, with the net it is for.
  const [head, ...classes] = dsn.split(/(?=\(class\s)/);
  const changed = classes.map((block) => {
    const name = block.match(/^\(class\s+(?:"([^"]*)"|([^\s()]+))/);
    const net = name?.[1] ?? name?.[2];
    const wanted = net === undefined ? undefined : required(net);
    if (net === undefined || !wanted) return block;
    return block.replace(/\(clearance\s+([\d.]+)/, (whole, value: string) => {
      if (Number(value) * unit >= wanted) return whole;
      raised.push(net);
      // Rounded up, so that the router never ends a hair below the rule.
      return `(clearance ${Math.ceil((wanted / unit) * 1000) / 1000}`;
    });
  });
  return { dsn: [head, ...changed].join(""), raised };
}

/**
 * EasyEDA Pro 4.1.128 writes a smaller clearance in the net classes of a DSN than the board asks for,
 * so an external router would leave tracks that the DRC then refuses.
 */
export async function withBoardClearances(eda: EasyEdaApi, file: File): Promise<{ file: File; raised: string[] }> {
  const rules = await optionalCall(() => eda.pcb_Drc?.getCurrentRuleConfiguration?.());
  const largest = (ruleName?: string): number | undefined => {
    const clearances = clearancesFromRules(rules, ruleName);
    return clearances.known
      ? Math.max(...ROUTED.flatMap((a) => ROUTED.map((b) => clearances.between(a, b))))
      : undefined;
  };
  const ownRule = new Map<string, string>();
  for (const rule of toArray(await optionalCall(() => eda.pcb_Drc?.getNetRules?.()))) {
    if (isRecord(rule) && typeof rule[SAFE_SPACING] === "string" && rule[SAFE_SPACING] !== "default")
      ownRule.set(String(rule.name), rule[SAFE_SPACING]);
  }
  const { dsn, raised } = raiseClassClearances(await file.text(), (net) => largest(ownRule.get(net)));
  return raised.length > 0 ? { file: new File([dsn], file.name, { type: file.type }), raised } : { file, raised };
}
