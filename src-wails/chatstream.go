package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"strconv"
	"strings"
	"sync"
	"time"

	"burrow/internal/agentphase"
)

// Live chat stream log. Phase 1 of docs/plans/003-view-state-routes.md.
//
// chat_messages holds the *rendered* transcript, written once per turn by the
// frontend. That is fine while a chat component stays mounted forever, but it
// is not enough to unmount one: deltas emitted while nothing is listening are
// gone, because busEmit is fire-and-forget. So every raw agent line also lands
// here, append-only under a monotonic per-chat `ord`, and can be replayed from
// any point.
//
// The shape is the bottom half of t3code's event sourcing (`orchestration_events`
// + `sequence`). Deliberately without its top half: no server-side projector.
// The frontend reducer stays the only thing that turns raw lines into messages,
// so there is no parsing logic to keep in sync across two languages.
//
// ponytail: rows are the transport's own lines, opaque. Nothing server-side
// looks inside them, and both transports (Claude stream-json, ACP JSON-RPC)
// fit the same columns.

const (
	// chatStreamQueue is the backlog tolerated before lines get dropped. A
	// chat's own turn is bursty but small; this is minutes of the loudest
	// output we have seen.
	chatStreamQueue = 4096
	// chatStreamKeep bounds one chat's log. Replay only ever needs what a
	// mounted component missed, plus enough to rebuild the turn in flight
	// after a crash — not the chat's whole history, which chat_messages
	// already holds.
	//
	// ponytail: trim by row count, not by turn boundary. The backend does not
	// parse lines, so it cannot see turns; counting is the only cheap ceiling.
	// If replay ever comes up short, trim on turn boundaries instead.
	chatStreamKeep = 20000
	// chatStreamHardKeep is the ceiling that applies even to lines nobody has
	// folded yet. Without it a chat whose fold never advances (a stuck
	// noPersist latch in chattranscript.go, say — see trim's comment) grows
	// the DB forever; with it, such a chat loses its oldest lines instead.
	// Losing them is bad, so the limit is far above anything a real session
	// reaches, and trim logs every time this ceiling is what did the
	// deleting — it is a backstop against a bug, not a routine trim, and
	// reaching it should always be investigated, not just tolerated.
	chatStreamHardKeep = 200000
	// chatStreamTrimEvery keeps the DELETE off the hot path — one trim per
	// this many appends per chat.
	chatStreamTrimEvery = 1000
)

func chatStreamSchema() []string {
	return []string{
		// folded_ord = the first ord the frontend has NOT yet folded into
		// chat_messages. This is t3code's projection_state.last_applied_sequence,
		// and the only reason it exists is the trim: without it the trim is a
		// blind cut that can delete lines nobody has rendered yet, so a restart
		// finds a hole in the middle of a turn. We take the column, not their
		// server-side projector.
		`CREATE TABLE IF NOT EXISTS chat_stream_state (
			chat_id TEXT PRIMARY KEY,
			folded_ord INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS chat_stream (
			chat_id TEXT NOT NULL,
			ord INTEGER NOT NULL,
			kind TEXT NOT NULL,
			line TEXT NOT NULL,
			PRIMARY KEY (chat_id, ord)
		)`,
	}
}

// ChatStreamLine is one recorded agent line. `Kind` is the event topic minus
// the chat id ("claude-data", "acp-data", "acp-req"): a chat listens on more
// than one channel, and a replay has to put each line back on the one it came
// from. Ord is shared across kinds, so their relative order survives too.
type ChatStreamLine struct {
	Ord  int64  `json:"ord"`
	Kind string `json:"kind"`
	Line string `json:"line"`
}

type chatStreamRow struct {
	chatID string
	line   ChatStreamLine
	done   chan struct{} // flush barrier: closed once every earlier row is written
}

// chatStreamWriter serialises appends onto one goroutine so the stream path
// never waits on SQLite. Ords are handed out synchronously (under mu) rather
// than in the writer, so the caller can emit the ord alongside the line and a
// remounting client can dedupe against it.
type chatStreamWriter struct {
	db *sql.DB
	ch chan chatStreamRow

	mu      sync.Mutex
	nextOrd map[string]int64
	appends map[string]int
	// tails holds each chat's folded transcript (chattranscript.go). There is
	// ONE writer for the app, so this is keyed by chat id like nextOrd and
	// appends, and guarded by the same mu. mu IS held across one SQLite call
	// — loadMaxOrdLocked's QueryRow in append, only the first time a given
	// chat is seen this run, since nextOrd caches the result after that — but
	// it is never taken while a chatTail's own mu is held (see the t.mu →
	// w.mu lock-order note on lockChatTail in chattranscript.go).
	tails       map[string]*chatTail
	splices     map[string]*chatSpliceLog // chatsplice.go
	dropped     int
	hardCapHits map[string]int
}

