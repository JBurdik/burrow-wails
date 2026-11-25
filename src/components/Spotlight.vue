<template>
  <Teleport to="body">
    <Transition name="spotlight">
      <div v-if="isOpen" class="fixed inset-0 z-[9000] flex justify-center bg-black/50 pt-[140px]" :class="{ 's-phone': compact }" @mousedown.self="close">
        <div class="s-modal flex max-h-[600px] w-[680px] flex-col self-start overflow-hidden rounded-2xl border border-border bg-[var(--bg-dropdown)] shadow-[0_24px_64px_rgba(0,0,0,0.45)] [backdrop-filter:var(--blur-overlay,none)]">
          <div class="s-head flex h-[60px] shrink-0 items-center gap-3 border-b border-border px-5">
            <PhMagnifyingGlass :size="18" class="shrink-0 text-muted-foreground" />
            <input
              ref="inputRef"
              v-model="query"
              :placeholder="projectOnly ? 'Search projects…' : 'Search projects, agents, commands, files…'"
              class="min-w-0 flex-1 border-0 bg-transparent font-sans text-[16px] text-foreground outline-none placeholder:text-muted-foreground/60 [caret-color:var(--accent)]"
              spellcheck="false"
              autocomplete="off"
              @keydown.esc.prevent="close"
              @keydown.enter.prevent="activate($event)"
              @keydown.up.prevent="move(-1)"
              @keydown.down.prevent="move(1)"
              @keydown.tab.prevent="cycleFilter($event.shiftKey ? -1 : 1)"
            />
            <button v-if="compact" type="button" class="s-cancel shrink-0 font-sans text-[15px] text-accent" @click="close">Cancel</button>
            <div v-if="!projectOnly" class="s-filters flex shrink-0 items-center gap-0.5">
              <button
                v-for="f in FILTERS"
                :key="f.key"
                type="button"
                tabindex="-1"
                class="h-[26px] rounded-lg px-2.5 font-sans text-[12px] transition-colors duration-75"
                :class="filter === f.key ? 'bg-selected text-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground'"
                @mousedown.prevent="filter = f.key"
              >{{ f.label }}</button>
              <template v-if="filter === 'prompts'">
                <div class="mx-1 h-4 w-px bg-border" />
                <button
                  v-for="a in PROMPT_AGENTS"
                  :key="a.key"
                  type="button"
                  tabindex="-1"
                  class="h-[26px] rounded-lg px-2 font-sans text-[12px] transition-colors duration-75"
                  :class="promptAgent === a.key ? 'bg-selected text-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground'"
                  @mousedown.prevent="promptAgent = a.key"
                >{{ a.label }}</button>
              </template>
            </div>
          </div>

          <div ref="resultsRef" class="s-results min-h-0 flex-1 overflow-y-auto px-2 py-2">
            <template v-for="section in sections" :key="section.key">
              <div class="flex h-7 items-center px-3 pt-1 font-sans text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">{{ section.label }}</div>
              <div
                v-for="item in section.items"
                :key="item.id"
                :data-id="item.id"
                class="s-item flex h-[38px] cursor-pointer items-center gap-3 rounded-lg px-3 transition-colors duration-75"
                :class="[selectedId === item.id ? 'bg-selected' : 'hover:bg-hover', { 'pl-8': item.indent }]"
                @mouseenter="selectedId = item.id"
                @click="item.action()"
              >
                <img v-if="item.iconUrl" :src="item.iconUrl" class="h-4 w-4 shrink-0 rounded-[4px] object-cover" />
                <component v-else :is="item.icon" :size="16" :color="item.color" class="shrink-0" />
                <span class="truncate font-sans text-[13px] text-foreground" :class="item.segments ? 'min-w-0 flex-1' : 'max-w-[55%] shrink-0'">
                  <template v-if="item.segments"><template v-for="(seg, i) in item.segments" :key="i"><mark v-if="seg.match" class="s-mark">{{ seg.text }}</mark><template v-else>{{ seg.text }}</template></template></template>
                  <template v-else>{{ item.title }}</template>
                </span>
                <span v-if="item.desc" class="truncate font-sans text-[12px] text-muted-foreground/80" :class="item.segments ? 'max-w-[35%] shrink-0' : 'min-w-0 flex-1'">{{ item.desc }}</span>
                <div v-else-if="!item.segments" class="flex-1" />
                <span v-if="item.badge" class="shrink-0 rounded-md bg-hover px-1.5 py-0.5 font-sans text-[10.5px] text-muted-foreground">{{ item.badge }}</span>
                <kbd v-if="item.shortcut && !compact" class="s-key shrink-0">{{ item.shortcut }}</kbd>
              </div>
            </template>
            <div v-if="!sections.length" class="px-4 py-6 text-center font-sans text-[12px] text-muted-foreground/70">
              {{ !hasQuery && (filter === "files" || filter === "chats" || filter === "prompts") ? "Type to search" : "No matches" }}
            </div>
          </div>

          <div v-if="!compact" class="flex h-9 shrink-0 items-center gap-3 border-t border-border px-5 font-sans text-[11px] text-muted-foreground/80">
            <span><kbd class="s-key">↑↓</kbd> navigate</span>
            <span class="opacity-50">·</span>
            <span><kbd class="s-key">↵</kbd> {{ selectedItem?.alt ? (selectedItem.resumable ? "resume" : "copy prompt") : "open" }}</span>
            <template v-if="selectedItem?.alt && selectedItem.resumable">
              <span class="opacity-50">·</span>
              <span><kbd class="s-key">⌘↵</kbd> copy prompt</span>
            </template>
            <template v-if="!projectOnly">
              <span class="opacity-50">·</span>
              <span><kbd class="s-key">⇥</kbd> filter</span>
            </template>
            <span class="opacity-50">·</span>
            <span><kbd class="s-key">esc</kbd> close</span>
            <div class="flex-1" />
            <span class="truncate text-muted-foreground/60">{{ wsStore.active?.name ?? "no project" }}</span>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import {
  PhTerminal, PhSparkle, PhCode, PhGitBranch, PhRobot,
  PhFolderOpen, PhGear, PhPlus, PhColumns, PhPalette, PhKeyboard, PhGlobe, PhPlayCircle,
  PhFileText, PhMagnifyingGlass, PhArrowsClockwise, PhMoonStars, PhChatCircleText, PhGitPullRequest,
} from "@phosphor-icons/vue";
import { invoke } from "@tauri-apps/api/core";
import { useProvidersStore } from "@/stores/providers";
import { useScriptsStore } from "@/stores/scripts";
import { useWorkspaceStore } from "@/stores/workspace";
import type { Workspace } from "@/stores/workspace";
import type { SpotlightOpts } from "@/stores/ui";
import { useUIStore } from "@/stores/ui";
import { compact } from "@/lib/viewport";
import { useNotificationsStore } from "@/stores/notifications";
import { useKeybindingsStore } from "@/stores/keybindings";
import { useTerminalTabsStore } from "@/stores/terminalTabs";
import { binaryFor } from "@/lib/providers";
import ClaudeIcon from "@/components/icons/ClaudeIcon.vue";
import OpenAIIcon from "@/components/icons/OpenAIIcon.vue";
import router from "@/router";
import { pickDir } from "@/lib/pickPath";
import type { Component } from "vue";
import { parsePrRef } from "@/lib/prLinkInput";
import { openPrInWorktree } from "@/lib/prCheckout";

