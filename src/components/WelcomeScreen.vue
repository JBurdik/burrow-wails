<template>
  <div class="welcome surface-glow drop-zone">
    <p v-if="inboxZero" class="welcome-caught-up"><PhCheck :size="14" weight="bold" />All caught up. Nothing waits on you.</p>
    <template v-if="target">
      <h1 class="welcome-title">
        What should we build in
        <button class="welcome-ws" type="button" data-keyhint="pickProject" title="Pick project (⌘⇧O)" @click="ui.openSpotlight({ onPick: pick, current: target.id })">
          <img v-if="store.icons[target.parent_id ?? target.id]" class="welcome-ws-icon" :src="store.icons[target.parent_id ?? target.id]" alt="" />
          <PhFolder v-else :size="15" weight="fill" />
          {{ target.worktree_branch || target.name }}
          <PhCaretDown :size="11" weight="bold" />
        </button>?
      </h1>
      <ComposerBox class="welcome-compose">
        <!-- Floats above the box (styles/composer.css) — .welcome-compose is the
             positioned ancestor it anchors to. -->
        <ComposerSuggestions :items="suggestions" :active-index="activeIndex" @pick="completion.apply" />
        <ComposerTextInput
          ref="inputEl"
          v-model="text"
          class="welcome-input composer-input block w-full min-h-[60px]"
          placeholder="Ask for changes, send follow-ups, or attach images"
          :skills="completion.skills.value"
          :files="completion.files.value"
          autofocus
          @input="completion.update"
          @keydown="onComposerKeydown"
          @paste="onPaste"
        />
        <ComposerImages v-model="pendingImages" />
        <template #toolbar>
          <div class="composer-toolbar">
            <div class="composer-pillbar">
              <ModelPicker
                :agent-id="selectedAgentId"
                :model-id="selectedModel"
                :cwd="target.path"
                :settings="pickerSettings"
                @select="onModelSelect"
                @setting="onPickerSetting"
              />
              <template v-if="isClaude">
                <ComposerPill
                  :label="selectedEffortLabel"
                  :items="CLAUDE_EFFORTS"
                  :active="selectedEffort"
                  title="Claude reasoning effort"
                  @select="pickEffort"
                />
                <ComposerPill
                  :icon="PERM_ICON[selectedPermMode]"
                  :label="permMeta.label"
                  :items="permItems"
                  :active="selectedPermMode"
                  detailed
                  @select="pickPermMode"
                />
              </template>
              <template v-else-if="isCodex">
                <ComposerPill
                  v-if="codexEfforts.length"
                  :label="codexEffort"
                  :items="codexEffortItems"
                  :active="codexEffort"
                  title="Codex reasoning effort"
                  @select="pickCodexEffort"
                />
                <ComposerPill
                  :icon="PhShieldCheck"
                  :label="codexPermLabel"
                  :items="CODEX_PERM_MODES"
                  :active="codexPermMode"
                  detailed
                  @select="pickCodexPermMode"
                />
              </template>
              <template v-else-if="isAcpGeneric">
                <ComposerPill
                  v-if="acpEffortItems.length"
                  :label="acpEffortLabel"
                  :items="acpEffortItems"
                  :active="acpEffort"
                  title="Reasoning effort"
                  @select="pickCodexEffort"
                />
                <ComposerPill
                  v-if="acpModeItems.length"
                  :icon="PhShieldCheck"
                  :label="acpModeLabel"
                  :items="acpModeItems"
                  :active="acpMode"
                  detailed
                  @select="pickCodexPermMode"
                />
              </template>
            </div>
            <div class="composer-sendgroup">
              <ComposerStash ref="stashEl" v-model:text="text" v-model:images="pendingImages" />
              <ComposerPill
                v-if="selectedAgent.providerId !== 'openai-compatible'"
                :icon="launchMode === 'chat' ? PhChatCenteredText : PhTerminal"
                :items="launchItems"
                :active="launchMode"
                :title="`Send as ${launchMode === 'chat' ? 'chat' : 'terminal'}`"
                align="end"
                @select="pickMode"
              />
              <button class="composer-send" type="button" :disabled="!text.trim() || worktreeBusy" @click="submit">
                <PhArrowUp :size="14" weight="bold" />
              </button>
            </div>
          </div>
        </template>
      </ComposerBox>
      <WorkspaceTargetPicker
        :mode="worktreeMode"
        :current-branch="currentBranch"
        :branches="switchableBranches"
        @switch-branch="switchBranch"
        @create-branch="createBranch"
        :detail="worktreeBusy ? 'Creating worktree…' : undefined"
        :base-branch="worktreeMode === 'new' ? currentBranch || 'HEAD' : undefined"
        appearance="attached"
        :disabled="worktreeBusy"
        :error="worktreeError"
        @select-mode="selectWorktreeMode"
        :worktrees="existingWorktrees"
        @pick-worktree="pickExistingWorktree"
        :source-branches="worktreeMode === 'new' ? sourceBranches : undefined"
        :from-branch="worktreeFromBranch"
        @pick-source="(b) => { worktreeFromBranch = b; worktreeError = ''; }"
      />
    </template>
    <template v-else>
      <PhFolderOpen :size="32" weight="thin" />
      <span>No workspace yet</span>
      <button class="welcome-open-btn" @click="emit('open-folder')">Open Folder…</button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, watch, nextTick, onMounted } from "vue";
