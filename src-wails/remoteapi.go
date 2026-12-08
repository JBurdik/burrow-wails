package main

import (
	"encoding/json"
	"fmt"
	"reflect"
)

// remoteScope is the capability a command needs. Scopes are enforced per
// command, not per connection: holding a ticket is not authorization to call
// everything (t3code's environment-auth profile, same reasoning).
type remoteScope string

const (
	scopeOrchRead    remoteScope = "orchestration:read"
	scopeOrchOperate remoteScope = "orchestration:operate"
	scopeTerminal    remoteScope = "terminal:operate"
	scopeAccessRead  remoteScope = "access:read"
	scopeAccessWrite remoteScope = "access:write"

	// scopeUIAck exists for exactly one command, ack_control_action, and is
	// granted only by LocalEndpoint — i.e. only to the in-process desktop.
	//
	// It is not a level of authority, it is an identity claim: "I am the UI
	// the control verb is waiting for". No other scope implies it and it
	// implies no other. The distinction matters because busSubscribe in the
	// WS handler is UNFILTERED — every connected client receives every bus
	// event, so any client sees a control:action frame carrying its id — and
	// AckControlAction authenticates nothing, it just matches the id against
	// `pending` and delivers whatever resultJSON it was handed. A client that
	// could ack would not be exercising authority it already has; it would be
	// lying to a third party blocked in UIBridge.Do — a fabricated pty_id
	// from spawn, fabricated tab_output scrollback fed into the spawning thread
	// agent's context, or a bare errMsg as denial of service. Filing it under
	// orchestration:operate would have written that forgery path into the
	// scope model, to be inherited by the first paired phone that gets the
	// scope for legitimate reasons.
	scopeUIAck remoteScope = "ui:ack"
)

// These scopes are NOT a sandbox. See the LOAD-BEARING NOTE above the
// filesystem entries in remoteAllowed for what each one already grants (host
// code execution, unrestricted file read and write, the tokens that authorize
// every other surface) and for the fact that bus events reach every
// connection regardless of scope.

// remoteCmd is one exposed App method.
//
// Args names the wire keys POSITIONALLY, because parameter names do not exist
// at runtime: Go's reflect does not carry them and Wails generates arg1..argN.
// This table is therefore the only place that knows an argument's name — which
// is fine, because it is also the only place that decides what is reachable at
// all.
// deviceArg is the argument name the WS handler fills with the calling
// connection's device id, overwriting anything the client sent.
const deviceArg = "_device"

type remoteCmd struct {
	Method string
	Args   []string
	Scope  remoteScope
}

// callApp invokes an allowed method with JSON arguments. It does marshalling
// and nothing else: no defaulting beyond the zero value, no name guessing, no
// fallback to a method the table did not name.
//
// recv is `any` rather than *App so the marshalling can be unit-tested against
// a fake carrying every return shape — several real App methods dereference
// a.daemon with no nil guard and would panic on a zero value. Real callers
// pass the *App; that the Method strings name something real is what
// TestRemoteAllowedArityMatchesMethods checks.
func callApp(recv any, c remoteCmd, args map[string]json.RawMessage) (any, error) {
	m := reflect.ValueOf(recv).MethodByName(c.Method)
	if !m.IsValid() {
		return nil, fmt.Errorf("no such method %q", c.Method)
	}
	mt := m.Type()
	if mt.NumIn() != len(c.Args) {
		return nil, fmt.Errorf("%s takes %d args, table names %d", c.Method, mt.NumIn(), len(c.Args))
	}

	in := make([]reflect.Value, mt.NumIn())
	for i, name := range c.Args {
		pv := reflect.New(mt.In(i))
		if rawArg, ok := args[name]; ok && len(rawArg) > 0 && string(rawArg) != "null" {
			if err := unmarshalArg(rawArg, pv); err != nil {
				return nil, fmt.Errorf("arg %q: %w", name, err)
			}
		}
		// An absent or null argument stays the zero value — core.ts's
		// `args.cwd ?? ""` behaviour, preserved.
		in[i] = pv.Elem()
	}

	out := m.Call(in)
	return splitResult(out)
}

// unmarshalArg decodes one argument, with one deliberate coercion: a JSON
// number into a string parameter. The frontend's pty id is its own numeric
// counter while every Go PTY method takes it as an opaque string key, and
// core.ts used to bridge that with String(args.id). Without this, no PTY call
// works at all.
func unmarshalArg(rawArg json.RawMessage, pv reflect.Value) error {
	if pv.Elem().Kind() == reflect.String {
		var n json.Number
		if json.Unmarshal(rawArg, &n) == nil && len(rawArg) > 0 && rawArg[0] != '"' {
			pv.Elem().SetString(n.String())
			return nil
		}
	}
	return json.Unmarshal(rawArg, pv.Interface())
}

// splitResult turns a method's return values into (result, error). Go methods
// here come in four shapes: (), (error), (T), (T, error).
func splitResult(out []reflect.Value) (any, error) {
	errType := reflect.TypeOf((*error)(nil)).Elem()
	var err error
	if n := len(out); n > 0 && out[n-1].Type().Implements(errType) {
		if e := out[n-1].Interface(); e != nil {
			err = e.(error)
		}
		out = out[:n-1]
	}
	if err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, nil
	}
	return out[0].Interface(), nil
}

