package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"strconv"
	"strings"
	"time"
)

// The chat list, owned by Go and stored in SQLite alongside workspaces and
// terminal_tabs.
//
// It used to live in config.json under `chatSessions`, which the desktop
// frontend cached whole at boot and rewrote whole on every setConfig, while
// Go's RemoteCreateChat did its own read-modify-write of the same file. Two
// writers on one blob with no merge meant last-writer-wins on EVERY key: a
// chat the phone had just created was reverted by the desktop saving a font
// preference, and the chatIdCounter went back with it, so the next desktop
// chat took the id the phone was already using — and inherited its running
// CLI process.
//
// Two properties here do the real work:
//
//   - AUTOINCREMENT: ids come from the database and are never reused. Plain
//     INTEGER PRIMARY KEY recycles the highest freed rowid, which would hand a
//     new chat the id of a deleted one whose chat_stream rows still exist.
//   - SaveChats upserts and NEVER deletes. A client whose list predates
//     another client's creation cannot remove what it has not heard of;
//     removal is an explicit DeleteChat.
//
// What is left, stated rather than hidden: two clients editing the same field
// of the same chat at the same moment still resolve last-writer-wins. That is
// per-chat-per-field instead of per-file-per-anything, and `chats-changed`
// makes both sides converge within one round trip.

// Chat is one chat session. Deliberately NOT here: `busy` and `status`.
// `busy` was always persisted as false anyway, and the status IS the phase
// (pty_phase, keyed `chat:<id>`) — a second copy of it in a second table is
// exactly the drift the phase work removed.
type Chat struct {
	ID              int64  `json:"id"`
	WorkspaceID     int64  `json:"workspace_id"`
	Title           string `json:"title"`
	PinnedTitle     bool   `json:"pinned_title"`
	ClaudeSessionID string `json:"claude_session_id"`
	MessageCount    int64  `json:"message_count"`
	AgentKind       string `json:"agent_kind"`
	Transport       string `json:"transport"`
	Model           string `json:"model"`
	Branch          string `json:"branch"`
	// "" | "settled" | "active" — "" is the automatic bucket.
	SettledOverride string `json:"settled_override"`
	// 0 means not archived. A column, not a separate table: an archived chat
	// is still listed (the Sidebar has an Archived shelf) and unarchiving is
	// one UPDATE.
	ArchivedAt     int64 `json:"archived_at"`
	LastActivityAt int64 `json:"last_activity_at"`
	// 0 means top-level. A sub-agent spawned by a thread carries that thread's
	// id here: the Sidebar filters on it, the Right Panel scopes on it, and
	// DeleteChat cascades on it. A column rather than a title tag, because all
	// three of those would otherwise rest on a string.
	ParentChatID int64 `json:"parent_chat_id"`
	// Read-only on the wire: set by wait_result/collect_results (MarkCollected),
	// cleared by a new turn. SaveChats never writes it. The desktop's sub-agent
	// auto-archive sweep reads it so a result nobody has taken stays listed.
	CollectedAt int64 `json:"collected_at"`
	// Launch settings: how this chat's agent process is started. Read-only on
	// the wire like collected_at — SaveChats never writes them, so a client
	// that has never heard of them can't blank them. Written by CreateChat and
	// the one-time backfill (backfillChatLaunchSettings); resolved for a start
	// by resolveClaudeLaunch. "" = not set, fall back.
	Effort             string `json:"effort"`
	PermissionMode     string `json:"permission_mode"`
	ProfileID          string `json:"profile_id"`
	AppendSystemPrompt string `json:"append_system_prompt"`
	// Read-only on the wire: when auto-sleep stopped this chat's idle process
	// (chatsleep.go); 0 once a send starts it again.
	SleptAt int64 `json:"slept_at"`
	// Read-only on the wire: the one-line session recap (chatrecap.go).
	Recap string `json:"recap"`
	// Read-only on the wire: "" = a thread or sub-agent, "side" = a side chat
	// (chatside.go) — a fork of its parent_chat_id for a quick question, never
	// listed or collected as a sub-agent.
	Kind string `json:"kind"`
	// Read-only on the wire: unix ms the user snoozed this chat until
	// (ChatSnooze, chatsnooze.go); 0 = not snoozed. Settled while in the future.
	SnoozedUntil int64 `json:"snoozed_until"`
	// Read-only on the wire (chatlimit.go): unix ms a usage limit that failed
	// the last turn resets at (0 = none), and when the user armed an automatic
	// resume for (0 = not armed).
	LimitResetAt  int64 `json:"limit_reset_at"`
	LimitResumeAt int64 `json:"limit_resume_at"`
	// Read-only on the wire: the pull request linked to this thread (chatpr.go).
	// The forge is the workspace's. pr_state is the glyph's last known state
	// (open | draft | merged | closed), refreshed on push and when the card opens.
	PrNumber int64  `json:"pr_number"`
	PrURL    string `json:"pr_url"`
	PrState  string `json:"pr_state"`
	// Read-only on the wire: the last turn's end_turn as JSON (chatturnneeds.go),
	// "" = none. Cleared when the next turn starts.
	TurnNeeds string `json:"turn_needs"`
	// Read-only on the wire (chatnetresume.go): a turn cut by the network or a
	// restart waits to carry on by itself; reason network | restart.
	NetWaitAt     int64  `json:"net_wait_at"`
	NetWaitReason string `json:"net_wait_reason"`
	// Computed, not columns (chatattention.go): the thread-attention facts
	// every client used to derive itself. Read-only on the wire.
	ChatAttention
}

