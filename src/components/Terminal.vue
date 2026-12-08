<template>
  <div class="terminal-pane relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--terminal-bg)] [-webkit-backdrop-filter:var(--blur-terminal,none)] [backdrop-filter:var(--blur-terminal,none)]" @click="focusActive">
    <!-- Log strip: last entries from `burrow log` for the active tab -->
    <TransitionGroup
      v-if="activeTabLogs.length"
      name="log-fade"
      tag="div"
      class="log-strip flex max-h-20 shrink-0 flex-col gap-px overflow-hidden border-b border-border bg-[color-mix(in_srgb,var(--bg-panel)_95%,var(--accent)_5%)] px-2.5 py-0.5"
    >
      <div
        v-for="entry in activeTabLogs"
        :key="entry.ts"
        class="flex items-baseline gap-1.5 overflow-hidden text-ellipsis whitespace-nowrap text-[10px] leading-[1.5] text-secondary-foreground"
      >
        <span
          class="shrink-0 text-[9px] font-semibold uppercase tracking-[0.04em] opacity-60"
          :class="{ 'text-accent': entry.level === 'info', 'text-warning': entry.level === 'warn', 'text-destructive': entry.level === 'error' }"
        >{{ entry.level }}</span>
        <span class="overflow-hidden text-ellipsis">{{ entry.message }}</span>
      </div>
    </TransitionGroup>

    <AgentPlanRail
      v-if="activeAgentLeafId !== null"
      :pty-id="activeAgentLeafId"
    />

    <AgentInspector
      v-if="inspectorAgent"
      :agent="inspectorAgent"
      :open="inspectorOpen"
      class="absolute right-2.5 top-[76px] z-30"
      @focus="focusInspectedAgent"
      @follow-up="openFollowUpChat"
      @stop="stopInspectedAgent"
      @dismiss="inspectorOpen = false"
    />

    <FileViewer
      :workspace-id="workspaceId"
      :cwd="cwd"
      @close-file="closeEditorFile"
      @saved="onFileViewerSaved"
      @error="onLeafError"
    />

    <div v-if="!ready && !tabs.length" class="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">
      <span class="size-4 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-accent" />
    </div>
    <div
      v-if="tabs.length > 0"
      class="terminal-body relative flex flex-1 overflow-hidden"
      :class="{ 'split-workspace gap-px bg-border max-[860px]:flex-col': splitWorkspace }"
    >
      <div
        v-for="tab in tabs"
        :key="tab.id"
        class="terminal-tab-content relative min-h-0 min-w-0 flex-1 overflow-hidden bg-border"
        :class="{
          'flex-[1_1_50%] min-w-[280px] max-[860px]:min-h-[220px]': splitWorkspace,
          'surface-focused shadow-[inset_0_2px_0_var(--accent)]': splitWorkspace && activeTabId === tab.id,
        }"
        v-show="isTabVisible(tab)"
      >
        <div
          v-for="pane in paneLayout(tab)"
          :key="pane.leaf.id"
          class="pane absolute flex flex-col overflow-hidden bg-[var(--terminal-bg)]"
          :class="{ focused: focusedLeafId === pane.leaf.id && isTabSplit(tab), 'phone-solo': isTabSplit(tab), 'phone-off': isTabSplit(tab) && pane.leaf.id !== phoneLeafId(tab) }"
          :style="rectStyle(pane.rect)"
          :data-leaf-id="pane.leaf.id"
          @mousedown.capture="activateLeaf(pane.leaf.id)"
        >
          <div v-if="isTabSplit(tab)" class="pane-titlebar group flex h-[30px] shrink-0 items-center gap-1.5 border-b border-border/60 px-1.5 text-[12px]" @mousedown.stop>
            <div
              class="flex h-[22px] min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 transition-colors duration-75"
              :class="focusedLeafId === pane.leaf.id ? 'bg-selected text-foreground' : 'text-muted-foreground'"
            >
            <PhFileCode v-if="pane.leaf.leafType === 'editor'" :size="12" class="shrink-0 text-muted-foreground" />
            <PhGlobe v-else-if="pane.leaf.leafType === 'browser'" :size="12" class="shrink-0 text-muted-foreground" />
            <PhRobot v-else-if="pane.leaf.isAgent" :size="12" class="shrink-0 text-accent" />
            <PhTerminal v-else :size="12" class="shrink-0 text-muted-foreground" />
            <span v-if="pane.leaf.leafType === 'editor' && pane.leaf.dirty" class="dirty-dot h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground" />
            <span
              v-else-if="pane.leaf.status !== 'idle'"
              class="status-dot"
              :class="`status-${pane.leaf.status}`"
              :title="pane.leaf.status === 'error' ? pane.leaf.statusDetail : undefined"
            >{{ pane.leaf.status === 'running' ? spinnerFrame : '' }}</span>
            <span class="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{{ pane.leaf.title }}</span>
            </div>
            <button class="flex shrink-0 items-center rounded-md p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-70 hover:!bg-hover hover:!opacity-100" @click.stop="closePane(pane.leaf.id)" title="Close pane">
              <PhX :size="11" />
            </button>
          </div>
          <PtyPermissionBanner v-if="!pane.leaf.leafType || pane.leaf.leafType === 'terminal'" :pty-id="pane.leaf.id" />
          <SecretRequestCard v-if="!pane.leaf.leafType || pane.leaf.leafType === 'terminal'" banner :owner-key="`pty:${pane.leaf.id}`" />
          <DiffTab
            v-if="pane.leaf.leafType === 'diff'"
            :diff-file="pane.leaf.diffFile!"
            :diff-staged="pane.leaf.diffStaged ?? false"
            :diff="pane.leaf.diff || ''"
            :workspace-id="workspaceId"
            :send-batch-notes="(markdown) => sendBatchNotes(markdown, pane.leaf.diffOwnerPtyId)"
          />
          <CodeEditor
            v-else-if="pane.leaf.leafType === 'editor'"
            :leaf-id="pane.leaf.id"
            :path="pane.leaf.filePath!"
            :cwd="pane.leaf.cwd ?? cwd"
            :ref="(el) => registerLeaf(pane.leaf.id, el)"
            @title="(t) => onLeafTitle(pane.leaf.id, t)"
            @dirty="(d) => onLeafDirty(pane.leaf.id, d)"
            @saved="() => onLeafSaved(pane.leaf.id)"
            @error="(m) => onLeafError(m)"
          />
          <AgentChat
            v-else-if="pane.leaf.leafType === 'chat' && shouldMountChat(tab, pane.leaf)"
            :key="`chat-${pane.leaf.chatId}`"
            :chat-id="pane.leaf.chatId!"
            :workspace-id="workspaceId"
            :cwd="pane.leaf.cwd ?? cwd"
            :is-watching="isWatching(tab) && !popouts.isPopped(pane.leaf.id)"
            :initial-prompt="pane.leaf.initialPrompt"
            :initial-images="pane.leaf.initialImages"
            :default-model="pane.leaf.initialModel"
            @prompt-sent="pane.leaf.initialPrompt = undefined"
          />
          <BrowserPane
            v-else-if="pane.leaf.leafType === 'browser'"
            :initial-url="pane.leaf.browserUrl"
          />
          <GitPanel v-else-if="pane.leaf.leafType === 'git'" class="min-w-0 flex-1" />
          <!-- Phone, and any app whose daemon keeps an emulator (beta/dev, plan
               010): only the tab on screen keeps an xterm; a hidden one is
               detached and rebuilt from pty_attach when shown. A leaf whose PTY
               does not exist yet, or that still owes its first command, mounts
               anyway — that mount is what spawns it (create_pty) and types it. -->
          <XTerm
            v-else-if="(!pane.leaf.leafType || pane.leaf.leafType === 'terminal') && (!(phone || ptyEmulator) || (props.shown && isTabVisible(tab)) || !pane.leaf.ptyReady || (pane.leaf.initialCmd && !pane.leaf.cmdSent))"
            :pty-id="pane.leaf.id"
            :cwd="pane.leaf.cwd ?? cwd"
            :initial-cmd="pane.leaf.cmdSent ? undefined : pane.leaf.initialCmd"
            :result-token="pane.leaf.resultToken"
            :initially-titled="!isDefaultTitle(pane.leaf.title)"
            :frozen="popouts.isPopped(pane.leaf.id)"
            :ref="(el) => registerLeaf(pane.leaf.id, el)"
            @title="(t) => onLeafTitle(pane.leaf.id, t)"
            @spawn="(req) => addTab(req.cmd, { cwd: req.cwd || undefined, resultToken: req.token || undefined })"
            @cwd="(p) => onLeafCwd(pane.leaf.id, p)"
            @cmd-sent="pane.leaf.cmdSent = true"
            @pty-ready="pane.leaf.ptyReady = true"
          />
          <PhoneKeys v-if="phone && (!pane.leaf.leafType || pane.leaf.leafType === 'terminal') && !popouts.isPopped(pane.leaf.id)" :pty-id="pane.leaf.id" />
          <!-- Popped out into its own window: the view above stays mounted
               (frozen, not resizing the PTY) so bringing it back re-attaches nothing. -->
          <div
            v-if="popouts.isPopped(pane.leaf.id)"
            class="absolute inset-0 z-[4] flex flex-col items-center justify-center gap-3 bg-[var(--terminal-bg)] text-sm text-muted-foreground"
          >
            <PhAppWindow :size="32" weight="thin" />
            <span>Open in a separate window</span>
            <button class="rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-hover" @click="popouts.bringBack(pane.leaf.id)">
              Bring back
            </button>
          </div>
        </div>
        <div
          v-for="(div, i) in paneDividers(tab)"
          :key="`div-${i}`"
          class="pane-divider absolute z-[5] bg-transparent transition-[background,opacity] duration-150 hover:bg-accent hover:opacity-40"
          :style="dividerStyle(div)"
          @mousedown.stop.prevent="startDividerDrag($event, div)"
        />
      </div>
    </div>
    <div v-else class="terminal-welcome flex flex-1 flex-col items-center justify-center gap-3 bg-[var(--terminal-bg)] text-secondary-foreground">
      <PhTerminalWindow :size="40" weight="thin" class="text-muted-foreground" />
      <p class="text-sm font-medium text-foreground">No terminals open</p>
      <p class="text-xs text-muted-foreground">Launch an agent above or open a new terminal</p>
      <button class="mt-2 flex items-center gap-1.5 rounded-md border-0 bg-accent px-4 py-[7px] text-xs font-semibold text-white hover:bg-[var(--accent-dim)]" data-keyhint="newTab" @click="addTab()">
        <PhPlus :size="13" /> New Terminal
      </button>
    </div>


    <div v-if="confirm" class="confirm-overlay fixed inset-0 z-[9000] flex items-center justify-center bg-black/60" @mousedown.self="answerClose(false)">
      <div class="w-[360px] rounded-xl border border-[#2a2a2a] bg-[#111111] p-5 shadow-[0_24px_64px_rgba(0,0,0,0.6),0_1px_0_rgba(255,255,255,0.08)]">
        <div class="mb-2 text-sm font-semibold text-foreground">{{ confirm.reason === 'unsaved' ? 'Unsaved changes' : 'Close terminal' }}</div>
        <div class="mb-[18px] text-xs leading-[1.5] text-secondary-foreground">
          "{{ confirm.name }}" {{ confirm.reason === 'unsaved' ? 'has unsaved changes' : 'has a running process' }}. Close anyway?
        </div>
        <div class="flex justify-end gap-2">
          <button class="rounded-md border border-border bg-hover px-3.5 py-1.5 font-sans text-xs text-foreground hover:bg-[#222222]" @click="answerClose(false)">Cancel</button>
          <button class="rounded-md border border-destructive/40 bg-destructive/[0.15] px-3.5 py-1.5 font-sans text-xs text-[#f87171] hover:bg-destructive/25" @click="answerClose(true)">Close <span class="ml-1.5 text-[11px] opacity-60">⌘↵</span></button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from "vue";
