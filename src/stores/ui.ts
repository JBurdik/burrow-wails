import { ref, computed, watch } from "vue";
import { defineStore } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import {
  THEMES,
  THEME_FAMILIES,
  DEFAULT_THEME_KEY,
  DEFAULT_FAMILY_KEY,
  findTheme,
  findFamily,
  familyOf,
  variantFor,
} from "@/themes";
import { canOpenWindows, isSecondaryWindow, openWindow } from "@/lib/windows";
import { configReady, getConfig, setConfig, migrateFromLocalStorage, onConfigChanged } from "@/lib/config";
import { compact, isWeb } from "@/lib/viewport";
import { useWorkspaceStore } from "@/stores/workspace";
import { router, tabsOrWelcome, workspaceRoute } from "@/router";
import { useTerminalTabsStore } from "@/stores/terminalTabs";
import type { Workspace } from "@/stores/workspace";

/** Spotlight options. `onPick` = projects (+ worktrees) only, and the pick is
 *  handed back instead of opening the workspace; `current` marks that row. */
export interface SpotlightOpts { projectOnly?: boolean; onPick?: (w: Workspace) => void; current?: number }

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  if (h.length !== 6) return hex;
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

const PREFS_KEY = "agentic-ide.prefs"; // legacy localStorage key, migrated once into config.json
const CONFIG_KEY = "uiPrefs";

// Font family presets. `value` is the CSS font-family stack applied.
export interface FontPreset {
  label: string;
  value: string;
}

