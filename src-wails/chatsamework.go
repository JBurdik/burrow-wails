package main

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"unicode"
)

// "Threads already on it" (threadbear's sameWork): a new thread's first
// message is compared with the open threads — plain word overlap, no model,
// nothing leaves the machine — and when some look like the same work, the
// agent is told about them (hidden context on that first message) and a note
// row says which. The agent decides; nothing is merged or stopped.

type sameWorkHit struct {
	ID    int64
	Title string
	Recap string
	Score float64
}

// Words that say nothing about WHAT the work is (en + cs).
var sameWorkStop = map[string]bool{}

func init() {
	for _, w := range strings.Fields(`this that with from have will would could should please make into about there their what when where which while
		them then than also just only some more like want need help code file files thread chat burrow
		tento tato toto jsem jsou bude budou prosím udělej udělat můžeš chci potřebuju potřebuji nějak nějaké nějaký nějakou další dalšího něco kterou který která které
		jako aby když nebo také taky ještě tady teď hned soubor soubory
		hello thanks okay sure ahoj čau čus zdravím díky děkuji prosímtě můžeme můžete mohl mohla mohli
		přidat přidej přidejte oprav opravit změň změnit uprav upravit change update remove create browse jira task`) {
		sameWorkStop[w] = true
	}
}

// sameWorkURLHost: a link's scheme + host is shared by every ticket from one
// tracker; its path (the ticket key) is what says which work.
var sameWorkURLHost = regexp.MustCompile(`https?://[^/\s]+`)

func sameWorkTokens(s string) map[string]bool {
	out := map[string]bool{}
	s = sameWorkURLHost.ReplaceAllString(s, " ")
	for _, w := range strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		if len([]rune(w)) >= 4 && !sameWorkStop[w] {
			out[w] = true
		}
	}
	return out
}

// sameWorkScore: the IDF weight of the shared words over the weight of all
// of `mine`. idf comes from the open threads, so a word most of them use
// (the project's name, "page", "test") says little, and a word of `mine` no
// thread has (the new thing being asked for) pulls the score down. 0 below
// two shared words (one common word is noise).
func sameWorkScore(mine, theirs map[string]bool, idf func(string) float64) float64 {
	shared, sharedW, totalW := 0, 0.0, 0.0
	for w := range mine {
		totalW += idf(w)
		if theirs[w] {
			shared++
			sharedW += idf(w)
		}
	}
	if shared < 2 || totalW == 0 {
		return 0
	}
	return sharedW / totalW
}

// sameWorkIDF: ln(1 + N/df) over the candidate token sets; a word in none
// counts as in one (smoothing, so a tiny corpus still scores).
func sameWorkIDF(docs []map[string]bool) func(string) float64 {
	df := map[string]int{}
	for _, d := range docs {
		for w := range d {
			df[w]++
		}
	}
	n := float64(len(docs))
	return func(w string) float64 {
		return math.Log(1 + n/float64(max(df[w], 1)))
	}
}

const sameWorkThreshold = 0.34

// findSameWork ranks the open top-level threads against `text`. A thread in
// the same repo ranks first among hits but never turns a miss into one —
// that boost on top of two common words is what matched every thread of a
// project. At most three.
func (a *App) findSameWork(chatID int64, text string) []sameWorkHit {
	if a.db == nil {
		return nil
	}
	mine := sameWorkTokens(text)
	if len(mine) < 2 {
		return nil
	}
	repoOf := func(wsID int64) int64 {
		var parent int64
		_ = a.db.QueryRow(`SELECT COALESCE(parent_id, 0) FROM workspaces WHERE id = ?`, wsID).Scan(&parent)
		if parent > 0 {
			return parent
		}
		return wsID
	}
	self, err := a.chatByID(chatID)
	if err != nil {
		return nil
	}
	myRepo := repoOf(self.WorkspaceID)
	rows, err := a.db.Query(`SELECT c.id, c.workspace_id, c.title, c.recap,
			COALESCE((SELECT s.line FROM chat_stream s WHERE s.chat_id = CAST(c.id AS TEXT) AND s.kind = ? ORDER BY s.ord LIMIT 1), '')
		FROM chats c WHERE c.id != ? AND c.archived_at = 0 AND c.parent_chat_id = 0 AND c.kind != 'side'`, chatUserKind, chatID)
	if err != nil {
		return nil
	}
	type cand struct {
		hit    sameWorkHit
		ws     int64
		tokens map[string]bool
	}
	var cands []cand
	var docs []map[string]bool
	for rows.Next() {
		var c cand
		var first string
		if rows.Scan(&c.hit.ID, &c.ws, &c.hit.Title, &c.hit.Recap, &first) != nil {
			continue
		}
		c.tokens = sameWorkTokens(c.hit.Title + " " + c.hit.Recap + " " + decodeUserLine(first).Text)
		cands = append(cands, c)
		docs = append(docs, c.tokens)
	}
	rows.Close()
	idf := sameWorkIDF(docs)
	var hits []sameWorkHit
	for _, c := range cands {
		h := c.hit
		h.Score = sameWorkScore(mine, c.tokens, idf)
		if h.Score < sameWorkThreshold {
			continue
		}
		if repoOf(c.ws) == myRepo {
			h.Score += 0.15
		}
		hits = append(hits, h)
	}
	sort.Slice(hits, func(i, j int) bool { return hits[i].Score > hits[j].Score })
	if len(hits) > 3 {
		hits = hits[:3]
	}
	return hits
}

// sameWorkContext is the hidden note the agent gets with its first message.
func sameWorkContext(hits []sameWorkHit) string {
	var b strings.Builder
	b.WriteString("[Burrow] Open threads that may already be doing this work — read any that look the same (burrow chat_read <id>) before starting. If one already covers it, say so and pass anything new to it (burrow chat_send) instead of doing the work twice, or ask the user which thread should own it:\n")
	for _, h := range hits {
		fmt.Fprintf(&b, "- chat %d: %q", h.ID, h.Title)
		if h.Recap != "" {
			fmt.Fprintf(&b, " — %s", h.Recap)
		}
		b.WriteString("\n")
	}
	return b.String()
}

// sameWorkNote is the row the user sees.
func sameWorkNote(hits []sameWorkHit) string {
	titles := make([]string, len(hits))
	for i, h := range hits {
		titles[i] = fmt.Sprintf("“%s”", h.Title)
	}
	return "Possibly the same work as: " + strings.Join(titles, ", ") + " — the agent was told to check first."
}

// firstUserSend: no prompt in this chat's stream yet.
func (a *App) firstUserSend(chatID int64) bool {
	var one int
	return a.db.QueryRow(`SELECT 1 FROM chat_stream WHERE chat_id = ? AND kind = ? LIMIT 1`, chatID, chatUserKind).Scan(&one) != nil
}