func newChatStreamWriter(db *sql.DB) *chatStreamWriter {
	w := &chatStreamWriter{
		db:          db,
		ch:          make(chan chatStreamRow, chatStreamQueue),
		nextOrd:     map[string]int64{},
		appends:     map[string]int{},
		tails:       map[string]*chatTail{},
		splices:     map[string]*chatSpliceLog{},
		hardCapHits: map[string]int{},
	}
	go w.run()
	return w
}

func (a *App) chatStream() *chatStreamWriter {
	if a.db == nil {
		return nil
	}
	a.streamOnce.Do(func() { a.streamW = newChatStreamWriter(a.db) })
	return a.streamW
}

// append records one raw agent line and returns its ord. A full queue
// drops the line rather than stalling the agent's output — a gap in replay is
// recoverable, a stalled stream is not.
func (w *chatStreamWriter) append(chatID, kind, line string) int64 {
	w.mu.Lock()
	ord, ok := w.nextOrd[chatID]
	if !ok {
		ord = w.loadMaxOrdLocked(chatID)
	}
	w.nextOrd[chatID] = ord + 1
	w.mu.Unlock()

	select {
	case w.ch <- chatStreamRow{chatID: chatID, line: ChatStreamLine{Ord: ord, Kind: kind, Line: line}}:
	default:
		w.mu.Lock()
		w.dropped++
		n := w.dropped
		w.mu.Unlock()
		if n == 1 || n%1000 == 0 {
			log.Printf("chat stream: write queue full, dropped %d line(s)", n)
		}
	}
	return ord
}

// flush blocks until every row queued before the call is in chat_stream. A
// delete by ord range needs it: a line already numbered but still queued would
// otherwise be inserted after the delete and survive the cut.
func (w *chatStreamWriter) flush() {
	done := make(chan struct{})
	w.ch <- chatStreamRow{done: done}
	<-done
}

// loadMaxOrdLocked resumes a chat's numbering across app restarts, so a replay
// after a crash sees one continuous sequence. Runs once per chat per run.
//
// Never below folded_ord: a clear or rewind deletes every stream line, and
// the ord (= the splice revision clients hold, chatsplice.go) must keep
// counting past them, not restart at 0.
func (w *chatStreamWriter) loadMaxOrdLocked(chatID string) int64 {
	var next sql.NullInt64
	if err := w.db.QueryRow(
		`SELECT MAX(COALESCE((SELECT MAX(ord) + 1 FROM chat_stream WHERE chat_id = ?), 0),
		            COALESCE((SELECT folded_ord FROM chat_stream_state WHERE chat_id = ?), 0))`,
		chatID, chatID).Scan(&next); err != nil {
		log.Printf("chat stream: max ord for %s: %v", chatID, err)
		return 0
	}
	return next.Int64
}

func (w *chatStreamWriter) run() {
	for row := range w.ch {
		if row.done != nil {
			close(row.done)
			continue
		}
		if _, err := w.db.Exec(
			`INSERT OR REPLACE INTO chat_stream (chat_id, ord, kind, line) VALUES (?, ?, ?, ?)`,
			row.chatID, row.line.Ord, row.line.Kind, row.line.Line,
		); err != nil {
			log.Printf("chat stream: append %s#%d: %v", row.chatID, row.line.Ord, err)
			continue
		}
		w.mu.Lock()
		w.appends[row.chatID]++
		due := w.appends[row.chatID] >= chatStreamTrimEvery
		if due {
			w.appends[row.chatID] = 0
		}
		w.mu.Unlock()
		if due {
			w.trim(row.chatID, row.line.Ord)
		}
	}
}

