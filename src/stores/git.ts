import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { useUIStore } from "./ui";
import { useNotificationsStore } from "./notifications";

export interface GitFile {
  path: string;
  x: string;
  y: string;
}

export interface GitFileStat {
  path: string;
  insertions: number;
  deletions: number;
  binary: boolean;
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  relTime: string;
}

/** A row of the commit graph: GitCommit + what the lane layout needs. */
export interface GraphCommit extends GitCommit {
  parents: string[];
  /** `%D` decorations: "HEAD -> main", "origin/main", "tag: v1" */
  refs: string[];
}

export interface GitStash { ref: string; message: string; relTime: string }

/** An operation git stopped in the middle of (conflict, or `edit` stop). */
export type GitOpState = "merge" | "rebase" | "cherry-pick" | "revert" | null;

interface GitOutput {
  stdout: string;
  stderr: string;
  code: number;
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const out = await invoke<GitOutput>("run_git", { cwd, args });
  if (out.code !== 0) throw new Error(out.stderr || "git error");
  return out.stdout;
}

// ── Pull-request status (via gh CLI) ─────────────────────────────────────────
export type PrChecks = "pass" | "fail" | "pending" | "none";

export interface PrInfo {
  number: number;
  state: string; // OPEN | MERGED | CLOSED
  isDraft: boolean;
  checks: PrChecks;
  url: string;
}

// Collapse the forge's normalized checks array into a single CI verdict. Each
// entry carries a conclusion (terminal) and/or a status (in-progress state).
//
// The vocabulary is per-provider, not per-field: github.go copies gh's own
// conclusion verbatim (SUCCESS/FAILURE/…), gitlab.go copies GitLab's raw
// pipeline status into Conclusion too (success/failed/canceled/…, lowercase).
// Both must be recognized here — matching only GitHub's spelling means a
// failed GitLab pipeline falls through to "pending", which is a worse answer
// than "none" would have been. Azure/gitea adapters never populate Checks, so
// they hit the empty-array branch above and never reach this loop.
// GitLab's "canceled" (one L) is treated as pending, not failing: a canceled
// pipeline didn't run to completion and prove anything broken, so it gets the
// same "not settled yet" verdict as an in-progress GitHub check rather than
// the same verdict as a proven failure.
const FAILING_CONCLUSIONS = new Set(["FAILURE", "FAILED"]);
export function rollupChecks(checks: Array<{ conclusion?: string; status?: string }> | undefined): PrChecks {
  if (!Array.isArray(checks) || checks.length === 0) return "none";
  let pending = false;
  for (const c of checks) {
    const conclusion = (c.conclusion || "").toUpperCase();
    if (FAILING_CONCLUSIONS.has(conclusion)) return "fail";
    if (conclusion !== "SUCCESS") pending = true;
  }
  return pending ? "pending" : "pass";
}

// Unmerged XY pairs from `git status --porcelain` (git-status(1), "Short Format").
const CONFLICT_CODES = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

export function parseStatus(raw: string): { staged: GitFile[]; unstaged: GitFile[]; untracked: GitFile[]; conflicted: GitFile[] } {
  const staged: GitFile[] = [];
  const unstaged: GitFile[] = [];
  const untracked: GitFile[] = [];
  const conflicted: GitFile[] = [];

  for (const line of raw.split("\n")) {
    if (line.length < 3) continue;
    const x = line[0];
    const y = line[1];
    const rawPath = line.slice(3);
    const path = rawPath.includes(" -> ") ? rawPath.split(" -> ")[1] : rawPath;
    const file: GitFile = { path, x, y };

    if (x === "?" && y === "?") {
      untracked.push(file);
    } else if (CONFLICT_CODES.has(x + y)) {
      conflicted.push(file);
    } else {
      if (x !== " " && x !== "?") staged.push(file);
      if (y !== " " && y !== "?") unstaged.push(file);
    }
  }

  return { staged, unstaged, untracked, conflicted };
}

