package main

// Hibernation (experiment `uiPrefs.hibernation`, plan 013, threadbear's quiet
// inbox second half): a top-level thread whose last turn ended with end_turn
// needs=nothing while its own sub-agents still work stays out of the Inbox —
// clients show it under Working as "Waiting on N" — and wakes by itself:
//   - a sub-agent that fails or blocks wakes it at once (its notice goes out as
//     today);
//   - a finished sub-agent's notice is held while siblings still work, and the
//     last one to finish sends every held result in ONE turn;
//   - after a day the hold lapses and whatever is held goes out.
//
// Derived, never stored: waiting_on on a list_chats row, and the same rule
// holds notices in noticeDeliveries. Not checked here (ponytail): the git loose
// ends (uncommitted files, unpushed commits) — they are still there when the
// thread wakes, so nothing is lost by waiting.

import (
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"burrow/internal/agentphase"
)

const hibernateMaxMs = int64(24 * time.Hour / time.Millisecond)

func (a *App) hibernationOn() bool {
	raw, err := a.ReadConfig()
	if err != nil {
		return false
	}
	var cfg struct {
		UI struct {
			On bool `json:"hibernation"`
		} `json:"uiPrefs"`
	}
	return json.Unmarshal([]byte(raw), &cfg) == nil && cfg.UI.On
}

// hibernationFor is pure: how many of parent's sub-agents it is waiting on, 0
// = not hibernating. The parent's own in-flight gate stays with the client
// (end_turn is called mid-turn, and a phase change emits no chats-changed).
func hibernationFor(parent Chat, children []Chat, phase func(id int64) agentphase.Phase, now int64) int {
	if parent.ParentChatID != 0 || parent.Kind == "side" || parent.ArchivedAt != 0 {
		return 0
	}
	var tn struct {
		Needs string `json:"needs"`
	}
	if json.Unmarshal([]byte(parent.TurnNeeds), &tn) != nil || tn.Needs != "nothing" {
		return 0
	}
	if now-parent.LastActivityAt > hibernateMaxMs {
		return 0
	}
	n := 0
	for _, c := range children {
		if c.Kind == "side" || c.ArchivedAt != 0 || !phase(c.ID).InFlight() {
			continue
		}
		// Less access than the parent: its report would reach the parent
		// without the OK a message upward needs, so the user stays in the loop.
		if permRank(c.PermissionMode) < permRank(parent.PermissionMode) {
			return 0
		}
		n++
	}
	return n
}

func (a *App) chatPhaseOf(id int64) agentphase.Phase {
	if a.phases == nil {
		return agentphase.Phase{}
	}
	return a.phases.Get("chat:" + strconv.FormatInt(id, 10))
}

// childrenOf reads parent's direct sub-agents.
func (a *App) childrenOf(parentID int64) []Chat {
	var out []Chat
	if a.db == nil {
		return out
	}
	rows, err := a.db.Query(`SELECT `+chatColumns+` FROM chats WHERE parent_chat_id = ?`, parentID)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		if c, err := scanChat(rows); err == nil {
			out = append(out, c)
		}
	}
	return out
}

// hibernating: parent's waiting count right now (0 when the experiment is off).
func (a *App) hibernating(parent Chat) int {
	if !a.hibernationOn() {
		return 0
	}
	return hibernationFor(parent, a.childrenOf(parent.ID), a.chatPhaseOf, time.Now().UnixMilli())
}

// fillWaitingOn sets waiting_on on every list_chats row.
func (a *App) fillWaitingOn(chats []Chat, now int64) {
	if !a.hibernationOn() {
		return
	}
	kids := map[int64][]Chat{}
	for _, c := range chats {
		if c.ParentChatID != 0 {
			kids[c.ParentChatID] = append(kids[c.ParentChatID], c)
		}
	}
	for i := range chats {
		if k := kids[chats[i].ID]; len(k) > 0 {
			chats[i].WaitingOn = hibernationFor(chats[i], k, a.chatPhaseOf, now)
		}
	}
}

// noteHibernationChange: a sub-agent starting or ending a turn changes its
// parent's waiting_on, which no phase event of the parent carries.
func (a *App) noteHibernationChange(chatID string, before, after agentphase.Phase) {
	if before.InFlight() == after.InFlight() || a.db == nil {
		return
	}
	var parent int64
	if a.db.QueryRow(`SELECT parent_chat_id FROM chats WHERE id = ?`, chatIDOf(chatID)).Scan(&parent) != nil || parent == 0 {
		return
	}
	if a.hibernationOn() {
		busEmit("chats-changed", nil)
	}
}

type heldNotice struct {
	childID int64
	key     string
	collect bool
}

// batchHeldNotices appends every other held, not-failed completion for
// parentID to text, so the last sibling to finish wakes the parent once with
// all of them. The caller claims the returned rows with its own.
func (a *App) batchHeldNotices(parentID, childID int64, key, text string, label *string) (string, []heldNotice) {
	rows, err := a.db.Query(`SELECT child_id, key, summary FROM subagent_notices
		WHERE parent_id = ? AND kind = 'done' AND delivered_at = 0 AND NOT (child_id = ? AND key = ?) ORDER BY created_at`, parentID, childID, key)
	if err != nil {
		return text, nil
	}
	type row struct {
		child   int64
		key, sm string
	}
	var held []row
	for rows.Next() {
		var r row
		if rows.Scan(&r.child, &r.key, &r.sm) == nil && !strings.HasPrefix(r.sm, "failed") {
			held = append(held, r)
		}
	}
	rows.Close()
	var out []heldNotice
	for _, r := range held {
		c, err := a.chatByID(r.child)
		if err != nil || c.CollectedAt != 0 {
			continue // gone or already collected: its own pass drops the row
		}
		t, collect := a.subagentDoneText(c, r.sm)
		text += "\n\n---\n\n" + t
		out = append(out, heldNotice{childID: r.child, key: r.key, collect: collect})
	}
	if len(out) > 0 {
		*label = strconv.Itoa(len(out)+1) + " sub-agents finished"
	}
	return text, out
}
