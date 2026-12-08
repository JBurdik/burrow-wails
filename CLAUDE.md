# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **This branch (`rewrite/go-wails`) has replaced the Rust/Tauri backend with Go/Wails v3** (migrated from v2 — `docs/plans/007-wails-v3.md`).
> Everything below describing `src-tauri/`, Tauri commands, and the Rust event/plugin
> machinery documents the **old** backend (still accurate on `main`) — treat it as an
> architectural reference for *what the Go backend needs to replicate*, not as current
> code on this branch. The actual Go backend lives in `src-wails/`; see its
> command surface across `*.go` files there (one file per subsystem: `workspace.go`,
> `agents.go`, `lsp.go`, etc.) and `src/lib/wailsCompat/` for how the
> unmodified `src/` Vue frontend is wired to it. Progress/remaining-gaps status:
> `~/.claude/plans/ahoj-pros-mt-el-by-distributed-glade.md`.

# Dictionary
- RP = Right pannel


## What this is

**Burrow** — a desktop app (macOS-first) that wraps real PTYs in a multi-workspace IDE shell, designed to run AI coding agents (Claude Code, Aider, Codex, etc.) side-by-side in terminal tabs. The product name is **Burrow**; the repo/package name is `agentic-ide`.

Stack: Vue 3 + Pinia + xterm.js frontend, Go/Wails v3 backend (`src-wails/`), SQLite for persistence.

## Commands

```bash
# Frontend-only dev (browser, no Wails window)
pnpm dev

# Full native dev (Wails window, hot-reload)
just dev            # cd src-wails && wails3 task dev

# Type-check + production build
pnpm build          # vue-tsc + vite build
just build          # full native bundle (frontend + `wails3 task package`)

# Go only
cd src-wails && go build ./...
cd src-wails && go test ./...
```

Tests: `pnpm test` (vitest, no DOM env). `just` (Justfile task runner, `brew install just`) drives dev/build/release; see `justfile`.

## Architecture

### Frontend (`src/`)

**Pinia stores** are the backbone — components talk to stores, not each other:

| Store | Owns |
|-------|------|
| `workspace` | List of workspaces (SQLite-backed via Wails bindings), which one is active, which are "opened" (PTYs kept alive) |
| `terminalTabs` | Lightweight mirror of each workspace's tab list for the Sidebar; the real Terminal component is source of truth |
| `agents` | Configurable agent presets (command, args, shortcut, color) persisted to `localStorage` |
| `ui` | Settings panel open/close, font + scale preferences (persisted to `localStorage`). **Not** the view state — `mode`/`welcomeVisible`/`viewingTabs` are computed from the route |
| `terminal` | Legacy simple terminal store (mostly superseded by XTerm.vue) |
| `fileTree` | File tree state for the sidebar |
| `git` | Git status / diff for the right panel |

**Component hierarchy:**
```
App.vue
  TitleBar
  Settings (overlay)
  Sidebar              ← workspace list + nested tab list from terminalTabs store
  [resize handle]
  Terminal             ← one per opened workspace (kept mounted, hidden when inactive)
    TerminalSplitView  ← manages split panes
      XTerm.vue        ← wraps xterm.js, owns PTY lifecycle via Wails bindings
  [resize handle]
  RightPanel           ← file tree + git panel
  Spotlight            ← ⌘P command palette
```

**Key keyboard shortcuts:** `⌘,` settings, `⌘P` spotlight.

### View state = the URL (`src/router.ts`)

`/` welcome composer · `/ws/:wsId` a workspace's tabs · `/ws/:wsId/tab/:tabId`
one tab · `/dashboard` · catch-all → `/`. Hash history (no server behind the
Wails asset scheme), memory history outside a browser so store tests can import
the module.

**There is no `<router-view>`.** `App.vue` reads the route and shows the surface
itself, because the terminal host must stay mounted across every route —
re-attaching a PTY replays the daemon ring buffer into a re-fitted xterm and
corrupts the scrollback. Two guarded watchers in `App.vue` keep route and
workspace/tab stores in step. Navigation is how you focus something: `focus_tab`
pushes `/ws/:id/tab/:pty`, clicking a tab `replace`s the same shape.

This replaced `ui.mode` + a tri-state `ui.welcomeOpen`, which every new piece of
code had to remember to consult — and one that forgot is how a tab behind the
welcome composer counted as "watched". Plan + rationale (incl. what was taken
from `pingdotgg/t3code` and what deliberately was not):
`docs/plans/003-view-state-routes.md`.

> **Full rationale for every subsystem below lives in `docs/architecture.md`** — why each thing is
> built this way and which bug it prevents. Read the matching section there before changing one.

### The chat list is shared state (`src-wails/chats.go`)

Chats are a SQLite table Go owns (`chats`), not a blob in `config.json` — two writers
(desktop + `RemoteCreateChat`) on one whole-file-overwrite blob lost creations and reverted
`chatIdCounter`. Load-bearing: **`INTEGER PRIMARY KEY AUTOINCREMENT`** (ids are referenced by
`chat_stream`, `chat_messages`, `pty_phase` — recycled rowids would hand a new chat a dead one's
transcript); **`SaveChats` upserts and never deletes** (a stale client can't remove a row it never
heard of; removal is explicit `DeleteChat`); `chats-changed` event. No `busy`/`status` columns — the
status **is** the phase (`pty_phase`, key `chat:<id>`).

`parent_chat_id` makes a sub-agent belong to a thread: Sidebar filters on `!parentChatId`, RP's
Sub-agents surface uses `childrenOf(sessions, activeChatId)`, `DeleteChat` cascades to children.
Depth capped at **one level**, derived server-side (`chatIsSubagent`), never trusted from the request.
A settled, seen, **collected** (`collected_at`, read-only on `Chat`) sub-agent is auto-archived after
30 min by `chatAttention`'s desktop sweep (`subagentArchivable` in `chatTree.ts`) — client-side because
"watching" is client-side. No Archived shelf for sub-agents: it just leaves the RP list.

**Titles** (`chattitle.go`): a top-level thread's first prompt (`chatSendBody`'s `first`) renames a row still at
"Chat N" / "Chat N (phone)" to a heuristic, then async to `GenerateChatTitle` — both conditional UPDATEs (title unchanged,
not pinned), so every door (desktop, tray, phone, CLI) gets one and a rename wins. `SaveChats` never lets a default title
overwrite a real one (a client still holding "Chat N" saves per streamed message).

**Snooze** (`chatsnooze.go`): `chats.snoozed_until` (unix ms, 0 = none, read-only on the wire) keeps a chat
in Settled until then (`settledFor`); `ChatSnooze` / `chat_snooze` sets or clears it, and `chatScheduleLoop`'s
sweep wakes it — clears the column and the settle pin, bumps `last_activity_at`, emits `chat-snooze-woke`
(`chatAttention` drops the receipt and notifies). Presets: `src/lib/snoozePresets.ts`.

