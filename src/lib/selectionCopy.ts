// Rich copy for words selected in a reply (selection bar, uiPrefs.selectionBar)
// and for ```draft cards: text/html keeps links and bold, text/plain is
// markdown with [text](url) links.

const BLOCK = /^(P|DIV|H[1-6]|PRE|BLOCKQUOTE|TR|UL|OL|TABLE|FIGURE)$/;

function markdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  const inner = () => [...node.childNodes].map(markdown).join("");
  if (!(node instanceof Element)) return inner();
  if (node.tagName === "BR") return "\n";
  if (node.tagName === "BUTTON") return "";
  const text = inner();
  if (node.tagName === "A") {
    const href = node.getAttribute("href") ?? "";
    return /^(https?|mailto):/i.test(href) && text.trim() && text !== href ? `[${text}](${href})` : text;
  }
  if (node.tagName === "LI") return `\n- ${text.trim()}\n`;
  return BLOCK.test(node.tagName) ? `\n${text}\n` : text;
}

/** What a selection range copies as. Card chrome (buttons) is left out. */
export function rangeClipboard(range: Range): { html: string; plain: string } {
  const div = document.createElement("div");
  div.append(range.cloneContents());
  div.querySelectorAll("button").forEach((b) => b.remove());
  return { html: div.innerHTML, plain: markdown(div).replace(/\n{3,}/g, "\n\n").trim() };
}

/** Both flavours on the clipboard; plain text only where the webview refuses
 *  ClipboardItem. Must run inside the click (user gesture). */
export async function copyRich(html: string, plain: string): Promise<void> {
  try {
    await navigator.clipboard.write([new ClipboardItem({
      "text/html": new Blob([html], { type: "text/html" }),
      "text/plain": new Blob([plain], { type: "text/plain" }),
    })]);
  } catch {
    await navigator.clipboard.writeText(plain);
  }
}