const emit = defineEmits<{
  launch: [cmd: string];
  newTerminal: [];
  openProjectConfig: [];
  openBrowser: [];
  repaint: [];
  splitTerminal: [];
  openFile: [path: string, line: number];
}>();

const providers = useProvidersStore();
const scriptsStore = useScriptsStore();
const wsStore = useWorkspaceStore();
const keys = useKeybindingsStore();
const ui = useUIStore();
const notifStore = useNotificationsStore();
const termTabs = useTerminalTabsStore();

const isOpen = ref(false);
const query = ref("");
const selectedId = ref("");
const inputRef = ref<HTMLInputElement | null>(null);
const resultsRef = ref<HTMLElement | null>(null);

// ⌘⇧O / Sidebar "New chat" open the palette scoped to just projects — pick
// one, land on the Welcome composer for it instead of jumping into a chat tab.
const projectOnly = ref(false);
// Set by a caller that wants the picked project back instead of opening it.
const onPick = ref<((w: Workspace) => void) | null>(null);
const pickCurrent = ref<number | null>(null);

// --- workspace search: rg over the active project, debounced per keystroke.
// ponytail: no index, no cache — one shell-out is faster than keeping an index
// honest, and results die with the palette anyway.
interface SearchHit { path: string; line: number; text: string }
const hits = ref<SearchHit[]>([]);
// Transcript hits: SQLite FTS over every chat (chatsearch.go), not just the
// active project.
interface ChatHit { chat_id: number; workspace_id: number; title: string; snippet: string; ts: number }
const chatHits = ref<ChatHit[]>([]);
// Every prompt the user typed into Claude Code / Codex, in or out of Burrow
// (promptsearch.go indexes the agents' own history.jsonl). The match inside
// `snippet` is wrapped in \x02 … \x03.
interface PromptHit { agent: string; cwd: string; session_id: string; ts: number; snippet: string; text: string; resumable: boolean }
const promptHits = ref<PromptHit[]>([]);
type PromptAgent = "" | "claude" | "codex";
const PROMPT_AGENTS: { key: PromptAgent; label: string }[] = [
  { key: "", label: "Any agent" },
  { key: "claude", label: "Claude" },
  { key: "codex", label: "Codex" },
];
const promptAgent = ref<PromptAgent>("");
let searchTimer: number | undefined;
let searchSeq = 0;