import { PhFolder, PhFolderOpen, PhCaretDown, PhArrowUp, PhShieldCheck, PhTerminal, PhChatCenteredText, PhSparkle, PhPencilSimple, PhListChecks, PhFastForward, PhShieldWarning, PhCheck } from "@phosphor-icons/vue";
import { inboxZero } from "@/lib/archiveFlow";
import { useWorkspaceStore, type Workspace } from "@/stores/workspace";
import { useTerminalTabsStore } from "@/stores/terminalTabs";
import { useUIStore } from "@/stores/ui";
import { useGitStore } from "@/stores/git";
import { useProvidersStore, binaryFor } from "@/stores/providers";
import { configReady, getConfig, setConfig } from "@/lib/config";
import { getLastAcpSetting, setLastAcpSetting } from "@/lib/acpSettings";
import { invoke } from "@tauri-apps/api/core";
import { visibleModelsFor, effortsFor, defaultEffortFor, ensureModels, agentAcpCaps } from "@/lib/chatModels";
import { acpOption } from "@/lib/chatTypes";
import ModelPicker, { type PickerSetting } from "@/components/ModelPicker.vue";
import ComposerBox from "@/components/ComposerBox.vue";
import { useFileDrop, appendRef } from "@/lib/useFileDrop";
import ComposerTextInput from "@/components/ComposerTextInput.vue";
import { stripPasteMarkers } from "@/lib/composerDom";
import ComposerSuggestions from "@/components/composer/ComposerSuggestions.vue";
import ComposerImages from "@/components/composer/ComposerImages.vue";
import ComposerStash from "@/components/composer/ComposerStash.vue";
import { isStashShortcut } from "@/lib/promptStash";
import ComposerPill, { type ComposerPillItem } from "@/components/composer/ComposerPill.vue";
import { useComposerCompletion } from "@/lib/composerCompletion";
import { buildTerminalCommand, terminalProgramFor } from "@/lib/agentCommand";
import { getProjectSettings, worktreePath as projectWorktreePath } from "@/lib/projectSettings";
import { parsePrRef } from "@/lib/prLinkInput";
import { openPrInWorktree } from "@/lib/prCheckout";
import WorkspaceTargetPicker, { type ExistingWorktree } from "@/components/WorkspaceTargetPicker.vue";
import { compact } from "@/lib/viewport";

const emit = defineEmits<{ (e: "open-folder"): void }>();

const store = useWorkspaceStore();
const termTabs = useTerminalTabsStore();
const ui = useUIStore();
const git = useGitStore();
const providers = useProvidersStore();

const text = ref("");
const inputEl = ref<InstanceType<typeof ComposerTextInput>>();

// App.vue keeps this screen mounted behind v-show, so the textarea's own
// autofocus only fires once. App re-focuses it whenever the screen reappears.
// Rotate the launching provider (Claude → Codex → Gemini → …) from the
// keyboard, so switching doesn't need the ModelPicker popover. Bound to the
// rebindable "switchProvider" command; App.vue calls this.
function cycleProvider() {
  const list = providers.chatAgents;
  if (list.length < 2) return;
  const idx = list.findIndex((a) => a.id === selectedAgentId.value);
  const next = list[(idx + 1 + list.length) % list.length];
  // Empty model = let the new provider pick its own default (ClaudeChat.vue
  // resolves it once the session exists).
  onModelSelect(next.id, next.kind === "claude" ? getConfig<string>("chatLastUsedModel", visibleModelsFor("claude")[0].id) : "");
}

// Active workspace, else the most recently opened one, unless the user picked
// a different one from the dropdown. Declared before useComposerCompletion:
// that prefetches skills/files at setup, so its `cwd` getter reads `target`
// immediately (a later `const` threw a TDZ ReferenceError on every load).
const override = ref<Workspace | null>(null);
const target = computed<Workspace | null>(
  () => override.value ?? store.active ?? [...store.topLevel].sort((a, b) => (b.last_opened ?? 0) - (a.last_opened ?? 0))[0] ?? null,
);
function pick(repo: Workspace) { override.value = repo; nextTick(() => inputEl.value?.focus()); }
// Someone else switching the active project (⌘⇧O's picker, the Sidebar) wins
// over a stale local pick — otherwise the composer kept showing whatever was
// last chosen here.
watch(() => store.active?.id, () => { override.value = null; });