export const UI_FONTS: FontPreset[] = [
  { label: "System Default", value: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  { label: "Inter", value: 'Inter, -apple-system, sans-serif' },
  { label: "Roboto", value: 'Roboto, -apple-system, sans-serif' },
  { label: "Helvetica Neue", value: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { label: "Georgia (serif)", value: 'Georgia, "Times New Roman", serif' },
];

export const TERMINAL_FONTS: FontPreset[] = [
  { label: "JetBrains Mono", value: '"JetBrains Mono", monospace' },
  { label: "Fira Code", value: '"Fira Code", monospace' },
  { label: "Cascadia Code", value: '"Cascadia Code", monospace' },
  { label: "SF Mono", value: '"SF Mono", ui-monospace, monospace' },
  { label: "Menlo", value: 'Menlo, Monaco, monospace' },
  { label: "Courier New", value: '"Courier New", monospace' },
];

interface Prefs {
  uiFont: string;
  uiFontSize: number;
  uiScale: number;
  terminalFont: string;
  terminalFontSize: number;
  swapPanels: boolean;
  rightPanelVisible: boolean;
  theme: string;
  themeMode: "system" | "light" | "dark"; // which half of the theme pair is live
  // Theme FAMILY keys (see themes.ts). The live variant is the one this family
  // provides for the resolved scheme, so "Toggle Dark/Light Mode" and "system"
  // stay inside the user's chosen designs.
  preferredDarkTheme: string;
  preferredLightTheme: string;
  soundEnabled: boolean;
  soundDoneEnabled: boolean;
  soundWaitingEnabled: boolean;
  soundDoneId: string; // builtin id or "custom"
  soundDoneCustomPath: string;
  soundWaitingId: string;
  soundWaitingCustomPath: string;
  soundVolume: number; // 0-100
  maxAgents: number; // soft per-workspace sub-agent cap for the /burrow skill
  mcpMaxDepth: number; // recursion depth cap for Burrow MCP spawning tools
  debugOverlay: boolean; // show the per-terminal diagnostic overlay (XTerm.vue)
  debugIds: boolean; // show chat / tab ids in the Sidebar hover card, for bug reports
  floatCorner: string; // which screen corner floating windows snap+stack to
  worktreesDir: string; // parent dir for git worktrees: <dir>/<repo>/<branch>
  defaultProjectDir: string; // starting folder for "Add project" dir pickers
  mode: "terminal" | "claude" | "dashboard"; // active main-pane mode
  bgImagePath: string; // absolute path to user wallpaper (empty = none)
  bgOpacity: number; // 0–1 opacity of panels/terminal over the wallpaper
  // Per-element backdrop-blur radius in px (0 = off). Separate so each surface
  // tunes its own frosted-glass strength over the wallpaper.
  blurPanels: number; // sidebar, activity bar, right panel, title bar
  blurContent: number; // Dashboard cards
  blurTerminal: number; // terminal panes
  blurOverlay: number; // spotlight, settings, modal composers
  blurDropdown: number; // titlebar popup menus (notifications, stats, branch)
  // ── Integrations: ntfy.sh push notifications ──
  ntfyEnabled: boolean; // master toggle for the ntfy integration
  ntfyServer: string; // base server URL (default https://ntfy.sh)
  ntfyTopic: string; // topic to publish to
  ntfyToken: string; // optional access token (Bearer) for protected topics
  ntfyEvents: NtfyEvent[]; // which agent transitions push a notification
  ntfyOnlyWhenAway: boolean; // only push when the app window is unfocused
  // ── Plugins: Terminal Pets ──
  petsEnabled: boolean; // master toggle for the free-roam pixel critters overlay
  petsSpeech: boolean; // pets squeak status quips in speech bubbles
  petsLeveling: boolean; // pets grow + earn hats the more turns their agent finishes
  workingMascot: string; // id from src/lib/mascots.ts — the critter running on a chat's working line
  // ── Floating mission-control chat ──
  floatChatEnabled: boolean; // master toggle for the bottom-right control chat button
  floatChatOpen: boolean; // expanded (true) vs collapsed to a button (false)
  // Left sidebar hidden via ⌘B / the titlebar toggle. Stored inverted on purpose:
  // the old `sidebarVisible` key was saved as false everywhere while a v-show bug
  // kept the sidebar on screen, so honouring it would hide everyone's sidebar.
  sidebarHidden: boolean;
  sidebarWidth: number; // left sidebar panel width in px
  rightPanelWidth: number; // right panel width in px
  toastPosition: ToastPosition; // screen anchor for toast notifications
  defaultChatAgent: string; // default agent for new chat sessions (chatAgents store id)
  chatAutoSleepMinutes: number; // stop an idle chat's process after N minutes, 0 = off (read by Go, src-wails/chatsleep.go)
  chatRecaps: boolean; // one-line recap under each chat title (read by Go, src-wails/chatrecap.go)
  worktreeFromOrigin: boolean; // fetch origin/<base> and branch new worktrees from it (read by Go, src-wails/worktreebase.go)
  worktreeCleanupMerged: boolean; // remove worktrees whose branch merged (read by Go, src-wails/worktreecleanup.go)
  worktreeCleanupInactive: boolean; // remove idle worktrees with no chats/tabs (same)
  worktreeCleanupInactiveDays: number; // idle threshold for the rule above, 0 = off
  holdToQuit: boolean; // ⌘Q must be held ~1 s to quit (read by Go, src-wails/quithold.go)
  hibernation: boolean; // experiment: a finished thread waiting only on its sub-agents leaves the Inbox until they finish (read by Go, src-wails/chathibernate.go)
  selectionBar: boolean; // experiment: a Copy / Quote / Explain bar over words selected in a reply
  draftBlocks: boolean; // experiment: render ```draft (Slack / email) blocks as the message will go out, with Copy
  keyHints: boolean; // experiment: holding ⌘ shows each button's shortcut beside it
  archiveFlight: boolean; // experiment: archiving / snoozing the open thread animates it into its Sidebar heading
  cardReviewer: boolean; // experiment: a no-tools model judges acceptEdits chats' permission cards first (read by Go, src-wails/cardreview.go)
  cardReviewerModel: string; // "kind::provider::model::effort"; "" = Opus (Go's default)
  activityLog: boolean; // note clicks/routes/shortcuts/sends into <app-data>/activity (src/lib/activityLog.ts); never typed text
  floatPopouts: boolean; // popped-out terminal/chat windows open floating (no zoom button, tiling WMs float them)
  sidebarInbox: boolean; // a global Inbox (needs you + unread) above the per-project groups
  trayHotkey: string; // global shortcut for the tray panel, "⌥Space" style (src-wails/trayhotkey.go); "" = off
  coreAtLogin: boolean; // the external core stays up for good (read by Go, src-wails/coreidle.go; plan 009)
  subagentAutoDeliver: boolean; // send a finished/blocked sub-agent's result into its parent chat (read by Go, src-wails/chatsubagentnotice.go)
  spawnMode: "terminal" | "chat"; // how `burrow spawn` sub-agents open: a terminal tab or an ACP chat
  channelMarker: "art" | "label" | "off"; // dev/beta builds: sidebar artwork + titlebar badge, badge only, or nothing
  // Background text generation (commit messages, PR content, branch names,
  // chat titles) — "kind::provider::model::effort", effort optional.
  textGenerationModel: string;
  textGenerationPolicy: TextGenerationPolicy; // house style folded into every generation prompt
  textGenerationRules: string; // free-text house rule folded into commit + PR prompts
}

// t3code's TextGenerationPolicyKind, minus "custom" — that one needs per-op
// instruction text, and nothing asks for it yet.
export type TextGenerationPolicy = "default" | "conventional_commits" | "repo_conventions";
export const TEXT_GENERATION_POLICIES: { id: TextGenerationPolicy; label: string; description: string }[] = [
  { id: "default", label: "Default", description: "Plain imperative subjects, no house style imposed." },
  { id: "conventional_commits", label: "Conventional Commits", description: "feat/fix/chore prefixes, scope only when the diff makes it obvious." },
  { id: "repo_conventions", label: "Match this repository", description: "Shows the model your last 20 commit subjects and asks it to follow them." },
];

// Screen anchor for the toast stack (ToastStack.vue).
export type ToastPosition =
  | "top-left" | "top-center" | "top-right"
  | "bottom-left" | "bottom-center" | "bottom-right" | "sidebar";
export const TOAST_POSITIONS: { id: ToastPosition; label: string }[] = [
  { id: "sidebar", label: "Sidebar (bottom)" },
  { id: "top-left", label: "Top left" },
  { id: "top-center", label: "Top center" },
  { id: "top-right", label: "Top right" },
  { id: "bottom-left", label: "Bottom left" },
  { id: "bottom-center", label: "Bottom center" },
  { id: "bottom-right", label: "Bottom right" },
];

// Agent transitions that can trigger an ntfy push.
export type NtfyEvent = "done" | "waiting" | "permission" | "error";
export const NTFY_EVENTS: { id: NtfyEvent; label: string }[] = [
  { id: "done", label: "Task complete" },
  { id: "waiting", label: "Waiting for input" },
  { id: "permission", label: "Permission needed" },
  { id: "error", label: "Turn failed (error)" },
];

// The px sizes in the stylesheets are authored at this baseline. `zoom` scales
// the whole UI relative to it, so the default uiFontSize being above the
// baseline makes the default UI render slightly larger.
const BASE_FONT_SIZE = 13;
const PHONE_FONT_SIZE = 14;

// Haiku is the cheap default t3code picks too (their
// DEFAULT_GIT_TEXT_GENERATION_MODEL_BY_PROVIDER). Three-part = the CLI's own
// effort default; textgen.go retries a failed Haiku 5.5 call on Haiku 4.5.
export const DEFAULT_TEXT_GENERATION_MODEL = "claude::claude::claude-haiku-5-5";
const PREVIOUS_TEXT_GENERATION_MODEL = "claude::claude::claude-haiku-4-5-20251001";

const DEFAULT_PREFS: Prefs = {
  uiFont: UI_FONTS[0].value,
  uiFontSize: 16,
  uiScale: 1,
  terminalFont: TERMINAL_FONTS[0].value,
  terminalFontSize: 13,
  swapPanels: false,
  rightPanelVisible: true,
  theme: DEFAULT_THEME_KEY,
  themeMode: "dark",
  preferredDarkTheme: DEFAULT_FAMILY_KEY,
  preferredLightTheme: DEFAULT_FAMILY_KEY,
  soundEnabled: true,
  soundDoneEnabled: true,
  soundWaitingEnabled: true,
  soundDoneId: "soft-1",
  soundDoneCustomPath: "",
  soundWaitingId: "need-you-1",
  soundWaitingCustomPath: "",
  soundVolume: 70,
  maxAgents: 3,
  mcpMaxDepth: 3,
  debugOverlay: false,
  debugIds: false,
  floatCorner: "top-right",
  worktreesDir: "~/burrow-worktrees",
  defaultProjectDir: "~/",
  mode: "terminal",
  bgImagePath: "",
  bgOpacity: 0.82,
  blurPanels: 20,
  blurContent: 20,
  blurTerminal: 0,
  blurOverlay: 20,
  blurDropdown: 18,
  ntfyEnabled: false,
  ntfyServer: "https://ntfy.sh",
  ntfyTopic: "",
  ntfyToken: "",
  ntfyEvents: ["done", "permission", "error"],
  ntfyOnlyWhenAway: true,
  petsEnabled: false,
  petsSpeech: true,
  petsLeveling: true,
  workingMascot: "dachshund",
  floatChatEnabled: true,
  floatChatOpen: false,
  sidebarHidden: false,
  sidebarWidth: 240,
  rightPanelWidth: 300,
  toastPosition: "sidebar",
  defaultChatAgent: "claude",
  spawnMode: "terminal",
  channelMarker: "art",
  chatAutoSleepMinutes: 60,
  chatRecaps: true,
  worktreeFromOrigin: true,
  subagentAutoDeliver: true,
  coreAtLogin: false,
  floatPopouts: false,
  hibernation: false,
  selectionBar: false,
  draftBlocks: false,
  keyHints: false,
  archiveFlight: false,
  cardReviewer: false,
  cardReviewerModel: "",
  activityLog: false,
  sidebarInbox: true,
  holdToQuit: true,
  trayHotkey: "⌥Space",
  worktreeCleanupMerged: false,
  worktreeCleanupInactive: false,
  worktreeCleanupInactiveDays: 14,
  textGenerationModel: DEFAULT_TEXT_GENERATION_MODEL,
  textGenerationPolicy: "default",
  textGenerationRules: "",
};

function normalize(parsed: unknown): Prefs {
  if (parsed && typeof parsed === "object") {
    const stored = { ...DEFAULT_PREFS, ...(parsed as Partial<Prefs>) };
    // The pref was `commitMessageModel` while commit messages were the only
    // thing generated; it now covers every background writing job.
    const legacyModel = (parsed as { commitMessageModel?: string }).commitMessageModel;
    if (legacyModel && !(parsed as Partial<Prefs>).textGenerationModel) {
      stored.textGenerationModel = legacyModel;
    }
    // Until provider-aware text generation landed this held a bare Claude
    // model id. Keep existing preferences working and make them selectable.
    if (!stored.textGenerationModel.includes("::")) {
      stored.textGenerationModel = `claude::claude::${stored.textGenerationModel}`;
    } else if (stored.textGenerationModel.split("::").length === 2) {
      // Short-lived first provider-aware format: kind::model.
      const [kind, model] = stored.textGenerationModel.split("::");
      stored.textGenerationModel = `${kind}::${kind}::${model}`;
    }
    // Every save persists the model, so installs still on the old default carry
    // it explicitly. ponytail: indistinguishable from a deliberate Haiku 4.5
    // pick, which gets bumped too; add a migration marker if anyone wants 4.5 back.
    if (stored.textGenerationModel === PREVIOUS_TEXT_GENERATION_MODEL) {
      stored.textGenerationModel = DEFAULT_TEXT_GENERATION_MODEL;
    }
    // Migrate installs saved below the current default up to it.
    if (stored.uiFontSize < DEFAULT_PREFS.uiFontSize) stored.uiFontSize = DEFAULT_PREFS.uiFontSize;
    // Installs saved before themeMode existed: infer it from their theme
    // pick rather than defaulting to "system", so nobody's theme changes underneath them.
    if (!(parsed as Partial<Prefs>).themeMode) {
      stored.themeMode = findTheme(stored.theme).isDark ? "dark" : "light";
    }
    // The preferred-theme slots used to hold single variant keys ("tide-light");
    // they now hold family keys ("tide"). Map anything that isn't a known family
    // through familyOf, so an upgrade keeps the user's design on both sides.
    const toFamily = (k: string, fallback: string) =>
      THEME_FAMILIES.some((f) => f.key === k)
        ? k
        : (THEMES.some((t) => t.key === k) ? familyOf(k).key : fallback);
    stored.preferredDarkTheme = toFamily(stored.preferredDarkTheme, DEFAULT_FAMILY_KEY);
    stored.preferredLightTheme = toFamily(stored.preferredLightTheme, DEFAULT_FAMILY_KEY);
    return stored;
  }
  return { ...DEFAULT_PREFS };
}

// uiPrefs lives in the paired Mac's config.json, shared by every client. Layout
// is per-device: an iPad closing its right panel must not close the desktop's.
// A browser client keeps these keys in its own localStorage and writes the
// shared blob back with the values it found there.
const LAYOUT_KEYS = ["uiScale", "uiFontSize", "swapPanels", "rightPanelVisible", "sidebarHidden", "sidebarWidth", "rightPanelWidth"] as const;
const WEB_LAYOUT_KEY = "burrow.layout.web";

function webLayout(): Partial<Prefs> {
  if (!isWeb) return {};
  try { return JSON.parse(localStorage.getItem(WEB_LAYOUT_KEY) ?? "{}"); } catch { return {}; }
}

function splitWebLayout(prefs: Prefs): Prefs {
  if (!isWeb) return prefs;
  const shared = getConfig<Partial<Prefs>>(CONFIG_KEY, {});
  const local: Record<string, unknown> = {};
  const out: Record<string, unknown> = { ...prefs };
  for (const k of LAYOUT_KEYS) {
    local[k] = prefs[k];
    if (k in shared) out[k] = shared[k];
  }
  try { localStorage.setItem(WEB_LAYOUT_KEY, JSON.stringify(local)); } catch { /* private mode */ }
  return out as unknown as Prefs;
}

export const useUIStore = defineStore("ui", () => {
  const settingsOpen = ref(false);
  /** Project Config dialog's repo id (App.vue owns the one instance); null = closed. */
  const projectConfigId = ref<number | null>(null);

  const loaded = { ...DEFAULT_PREFS };
  const uiFont = ref(loaded.uiFont);
  const uiFontSize = ref(loaded.uiFontSize);
  const uiScale = ref(loaded.uiScale);
  const terminalFont = ref(loaded.terminalFont);
  const terminalFontSize = ref(loaded.terminalFontSize);
  const swapPanels = ref(loaded.swapPanels);
  const rightPanelVisible = ref(loaded.rightPanelVisible);
  const theme = ref(loaded.theme);
  const themeMode = ref<"system" | "light" | "dark">(loaded.themeMode);
  const preferredDarkTheme = ref(loaded.preferredDarkTheme);
  const preferredLightTheme = ref(loaded.preferredLightTheme);
  const soundEnabled = ref(loaded.soundEnabled);
  const soundDoneEnabled = ref(loaded.soundDoneEnabled);
  const soundWaitingEnabled = ref(loaded.soundWaitingEnabled);
  const soundDoneId = ref(loaded.soundDoneId);
  const soundDoneCustomPath = ref(loaded.soundDoneCustomPath);
  const soundWaitingId = ref(loaded.soundWaitingId);
  const soundWaitingCustomPath = ref(loaded.soundWaitingCustomPath);
  const soundVolume = ref(loaded.soundVolume);
  const maxAgents = ref(loaded.maxAgents);
  const mcpMaxDepth = ref(loaded.mcpMaxDepth);
  const debugOverlay = ref(loaded.debugOverlay);
  const debugIds = ref(loaded.debugIds ?? false);
  const floatCorner = ref(loaded.floatCorner);
  const worktreesDir = ref(loaded.worktreesDir);
  const defaultProjectDir = ref(loaded.defaultProjectDir);
  // Which main surface is showing. Derived from the route, never assigned —
  // the URL is the view state (fáze 4, docs/plans/003-view-state-routes.md), so
  // this cannot drift from what is on screen the way a second ref could.
  // Still persisted, only so a restart reopens on the surface you left.
  const mode = computed<"terminal" | "claude" | "dashboard">(() =>
    router.currentRoute.value.name === "dashboard" ? "dashboard" : "terminal",
  );
  // A pref saved before git became a tab can still say "git" — fall back to terminal.
  const startupMode: "terminal" | "dashboard" =
    (loaded.mode as string) === "dashboard" ? "dashboard" : "terminal";
  const bgImagePath = ref(loaded.bgImagePath);
  const bgOpacity = ref(loaded.bgOpacity);
  const blurPanels = ref(loaded.blurPanels);
  const blurContent = ref(loaded.blurContent);
  const blurTerminal = ref(loaded.blurTerminal);
  const blurOverlay = ref(loaded.blurOverlay);
  const blurDropdown = ref(loaded.blurDropdown ?? 18);
  const ntfyEnabled = ref(loaded.ntfyEnabled);
  const ntfyServer = ref(loaded.ntfyServer);
  const ntfyTopic = ref(loaded.ntfyTopic);
  const ntfyToken = ref(loaded.ntfyToken);
  const ntfyEvents = ref<NtfyEvent[]>(loaded.ntfyEvents);
  const ntfyOnlyWhenAway = ref(loaded.ntfyOnlyWhenAway);
  const petsEnabled = ref(loaded.petsEnabled);
  const petsSpeech = ref(loaded.petsSpeech);
  const petsLeveling = ref(loaded.petsLeveling);
  const workingMascot = ref(loaded.workingMascot);
  const floatChatEnabled = ref(loaded.floatChatEnabled);
  const floatChatOpen = ref(loaded.floatChatOpen);

  // The compose screen is its own route now (`/`), so "is the composer up" is
  // not a ref anyone can forget to clear — see welcomeVisible below.
  const sidebarVisible = ref(!(loaded.sidebarHidden ?? false));
  const sidebarWidth = ref(loaded.sidebarWidth ?? 240);
  const rightPanelWidth = ref(loaded.rightPanelWidth ?? 300);
  const toastPosition = ref<ToastPosition>(loaded.toastPosition ?? "sidebar");
  const defaultChatAgent = ref<string>(loaded.defaultChatAgent ?? 'claude');
  const spawnMode = ref<"terminal" | "chat">(loaded.spawnMode ?? "terminal");
  const channelMarker = ref<"art" | "label" | "off">(loaded.channelMarker ?? "art");
  const chatAutoSleepMinutes = ref<number>(loaded.chatAutoSleepMinutes ?? 60);
  const chatRecaps = ref<boolean>(loaded.chatRecaps ?? true);
  const worktreeFromOrigin = ref<boolean>(loaded.worktreeFromOrigin ?? true);
  const subagentAutoDeliver = ref<boolean>(loaded.subagentAutoDeliver ?? true);
  const coreAtLogin = ref<boolean>(loaded.coreAtLogin ?? false);
  const floatPopouts = ref<boolean>(loaded.floatPopouts ?? false);
  const hibernation = ref<boolean>(loaded.hibernation ?? false);
  const selectionBar = ref<boolean>(loaded.selectionBar ?? false);
  const draftBlocks = ref<boolean>(loaded.draftBlocks ?? false);
  const keyHints = ref<boolean>(loaded.keyHints ?? false);
  const archiveFlight = ref<boolean>(loaded.archiveFlight ?? false);
  const cardReviewer = ref<boolean>(loaded.cardReviewer ?? false);
  const cardReviewerModel = ref<string>(loaded.cardReviewerModel ?? "");
  const activityLog = ref<boolean>(loaded.activityLog ?? false);
  const sidebarInbox = ref<boolean>(loaded.sidebarInbox ?? true);
  const holdToQuit = ref<boolean>(loaded.holdToQuit ?? true);
  const trayHotkey = ref<string>(loaded.trayHotkey ?? "⌥Space");
  const worktreeCleanupMerged = ref<boolean>(loaded.worktreeCleanupMerged ?? false);
  const worktreeCleanupInactive = ref<boolean>(loaded.worktreeCleanupInactive ?? false);
  const worktreeCleanupInactiveDays = ref<number>(loaded.worktreeCleanupInactiveDays ?? 14);
  const textGenerationModel = ref<string>(loaded.textGenerationModel ?? DEFAULT_TEXT_GENERATION_MODEL);
  const textGenerationPolicy = ref<TextGenerationPolicy>(loaded.textGenerationPolicy ?? "default");
  const textGenerationRules = ref<string>(loaded.textGenerationRules ?? "");
  // In-memory blob URL for the current wallpaper (not persisted).
  const bgImageUrl = ref<string>("");

  // Re-run on config-changed: another window (the Settings window) or a
  // paired device saved uiPrefs.
  function applyPrefs() {
    const p = normalize({ ...getConfig<object>(CONFIG_KEY, DEFAULT_PREFS), ...webLayout() });
    uiFont.value = p.uiFont;
    uiFontSize.value = p.uiFontSize;
    uiScale.value = p.uiScale;
    terminalFont.value = p.terminalFont;
    terminalFontSize.value = p.terminalFontSize;
    swapPanels.value = p.swapPanels;
    rightPanelVisible.value = p.rightPanelVisible;
    theme.value = p.theme;
    themeMode.value = p.themeMode;
    preferredDarkTheme.value = p.preferredDarkTheme;
    preferredLightTheme.value = p.preferredLightTheme;
    // The live variant always follows (family × scheme), and "system" depends on
    // the OS setting at load time — so resolve it fresh rather than trusting the
    // persisted `theme`.
    resolveThemeMode();
    soundEnabled.value = p.soundEnabled;
    soundDoneEnabled.value = p.soundDoneEnabled;
    soundWaitingEnabled.value = p.soundWaitingEnabled;
    soundDoneId.value = p.soundDoneId;
    soundDoneCustomPath.value = p.soundDoneCustomPath;
    soundWaitingId.value = p.soundWaitingId;
    soundWaitingCustomPath.value = p.soundWaitingCustomPath;
    soundVolume.value = p.soundVolume;
    maxAgents.value = p.maxAgents;
    mcpMaxDepth.value = p.mcpMaxDepth;
    debugOverlay.value = p.debugOverlay;
    debugIds.value = p.debugIds ?? false;
    floatCorner.value = p.floatCorner;
    worktreesDir.value = p.worktreesDir;
    defaultProjectDir.value = p.defaultProjectDir ?? "~/";
    bgImagePath.value = p.bgImagePath;
    bgOpacity.value = p.bgOpacity;
    blurPanels.value = p.blurPanels;
    blurContent.value = p.blurContent;
    blurTerminal.value = p.blurTerminal;
    blurOverlay.value = p.blurOverlay;
    blurDropdown.value = p.blurDropdown ?? 18;
    ntfyEnabled.value = p.ntfyEnabled;
    ntfyServer.value = p.ntfyServer;
    ntfyTopic.value = p.ntfyTopic;
    ntfyToken.value = p.ntfyToken;
    ntfyEvents.value = p.ntfyEvents;
    ntfyOnlyWhenAway.value = p.ntfyOnlyWhenAway;
    petsEnabled.value = p.petsEnabled;
    petsSpeech.value = p.petsSpeech;
    petsLeveling.value = p.petsLeveling;
    workingMascot.value = p.workingMascot;
    floatChatEnabled.value = p.floatChatEnabled;
    floatChatOpen.value = p.floatChatOpen;
    sidebarVisible.value = !(p.sidebarHidden ?? false);
    sidebarWidth.value = p.sidebarWidth ?? 240;
    rightPanelWidth.value = p.rightPanelWidth ?? 300;
    toastPosition.value = p.toastPosition ?? "sidebar";
    defaultChatAgent.value = p.defaultChatAgent ?? "claude";
    spawnMode.value = p.spawnMode ?? "terminal";
    channelMarker.value = p.channelMarker ?? "art";
    chatAutoSleepMinutes.value = p.chatAutoSleepMinutes ?? 60;
    chatRecaps.value = p.chatRecaps ?? true;
    worktreeFromOrigin.value = p.worktreeFromOrigin ?? true;
    subagentAutoDeliver.value = p.subagentAutoDeliver ?? true;
    coreAtLogin.value = p.coreAtLogin ?? false;
    floatPopouts.value = p.floatPopouts ?? false;
    hibernation.value = p.hibernation ?? false;
    selectionBar.value = p.selectionBar ?? false;
    draftBlocks.value = p.draftBlocks ?? false;
    keyHints.value = p.keyHints ?? false;
    archiveFlight.value = p.archiveFlight ?? false;
    cardReviewer.value = p.cardReviewer ?? false;
    cardReviewerModel.value = p.cardReviewerModel ?? "";
    activityLog.value = p.activityLog ?? false;
    sidebarInbox.value = p.sidebarInbox ?? true;
    holdToQuit.value = p.holdToQuit ?? true;
    trayHotkey.value = p.trayHotkey ?? "⌥Space";
    worktreeCleanupMerged.value = p.worktreeCleanupMerged ?? false;
    worktreeCleanupInactive.value = p.worktreeCleanupInactive ?? false;
    worktreeCleanupInactiveDays.value = p.worktreeCleanupInactiveDays ?? 14;
    textGenerationModel.value = p.textGenerationModel ?? DEFAULT_TEXT_GENERATION_MODEL;
    textGenerationPolicy.value = p.textGenerationPolicy ?? "default";
    textGenerationRules.value = p.textGenerationRules ?? "";
  }
  configReady.then(() => {
    migrateFromLocalStorage(PREFS_KEY, CONFIG_KEY);
    applyPrefs();
    onConfigChanged((key) => { if (key === CONFIG_KEY || key === "*") applyPrefs(); });
  });

  // Publish the soft sub-agent cap to a file the `burrow` CLI can read (it can't
  // see localStorage). No-op in browser-only dev where Tauri invoke is absent.
  watch(
    maxAgents,
    (n) => { invoke("set_max_agents", { n }).catch(() => {}); },
    { immediate: true },
  );

  // Publish the MCP recursion depth cap to the file mcp_max_depth() reads.
  watch(
    mcpMaxDepth,
    (n) => { invoke("set_burrow_mcp_max_depth", { n }).catch(() => {}); },
    { immediate: true },
  );

  // The full Theme object for the active key — consumed by xterm (XTerm.vue)
  // and the diff viewer (DiffTab.vue), which can't read CSS vars.
  const activeTheme = computed(() => findTheme(theme.value));

  // Whole-UI zoom factor applied to #app. The terminal must counter-zoom by 1/this
  // and scale its own font by this instead — CSS `zoom` on an ancestor breaks
  // xterm.js mouse-selection coordinate math (selection lands on the wrong rows).
  // A phone ignores the desk font size: the stylesheets' px at 16/13 made every row,
  // card and button a quarter bigger than the native iOS app's. uiScale still applies.
  const effectiveScale = computed(() => uiScale.value * ((compact.value ? PHONE_FONT_SIZE : uiFontSize.value) / BASE_FONT_SIZE));

  // Apply the active theme's colors as CSS custom properties on :root, so all
  // chrome styled via var(--bg-base) etc. repaints. Font + layout vars are left
  // alone (they're not part of a theme).
  function applyTheme() {
    const t = findTheme(theme.value);
    const root = document.documentElement;
    for (const [k, v] of Object.entries(t.vars)) {
      root.style.setProperty(`--${k}`, v);
    }
    // bg-base stays opaque here even when a wallpaper / animated backdrop makes
    // --bg-base translucent below: it's the ink on filled buttons (send, badges),
    // and a translucent ink makes an enabled button look disabled.
    root.style.setProperty("--bg-solid", t.vars["bg-base"]);
    // Match the terminal frame/pane exactly to the xterm canvas background, so
    // there's no tonal "border" around the terminal content.
    if (t.xterm.background) root.style.setProperty("--terminal-bg", t.xterm.background);
    // Optional full-window meme wallpaper (joke themes); `none` clears it.
    root.style.setProperty("--bg-image", t.bgImage ?? "none");
    // Frosted-glass backdrop for translucent themes; else none. (No bundled theme
    // sets this — transparent/vibrancy themes were removed for causing lag.)
    root.style.setProperty("--backdrop-blur", t.backdropBlur ?? "none");
    root.style.setProperty("--glow-color", t.glow?.color ?? "var(--accent)");
    root.style.setProperty("--glow-strength", `${t.glow?.strength ?? 7}%`);
    // Per-element blur vars — each surface reads its own, independent of theme.
    const mkBlur = (n: number) => (n > 0 ? `blur(${n}px)` : "none");
    root.style.setProperty("--blur-panels", mkBlur(blurPanels.value));
    root.style.setProperty("--blur-content", mkBlur(blurContent.value));
    root.style.setProperty("--blur-terminal", mkBlur(blurTerminal.value));
    root.style.setProperty("--blur-overlay", mkBlur(blurOverlay.value));
    root.style.setProperty("--blur-dropdown", mkBlur(blurDropdown.value));
    root.style.colorScheme = t.isDark ? "dark" : "light";
    // When user has a wallpaper, make panels semi-transparent and enable blur.
    if (bgImageUrl.value) {
      const op = bgOpacity.value;
      root.style.setProperty("--bg-base", hexToRgba(t.vars["bg-base"], op));
      root.style.setProperty("--bg-panel", hexToRgba(t.vars["bg-panel"], op));
      root.style.setProperty("--bg-hover", hexToRgba(t.vars["bg-hover"], Math.min(1, op + 0.08)));
      root.style.setProperty("--terminal-bg", hexToRgba(t.xterm.background ?? t.vars["bg-base"], op));
      // Dropdowns float over content and need to stay legible — clamp opacity higher.
      root.style.setProperty("--bg-dropdown", hexToRgba(t.vars["bg-panel"], Math.min(1, Math.max(0.88, op))));
      if (!t.backdropBlur) root.style.setProperty("--backdrop-blur", "blur(20px)");
    } else if (t.animated) {
      // Animated backdrop (AnimatedBackdrop.vue): bg-base becomes an opaque floor
      // under the canvas, surfaces go translucent over it, and the terminal pane
      // goes clear — xterm paints its own opaque bg, so output stays readable.
      root.style.setProperty("--anim-floor", t.vars["bg-base"]);
      root.style.setProperty("--bg-image", `linear-gradient(${t.vars["bg-base"]}, ${t.vars["bg-base"]})`);
      root.style.setProperty("--bg-base", hexToRgba(t.vars["bg-base"], 0.5));
      root.style.setProperty("--bg-panel", hexToRgba(t.vars["bg-panel"], 0.6));
      root.style.setProperty("--terminal-bg", "transparent");
      // Frosted panels would smear the backdrop into mush — keep them clear.
      root.style.setProperty("--blur-panels", "none");
      root.style.setProperty("--bg-dropdown", t.vars["bg-panel"]);
    } else {
      root.style.setProperty("--bg-dropdown", "var(--bg-panel)");
    }
    // App.vue's [data-animated] rules key off this (glow, split gaps, Settings).
    if (t.animated && !bgImageUrl.value) root.dataset.animated = t.animated.kind;
    else delete root.dataset.animated;
  }

  // Load a wallpaper from disk (base64 → blob URL) and apply it.
  async function loadAndApplyBg(path: string) {
    if (!path) {
      bgImageUrl.value = "";
      document.body.style.backgroundImage = "none";
      document.body.style.backgroundSize = "";
      document.body.style.backgroundPosition = "";
      applyTheme();
      return;
    }
    try {
      const b64 = await invoke<string>("read_file_base64", { path });
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const ext = path.split(".").pop()?.toLowerCase() ?? "jpg";
      const mime = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "image/jpeg";
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      bgImageUrl.value = url;
      document.body.style.backgroundImage = `url("${url}")`;
      document.body.style.backgroundSize = "cover";
      document.body.style.backgroundPosition = "center";
      applyTheme();
    } catch {
      bgImageUrl.value = "";
      document.body.style.backgroundImage = "none";
      applyTheme();
    }
  }

  // Reload the image when the path changes; just re-apply CSS when opacity changes.
  watch(bgImagePath, (path) => { loadAndApplyBg(path); saveBgPrefs(); });
  watch(bgOpacity, () => { applyTheme(); saveBgPrefs(); });
  watch([blurPanels, blurContent, blurTerminal, blurOverlay, blurDropdown], () => { applyTheme(); savePrefs(); });

  // Load wallpaper on store init (path already in prefs).
  if (bgImagePath.value) loadAndApplyBg(bgImagePath.value);

  function savePrefs() {
    setConfig(
      CONFIG_KEY,
      splitWebLayout({
        uiFont: uiFont.value,
        uiFontSize: uiFontSize.value,
        uiScale: uiScale.value,
        terminalFont: terminalFont.value,
        terminalFontSize: terminalFontSize.value,
        swapPanels: swapPanels.value,
        rightPanelVisible: rightPanelVisible.value,
        theme: theme.value,
        themeMode: themeMode.value,
        preferredDarkTheme: preferredDarkTheme.value,
        preferredLightTheme: preferredLightTheme.value,
        soundEnabled: soundEnabled.value,
        soundDoneEnabled: soundDoneEnabled.value,
        soundWaitingEnabled: soundWaitingEnabled.value,
        soundDoneId: soundDoneId.value,
        soundDoneCustomPath: soundDoneCustomPath.value,
        soundWaitingId: soundWaitingId.value,
        soundWaitingCustomPath: soundWaitingCustomPath.value,
        soundVolume: soundVolume.value,
        maxAgents: maxAgents.value,
        mcpMaxDepth: mcpMaxDepth.value,
        debugOverlay: debugOverlay.value,
        debugIds: debugIds.value,
        floatCorner: floatCorner.value,
        worktreesDir: worktreesDir.value,
        defaultProjectDir: defaultProjectDir.value,
        mode: mode.value,
        bgImagePath: bgImagePath.value,
        bgOpacity: bgOpacity.value,
        blurPanels: blurPanels.value,
        blurContent: blurContent.value,
        blurTerminal: blurTerminal.value,
        blurOverlay: blurOverlay.value,
        blurDropdown: blurDropdown.value,
        ntfyEnabled: ntfyEnabled.value,
        ntfyServer: ntfyServer.value,
        ntfyTopic: ntfyTopic.value,
        ntfyToken: ntfyToken.value,
        ntfyEvents: ntfyEvents.value,
        ntfyOnlyWhenAway: ntfyOnlyWhenAway.value,
        petsEnabled: petsEnabled.value,
        petsSpeech: petsSpeech.value,
        petsLeveling: petsLeveling.value,
        workingMascot: workingMascot.value,
        floatChatEnabled: floatChatEnabled.value,
        floatChatOpen: floatChatOpen.value,
        sidebarHidden: !sidebarVisible.value,
        sidebarWidth: sidebarWidth.value,
        rightPanelWidth: rightPanelWidth.value,
        toastPosition: toastPosition.value,
        defaultChatAgent: defaultChatAgent.value,
        spawnMode: spawnMode.value,
        channelMarker: channelMarker.value,
        chatAutoSleepMinutes: chatAutoSleepMinutes.value,
        chatRecaps: chatRecaps.value,
        worktreeFromOrigin: worktreeFromOrigin.value,
        subagentAutoDeliver: subagentAutoDeliver.value,
        coreAtLogin: coreAtLogin.value,
        floatPopouts: floatPopouts.value,
        hibernation: hibernation.value,
        selectionBar: selectionBar.value,
        draftBlocks: draftBlocks.value,
        keyHints: keyHints.value,
        archiveFlight: archiveFlight.value,
        cardReviewer: cardReviewer.value,
        cardReviewerModel: cardReviewerModel.value,
        activityLog: activityLog.value,
        sidebarInbox: sidebarInbox.value,
        holdToQuit: holdToQuit.value,
        trayHotkey: trayHotkey.value,
        worktreeCleanupMerged: worktreeCleanupMerged.value,
        worktreeCleanupInactive: worktreeCleanupInactive.value,
        worktreeCleanupInactiveDays: worktreeCleanupInactiveDays.value,
        textGenerationModel: textGenerationModel.value,
        textGenerationPolicy: textGenerationPolicy.value,
        textGenerationRules: textGenerationRules.value,
      } satisfies Prefs),
    );
  }

  function saveBgPrefs() {
    savePrefs();
  }

  // Persist + apply UI font, base font size and overall scale (zoom).
  watch(
    [uiFont, uiFontSize, uiScale, terminalFont, terminalFontSize, swapPanels, theme, themeMode,
     preferredDarkTheme, preferredLightTheme,
     soundEnabled, soundDoneEnabled, soundWaitingEnabled, soundDoneId, soundDoneCustomPath,
     soundWaitingId, soundWaitingCustomPath, soundVolume, rightPanelVisible, maxAgents, mcpMaxDepth, debugOverlay, debugIds, floatCorner, worktreesDir, defaultProjectDir, mode,
     ntfyEnabled, ntfyServer, ntfyTopic, ntfyToken, ntfyEvents, ntfyOnlyWhenAway,
     petsEnabled, petsSpeech, petsLeveling, workingMascot, floatChatEnabled, floatChatOpen,
     sidebarVisible, sidebarWidth, rightPanelWidth, toastPosition, defaultChatAgent, spawnMode, channelMarker, chatAutoSleepMinutes, chatRecaps, worktreeFromOrigin, subagentAutoDeliver, coreAtLogin, floatPopouts, activityLog, hibernation, selectionBar, draftBlocks, keyHints, archiveFlight, cardReviewer, cardReviewerModel, sidebarInbox, holdToQuit, trayHotkey, worktreeCleanupMerged, worktreeCleanupInactive, worktreeCleanupInactiveDays, textGenerationModel, textGenerationPolicy, textGenerationRules],
    () => {
      savePrefs();
      applyTheme();
      document.documentElement.style.setProperty("--font-ui", uiFont.value);
      // The UI uses fixed px sizes, so the effective scale combines the explicit
      // scale with the font-size ratio (relative to the baseline). Use CSS `zoom`
      // (not `transform: scale`) so text re-rasterizes crisply at the real DPI —
      // `transform` scales a 1x bitmap and looks blurry on macOS WKWebView.
      applyAppScale();
    },
    { immediate: true },
  );

  // Counter-size #app so `zoom` lands exactly on the window. `zoom` magnifies layout,
  // so a plain 100vw box would overflow by `scale` on the right; we shrink it by
  // 1/scale first. Size in real CSS-px read from window.innerWidth/Height — NOT vw/vh
  // or %: a descendant's `zoom` leaves window.innerWidth untouched, so
  // `(innerWidth/scale)px * zoom(scale) === innerWidth` holds on every WebKit build.
  // Viewport/percentage units get re-evaluated against the *zoomed* viewport
  // inconsistently across macOS WKWebView versions, which left empty bands on the
  // right + bottom for some users. px must be recomputed on resize (vw/% wouldn't).
  function applyAppScale() {
    const scale = effectiveScale.value;
    const app = document.getElementById("app");
    if (!app) return;
    app.style.setProperty("zoom", scale === 1 ? "" : String(scale));
    app.style.width = scale === 1 ? "" : `${window.innerWidth / scale}px`;
    app.style.height = scale === 1 ? "" : `${window.innerHeight / scale}px`;
  }
  window.addEventListener("resize", applyAppScale);
  watch(compact, applyAppScale);

  // Which Settings nav section to land on. Set by callers that deep-link
  // (palette → "Keybindings"/"Appearance"); Settings.vue reads it on mount.
  const settingsSection = ref("general");
  // Optional row to preselect inside that section (Providers: an instance id).
  const settingsFocusId = ref("");
  function openSettings(section?: string, focusId?: string) {
    if (section) settingsSection.value = section;
    settingsFocusId.value = focusId ?? "";
    // Desktop: its own window (single instance — a second ⌘, brings it
    // forward). A paired browser / the phone keeps the in-page overlay.
    if (canOpenWindows() && !isSecondaryWindow()) {
      const q = new URLSearchParams({ section: settingsSection.value, focus: settingsFocusId.value });
      void openWindow("settings", `/window/settings?${q}`, "Settings", 1000, 720, true);
      return;
    }
    settingsOpen.value = true;
  }
  function closeSettings() {
    settingsOpen.value = false;
  }
  function toggleSettings() {
    if (canOpenWindows() && !isSecondaryWindow()) return openSettings();
    settingsOpen.value = !settingsOpen.value;
  }
  function toggleRightPanel() {
    rightPanelVisible.value = !rightPanelVisible.value;
  }

  // The scheme currently in force: "system" asks the OS, the other modes are
  // themselves.
  // Reactive mirror of the OS scheme — a bare matchMedia() read inside a computed
  // has no reactive dep, so the cache never invalidates when the OS flips.
  const systemDark = ref(window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true);
  const resolvedScheme = computed<"light" | "dark">(() => {
    if (themeMode.value !== "system") return themeMode.value;
    return systemDark.value ? "dark" : "light";
  });

  // The families assigned to each scheme, and the one that is live now.
  const lightFamily = computed(() => findFamily(preferredLightTheme.value));
  const darkFamily = computed(() => findFamily(preferredDarkTheme.value));
  const activeFamily = computed(() =>
    resolvedScheme.value === "dark" ? darkFamily.value : lightFamily.value,
  );

  // Assign a family to one scheme (Settings' sun/moon buttons). Assigning to the
  // scheme that is live repaints immediately; the other side waits its turn.
  function setThemeFamilyFor(scheme: "light" | "dark", familyKey: string) {
    const key = findFamily(familyKey).key;
    if (scheme === "dark") preferredDarkTheme.value = key;
    else preferredLightTheme.value = key;
    resolveThemeMode();
  }

  // Use one family for both schemes (t3code's "use for both light and dark").
  function setThemeFamily(familyKey: string) {
    const key = findFamily(familyKey).key;
    preferredLightTheme.value = key;
    preferredDarkTheme.value = key;
    resolveThemeMode();
  }

  // Picking a concrete VARIANT (Onboarding, Spotlight): adopt its family for the
  // scheme that variant belongs to, and settle themeMode there so it shows now.
  function setTheme(key: string) {
    const scheme = findTheme(key).isDark ? "dark" : "light";
    setThemeFamilyFor(scheme, familyOf(key).key);
    themeMode.value = scheme;
    resolveThemeMode();
  }

  // Apply the live family's variant for the resolved scheme.
  function resolveThemeMode() {
    theme.value = variantFor(activeFamily.value, resolvedScheme.value).key;
  }

  function setThemeMode(mode: "system" | "light" | "dark") {
    themeMode.value = mode;
    resolveThemeMode();
  }

  // Follow OS theme changes live while in "system" mode.
  if (typeof window !== "undefined" && window.matchMedia) {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
      systemDark.value = e.matches;
      if (themeMode.value === "system") resolveThemeMode();
    });
  }

  // Spotlight "Toggle Dark/Light Mode": flip the scheme; the theme follows from
  // whichever family that scheme is assigned. Doesn't rewrite the assignments.
  function toggleDarkLight() {
    setThemeMode(resolvedScheme.value === "dark" ? "light" : "dark");
  }

  // Route for a workspace's tabs, or the composer when there is no workspace
  // to show. One place decides that, so "go back to the tabs" is unambiguous.
  function tabsRoute(): string {
    return workspaceRoute(useWorkspaceStore().active?.id);
  }

  function setMode(m: "terminal" | "claude" | "dashboard") {
    void router.push(m === "dashboard" ? "/dashboard" : tabsRoute());
  }

  function toggleDashboard() {
    void router.push(mode.value === "dashboard" ? tabsRoute() : "/dashboard");
  }

  function toggleSidebar() {
    sidebarVisible.value = !sidebarVisible.value;
  }

  function resetFonts() {
    uiFont.value = DEFAULT_PREFS.uiFont;
    uiFontSize.value = DEFAULT_PREFS.uiFontSize;
    uiScale.value = DEFAULT_PREFS.uiScale;
    terminalFont.value = DEFAULT_PREFS.terminalFont;
    terminalFontSize.value = DEFAULT_PREFS.terminalFontSize;
  }

  function clearBgImage() {
    bgImagePath.value = "";
  }

  function toggleFloatChat() {
    floatChatOpen.value = !floatChatOpen.value;
  }

  // ── the active view ────────────────────────────────────────────────────────
  // Which surface the terminal host is actually showing, and the single source
  // of truth for "is the user looking at this tab". Everything that decides
  // watched/seen derives from `viewingTabs`, so a tab sitting behind the
  // welcome composer can never count as watched — that was the bug where a
  // turn finishing while you composed a new thread reported a transient `done`
  // instead of a persistent `review`, and window focus cleared its badge
  // unseen. t3code gets this for free (the composer is its own route, so
  // ChatView is simply unmounted); our terminals must stay mounted to keep the
  // PTY stream and the chat event listeners alive, so the state is explicit
  // instead of implied by the DOM.
  // On a phone `/` is the thread list (src/components/phone/) and the composer
  // is `/new`; on the desktop `/new` redirects to `/`, so both count here.
  const welcomeVisible = computed(() => {
    const name = router.currentRoute.value.name;
    return name === "new" || (name === "welcome" && !compact.value);
  });
  const viewingTabs = computed(() => {
    const name = router.currentRoute.value.name;
    return name === "workspace" || name === "tab";
  });

  /** Number of the active workspace's tabs that still count as live. */
  function liveTabCount(): number {
    const wsStore = useWorkspaceStore();
    if (!wsStore.active) return 0;
    const all = useTerminalTabsStore().tabsByWs[wsStore.active.id] ?? [];
    return all.filter((t) => !t.settled).length;
  }

  /**
   * Go to a workspace's tabs — unless it has none live, in which case the
   * composer is the honest destination. This is the old tri-state `welcomeOpen`
   * auto branch, kept as a navigation decision instead of a stored one.
   */
  function showTabs() {
    void router.push(tabsOrWelcome(useWorkspaceStore().active?.id, liveTabCount()));
  }

  function openWelcome() {
    return router.push(compact.value ? "/new" : "/");
  }
  // Dismissing the composer is an explicit "show me the tabs", so it goes there
  // even when the workspace has nothing live yet — a tab being opened in the
  // same breath (a script, a new thread) has not reached the store yet, and
  // bouncing back to the composer would swallow it.
  function closeWelcome() {
    void router.push(tabsRoute());
  }

  // Spotlight lives in App.vue's tree, so callers elsewhere (Sidebar's "New
  // chat") reach it through this registered handle instead of prop-drilling a ref.
  const spotlightApi = ref<{ show: (opts?: SpotlightOpts) => void } | null>(null);
  function registerSpotlightApi(api: { show: (opts?: SpotlightOpts) => void }) {
    spotlightApi.value = api;
  }
  function pickProjectThenWelcome() {
    spotlightApi.value?.show({ projectOnly: true });
  }
  function openSpotlight(opts?: SpotlightOpts) {
    spotlightApi.value?.show(opts);
  }

  return {
    settingsOpen,
    projectConfigId,
    settingsSection,
    settingsFocusId,
    uiFont,
    uiFontSize,
    uiScale,
    effectiveScale,
    terminalFont,
    terminalFontSize,
    swapPanels,
    rightPanelVisible,
    toggleRightPanel,
    theme,
    themeMode,
    setThemeMode,
    activeTheme,
    themes: THEMES,
    families: THEME_FAMILIES,
    resolvedScheme,
    lightFamily,
    darkFamily,
    activeFamily,
    setTheme,
    setThemeFamily,
    setThemeFamilyFor,
    preferredDarkTheme,
    preferredLightTheme,
    toggleDarkLight,
    soundEnabled,
    soundDoneEnabled,
    soundWaitingEnabled,
    soundDoneId,
    soundDoneCustomPath,
    soundWaitingId,
    soundWaitingCustomPath,
    soundVolume,
    maxAgents,
    mcpMaxDepth,
    debugOverlay,
    debugIds,
    floatCorner,
    worktreesDir,
    defaultProjectDir,
    mode,
    setMode,
    toggleDashboard,
    openSettings,
    closeSettings,
    toggleSettings,
    resetFonts,
    bgImagePath,
    bgOpacity,
    bgImageUrl,
    clearBgImage,
    blurPanels,
    blurContent,
    blurTerminal,
    blurOverlay,
    blurDropdown,
    ntfyEnabled,
    ntfyServer,
    ntfyTopic,
    ntfyToken,
    ntfyEvents,
    ntfyOnlyWhenAway,
    petsEnabled,
    petsSpeech,
    petsLeveling,
    workingMascot,
    floatChatEnabled,
    floatChatOpen,
    toggleFloatChat,
    showTabs,
    startupMode,
    welcomeVisible,
    viewingTabs,
    openWelcome,
    closeWelcome,
    registerSpotlightApi,
    pickProjectThenWelcome,
    openSpotlight,
    sidebarVisible,
    toggleSidebar,
    sidebarWidth,
    rightPanelWidth,
    toastPosition,
    defaultChatAgent,
    spawnMode,
    channelMarker,
    chatAutoSleepMinutes,
    chatRecaps,
    worktreeFromOrigin,
    subagentAutoDeliver,
    coreAtLogin,
    floatPopouts,
    activityLog,
    hibernation,
    selectionBar,
    draftBlocks,
    keyHints,
    archiveFlight,
    cardReviewer,
    cardReviewerModel,
    sidebarInbox,
    holdToQuit,
    trayHotkey,
    worktreeCleanupMerged,
    worktreeCleanupInactive,
    worktreeCleanupInactiveDays,
    textGenerationModel,
    textGenerationPolicy,
    textGenerationRules,
  };
});