watch([query, promptAgent], ([q]) => {
  clearTimeout(searchTimer);
  const term = q.trim();
  const cwd = wsStore.active?.path;
  if (term.length < 2 || projectOnly.value) {
    hits.value = [];
    chatHits.value = [];
    promptHits.value = [];
    return;
  }
  const seq = ++searchSeq;
  searchTimer = window.setTimeout(async () => {
    const [found, chats, prompts] = await Promise.all([
      cwd ? invoke<SearchHit[]>("search_files", { cwd, query: term, limit: 24 }).catch(() => []) : [],
      invoke<ChatHit[]>("search_chats", { query: term, limit: 8 }).catch(() => []),
      invoke<PromptHit[]>("search_prompts", { query: term, agent: promptAgent.value, limit: 20 }).catch(() => []),
    ]);
    // Drop a slow reply whose query the user has already typed past.
    if (seq === searchSeq) {
      hits.value = found;
      chatHits.value = chats;
      promptHits.value = prompts;
    }
  }, 140);
});

const ICON_MAP: Record<string, Component> = {
  sparkle: PhSparkle,
  code: PhCode,
  "git-branch": PhGitBranch,
  robot: PhRobot,
  terminal: PhTerminal,
};

// Filter chips (⇥ cycles). "commands" covers everything runnable.
type Filter = "all" | "files" | "chats" | "prompts" | "commands";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "files", label: "Files" },
  { key: "chats", label: "Chats" },
  { key: "prompts", label: "Prompts" },
  { key: "commands", label: "Commands" },
];
const filter = ref<Filter>("all");
function cycleFilter(dir: 1 | -1) {
  if (projectOnly.value) return;
  const i = FILTERS.findIndex((f) => f.key === filter.value);
  filter.value = FILTERS[(i + dir + FILTERS.length) % FILTERS.length].key;
}

interface SpotlightItem {
  id: string;
  title: string;
  desc?: string;
  icon: Component;
  iconUrl?: string;
  color: string;
  shortcut?: string;
  badge?: string;
  /** Title rendered with highlighted matches instead of `title`. */
  segments?: { text: string; match: boolean }[];
  action: () => void;
  /** ⌘↵ */
  alt?: () => void;
  resumable?: boolean;
  /** Nested row (a worktree under its repo). */
  indent?: boolean;
}

const MUTED = "#8b8b8b";
const q = computed(() => query.value.toLowerCase().trim());
const hasQuery = computed(() => q.value.length > 0);

function hit(...fields: (string | undefined)[]) {
  return !hasQuery.value || fields.some((f) => f?.toLowerCase().includes(q.value));
}