// @file / $skill completion + skill pills — the same engine the chat composer
// uses (lib/composerCompletion.ts), so the two cannot drift.
const completion = useComposerCompletion({
  text,
  input: () => inputEl.value,
  cwd: () => target.value?.path ?? "",
});
const { suggestions, activeIndex } = completion;

function onComposerKeydown(e: KeyboardEvent) {
  // Completion first: Enter picks the highlighted suggestion instead of sending.
  if (completion.handleKeydown(e)) return;
  if (isStashShortcut(e)) { e.preventDefault(); stashEl.value?.stash(); return; }
  if (e.key === "Enter" && !compact.value && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing) {
    e.preventDefault();
    submit();
  }
}

const pendingImages = ref<string[]>([]);
const stashEl = ref<InstanceType<typeof ComposerStash>>();
useFileDrop(() => inputEl.value?.element?.closest(".welcome"), {
  image: (uri) => pendingImages.value.push(uri),
  ref: (r) => { text.value = appendRef(text.value, r); nextTick(() => inputEl.value?.focus()); },
});

function attachImages(files: Iterable<File>) {
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") pendingImages.value.push(reader.result);
    };
    reader.readAsDataURL(file);
  }
}

function onPaste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.items ?? [])
    .filter((item) => item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  if (!files.length) return;
  event.preventDefault();
  attachImages(files);
}

async function persistTerminalImages(images: string[]): Promise<string[]> {
  return Promise.all(images.map(async (image) => {
    const match = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(image);
    if (!match) throw new Error("Unsupported image format");
    return invoke<string>("save_temp_image", { b64: match[2], ext: match[1] });
  }));
}

function promptWithImagePaths(prompt: string, paths: string[]): string {
  if (!paths.length) return prompt;
  const label = paths.length === 1 ? "image" : "images";
  const newline = String.fromCharCode(10);
  return "Please inspect the attached " + label + " before answering:" + newline + paths.join(newline) + newline + newline + prompt;
}

// Which agent (Claude/Codex/Gemini/…) launches the chat, like T3 Code's model
// switcher — starts on the user's configured default, overridable per-send.
const selectedAgentId = ref(ui.defaultChatAgent);
const selectedAgent = computed(() => providers.resolve(selectedAgentId.value));
const isClaude = computed(() => selectedAgent.value.kind === "claude");

// One popover picks provider + model together (see ModelPicker.vue). Effort and
// permission mode stay native-Claude only — ACP agents own those themselves.
// Config keys match ClaudeChat.vue's global defaults, so the chat we create
// picks the choice straight up.
const selectedModel = ref(getConfig<string>("chatLastUsedModel", visibleModelsFor("claude")[0].id));
function onModelSelect(agentId: string, modelId: string) {
  selectedAgentId.value = agentId;
  selectedModel.value = modelId;
  if (!modelId) return;
  if (providers.resolve(agentId).kind === "claude") {
    setConfig("chatLastUsedModel", modelId);
  } else {
    // Codex can only apply a model once its app-server thread exists. Keep the
    // welcome pick in the same per-agent record that AgentChat restores after
    // that thread publishes its selectors. The former chatAcpLastModel key was
    // never read, so this choice (and its model-specific effort picker) was
    // silently lost as soon as the chat opened.
    saveAcp("model", modelId);
  }
}

const CLAUDE_EFFORTS: ComposerPillItem[] = [
  { id: "low", label: "Low effort" },
  { id: "medium", label: "Medium effort" },
  { id: "high", label: "High effort" },
  { id: "xhigh", label: "Extra high" },
  { id: "max", label: "Max effort" },
];
const selectedEffort = ref(getConfig<string>("chatClaudeEffort", "high"));
const selectedEffortLabel = computed(() => CLAUDE_EFFORTS.find((e) => e.id === selectedEffort.value)?.label ?? "High effort");
function pickEffort(id: string) { selectedEffort.value = id; setConfig("chatClaudeEffort", id); }