// trim drops lines that are both old and already folded into chat_messages.
// "Already folded" is the routine constraint: age alone does not delete an
// unfolded line, because it is the only copy of that part of the transcript.
//
// The one deliberate exception is chatStreamHardKeep: if a chat's fold never
// advances at all (see the constant's comment — most likely a latched
// noPersist in chattranscript.go), folded_ord protects unfolded rows forever
// and the table grows without bound. The hard cap overrides that protection
// so growth stays bounded, but only once a chat is far enough past normal
// that reaching it is itself a bug, not routine trimming — and when it fires,
// it says so loudly (see the log below) rather than deleting silently.
func (w *chatStreamWriter) trim(chatID string, latestOrd int64) {
	cutoff := latestOrd - chatStreamKeep
	// An absent marker means nothing has been folded, which is the same
	// cutoff as folded_ord = 0 — but the two are NOT the same thing to
	// adoption, which is why foldedOrd reports absence separately.
	marker, _, readErr := w.foldedOrd(chatID)
	foldProtected := marker - 1
	if foldProtected < cutoff {
		cutoff = foldProtected
	}
	// readErr genuinely absent (no row) reads the same as readErr transient
	// (a SELECT failure) above — both give foldProtected = -1 — but they must
	// NOT be treated the same below: a transient error is not evidence the
	// fold is stuck, only that this one read failed, and for any chat whose
	// ord has passed chatStreamHardKeep that would otherwise fire the "fold
	// has likely stopped advancing" diagnostic about a perfectly healthy
	// chat. Skip the hard-cap escalation entirely on a read error — the next
	// scheduled trim gets a fresh read — rather than guess.
	if hard := latestOrd - chatStreamHardKeep; readErr == nil && hard > cutoff {
		w.mu.Lock()
		w.hardCapHits[chatID]++
		hits := w.hardCapHits[chatID]
		w.mu.Unlock()
		if hits == 1 || hits%1000 == 0 {
			// The hard cap is raising the cutoff above what the fold marker
			// would protect, i.e. it is about to delete lines nobody has
			// folded yet. That is only supposed to happen as a bounded
			// backstop against a stuck fold, so name what is being lost and
			// why, loudly enough that someone can go fix the chat whose fold
			// got stuck — but only once per 1000 hits per chat, the same
			// treatment append (above) gives its own drop counter, so a
			// permanently stuck fold logs a message instead of a flood.
			log.Printf(
				"chat stream: hard cap trimming chat %s past the fold marker — dropping unfolded ord <= %d (fold-protected cutoff would have been %d, folded_ord=%d, hit #%d); this chat's fold has likely stopped advancing (check for a latched noPersist)",
				chatID, hard, foldProtected, marker, hits,
			)
		}
		cutoff = hard
	}
	if cutoff < 0 {
		return
	}
	if _, err := w.db.Exec(
		`DELETE FROM chat_stream WHERE chat_id = ? AND ord <= ?`, chatID, cutoff,
	); err != nil {
		log.Printf("chat stream: trim %s: %v", chatID, err)
	}
}

// foldedOrd reports the chat's fold marker, whether the row exists at all,
// and whether the read itself failed. The second return is load-bearing: a
// chat that has never had a marker written (the config.json import and every
// client save that passes foldedOrd = -1) reads back as 0, which is
// indistinguishable from "folded nothing" — and adoption folding a whole
// surviving stream on top of rows that already account for it duplicates the
// transcript permanently. The third return matters to exactly one caller,
// trim's hard-cap branch: for the ROUTINE cutoff below, a genuinely absent
// marker and a failed read both mean "protect everything, don't trim" and
// that is the right call either way — but the hard cap treats a stuck fold as
// a bug worth logging loudly, and a transient SELECT failure is not that; it
// is not "no trim" the way the routine branch's absence is.
func (w *chatStreamWriter) foldedOrd(chatID string) (int64, bool, error) {
	var ord int64
	err := w.db.QueryRow(`SELECT folded_ord FROM chat_stream_state WHERE chat_id = ?`, chatID).Scan(&ord)
	if err == sql.ErrNoRows {
		return 0, false, nil
	}
	if err != nil {
		log.Printf("chat stream: folded ord for %s: %v", chatID, err)
		// Unknown, so treat it as absent for the routine cutoff (the
		// cautious reading — no trim, no catch-up — rather than "nothing
		// folded"), but report the error so the hard-cap branch can tell
		// this apart from a chat that really has never been folded.
		return 0, false, err
	}
	return ord, true, nil
}