import { displayStatus, shouldMarkSeen, DONE_AUTOCLEAR_MS, type Phase } from "@/runtime/displayStatus";
import { PhRobot, PhTerminal, PhTerminalWindow, PhX, PhPlus, PhFileCode, PhGlobe, PhAppWindow } from "@phosphor-icons/vue";
import { useClaudeChatsStore } from "@/stores/claudeChats";
import { useProvidersStore } from "@/stores/providers";
import { providerIdForCommand } from "@/lib/providers";
import { invoke } from "@tauri-apps/api/core";
import { newClientId } from "@/lib/offline";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import XTerm from "./XTerm.vue";
import PtyPermissionBanner from "./PtyPermissionBanner.vue";
import SecretRequestCard from "./SecretRequestCard.vue";
import PhoneKeys from "./phone/PhoneKeys.vue";
import { compact as phone } from "@/lib/viewport";
import { ptyEmulator, loadPtyEmulator } from "@/lib/ptyEmulator";
loadPtyEmulator();
import DiffTab from "./DiffTab.vue";
import CodeEditor from "./CodeEditor.vue";
import AgentChat from "./AgentChat.vue";
import BrowserPane from "./BrowserPane.vue";
import GitPanel from "./GitPanel.vue";
import FileViewer from "./FileViewer.vue";
import { type Leaf, type TreeNode, type SplitNode } from "./TerminalSplitView.vue";
import { nextPtyId, initPtyCounter } from "@/lib/ptyId";
import { spinnerFrame } from "@/lib/spinner";
import { dropChatSession } from "@/lib/chatSession";
import { router } from "@/router";
import { configReady } from "@/lib/config";
import { playSound } from "@/lib/sounds";
import { notifyNtfy } from "@/lib/ntfy";
import type { NtfyEvent } from "@/stores/ui";
import {
  aggregateStatus,
  deriveTabTitle,
  isDefaultTitle,
  threadAttentionSummary,
  type TermStatus,
} from "@/lib/terminalStatus";
import { useAgentHistoryStore } from "@/stores/agentHistory";
import AgentPlanRail from "@/components/AgentPlanRail.vue";
import AgentInspector, { type AgentInspectorAgent } from "@/components/AgentInspector.vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { useUIStore } from "@/stores/ui";
import { useKeybindingsStore } from "@/stores/keybindings";
import { useTerminalTabsStore } from "@/stores/terminalTabs";
import { usePopoutsStore } from "@/stores/popouts";
import { canOpenWindows } from "@/lib/windows";
import { useNotificationsStore } from "@/stores/notifications";
import { useGitStore } from "@/stores/git";
import { useFileViewerStore } from "@/stores/fileViewer";
import { isTabSettled, settledTabKeys } from "@/lib/settledTabs";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { onSeenChanged, shareSeen } from "@/lib/seenSync";
import { pushClosedView } from "@/lib/closedViews";

// shown: this workspace is what the main pane displays (not another workspace,
// the welcome composer or the dashboard). Only gates unmounting hidden xterms
// on an emulator daemon (plan 010); everything else here ignores it.
const props = withDefaults(defineProps<{ cwd: string; workspaceId: number; shown?: boolean }>(), { shown: true });
const wsStore = useWorkspaceStore();
const uiStore = useUIStore();
const chatsStore = useClaudeChatsStore();
const providersStore = useProvidersStore();
const tabsStore = useTerminalTabsStore();
const popouts = usePopoutsStore();

// Window → "Open in window" (⌘⌥O, Sidebar menu): a terminal or chat leaf only.
function popOutLeaf(leafId: number = focusedLeafId.value) {
  if (!canOpenWindows()) return;
  const leaf = allLeaves().find((l) => l.id === leafId);
  if (!leaf) return;
  const kind = leaf.leafType === "chat" ? "chat" : !leaf.leafType || leaf.leafType === "terminal" ? "terminal" : null;
  if (!kind || (kind === "chat" && leaf.chatId == null)) return;
  popouts.popOut({ leafId, wsId: props.workspaceId, kind, chatId: leaf.chatId, cwd: leaf.cwd ?? props.cwd, title: leaf.title });
}
const keys = useKeybindingsStore();
const notifStore = useNotificationsStore();
const gitStore = useGitStore();
const fileViewerStore = useFileViewerStore();
const historyStore = useAgentHistoryStore();

interface Tab {
  id: number;
  root: TreeNode;
}

interface PersistedTab {
  /** The live (meaningful) display title — agent-set or last command name. */
  title: string | null;
  /** The "Terminal N" base fallback, separate from the live title. */
  default_title: string | null;
  initial_cmd: string | null;
  pty_id: number | null;
  cwd: string | null;
  session_id: string | null;
  /** Branch checked out when the tab was created — a snapshot, not live. */
  branch: string | null;
}

interface LogEntry {
  level: "info" | "warn" | "error";
  message: string;
  ts: number;
}

interface DaemonSession {
  pty_id: number;
  cwd: string;
  title: string;
  alive: boolean;
}

const tabs = ref<Tab[]>([]);
/** Restore finished — until then an empty tab list means "still loading", not "no tabs". */
const ready = ref(false);
const activeTabId = ref(0);
const focusedLeafId = ref(0);
const splitWorkspace = ref(false);
const inspectorOpen = ref(false);
const lastChatTabId = ref(0);
const lastTerminalTabId = ref(0);

const splitChatTab = computed(() =>
  tabs.value.find((tab) => tab.id === lastChatTabId.value && tabIsChat(tab))
  ?? tabs.value.find(tabIsChat),
);
const splitTerminalTab = computed(() =>
  tabs.value.find((tab) => tab.id === lastTerminalTabId.value && !tabIsChat(tab))
  ?? tabs.value.find((tab) => !tabIsChat(tab)),
);
// Holds both XTerm and CodeEditor instances, keyed by leaf id. Both expose
// focus(); editor leaves also expose save()/isDirty(), terminal leaves sendText().
const xtermRefs = new Map<number, any>();
let terminalCounter = 0;

function registerLeaf(id: number, el: unknown) {
  if (el) xtermRefs.set(id, el);
  else xtermRefs.delete(id);
}

// ── layout ──────────────────────────────────────────────────────────────────
// Flatten the split tree into absolutely-positioned panes (in %). Splitting
// only changes these rects, so existing XTerm instances/PTYs are reused — no
// remount, no blink.
interface Rect { left: number; top: number; width: number; height: number; }
// A draggable boundary between two sibling panes. `node` is the split it resizes
// (drag mutates node.ratio); `nodeRect` is that split's full area (for mapping the
// pointer back to a ratio); `dir` follows the split direction.
interface Divider { node: SplitNode; dir: "h" | "v"; rect: Rect; nodeRect: Rect; }

function paneLayout(tab: Tab): { leaf: Leaf; rect: Rect }[] {
  const out: { leaf: Leaf; rect: Rect }[] = [];
  walkLayout(tab.root, { left: 0, top: 0, width: 100, height: 100 }, out, []);
  return out;
}

function paneDividers(tab: Tab): Divider[] {
  const divs: Divider[] = [];
  walkLayout(tab.root, { left: 0, top: 0, width: 100, height: 100 }, [], divs);
  return divs;
}

function walkLayout(
  node: TreeNode,
  rect: Rect,
  out: { leaf: Leaf; rect: Rect }[],
  divs: Divider[],
) {
  if (node.type === "leaf") {
    out.push({ leaf: node, rect });
    return;
  }
  const r = node.ratio ?? 0.5;
  if (node.direction === "h") {
    const w = rect.width * r;
    walkLayout(node.first, { ...rect, width: w }, out, divs);
    walkLayout(node.second, { ...rect, left: rect.left + w, width: rect.width - w }, out, divs);
    divs.push({
      node, dir: "h", nodeRect: rect,
      rect: { left: rect.left + w, top: rect.top, width: 0, height: rect.height },
    });
  } else {
    const h = rect.height * r;
    walkLayout(node.first, { ...rect, height: h }, out, divs);
    walkLayout(node.second, { ...rect, top: rect.top + h, height: rect.height - h }, out, divs);
    divs.push({
      node, dir: "v", nodeRect: rect,
      rect: { left: rect.left, top: rect.top + h, width: rect.width, height: 0 },
    });
  }
}

function rectStyle(r: Rect) {
  // 1px insets create thin gaps that show the body background as dividers.
  return {
    left: `calc(${r.left}% + ${r.left > 0 ? 1 : 0}px)`,
    top: `calc(${r.top}% + ${r.top > 0 ? 1 : 0}px)`,
    width: `calc(${r.width}% - ${r.left > 0 ? 1 : 0}px)`,
    height: `calc(${r.height}% - ${r.top > 0 ? 1 : 0}px)`,
  };
}

// A 7px-wide hit zone centered on the boundary; the visible 1px line is the gap
// behind it. The handle straddles the seam so the cursor target is generous.
function dividerStyle(d: Divider) {
  if (d.dir === "h") {
    return {
      left: `${d.rect.left}%`, top: `${d.rect.top}%`,
      width: "7px", height: `${d.rect.height}%`,
      transform: "translateX(-50%)", cursor: "col-resize",
    };
  }
  return {
    left: `${d.rect.left}%`, top: `${d.rect.top}%`,
    width: `${d.rect.width}%`, height: "7px",
    transform: "translateY(-50%)", cursor: "row-resize",
  };
}

// ── divider drag ──────────────────────────────────────────────────────────────
let dragDiv: { node: SplitNode; dir: "h" | "v"; nodeRect: Rect; container: HTMLElement } | null = null;

function startDividerDrag(e: MouseEvent, d: Divider) {
  const container = (e.currentTarget as HTMLElement).closest(".terminal-tab-content") as HTMLElement | null;
  if (!container) return;
  dragDiv = { node: d.node, dir: d.dir, nodeRect: d.nodeRect, container };
  e.preventDefault();
  window.addEventListener("mousemove", onDividerMove);
  window.addEventListener("mouseup", endDividerDrag);
  document.body.style.userSelect = "none";
}