type PermMode = "default" | "auto" | "acceptEdits" | "plan" | "dontAsk" | "bypassPermissions";
const PERM_MODES: PermMode[] = ["default", "auto", "acceptEdits", "plan", "dontAsk", "bypassPermissions"];
const PERM_META: Record<PermMode, { label: string; description: string }> = {
  default: { label: "Supervised", description: "Ask before commands and file changes." },
  auto: { label: "Auto", description: "Claude decides which routine actions can proceed." },
  acceptEdits: { label: "Auto-accept edits", description: "Auto-approve edits, ask before other actions." },
  plan: { label: "Plan mode", description: "Plan only until you approve implementation." },
  dontAsk: { label: "Don't ask", description: "Run edits and commands without routine prompts." },
  bypassPermissions: { label: "Full access", description: "Skip all permission checks." },
};
const PERM_ICON: Record<PermMode, unknown> = {
  default: PhShieldCheck,
  auto: PhSparkle,
  acceptEdits: PhPencilSimple,
  plan: PhListChecks,
  dontAsk: PhFastForward,
  bypassPermissions: PhShieldWarning,
};
const permItems = computed<ComposerPillItem[]>(() => PERM_MODES.map((m) => ({
  id: m,
  ...PERM_META[m],
  icon: PERM_ICON[m],
  danger: m === "bypassPermissions",
})));
interface ChatPermissionModeConfig { byChat: Record<string, string>; last?: string; dangerousByChat: Record<string, boolean> }
const selectedPermMode = ref<PermMode>((() => {
  const last = getConfig<ChatPermissionModeConfig>("chatPermissionMode", { byChat: {}, dangerousByChat: {} }).last;
  return (PERM_MODES as string[]).includes(last ?? "") ? (last as PermMode) : "default";
})());
const permMeta = computed(() => PERM_META[selectedPermMode.value]);
function pickPermMode(mode: string) {
  selectedPermMode.value = mode as PermMode;
  // ClaudeChat.vue's loadPermMode() falls back to this "last used" value for
  // any chat id it hasn't seen before — the chat we're about to create included.
  const cfg = { ...getConfig<ChatPermissionModeConfig>("chatPermissionMode", { byChat: {}, dangerousByChat: {} }) };
  cfg.last = mode;
  setConfig("chatPermissionMode", cfg);
}

// Codex publishes its own reasoning efforts per model and its own approval
// policies, so its pills are driven by the catalog rather than Claude's lists.
// Both are stashed in "chatAcpLast", which AgentChat.restoreAcpSelections()
// applies to the new chat as soon as its session comes up.
const isCodex = computed(() => selectedAgent.value.kind === "codex");
function lastAcp(field: "mode" | "model" | "effort"): string | undefined {
  return getLastAcpSetting(selectedAgentId.value, field);
}
function saveAcp(field: "mode" | "model" | "effort", value: string) {
  setLastAcpSetting(selectedAgentId.value, field, value);
}

// Exposed so App.vue can point the titlebar/right-panel git surfaces at
// whatever project this screen is targeting — picking a project here doesn't
// touch ws.active (sending the first message does, via store.open() below),
// so without this the branch/commit UI kept showing the previous real
// workspace instead of the one visibly selected in the picker.
defineExpose({ focus: () => inputEl.value?.focus(), cycleProvider, target });

type WorktreeMode = "current" | "new";
const worktreeMode = shallowRef<WorktreeMode>("current");
const worktreeBranch = shallowRef("");
const fetchedBranch = shallowRef("");
// ponytail: the git store already re-reads HEAD for the active cwd on every
// refresh; the one-shot fetch below is only for a target nobody is watching.
const currentBranch = computed(() => {
  const workspace = target.value;
  if (!workspace) return "";
  if (workspace.worktree_branch) return workspace.worktree_branch;
  if (git.cwd === workspace.path && git.branch) return git.branch;
  return fetchedBranch.value;
});
const worktreeBusy = shallowRef(false);
const worktreeError = shallowRef("");

