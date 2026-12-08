<template>
  <Teleport to="body">
    <Transition name="pathpick">
      <div v-if="req" class="fixed inset-0 z-[9500] flex justify-center bg-black/60 pt-[140px]" @mousedown.self="cancel">
        <div class="pp-modal flex max-h-[560px] w-[620px] flex-col self-start overflow-hidden rounded-xl border border-border bg-[var(--bg-dropdown)] shadow-[0_24px_64px_rgba(0,0,0,0.6)] [backdrop-filter:var(--blur-overlay,none)]">
          <div class="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4">
            <component :is="fileMode ? PhFileImage : PhFolderOpen" :size="18" class="shrink-0 text-accent" />
            <input
              ref="inputEl"
              v-model="path"
              :placeholder="fileMode ? '~/Pictures/' : '~/code/'"
              class="min-w-0 flex-1 border-0 bg-transparent font-mono text-[15px] text-foreground outline-none placeholder:text-muted-foreground/50 [caret-color:var(--accent)]"
              spellcheck="false"
              autocomplete="off"
              @keydown.esc.prevent="cancel"
              @keydown.enter.prevent="onEnter($event)"
              @keydown.tab.prevent="enterSelected"
              @keydown.right="onRight"
              @keydown.backspace="onBackspace"
              @keydown.up.prevent="move(-1)"
              @keydown.down.prevent="move(1)"
            />
            <button
              class="shrink-0 rounded border border-accent/25 bg-accent/10 px-2 py-0.5 text-[11px] text-accent"
              :title="target ? `${req.title}: ${target}` : ''"
              @click="onEnter()"
            >{{ req.title }} ↵</button>
          </div>

          <div class="flex min-h-0 flex-1">
            <div ref="listEl" class="pp-list min-w-0 flex-1 overflow-y-auto py-1.5">
              <div class="flex h-[26px] items-center px-4 text-[10px] font-semibold tracking-[0.05em] text-muted-foreground/60">
                {{ missing ? "DOESN’T EXIST YET" : fileMode ? "FILES & FOLDERS" : "FOLDERS" }}
              </div>
              <div
                v-for="e in listed"
                :key="e.name"
                :data-name="e.name"
                class="mx-1 flex h-[38px] cursor-pointer items-center gap-3 rounded-md px-3"
                :class="selected === e.name ? 'bg-selected' : 'hover:bg-hover'"
                @mouseenter="selected = e.name"
                @click="e.dir ? descend(e.name) : chooseFile(e.name)"
                @dblclick="e.dir && e.name !== '..' && !fileMode && finish(expand(dir + e.name))"
              >
                <PhArrowUUpLeft v-if="e.name === '..'" :size="14" class="shrink-0 text-muted-foreground" />
                <PhFolder v-else-if="e.dir" :size="14" weight="fill" class="shrink-0 text-accent" />
                <component v-else :is="iconFor(e.name)" :size="14" class="shrink-0 text-success" />
                <span class="truncate font-mono text-[12.5px] text-secondary-foreground">{{ e.name }}</span>
                <span v-if="e.dir && isProject(e.name)" class="ml-auto shrink-0 rounded bg-hover px-1.5 py-0.5 text-[10px] text-muted-foreground">project</span>
              </div>
              <div v-if="!listed.length" class="px-4 py-3 font-mono text-[11.5px] text-muted-foreground/70">
                {{ missing ? (req.allowCreate ? "⌘↵ creates this folder" : "no such folder") : filter ? (req.allowCreate && !fileMode ? `no match — ⌘↵ creates “${filter}”` : "nothing matching here") : fileMode ? "nothing here" : "no subfolders" }}
              </div>
            </div>

            <!-- Preview pane: only the selected file is read off disk, so browsing
                 a 500-image folder stays one read per keystroke, not 500. -->
            <div v-if="fileMode" class="flex w-[190px] shrink-0 flex-col items-center justify-center gap-3 border-l border-border bg-base p-3">
              <img v-if="preview.kind === 'image'" :src="preview.url" alt="" class="max-h-[150px] max-w-full rounded border border-border object-contain" />
              <button
                v-else-if="preview.kind === 'audio'"
                class="flex h-14 w-14 items-center justify-center rounded-full border border-accent/30 bg-accent/10 text-accent hover:bg-accent/20"
                :title="'Play ' + preview.name"
                @click="playPreview"
              >
                <PhPlay :size="20" weight="fill" />
              </button>
              <PhFile v-else :size="26" class="text-muted-foreground/40" />
              <span class="line-clamp-2 break-all text-center font-mono text-[10.5px] text-muted-foreground/70">{{ preview.name || "no selection" }}</span>
              <span v-if="preview.kind === 'audio'" class="text-[10px] text-muted-foreground/50">⌥↵ plays</span>
            </div>
          </div>

          <div class="flex h-9 shrink-0 items-center gap-4 max-md:hidden border-t border-border bg-base px-4 text-[11px] text-muted-foreground/70">
            <span><kbd class="pp-key">⇥</kbd> open</span>
            <span><kbd class="pp-key">⌫</kbd> up</span>
            <span v-if="req.allowCreate && filter && !exactMatch"><kbd class="pp-key">⌘↵</kbd> create</span>
            <div class="flex-1" />
            <span class="min-w-0 truncate font-mono" :class="error ? 'text-destructive' : 'text-muted-foreground/60'">
              <template v-if="error">{{ error }}</template>
              <template v-else-if="target"><kbd class="pp-key">↵</kbd> {{ tildify(target) }}</template>
            </span>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { PhFolder, PhFolderOpen, PhArrowUUpLeft, PhFile, PhFileImage, PhFileAudio, PhPlay } from "@phosphor-icons/vue";
