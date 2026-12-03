import { seedSubagentSettings, type SubagentLaunchSettings } from "@/lib/subagentProfiles";
import { ref, computed } from "vue";
import { defineStore } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import type { TermStatus } from "@/lib/terminalStatus";
import { useProvidersStore, chatTransportFor, type ChatTransport } from "@/stores/providers";
import { useWorkspaceStore } from "@/stores/workspace";
import { useGitStore } from "@/stores/git";
import { configReady, getConfig, setConfig, migrateFromLocalStorage, onConfigChanged } from "@/lib/config";
import { listen } from "@tauri-apps/api/event";
import { appTransport, cachedRead } from "@/lib/wailsCompat/core";
import { forgetChatSettings } from "@/lib/chatSettings";
import { dropChatSession } from "@/lib/chatSession";
import { childrenOf as childrenOfSessions, allChildrenOf as allChildrenOfSessions } from "@/stores/chatTree";
import { parseTurnNeeds, type TurnNeeds } from "@/lib/turnNeeds";
import { retrying } from "@/lib/retrying";

export interface ClaudeSession {
  id: number;
  workspaceId: number;
  claudeSessionId: string; // captured from stream-json system/init
  title: string;
  busy: boolean;
  messageCount: number;
  // Mirrors the terminal-tab status model so chats show the same dots/bell in the
  // Sidebar. "permission" = blocked on an allow/deny decision (amber + bell).
  status?: TermStatus;
  // Set when the user manually renames the tab — prevents auto-title from overwriting.
  pinnedTitle?: boolean;
  // Which agent backs this chat — a chatAgents store id (default 'claude').
  agentKind?: string;
  // Native provider runtime or a generic Agent Client Protocol adapter.
  transport?: ChatTransport;
  // Model id this chat is currently running (mirrored from the composer's
  // picker) — badged in the Sidebar next to the agent icon.
  model?: string;
  // Set when the chat was archived (soft-hidden, process stopped, reversible via
  // unarchive). null/undefined means it's a normal, listed session.
  archivedAt?: number | null;
  // Manual override of the computed "settled" (no attention needed) bucket —
  // "settled" pins it settled even mid-run, "active" pins it active even once
  // idle. Cleared back to auto (undefined) whenever a new turn starts (see sync()).
  settledOverride?: "settled" | "active" | null;
  // Last time anything happened on this chat (message, status/title change) —
  // the reference point for the days-of-inactivity auto-settle threshold.
  lastActivityAt?: number;
  // Branch checked out when the chat was created — a snapshot, not live.
  branch?: string;
  // The thread that spawned this sub-agent. Undefined for a normal thread; a
  // sub-agent lives in the Right Panel and is filtered out of the Sidebar.
  parentChatId?: number;
  // When the parent took this sub-agent's result (wait_result/collect_results);
  // 0/undefined = not yet. Server-owned, never written back by this store.
  collectedAt?: number;
  // Launch settings on the chat row (docs/plans/006-chat-runtime.md). Server-
  // owned like collectedAt: SaveChats never writes them. Nothing reads them yet.
  effort?: string;
  permissionMode?: string;
  profileId?: string;
  appendSystemPrompt?: string;
  // When auto-sleep stopped the idle process (src-wails/chatsleep.go); the
  // next send wakes it. Server-owned like collectedAt.
  sleptAt?: number;
  // One-line session recap (src-wails/chatrecap.go). Server-owned like collectedAt.
  recap?: string;
  // "side" = a side chat of parentChatId (src-wails/chatside.go), not a
  // sub-agent. Server-owned like collectedAt.
  kind?: "side";
  // Snoozed until this unix ms (src-wails/chatsnooze.go): settled until then,
  // Go wakes it. Server-owned like collectedAt — write via snooze().
  snoozedUntil?: number;
  // A usage limit failed the last turn; it resets at this unix ms, and Go
  // resumes the chat then when limitResumeAt is set (src-wails/chatlimit.go).
  // Server-owned like collectedAt — write via chat_limit_arm / _dismiss.
  limitResetAt?: number;
  limitResumeAt?: number;
  // Linked pull request (src-wails/chatpr.go): number, URL and the glyph's
  // last known state. Server-owned like collectedAt — write via chat_link_pr.
  prNumber?: number;
  prUrl?: string;
  prState?: "open" | "draft" | "merged" | "closed";
  // The last turn's end_turn (src-wails/chatturnneeds.go): what it needs from
  // the user. Server-owned like collectedAt; cleared when the next turn starts.
  turnNeeds?: TurnNeeds;
  // A turn cut by the network or a restart, carrying on by itself once back
  // (src-wails/chatnetresume.go). Server-owned like collectedAt.
  netWaitAt?: number;
  netWaitReason?: "network" | "restart";
  // Thread attention, computed by Go (src-wails/chatattention.go) — never
  // derived here. settledSince: unix ms from which the thread is settled
  // (0 = not by any rule); needsYou / saidDone: the last end_turn's needs.
  settledSince?: number;
  needsYou?: boolean;
  saidDone?: boolean;
  // Hibernating (chathibernate.go): sub-agents it waits on, 0 = not. Gate on !inFlight.
  waitingOn?: number;
}

