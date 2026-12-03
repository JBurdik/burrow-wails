// Rich blocks an agent can put in a chat reply as a fenced code block:
//
//   ```visual     charts (a Vega-Lite subset), stat tiles, tables, text, columns
//   ```questions  a form: every question at once, clickable choices, one Send
//   ```mermaid    a diagram card (rendered after insertion, see mermaidRender.ts)
//   {"page": …}   inside ```visual: a card that opens an agent-written HTML file
//                 in a sandboxed iframe — never inline in the transcript
//   {"image": …}  inside ```visual: an image file (a screenshot) shown inline,
//                 click = lightbox
//
// Both are plain JSON in the fence, so they work for every provider (Claude,
// Codex, ACP) with no protocol support — the agent learns the format from the
// `burrow-visuals` skill. Anything that does not parse (including a block that
// is still streaming in) falls back to the ordinary code block, so a half-sent
// fence never breaks the message. Idea and format from maddada/Ghostex (MIT).
//
// Everything here returns an HTML string that AgentChat sanitizes with
// DOMPurify like any other markdown, so every value is escaped on the way in.

import { Marked, type Tokens } from "marked";
import { renderOptions } from "@/lib/optionsBlock";
import { renderActionBlock } from "@/lib/replyActions";
import { renderDraft } from "@/lib/draftBlock";

const plainMarked = new Marked({ gfm: true });

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function fmtNum(value: unknown): string {
  return typeof value === "number" ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : escapeHtml(value);
}

// ── visual ──────────────────────────────────────────────────────────────────

type Part = Record<string, unknown>;
const PALETTE = ["var(--chat-accent)", "var(--chat-info)", "var(--chat-success)", "var(--chat-warn)", "#a78bfa", "#f472b6"];

export function renderVisual(text: string): string | null {
  const spec = parseJson(text);
  if (!spec) return null;
  if (spec.mark) {
    const chart = chartPart(spec);
    return chart ? `<div class="cv">${chart}</div>` : null;
  }
  const rows = Array.isArray(spec.rows) ? (spec.rows as Part[]) : isPart(spec) ? [spec] : null;
  if (!rows) return null;
  const title = spec.rows && spec.title ? `<div class="cv-title">${escapeHtml(spec.title)}</div>` : "";
  return `<div class="cv">${title}${rows.map(renderPart).join("")}</div>`;
}

function isPart(p: Part): boolean {
  return ["chart", "stats", "table", "text", "columns", "page", "image"].some((k) => k in p);
}

function renderPart(part: Part): string {
  if (!part || typeof part !== "object") return "";
  const title = part.title && !part.chart ? `<div class="cv-part-title">${escapeHtml(part.title)}</div>` : "";
  let body = "";
  if (part.chart && typeof part.chart === "object") body = chartPart({ title: part.title, ...(part.chart as Part) });
  else if (Array.isArray(part.stats)) body = statsPart(part.stats as Part[]);
  else if (part.table && typeof part.table === "object") body = tablePart(part.table as Part);
  else if (typeof part.text === "string") body = `<div class="cv-text">${plainMarked.parse(part.text) as string}</div>`;
  else if (part.page && typeof part.page === "object") body = pagePart(part.page as Part);
  else if (part.image && typeof part.image === "object") body = imagePart(part.image as Part);
  else if (Array.isArray(part.columns)) body = `<div class="cv-columns">${(part.columns as Part[]).map((c) => `<div class="cv-col">${renderPart(c)}</div>`).join("")}</div>`;
  return `<div class="cv-part">${title}${body}</div>`;
}

function statsPart(stats: Part[]): string {
  const tiles = stats.map((s) => {
    const tone = s.tone === "good" || s.tone === "bad" ? ` cv-${s.tone}` : "";
    const note = s.note != null ? `<div class="cv-stat-note">${escapeHtml(s.note)}</div>` : "";
    return `<div class="cv-stat${tone}"><div class="cv-stat-label">${escapeHtml(s.label)}</div><div class="cv-stat-value">${fmtNum(s.value)}</div>${note}</div>`;
  });
  return `<div class="cv-stats">${tiles.join("")}</div>`;
}