// Projects, most useful first: the active one, then by last opened. The active
// project heads the list so ⌘⇧O → ↵ starts a thread where you already are.
const projectItems = computed<SpotlightItem[]>(() => {
  const activeId = wsStore.active?.id;
  const pickFn = onPick.value;
  const item = (w: Workspace, wt: boolean): SpotlightItem => ({
    id: `ws-${w.id}`,
    title: wt ? w.worktree_branch || w.name : w.name,
    indent: wt,
    desc: w.path,
    icon: (wt ? PhGitBranch : PhFolderOpen) as Component,
    iconUrl: wt ? undefined : wsStore.icons[w.id] || undefined,
    color: wt ? MUTED : "#a78bfa",
    badge: w.id === (pickCurrent.value ?? activeId) ? "current" : undefined,
    action: () => {
      close();
      // A caller with its own pick (the welcome composer's project title) only
      // retargets itself; it must not switch the active workspace.
      if (pickFn) return pickFn(w);
      // Navigate to welcome BEFORE flipping the active workspace: App.vue's
      // watcher on ws.active?.id force-navigates to /ws/:id whenever the
      // active workspace changes while a workspace/tab route is showing.
      // Calling wsStore.open() first raced that watcher's router.replace
      // against this push, and whichever resolved last decided whether you
      // landed on welcome or back on that workspace's last (old) tab.
      if (projectOnly.value) void ui.openWelcome().then(() => wsStore.open(w));
      else wsStore.open(w);
    },
  });
  const repos = [...wsStore.topLevel].sort((a, b) => {
    if (a.id === activeId) return -1;
    if (b.id === activeId) return 1;
    return (b.last_opened ?? 0) - (a.last_opened ?? 0);
  });
  // Worktrees only in the project-only picker (⌘⇧O / welcome title), nested
  // under their repo; a matching worktree keeps its repo row visible.
  if (!projectOnly.value) return repos.filter((w) => hit(w.name, w.path)).map((w) => item(w, false));
  return repos.flatMap((r) => {
    const wts = (wsStore.worktreesByParent[r.id] || []).filter((w) => hit(w.worktree_branch ?? undefined, w.name, r.name));
    return hit(r.name, r.path) || wts.length ? [item(r, false), ...wts.map((w) => item(w, true))] : [];
  });
});

const agentItems = computed<SpotlightItem[]>(() =>
  providers.active
    .filter((a) => providers.commandLine(a) && hit(a.name, providers.commandLine(a)))
    .map((a) => ({
      id: `agent-${a.id}`,
      title: `Run ${a.name}`,
      desc: providers.commandLine(a),
      icon: ICON_MAP[a.icon] ?? PhRobot,
      color: a.color,
      shortcut: a.terminalShortcut || undefined,
      action: () => { emit("launch", providers.commandLine(a)); close(); },
    })),
);

const scriptItems = computed<SpotlightItem[]>(() =>
  scriptsStore.scriptsFor(wsStore.active?.path)
    .filter((s) => scriptsStore.commandLine(s) && hit(s.name, scriptsStore.commandLine(s)))
    .map((s) => ({
      id: `script-${s.id}`,
      title: `Run ${s.name}`,
      desc: scriptsStore.commandLine(s),
      icon: PhPlayCircle as Component,
      color: s.color || "#34d399",
      action: () => { emit("launch", scriptsStore.commandLine(s)); close(); },
    })),
);

// Commands carry their live binding from the keybindings store, so what the
// palette prints is always what actually fires (incl. user rebinds).
const commandItems = computed<SpotlightItem[]>(() => {
  const defs: { id: string; title: string; icon: Component; color: string; keyId?: string; action: () => void }[] = [
    { id: "cmd-new-thread", title: "New Thread", icon: PhSparkle as Component, color: "#f472b6", action: () => { ui.openWelcome(); close(); } },
    { id: "cmd-newterm", title: "New Terminal Tab", icon: PhTerminal as Component, color: "#34d399", keyId: "newTab", action: () => { emit("newTerminal"); close(); } },
    { id: "cmd-split", title: "Split Terminal", icon: PhColumns as Component, color: "#34d399", keyId: "splitH", action: () => { emit("splitTerminal"); close(); } },
    { id: "cmd-browser", title: "New Browser Tab", icon: PhGlobe as Component, color: "#60a5fa", action: () => { emit("openBrowser"); close(); } },
    { id: "cmd-new-project", title: "New Project…", icon: PhPlus as Component, color: "#a78bfa", keyId: "newProject", action: newProject },
    { id: "cmd-project-config", title: "Project Settings…", icon: PhGear as Component, color: MUTED, action: () => { emit("openProjectConfig"); close(); } },
    { id: "cmd-settings", title: "Settings", icon: PhGear as Component, color: MUTED, keyId: "settings", action: () => { openSettingsAt("general"); } },
    { id: "cmd-theme", title: "Change Theme", icon: PhPalette as Component, color: "#fbbf24", action: () => { openSettingsAt("appearance"); } },
    { id: "cmd-darklight", title: "Toggle Dark/Light Mode", icon: PhMoonStars as Component, color: "#a78bfa", action: () => { ui.toggleDarkLight(); close(); } },
    { id: "cmd-keys", title: "Keyboard Shortcuts", icon: PhKeyboard as Component, color: MUTED, keyId: "cheatsheet", action: () => { openSettingsAt("keybindings"); } },
    { id: "cmd-update-skills", title: "Update Agent Skills (Claude/Codex/Copilot)", icon: PhSparkle as Component, color: "#f472b6", action: updateSkills },
    { id: "cmd-repaint", title: "Repaint Terminals (un-scramble)", icon: PhArrowsClockwise as Component, color: "#fbbf24", keyId: "repaint", action: () => { emit("repaint"); close(); } },
  ];
  return defs
    .filter((c) => hit(c.title))
    .map((c) => ({ ...c, shortcut: c.keyId ? keys.shortcut(c.keyId) || undefined : undefined }));
});