/**
 * Whether a chat needs no more attention right now. The rule (snooze, manual
 * pin, a pending ask, 3 quiet days) is Go's — `settledSince` on the row
 * (src-wails/chatattention.go, shared with the iOS app); this adds only what
 * is live here: work in flight is never settled. `now`-injected so the 3-day
 * flip happens on this clock with no event.
 */
export function settledFor(s: ClaudeSession | undefined, now: number): boolean {
  if (!s) return false;
  if (s.busy || s.status === "running" || s.status === "waiting" || s.status === "permission") return false;
  const since = s.settledSince ?? 0;
  return since > 0 && now >= since;
}

/**
 * The chat LIST lives in SQLite and Go owns it (src-wails/chats.go). There is
 * no `chatSessions` key and no `chatIdCounter` any more: both clients were
 * rewriting the whole of config.json, so the desktop saving a font preference
 * could revert a chat the phone had just created — and the reverted counter
 * then handed the next desktop chat the phone's id and its running CLI.
 *
 * `chatActiveByWs` deliberately STAYS in config.json. Which chat is selected
 * is per-device, exactly like the seen-at receipts: the desktop being on chat
 * 78 says nothing about what the phone should be showing.
 */
const ACTIVE_KEY = "chatActiveByWs";
const ACTIVE_LEGACY_KEY = "burrow.claude.active";

/** Wire shape of src-wails/chats.go's Chat. */
interface ChatRow {
  id: number;
  workspace_id: number;
  title: string;
  pinned_title: boolean;
  claude_session_id: string;
  message_count: number;
  agent_kind: string;
  transport: string;
  model: string;
  branch: string;
  settled_override: string;
  archived_at: number;
  last_activity_at: number;
  parent_chat_id: number;
  // Read-only: Go sets it (wait_result/collect_results) and SaveChats ignores it.
  collected_at?: number;
  // Read-only launch settings, same rule as collected_at.
  effort?: string;
  permission_mode?: string;
  profile_id?: string;
  append_system_prompt?: string;
  slept_at?: number;
  recap?: string;
  kind?: string;
  snoozed_until?: number;
  limit_reset_at?: number;
  limit_resume_at?: number;
  pr_number?: number;
  pr_url?: string;
  pr_state?: string;
  turn_needs?: string;
  net_wait_at?: number;
  net_wait_reason?: string;
  // Computed by Go (chatattention.go), read-only.
  settled_since?: number;
  needs_you?: boolean;
  said_done?: boolean;
  waiting_on?: number;
}

/**
 * Auto-sleep stopped this chat's process and nothing has woken it. The status
 * check covers a wake whose `chats-changed` this client skipped as its own echo.
 */
export function chatAsleep(session: Pick<ClaudeSession, "sleptAt" | "status"> | undefined): boolean {
  return !!session?.sleptAt && !["running", "waiting", "permission"].includes(session.status ?? "");
}