// emitChatLine is the single door for agent output: persist, then emit. Both
// the Claude stream-json runtime and the ACP runtime go through it, so an
// unmounted chat behaves the same whichever agent is talking.
//
// The payload is {ord, line} rather than the bare line, because a client has
// to be able to say how far it has folded the stream into its transcript
// (chat_stream_state.folded_ord). Inferring that server-side would mean
// assuming every emitted line was actually processed — false across a crash,
// and the trim would then delete lines nobody rendered.
func (a *App) emitChatLine(chatID, kind, line string) {
	a.chatRT.touchChat(chatID, time.Now())
	var ord int64 = -1
	if w := a.chatStream(); w != nil {
		ord = w.append(chatID, kind, line)
	}
	busEmit(kind+"-"+chatID, ChatStreamLine{Ord: ord, Kind: kind, Line: line})
	noteClaudeRateLimit(kind, line)

	// Also publish the provider-neutral reading of the line (providerruntime.go).
	// Running alongside the raw channel rather than replacing it: the desktop
	// still reduces raw lines, so this can be adopted one consumer at a time
	// instead of in one flip. The remote client is the first that wants it — it
	// has been re-implementing the protocol to a shallower depth.
	if events := NormalizeChatLine(kind, line, ord); len(events) > 0 {
		busEmit("chat-event-"+chatID, ChatEventBatch{Ord: ord, Events: events})

		if a.phases != nil {
			for _, e := range events {
				a.noteUsageLimitEvent(chatID, e, time.Now())
				a.noteNetFailure(chatID, e, time.Now())
				if pev, ok := chatPhaseEvent(e); ok {
					before := a.phases.Get("chat:" + chatID)
					a.applyChatPhase(chatID, pev) // also settles the turn audit
					after := a.phases.Get("chat:" + chatID)
					a.noteSubagentPhase(chatID, before, after, e)
				a.noteHibernationChange(chatID, before, after)
					if before.InFlight() && !after.InFlight() {
						a.kickChatDelivery() // queued follow-ups go out now, not on the next sweep
					}
				}
			}
			if a.phases.Get("chat:"+chatID).State == agentphase.Running {
				a.clearSettledOverrideOnRunning(chatID)
				a.clearCollectedOnRunning(chatID)
				a.clearUsageLimitOnRunning(chatID)
				a.clearNetWaitOnRunning(chatID)
			}
		}

		// Fold the SAME events into the server-owned transcript
		// (chattranscript.go). Handing the events over rather than the line
		// keeps NormalizeChatLine at one call per line: two readings of the
		// same line that had to agree anyway.
		a.foldChatLine(chatID, ord, events)

		// Plan / changed-files transcript notes (chatturnnotes.go). Last, so a
		// note lands after the line that triggered it; it re-enters this
		// function as a chat-note line, which it ignores.
		a.chatTurnNotes(chatID, kind, events)
	}
}

// clearSettledOverrideOnRunning drops a stale "settled" pin the moment a chat
// re-enters Running. This used to be exclusively client-side (claudeChats.ts's
// sync(), which clears its LOCAL settledOverride on a "running" patch) — fine
// while only the desktop existed, but that only fires when SOME desktop
// AgentChat.vue instance has that exact chat mounted to receive the patch. A
// turn driven from the phone, or from a desktop that simply isn't looking at
// this chat, never clears it, so a chat pinned "settled" earlier stays parked
// in the Settled shelf forever even while it is actively streaming — it does
// not vanish, it is just buried where nobody looks. Doing it here means every
// activity path (phone, desktop, hook-driven) unsettles the same shared row.
//
// last_activity_at moves together with the override, same as sync()'s
// `s.lastActivityAt = Date.now()` alongside its own clear: settledFor()'s
// fallback re-settles by age once the override no longer forces true, so
// clearing the override without a fresh timestamp would just trade one
// permanently-settled reason for another the instant a client reloads the
// list — the row would look untouched in years to whichever client asks.
func (a *App) clearSettledOverrideOnRunning(chatID string) {
	id, err := strconv.ParseInt(chatID, 10, 64)
	if err != nil {
		return
	}
	res, err := a.db.Exec(`UPDATE chats SET settled_override = '', last_activity_at = ? WHERE id = ? AND settled_override = 'settled'`,
		time.Now().UnixMilli(), id)
	if err != nil {
		log.Printf("clear settled override for chat %d: %v", id, err)
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		busEmit("chats-changed", nil)
	}
}