func chatsSchema() []string {
	return []string{
		`CREATE TABLE IF NOT EXISTS chats (
			id                INTEGER PRIMARY KEY AUTOINCREMENT,
			workspace_id      INTEGER NOT NULL,
			title             TEXT    NOT NULL DEFAULT '',
			pinned_title      INTEGER NOT NULL DEFAULT 0,
			claude_session_id TEXT    NOT NULL DEFAULT '',
			message_count     INTEGER NOT NULL DEFAULT 0,
			control           INTEGER NOT NULL DEFAULT 0,
			agent_kind        TEXT    NOT NULL DEFAULT '',
			transport         TEXT    NOT NULL DEFAULT '',
			model             TEXT    NOT NULL DEFAULT '',
			branch            TEXT    NOT NULL DEFAULT '',
			settled_override  TEXT    NOT NULL DEFAULT '',
			archived_at       INTEGER NOT NULL DEFAULT 0,
			last_activity_at  INTEGER NOT NULL DEFAULT 0,
			parent_chat_id    INTEGER NOT NULL DEFAULT 0,
			collected_at      INTEGER NOT NULL DEFAULT 0,
			effort            TEXT    NOT NULL DEFAULT '',
			permission_mode   TEXT    NOT NULL DEFAULT '',
			profile_id        TEXT    NOT NULL DEFAULT '',
			append_system_prompt TEXT NOT NULL DEFAULT '',
			resume_at         TEXT    NOT NULL DEFAULT '',
			slept_at          INTEGER NOT NULL DEFAULT 0,
			recap             TEXT    NOT NULL DEFAULT '',
			kind              TEXT    NOT NULL DEFAULT '',
			snoozed_until     INTEGER NOT NULL DEFAULT 0,
			limit_reset_at    INTEGER NOT NULL DEFAULT 0,
			limit_resume_at   INTEGER NOT NULL DEFAULT 0,
			limit_failed_at   INTEGER NOT NULL DEFAULT 0,
			limit_resumed_key TEXT    NOT NULL DEFAULT '',
			pr_number         INTEGER NOT NULL DEFAULT 0,
			pr_url            TEXT    NOT NULL DEFAULT '',
			pr_state          TEXT    NOT NULL DEFAULT '',
			turn_needs        TEXT    NOT NULL DEFAULT '',
			net_wait_at       INTEGER NOT NULL DEFAULT 0,
			net_wait_reason   TEXT    NOT NULL DEFAULT '',
			net_resume_tries  INTEGER NOT NULL DEFAULT 0
		)`,
		// A PR the user unlinked from a chat: auto-linking never re-adds it.
		`CREATE TABLE IF NOT EXISTS chat_pr_dismissed (
			chat_id   INTEGER NOT NULL,
			pr_number INTEGER NOT NULL,
			PRIMARY KEY (chat_id, pr_number)
		)`,
		`CREATE TABLE IF NOT EXISTS chat_migrations (
			name    TEXT PRIMARY KEY,
			done_at INTEGER NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS chats_workspace ON chats(workspace_id)`,
	}
}