// The one place the column names and the client's field names meet. `busy`
// and `status` are absent from the row on purpose — busy was always persisted
// as false, and the status IS the phase.
function sessionFromRow(r: ChatRow): ClaudeSession {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    title: r.title,
    pinnedTitle: r.pinned_title || undefined,
    claudeSessionId: r.claude_session_id,
    messageCount: r.message_count,
    agentKind: r.agent_kind || undefined,
    transport: (r.transport || undefined) as ChatTransport | undefined,
    model: r.model || undefined,
    branch: r.branch || undefined,
    settledOverride: (r.settled_override || null) as ClaudeSession["settledOverride"],
    archivedAt: r.archived_at || null,
    lastActivityAt: r.last_activity_at || undefined,
    parentChatId: r.parent_chat_id || undefined,
    collectedAt: r.collected_at || undefined,
    effort: r.effort || undefined,
    permissionMode: r.permission_mode || undefined,
    profileId: r.profile_id || undefined,
    appendSystemPrompt: r.append_system_prompt || undefined,
    sleptAt: r.slept_at || undefined,
    recap: r.recap || undefined,
    kind: r.kind === "side" ? "side" : undefined,
    snoozedUntil: r.snoozed_until || undefined,
    limitResetAt: r.limit_reset_at || undefined,
    limitResumeAt: r.limit_resume_at || undefined,
    prNumber: r.pr_number || undefined,
    prUrl: r.pr_url || undefined,
    prState: (r.pr_state || undefined) as ClaudeSession["prState"],
    turnNeeds: parseTurnNeeds(r.turn_needs),
    netWaitAt: r.net_wait_at || undefined,
    netWaitReason: (r.net_wait_reason || undefined) as ClaudeSession["netWaitReason"],
    settledSince: r.settled_since ?? 0,
    needsYou: !!r.needs_you,
    saidDone: !!r.said_done,
    waitingOn: r.waiting_on ?? 0,
    busy: false,
  };
}

function rowFromSession(s: ClaudeSession): ChatRow {
  return {
    id: s.id,
    workspace_id: s.workspaceId,
    title: s.title ?? "",
    pinned_title: !!s.pinnedTitle,
    claude_session_id: s.claudeSessionId ?? "",
    message_count: s.messageCount ?? 0,
    agent_kind: s.agentKind ?? "",
    transport: s.transport ?? "",
    model: s.model ?? "",
    branch: s.branch ?? "",
    settled_override: s.settledOverride ?? "",
    archived_at: s.archivedAt ?? 0,
    last_activity_at: s.lastActivityAt ?? 0,
    parent_chat_id: s.parentChatId ?? 0,
  };
}
const TURNS_KEY = "chatTurns";
const TURNS_LEGACY_KEY = "burrow.claude.turns";
const RULES_KEY = "chatPermissionRules";
const RULES_LEGACY_KEY = "burrow.claude.permRules";

export interface TurnEvent {
  ts: number;
  inputTokens: number;
  outputTokens: number;
}

const WINDOW_MS = 5 * 60 * 60 * 1000; // 5 hours

/**
 * Whether a sync() patch is real thread activity — a turn starting or a new
 * message — as opposed to the bookkeeping (session id, title, agent kind,
 * status settling) that a restore replays for every chat it restores.
 */