// clearCollectedOnRunning un-collects a chat sub-agent the moment its phase
// re-enters Running: collected_at only exists so collect_results doesn't
// return the same finished answer forever (chats.go's UncollectedChildren),
// but a child steered with chat_send into a NEW turn after already being
// collected has a fresh answer coming — one collect_results would otherwise
// never see again, since UncollectedChildren filters on collected_at = 0.
// Same trigger and same shape as clearSettledOverrideOnRunning right above:
// both are stale per-chat bookkeeping a new turn invalidates.
func (a *App) clearCollectedOnRunning(chatID string) {
	id, err := strconv.ParseInt(chatID, 10, 64)
	if err != nil {
		return
	}
	res, err := a.db.Exec(`UPDATE chats SET collected_at = 0 WHERE id = ? AND collected_at != 0`, id)
	if err != nil {
		log.Printf("clear collected_at for chat %d: %v", id, err)
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		busEmit("chats-changed", nil)
	}
}

// PublishChatNote records a client-authored transcript row or patch (a
// system-info marker, a permission receipt, attached images / elapsed turn
// time on a user bubble) through the same door agent output uses. Publishing
// through emitChatLine buys the live fan-out, the chat_stream row and the
// folded_ord replay for free — the same three properties chatUserKind's
// ClaudeSend/AcpSend publication got in the commit this one follows.
//
// The JSON is validated before it is handed to emitChatLine: a malformed note
// here is an error the CALLER sees, rather than a line that gets written to
// chat_stream and then silently normalizes to nothing on every future replay.
func (a *App) PublishChatNote(chatID string, note string) error {
	if normalizeChatNote(note, 0) == nil {
		return fmt.Errorf("publish_chat_note: not a valid chat note: %s", note)
	}
	note = a.noteImagesByRef(chatID, note)
	a.emitChatLine(chatID, chatNoteKind, note)
	return nil
}

// ChatEventBatch is one raw line's worth of domain events. Batched rather than
// emitted one by one so their order, and the ord they came from, survive.
type ChatEventBatch struct {
	Ord    int64                  `json:"ord"`
	Events []ProviderRuntimeEvent `json:"events"`
}

// LoadChatEventsSince replays the recorded stream as domain events — the same
// catch-up LoadChatStreamSince offers, for a client that does not want to know
// any provider's wire format.
func (a *App) LoadChatEventsSince(chatID string, since int64) ([]ChatEventBatch, error) {
	lines, err := a.LoadChatStreamSince(chatID, since)
	if err != nil {
		return nil, err
	}
	out := []ChatEventBatch{}
	for _, l := range lines {
		if events := NormalizeChatLine(l.Kind, l.Line, l.Ord); len(events) > 0 {
			out = append(out, ChatEventBatch{Ord: l.Ord, Events: events})
		}
	}
	return out, nil
}