const fileItems = computed<SpotlightItem[]>(() =>
  hits.value.map((h, i) => ({
    id: `hit-${i}`,
    title: h.line ? `${h.path}:${h.line}` : h.path,
    desc: h.text || undefined,
    icon: (h.line ? PhMagnifyingGlass : PhFileText) as Component,
    color: "#60a5fa",
    action: () => { emit("openFile", h.path, h.line); close(); },
  })),
);

const chatItems = computed<SpotlightItem[]>(() =>
  chatHits.value.map((h) => ({
    id: `chat-${h.chat_id}`,
    title: h.title || `Chat ${h.chat_id}`,
    desc: h.snippet.replace(/\s+/g, " "),
    icon: PhChatCircleText as Component,
    color: "#f472b6",
    badge: wsStore.workspaces.find((w) => w.id === h.workspace_id)?.name,
    action: () => { close(); void openChatHit(h); },
  })),
);

// Same as a Sidebar click (termTabs.openChat), after making the chat's project
// the routed one — a hit can live in any project, not just the active one.
async function openChatHit(h: ChatHit) {
  const ws = wsStore.workspaces.find((w) => w.id === h.workspace_id);
  if (!ws) return;
  wsStore.open(ws);
  await router.push(`/ws/${ws.id}`);
  termTabs.openChat(ws.id, h.chat_id);
}

function relTime(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}

// snippet() marks matches with \x02 … \x03 — split into text segments so the
// highlight is markup Vue escapes, never v-html of a prompt.
function markSegments(snippet: string) {
  return snippet.replace(/\s+/g, " ").split(/(\x02[^\x03]*\x03)/).filter(Boolean).map((part) =>
    part.startsWith("\x02") ? { text: part.slice(1, -1), match: true } : { text: part, match: false });
}

const promptItems = computed<SpotlightItem[]>(() =>
  promptHits.value.map((h, i) => ({
    id: `prompt-${i}`,
    title: h.text,
    segments: markSegments(h.snippet),
    desc: [h.cwd.split("/").filter(Boolean).pop(), relTime(h.ts), h.resumable ? "" : "expired"].filter(Boolean).join(" · "),
    icon: (h.agent === "codex" ? OpenAIIcon : ClaudeIcon) as Component,
    color: h.agent === "codex" ? "#74aa9c" : "#d97757",
    // An expired session (transcript pruned) can't resume: ↵ copies instead.
    action: () => { close(); void (h.resumable ? resumePrompt(h) : copyPrompt(h.text)); },
    alt: () => { close(); void copyPrompt(h.text); },
    resumable: h.resumable,
  })),
);

// The project the session ran in: exact path, else the deepest workspace that
// contains it (a subdirectory of a repo), else the active one — the tab still
// starts in the session's cwd, which is what `claude --resume` keys on.
function workspaceFor(cwd: string) {
  const all = wsStore.workspaces;
  return all.find((w) => w.path === cwd)
    ?? all.filter((w) => cwd.startsWith(w.path.replace(/\/$/, "") + "/")).sort((a, b) => b.path.length - a.path.length)[0]
    ?? wsStore.active;
}

