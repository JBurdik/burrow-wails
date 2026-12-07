package main

import (
	"database/sql"
	"encoding/json"
	"strings"
	"time"
)

// Workspace mirrors the `workspaces` table AND the frontend's Workspace
// interface (src/stores/workspace.ts) — field names must stay snake_case,
// and created_at/last_opened must stay epoch-millisecond numbers, to match
// what the Rust backend (serde, default snake_case, now_millis()) always
// sent. SQLite stores them as INTEGER millis, not TEXT datetimes.
type Workspace struct {
	ID             int64   `json:"id"`
	Name           string  `json:"name"`
	Path           string  `json:"path"`
	CreatedAt      int64   `json:"created_at"`
	LastOpened     *int64  `json:"last_opened,omitempty"`
	ParentID       *int64  `json:"parent_id,omitempty"`
	WorktreeBranch *string `json:"worktree_branch,omitempty"`
	IsGit          bool    `json:"is_git"`
	Icon           *string `json:"icon,omitempty"`
	SortOrder      float64 `json:"sort_order"`
	ForgeProvider  *string `json:"forge_provider,omitempty"`
	// Tags live on the repo root (parent_id IS NULL); a worktree's row carries none
	// and clients read its parent's. Lowercase, trimmed, ≤ 24 runes (normalizeTags).
	Tags []string `json:"tags,omitempty"`
}

func nowMillis() int64 { return time.Now().UnixMilli() }

const workspaceCols = "id, name, path, created_at, last_opened, parent_id, worktree_branch, is_git, icon, sort_order, forge_provider, tags"

func scanWorkspace(row interface {
	Scan(dest ...any) error
}) (Workspace, error) {
	var w Workspace
	var isGit int
	var tags sql.NullString
	err := row.Scan(&w.ID, &w.Name, &w.Path, &w.CreatedAt, &w.LastOpened, &w.ParentID, &w.WorktreeBranch, &isGit, &w.Icon, &w.SortOrder, &w.ForgeProvider, &tags)
	w.IsGit = isGit != 0
	if tags.Valid {
		_ = json.Unmarshal([]byte(tags.String), &w.Tags)
	}
	if w.Icon != nil {
		t := workspaceIconThumb(*w.Icon) // workspaceicon.go: clients only draw a small square
		w.Icon = &t
	}
	return w, err
}