// LoadChatStreamSince returns the raw lines recorded at ord >= since, oldest
// first — what a chat missed while it was unmounted. Bound to the frontend for
// phase 2 (replay on mount).
func (a *App) LoadChatStreamSince(chatID string, since int64) ([]ChatStreamLine, error) {
	if a.db == nil {
		return nil, nil
	}
	rows, err := a.db.Query(
		`SELECT ord, kind, line FROM chat_stream WHERE chat_id = ? AND ord >= ? ORDER BY ord`,
		chatID, since,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChatStreamLine{}
	for rows.Next() {
		var l ChatStreamLine
		if err := rows.Scan(&l.Ord, &l.Kind, &l.Line); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close() // storing images below writes; don't hold the read open
	for i := range out {
		out[i].Line = a.lineImagesByRef(chatID, out[i].Kind, out[i].Line)
	}
	return out, nil
}

// ChatFoldedOrd is where a client resumes replay from after an app restart:
// everything below it is already in chat_messages.
func (a *App) ChatFoldedOrd(chatID string) (int64, error) {
	if a.db == nil {
		return 0, nil
	}
	var ord int64
	err := a.db.QueryRow(`SELECT folded_ord FROM chat_stream_state WHERE chat_id = ?`, chatID).Scan(&ord)
	if err == sql.ErrNoRows {
		return 0, nil
	}
	return ord, err
}

// deleteChatStream drops a chat's log. Called from DeleteChatMessages so a
// deleted chat leaves nothing behind and the frontend keeps one delete call.
func (a *App) deleteChatStream(chatID string) error {
	if a.db == nil {
		return nil
	}
	if _, err := a.db.Exec(`DELETE FROM chat_stream_state WHERE chat_id = ?`, chatID); err != nil {
		return err
	}
	if w := a.chatStream(); w != nil {
		w.mu.Lock()
		delete(w.nextOrd, chatID)
		delete(w.appends, chatID)
		// The folded transcript goes with it, or a deleted-then-recreated
		// chat inherits the old one. Anything still folding against the
		// removed tail can no longer persist — persistChatTail checks that
		// its tail is still the map's.
		delete(w.tails, chatID)
		w.dropSpliceLogLocked(chatID)
		w.mu.Unlock()
	}
	_, err := a.db.Exec(`DELETE FROM chat_stream WHERE chat_id = ?`, chatID)
	return err
}

// pendingScanLines bounds how far back LoadPendingChatRequests looks: a request
// that is still unanswered is among the newest lines of its turn.
const pendingScanLines = 400

// LoadPendingChatRequests returns the raw permission / question requests a chat
// is still blocked on, oldest first, so a view that mounts AFTER the request was
// emitted can open it. The live listeners only see lines emitted while they are
// attached, and replayChatStream deliberately re-plays domain events, not raw
// lines (a raw replay would re-open requests answered before a restart) — so
// without this a request that arrived while no view was mounted (a phone opening
// the chat over a slow link, a chat started from the welcome composer) is
// unanswerable for good.
//
// Gated on the chat's phase: only waiting_input / waiting_approval can have an
// open request, which is what keeps an answered one from coming back.
func (a *App) LoadPendingChatRequests(chatID string) ([]ChatStreamLine, error) {
	if a.db == nil {
		return []ChatStreamLine{}, nil
	}
	if st := a.phases.Get("chat:" + chatID).State; st != agentphase.WaitingInput && st != agentphase.WaitingApproval {
		return []ChatStreamLine{}, nil
	}
	rows, err := a.db.Query(
		`SELECT ord, kind, line FROM chat_stream WHERE chat_id = ? ORDER BY ord DESC LIMIT ?`,
		chatID, pendingScanLines,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var found []ChatStreamLine // newest first while walking back
	cancelled := map[string]bool{}
scan:
	for rows.Next() {
		var l ChatStreamLine
		if err := rows.Scan(&l.Ord, &l.Kind, &l.Line); err != nil {
			return nil, err
		}
		switch l.Kind {
		case "claude-data":
			var m struct {
				Type      string `json:"type"`
				RequestID string `json:"request_id"`
				Request   struct {
					Subtype string `json:"subtype"`
				} `json:"request"`
			}
			if json.Unmarshal([]byte(l.Line), &m) != nil {
				continue
			}
			switch {
			case m.Type == "result":
				break scan // the turn before this one: nothing older can be open
			case m.Type == "control_cancel_request":
				cancelled[m.RequestID] = true
			case m.Type == "control_request" && m.Request.Subtype == "can_use_tool" && !cancelled[m.RequestID]:
				found = append(found, l)
			}
		case "acp-data":
			if strings.Contains(l.Line, `"_burrow":"turn"`) {
				break scan
			}
			// Codex resolves its own requests (and acpAnsweredLine stands in
			// for generic ACP); walking back, the resolution comes first.
			var m struct {
				Method string `json:"method"`
				Params struct {
					RequestID json.RawMessage `json:"requestId"`
				} `json:"params"`
			}
			if json.Unmarshal([]byte(l.Line), &m) == nil && m.Method == "serverRequest/resolved" {
				cancelled["acp:"+string(m.Params.RequestID)] = true
			}
		case "acp-req":
			var m struct {
				ID json.RawMessage `json:"id"`
			}
			if json.Unmarshal([]byte(l.Line), &m) == nil && cancelled["acp:"+string(m.ID)] {
				continue
			}
			found = append(found, l)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i, j := 0, len(found)-1; i < j; i, j = i+1, j-1 {
		found[i], found[j] = found[j], found[i]
	}
	if found == nil {
		found = []ChatStreamLine{}
	}
	return found, nil
}