function tablePart(table: Part): string {
  const rows = Array.isArray(table.rows) ? (table.rows as unknown[]) : [];
  let columns = Array.isArray(table.columns) ? (table.columns as unknown[]).map(String) : [];
  if (!columns.length) columns = [...new Set(rows.flatMap((r) => (r && typeof r === "object" && !Array.isArray(r) ? Object.keys(r) : [])))];
  const cells = (row: unknown) =>
    Array.isArray(row) ? row : columns.map((c) => (row && typeof row === "object" ? (row as Part)[c] : ""));
  const head = columns.length ? `<thead><tr>${columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead>` : "";
  const body = rows.map((r) => `<tr>${cells(r).map((v) => `<td${typeof v === "number" ? ' class="cv-num"' : ""}>${fmtNum(v)}</td>`).join("")}</tr>`).join("");
  return `<div class="cv-table-wrap"><table class="cv-table">${head}<tbody>${body}</tbody></table></div>`;
}

// Only the card is rendered here; AgentChat reads the file and shows it in
// HtmlPageModal (sandboxed iframe, see pageSrcdoc) when Open is clicked.
function pagePart(page: Part): string {
  const path = typeof page.path === "string" ? page.path.trim() : "";
  if (!/\.html?$/i.test(path)) return "";
  const title = escapeHtml(page.title || path.split("/").pop());
  const desc = page.description ? `<div class="cv-page-desc">${escapeHtml(page.description)}</div>` : "";
  return `<div class="cv-page"><div class="cv-page-body"><div class="cv-page-title">${title}</div>${desc}</div>`
    + `<button type="button" class="cv-page-open" data-cv-page="${escapeHtml(path)}" data-cv-page-title="${title}">Open</button></div>`;
}

export const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

// A placeholder only: AgentChat (hydrateImages) reads the file through
// read_file_base64 and sets the src. The transcript keeps the path, not the
// bytes.
// ponytail: a file deleted later (/tmp) shows as missing; copy it into app
// data at render time if that starts to bite.
function imagePart(image: Part): string {
  const path = typeof image.path === "string" ? image.path.trim() : "";
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (!path || !IMAGE_MIME[ext]) return `<div class="cv-image-missing">Not an image: ${escapeHtml(path)}</div>`;
  const caption = image.caption ? `<div class="cv-image-caption">${escapeHtml(image.caption)}</div>` : "";
  return `<figure class="cv-image" data-path="${escapeHtml(path)}"><img class="cv-image-img" data-cv-image="${escapeHtml(path)}" alt="${escapeHtml(image.caption || path.split("/").pop())}">${caption}</figure>`;
}

// The CSP goes first so it is in force before any agent markup is parsed: no
// fetch / websocket / form post anywhere (the app's loopback endpoints
// included), inline script and style only. The iframe's sandbox (scripts, no
// same-origin) is the other half.
const PAGE_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'">`;
export function pageSrcdoc(html: string): string {
  return html.replace(/^(\s*<!doctype[^>]*>)?/i, (doctype) => `${doctype}${PAGE_CSP}`);
}

// ── mermaid ─────────────────────────────────────────────────────────────────