function onDividerMove(e: MouseEvent) {
  if (!dragDiv) return;
  // getBoundingClientRect and clientX share the #app-zoom visual space, so the
  // ratio is correct under any UI scale (both scale together, cancel out).
  const box = dragDiv.container.getBoundingClientRect();
  const { node, dir, nodeRect } = dragDiv;
  let ratio: number;
  if (dir === "h") {
    const pct = ((e.clientX - box.left) / box.width) * 100;
    ratio = (pct - nodeRect.left) / nodeRect.width;
  } else {
    const pct = ((e.clientY - box.top) / box.height) * 100;
    ratio = (pct - nodeRect.top) / nodeRect.height;
  }
  node.ratio = Math.max(0.08, Math.min(0.92, ratio));
}

function endDividerDrag() {
  dragDiv = null;
  window.removeEventListener("mousemove", onDividerMove);
  window.removeEventListener("mouseup", endDividerDrag);
  document.body.style.userSelect = "";
}

// ── tree helpers ────────────────────────────────────────────────────────────

function findLeaf(node: TreeNode, id: number): Leaf | null {
  if (node.type === "leaf") return node.id === id ? node : null;
  return findLeaf(node.first, id) || findLeaf(node.second, id);
}

function getFirstLeaf(node: TreeNode): Leaf {
  if (node.type === "leaf") return node;
  return getFirstLeaf(node.first);
}

function getAllLeaves(node: TreeNode): Leaf[] {
  if (node.type === "leaf") return [node];
  return [...getAllLeaves(node.first), ...getAllLeaves(node.second)];
}

function removeLeaf(node: TreeNode, id: number): TreeNode | null {
  if (node.type === "leaf") return node.id === id ? null : node;
  const first = removeLeaf(node.first, id);
  const second = removeLeaf(node.second, id);
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

function insertSplit(
  node: TreeNode,
  targetId: number,
  direction: "h" | "v",
  newNode: TreeNode,
  side: "first" | "second" = "second",
): TreeNode {
  if (node.type === "leaf") {
    if (node.id === targetId)
      return side === "second"
        ? { type: "split", direction, first: node, second: newNode, ratio: 0.5 }
        : { type: "split", direction, first: newNode, second: node, ratio: 0.5 };
    return node;
  }
  return {
    ...node,
    first: insertSplit(node.first, targetId, direction, newNode, side),
    second: insertSplit(node.second, targetId, direction, newNode, side),
  };
}

// ── tab helpers ─────────────────────────────────────────────────────────────

function tabTitle(tab: Tab): string {
  const leaves = getAllLeaves(tab.root);
  const focused = activeTabId.value === tab.id
    ? findLeaf(tab.root, focusedLeafId.value) ?? undefined
    : undefined;
  return deriveTabTitle(leaves, focused);
}

function tabIsAgent(tab: Tab): boolean {
  const leaves = getAllLeaves(tab.root);
  const focused = activeTabId.value === tab.id
    ? findLeaf(tab.root, focusedLeafId.value) ?? undefined
    : undefined;
  return (focused ?? leaves[0])?.isAgent ?? false;
}

function isChat(tab: Tab): boolean {
  return tabIsChat(tab);
}

function tabIsChat(tab: Tab): boolean {
  return tab.root.type === "leaf" && tab.root.leafType === "chat";
}

function isTabVisible(tab: Tab): boolean {
  if (!splitWorkspace.value) return activeTabId.value === tab.id;
  return tab.id === splitChatTab.value?.id || tab.id === splitTerminalTab.value?.id;
}

// A chat leaf is MOUNTED only while it is genuinely on screen — not merely
// v-show'd behind the welcome composer, another workspace or another tab. That
// is the whole point of fáze 3 (docs/plans/003-view-state-routes.md): "is the
// user looking at this?" stops being a predicate anyone can forget to call and
// becomes whether the component exists at all. Its stream keeps running
// regardless — lib/chatSession.ts owns that, not the component.
//
// Terminals deliberately do NOT get this treatment: reattaching a PTY replays a
// ring buffer into a re-fitted xterm and corrupts the scrollback (fáze 5).
function isChatVisible(tab: Tab): boolean {
  return isTabVisible(tab) && uiStore.viewingTabs && wsStore.active?.id === props.workspaceId;
}

// ...with one exception: a chat spawned with a prompt has to start its agent
// even if it landed in a workspace the user is not looking at. Without this a
// background `burrow spawn` would sit unsent until someone opened the tab.
// Such a chat mounts unwatched, so AgentChat gates "mark seen" on isWatching
// rather than on mount alone.
function shouldMountChat(tab: Tab, leaf: Leaf): boolean {
  return isChatVisible(tab) || leaf.initialPrompt != null;
}

// ── Per-leaf hook-server event listeners ─────────────────────────────────────
// Keyed by ptyId. Registered when a leaf is created, cleaned up when closed.
const leafUnlisteners = new Map<number, UnlistenFn[]>();
// Server-owned phase per leaf, keyed by pty id. The status shown is a pure
// function of (phase, seenAt, watching) — there is no client state machine any
// more, so "I looked at it" can no longer race a transition.
const leafPhases = reactive(new Map<number, Phase>());
const leafSeenAt = reactive(new Map<number, number>());
const doneTimers = new Map<number, ReturnType<typeof setTimeout>>();
const SEEN_AT_KEY = "burrow.seenAt";

function loadSeenAt() {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_AT_KEY) ?? "{}") as Record<string, number>;
    for (const [k, v] of Object.entries(raw)) {
      if (Number.isFinite(Number(k)) && typeof v === "number") leafSeenAt.set(Number(k), v);
    }
  } catch { /* a corrupt receipt file just means everything looks unread */ }
}

// Read-modify-write, because one localStorage key is shared by every mounted
// workspace and each Terminal instance holds only its own leaves. Writing our
// map wholesale would delete the other workspaces' receipts.
function persistSeenAt(remove?: number) {
  try {
    const stored = JSON.parse(localStorage.getItem(SEEN_AT_KEY) ?? "{}") as Record<string, number>;
    for (const [id, at] of leafSeenAt) stored[id] = at;
    if (remove !== undefined) delete stored[remove];
    localStorage.setItem(SEEN_AT_KEY, JSON.stringify(stored));
  } catch { /* corrupt/quota: the receipts just don't survive this restart */ }
}

loadSeenAt();

// When this Terminal came up. A phase whose last update predates us is HISTORY
// — the replay Go sends after `create_pty` re-attaches (or rehydrates from
// SQLite on a cold start). Its dot must appear, but its side effects must not
// fire again: no "task complete" toast, no sound, no checkpoint for a turn that
// started before this window existed.
const mountedAt = Date.now();
function isFresh(phase: Phase): boolean {
  return phase.updated_at >= mountedAt;
}

/** Phase state → the vocabulary agentHistory's timeline speaks. */
function historyEventFor(state: Phase["state"]): string | null {
  switch (state) {
    case "running": return "running";
    case "waiting_input": return "waiting";
    case "waiting_approval": return "permission";
    case "done": return "done";
    case "failed": return "error";
    // A turn the user cancelled (idle) or whose process went away (stale) is
    // over too. Without a closing event its segment stays open and the panel
    // shows a turn that runs forever. "done" is the store's neutral close —
    // "error" would paint a red segment for a turn that did not fail.
    case "idle":
    case "stale":
      return "done";
    default: return null;
  }
}

/**
 * Adopt one phase for one leaf: recompute the dot, then fire the side effects
 * that belong to ENTERING a status.
 *
 * Called from the `phase-pty:{id}` listener and again from markLeafSeen, which
 * changes nothing on the server but changes this client's answer.
 */
function applyPhase(leafId: number, phase: Phase) {
  const prevState = leafPhases.get(leafId)?.state;
  leafPhases.set(leafId, phase);
  const found = locateLeaf(leafId);
  if (!found) return;
  const { tab, leaf } = found;
  const prevStatus = leaf.status;
  const watching = isWatching(tab);
  const status = displayStatus(phase, leafSeenAt.get(leafId) ?? 0, watching);

  leaf.status = status;
  leaf.statusDetail = phase.detail || undefined;
  leaf.busy = status === "running" || status === "waiting" || status === "permission";
  // Mirrored, never remembered. Go is the authority in BOTH directions: a
  // status hook sets IsAgent (agentphase.Next) and the poll clears it when the
  // shell returns to the foreground. A leaf is a long-lived PTY that commonly
  // runs an agent and then ordinary commands, so a sticky flag here would mark
  // it an agent forever.
  leaf.isAgent = phase.is_agent;
  if (phase.model) leaf.model = phase.model;
  // SessionStart metadata: fill in a generic "Terminal N" only, so an
  // agent-set descriptive title is never clobbered.
  if (phase.title) {
    leaf.sessionTitle = phase.title;
    if (isDefaultTitle(leaf.title)) leaf.title = phase.title;
  }

  // The History timeline records AGENT turns that happen while this window is
  // up. Both gates earn their keep: a replayed `running` from the previous
  // session would open a segment stamped at app launch that nothing ever
  // closes, and a poll-driven running/done from a plain `npm test` is not a
  // turn at all — the old hook-only channel never saw one.
  if (prevState !== phase.state && isFresh(phase) && phase.is_agent) {
    const ev = historyEventFor(phase.state);
    if (ev) historyStore.addEvent(leafId, ev);
  }

  // Side effects fire on ENTERING a status, exactly as the machine's entry
  // actions did — comparing against the previous status is what keeps a
  // repeated phase event from re-notifying.
  if (status !== prevStatus && isFresh(phase)) {
    if (status === "waiting" || status === "permission") playSound("waiting");
    if (status === "done") { void invoke("settle_turn_audit", { subjectId: `pty:${leafId}`, state: "done" }); onTurnSettled(leafId); }
    if (status === "review") { void invoke("settle_turn_audit", { subjectId: `pty:${leafId}`, state: "review" }); playSound("done"); onTurnSettled(leafId); }
    if (status === "error") maybeNtfy("error", leaf.title);
    // Agent turns only: a plain `npm test` must not cut a checkpoint or bump
    // the turn counter. The hook that starts an agent turn sets is_agent
    // itself, so this does not have to wait for the 2 s poll tick.
    if (status === "running" && phase.is_agent) {
      leaf.round = (leaf.round ?? 0) + 1;
      // Start the durable audit before the agent touches files. It owns the
      // checkpoint and later receives a settled receipt with its frozen diff.
      invoke("start_turn_audit", {
        cwd: leaf.cwd ?? props.cwd,
        subjectId: `pty:${leaf.id}`,
        label: leaf.title || "Agent turn",
      }).catch(() => {});
    }
  }

  // A finished turn the user is watching marks itself seen after 4 s. This is
  // the transient `done` from the old machine, expressed as a receipt.
  // The `status === "done"` half matters: shouldMarkSeen does not know whether
  // this turn has already been read, so on the recompute markLeafSeen triggers
  // it would still be true and re-arm the timer forever. A displayed `done` is
  // exactly "finished, watched, and not yet read".
  clearTimeout(doneTimers.get(leafId));
  doneTimers.delete(leafId);
  if (status === "done" && shouldMarkSeen(phase, watching)) {
    doneTimers.set(leafId, setTimeout(() => markLeafSeen(leafId), DONE_AUTOCLEAR_MS));
  }
}

