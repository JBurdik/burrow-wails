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
              :placeholder="projectOnly ? 'Search projects…' : 'Search threads, projects, commands…   > cmd  @ thread  # tag  / file'"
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
                :class="view === f.key ? 'bg-selected text-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground'"
                @mousedown.prevent="pickFilter(f.key)"
              >{{ f.label }}</button>
              <template v-if="view === 'history'">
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
                @click="$event.metaKey && item.alt ? item.alt() : item.action()"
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
              {{ !hasQuery && (view === "files" || view === "history" || view === "tags") ? "Type to search" : "No matches" }}
            </div>
          </div>

          <div v-if="!compact" class="flex h-9 shrink-0 items-center gap-3 border-t border-border px-5 font-sans text-[11px] text-muted-foreground/80">
            <span><kbd class="s-key">↑↓</kbd> navigate</span>
            <span class="opacity-50">·</span>
            <span><kbd class="s-key">↵</kbd> {{ selectedItem?.enterLabel ?? "open" }}</span>
            <template v-if="selectedItem?.alt">
              <span class="opacity-50">·</span>
              <span><kbd class="s-key">⌘↵</kbd> {{ selectedItem.altLabel }}</span>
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
import { sidebarFilter, allTags, tagColor } from "@/lib/projectTags";
import { ref, computed, watch, nextTick, inject } from "vue";
import {
  PhTerminal, PhSparkle, PhCode, PhGitBranch, PhRobot,
  PhFolderOpen, PhGear, PhPlus, PhColumns, PhPalette, PhKeyboard, PhGlobe, PhPlayCircle,
  PhFileText, PhMagnifyingGlass, PhArrowsClockwise, PhMoonStars, PhChatCircleText, PhGitPullRequest,
  PhChatCircle, PhHash, PhSlidersHorizontal, PhClock, PhPlugsConnected, PhDeviceMobile, PhBell,
  PhPuzzlePiece, PhInfo, PhArchive, PhMoon, PhStop, PhArrowCounterClockwise, PhChatsCircle, PhEye,
  PhEnvelopeSimple, PhAppWindow, PhArrowLeft, PhArrowRight, PhArrowUUpLeft, PhChatTeardropDots,
  PhTerminalWindow, PhSidebarSimple, PhCursorText, PhCube, PhSquaresFour, PhFunnel,
} from "@phosphor-icons/vue";
import { bestScore, parseScope } from "@/lib/spotlightRank";
import { useClaudeChatsStore, type ClaudeSession } from "@/stores/claudeChats";
import type { TermStatus } from "@/lib/terminalStatus";
import { activeChatIdFor, canSideChat } from "@/stores/chatTree";
import { snoozePresets } from "@/lib/snoozePresets";
import { newSideChat } from "@/lib/sideChat";
import { openMiniChat } from "@/lib/miniChat";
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
const chats = useClaudeChatsStore();
// App.vue provides these (Spotlight is its child).
const openRightPanelSubagent = inject<(chatId: number, wsId: number) => void>("openRightPanelSubagent", () => {});
const openRightPanelSurface = inject<(surface: string, wsId: number) => void>("openRightPanelSurface", () => {});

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

// Filter chips (⇥ cycles). A leading > @ # / in the query overrides the chip
// (parseScope): > commands, @ threads, # tags, / files.
type Filter = "all" | "threads" | "files" | "history" | "commands";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "threads", label: "Threads" },
  { key: "files", label: "Files" },
  { key: "history", label: "History" },
  { key: "commands", label: "Commands" },
];
const filter = ref<Filter>("all");
function cycleFilter(dir: 1 | -1) {
  if (projectOnly.value) return;
  const i = FILTERS.findIndex((f) => f.key === filter.value);
  pickFilter(FILTERS[(i + dir + FILTERS.length) % FILTERS.length].key);
}
// A chip wins over a typed prefix: drop the prefix so the two never disagree.
function pickFilter(f: Filter) {
  if (parsed.value.scope) query.value = parsed.value.term;
  filter.value = f;
}