// remoteAllowed is the whole remote surface. Ported one-for-one from the
// switch that used to live in src/lib/wailsCompat/core.ts, which is where the
// wire-name-to-method mapping has always been written down. Argument order is
// each Go method's real parameter order; argument names are the properties
// core.ts read off its `args` object (chosen when core.ts offered a
// camelCase/snake_case alternative pair via `??`).
//
// detach_pty is deliberately absent: core.ts's case for it never called Go
// (Promise.resolve()) — there is nothing to port, and Task 7 keeps it
// client-side.
var remoteAllowed = map[string]remoteCmd{
	// PTY — id is the frontend's own numeric counter, always coerced to a
	// string by callApp's number->string rule (core.ts used to String() it).
	"create_pty":         {Method: "CreatePty", Args: []string{"id", "cwd", "cols", "rows"}, Scope: scopeTerminal},
	"write_pty":          {Method: "WritePty", Args: []string{"id", "data"}, Scope: scopeTerminal},
	"resize_pty":         {Method: "ResizePty", Args: []string{"id", "cols", "rows"}, Scope: scopeTerminal},
	"kill_pty":           {Method: "KillPty", Args: []string{"id"}, Scope: scopeTerminal},
	"pty_since":          {Method: "PtySince", Args: []string{"id", "since"}, Scope: scopeTerminal},
	"pty_attach":         {Method: "PtyAttach", Args: []string{"id"}, Scope: scopeTerminal},
	"pty_emulator":       {Method: "PtyEmulator", Args: nil, Scope: scopeTerminal},
	"pty_size":           {Method: "PtySize", Args: []string{"id"}, Scope: scopeTerminal},
	"get_pty_foreground": {Method: "GetPtyForeground", Args: []string{"id"}, Scope: scopeOrchRead},
	"list_pty_sessions":  {Method: "ListPtySessions", Args: nil, Scope: scopeOrchRead},

	// Dev servers (devservers.go) — the Right Panel's Dev servers surface.
	// Killing one signals a host process group, which is the same authority
	// class as terminal:operate, so it gets the mutating orchestration scope
	// rather than terminal:operate itself (it isn't a PTY).
	"list_dev_servers": {Method: "ListDevServers", Args: []string{"workspacePath"}, Scope: scopeOrchRead},
	"kill_dev_server":  {Method: "KillDevServer", Args: []string{"pid"}, Scope: scopeOrchOperate},
	// The Browser surface's "Nothing listening on localhost:N" check: a
	// loopback connect on the host, no data read or written.
	"port_listening": {Method: "PortListening", Args: []string{"port"}, Scope: scopeOrchRead},

	// Environment. environment_id is also what the WS handler test calls,
	// because it is safe on a bare &App{} — most commands are not.
	"environment_id": {Method: "EnvironmentID", Args: nil, Scope: scopeOrchRead},
	// Subscription usage limits (planusage.go). Never carries a token.
	"plan_usage":              {Method: "PlanUsage", Args: nil, Scope: scopeOrchRead},
	"remote_endpoints":        {Method: "RemoteEndpoints", Args: nil, Scope: scopeAccessRead},
	"remote_pairing_endpoint": {Method: "RemotePairingEndpoint", Args: nil, Scope: scopeAccessRead},

	// Paired devices. Both sit on access:* and are therefore desktop-only,
	// since a paired device is never granted access:write (remotedevices.go)
	// — a device must not be able to pair or unpair others. The inventory is
	// at access:read rather than orchestration:read deliberately: it is the
	// one list every paired phone would otherwise be able to read, and
	// knowing what else is paired is not part of driving an agent.
	"remote_devices":       {Method: "RemoteDevices", Args: nil, Scope: scopeAccessRead},
	"revoke_remote_device": {Method: "RevokeRemoteDevice", Args: []string{"id"}, Scope: scopeAccessWrite},

	// Web Push (push.go). Subscribe/unsubscribe act as the CALLING device:
	// `_device` is injected by the WS handler, so a phone cannot add or drop
	// another device's subscription. The public key is public by definition.
	"push_vapid_public_key": {Method: "PushVapidPublicKey", Args: nil, Scope: scopeOrchRead},
	"push_subscribe":        {Method: "PushSubscribe", Args: []string{deviceArg, "subscription"}, Scope: scopeOrchOperate},
	"push_unsubscribe":      {Method: "PushUnsubscribe", Args: []string{deviceArg, "endpoint"}, Scope: scopeOrchOperate},
	// APNs (apns.go), the native iOS app: same calling-device rule.
	"push_subscribe_apns":   {Method: "PushSubscribeAPNs", Args: []string{deviceArg, "token", "sandbox"}, Scope: scopeOrchOperate},
	"push_unsubscribe_apns": {Method: "PushUnsubscribeAPNs", Args: []string{deviceArg, "token"}, Scope: scopeOrchOperate},

	// Pairing, desktop side. Both at access:write, including the read: the
	// pairing code IS the credential, so handing it out is handing out the
	// ability to pair — spec §7 test 8 is exactly this.
	"remote_pair_status":          {Method: "RemotePairStatus", Args: nil, Scope: scopeAccessWrite},
	"remote_regenerate_pair_code": {Method: "RemoteRegeneratePairCode", Args: nil, Scope: scopeAccessWrite},
	"shell_snapshot":              {Method: "ShellSnapshot", Args: nil, Scope: scopeOrchRead},

	// Chats. The list is shared state in SQLite (chats.go), so both clients
	// reach it the same way — which is the point of moving it out of
	// config.json, where each client kept its own copy of the truth and
	// overwrote the other's.
	"list_chats":     {Method: "ListChats", Args: nil, Scope: scopeOrchRead},
	"get_chat_usage": {Method: "GetChatUsage", Args: nil, Scope: scopeOrchRead},
	"create_chat":    {Method: "CreateChat", Args: []string{"chat"}, Scope: scopeOrchOperate},
	"save_chats":     {Method: "SaveChats", Args: []string{"chats"}, Scope: scopeOrchOperate},
	"delete_chat":    {Method: "DeleteChat", Args: []string{"id"}, Scope: scopeOrchOperate},
	// Chat-side equivalent of kill_pty: terminates the chat's live runtime
	// (and its children's) without deleting the row. kill_pty is the same action
	// on the other half of the pair but carries scopeTerminal; a chat is not a
	// terminal, so this takes the orchestration scope instead. A paired device
	// holds both, so the choice is about naming, not reach.
	"stop_chat": {Method: "StopChat", Args: []string{"id"}, Scope: scopeOrchOperate},
	// Thread details card (chatdetails.go): the self-management verbs, aimed at
	// a chat the desktop names.
	"chat_schedule_list":   {Method: "ChatScheduleList", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"chat_schedule_cancel": {Method: "ChatScheduleCancel", Args: []string{"id"}, Scope: scopeOrchOperate},
	"schedule_list_all":    {Method: "ScheduleListAll", Args: []string{}, Scope: scopeOrchRead},
	"schedule_save":        {Method: "ScheduleSave", Args: []string{"schedule"}, Scope: scopeOrchOperate},
	"schedule_set_paused":  {Method: "ScheduleSetPaused", Args: []string{"id", "paused"}, Scope: scopeOrchOperate},
	"schedule_run_now":     {Method: "ScheduleRunNow", Args: []string{"id"}, Scope: scopeOrchOperate},
	// The user's queued follow-ups (chatqueue.go), drained by Go.
	"chat_queue_list":    {Method: "ChatQueueList", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"chat_queue_add":     {Method: "ChatQueueAdd", Args: []string{"chatId", "text", "images", "clientId"}, Scope: scopeOrchOperate},
	"chat_queue_update":  {Method: "ChatQueueUpdate", Args: []string{"id", "text"}, Scope: scopeOrchOperate},
	"chat_queue_remove":  {Method: "ChatQueueRemove", Args: []string{"id"}, Scope: scopeOrchOperate},
	"chat_queue_reorder": {Method: "ChatQueueReorder", Args: []string{"chatId", "ids"}, Scope: scopeOrchOperate},
	// Usage-limit banner (chatlimit.go).
	"chat_limit_arm":        {Method: "ChatLimitArm", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_limit_dismiss":    {Method: "ChatLimitDismiss", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_move_to_worktree": {Method: "ChatMoveToWorktree", Args: []string{"chatId", "branch"}, Scope: scopeOrchOperate},
	"chat_leave_worktree":   {Method: "ChatLeaveWorktree", Args: []string{"chatId"}, Scope: scopeOrchOperate},

	// Diff review notes (diffcomments.go) — DiffTab.vue's batch review flow.
	"list_diff_comments":        {Method: "ListDiffComments", Args: []string{"wsId"}, Scope: scopeOrchRead},
	"add_diff_comment":          {Method: "AddDiffComment", Args: []string{"wsId", "file", "line", "side", "body"}, Scope: scopeOrchOperate},
	"compose_diff_notes":        {Method: "ComposeDiffNotes", Args: []string{"ids"}, Scope: scopeOrchRead},
	"set_diff_comment_resolved": {Method: "SetDiffCommentResolved", Args: []string{"wsId", "id", "resolved"}, Scope: scopeOrchOperate},
	"mark_diff_notes_sent":      {Method: "MarkDiffNotesSent", Args: []string{"ids"}, Scope: scopeOrchOperate},

	// Workspaces / tabs
	"list_workspaces":     {Method: "ListWorkspaces", Args: nil, Scope: scopeOrchRead},
	"create_workspace":    {Method: "CreateWorkspace", Args: []string{"name", "path"}, Scope: scopeOrchOperate},
	"delete_workspace":    {Method: "DeleteWorkspace", Args: []string{"id"}, Scope: scopeOrchOperate},
	"rename_workspace":    {Method: "RenameWorkspace", Args: []string{"id", "name"}, Scope: scopeOrchOperate},
	"touch_workspace":     {Method: "TouchWorkspace", Args: []string{"id"}, Scope: scopeOrchOperate},
	"set_workspace_icon":  {Method: "SetWorkspaceIcon", Args: []string{"id", "icon"}, Scope: scopeOrchOperate},
	"set_workspace_order": {Method: "SetWorkspaceOrder", Args: []string{"ids"}, Scope: scopeOrchOperate},
	"set_workspace_tags":  {Method: "SetWorkspaceTags", Args: []string{"id", "tags"}, Scope: scopeOrchOperate},
	"list_terminal_tabs":  {Method: "ListTerminalTabs", Args: []string{"workspaceId"}, Scope: scopeOrchRead},
	"save_terminal_tabs":  {Method: "SaveTerminalTabs", Args: []string{"workspaceId", "tabs"}, Scope: scopeOrchOperate},

	// Worktrees
	"create_worktree":          {Method: "CreateWorktree", Args: []string{"repoPath", "name", "path", "branch", "baseRef"}, Scope: scopeOrchOperate},
	"list_git_worktrees":       {Method: "ListGitWorktrees", Args: []string{"repoPath"}, Scope: scopeOrchRead},
	"adopt_worktree":           {Method: "AdoptWorktree", Args: []string{"repoPath", "path"}, Scope: scopeOrchOperate},
	"rename_worktree_branch":   {Method: "RenameWorktreeBranch", Args: []string{"id", "oldBranch", "newBranch"}, Scope: scopeOrchOperate},
	"remove_worktree":          {Method: "RemoveWorktree", Args: []string{"id", "force"}, Scope: scopeOrchOperate},
	"worktree_cleanup_preview": {Method: "WorktreeCleanupPreview", Args: nil, Scope: scopeOrchRead},
	"worktree_cleanup_now":     {Method: "WorktreeCleanupNow", Args: []string{"ids"}, Scope: scopeOrchOperate},

	// Git / forge / text generation. RunGit is a generic passthrough (it can
	// run a write command like `commit` or `push`), so it gets the mutating
	// scope even though most calls in practice are reads. The generate_*
	// calls don't mutate anything themselves, but each one shells out to a
	// configured provider CLI with client-supplied prompt text and a 180s
	// budget (textgen.go) — spawning a host process and billing inference is
	// not what a read scope should authorize, so these are operate scope
	// despite returning only a string.
	"run_git":                  {Method: "RunGit", Args: []string{"cwd", "args"}, Scope: scopeOrchOperate},
	"run_git_input":            {Method: "RunGitInput", Args: []string{"cwd", "args", "stdin"}, Scope: scopeOrchOperate},
	"forge_info":               {Method: "ForgeInfo", Args: []string{"cwd"}, Scope: scopeOrchRead},
	"forge_pr_list":            {Method: "ForgePrList", Args: []string{"cwd", "scope", "state"}, Scope: scopeOrchRead},
	"forge_pr_view":            {Method: "ForgePrView", Args: []string{"cwd", "number"}, Scope: scopeOrchRead},
	"forge_pr_checkout":        {Method: "ForgePrCheckout", Args: []string{"repoPath", "number", "branch", "path"}, Scope: scopeOrchOperate},
	"forge_pr_create":          {Method: "ForgePrCreate", Args: []string{"cwd", "title", "body", "base", "head"}, Scope: scopeOrchOperate},
	"forge_pr_merge":           {Method: "ForgePrMerge", Args: []string{"cwd", "number", "squash"}, Scope: scopeOrchOperate},
	"set_forge_provider":       {Method: "SetForgeProvider", Args: []string{"wsId", "provider"}, Scope: scopeOrchOperate},
	"forge_install_cli":        {Method: "ForgeInstallCLI", Args: []string{"provider"}, Scope: scopeOrchOperate},
	"generate_commit_message":  {Method: "GenerateCommitMessage", Args: []string{"cwd", "model", "policy", "rules"}, Scope: scopeOrchOperate},
	"generate_chat_title":      {Method: "GenerateChatTitle", Args: []string{"cwd", "model", "policy", "text"}, Scope: scopeOrchOperate},
	"generate_catch_up":        {Method: "GenerateCatchUp", Args: []string{"cwd", "model", "transcript"}, Scope: scopeOrchOperate},
	"text_gen_apple_available": {Method: "TextGenAppleAvailable", Args: nil, Scope: scopeOrchRead},
	"generate_branch_name":     {Method: "GenerateBranchName", Args: []string{"cwd", "model", "policy", "message"}, Scope: scopeOrchOperate},
	"generate_pr_content":      {Method: "GeneratePrContent", Args: []string{"cwd", "model", "policy", "rules", "baseBranch", "headBranch"}, Scope: scopeOrchOperate},

	// Checkpoints — pre-turn worktree snapshots (checkpoints.go)
	"create_checkpoint":  {Method: "CreateCheckpoint", Args: []string{"cwd", "ptyId", "label"}, Scope: scopeOrchOperate},
	"list_checkpoints":   {Method: "ListCheckpoints", Args: []string{"cwd", "limit"}, Scope: scopeOrchRead},
	"checkpoint_diff":    {Method: "CheckpointDiff", Args: []string{"cwd", "commit"}, Scope: scopeOrchRead},
	"restore_checkpoint": {Method: "RestoreCheckpoint", Args: []string{"cwd", "commit"}, Scope: scopeOrchOperate},
	"start_turn_audit":   {Method: "StartTurnAudit", Args: []string{"cwd", "subjectId", "label"}, Scope: scopeOrchOperate},
	"settle_turn_audit":  {Method: "SettleTurnAudit", Args: []string{"subjectId", "state"}, Scope: scopeOrchOperate},
	"last_turn_audit":    {Method: "LastTurnAudit", Args: []string{"cwd", "subjectId"}, Scope: scopeOrchRead},
	"working_tree_diff":  {Method: "WorkingTreeDiff", Args: []string{"cwd"}, Scope: scopeOrchRead},
	"reviewed_diff":      {Method: "ReviewedDiffSince", Args: []string{"cwd"}, Scope: scopeOrchRead},
	"mark_reviewed":      {Method: "MarkReviewed", Args: []string{"cwd", "tree"}, Scope: scopeOrchOperate},
	"clear_review_mark":  {Method: "ClearReviewMark", Args: []string{"cwd"}, Scope: scopeOrchOperate},

	// Branch diff — diff against the repo's default/upstream branch (git.go)
	"branch_diff_base": {Method: "BranchDiffBase", Args: []string{"cwd"}, Scope: scopeOrchRead},
	"branch_diff":      {Method: "BranchDiff", Args: []string{"cwd"}, Scope: scopeOrchRead},

	// Workspace search (⌘P)
	"search_files": {Method: "SearchFiles", Args: []string{"cwd", "query", "limit"}, Scope: scopeOrchRead},

	// FS / misc
	//
	// LOAD-BEARING NOTE for whichever phase first hands any of these scopes to
	// a client that ISN'T the in-process desktop holding every one of them.
	//
	// THE SCOPES ARE NOT A CONTAINMENT BOUNDARY — not the filesystem ones,
	// not any of them. What a Scope does is record which door a call came
	// through and force a NEW verb to state whether it joins the network
	// surface at all. It does not limit what a call may reach once inside.
	// Concretely, today:
	//
	//   * terminal:operate is full host code execution on its own. create_pty
	//     takes an arbitrary cwd and spawns a shell; write_pty types into it.
	//     Those two ARE an interactive shell running as the user, with the
	//     user's environment and credentials — no other restriction in this
	//     table can mean much next to a session that holds them.
	//
	//   * orchestration:operate is that same authority by other means:
	//     run_git takes arbitrary argv (a `-c` override alone is an
	//     exec primitive), install_extension and run_extension_command run
	//     third-party code, and write_text_file is a bare
	//     os.WriteFile(path, ...) (fs.go) with no root or workspace check —
	//     enough to write a hook into ~/.claude/settings.json and have the
	//     next agent turn execute it.
	//
	//   * orchestration:read is unrestricted host file read: ReadTextFile and
	//     ReadFileBase64 are a bare os.ReadFile(path), same file, no path
	//     check. It reads <app-data>/control.token (full authority over the
	//     loopback control API, i.e. every verb) and <app-data>/http.token
	//     (the long-lived tailnet bearer token). Note what that does to the
	//     access:* pair further down: get_http_server_status is deliberately
	//     gated at access:write BECAUSE its reply carries http.token — yet a
	//     session holding orchestration:read simply reads that same token off
	//     disk by path. That gate is decorative for as long as this is true.
	//
	//   * Events ignore scopes ENTIRELY. busSubscribe in remotews.handle is
	//     unfiltered: every connection receives every bus event regardless of
	//     what its ticket granted — chat-event-* transcripts, every
	//     pty-data-* byte of every terminal in the app, every control:action
	//     payload (which includes tab_output scrollback). A read scope
	//     therefore means nothing for anything delivered as an event rather
	//     than as a reply; the only thing a narrow ticket narrows is CALLS.
	//
	// So the honest model is: a ticket carrying terminal:operate or
	// orchestration:* is a ticket to the whole machine, and a ticket carrying
	// anything at all is a ticket to the whole event stream.
	//
	// PHASE 5 ANSWERED THIS RATHER THAN BUILDING CONTAINMENT, on purpose.
	// A paired device is the owner's own phone, and it holds authority over
	// this machine by design — the PWA's whole job includes driving a terminal
	// and answering an agent's y/n prompt, and a client that can do that can
	// do anything. t3code ships the same model. So:
	//
	//   * What a Scope IS: a record of which door a call came through, and a
	//     forcing function — a NEW verb is unreachable until someone decides
	//     out loud whether it joins the network surface at all
	//     (TestRemoteSurfaceIsExhaustive). It also keeps the two genuinely
	//     different things apart: access:write (pairing bootstrap — a device
	//     must not pair or unpair other devices) and ui:ack (the desktop UI's
	//     identity claim, see above). Both are withheld from a paired device
	//     even though it could reach them by spawning a shell, because the
	//     point is not to pretend it cannot, it is not to hand out the names.
	//
	//   * What a Scope IS NOT: containment. All four bullets above are still
	//     true and are the reason that sentence has to be said out loud.
	//
	//   * Where the real boundary is: PAIRED or NOT PAIRED. That is why the
	//     security work of phase 5 went into the pairing code's TTL and guess
	//     budget, the funnel refusal and loopback assert at startup
	//     (remoteguard.go, both fail closed), the ticket hop that keeps a
	//     long-lived token out of every URL, and a revoke that closes the
	//     device's live sockets instead of only deleting a row.
	//
	// What a genuinely LIMITED device role would need, none of which is on
	// the path to shipping this one: a path guard in fs.go (which belongs
	// there, with the methods it constrains, and is a real behaviour change
	// to the arbitrary-path calls the desktop legitimately makes for the file
	// tree and the editor), per-connection event filtering, and an admission
	// check on what may be executed and with what cwd/argv. If a future phase
	// wants to let in a device that is NOT the owner's — a shared machine, a
	// teammate, an agent — that is the work, and this note is the list.
	"write_text_file":        {Method: "WriteTextFile", Args: []string{"path", "content"}, Scope: scopeOrchOperate},
	"read_text_file":         {Method: "ReadTextFile", Args: []string{"path"}, Scope: scopeOrchRead},
	"read_text_file_checked": {Method: "ReadTextFile", Args: []string{"path"}, Scope: scopeOrchRead},
	"read_file_base64":       {Method: "ReadFileBase64", Args: []string{"path"}, Scope: scopeOrchRead},
	"read_file_tail":         {Method: "ReadFileTail", Args: []string{"path", "maxBytes"}, Scope: scopeOrchRead},
	"home_dir":               {Method: "HomeDir", Args: nil, Scope: scopeOrchRead},
	"config_file_path":       {Method: "ConfigFilePath", Args: nil, Scope: scopeOrchRead},
	"create_dir":             {Method: "CreateDir", Args: []string{"path"}, Scope: scopeOrchOperate},
	"read_dir_shallow":       {Method: "ReadDirShallow", Args: []string{"path"}, Scope: scopeOrchRead},
	"open_path_in":           {Method: "OpenPathIn", Args: []string{"path", "target", "line"}, Scope: scopeOrchOperate},
	"list_open_targets":      {Method: "ListOpenTargets", Args: nil, Scope: scopeOrchRead},
	"get_app_version":        {Method: "GetAppVersion", Args: nil, Scope: scopeOrchRead},
	"set_sleep_inhibit":      {Method: "SetSleepInhibit", Args: []string{"active"}, Scope: scopeOrchOperate},
	"get_hook_server_port":   {Method: "GetHookServerPort", Args: nil, Scope: scopeOrchRead},

	// Keybindings config file — same shape as read_config/write_config below,
	// just not wired through core.ts's switch yet (no wire name existed
	// before this table). Named to match config_file_path/read_config/
	// write_config's own naming style.
	"keybindings_file_path": {Method: "KeybindingsFilePath", Args: nil, Scope: scopeOrchRead},
	"read_keybindings":      {Method: "ReadKeybindings", Args: nil, Scope: scopeOrchRead},
	"write_keybindings":     {Method: "WriteKeybindings", Args: []string{"content"}, Scope: scopeOrchOperate},

	// Claude Code — id is the frontend's chat id; the Go side emits
	// claude-data-<id> under exactly that name, so it must round-trip.
	// The chat runtime (chatruntime.go): every client starts, sends to,
	// restarts and reconfigures a chat through these, by chat id. The process
	// is Go's to start — claude_start/claude_send are in remoteDenied.
	"chat_send":             {Method: "ChatSend", Args: []string{"chatId", "text", "images", "clientId"}, Scope: scopeOrchOperate},
	"chat_submit":           {Method: "ChatSubmit", Args: []string{"chatId", "text", "images", "clientId"}, Scope: scopeOrchOperate},
	"chat_answer_turn":      {Method: "ChatAnswerTurn", Args: []string{"chatId", "picks", "extra", "images", "clientId"}, Scope: scopeOrchOperate},
	"chat_restart":          {Method: "ChatRestart", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_clear":            {Method: "ChatClear", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_sleep":            {Method: "ChatSleep", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"ui_focus":              {Method: "UiFocus", Args: []string{"window", "focused"}, Scope: scopeOrchOperate},
	"seen_mark":             {Method: "SeenMark", Args: []string{"key"}, Scope: scopeOrchOperate},
	"seen_mark_unread":      {Method: "SeenMarkUnread", Args: []string{"key"}, Scope: scopeOrchOperate},
	"seen_list":             {Method: "SeenList", Args: []string{}, Scope: scopeOrchRead},
	"activity_append":       {Method: "ActivityAppend", Args: []string{"entries"}, Scope: scopeOrchOperate},
	"chat_mark_active":      {Method: "ChatMarkActive", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_snooze":           {Method: "ChatSnooze", Args: []string{"chatId", "untilMs"}, Scope: scopeOrchOperate},
	"chat_link_pr":          {Method: "ChatLinkPr", Args: []string{"chatId", "ref"}, Scope: scopeOrchOperate},
	"chat_unlink_pr":        {Method: "ChatUnlinkPr", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_pr_refresh":       {Method: "ChatPrRefresh", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"chat_loose_ends":       {Method: "ChatLooseEnds", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"chat_net_dismiss":      {Method: "ChatNetDismiss", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_quiet_archivable": {Method: "ChatQuietArchivable", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"chat_pins_list":        {Method: "ChatPinsList", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"chat_press_action":     {Method: "ChatPressAction", Args: []string{"chatId", "msgIndex", "actionIndex"}, Scope: scopeOrchOperate},
	"chat_action_presses":   {Method: "ChatActionPresses", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"chat_pin_remove":       {Method: "ChatPinRemove", Args: []string{"id"}, Scope: scopeOrchOperate},
	// Runs the command stored on the card (never one sent here), once.
	"chat_run_ask":             {Method: "ChatRunAsk", Args: []string{"chatId", "index"}, Scope: scopeOrchOperate},
	"chat_prs_refresh":         {Method: "ChatPrsRefresh", Args: []string{"cwd"}, Scope: scopeOrchRead},
	"chat_rewind":              {Method: "ChatRewind", Args: []string{"chatId", "index", "text"}, Scope: scopeOrchOperate},
	"chat_fork":                {Method: "ChatFork", Args: []string{"chatId", "index", "text"}, Scope: scopeOrchOperate},
	"chat_side_create":         {Method: "ChatSideCreate", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_interrupt":           {Method: "ChatInterrupt", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_warm":                {Method: "ChatWarm", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"chat_steer":               {Method: "ChatSteer", Args: []string{"chatId", "text", "images", "clientId"}, Scope: scopeOrchOperate},
	"chat_stop_task":           {Method: "ChatStopTask", Args: []string{"chatId", "taskId"}, Scope: scopeOrchOperate},
	"chat_set_launch_settings": {Method: "ChatSetLaunchSettings", Args: []string{"chatId", "patch"}, Scope: scopeOrchOperate},
	"spawn_subagent_chat": {Method: "SpawnSubagentChat", Args: []string{
		"parentChatId", "task", "profile", "agent", "model", "cwd",
	}, Scope: scopeOrchOperate},
	"review_changes": {Method: "ReviewChanges", Args: []string{"workspaceId", "parentChatId", "base"}, Scope: scopeOrchOperate},
	"claude_stop":    {Method: "ClaudeStop", Args: []string{"id"}, Scope: scopeOrchOperate},
	"claude_abort":   {Method: "ClaudeAbort", Args: []string{"id"}, Scope: scopeOrchOperate},

	// ACP / Codex — the Go bridge owns the JSON-RPC handshake and emits
	// acp-data-<id> / acp-req-<id> under the frontend's chat id. Starting and
	// prompting are chat_send's (the chat runtime); what stays is the view's
	// own selector pushes, history picker and explicit stop.
	"acp_set_mode":      {Method: "AcpSetMode", Args: []string{"id", "modeId"}, Scope: scopeOrchOperate},
	"acp_set_config":    {Method: "AcpSetConfig", Args: []string{"id", "configId", "value"}, Scope: scopeOrchOperate},
	"acp_list_sessions": {Method: "AcpListSessions", Args: []string{"id", "cwd"}, Scope: scopeOrchOperate},
	"acp_stop":          {Method: "AcpStop", Args: []string{"id"}, Scope: scopeOrchOperate},
	"codex_stop":        {Method: "CodexStop", Args: []string{"id"}, Scope: scopeOrchOperate},
	// CodexListModels spawns `codex app-server` to probe the model catalog
	// (acp.go) — a host process spawn, so operate scope, not read, matching
	// the generate_* calls above for the same reason.
	"codex_list_models": {Method: "CodexListModels", Args: []string{"cwd"}, Scope: scopeOrchOperate},
	"acp_probe":         {Method: "AcpProbe", Args: []string{"agentId", "cwd"}, Scope: scopeOrchOperate},

	// LSP
	"waiting_count": {Method: "WaitingCount", Args: nil, Scope: scopeOrchRead},
	// This Mac's own privacy permissions: only the desktop UI asks (ui:ack is
	// granted by LocalEndpoint / local-ticket alone), never a phone.
	"privacy_status":        {Method: "PrivacyStatus", Args: nil, Scope: scopeUIAck},
	"request_notifications": {Method: "RequestNotifications", Args: nil, Scope: scopeUIAck},
	"request_privacy":       {Method: "RequestPrivacy", Args: []string{"kind"}, Scope: scopeUIAck},
	"lsp_start":             {Method: "LspStart", Args: []string{"id", "command", "args", "cwd"}, Scope: scopeOrchOperate},
	"lsp_send":              {Method: "LspSend", Args: []string{"id", "message"}, Scope: scopeOrchOperate},
	"lsp_stop":              {Method: "LspStop", Args: []string{"id"}, Scope: scopeOrchOperate},

	// Providers. ProbeProvider passes its client-supplied `binary` straight to
	// resolveAgentBin (claudechat.go), which returns any existing absolute
	// path unchanged, then runs it (`exec.CommandContext(ctx, path,
	// "--version")`, providers.go) — arbitrary host process execution, so
	// operate scope, not read.
	"openai_list_models": {Method: "OpenAIListModels", Args: []string{"config"}, Scope: scopeOrchOperate},
	"probe_provider":     {Method: "ProbeProvider", Args: []string{"binary", "cwd"}, Scope: scopeOrchOperate},
	"latest_npm_version": {Method: "LatestNpmVersion", Args: []string{"pkg"}, Scope: scopeOrchRead},
	"update_provider":    {Method: "UpdateProvider", Args: []string{"binary", "pkg", "homebrewFormula", "cwd"}, Scope: scopeOrchOperate},

	// Skills / MCP servers
	"list_skills":       {Method: "ListSkills", Args: []string{"cwd"}, Scope: scopeOrchRead},
	"set_skill_enabled": {Method: "SetSkillEnabled", Args: []string{"dir", "enabled"}, Scope: scopeOrchOperate},
	"delete_skill":      {Method: "DeleteSkill", Args: []string{"dir"}, Scope: scopeOrchOperate},
	"list_mcp_servers":  {Method: "ListMcpServers", Args: nil, Scope: scopeOrchRead},
	"add_mcp_server":    {Method: "AddMcpServer", Args: []string{"name", "config"}, Scope: scopeOrchOperate},
	"remove_mcp_server": {Method: "RemoveMcpServer", Args: []string{"name"}, Scope: scopeOrchOperate},

	// Local extensions (manifest registry + explicit user-run commands)
	"list_extensions":         {Method: "ListExtensions", Args: nil, Scope: scopeOrchRead},
	"set_extension_enabled":   {Method: "SetExtensionEnabled", Args: []string{"id", "enabled"}, Scope: scopeOrchOperate},
	"extensions_directory":    {Method: "ExtensionsDirectory", Args: nil, Scope: scopeOrchRead},
	"get_extension_settings":  {Method: "GetExtensionSettings", Args: []string{"extensionId"}, Scope: scopeOrchRead},
	"install_extension":       {Method: "InstallExtension", Args: []string{"source"}, Scope: scopeOrchOperate},
	"save_extension_settings": {Method: "SaveExtensionSettings", Args: []string{"extensionId", "values"}, Scope: scopeOrchOperate},
	"run_extension_command":   {Method: "RunExtensionCommand", Args: []string{"extensionId", "commandId", "cwd"}, Scope: scopeOrchOperate},

	// Claude session reading
	"list_claude_sessions":   {Method: "ListClaudeSessions", Args: []string{"cwd"}, Scope: scopeOrchRead},
	"read_claude_transcript": {Method: "ReadClaudeTranscript", Args: []string{"cwd", "sessionId"}, Scope: scopeOrchRead},
	"read_claude_activity":   {Method: "ReadClaudeActivity", Args: []string{"cwd", "sessionId"}, Scope: scopeOrchRead},

	// Control/permission responses
	"claude_respond_control": {Method: "ClaudeRespondControl", Args: []string{"id", "requestId", "response"}, Scope: scopeOrchOperate},
	"list_pty_permissions":   {Method: "ListPtyPermissions", Args: []string{}, Scope: scopeOrchRead},
	"answer_pty_permission":  {Method: "AnswerPtyPermission", Args: []string{"id", "behavior", "message"}, Scope: scopeOrchOperate},
	// Secret requests (secretrequests.go): a paired phone answers them too. The
	// list carries names only; a saved value is read by Go (useSaved).
	"list_secret_requests":   {Method: "ListSecretRequests", Args: []string{}, Scope: scopeOrchRead},
	"answer_secret_request":  {Method: "AnswerSecretRequest", Args: []string{"id", "value", "useSaved", "remember"}, Scope: scopeOrchOperate},
	"decline_secret_request": {Method: "DeclineSecretRequest", Args: []string{"id"}, Scope: scopeOrchOperate},
	"list_saved_secrets":     {Method: "ListSavedSecrets", Args: []string{"repoId"}, Scope: scopeOrchRead},
	"delete_saved_secret":    {Method: "DeleteSavedSecret", Args: []string{"repoId", "name"}, Scope: scopeOrchOperate},
	"acp_respond_permission": {Method: "AcpRespondPermission", Args: []string{"id", "rpcId", "optionId"}, Scope: scopeOrchOperate},
	"acp_respond_user_input": {Method: "AcpRespondUserInput", Args: []string{"id", "rpcId", "answers"}, Scope: scopeOrchOperate},

	// Misc
	"system_stats":             {Method: "SystemStats", Args: nil, Scope: scopeOrchRead},
	"list_fonts":               {Method: "ListFonts", Args: nil, Scope: scopeOrchRead},
	"save_temp_image":          {Method: "SaveTempImage", Args: []string{"b64", "ext"}, Scope: scopeOrchOperate},
	"is_pid_alive":             {Method: "IsPidAlive", Args: []string{"pid"}, Scope: scopeOrchRead},
	"set_max_agents":           {Method: "SetMaxAgents", Args: []string{"n"}, Scope: scopeOrchOperate},
	"set_burrow_mcp_max_depth": {Method: "SetBurrowMcpMaxDepth", Args: []string{"n"}, Scope: scopeOrchOperate},

	// Chat transcripts (SQLite — they outgrew config.json)
	"load_chat_messages":         {Method: "LoadChatMessages", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"load_chat_messages_page":    {Method: "LoadChatMessagesPage", Args: []string{"chatId", "before", "limit"}, Scope: scopeOrchRead},
	"load_chat_image":            {Method: "LoadChatImage", Args: []string{"chatId", "index", "image"}, Scope: scopeOrchRead},
	"chat_subscribe":             {Method: "ChatSubscribe", Args: []string{"chatId", "sinceRev"}, Scope: scopeOrchRead},
	"save_chat_messages":         {Method: "SaveChatMessages", Args: []string{"chatId", "messages", "foldedOrd"}, Scope: scopeOrchOperate},
	"chat_folded_ord":            {Method: "ChatFoldedOrd", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"load_chat_events_since":     {Method: "LoadChatEventsSince", Args: []string{"chatId", "since"}, Scope: scopeOrchRead},
	"load_pending_chat_requests": {Method: "LoadPendingChatRequests", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"load_chat_stream_since":     {Method: "LoadChatStreamSince", Args: []string{"chatId", "since"}, Scope: scopeOrchRead},
	"load_chat_task_lines_since": {Method: "LoadChatTaskLinesSince", Args: []string{"chatId", "since"}, Scope: scopeOrchRead},
	"chat_list_bg_terminals":     {Method: "ChatListBgTerminals", Args: []string{"chatId"}, Scope: scopeOrchRead},
	"search_chats":               {Method: "SearchChats", Args: []string{"query", "limit"}, Scope: scopeOrchRead},
	"search_prompts":             {Method: "SearchPrompts", Args: []string{"query", "agent", "limit"}, Scope: scopeOrchRead},
	"delete_chat_messages":       {Method: "DeleteChatMessages", Args: []string{"chatId"}, Scope: scopeOrchOperate},
	"publish_chat_note":          {Method: "PublishChatNote", Args: []string{"chatId", "note"}, Scope: scopeOrchOperate},

	// App config file
	"read_config":  {Method: "ReadConfig", Args: nil, Scope: scopeOrchRead},
	"write_config": {Method: "WriteConfig", Args: []string{"content"}, Scope: scopeOrchOperate},
	"config_set":   {Method: "ConfigSet", Args: []string{"key", "value"}, Scope: scopeOrchOperate},

	// Claude account/usage (stubbed — "unavailable" until reverse-engineered)
	"claude_get_account": {Method: "ClaudeGetAccount", Args: []string{"cwd"}, Scope: scopeOrchRead},
	"claude_plan_usage":  {Method: "ClaudePlanUsage", Args: []string{"configDir", "force"}, Scope: scopeOrchRead},
	"claude_usage_5h":    {Method: "ClaudeUsage5h", Args: []string{"configDir"}, Scope: scopeOrchRead},

	// Remote chat sync (stubbed — no transport yet). remote_create_chat's
	// wire arg names deliberately do NOT copy core.ts's `args.cwd` here:
	// core.ts's case passes `args.cwd ?? ""` as RemoteCreateChat's second
	// argument, but that Go parameter is `agentKind` (must literally be
	// "claude" today — see remote.go) and the one real caller,
	// src/mobile/store.ts, already sends `{workspaceId, agentKind}`, never
	// `cwd`. core.ts's case is unreachable dead code (nothing calls
	// invoke("remote_create_chat", ...) — only the mobile client does, and it
	// talks to its own hand-written dispatch, not core.ts), so its `cwd` name
	// is a stale copy/paste, not a wire contract anything depends on. Naming
	// it `agentKind` here matches both the Go signature and the one real
	// caller.
	"remote_sync_chat":      {Method: "RemoteSyncChat", Args: []string{"chat"}, Scope: scopeOrchOperate},
	"remote_list_chats":     {Method: "RemoteListChats", Args: nil, Scope: scopeOrchRead},
	"remote_create_chat":    {Method: "RemoteCreateChat", Args: []string{"workspaceId", "agentKind", "model", "effort", "permissionMode"}, Scope: scopeOrchOperate},
	"mini_chat":             {Method: "MiniChat", Args: []string{"fresh"}, Scope: scopeOrchOperate},
	"remote_set_chat_title": {Method: "RemoteSetChatTitle", Args: []string{"id", "title", "expectTitle"}, Scope: scopeOrchOperate},

	// The frontend's answer to a control:action event (controlapi.go's
	// UIBridge blocks on it). It was in remoteDenied as "not a client call",
	// which stopped being true when the desktop UI lost its private
	// in-process door: it now reaches the app over this same socket, and
	// keeping this one call on a Wails binding would mean keeping a second
	// transport alive — the drift the /v2/ws flip exists to end.
	//
	// The denial's real content survives as scopeUIAck (see its comment): the
	// guarantee wanted here is "only the UI acks", which is an identity, not
	// a level of authority, so it gets its own scope rather than riding on
	// orchestration:operate.
	"ack_control_action": {Method: "AckControlAction", Args: []string{"id", "resultJson", "errMsg"}, Scope: scopeUIAck},

	// Daemon admin (stubbed)
	"daemon_stats":           {Method: "DaemonStats", Args: nil, Scope: scopeOrchRead},
	"clean_daemon":           {Method: "CleanDaemon", Args: nil, Scope: scopeOrchOperate},
	"kill_orphan_sessions":   {Method: "KillOrphanSessions", Args: []string{"keepIds"}, Scope: scopeOrchOperate},
	"restart_daemon":         {Method: "RestartDaemon", Args: nil, Scope: scopeOrchOperate},
	"control_verbs":          {Method: "ControlVerbs", Args: nil, Scope: scopeOrchRead},
	"repair_agent_status":    {Method: "RepairAgentStatus", Args: nil, Scope: scopeOrchOperate},
	"reinstall_status_hooks": {Method: "ReinstallStatusHooks", Args: nil, Scope: scopeOrchOperate},
	"remove_status_hooks":    {Method: "RemoveStatusHooks", Args: nil, Scope: scopeOrchOperate},
	"format_source":          {Method: "FormatSource", Args: []string{"path", "content", "cwd"}, Scope: scopeOrchRead},

	// Remote HTTP server / Tailscale. TailscaleServe/TailscaleServeStop are
	// the thin CLI-wrapping halves SetTailscaleServe composes (see
	// tailscale.go) — exposed too, at the same write scope, since a client
	// asking to serve one specific port is a legitimate (if lower-level) use
	// that SetTailscaleServe's combined toggle+status-refresh doesn't cover.
	//
	// get_http_server_status is access:write, not access:read, even though it
	// only returns a status struct: HttpServerStatus carries Token (the
	// long-lived http.token that authenticates every remote connection and
	// survives restarts) and PairCode (app.go) — reading it is equivalent to
	// authenticating as a fully-privileged remote client, or to pairing
	// another device. A read-scoped session must not be able to escalate to
	// that just by asking for "status".
	// Still access:write rather than access:read even though the reply no
	// longer carries a token: the port and the on/off state are the shape of
	// the access surface, and a paired device has no reason to read it.
	"get_http_server_status": {Method: "GetHttpServerStatus", Args: nil, Scope: scopeAccessWrite},
	"get_tailscale_status":   {Method: "GetTailscaleStatus", Args: nil, Scope: scopeAccessRead},
	"set_tailscale_serve":    {Method: "SetTailscaleServe", Args: []string{"enabled", "port"}, Scope: scopeAccessWrite},
	"set_http_enabled":       {Method: "SetHttpEnabled", Args: []string{"enabled"}, Scope: scopeAccessWrite},
	"tailscale_serve":        {Method: "TailscaleServe", Args: []string{"port"}, Scope: scopeAccessWrite},
	"tailscale_serve_stop":   {Method: "TailscaleServeStop", Args: nil, Scope: scopeAccessWrite},
}

// remoteDenied names the App methods that are deliberately NOT reachable over
// the wire, each with the reason. An entry here is a decision, not a TODO.
var remoteDenied = map[string]string{
	// The agent side of a secret request: only the local secret_request verb
	// (control token) may park one; a remote client only answers.
	"RequestSecret": "agents ask through the local secret_request verb; clients only answer (answer_secret_request)",
	// The agent side of end_turn: only the calling chat says what its turn needs.
	"SetTurnNeeds":     "agents set it through the local end_turn verb; clients read chats.turn_needs",
	"TurnNeedsPending": "only a chat's Stop hook asks, through the local end_turn_pending verb",
	"AddPin":           "agents pin through the local pin verb; clients list (chat_pins_list) and remove",
	// Superseded by chat_send: a client building its own start payload is how
	// three copies of it drifted apart (docs/plans/006-chat-runtime.md).
	"ClaudeStart":    "a chat's process is the chat runtime's to start, from the row's launch settings — use chat_send",
	"ClaudeSend":     "sending to a process the caller did not start fails after a reap — use chat_send, which ensures the process",
	"AcpStart":       "a chat's process is the chat runtime's to start, from the row's provider and launch settings — use chat_send",
	"CodexStart":     "a chat's process is the chat runtime's to start, from the row's provider and launch settings — use chat_send",
	"AcpSend":        "the turn boundary is the runtime's to emit, and a send must ensure the process — use chat_send",
	"CodexSend":      "the turn boundary is the runtime's to emit, and a send must ensure the process — use chat_send",
	"CodexInterrupt": "falls back to a restart only through the runtime — use chat_interrupt",

	// LocalEndpoint issues the single-use ticket that authorizes a /v2/ws
	// connection in the first place. Being in-process (a Wails binding) IS
	// the desktop's authorization for calling it; an already-authenticated
	// remote client reaching it over the wire could mint itself a fresh
	// full-scope ticket, turning any one connection into an unbounded
	// supply of new ones.
	"LocalEndpoint": "issues the credential that authorizes a connection; reachable over a connection it would let any authenticated client mint itself a fresh ticket",

	// Window / native chrome
	"PickDirectory":   "opens a native OS file-picker dialog on the host; meaningless (and blocking) triggered from a remote client",
	"PickFile":        "opens a native OS file-picker dialog on the host; meaningless (and blocking) triggered from a remote client",
	"PickFiles":       "opens a native OS file-picker dialog on the host; meaningless (and blocking) triggered from a remote client",
	"RegisterTmuxWin": "wires a desktop window id to a pty id for the same removed float-window protocol; a no-op with no meaning for a remote client",

	// Updater — swaps the running .app bundle; must not be triggerable over
	// the network. (CheckUpdate is read-only today, but it exists solely to
	// feed InstallUpdate's decision, so it stays with its two siblings rather
	// than opening a side door that tells a remote caller a build is
	// available.)
	"CheckUpdate":   "swaps the running .app bundle; must not be triggerable over the network",
	"InstallUpdate": "swaps the running .app bundle; must not be triggerable over the network",
	"RelaunchApp":   "swaps the running .app bundle; must not be triggerable over the network",

	"InstallAgentDocs": "writes agent config files (~/.claude, ~/.codex, ~/.copilot) on this host; meaningless and potentially harmful triggered from a remote client",

	// Float/task-live snapshot protocol (stubs.go). These call
	// runtime.EventsEmit directly rather than busEmit — events_test.go's own
	// wailsRuntimeAllowlist documents stubs.go's EventsEmit calls as "float
	// window snapshots, desktop-only" — so even if a remote client called
	// these, it could never see the reply; the reply only reaches the native
	// window.
	"RequestFloatSnapshot": "float/task-live snapshot protocol relayed via desktop-only Wails events (see wailsRuntimeAllowlist in events_test.go); a remote client would never see the reply",
	"SendFloatSnapshot":    "float/task-live snapshot protocol relayed via desktop-only Wails events (see wailsRuntimeAllowlist in events_test.go); a remote client would never see the reply",
	"NotifyFloatGrid":      "float/task-live snapshot protocol relayed via desktop-only Wails events (see wailsRuntimeAllowlist in events_test.go); a remote client would never see the reply",

	// control.ChatReader adapter methods (App implements ChatReader directly,
	// wired into control.Deps.Chats in initControl). Internal capabilities the
	// wait_result/collect_results verbs call through the control package, not
	// client-callable verbs of their own — a remote client already reaches the
	// same data through wait_result/collect_results, which apply the phase
	// check and collected_at bookkeeping these skip.
	"LastAssistantMessage": "internal ChatReader capability used by wait_result/collect_results, not a verb of its own; a remote client reaches the same data through those verbs, which also apply the phase check this skips",
	"UncollectedChildren":  "internal ChatReader capability used by collect_results, not a verb of its own; calling it directly would skip collect_results' phase check and hand back children still mid-turn",
	"MarkCollected":        "internal ChatReader capability used by wait_result/collect_results, not a verb of its own; calling it directly would let a caller mark a child collected without ever reading its result",
}