/**
 * This client has now looked at this leaf's latest turn. Idempotent: with
 * nothing unread there is nothing to receipt, which matters because every
 * window focus and every tab activation calls this for every leaf.
 */
function markLeafSeen(leafId: number) {
  const phase = leafPhases.get(leafId);
  if (!phase) return;
  if (phase.turn_ended_at <= (leafSeenAt.get(leafId) ?? 0)) return;
  clearTimeout(doneTimers.get(leafId));
  doneTimers.delete(leafId);
  leafSeenAt.set(leafId, Math.max(leafSeenAt.get(leafId) ?? 0, phase.turn_ended_at, Date.now()));
  persistSeenAt();
  shareSeen(String(leafId));
  applyPhase(leafId, phase); // recompute the dot with the new receipt
}

// A receipt from Go — this leaf was read on another device or window.
const offSeen = onSeenChanged((key, at) => {
  const leafId = Number(key);
  const phase = leafPhases.get(leafId);
  if (!phase || (leafSeenAt.get(leafId) ?? 0) === at) return;
  if (at) leafSeenAt.set(leafId, at);
  else leafSeenAt.delete(leafId);
  applyPhase(leafId, phase);
});
onBeforeUnmount(offSeen);

const flashingLeafs = ref(new Set<number>());
// Log strip: last N entries per tab (keyed by tab.id, NOT leaf.id).
const tabLogs = ref<Record<number, LogEntry[]>>({});

function findTabIdByLeafId(leafId: number): number | null {
  for (const tab of tabs.value) {
    if (findLeaf(tab.root, leafId)) return tab.id;
  }
  return null;
}

/** Locate a leaf and its owning tab. The status machine's actions need both at fire time. */
function locateLeaf(leafId: number): { tab: Tab; leaf: Leaf } | null {
  for (const tab of tabs.value) {
    const leaf = findLeaf(tab.root, leafId);
    if (leaf) return { tab, leaf };
  }
  return null;
}

/** A turn settled (done or review): toast + OS notification + ntfy + git refresh. */
function onTurnSettled(leafId: number) {
  const found = locateLeaf(leafId);
  if (!found) return;
  notifyDone(found.leaf.title, found.tab.id);
  maybeNtfy("done", found.leaf.title);
  if (gitStore.cwd === props.cwd) gitStore.refresh(true);
}

function registerLeafListeners(leafId: number) {
  const unlisteners: UnlistenFn[] = [];
  Promise.all([
    // The agent's phase, derived in Go (src-wails/internal/agentphase) from the
    // hooks, the foreground poll and the dead-PTY watchdog alike. One event,
    // the whole phase — nothing here arbitrates channels any more, and the
    // status mirror in terminal_tabs is written by PhaseStore, not from here.
    listen<Phase>(`phase-pty:${leafId}`, (ev) => applyPhase(leafId, ev.payload)),
    listen<string>(`pty-status-text-${leafId}`, (ev) => {
      for (const tab of tabs.value) {
        const leaf = findLeaf(tab.root, leafId);
        if (leaf) { leaf.statusText = ev.payload || undefined; break; }
      }
    }),
    listen(`pty-flash-${leafId}`, () => {
      flashingLeafs.value = new Set(flashingLeafs.value).add(leafId);
      setTimeout(() => {
        const next = new Set(flashingLeafs.value);
        next.delete(leafId);
        flashingLeafs.value = next;
      }, 600);
    }),
    listen<{ diff: string; title: string }>(`pty-open-diff-${leafId}`, (ev) => {
      const { diff, title } = ev.payload;
      if (diff) openDiffInTab(title, false, diff, leafId);
    }),
    listen<{ progress: number | null; label: string }>(`pty-progress-${leafId}`, (ev) => {
      for (const tab of tabs.value) {
        const leaf = findLeaf(tab.root, leafId);
        if (leaf) {
          leaf.progress = ev.payload.progress ?? undefined;
          leaf.progressLabel = ev.payload.label || undefined;
          break;
        }
      }
    }),
    listen<{ level: string; message: string }>(`pty-log-${leafId}`, (ev) => {
      const tabId = findTabIdByLeafId(leafId);
      if (tabId === null) return;
      const entry: LogEntry = {
        level: (ev.payload.level as LogEntry["level"]) || "info",
        message: ev.payload.message,
        ts: Date.now(),
      };
      const prev = tabLogs.value[tabId] ?? [];
      tabLogs.value = { ...tabLogs.value, [tabId]: [...prev, entry].slice(-20) };
    }),
    listen<string>(`pty-session-id-${leafId}`, (ev) => {
      for (const tab of tabs.value) {
        const leaf = findLeaf(tab.root, leafId);
        if (leaf) { leaf.sessionId = ev.payload; break; }
      }
    }),
  ]).then((fns) => {
    // Only store if the leaf wasn't already removed before promises resolved.
    if (leafUnlisteners.has(leafId)) {
      fns.forEach((fn) => leafUnlisteners.get(leafId)!.push(fn));
    } else {
      fns.forEach((fn) => fn());
    }
  });
  leafUnlisteners.set(leafId, unlisteners);
}

function unregisterLeafListeners(leafId: number) {
  leafUnlisteners.get(leafId)?.forEach((fn) => fn());
  leafUnlisteners.delete(leafId);
  clearTimeout(doneTimers.get(leafId));
  doneTimers.delete(leafId);
  leafPhases.delete(leafId);
  // The leaf is gone for good, so its read receipt has nothing left to answer
  // for — drop it rather than growing the persisted map forever.
  leafSeenAt.delete(leafId);
  persistSeenAt(leafId);
}

function makeLeaf(initialCmd?: string, extra?: { cwd?: string; resultToken?: string; id?: number }): Leaf {
  terminalCounter++;
  return {
    type: "leaf",
    id: extra?.id ?? nextPtyId(),
    title: `Terminal ${terminalCounter}`,
    defaultTitle: `Terminal ${terminalCounter}`,
    isAgent: false,
    busy: false,
    status: "idle",
    initialCmd,
    cwd: extra?.cwd,
    resultToken: extra?.resultToken,
  };
}

// ── events from split tree ──────────────────────────────────────────────────

function onLeafTitle(id: number, title: string) {
  for (const tab of tabs.value) {
    const leaf = findLeaf(tab.root, id);
    if (!leaf) continue;
    // Empty string → no-op (sticky names: a transient shell-foreground poll
    // must not wipe a meaningful title). Only a real non-empty title updates the
    // leaf. A stray leading robot emoji (older seeds) is stripped.
    if (!title) break;
    leaf.title = title.replace(/^🤖\s*/, "");
    break;
  }
}

// OSC 7 CWD update: shell emits \e]7;file://host/path\a after each `cd`.
// Update the leaf's live cwd so `burrow spawn` and restore get accurate paths.
function onLeafCwd(id: number, cwd: string) {
  for (const tab of tabs.value) {
    const leaf = findLeaf(tab.root, id);
    if (!leaf) continue;
    leaf.cwd = cwd;
    break;
  }
}

// True when the user is actively looking at this tab: the terminal host is
// showing tabs (not the welcome composer — `viewingTabs`), its workspace is the
// visible one, this tab is the active tab, and the window has OS focus.
function isWatching(tab: Tab): boolean {
  return (
    uiStore.viewingTabs &&
    wsStore.active?.id === props.workspaceId &&
    activeTabId.value === tab.id &&
    document.hasFocus()
  );
}

// Mark every finished TERMINAL leaf in a tab as seen (user opened/returned to
// it). Terminal leaves stay mounted for their whole life, so nothing about them
// says "on screen" — this is where that gets decided for them.
function markTabSeen(tab: Tab) {
  for (const leaf of getAllLeaves(tab.root)) {
    // Chats are not marked here: a chat is mounted only when it is on screen,
    // so it marks ITSELF seen on mount. Marking from out here was the bug —
    // this code had to guess at visibility, and a tab behind the welcome
    // composer looked watched.
    if (leaf.leafType === "chat") continue;
    markLeafSeen(leaf.id);
  }
}

// Push an ntfy.sh notification for an agent transition, gated by the
// Integrations settings (enabled, topic set, event subscribed, away-only).
function maybeNtfy(event: NtfyEvent, leafTitle: string) {
  if (!uiStore.ntfyEnabled || !uiStore.ntfyTopic) return;
  if (!uiStore.ntfyEvents.includes(event)) return;
  if (uiStore.ntfyOnlyWhenAway && document.hasFocus()) return;
  notifyNtfy(
    { server: uiStore.ntfyServer, topic: uiStore.ntfyTopic, token: uiStore.ntfyToken || undefined },
    event,
    leafTitle || "Agent",
  ).catch(() => {}); // best-effort: a failed push must never disrupt the UI
}

async function notifyDone(leafTitle: string, tabId?: number) {
  const toastTitle = "Task complete";
  const body = leafTitle || "Agent finished";
  notifStore.push({ type: "done", title: toastTitle, body, workspaceId: props.workspaceId, tabId, source: "agent" });
  // System notification when window not focused.
  // Title = "Burrow" so the app name is visible even in dev mode
  // (where macOS shows the terminal emulator name instead of the bundle name).
  if (!document.hasFocus()) {
    let granted = await isPermissionGranted();
    if (!granted) {
      const perm = await requestPermission();
      granted = perm === "granted";
    }
    if (granted) sendNotification({ title: "Burrow", body: `✓ ${body}` });
  }
}

function tabStatus(tab: Tab): TermStatus {
  return aggregateStatus(getAllLeaves(tab.root), (l) => l.status);
}

const activeTabLogs = computed(() => {
  const tab = tabs.value.find((t) => t.id === activeTabId.value);
  if (!tab) return [];
  return (tabLogs.value[tab.id] ?? []).slice(-5);
});

// Terminal stays the orchestration surface; the inspector is deliberately
// presentational and receives a stable snapshot through typed props.
const inspectorAgent = computed<AgentInspectorAgent | null>(() => {
  const tab = tabs.value.find((candidate) => candidate.id === activeTabId.value);
  if (!tab) return null;
  const leaf = findLeaf(tab.root, focusedLeafId.value) ?? getAllLeaves(tab.root)[0];
  const logs = activeTabLogs.value;
  const latest = logs[logs.length - 1];
  return {
    title: tabTitle(tab),
    status: tabStatus(tab),
    cwd: leaf?.cwd ?? props.cwd,
    recentActivity: leaf?.statusText ?? latest?.message ?? null,
    recentActivityAt: latest ? new Date(latest.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null,
    terminal: {
      id: leaf?.id ?? tab.id,
      label: leaf?.title,
      ptyId: leaf?.id,
      workspaceId: props.workspaceId,
    },
  };
});

function focusInspectedAgent() {
  inspectorOpen.value = false;
  focusActive();
}

function openFollowUpChat() {
  inspectorOpen.value = false;
  openClaudeChat();
}

function stopInspectedAgent() {
  inspectorOpen.value = false;
  closeTab(activeTabId.value);
}

// ── in-app close confirmation ───────────────────────────────────────────────

const confirm = ref<{ name: string; reason: "running" | "unsaved"; resolve: (ok: boolean) => void } | null>(null);

function confirmClose(name: string, reason: "running" | "unsaved" = "running"): Promise<boolean> {
  return new Promise((resolve) => {
    confirm.value = { name, reason, resolve };
    window.addEventListener("keydown", onConfirmKey);
  });
}

function answerClose(ok: boolean) {
  window.removeEventListener("keydown", onConfirmKey);
  confirm.value?.resolve(ok);
  confirm.value = null;
}

function onConfirmKey(e: KeyboardEvent) {
  if (!confirm.value) return;
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    answerClose(true);
  } else if (e.key === "Escape") {
    e.preventDefault();
    answerClose(false);
  }
}