// Same path as the control API's new_tab: open the workspace, ask its Terminal
// for a tab running the command, then route to it.
async function resumePrompt(h: PromptHit) {
  // The id lands in a shell command line; history files are not ours to trust.
  if (!/^[\w-]+$/.test(h.session_id)) return;
  const inst = providers.active.find((i) => i.providerId === h.agent);
  const bin = inst ? binaryFor(inst) : h.agent;
  const cmd = h.agent === "codex" ? `${bin} resume ${h.session_id}` : `${bin} --resume ${h.session_id}`;
  const target = workspaceFor(h.cwd);
  if (!target) {
    notifStore.push({ type: "error", title: "Open a project first", source: "system" });
    return;
  }
  wsStore.open(target);
  const ptyId = await termTabs.add(target.id, cmd, h.cwd ? { cwd: h.cwd } : undefined);
  if (ptyId !== undefined) await router.push(`/ws/${target.id}/tab/${ptyId}`);
}

// ponytail: clipboard, not a composer insert — composers live in several
// components with no shared door; paste lands it wherever the caret is.
async function copyPrompt(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    notifStore.push({ type: "done", title: "Prompt copied", source: "system" });
  } catch (e) {
    notifStore.push({ type: "error", title: "Couldn't copy the prompt", body: String(e), source: "system" });
  }
}

// A pasted PR URL or "#123": check it out into a worktree + chat of the active project.
const prItems = computed<SpotlightItem[]>(() => {
  const ref = parsePrRef(query.value, false);
  const ws = wsStore.active;
  if (!ref || !ws) return [];
  return [{
    id: `pr-${ref.number}`,
    title: `Open PR #${ref.number} in a worktree`,
    desc: ref.url ?? ws.name,
    icon: PhGitPullRequest as Component,
    color: "#34d399",
    action: () => { close(); void openPrInWorktree(ws, ref.number, ref.url); },
  }];
});

// Empty query = context + commands (your projects, then everything runnable).
// Agents, scripts and file hits only appear once you type — running a raw
// agent isn't a default action, and search results are meaningless empty.
const sections = computed(() => {
  if (projectOnly.value) {
    return [{ key: "projects", label: "PROJECTS", items: projectItems.value }]
      .filter((s) => s.items.length);
  }
  if (filter.value === "files") return [{ key: "files", label: "Files", items: fileItems.value }].filter((s) => s.items.length);
  if (filter.value === "chats") return [{ key: "chats", label: "In chats", items: chatItems.value }].filter((s) => s.items.length);
  if (filter.value === "prompts") return [{ key: "prompts", label: "Prompts", items: promptItems.value }].filter((s) => s.items.length);
  if (filter.value === "commands") {
    return [
      { key: "commands", label: "Commands", items: commandItems.value },
      { key: "agents", label: "Agents", items: agentItems.value },
      { key: "scripts", label: "Scripts", items: scriptItems.value },
    ].filter((s) => s.items.length);
  }
  const all = hasQuery.value
    ? [
        { key: "pr", label: "PULL REQUEST", items: prItems.value },
        { key: "agents", label: "AGENTS", items: agentItems.value },
        { key: "projects", label: "PROJECTS", items: projectItems.value },
        { key: "scripts", label: "SCRIPTS", items: scriptItems.value },
        { key: "commands", label: "COMMANDS", items: commandItems.value },
        { key: "chats", label: "IN CHATS", items: chatItems.value },
        { key: "prompts", label: "PROMPTS", items: promptItems.value.slice(0, 6) },
        { key: "files", label: "IN FILES", items: fileItems.value },
      ]
    : [
        { key: "projects", label: "PROJECTS", items: projectItems.value.slice(0, 5) },
        { key: "commands", label: "COMMANDS", items: commandItems.value },
      ];
  return all.filter((s) => s.items.length);
});

const flatItems = computed(() => sections.value.flatMap((s) => s.items));

function selectFirst() {
  selectedId.value = flatItems.value[0]?.id ?? "";
}

watch([query, sections], () => {
  if (!flatItems.value.some((i) => i.id === selectedId.value)) selectFirst();
});