import { invoke } from "@tauri-apps/api/core";
import { pending, AUDIO_EXTS, IMAGE_EXTS, extOf, mimeFor, rankEntries } from "@/lib/pickPath";
import { useWorkspaceStore } from "@/stores/workspace";

interface Entry { name: string; dir: boolean }

const req = pending;
const path = ref("~/");
const inputEl = ref<HTMLInputElement | null>(null);
const listEl = ref<HTMLElement | null>(null);
const entries = ref<Entry[]>([]);
/** Highlighted row; "" = none (↵ then means the folder you're in). */
const selected = ref("");
const error = ref("");
const missing = ref(false);
let home = "";
const wsStore = useWorkspaceStore();

const fileMode = computed(() => req.value?.mode === "file");

// The input holds a path; everything after the last "/" filters the listing of
// the dir before it — typing and navigating are the same gesture.
const dir = computed(() => path.value.slice(0, path.value.lastIndexOf("/") + 1) || "~/");
const filter = computed(() => path.value.slice(path.value.lastIndexOf("/") + 1));
const exactMatch = computed(() => entries.value.find((e) => e.name === filter.value));

// Typing filters (prefix matches first); ".." only while not filtering.
const listed = computed<Entry[]>(() => {
  const ranked = rankEntries(entries.value, filter.value);
  return filter.value || dir.value === "/" ? ranked : [{ name: "..", dir: true }, ...ranked];
});

/** What ↵ picks, absolute — shown in the footer so ↵ is never a guess. */
const target = computed(() => {
  if (!req.value || missing.value) return "";
  const sel = listed.value.find((e) => e.name === selected.value && e.name !== "..");
  if (fileMode.value) return sel && !sel.dir ? expand(dir.value + sel.name) : "";
  if (sel?.dir) return expand(dir.value + sel.name);
  return filter.value ? "" : expand(dir.value).replace(/(.)\/$/, "$1");
});

function expand(p: string) {
  return p.startsWith("~") ? home + p.slice(1) : p;
}
function tildify(p: string) {
  return home && p.startsWith(home) ? "~" + p.slice(home.length) : p;
}

const projectPaths = computed(() => new Set(wsStore.workspaces.map((w) => w.path.replace(/\/$/, ""))));
function isProject(name: string) {
  return name !== ".." && projectPaths.value.has(expand(dir.value + name));
}

