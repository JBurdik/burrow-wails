<script setup lang="ts">
// A project's tags: chips with ×, an input that suggests tags already in use
// (native <datalist>), and a colour picker per tag (click the dot). Tags are
// written to the repo root (Go), colours globally (config.json).
// ponytail: custom colour is a hex field, not <input type=color> — WKWebView's
// native picker panel outlived the dialog and blocked closing it.
import { computed, onMounted, onUnmounted, ref } from "vue";
import { PhX } from "@phosphor-icons/vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { TAG_PALETTE, allTags, normalizeTag, setTagColor, tagColor } from "@/lib/projectTags";

const props = defineProps<{ wsId: number }>();
const store = useWorkspaceStore();

const repo = computed(() => {
  const w = store.workspaces.find((x) => x.id === props.wsId);
  return store.workspaces.find((x) => x.id === (w?.parent_id ?? props.wsId));
});
const tags = computed(() => repo.value?.tags ?? []);
const suggestions = computed(() => allTags(store.workspaces).filter((t) => !tags.value.includes(t)));
const listId = `tag-suggest-${props.wsId}`;

const draft = ref("");
function add() {
  const t = normalizeTag(draft.value);
  draft.value = "";
  if (!t || !repo.value || tags.value.includes(t)) return;
  store.setTags(repo.value.id, [...tags.value, t]);
}
function remove(t: string) {
  if (repo.value) store.setTags(repo.value.id, tags.value.filter((x) => x !== t));
}

const picking = ref<string | null>(null);
const hex = ref("");
function openPicker(t: string) {
  picking.value = picking.value === t ? null : t;
  hex.value = tagColor(t);
}
function applyHex() {
  const v = hex.value.trim();
  const full = /^#?[0-9a-f]{6}$/i.test(v) ? (v.startsWith("#") ? v : `#${v}`).toLowerCase() : null;
  if (full && picking.value) setTagColor(picking.value, full);
}
// The picker closes on any click outside it (its own clicks stop) and on Esc —
// Esc closes only the picker, so the dialog/menu around it stays open.
const close = () => (picking.value = null);
function onEsc(e: KeyboardEvent) {
  if (!picking.value) return;
  e.stopPropagation();
  picking.value = null;
}
onMounted(() => document.addEventListener("click", close));
onUnmounted(() => document.removeEventListener("click", close));
</script>

<template>
  <div class="flex flex-col gap-2" @keydown.esc="onEsc">
    <div v-if="tags.length" class="flex flex-wrap gap-1.5">
      <span v-for="t in tags" :key="t" class="relative flex items-center gap-1.5 rounded-md border border-border py-0.5 pl-1.5 pr-1 text-[12px] text-foreground">
        <button
          class="size-2.5 shrink-0 cursor-pointer rounded-full ring-offset-1 hover:ring-1 hover:ring-border"
          :style="{ background: tagColor(t) }"
          title="Change colour"
          @click.stop="openPicker(t)"
        />
        {{ t }}
        <button class="flex rounded p-0.5 text-muted-foreground hover:text-foreground" :title="`Remove ${t}`" @click="remove(t)"><PhX :size="10" weight="bold" /></button>
        <div v-if="picking === t" class="absolute left-0 top-full z-10 mt-1 w-[160px] rounded-lg border border-border bg-[var(--bg-dropdown)] p-2 shadow-[0_14px_36px_rgba(0,0,0,0.55)]" @click.stop>
          <div class="grid grid-cols-8 gap-1">
            <button
              v-for="c in TAG_PALETTE"
              :key="c"
              class="size-3.5 rounded-full"
              :class="tagColor(t) === c && 'ring-2 ring-foreground'"
              :style="{ background: c }"
              :title="c"
              @click="setTagColor(t, c); picking = null"
            />
          </div>
          <div class="mt-2 flex items-center gap-1.5">
            <span class="size-3.5 shrink-0 rounded-full" :style="{ background: tagColor(t) }" />
            <input
              v-model="hex"
              maxlength="7"
              spellcheck="false"
              placeholder="#rrggbb"
              class="h-6 min-w-0 flex-1 rounded border border-border bg-transparent px-1.5 font-mono text-[11px] text-foreground outline-none focus:border-accent"
              @keydown.enter.prevent="applyHex(); picking = null"
              @change="applyHex"
            />
            <button class="text-[11px] text-muted-foreground hover:text-foreground" title="Back to the default colour" @click="setTagColor(t, null); picking = null">Reset</button>
          </div>
        </div>
      </span>
    </div>
    <input
      v-model="draft"
      :list="listId"
      maxlength="24"
      placeholder="Add tag…"
      class="h-7 rounded-md border border-border bg-transparent px-2 text-[12px] text-foreground outline-none placeholder:text-muted-foreground focus:border-accent"
      @keydown.enter.prevent="add"
      @change="add"
    />
    <datalist :id="listId">
      <option v-for="t in suggestions" :key="t" :value="t" />
    </datalist>
  </div>
</template>