// chatsPostAlterSchema is the part of the chats schema that references a
// column added by `alters` in db.go's migrate(). It must run AFTER those
// ALTER TABLEs: on a fresh DB, chatsSchema()'s CREATE TABLE already carries
// parent_chat_id, so this index would succeed even run early — but on an
// upgraded install the table pre-dates the column, chatsSchema()'s CREATE
// TABLE IF NOT EXISTS is a no-op, and an index on a column that does not
// exist yet fails with "no such column: parent_chat_id", which used to abort
// migrate() and leave a.db nil for every existing user.
func chatsPostAlterSchema() []string {
	return []string{
		`CREATE INDEX IF NOT EXISTS chats_parent ON chats(parent_chat_id)`,
	}
}

// The `control` column is deliberately absent: it flagged the old per-repo
// Manager thread, which is gone. The column itself stays on the table — an
// unused column costs nothing, and dropping it would need a migration on every
// existing database.
const chatColumns = `id, workspace_id, title, pinned_title, claude_session_id,
	message_count, agent_kind, transport, model, branch,
	settled_override, archived_at, last_activity_at, parent_chat_id, collected_at,
	effort, permission_mode, profile_id, append_system_prompt, slept_at, recap, kind, snoozed_until,
	limit_reset_at, limit_resume_at,
	pr_number, pr_url, pr_state, turn_needs, net_wait_at, net_wait_reason`

func scanChat(rows interface{ Scan(...any) error }) (Chat, error) {
	var c Chat
	err := rows.Scan(&c.ID, &c.WorkspaceID, &c.Title, &c.PinnedTitle, &c.ClaudeSessionID,
		&c.MessageCount, &c.AgentKind, &c.Transport, &c.Model, &c.Branch,
		&c.SettledOverride, &c.ArchivedAt, &c.LastActivityAt, &c.ParentChatID, &c.CollectedAt,
		&c.Effort, &c.PermissionMode, &c.ProfileID, &c.AppendSystemPrompt, &c.SleptAt, &c.Recap, &c.Kind, &c.SnoozedUntil,
		&c.LimitResetAt, &c.LimitResumeAt,
		&c.PrNumber, &c.PrURL, &c.PrState, &c.TurnNeeds, &c.NetWaitAt, &c.NetWaitReason)
	return c, err
}