export const useGitStore = defineStore("git", () => {
  const notif = useNotificationsStore();
  const cwd = ref("");
  const branch = ref("");
  const staged = ref<GitFile[]>([]);
  const unstaged = ref<GitFile[]>([]);
  const untracked = ref<GitFile[]>([]);
  const conflicted = ref<GitFile[]>([]);
  const opState = ref<GitOpState>(null);
  const stashes = ref<GitStash[]>([]);
  const diff = ref("");
  const diffFile = ref<string | null>(null);
  const diffStaged = ref(false);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const commitMsg = ref("");
  const ahead = ref(0);
  const behind = ref(0);
  const hasUpstream = ref(false);
  const pushing = ref(false);
  const pulling = ref(false);
  const generating = ref(false);
  const generateError = ref<string | null>(null);
  const committing = ref(false);
  const log = ref<GitCommit[]>([]);
  const logLoading = ref(false);
  const branches = ref<string[]>([]);
  const fetching = ref(false);

  // PR status cache, keyed by workspace id. null = checked, no open PR (or gh
  // missing/unauthed). undefined (absent key) = never checked.
  const prByWs = ref<Record<number, PrInfo | null>>({});

  // One store, one cwd, but a workspace switch can land in the middle of any
  // git op — every call here is async and `refresh` alone runs four of them.
  // So each op PINS the directory it started in and stamps this counter, which
  // setCwd bumps; a result that comes back for a directory the app has since
  // left is dropped instead of written over the new workspace's state. Without
  // it, workspace A's slow status landed after B's and the titlebar's
  // Commit & push button acted on the wrong project — armed with A's changes
  // in B, or (worse) finding "nothing staged" in A and silently doing nothing.
  let gen = 0;
  const stale = (g: number) => g !== gen;
  // Per-workspace in-flight guard so the 60s poll never stacks gh calls.
  const prInFlight = new Set<number>();
  // Current branch per workspace, filled by the same 60s sweep as the PR badges.
  // The single `branch` ref above only tracks the ACTIVE cwd; the sidebar lists
  // every workspace at once and needs one branch each.
  const branchByWs = ref<Record<number, string>>({});

  // Fetch PR status for one workspace via `gh pr view`. Never throws — any
  // failure (no gh, not authed, no PR, not a GitHub repo) caches null so the
  // Sidebar simply shows no badge. Cheap + non-blocking; safe to call on a poll.
  // The branch read used to live inside fetchPr, which meant a chip showing
  // `branchByWs` only ever got a value once the gh PR sweep ran — deferred
  // 2.5s off the startup path, then every 60s. Until then AgentChat's header
  // fell back to the literal "HEAD". Reading a ref is a local git call with
  // none of gh's cost, so it is its own thing and callers can ask for it eagerly.
  async function ensureBranch(wsId: number, cwd: string) {
    if (!cwd) return;
    const head = await invoke<GitOutput>("run_git", { cwd, args: ["branch", "--show-current"] }).catch(() => null);
    if (head?.code === 0) branchByWs.value[wsId] = head.stdout.trim();
  }

  async function fetchPr(wsId: number, cwd: string) {
    if (!cwd || prInFlight.has(wsId)) return;
    prInFlight.add(wsId);
    try {
      await ensureBranch(wsId, cwd);
      const pr = await invoke<{
        number: number; state: string; isDraft: boolean;
        checks?: Array<{ conclusion?: string; status?: string }>; url: string;
      }>("forge_pr_view", { cwd, number: 0 });
      prByWs.value[wsId] = pr?.number
        ? { number: pr.number, state: pr.state, isDraft: pr.isDraft, checks: rollupChecks(pr.checks), url: pr.url }
        : null;
    } catch {
      // No PR for this branch, no CLI, not logged in, not a known forge — all
      // the same answer for a badge: don't show one.
      prByWs.value[wsId] = null;
    } finally {
      prInFlight.delete(wsId);
    }
  }

  // Batch PR refresh with a small concurrency cap. prInFlight dedupes; this pool
  // bounds how many gh subprocesses run at once so a 10-workspace sweep can't fire
  // 10 blocking gh calls in parallel (the startup gray-screen saturation). 3 in
  // flight keeps the badges fresh without flooding the command workers.
  const PR_POOL = 3;
  async function fetchPrs(items: Array<{ wsId: number; cwd: string }>) {
    const queue = items.filter((it) => it.cwd && !prInFlight.has(it.wsId));
    let i = 0;
    const worker = async () => {
      while (i < queue.length) {
        const it = queue[i++];
        await fetchPr(it.wsId, it.cwd);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PR_POOL, queue.length) }, worker));
  }

  async function refresh(silent = false) {
    const dir = cwd.value;
    const g = gen;
    if (!dir) return;
    if (!silent) loading.value = true;
    error.value = null;
    try {
      const [statusOut, branchOut] = await Promise.all([
        runGit(dir, ["status", "--porcelain"]),
        runGit(dir, ["branch", "--show-current"]),
      ]);
      if (stale(g)) return;
      const parsed = parseStatus(statusOut);
      staged.value = parsed.staged;
      unstaged.value = parsed.unstaged;
      untracked.value = parsed.untracked;
      conflicted.value = parsed.conflicted;
      branch.value = branchOut.trim();
      const [op, st] = await Promise.all([readOpState(dir), readStashes(dir)]);
      if (stale(g)) return;
      opState.value = op;
      stashes.value = st;
      await refreshUpstream(dir, g);
      await refreshLog(dir, g);
      await fetchBranches(dir, g);
    } catch (e: unknown) {
      if (stale(g)) return;
      error.value = e instanceof Error ? e.message : "git error";
      staged.value = [];
      unstaged.value = [];
      untracked.value = [];
      conflicted.value = [];
      opState.value = null;
      stashes.value = [];
      branch.value = "";
      ahead.value = 0;
      behind.value = 0;
      hasUpstream.value = false;
      log.value = [];
    } finally {
      if (!silent && !stale(g)) loading.value = false;
    }
  }

  async function refreshUpstream(dir = cwd.value, g = gen) {
    try {
      // counts: "<behind>\t<ahead>" relative to upstream
      const out = await runGit(dir, [
        "rev-list", "--left-right", "--count", "@{upstream}...HEAD",
      ]);
      if (stale(g)) return;
      const [b, a] = out.trim().split(/\s+/);
      behind.value = parseInt(b, 10) || 0;
      ahead.value = parseInt(a, 10) || 0;
      hasUpstream.value = true;
    } catch {
      if (stale(g)) return;
      // no upstream configured
      ahead.value = 0;
      behind.value = 0;
      hasUpstream.value = false;
    }
  }

  async function refreshLog(dir = cwd.value, g = gen) {
    try {
      const out = await runGit(dir, [
        "log", "-30", "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%cr",
      ]);
      if (stale(g)) return;
      log.value = out
        .split("\n")
        .filter((l) => l.length > 0)
        .map((l) => {
          const [hash, shortHash, subject, author, relTime] = l.split("\x1f");
          return { hash, shortHash, subject, author, relTime };
        });
    } catch {
      if (!stale(g)) log.value = [];
    }
  }

  // `branch`/`hasUpstream` describe whatever cwd points at now, so a push for
  // some OTHER directory has to ask git about that one instead.
  async function branchStateOf(dir: string) {
    const branchName = await runGit(dir, ["branch", "--show-current"]).then((o) => o.trim()).catch(() => "");
    const upstream = await runGit(dir, ["rev-parse", "--abbrev-ref", "@{upstream}"]).then(() => true).catch(() => false);
    return { branchName, upstream };
  }

  // "Commit & push" pins the repo it started in: generating a commit message
  // can take up to 180 s, and a workspace switch during it used to leave the
  // commit unpushed and push the newly-selected project instead.
  async function push(dir = cwd.value) {
    if (!dir) return;
    pushing.value = true;
    error.value = null;
    const toastId = notif.push({ type: "pending", title: "Pushing…", source: "git" });
    try {
      const { branchName, upstream } = dir === cwd.value
        ? { branchName: branch.value, upstream: hasUpstream.value }
        : await branchStateOf(dir);
      const args = upstream ? ["push"] : ["push", "-u", "origin", branchName];
      await runGit(dir, args);
      await refresh();
      // The push may have moved a linked PR's checks/state (chatpr.go).
      void invoke("chat_prs_refresh", { cwd: dir }).catch(() => {});
      notif.resolve(toastId, { type: "done", title: "Pushed", source: "git" });
    } catch (e: unknown) {
      error.value = e instanceof Error ? e.message : "git push failed";
      notif.resolve(toastId, { type: "error", title: "Push failed", body: error.value ?? undefined, source: "git" });
    } finally {
      pushing.value = false;
    }
  }

  async function pull() {
    if (!cwd.value || !hasUpstream.value) return;
    const dir = cwd.value;
    pulling.value = true;
    error.value = null;
    const toastId = notif.push({ type: "pending", title: "Pulling…", source: "git" });
    try {
      await runGit(dir, ["pull", "--ff-only"]);
      await refresh();
      notif.resolve(toastId, { type: "done", title: "Pulled", source: "git" });
    } catch (e: unknown) {
      error.value = e instanceof Error ? e.message : "git pull failed";
      notif.resolve(toastId, { type: "error", title: "Pull failed", body: error.value ?? undefined, source: "git" });
    } finally {
      pulling.value = false;
    }
  }

  // Which model writes the app's generated text — and in whose house style — is
  // a preference, not something each call site should thread through as an
  // argument (they all forgot the policy the moment it existed).
  function textGenPrefs() {
    const ui = useUIStore();
    return { model: ui.textGenerationModel, policy: ui.textGenerationPolicy, rules: ui.textGenerationRules };
  }

  async function generateCommitMessage(dir = cwd.value) {
    if (!dir || !hasWorkingTreeChanges.value || generating.value) return;
    generating.value = true;
    generateError.value = null;
    const toastId = notif.push({ type: "pending", title: "Generating commit message…", source: "git" });
    try {
      await stageAllIfNeeded(dir);
      const out = await invoke<GitOutput>("generate_commit_message", { cwd: dir, ...textGenPrefs() });
      if (out.code !== 0) throw new Error(out.stderr || "commit message generation failed");
      commitMsg.value = out.stdout.trim();
      notif.resolve(toastId, { type: "done", title: "Commit message generated", source: "git" });
    } catch (e: unknown) {
      generateError.value = e instanceof Error ? e.message : "commit message generation failed";
      notif.resolve(toastId, { type: "error", title: "Commit message generation failed", body: generateError.value ?? undefined, source: "git" });
    } finally {
      generating.value = false;
    }
  }

  // Best-effort: Go returns "" on any failure and the caller keeps its fallback.
  async function generateBranchName(message: string): Promise<string> {
    if (!cwd.value || !message.trim()) return "";
    try {
      return await invoke<string>("generate_branch_name", { cwd: cwd.value, message, ...textGenPrefs() });
    } catch {
      return "";
    }
  }

  function setCwd(path: string) {
    if (path === cwd.value) return;
    gen++;
    cwd.value = path;
    diff.value = "";
    diffFile.value = null;
    commitMsg.value = "";
    refresh();
  }

  async function stageFile(path: string) {
    await runGit(cwd.value, ["add", "--", path]);
    await refresh();
  }

  async function unstageFile(path: string) {
    await runGit(cwd.value, ["reset", "HEAD", "--", path]);
    await refresh();
  }

  async function stageAll() {
    await runGit(cwd.value, ["add", "-A"]);
    await refresh();
  }

  // Like t3code (GitVcsDriverCore.prepareCommitContext): commit/generate act
  // on the whole working tree, not just what's manually staged — `git add -A`
  // first when nothing's staged yet but there are working-tree changes.
  const hasWorkingTreeChanges = computed(
    () => staged.value.length > 0 || unstaged.value.length > 0 || untracked.value.length > 0,
  );

  async function stageAllIfNeeded(dir = cwd.value) {
    if (staged.value.length > 0) return;
    if (unstaged.value.length === 0 && untracked.value.length === 0) return;
    await runGit(dir, ["add", "-A"]);
    await refresh(true);
  }

  // Like t3code (GitActionsControl.logic.ts: `canCommit = hasChanges`, no
  // message check): Commit doesn't require you to type anything first — an
  // empty box gets auto-generated right before the commit.
  // ponytail: numstat only, not full diff — the commit review dialog only needs
  // per-file +/- counts, not the patch text (showDiff already covers that).
  async function stagedFileStats(): Promise<GitFileStat[]> {
    if (!cwd.value) return [];
    const out = await runGit(cwd.value, ["diff", "--cached", "--numstat"]).catch(() => "");
    return out
      .split("\n")
      .filter((l) => l.trim().length > 0)
      .map((line) => {
        const [ins, del, path] = line.split("\t");
        const binary = ins === "-" || del === "-";
        return { path, insertions: binary ? 0 : parseInt(ins, 10) || 0, deletions: binary ? 0 : parseInt(del, 10) || 0, binary };
      });
  }

  async function commit() {
    if (committing.value) return;
    // The whole commit belongs to the repo it started in, and it decides WHAT
    // to do before it awaits anything: the refs below describe `dir` only until
    // the first await, after which a workspace switch may have refreshed them
    // for another repo. Re-reading them mid-commit is what made "Commit & push"
    // do nothing after switching workspaces — it asked the new workspace
    // whether the old one had anything staged, got "no", and returned.
    const dir = cwd.value;
    let msg = commitMsg.value.trim();
    const needsStaging = staged.value.length === 0
      && (unstaged.value.length > 0 || untracked.value.length > 0);
    if (!dir || (staged.value.length === 0 && !needsStaging)) return;
    committing.value = true;
    // The commit review dialog closes the moment it hands the work over, so the
    // toast is the only thing left reporting it.
    const toastId = notif.push({ type: "pending", title: "Committing…", source: "git" });
    try {
      if (needsStaging) await runGit(dir, ["add", "-A"]);
      if (!msg) {
        await generateCommitMessage(dir);
        msg = commitMsg.value.trim();
        if (!msg) {
          notif.resolve(toastId, { type: "error", title: "Commit failed", body: "no commit message", source: "git" });
          return;
        }
      }
      await runGit(dir, ["commit", "-m", msg]);
      // Committing what you saw counts as a review: "Since review" restarts from HEAD.
      invoke("clear_review_mark", { cwd: dir }).catch(() => {});
      commitMsg.value = "";
      diff.value = "";
      diffFile.value = null;
      await refresh();
      notif.resolve(toastId, { type: "done", title: "Committed", body: msg.split("\n")[0], source: "git" });
      return dir;
    } catch (e: unknown) {
      // Not caught before: a failed commit threw past every caller (GitPanel's
      // "Commit & Push" awaits this with no try/catch) and vanished as an
      // unhandled rejection, so the button just went quiet with no feedback.
      error.value = e instanceof Error ? e.message : "git commit failed";
      notif.resolve(toastId, { type: "error", title: "Commit failed", body: error.value, source: "git" });
      throw e;
    } finally {
      committing.value = false;
    }
  }

  async function showDiff(path: string, isStagedFile: boolean) {
    diffFile.value = path;
    diffStaged.value = isStagedFile;
    try {
      const args = isStagedFile
        ? ["diff", "--cached", "--", path]
        : ["diff", "--", path];
      diff.value = await runGit(cwd.value, args);
    } catch {
      diff.value = "";
    }
  }

  function clearDiff() {
    diff.value = "";
    diffFile.value = null;
  }

  async function fetchAllDiff(staged: boolean): Promise<string> {
    const args = staged ? ["diff", "--cached"] : ["diff"];
    try {
      return await runGit(cwd.value, args);
    } catch {
      return "";
    }
  }

  async function fetchBranches(dir = cwd.value, g = gen) {
    if (!dir) return;
    try {
      const out = await runGit(dir, ["branch", "--format=%(refname:short)"]);
      if (stale(g)) return;
      branches.value = out.split("\n").map((b) => b.trim()).filter(Boolean);
    } catch {
      if (!stale(g)) branches.value = [];
    }
  }

  async function switchBranch(name: string) {
    await runGit(cwd.value, ["checkout", name]);
    await refresh();
  }

  // Checkout a branch in a SPECIFIC workspace's directory, independent of the
  // store's single shared `cwd` (which tracks whichever workspace last called
  // setCwd, not necessarily the workspace this chat lives in).
  async function checkoutBranchForWorkspace(wsId: number, path: string, name: string) {
    await runGit(path, ["checkout", name]);
    branchByWs.value[wsId] = name;
    if (path === cwd.value) await refresh();
  }

  async function createBranch(name: string) {
    await runGit(cwd.value, ["checkout", "-b", name]);
    await refresh();
  }

  async function fetch() {
    if (!cwd.value) return;
    fetching.value = true;
    try {
      await runGit(cwd.value, ["fetch"]);
      await refreshUpstream();
    } catch {
      /* network errors are silent */
    } finally {
      fetching.value = false;
    }
  }

  async function discardFile(path: string) {
    await runGit(cwd.value, ["checkout", "--", path]);
    await refresh();
  }

  async function unstageAll() {
    await runGit(cwd.value, ["reset", "HEAD"]);
    await refresh();
  }

  // MERGE/CHERRY_PICK/REVERT_HEAD go away when the op ends; REBASE_HEAD does
  // not, so a rebase is read from `git status` prose (run_git_input forces LC_ALL=C).
  async function readOpState(dir: string): Promise<GitOpState> {
    const has = (ref: string) =>
      invoke<GitOutput>("run_git", { cwd: dir, args: ["rev-parse", "-q", "--verify", ref] })
        .then((o) => o.code === 0).catch(() => false);
    const [merge, pick, revert, rebase] = await Promise.all([
      ...["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"].map(has),
      invoke<GitOutput>("run_git_input", { cwd: dir, args: ["status"], stdin: "" })
        .then((o) => o.stdout.includes("rebase in progress")).catch(() => false),
    ]);
    return merge ? "merge" : rebase ? "rebase" : pick ? "cherry-pick" : revert ? "revert" : null;
  }

  async function readStashes(dir: string): Promise<GitStash[]> {
    const out = await runGit(dir, ["stash", "list", "--format=%gd%x1f%s%x1f%cr"]).catch(() => "");
    return out.split("\n").filter(Boolean).map((l) => {
      const [ref, message, relTime] = l.split("\x1f");
      return { ref, message, relTime };
    });
  }

  // Branches + remotes + tags + HEAD, not --all: --all drags in
  // refs/prefetch, refs/pull, notes and the stash.
  async function fetchGraph(limit = 300): Promise<GraphCommit[]> {
    const dir = cwd.value;
    if (!dir) return [];
    const out = await runGit(dir, [
      "log", "--branches", "--remotes", "--tags", "HEAD",
      "--decorate-refs=refs/heads", "--decorate-refs=refs/remotes", "--decorate-refs=refs/tags", "--decorate-refs=HEAD",
      "--topo-order", `-n${limit}`,
      "--format=%H%x1f%h%x1f%P%x1f%an%x1f%cr%x1f%D%x1f%s%x1e",
    ]).catch(() => ""); // empty repo: no HEAD yet
    return out.split("\x1e").map((r) => r.replace(/^\n/, "")).filter(Boolean).map((rec) => {
      const [hash, shortHash, parents, author, relTime, refs, subject] = rec.split("\x1f");
      return {
        hash, shortHash, author, relTime, subject,
        parents: parents ? parents.split(" ") : [],
        refs: refs ? refs.split(", ") : [],
      };
    });
  }

  // One door for every write the graph / stash / conflict UI does: toast,
  // refresh, error surfaced. `input` goes to stdin (hunk patches).
  async function op(title: string, args: string[], opts: { input?: string; done?: string; quiet?: boolean } = {}) {
    const dir = cwd.value;
    if (!dir) return false;
    const toastId = opts.quiet ? null : notif.push({ type: "pending", title: `${title}…`, source: "git" });
    try {
      const out = await invoke<GitOutput>("run_git_input", { cwd: dir, args, stdin: opts.input ?? "" });
      if (out.code !== 0) throw new Error((out.stderr || out.stdout).trim() || `git ${args[0]} failed`);
      if (toastId != null) notif.resolve(toastId, { type: "done", title: opts.done ?? title, source: "git" });
      return true;
    } catch (e: unknown) {
      const body = e instanceof Error ? e.message : String(e);
      if (toastId != null) notif.resolve(toastId, { type: "error", title: `${title} failed`, body, source: "git" });
      else notif.push({ type: "error", title: `${title} failed`, body, source: "git" });
      return false;
    } finally {
      if (dir === cwd.value) await refresh(true);
      if (diffFile.value && dir === cwd.value) await showDiff(diffFile.value, diffStaged.value);
    }
  }

  // ── hunks ── `--unidiff-zero` lets a zero-context hunk apply.
  const applyArgs = ["apply", "--unidiff-zero", "--whitespace=nowarn"];
  const stageHunk = (patch: string) => op("Stage hunk", [...applyArgs, "--cached", "-"], { input: patch, quiet: true });
  const unstageHunk = (patch: string) => op("Unstage hunk", [...applyArgs, "--cached", "--reverse", "-"], { input: patch, quiet: true });
  const discardHunk = (patch: string) => op("Discard hunk", [...applyArgs, "--reverse", "-"], { input: patch, quiet: true });

  // ── stash ──
  const stashPush = (message = "") =>
    op("Stash", ["stash", "push", "--include-untracked", ...(message.trim() ? ["-m", message.trim()] : [])], { done: "Stashed" });
  const stashApply = (ref: string) => op("Apply stash", ["stash", "apply", ref]);
  const stashPop = (ref: string) => op("Pop stash", ["stash", "pop", ref]);
  const stashDrop = (ref: string) => op("Drop stash", ["stash", "drop", ref]);

  // ── conflicts ──
  const resolveWith = async (path: string, side: "ours" | "theirs") =>
    (await op(`Use ${side}`, ["checkout", `--${side}`, "--", path], { quiet: true }))
    && op("Mark resolved", ["add", "--", path], { quiet: true });
  const markResolved = (path: string) => op("Mark resolved", ["add", "--", path], { quiet: true });
  const continueOp = () => {
    const s = opState.value;
    if (!s) return Promise.resolve(false);
    // a merge "continues" by committing; GIT_EDITOR=true keeps the default message
    return op(`Continue ${s}`, s === "merge" ? ["commit", "--no-edit"] : [s, "--continue"]);
  };
  const abortOp = () => (opState.value ? op(`Abort ${opState.value}`, [opState.value, "--abort"]) : Promise.resolve(false));

  // ── history / branches ──
  const mergeBranch = (name: string) => op(`Merge ${name}`, ["merge", "--no-edit", name]);
  const rebaseOnto = (name: string) => op(`Rebase onto ${name}`, ["rebase", name]);
  const cherryPick = (hash: string) => op("Cherry-pick", ["cherry-pick", hash]);
  const revertCommit = (hash: string) => op("Revert", ["revert", "--no-edit", hash]);
  const checkoutCommit = (hash: string) => op("Checkout", ["switch", "--detach", hash]);
  const branchAt = (name: string, hash: string) => op(`Create ${name}`, ["switch", "-c", name, hash]);
  const tagAt = (name: string, hash: string) => op(`Tag ${name}`, ["tag", name, hash]);
  const resetTo = (hash: string, mode: "soft" | "mixed" | "hard") => op(`Reset (${mode})`, ["reset", `--${mode}`, hash]);
  const deleteBranch = (name: string, force = false) => op(`Delete ${name}`, ["branch", force ? "-D" : "-d", name]);

  async function gitInit() {
    if (!cwd.value) return;
    loading.value = true;
    error.value = null;
    try {
      await invoke<GitOutput>("run_git", { cwd: cwd.value, args: ["init"] });
      await refresh();
    } catch (e: unknown) {
      error.value = e instanceof Error ? e.message : "git init failed";
    } finally {
      loading.value = false;
    }
  }

  return {
    cwd, branch, staged, unstaged, untracked, conflicted, opState, stashes,
    fetchGraph, stageHunk, unstageHunk, discardHunk,
    stashPush, stashApply, stashPop, stashDrop,
    resolveWith, markResolved, continueOp, abortOp,
    mergeBranch, rebaseOnto, cherryPick, revertCommit, checkoutCommit, branchAt, tagAt, resetTo, deleteBranch,
    diff, diffFile, diffStaged,
    loading, error, commitMsg,
    ahead, behind, hasUpstream, pushing, pulling, generating, generateError, committing, hasWorkingTreeChanges, log, logLoading,
    setCwd, refresh, stageFile, unstageFile, unstageAll, stageAll, stageAllIfNeeded, commit, showDiff, clearDiff, fetchAllDiff, gitInit,
    push, pull, refreshLog, generateCommitMessage, stagedFileStats, generateBranchName,
    branches, fetching, fetchBranches, switchBranch, checkoutBranchForWorkspace, createBranch, fetch, discardFile,
    prByWs, branchByWs, ensureBranch, fetchPr, fetchPrs,
  };
});
