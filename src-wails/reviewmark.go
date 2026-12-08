package main

import (
	"crypto/sha1"
	"database/sql"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
)

// A review mark is the working tree the user last read in the Diff surface
// ("Mark reviewed"). The "Since review" scope diffs that tree against a fresh
// snapshot, so across any number of turns the user reads only what is new.
// One mark per cwd; the tree is pinned by a ref so gc keeps it. A commit made
// through Burrow clears the mark (committing what you saw counts as review);
// a commit/pull made elsewhere keeps it, and the UI says HEAD moved.

type ReviewMark struct {
	Cwd      string `json:"cwd"`
	Tree     string `json:"tree"`
	Head     string `json:"head"`
	MarkedAt int64  `json:"markedAt"`
}

type ReviewedDiff struct {
	Diff string `json:"diff"`
	// Tree is the snapshot Diff was computed against — what MarkReviewed takes,
	// so an edit the agent makes while the user reads stays unreviewed.
	Tree      string      `json:"tree"`
	Mark      *ReviewMark `json:"mark"`
	HeadMoved bool        `json:"headMoved"`
}

func reviewMarksSchema() []string {
	return []string{`CREATE TABLE IF NOT EXISTS review_marks (
		cwd TEXT PRIMARY KEY,
		tree_sha TEXT NOT NULL,
		head_sha TEXT NOT NULL DEFAULT '',
		marked_at INTEGER NOT NULL
	)`}
}

var objectIDRe = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)

// Worktrees share refs, so the ref is keyed by the cwd, not the repo.
func reviewMarkRef(cwd string) string {
	sum := sha1.Sum([]byte(cwd))
	return "refs/burrow/reviewed/" + hex.EncodeToString(sum[:8])
}

// headOrEmptyTree is the base of an "uncommitted" diff: HEAD, or the empty
// tree before the repository's first commit.
func headOrEmptyTree(cwd string) (string, error) {
	if runGitEnv(cwd, nil, "rev-parse", "--verify", "HEAD").Success {
		return "HEAD", nil
	}
	empty := runGitEnv(cwd, nil, "mktree")
	if !empty.Success {
		return "", gitErr(empty)
	}
	return strings.TrimSpace(empty.Stdout), nil
}

func (a *App) reviewMark(cwd string) (*ReviewMark, error) {
	m := ReviewMark{Cwd: cwd}
	err := a.db.QueryRow(`SELECT tree_sha, head_sha, marked_at FROM review_marks WHERE cwd = ?`, cwd).Scan(&m.Tree, &m.Head, &m.MarkedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

// ReviewedDiffSince diffs the review mark (no mark: HEAD) against the working
// tree now, untracked files included.
func (a *App) ReviewedDiffSince(cwd string) (ReviewedDiff, error) {
	var res ReviewedDiff
	if a.db == nil || !isGitRepo(cwd) {
		return res, nil
	}
	mark, err := a.reviewMark(cwd)
	if err != nil {
		return res, err
	}
	// A mark whose tree is gone (ref deleted by hand, repo re-cloned) is no mark.
	if mark != nil && !runGitEnv(cwd, nil, "cat-file", "-e", mark.Tree+"^{tree}").Success {
		mark = nil
	}
	withWorkspaceLock(cwd, func() {
		if res.Tree, err = snapshotTree(cwd); err != nil {
			return
		}
		base := ""
		if mark != nil {
			base = mark.Tree
		} else if base, err = headOrEmptyTree(cwd); err != nil {
			return
		}
		out := runGitEnv(cwd, nil, "diff", "--no-ext-diff", "--no-color", base, res.Tree)
		if !out.Success {
			err = gitErr(out)
			return
		}
		res.Diff = out.Stdout
	})
	if err != nil {
		return ReviewedDiff{}, err
	}
	if mark != nil {
		head, _ := gitLine(cwd, "rev-parse", "--verify", "-q", "HEAD")
		res.Mark = mark
		res.HeadMoved = head != mark.Head
	}
	return res, nil
}

// MarkReviewed records tree (a snapshot ReviewedDiffSince returned) as read.
func (a *App) MarkReviewed(cwd, tree string) (ReviewMark, error) {
	if a.db == nil || !isGitRepo(cwd) {
		return ReviewMark{}, errors.New("not a git repository")
	}
	if !objectIDRe.MatchString(tree) || !runGitEnv(cwd, nil, "cat-file", "-e", tree+"^{tree}").Success {
		return ReviewMark{}, errors.New("not a tree in this repository")
	}
	head, _ := gitLine(cwd, "rev-parse", "--verify", "-q", "HEAD")
	m := ReviewMark{Cwd: cwd, Tree: tree, Head: head, MarkedAt: nowMillis()}
	if out := runGitEnv(cwd, nil, "update-ref", reviewMarkRef(cwd), tree); !out.Success {
		return ReviewMark{}, gitErr(out)
	}
	_, err := a.db.Exec(`INSERT INTO review_marks (cwd, tree_sha, head_sha, marked_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(cwd) DO UPDATE SET tree_sha = excluded.tree_sha, head_sha = excluded.head_sha, marked_at = excluded.marked_at`,
		m.Cwd, m.Tree, m.Head, m.MarkedAt)
	return m, err
}

// ClearReviewMark drops the mark: "Since review" falls back to HEAD.
func (a *App) ClearReviewMark(cwd string) error {
	if a.db == nil {
		return nil
	}
	if isGitRepo(cwd) {
		runGitEnv(cwd, nil, "update-ref", "-d", reviewMarkRef(cwd))
	}
	_, err := a.db.Exec(`DELETE FROM review_marks WHERE cwd = ?`, cwd)
	return err
}