function move(dir: 1 | -1) {
  const items = flatItems.value;
  const idx = items.findIndex((i) => i.id === selectedId.value);
  const next = Math.max(0, Math.min(items.length - 1, idx + dir));
  selectedId.value = items[next]?.id ?? "";
  // Keyboard-only: hovering also sets selectedId, and scrolling there would
  // fight the pointer.
  nextTick(() => {
    resultsRef.value
      ?.querySelector(`[data-id="${CSS.escape(selectedId.value)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });
}

const selectedItem = computed(() => flatItems.value.find((i) => i.id === selectedId.value));

function activate(e: KeyboardEvent) {
  const item = selectedItem.value;
  if (e.metaKey && item?.alt) item.alt();
  else item?.action();
}

function openSettingsAt(section: string) {
  ui.openSettings(section);
  close();
}

// Same reinstall Settings' "Update skills" button runs (installAgentDocs in
// Settings.vue), triggered straight from the palette instead of deep-linking
// into the Skills tab first. Imports the DesktopService binding directly rather
// than going through wailsCompat/`/v2/ws` — it writes to local
// ~/.claude/~/.codex/~/.copilot, which only the in-process desktop should do
// (see remoteapi.go's LOAD-BEARING NOTE on UI-only, non-remote verbs).
async function updateSkills() {
  close();
  const loadingId = notifStore.push({ type: "info", title: "Updating skills…", source: "system" });
  try {
    const App = await import("@/lib/wailsCompat/bindings/burrow/desktopservice");
    await App.InstallAgentDocs();
    notifStore.dismiss(loadingId);
    notifStore.push({ type: "done", title: "Skills updated", source: "system" });
  } catch (e) {
    console.error("InstallAgentDocs failed", e);
    notifStore.dismiss(loadingId);
    notifStore.push({ type: "error", title: "Failed to update skills", body: String(e), source: "system" });
  }
}

// Project creation goes through the in-app directory picker (PathPicker.vue) —
// no native dialog anywhere, and ⌘↵ in the picker creates the folder first.
async function newProject() {
  close();
  const path = await pickDir({ title: "Add project", start: ui.defaultProjectDir || "~/" });
  if (!path) return;
  const name = path.split("/").filter(Boolean).pop() ?? path;
  const ws = await wsStore.create(name, path);
  if (ws) wsStore.open(ws);
}

function show(opts?: SpotlightOpts) {
  isOpen.value = true;
  projectOnly.value = !!opts?.projectOnly || !!opts?.onPick;
  onPick.value = opts?.onPick ?? null;
  pickCurrent.value = opts?.current ?? null;
  filter.value = "all";
  query.value = "";
  hits.value = [];
  chatHits.value = [];
  promptHits.value = [];
  promptAgent.value = "";
  nextTick(() => {
    inputRef.value?.focus();
    selectFirst();
  });
}

function close() {
  isOpen.value = false;
}

defineExpose({ show, close, newProject });
</script>

<style scoped>
.s-key {
  display: inline-block;
  min-width: 18px;
  border-radius: 5px;
  border: 1px solid var(--border);
  padding: 0 5px;
  font-family: var(--font-ui);
  font-size: 10.5px;
  line-height: 16px;
  text-align: center;
  color: var(--text-secondary);
}

/* Custom scrollbar (::-webkit-scrollbar has no Tailwind utility) and the
   Vue <Transition> phase classes stay as real CSS. */
.s-mark {
  background: transparent;
  color: var(--accent);
  font-weight: 500;
}

.s-results::-webkit-scrollbar { width: 4px; }
.s-results::-webkit-scrollbar-track { background: transparent; }
.s-results::-webkit-scrollbar-thumb { background: var(--border); border-radius: 2px; }

/* Phone: a full-screen search sheet. Filters get their own scrolling row,
   keyboard hints go (no keyboard to hint at), rows reach touch height. */
.s-phone { padding-top: 0; }
.s-phone .s-modal { width: 100%; max-height: none; height: 100dvh; border-radius: 0; border: 0; padding-top: env(safe-area-inset-top, 0px); }
.s-phone .s-head { flex-wrap: wrap; height: auto; row-gap: 6px; padding: 10px 16px 8px; }
.s-phone .s-head input { height: 36px; }
.s-phone .s-filters { order: 3; width: 100%; overflow-x: auto; scrollbar-width: none; }
.s-phone .s-filters button { height: 32px; font-size: 13px; flex-shrink: 0; }
.s-phone .s-results { padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px)); }
.s-phone .s-item { height: 48px; }
.s-phone .s-item span { font-size: 14px; }
.spotlight-enter-active,
.spotlight-leave-active {
  transition: opacity 0.12s ease;
}
.spotlight-enter-active .s-modal,
.spotlight-leave-active .s-modal {
  transition: opacity 0.12s ease, transform 0.12s ease;
}
.spotlight-enter-from,
.spotlight-leave-to {
  opacity: 0;
}
.spotlight-enter-from .s-modal,
.spotlight-leave-to .s-modal {
  opacity: 0;
  transform: translateY(-8px) scale(0.98);
}
</style>