// ListChats returns every chat, archived ones included — the client decides
// what to show, the same way it already does for terminal tabs.
func (a *App) ListChats() ([]Chat, error) {
	// Empty, never nil: a client maps over this without a guard, and JSON
	// null there is a broken first paint rather than an empty list.
	out := []Chat{}
	if a.db == nil {
		return out, nil
	}
	now := time.Now().UnixMilli()
	rows, err := a.db.Query(`SELECT ` + chatColumns + ` FROM chats ORDER BY id`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		c, err := scanChat(rows)
		if err != nil {
			return out, err
		}
		c.ChatAttention = chatAttentionFor(c, now)
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	a.fillWaitingOn(out, now)
	return out, nil
}

// CreateChat inserts a chat and returns it with the id the DATABASE assigned.
// c.ID is ignored on purpose: a client inventing its own id is the bug this
// table exists to remove.
func (a *App) CreateChat(c Chat) (Chat, error) {
	if a.db == nil {
		return Chat{}, fmt.Errorf("no database")
	}
	res, err := a.db.Exec(
		`INSERT INTO chats (workspace_id, title, pinned_title, claude_session_id,
			message_count, agent_kind, transport, model, branch,
			settled_override, archived_at, last_activity_at, parent_chat_id,
			effort, permission_mode, profile_id, append_system_prompt)
		 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		c.WorkspaceID, c.Title, c.PinnedTitle, c.ClaudeSessionID, c.MessageCount,
		c.AgentKind, c.Transport, c.Model, c.Branch,
		c.SettledOverride, c.ArchivedAt, c.LastActivityAt, c.ParentChatID,
		c.Effort, c.PermissionMode, c.ProfileID, c.AppendSystemPrompt,
	)
	if err != nil {
		return Chat{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return Chat{}, err
	}
	c.ID = id
	busEmit("chats-changed", nil)
	return c, nil
}

// SaveChats upserts the rows a client holds. It never deletes: a client whose
// list predates another client's creation must not be able to remove a row it
// has never heard of, which is the whole failure this replaced.
//
// A row with a non-positive id is skipped rather than inserted — an id is the
// database's to hand out (CreateChat), and silently inserting here would give
// a client back the id-invention it just lost.
func (a *App) SaveChats(chats []Chat) error {
	if a.db == nil {
		return fmt.Errorf("no database")
	}
	tx, err := a.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// workspace_id and branch are not written: set by CreateChat, changed only
	// by moveChat (chatmove.go). A client saves on every streamed message, so a
	// stale copy would otherwise move a chat straight back out of its worktree.
	stmt, err := tx.Prepare(
		`UPDATE chats SET title=?, pinned_title=?, claude_session_id=?,
			message_count=?, agent_kind=?, transport=?, model=?,
			settled_override=?, archived_at=?, last_activity_at=?, parent_chat_id=? WHERE id=?`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	for _, c := range chats {
		if c.ID <= 0 {
			continue
		}
		// A default title never overwrites a real one: Go titles a thread on
		// its first prompt (chattitle.go), and a client still holding
		// "Chat N" saves on every streamed message.
		title := c.Title
		if isDefaultChatTitle(title) {
			var cur string
			if tx.QueryRow(`SELECT title FROM chats WHERE id = ?`, c.ID).Scan(&cur) == nil && !isDefaultChatTitle(cur) {
				title = cur
			}
		}
		if _, err := stmt.Exec(title, c.PinnedTitle, c.ClaudeSessionID,
			c.MessageCount, c.AgentKind, c.Transport, c.Model,
			c.SettledOverride, c.ArchivedAt, c.LastActivityAt, c.ParentChatID, c.ID); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	// Marked so a client can skip the echo of its OWN save without also
	// skipping a create/delete that lands while that save is in flight.
	busEmit("chats-changed", map[string]any{"save": true})
	return nil
}

// DeleteChat removes a chat and, with it, every sub-agent spawned under it. A
// child exists only underneath its thread, so leaving it behind leaves a row no
// surface can reach. One statement each rather than a foreign key: the table is
// created without one on existing installs, and ON DELETE CASCADE needs
// PRAGMA foreign_keys per connection to fire at all.
func (a *App) DeleteChat(id int64) error {
	if a.db == nil {
		return fmt.Errorf("no database")
	}
	// Reject non-positive ids: parent_chat_id = 0 is the top-level marker, so a
	// cascade on id 0 would delete every thread in the database. A bad id has to
	// stay the harmless ErrNoRows it was before the cascade existed.
	if id <= 0 {
		return sql.ErrNoRows
	}
	// The transcript AND the raw stream go with the row (children's too): its
	// chat_fts entries are dropped by trigger, so a deleted chat stops turning
	// up in search. The stream used to stay behind — 20k rows per deleted chat.
	ids := []int64{id}
	if rows, err := a.db.Query(`SELECT id FROM chats WHERE parent_chat_id = ?`, id); err == nil {
		for rows.Next() {
			var c int64
			if rows.Scan(&c) == nil {
				ids = append(ids, c)
			}
		}
		rows.Close()
	}
	for _, c := range ids {
		if err := a.DeleteChatMessages(int(c)); err != nil {
			return err
		}
		_, _ = a.db.Exec(`DELETE FROM chat_pr_dismissed WHERE chat_id = ?`, c)
		_, _ = a.db.Exec(`DELETE FROM chat_pins WHERE chat_id = ?`, c)
		_, _ = a.db.Exec(`DELETE FROM chat_action_presses WHERE chat_id = ?`, c)
		if _, err := a.db.Exec(`DELETE FROM chat_schedules WHERE chat_id = ?`, c); err != nil {
			return err
		}
		if _, err := a.db.Exec(`DELETE FROM chat_queue WHERE chat_id = ?`, c); err != nil {
			return err
		}
	}
	if _, err := a.db.Exec(`DELETE FROM chats WHERE parent_chat_id = ?`, id); err != nil {
		return err
	}
	res, err := a.db.Exec(`DELETE FROM chats WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err == nil && n == 0 {
		return sql.ErrNoRows
	}
	if a.phases != nil {
		for _, c := range ids {
			a.phases.Forget("chat:" + strconv.FormatInt(c, 10))
		}
	}
	busEmit("chats-changed", nil)
	return nil
}

// StopChat terminates every live runtime owned by a chat before its row is
// removed. Child chats are included because DeleteChat removes them too; doing
// this first prevents an invisible child process from surviving its parent.
// A stopped or already-finished runtime is not an error: closing a settled
// chat must still clean up its transcript.
func (a *App) StopChat(id int64) error {
	if a.db == nil {
		return fmt.Errorf("no database")
	}
	if id <= 0 {
		return sql.ErrNoRows
	}

	rows, err := a.db.Query(`SELECT id, agent_kind, transport FROM chats WHERE id = ? OR parent_chat_id = ?`, id, id)
	if err != nil {
		return err
	}
	defer rows.Close()

	found := false
	for rows.Next() {
		var chatID int64
		var agentKind, transport string
		if err := rows.Scan(&chatID, &agentKind, &transport); err != nil {
			return err
		}
		found = true
		sessionID := strconv.FormatInt(chatID, 10)
		var stopErr error
		if transport == "codex-app-server" || agentKind == "codex" {
			stopErr = a.AcpStop(sessionID)
		} else if a.claudeMgr().Alive(sessionID) {
			stopErr = a.ClaudeStop(sessionID)
		}
		if stopErr != nil && !errors.Is(stopErr, os.ErrProcessDone) {
			return stopErr
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if !found {
		return sql.ErrNoRows
	}
	return nil
}

// chatIsSubagent reports whether id belongs to another chat — the guard the
// control API uses to refuse a sub-agent's own spawn calls. An unknown chat
// is not a sub-agent: false on any error, never a client-visible failure for
// what is really just "can't tell".
func (a *App) chatIsSubagent(id int64) bool {
	if a.db == nil {
		return false
	}
	var parent int64
	if err := a.db.QueryRow(`SELECT parent_chat_id FROM chats WHERE id = ?`, id).Scan(&parent); err != nil {
		return false
	}
	return parent > 0
}

// archiveLegacyManagerChats retires the per-repo Manager threads of older
// builds, once.
//
// The Manager was a chat like any other, kept out of every list by `control =
// 1`. With the Manager removed, nothing reads that column any more — so
// without this an upgrade would resurrect one Manager thread per project the
// user ever opened it in: auto-opened as a tab on restart, listed in the
// Sidebar, counted by agent_status, and shown on the phone.
//
// Archived rather than deleted: the row still owns a transcript, and the
// Archived shelf is where a chat the user no longer needs already goes.
// Clearing `control` in the same statement is what makes this one-shot —
// nothing sets the flag any more, so no row can qualify twice, and a chat the
// user later unarchives stays unarchived.
func (a *App) archiveLegacyManagerChats() {
	if a.db == nil {
		return
	}
	res, err := a.db.Exec(
		`UPDATE chats SET archived_at = ?, control = 0 WHERE control = 1 AND archived_at = 0`,
		time.Now().UnixMilli(),
	)
	if err != nil {
		log.Printf("chats: archiving legacy Manager threads: %v", err)
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		log.Printf("chats: archived %d legacy Manager thread(s)", n)
	}
}

// pruneOrphanChatStreams drops chat_stream / chat_stream_state rows whose chat
// row is gone. Older builds' DeleteChat removed the transcript but not the
// stream, so every deleted chat kept up to chatStreamKeep raw lines forever.
// Idempotent; cheap once there is nothing left to drop.
func (a *App) pruneOrphanChatStreams() {
	if a.db == nil {
		return
	}
	for _, t := range []string{"chat_stream", "chat_stream_state"} {
		res, err := a.db.Exec(`DELETE FROM ` + t + ` WHERE CAST(chat_id AS INTEGER) NOT IN (SELECT id FROM chats)`)
		if err != nil {
			log.Printf("chats: pruning orphan %s: %v", t, err)
			continue
		}
		if n, _ := res.RowsAffected(); n > 0 {
			log.Printf("chats: pruned %d orphan %s row(s)", n, t)
		}
	}
}

// migrateChatsFromConfig moves the config.json chat list into SQLite, once.
//
// Ids are PRESERVED, not reassigned: chat_stream(chat_id), chat_messages and
// pty_phase's `chat:<id>` keys all reference them, so a renumbering migration
// would orphan every transcript in the app. Afterwards the AUTOINCREMENT
// sequence is advanced past the highest migrated id, or the first new chat
// takes an id a migrated chat already holds and inherits its transcript.
func (a *App) migrateChatsFromConfig() {
	if a.db == nil {
		return
	}
	var existing int
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM chats`).Scan(&existing); err != nil {
		log.Printf("chats migration: count: %v", err)
		return
	}
	if existing > 0 {
		return // already migrated
	}

	raw, err := a.ReadConfig()
	if err != nil {
		return
	}
	var cfg map[string]any
	if json.Unmarshal([]byte(raw), &cfg) != nil || cfg == nil {
		// config.json is hand-editable (Settings offers "edit this by hand").
		// A broken file must leave an empty chat list, not abort startup.
		return
	}
	sessions, _ := cfg["chatSessions"].([]any)
	if len(sessions) == 0 {
		// Nothing to move. Still drop the keys below so a later hand-edit of
		// config.json cannot look like it would be honoured.
		a.dropMigratedChatKeys(cfg)
		return
	}

	tx, err := a.db.Begin()
	if err != nil {
		log.Printf("chats migration: begin: %v", err)
		return
	}
	defer tx.Rollback()

	moved := 0
	for _, rawSession := range sessions {
		s, ok := rawSession.(map[string]any)
		if !ok {
			continue
		}
		c := chatFromConfigSession(s)
		if c.ID <= 0 {
			continue // no id to preserve; a row nothing can reference
		}
		if _, err := tx.Exec(
			`INSERT OR IGNORE INTO chats (id, workspace_id, title, pinned_title,
				claude_session_id, message_count, agent_kind, transport,
				model, branch, settled_override, archived_at, last_activity_at)
			 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			c.ID, c.WorkspaceID, c.Title, c.PinnedTitle, c.ClaudeSessionID,
			c.MessageCount, c.AgentKind, c.Transport, c.Model, c.Branch,
			c.SettledOverride, c.ArchivedAt, c.LastActivityAt,
		); err != nil {
			log.Printf("chats migration: insert %d: %v", c.ID, err)
			return
		}
		moved++
	}

	// No manual sqlite_sequence bump: SQLite advances the AUTOINCREMENT
	// sequence itself on any insert whose explicit rowid exceeds the stored
	// value, which every one of these does. TestMigrationAdvancesThe...
	// asserts it rather than trusting it, because getting this wrong hands
	// the first new chat a migrated chat's id — and its transcript.
	// (sqlite_sequence has no UNIQUE constraint, so an ON CONFLICT upsert
	// against it is not even legal.)
	if err := tx.Commit(); err != nil {
		log.Printf("chats migration: commit: %v", err)
		return
	}
	log.Printf("chats migration: moved %d chat(s) from config.json into SQLite", moved)
	a.dropMigratedChatKeys(cfg)
}

// dropMigratedChatKeys removes the now-authoritative-elsewhere keys, so
// config.json does not keep a stale copy that looks like the source of truth.
//
// A desktop frontend still holding a pre-migration in-memory cache can write
// them back once. Harmless: nothing reads them again.
func (a *App) dropMigratedChatKeys(cfg map[string]any) {
	_, hadSessions := cfg["chatSessions"]
	_, hadCounter := cfg["chatIdCounter"]
	if !hadSessions && !hadCounter {
		return
	}
	delete(cfg, "chatSessions")
	delete(cfg, "chatIdCounter")
	out, err := json.Marshal(cfg)
	if err != nil {
		return
	}
	if err := a.WriteConfig(string(out)); err != nil {
		log.Printf("chats migration: prune config keys: %v", err)
	}
}

// chatFromConfigSession reads one config.json session object. Split out as a
// pure function so the field mapping is testable without a DB — it is the one
// place the old camelCase shape and the new column set meet.
func chatFromConfigSession(s map[string]any) Chat {
	num := func(key string) int64 {
		if v, ok := s[key].(float64); ok {
			return int64(v)
		}
		return 0
	}
	str := func(key string) string {
		if v, ok := s[key].(string); ok {
			return v
		}
		return ""
	}
	boolean := func(key string) bool {
		v, _ := s[key].(bool)
		return v
	}
	return Chat{
		ID:              num("id"),
		WorkspaceID:     num("workspaceId"),
		Title:           str("title"),
		PinnedTitle:     boolean("pinnedTitle"),
		ClaudeSessionID: str("claudeSessionId"),
		MessageCount:    num("messageCount"),
		AgentKind:       str("agentKind"),
		Transport:       str("transport"),
		Model:           str("model"),
		Branch:          str("branch"),
		SettledOverride: str("settledOverride"),
		ArchivedAt:      num("archivedAt"),
		LastActivityAt:  num("lastActivityAt"),
	}
}

// LastAssistantMessage is a finished sub-agent's answer: the last assistant
// entry in its transcript. The transcript is JSON payloads, so this decodes
// rather than querying a column that does not exist.
//
// `chat_messages` is written by the FRONTEND (AgentChat.vue's saveMessages).
// A sub-agent's parent workspace can be closed while the child keeps running
// — SubAgentHost.vue only mounts children of OPENED workspaces — and Go still
// drives that chat's phase to `done` from `chat_stream`, which IT owns and
// which needs no mounted view. Reading only `chat_messages` in that case
// returns "", nil: a silent, unrecoverable empty "success" that both
// wait_result and collect_results used to treat as a real (if empty) answer,
// marking the child collected with nothing to show for it. When the frontend
// table has nothing, this falls back to replaying Go's own chat_stream log —
// the same fold `foldChatLine` applies as lines arrive, done here from cold
// storage — before finally giving up with an explicit error rather than
// another empty success.
func (a *App) LastAssistantMessage(chatID int64) (string, error) {
	if a.db == nil {
		return "", fmt.Errorf("no database")
	}
	if text, ok, err := a.lastAssistantMessageFromChatMessages(chatID); err != nil {
		return "", err
	} else if ok {
		return text, nil
	}
	if text, ok, err := a.lastAssistantMessageFromChatStream(chatID); err != nil {
		return "", err
	} else if ok {
		return text, nil
	}
	return "", fmt.Errorf("chat %d has no assistant reply to return (transcript and stream log are both empty)", chatID)
}

// lastAssistantMessageFromChatMessages is LastAssistantMessage's primary
// source: the frontend-written transcript.
func (a *App) lastAssistantMessageFromChatMessages(chatID int64) (text string, ok bool, err error) {
	// No LIMIT: the loop below returns on the first assistant row it finds, and
	// database/sql streams rows rather than materializing them all up front, so
	// the scan stops there in practice. A LIMIT here previously meant a chat
	// with 50+ trailing tool/system rows after its real answer returned "", nil
	// — which wait_result/collect_results both treat as success, marking the
	// chat collected and handing the caller nothing. Do not re-add one.
	rows, err := a.db.Query(`SELECT payload_json FROM chat_messages WHERE chat_id = ? ORDER BY ord DESC`, chatID)
	if err != nil {
		return "", false, err
	}
	defer rows.Close()
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return "", false, err
		}
		var msg struct {
			Role string `json:"role"`
			Text string `json:"text"`
		}
		if json.Unmarshal([]byte(raw), &msg) == nil && msg.Role == "assistant" && strings.TrimSpace(msg.Text) != "" {
			return msg.Text, true, nil
		}
	}
	return "", false, rows.Err()
}