function wanted(name: string) {
  const exts = req.value?.extensions ?? [];
  return !exts.length || exts.includes(extOf(name));
}

function iconFor(name: string) {
  return AUDIO_EXTS.includes(extOf(name)) ? PhFileAudio : PhFileImage;
}

watch(req, async (r) => {
  if (!r) return;
  if (!home) {
    home = (await invoke<string>("home_dir").catch(() => "")) ?? "";
  }
  // A start path pointing at a file (e.g. the currently-set wallpaper) opens its
  // folder with that file preselected.
  const start = r.start.replace(/\/$/, "");
  const startsAtFile = r.mode === "file" && extOf(start) !== "";
  path.value = startsAtFile ? start.slice(0, start.lastIndexOf("/") + 1) : start + "/";
  error.value = "";
  await load(dir.value);
  if (startsAtFile) selected.value = start.split("/").pop() ?? "";
  nextTick(() => inputEl.value?.focus());
}, { immediate: true });

watch(dir, (d) => { if (req.value) load(d); });
watch(filter, () => (error.value = ""));
// Filtering highlights the best match; with no filter nothing is highlighted
// until the arrows move, so ↵ means "this folder".
watch(listed, () => {
  if (listed.value.some((e) => e.name === selected.value)) return;
  selected.value = filter.value ? (listed.value[0]?.name ?? "") : "";
});

let loadSeq = 0;
async function load(d: string) {
  const seq = ++loadSeq;
  try {
    // The Go backend serializes `isDir`; the older Rust payload used `is_dir`.
    const list = await invoke<{ name: string; is_dir?: boolean; isDir?: boolean }[]>("read_dir_shallow", { path: expand(d) });
    if (seq !== loadSeq) return; // typed past this folder already
    entries.value = list
      .map((e) => ({ name: e.name, dir: !!(e.is_dir ?? e.isDir) }))
      .filter((e) => e.dir || (fileMode.value && wanted(e.name)));
    missing.value = false;
  } catch {
    if (seq !== loadSeq) return;
    entries.value = [];
    missing.value = true;
  }
  error.value = "";
  selected.value = filter.value ? (listed.value[0]?.name ?? "") : "";
}

function move(step: 1 | -1) {
  const names = listed.value.map((e) => e.name);
  const idx = names.indexOf(selected.value);
  const next = idx < 0 ? (step > 0 ? 0 : names.length - 1) : Math.max(0, Math.min(names.length - 1, idx + step));
  selected.value = names[next] ?? "";
  nextTick(() => listEl.value?.querySelector(`[data-name="${CSS.escape(selected.value)}"]`)?.scrollIntoView({ block: "nearest" }));
}

function descend(name: string) {
  path.value = name === ".." ? parentOf(dir.value) : dir.value + name + "/";
  selected.value = "";
  nextTick(() => inputEl.value?.focus());
}

function enterSelected() {
  const e = listed.value.find((x) => x.name === selected.value);
  if (e?.dir) descend(e.name);
  else if (e) path.value = dir.value + e.name; // complete the filename in the input
}

// → at the end of the input walks into the highlighted folder (like ⇥).
function onRight(e: KeyboardEvent) {
  const el = inputEl.value;
  if (!el || el.selectionStart !== path.value.length || !selected.value) return;
  e.preventDefault();
  enterSelected();
}

// ⌫ right after a "/" goes up a whole level instead of eating the slash.
function onBackspace(e: KeyboardEvent) {
  const el = inputEl.value;
  if (!el || filter.value || el.selectionStart !== el.selectionEnd || el.selectionStart !== path.value.length) return;
  if (dir.value === "/" || dir.value === "~/") return;
  e.preventDefault();
  descend("..");
}

function parentOf(d: string): string {
  if (d === "~/") return home ? parentOf(home + "/") : "/";
  const trimmed = d.replace(/\/$/, "");
  const cut = trimmed.lastIndexOf("/");
  return cut <= 0 ? "/" : trimmed.slice(0, cut + 1);
}

