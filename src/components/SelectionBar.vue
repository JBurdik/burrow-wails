<script setup lang="ts">
// Copy / Quote / Explain over words selected in an agent reply
// (uiPrefs.selectionBar, docs/plans/013-threadbear-borrow.md §3). AgentChat
// mounts one per transcript; a reply body is marked `data-reply`. While
// mounted, ⌘C inside a reply copies the same rich + markdown pair as Copy.
// Taking it out: delete this file and its mount in AgentChat.
import { onBeforeUnmount, onMounted, shallowRef } from "vue";
import { PhCheck, PhCopy, PhLightbulb, PhQuotes } from "@phosphor-icons/vue";
import { copyRich, rangeClipboard } from "@/lib/selectionCopy";

const props = defineProps<{ root: HTMLElement | null; canExplain?: boolean }>();
const emit = defineEmits<{ quote: [text: string]; explain: [text: string] }>();

const pos = shallowRef<{ left: number; top: number } | null>(null);
const copied = shallowRef(false);
let range: Range | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** The selection, if it lies inside one reply of this transcript. */
function replyRange(): Range | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount || !props.root) return null;
  const r = sel.getRangeAt(0);
  const reply = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest("[data-reply]");
  const a = reply(r.startContainer);
  if (!a || a !== reply(r.endContainer) || !props.root.contains(a) || !r.toString().trim()) return null;
  return r;
}

function hide() {
  clearTimeout(timer);
  pos.value = null;
  range = null;
  copied.value = false;
}

function place() {
  const r = replyRange();
  if (!r) return hide();
  range = r.cloneRange();
  const rect = r.getBoundingClientRect();
  // Touch: below the words, the system's own menu sits above them.
  const below = matchMedia("(pointer: coarse)").matches || rect.top < 48;
  pos.value = {
    left: Math.min(Math.max(rect.left + rect.width / 2, 90), window.innerWidth - 90),
    top: below ? rect.bottom + 8 : rect.top - 38,
  };
}

function onSelectionChange() {
  clearTimeout(timer);
  if (window.getSelection()?.isCollapsed) return hide();
  // Settle first: a drag or a handle move fires this on every step.
  timer = setTimeout(place, 180);
}

function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || !pos.value) return;
  e.preventDefault();
  e.stopImmediatePropagation(); // not an interrupt of the running turn
  hide();
}

function onCopy(e: ClipboardEvent) {
  const r = replyRange();
  if (!r || !e.clipboardData) return;
  const { html, plain } = rangeClipboard(r);
  e.clipboardData.setData("text/html", html);
  e.clipboardData.setData("text/plain", plain);
  e.preventDefault();
}

async function copy() {
  if (!range) return;
  const { html, plain } = rangeClipboard(range);
  await copyRich(html, plain).catch(() => {});
  copied.value = true;
  timer = setTimeout(hide, 700);
}

function act(kind: "quote" | "explain") {
  const text = range?.toString() ?? "";
  if (!text.trim()) return;
  window.getSelection()?.removeAllRanges();
  hide();
  if (kind === "quote") emit("quote", text);
  else emit("explain", text);
}

onMounted(() => {
  document.addEventListener("selectionchange", onSelectionChange);
  document.addEventListener("copy", onCopy);
  window.addEventListener("scroll", hide, true);
  window.addEventListener("keydown", onKey, true);
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  document.removeEventListener("selectionchange", onSelectionChange);
  document.removeEventListener("copy", onCopy);
  window.removeEventListener("scroll", hide, true);
  window.removeEventListener("keydown", onKey, true);
});

const btn = "flex items-center gap-1 rounded px-2 py-1 text-[11.5px] text-secondary-foreground hover:bg-hover hover:text-foreground";
</script>

<template>
  <Teleport to="body">
    <div
      v-if="pos"
      class="selection-bar fixed z-[4000] flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-border p-0.5 shadow-lg"
      :style="{ left: pos.left + 'px', top: pos.top + 'px' }"
      role="toolbar"
      aria-label="Selected words"
      @mousedown.prevent
    >
      <button type="button" :class="btn" title="Copy with links (⌘C)" @click="copy">
        <PhCheck v-if="copied" :size="12" weight="bold" /><PhCopy v-else :size="12" /> {{ copied ? "Copied" : "Copy" }}
      </button>
      <button type="button" :class="btn" title="Quote in the composer" @click="act('quote')">
        <PhQuotes :size="12" /> Quote
      </button>
      <button v-if="canExplain" type="button" :class="btn" title="Explain in a side chat, without touching this thread" @click="act('explain')">
        <PhLightbulb :size="12" /> Explain
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.selection-bar { background: var(--bg-dropdown); }
</style>