const parsed = computed(() => (projectOnly.value ? { scope: null, term: query.value.trim() } : parseScope(query.value)));
const term = computed(() => parsed.value.term);
const hasQuery = computed(() => term.value.length > 0);
type View = Filter | "tags";
const view = computed<View>(() => {
  const s = parsed.value.scope;
  return s === "tags" ? "tags" : s ?? filter.value;
});

watch([term, promptAgent, view], ([t, , v]) => {
  clearTimeout(searchTimer);
  const cwd = wsStore.active?.path;
  const wantFiles = v === "all" || v === "files";
  const wantHistory = v === "all" || v === "history";
  if (t.length < 2 || projectOnly.value || (!wantFiles && !wantHistory)) {
    hits.value = [];
    chatHits.value = [];
    promptHits.value = [];
    return;
  }
  const seq = ++searchSeq;
  searchTimer = window.setTimeout(async () => {
    const [found, chats, prompts] = await Promise.all([
      wantFiles && cwd ? invoke<SearchHit[]>("search_files", { cwd, query: t, limit: 24 }).catch(() => []) : [],
      wantHistory ? invoke<ChatHit[]>("search_chats", { query: t, limit: 8 }).catch(() => []) : [],
      wantHistory ? invoke<PromptHit[]>("search_prompts", { query: t, agent: promptAgent.value, limit: 20 }).catch(() => []) : [],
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

interface SpotlightItem {
  id: string;
  title: string;
  desc?: string;
  icon: Component;
  iconUrl?: string;
  color: string;
  shortcut?: string;
  badge?: string;
  /** Match score for the current query (higher = better); ranks items and sections. */
  score?: number;
  /** Title rendered with highlighted matches instead of `title`. */
  segments?: { text: string; match: boolean }[];
  action: () => void;
  /** Footer label for ↵ (default "open"). */
  enterLabel?: string;
  /** ⌘↵, with its footer label. */
  alt?: () => void;
  altLabel?: string;
  /** Nested row (a worktree under its repo). */
  indent?: boolean;
}

const MUTED = "#8b8b8b";

/** null = no match. Empty query matches everything with score 0. */
function score(...fields: (string | undefined)[]): number | null {
  return hasQuery.value ? bestScore(term.value, fields) : 0;
}
function ranked(items: SpotlightItem[]): SpotlightItem[] {
  return hasQuery.value ? [...items].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)) : items;
}

// The thread on screen (its actions show under Commands).
const activeChat = computed(() => {
  if (ui.welcomeVisible) return null;
  const id = activeChatIdFor(termTabs.tabsByWs, termTabs.activeByWs, wsStore.active?.id);
  return id == null ? null : chats.sessions.find((s) => s.id === id) ?? null;
});

// ── threads ──────────────────────────────────────────────────────────────────
const STATUS_COLOR: Partial<Record<TermStatus, string>> = {
  running: "#a78bfa", permission: "#fbbf24", waiting: "#fbbf24", error: "#f87171", review: "#60a5fa", done: "#60a5fa",
};
const repoName = (wsId: number) => {
  const w = wsStore.workspaces.find((x) => x.id === wsId);
  const repo = w?.parent_id ? wsStore.workspaces.find((x) => x.id === w.parent_id) : w;
  return repo?.name ?? "";
};
const needsYou = (s: ClaudeSession) => s.status === "permission" || s.status === "waiting" || (!!s.needsYou && s.status !== "running");

function openThread(s: ClaudeSession) {
  close();
  void router.push(`/ws/${s.workspaceId}?chat=${s.id}`);
}

const threadItems = computed<SpotlightItem[]>(() => {
  const out: SpotlightItem[] = [];
  for (const s of chats.sessions) {
    if (s.parentChatId || s.kind === "side") continue;
    if (s.archivedAt && !hasQuery.value) continue;
    const project = repoName(s.workspaceId);
    const sc = score(s.title, s.recap, project, s.branch);
    if (sc == null) continue;
    out.push({
      id: `thread-${s.id}`,
      title: s.title || `Chat ${s.id}`,
      desc: [project, s.recap || (s.lastActivityAt ? relTime(s.lastActivityAt) : "")].filter(Boolean).join(" · "),
      icon: PhChatCircle as Component,
      color: STATUS_COLOR[s.status ?? "idle"] ?? MUTED,
      badge: s.archivedAt ? "archived" : needsYou(s) ? "needs you" : s.id === activeChat.value?.id ? "current" : undefined,
      score: (sc ?? 0) * (s.archivedAt ? 0.6 : 1) + 2, // a thread edges out a same-named project
      action: () => openThread(s),
    });
  }
  return out;
});
const byActivity = (a: SpotlightItem, b: SpotlightItem) => activityOf(b) - activityOf(a);
function activityOf(i: SpotlightItem) {
  return chats.sessions.find((s) => `thread-${s.id}` === i.id)?.lastActivityAt ?? 0;
}
const needsYouItems = computed(() => threadItems.value.filter((i) => i.badge === "needs you").sort(byActivity));
const recentItems = computed(() =>
  threadItems.value.filter((i) => i.badge !== "needs you" && i.badge !== "current").sort(byActivity),
);

// ── tags ─────────────────────────────────────────────────────────────────────
const tagItems = computed<SpotlightItem[]>(() =>
  allTags(wsStore.workspaces).flatMap((t) => {
    const sc = score(t, `#${t}`);
    if (sc == null) return [];
    const n = wsStore.workspaces.filter((w) => !w.parent_id && w.tags?.includes(t)).length;
    const on = !!sidebarFilter.value && "tag" in sidebarFilter.value && sidebarFilter.value.tag === t;
    return [{
      id: `tag-${t}`,
      title: `#${t}`,
      desc: `Filter the sidebar · ${n} project${n === 1 ? "" : "s"}`,
      icon: PhHash as Component,
      color: tagColor(t),
      badge: on ? "filtering" : undefined,
      score: sc,
      enterLabel: on ? "show all" : "filter",
      action: () => { close(); sidebarFilter.value = on ? null : { tag: t }; },
    }];
  }),
);

// Projects, most useful first: the active one, then by last opened. The active
// project heads the list so ⌘⇧O → ↵ starts a thread where you already are.
const projectItems = computed<SpotlightItem[]>(() => {
  const activeId = wsStore.active?.id;
  const pickFn = onPick.value;
  const open = (w: Workspace) => {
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
  };
  const item = (w: Workspace, wt: boolean, sc: number): SpotlightItem => ({
    id: `ws-${w.id}`,
    title: wt ? w.worktree_branch || w.name : w.name,
    indent: wt,
    desc: w.path,
    icon: (wt ? PhGitBranch : PhFolderOpen) as Component,
    iconUrl: wt ? undefined : wsStore.icons[w.id] || undefined,
    color: wt ? MUTED : "#a78bfa",
    badge: w.id === (pickCurrent.value ?? activeId) ? "current" : undefined,
    score: sc,
    action: () => open(w),
    // ⌘↵ also narrows the Sidebar to the repo (its filter menu lists only tags).
    ...(pickFn ? {} : {
      altLabel: "open + filter sidebar",
      alt: () => { sidebarFilter.value = { repo: w.parent_id ?? w.id }; open(w); },
    }),
  });
  const repos = [...wsStore.topLevel].sort((a, b) => {
    if (a.id === activeId) return -1;
    if (b.id === activeId) return 1;
    return (b.last_opened ?? 0) - (a.last_opened ?? 0);
  });
  // Worktrees only in the project-only picker (⌘⇧O / welcome title), nested
  // under their repo; a matching worktree keeps its repo row visible.
  if (!projectOnly.value) {
    return repos.flatMap((w) => {
      const sc = score(w.name, ...(w.tags ?? []).map((t) => `#${t}`), w.path);
      return sc == null ? [] : [item(w, false, sc)];
    });
  }
  return repos.flatMap((r) => {
    const wts = (wsStore.worktreesByParent[r.id] || []).filter((w) => score(w.worktree_branch ?? undefined, w.name, r.name) != null);
    const sc = score(r.name, r.path);
    return sc != null || wts.length ? [item(r, false, sc ?? 0), ...wts.map((w) => item(w, true, 0))] : [];
  });
});

const agentItems = computed<SpotlightItem[]>(() =>
  providers.active
    .filter((a) => providers.commandLine(a))
    .flatMap((a) => {
      const sc = score(`Run ${a.name}`, providers.commandLine(a));
      return sc == null ? [] : [{
        id: `agent-${a.id}`,
        title: `Run ${a.name}`,
        desc: providers.commandLine(a),
        icon: ICON_MAP[a.icon] ?? PhRobot,
        color: a.color,
        shortcut: a.terminalShortcut || undefined,
        // A raw agent in a terminal is a side road now: never above a project/thread.
        score: sc * 0.8,
        action: () => { emit("launch", providers.commandLine(a)); close(); },
      }];
    }),
);

const scriptItems = computed<SpotlightItem[]>(() =>
  scriptsStore.scriptsFor(wsStore.active?.path)
    .filter((s) => scriptsStore.commandLine(s))
    .flatMap((s) => {
      const sc = score(`Run ${s.name}`, scriptsStore.commandLine(s));
      return sc == null ? [] : [{
        id: `script-${s.id}`,
        title: `Run ${s.name}`,
        desc: scriptsStore.commandLine(s),
        icon: PhPlayCircle as Component,
        color: s.color || "#34d399",
        score: sc,
        action: () => { emit("launch", scriptsStore.commandLine(s)); close(); },
      }];
    }),
);

// Run an app shortcut as if pressed, once the palette is gone — so the palette
// reuses each command's real handler (App, Sidebar, Terminal) and the user's rebinds.
function fireShortcut(id: string) {
  const sc = keys.shortcut(id);
  close();
  if (!sc) return;
  const key = sc.replace(/[⌘⌥⌃⇧]/g, "").trim();
  const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key;
  window.setTimeout(() => document.dispatchEvent(new KeyboardEvent("keydown", {
    key: key.length === 1 ? key.toLowerCase() : key, code,
    metaKey: sc.includes("⌘"), altKey: sc.includes("⌥"), ctrlKey: sc.includes("⌃"), shiftKey: sc.includes("⇧"),
    bubbles: true, cancelable: true,
  })), 0);
}

async function threadCall(cmd: string, args: Record<string, unknown>, done?: string) {
  close();
  try {
    await invoke(cmd, args);
    if (done) notifStore.push({ type: "done", title: done, source: "system" });
  } catch (e) {
    notifStore.push({ type: "error", title: `${cmd} failed`, body: String(e), source: "system" });
  }
}

// Settings sections, searchable by what's in them ("font" → Appearance).
const SETTINGS: { id: string; label: string; icon: Component; words: string }[] = [
  { id: "general", label: "General", icon: PhSlidersHorizontal, words: "preferences experiments sleep recap worktree cleanup text generation commit model" },
  { id: "workspaces", label: "Workspaces", icon: PhFolderOpen, words: "projects secrets saved" },
  { id: "providers", label: "Providers", icon: PhRobot, words: "agents claude codex models api" },
  { id: "subagent-profiles", label: "Sub-agent profiles", icon: PhRobot, words: "spawn" },
  { id: "scheduled", label: "Scheduled tasks", icon: PhClock, words: "schedule cron recurring" },
  { id: "scripts", label: "Scripts", icon: PhPlayCircle, words: "run" },
  { id: "skills", label: "Skills", icon: PhSparkle, words: "agent docs" },
  { id: "mcp", label: "MCP Servers", icon: PhPlugsConnected, words: "tools" },
  { id: "remote", label: "Remote access", icon: PhDeviceMobile, words: "phone pair tailscale" },
  { id: "appearance", label: "Appearance", icon: PhPalette, words: "theme font background wallpaper scale zoom mascot color dark light" },
  { id: "notifications", label: "Notifications", icon: PhBell, words: "sound toast alert" },
  { id: "integrations", label: "Integrations", icon: PhPlugsConnected, words: "editor github" },
  { id: "keybindings", label: "Keyboard shortcuts", icon: PhKeyboard, words: "keybindings hotkey keys" },
  { id: "plugins", label: "Plugins", icon: PhPuzzlePiece, words: "" },
  { id: "extensions", label: "Extensions", icon: PhPuzzlePiece, words: "" },
  { id: "about", label: "About", icon: PhInfo, words: "version update" },
];

// Commands carry their live binding from the keybindings store, so what the
// palette prints is always what actually fires (incl. user rebinds).
// `rare` = only once searched for; `words` = extra search terms.
interface CommandDef { id: string; title: string; icon: Component; color: string; keyId?: string; words?: string; rare?: boolean; action: () => void }
const commandItems = computed<SpotlightItem[]>(() => {
  const s = activeChat.value;
  const thread: CommandDef[] = s ? [
    { id: "t-archive", title: "Archive Thread", icon: PhArchive, color: MUTED, keyId: "archiveThread", words: "done close", action: () => fireShortcut("archiveThread") },
    ...snoozePresets(Date.now()).map((p, i): CommandDef => ({
      id: `t-snooze-${i}`, title: `Snooze Thread · ${p.label}`, icon: PhMoon, color: "#a78bfa", words: "later remind", rare: true,
      action: () => { close(); chats.snooze(s.id, p.until); },
    })),
    { id: "t-interrupt", title: "Interrupt Thread", icon: PhStop, color: "#f87171", words: "stop cancel esc", action: () => void threadCall("chat_interrupt", { chatId: s.id }) },
    { id: "t-restart", title: "Restart Thread Process", icon: PhArrowCounterClockwise, color: "#fbbf24", words: "reload", action: () => void threadCall("chat_restart", { chatId: s.id }) },
    ...(s.claudeSessionId && canSideChat(s) ? [{
      id: "t-side", title: "Side Chat", icon: PhChatsCircle, color: "#f472b6", words: "question fork ask",
      action: () => { close(); void newSideChat(s.id).then(() => openRightPanelSurface("side-chat", s.workspaceId)).catch((e) => notifStore.push({ type: "error", title: "Could not start a side chat", body: String(e), source: "system" })); },
    } satisfies CommandDef] : []),
    { id: "t-review", title: "Review Changes", icon: PhEye, color: "#34d399", words: "diff code review agent", action: () => {
      close();
      void invoke<{ chat_id: number }>("review_changes", { workspaceId: s.workspaceId, parentChatId: s.id, base: "" })
        .then((r) => openRightPanelSubagent(r.chat_id, s.workspaceId))
        .catch((e) => notifStore.push({ type: "error", title: "Could not start a review", body: String(e), source: "system" }));
    } },
    { id: "t-unread", title: "Mark Thread Unread", icon: PhEnvelopeSimple, color: "#60a5fa", action: () => void threadCall("seen_mark_unread", { key: `chat:${s.id}` }) },
    { id: "t-window", title: "Open Thread in Window", icon: PhAppWindow, color: MUTED, keyId: "popOut", words: "pop out", action: () => fireShortcut("popOut") },
  ] : [];
  const app: CommandDef[] = [
    { id: "cmd-new-thread", title: "New Thread", icon: PhSparkle, color: "#f472b6", action: () => { ui.openWelcome(); close(); } },
    { id: "cmd-next-inbox", title: "Next Thread That Needs You", icon: PhBell, color: "#fbbf24", keyId: "nextInbox", words: "inbox", action: () => fireShortcut("nextInbox") },
    { id: "cmd-unread", title: "Jump to First Unread", icon: PhEnvelopeSimple, color: "#60a5fa", keyId: "unread", action: () => fireShortcut("unread") },
    { id: "cmd-back", title: "Back to Previous Thread", icon: PhArrowLeft, color: MUTED, keyId: "historyBack", words: "history", action: () => fireShortcut("historyBack") },
    { id: "cmd-forward", title: "Forward to Next Thread", icon: PhArrowRight, color: MUTED, keyId: "historyForward", words: "history", action: () => fireShortcut("historyForward") },
    { id: "cmd-reopen", title: "Reopen Closed Tab / Thread", icon: PhArrowUUpLeft, color: MUTED, keyId: "reopenClosed", words: "undo", action: () => fireShortcut("reopenClosed") },
    { id: "cmd-mini", title: "Mini Chat", icon: PhChatTeardropDots, color: "#f472b6", words: "quick floating", action: () => { close(); void openMiniChat(); } },
    { id: "cmd-newterm", title: "New Terminal Tab", icon: PhTerminal, color: "#34d399", keyId: "newTab", action: () => { emit("newTerminal"); close(); } },
    { id: "cmd-split", title: "Split Terminal", icon: PhColumns, color: "#34d399", keyId: "splitH", action: () => { emit("splitTerminal"); close(); } },
    { id: "cmd-bottom", title: "Toggle Terminal Panel", icon: PhTerminalWindow, color: "#34d399", keyId: "bottomPanel", words: "shell right panel", action: () => fireShortcut("bottomPanel") },
    { id: "cmd-browser", title: "New Browser Tab", icon: PhGlobe, color: "#60a5fa", action: () => { emit("openBrowser"); close(); } },
    { id: "cmd-sidebar", title: "Toggle Sidebar", icon: PhSidebarSimple, color: MUTED, keyId: "sidebar", action: () => fireShortcut("sidebar") },
    { id: "cmd-rpanel", title: "Toggle Right Panel", icon: PhSidebarSimple, color: MUTED, keyId: "rightPanel", words: "highlights diff git files", action: () => fireShortcut("rightPanel") },
    { id: "cmd-composer", title: "Focus Composer", icon: PhCursorText, color: MUTED, keyId: "focusComposer", words: "input type", action: () => fireShortcut("focusComposer") },
    { id: "cmd-model", title: "Pick Model / Effort", icon: PhCube, color: "#a78bfa", keyId: "pickModel", words: "opus sonnet haiku", action: () => fireShortcut("pickModel") },
    { id: "cmd-dashboard", title: "Dashboard", icon: PhSquaresFour, color: "#60a5fa", words: "usage overview", action: () => { close(); void router.push("/dashboard"); } },
    { id: "cmd-new-project", title: "New Project…", icon: PhPlus, color: "#a78bfa", keyId: "newProject", words: "add folder open", action: newProject },
    { id: "cmd-editor", title: "Open Project in Editor", icon: PhCode, color: MUTED, keyId: "openInEditor", words: "vscode cursor zed", action: () => fireShortcut("openInEditor") },
    { id: "cmd-project-config", title: "Project Settings…", icon: PhSlidersHorizontal, color: MUTED, words: "config tags icon", action: () => { emit("openProjectConfig"); close(); } },
    ...(sidebarFilter.value ? [{ id: "cmd-unfilter", title: "Clear Sidebar Filter", icon: PhFunnel, color: MUTED, words: "show all projects", action: () => { close(); sidebarFilter.value = null; } } satisfies CommandDef] : []),
    { id: "cmd-darklight", title: "Toggle Dark/Light Mode", icon: PhMoonStars, color: "#a78bfa", words: "theme", action: () => { ui.toggleDarkLight(); close(); } },
    { id: "cmd-settings", title: "Settings", icon: PhGear, color: MUTED, keyId: "settings", words: "preferences", action: () => openSettingsAt("general") },
    ...SETTINGS.filter((x) => x.id !== "general").map((x): CommandDef => ({
      id: `set-${x.id}`, title: `Settings › ${x.label}`, icon: x.icon, color: MUTED, words: x.words, rare: true,
      keyId: x.id === "keybindings" ? "cheatsheet" : undefined, action: () => openSettingsAt(x.id),
    })),
    { id: "cmd-update-skills", title: "Update Agent Skills (Claude/Codex/Copilot)", icon: PhSparkle, color: "#f472b6", rare: true, action: updateSkills },
    { id: "cmd-repaint", title: "Repaint Terminals (un-scramble)", icon: PhArrowsClockwise, color: "#fbbf24", keyId: "repaint", rare: true, words: "redraw garbled", action: () => { emit("repaint"); close(); } },
  ];
  return [...thread, ...app].flatMap((c) => {
    if (c.rare && !hasQuery.value) return [];
    const sc = score(c.title, c.words);
    return sc == null ? [] : [{
      id: c.id, title: c.title, icon: c.icon, color: c.color, action: c.action, score: sc,
      badge: c.id.startsWith("t-") ? "thread" : undefined,
      shortcut: c.keyId ? keys.shortcut(c.keyId) || undefined : undefined,
    }];
  });
});

const fileItems = computed<SpotlightItem[]>(() =>
  hits.value.map((h, i) => ({
    id: `hit-${i}`,
    title: h.line ? `${h.path}:${h.line}` : h.path,
    desc: h.text || undefined,
    icon: (h.line ? PhMagnifyingGlass : PhFileText) as Component,
    color: "#60a5fa",
    score: 30,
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
    score: 40,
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
    score: 35,
    // An expired session (transcript pruned) can't resume: ↵ copies instead.
    enterLabel: h.resumable ? "resume" : "copy prompt",
    action: () => { close(); void (h.resumable ? resumePrompt(h) : copyPrompt(h.text)); },
    ...(h.resumable ? { altLabel: "copy prompt", alt: () => { close(); void copyPrompt(h.text); } } : {}),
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
    score: 200,
    action: () => { close(); void openPrInWorktree(ws, ref.number, ref.url); },
  }];
});

interface Section { key: string; label: string; items: SpotlightItem[] }
// With a query, sections are ordered by their best item (best match on top);
// without one, by the fixed order given.
function arrange(list: Section[]): Section[] {
  const kept = list.map((s) => ({ ...s, items: ranked(s.items) })).filter((s) => s.items.length);
  if (!hasQuery.value) return kept;
  return kept.sort((a, b) => (b.items[0].score ?? 0) - (a.items[0].score ?? 0));
}

// Empty query = what you'd go to next: threads that need you, recent threads,
// projects, then commands. Typing ranks everything by match.
const sections = computed<Section[]>(() => {
  if (projectOnly.value) return [{ key: "projects", label: "Projects", items: projectItems.value }].filter((s) => s.items.length);
  const v = view.value;
  if (v === "tags") return arrange([{ key: "tags", label: "Tags", items: tagItems.value }]);
  if (v === "files") return arrange([{ key: "files", label: "Files", items: fileItems.value }]);
  if (v === "history") {
    return arrange([
      { key: "chats", label: "In chats", items: chatItems.value },
      { key: "prompts", label: "Prompts", items: promptItems.value },
    ]);
  }
  if (v === "threads") {
    return hasQuery.value
      ? arrange([{ key: "threads", label: "Threads", items: threadItems.value }])
      : arrange([
          { key: "needs", label: "Needs you", items: needsYouItems.value },
          { key: "recent", label: "Recent", items: recentItems.value.slice(0, 15) },
        ]);
  }
  if (v === "commands") {
    return arrange([
      { key: "commands", label: "Commands", items: commandItems.value },
      { key: "agents", label: "Agents", items: hasQuery.value ? agentItems.value : [] },
      { key: "scripts", label: "Scripts", items: scriptItems.value },
    ]);
  }
  if (!hasQuery.value) {
    return arrange([
      { key: "needs", label: "Needs you", items: needsYouItems.value.slice(0, 5) },
      { key: "recent", label: "Recent threads", items: recentItems.value.slice(0, 5) },
      { key: "projects", label: "Projects", items: projectItems.value.slice(0, 5) },
      { key: "commands", label: "Commands", items: commandItems.value },
    ]);
  }
  return arrange([
    { key: "pr", label: "Pull request", items: prItems.value },
    { key: "threads", label: "Threads", items: ranked(threadItems.value).slice(0, 8) },
    { key: "projects", label: "Projects", items: projectItems.value },
    { key: "tags", label: "Tags", items: tagItems.value },
    { key: "commands", label: "Commands", items: commandItems.value },
    { key: "scripts", label: "Scripts", items: scriptItems.value },
    { key: "agents", label: "Agents", items: agentItems.value },
    { key: "chats", label: "In chats", items: chatItems.value },
    { key: "prompts", label: "Prompts", items: promptItems.value.slice(0, 6) },
    { key: "files", label: "In files", items: fileItems.value },
  ]);
});

const flatItems = computed(() => sections.value.flatMap((s) => s.items));

function selectFirst() {
  selectedId.value = flatItems.value[0]?.id ?? "";
}

watch([query, sections], () => {
  // Typing re-ranks: the best match should be what ↵ hits.
  if (hasQuery.value || !flatItems.value.some((i) => i.id === selectedId.value)) selectFirst();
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