/** A closed fence only: a block still streaming in stays a plain code block. */
function fenceClosed(raw: string): boolean {
  return /\n {0,3}(`{3,}|~{3,})[ \t]*\n*$/.test(raw);
}

// The placeholder IS the fallback: a plain code block until AgentChat swaps the
// rendered SVG into .cm-diagram (and adds .cm-ok, which reveals the toolbar).
// Invalid source never gets .cm-ok, so it stays exactly a code block.
// The source rides URI-encoded: DOMPurify drops any attribute whose value
// contains `-->` (an mXSS guard), and nearly every flowchart has one.
export function renderMermaidPlaceholder(text: string): string {
  const src = escapeHtml(text);
  return `<div class="cm-mermaid" data-mermaid-src="${encodeURIComponent(text)}">`
    + `<div class="cm-tools"><span class="cm-label">Diagram</span><button type="button" data-cm-action="copy" title="Copy source">Copy</button><button type="button" data-cm-action="open" title="Open full size">Open</button></div>`
    + `<div class="cm-diagram"><pre><code class="language-mermaid">${src}</code></pre></div></div>`;
}

// ── shell blocks ────────────────────────────────────────────────────────────

// Not `console`: those blocks mix commands with their output.
const SHELL_LANGS = new Set(["bash", "sh", "zsh", "shell", "fish"]);
const MAX_SHELL_RUN = 8000;

/**
 * True when a command carries characters that could make what is shown differ
 * from what runs: control chars (bar tab/newline), bidi overrides, zero-width
 * and other format chars, line/paragraph separators. Such a block gets no ▶.
 */
export function hasHiddenChars(cmd: string): boolean {
  return /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/u.test(cmd.replace(/[\n\t]/g, ""));
}

/** A ```bash block with Run-in-terminal (types it at the prompt, no Enter) and Copy. */
export function renderShellBlock(lang: string, text: string): string {
  let cmd = text.replace(/\n+$/, "");
  // A transcript-style "$ cmd" block: drop the prompt only when every line has one.
  const lines = cmd.split("\n").filter((l) => l.trim());
  if (lines.length && lines.every((l) => /^\s*\$ /.test(l))) cmd = cmd.replace(/^(\s*)\$ /gm, "$1");
  const run = hasHiddenChars(cmd) || cmd.length > MAX_SHELL_RUN
    ? ""
    : `<button type="button" data-sh-action="run" title="Type it at the prompt of the Right Panel terminal — you press Return">▶ Run in terminal</button>`;
  return `<div class="cm-shell" data-shell-src="${encodeURIComponent(cmd)}">`
    + `<div class="cm-tools"><span class="cm-label">${escapeHtml(lang)}</span>${run}<button type="button" data-sh-action="copy" title="Copy command">Copy</button></div>`
    + `<pre><code class="language-${escapeHtml(lang)}">${escapeHtml(cmd)}</code></pre></div>`;
}

// ── html preview ────────────────────────────────────────────────────────────

/** ```html, or an unlabelled fence holding a whole document (`<!doctype html>` / `<html>`). */
export function isHtmlBlock(lang: string, text: string): boolean {
  if (!text.trim()) return false;
  return lang.toLowerCase() === "html" || (!lang && /^\s*(<!doctype\s+html|<html[\s>])/i.test(text));
}

// The code block stays as is; the toolbar's Preview opens HtmlPageModal
// (sandboxed iframe + pageSrcdoc's CSP). Source rides URI-encoded, as mermaid's.
export function renderHtmlBlock(text: string): string {
  return `<div class="cm-ok cm-html" data-html-src="${encodeURIComponent(text)}">`
    + `<div class="cm-tools"><span class="cm-label">HTML</span><button type="button" data-ch-action="preview" title="Render in a sandboxed frame">Preview</button></div>`
    + `<pre><code class="language-html">${escapeHtml(text)}</code></pre></div>`;
}

// A Vega-Lite subset: mark bar | line | area | point (circle, square) | arc,
// channels x / y / color / theta, inline `data.values`.
// ponytail: x is always ordinal (one band per distinct value, in data order),
// so a numeric or temporal x is evenly spaced, not to scale. Proper scales when
// an agent actually needs a scatter plot.
function chartPart(spec: Part): string {
  const markRaw = spec.mark;
  const markObj = (markRaw && typeof markRaw === "object" ? markRaw : { type: markRaw }) as Part;
  const mark = String(markObj.type ?? "");
  const values = (((spec.data as Part | undefined)?.values ?? []) as Part[]).filter((v) => v && typeof v === "object");
  const enc = (spec.encoding ?? {}) as Record<string, Part | undefined>;
  const title = spec.title ? `<div class="cv-part-title">${escapeHtml(typeof spec.title === "object" ? (spec.title as Part).text : spec.title)}</div>` : "";
  const height = typeof spec.height === "number" ? Math.min(Math.max(spec.height, 80), 600) : 220;
  const svg = mark === "arc" ? arcChart(values, enc, markObj, height) : xyChart(mark, values, enc, markObj, height);
  return svg ? `${title}${svg}` : "";
}

function field(ch: Part | undefined): string | undefined {
  return typeof ch?.field === "string" ? ch.field : undefined;
}

function legend(series: string[]): string {
  if (series.length < 2) return "";
  return `<div class="cv-legend">${series.map((s, i) => `<span><i style="background:${PALETTE[i % PALETTE.length]}"></i>${escapeHtml(s)}</span>`).join("")}</div>`;
}

function xyChart(mark: string, values: Part[], enc: Record<string, Part | undefined>, markObj: Part, H: number): string {
  const xf = field(enc.x), yf = field(enc.y), cf = field(enc.color);
  if (!xf || !yf || !["bar", "line", "area", "point", "circle", "square"].includes(mark)) return "";
  const cats = [...new Set(values.map((v) => String(v[xf])))];
  const series = cf ? [...new Set(values.map((v) => String(v[cf])))] : [""];
  const ys = values.map((v) => Number(v[yf])).filter(Number.isFinite);
  if (!cats.length || !ys.length) return "";
  const W = 600, L = 48, R = 12, T = 10, B = 28;
  const lo = Math.min(0, ...ys), hi = Math.max(0, ...ys) || 1;
  const sy = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const band = (W - L - R) / cats.length;
  const cx = (i: number) => L + band * (i + 0.5);
  const out: string[] = [];
  for (let t = 0; t <= 4; t++) {
    const v = lo + ((hi - lo) * t) / 4, y = sy(v);
    out.push(`<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="cv-grid"/><text x="${L - 6}" y="${y + 3}" text-anchor="end" class="cv-axis">${fmtNum(+v.toPrecision(3))}</text>`);
  }
  const every = Math.ceil(cats.length / 12);
  cats.forEach((c, i) => { if (i % every === 0) out.push(`<text x="${cx(i)}" y="${H - 10}" text-anchor="middle" class="cv-axis">${escapeHtml(c.length > 14 ? c.slice(0, 13) + "…" : c)}</text>`); });
  series.forEach((s, si) => {
    const color = PALETTE[si % PALETTE.length];
    const pts = cats.flatMap((c, i) => {
      const row = values.find((v) => String(v[xf]) === c && (!cf || String(v[cf]) === s));
      const y = row ? Number(row[yf]) : NaN;
      return Number.isFinite(y) ? [{ i, c, y }] : [];
    });
    const tip = (p: { c: string; y: number }) => `<title>${escapeHtml(s ? `${s} · ` : "")}${escapeHtml(p.c)}: ${fmtNum(p.y)}</title>`;
    if (mark === "bar") {
      const bw = (band * 0.75) / series.length;
      for (const p of pts) {
        const x = L + band * p.i + band * 0.125 + bw * si, y0 = sy(0), y1 = sy(p.y);
        out.push(`<rect x="${x}" y="${Math.min(y0, y1)}" width="${Math.max(bw - 1, 1)}" height="${Math.abs(y0 - y1)}" rx="2" fill="${color}">${tip(p)}</rect>`);
      }
      return;
    }
    const line = pts.map((p) => `${cx(p.i)},${sy(p.y)}`).join(" ");
    if (mark === "area" && pts.length) {
      out.push(`<polygon points="${cx(pts[0].i)},${sy(0)} ${line} ${cx(pts[pts.length - 1].i)},${sy(0)}" fill="${color}" fill-opacity="0.18"/>`);
    }
    if (mark === "line" || mark === "area") out.push(`<polyline points="${line}" fill="none" stroke="${color}" stroke-width="2"/>`);
    if (mark !== "line" || markObj.point) {
      for (const p of pts) out.push(`<circle cx="${cx(p.i)}" cy="${sy(p.y)}" r="${mark === "line" || mark === "area" ? 2.5 : 3.5}" fill="${color}">${tip(p)}</circle>`);
    }
  });
  return `<svg class="cv-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${out.join("")}</svg>${legend(cf ? series : [])}`;
}

function arcChart(values: Part[], enc: Record<string, Part | undefined>, markObj: Part, H: number): string {
  const tf = field(enc.theta), cf = field(enc.color);
  if (!tf) return "";
  const slices = values.map((v, i) => ({ label: cf ? String(v[cf]) : String(i + 1), value: Math.max(Number(v[tf]) || 0, 0) }));
  const total = slices.reduce((a, s) => a + s.value, 0);
  if (!total) return "";
  const r = H / 2 - 6, cx = H / 2, cy = H / 2;
  const inner = Math.min(Math.max(Number(markObj.innerRadius) || 0, 0), r - 4);
  const pt = (a: number, rad: number) => `${cx + rad * Math.sin(a)},${cy - rad * Math.cos(a)}`;
  let a0 = 0;
  const paths = slices.map((s, i) => {
    // A single 100% slice has identical start and end points, so it would draw nothing.
    const a1 = a0 + (Math.min(s.value / total, 0.9999) * Math.PI * 2);
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const d = inner
      ? `M${pt(a0, r)} A${r},${r} 0 ${big} 1 ${pt(a1, r)} L${pt(a1, inner)} A${inner},${inner} 0 ${big} 0 ${pt(a0, inner)} Z`
      : `M${cx},${cy} L${pt(a0, r)} A${r},${r} 0 ${big} 1 ${pt(a1, r)} Z`;
    a0 = a0 + (s.value / total) * Math.PI * 2;
    return `<path d="${d}" fill="${PALETTE[i % PALETTE.length]}"><title>${escapeHtml(s.label)}: ${fmtNum(s.value)} (${Math.round((s.value / total) * 100)}%)</title></path>`;
  });
  return `<svg class="cv-chart cv-pie" viewBox="0 0 ${H} ${H}" style="max-width:${H}px">${paths.join("")}</svg>${legend(slices.map((s) => s.label))}`;
}

// ── questions ───────────────────────────────────────────────────────────────

export interface QuestionOption { label: string; description?: string; recommended?: boolean }
export interface QuestionSpec { question: string; header?: string; multiSelect?: boolean; options: QuestionOption[] }

export function parseQuestions(text: string): QuestionSpec[] | null {
  const spec = parseJson(text);
  const list = Array.isArray(spec?.questions) ? (spec!.questions as Part[]) : null;
  if (!list?.length) return null;
  const questions = list
    .filter((q) => q && typeof q.question === "string" && q.question.trim())
    .map((q) => ({
      question: String(q.question),
      ...(typeof q.header === "string" ? { header: q.header } : {}),
      multiSelect: q.multiSelect === true,
      options: (Array.isArray(q.options) ? (q.options as unknown[]) : []).flatMap((o): QuestionOption[] => {
        if (typeof o === "string") return [{ label: o }];
        if (!o || typeof o !== "object" || typeof (o as Part).label !== "string") return [];
        const p = o as Part;
        return [{ label: String(p.label), ...(typeof p.description === "string" ? { description: p.description } : {}), recommended: p.recommended === true }];
      }),
    }));
  return questions.length ? questions : null;
}

export function renderQuestions(text: string, answered: boolean): string | null {
  const questions = parseQuestions(text);
  if (!questions) return null;
  const dis = answered ? " disabled" : "";
  const items = questions.map((q, qi) => {
    const header = q.header ? `<span class="cq-header">${escapeHtml(q.header)}</span>` : "";
    const opts = q.options.map((o) => {
      const rec = o.recommended ? `<span class="cq-rec">Recommended</span>` : "";
      const desc = o.description ? `<span class="cq-desc">${escapeHtml(o.description)}</span>` : "";
      return `<button type="button" class="cq-opt" data-cq-opt="${escapeHtml(o.label)}" aria-pressed="false"${dis}><span class="cq-label">${escapeHtml(o.label)}${rec}</span>${desc}</button>`;
    });
    const hint = q.multiSelect ? `<div class="cq-hint">Select one or more.</div>` : "";
    return `<div class="cq-q" data-cq-index="${qi}" data-cq-question="${escapeHtml(q.question)}" data-cq-multi="${q.multiSelect ? 1 : 0}">`
      + `<div class="cq-title">${header}<span>${qi + 1}. ${escapeHtml(q.question)}</span></div>${hint}`
      + `<div class="cq-opts">${opts.join("")}</div>`
      + `<input type="text" class="cq-other" placeholder="${q.options.length ? "Other / note…" : "Your answer…"}"${dis}></div>`;
  });
  const notes = questions.length > 1 ? `<textarea class="cq-notes" rows="2" placeholder="Anything else the agent should know (optional)"${dis}></textarea>` : "";
  const actions = answered
    ? `<div class="cq-actions"><span class="cq-done">Answered</span></div>`
    : `<div class="cq-actions"><button type="button" class="cq-skip" data-cq-action="skip">Skip all</button><button type="button" class="cq-send" data-cq-action="send">Send answers</button></div>`;
  return `<div class="cq${answered ? " cq-answered" : ""}" data-chat-questions="1">${items.join("")}${notes}${actions}</div>`;
}

export interface QuestionAnswer { question: string; picked: string[]; other: string }

/** The reply a filled-in form sends, as one user message. Unanswered = skipped. */
export function formatAnswers(answers: QuestionAnswer[], notes = ""): string {
  const lines = answers.map((a, i) => {
    const parts = [...a.picked, ...(a.other.trim() ? [a.other.trim()] : [])];
    return `${i + 1}. ${a.question}\n   → ${parts.length ? parts.join("; ") : "(skipped)"}`;
  });
  const tail = notes.trim() ? `\n\nNotes: ${notes.trim()}` : "";
  return `Answers:\n${lines.join("\n")}${tail}`;
}

// ── markdown ────────────────────────────────────────────────────────────────

// ponytail: module-level flag read by the (synchronous) renderer below, set per
// renderChatMd call. Marked has no per-parse context; a second instance per
// state would be the alternative.
let answeredCtx = false;
let draftsCtx = false;

const chatMarked = new Marked({
  gfm: true,
  renderer: {
    code(token: Tokens.Code) {
      const lang = (token.lang ?? "").trim().split(/\s+/)[0];
      if (lang === "visual") return renderVisual(token.text) ?? false;
      if (lang === "questions") return renderQuestions(token.text, answeredCtx) ?? false;
      if (lang === "action" && fenceClosed(token.raw)) return renderActionBlock(token.text) ?? false;
      if (lang === "options" && fenceClosed(token.raw)) return renderOptions(token.text, answeredCtx) ?? false;
      if (lang === "draft" && draftsCtx && fenceClosed(token.raw)) return renderDraft(token.text) ?? false;
      if (lang === "mermaid" && token.text.trim() && fenceClosed(token.raw)) return renderMermaidPlaceholder(token.text);
      if (isHtmlBlock(lang, token.text) && fenceClosed(token.raw)) return renderHtmlBlock(token.text);
      if (SHELL_LANGS.has(lang) && token.text.trim() && fenceClosed(token.raw)) return renderShellBlock(lang, token.text);
      return false;
    },
  },
});

/** Assistant-message markdown with the rich blocks. `answered`: a later user message exists.
 *  `drafts`: draw ```draft blocks (uiPrefs.draftBlocks experiment), else they stay code. */
export function renderChatMd(text: string, answered = false, drafts = false): string {
  answeredCtx = answered;
  draftsCtx = drafts;
  return chatMarked.parse(text) as string;
}
