package main

import (
	"strconv"
	"strings"
	"testing"
)

func TestSameWorkScore(t *testing.T) {
	a := sameWorkTokens("Oprav přihlašování přes GitHub OAuth v nastavení")
	b := sameWorkTokens("GitHub OAuth login nefunguje — přihlašování padá")
	c := sameWorkTokens("Přidej tmavý režim do dashboardu")
	idf := sameWorkIDF([]map[string]bool{b, c})
	if s := sameWorkScore(a, b, idf); s < sameWorkThreshold {
		t.Fatalf("same work scored %.2f", s)
	}
	if s := sameWorkScore(a, c, idf); s != 0 {
		t.Fatalf("different work scored %.2f", s)
	}
	if sameWorkScore(sameWorkTokens("prosím udělej tohle"), sameWorkTokens("prosím udělej tamto"), idf) != 0 {
		t.Fatal("stop words alone must not match")
	}
}

// A greeting and the project's own noun are not the same work: every one of
// these page-blocks threads used to match the Google Map prompt.
func TestSameWorkIgnoresGreetingAndProjectNoun(t *testing.T) {
	docs := []map[string]bool{
		sameWorkTokens("Add cache clear button to top menu. Větev pushnuta, page-blocks 0.1.5. ahoj prosím tohle je sice BE tásk ale potřebujeme udělat nějaké tlačítko nahoře v menu pro mazání cache"),
		sameWorkTokens("Page builder image ratio, DnD flicker, carousel. Ahoj na page builder mám ještě pár věcí, komponent v nastavení obrázek aspect ratio"),
		sameWorkTokens("Sdílená menu v page blocks: analýza a plán. ahoj, proč si musí catalog app předávat ty menus? nemůže si page v page blocks fetchnout sdílené menu"),
	}
	idf := sameWorkIDF(docs)
	mine := sameWorkTokens("ahoj můžeme do pageblocks přidat google mapu component aby šel přidat na page? :O")
	for i, d := range docs {
		if s := sameWorkScore(mine, d, idf); s >= sameWorkThreshold {
			t.Fatalf("doc %d scored %.2f", i, s)
		}
	}
}

func TestFindSameWork(t *testing.T) {
	a, _, wsID, _ := runtimeApp(t)
	other, _ := a.CreateChat(Chat{WorkspaceID: wsID, Title: "Fix GitHub OAuth login redirect"})
	a.emitChatLine(strconv.FormatInt(other.ID, 10), chatUserKind, "The GitHub OAuth login redirect loops forever after consent")
	_, _ = a.CreateChat(Chat{WorkspaceID: wsID, Title: "Dark mode for the dashboard"})
	sub, _ := a.CreateChat(Chat{WorkspaceID: wsID, Title: "GitHub OAuth login redirect sub", ParentChatID: other.ID})
	mine, _ := a.CreateChat(Chat{WorkspaceID: wsID, Title: "New chat"})
	drainChatStream(t, a, strconv.FormatInt(other.ID, 10))

	hits := a.findSameWork(mine.ID, "OAuth login with GitHub keeps redirecting in a loop")
	if len(hits) != 1 || hits[0].ID != other.ID {
		t.Fatalf("hits %+v (sub-agent %d must not count)", hits, sub.ID)
	}
	if ctx := sameWorkContext(hits); !strings.Contains(ctx, "chat_read") || !strings.Contains(ctx, "Fix GitHub OAuth") {
		t.Fatalf("context: %s", ctx)
	}
	if !a.firstUserSend(mine.ID) || a.firstUserSend(other.ID) {
		t.Fatal("firstUserSend: mine has no prompt yet, other has one")
	}
}
