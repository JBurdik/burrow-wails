package main

import (
	"strings"
	"testing"
	"time"

	"burrow/internal/agentphase"
)

func TestHibernationFor(t *testing.T) {
	now := time.Now().UnixMilli()
	parent := Chat{ID: 1, TurnNeeds: `{"needs":"nothing"}`, LastActivityAt: now, PermissionMode: "acceptEdits"}
	running := map[int64]bool{2: true, 3: true}
	phase := func(id int64) agentphase.Phase {
		if running[id] {
			return agentphase.Phase{State: agentphase.Running}
		}
		return agentphase.Phase{State: agentphase.Done}
	}
	kids := []Chat{{ID: 2, PermissionMode: "acceptEdits"}, {ID: 3, PermissionMode: "full-access"}, {ID: 4}}
	with := func(f func(*Chat)) Chat { p := parent; f(&p); return p }

	cases := []struct {
		name   string
		parent Chat
		kids   []Chat
		want   int
	}{
		{"waits on its two running sub-agents", parent, kids, 2},
		{"asked the user something", with(func(p *Chat) { p.TurnNeeds = `{"needs":"you"}` }), kids, 0},
		{"no end_turn", with(func(p *Chat) { p.TurnNeeds = "" }), kids, 0},
		{"older than a day", with(func(p *Chat) { p.LastActivityAt = now - hibernateMaxMs - 1 }), kids, 0},
		{"a sub-agent itself", with(func(p *Chat) { p.ParentChatID = 9 }), kids, 0},
		{"nothing running", parent, []Chat{{ID: 4}}, 0},
		{"a running sub-agent with less access", parent, []Chat{{ID: 2, PermissionMode: "default"}}, 0},
		{"side chats don't count", parent, []Chat{{ID: 2, Kind: "side", PermissionMode: "acceptEdits"}}, 0},
	}
	for _, c := range cases {
		if got := hibernationFor(c.parent, c.kids, phase, now); got != c.want {
			t.Errorf("%s: %d, want %d", c.name, got, c.want)
		}
	}
}

// While siblings still work, a finished sub-agent's result is held; a failed
// one goes at once; the last to finish sends every held result in one turn.
func TestHibernationHoldsAndBatchesNotices(t *testing.T) {
	a, ws := noticeApp(t)
	writeConfig(t, map[string]any{"uiPrefs": map[string]any{"hibernation": true}})
	parent, _ := a.CreateChat(Chat{WorkspaceID: ws, Transport: "claude-cli"})
	var kids []Chat
	for _, title := range []string{"One", "Two", "Three"} {
		c, _ := a.CreateChat(Chat{WorkspaceID: ws, Transport: "claude-cli", Title: title, ParentChatID: parent.ID})
		assistantSays(t, a, c.ID, title+" done")
		step(a, c.ID, ProviderRuntimeEvent{Type: EvtTextDelta})
		kids = append(kids, c)
	}
	if _, err := a.db.Exec(`UPDATE chats SET turn_needs = '{"needs":"nothing"}', last_activity_at = ? WHERE id = ?`, time.Now().UnixMilli(), parent.ID); err != nil {
		t.Fatal(err)
	}
	a.phases.Apply(chatKey(parent.ID), agentphase.Event{Kind: agentphase.HookDone})
	list, _ := a.ListChats()
	for _, c := range list {
		if c.ID == parent.ID && c.WaitingOn != 3 {
			t.Fatalf("waiting_on = %d, want 3", c.WaitingOn)
		}
	}

	s := &sink{}
	step(a, kids[0].ID, ProviderRuntimeEvent{Type: EvtTurnCompleted})
	if got := a.deliverSubagentNotices(time.Now(), s.send); len(got) != 0 {
		t.Fatalf("delivered %v while siblings still work", got)
	}
	step(a, kids[1].ID, ProviderRuntimeEvent{Type: EvtTurnFailed, Message: "boom"})
	if got := a.deliverSubagentNotices(time.Now(), s.send); len(got) != 1 || got[0] != kids[1].ID {
		t.Fatalf("failed sub-agent: delivered %v, want it at once", got)
	}
	step(a, kids[2].ID, ProviderRuntimeEvent{Type: EvtTurnCompleted})
	got := a.deliverSubagentNotices(time.Now(), s.send)
	if len(got) != 2 || len(s.text) != 2 {
		t.Fatalf("last finish: delivered %v in %d sends, want 2 results in one", got, len(s.text))
	}
	if !strings.Contains(s.text[1], "Three done") || !strings.Contains(s.text[1], "One done") {
		t.Fatalf("batched text = %q", s.text[1])
	}
}

// A failed send puts the batched siblings back too.
func TestHibernationBatchUnclaimedOnBusy(t *testing.T) {
	a, ws := noticeApp(t)
	writeConfig(t, map[string]any{"uiPrefs": map[string]any{"hibernation": true}})
	parent, _ := a.CreateChat(Chat{WorkspaceID: ws, Transport: "claude-cli"})
	for _, title := range []string{"One", "Two"} {
		c, _ := a.CreateChat(Chat{WorkspaceID: ws, Transport: "claude-cli", Title: title, ParentChatID: parent.ID})
		assistantSays(t, a, c.ID, title)
		step(a, c.ID, ProviderRuntimeEvent{Type: EvtTextDelta})
		step(a, c.ID, ProviderRuntimeEvent{Type: EvtTurnCompleted})
	}
	a.phases.Apply(chatKey(parent.ID), agentphase.Event{Kind: agentphase.HookDone})
	if got := a.deliverSubagentNotices(time.Now(), (&sink{err: errChatBusy}).send); len(got) != 0 {
		t.Fatalf("busy: delivered %v", got)
	}
	var n int
	_ = a.db.QueryRow(`SELECT COUNT(*) FROM subagent_notices WHERE delivered_at = 0`).Scan(&n)
	if n != 2 {
		t.Fatalf("%d notices pending after a busy send, want 2", n)
	}
}
