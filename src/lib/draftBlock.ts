// ```draft blocks (uiPrefs.draftBlocks, docs/plans/013-threadbear-borrow.md §4):
// a message the agent wrote for the user to send (Slack, email, Jira / GitHub
// comment, Teams), drawn the way it will go out, with a Copy button (rich +
// plain). First line of the fence is JSON `{"kind", "to"?, "subject"?}`, the
// rest is the message. Slack is Slack's mrkdwn, email plain text, the others
// markdown. Highlights lists every draft of the thread (chatHighlights.ts).
// Anything else (bad JSON, unknown kind, empty body) returns null and stays an
// ordinary code block; chatBlocks.ts only calls this for a closed fence.

import { Marked } from "marked";
import { escapeHtml } from "@/lib/chatBlocks";
import { copyRich } from "@/lib/selectionCopy";

export const DRAFT_KINDS = {
  slack: { label: "Slack message", to: "To" },
  email: { label: "Email", to: "To" },
  jira: { label: "Jira comment", to: "Issue" },
  teams: { label: "Teams message", to: "To" },
  github: { label: "GitHub comment", to: "On" },
} as const;
export type DraftKind = keyof typeof DRAFT_KINDS;

export interface Draft { kind: DraftKind; to?: string; subject?: string; body: string }

// Jira / Teams / GitHub drafts are markdown; raw HTML in them stays text.
const mdMarked = new Marked({ gfm: true, breaks: true, renderer: { html: (t) => escapeHtml(t.text) } });

export function parseDraft(text: string): Draft | null {
  const nl = text.indexOf("\n");
  if (nl < 0) return null;
  let head: unknown;
  try { head = JSON.parse(text.slice(0, nl)); } catch { return null; }
  if (!head || typeof head !== "object" || Array.isArray(head)) return null;
  const h = head as Record<string, unknown>;
  if (typeof h.kind !== "string" || !Object.prototype.hasOwnProperty.call(DRAFT_KINDS, h.kind)) return null;
  const body = text.slice(nl + 1).replace(/\s+$/, "");
  if (!body.trim()) return null;
  const draft: Draft = { kind: h.kind as DraftKind, body };
  if (typeof h.to === "string" && h.to.trim()) draft.to = h.to.trim();
  if (typeof h.subject === "string" && h.subject.trim()) draft.subject = h.subject.trim();
  return draft;
}

// Trailing punctuation is the sentence's, not the URL's.
function splitUrl(url: string): [string, string] {
  const m = /[.,;:!?)\]'"]+$/.exec(url);
  return m ? [url.slice(0, m.index), m[0]] : [url, ""];
}

const link = (href: string, text: string) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;

// Slack's own mrkdwn (<url|text>, *bold*, _italic_) plus markdown links and
// bare URLs, which agents write anyway. No nesting; snake_case stays text.
const SLACK_TOKEN = /<(https?:\/\/[^|>\s]+|mailto:[^|>\s]+)(?:\|([^>]+))?>|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(?<!\w)\*([^*\n]+)\*(?!\w)|(?<!\w)_([^_\n]+)_(?!\w)|(https?:\/\/[^\s<>]+)/g;

function slackLine(line: string, rich: boolean): string {
  const bullet = /^\s*[-*•]\s+/.exec(line);
  if (bullet) line = line.slice(bullet[0].length);
  let out = bullet ? "• " : "";
  let last = 0;
  for (const m of line.matchAll(SLACK_TOKEN)) {
    const plain = line.slice(last, m.index);
    out += rich ? escapeHtml(plain) : plain;
    last = m.index! + m[0].length;
    const [, sUrl, sText, mText, mUrl, bold, italic, bare] = m;
    if (sUrl || mUrl) {
      const href = (sUrl || mUrl)!;
      const text = sText ?? mText ?? href.replace(/^mailto:/, "");
      out += rich ? link(href, text) : text === href ? href : `${text} (${href})`;
    } else if (bold) out += rich ? `<b>${escapeHtml(bold)}</b>` : `*${bold}*`;
    else if (italic) out += rich ? `<i>${escapeHtml(italic)}</i>` : `_${italic}_`;
    else {
      const [url, tail] = splitUrl(bare!);
      out += rich ? link(url, url) + escapeHtml(tail) : url + tail;
    }
  }
  const rest = line.slice(last);
  return out + (rich ? escapeHtml(rest) : rest);
}

const EMAIL_TOKEN = /(https?:\/\/[^\s<>]+)|([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g;

function emailLine(line: string): string {
  let out = "";
  let last = 0;
  for (const m of line.matchAll(EMAIL_TOKEN)) {
    out += escapeHtml(line.slice(last, m.index));
    last = m.index! + m[0].length;
    if (m[1]) {
      const [url, tail] = splitUrl(m[1]);
      out += link(url, url) + escapeHtml(tail);
    } else out += link(`mailto:${m[2]}`, m[2]);
  }
  return out + escapeHtml(line.slice(last));
}

/** The message as it goes out: `html` for the card and the clipboard's
 *  text/html, `plain` for text/plain. Every line kept, blank ones included. */
export function draftContent(d: Draft): { html: string; plain: string } {
  const lines = d.body.split("\n");
  if (d.kind === "email") return { html: lines.map(emailLine).join("<br>"), plain: d.body };
  if (d.kind !== "slack") return { html: (mdMarked.parse(d.body) as string).trim(), plain: d.body };
  return {
    html: lines.map((l) => slackLine(l, true)).join("<br>"),
    plain: lines.map((l) => slackLine(l, false)).join("\n"),
  };
}

// Phosphor "copy" (regular): the card is an HTML string, not a component.
const COPY_ICON = '<svg width="12" height="12" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z"/></svg>';

export function renderDraft(text: string): string | null {
  const d = parseDraft(text);
  if (!d) return null;
  const { html, plain } = draftContent(d);
  const k = DRAFT_KINDS[d.kind];
  const meta = [
    d.to && `<div class="cd-meta"><span>${k.to}</span>${d.kind === "email" ? emailLine(d.to) : escapeHtml(d.to)}</div>`,
    d.subject && `<div class="cd-meta"><span>Subject</span>${escapeHtml(d.subject)}</div>`,
  ].filter(Boolean).join("");
  return `<div class="cd" data-cd-kind="${d.kind}" data-cd-plain="${encodeURIComponent(plain)}">`
    + `<div class="cd-head"><span class="cd-dot"></span><span class="cd-label">${k.label}</span>`
    + `<button type="button" class="cd-copy" data-cd-action="copy" title="Copy with its formatting">${COPY_ICON}<span class="cd-copy-label">Copy</span></button></div>`
    + `${meta}<div class="cd-body${d.kind === "slack" || d.kind === "email" ? "" : " cd-md"}">${html}</div></div>`;
}

/** Copy button of a rendered card: the body's HTML + the plain text stashed on the card. */
export async function copyDraftCard(btn: HTMLElement): Promise<void> {
  const card = btn.closest<HTMLElement>(".cd");
  if (!card) return;
  await copyRich(card.querySelector(".cd-body")?.innerHTML ?? "", decodeURIComponent(card.dataset.cdPlain ?? "")).catch(() => {});
  const label = btn.querySelector(".cd-copy-label");
  if (!label) return;
  label.textContent = "Copied";
  setTimeout(() => { label.textContent = "Copy"; }, 1500);
}
