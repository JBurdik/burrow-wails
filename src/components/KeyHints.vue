<template>
  <Teleport to="body">
    <div v-if="hints.length" class="key-hints" aria-hidden="true">
      <kbd v-for="(h, i) in hints" :key="i" class="key-hint" :style="{ left: `${h.x}px`, top: `${h.y}px` }">{{ h.keys }}</kbd>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// ⌘ key hints (plan 013 §5): hold ⌘ alone ~300 ms → every visible
// `[data-keyhint]` button shows its live binding. Letting go, any other key
// (using a shortcut), blur or hiding the window puts them away.
import { onBeforeUnmount, onMounted, ref } from "vue";
import { useUIStore } from "@/stores/ui";
import { useKeybindingsStore } from "@/stores/keybindings";
import { compact } from "@/lib/viewport";
import { placeHints, type Hint } from "@/lib/keyHints";

const HOLD_MS = 300;
const ui = useUIStore();
const keys = useKeybindingsStore();
const hints = ref<Hint[]>([]);
let timer: number | undefined;

function hide() {
  window.clearTimeout(timer);
  timer = undefined;
  hints.value = [];
}

function show() {
  const targets = [...document.querySelectorAll<HTMLElement>("[data-keyhint]")]
    .filter((el) => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? el.offsetParent !== null)
    .map((el) => ({ rect: el.getBoundingClientRect(), keys: keys.shortcut(el.dataset.keyhint!) }));
  hints.value = placeHints(targets, window.innerWidth, window.innerHeight);
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Meta" && !e.repeat && !e.shiftKey && !e.altKey && !e.ctrlKey && ui.keyHints && !compact.value) {
    window.clearTimeout(timer);
    timer = window.setTimeout(show, HOLD_MS);
    return;
  }
  if (e.key !== "Meta") hide(); // ⌘ + anything = a shortcut, not a look
}
function onKeyup(e: KeyboardEvent) {
  if (e.key === "Meta") hide();
}

onMounted(() => {
  // Capture: xterm and the composer stop some keydowns from bubbling.
  window.addEventListener("keydown", onKeydown, true);
  window.addEventListener("keyup", onKeyup, true);
  window.addEventListener("blur", hide);
  document.addEventListener("visibilitychange", hide);
});
onBeforeUnmount(() => {
  hide();
  window.removeEventListener("keydown", onKeydown, true);
  window.removeEventListener("keyup", onKeyup, true);
  window.removeEventListener("blur", hide);
  document.removeEventListener("visibilitychange", hide);
});
</script>

<style scoped>
.key-hints { position: fixed; inset: 0; z-index: 10000; pointer-events: none; }
/* Same cap as the Sidebar's ⌘1-9 jump hints (.sb-jump-hint). */
.key-hint {
  position: absolute; transform: translateX(-50%); min-width: 22px; padding: 0 4px; border-radius: 4px;
  font: 600 10px/16px var(--font-sans, inherit); text-align: center; white-space: nowrap;
  color: var(--text-primary); background: var(--bg-selected);
  border: 1px solid color-mix(in srgb, var(--text-primary) 14%, transparent);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
}
</style>