// --- preview (file mode) ---
// Read the selected file once and hold it as a data URL. Data URL, not a Blob:
// WKWebView needs an explicit MIME for <audio> to accept the source, and a data
// URL carries it inline with no object-URL lifecycle to clean up.
const preview = ref<{ kind: "image" | "audio" | "none"; url: string; name: string }>({ kind: "none", url: "", name: "" });
let previewSeq = 0;

watch([selected, dir, fileMode], async () => {
  const name = selected.value;
  const isFile = fileMode.value && !!name && !listed.value.find((e) => e.name === name)?.dir;
  if (!isFile) return (preview.value = { kind: "none", url: "", name: name === ".." ? "" : name });
  const ext = extOf(name);
  const kind = IMAGE_EXTS.includes(ext) ? "image" : AUDIO_EXTS.includes(ext) ? "audio" : "none";
  if (kind === "none") return (preview.value = { kind, url: "", name });
  const seq = ++previewSeq;
  const b64 = await invoke<string>("read_file_base64", { path: expand(dir.value + name) }).catch(() => "");
  // Drop a slow read whose file the user has already arrowed past.
  if (seq !== previewSeq) return;
  preview.value = { kind, url: b64 ? `data:${mimeFor(name)};base64,${b64}` : "", name };
});

let player: HTMLAudioElement | null = null;
function playPreview() {
  if (preview.value.kind !== "audio" || !preview.value.url) return;
  player ??= new Audio();
  player.src = preview.value.url;
  player.currentTime = 0;
  player.play().catch(() => { /* unsupported codec — the file is still selectable */ });
}

function onEnter(e?: KeyboardEvent) {
  if (e?.altKey && preview.value.kind === "audio") return playPreview();
  if ((e?.metaKey || e?.ctrlKey) && req.value?.allowCreate) return createAndChoose();
  const sel = listed.value.find((x) => x.name === selected.value);
  if (sel?.name === "..") return descend("..");
  if (fileMode.value) {
    // ↵ on a folder walks into it; on a file picks it.
    if (sel?.dir) return descend(sel.name);
    return chooseFile(sel ? sel.name : "");
  }
  if (target.value) return finish(target.value);
  error.value = missing.value
    ? (req.value?.allowCreate ? "no such folder — ⌘↵ creates it" : "no such folder")
    : (req.value?.allowCreate ? `no “${filter.value}” here — ⌘↵ creates it` : `no “${filter.value}” here`);
}

async function createAndChoose() {
  const abs = expand(path.value).replace(/\/$/, "");
  if (!abs) return;
  try {
    await invoke("create_dir", { path: abs });
  } catch (e) {
    error.value = String(e);
    return;
  }
  finish(abs);
}

function chooseFile(name: string) {
  // Either the highlighted row, or whatever full path the user typed.
  const typed = filter.value ? path.value : "";
  const target = name ? dir.value + name : typed;
  if (!target) return void (error.value = "pick a file");
  const abs = expand(target);
  if (req.value?.extensions.length && !wanted(abs)) {
    error.value = `needs one of: ${req.value.extensions.join(", ")}`;
    return;
  }
  finish(abs);
}

function finish(abs: string) {
  const r = req.value;
  pending.value = null;
  r?.resolve(abs);
}

function cancel() {
  const r = req.value;
  pending.value = null;
  r?.resolve(null);
}
</script>

<style scoped>
.pp-key {
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg-hover);
  padding: 1px 5px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-secondary);
}
.pp-list::-webkit-scrollbar { width: 4px; }
.pp-list::-webkit-scrollbar-track { background: transparent; }
.pp-list::-webkit-scrollbar-thumb { background: var(--border); border-radius: 2px; }

.pathpick-enter-active,
.pathpick-leave-active { transition: opacity 0.12s ease; }
.pathpick-enter-active .pp-modal,
.pathpick-leave-active .pp-modal { transition: opacity 0.12s ease, transform 0.12s ease; }
.pathpick-enter-from,
.pathpick-leave-to { opacity: 0; }
.pathpick-enter-from .pp-modal,
.pathpick-leave-to .pp-modal { opacity: 0; transform: translateY(-8px) scale(0.98); }
</style>
