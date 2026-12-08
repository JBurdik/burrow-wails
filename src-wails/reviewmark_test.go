package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReviewedDiffSinceMark(t *testing.T) {
	repo := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		if out := runGitEnv(repo, nil, args...); !out.Success {
			t.Fatalf("git %v: %s", args, out.Stderr)
		}
	}
	write := func(name, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(repo, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	git("init", "-q")
	git("config", "user.email", "t@t")
	git("config", "user.name", "t")
	write("a.txt", "one\n")
	git("add", "a.txt")
	git("commit", "-qm", "init")
	app := &App{db: mustTestDB(t)}

	// No mark: same as uncommitted.
	write("a.txt", "two\n")
	first, err := app.ReviewedDiffSince(repo)
	if err != nil || first.Mark != nil || !strings.Contains(first.Diff, "+two") {
		t.Fatalf("no mark = %+v, %v", first, err)
	}

	// The agent edits b.txt while the user reads the shown diff: marking the
	// shown tree must leave b.txt unreviewed.
	write("b.txt", "new\n")
	if _, err := app.MarkReviewed(repo, first.Tree); err != nil {
		t.Fatal(err)
	}
	next, err := app.ReviewedDiffSince(repo)
	if err != nil || next.Mark == nil || next.HeadMoved {
		t.Fatalf("after mark = %+v, %v", next, err)
	}
	if strings.Contains(next.Diff, "a.txt") || !strings.Contains(next.Diff, "b.txt") {
		t.Fatalf("diff since mark:\n%s", next.Diff)
	}

	// A commit made outside Burrow keeps the mark and reports HEAD moved.
	git("add", "-A")
	git("commit", "-qm", "agent")
	moved, _ := app.ReviewedDiffSince(repo)
	if !moved.HeadMoved || !strings.Contains(moved.Diff, "b.txt") {
		t.Fatalf("after outside commit = %+v", moved)
	}

	// Clearing falls back to HEAD: nothing uncommitted.
	if err := app.ClearReviewMark(repo); err != nil {
		t.Fatal(err)
	}
	cleared, _ := app.ReviewedDiffSince(repo)
	if cleared.Mark != nil || cleared.Diff != "" {
		t.Fatalf("after clear = %+v", cleared)
	}

	if _, err := app.MarkReviewed(repo, "--help"); err == nil {
		t.Fatal("non-sha tree accepted")
	}
}