func (a *App) ListWorkspaces() ([]Workspace, error) {
	rows, err := a.db.Query("SELECT " + workspaceCols + " FROM workspaces ORDER BY sort_order, id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Workspace{}
	for rows.Next() {
		w, err := scanWorkspace(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (a *App) CreateWorkspace(name, path string) (Workspace, error) {
	res, err := a.db.Exec(`INSERT INTO workspaces (name, path, created_at) VALUES (?, ?, ?)`, name, path, nowMillis())
	if err != nil {
		return Workspace{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return Workspace{}, err
	}
	row := a.db.QueryRow("SELECT "+workspaceCols+" FROM workspaces WHERE id = ?", id)
	w, err := scanWorkspace(row)
	if err != nil {
		return Workspace{}, err
	}
	emitWorkspacesChanged()
	return w, nil
}

func (a *App) DeleteWorkspace(id int64) error {
	res, err := a.db.Exec(`DELETE FROM workspaces WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if changed, err := res.RowsAffected(); err != nil || changed == 0 {
		return err
	}
	emitWorkspacesChanged()
	return nil
}

func (a *App) RenameWorkspace(id int64, name string) error {
	res, err := a.db.Exec(`UPDATE workspaces SET name = ? WHERE id = ?`, name, id)
	if err != nil {
		return err
	}
	if changed, err := res.RowsAffected(); err != nil || changed == 0 {
		return err
	}
	emitWorkspacesChanged()
	return nil
}

// TouchWorkspace records last_opened only — not a change to the list, and it
// fires on every workspace switch, so it deliberately does not emit
// workspaces-changed (that would flood both clients on every switch).
func (a *App) TouchWorkspace(id int64) error {
	_, err := a.db.Exec(`UPDATE workspaces SET last_opened = ? WHERE id = ?`, nowMillis(), id)
	return err
}

func (a *App) SetWorkspaceIcon(id int64, icon string) error {
	res, err := a.db.Exec(`UPDATE workspaces SET icon = ? WHERE id = ?`, icon, id)
	if err != nil {
		return err
	}
	if changed, err := res.RowsAffected(); err != nil || changed == 0 {
		return err
	}
	emitWorkspacesChanged()
	return nil
}

// SetWorkspaceTags replaces a project's tags. A worktree id writes its repo
// root's row — tags belong to the repo, every worktree and thread inherits them.
func (a *App) SetWorkspaceTags(id int64, tags []string) error {
	tags = normalizeTags(tags)
	var val any
	if len(tags) > 0 {
		b, _ := json.Marshal(tags)
		val = string(b)
	}
	res, err := a.db.Exec(`UPDATE workspaces SET tags = ? WHERE id = (SELECT COALESCE(parent_id, id) FROM workspaces WHERE id = ?)`, val, id)
	if err != nil {
		return err
	}
	if changed, err := res.RowsAffected(); err != nil || changed == 0 {
		return err
	}
	emitWorkspacesChanged()
	return nil
}

// normalizeTags trims, lowercases, cuts to 24 runes, drops empties and
// duplicates, keeping first-seen order. Mirrored by normalizeTag in src/lib/projectTags.ts.
func normalizeTags(in []string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, t := range in {
		t = strings.ToLower(strings.TrimSpace(t))
		if r := []rune(t); len(r) > 24 {
			t = strings.TrimSpace(string(r[:24]))
		}
		if t == "" || seen[t] {
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	return out
}

func (a *App) SetWorkspaceOrder(ids []int64) error {
	tx, err := a.db.Begin()
	if err != nil {
		return err
	}
	for i, id := range ids {
		if _, err := tx.Exec(`UPDATE workspaces SET sort_order = ? WHERE id = ?`, float64(i), id); err != nil {
			tx.Rollback()
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	emitWorkspacesChanged()
	return nil
}

// --- terminal tabs ---

// TerminalTab mirrors src/components/Terminal.vue's PersistedTab interface
// — snake_case, matching the Rust backend's serde defaults.
type TerminalTab struct {
	ID           int64   `json:"id"`
	WorkspaceID  int64   `json:"workspace_id"`
	Ord          int     `json:"ord"`
	Title        *string `json:"title"`
	InitialCmd   *string `json:"initial_cmd"`
	PtyID        *int64  `json:"pty_id"`
	Cwd          *string `json:"cwd"`
	DefaultTitle *string `json:"default_title"`
	SessionID    *string `json:"session_id"`
	// Branch checked out when the tab was created — a snapshot, not live.
	Branch *string `json:"branch"`
}

func (a *App) ListTerminalTabs(workspaceID int64) ([]TerminalTab, error) {
	rows, err := a.db.Query(`SELECT id, workspace_id, ord, title, initial_cmd, pty_id, cwd, default_title, session_id, branch
		FROM terminal_tabs WHERE workspace_id = ? ORDER BY ord`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []TerminalTab{}
	for rows.Next() {
		var t TerminalTab
		if err := rows.Scan(&t.ID, &t.WorkspaceID, &t.Ord, &t.Title, &t.InitialCmd, &t.PtyID, &t.Cwd, &t.DefaultTitle, &t.SessionID, &t.Branch); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (a *App) SaveTerminalTabs(workspaceID int64, tabs []TerminalTab) error {
	tx, err := a.db.Begin()
	if err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM terminal_tabs WHERE workspace_id = ?`, workspaceID); err != nil {
		tx.Rollback()
		return err
	}
	for i, t := range tabs {
		if _, err := tx.Exec(`INSERT INTO terminal_tabs (workspace_id, ord, title, initial_cmd, pty_id, cwd, default_title, session_id, branch)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, workspaceID, i, t.Title, t.InitialCmd, t.PtyID, t.Cwd, t.DefaultTitle, t.SessionID, t.Branch); err != nil {
			tx.Rollback()
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	// The thread feed (tray panel, phone) follows tabs off this instead of
	// re-reading shell_snapshot on a timer.
	busEmit("terminal-tabs-changed", map[string]int64{"workspaceId": workspaceID})
	return nil
}