// ── tab management ──────────────────────────────────────────────────────────

// Restore activates every chat it reopens. Routing each of those replaced the
// URL the user had just navigated to (another project's thread on a phone,
// which remounts that workspace) and the route watcher then overwrote the
// pending activate with the restore's last chat. The URL is set once, after.
let restoring = true;

function activateTab(id: number) {
  activeTabId.value = id;
  const tab = tabs.value.find((t) => t.id === id);
  if (!tab) return;
  // The open tab is part of the address, so selecting one is a navigation.
  // `replace`, not `push`: clicking through tabs should not fill the back stack.
  if (!restoring && wsStore.active?.id === props.workspaceId && uiStore.viewingTabs) {
    void router.replace(`/ws/${props.workspaceId}/tab/${id}`);
  }
  // User is now looking at this tab — clear any done/review badge.
  markTabSeen(tab);
  const leaf = getFirstLeaf(tab.root);
  focusedLeafId.value = leaf.id;
  nextTick(() => xtermRefs.get(leaf.id)?.focus());
}

// async since chats.create() now gets its id from the database rather than
// inventing one client-side. Every caller here is a fire-and-forget handler.
// While a local open runs, a new session in the store is (likely) its own:
// adoptNewChats must not mint a tab for it first — the open would then find
// that tab and drop its initial prompt / model / cwd.
let localOpens = 0;
async function openClaudeChat(...args: Parameters<typeof openClaudeChatNow>) {
  localOpens++;
  try {
    return await openClaudeChatNow(...args);
  } finally {
    localOpens--;
    adoptNewChats();
  }
}
async function openClaudeChatNow(chatId?: number, agentId?: string, cwd?: string, initialPrompt?: string, initialImages?: string[], model?: string) {
  let session: import("@/stores/claudeChats").ClaudeSession;
  if (chatId != null) {
    session = chatsStore.sessions.find((s) => s.id === chatId)
      ?? await chatsStore.create(props.workspaceId, { agentKind: agentId ?? uiStore.defaultChatAgent });
  } else {
    session = await chatsStore.create(props.workspaceId, { agentKind: agentId ?? uiStore.defaultChatAgent });
  }
  // Reopening an archived chat (e.g. from the Sidebar's Archived shelf) always
  // un-archives it — a chat with an open tab is never archived.
  if (session.archivedAt) chatsStore.unarchive(session.id);
  // Focus existing tab if already open — search every pane, not just a root
  // leaf: a chat living inside a split tab was missed here, minting a second
  // tab/leaf for the same chatId and leaving two stale numeric ids pointing at
  // one thread.
  const existing = tabs.value.find((t) => getAllLeaves(t.root).some((l) => l.chatId === session.id));
  if (existing) { activateTab(existing.id); return; }
  // Create new chat tab
  const id = nextPtyId();
  const leaf: Leaf = {
    type: "leaf",
    id,
    title: session.title,
    defaultTitle: session.title,
    isAgent: false,
    busy: false,
    status: "idle",
    leafType: "chat",
    chatId: session.id,
    cwd: cwd || undefined,
    initialModel: chatId == null ? model : undefined,
  };
  const tab: Tab = { id: leaf.id, root: leaf };
  tabs.value.push(tab);
  activateTab(tab.id);
  // From the welcome composer (WelcomeScreen.submit), which waits for this tab
  // instead of revealing the workspace's previous one while the chat is created.
  if (initialPrompt && uiStore.welcomeVisible && wsStore.active?.id === props.workspaceId) {
    void router.push(`/ws/${props.workspaceId}/tab/${tab.id}`);
  }
  // ClaudeChat sends this itself once its runtime is up (a chat leaf has no
  // xtermRefs entry, and its CLI/ACP session isn't ready on the next tick).
  if (initialPrompt) {
    leaf.initialPrompt = initialPrompt;
    leaf.initialImages = initialImages;
  }
}

function activateLeaf(id: number) {
  const tab = tabs.value.find((candidate) => findLeaf(candidate.root, id));
  if (!tab) return;
  activeTabId.value = tab.id;
  focusedLeafId.value = id;
  markTabSeen(tab);
  nextTick(() => xtermRefs.get(id)?.focus());
}

function openBrowserTab(url?: string) {
  const id = nextPtyId();
  const leaf: Leaf = {
    type: "leaf",
    id,
    title: (() => { try { return url ? new URL(url.startsWith("http") ? url : `https://${url}`).hostname : "Browser"; } catch { return url ?? "Browser"; } })(),
    defaultTitle: "Browser",
    isAgent: false,
    busy: false,
    status: "idle",
    leafType: "browser",
    browserUrl: url,
  };
  const tab: Tab = { id: leaf.id, root: leaf };
  tabs.value.push(tab);
  activateTab(tab.id);
}

/** Full git manager as a tab (leafType "git") — same slot as browser/editor tabs. */
function openGitTab() {
  const existing = tabs.value.find((t) => t.root.type === "leaf" && t.root.leafType === "git");
  if (existing) { activateTab(existing.id); return; }
  const leaf: Leaf = {
    type: "leaf",
    id: nextPtyId(),
    title: "Git",
    defaultTitle: "Git",
    isAgent: false,
    busy: false,
    status: "idle",
    leafType: "git",
  };
  const tab: Tab = { id: leaf.id, root: leaf };
  tabs.value.push(tab);
  activateTab(tab.id);
}

function addTab(initialCmd?: string, extra?: { cwd?: string; resultToken?: string; background?: boolean }): Leaf {
  const leaf = makeLeaf(initialCmd, extra);
  const tab: Tab = { id: leaf.id, root: leaf };
  tabs.value.push(tab);
  registerLeafListeners(leaf.id);
  // `background` keeps focus on the current tab (e.g. `burrow spawn` sub-agents
  // open on the side without yanking the user away). PTY still spawns on mount.
  if (!extra?.background) {
    activeTabId.value = tab.id;
    focusedLeafId.value = leaf.id;
    nextTick(() => xtermRefs.get(leaf.id)?.focus());
  }
  return leaf;
}

function spawnAgent(cmd: string) {
  addTab(cmd);
}

// Adopt an already-running daemon PTY (e.g. a Mission Control task handed off to a
// real terminal tab). The leaf's id IS the existing ptyId, so XTerm's create_pty
// hits the daemon's idempotent "session alive → reattach" path: no new process, the
// ring buffer replays, and the live agent continues here. No initialCmd — nothing is
// typed; we're attaching, not launching. If a tab already owns this PTY, just focus
// it (re-handoff is a no-op rather than a double-attach).
function adoptPty(opts: { ptyId: number; cwd: string; title: string; sessionId?: string }): Leaf {
  for (const tab of tabs.value) {
    const existing = findLeaf(tab.root, opts.ptyId);
    if (existing) { focusLeaf(opts.ptyId); return existing; }
  }
  const leaf = makeLeaf(undefined, { cwd: opts.cwd, id: opts.ptyId });
  leaf.ptyReady = true; // adopting a live daemon PTY
  leaf.isAgent = true;
  leaf.title = opts.title;
  leaf.defaultTitle = opts.title;
  leaf.sessionId = opts.sessionId;
  const tab: Tab = { id: leaf.id, root: leaf };
  tabs.value.push(tab);
  activeTabId.value = tab.id;
  focusedLeafId.value = leaf.id;
  registerLeafListeners(leaf.id);
  nextTick(() => xtermRefs.get(leaf.id)?.focus());
  return leaf;
}

// Move a tab from one position to another (shared by the top tab-bar drag and the
// reorder request coming back from the Sidebar). syncStore (deep watch on tabs)
// mirrors the new order to the store, so the Sidebar list follows automatically.
function reorderTabs(from: number, to: number) {
  if (from < 0 || from >= tabs.value.length || to < 0 || to >= tabs.value.length) return;
  const moved = tabs.value.splice(from, 1)[0];
  if (moved) tabs.value.splice(to, 0, moved);
}

// Inject a file/folder path from the explorer into the focused leaf's PTY as an
// "@path " context reference (relative to the workspace cwd when possible) so the
// active agent picks it up. User reviews + hits Enter.
function insertContext(absPath: string) {
  const tab = tabs.value.find((t) => t.id === activeTabId.value);
  if (!tab) return;
  let rel = absPath;
  const base = props.cwd.replace(/\/+$/, "");
  if (base && absPath.startsWith(base + "/")) rel = absPath.slice(base.length + 1);
  const ref = `@${rel} `;
  const xterm = xtermRefs.get(focusedLeafId.value);
  xterm?.sendText(ref);
}

// Batch review notes (DiffTab.vue "Send N notes") — ChatUI first, see
// docs/plans/orca-steal-2026-09-22.md's binding rule. The workspace's chat is
// the default target because a chat answers the review structurally; a
// terminal is the fallback for a workspace with no chat open yet.
function resolveNotesTarget(
  diffOwnerPtyId: number | undefined,
): { type: "chat"; chatId: number } | { type: "tab"; ptyId: number } | null {
  const chat = chatsStore.activeSession(props.workspaceId) ?? chatsStore.sessionsForWs(props.workspaceId)[0];
  if (chat) return { type: "chat", chatId: chat.id };

  const owner = diffOwnerPtyId !== undefined ? locateLeaf(diffOwnerPtyId)?.leaf : undefined;
  if (owner?.isAgent) return { type: "tab", ptyId: diffOwnerPtyId! };

  const activeTab = tabs.value.find((t) => t.id === activeTabId.value);
  const leaf = activeTab
    ? getAllLeaves(activeTab.root).find((l) => l.leafType !== "diff" && l.leafType !== "editor" && l.leafType !== "chat")
    : undefined;
  return leaf ? { type: "tab", ptyId: leaf.id } : null;
}

async function sendBatchNotes(markdown: string, diffOwnerPtyId: number | undefined): Promise<boolean> {
  const target = resolveNotesTarget(diffOwnerPtyId);
  if (!target) return false;
  try {
    if (target.type === "chat") {
      await invoke("chat_submit", { chatId: target.chatId, text: markdown, images: [], clientId: newClientId() });
    } else {
      await invoke("write_pty", {
        id: target.ptyId,
        data: Array.from(new TextEncoder().encode(markdown + "\n")),
      });
    }
    return true;
  } catch {
    return false;
  }
}

