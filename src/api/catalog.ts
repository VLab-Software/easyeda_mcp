import { CATALOG_JSON } from "./catalog.generated.js";

export type ApiMethodEntry = { method: string; signatures: string[]; summary: string; since?: string };
export type ApiCatalog = { version: string; methods: ApiMethodEntry[]; types: Record<string, string> };

let parsed: ApiCatalog | undefined;

/** Parsed on first use, so servers that never search the API do not pay for it. */
export function apiCatalog(): ApiCatalog {
  return (parsed ??= JSON.parse(CATALOG_JSON) as ApiCatalog);
}

/** Whether the official, non-deprecated API has this method. Case matters, as it does in the editor. */
export const isDocumentedMethod = (method: string): boolean =>
  apiCatalog().methods.some((entry) => entry.method === method);

const words = (text: string): string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/)
    .filter(Boolean);

export function searchApi(query: string, limit: number): { total: number; matches: ApiMethodEntry[] } {
  const wanted = words(query);
  const exact = query.trim().toLowerCase();
  const scored = apiCatalog()
    .methods.map((entry) => {
      const name = words(entry.method);
      const signature = entry.signatures.join(" ").toLowerCase();
      if (entry.method.toLowerCase() === exact) return { entry, score: 1000 };
      let score = 0;
      for (const word of wanted) {
        if (name.includes(word)) score += 10;
        else if (name.some((part) => part.startsWith(word) || (part.length > 3 && word.startsWith(part)))) score += 6;
        else if (signature.includes(word)) score += 2;
        else if (entry.summary.includes(word)) score += 4;
      }
      return { entry, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.entry.method.length - b.entry.method.length);
  return { total: scored.length, matches: scored.slice(0, limit).map(({ entry }) => entry) };
}

/** The type declarations a method needs, following references up to the given character budget. */
export function typesFor(entry: ApiMethodEntry, budget = 6_000): Record<string, string> {
  const { types } = apiCatalog();
  const found: Record<string, string> = {};
  let used = 0;
  const queue = [...entry.signatures];
  while (queue.length > 0) {
    for (const [name] of queue.shift()!.matchAll(/\b[EIT][A-Z]{2,4}_\w+/g)) {
      const text = types[name];
      if (!text || found[name] || used + text.length > budget) continue;
      found[name] = text;
      used += text.length;
      queue.push(text);
    }
  }
  return found;
}