function generatedWorktreeBranch(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `burrow/${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

// A worktree branch named after the task instead of four random bytes, the way
// t3code names its own (generateBranchName). Best-effort: the random name is
// already in hand, so a missing model or a slow answer just keeps it.
async function namedWorktreeBranch(workspace: Workspace, message: string): Promise<string> {
  try {
    const slug = await invoke<string>("generate_branch_name", {
      cwd: workspace.path,
      model: ui.textGenerationModel,
      policy: ui.textGenerationPolicy,
      message,
    });
    return slug ? `burrow/${slug}` : "";
  } catch {
    return "";
  }
}

// New worktree on an EXISTING branch (null = fresh branch from currentBranch).
// Branches already checked out somewhere are left out — git refuses those.
const worktreeFromBranch = shallowRef<string | null>(null);
const allBranches = shallowRef<string[]>([]);
const remoteOnly = new Set<string>();
const sourceBranches = computed(() => {
  const busy = new Set([currentBranch.value, repoRoot.value?.worktree_branch, ...existingWorktrees.value.map((w) => w.branch)]);
  return allBranches.value.filter((b) => !busy.has(b));
});
async function refreshAllBranches() {
  const repo = repoRoot.value;
  allBranches.value = [];
  if (!repo) return;
  try {
    const out = await invoke<{ stdout: string; code: number }>("run_git", {
      cwd: repo.path,
      args: ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads", "refs/remotes/origin"],
    });
    if (out.code !== 0) return;
    const refs = out.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
    const local = new Set(refs.filter((r) => !r.startsWith("origin/") && r !== "origin"));
    // A remote-only branch is offered by its local name; submit branches it off
    // origin/<name>.
    const remote = refs.filter((r) => r.startsWith("origin/") && r !== "origin/HEAD").map((r) => r.slice(7)).filter((b) => !local.has(b));
    remoteOnly.clear();
    for (const b of remote) remoteOnly.add(b);
    allBranches.value = [...new Set([...local, ...remote])];
  } catch {
    // not a repo: only the fresh-branch option
  }
}

function selectWorktreeMode(mode: WorktreeMode) {
  worktreeMode.value = mode;
  worktreeError.value = "";
  if (mode === "new") void refreshAllBranches();
  else worktreeFromBranch.value = null;
  if (mode === "new" && !worktreeBranch.value) worktreeBranch.value = generatedWorktreeBranch();
}

async function refreshCurrentBranch(workspace: Workspace | null) {
  if (!workspace || workspace.worktree_branch) {
    fetchedBranch.value = "";
    return;
  }
  try {
    const out = await invoke<{ stdout: string; code: number }>("run_git", { cwd: workspace.path, args: ["branch", "--show-current"] });
    fetchedBranch.value = out.code === 0 ? out.stdout.trim() : "";
  } catch {
    fetchedBranch.value = "";
  }
}

// Switching is only safe for the repo the git store points at — that is the
// checkout its switchBranch/createBranch would run in.
const switchableBranches = computed(() =>
  target.value && !target.value.worktree_branch && git.cwd === target.value.path ? git.branches : undefined,
);

async function switchBranch(name: string) {
  try { await git.switchBranch(name); }
  catch (e) { console.error("branch switch failed", e); }
}
async function createBranch(name: string) {
  try { await git.createBranch(name); }
  catch (e) { console.error("branch create failed", e); }
}

// Every worktree of the target's repo except the one already targeted: the
// ones Burrow has rows for, plus the ones git lists that it doesn't (made by
// hand or another tool) — picking one of those adopts it as a workspace.
const unregisteredWorktrees = shallowRef<ExistingWorktree[]>([]);
const repoRoot = computed(() => {
  const t = target.value;
  return t ? store.workspaces.find((w) => w.id === (t.parent_id ?? t.id)) ?? null : null;
});
const existingWorktrees = computed<ExistingWorktree[]>(() => {
  const repo = repoRoot.value;
  if (!repo) return [];
  const known = (store.worktreesByParent[repo.id] || [])
    .filter((w) => w.id !== target.value?.id)
    .map((w) => ({ path: w.path, branch: w.worktree_branch || w.name }));
  return [...known, ...unregisteredWorktrees.value];
});
async function refreshUnregisteredWorktrees() {
  const repo = repoRoot.value;
  unregisteredWorktrees.value = [];
  if (!repo) return;
  try {
    unregisteredWorktrees.value = await invoke<ExistingWorktree[]>("list_git_worktrees", { repoPath: repo.path });
  } catch {
    // not a repo / git missing: offer only the known ones
  }
}
watch(() => [repoRoot.value?.id, store.workspaces.length], () => void refreshUnregisteredWorktrees(), { immediate: true });
watch(() => repoRoot.value?.id, () => { worktreeFromBranch.value = null; allBranches.value = []; });

async function pickExistingWorktree(wt: ExistingWorktree) {
  worktreeError.value = "";
  worktreeMode.value = "current";
  const known = store.workspaces.find((w) => w.path === wt.path);
  if (known) return pick(known);
  const repo = repoRoot.value;
  if (!repo) return;
  try {
    const ws = await invoke<Workspace>("adopt_worktree", { repoPath: repo.path, path: wt.path });
    await store.load();
    pick(store.workspaces.find((w) => w.id === ws.id) ?? ws);
  } catch (err) {
    worktreeError.value = err instanceof Error ? err.message : String(err);
  }
}

function worktreePath(workspace: Workspace, branch: string): string {
  return projectWorktreePath(workspace, branch, ui.worktreesDir);
}

// git.branches (what the branch-switch dropdown lists) is otherwise only
// ever fetched by RightPanel's branch-diff-scope code — never for this
// screen's target — so the picker opened empty and switching a checkout
// silently did nothing.
watch(target, (workspace) => {
  void refreshCurrentBranch(workspace);
  if (workspace && !workspace.worktree_branch) {
    git.setCwd(workspace.path);
    void git.fetchBranches();
  }
}, { immediate: true });

// The catalog is what knows the efforts, and it is only fetched lazily — ask for
// it up front so the pill is there before the user opens the model picker.
watch([selectedAgentId, () => target.value?.path], () => {
  void ensureModels(selectedAgentId.value, selectedAgent.value.kind, target.value?.path ?? "");
}, { immediate: true });

const codexEfforts = computed(() => effortsFor(selectedAgentId.value, selectedModel.value));
const codexEffortItems = computed<ComposerPillItem[]>(() => codexEfforts.value.map((e) => ({ id: e, label: e })));
const codexEffort = computed(() =>
  lastAcp("effort") ?? defaultEffortFor(selectedAgentId.value, selectedModel.value) ?? codexEfforts.value[0] ?? ""
);
function pickCodexEffort(id: string) { saveAcp("effort", id); }

// Mirrors codexModes() in src-wails/acp.go — keep the ids in sync.
const CODEX_PERM_MODES: ComposerPillItem[] = [
  { id: "supervised", label: "Supervised", description: "Work in the workspace, asking before commands and file changes.", icon: PhShieldCheck },
  { id: "auto", label: "Auto", description: "Codex reviews routine actions automatically; risky actions still ask.", icon: PhSparkle },
  { id: "full-access", label: "Full access", description: "Allow commands and edits without prompts.", icon: PhShieldWarning, danger: true },
];
const codexPermMode = computed(() => lastAcp("mode") ?? "auto");
const codexPermLabel = computed(() => CODEX_PERM_MODES.find((m) => m.id === codexPermMode.value)?.label ?? "Auto");
function pickCodexPermMode(id: string) { saveAcp("mode", id); }

// A generic ACP adapter (Gemini, opencode, Mistral Vibe…) names its own
// selectors; acp_probe (ensureModels) or its last live session cached them.
// Picks go to "chatAcpLast" like Codex's, which restoreAcpSelections applies.
const isAcpGeneric = computed(() => selectedAgent.value.transport === "acp" && selectedAgent.value.providerId !== "openai-compatible");
const acpCaps = computed(() => (isAcpGeneric.value ? agentAcpCaps.value[selectedAgentId.value] : undefined));

// Codex's catalog arrives asynchronously. Until then ModelPicker can only
// select its provider-default empty id, which used to leave the welcome
// composer without a model-specific effort control even after the catalog was
// ready. Resolve that empty/stale selection once real options arrive, preferring
// the user's last Codex pick and otherwise the CLI-advertised default.
const selectedAgentModels = computed(() => visibleModelsFor(selectedAgentId.value).filter((model) => model.id));
watch([isCodex, () => isAcpGeneric.value, selectedAgentModels], () => {
  if (!(isCodex.value || isAcpGeneric.value) || !selectedAgentModels.value.length) return;
  const saved = lastAcp("model");
  const adapterDefault = acpOption(acpCaps.value?.configOptions ?? [], "model")?.currentValue;
  const next = selectedAgentModels.value.some((model) => model.id === selectedModel.value)
    ? selectedModel.value
    : selectedAgentModels.value.find((model) => model.id === saved)?.id
      ?? selectedAgentModels.value.find((model) => model.id === adapterDefault)?.id
      ?? selectedAgentModels.value[0].id;
  if (selectedModel.value !== next) selectedModel.value = next;
  if (saved !== next) saveAcp("model", next);
}, { immediate: true });
const acpEffortOpt = computed(() => acpOption(acpCaps.value?.configOptions ?? [], "effort"));
const acpEffortItems = computed<ComposerPillItem[]>(() => (acpEffortOpt.value?.options ?? []).map((o) => ({ id: o.value, label: o.name, title: o.description })));
const acpEffort = computed(() => {
  const saved = lastAcp("effort");
  return acpEffortItems.value.some((i) => i.id === saved) ? saved! : acpEffortOpt.value?.currentValue ?? "";
});
const acpEffortLabel = computed(() => acpEffortItems.value.find((i) => i.id === acpEffort.value)?.label ?? "Effort");
const acpModeItems = computed<ComposerPillItem[]>(() => (acpCaps.value?.modes?.availableModes ?? []).map((m) => ({ id: m.id, label: m.name, description: m.description })));
const acpMode = computed(() => {
  const saved = lastAcp("mode");
  return acpModeItems.value.some((i) => i.id === saved) ? saved! : acpCaps.value?.modes?.currentModeId ?? "";
});
const acpModeLabel = computed(() => acpModeItems.value.find((i) => i.id === acpMode.value)?.label ?? "Mode");

// The model picker's quick-settings row — the same state as the pills above.
const pickerSettings = computed<PickerSetting[]>(() => {
  if (isClaude.value) {
    return [
      { key: "effort", label: "Effort", items: CLAUDE_EFFORTS.map((o) => ({ id: o.id, label: o.label.replace(/ effort$/, "") })), active: selectedEffort.value },
      { key: "plan", label: "Plan", toggle: true, items: [{ id: "default", label: "Off" }, { id: "plan", label: "On" }], active: selectedPermMode.value },
      { key: "perm", label: "Permissions", items: permItems.value, active: selectedPermMode.value },
    ];
  }
  if (isAcpGeneric.value) {
    const out: PickerSetting[] = [];
    if (acpEffortItems.value.length) out.push({ key: "effort", label: "Effort", items: acpEffortItems.value, active: acpEffort.value });
    if (acpModeItems.value.length) out.push({ key: "mode", label: "Mode", items: acpModeItems.value, active: acpMode.value });
    return out;
  }
  if (!isCodex.value) return [];
  const out: PickerSetting[] = [];
  if (codexEfforts.value.length) out.push({ key: "effort", label: "Effort", items: codexEffortItems.value, active: codexEffort.value });
  out.push({ key: "mode", label: "Permissions", items: CODEX_PERM_MODES, active: codexPermMode.value });
  return out;
});
function onPickerSetting(key: string, value: string) {
  if (key === "effort") (isClaude.value ? pickEffort : pickCodexEffort)(value);
  else if (key === "perm" || key === "plan") pickPermMode(value);
  else if (key === "mode") pickCodexPermMode(value);
}

// Chat UI (rich conversation) or a plain PTY running the agent's own CLI. The
// prompt is the same either way — only the surface it lands in differs.
type LaunchMode = "chat" | "terminal";
const launchMode = ref<LaunchMode>(getConfig<LaunchMode>("welcomeLaunchMode", "chat") === "terminal" ? "terminal" : "chat");
function pickMode(m: string) { launchMode.value = m as LaunchMode; setConfig("welcomeLaunchMode", m); }

// App.vue keeps this screen mounted from the very start of boot, before
// read_config resolves — every pill above was seeded from getConfig()'s
// fallback, not the persisted value. Re-sync once config lands.
onMounted(async () => {
  await configReady;
  selectedAgentId.value = ui.defaultChatAgent;
  selectedModel.value = getConfig<string>("chatLastUsedModel", visibleModelsFor("claude")[0].id);
  selectedEffort.value = getConfig<string>("chatClaudeEffort", "high");
  const lastPerm = getConfig<ChatPermissionModeConfig>("chatPermissionMode", { byChat: {}, dangerousByChat: {} }).last;
  if ((PERM_MODES as string[]).includes(lastPerm ?? "")) selectedPermMode.value = lastPerm as PermMode;
  launchMode.value = getConfig<LaunchMode>("welcomeLaunchMode", "chat") === "terminal" ? "terminal" : "chat";
});
const terminalProgram = computed(() => terminalProgramFor({ kind: selectedAgent.value.kind, command: binaryFor(selectedAgent.value) }));
const launchItems = computed<ComposerPillItem[]>(() => [
  { id: "chat", label: "Chat UI — rich conversation" },
  { id: "terminal", label: `Terminal — run ${terminalProgram.value} in a PTY` },
]);

// A project can pin its own agent/model (Project Settings → General); the
// app-wide default only applies where it hasn't.
// Keyed on id, not the `target` object itself: a background reload (e.g.
// `workspaces-changed` → store.load()) replaces every Workspace with a fresh
// object even when nothing the user picked actually changed, and watching
// the object would re-fire this and silently stomp the user's manual agent
// pick while they're still composing.
watch(() => target.value?.id, (id) => {
  if (id == null) return;
  const t = target.value;
  if (!t) return;
  const s = getProjectSettings(t.parent_id ?? t.id);
  selectedAgentId.value = s.agentId || ui.defaultChatAgent;
  if (s.modelId) selectedModel.value = s.modelId;
}, { immediate: true });


async function submit() {
  // `rawPrompt` still carries any `wrapPaste` markers — kept only for the chat
  // path below, whose AgentChat.sendMessage strips them itself and keeps the
  // marked-up copy to render its own paste chip. Everywhere else (worktree
  // branch naming, the terminal launch command) wants the plain stripped text.
  const rawPrompt = text.value.trim();
  const prompt = stripPasteMarkers(rawPrompt);
  let t = target.value;
  if (!prompt || !t) return;
  // The whole prompt is a PR URL or "#123": check it out into a worktree + chat
  // (a draft prompt waits there) instead of sending it to an agent.
  const prRef = parsePrRef(prompt, false);
  if (prRef) {
    text.value = "";
    return void openPrInWorktree(t, prRef.number, prRef.url);
  }
  if (worktreeMode.value === "new") {
    const existing = worktreeFromBranch.value;
    const branch = existing ?? worktreeBranch.value.trim();
    if (!branch) return;
    worktreeBusy.value = true;
    worktreeError.value = "";
    try {
      // Mirrors t3code: create the worktree under the throwaway hex name
      // immediately (nothing here needs the LLM to have already answered),
      // then rename it to a task-derived name in the background once it's
      // ready — renaming never blocks getting the agent started.
      // A local branch: CreateWorktree's `-b` fails on it and its fallback checks
      // it out as is. A remote-only one: `-b name origin/name` makes it locally.
      const base = existing ? (remoteOnly.has(existing) ? `origin/${existing}` : null) : currentBranch.value || null;
      t = await store.createWorktree(t.id, branch, base, worktreePath(t, branch));
    } catch (err) {
      worktreeError.value = err instanceof Error ? err.message : String(err);
      return;
    } finally {
      worktreeBusy.value = false;
    }
    const worktreeId = t.id;
    // Never rename a branch the user picked.
    if (!existing) void namedWorktreeBranch(t, prompt).then((named) => {
      if (named && named !== branch) return store.renameWorktreeBranch(worktreeId, branch, named);
    }).catch(() => {});
  }
  const images = [...pendingImages.value];
  const terminalPrompt = launchMode.value === "terminal" && selectedAgent.value.providerId !== "openai-compatible" && images.length > 0
    ? promptWithImagePaths(prompt, await persistTerminalImages(images))
    : prompt;
  // Snapshot the user's picks now — store.open(t) below can change `target`'s
  // identity (e.g. after createWorktree's reload) and re-fire the
  // project-settings watch above, which would otherwise stomp these before
  // the deferred open() runs.
  const agentId = selectedAgentId.value;
  const agent = selectedAgent.value;
  const model = selectedModel.value;
  const permMode = selectedPermMode.value;
  const wasOpen = store.opened.some((w) => w.id === t.id);
  store.open(t);
  const open = launchMode.value === "terminal" && agent.providerId !== "openai-compatible"
    ? () => termTabs.add(t.id, buildTerminalCommand(
        { kind: agent.kind, command: binaryFor(agent), model, permMode },
        terminalPrompt,
      ))
    : () => termTabs.openChat(t.id, undefined, agentId, rawPrompt, images, model);
  wasOpen ? open() : nextTick(open); // freshly-mounted Terminal needs a tick to attach its request watcher
  text.value = "";
  pendingImages.value = [];
  worktreeMode.value = "current";
  worktreeBranch.value = "";
  worktreeFromBranch.value = null;
  // Leaving the composer for the tabs is the navigation that ends this screen —
  // it also covers the dashboard case the old explicit setMode("terminal") did.
  // Not for a chat: its tab exists only after create_chat's round trip, and
  // leaving now showed the workspace's previous tab until then. Terminal's
  // openClaudeChat navigates to the new tab itself.
  if (launchMode.value === "terminal" && agent.providerId !== "openai-compatible") ui.closeWelcome();
}
</script>

<style scoped>
.welcome {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-secondary);
  padding: 24px;
  position: relative;
}

.welcome-crumb {
  display: flex;
  align-items: center;
  gap: 5px;
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 6px;
  border-radius: 5px;
  margin-bottom: 6px;
}
.welcome-crumb:hover { color: var(--text-secondary); background: var(--bg-hover); }

.welcome-caught-up {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 18px;
  color: var(--text-secondary);
  font-size: 13px;
}
.welcome-caught-up svg { color: var(--green); }
.welcome-title {
  font-size: 20px;
  font-weight: 500;
  color: var(--text-primary);
  text-align: center;
  max-width: 560px;
  margin-bottom: 6px;
}
.welcome-title {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
}
.welcome-ws {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: none;
  border: none;
  padding: 2px 6px;
  border-radius: 7px;
  font: inherit;
  color: var(--accent);
  cursor: pointer;
}
.welcome-ws:hover { background: var(--bg-hover); }
.welcome-ws-icon { height: 17px; width: 17px; border-radius: 4px; object-fit: cover; }

.welcome-compose {
  position: relative;
  width: 100%;
  max-width: 560px;
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  z-index: 1;
}

.welcome-input {
  background: none;
  border: none;
  outline: none;
  resize: none;
  color: var(--text-primary);
  font-size: 13px;
  font-family: var(--font-ui);
  line-height: 1.5;
}

.welcome-open-btn {
  background: var(--accent);
  border: none;
  border-radius: 6px;
  color: #fff;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  padding: 7px 14px;
}
.welcome-open-btn:hover { background: var(--accent-dim); }
</style>