function openDiffInTab(file: string, staged: boolean, diff: string, ownerPtyId?: number) {
  terminalCounter++;
  const leaf: Leaf = {
    type: "leaf",
    id: nextPtyId(),
    title: `Diff: ${file}`,
    defaultTitle: `Diff: ${file}`,
    isAgent: false,
    busy: false,
    status: "idle",
    leafType: "diff",
    diffFile: file,
    diffStaged: staged,
    diff,
    diffOwnerPtyId: ownerPtyId,
  };
  const tab: Tab = { id: leaf.id, root: leaf };
  tabs.value.push(tab);
  activeTabId.value = tab.id;
}

// ── editor leaves ─────────────────────────────────────────────────────────────

function onLeafDirty(id: number, dirty: boolean) {
  for (const tab of tabs.value) {
    const leaf = findLeaf(tab.root, id);
    if (!leaf) continue;
    leaf.dirty = dirty;
    break;
  }
}

function onLeafSaved(_id: number) {
  // Saving likely changed the working tree — refresh git panel if it's showing
  // this workspace's repo.
  if (gitStore.cwd === props.cwd) gitStore.refresh(true);
}

function onLeafError(msg: string) {
  notifStore.push({ type: "error", title: "Editor", body: msg, source: "system" });
}

// Prefer the live editor instance (authoritative), fall back to the leaf flag.
function isLeafDirty(leaf: Leaf): boolean {
  const ref = xtermRefs.get(leaf.id);
  if (ref?.isDirty) return ref.isDirty();
  return !!leaf.dirty;
}

// Files live on a workspace-local editor surface, not in the terminal/chat tab
// list mirrored to the Sidebar. The method name stays stable for callers.
function openFileInTab(path: string, name: string, line?: number, pin = false) {
  fileViewerStore.openFile(props.workspaceId, path, name, line, { pin });
}

async function closeEditorFile(path: string) {
  const file = fileViewerStore.workspace(props.workspaceId).files.find((candidate) => candidate.path === path);
  if (!file) return;
  if (file.dirty && !(await confirmClose(file.name, "unsaved"))) return;
  fileViewerStore.closeFile(props.workspaceId, path);
}

function closeActiveEditor() {
  const path = fileViewerStore.workspace(props.workspaceId).activePath;
  if (path) void closeEditorFile(path);
}

function onFileViewerSaved() {
  if (gitStore.cwd === props.cwd) gitStore.refresh(true);
}

async function makeChatLeaf(agentId?: string): Promise<Leaf> {
  const session = await chatsStore.create(props.workspaceId, { agentKind: agentId ?? uiStore.defaultChatAgent });
  const id = nextPtyId();
  return { type: "leaf", id, title: session.title, defaultTitle: session.title, isAgent: false, busy: false, status: "idle", leafType: "chat", chatId: session.id, cwd: props.cwd };
}

async function splitFocused(kind: "terminal" | "chat", direction: "h" | "v") {
  const tab = tabs.value.find((t) => t.id === activeTabId.value);
  if (!tab) return;
  const newLeaf = kind === "chat" ? await makeChatLeaf() : makeLeaf();
  tab.root = insertSplit(tab.root, focusedLeafId.value, direction, newLeaf);
  focusedLeafId.value = newLeaf.id;
  if (kind === "terminal") registerLeafListeners(newLeaf.id);
  nextTick(() => xtermRefs.get(newLeaf.id)?.focus());
}

async function closeTab(tabId: number) {
  const tab = tabs.value.find((t) => t.id === tabId);
  if (!tab) return;

  const leaves = getAllLeaves(tab.root);
  const busyLeaf = leaves.find((l) => l.busy);
  if (busyLeaf) {
    const ok = await confirmClose(busyLeaf.title);
    if (!ok) return;
  }
  const dirtyLeaf = leaves.find((l) => l.leafType === "editor" && isLeafDirty(l));
  if (dirtyLeaf) {
    const ok = await confirmClose(dirtyLeaf.title, "unsaved");
    if (!ok) return;
  }

  // A leaf shown in its own window goes with the tab — the window would
  // otherwise keep showing a dead terminal or a stopped chat.
  leaves.forEach((l) => { if (popouts.isPopped(l.id)) popouts.bringBack(l.id); });
  leaves.forEach(rememberClosed);

  // Explicitly kill PTYs so the daemon drops them (not a detach — user closed the
  // tab). Editor/diff leaves have no PTY — skip them. AWAIT each kill: fire-and-forget
  // raced app-quit — if the user closed a tab then quit before the daemon processed
  // the kill, the session survived alive and reattached+replayed its ring buffer on
  // next launch ("old session in a new terminal"). Awaiting guarantees the kill lands
  // before we drop the tab and re-persist.
  await Promise.all(
    leaves
      .filter((l) => l.leafType !== "editor" && l.leafType !== "diff" && l.leafType !== "chat")
      .map((l) => {
        const p = invoke("kill_pty", { id: l.id }).catch(() => {});
        unregisterLeafListeners(l.id);
        historyStore.clear(l.id);
        return p;
      }),
  );
  // Chat leaves have no PTY — stop their adapter/CLI on explicit close instead.
  leaves.filter((l) => l.leafType === "chat").forEach(stopChatSession);

  const idx = tabs.value.findIndex((t) => t.id === tabId);
  tabs.value.splice(idx, 1);

  // Persist NOW rather than waiting on the reactive watcher's next tick — same
  // app-quit race: the SQLite DELETE+INSERT must land so the closed tab can't be
  // restored on next launch.
  persist();

  if (activeTabId.value === tabId && tabs.value.length > 0) {
    const newTab = tabs.value[Math.max(0, idx - 1)];
    activateTab(newTab.id);
  }
}

// A phone shows one pane of a split tab, full size: the focused one if it is
// in this tab, else the first. Hiding the rest gives their XTerms a zero box,
// which their fit skips, so the PTY grid is left alone.
function phoneLeafId(tab: Tab): number {
  const leaves = getAllLeaves(tab.root);
  return leaves.find((l) => l.id === focusedLeafId.value)?.id ?? leaves[0].id;
}

function isTabSplit(tab: Tab): boolean {
  return tab.root.type === 'split';
}

// Explicit teardown of a chat leaf's backend adapter/CLI. Called ONLY on user
// close (closeTab/closePane) — ClaudeChat.onBeforeUnmount deliberately no longer
// stops the proc, so a background remount can't kill a live agent. Transport is
// per-session; a wrong-map stop is a harmless no-op, but resolve it to be clean.
// Closing a thread archives it (kills the process, keeps the row): restore
// filters archived sessions out of `sessionsForWs`, so it won't resurrect as an
// open tab on the next launch, but it stays reachable from the Archived shelf.
function stopChatSession(leaf: Leaf) {
  if (leaf.chatId == null) return;
  // The chat is going away for good, so the session's listeners have nothing
  // left to feed — this is the one place they are torn down (lib/chatSession.ts
  // otherwise keeps them for the running turn behind an unmounted view).
  dropChatSession(leaf.chatId);
  chatsStore.archive(leaf.chatId);
}

// ⌘⇧T (App.vue) reopens these. Terminals and chats only — editor/diff/browser
// leaves are reachable again from where they were opened.
function rememberClosed(leaf: Leaf) {
  if (leaf.leafType === "chat") {
    if (leaf.chatId != null) pushClosedView({ kind: "chat", wsId: props.workspaceId, chatId: leaf.chatId });
  } else if (!leaf.leafType || leaf.leafType === "terminal") {
    pushClosedView({ kind: "terminal", wsId: props.workspaceId, cmd: leaf.initialCmd, cwd: leaf.cwd });
  }
}

async function closePane(leafId: number) {
  const tab = tabs.value.find((t) => findLeaf(t.root, leafId));
  if (!tab) return;
  const leaves = getAllLeaves(tab.root);
  if (leaves.length === 1) {
    await closeTab(tab.id);
    return;
  }
  const leaf = findLeaf(tab.root, leafId);
  if (leaf?.busy) {
    const ok = await confirmClose(leaf.title);
    if (!ok) return;
  }
  if (leaf?.leafType === "editor" && isLeafDirty(leaf)) {
    const ok = await confirmClose(leaf.title, "unsaved");
    if (!ok) return;
  }
  if (popouts.isPopped(leafId)) popouts.bringBack(leafId);
  if (leaf) rememberClosed(leaf);
  if (leaf?.leafType === "chat") {
    stopChatSession(leaf);
  } else if (leaf && leaf.leafType !== "editor" && leaf.leafType !== "diff") {
    // Await the kill (see closeTab) so it lands before re-persist / app-quit.
    await invoke("kill_pty", { id: leafId }).catch(() => {});
    unregisterLeafListeners(leafId);
    historyStore.clear(leafId);
  }
  const newRoot = removeLeaf(tab.root, leafId)!;
  tab.root = newRoot;
  persist();
  if (focusedLeafId.value === leafId) {
    const remaining = getAllLeaves(newRoot);
    focusedLeafId.value = remaining[0].id;
    nextTick(() => xtermRefs.get(remaining[0].id)?.focus());
  }
}

function focusActive() {
  xtermRefs.get(focusedLeafId.value)?.focus();
}

function onKeydown(e: KeyboardEvent) {
  if (wsStore.active?.id !== props.workspaceId) return;
  // ⌃1-9 tab switch — a range, so not part of the rebindable registry.
  if (e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
    e.preventDefault();
    const idx = parseInt(e.key) - 1;
    const wsTabs = tabsStore.tabsByWs[props.workspaceId] ?? [];
    if (wsTabs[idx]) activateTab(wsTabs[idx].id);
    return;
  }
  // Jump to first unread (review) tab in THIS workspace; App.vue's handler
  // covers the cross-workspace case when there's none here.
  if (keys.matches(e, "unread")) {
    const reviewTab = tabs.value.find((t) => tabStatus(t) === "review");
    if (reviewTab) {
      e.preventDefault();
      activateTab(reviewTab.id);
    }
    return;
  }
  const actions: Record<string, () => void> = {
    newTab: () => addTab(),
    closePane: () => fileViewerStore.workspace(props.workspaceId).visible
      ? closeActiveEditor()
      : closePane(focusedLeafId.value),
    splitH: () => splitFocused("terminal", "h"),
    popOut: () => popOutLeaf(),
    splitV: () => splitFocused("terminal", "v"),
    // On the welcome screen this workspace is hidden; App.vue owns that panel.
  };
  for (const cmd of keys.inScope("terminal")) {
    if (actions[cmd.id] && keys.matches(e, cmd.id)) {
      e.preventDefault();
      actions[cmd.id]();
      return;
    }
  }
}

// A Sidebar selection changes the active terminal/chat id. Files are a
// temporary overlay, so return to the selected thread without discarding the
// session-only file tabs or touching the high-impact activateTab() path.
watch(
  () => tabsStore.activeByWs[props.workspaceId],
  (active, previous) => {
    if (active !== previous) fileViewerStore.hide(props.workspaceId);
  },
);

// ── persistence ─────────────────────────────────────────────────────────────