export function isActivitySync(
  prev: Pick<ClaudeSession, "status" | "messageCount" | "busy">,
  patch: Pick<Partial<ClaudeSession>, "status" | "messageCount" | "busy">,
): boolean {
  if (patch.status === "running" && prev.status !== "running") return true;
  // A count that grows while idle is a view catching up (opening a chat folds
  // lines it streamed unwatched), not new activity — stamping it "now" made
  // merely clicking a thread jump its project to the top of the sidebar.
  if (!(patch.busy ?? prev.busy)) return false;
  return patch.messageCount !== undefined && patch.messageCount > (prev.messageCount ?? 0);
}

  export const useClaudeChatsStore = defineStore("claudeChats", () => {
  const sessions = ref<ClaudeSession[]>([]);
  const activeByWs = ref<Record<number, number>>({});
  const turns = ref<TurnEvent[]>([]);
  // "Allow always" rules — opaque match keys (e.g. "Bash:git" or "Write").
  // Matched against the key(s) derived from an incoming can_use_tool request.
  const permissionRules = ref<string[]>([]);

  /**
   * Load (or re-load) the shared chat list.
   *
   * MERGES rather than replaces: a re-load triggered by `chats-changed` must
   * not discard the live `status` (chatAttention's) or an in-flight `busy`
   * for a chat that is only being re-read. Rows the server no longer has are
   * dropped, because that is what a delete on the other client looks like
   * from here.
   */
  let reloadGen = 0;
  // False while `sessions` is only the paired device's cached picture: persist()
  // upserts every held row, and a days-old cached row written back would undo
  // what happened since (un-archive, an old claude_session_id, a stale title).
  let liveLoaded = false;
  async function reload() {
    // Calls run concurrently server-side, so replies can arrive out of order:
    // an older list landing last would drop a chat a newer one already showed.
    const gen = ++reloadGen;
    // A paired device paints the last list it saw while the socket opens.
    if (!sessions.value.length) sessions.value = (cachedRead<ChatRow[]>("list_chats") ?? []).map(sessionFromRow);
    let rows: ChatRow[];
    try {
      // The socket may still be reopening (wake from sleep, core restart): a single failed
      // read used to leave the list empty until the next chats-changed or a restart.
      rows = await retrying(() => invoke<ChatRow[]>("list_chats"));
    } catch {
      return; // no backend (browser-only dev) — leave whatever is loaded
    }
    if (gen !== reloadGen) return;
    liveLoaded = true;
    const next: ClaudeSession[] = [];
    for (const row of rows) {
      const existing = sessions.value.find((s) => s.id === row.id);
      if (existing) {
        // Keep the live-only fields this store owns; take the rest from the
        // row, which is the shared truth.
        const { busy, status } = existing;
        Object.assign(existing, sessionFromRow(row), { busy, status });
        next.push(existing);
      } else {
        next.push(sessionFromRow(row));
      }
    }
    sessions.value = next;
    pruneActiveByWs();
  }

  // Writes this client has in flight. A `chats-changed` while one is
  // outstanding is our OWN echo: reloading on it would be a round trip per
  // save, and sync() saves on every message a streaming turn produces.
  let selfWrites = 0;

  void reload();
  // Both clients follow this, so a chat created anywhere appears everywhere
  // without a reload — which is the whole reason the list moved out of a file
  // each client rewrote wholesale.
  // Only a SAVE can be our echo: a create/delete from another client landing
  // while one of our saves is in flight must still reload, and one always is
  // while a turn streams.
  // ponytail: another client's save inside our save window is still skipped;
  // tag saves with a client id if that ever matters.
  void listen<{ save?: boolean } | null>("chats-changed", (e) => {
    if (selfWrites > 0 && e.payload?.save) return;
    void reload();
  });
  // A resync means events were lost (phone asleep, ring overrun) — any
  // chats-changed among them included.
  try {
    appTransport().onResync(() => void reload());
  } catch {
    // not paired / no backend (tests, browser-only dev)
  }

  configReady.then(() => {
    migrateFromLocalStorage(ACTIVE_LEGACY_KEY, ACTIVE_KEY);
    activeByWs.value = getConfig<Record<number, number>>(ACTIVE_KEY, {});

    migrateFromLocalStorage(TURNS_LEGACY_KEY, TURNS_KEY);
    turns.value = getConfig<TurnEvent[]>(TURNS_KEY, []);

    migrateFromLocalStorage(RULES_LEGACY_KEY, RULES_KEY);
    permissionRules.value = getConfig<string[]>(RULES_KEY, []);

    // Rules (Settings can clear them) and the turn log are written back whole,
    // so another window's change must land here before our next write.
    // chatActiveByWs is not followed: it is this window's own selection.
    onConfigChanged((key) => {
      if (key === TURNS_KEY || key === "*") turns.value = getConfig<TurnEvent[]>(TURNS_KEY, []);
      if (key === RULES_KEY || key === "*") permissionRules.value = getConfig<string[]>(RULES_KEY, []);
    });
  });

  function addPermissionRule(key: string) {
    if (!key || permissionRules.value.includes(key)) return;
    permissionRules.value.push(key);
    setConfig(RULES_KEY, permissionRules.value);
  }
  function hasPermissionRule(keys: string[]): boolean {
    return keys.some((k) => permissionRules.value.includes(k));
  }
  function clearPermissionRules() {
    permissionRules.value = [];
    setConfig(RULES_KEY, []);
  }

  /**
   * Write the chat rows this client holds, plus the per-device selection.
   *
   * `save_chats` is an upsert that never deletes, so this cannot remove a
   * chat another client created between our last read and this write — the
   * failure that made a phone-created chat vanish. Deletion is explicit
   * (`delete_chat`, from remove()).
   */
  function persist() {
    setConfig(ACTIVE_KEY, activeByWs.value);
    if (!liveLoaded) return;
    selfWrites++;
    void invoke("save_chats", { chats: sessions.value.map(rowFromSession) })
      .catch(() => {
        // Best effort, same contract setConfig had. The next persist retries
        // with the latest state, and `chats-changed` re-reads either way.
      })
      .finally(() => {
        selfWrites--;
      });
  }

  // Threads only: a sub-agent (`parentChatId` set) is reached through
  // `childrenOf`, never listed here. This is the chokepoint every caller in
  // this file and Terminal.vue's tab restore go through, so a sub-agent
  // cannot show up as a sibling tab or a sibling Sidebar entry of the thread
  // that spawned it.
  function sessionsForWs(workspaceId: number): ClaudeSession[] {
    return sessions.value.filter((s) => s.workspaceId === workspaceId && !s.archivedAt && !s.parentChatId);
  }

  function childrenOf(parentChatId: number): ClaudeSession[] {
    return childrenOfSessions(sessions.value, parentChatId);
  }

  // Threads only, same reasoning as sessionsForWs: archive() cascades onto a
  // thread's children, and an archived sub-agent must not show up as a
  // sibling entry in the Archived shelf either.
  function archivedSessionsForWs(workspaceId: number): ClaudeSession[] {
    return sessions.value
      .filter((s) => s.workspaceId === workspaceId && !!s.archivedAt && !s.parentChatId)
      .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  }

  /** Drop any saved selection that is not a live THREAD of its workspace.
   *
   *  `activeSession` filters sub-agents out, so a slot holding one resolves to
   *  `undefined` — and every caller reads that as "nothing selected here".
   *  `ensureSession` then falls back to `existing[0]`, which is why a stale
   *  entry made clicking a thread land on the workspace's FIRST one instead.
   *  A spawn used to write children here (fixed where create() assigns), but
   *  the value it already wrote lives on in config.json until something
   *  removes it — deleted chats leave the same wreckage. */
  function pruneActiveByWs() {
    let changed = false;
    for (const [wsKey, chatId] of Object.entries(activeByWs.value)) {
      const wsId = Number(wsKey);
      const ok = sessions.value.some((s) => s.id === chatId && s.workspaceId === wsId && !s.parentChatId);
      if (!ok) {
        delete activeByWs.value[wsId];
        changed = true;
      }
    }
    if (changed) setConfig(ACTIVE_KEY, activeByWs.value);
  }

  function activeSession(workspaceId: number): ClaudeSession | undefined {
    const activeId = activeByWs.value[workspaceId];
    // Never a sub-agent: the active slot is the workspace's THREAD (see
    // setActive's guard below). Filtered here too in case `activeByWs` was
    // written before this field existed or by a future bug.
    return sessions.value.find((s) => s.id === activeId && s.workspaceId === workspaceId && !s.parentChatId);
  }

  // Create and activate a new session for this workspace.
  /**
   * Create a chat. Async because the id comes from the DATABASE now —
   * a client inventing its own is how two clients ended up handing the same
   * id to two different chats, one of which then adopted the other's running
   * CLI process.
   */
  async function create(
    workspaceId: number,
    opts?: { agentKind?: string; parentChatId?: number; launchSettings?: SubagentLaunchSettings },
  ): Promise<ClaudeSession> {
    const agentKind = opts?.agentKind ?? 'claude';
    const transport: ChatTransport =
      (() => { const a = useProvidersStore().byId(agentKind); return a ? chatTransportFor(a) : (agentKind === 'claude' ? 'claude-cli' : 'acp'); })();
    const ws = useWorkspaceStore().workspaces.find((w) => w.id === workspaceId);
    // Read HEAD now, don't trust the cache: `branchByWs` is only refreshed on
    // mount and by the 60s PR sweep, so a chat started right after a checkout
    // was recorded on the PREVIOUS branch — the thread said "main" while its
    // own composer said the feature branch. This is the branch it STARTED on;
    // the sidebar shows the workspace's current one.
    const git = useGitStore();
    if (ws?.path && !ws.worktree_branch) await git.ensureBranch(workspaceId, ws.path);
    const branch = ws?.worktree_branch || git.branchByWs[workspaceId] || undefined;
    // Threads-only numbering: a sub-agent must not push the next thread's
    // number up, and its own title comes from the caller (e.g. the spawning
    // verb), not this counter.
    const row = await invoke<ChatRow>("create_chat", {
      chat: rowFromSession({
        id: 0, // ignored — CreateChat assigns it
        workspaceId,
        claudeSessionId: "",
        title: `Chat ${sessionsForWs(workspaceId).length + 1}`,
        busy: false,
        messageCount: 0,
        agentKind,
        transport,
        lastActivityAt: Date.now(),
        branch,
        parentChatId: opts?.parentChatId,
      }),
    });

    const session = sessionFromRow(row);
    if (opts?.launchSettings) seedSubagentSettings(session.id, opts.launchSettings);
    sessions.value.push(session);
    // A sub-agent is never the workspace's selected THREAD — it lives in the
    // Right Panel. Writing it here would go around setActive's guard (this
    // assignment is direct, not a call), which is exactly how a spawn left
    // `chatActiveByWs` pointing at a child.
    if (!session.parentChatId) {
      activeByWs.value[workspaceId] = session.id;
      // Only the per-device selection needs writing — the row is already in
      // the database, and a save_chats here would be a redundant round trip.
      setConfig(ACTIVE_KEY, activeByWs.value);
    }
    return sessions.value[sessions.value.length - 1];
  }

  // Ensure at least one session exists for this workspace; return active.
  async function ensureSession(workspaceId: number): Promise<ClaudeSession> {
    const existing = sessionsForWs(workspaceId);
    if (existing.length === 0) return create(workspaceId);
    const active = activeSession(workspaceId);
    if (active) return active;
    activeByWs.value[workspaceId] = existing[0].id;
    persist();
    return existing[0];
  }

  function setActive(workspaceId: number, sessionId: number) {
    // A sub-agent lives in the Right Panel; it is never the workspace's chat.
    if (sessions.value.find((s) => s.id === sessionId)?.parentChatId) return;
    activeByWs.value[workspaceId] = sessionId;
    persist();
  }

  async function remove(id: number, seen: Set<number> = new Set()): Promise<void> {
    const s = sessions.value.find((x) => x.id === id);
    if (!s) return;
    // parent_chat_id rides SaveChats' last-writer-wins path (see chats.go's
    // comment), so two clients racing writes to it can leave a genuine
    // cycle on disk (A's parent is B, B's parent is A) — a `seen` guard is
    // what stops that from recursing forever instead of relying on the
    // shape of the data being a tree.
    if (seen.has(id)) return;
    seen.add(id);
    // A thread's sub-agents go with it — ALL of them, archived included
    // (allChildrenOf, not childrenOf: an already-archived child still needs
    // its row deleted and its listeners dropped, or it's a session/
    // chatSession left dangling with no row behind it until the next
    // reload). Go cascades the ROWS; the processes are ours to stop, because
    // which stop verb applies depends on the transport.
    for (const child of allChildrenOfSessions(sessions.value, id)) await remove(child.id, seen);
    // The chat is gone, so its stream session must go with it — otherwise its
    // listeners outlive it (they are deliberately kept across an unmount).
    dropChatSession(id);
    await invoke(s.transport === "claude-cli" ? "claude_stop" : s.transport === "codex-app-server" ? "codex_stop" : "acp_stop", { id }).catch(() => {});
    // Explicit delete: save_chats never removes, so a row only goes when
    // somebody says so — which is what stops a stale client from deleting a
    // chat it simply had not heard about yet.
    await invoke("delete_chat", { id }).catch(() => {});
    sessions.value = sessions.value.filter((x) => x.id !== id);
    // Hard delete — drop this chat's per-chat model / effort / permission mode /
    // ACP selections too, so config.json doesn't accumulate dead ids. (archive()
    // deliberately does NOT: an archived chat can be unarchived with its picks.)
    forgetChatSettings(id);
    // If removed was active, fall back to first remaining for that ws.
    if (activeByWs.value[s.workspaceId] === id) {
      const remaining = sessionsForWs(s.workspaceId);
      if (remaining.length) activeByWs.value[s.workspaceId] = remaining[0].id;
      else delete activeByWs.value[s.workspaceId];
    }
    persist();
  }

  // Soft-hide: stop the process like remove(), but keep the row (and its
  // history) so it can be found again in the Archived shelf and unarchived.
  async function archive(id: number, seen: Set<number> = new Set()): Promise<void> {
    const s = sessions.value.find((x) => x.id === id);
    if (!s) return;
    // Same cycle guard as remove() — see its comment.
    if (seen.has(id)) return;
    seen.add(id);
    // Same reasoning as remove(): an archived thread whose helpers keep
    // running is not archived. allChildrenOf, not childrenOf, for the same
    // reason as remove() — an already-archived child (a no-op archive() call
    // below) still needs its process killed if somehow
    // still alive.
    for (const child of allChildrenOfSessions(sessions.value, id)) await archive(child.id, seen);
    await invoke(s.transport === "claude-cli" ? "claude_stop" : s.transport === "codex-app-server" ? "codex_stop" : "acp_stop", { id }).catch(() => {});
    s.archivedAt = Date.now();
    if (activeByWs.value[s.workspaceId] === id) {
      const remaining = sessionsForWs(s.workspaceId);
      if (remaining.length) activeByWs.value[s.workspaceId] = remaining[0].id;
      else delete activeByWs.value[s.workspaceId];
    }
    persist();
  }

  // Reverses archive(); does NOT restart the process — the caller (chat
  // reopen) is responsible for that, same as opening any other existing chat.
  function unarchive(id: number) {
    const s = sessions.value.find((x) => x.id === id);
    if (!s) return;
    s.archivedAt = null;
    persist();
  }

  function settle(id: number) {
    const s = sessions.value.find((x) => x.id === id);
    if (!s) return;
    s.settledOverride = "settled";
    s.settledSince = 1; // optimistic: our own save's chats-changed is skipped
    persist();
    // Manual settle only: stop the process now (Go refuses unless the phase is settled).
    void invoke("chat_sleep", { chatId: id }).catch(() => {});
  }

  // `prev` (archive Undo) puts back the state from before settle() instead of pinning it active.
  function unsettle(id: number, prev?: Pick<ClaudeSession, "settledOverride" | "settledSince">) {
    const s = sessions.value.find((x) => x.id === id);
    if (!s) return;
    s.settledOverride = prev ? prev.settledOverride : "active";
    s.settledSince = prev ? prev.settledSince : 0;
    persist();
    if (s.snoozedUntil) snooze(id, 0); // "Move back to active" wins over a snooze
  }

  // until 0 = unsnooze. Optimistic; Go's chats-changed re-reads the row.
  function snooze(id: number, until: number) {
    const s = sessions.value.find((x) => x.id === id);
    if (!s) return;
    s.snoozedUntil = until || undefined;
    if (until) s.settledSince = 1; // an unsnooze waits for Go's re-read (chat_snooze emits chats-changed)
    void invoke("chat_snooze", { chatId: id, untilMs: until }).catch(() => {});
  }

  function isSettled(s: ClaudeSession | undefined): boolean {
    return settledFor(s, Date.now());
  }

  // Turn event tracking for 5-hour usage window.
  function recordTurn(inputTokens: number, outputTokens: number) {
    const now = Date.now();
    turns.value.push({ ts: now, inputTokens, outputTokens });
    // Prune events older than 5h to keep storage small.
    turns.value = turns.value.filter((t) => now - t.ts < WINDOW_MS);
    setConfig(TURNS_KEY, turns.value);
  }

  const turnsInWindow = computed(() => {
    const now = Date.now();
    return turns.value.filter((t) => now - t.ts < WINDOW_MS);
  });

  const windowTokens = computed(() => {
    return turnsInWindow.value.reduce((acc, t) => acc + t.inputTokens + t.outputTokens, 0);
  });

  // Earliest turn in window — resets when no turns remain.
  const windowStart = computed(() => {
    const wt = turnsInWindow.value;
    return wt.length ? wt[0].ts : null;
  });

// Called by ClaudeChat.vue to sync live state back.
  function sync(id: number, patch: Partial<Pick<ClaudeSession, "busy" | "messageCount" | "claudeSessionId" | "title" | "status" | "agentKind" | "transport">>) {
    const s = sessions.value.find((x) => x.id === id);
    if (!s) return;
    // A fresh turn starting is real reactivation — drop any settle/unsettle pin
    // so the next done/review transition auto-settles again instead of being
    // stuck (mirrors t3code clearing settledOverride on a system-triggered unsettle).
    if (patch.status === "running" && s.settledOverride) s.settledOverride = null;
    // Only a real turn is activity. Bumping on EVERY sync meant a restart —
    // which syncs each chat's session id / title / status as it restores —
    // restamped every thread to now, so yesterday's threads all read "Last
    // activity now". Same rule setModel already states for itself.
    const isActivity = isActivitySync(s, patch);
    if (isActivity) {
      s.lastActivityAt = Date.now();
      // ponytail: fresh activity = not settled until Go's next row says when
      // (its 3-day clock restarts from this save; our own echo is skipped).
      s.settledSince = 0;
    }
    Object.assign(s, patch);
    if (isActivity || patch.claudeSessionId !== undefined || patch.title !== undefined || patch.messageCount !== undefined || patch.agentKind !== undefined || patch.transport !== undefined) {
      persist();
    }
  }

  // Mirror the chat's live model id for the Sidebar badge. Deliberately NOT
  // sync() — a model mirror is not activity and must not bump lastActivityAt.
  function setModel(id: number, model: string) {
    const s = sessions.value.find((x) => x.id === id);
    if (!s || s.model === model) return;
    s.model = model;
    persist();
  }

  // Sessions whose workspace is currently in ws.opened — used by App.vue for keep-alive mounting.
  // The caller filters by opened workspace ids.
  const allSessions = computed(() => sessions.value);

  return {
    sessions,
    activeByWs,
    allSessions,
    turns,
    turnsInWindow,
    windowTokens,
    windowStart,
    recordTurn,
    sessionsForWs,
    childrenOf,
    archivedSessionsForWs,
    activeSession,
    create,
    reload,
    ensureSession,
    setActive,
    remove,
    archive,
    unarchive,
    settle,
    unsettle,
    snooze,
    isSettled,
    sync,
    setModel,
    permissionRules,
    addPermissionRule,
    hasPermissionRule,
    clearPermissionRules,
  };
});