**Linked PR** (`chatpr.go`): `chats.pr_number` / `pr_url` / `pr_state` (open|draft|merged|closed, read-only on the
wire; the forge is the workspace's). `forgePrCreate` auto-links a created PR to the calling chat (`pr_create` verb →
`callerChat`) else to every unarchived chat on that workspace whose `branch` is the head or empty; `chat_link_pr`
(`#N` / URL, refused if the URL is another repo's) / `chat_unlink_pr` from ThreadDetailsCard's PR row. Unlink writes a
`chat_pr_dismissed` tombstone that auto-link respects and a manual link clears. No polling: `chat_pr_refresh` when the
card opens, `chat_prs_refresh(cwd)` after a push from `git.push`; Sidebar rows show the state glyph.

**End of turn** (`chatturnneeds.go`, `internal/control/verbs_turn.go`, `TurnNeedsCard.vue`, from threadbear's `end_turn`): the
`end_turn` verb/MCP tool (local, caller chat) stores what the turn needs as JSON in `chats.turn_needs` (read-only on the
wire, `remoteDenied` for the setter) — `needs` you|nothing, `asks` (question + ≤ 6 options, each `{label, description}` or a bare string — stored as `options` + parallel `details` + `suggested`), `next` (≤ 3
follow-ups). `applyChatPhase` clears it on the **transition into flight** (not on every Running line: the call is made
mid-turn). AgentChat shows the card only while not busy: Needs you = buttons / Something else, one ask at a time, sent
with the composer text through **`chat_answer_turn(chatId, picks, extra, clientId)`** (`chatanswerturn.go`): clients send
only picks (`[{index, options?, text?}]`; Done card = the picked `next`), Go validates them against the stored card, adds
kept run replies, composes the one message (`composeTurnAnswer`, table-tested) and submits it like `chat_submit` (+ the composer's `images`); the reply's `text` = the composed message, which becomes the client's **echo** (preview first; `answerTurn` in `chatSession.ts`, iOS `AppModel.answerTurn`), and offline it is **held** in the outbox as an answer item (`answer: {picks, extra}`, delivered via `chat_answer_turn` with the same clientId — `heldCall` / `OutboxItem.call`; a changed card is a refusal: marked, never retried); Done = Archive + follow-ups + **loose ends**
(`chat_loose_ends`: uncommitted files, commits on no remote, open PR, sub-agents in flight, pending check-ins — Go's own
checks, never the agent's word). **Run on the card:** an ask's `run` (checked by `control.RunCommandProblem`: no
control / bidi / zero-width chars, ≤ 8000) gets a Run button; `chat_run_ask(chatId, index)` runs the **stored** command
(never client text) once (`state` running → done + `exit` in the JSON, CAS on the row) via `/bin/sh -c` in the chat's
cwd, no stdin, 10 min, and `ChatQueueAdd`s the output as the user's reply. `runAskShell` (also schedule checks) runs
in its **own process group** and the deadline kills the group (+ `WaitDelay`) — killing only `sh` hung on a child holding
the pipe. Refused on an archived thread / missing folder; `resetInterruptedRuns` (startup) turns a `running` left by a
restart into `interrupted`, runnable again. **Quiet inbox:** `subagentArchivable`
archives a collected, done, non-side child whose end_turn said `nothing` with no `next` at once (no receipt, no 30 min)
— `subagentQuietCandidate` picks it, `chat_quiet_archivable` (Go) confirms no loose ends and ≤ 1 user message (nobody
wrote to it after its task). Loose ends' git is `untrustedGit` (fsmonitor/untracked cache/hooks off, no transport, no
`GIT_*` env, as threadbear's safe-git). ▶ on shell blocks types only into a terminal in **bracketed paste mode** whose
prompt doesn't still hold the last typed command (`termInputState`), else copies; no `console` blocks, ≤ 8000.
**Decisions** (`DecisionsList.vue`): every unarchived thread whose turn_needs is `you`, as its card, on top of the tray
panel's list and the phone's Threads screen (project chip filters it); an answer is `chat_queue_add` to that thread.
The rule lives in `claude-rule.md`; Codex/ACP see only the tool description. **Stop gate** (Claude chats only): every
chat starts with `--settings` holding one Stop hook, `burrow end-turn-gate` (`endTurnGateSettings`): a turn ending with
`turn_needs` still empty (`end_turn_pending` verb) is sent back **once** to call `end_turn`; `stop_hook_active` and every
error let it stop. Tested: without it Haiku skipped `end_turn` after AskUserQuestion and under "do nothing else" tasks.
The transcript hides plumbing calls — Go's fold sets `plumbing: true` on the row (`isPlumbingCall`, `chatfold.go`): a taken
`end_turn` / `end_turn_pending` and `ToolSearch` (Codex/ACP's titled `burrow: end_turn` too) — the card says what end_turn
said; a failed one stays. Rows folded before the flag are caught by the same rule in `transcriptRows.ts` / `Transcript.swift`.
end_turn is **once per turn** (a stored `turn_needs` = already called → refused) and its result carries `next_step`, an
instruction to write the reply now, after the call; an ask may be `multi` (checkboxes, answers joined with ", "); Codex
gets the rule in its AGENTS.md block (`codex-agents.md`). `pin` refuses a missing file and non-http(s) schemes;
Highlights' Files lists only review kinds (docs, pages, pictures, data — `isReviewFile`), every edit counts in Changes,
and Links skip code blocks and host-less URLs. **Order: `end_turn` first, the reply after it** (as threadbear does): told "reply, then end_turn", Opus wrote the reply
into its thinking, called the tool and showed only "Done." — the user never saw the answer. `Arg.Schema`
gives a verb arg a full JSON schema for MCP (the CLI passes it as a JSON string; `Params.JSON` reads both).

**Highlights** (`HighlightsSurface.vue`, RP surface `highlights`, `src/lib/chatHighlights.ts`, `chatpins.go`): one view
of what the open thread made — its open asks (local ticks only), **pins** (`pin` verb, local, caller chat: a path
resolved against `cwd` or an http(s) URL + note; table `chat_pins`, re-pin updates, ≤ 20, `chat-pins-changed`; wire
`chat_pins_list` / `chat_pin_remove`; DeleteChat drops them), files its tools wrote/edited, links and ```draft blocks (Slack / email / Jira / Teams / GitHub, drawn as they go out + Copy) in its replies
(pure projections of the **loaded** transcript window), a Changes row → Diff surface, and its sub-agents. Sections fold
(`burrow.highlights.folded`, global). Links: localhost → Browser surface, else the system browser. Files/links come from
the whole stored transcript (`load_chat_messages`, once per thread) merged with the live tail. `pin --show` emits
`chat-pin-show`: the RP opens it now if that thread is on screen, else when it next is (pending in memory). An `.html` file
opens drawn in the RP (`HtmlFileSurface`: `read_text_file` → `pageSrcdoc`, scripts in an opaque origin, no-network CSP;
Source flips to the editor, Preview back) — like `.md` files (`MarkdownDocSurface`).

**Options compare** (`src/lib/optionsBlock.ts`, `OptionsCompare.vue`, threadbear's review window): a closed ```options fence
`{question?, options:[{label, note?, media:[paths]}], current?:[paths]}` (image / video / `.html`, cwd-relative or absolute;
taught in the burrow-visuals skill) renders a thumbnail card; Compare opens WindowApp kind `options` (spec in the route,
one window per chat + spec hash), on the phone a full-screen overlay in AgentChat. ←/→ every shot, ↑/↓ option to option,
past the last all side by side; hold Space / Current = `current`; wheel/pinch zoom at the pointer, drag pans, ⌘0 /
double-click / Esc reset; HTML via `pageSrcdoc`. Media read through the existing `read_file_base64` / `read_text_file`
(no new surface). Send = `chat_submit` + clientId (window) / `sendMessage` (overlay): `Picked: B (label)` or `None of them: note`.

**Reply buttons** (`chatactions.go`, `src/lib/replyActions.ts`, threadbear's): an ```action block `{label, kind:
new_thread|send, brief, chat_id?}` in a reply renders as a button (closed fences only, numbered in document order — an
invalid block keeps its index, same in Go and TS). `chat_press_action(chatId, msgIndex, actionIndex)` — Go reads the
**stored** reply (never client text), claims `chat_action_presses` by INSERT/CAS (runs once; a `failed` press may retry),
applies `capabilityProblem` with the **writing** chat as caller at press time, then `spawnSubagent` (new_thread = a
sub-agent of the writer; refused from a sub-agent) or `ChatSubmit` (send), stores `result_chat_id`, emits
`chat-action-presses {chat_id, presses}`; `chat_action_presses` lists. Done = green ✓, click opens the thread. The
user's next `submit` to the writer gets `[Pressed: <label>]` lines appended (once, `reported`). Rewind / clear / delete
drop presses at ≥ the cut. iOS native: not rendered (stays a code block).

**Card reviewer** (`cardreview.go`, experiment `uiPrefs.cardReviewer`, off by default; plan 013, threadbear's): in a
**Claude** chat on **`acceptEdits`**, a `can_use_tool` line is **held** in the Claude line callback (`maybeHoldCard`) —
not in `chat_stream`, no `request.opened`, so the phase stays running — while `claude -p --tools ""` (empty temp dir, no
settings/MCP/session; `uiPrefs.cardReviewerModel`, default Opus) judges it against the chat's first / latest prompt.
`allow` → Go writes the `control_response` itself + a "✓ Allowed by the reviewer" receipt; anything else (ask, error,
timeout, input > 40 k / brief > 12 k) → a receipt with the reason, then the held line is emitted as it arrived. Never
reviewed (`cardNeverReviewed`): AskUserQuestion / ExitPlanMode and burrow verbs that spawn, schedule, move, or act on
another chat / tab; a request an "Always allow" rule covers (`cardRuleKeys` = TS `ruleKeys`). A `control_cancel_request`
during review drops the held card (`heldCards`).

**Hibernation** (`chathibernate.go`, experiment `uiPrefs.hibernation`, off by default; plan 013): a top-level thread whose
last end_turn said `nothing` while its own non-side sub-agents are in flight (none with a lower `permRank`, last activity
< 24 h) is **hibernating** — derived, never stored: `waiting_on` on every list_chats row (`fillWaitingOn`; clients gate it
on !inFlight, Sidebar / threadFeed put it in Working with "Waiting on N", never Inbox / Unread). `noticeDeliveries` holds a
non-failed completion while the parent hibernates; a failed or blocked one goes at once; the last sibling's delivery
carries every held one (`batchHeldNotices`, one turn, claimed / unclaimed together). A sub-agent's in-flight flip emits
`chats-changed` (`noteHibernationChange`). Not checked: git loose ends.

**Threads already on it** (`chatsamework.go`, threadbear's sameWork): a top-level thread's **first** Claude prompt is
compared (word overlap, `sameWorkTokens` / `sameWorkScore`, no model) with open top-level threads' title + recap + first
prompt, same repo boosted; ≤ 3 hits ride as a **hidden** extra text block on that prompt (`claudeSend(..., hidden)` —
never in `chat_stream`) telling the agent to `chat_read` them first, and a note row names them. Codex/ACP: not yet.

**PR → worktree + chat** (`ForgePrCheckout`, `src/lib/prCheckout.ts`): optional `forge.HeadFetcher` (`FetchRef(n)` —
GitHub/Gitea `pull/N/head`, GitLab `merge-requests/N/head`; Azure has none, `ForgeStatus.canCheckout` hides the action).
`forge_pr_checkout` fetches it from origin and passes the `FETCH_HEAD` sha to `CreateWorktree` (setup scripts run;
`resolveWorktreeBase` leaves a full sha alone); the client names the branch after the PR head, creates the chat, links
it (`#N`) and stores `Review / continue PR #N: <title>` as the composer draft — never sent. Doors: PullRequestsPanel
detail header, Spotlight and the welcome composer on a pasted PR URL / `#123` (`parsePrRef` in `prLinkInput.ts`).
Both unattended fetches (this PR head, `resolveWorktreeBase`'s `git fetch origin B`) run with `gitNoPromptEnv`
(`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`): nobody sees a credential prompt, so it must fail, not hang.

**Launch settings** (`effort`, `permission_mode`, `profile_id`, `append_system_prompt`, + `model`) are
columns too, **read-only on the wire** (SaveChats never writes them, like `collected_at`); backfilled once
from the per-device `config.json` keys (`chat_migrations` marker). `resolveClaudeLaunch` (`chatlaunch.go`)
resolves them + profile (`providers`) + project `claude_config_dir` into Claude start params at every start
(plan: `docs/plans/006-chat-runtime.md`).

### Chat runtime (`src-wails/chatruntime.go`, `chatspawn.go`, `src/lib/chatRuntime.ts`)

Every chat's process is Go's, keyed by chat id — **all three transports** (claude-cli, Codex app-server,
generic ACP); no mounted view needed (`spawn`, the phone, `chat_send` all work with the desktop closed).
`chat_send` **ensures the process itself** (start from the row + resume `claude_session_id` — Go captures it
from Claude `system/init` and from the ACP/Codex handshake; covers a send after `ReapIdle`), then sends; **`chat_warm`** = the same ensure without a send — AgentChat calls it on mounting a fresh thread (no session, no rows) so the CLI's startup overlaps typing, and `start_turn_audit`'s checkpoint is awaited inside `submit` *after* the echo; `chatSendBody` records the prompt (`chat-user`) + a running phase **before** the ensure (threadbear's startTurn), the transports skip their own record (`recordSentUserLine`), and a failed start/write emits a `turn.failed` marker so nothing waits on that turn; a
per-chat lock makes concurrent ensures one start. Codex/ACP resolve the row's `agent_kind` as a provider
instance (`resolveRPCLaunch`: binary, `transportArgs`, env, project `env_file` / `claude_config_dir`) and
then push the row's model / effort / permission mode into the fresh session — the **mode fails closed**
(Codex starts every thread in Auto). `chat_restart` / `chat_interrupt` (Claude
`interrupt` control request; Codex `turn/interrupt` + a 5 s still-running check; ACP and every refusal →
restart) / `chat_clear` (wipe `chat_messages` + `chat_stream` +
session id) all publish **`session.reset`** (stream kind `chat-runtime`, `{cleared}` for clear); the
`chatSession` reducer — same branch as `session.exited` — drops every pending request, closes the partial,
clears busy. **Steer** (`chat_steer`, `chatsteer.go`): a queued follow-up delivered INTO the running turn —
Claude = a plain stdin user line (the CLI picks it up at the next tool boundary, same turn, one `result`),
Codex = `turn/steer {expectedTurnId}`; generic ACP refuses. Only a `running` phase is steerable (a user line
would repaint a pending approval as running); a refusal leaves the message queued. **Side chat** (`chat_side_create`, `chatside.go`): `kind='side'`
child that **forks the parent's current session** on first start (Claude `--fork-session`, `resume_at="@latest"`;
Codex `thread/fork`; ACP refused) — parent untouched, not a sub-agent (`collect_results` / Sub-agents skip it).
**Review** (`review_changes`, `review.go`): new chat reviewing the workspace diff — Codex native `review/start`, else a
prompt. **Recap** (`chatrecap.go`): one-line `chats.recap` (read-only on the wire) via textgen after a live completed
turn, ≤ 1 per 2 min, Settings → General. **Transcript notes** (`publishSurfaceNote`): Go-written `chat-note` rows with a
`surface` (plan, changed files, Claude background tasks) that open the RP surface; live only — replays never derive
them again. Full rationale: `docs/architecture.md` → "Steer, side chats, review, recaps, transcript notes". **Rewind / fork** (`chatrewind.go`, Claude only — Codex/ACP refuse and the UI hides them):
`chat_rewind(id, index, text)` cuts the transcript before a user message (folded_ord jumps past every recorded
line, ords keep counting) and `chat_fork` copies it through that turn into a new row with the parent's session;
both park the cut's Claude record uuid (`ChatMessage.uuid`, stamped by the fold) in `chats.resume_at`, and the
next start adds the hidden `--resume-session-at <uuid> --fork-session` — the resumed session file is never
modified. The forked session's id (system/init) clears `resume_at`. `chat_set_launch_settings(id, patch)` writes the row and applies live — Claude via confirmed
`set_model` / `set_permission_mode` control requests, Codex/ACP via `AcpSetConfig` / `AcpSetMode` — else
restarts (`row_only` = record only). Process starters: `chatProcs` (`agentproc.Manager` / test fake) and
`App.rpcStarter` (nil = real `CodexStart`/`AcpStart`; tests register a session over a buffer).
`claude_start`/`claude_send`/`acp_start`/`codex_start`/`acp_send`/`codex_send`/`codex_interrupt` are in
`remoteDenied`; `remote_create_chat` only creates the row (Claude and Codex). **An ACP/Codex turn ends on a
Go-emitted `{"_burrow":"turn"[,"error"]}` marker** (→ `turn.completed` / `turn.failed`), written after the
response to the runtime's own `session/prompt` or Codex's terminal turn notification — the rpc id never
leaves Go, so there is no client-side prompt correlation any more.

**Auto-sleep** (`chatsleep.go`): a sweep (1 min) stops a live chat process whose phase is settled
(idle/done/failed/stale, no open ACP turn) and that had no activity for `uiPrefs.chatAutoSleepMinutes`
(Settings → General, default 60, 0 = off; read fresh from `config.json`). Activity = a send, a start,
any streamed line, or `chat_mark_active` — `chatAttention` pings it every minute for each chat on screen
while the window has focus, which is how "never sleep a watched chat" reaches Go. The row gets
`slept_at` (read-only on the wire; moon in Sidebar + composer); the next `chat_send` resumes and clears
it — opening a chat does not wake it. A **manual** settle (`settle()` in `claudeChats.ts` → `chat_sleep`) sleeps the chat immediately through the same `sleepChat` (same phase/open-turn guards, no idle window; unsettle does not wake it). It replaced `agentproc.ReapIdle`, which reaped on stdout silence
and so killed a CLI blocked on a permission prompt. PTY agent tabs are **not** slept: killing one loses the
TUI, and restoring it means relaunching `claude --resume <id>` into the same tab (not built).

**Worktree cleanup** (`worktreecleanup.go`): an hourly ticker removes worktrees by opt-in rules read fresh from
`uiPrefs` (Settings → General): `worktreeCleanupMerged` (pushed branch is an ancestor of `origin/<default>` after a
fetch, or the forge's PR for it merged and every commit is on a remote — also `git branch -D`s it) and
`worktreeCleanupInactive` + `worktreeCleanupInactiveDays` (default 14; no unarchived chats, no tab rows, no activity).
`worktreeProtected` beats every rule: dirty (incl. untracked) trees, a live chat process, a tab with a live PTY, the
active workspace (`burrow.open_workspaces.activeId`), a pinned chat (`sidebarPinnedChats`), < 1 h old; an unreadable
config skips the run. Pure verdict `worktreeCleanupVerdict` is table-tested. Removal = `removeWorktree` (non-forced,
workspace lock) + `DeleteWorkspace`; branch kept unless merged; `worktrees-cleaned` → summary toast. Settings'
**Preview** (`worktree_cleanup_preview`) evaluates both rules even while off; "Remove N" (`worktree_cleanup_now(ids)`)
re-checks each id before removing.

**Checkpoints** (`checkpoints.go`): a snapshot is `add -A` + `write-tree` into a throwaway `GIT_INDEX_FILE` seeded
from a **copy of the real index** (its stat cache is what keeps it fast). The copy **keeps the real index's mtime** —
git's racy-clean check only distrusts a stat-clean entry that is not older than the index file, so a fresh mtime made
a same-size, same-second edit look unchanged and the snapshot kept the old content
(`TestSnapshotTreeSeesSameSizeSameSecondEdit`).

**Sub-agent notices** (`chatsubagentnotice.go`): a sub-agent (`parent_chat_id`, not `kind='side'`) whose
turn ends (done/failed) or that enters `waiting_*` gets a row in `subagent_notices`, keyed per (child, turn /
blocked episode) — recorded in `emitChatLine` on the phase transition, delivered by the 15 s schedule sweep
(ahead of `chat_schedules`) into the **parent** via `ChatSend` only once the parent `chatSettled`. A completion
marks the child collected unless cut at 4000 chars. A notice goes ahead of the user's queued follow-ups
(`deliveryOrder`, below). Off with `uiPrefs.subagentAutoDeliver = false` (Settings → General).

**Submit door** (`chatsubmit.go`, ADR 0001 phase A): every client sends a typed message with
`chat_submit(chatId, text, images, clientId)` → `{sent, item?}` — Go decides **under the chat lock**: settled and an
empty queue → sent now (`chatSendLocked`), else queued + delivery kick. No client picks `chat_send` vs `chat_queue_add`
from its phase any more (both stay on the wire, additive). Steer stays explicit (`chat_steer`, optional `clientId`). The
`chat-user` stream line is JSON `{text, images, clientId}` (`encodeUserLine`; `decodeUserLine` still reads old plain-text
lines — a JSON-looking prompt without `"text"` stays a prompt); the fold puts `clientId` / images on the user row
(`ChatMessage.clientId`), and the client's **echo** is matched by it (desktop `chatProjection` adopts Go's id onto the
echo row; iOS `settleEchoes`, text only for rows without one). The id reaches the transport's user line through
`withSendingClientID` (held under the chat lock); `chat_queue.client_id` carries it to a delivered item.

**Queued follow-ups are Go's** (`chatqueue.go`, `chatdelivery.go`): a message typed while a turn runs goes to
SQLite `chat_queue` via `chat_submit` (or `chat_queue_add`) (`_list` / `_update` / `_remove` / `_reorder`; event
`chat-queue-changed` = the chat's whole queue). `chatSession` only mirrors it — **no client drain**, so it
drains with the desktop closed or the phone asleep; legacy `queued` transcript rows are migrated through
`chat_queue_add` on hydrate. Every Go-initiated send (notices, queue, schedules) goes through one pass,
`deliverPending`: pure `deliveryOrder` (notice → queue head → schedule), one item per settled chat per pass,
run by the 15 s sweep **and** kicked 300 ms after a turn settles (`emitChatLine`) or an item is queued into a
settled chat. Production send is `chatSendSettled` — re-checks `chatSettled` **under the chat lock**, so a
drain racing the user's own mid-start `ChatSend` returns `errChatBusy` instead of steering. An item is claimed
by being **deleted in the read's transaction**; a failed send re-inserts it at the head under its old id
(5 failures park the head until edited). **`clientId`** (optional last arg of `chat_submit` / `chat_steer` / `chat_send` /
`chat_queue_add`, `chatclientid.go` + `claimClientID`): an id already accepted for the chat (by any of them, only after
success; a duplicate in flight waits for the first) is a no-op success with the earlier outcome — a queued one returns the
earlier item. In memory (1 h TTL / 500 per chat), and on a miss Go checks the chat's `chat_queue` rows, last 200
`chat-user` lines and last 200 transcript rows, so a retry across a core restart is still deduped. Steer from the queue = `chat_queue_remove` first, then `chat_steer`.

**Usage-limit resume** (`chatlimit.go`): the normalizer marks a turn that failed on a usage / rate limit
(`turn.failed{usageLimit}` — Claude's `is_error` result with the limit text or a 429, which used to read as
`turn.completed`; Codex's "usage limit" turn error) and Claude's rejected `rate_limit_event` as a `usage.limit`
hint. `emitChatLine` parses the reset **live** (`usageLimitReset`: `|<epoch>`, "resets 3pm (tz)", "try again
at …", "reset after 1h 2m"; else the hint; else the exhausted `plan_usage` window, async) into
`chats.limit_reset_at` — never one already past at failure time (would loop). AgentChat's banner: [Resume
automatically] → `chat_limit_arm` (`limit_resume_at`), [Dismiss] → `chat_limit_dismiss`; both columns read-only
on the wire, cleared by any running turn. The delivery pass sends "Continue where you left off." once due and
settled (`deliverLimitResume`, after notices, before the queue), claiming the row and stamping
`limit_resumed_key` = chat:failedAt:resetAt so an episode resumes once; a still-limited chat gets **no**
deliveries at all (each would fail on the limit).

**Waiting for connection** (`chatnetresume.go`, threadbear): a `turn.failed` whose message is the network's fault
(`isNetworkFailure`: connection error/reset, ENOTFOUND, fetch failed, stream disconnected, …; never a usage limit), and
at startup every chat phase still `running` (`markRestartCutTurns`: interrupt + mark, the process died with the core),
set `chats.net_wait_at` / `net_wait_reason` network|restart (read-only on the wire). The delivery pass
(`deliverNetResume`, after the limit resume) sends one "Continue where you left off…" once the chat is settled **and**
`netReachable` (cached TCP probe), counting `net_resume_tries` (5 → give up); any running turn clears it; AgentChat's
banner offers Don't (`chat_net_dismiss`).

**Self-management verbs** (`internal/control/verbs_self.go`, local-only, default to the caller's chat):
`schedule` / `schedule_list` / `schedule_cancel` (`chatschedule.go`) — SQLite `chat_schedules`, a 15 s sweep
delivers due items via `ChatSend` **only once the chat has settled** (`chatSettled`: phase not in flight, no
open Codex/ACP turn) — `ChatSend` into a running turn is a steer, not a queue — one per chat per sweep, 5
retries; `DeleteChat` drops a chat's items. `move_to_worktree` / `leave_worktree` (`chatmove.go`) rewrite
`chats.workspace_id`/`branch` — **read-only to `SaveChats`** since then (a client saves per streamed message
and would move it back) — and flag `chatRT.moved`; the next ensure **after the turn settles**
(`restartIfMoved`) stops the old-cwd process so the start resumes in the new cwd. Claude's session file is
symlinked into `<config>/projects/<new-cwd-slug>/` (2.1.311 resumes by id from any cwd and appends to the
original; older CLIs / another `CLAUDE_CONFIG_DIR` look only there). Codex resumes with the new cwd; generic
ACP refuses.

**Recurring schedules** (`internal/control/recurrence.go`, `chatschedule.go`): a `chat_schedules` row may carry a
rule — `kind` once | interval (`every_min` ≥ 15) | weekly (`weekdays` + local `time_of_day`) — plus `paused`,
`last_run_at` and a **new-chat target** (`new_chat` + `workspace_id` + `agent`: each run creates a chat titled
`<name> · <date>` and sends into it, held back by no turn). A run moves `due_at` to the one pure
`control.NextDue(rule, now, loc)` (table-tested: DST, weekday wrap) — computed from the run, **not** the missed slot,
so an app closed through N slots fires once on launch; a one-shot is deleted as before; 5 failed attempts skip to the
next slot. Resume skips slots missed while paused; run-now = `due_at = now` + a delivery kick (refused while paused).
**Check** (`check_cmd`, `scheduleCheck`): `schedule --check CMD` (verb only — `ScheduleSave` zeroes it, an edit keeps
it; `RunCommandProblem` applies) runs CMD in the chat's cwd (≤ 1 min, in the delivery pass, once the chat is settled)
before a run: empty output + exit 0 skips the run (last_error "check: nothing new"), output is appended to the
message, a failing check still runs with the error. Output found is kept in `check_output` until a run carrying it is
sent; `check_sig` (command + folder + bytes of files the command names) must match or the check is **held** (also when the
folder is gone); a Settings edit that moves the schedule drops the check. Verbs: `schedule --every / --weekly / --new-chat`, `schedule_pause` / `_resume` / `_run_now`; wire:
`schedule_list_all` / `schedule_save` / `schedule_set_paused` / `schedule_run_now` (Settings → Scheduled,
`ScheduledTasksPanel.vue`).

**`spawn` of a thread's sub-agent runs in Go** (`spawnSubagent`, `control.Deps.ChatRuntime`): profile
(defaults duplicated from `subagentProfiles.ts`, test-guarded) → agent (arg / profile / parent's / default
chat agent / first enabled) → row with launch settings (arg / profile / the parent's **when it runs on the
same transport**) → `ChatSend(task)`, every transport. The parent's transcript row is Go's: a `chat-note`
row (`subagentChatId`/`subagentAgent`) in the **parent's** `chat_stream` (`publishSubagentRow`), projected as
`message.note`. The Right Panel's button reaches the same code via `spawn_subagent_chat`. Top-level chat and
tab spawns stay UI. There is no hidden host mounting sub-agents any more: a child's view mounts only when
the Right Panel shows it, and a permission request from a chat with **no session in the registry** is
toasted by `chatAttention` off its `waiting_*` phase.

Per-device and still in `config.json`: `chatActiveByWs`, `burrow.seenAt`, `chatTurns`,
`chatPermissionRules`. Phone-created chats are titled `Chat N (phone)`.

### Chat stream ownership (`src/lib/chatSession.ts` + `src-wails/chatstream.go`)

A chat's stream is owned by a **session registry keyed by chat id**, not by `AgentChat.vue`: the
session holds the transcript window, turn state, blocking requests and the `claude-data-{id}` / `acp-data-{id}` /
`acp-req-{id}` listeners, and reduces the **live state** of the stream (`onEvents`/`onLine`/`onAcpData`/`onAcpReq`:
turn end, busy, pending requests, notifications via `ChatHost` in `src/lib/chatHost.ts`). **It never folds the
transcript and never saves it** (ADR 0001 phase B2): `messages` = Go's rows, fed only by
`load_chat_messages_page` + splices + tails + `chat_subscribe` through the pure `src/lib/transcriptSplice.ts`
(table-tested; a row's `id` is its transcript index, which `chat_rewind` / `chat_fork` take), with the client's own
rows interleaved at the index they happened (`mergeLocal`, negative ids, never persisted): the **echo** of a
just-submitted prompt (gone when a splice carries a user row with its `clientId` — never by text or timer; a
`chat_submit` → `sent:false` drops it and the QueuePanel shows the item), pending-request markers and error
notices. `loadTranscript()` = page (its `rev`) then `chat_subscribe(sinceRev)` (closes the race); a splice whose
`baseRev` isn't the held rev, and every socket reconnect (`onReconnect`, chat channels aren't ringed), catch up the
same way. Go's legacy `queued` rows are hidden; the `/context` answer never becomes a row (the fold drops it, the card reads the
live `text.delta`); an old row folded before that goes out `plumbing: true` on every read path (`isContextReportRow`,
marked in `stubRowImages` — the one outbound-row door — and `stubChatImages` for raw pages; index kept). **What the transcript draws** (message / "Ran N commands" tool group / settled turn's "Worked" fold) is
one pure rule, `src/lib/transcriptRows.ts` = `ios/App/Transcript.swift`, pinned for both by `fixtures/transcript-rows.json`
(vitest + XCTest); AgentChat adds only the changed-files card and labels. **One reply** (threadbear's wait gap): a
prompt Go sends on its own — sub-agent notice, a schedule into its chat, limit / net / restart resume, never the user's
queue — carries `auto: {kind, label}` on its `chat-user` line (`chatSendSettled`'s `chatSender` arg → `chatRT.auto` →
`emitUserLine`), copied onto the row by the fold; the rule draws it as a `gap` divider ("6 min later · X finished", wait
from the rows' `at`, click = the sent text) inside the turn, whose Worked fold spans the whole chain; only a typed row
opens a turn. Additive: no protocolRev bump; rows without `auto` render as before. A component
`attachView(ChatViewHooks)`s on mount — scroll, question/plan draft resets, ACP selector restore, `send`
for the drain — and `release()`s on unmount; the last view's hooks stay installed. A session is only torn
down when **idle** (`pendingRequests` — a typed `PendingRequest` union — empty and not busy; every answer
goes through the one `respond(PendingAnswer)` door, which also closes a generic ACP prompt on write since
only Codex sends `serverRequest/resolved` — a running turn or pending permission keeps
streaming behind an unmounted view). That's what lets chat leaves render with `v-if`. **The interface is
closed**: `ChatSession` hands every ref back `Readonly` (writable `SessionState` is module-private) plus
intents — **`send` / `restart` / `interrupt` / `clear`** (forward to `chat_*`; the one door for AgentChat,
the queue drain via `ChatViewHooks.send`), `notice`, `suppressDoneToast`, `requestContextReport`,
`loadTranscript`, … — so nothing outside can break the idle invariant. The composer's turn clock
(`turnStartedAt`) is the session's; `turnMs` on the row is Go's. Deps (`invoke`, `listen`, host) are injectable:
`chatSession.test.ts` drives it **only** through that interface and fake listeners.

**Splices are versioned** (ADR 0001 phase B, `chatsplice.go`): `chat-messages-changed-<id>` =
`{baseRev, rev, fromIndex, messages, authoritative?}`, rev = the chat's `folded_ord` (kept strictly increasing); apply
only when `baseRev ==` the held rev or `authoritative` (rewind = from the cut, clear = from 0, subscribe ring miss).
Stream `ord` never resets (`chat_clear` is a cut to nothing; `loadMaxOrdLocked` never goes below `folded_ord`). Pure
text growth of the streaming row is **not** a splice: `chat-tail-<id>` `{rev, index, offset, append, kind}` (offset =
UTF-16 length before the append), ≤ 1 per 100 ms per chat, never rev'd / ringed (`notRingable`), dropped first under
`/v2/ws` backpressure; the next splice reaches back over every row tails touched. `chat_subscribe(chatId, sinceRev)` →
`{rev, splices, inProgress}` from a 64-splice (≤ 2 MB encoded) in-memory ring per chat, else one authoritative splice of the newest 60
rows. `load_chat_messages_page` carries `rev`. **Images by reference** (`chatimages.go`): a user line's / note's data
URLs go to `chat_images(chat_id, hash)` when recorded; lines and `chat_messages` hold `burrow-img:<sha256>`, splices /
pages / `load_chat_messages` send `burrow-image://<index>/<n>` (`load_chat_image` resolves); the CLI still gets the full
data; `chat-event` user.delta carries the stored refs; `load_chat_stream_since` stores + refs an old chat-user / chat-note line's
inline images on the way out (provider raw lines still replay inline). Go stamps `turnMs` on a turn's
user row at turn end and writes permission receipts (`chatreceipts.go`) on `claude_respond_control` /
`acp_respond_permission`.

Every agent line is appended to SQLite `chat_stream(chat_id, ord, kind, line)` *before* it is emitted;
`chat_stream_state.folded_ord` records how far Go folded it into `chat_messages`, so a trim
can't delete an unfolded line.

### Provider protocol is parsed in Go (`src-wails/providerruntime.go`)

Claude stream-json and ACP JSON-RPC are parsed in **one** place (Go) and re-emitted as neutral
`ProviderRuntimeEvent`s on `chat-event-{chatId}` (`{ord, events}`): `text.delta` · `thinking.delta` ·
`user.delta` · `tool.started` · `tool.completed` · `turn.completed` · `turn.failed` · `session.title` ·
`session.id` · `session.exited`. Go folds them into the transcript (`chatfold.go`); clients use the events
for live state only (`chatSession.onEvents`: busy, notify, accounting; types in `src/lib/chatProjection.ts`).

**Deliberately still on the raw channel** (UI decisions, not transcript): the control/permission
protocol, Claude `system/init`, the ACP handshake, selector replies, `serverRequest/resolved`.
`chat_messages` is written by Go only — no client calls `save_chat_messages` (the desktop's last caller is gone).

### PTY / Agent phase (`src-wails/internal/agentphase`, `phasestore.go`, `phasepoll.go`)

**The phase is derived in Go**, so it exists with no client attached (phone asleep, cold restart) —
a hard requirement of remote access. `XTerm.vue` has no status emits left; it only polls
`get_pty_foreground` every 2 s for auto-titling.

- `internal/agentphase/phase.go` — pure `Next(cur, ev, now) Phase`, no SQL/Wails/`main`. States:
  `idle | running | waiting_input | waiting_approval | done | failed | stale`. No `starting`, no
  `review`. `Phase` carries `detail`, `model`, `title`, `is_agent`, `turn_ended_at`, `updated_at`, and
  is a comparable struct on purpose (unchanged → no write, no emit).
- `phasestore.go` — one `Phase` per key (`pty:<id>` / `chat:<id>`, one type for both), persisted in
  `pty_phase`, emitted as `phase-pty:<id>` / `phase-chat:<id>`. Per-id monotonic `seq` guards upsert
  and emit against out-of-order writes; the whole publish tail runs under a dedicated `emitMu` (taken
  after `s.mu` is released) so the loser can't emit last. `CreatePty` `Forget`s a phase the daemon
  doesn't list — **PTY ids are reused**, so without that a fresh tab wore the old one's review dot.
  `PhaseStore.Apply` is the **only** writer of `terminal_tabs.status`. **Pruning:** the poll `Forget`s a PTY the daemon no longer
  lists once its phase is idle, or anything not in flight a week after it last changed (`prunablePtyPhase`);
  `DeleteChat` forgets its chats' phases; startup (`prunePhaseRows`) drops deleted chats' rows and unprefixed ids.
- **Three inputs:** (1) persistent hooks — Claude's live in the burrow plugin's `hooks/hooks.json`
  (`hooks` key, PTY-scoped via `CLAUDE_CODE_PLUGIN_DIRS`, so chats and non-Burrow sessions never run
  them); `installStatusHooks` still merges a hook into Codex's global config non-destructively and
  writes Copilot's file, and for Claude only strips the entries older versions merged into
  `settings.json` (migration, keep ≥ 1 release); `burrow hook` maps `hook_event_name` → state and POSTs to the
  loopback hook server (port from `<BURROW_HOME_DIR>/hook.port`); `hookEvent()` applies the phase. The
  legacy `pty-hook-{id}` event is gone. (2) foreground poll (`phasepoll.go`, 2 s, server-side) — an
  agent being foreground is **never** busy; only the shell branch may clear `is_agent`; three empty
  reads + daemon not listing the PTY ⇒ `stale`. (3) the interrupt keystroke — `App.WritePty` applies
  `agentphase.Interrupt` on a payload that is exactly one byte of `0x03`/`0x1b` (length is what
  separates a cancel from an arrow key); guarded on `cur.InFlight()`. **Plus a fourth, claude-only
  source inside the poll** (`claudestatus.go`): when the foreground is `claude`, the poll reads Claude's
  own `<CLAUDE_CONFIG_DIR|~/.claude>/sessions/<pid>.json` (pid = foreground pgid, from the daemon's
  `foreground` reply `Pid`; `kind:"interactive"`, `pid` must match) and applies `busy`→`HookRunning`,
  `waiting`(+`waitingFor:"permission prompt"`)→`HookPermission`/else `HookWaiting`, `idle`/`shell`→
  `StatusIdle` (settles an *in-flight* turn to `done`, no-op otherwise). **On change only** (a per-pty
  baseline), so an unchanged file never overwrites a fresher hook. Absent/foreign/unknown file, pid 0
  (old daemon) or an old CLI ⇒ exactly the previous behaviour.
- **Chats feed the same store** via `chatPhaseEvent()` in `providerruntime.go`, applied in
  `emitChatLine`.

**The client owns the read receipt, not the phase.** `src/runtime/displayStatus.ts` is a pure
`displayStatus(phase, seenAt, watching) → TermStatus` (`idle|running|waiting|permission|done|review|error`)
plus `shouldMarkSeen()`; `review` and lime `done` are *not* phases. `Terminal.vue` persists `seenAt`
per leaf in `localStorage` under `burrow.seenAt` (read-modify-write, never wholesale) and listens on
`phase-pty:{leafId}`. `tabStatus()` priority (`terminalStatus.ts`): **error** > permission > waiting >
running > review > done > idle.

**Chats use the same derivation.** Go derives waiting/permission for every provider from neutral
`request.opened` / `request.resolved` events (Claude `control_request`, ACP `session/request_permission`,
Codex approvals/user input); an answer applies `agentphase.Resume` **and publishes a synthetic "answered" line** (`claudeAnsweredLine` = a
`control_cancel_request` + `_burrow:"answered"`; generic ACP `acpAnsweredLine` = a `serverRequest/resolved`, which
Codex sends itself) — the CLI echoes nothing for a `control_response`, so another window / the phone / the tray
panel kept a card someone had answered; clients already dismiss both silently, the normalizer reads them as
`request.resolved` and `LoadPendingChatRequests` skips the id. An abort/stop `Interrupt` (and a
trailing turn end on an idle chat is dropped), a generic ACP turn settles on its own `session/prompt`
response. `src/stores/chatAttention.ts` (instantiated in `App.vue`) is the **only writer of
`session.status`**: `displayStatus(phase-chat, seenAt, watching)`, receipts in `burrow.seenAt` as
`chat:<id>`, watching = a count held by the mounted `AgentChat` / RP sub-agent detail while the window
has focus. There is no chat state machine any more. **Receipts are shared across devices**
(`seenreceipts.go`, `src/lib/seenSync.ts`): `burrow.seenAt` is each client's cache, written optimistically;
`seen_mark(key)` stamps it in SQLite `seen_receipts` with **Go's clock** (the `turn_ended_at` clock, so a skewed
phone can't pre-read a turn; MAX, never backwards), `seen-changed` folds it into chatAttention, Terminal.vue and
threadFeed everywhere; `seen_list` merges on boot; a snooze wake deletes the row. A permission request fires a toast + (unfocused) a native notification
via `notifyPermission()`. The Sidebar renders chats and terminal tabs as **one**
list, distinguished only by icon. **States lead, projects fold:** Inbox (needs you + unread, project icon per row) and
**Working** (was the docked shelf) sit on top as pseudo-groups; project groups start **folded** with a row count
(`burrow.sidebar.expandedRepos`; the group holding the thread on screen opens by itself); rows are one line (recap in the
tooltip, sub-agents as a clickable count). Cross-project groups (Inbox, Working, Pinned) show the project icon on each row;
a finished unread turn whose end_turn said `nothing` gets a green **tick**, the blue dot means a reply to read. Docked at the
foot: Snoozed, and **Archived** = settled + archived threads of every project, one folded sub-group per project (newest first,
Bring back / Delete with Undo; "Archive" replaced "Settle" in the UI — a settled thread keeps its tab, an archived one
reopens through `/ws/<ws>?chat=<id>`).

**Thread attention is Go's** (`chatattention.go`, pure `chatAttentionFor`, table-tested with the old TS cases): every
`list_chats` row carries computed `settled_since` (unix ms from which the thread is settled — 1 = snoozed / settled by
hand, else last activity + 3 days, 0 = never: manual "active" or an end_turn that asked), `needs_you` and `said_done`
(end_turn's needs). Clients only add the in-flight gate + their clock (`settledFor`: `!inFlight && now >= settled_since`
— a timestamp, so the 3-day flip needs no event), the receipt and watching. TS `settledFor` and Swift
`AppModel.settled/needsYou/quietDone` read these; never re-derive the rule. The store mirrors its own settle / unsettle /
snooze / activity into `settledSince` optimistically (its own `chats-changed` echo is skipped).

### Control API + `burrow` CLI (`src-wails/internal/control`, `src-wails/bin/burrow`)

**One implementation of every app action, three doors.** `internal/control` is a registry of verbs
(`spawn`, `agent_status`, `focus_tab`, `create_worktree`, `pr_merge`, …) that knows nothing about
HTTP/MCP/Wails — it takes capabilities as interfaces (`Deps`). Transports:

| Transport | Client | Auth | Verbs |
|-----------|--------|------|-------|
| loopback HTTP `POST /v1/<verb>` (hook server's port) | `burrow` CLI, `burrow-mcp` | challenge-response over `control.token` (0600) or a caller key | all |
| tailnet HTTP (`httpserver.go`) | mobile / PWA | device token + pairing | `ScopeRemote` only |
| Wails bindings | desktop UI | in-process | as needed |

`Scope` is a field on the verb and a verb is **local-only unless it opts in**. The registry is also
the source of the MCP tool schemas (`/v1/_verbs`) and `burrow help`.

**Loopback auth never sends the token** (`controlauth.go`, `internal/ctlauth`, threadbear's): `POST /v1/_challenge` →
single-use nonce (30 s); the client sends `Authorization: Burrow-Proof <sn> <cn> <HMAC(key, "burrow-ctl-v1 client\n"+sn+"\n"+cn+"\n"+port)> [caller]`
and trusts a reply only with `X-Burrow-Proof` (same, `server`) — so whoever holds the port while the core is down learns
nothing. burrow-mcp / the UI process: `ctlauth.Client.Do`; `bin/burrow` does the HMAC in sh + `openssl dgst` (key never
in argv, header on fd 3). Bearer still accepted, logged as deprecated, **removed after 2027-01-31**. `/hook`,
`/session-id`, `/agent-done` carry no token and stay unauthenticated. **Caller keys:** every chat process gets
`BURROW_CALLER_TOKEN = HMAC(token, "caller:chat:<id>")` (`addBurrowEnvForChat`, `claudechat.go`), every PTY
`caller:pty:<id>` (`CreatePty`); stateless, the core recomputes it. A keyed call **is** that caller (`bindCaller`: a
`parent_chat_id` / `caller_pty_id` hint that disagrees → 403). A chat key whose mode is below full-access goes through
the pure `capabilityProblem` (`controlcaps.go`, table-tested): no spawn / permission_mode freer than its own, no detached
spawn, no `new_chat` / `--check` schedule, and no chat_send / answer / interrupt / move / schedule on a chat that runs freer,
on another thread's sub-agent, or close_chat beyond its own children; refusals say "ask the user". Master token = full
authority. Ceiling: a full-access agent can read `control.token` (0600) anyway.

**UI-performed verbs** (open a tab, focus a workspace, read scrollback) call `UIBridge.Do`, which emits
`control:action` and **blocks for the frontend's ack** (`AckControlAction`, 15 s).
`src/lib/controlBridge.ts` is the single app-wide listener. This replaced the old polled
request-dir transport.

**The CLI** is a thin generic client — `burrow <verb> [POSITIONAL] [--arg value]`, kebab-case
normalised, `cwd` always riding along as `$BURROW_CWD`. Only `curl` + `sed`, so it works from Claude's
Bash tool and from hooks. Non-verb subcommands (status plumbing, deliberately independent of the
control API): `burrow status <state>` (**POSTs to `/hook`** — serving only `/status` silently killed
every status dot), `burrow hook`, `burrow approve`, `burrow notify`, `burrow capture <token>` (writes
`<session>/<token>.result` + `.done`, so results survive a restart).

**`burrow-mcp`** (`cmd/burrow-mcp`) is the same verbs as MCP tools — `/v1/_verbs` → JSON schemas,
`tools/call` → one POST; no DB, no logic. Injected via `burrowMcpServers` / `acpMcpServers`, skipped
silently when the sidecar isn't next to the executable.

`BURROW_*` in every PTY: `BURROW_SESSION_DIR`, `BURROW_CWD`, `BURROW_PTY_ID`, `BURROW_HOOK_PORT`,
`BURROW_HOME_DIR`.

### Desktop transport (`src/runtime/transport.ts` + `src-wails/remoteapi.go`/`remoteproto.go`/`remotews.go`)

The desktop's **entire** data path — PTY bytes, chat events, every SQLite-backed call — travels over
`ws://127.0.0.1:<hookPort>/v2/ws` on the hook server's always-on loopback mux. A phone connects to the
same surface at a different URL, so remote access can't drift from a separate desktop API.
`src/lib/wailsCompat/core.ts` is now a pass-through; what's left there is `CLIENT_SIDE_COMMANDS`
(`detach_pty`, `send_float_snapshot`, `notify_float_grid`) plus a few cases
that reshape args.

- **`remoteapi.go`'s `remoteAllowed`** is the security boundary: wire name → `App` method + positional
  argument names + `remoteScope`. Argument names live in the table because they don't exist at runtime
  (Go reflection has none; Wails bindings are `arg1..argN`). Scope is enforced **per command**. Two
  tests guard both directions: `TestRemoteSurfaceIsExhaustive` (every `App` method is in
  `remoteAllowed` or `remoteDenied`) and `commandSurface.test.ts` (every literal `invoke("...")` under
  `src/`, including `src/mobile`, is in the table or `CLIENT_SIDE_COMMANDS`).
- **`remoteproto.go`** — four tags: `call`, `reply`, `event`, `welcome`. Event names on the wire are
  identical to the bus names (`pty-data-7`, `phase-pty:7`) so there's no translation table. A `call`
  with a non-positive id is rejected at decode (id `0` would vanish under `omitempty`).
- **`remotews.go`** — single-use 30 s tickets (browsers can't set headers on a WS handshake, so the
  credential in the query string has to be one that dies on first use); **one outbound queue + one
  writer goroutine** per connection (ordering, and never two writers); a full queue **drops the
  client** rather than blocking (`busEmit` runs under `emitMu`); each call on its own goroutine behind
  a **64-slot semaphore** with `recover` (one slow call used to head-of-line-block keystrokes);
  read limit, deadlines, ping/pong.
- **`App.LocalEndpoint()`** (exposed through `DesktopService`, `desktop.go` — the whole Wails binding surface, ~12 methods; bindings generated into `src/lib/wailsCompat/bindings/` by `wails3 generate bindings -ts -i -clean -d ../src/lib/wailsCompat/bindings`, committed) is the **one Wails binding left on the data path** — being in-process *is*
  the desktop's authorization. Returns a fresh all-scope ticket (including `scopeUIAck`) on every
  reconnect, and is itself in `remoteDenied`.
- **`ack_control_action` has its own scope `ui:ack`**, granted only by `LocalEndpoint` and kept off
  `orchestration:operate`: the bus sink is unfiltered, so the scope is an identity claim, not authority.
- **`src/runtime/transport.ts`** is the client half and the *only* place desktop and phone differ (via
  the `EndpointSource`; `boundary.test.ts` keeps `src/runtime` from importing components/stores/xterm).
  It queues pre-open calls, keeps its listener map across reconnects, asks for a fresh ticket on every attempt,
  and **rejects queued calls rather than replaying them** on a real drop. **`wake()`** (remote transport only, `core.ts` `wakeOnReturn`: `visibilitychange` / `pageshow` / `online` / `focus`): down ⇒ reconnect now, skipping the backoff; "up" ⇒ a `__probe` call (any reply, `unknown_command` included, = alive), and no reply in 2.5 s ⇒ the socket is dropped without waiting for a close event iOS never sends for a backgrounded PWA.
- **Protocol revision** (`protocolRev` / `minClientRev` in `remoteproto.go`, mirrored as `PROTOCOL_REV` /
  `MIN_SERVER_REV` in `transport.ts`): `welcome` carries `rev` + `minClientRev`; the **client** compares
  (`checkProtocolRev`; a welcome without them = rev 1). Mismatch ⇒ the transport stops for good, rejects calls and
  fires `onIncompatible("client-old" | "core-old")`; `core.ts` shows a banner (phone + client-old: Reload, the core
  serves the new bundle; desktop: quit completely and reopen). **Bump `protocolRev` on any breaking wire change**
  (frame tags, command names / arg shapes, event names / payloads) and raise `minClientRev` if old clients can't cope;
  additive changes don't count. No compat registry until the first break that can't just require a reload.

### Native windows + the desktop shell (`src-wails/desktop.go`, `src/WindowApp.vue`, `src/lib/windows.ts`)

**All Wails code is in `desktop.go`** (+ `main.go`'s bootstrap); `main_headless.go` has no-op twins
(`desktopEmit`, `desktopQuit`, `pickPaths`, `desktopPhaseChanged`) so the headless/Linux build never links
Wails. The binding surface is **`DesktopService`** (~13 methods: `LocalEndpoint`, dialogs, updater, float
relay, `OpenWindow`/`CloseWindow`) — not `App`. After changing it: `wails3 generate bindings -ts -i -clean -d
../src/lib/wailsCompat/bindings` (committed). `just dev-mcp` compiles in Wails' MCP server
(`127.0.0.1:9099/mcp`) so an agent can drive the running app.

**Secondary windows** (`OpenWindow(key, route, title, w, h, floating)`): the same frontend at a
`#/window/<kind>/…` hash, which `main.ts` boots into **`WindowApp.vue`, never `App.vue`** — App.vue owns
app-wide side effects one window may run (control-bridge acks, `chatAttention`, notifications). Single
instance per `key`; closing emits `window-closed <key>` (desktop-only event). Kinds: `settings` (⌘,; a
paired browser / phone keeps the overlay; `windowed` prop = own drag strip, no ✕), `terminal`/`chat`
(**Open in window**: Sidebar tab menu, ⌘⌥O), `git` (GitPanel's pop-out). `floating` disables the zoom
button so tiling WMs (AeroSpace's `isDialogHeuristic`) float it — Settings always, popped-out tabs when `uiPrefs.floatPopouts` (Settings → General). ⌘W / Esc are handled in
WindowApp, **not** as native accelerators (that would eat ⌘W = close pane in the main window).

**Mini chat** (`minichat.go`, `src/lib/miniChat.ts`): a project-less chat in a 420×600 floating `chat`-kind window
(`mini=1` adds a keep-on-top pin, persisted in `burrow.miniChatOnTop`, and a New button). Doors: tray right-click menu
(core opens it in Go), tray panel footer, Window → Mini Chat ⌘⌥M. It lives in an ordinary **Scratch** workspace on
`<app-data>/scratch` (created on demand), so the main window lists it like any project — no `workspace_id = 0` case.
`mini_chat(fresh)` reuses the latest unarchived top-level chat there unless `fresh`.

**A popped-out leaf stays owned by the main window** (`usePopoutsStore`): its Sidebar row stays, the pane
shows a Bring-back placeholder, and its `XTerm` stays mounted with **`frozen`** — no `resize_pty`, since two
views fighting over one PTY grid garble a TUI. Unfreezing forces one resize (the TUI redraws); nothing is
re-attached. Closing the tab/pane closes its window. A popped chat's window runs its own `chatAttention`;
its receipt reaches the main window through the `storage` event on `burrow.seenAt` (each write touches only
its own key, so no window puts stale receipts back). PTY receipts (`Terminal.vue`) are not synced that way.

**The Right Panel in its own window** (`src/lib/rpWindow.ts`, WindowApp kind `rightpanel`, the ↗ button in the RP
header; optional, never the default): App.vue `v-if`s its panel away (`rpPopped`) — two panels would attach the same
terminal PTYs — and the window mounts one. What crosses: the **terminal list**, persisted in localStorage
(`burrow.rpTerms`, `rpTerminals.ts` `saveTerms`/`loadTerms`; every RP mount restores it filtered by
`list_pty_sessions` via `keepLive`, so RP shells also survive an app restart instead of orphaning in the daemon; no
terminal is allocated before that restore); **what to follow** — App publishes `burrow.rpFollow` (displayWs + its active
chat, read via the RP's `activeChat` prop, since the window has no thread tabs); and the **`serve` / close verbs**, which
the main window's control bridge still receives: while popped it installs `remotePanel`, which forwards them over Wails
JS events (`rp:op` → `rp:reply`, 15 s) to the window's `answerPanelOps`. Closing the window (or its ↙ button) =
`window-closed rightpanel` → the panel remounts here. ⌘J / ⌘⌥B while popped focus that window. Old scrollback is not
replayed into the moved terminal; the shell itself is the same. **⌘J** = the RP's Terminal surface (`toggleTerminal`:
opens in the bottom pane focused, the next press `hideBottom`s it); the per-thread bottom terminal is gone. RP tabs
have a hover arrow to move them to the other pane (the split), and drag-and-drop between panes; with no bottom pane on
screen the top pane's lower part (below 55 %) is the drop zone that opens one (`splitHint`).

**Two processes, every channel** (plan 009, stable since phase E): the backend is `Burrow --core` (no window,
owns tray + notifications, idle-exits after 5 min without work unless "Start Burrow at login" is on), the window
process is only a `/v2/ws` client. Closing the window / ⌘Q quits only the UI; ⌥⌘Q / tray Quit stop the core too. The tray is a template icon
(`build/trayicon.png`, black + alpha, embedded; macOS tints it for the menu bar) with the count of phases in
`waiting_*` beside it (none at 0), and the same count is the Dock badge (Wails' `services/dock`, removed at
0) — `waitingCount`, recounted from `PhaseStore.All` on every change. The badge call `dispatch_sync`s onto the
main queue, so it runs only on `refreshTray`'s goroutine and only after `ApplicationStarted` (before the run
loop it would deadlock). **Left click** on the tray opens the **tray panel** (`TrayPanel.vue`, WindowApp kind
`tray`): a hidden frameless translucent **NSPanel** (`MacWindowClassPanel`, pop-up-menu level, all Spaces —
tiling WMs only manage `AXStandardWindow`, so it is never tiled) `AttachWindow`ed to the tray, hidden on focus loss / Esc, sized to its
content (× the UI-scale `zoom`): a pocket Sidebar — the threads the Sidebar lists as active (`claudeChats`, minus
`settledFor`, sub-agents, side chats) + agent tabs, grouped Needs you / Working / Unread / Recent (5). Phases come
from one `shell_snapshot` + the `phase-chat:<id>` / `phase-pty:<id>` events of exactly the listed rows (+
`pty-permissions`; a 15 s re-read only for what has no event here, e.g. a new tab) (**not** `chatAttention` — a second instance would re-fire notifications and auto-archives); a tab row calls
`TrayOpen(route)` → hide + show main + `menu-navigate` (App.vue `router.push`); a **chat row opens the thread in
the panel** (`AgentChat`, 440×640), a tab's PTY permission is answered inline (`list_pty_permissions` /
`answer_pty_permission`), and **New thread** = `remote_create_chat` + `chat_send` (keeps the main window's
`chatActiveByWs`; titled via `smartTitle` → `generate_chat_title`). **Pin** (`TraySetPinned`; pin + position + size persisted per device in localStorage `burrow.trayPanel`,
restored on load, Go re-applies movability after its native prep so a restored pin stays draggable): no
hide on focus loss, resizable, header drags it, a tray click toggles it in place; unpin = client shrinks it to
content, Go re-anchors it under the icon. Only a pinned panel moves (`traypanel_darwin.go`: Wails makes every
window movable by background; also `hidesOnDeactivate = NO`, or an NSPanel vanishes when Burrow deactivates).
**AeroSpace (load-bearing):** it classifies a window once, on first sight — buttonless + untitled + *unfocused* ⇒
popup, left alone on every workspace; seen focused ⇒ floating, bound to one workspace and hidden on a switch. So
the panel is a **non-activating** NSPanel with an empty title, `showTrayPanel` orders it in without key status
and focuses it 250 ms later (verified: `aerospace list-windows --all` no longer lists it). **Global shortcut**
(`trayhotkey*.go`): `uiPrefs.trayHotkey` (default `⌥Space`, `""` = off; glyphs + a physical key, recorded from
`e.code` in Settings → Keyboard Shortcuts → System-wide) → pure `parseHotkey` (table-tested) → Carbon
`RegisterEventHotKey` (no Accessibility permission); `TraySetHotkey` re-registers live and returns why it failed;
it shows the panel and emits `menu-tray-compose` (→ New thread). A blocked chat row shows its request inline: the panel holds that chat's `chatSession`
(retain + listeners + `recoverPendingRequests`) and answers through `respond()` — same Always rules and transcript
row as AgentChat; question / plan / Codex input only open the thread. **Load-bearing:** it hydrates the session's
transcript first (`load_chat_messages_page`) and offers no inline answer if that read fails or is empty — `respond()`
appends a row and `save()` replaces the whole stored transcript, so an empty session would wipe the history.
List rows: subtitle = workspace · recap, hover
**reply** = `chat_queue_add` (a running turn gets it when it settles). The inline chat is the full `AgentChat` with
a denser composer (TrayPanel's `:deep` CSS) and the panel `provide`s the Right Panel hooks: a sub-agent opens in
the panel, a surface / git in the main window. Secondary windows never notify
(`appChatHost.notify*` / `notifyWoke` return early) nor run the sub-agent auto-archive — the main window is always
alive and does both once. Right click = the menu.
Window → Keep on Top (⌘⌥T).

**Tray toasts** (macOS, `desktop.go` "Tray toasts", WindowApp kind `traytoast` = `TrayToast.vue`): with the main window
unfocused, `pushFor`'s away notices (permission, waiting, chat done, tab done, snooze wake — the Web Push decisions) drop
from the tray icon instead of an OS notification: own non-activating NSPanel, **never focused** (AeroSpace popup; first
click reaches the page via a panels-only `acceptsFirstMouse` patch), ≤ 3 stacked, 6 s (hover pauses), click =
`TrayOpen(route)`, ×. Separate from the tray panel on purpose; none while the panel is up (`showTrayPanel` clears them).
The webview no longer posts OS notifications on a Mac (`TrayToasts()` in `notification.ts`); the core's native banner
is only the fallback when the toast window is not ready. Focused main window ⇒ in-app toasts only, as before. Focus: in-process = the main window's own; dev/beta core = what the windows report (`ui_focus`, `uifocus.go` / `src/lib/focusReport.ts`, 20 s heartbeat, 45 s TTL), the 90 s watched-chat guess only until a window reports. A sub-agent's prompts and finished turn toast too (robot icon, `↳ parent`; click opens the parent); its done skips the phone.

### `config.json` is written one key at a time (`src-wails/config.go`, `src/lib/config.ts`)

Every window and paired phone holds its own copy of config.json. `setConfig` sends only its key
(`config_set` → `ConfigSet`: merge under `configMu`, refuse to overwrite an unreadable file) and Go emits
`config-changed {key, value}` to everyone — the old whole-file `write_config` let one client's stale copy
revert another's change. Not ringed (values run to hundreds of KB); a resync re-reads the file. `setConfig`
skips a write whose JSON equals the last written/received value, or two windows re-applying each other's
change echo forever. `onConfigChanged(key)` re-applies: uiPrefs, keybindings, provider instances,
sub-agent profiles, chat permission rules + turn log, and (via `followConfig(keys, apply)`) the sidebar
pins/archive/settled lists and the model catalog prefs. Not followed: `chatActiveByWs` (the window's own
selection), welcome-composer seeds, dismiss/seen markers — call sites that `getConfig` at use time are live already.

### The shell stream: `seq`, the ring, resume (`src-wails/shellstream.go` + `shellsnapshot.go`)

`busEmit` **numbers** every event and keeps the last **512** in a ring (`shellRingSize`); numbering and
fan-out share one lock (`busOrderMu`) — two emitters otherwise deliver seq N+1 before N and the client's
high-water dedup drops N for good. `welcome`
carries `currentSeq()`; a client sends `{t:"resume", since}` and gets deltas or a `resync`. A process
restart always means `resync` (`since > shellSeq`). **No per-client state on the server** — the ring is
shared and `resumeSince` is a pure function over it.

**Not ringed** (`notRingable` in `bus.go`): `pty-data-*` and the chat channels — both high-volume *and*
replayable from their own durable logs. One streaming turn would churn all 512 slots and make every
reconnect a `resync`. PTY bytes resume by **byte offset** instead: the daemon numbers each PTY's
output and keeps the last 1 MiB (`internal/ptycore/ring.go`); `pty-data-<id>` is `{off, data}` (data base64 since
protocol rev 2; clients still read a rev-1 number array); `/v2/ws` negotiates permessage-deflate except on the
desktop's own ui:ack connection;
`src/runtime/ptyStream.ts` dedupes by offset and, on reconnect or a hole, fetches exactly the gap via
`pty_since` (never a full replay). Gap past the ring / old daemon ⇒ the hole stays, as before.

**`shell_snapshot`** (`scopeOrchRead`) is the first paint in one round trip: workspaces, tabs for
*every* workspace, the phases of **live PTYs (daemon-listed) and unarchived chats only** (`snapshotKeepsPhase`; the rest
read idle anyway and were ~90 % of the map), unarchived chats in a slim shape + an `archived_chats` count (every client
reads chats from `list_chats`), and the `seq` it's current as of — **`seq` read first, before any
data** (the other order loses an event for good; this order at worst repeats one). Collections marshal
empty, never null. Deliberately excludes transcripts and scrollback.

Client side: `transport.ts` tracks position, sends `resume` in `onopen` before flushing, drops events
at or behind its position (handlers fire sounds and OS notifications), exposes `onResync(cb)` /
`noteSeq(seq)`. `src/runtime/shellSnapshot.ts` is the read model, `applyShellEvent` its reducer;
unknown event names are ignored on purpose.

**Binary PTY frames are deferred on purpose** — a bandwidth optimization, not a prerequisite.

**Server-side terminal emulator** (`internal/ptycore/vt.go`, build tag `vt`, plan `docs/plans/010-server-side-vt.md`):
burrow-daemon feeds every PTY's bytes through libghostty-vt as well, under the same lock as the byte ring, so
`pty_attach` returns VT bytes that rebuild the screen + history in a fresh xterm, cut at byte `off` of the stream
(`ptyStream.attach` continues exactly there), and `tab_output` reads `screen_text` with no window open. A daemon
without the tag answers `pty screen unsupported` and everything falls back (UI read / start from live output).
While a TUI holds the alt screen the primary is unreachable, so a write that leaves it emits `pty-resync-<id>` and
a view that attached during the TUI re-attaches. The `foreground` reply also carries `alt` / `atPrompt` (OSC 133):
the phase poll's unknown-process branch treats a marked prompt as a shell and an alt-screen TUI (vim, less) as
`PollInteractive` — idle, never running, no review dot. **Beta/dev only:** when `pty_emulator` is true
(`src/lib/ptyEmulator.ts`), `Terminal.vue` unmounts the XTerm of a hidden tab (the phone's rule) and a remount
rebuilds it via `pty_attach`; stable keeps every terminal mounted. Lib: `just libghostty` (zig 0.17+) → `src-wails/third_party/`;
beta/dev bundles only until the plan's Phase 3.

### Pairing and device tokens (`src-wails/remoteauth.go` + `remotedevices.go` + `remoteguard.go`)

```
POST /v2/pair       {code, name, kind}      → {device_token, environment_id, scopes}
POST /v2/ws-ticket  Authorization: Bearer   → {ticket}
GET  /v2/ws?ticket=…
```

The middle hop is the point: a long-lived device token **never travels in a URL** (proxy logs, history),
so the handshake credential is a *different*, single-use, ≤30 s one. `/v2/pair` is unauthenticated by
necessity; what keeps it honest: six random digits, **3-minute TTL**, single use (success rotates),
**five-guess lockout**. An expired or locked code is reported to Settings as *absent*.

**One row per device** (`remote_devices`), own token (SHA-256 at rest — the defence is against a token
leaving in a backup or error dump), own scopes, no read-back. **A revoke closes that device's live
sockets** (`remoteWS.dropDevice`). The tailnet server mounts the app's **own** `remoteWS` and ticket
store — a second one would mint tickets the redeeming handler doesn't know and keep connections
`RevokeRemoteDevice` never looks at.

**Two fail-closed startup guards** (`remoteguard.go`, pure functions): remote access **refuses to
start** while `tailscale funnel` is on anywhere on the node (funnel publishes this same handler to the
open internet, where six digits is not a defence) — with funnel off the `AllowFunnel` key is **absent,
not false**, and an unreadable config counts as **on**; and the listener binds **loopback only**
(`assertLoopbackAddr`) — also because plain HTTP on a private IP is not a secure context, so no service
worker, no installable PWA, no push.

**Scopes are not a containment boundary.** A paired device is the owner's own phone and holds authority
by design; the real boundary is **paired or not paired**. `access:write` and `ui:ack` are withheld to
avoid handing out the names. `remoteapi.go`'s LOAD-BEARING NOTE lists what a genuinely limited device
role would need.

### The phone (`src/mobile/` + `src/runtime/remoteEndpoint.ts`)

**The phone runs the desktop app.** A paired browser (phone, iPad) boots the same `App.vue`, Pinia stores,
socket, command table and event names as the desktop; only the ticket source differs (`core.ts`'s
`activeTransport()`: Wails runtime → desktop, stored credentials → remote, neither → a `no endpoint` throw).
There is no second data path and no mobile store. `src/mobile/` is only `main.ts` (credentials → import the
desktop app, else `ConnectView.vue`, the pairing screen; also a boot-error screen, since a phone has no
devtools) and `ConnectView.vue`.

Phone width (`compact` in `src/lib/viewport.ts`, ≤ 767 px) switches `App.vue` to the phone shell
(`src/components/phone/`: bottom nav Threads / Project / More; Threads is `ThreadsScreen.vue` over `src/lib/threadFeed.ts` —
the tray panel's feed: every project's active threads grouped Needs you / Working / Unread / Recent from Go's phases
+ `needs_you` (`rowNeedsYou`: blocked phase, or not running and end_turn asked — same rule as Sidebar / iOS `needsYou`),
not the mounted Terminals, since a phone mounts one workspace; one `shell_snapshot`, then events — phases,
`terminal-tabs-changed {workspaceId}` (`SaveTerminalTabs`; the feed re-reads that workspace's `list_terminal_tabs`),
`workspaces-changed`, resync, focus — and a 5 min safety re-read (was every 15 s); the desktop Sidebar stays hidden there). A phone
**mirrors** a terminal, never resizes it: `XTerm.vue` takes the grid the desktop gave the PTY (`pty_size` /
`pty-size-<id>`, remembered in Go by `ResizePty`/`CreatePty`, in memory) and CSS-scales it to its width — resizing to
45 columns re-laid the Mac's TUI out; unknown size ⇒ falls back to fitting. Only the visible tab keeps an XTerm
(each holds a replayed 1 MiB ring — the iOS WebContent kill); an iPad
gets the full layout. Layout prefs (`LAYOUT_KEYS` in `stores/ui.ts`) stay in the browser's own
`localStorage` (`burrow.layout.web`) so an iPad doesn't rewrite the Mac's. Read receipts are shared via Go (`seen_receipts`, above).

**Offline on a paired device** (remote transport only; `remoteActive()` in `core.ts`, inert on the desktop's own backend):
`LinkStatus.vue` (phone header, Sidebar foot) shows Reconnecting after 1.5 s down and Offline after 3 s (pure
`src/runtime/linkStatus.ts`), tap = `wake()`. A message sent while the socket is down (or whose `chat_submit`
fails with disconnected / transport unreachable) is **held** in localStorage `burrow.outbox.<envId>`
(`src/lib/offline.ts`, session intents `hold` / `held` / `dropHeld`), shown in the composer as "Waiting for connection",
and on reconnect retried through `chat_submit` with the same `clientId`, oldest first (`drainOutbox` in `src/runtime/remoteCache.ts`): removed
only after success; a non-network refusal marks it and blocks only that chat. **Idempotent:** every typed message gets a
`clientId` (`newClientId`), reused by `chat_submit`, the hold (= the held id) and the drain, so a
"disconnected" call that already reached Go is safe to retry; while a chat has anything held, a new message for it is held
behind (and the drain kicked) instead of overtaking it. A transport that **recovers from unreachable** fires
its resync handlers (boot loads failed fast: chats, config, workspaces re-read; App.vue's `ws.load()` failure no longer
aborts startup); `dropSocket` detaches the dead socket's handlers. **Read cache**: `invoke` tees
`shell_snapshot` / `list_chats` / `list_workspaces` into `burrow.cache.<envId>.<cmd>`; threadFeed and the workspace /
chat stores seed from `cachedRead()` before the live call. A cached snapshot is never `noteSeq`'d. Cleared on
`removeEnvironment` (unpair / 401) and `switchEnvironment`; the outbox survives both.

**Native iOS app** (`ios/`, SwiftUI, XcodeGen `project.yml`; separate from the older WebView shell in `src-ios/`): a
`/v2/ws` client like the phone PWA (pair → device token in the Keychain → ticket → socket), same command table and
events — no app-specific Go surface. Module per file: `AppModel` (snapshot, `list_chats`, phases, shared `seen_receipts`,
Inbox/Working/Pinned/projects/Settled grouping = `settledFor` + `displayStatus`), `Requests`, `Queue`, `ComposerView`,
`ThreadDetails`, `Terminals`, `ThreadActions`/`Archive`/`Search`. **Transcript** = `TranscriptWindow` (pure, XCTest
`BurrowTests`: `xcodebuild test -scheme Burrow`): page (+ `rev`) → `chat_subscribe(rev)`; splices apply on `baseRev ==
rev` or `authoritative`, `chat-tail-<id>` by UTF-16 offset on the same rev; a gap, reconnect, nudge or phase change =
`chat_subscribe(heldRev)` (single-flight), never a page reload; the launch cache keeps `rev`. Echoes settle by `clientId`
(text only for rows without one); widget + Live Activity (`Widgets/`) and a share
extension (`Share/`) share data through a **Keychain access group, not an App Group** — the build signs with the team's
wildcard dev profile (no Xcode account needed), which can't carry App Groups. `just ios-native` = unsigned build +
`codesign` → `<app-data>/ios/Burrow.ipa`; the core serves an `itms-services` install page at `/ios`
(`iosinstall.go`; behind a `tailscale serve` path mount the page passes its prefix as `?p=`). **Offline** (`Offline.swift`):
a per-machine folder `<Application Support>/burrow/<sha256(baseURL)>/` holds the **outbox** (sends while the socket is
down, sends whose reply a drop lost, and anything for a chat that already has items there — never overtaken; shown in
the chat's QueuePanel as "Waiting for connection", delivered in order via `chat_submit` on each `open` (not after the
snapshot), removed only after success, deletable; a refusal holds back only that chat's later items). Every user send
carries a `clientId` (UUID; an outbox item's id), reused by every retry, so Go's dedupe makes the retry safe and the **launch cache** (snapshot + `list_chats` rows, written after a snapshot
and on background; ≤ 20 chats × 150 messages of `load_chat_messages_page`, kept in memory per load, written on
background) painted before the socket opens; unpair clears the cache, not the outbox. `ConnectionBanner` above the
split view: nothing while connected, "Reconnecting…" after 1.5 s, "Offline" after 3 s; tap = `reconnect()` (skips the
backoff). Live Activity / widget
update only while the app holds the socket (no Live Activity pushes). **Push** (`Push.swift`): asks permission, registers,
sends the token on every socket open; sandbox = the embedded profile's `aps-environment`; a tap opens `chat=<id>` of the
payload's `url`. Needs `APP_PROFILE=<explicit App ID profile with Push>` for `release.sh` — the wildcard profile can't
carry `aps-environment`, so without it the build has no push.

**Release channel is decided by the serving binary, not the bundle** (`src-wails/channel.go`): `buildChannel` is
`dev` under `wails3 dev` (`channel_dev.go`, the `dev` build tag — Taskfile `build DEV=true` passes it) and `beta` via `just build-beta`'s
`-ldflags -X main.buildChannel=beta`. `handleAssets` rewrites `mobile.html` (`data-channel`, title, icons) and the
manifest (name, `id`, icons → `public/icons/<channel>/`), so a beta/dev PWA installs as its own app with its own
icon; `releaseChannel.ts` reads `data-channel` for the phone header badge. Each channel gets its own HTTP port
(stable 37892, beta 37893, dev 37894; `BURROW_HTTP_PORT` overrides) so they can serve side by side.

Credentials live in `localStorage`, not `@/lib/config` — config reads through `invoke`, which needs the
transport, which needs the credentials (a cycle that deadlocks on first load). A **401 from
`/v2/ws-ticket` clears them** and throws `RevokedError` (`main.ts` then reloads into pairing); a 500 does not.

**Several machines, one active** (`remoteEndpoint.ts`): `burrow.remote.environments` is a catalog
`[{environment_id, name, baseUrl, deviceToken, addedAt, lastConnectedAt}]` keyed by `/v2/pair`'s
`environment_id` (re-pairing the same Mac refreshes its row), `burrow.remote.activeEnvironment` picks one;
the old single `burrow.remote.credentials` slot is migrated on first read and deleted. `loadRemoteCredentials`
= the active entry, so every caller stayed as it was. No simultaneous connections: `switchEnvironment(id|null)`
(`core.ts`) closes the remote transport, sets the active id and **reloads** — stores, listeners and the shell
snapshot all assume one backend. A 401 forgets **only that** machine and clears the active pointer, so the
phone reloads into `ConnectView`, which lists saved machines above the pair form (editable URL — `/v2/pair` and
`/v2/ws-ticket` answer CORS, `/v2/ws` takes any origin). A scanned `#pair=` QR always pairs, i.e. **adds**.
Phone UI: More → Connection; desktop: Settings → Remote access → Connect to another Burrow (the drive-remote
switch applies to the selected machine). The catalog is per **origin** (localStorage): a PWA opened from
another Mac's URL has its own.


**The v1 surface is gone**: `/ws`, `/rpc/`, `/pair`, `Broadcast`, `installWSSink`, and the shared
`http.token` — **deleted from disk at startup** rather than migrated (a token with no scopes, identity
or revocation can't be translated honestly). `TestV1SurfaceIsGone` requires a **404**, not a 401.

**Web Push** (`webpush.go`, `push.go`, `pushtrigger.go`, `public/sw.js`): straight to the browser's push
service, no relay; stdlib RFC 8291 aes128gcm + VAPID ES256 (RFC vector in `webpush_test.go`), key in
`<app-data>/vapid.pem` (0600, never rotated — rotating orphans every subscription). `push_subscribe` /
`push_unsubscribe` act as the **calling** device: `remotews.go` overwrites the `_device` arg (`deviceArg`) with
the ticket's device id, so a client can't name another; revoke deletes a device's rows, a 404/410 deletes that
row. Decided in Go on `PhaseStore.onChange` (now `prev, next`): chats + PTY tabs entering
`waiting_approval`/`waiting_input`, a chat's `done` (not sub-agents, not archived), snooze wake. `pushGate`:
none while `chat_mark_active` < 90 s ago, ≤ 1 per key per 30 s; tag/Topic per chat/tab. Chat deep link is
`#/ws/<ws>?chat=<id>` (chat tab ids are client-side). Phone toggle: More screen. PTY tabs have no watch signal.
**APNs** (`apns.go`) is the second delivery kind in `pushToAll`, same decisions: HTTP/2 + ES256 provider JWT (reused 50 min)
from `<app-data>/apns.p8` + `apns.json {keyId, teamId, topic}`, read at startup, either absent = off. `apns_tokens`
(token, device_id, sandbox) via `push_subscribe_apns(token, sandbox)` / `push_unsubscribe_apns` (calling device, `deviceArg`);
revoke deletes them; 410 / `BadDeviceToken` / `Unregistered` / `DeviceTokenNotForTopic` delete the row. Payload: alert,
`thread-id` = phase key, `url` = the hash route. Never logs the key or a token (transport errors drop the URL). **Currently off on iOS** (`PushDelegate.enabled = false`, no `aps-environment`): no Apple key / explicit App ID yet.

**No manual GUI verification of any of this has been done.** Try first: pair a phone; kill the socket
mid-turn; revoke a device; heavy terminal output; ESC mid-turn.

### Orchestration is the main thread's job

There is **no Manager panel**. The per-repo orchestrator chat, its generated primer
(`managerPrimer.ts`), the `.burrow/manager.md` project prompt and the `control: true` session flag are
all gone — a normal thread orchestrates by spawning sub-agents, which land in the Right Panel's
Sub-agents surface (`parent_chat_id`). The `chats.control` column is still on the table, unread, because
dropping it would need a migration for nothing — but `archiveLegacyManagerChats()` (startup, once)
archives the rows that still carry `control = 1` and clears the flag, or an upgrade would resurrect one
Manager thread per project as an ordinary chat. Consequence in `spawn`: a call with a `parent_chat_id`
**always** forces `target: "chat"` — the exemption for a control chat is gone with it.

**Agent docs install** (`agentdocs.go`, at startup): Claude/Copilot get the `burrow` skill
(`agentdocs/skills/burrow/SKILL.md`); Codex gets the same content as a managed `<!-- BURROW:BEGIN/END -->`
block in `~/.codex/AGENTS.md`. The Claude delegation rule (`agentdocs/claude-rule.md`) is **no longer** in
`~/.claude/CLAUDE.md` (startup removes the old block): chats get it via `--append-system-prompt`, PTY tabs
via the **burrow Claude Code mod**.

**The burrow mod** (`agentdocs/mod/burrow`, written to `<app-data>/claude-mod/burrow`, loaded through
`CLAUDE_CODE_PLUGIN_DIRS` in every PTY; needs Claude Code ≥ 2.1.287). Only in a PTY (`BURROW_PTY_ID`):
`tool.call` reports running/waiting in-process and sets `BURROW_MOD=1`, so `burrow hook` skips
`PreToolUse`/`PostToolUse` (no sh+curl per tool call); `prompt.submit` attaches the rule as `context`
once per session. **Load-bearing:** on a Team/Enterprise login the built-in `cc-plugin-sec-default`
guard bypasses user-tier mods on `classic.*` and `prompt.compose/context/section` — so no turn-end,
permission or system-prompt hooks in the mod's `modules`; those are classic `hooks` entries in the
same `hooks/hooks.json` (the `cc-plugin-sec-default` guard governs mods, not settings hooks), each
running `burrow hook`. A second `PermissionRequest` group in that array runs `burrow approve` (below). Tests:
`claude plugin test src-wails/agentdocs/mod/burrow`.

### Answerable PTY permission prompts (`src-wails/ptypermissions.go`, `bin/burrow approve`)

A Claude tab's tool-permission prompt can be answered from Burrow (toast with Allow / Always / Deny **plus**
a banner above that tab's xterm showing the oldest request and a `+N` counter) while the TUI prompt stays
up. The second `PermissionRequest` hook (`burrow approve`, `timeout: 86400`) long-polls loopback
`POST /v1/permission_request?pty_id=` (signed; a tab key only for its own pty); `permRegistry` parks it, keyed by
`pty_id` + hash(`tool_name`,`tool_input`) (the payload has no `tool_use_id`), and publishes the pty's whole
pending list as `pty-permissions` (state, not delta). **Never falls back to allow:** every path that is not an
explicit answer — app down, any error, hook disconnect, phase leaving `waiting_approval`, `AskUserQuestion` /
`ExitPlanMode` (out of v1, TUI decides) — is empty stdout + exit 0 = TUI decides. Answers: `allow`, `deny`
(+message), `always` = `updatedPermissions` `addRules` with `destination: "session"` (Claude's first `addRules`
suggestion re-pointed at the session, else the exact Bash command / the tool). `chatPermissionRules` do **not**
apply to PTY tabs. Commands: `list_pty_permissions` (read), `answer_pty_permission` (operate) in `remoteAllowed`.
**Load-bearing (spiked, claude 2.1.291): Claude does NOT kill the hook when the user answers in the TUI** — it
lingers until Claude exits (then SIGTERM). So a request answered in the terminal is cleared by the **phase**
leaving `waiting_approval` (`PhaseStore.onChange` → `permRegistry.phaseChanged`; before `waiting_approval` was
ever observed only a turn end closes it, because the status hook races the approve hook), not by the
disconnect.

### Activity log + hang watch (`src-wails/activity.go`, `internal/control/verbs_activity.go`, `src/lib/activityLog.ts`)

Threadbear's activity log. Opt-in `uiPrefs.activityLog` (Settings → General, off by default): the main window (not
WindowApp, not a paired device) notes clicks on controls (aria-label / title / innerText ≤ 80 + surface from a selector
map), route changes, shortcuts (keymap id, noted in `keybindings.matches`), sends (`chatSession.submit`: images count,
mode — **never text**) and answers (`respond` kind / turn card). The **hang watch** is always on: longtask observer, else a
250 ms timer measuring lateness (WKWebView has no longtask), stalls ≥ 1 s, ≤ 1 per 10 s, with route + last entry.
Batched, flushed every 5 s via `activity_append` (re-encoded through `control.ActivityEntry`, unknown fields dropped,
strings clipped) into `<app-data>/activity/YYYY-MM-DD.jsonl`; files > 30 days pruned once a day. Read by the local-only
verb `activity [--summary] [--days N]`. Never sent anywhere.

### Agent secret requests (`src-wails/secretrequests.go`, `internal/control/verbs_secret.go`)

`burrow secret-request --name NAME --reason TEXT` (verb `secret_request`, **local only**, also an MCP tool) parks a
request owned by the caller (`chat:<BURROW_CHAT_ID>`, else `pty:<BURROW_PTY_ID>` — the CLI / burrow-mcp send
`caller_pty_id`) and blocks ≤ 15 min. Clients see it as state: `secret-requests` (whole list) / `list_secret_requests`
— **name, reason, `hasSaved`, never a value**; answered by `answer_secret_request(id, value, useSaved, remember)` /
`decline_secret_request` (operate — a paired phone answers too). `SecretRequestCard.vue`: above AgentChat's composer
(so also the tray panel's inline chat and the phone), as a banner above a tab's xterm. While pending an **in-flight**
owner is put in `waiting_input` (detail `Secret requested: NAME` → dots, tray count, toast, Web Push body), `Resume`d
on answer/decline/timeout; an idle shell's request is not marked. The answer becomes a 0600 file
`<app-data>/secrets/turn/<random>-<NAME>` (O_EXCL, dir 0700); the verb returns `{path, name}` only. The value is never
logged, emitted, put in `chat_stream`/SQLite/config or a result; a chat gets a name-only `Secret NAME provided /
declined` note. Files die when the owner's phase leaves flight (`onChange` → `phaseChanged`, which also fails the
owner's pending requests), after 30 min (sweep), and at startup (`secrets/turn` wiped). **Remember for this project**
(repo = root workspace, `parent_id ?? id`) stores `NAME="…"` (dotenv, escaped, temp+rename, 0600) in
`secrets/project-<repoId>.env`, never wiped at startup; **Use saved** = `useSaved: true`, Go reads the file itself —
the saved value never reaches a client and nothing is fulfilled without a click. Settings → Workspaces → Saved
secrets: `list_saved_secrets(repoId)` (names + dates) / `delete_saved_secret`.

### Backend (`src-wails/*.go`, bound as `App` methods)

One file per subsystem:

| File | Owns |
|------|------|
| `app.go` | PTY: `CreatePty`, `WritePty`, `ResizePty`, `KillPty`, `ListPtySessions` |
| `db.go` | `workspaces` + `terminal_tabs`; `<app-data>/workspaces.db`, WAL + `busy_timeout(5000)` (the chat-stream writer appends from its own goroutine) |
| `chats.go` | `chats` table, `ListChats`/`CreateChat`/`SaveChats`/`DeleteChat`, `chats-changed`, the one-time migration out of `config.json` |
| `chatstore.go` | `chat_messages`, `SaveChatMessages(chatID, json, foldedOrd)` / `LoadChatMessages` |
| `chatsearch.go` | `chat_fts` (FTS5) over user/assistant `$.text` of `chat_messages`, kept in sync by **triggers** (every writer — fold upsert, replace-all, prune, `DeleteChat` — is covered without remembering to); backfilled once when the table is first created; `SearchChats(query, limit)` → Spotlight's "IN CHATS". Triggers are why the DSN has `_txlock=immediate`: a deferred tx reads FTS5 shadow tables before taking the write lock, and SQLite skips `busy_timeout` for that upgrade |
| `chatstream.go` | append-only `chat_stream` + `chat_stream_state`; `emitChatLine` is the single door for agent output (persist, then emit) |
| `git.go` | `RunGit` wraps the system git binary |
| `forge.go`, `internal/forge/` | Provider-neutral PR operations over each forge's own CLI (`gh`, `glab`, `az repos`, `tea`). `internal/forge` owns the `Forge` interface, one normalized `PullRequest` struct and the four adapters; it takes an injected `Runner` and never imports `main`, so every adapter is tested against captured JSON with no network. The provider is detected from the remote URL, with a per-repo override (`workspaces.forge_provider`) that a worktree inherits by climbing `parent_id`. Optional fields ARE the capability model: a provider that cannot supply checks leaves them empty and the panel hides that section, rather than the app keeping a capability registry that can drift |
| `textgen.go` | `GenerateCommitMessage`, `GeneratePrContent`, `GenerateBranchName`, `GenerateChatTitle` |
| `fs.go` | `ReadDirShallow`, `WriteTextFile` |
| `bus.go` | `busEmit` is the single door for **every** client-visible event; numbers it into the ring unless `notRingable`; exactly **one** subscriber (`/v2/ws`'s per-connection subscription) |
| `phasestore.go`, `phasepoll.go`, `internal/agentphase` | agent phase (above) |
| `environment.go` | `environmentID()` — random id in `<app-data>/environment.json`; client records key off this, not IP/hostname |
| `endpoints.go`, `endpoints_tailscale.go` | `EndpointProvider` registry, `selectEndpoint()`, `remote_endpoints`; `RemotePairingEndpoint` (`remote_pairing_endpoint`) runs the list through `selectEndpoint` as seen from another machine — the address Settings' pairing QR uses |
| `remoteapi.go`, `remoteproto.go`, `remotews.go`, `shellstream.go`, `shellsnapshot.go` | the `/v2/ws` surface (above) |
| `remoteauth.go`, `remotedevices.go`, `remoteguard.go` | pairing, devices, startup guards (above) |

There is deliberately **no** bus → Wails-runtime sink: the desktop reads the bus through its own
`/v2/ws` connection like any client. The only names still on the Wails event channel (`menu-*`,
`float-*`, `update:*`, `window-closed`, `file-drop`) are emitted with `desktopEmit` (`desktop.go`) directly,
and `src/lib/wailsCompat/event.ts` routes exactly those prefixes. `events_test.go` greps every non-test
`.go` file for a direct `desktopEmit(` / `.Event.Emit(` against an explicit allowlist, so a new event can't quietly skip
remote clients.

### Background text generation (`src-wails/textgen.go`)

Commit messages, PR title/body, worktree branch names and chat titles are one-shot non-interactive CLI
calls: no PTY, no session, prompt over stdin, JSON schema out. Ported from t3code.

**One preference drives all four.** `ui.textGenerationModel` is `"kind::provider::model::effort"`
(effort optional; older shapes still parse). `ui.textGenerationPolicy`: `default` ·
`conventional_commits` · `repo_conventions` (the last shows the model `git log -20 --format=%s`).
`ui.textGenerationRules` is a free-text house rule appended to **commit and PR** prompts only. All three
live in Settings → General and **`src/stores/git.ts` reads them itself** (`textGenPrefs()`) — the model
*was* an argument, and every new feature forgot the policy.

Per-provider contracts (`generateTextJSONContext`), 180 s budget each:
- **Claude** — `-p --output-format json --json-schema <inline> [--model] [--effort]`, answer from
  `structured_output`. `claudeCliEffort`: `ultracode`→`xhigh`, `ultrathink` dropped.
- **Codex** — `exec --ephemeral --skip-git-repo-check -s read-only --config model_reasoning_effort="…"
  --output-schema <file> --output-last-message <file> -`. **`--output-schema` is what makes Codex answer
  in JSON at all.** Effort defaults to `low`.
- **Gemini / OpenCode** — prose-tolerant: `extractGeneratedJSON` digs the object out.
- **Apple** (`apple::apple::system`) — on-device Foundation Model via the **`burrow-fm`** Swift sidecar
  (`cmd/burrow-fm/main.swift`, `swiftc` in the Taskfile, signed with the other sidecars; looked up next to
  the executable, else `PATH`): prompt on stdin, `--schema` JSON Schema → `DynamicGenerationSchema` (guided
  generation), `--check` = model ready. 8192-token context: a prompt > `appleMaxPromptChars` (12 000) goes
  straight to `claude-haiku-5-5`, and any failure falls back there too (`textGenFallback`). Settings offers it
  only when `text_gen_apple_available` (= `--check`) says so, or while it is the current choice.

Every generated string passes a sanitizer (`sanitizeCommitSubject`, `sanitizePrTitle`,
`sanitizeChatTitle`, `sanitizeBranchFragment`) — the output goes straight into `git worktree add -b`.
Branch name and chat title return `""` on failure so the caller keeps what it already showed.

### OSC escape sequence protocol

| Sequence | Direction | Meaning |
|----------|-----------|---------|
| `\x1b]9998;running\x07` | PTY → app | Claude hook: processing user prompt |
| `\x1b]9998;waiting\x07` | PTY → app | Claude hook: waiting for user input |
| `\x1b]9998;done\x07` | PTY → app | Claude hook: turn complete |
| `\x1b]7501;state=…:msg=<b64>\x07` (or `ESC \`) | PTY → app | Program Status Protocol ([spec](https://www.superlogical.com/rex/docs/build/program-status.md)): any program reports idle/working/blocked/done/error. Parsed **server-side** (`internal/progstatus`, tapped in `daemonclient.go`'s read loop) into the PTY phase |

Writes go to `/dev/tty` with `2>/dev/null || true`. **No `burrow` subcommand uses OSC**: app actions go
over the loopback control API and results are exchanged as files in `BURROW_SESSION_DIR`, because agent
subprocesses have no controlling tty. `XTerm.vue` keeps a latent `OSC 9999;spawn` parser that nothing emits.

**OSC 7501** → `agentphase.ProgramStatus`: working→running, blocked(kind=permission)→waiting_approval, other blocked→
waiting_input, done→done, error→failed, idle/clear→idle (only cancels an in-flight turn, never an unseen done); `msg` →
`detail`. Root record only — child `id`s are ignored. A report marks the leaf `is_agent`, so the poll can't overwrite a
`blocked` with `PollBusy`; the shell-prompt branch clears it and settles leftovers to done (the spec's "drop working/
blocked on exit / next prompt"). Burrow never answers `OSC 7501 ; ?` — Claude Code probes with it and stays silent
without a reply, so its hooks/status file stay the only Claude inputs; an agent emitting both is one process, latest wins.

## Auto-update

Self-updater in Go (`src-wails/updater.go`). Manifest layout: a `latest.json` on **GitHub Releases** at `JBurdik/burrow-wails` (public), fetched from `https://github.com/JBurdik/burrow-wails/releases/latest/download/latest.json` — GitHub's `latest/download` alias always resolves to the newest release, so the endpoint never changes per version. `updateRepo` in `updater.go` and `repo :=` in the `justfile` must stay in sync.

**Go bindings:** `CheckUpdate()` → `UpdateInfo{available, version, current_version, notes, url, sha256}`; `InstallUpdate(url, sha256)` downloads → verifies → swaps the running `.app` → returns; `RelaunchApp()` re-`open`s the bundle and quits. Download progress is emitted on the `update:progress` event as `{received,total}`.

**Verification (two mandatory gates, both hard-fail):** the download's sha256 must match the digest in the HTTPS-fetched manifest, **and** the extracted bundle must be codesigned by team `9QY36KZ8JP` (`codesign --verify --strict --deep` + `TeamIdentifier=` check). No separate ed25519/minisign keypair — the Apple Developer ID signature the release build already carries *is* the trust anchor. Extraction shells out to `/usr/bin/tar` (preserves the symlinks/xattrs a bundle signature depends on).

**Frontend**: `src/stores/update.ts` + `UpdateBanner.vue` import `@tauri-apps/plugin-updater` / `-process` as their API surface, but Vite aliases both to shims in `src/lib/wailsCompat/` (`updater.ts` / `process.ts`) that call the Go bindings above and translate the `update:progress` event into the `Started`/`Progress`/`Finished` callback shape those imports expect — so the Vue components themselves never talk to Tauri, only to the compat shim.

**Releasing (`just release [patch|minor|major]`, default patch):** `just bump` lifts the version in lockstep across `src-wails/build/config.yml` (`info.version`, the single source of truth), `package.json` and `src-wails/version.go` (`appVersion`); then `build` (frontend → `wails3 task package` in `src-wails/Taskfile.yml`: binary + `.app` + daemon/mcp sidecars, version stamped into Info.plist) → `sign` (Developer ID, hardened runtime, `src-wails/build/darwin/entitlements.plist`; inner binaries first, then the bundle) → `notarize-app` (zip → notarytool → staple) → `dmg` (hdiutil → notarize → staple) → `pack` (`Burrow.app.tar.gz` + `latest.json` with the sha256) → commit bump → tag `vX.Y.Z` → push → `gh release create` with dmg + tarball + `latest.json`. `just verify` runs the full codesign/Gatekeeper/staple audit. Keychain creds: `BURROW_NOTARY_PWD` + the `BURROW_NOTARY` notarytool profile (`just notary-creds '<app-specific-password>'`).

## Documentation (`docs/`)

Standalone HTML reference pages (no build step — open directly in a browser). Keep these in sync when you change the corresponding code:

| File | Covers | Update when |
|------|--------|-------------|
| `docs/architecture.md` | Full rationale per subsystem — the long-form version of the Architecture section above | Changing any subsystem whose "why" is recorded there |
| `docs/context.html` | Whole-project overview: architecture, features, key files, Go/Wails bindings, shortcuts | Adding/removing a component, store, Go binding, agent, or shortcut |
| `docs/burrow.html` | The control API + `burrow` CLI: verb registry, transports, spawn/supervise/collect, result capture, agent-docs install | Adding or changing a verb, the `burrow` script, or `installAgentDocs` |
| `docs/superset-concept/index.html` | Concept study: how superset-sh/superset detects terminal/agent status (HTTP lifecycle hooks vs Burrow's OSC 9998 channel) | Reference only — reverse-engineered comparison, update if porting the hook model into Burrow |

`assets/` holds logos (`logo.png`, `burrowlogo-CUTOUT.png`). `index.html` is the **Vite app entry**, not documentation — do not treat it as a docs page.

## Vocabulary
- MC = mission control

## Plans (`docs/plans/`)

Feature plans and implementation notes live in `docs/plans/`. Read the relevant plan before starting a feature batch. Current plans:

| File | Covers |
|------|--------|
| `docs/plans/burrow-features-2026-06-02.md` | Status dots bug, tab reorder, Ctrl+1-9 tabs, ⌘1-9 workspace switch, project icons, git branch in title bar |

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **burrow-wails** (13682 symbols, 43194 relationships, 1189 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/burrow-wails/context` | Codebase overview, check index freshness |
| `gitnexus://repo/burrow-wails/clusters` | All functional areas |
| `gitnexus://repo/burrow-wails/processes` | All execution flows |
| `gitnexus://repo/burrow-wails/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->

## Agent skills

### Issue tracker

Issues live in GitHub Issues (`JBurdik/burrow-wails`, via `gh`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `CONTEXT.md` + `docs/adr/`, created lazily. See `docs/agents/domain.md`.