// lastAssistantMessageFromChatStream is the fallback: replay chat_stream —
// which Go writes regardless of whether any client ever mounted this chat —
// through the same event fold `foldChatLine` uses live, then take the last
// assistant bubble. Built from cold storage rather than reading the in-memory
// tail (chatTailMessages), because the whole point is to answer correctly
// even after a restart, with no fold resident in memory for this chat at all.
func (a *App) lastAssistantMessageFromChatStream(chatID int64) (text string, ok bool, err error) {
	events, err := a.LoadChatEventsSince(strconv.FormatInt(chatID, 10), 0)
	if err != nil {
		return "", false, err
	}
	all := make([]ProviderRuntimeEvent, 0, len(events))
	for _, batch := range events {
		all = append(all, batch.Events...)
	}
	msgs := foldEvents(all)
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role == "assistant" && strings.TrimSpace(msgs[i].Text) != "" {
			return msgs[i].Text, true, nil
		}
	}
	return "", false, nil
}

// UncollectedChildren is collect_results' chat half: finished sub-agents of this
// thread that nobody has taken yet. collected_at plays the role the .done files
// play for a PTY capture — without it collect_results returns the same answer
// forever.
func (a *App) UncollectedChildren(parentChatID int64) ([]int64, error) {
	out := []int64{}
	if a.db == nil {
		return out, nil
	}
	rows, err := a.db.Query(`SELECT id FROM chats WHERE parent_chat_id = ? AND collected_at = 0 AND kind != 'side' ORDER BY id`, parentChatID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return out, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// MarkCollected records that a chat sub-agent's result has been taken, so
// UncollectedChildren stops returning it.
func (a *App) MarkCollected(chatID int64) error {
	if a.db == nil {
		return fmt.Errorf("no database")
	}
	if _, err := a.db.Exec(`UPDATE chats SET collected_at = ? WHERE id = ?`, time.Now().UnixMilli(), chatID); err != nil {
		return err
	}
	busEmit("chats-changed", nil)
	return nil
}
