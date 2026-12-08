# 014 — Diff "since my last review"

## Problem

An agent iterates on a change over many turns. Before committing, the user re-reads
the whole uncommitted diff every time, though most of it was already read.
Existing scopes in the Diff surface (`RightPanel.vue` picker, `src/lib/reviewDiff.ts`):

| Scope | Compares |
|-------|----------|
| Last turn | frozen diff of the thread's last settled turn (`LastTurnAudit`) |
| Uncommitted | HEAD → working tree snapshot (`WorkingTreeDiff`) — "since last commit" |
| Branch changes | merge-base → HEAD |
| Turn N | checkpoint → now (`CheckpointDiff`) |

Missing: **what changed since I last read it**, across any number of turns and threads.

## Design

A **review mark** per working tree: a snapshot of the tree the user had on screen when
they pressed *Mark reviewed*. The new scope diffs mark → now.

### Go (`src-wails/reviewmark.go`)

- Table `review_marks(cwd TEXT PRIMARY KEY, commit_sha, tree_sha, head_sha, marked_at)`.
  One row per cwd; a new mark replaces it.
- `MarkReviewed(cwd, tree) → ReviewMark` — `tree` is the snapshot the shown diff was
  computed against, **not** a fresh one: anything the agent wrote while the user was
  reading must stay unreviewed. Wraps it with `snapshotCommit` and pins it under
  `refs/burrow/reviewed/<cwd-hash>` (gc-safe, same mechanism as checkpoints); the old ref
  is replaced.
- `ReviewedDiff(cwd) → {diff, tree, base, mark}` — under `withWorkspaceLock`:
  `snapshotTree` now, `git diff <base> <nowTree>`. `base` = mark's commit; no mark →
  HEAD (same as Uncommitted). Returns `tree` so the UI can mark exactly what it showed.
- `WorkingTreeDiff` also returns its `tree` (new method `WorkingTreeDiffWithTree`, the old
  one stays for existing callers) so *Mark reviewed* works from Uncommitted too.
- `ClearReviewMark(cwd)`.
- Wire: `mark_reviewed`, `reviewed_diff`, `clear_review_mark` in `remoteAllowed`
  (orchestration read / operate), event `review-mark-changed {cwd}`.

**Open decision — HEAD moved since the mark** (a commit, pull, checkout):

- (a) keep diffing from the mark: always correct about content; after a pull it also shows
  pulled code as "unreviewed".
- (b) base = HEAD when HEAD moved: a pull is quiet; but an **agent's own commit** of
  unreviewed code disappears from the view — the case this feature exists for.
- (c) (a), but when the user commits through Burrow's CommitDialog, move the mark to the
  new HEAD tree — committing what you saw is a review.

Recommended: **(c)**. A pull/checkout keeps (a) and the header says "HEAD changed since
review" with a *Reset to HEAD* button.

### Frontend

- `ReviewDiffScope` gains `{ kind: "since-review" }`; `fetchReviewDiff` calls
  `reviewed_diff` and returns `tree` + `mark`.
- Picker: "Since review" first in the list, becomes the default scope once a mark exists
  for the cwd (per-workspace `wsUi.diffScope` still wins when the user picked something).
- Header of the Diff surface: `Reviewed 14:32 · 3 files changed since` + **Mark reviewed**
  (scopes *since-review* and *Uncommitted*; disabled while the diff is loading). Empty
  diff → "Nothing new since your review."
- Sidebar / thread row: none in v1.

### Tests

- Go `reviewmark_test.go`: mark → edit → diff shows only the edit; edit made after the
  shown snapshot but before Mark stays in the next diff; untracked file appears; no mark ==
  HEAD diff; commit via CommitDialog path moves the mark (per decision).
- `reviewDiff.test.ts`: new scope calls `reviewed_diff`, passes through `tree`.
- `commandSurface.test.ts` / `TestRemoteSurfaceIsExhaustive` cover the new commands.

## Out of scope (later)

Per-file *Viewed* ticks (proposal 2) can reuse the same mark: a file is "viewed" when its
blob in the mark equals the blob now.

## As built (2026-12-08)

Decision: **(c)**, done the simple way — a commit through Burrow (`git.ts` `commit()`)
calls `clear_review_mark`, so "Since review" falls back to HEAD; a commit/pull elsewhere
keeps the mark and the header shows "HEAD moved" + *Reset to HEAD*.

Deviations from the design above:
- Go: `src-wails/reviewmark.go` — `ReviewedDiffSince` (wire `reviewed_diff`), `MarkReviewed`,
  `ClearReviewMark`. The ref points at the tree itself (`refs/burrow/reviewed/<sha1(cwd)[:16]>`),
  no wrapper commit. `WorkingTreeDiff` unchanged apart from sharing `headOrEmptyTree`.
- *Mark reviewed* lives only on the "Since review" scope (with no mark it shows exactly
  Uncommitted), so no `WorkingTreeDiffWithTree`. "Since review" is the default scope.
- No `review-mark-changed` event: other windows catch up on their next refresh (focus /
  interval). Add one if two windows on one repo disagree in practice.
