/**
 * Spotlight's match score: how well `query` fits `text`, or null for no match.
 * Prefix > word-start > substring > subsequence (fuzzy), so "bur" puts
 * "Burrow" above "Run Claude (burrow)". Case-insensitive.
 */
export function matchScore(query: string, text: string | undefined): number | null {
  if (!text) return null;
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  const t = text.toLowerCase();
  if (t === q) return 120;
  if (t.startsWith(q)) return 100 - Math.min(20, t.length - q.length) / 2;
  const at = t.indexOf(q);
  if (at > 0 && /[\s\-_/.:·›(#@]/.test(t[at - 1])) return 80 - Math.min(20, at) / 2;
  if (at > 0) return 60 - Math.min(20, at) / 2;
  // Subsequence: every query char in order; tighter spans score higher.
  let i = 0;
  let first = -1;
  let last = -1;
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] === q[i]) {
      if (first < 0) first = j;
      last = j;
      i++;
    }
  }
  if (i < q.length) return null;
  const gaps = last - first + 1 - q.length;
  return Math.max(5, 35 - gaps * 2 - first / 4);
}

/** Best score over fields; later fields (descriptions) count for less. */
export function bestScore(query: string, fields: (string | undefined)[]): number | null {
  let best: number | null = null;
  fields.forEach((f, i) => {
    const s = matchScore(query, f);
    if (s == null) return;
    const weighted = i === 0 ? s : s * 0.6;
    if (best == null || weighted > best) best = weighted;
  });
  return best;
}

/** A leading `>` `@` `#` `/` switches Spotlight's scope; the rest is the query. */
export type SpotlightScope = "commands" | "threads" | "tags" | "files" | null;
export function parseScope(raw: string): { scope: SpotlightScope; term: string } {
  const map: Record<string, SpotlightScope> = { ">": "commands", "@": "threads", "#": "tags", "/": "files" };
  const scope = map[raw[0] ?? ""] ?? null;
  return { scope, term: (scope ? raw.slice(1) : raw).trim() };
}
