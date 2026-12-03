package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"burrow/internal/agentphase"
)

// Claude Code chat runtime. Ports claude_start/claude_send/claude_stop/
// claude_abort from src-tauri/src/lib.rs: the CLI runs in stream-json mode on
// both ends, every stdout line is re-emitted as `claude-data-{id}` where {id}
// is the FRONTEND's chat id (ClaudeChat.vue listens on exactly that name), and
// input is a stream-json `user` message on stdin.

// resolveAgentBin mirrors resolve_lsp_bin: a GUI-launched app has a bare PATH,
// so look through the usual toolchain dirs before trusting PATH.
func resolveAgentBin(name, root string) string {
	if filepath.IsAbs(name) {
		if _, err := os.Stat(name); err == nil {
			return name
		}
		return ""
	}
	dirs := []string{filepath.Join(root, "node_modules/.bin")}
	if home, err := os.UserHomeDir(); err == nil {
		for _, d := range []string{".cargo/bin", ".npm-global/bin", ".local/bin", ".volta/bin"} {
			dirs = append(dirs, filepath.Join(home, d))
		}
	}
	dirs = append(dirs, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin")
	dirs = append(dirs, filepath.SplitList(os.Getenv("PATH"))...)
	for _, d := range dirs {
		c := filepath.Join(d, name)
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

func augmentedPath(root string) string {
	parts := []string{filepath.Join(root, "node_modules/.bin")}
	if home, err := os.UserHomeDir(); err == nil {
		for _, d := range []string{".cargo/bin", ".volta/bin", ".local/bin", ".npm-global/bin"} {
			parts = append(parts, filepath.Join(home, d))
		}
	}
	parts = append(parts, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin")
	if p := os.Getenv("PATH"); p != "" {
		parts = append(parts, p)
	}
	return strings.Join(parts, string(os.PathListSeparator))
}

// buildMcpConfig passes the user's own stdio MCP servers (from
// <CLAUDE_CONFIG_DIR|~/.claude>/settings.json) through to the chat session, plus
// Burrow's own control server so a chat agent gets typed app tools instead of
// having to shell out. Remote servers are dropped — they hang without a TTY.
func buildMcpConfig() string {
	empty := mustJSON(map[string]any{"mcpServers": burrowMcpServers(nil)})
	dir := os.Getenv("CLAUDE_CONFIG_DIR")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return empty
		}
		dir = filepath.Join(home, ".claude")
	}
	raw, err := os.ReadFile(filepath.Join(dir, "settings.json"))
	if err != nil {
		return empty
	}
	var cfg map[string]any
	if json.Unmarshal(raw, &cfg) != nil {
		return empty
	}
	servers, _ := cfg["mcpServers"].(map[string]any)
	local := map[string]any{}
	for name, v := range servers {
		if m, ok := v.(map[string]any); ok {
			if t, ok := m["type"].(string); ok && t != "stdio" {
				continue
			}
		}
		local[name] = v
	}
	return mustJSON(map[string]any{"mcpServers": burrowMcpServers(local)})
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return `{"mcpServers":{}}`
	}
	return string(b)
}

func oneOf(v string, allowed ...string) bool {
	for _, a := range allowed {
		if v == a {
			return true
		}
	}
	return false
}

// ClaudeStart spawns the Claude Code CLI for chat `id`. Already-running ids are
// a no-op. Kept as a binding for the legacy surface only: nothing in src/ calls
// it any more — a chat starts through the chat runtime (chatruntime.go), which
// resolves the same parameters from the chat row.
func (a *App) ClaudeStart(id, cwd, resumeSessionID, permissionMode, appendSystemPrompt, model, effort, configDir, profileCommand, profileArgs, autoCompactWindow string) error {
	return a.startClaude(id, cwd, resumeSessionID, ClaudeLaunch{
		Model: model, Effort: effort, PermissionMode: permissionMode,
		AppendSystemPrompt: appendSystemPrompt, ConfigDir: configDir,
		ProfileCommand: profileCommand, ProfileArgs: profileArgs, AutoCompactWindow: autoCompactWindow,
	})
}

// claudePermMode keeps one user-facing safety vocabulary across all providers.
// Claude's CLI uses different identifiers, so translate at this boundary and
// keep legacy aliases accepted for chats created by earlier Burrow versions.
func claudePermMode(permissionMode string) string {
	switch permissionMode {
	case "auto":
		return "auto"
	case "full-access", "bypassPermissions":
		return "bypassPermissions"
	case "acceptEdits", "dontAsk", "plan":
		return permissionMode
	}
	return "default"
}

func (a *App) startClaude(id, cwd, resumeSessionID string, l ClaudeLaunch) error {
	if a.claudeMgr().Alive(id) {
		return nil
	}
	cmdName := "claude"
	if s := strings.TrimSpace(l.ProfileCommand); s != "" {
		cmdName = s
	}
	bin := resolveAgentBin(cmdName, cwd)
	if bin == "" {
		return fmt.Errorf("%s binary not found (checked ~/.local/bin, homebrew, PATH)", cmdName)
	}

	args := []string{
		"--output-format", "stream-json",
		"--verbose",
		"--input-format", "stream-json",
		"--include-partial-messages",
		"--permission-mode", claudePermMode(l.PermissionMode),
		// Hidden flag: routes every permission / blocking-tool decision to us as a
		// can_use_tool control_request on stdin instead of the CLI deciding itself.
		// Without it Edit/Write/Bash/ExitPlanMode/AskUserQuestion never reach the UI.
		"--permission-prompt-tool", "stdio",
		"--mcp-config", buildMcpConfig(),
	}
	if resumeSessionID != "" {
		args = append(args, "--resume", resumeSessionID)
		// Always forked: the session being resumed keeps its full history, so
		// a fork's parent is untouched and a rewind can still be undone by
		// hand. The new id is recorded from system/init (recordChatSessionID).
		if l.ResumeAt == sideForkLatest {
			// A side chat: fork at the session's end (chatside.go).
			args = append(args, "--fork-session")
		} else if l.ResumeAt != "" {
			args = append(args, "--resume-session-at", l.ResumeAt, "--fork-session")
		}
	}
	// The Burrow rule rides every chat; it is no longer in the global CLAUDE.md.
	sys := docAsset("agentdocs/claude-rule.md")
	if s := strings.TrimSpace(l.AppendSystemPrompt); s != "" {
		sys += "\n\n" + s
	}
	args = append(args, "--append-system-prompt", sys)
	// A turn that ends without end_turn is sent back once to make the call
	// (bin/burrow end-turn-gate): the rule alone loses to a task that says
	// "do nothing else", and to a turn that asked via AskUserQuestion.
	args = append(args, "--settings", endTurnGateSettings(filepath.Join(a.burrowBinDir, "burrow")))
	// Allowlisted so the model id can't smuggle extra argv.
	if strings.HasPrefix(l.Model, "claude-") {
		args = append(args, "--model", l.Model)
	}
	if oneOf(l.Effort, "low", "medium", "high", "xhigh", "max") {
		args = append(args, "--effort", l.Effort)
	}
	args = append(args, strings.Fields(l.ProfileArgs)...)

	// Env overrides (os/exec keeps the LAST duplicate, so these win over the
	// inherited environment). Empty ANTHROPIC_API_KEY keeps the session on the
	// user's subscription/OAuth auth instead of billed API-key usage.
	env := []string{
		"ANTHROPIC_API_KEY=",
		"PATH=" + a.burrowBinDir + string(os.PathListSeparator) + augmentedPath(cwd),
		"BURROW_SESSION_DIR=" + a.sessionDir,
		"BURROW_CWD=" + cwd,
	}
	if a.hookSrv != nil {
		env = append(env, fmt.Sprintf("BURROW_HOOK_PORT=%d", a.hookSrv.port))
	}
	if dir, err := appDataDir(); err == nil {
		env = append(env, "BURROW_HOME_DIR="+dir)
	}
	if cd := strings.TrimSpace(l.ConfigDir); cd != "" {
		if strings.HasPrefix(cd, "~/") {
			if home, err := os.UserHomeDir(); err == nil {
				cd = filepath.Join(home, cd[2:])
			}
		}
		env = append(env, "CLAUDE_CONFIG_DIR="+cd)
	}
	// The CLI's own auto-compact threshold. Only forwarded when the instance
	// pins one — an empty value here would read as "0 tokens", not "default".
	if w := strings.TrimSpace(l.AutoCompactWindow); w != "" {
		env = append(env, "CLAUDE_CODE_AUTO_COMPACT_WINDOW="+w)
	}
	// NOTE: deliberately no BURROW_PTY_ID — a chat is not a tab, so the global
	// status hook stays a no-op for it.
	// BURROW_CHAT_ID tells a `burrow spawn` made from inside this chat which
	// thread to attribute it to (see addBurrowEnvForChat) — omitted, not "0",
	// when id doesn't parse, same reasoning as there.
	if chatID := chatIDOf(id); chatID > 0 {
		env = append(env, "BURROW_CHAT_ID="+strconv.FormatInt(chatID, 10),
			"BURROW_CALLER_TOKEN="+a.callerKeyEnv("chat", chatID))
	}

	emit := func(line string) {
		a.observeClaudeLine(id, line)
		a.emitChatLine(id, "claude-data", line)
		a.noteBgTaskLine(id, line) // after the line, outside every lock (chatbgnotes.go)
	}
	return a.claudeMgr().Start(id, bin, args, cwd, env,
		func(line string) {
			if a.maybeHoldCard(id, line, emit) { // card reviewer (cardreview.go)
				return
			}
			emit(line)
		},
		func() { a.emitChatLine(id, "claude-data", `{"type":"exit"}`) },
	)
}

// ClaudeSend wraps the prompt in the stream-json `user` envelope the CLI reads
// on stdin. Images are data URIs ("data:<mime>;base64,<data>").
func (a *App) ClaudeSend(id, text, sessionID string, images []string) error {
	return a.claudeSend(id, text, sessionID, images, "")
}

// claudeSend is ClaudeSend plus `hidden`: an extra text block the agent reads
// with this prompt but the transcript never shows (chatsamework.go).
func (a *App) claudeSend(id, text, sessionID string, images []string, hidden string) error {
	content := []any{}
	for _, uri := range images {
		rest, ok := strings.CutPrefix(uri, "data:")
		if !ok {
			continue
		}
		meta, data, ok := strings.Cut(rest, ",")
		if !ok {
			continue
		}
		mediaType := "image/png"
		if m, _, _ := strings.Cut(meta, ";"); m != "" {
			mediaType = m
		}
		content = append(content, map[string]any{
			"type":   "image",
			"source": map[string]any{"type": "base64", "media_type": mediaType, "data": data},
		})
	}
	content = append(content, map[string]any{"type": "text", "text": text})
	if hidden != "" {
		content = append(content, map[string]any{"type": "text", "text": hidden})
	}

	msg, err := json.Marshal(map[string]any{
		"type":       "user",
		"session_id": sessionID,
		"message":    map[string]any{"role": "user", "content": content},
	})
	if err != nil {
		return err
	}
	// Hand it to the CLI FIRST, publish what the human sent only once that
	// succeeds. This used to run in the opposite order — publish, then write —
	// so the transcript recorded a user turn even when the write failed with
	// "unknown agent session" (the CLI never started, or auto-sleep
	// stopped it for being quiet). The line was unrecoverable and a waiting
	// caller (chat_send / wait_result) hung on a turn nothing would ever
	// answer. Everything the agent SAYS still comes back through
	// emitChatLine so it reaches every client and survives a restart; the
	// prompt is the only part of a transcript this app authors rather than
	// parses, and it must only be authored once it is actually in flight.
	if err := a.claudeWrite(id, string(msg)); err != nil {
		return fmt.Errorf("send to sub-agent %s: %w (its process is not running — start it before sending)", id, err)
	}
	a.recordSentUserLine(id, text, images)
	return nil
}

// claudeWrite puts one raw JSON line on the CLI's stdin (control responses are
// already fully-formed, so they must not be wrapped as a user message).
func (a *App) claudeWrite(id, line string) error {
	return a.claudeMgr().Send(id, line+"\n")
}

func (a *App) ClaudeStop(id string) error {
	a.applyChatPhase(id, agentphase.Event{Kind: agentphase.Interrupt})
	return a.claudeMgr().Stop(id)
}

// ClaudeAbort interrupts the current turn with SIGINT so the CLI finalizes
// gracefully (it emits a result event); SIGKILL would just drop the pipe.
func (a *App) ClaudeAbort(id string) error {
	// Settled here, not by the CLI's trailing result: applyChatPhase drops a
	// turn end that finds the chat idle, so the result cannot relabel it done.
	a.applyChatPhase(id, agentphase.Event{Kind: agentphase.Interrupt})
	if err := a.claudeMgr().Signal(id, os.Interrupt); err != nil {
		// No live process (or signal refused) — fall back to a hard stop so the
		// UI's abort button is never a no-op.
		return a.claudeMgr().Stop(id)
	}
	return nil
}