function allLeaves(): Leaf[] {
  return tabs.value.flatMap((t) => getAllLeaves(t.root));
}

// Flipped once onMounted has finished reading the saved tabs. Until then any
// tab mutation (e.g. a chat request that arrives mid-mount) would persist a
// list that doesn't include the not-yet-restored rows, wiping them.
let restored = false;

function persist() {
  if (!restored) return;
  // Editor leaves have no PTY — don't persist them as bogus pty rows. Restoring
  // open editors on restart is a follow-up.
  const payload: PersistedTab[] = allLeaves()
    .filter((l) => l.leafType !== "editor" && l.leafType !== "chat")
    .map((l) => ({
    title: l.title,           // live meaningful title (agent-set, command name, …)
    default_title: l.defaultTitle,  // "Terminal N" fallback
    initial_cmd: l.initialCmd ?? null,
    pty_id: l.id,
    cwd: l.cwd ?? null,
    session_id: l.sessionId ?? null,
    branch: branchSnapshotFor(l.id) ?? null,
  }));
  invoke("save_terminal_tabs", { workspaceId: props.workspaceId, tabs: payload });
}

// Include title, defaultTitle, and sessionId so any of those changes triggers a save.
watch(
  () => allLeaves().map((l) => `${l.id}|${l.title}|${l.defaultTitle}|${l.sessionId ?? ""}`).join(","),
  persist,
);

// ── sidebar mirror ──────────────────────────────────────────────────────────
// Push tab summaries to the shared store so the Sidebar can list terminals
// nested under this workspace, and react to clicks coming back from it.

function chatSessionOf(t: Tab) {
  return tabIsChat(t) ? chatsStore.sessions.find((s) => s.id === (t.root as Leaf).chatId) : undefined;
}

// Branch shown in the Sidebar is a snapshot taken the first time each tab is
// synced, not the workspace's live branch — otherwise every tab silently
// re-labels itself as the repo moves on to a new branch. Cache is per-tab-id
// and never overwritten once set.
const tabBranchSnapshot = new Map<number, string>();
function branchSnapshotFor(tabId: number): string | undefined {
  if (!tabBranchSnapshot.has(tabId)) {
    const ws = wsStore.workspaces.find((w) => w.id === props.workspaceId);
    const live = ws?.worktree_branch || gitStore.branchByWs[props.workspaceId];
    if (live) tabBranchSnapshot.set(tabId, live);
  }
  return tabBranchSnapshot.get(tabId);
}

/** Icon key for the agent behind a tab: the chat's provider, else the provider
 *  matched from a launched agent's command. Undefined = plain terminal. */
function tabAgentIcon(t: Tab): string | undefined {
  const chat = chatSessionOf(t);
  if (chat) return providersStore.byId(chat.agentKind)?.icon;
  if (!tabIsAgent(t)) return undefined;
  const cmd = getAllLeaves(t.root)[0]?.initialCmd ?? "";
  return cmd ? providersStore.byId(providerIdForCommand(cmd))?.icon : undefined;
}

function tabSettled(t: Tab): boolean {
  return tabIsChat(t)
    ? chatsStore.isSettled(chatsStore.sessions.find((s) => s.id === (t.root as Leaf).chatId))
    : isTabSettled(props.workspaceId, t.id);
}

function threadStatus(t: Tab): { status: TermStatus; settled: boolean } {
  const ownStatus = tabStatus(t);
  const settled = tabSettled(t);
  if (!tabIsChat(t)) return { status: ownStatus, settled };
  const childStatuses = chatsStore.childrenOf((t.root as Leaf).chatId!)
    .map((child) => child.status ?? "idle");
  return threadAttentionSummary(ownStatus, childStatuses, settled);
}

function syncStore() {
  // Same hazard as persist(): a sync that runs before the restore has added the
  // chat tabs pushes a list missing them, and setTabs prunes the activity stamps
  // of every key it doesn't see — so yesterday's threads came back stamped "now".
  if (!restored) return;
  tabsStore.setTabs(
    props.workspaceId,
    tabs.value.map((t) => {
      const { status, settled } = threadStatus(t);
      return {
        id: t.id,
        title: tabTitle(t),
        isAgent: tabIsAgent(t),
        isChat: isChat(t),
        busy: getAllLeaves(t.root).some((l) => l.busy),
        status,
        leafCount: getAllLeaves(t.root).length,
        round: Math.max(0, ...getAllLeaves(t.root).map((l) => l.round ?? 0)),
        sessionId: getAllLeaves(t.root)[0]?.sessionId,
        chatId: tabIsChat(t) ? (t.root as Leaf).chatId : undefined,
        // A manually/automatically settled parent must return to the live list
        // while one of its children is blocked on the user. Once resolved, the
        // parent's original settle decision naturally takes over again.
        settled,
        agentIcon: tabAgentIcon(t),
        model: chatSessionOf(t)?.model ?? getAllLeaves(t.root)[0]?.model,
        // Chat threads snapshot their own branch at creation (persisted in
        // config.json with the session — see claudeChats.create); plain
        // terminal/agent tabs use the per-tab cache backed by SQLite.
        branch: chatSessionOf(t)?.branch ?? branchSnapshotFor(t.id),
      };
    }),
  );
  tabsStore.setActive(props.workspaceId, activeTabId.value);
}

watch([tabs, activeTabId, focusedLeafId], syncStore, { deep: true });
// A sub-agent has no top-level tab/leaf of its own, so its phase cannot trigger
// the deep `tabs` watcher above. Mirror only the child fields that affect the
// parent thread's derived attention status.
watch(
  () => chatsStore.sessions
    .filter((session) => session.parentChatId)
    .map((session) => `${session.id}:${session.parentChatId}:${session.status ?? "idle"}:${session.archivedAt ?? ""}`)
    .join(","),
  syncStore,
);
// Settle is toggled outside this component's own reactive tree (localStorage-
// backed ref for terminal/agent tabs, settledOverride for chats) — neither
// mutates `tabs`, so the sidebar mirror needs its own trigger or it only
// updates on the next unrelated tab change.
watch(
  () => [settledTabKeys.value.join(","), chatsStore.sessions.map((s) => `${s.id}:${s.settledOverride ?? ""}`).join(",")],
  syncStore,
);

// A tab can be created before the 60s git sweep has ever filled branchByWs
// for this workspace; catch it up once that first value lands, so it still
// gets a real snapshot instead of permanently missing one.
watch(() => gitStore.branchByWs[props.workspaceId], syncStore);

watch(activeTabId, (id) => {
  const tab = tabs.value.find((candidate) => candidate.id === id);
  if (!tab) return;
  if (tabIsChat(tab)) lastChatTabId.value = id;
  else lastTerminalTabId.value = id;
});

// Sync chat session status + title → leaf so the Sidebar dot, tab-bar dot,
// and tab label stay live. Chat leaves have no PTY events, so both must flow from the store.
watch(
  () => chatsStore.sessions.map((s) => ({ id: s.id, status: s.status, title: s.title })),
  (sessions) => {
    for (const sess of sessions) {
      for (const tab of tabs.value) {
        const leaf = getAllLeaves(tab.root).find(
          (l) => l.leafType === "chat" && l.chatId === sess.id,
        );
        if (!leaf) continue;
        if (leaf.status !== (sess.status ?? "idle")) {
          leaf.status = sess.status ?? "idle";
        }
        if (sess.title && leaf.title !== sess.title) {
          leaf.title = sess.title;
        }
      }
    }
  },
  { deep: true },
);

// A thread created anywhere else — the phone, the tray panel, the CLI, another
// window — reaches this store through chats-changed, but tabs were only minted
// by the mount-time restore, so it stayed invisible until a reload. Adopt it as
// a background tab (no activate: someone else's thread must not grab the view).
// Same set the restore opens, minus side chats (they live in the Right Panel).
// Only chats this Terminal never held a tab for: a closed tab's chat is still
// unarchived for a moment (archive() awaits the stop first) and must not come back.
const knownChats = new Set<number>();
function adoptNewChats() {
  if (!restored || localOpens > 0) return;
  for (const t of tabs.value) for (const l of getAllLeaves(t.root)) if (l.chatId != null) knownChats.add(l.chatId);
  for (const s of chatsStore.sessionsForWs(props.workspaceId)) {
    if (s.kind === "side" || knownChats.has(s.id)) continue;
    knownChats.add(s.id);
    const id = nextPtyId();
    tabs.value.push({ id, root: { type: "leaf", id, title: s.title, defaultTitle: s.title, isAgent: false, busy: false, status: "idle", leafType: "chat", chatId: s.id } });
  }
}
watch(() => chatsStore.sessionsForWs(props.workspaceId).map((s) => s.id).join(","), adoptNewChats);

// Seeing the active tab again clears any "review" badge it earned while hidden.
// Both triggers route through `seeActiveTab`, which re-checks the full view
// state — switching workspace, or coming back to the tabs from the dashboard or
// the welcome composer. Gating on `uiStore.viewingTabs` (not just the mode) is
// what keeps a tab behind the composer from being marked seen unseen.
function seeActiveTab() {
  if (!uiStore.viewingTabs || wsStore.active?.id !== props.workspaceId) return;
  if (!document.hasFocus()) return;
  const tab = tabs.value.find((t) => t.id === activeTabId.value);
  if (tab) markTabSeen(tab);
}

watch(() => wsStore.active?.id, seeActiveTab);
watch(() => uiStore.viewingTabs, seeActiveTab);

// Requests arrive through a single shared slot. A workspace the sidebar just
// switched to has no mounted Terminal yet (or is still restoring), so the watch
// never fires for it — onMounted replays the pending request. The nonce guard
// keeps that replay from re-running one this instance already handled.
let handledNonce = 0;

// A chat tab's numeric id is re-minted (nextPtyId(), shared with real PTYs)
// every time Terminal (re)creates it — on restore, or after `openClaudeChat`
// reopens an archived thread — so a tabId snapshotted before that no longer
// names the same thread. Resolve by the stable chatId when the request has
// one; only fall back to the raw tabId for non-chat tabs (real PTYs, whose id
// IS their identity for the life of the process).
function resolveActivateTarget(req: { tabId?: number; chatId?: number }): Tab | undefined {
  if (req.chatId != null) {
    return tabs.value.find((t) => getAllLeaves(t.root).some((l) => l.chatId === req.chatId));
  }
  return tabs.value.find((t) => t.id === req.tabId);
}

function applyTabRequest(req: typeof tabsStore.request) {
  if (!req || req.wsId !== props.workspaceId || req.nonce === handledNonce) return;
  // An activate for a tab that hasn't been restored yet stays unhandled, so the
  // onMounted replay picks it up once the tab list exists.
  const activateTarget = req.action === "activate" ? resolveActivateTarget(req) : undefined;
  if (req.action === "activate" && !activateTarget) return;
  handledNonce = req.nonce;
  if (req.action === "activate" && activateTarget) activateTab(activateTarget.id);
  else if (req.action === "add") {
    const leaf = addTab(req.cmd || undefined, {
      cwd: req.cwd || undefined,
      resultToken: req.resultToken || undefined,
      background: req.background,
    });
    // Report the id back so a control-API spawn can return it to the caller.
    tabsStore.fulfillAdd(req.nonce, leaf.id);
  }
  else if (req.action === "close" && req.tabId != null) closeTab(req.tabId);
  else if (req.action === "reorder" && req.fromIdx != null && req.toIdx != null) {
    reorderTabs(req.fromIdx, req.toIdx);
  }
  else if (req.action === "openGit") openGitTab();
  else if (req.action === "popout" && req.tabId != null) {
    const tab = tabs.value.find((t) => t.id === req.tabId);
    const leaves = tab ? getAllLeaves(tab.root) : [];
    const leaf = leaves.find((l) => l.id === focusedLeafId.value) ?? leaves[0];
    if (leaf) popOutLeaf(leaf.id);
  }
  else if (req.action === "openChat") openClaudeChat(req.chatId, req.agentId, undefined, req.initialPrompt, req.initialImages, req.model);
  else if (req.action === "rename" && req.tabId != null && req.title != null) {
    const tab = tabs.value.find((t) => t.id === req.tabId);
    if (tab) getAllLeaves(tab.root).forEach((l) => { l.title = req.title!; });
  }
}

watch(() => tabsStore.request, applyTabRequest);

// Coming back to the window counts as seeing the active tab. Without this a turn
// that finished while the app was in the background left its "review" badge up
// until the user clicked away and back — the ws/mode watchers below only fire on
// a switch, and returning to an already-active tab is neither.
function onWindowFocus() {
  seeActiveTab();
}

onMounted(async () => {
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("focus", onWindowFocus);

  // Both calls tolerate failure: an unhandled rejection here aborts the whole
  // hook, and everything below it — including the chat-thread restore and the
  // sidebar sync — silently never runs. That is how a single flaky bridge call
  // (a `wails dev` reload racing the runtime websocket) made every thread in
  // the workspace disappear.
  const [saved, daemonSessions] = await Promise.all([
    invoke<PersistedTab[]>("list_terminal_tabs", { workspaceId: props.workspaceId })
      .catch((e) => { console.warn("[terminal] list_terminal_tabs failed, restoring no terminals", e); return [] as PersistedTab[]; }),
    invoke<DaemonSession[]>("list_pty_sessions").catch(() => [] as DaemonSession[]),
  ]);

  // Build set of alive PTY ids from daemon for quick lookup
  const alivePtys = new Set(daemonSessions.filter((s) => s.alive).map((s) => s.pty_id));

  // Advance the global pty-id counter past EVERY id the daemon still knows about
  // (alive or not) AND every saved tab — not just saved tabs. A tab closed in a
  // past session leaves its PTY in the daemon but drops out of `saved`; if the
  // counter only cleared the saved max, a fresh tab could be handed that orphan's
  // id and `create_pty` would re-attach to the dead/closed session instead of
  // starting clean. Done unconditionally so a workspace with no saved tabs but
  // live orphan sessions still can't collide.
  // Exclude the legacy offset id-space (>= 1_000_000) left behind by the removed
  // Mission Control feature: an old daemon session in that range would otherwise
  // shove fresh tab ids up into it. Anything below MC_RANGE_START is a normal tab.
  const MC_RANGE_START = 1_000_000;
  const maxDaemonId = daemonSessions.reduce(
    (m, s) => (s.pty_id != null && s.pty_id < MC_RANGE_START ? Math.max(m, s.pty_id) : m),
    0,
  );
  const maxSavedId = saved.reduce((m, s) => Math.max(m, s.pty_id ?? 0), 0);
  initPtyCounter(Math.max(maxSavedId, maxDaemonId));

  if (saved.length) {
    saved.forEach((s) => {
      // Use saved pty_id when the session is alive in daemon, otherwise get fresh id
      const useSavedId = s.pty_id != null && alivePtys.has(s.pty_id);
      // Auto-resume Claude if PTY is dead but we have a session_id.
      // Pattern: `claude --resume <id>` — picks up the conversation where it left off.
      const resumeCmd =
        !useSavedId &&
        s.session_id &&
        /\bclaude\b/.test(s.initial_cmd ?? "")
          ? `claude --resume ${s.session_id}`
          : undefined;
      const leaf = makeLeaf(resumeCmd, {
        cwd: s.cwd ?? undefined,
        id: useSavedId ? s.pty_id! : undefined,
      });
      // Alive in the daemon: nothing to spawn, so a hidden one needs no mount.
      leaf.ptyReady = useSavedId;
      // Restore the "Terminal N" base title (defaultTitle), then the live title.
      // Old rows with no default_title fall back to the auto-generated counter name.
      leaf.defaultTitle = s.default_title || leaf.defaultTitle;
      // Restore the live meaningful title (agent-set, command name, …).
      // Falls back to defaultTitle if not saved (old rows / first-run).
      leaf.title = s.title || leaf.defaultTitle;
      if (s.session_id) leaf.sessionId = s.session_id;
      if (s.branch) tabBranchSnapshot.set(leaf.id, s.branch);
      const tab: Tab = { id: leaf.id, root: leaf };
      tabs.value.push(tab);
      registerLeafListeners(leaf.id);
    });
    if (!activeTabId.value) activateTab(tabs.value[0].id);
  }

  // Restore chat tabs saved from the previous session. The sessions themselves
  // arrive behind configReady — reading before that resolves finds none of them
  // and silently drops every chat thread.
  await configReady;
  // The sessions ARE the threads — thread = chat = tab, with no separate
  // "which tabs were open" list to fall out of sync (a stale empty one used to
  // hide every thread on restart).
  //
  // Nothing is skipped here any more. There used to be a skip —
  // `!s.claudeSessionId && !s.messageCount`,
  // meant for "never-used blanks left by older builds" — and it was asking a
  // question those two fields cannot answer: a brand-new chat looks exactly
  // like an abandoned one. It hid every chat the user created and did not
  // immediately talk to (visible until the next restart, then gone), and it
  // hid every chat created from the phone, which by definition has no session
  // id and no messages yet. An empty thread showing up empty is correct;
  // clutter is what `isSettled` is for, and an untouched one settles on its
  // own after 3 quiet days (Go's settled_since).
  for (const s of chatsStore.sessionsForWs(props.workspaceId)) {
    openClaudeChat(s.id);
  }

  restored = true;
  adoptNewChats(); // a chat that landed while the restore awaited
  ready.value = true;
  persist(); // the restore may have renumbered dead PTYs; save the ids we settled on
  syncStore();
  // Replay a request that landed while this Terminal was mounting/restoring —
  // e.g. the sidebar clicking a tab of a workspace that wasn't open yet.
  restoring = false;
  applyTabRequest(tabsStore.request);
  // Then address what is actually on screen. A request naming a tab that no
  // longer exists (closed, or re-minted with no known chat) never resolves, and
  // the route kept pointing at it over an empty host — the phone's black screen.
  const shown = tabs.value.find((t) => t.id === activeTabId.value) ?? tabs.value[0];
  if (shown) activateTab(shown.id);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("focus", onWindowFocus);
  leafUnlisteners.forEach((fns) => fns.forEach((fn) => fn()));
  leafUnlisteners.clear();
  tabsStore.clear(props.workspaceId);
});

// Activate the tab containing ptyId and focus that leaf.
function focusLeaf(ptyId: number) {
  for (const tab of tabs.value) {
    const leaf = findLeaf(tab.root, ptyId);
    if (leaf) {
      activeTabId.value = tab.id;
      nextTick(() => {
        focusedLeafId.value = ptyId;
        xtermRefs.get(ptyId)?.focus();
      });
      return;
    }
  }
}

// Refit every mounted xterm — called when the pane is re-shown after a mode
// switch, where a hidden (display:none) fit could have settled at 0 size.
function refitAll() {
  xtermRefs.forEach((x) => x?.refit?.());
}

// Un-scramble every mounted xterm: clear the renderer atlas + full redraw.
function repaintAll() {
  xtermRefs.forEach((x) => x?.repaint?.());
}

// ID of the focused agent leaf — used to drive agent-specific controls.
const activeAgentLeafId = computed((): number | null => {
  const tab = tabs.value.find((t) => t.id === activeTabId.value);
  if (!tab) return null;
  const leaf = findLeaf(tab.root, focusedLeafId.value) ?? getFirstLeaf(tab.root);
  return leaf.isAgent ? leaf.id : null;
});


function splitPane(direction: "h" | "v" = "h") {
  splitFocused("terminal", direction);
}

const reviewSubject = computed(() => {
  const leaf = locateLeaf(focusedLeafId.value)?.leaf;
  if (!leaf || leaf.leafType === "editor" || leaf.leafType === "diff" || leaf.leafType === "browser") return "";
  if (leaf.leafType !== "chat" && !leaf.isAgent) return "";
  return leaf.leafType === "chat" && leaf.chatId ? `chat:${leaf.chatId}` : `pty:${leaf.id}`;
});

async function sendReviewNotes(markdown: string): Promise<boolean> {
  const subject = reviewSubject.value;
  if (!subject) return false;
  try {
    const id = Number(subject.split(":")[1]);
    // chat_submit, not chat_send: a running turn gets the notes queued, not steered in.
    if (subject.startsWith("chat:")) await invoke("chat_submit", { chatId: id, text: markdown, images: [], clientId: newClientId() });
    else await invoke("write_pty", { id, data: Array.from(new TextEncoder().encode(markdown + "\n")) });
    return true;
  } catch { return false; }
}

defineExpose({ reviewSubject, sendReviewNotes, addTab, splitPane, spawnAgent, adoptPty, openDiffInTab, openFileInTab, insertContext, focusLeaf, openClaudeChat, openBrowserTab, openGitTab, refitAll, repaintAll });
</script>

<style scoped>
/* ── Tab drag feedback: pseudo-element indicator, kept as plain CSS ──────── */
.tab.dragging { opacity: 0.4; }
.tab.drag-over { background: color-mix(in srgb, var(--accent) 12%, transparent); }
.tab.drag-over::before {
  content: "";
  position: absolute;
  left: 0;
  top: 4px;
  bottom: 4px;
  width: 2px;
  border-radius: 2px;
  background: var(--accent);
}

/* ── TransitionGroup FLIP move + fade phase classes ───────────────────── */
.tab-move-move { transition: transform .22s cubic-bezier(.2, .8, .2, 1); }
.log-fade-enter-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.log-fade-enter-from  { opacity: 0; transform: translateY(-4px); }
.log-fade-leave-active { transition: opacity 0.15s ease; position: absolute; }
.log-fade-leave-to    { opacity: 0; }

/* ── Tab-label flash keyframe (flags a leaf that just wrote output) ──────── */
@keyframes tab-flash-anim {
  0%   { color: var(--accent); }
  50%  { color: var(--accent); opacity: 0.4; }
  100% { color: inherit; }
}
.tab-flash { animation: tab-flash-anim 0.6s ease-out; }


/* ── Focused-pane ring: pseudo-element overlay so it never affects layout ── */
.pane.focused::after {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  border: 1px solid var(--accent);
  opacity: 0.35;
  z-index: 1;
}
</style>
