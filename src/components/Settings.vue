<template>
  <div class="settings-root fixed inset-0 z-[1000] flex overflow-hidden bg-base [backdrop-filter:var(--blur-overlay,none)] [-webkit-backdrop-filter:var(--blur-overlay,none)]" :class="{ 'settings-phone': compact, 'phone-detail': compact && phoneDetail }" @touchstart.passive="onEdgeStart" @touchend="onEdgeEnd">
    <AnimatedBackdrop
      v-if="ui.activeTheme.animated && !ui.bgImageUrl"
      :key="ui.theme"
      v-bind="ui.activeTheme.animated"
      :floor="ui.activeTheme.vars['bg-base']"
      contained
    />
      <!-- Nav: the sidebar column's darker surface. Top padding clears the
           macOS traffic lights. -->
      <nav class="flex w-[232px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-[var(--sidebar-bg)] px-2.5 pb-3 pt-[52px]">
        <div class="mb-2 flex items-center gap-2 px-2.5 text-[13px] font-semibold text-foreground">
          <PhGearSix :size="15" class="text-muted-foreground" />
          Settings
        </div>
        <template v-for="item in navItems" :key="item.id">
          <div v-if="item.divider" class="mx-2.5 my-2 h-px bg-border" />
          <button
            v-else
            class="flex h-8 shrink-0 items-center gap-2.5 rounded-lg border px-2.5 text-left text-[13px] transition-colors duration-75"
            :class="active === item.id ? 'border-border bg-selected text-foreground [&_.nav-icon]:text-foreground' : 'border-transparent text-secondary-foreground hover:bg-hover hover:text-foreground'"
            @click="active = item.id!; phoneDetail = true"
          >
            <component :is="item.icon" :size="15" class="nav-icon shrink-0 text-muted-foreground" />
            <span class="truncate">{{ item.label }}</span>
          </button>
        </template>
      </nav>

      <!-- Own native window (desktop): the titlebar strip drags it and the
           window's own close button replaces ours. The overlay (paired
           browser, phone PWA) keeps the ✕. -->
      <div v-if="windowed" class="absolute inset-x-0 top-0 z-[5] h-10" style="--wails-draggable: drag" />
            <button v-else class="settings-close absolute right-4 top-3 z-10 flex rounded-lg p-1.5 text-muted-foreground hover:bg-hover hover:text-foreground" title="Close (Esc)" aria-label="Close settings" @click="$emit('close')">
        <PhX :size="15" />
      </button>

      <!-- Content -->
      <div class="settings-content flex-1 overflow-y-auto bg-base px-12 pb-10 pt-12">
        <button v-if="compact" class="phone-settings-back" @click="phoneDetail = false"><PhCaretLeft :size="20" /> Settings</button>
        <!-- Providers -->
        <section v-if="active === 'providers'" class="s-wide flex flex-col gap-3.5">
          <ProvidersPanel :focus-id="focusId" />

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Sub-agent delegation</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Max concurrent sub-agents</span>
                <span class="text-[11px] text-muted-foreground">Soft per-workspace cap the <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">/burrow</code> skill respects when it spawns agents (1–20)</span>
              </div>
              <div class="flex items-center gap-1.5">
                <input
                  class="h-8 w-16 cursor-text rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 text-center text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent"
                  type="number"
                  min="1"
                  max="20"
                  :value="ui.maxAgents"
                  @input="ui.maxAgents = clampRange(val($event), 1, 20, 3)"
                />
                <span class="text-xs text-muted-foreground/70">agents</span>
              </div>
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">MCP recursion depth</span>
                <span class="text-[11px] text-muted-foreground">How deep MCP-spawned sub-agents may spawn further sub-agents before the depth cap refuses (1–10)</span>
              </div>
              <div class="flex items-center gap-1.5">
                <input
                  class="h-8 w-16 cursor-text rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 text-center text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent"
                  type="number"
                  min="1"
                  max="10"
                  :value="ui.mcpMaxDepth"
                  @input="ui.mcpMaxDepth = clampRange(val($event), 1, 10, 3)"
                />
                <span class="text-xs text-muted-foreground/70">levels</span>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Chat</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Default agent</span>
                <span class="text-[11px] text-muted-foreground">Agent used when opening a new chat.</span>
              </div>
              <Select v-model="ui.defaultChatAgent" class="min-w-[200px]" :options="chatAgentOptions" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Spawn sub-agents as</span>
                <span class="text-[11px] text-muted-foreground">How <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">burrow spawn</code> sub-agents open. Chat prefills the task in a new chat's input; Terminal keeps <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">burrow wait</code> result capture.</span>
              </div>
              <Segmented v-model="ui.spawnMode" :options="SPAWN_MODE_OPTIONS" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Auto-sleep idle chats</span>
                <span class="text-[11px] text-muted-foreground">Stop a finished chat's agent process after this long without activity to free memory. Sending a message wakes it with its full context. Never sleeps a running turn, a pending question or a chat on screen.</span>
              </div>
              <Select v-model="chatAutoSleep" class="min-w-[200px]" :options="AUTO_SLEEP_OPTIONS" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Chat recaps</span>
                <span class="text-[11px] text-muted-foreground">Show a one-line summary of where each chat stands under its title. Generated in the background after a turn finishes, using the text generation model below.</span>
              </div>
              <Switch :checked="ui.chatRecaps" @update:checked="(v: boolean) => ui.chatRecaps = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Start new worktrees from origin</span>
                <span class="text-[11px] text-muted-foreground">Fetch the base branch from origin first and branch from the remote copy, so a new worktree starts from the latest commit. Falls back to the local branch when the fetch fails.</span>
              </div>
              <Switch :checked="ui.worktreeFromOrigin" @update:checked="(v: boolean) => ui.worktreeFromOrigin = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Remove merged worktrees</span>
                <span class="text-[11px] text-muted-foreground">Every hour, remove a worktree whose branch landed in the default branch (or whose pull request was merged), together with its local branch.</span>
              </div>
              <Switch :checked="ui.worktreeCleanupMerged" @update:checked="(v: boolean) => ui.worktreeCleanupMerged = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Remove inactive worktrees</span>
                <span class="text-[11px] text-muted-foreground">Every hour, remove a worktree with no chats and no tabs once nothing happened in it for this long. The branch is kept.</span>
              </div>
              <Select v-model="worktreeInactive" class="min-w-[200px]" :options="WORKTREE_INACTIVE_OPTIONS" />
            </div>
            <div class="flex items-start gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Worktree cleanup</span>
                <span class="text-[11px] text-muted-foreground">Never removes a worktree with modified or untracked files, a running chat, an open terminal, a pinned chat, the active one, or one created in the last hour. Preview lists what both rules would remove, even while they are off.</span>
                <span v-if="cleanupError" class="text-[11px] text-destructive">{{ cleanupError }}</span>
                <template v-else-if="cleanupPreview">
                  <span v-if="!cleanupPreview.length" class="text-[11px] text-secondary-foreground">Nothing to clean up.</span>
                  <ul v-else class="mt-1 flex flex-col gap-0.5">
                    <li v-for="w in cleanupPreview" :key="w.id" class="text-[11px] text-secondary-foreground"><span class="text-foreground">{{ w.name }}</span> · {{ w.reason }}</li>
                  </ul>
                </template>
              </div>
              <div class="flex shrink-0 gap-2">
                <Button variant="outline" size="sm" type="button" :disabled="cleanupBusy" @click="onCleanupPreview">Preview</Button>
                <Button v-if="cleanupPreview?.length" variant="outline" size="sm" type="button" class="text-destructive hover:bg-destructive/10 hover:text-destructive" :disabled="cleanupBusy" @click="onCleanupNow">Remove {{ cleanupPreview.length }}</Button>
              </div>
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Deliver sub-agent results to the parent automatically</span>
                <span class="text-[11px] text-muted-foreground">When a sub-agent finishes or gets blocked on a question, send that into the thread that spawned it once its turn has ended, so it carries on without polling.</span>
              </div>
              <Switch :checked="ui.subagentAutoDeliver" @update:checked="(v: boolean) => ui.subagentAutoDeliver = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Inbox in the sidebar</span>
                <span class="text-[11px] text-muted-foreground">Threads that need you or have an unread reply, from every project, in one Inbox at the top. Off: each project lists its own "Needs you" first.</span>
              </div>
              <Switch :checked="ui.sidebarInbox" @update:checked="(v: boolean) => ui.sidebarInbox = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Keep an activity log</span>
                <span class="text-[11px] text-muted-foreground">Notes what you click, open and send (never what you type) in the app data's activity folder, a file a day, kept 30 days and never sent anywhere. Agents read it with <code>burrow activity</code>.</span>
              </div>
              <Switch :checked="ui.activityLog" @update:checked="(v: boolean) => ui.activityLog = v" />
            </div>
            <div v-if="canOpenWindows()" class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Float popped-out windows</span>
                <span class="text-[11px] text-muted-foreground">Terminals and chats opened with "Open in window" get no zoom button, so a tiling window manager floats them instead of tiling them.</span>
              </div>
              <Switch :checked="ui.floatPopouts" @update:checked="(v: boolean) => ui.floatPopouts = v" />
            </div>
            <div v-if="canOpenWindows()" class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Hold ⌘Q to quit</span>
                <span class="text-[11px] text-muted-foreground">A single ⌘Q tap does nothing but show a hint; quitting stops every running chat. The tray's Quit still quits at once.</span>
              </div>
              <Switch :checked="ui.holdToQuit" @update:checked="(v: boolean) => ui.holdToQuit = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Text generation model</span>
                <span class="text-[11px] text-muted-foreground">Default model for generated text — chat titles, commit messages, pull request content and branch names. Kept cheap by default.</span>
              </div>
              <Select v-model="textGenModel" class="min-w-[200px]" :options="textGenModelOptions" />
              <Select v-if="textGenEffortOptions.length > 1" v-model="textGenEffort" class="min-w-[130px]" :options="textGenEffortOptions" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Generated text style</span>
                <span class="text-[11px] text-muted-foreground">{{ textGenPolicyDescription }}</span>
              </div>
              <Select v-model="ui.textGenerationPolicy" class="min-w-[200px]" :options="textGenPolicyOptions" />
            </div>
            <div class="flex flex-col gap-2 s-row">
              <div class="flex flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">House rule</span>
                <span class="text-[11px] text-muted-foreground">A short rule folded into every generated commit message and pull request. Left empty, nothing is added.</span>
              </div>
              <textarea
                v-model="ui.textGenerationRules"
                rows="3"
                placeholder="e.g. Czech subjects, prefix with the ticket id, never mention file names"
                class="w-full resize-y rounded-[var(--radius-input)] border border-border bg-background px-2.5 py-2 text-[12px] text-foreground outline-none placeholder:text-muted-foreground focus:border-accent"
              />
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Floating windows</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Snap corner</span>
                <span class="text-[11px] text-muted-foreground">Which screen corner popped-out terminal bubbles snap to and stack at</span>
              </div>
              <Select v-model="ui.floatCorner" class="min-w-[200px]" :options="FLOAT_CORNER_OPTIONS" />
            </div>
          </div>
        </section>

        <!-- Remote access -->
        <section v-else-if="active === 'remote'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5"><div class="flex items-baseline gap-2.5"><h2 class="text-[15px] font-semibold text-foreground">Remote access</h2><span class="text-xs text-muted-foreground">Reach Burrow securely from another device</span></div></div>
          <div class="h-px bg-border" />
          <div class="flex max-w-[880px] flex-col gap-2.5">
            <span class="s-label">Burrow Remote</span>
            <div class="flex items-center gap-4 s-row"><div class="flex flex-1 min-w-0 flex-col gap-0.5"><span class="text-[13px] font-medium text-foreground">Enable HTTP/WebSocket server</span><span class="text-[11px] text-muted-foreground">Starts a loopback-only, token-protected connection for Burrow Remote. Restart Burrow once after changing this option.</span></div><Switch :checked="httpEnabled" @update:checked="onToggleHttp" /></div>
            <div v-if="httpError" class="rounded-[var(--radius-card)] border border-destructive/40 bg-destructive/10 px-4 py-3 text-[11px] text-destructive">{{ httpError }}</div>
            <div v-if="httpStatus?.enabled" class="flex items-start gap-4 s-row"><div class="flex flex-1 min-w-0 flex-col gap-0.5"><span class="text-[13px] font-medium text-foreground">Phone pairing code</span><span v-if="pairStatus?.locked" class="text-[11px] text-destructive">Too many wrong codes — pairing is locked. Generate a new code to unlock it.</span><span v-else-if="!pairStatus?.code" class="text-[11px] text-muted-foreground">The code has expired. Generate a new one when you are ready to pair.</span><span v-else class="text-[11px] text-muted-foreground">{{ pairingQr ? "Scan the QR code with your phone's camera, or type this into Burrow Remote." : "Type this into Burrow Remote on your phone." }} Single use, and it expires in 3 minutes — the device gets its own token, so this code is never a lasting credential.</span><template v-if="pairStatus?.code && !pairStatus.locked">
                <div class="mt-3 flex gap-2">
                  <span v-for="(digit, i) in pairStatus.code.split('')" :key="i" class="flex h-12 w-10 items-center justify-center rounded-[10px] border border-border bg-base font-mono text-[22px] font-medium text-foreground">{{ digit }}</span>
                </div>
                <div class="mt-3 h-[3px] w-[290px] overflow-hidden rounded-full bg-hover"><div class="h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear" :style="{ width: `${pairRemaining * 100}%` }" /></div>
                <span class="mt-1 text-[11px] text-muted-foreground">Expires in {{ pairRemainingLabel }}</span>
                <img v-if="pairingQr" :src="pairingQr" alt="Pairing QR code" class="mt-3 size-[156px] rounded-[10px] bg-white p-2 [image-rendering:pixelated]" />
                <span v-else-if="tailscaleStatus?.logged_in" class="mt-2 text-[11px] text-muted-foreground">Turn on the Tailscale tunnel below to get a QR code your phone can scan.</span>
              </template></div><Button variant="outline" size="sm" type="button" @click="onRegeneratePairCode">New code</Button></div>
            <div v-if="httpStatus?.enabled" class="flex flex-col gap-2 s-row">
              <div class="flex items-center gap-4"><div class="flex flex-1 min-w-0 flex-col gap-0.5"><span class="text-[13px] font-medium text-foreground">Paired devices</span><span class="text-[11px] text-muted-foreground">Each device has its own token, so revoking one leaves the others paired. A paired device can drive your terminals — treat it as trusted with this machine.</span></div></div>
              <span v-if="remoteDevices === null" class="text-[11px] text-muted-foreground">Loading…</span>
              <span v-else-if="remoteDevices.length === 0" class="text-[11px] text-muted-foreground">No devices paired yet.</span>
              <div v-if="remoteDevices?.length" class="mt-1 overflow-hidden rounded-[10px] border border-border">
                <div v-for="d in remoteDevices" :key="d.id" class="flex items-center gap-3 border-border px-3 py-2.5 [&+&]:border-t">
                  <PhDeviceMobile :size="16" class="shrink-0 text-muted-foreground" />
                  <div class="flex flex-1 min-w-0 flex-col"><span class="truncate text-[13px] text-foreground">{{ d.name }}</span><span class="text-[11px] text-muted-foreground">{{ d.kind }} · last seen {{ relativeSeen(d.last_seen) }}</span></div>
                  <PhBell v-if="d.push" :size="15" class="shrink-0 text-muted-foreground" title="Push notifications on" />
                  <Button variant="ghost" size="sm" type="button" class="text-destructive hover:bg-destructive/10 hover:text-destructive" @click="onRevokeDevice(d.id)">Revoke</Button>
                </div>
              </div>
            </div>
            <div v-else class="flex items-center gap-4 rounded-[var(--radius-card)] border border-dashed border-border bg-panel px-4 py-3"><div class="flex flex-1 min-w-0 flex-col gap-0.5"><span class="text-[13px] font-medium text-foreground">Not enabled</span><span class="text-[11px] text-muted-foreground">Turn on the server above, then restart Burrow to generate a token and start listening.</span></div></div>
            <span class="mt-3 s-label">Private tunnel</span>
            <div class="flex items-center gap-4 s-row"><div class="flex flex-1 min-w-0 flex-col gap-0.5"><span class="text-[13px] font-medium text-foreground">Tailscale tunnel</span><span class="text-[11px] text-muted-foreground"><template v-if="!tailscaleStatus?.installed">Install Tailscale to securely reach this Mac from your tailnet.</template><template v-else-if="!tailscaleStatus.logged_in">Log in to Tailscale to enable this tunnel.</template><template v-else-if="!httpEnabled">Enable the HTTP/WebSocket server first.</template><template v-else-if="tailscaleStatus.serving">Your private HTTPS address is ready below.</template><template v-else-if="tailscaleStatus.https_enabled === false"><span class="text-destructive">HTTPS certificates are off for this tailnet.</span> Turn them on in the Tailscale admin console (DNS → HTTPS Certificates), then come back.</template><template v-else><span v-if="tailscaleError" class="text-destructive">{{ tailscaleError }} </span>Publishes Burrow at <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">/burrow</code> through your tailnet, never to the public internet. Existing services at <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">/</code> stay untouched.</template></span></div><Switch :checked="tailscaleStatus?.serving ?? false" :disabled="!httpEnabled || !tailscaleStatus?.installed || !tailscaleStatus?.logged_in || (!tailscaleStatus.serving && tailscaleStatus.https_enabled === false)" :title="!httpEnabled ? 'Enable the HTTP/WebSocket server first' : (!tailscaleStatus?.installed ? 'Tailscale not installed' : (!tailscaleStatus?.logged_in ? 'Not logged in to Tailscale' : ''))" @update:checked="onToggleTailscale" /></div>
            <div v-if="pairingBaseUrl" class="flex items-start gap-4 s-row"><div class="flex flex-1 min-w-0 flex-col gap-0.5"><span class="text-[13px] font-medium text-foreground">Open Burrow Remote</span><code class="block max-w-[620px] overflow-wrap-anywhere text-[11px] text-secondary-foreground">{{ pairingBaseUrl }}</code><span class="text-[11px] text-muted-foreground">Open this address on your phone, then type the pairing code above.</span></div><Button variant="outline" size="sm" type="button" @click="copyToClipboard(pairingBaseUrl, 'url')">{{ copiedLabel === 'url' ? 'Copied' : 'Copy URL' }}</Button></div>

            <span class="mt-3 s-label">Connect to another Burrow</span>
            <p class="m-0 text-[11px] leading-relaxed text-muted-foreground">This window is a client, not just a host — pair it to a Burrow running elsewhere (a VPS, another machine) and drive that one instead. Get its address and a pairing code from <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">burrow pair-status</code> on that machine, or its own Settings above.</p>
            <div v-if="remoteEnvs.length" class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Drive the selected machine</span>
                <span class="text-[11px] text-muted-foreground">{{ desktopUsesRemoteNow && remoteActiveId ? "This window is driving that machine right now." : "This window is driving this Mac." }}</span>
              </div>
              <Switch :checked="desktopUsesRemoteNow" :disabled="!remoteActiveId && !desktopUsesRemoteNow" @update:checked="onToggleDesktopRemote" />
            </div>
            <div v-if="remoteEnvs.length" class="overflow-hidden rounded-[10px] border border-border">
              <div v-for="e in remoteEnvs" :key="e.environment_id" class="flex items-center gap-3 border-border px-3 py-2.5 [&+&]:border-t">
                <span class="h-2 w-2 shrink-0 rounded-full" :class="e.environment_id === remoteActiveId ? 'bg-success' : 'bg-border'" />
                <div class="flex flex-1 min-w-0 flex-col"><span class="truncate text-[13px] text-foreground">{{ e.name }}</span><span class="truncate text-[11px] text-muted-foreground">{{ e.baseUrl }}<template v-if="e.lastConnectedAt"> · last connected {{ relativeSeen(e.lastConnectedAt) }}</template></span></div>
                <Button v-if="e.environment_id !== remoteActiveId" variant="outline" size="sm" type="button" @click="onUseRemoteEnv(e.environment_id)">Select</Button>
                <Button variant="ghost" size="sm" type="button" @click="onRenameRemoteEnv(e.environment_id, e.name)">Rename</Button>
                <Button variant="ghost" size="sm" type="button" class="text-destructive hover:bg-destructive/10 hover:text-destructive" @click="onForgetRemoteEnv(e.environment_id)">Forget</Button>
              </div>
            </div>
            <div class="flex flex-col gap-2 s-row">
              <div class="flex items-center gap-2">
                <input v-model="remoteConnectUrl" type="text" placeholder="https://host.tailnet.ts.net/burrow" class="min-w-0 flex-1 rounded-[var(--radius-chip)] border border-border bg-base px-2.5 py-1.5 text-[12px] text-foreground outline-none placeholder:text-muted-foreground/50" />
                <input v-model="remoteConnectCode" type="text" inputmode="numeric" maxlength="6" placeholder="123456" class="w-[100px] rounded-[var(--radius-chip)] border border-border bg-base px-2.5 py-1.5 text-center font-mono text-[13px] tracking-[0.15em] text-foreground outline-none placeholder:text-muted-foreground/50" />
                <Button variant="outline" size="sm" type="button" :disabled="remoteConnecting || !remoteConnectUrl.trim() || remoteConnectCode.trim().length !== 6" @click="onConnectRemote">{{ remoteConnecting ? "Connecting…" : (remoteEnvs.length ? "Add machine" : "Connect") }}</Button>
              </div>
              <span v-if="remoteConnectError" class="text-[11px] text-destructive">{{ remoteConnectError }}</span>
            </div>
          </div>
        </section>

        <!-- Scripts -->
        <section v-else-if="active === 'scripts'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Scripts</h2>
              <span class="text-xs text-muted-foreground">Named, multi-step commands run sequentially in a new terminal tab</span>
            </div>
          </div>
          <div class="h-px bg-border" />

          <p class="m-0 text-xs leading-relaxed text-muted-foreground">
            A script is an ordered list of steps. They run one after another —
            with <strong>&amp;&amp;</strong> so each step starts only if the previous
            <em>succeeded</em>, or with <strong>;</strong> (Continue on error) so every
            step runs regardless. Launch from the toolbar's <strong>Scripts</strong> menu
            or by name in <strong>⌘P</strong>.
          </p>

          <!-- Active repo scripts -->
          <div class="flex flex-col gap-2.5">
            <div class="mb-1.5 flex items-center gap-2.5">
              <span class="s-label">
                {{ activeWsId != null ? `This repo — ${activeWsName}` : "This repo" }}
              </span>
              <Button variant="outline" size="sm" class="ml-auto" :disabled="activeWsPath == null" @click="activeWsPath != null && scriptsStore.addScript(activeWsPath)">
                <PhPlus :size="11" /> Add Script
              </Button>
            </div>
            <p v-if="activeWsPath == null" class="m-0 text-[11.5px] leading-relaxed text-muted-foreground">Open a workspace to add repo-specific scripts.</p>

            <div
              v-for="s in (activeWsPath != null ? scriptsStore.scriptsFor(activeWsPath) : [])"
              :key="s.id"
              class="mb-2.5 rounded-[var(--radius-card)] border border-border bg-base/50 p-2.5"
            >
              <div class="flex items-center gap-2">
                <label class="group relative flex shrink-0 cursor-pointer items-center" title="Pick color">
                  <span class="h-[7px] w-[7px] shrink-0 rounded-full transition-transform duration-100 group-hover:scale-[1.3]" :style="{ background: s.color || '#34d399' }" />
                  <input type="color" class="absolute inset-0 h-full w-full cursor-pointer border-0 p-0 opacity-0" :value="s.color || '#34d399'" @input="s.color = val($event)" />
                </label>
                <input class="min-w-0 w-[200px] flex-none border-0 bg-transparent text-[13px] font-medium text-foreground outline-none placeholder:text-muted-foreground/50" :value="s.name" placeholder="Script name" @input="s.name = val($event)" />
                <label class="flex cursor-pointer items-center gap-1.5" title="Continue on error — chain steps with ; instead of &&">
                  <Switch :checked="s.continueOnError" @update:checked="(v: boolean) => s.continueOnError = v" />
                  <span class="whitespace-nowrap text-[11px] text-secondary-foreground">Continue on error</span>
                </label>
                <span class="flex-1" />
                <button class="flex rounded-[var(--radius-nav)] p-1.5 text-muted-foreground/40 hover:bg-destructive/12 hover:text-destructive" title="Remove script" @click="activeWsPath != null && scriptsStore.removeScript(activeWsPath, s.id)">
                  <PhTrash :size="13" />
                </button>
              </div>
              <div class="mt-2.5 flex flex-col gap-[5px]">
                <div v-for="(_, i) in s.steps" :key="i" class="flex items-center gap-1.5">
                  <span class="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[var(--radius-nav)] bg-accent/12 text-[10px] text-muted-foreground">{{ i + 1 }}</span>
                  <input class="min-w-0 w-full flex-1 border-0 bg-transparent font-mono text-[13px] text-foreground outline-none placeholder:text-muted-foreground/50" :value="s.steps[i]" placeholder="npm install" @input="setStep(s, i, val($event))" />
                  <button class="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-nav)] border border-border bg-transparent text-muted-foreground transition-colors hover:bg-accent/12 hover:text-foreground disabled:opacity-30" title="Move up" :disabled="i === 0" @click="moveStep(s, i, i - 1)"><PhArrowUp :size="12" /></button>
                  <button class="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-nav)] border border-border bg-transparent text-muted-foreground transition-colors hover:bg-accent/12 hover:text-foreground disabled:opacity-30" title="Move down" :disabled="i === s.steps.length - 1" @click="moveStep(s, i, i + 1)"><PhArrowDown :size="12" /></button>
                  <button class="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-nav)] border border-border bg-transparent text-muted-foreground transition-colors hover:bg-destructive/16 hover:text-destructive disabled:opacity-30" title="Remove step" @click="removeStep(s, i)"><PhX :size="12" /></button>
                </div>
                <Button variant="outline" size="sm" class="mt-1 self-start" @click="addStep(s)"><PhPlus :size="11" /> Add step</Button>
              </div>
              <div class="mt-2.5 flex items-baseline gap-1.5 overflow-hidden text-[11px] text-muted-foreground"><span class="shrink-0">Runs:</span> <code class="truncate font-mono text-secondary-foreground">{{ scriptPreview(s) }}</code></div>
            </div>
          </div>

        </section>

        <!-- Permissions -->
        <section v-else-if="active === 'permissions'" class="flex flex-col gap-3.5">
          <div class="flex items-baseline gap-2.5">
            <h2 class="text-[15px] font-semibold text-foreground">Permissions</h2>
            <span class="text-xs text-muted-foreground">What macOS lets Burrow do</span>
          </div>
          <div class="h-px bg-border" />
          <span class="text-[11px] text-muted-foreground">Checked against the process macOS asks about: the background core for chats, burrow-daemon for terminals. Grants made in System Settings show up here within a few seconds.</span>
          <PermissionsPanel />
        </section>

        <!-- Experiments -->
        <section v-else-if="active === 'experiments'" class="flex flex-col gap-3.5">
          <div class="flex items-baseline gap-2.5">
            <h2 class="text-[15px] font-semibold text-foreground">Experiments</h2>
            <span class="text-xs text-muted-foreground">Work in progress, off by default — may change or go away</span>
          </div>
          <div class="h-px bg-border" />
          <div class="flex flex-col gap-2.5">
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Card reviewer</span>
                  <span class="text-[11px] text-muted-foreground">In a Claude chat on "accept edits", a model with no tools looks at a permission card first and allows it when it plainly fits the task. Anything doubtful still comes to you, with its reason. Questions, plans and spawning, scheduling or messaging other threads always come to you.</span>
                </div>
                <Select v-if="ui.cardReviewer" v-model="cardReviewerModel" class="min-w-[150px]" :options="CARD_REVIEWER_MODELS" />
                <Switch :checked="ui.cardReviewer" @update:checked="(v: boolean) => ui.cardReviewer = v" />
              </div>
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Hibernate threads waiting on sub-agents</span>
                  <span class="text-[11px] text-muted-foreground">A finished thread whose only open work is its own sub-agents leaves the Inbox ("Waiting on N" under Working) and wakes when the last one finishes, with all their results in one turn. A failed or blocked sub-agent wakes it at once; a day at most.</span>
                </div>
                <Switch :checked="ui.hibernation" @update:checked="(v: boolean) => ui.hibernation = v" />
              </div>
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Selection bar in replies</span>
                  <span class="text-[11px] text-muted-foreground">Select words in a reply to Copy them with their links, Quote them into the composer, or Explain them in a side chat.</span>
                </div>
                <Switch :checked="ui.selectionBar" @update:checked="(v: boolean) => ui.selectionBar = v" />
              </div>
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Draft blocks</span>
                  <span class="text-[11px] text-muted-foreground">A message the agent drafts in a ```draft block (Slack, email, Jira, Teams, GitHub) is shown the way it will go out, with Copy.</span>
                </div>
                <Switch :checked="ui.draftBlocks" @update:checked="(v: boolean) => ui.draftBlocks = v" />
              </div>
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Show shortcuts while ⌘ is held</span>
                  <span class="text-[11px] text-muted-foreground">Hold ⌘ to see each button's keyboard shortcut beside it.</span>
                </div>
                <Switch :checked="ui.keyHints" @update:checked="(v: boolean) => ui.keyHints = v" />
              </div>
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Archive animation</span>
                  <span class="text-[11px] text-muted-foreground">Archiving or snoozing the open thread flies it into its Sidebar heading.</span>
                </div>
                <Switch :checked="ui.archiveFlight" @update:checked="(v: boolean) => ui.archiveFlight = v" />
              </div>
          </div>
        </section>

        <!-- General -->
        <section v-else-if="active === 'general'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">General</h2>
              <span class="text-xs text-muted-foreground">Interface &amp; layout</span>
            </div>
          </div>
          <div class="h-px bg-border" />

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Chat usage</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Estimated cost</span>
                <span class="text-[11px] text-muted-foreground">Recorded chat usage only; terminal transcript scanning is not included.</span>
              </div>
              <span class="font-mono text-[13px] text-secondary-foreground">{{ chatUsageLoading ? "…" : formatUsageCost(chatUsageCost) }}</span>
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Interface</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">UI scale</span>
                <span class="text-[11px] text-muted-foreground">Zoom the entire interface</span>
              </div>
              <Select v-model="uiScaleModel" class="min-w-[200px]" :options="UI_SCALE_OPTIONS" />
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Layout</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Swap panel sides</span>
                <span class="text-[11px] text-muted-foreground">Move primary panel to the right</span>
              </div>
              <Switch :checked="ui.swapPanels" @update:checked="(v: boolean) => ui.swapPanels = v" />
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Developer</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Terminal debug overlay</span>
                <span class="text-[11px] text-muted-foreground">Show per-terminal diagnostics (size, bytes, buffer)</span>
              </div>
              <Switch :checked="ui.debugOverlay" @update:checked="(v: boolean) => ui.debugOverlay = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Show internal IDs</span>
                <span class="text-[11px] text-muted-foreground">Show chat and tab ids in the sidebar hover card, for bug reports</span>
              </div>
              <Switch :checked="ui.debugIds" @update:checked="(v: boolean) => ui.debugIds = v" />
            </div>
          </div>
        </section>

        <!-- Notifications -->
        <section v-else-if="active === 'subagent-profiles'" class="flex flex-col gap-3.5"><SubagentProfilesPanel /></section>

        <section v-else-if="active === 'scheduled'" class="flex flex-col gap-3.5"><ScheduledTasksPanel /></section>

        <section v-else-if="active === 'notifications'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Notifications</h2>
              <span class="text-xs text-muted-foreground">Sounds for agent activity</span>
            </div>
          </div>
          <div class="h-px bg-border" />

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Toasts</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Position</span>
                <span class="text-[11px] text-muted-foreground">Where on-screen toast notifications appear</span>
              </div>
              <Select v-model="ui.toastPosition" class="min-w-[200px]" :options="toastPositionOptions" />
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">General</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Enable sounds</span>
                <span class="text-[11px] text-muted-foreground">Master switch for all notification sounds</span>
              </div>
              <Switch :checked="ui.soundEnabled" @update:checked="(v: boolean) => ui.soundEnabled = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Volume</span>
                <span class="text-[11px] text-muted-foreground">Playback volume ({{ ui.soundVolume }}%)</span>
              </div>
              <input
                class="w-40 cursor-pointer accent-accent"
                type="range"
                min="0"
                max="100"
                :value="ui.soundVolume"
                @input="ui.soundVolume = clampRange(val($event), 0, 100, 70)"
              />
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Agent finished</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Play when an agent finishes while you're away</span>
                <span class="text-[11px] text-muted-foreground">Fires on the "review" state (another tab/window)</span>
              </div>
              <Switch :checked="ui.soundDoneEnabled" @update:checked="(v: boolean) => ui.soundDoneEnabled = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Sound</span>
                <span class="text-[11px] text-muted-foreground">Choose a built-in sound or a custom file</span>
              </div>
              <div class="flex items-center gap-1.5">
                <Select v-model="ui.soundDoneId" class="min-w-[200px]" :options="soundDoneOptions" />
                <button class="flex items-center justify-center rounded-[var(--radius-nav)] border border-border bg-transparent p-1.5 text-muted-foreground hover:border-muted-foreground hover:text-secondary-foreground" title="Test" @click="playSound('done', true)"><PhPlay :size="13" /></button>
              </div>
            </div>
            <div v-if="ui.soundDoneId === 'custom'" class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Custom file</span>
                <span class="text-[11px] text-muted-foreground">{{ ui.soundDoneCustomPath ? soundFileName(ui.soundDoneCustomPath) : "No file selected" }}</span>
              </div>
              <Button variant="outline" size="sm" @click="pickSound('done')"><PhFolderOpen :size="12" /> Choose…</Button>
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Needs input</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Play when an agent is waiting for your input</span>
                <span class="text-[11px] text-muted-foreground">Fires on the "waiting" state</span>
              </div>
              <Switch :checked="ui.soundWaitingEnabled" @update:checked="(v: boolean) => ui.soundWaitingEnabled = v" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Sound</span>
                <span class="text-[11px] text-muted-foreground">Choose a built-in sound or a custom file</span>
              </div>
              <div class="flex items-center gap-1.5">
                <Select v-model="ui.soundWaitingId" class="min-w-[200px]" :options="soundWaitingOptions" />
                <button class="flex items-center justify-center rounded-[var(--radius-nav)] border border-border bg-transparent p-1.5 text-muted-foreground hover:border-muted-foreground hover:text-secondary-foreground" title="Test" @click="playSound('waiting', true)"><PhPlay :size="13" /></button>
              </div>
            </div>
            <div v-if="ui.soundWaitingId === 'custom'" class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Custom file</span>
                <span class="text-[11px] text-muted-foreground">{{ ui.soundWaitingCustomPath ? soundFileName(ui.soundWaitingCustomPath) : "No file selected" }}</span>
              </div>
              <Button variant="outline" size="sm" @click="pickSound('waiting')"><PhFolderOpen :size="12" /> Choose…</Button>
            </div>
          </div>
        </section>

        <!-- Integrations -->
        <section v-else-if="active === 'integrations'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Integrations</h2>
              <span class="text-xs text-muted-foreground">Send agent status to external services</span>
            </div>
          </div>
          <div class="h-px bg-border" />

          <div class="flex flex-col gap-2.5">
            <span class="s-label">ntfy.sh — push notifications</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Enable ntfy</span>
                <span class="text-[11px] text-muted-foreground">Push agent events to your phone/desktop via <a class="text-accent hover:underline" href="https://ntfy.sh" target="_blank" rel="noopener">ntfy.sh</a></span>
              </div>
              <Switch :checked="ui.ntfyEnabled" @update:checked="(v: boolean) => ui.ntfyEnabled = v" />
            </div>

            <template v-if="ui.ntfyEnabled">
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Server</span>
                  <span class="text-[11px] text-muted-foreground">Base URL of your ntfy server</span>
                </div>
                <input v-model="ui.ntfyServer" class="h-8 min-w-[200px] rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent" placeholder="https://ntfy.sh" spellcheck="false" />
              </div>
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Topic</span>
                  <span class="text-[11px] text-muted-foreground">Subscribe to this topic in the ntfy app to receive pushes</span>
                </div>
                <input v-model="ui.ntfyTopic" class="h-8 min-w-[200px] rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent" placeholder="my-burrow-agents" spellcheck="false" />
              </div>
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Access token</span>
                  <span class="text-[11px] text-muted-foreground">Optional — only for protected topics (Bearer token)</span>
                </div>
                <input v-model="ui.ntfyToken" type="password" class="h-8 min-w-[200px] rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent" placeholder="tk_…" spellcheck="false" autocomplete="off" />
              </div>
            </template>
          </div>

          <div v-if="ui.ntfyEnabled" class="flex flex-col gap-2.5">
            <span class="s-label">Notify on</span>
            <div v-for="ev in NTFY_EVENTS" :key="ev.id" class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">{{ ev.label }}</span>
              </div>
              <Switch :checked="ui.ntfyEvents.includes(ev.id)" @update:checked="(v: boolean) => toggleNtfyEvent(ev.id, v)" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Only when away</span>
                <span class="text-[11px] text-muted-foreground">Skip pushes while the Burrow window is focused</span>
              </div>
              <Switch :checked="ui.ntfyOnlyWhenAway" @update:checked="(v: boolean) => ui.ntfyOnlyWhenAway = v" />
            </div>
            <div class="mt-2 flex items-center gap-2.5">
              <span v-if="ntfyTestMsg" class="text-xs text-muted-foreground" :class="{ 'text-destructive': ntfyTestErr }">{{ ntfyTestMsg }}</span>
              <Button variant="outline" size="sm" :disabled="!ui.ntfyTopic || ntfyTesting" @click="sendNtfyTest">
                <PhPaperPlaneTilt :size="12" /> {{ ntfyTesting ? "Sending…" : "Send test" }}
              </Button>
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Git hosting — pull requests</span>
            <div
              v-for="f in FORGE_CLIS"
              :key="f.provider"
              class="flex items-center gap-4 s-row"
            >
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">{{ f.label }}</span>
                <span class="text-[11px] text-muted-foreground">
                  <template v-if="forgeState(f.provider) === 'authed'"><code>{{ f.bin }}</code> — ready</template>
                  <template v-else-if="forgeState(f.provider) === 'installed'"><code>{{ f.bin }}</code> installed, but not logged in</template>
                  <template v-else-if="forgeState(f.provider) === 'missing'"><code>{{ f.bin }}</code> not installed</template>
                  <template v-else>Status unknown for this repo</template>
                </span>
              </div>
              <span v-if="forgeError[f.provider]" class="max-w-[280px] truncate text-[11px] text-destructive" :title="forgeError[f.provider]">{{ forgeError[f.provider] }}</span>
              <button
                v-if="isMac && forgeState(f.provider) !== 'authed'"
                class="h-8 rounded-[var(--radius-chip)] border border-border px-3 text-xs text-foreground hover:border-accent disabled:opacity-50"
                :disabled="forgeInstalling === f.provider"
                @click="forgeState(f.provider) === 'installed' ? logInToForge(f.auth) : installForge(f.provider)"
              >
                {{ forgeState(f.provider) === 'installed' ? "Log in" : forgeInstalling === f.provider ? "Installing…" : "Install" }}
              </button>
              <a
                v-else-if="!isMac"
                class="h-8 rounded-[var(--radius-chip)] border border-border px-3 text-xs leading-8 text-foreground hover:border-accent"
                :href="f.docs" target="_blank" rel="noopener"
              >Docs</a>
            </div>
          </div>
        </section>

        <!-- Plugins -->
        <section v-else-if="active === 'plugins'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Plugins</h2>
              <span class="text-xs text-muted-foreground">Optional fun + experimental add-ons</span>
            </div>
          </div>
          <div class="h-px bg-border" />

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Working mascot</span>
            <span class="text-[11px] text-muted-foreground">Runs across a chat while its agent works.</span>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="m in MASCOTS"
                :key="m.id"
                type="button"
                class="flex flex-col items-center gap-1 rounded-lg border px-3 py-2 text-[11px] transition-colors"
                :class="ui.workingMascot === m.id ? 'border-primary bg-hover text-foreground' : 'border-border text-muted-foreground hover:bg-hover'"
                :aria-pressed="ui.workingMascot === m.id"
                @click="ui.workingMascot = m.id"
              >
                <WorkingMascot :id="m.id" />
                {{ m.name }}
              </button>
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">🐾 Terminal Pets</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Enable pets</span>
                <span class="text-[11px] text-muted-foreground">A mixed pixel zoo — cat, mole, slime, ghost, duck — roams the bottom of the window. One critter per active agent; it struts while the agent works, bounces when it needs input, hops when a turn finishes, and shakes red on error.</span>
              </div>
              <Switch :checked="ui.petsEnabled" @update:checked="(v: boolean) => ui.petsEnabled = v" />
            </div>

            <template v-if="ui.petsEnabled">
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Speech bubbles</span>
                  <span class="text-[11px] text-muted-foreground">Pets squeak tiny status quips — “working…”, “need input!”, “done!”</span>
                </div>
                <Switch :checked="ui.petsSpeech" @update:checked="(v: boolean) => ui.petsSpeech = v" />
              </div>
              <div class="flex items-center gap-4 s-row">
                <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                  <span class="text-[13px] font-medium text-foreground">Leveling &amp; crowns</span>
                  <span class="text-[11px] text-muted-foreground">Pets level up as their agent finishes turns and earn a ♛ crown once they hit veteran status.</span>
                </div>
                <Switch :checked="ui.petsLeveling" @update:checked="(v: boolean) => ui.petsLeveling = v" />
              </div>
              <div class="mt-2 flex items-center gap-2.5">
                <span class="text-xs text-muted-foreground">Tip: click a pet to give it a poke.</span>
              </div>
            </template>
          </div>
        </section>

        <!-- Keybindings -->
        <section v-else-if="active === 'keybindings'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Keyboard Shortcuts</h2>
              <span class="text-xs text-muted-foreground">Click a shortcut to rebind · ⌫ clears · stored in config.json</span>
            </div>
            <div class="flex-1" />
            <Button variant="outline" size="sm" @click="openConfigFile">Edit config.json</Button>
            <Button variant="outline" size="sm" @click="keys.resetAll()">Reset all</Button>
          </div>
          <div class="h-px bg-border" />

          <div v-for="group in keys.groups" :key="group.label" class="flex flex-col gap-2.5">
            <span class="s-label">{{ group.label }}</span>
            <div v-for="c in group.commands" :key="c.id" class="flex items-center justify-between gap-3 border-b border-border/40 py-1.5 last:border-b-0">
              <span class="text-xs text-muted-foreground">{{ c.label }}</span>
              <span class="flex shrink-0 items-center gap-2">
                <button
                  class="min-w-[86px] rounded-[var(--radius-chip)] border px-2 py-0.5 font-mono text-[11px] leading-snug"
                  :class="kbRecording === c.id
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-border bg-hover text-secondary-foreground hover:border-accent/40'"
                  @click="startKeyRecord(c.id, $event)"
                  @keydown="onKeyRecord(c.id, $event)"
                >{{ kbRecording === c.id ? "press keys…" : (c.keys || "unbound") }}</button>
                <button
                  v-if="c.custom"
                  class="text-[10px] text-muted-foreground hover:text-foreground"
                  title="Reset to default"
                  @click="keys.reset(c.id)"
                >reset</button>
              </span>
            </div>
          </div>

          <template v-if="canOpenWindows()">
            <span class="s-label">System-wide</span>
            <div class="flex items-center justify-between gap-3 border-b border-border/40 py-1.5">
              <span class="flex flex-col text-xs text-muted-foreground">
                Open the tray panel on a new thread, from any app
                <span v-if="trayHotkeyError" class="text-[11px] text-destructive">{{ trayHotkeyError }}</span>
              </span>
              <span class="flex shrink-0 items-center gap-2">
                <button
                  class="min-w-[86px] rounded-[var(--radius-chip)] border px-2 py-0.5 font-mono text-[11px] leading-snug"
                  :class="trayHotkeyRecording ? 'border-accent bg-accent/10 text-accent' : 'border-border bg-hover text-secondary-foreground hover:border-accent/40'"
                  @click="trayHotkeyRecording = !trayHotkeyRecording; ($event.currentTarget as HTMLElement).focus()"
                  @keydown="onTrayHotkeyKey"
                  @blur="trayHotkeyRecording = false"
                >{{ trayHotkeyRecording ? "press keys…" : (ui.trayHotkey || "off") }}</button>
                <button v-if="ui.trayHotkey !== '⌥Space'" class="text-[10px] text-muted-foreground hover:text-foreground" title="Reset to ⌥Space" @click="setTrayHotkey('⌥Space')">reset</button>
              </span>
            </div>
          </template>

          <span class="s-label">Fixed (not rebindable)</span>
          <div v-for="s in FIXED_SHORTCUTS" :key="s.keys" class="flex items-center justify-between gap-3 border-b border-border/40 py-1.5 last:border-b-0">
            <span class="text-xs text-muted-foreground">{{ s.desc }}</span>
            <span class="flex shrink-0 items-center gap-[3px]">
              <kbd v-for="k in s.keys.split(' ')" :key="k" class="inline-flex items-center justify-center rounded border border-border bg-hover px-1.5 py-0.5 font-mono text-[11px] leading-snug text-secondary-foreground">{{ k }}</kbd>
            </span>
          </div>
        </section>

        <!-- Workspaces -->
        <section v-else-if="active === 'workspaces'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Workspaces</h2>
              <span class="text-xs text-muted-foreground">Customize project icons</span>
            </div>
          </div>
          <div class="h-px bg-border" />

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Worktrees directory</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Where new git worktrees are created</span>
                <span class="text-[11px] text-muted-foreground">Worktrees land at &lt;dir&gt;/&lt;repo&gt;/&lt;branch&gt;</span>
              </div>
              <div class="flex items-center gap-1.5">
                <input
                  class="h-8 min-w-[240px] rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 font-mono text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent"
                  :value="ui.worktreesDir"
                  @input="ui.worktreesDir = ($event.target as HTMLInputElement).value"
                  spellcheck="false"
                />
                <Button variant="outline" size="sm" @click="pickWorktreesDir"><PhFolderOpen :size="12" /> Browse…</Button>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Default project folder</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Where "Add project" pickers start</span>
                <span class="text-[11px] text-muted-foreground">Used by the folder picker when adding a new workspace</span>
              </div>
              <div class="flex items-center gap-1.5">
                <input
                  class="h-8 min-w-[240px] rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 font-mono text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent"
                  :value="ui.defaultProjectDir"
                  @input="ui.defaultProjectDir = ($event.target as HTMLInputElement).value"
                  spellcheck="false"
                />
                <Button variant="outline" size="sm" @click="pickDefaultProjectDir"><PhFolderOpen :size="12" /> Browse…</Button>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <div v-for="w in wsStore.workspaces" :key="w.id" class="flex items-center gap-3 rounded-[var(--radius-card)] border border-border bg-hover px-2.5 py-2">
              <button class="group relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-nav)] border border-border bg-base hover:border-accent/40" title="Change icon" @click="pickWsIcon(w.id)">
                <img v-if="wsStore.icons[w.id]" :src="wsStore.icons[w.id]" class="h-full w-full object-cover" />
                <PhFolder v-else :size="18" weight="fill" class="text-[var(--blue)]" />
                <span class="absolute -bottom-px -right-px hidden h-3.5 w-3.5 items-center justify-center rounded-[4px_0_6px_0] bg-accent text-white group-hover:flex"><PhPencilSimple :size="10" /></span>
              </button>
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="text-[13px] font-medium text-foreground">{{ w.name }}</span>
                <span class="truncate text-[11px] text-muted-foreground">{{ w.path }}</span>
              </div>
              <button
                v-if="wsStore.icons[w.id]"
                class="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[var(--radius-nav)] border border-border bg-transparent text-muted-foreground hover:bg-hover hover:text-foreground"
                title="Reset to default icon"
                @click="wsStore.clearIcon(w.id)"
              >
                <PhArrowCounterClockwise :size="13" />
              </button>
            </div>

            <div v-if="wsStore.workspaces.length === 0" class="py-5 text-center text-xs text-muted-foreground/50">
              No workspaces yet. Open a folder first.
            </div>
          </div>

          <SavedSecretsPanel />
        </section>

        <!-- Appearance -->
        <section v-else-if="active === 'appearance'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Appearance</h2>
              <span class="text-xs text-muted-foreground">Color theme &amp; typography</span>
            </div>
          </div>
          <div class="h-px bg-border" />

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Color scheme</span>
            <div class="grid grid-cols-3 gap-3">
              <button
                v-for="m in THEME_MODES"
                :key="m.id"
                class="flex flex-col items-center gap-2 rounded-[var(--radius-card)] border border-border bg-base px-3 py-4 transition-[border-color,box-shadow] duration-[120ms] hover:border-muted-foreground"
                :class="ui.themeMode === m.id && 'border-accent shadow-[0_0_0_1px_var(--accent)]'"
                @click="ui.setThemeMode(m.id)"
              >
                <component :is="m.icon" :size="20" :class="ui.themeMode === m.id ? 'text-accent' : 'text-muted-foreground'" />
                <span class="flex items-center gap-1 text-xs text-foreground">
                  {{ m.label }}
                  <PhCheck v-if="ui.themeMode === m.id" :size="12" class="text-accent" />
                </span>
              </button>
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Themes</span>
            <span class="text-xs text-muted-foreground/70">
              Each theme comes as a light/dark pair. Click a preview to use that
              side for its scheme, or “Use for both” to keep one theme whichever
              way “System” and the ⌘P “Toggle Dark/Light Mode” command resolve.
            </span>
            <div class="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
              <div
                v-for="card in themeFamilyCards"
                :key="card.family.key"
                class="group flex flex-col gap-2 rounded-[var(--radius-card)] border border-border bg-base p-2 transition-[border-color,box-shadow] duration-[120ms]"
                :class="(ui.lightFamily.key === card.family.key || ui.darkFamily.key === card.family.key) && 'border-accent shadow-[0_0_0_1px_var(--accent)]'"
              >
                <div class="flex gap-2">
                  <button
                    v-for="side in card.sides"
                    :key="side.scheme"
                    class="relative h-16 flex-1 overflow-hidden rounded-md border transition-[outline] duration-[120ms]"
                    :style="{ background: side.theme.vars['bg-base'], borderColor: side.theme.vars.border }"
                    :class="assignedFamily(side.scheme) === card.family.key && 'outline outline-2 outline-offset-1 outline-[var(--accent)]'"
                    :title="`Use ${card.family.label} for ${side.scheme} mode`"
                    @click="ui.setThemeFamilyFor(side.scheme, card.family.key)"
                  >
                    <div class="absolute left-1.5 top-1.5 flex h-[calc(100%-12px)] w-[46%] flex-col gap-[5px] rounded p-[5px]" :style="{ background: side.theme.vars['bg-panel'] }">
                      <span class="h-1 w-4/5 rounded-sm opacity-90" :style="{ background: side.theme.vars['text-primary'] }" />
                      <span class="h-1 w-1/2 rounded-sm opacity-60" :style="{ background: side.theme.vars['text-secondary'] }" />
                    </div>
                    <div class="absolute bottom-1.5 right-1.5 flex gap-[4px]">
                      <span class="h-[8px] w-[8px] rounded-full" :style="{ background: side.theme.vars.accent }" />
                      <span class="h-[8px] w-[8px] rounded-full" :style="{ background: side.theme.vars.green }" />
                      <span class="h-[8px] w-[8px] rounded-full" :style="{ background: side.theme.vars.red }" />
                    </div>
                    <!-- Badge marks the theme this scheme is currently set to. -->
                    <span
                      v-if="assignedFamily(side.scheme) === card.family.key"
                      class="absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full bg-accent text-[var(--bg-solid,var(--bg-base))]"
                    >
                      <component :is="side.scheme === 'dark' ? PhMoon : PhSun" :size="10" weight="fill" />
                    </span>
                  </button>
                </div>
                <div class="flex items-center justify-between gap-2 px-0.5">
                  <span class="truncate text-xs text-foreground">{{ card.family.label }}</span>
                  <button
                    class="shrink-0 rounded-[var(--radius-chip)] border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 transition-opacity duration-[120ms] hover:border-accent hover:text-accent group-hover:opacity-100"
                    :class="ui.lightFamily.key === card.family.key && ui.darkFamily.key === card.family.key && 'opacity-100 border-accent text-accent'"
                    title="Use for both light and dark"
                    @click="ui.setThemeFamily(card.family.key)"
                  >
                    Both
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-4 s-row">
            <div class="flex flex-1 min-w-0 flex-col gap-0.5">
              <span class="text-[13px] font-medium text-foreground">{{ releaseChannel ? "Release channel marker" : "Sidebar artwork" }}</span>
              <span class="text-[11px] text-muted-foreground">{{ releaseChannel ? `How this ${releaseChannel} build marks itself: artwork behind the sidebar header plus the title bar label, the label only, or nothing.` : "Artwork behind the sidebar header." }}</span>
            </div>
            <Segmented v-model="ui.channelMarker" :options="releaseChannel ? CHANNEL_MARKER_OPTIONS : CHANNEL_MARKER_OPTIONS.filter((o) => o.value !== 'label')" />
          </div>

          <div class="h-px bg-border" />

          <!-- Typography -->
          <div class="flex flex-col gap-2.5">
            <span class="s-label">Interface font</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">UI font</span>
                <span class="text-[11px] text-muted-foreground">Font used across the app interface</span>
              </div>
              <Select v-model="ui.uiFont" :options="uiFontOptions" :trigger-style="{ fontFamily: ui.uiFont }" class="min-w-[200px] bg-hover text-xs hover:border-muted-foreground" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">UI font size</span>
                <span class="text-[11px] text-muted-foreground">Base interface text size (10–20)</span>
              </div>
              <div class="flex items-center gap-1.5">
                <input
                  class="h-8 w-16 cursor-text rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 text-center text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent"
                  type="number"
                  min="10"
                  max="20"
                  :value="ui.uiFontSize"
                  @input="ui.uiFontSize = clampRange(val($event), 10, 20, 13)"
                />
                <span class="text-xs text-muted-foreground/70">px</span>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-2.5">
            <span class="s-label">Terminal font</span>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Terminal font</span>
                <span class="text-[11px] text-muted-foreground">Monospace font for terminal panes</span>
              </div>
              <Select v-model="ui.terminalFont" :options="terminalFontOptions" :trigger-style="{ fontFamily: ui.terminalFont }" class="min-w-[200px] bg-hover text-xs hover:border-muted-foreground" />
            </div>
            <div class="flex items-center gap-4 s-row">
              <div class="flex flex-1 min-w-0 flex-col gap-0.5">
                <span class="text-[13px] font-medium text-foreground">Terminal font size</span>
                <span class="text-[11px] text-muted-foreground">Size in pixels (8–24)</span>
              </div>
              <div class="flex items-center gap-1.5">
                <input
                  class="h-8 w-16 cursor-text rounded-[var(--radius-chip)] border border-border bg-hover px-2.5 text-center text-xs text-foreground outline-none hover:border-muted-foreground focus:border-accent"
                  type="number"
                  min="8"
                  max="24"
                  :value="ui.terminalFontSize"
                  @input="ui.terminalFontSize = clampRange(val($event), 8, 24, 13)"
                />
                <span class="text-xs text-muted-foreground/70">px</span>
              </div>
            </div>
            <div class="rounded-[var(--radius-card)] border border-border bg-base px-3.5 py-3 leading-snug text-foreground/90" :style="{ fontFamily: ui.terminalFont, fontSize: ui.terminalFontSize + 'px' }">
              <span class="text-success">~/agentic-ide $</span> claude --resume
            </div>
          </div>

          <div class="flex items-center gap-2.5">
            <Button variant="outline" size="sm" @click="ui.resetFonts()">
              <PhArrowCounterClockwise :size="12" /> Reset fonts
            </Button>
          </div>

          <div class="h-px bg-border" />

          <!-- Background image -->
          <div class="flex max-w-[560px] flex-col gap-2.5">
            <span class="s-label">Background</span>

            <!-- Image picker card -->
            <div class="flex items-center gap-3.5 rounded-[var(--radius-card)] border border-border bg-hover p-3">
              <div
                class="group relative flex h-[74px] w-[116px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-[var(--radius-card)] border border-border bg-base bg-cover bg-center transition-colors duration-[120ms] hover:border-accent"
                :class="{ 'border-dashed text-muted-foreground': !ui.bgImageUrl }"
                :style="ui.bgImageUrl ? { backgroundImage: `url('${ui.bgImageUrl}')` } : {}"
                @click="pickBgImage"
              >
                <template v-if="!ui.bgImageUrl">
                  <PhImage :size="22" weight="thin" />
                  <span class="text-[10px] text-muted-foreground">Click to choose</span>
                </template>
                <div v-else class="absolute inset-0 flex items-center justify-center bg-base/60 text-white opacity-0 transition-opacity duration-[120ms] group-hover:opacity-100"><PhPencilSimple :size="16" weight="bold" /></div>
              </div>
              <div class="flex min-w-0 flex-1 flex-col gap-0.75">
                <span class="truncate text-[13px] font-semibold text-foreground">{{ ui.bgImagePath ? bgFileName(ui.bgImagePath) : "No background image" }}</span>
                <span class="text-[11px] text-muted-foreground">{{ ui.bgImagePath ? "Shown behind the workspace" : "PNG, JPG or WebP" }}</span>
                <div class="mt-2 flex gap-1.5">
                  <button class="rounded-[var(--radius-chip)] border border-border bg-base px-3 py-1.25 text-xs text-foreground transition-colors hover:border-accent hover:text-accent" @click="pickBgImage">
                    {{ ui.bgImagePath ? "Replace…" : "Choose image…" }}
                  </button>
                  <button v-if="ui.bgImagePath" class="rounded-[var(--radius-chip)] border border-border bg-base px-3 py-1.25 text-xs text-foreground transition-colors hover:border-destructive hover:text-destructive" @click="ui.clearBgImage()">Remove</button>
                </div>
              </div>
            </div>

            <template v-if="ui.bgImagePath">
              <!-- Opacity -->
              <div class="flex flex-col gap-2 rounded-[var(--radius-card)] border border-border bg-hover px-3.5 py-3">
                <div class="flex items-baseline justify-between gap-2.5">
                  <span class="text-xs font-semibold text-foreground">Opacity</span>
                  <span class="text-xs font-semibold tabular-nums text-accent">{{ Math.round(ui.bgOpacity * 100) }}%</span>
                </div>
                <input
                  type="range"
                  min="0.2"
                  max="1"
                  step="0.01"
                  :value="ui.bgOpacity"
                  class="h-1 w-full cursor-pointer accent-accent"
                  @input="ui.bgOpacity = parseFloat(($event.target as HTMLInputElement).value)"
                />
              </div>

              <!-- Backdrop blur -->
              <div class="flex flex-col gap-2 rounded-[var(--radius-card)] border border-border bg-hover px-3.5 py-3">
                <div class="flex items-baseline justify-between gap-2.5">
                  <span class="text-xs font-semibold text-foreground">Backdrop blur</span>
                  <span class="text-[11px] text-muted-foreground">Frosted-glass over the image</span>
                </div>
                <div class="mt-0.5 flex flex-col gap-2.5">
                  <div v-for="b in blurControls" :key="b.key" class="grid grid-cols-[170px_1fr_42px] items-center gap-3">
                    <span class="text-xs text-secondary-foreground">{{ b.label }}</span>
                    <input
                      type="range"
                      min="0"
                      max="40"
                      step="1"
                      :value="(ui as any)[b.key]"
                      class="h-1 w-full cursor-pointer accent-accent"
                      @input="(ui as any)[b.key] = parseInt(($event.target as HTMLInputElement).value)"
                    />
                    <span class="text-right text-[11px] tabular-nums text-accent">{{ (ui as any)[b.key] }}px</span>
                  </div>
                </div>
              </div>
            </template>
          </div>
        </section>

        <!-- About / Updates -->
        <section v-else-if="active === 'about'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">About</h2>
              <span class="text-xs text-muted-foreground">Version &amp; updates</span>
            </div>
          </div>
          <div class="h-px bg-border" />

          <div class="flex flex-col gap-2.5">
            <div class="flex items-center gap-3.5">
              <div class="flex h-12 w-12 items-center justify-center rounded-[var(--radius-nav)] border border-border bg-hover text-accent"><PhTerminalWindow :size="26" weight="duotone" /></div>
              <div>
                <div class="text-[15px] font-semibold text-foreground">Burrow</div>
                <div class="mt-0.5 text-xs text-secondary-foreground">Version {{ appVersion || "…" }}</div>
              </div>
            </div>

            <div class="mt-4 s-row.5">
              <div class="flex items-center justify-between gap-4">
                <div class="flex min-w-0 flex-col gap-0.75">
                  <template v-if="update.installed">
                    <span class="text-[12.5px] font-semibold text-foreground">Update installed</span>
                    <span class="text-[11.5px] text-secondary-foreground">Restart to finish updating to v{{ update.newVersion }}.</span>
                  </template>
                  <template v-else-if="update.downloading">
                    <span class="text-[12.5px] font-semibold text-foreground">Downloading v{{ update.newVersion }}…</span>
                    <span class="text-[11.5px] text-secondary-foreground">{{ update.progress >= 0 ? Math.round(update.progress * 100) + "%" : "…" }}</span>
                  </template>
                  <template v-else-if="update.available">
                    <span class="text-[12.5px] font-semibold text-foreground">Update available — v{{ update.newVersion }}</span>
                    <span class="text-[11.5px] text-secondary-foreground">You have v{{ update.currentVersion }}.</span>
                  </template>
                  <template v-else>
                    <span class="text-[12.5px] font-semibold text-foreground">You're up to date</span>
                    <span class="text-[11.5px] text-secondary-foreground">Last checked {{ lastCheckedLabel }}.</span>
                  </template>
                </div>

                <div class="shrink-0">
                  <Button v-if="update.installed" size="sm" @click="update.relaunch()">
                    <PhArrowClockwise :size="12" /> Restart now
                  </Button>
                  <Button
                    v-else-if="update.available && !update.downloading"
                    size="sm"
                    @click="update.downloadAndInstall()"
                  >
                    <PhDownloadSimple :size="12" /> Install v{{ update.newVersion }}
                  </Button>
                  <Button
                    v-else-if="!update.downloading"
                    variant="outline"
                    size="sm"
                    :disabled="update.checking"
                    @click="update.check()"
                  >
                    <PhArrowClockwise :size="12" :class="{ 'animate-spin': update.checking }" />
                    {{ update.checking ? "Checking…" : "Check for updates" }}
                  </Button>
                </div>
              </div>

              <div v-if="update.notes && update.available && !update.installed" class="mt-3 max-h-40 overflow-y-auto whitespace-pre-wrap border-t border-border pt-3 text-[11.5px] leading-snug text-secondary-foreground">
                {{ update.notes }}
              </div>
              <div v-if="update.error && !update.checking" class="mt-2.5 break-words text-[11px] text-destructive">
                Update check failed: {{ update.error }}
              </div>
            </div>

            <div class="mt-4 s-row.5">
              <div class="flex items-center justify-between gap-4">
                <div class="flex min-w-0 flex-col gap-0.75">
                  <span class="text-[12.5px] font-semibold text-foreground">Agent status hooks</span>
                  <span class="text-[11.5px] text-secondary-foreground">
                    Fix agent status dots if they get stuck or stop updating —
                    re-points revived sessions at the live server and reinstalls
                    the global hooks.
                  </span>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  <Button variant="outline" size="sm" :disabled="repairing || reinstalling" @click="reinstallStatusHooks">
                    <PhArrowClockwise :size="12" :class="{ 'animate-spin': reinstalling }" />
                    {{ reinstalling ? "Reinstalling…" : "Reinstall hooks" }}
                  </Button>
                  <Button variant="outline" size="sm" :disabled="repairing || reinstalling" @click="repairAgentStatus">
                    <PhArrowClockwise :size="12" :class="{ 'animate-spin': repairing }" />
                    {{ repairing ? "Repairing…" : "Fix agent status" }}
                  </Button>
                </div>
              </div>
              <div v-if="repairMsg" class="mt-3 border-t border-border pt-3 text-[11.5px] leading-snug text-secondary-foreground">{{ repairMsg }}</div>
            </div>
          </div>
        </section>

        <!-- Skills -->
        <section v-else-if="active === 'skills'" class="flex flex-col gap-3.5">
          <div class="flex items-start gap-3 rounded-[var(--radius-card)] border border-border bg-panel px-3.5 py-3">
            <div class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[var(--radius-nav)] bg-hover text-secondary-foreground"><PhSparkle :size="15" /></div>
            <div class="flex-1 min-w-0">
              <div class="text-[13px] font-semibold text-foreground">Burrow agent docs</div>
              <div class="mt-0.75 text-[11.5px] leading-snug text-secondary-foreground">Reinstall the <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">/burrow</code> skill and CLI rules for Claude, Codex and Copilot — normally happens automatically on app start, use this after a Burrow update if an agent seems out of date.</div>
            </div>
            <Button variant="outline" size="sm" class="shrink-0" :disabled="installingDocs" @click="installAgentDocs">
              <PhArrowClockwise :size="11" :class="{ 'animate-spin': installingDocs }" /> {{ installDocsStatus || "Update skills" }}
            </Button>
          </div>

          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Skills</h2>
              <span class="text-xs text-muted-foreground">Agent skills installed in <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">~/.claude/skills</code> and Claude plugins</span>
            </div>
            <Button variant="outline" size="sm" class="ml-auto" :disabled="skillsLoading" @click="loadSkills">
              <PhArrowClockwise :size="11" :class="{ 'animate-spin': skillsLoading }" /> Refresh
            </Button>
          </div>
          <div class="h-px bg-border" />

          <div class="flex flex-col gap-2">
            <div v-for="s in skills" :key="s.name" class="flex items-start gap-3 rounded-[var(--radius-card)] border border-border bg-panel px-3.5 py-3" :class="{ 'opacity-55': !s.enabled }">
              <div class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[var(--radius-nav)] bg-hover text-secondary-foreground"><PhSparkle :size="15" /></div>
              <div class="flex-1 min-w-0">
                <div class="text-[13px] font-semibold text-foreground">{{ s.name }}</div>
                <div class="mt-0.75 text-[11.5px] leading-snug text-secondary-foreground">{{ s.description || "No description" }}</div>
              </div>
              <span v-if="s.source === 'plugin'" class="shrink-0 text-[11px] text-muted-foreground">plugin</span>
              <div v-else class="flex shrink-0 items-center gap-1">
                <button
                  class="flex h-[26px] w-[26px] items-center justify-center rounded-[var(--radius-nav)] bg-transparent text-secondary-foreground hover:bg-hover hover:text-foreground"
                  :title="s.enabled ? 'Disable skill' : 'Enable skill'"
                  @click="toggleSkill(s)"
                >
                  <component :is="s.enabled ? PhToggleRight : PhToggleLeft" :size="20"
                    :class="s.enabled ? 'text-success' : 'text-secondary-foreground'" />
                </button>
                <button class="flex h-[26px] w-[26px] items-center justify-center rounded-[var(--radius-nav)] bg-transparent text-secondary-foreground hover:bg-hover hover:text-foreground" title="Reveal in Finder" @click="revealSkill(s)">
                  <PhArrowSquareOut :size="14" />
                </button>
                <button class="flex h-[26px] w-[26px] items-center justify-center rounded-[var(--radius-nav)] bg-transparent text-secondary-foreground hover:bg-hover hover:text-destructive" title="Delete skill" @click="deleteSkill(s)">
                  <PhTrash :size="14" />
                </button>
              </div>
            </div>
            <div v-if="!skillsLoading && skills.length === 0" class="py-5 text-center text-xs text-muted-foreground/50">
              No skills found. Install one via Claude Code or the skill marketplace.
            </div>
          </div>
        </section>

        <!-- MCP Servers -->
        <section v-else-if="active === 'mcp'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">MCP Servers</h2>
              <span class="text-xs text-muted-foreground">Model Context Protocol servers in <code class="rounded bg-hover px-1 font-mono text-[10px] text-secondary-foreground">~/.claude.json</code></span>
            </div>
            <Button variant="outline" size="sm" class="ml-auto" @click="startAddMcp">
              <PhPlus :size="11" /> Add Server
            </Button>
          </div>
          <div class="h-px bg-border" />

          <!-- Add / edit form -->
          <div v-if="mcpFormOpen" class="mb-3.5 flex flex-col gap-2 rounded-[var(--radius-card)] border border-border bg-panel px-3.5 py-3">
            <div class="flex items-center">
              <span class="s-label">{{ mcpEditName ? "Edit" : "New" }} MCP server</span>
              <button class="ml-auto flex rounded-[var(--radius-nav)] p-0.5 text-muted-foreground hover:bg-hover hover:text-foreground" @click="mcpFormOpen = false"><PhX :size="12" /></button>
            </div>
            <input
              class="max-w-[280px] rounded-[var(--radius-chip)] border border-border bg-base/40 px-2.5 py-1.5 text-[13px] text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-accent"
              v-model="mcpName"
              :disabled="!!mcpEditName"
              placeholder="server-name"
              spellcheck="false"
            />
            <textarea
              class="box-border w-full resize-y rounded-[var(--radius-chip)] border border-border bg-panel px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-accent"
              v-model="mcpConfig"
              rows="7"
              spellcheck="false"
              placeholder='{ "command": "npx", "args": ["-y", "@some/mcp-server"] }'
            />
            <div class="flex items-center gap-2">
              <span v-if="mcpError" class="text-[11px] text-destructive">{{ mcpError }}</span>
              <span class="flex-1" />
              <Button variant="outline" size="sm" @click="mcpFormOpen = false">Cancel</Button>
              <Button size="sm" :disabled="mcpSaving" @click="saveMcp">
                {{ mcpSaving ? "Saving…" : "Save" }}
              </Button>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <div v-for="m in mcpServers" :key="m.name" class="flex items-start gap-3 rounded-[var(--radius-card)] border border-border bg-panel px-3.5 py-3">
              <div class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[var(--radius-nav)] bg-hover text-secondary-foreground"><PhPlugsConnected :size="15" /></div>
              <div class="flex-1 min-w-0">
                <div class="text-[13px] font-semibold text-foreground">{{ m.name }}</div>
                <pre class="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-chip)] border border-border bg-base px-2.5 py-2 font-mono text-[11px] leading-snug text-secondary-foreground">{{ m.config }}</pre>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <button class="flex h-[26px] w-[26px] items-center justify-center rounded-[var(--radius-nav)] bg-transparent text-secondary-foreground hover:bg-hover hover:text-foreground" title="Edit" @click="editMcp(m)">
                  <PhPencilSimple :size="14" />
                </button>
                <button class="flex h-[26px] w-[26px] items-center justify-center rounded-[var(--radius-nav)] bg-transparent text-secondary-foreground hover:bg-hover hover:text-destructive" title="Remove server" @click="removeMcp(m)">
                  <PhTrash :size="14" />
                </button>
              </div>
            </div>
            <div v-if="mcpServers.length === 0 && !mcpFormOpen" class="py-5 text-center text-xs text-muted-foreground/50">
              No MCP servers configured. Add one to give every Claude session new tools.
            </div>
          </div>
        </section>

        <!-- Extensions -->
        <section v-else-if="active === 'extensions'" class="flex flex-col gap-3.5">
          <div class="flex items-center gap-2.5">
            <div class="flex items-baseline gap-2.5">
              <h2 class="text-[15px] font-semibold text-foreground">Extensions</h2>
              <span class="text-xs text-muted-foreground">Local, separately-run add-ons</span>
            </div>
            <div class="flex-1" />
            <Button variant="outline" size="sm" @click="openExtensionsFolder">Open extensions folder</Button>
            <Button variant="outline" size="sm" :disabled="extensionInstalling" @click="chooseExtensionFolder">Choose folder</Button>
            <Button size="sm" :disabled="extensionInstalling" @click="chooseExtensionArchive">{{ extensionInstalling ? "Installing…" : "Install ZIP" }}</Button>
          </div>
          <div class="h-px bg-border" />
          <p class="m-0 max-w-[800px] text-xs leading-relaxed text-muted-foreground">Choose an extension folder or ZIP with an <code class="rounded bg-hover px-1 font-mono text-[10px]">extension.json</code>. Burrow validates it, copies it into its managed extensions folder, and runs declared commands only after you click them.</p>
          <p v-if="extensionMessage" class="m-0 text-xs" :class="extensionMessageError ? 'text-destructive' : 'text-muted-foreground'">{{ extensionMessage }}</p>

          <div v-if="extensions.length === 0" class="rounded-[var(--radius-card)] border border-dashed border-border bg-panel px-3.5 py-5 text-center text-xs text-muted-foreground">No extensions yet. Choose a folder or ZIP to install one.</div>
          <div v-for="extension in extensions" :key="extension.dir" class="flex flex-col gap-3 rounded-[var(--radius-card)] border border-border bg-panel px-3.5 py-3">
            <div class="flex items-start gap-3">
              <div class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[var(--radius-nav)] bg-hover text-secondary-foreground"><PhPuzzlePiece :size="15" /></div>
              <div class="min-w-0 flex-1"><div class="flex items-center gap-2 text-[13px] font-semibold text-foreground">{{ extension.name || extension.dir }} <span class="font-mono text-[10px] font-normal text-muted-foreground">v{{ extension.version || "?" }}</span></div><p class="m-0 mt-0.5 text-[11.5px] leading-snug text-secondary-foreground">{{ extension.error || extension.description }}</p><p v-if="extension.permissions?.length" class="m-0 mt-1.5 text-[10.5px] text-muted-foreground">Declares: {{ extension.permissions.join(", ") }}</p></div>
              <div class="flex items-center gap-2"><Button v-if="extension.settings?.length" variant="outline" size="sm" @click="configureExtension(extension)">Configure</Button><Switch :checked="extension.enabled" :disabled="!!extension.error" @update:checked="(enabled: boolean) => toggleExtension(extension, enabled)" /></div>
            </div>
            <div v-if="configuringExtensionId === extension.id" class="flex flex-col gap-2 border-t border-border pt-3"><label v-for="setting in extension.settings" :key="setting.id" class="flex flex-col gap-1"><span class="text-[11.5px] font-medium text-secondary-foreground">{{ setting.title }}</span><span v-if="setting.description" class="text-[10.5px] text-muted-foreground">{{ setting.description }}</span><input class="h-8 rounded-[var(--radius-chip)] border border-border bg-base px-2.5 text-xs text-foreground outline-none focus:border-accent" :placeholder="setting.placeholder" :value="extensionSettings[extension.id]?.[setting.id] ?? ''" @input="setExtensionSetting(extension.id, setting.id, val($event))" /></label><div class="flex items-center gap-2 pt-1"><Button size="sm" :disabled="savingExtensionSettings" @click="saveExtensionSettings(extension)">{{ savingExtensionSettings ? "Saving…" : "Save connection" }}</Button><Button variant="outline" size="sm" @click="configuringExtensionId = null">Cancel</Button></div></div>
            <div v-if="extension.enabled && !extension.error && extension.commands?.length" class="flex flex-wrap items-center gap-2 border-t border-border pt-3"><Button v-for="command in extension.commands" :key="command.id" variant="outline" size="sm" :disabled="runningExtensionCommand != null" @click="runExtensionCommand(extension.id, command.id)"><PhPlay :size="11" /> {{ runningExtensionCommand === `${extension.id}:${command.id}` ? "Running…" : command.title }}</Button><div v-if="extensionTasks[extension.id]" class="flex basis-full items-center gap-2 pt-1 text-[11px] text-muted-foreground"><span>{{ extensionTasks[extension.id].title }}</span><span v-if="extensionTasks[extension.id].progress != null" class="font-mono">{{ Math.round(extensionTasks[extension.id].progress! * 100) }}%</span><span class="text-secondary-foreground">{{ extensionTasks[extension.id].status }}</span></div></div>
          </div>

          <details class="rounded-[var(--radius-card)] border border-border bg-panel px-3.5 py-3"><summary class="cursor-pointer text-[13px] font-medium text-foreground">Building an extension</summary><div class="mt-2 max-w-[760px] text-[11.5px] leading-relaxed text-secondary-foreground">Use <code class="rounded bg-hover px-1 font-mono text-[10px]">apiVersion: 1</code>, a lowercase hyphenated ID, and commands whose executable is on <code class="rounded bg-hover px-1 font-mono text-[10px]">PATH</code>. Commands receive <code class="rounded bg-hover px-1 font-mono text-[10px]">BURROW_EXTENSION_ID</code>, <code class="rounded bg-hover px-1 font-mono text-[10px]">BURROW_EXTENSION_DIR</code>, and <code class="rounded bg-hover px-1 font-mono text-[10px]">BURROW_EXTENSION_CWD</code>. Read <code class="rounded bg-hover px-1 font-mono text-[10px]">docs/extensions.md</code> in the source tree for the full contract. Only install extensions you trust: permissions are informational in v1, not an OS sandbox.</div></details>
        </section>

        <!-- Other panels (placeholder) -->
        <section v-else class="flex h-full flex-col items-center justify-center gap-3 text-[13px] text-muted-foreground/40">
          <component :is="activeIcon" :size="22" />
          <span>{{ activeLabel }} settings coming soon</span>
        </section>
      </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onUnmounted, watch, type Component } from "vue";
import {
  PhGearSix, PhCaretLeft, PhX, PhPlus, PhTrash, PhArrowCounterClockwise,
  PhSlidersHorizontal, PhShieldCheck, PhFolderOpen, PhRobot, PhPalette, PhKeyboard,
  PhPuzzlePiece, PhInfo, PhSparkle, PhClock,
  PhFolder, PhPencilSimple, PhCheck, PhBell, PhPlay,
  PhArrowClockwise, PhDownloadSimple, PhTerminalWindow,
  PhPlugsConnected, PhToggleLeft, PhToggleRight, PhArrowSquareOut, PhImage,
  PhPaperPlaneTilt, PhPawPrint, PhPlayCircle, PhArrowUp, PhArrowDown,
  PhDesktop, PhSun, PhMoon, PhDeviceMobile, PhFlask,
} from "@phosphor-icons/vue";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { pickDir, pickFile, AUDIO_EXTS, IMAGE_EXTS } from "@/lib/pickPath";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select } from "@/components/ui/select";
import { useScriptsStore, type Script } from "@/stores/scripts";
import { useWorkspaceStore } from "@/stores/workspace";
import { perform } from "@/lib/controlBridge";
import { useUIStore, UI_FONTS, TERMINAL_FONTS, NTFY_EVENTS, TOAST_POSITIONS, TEXT_GENERATION_POLICIES, type NtfyEvent } from "@/stores/ui";
import { releaseChannel } from "@/lib/releaseChannel";
import { compact } from "@/lib/viewport";
import { canOpenWindows } from "@/lib/windows";
import { TraySetHotkey } from "@/lib/wailsCompat/bindings/burrow/desktopservice";
import PermissionsPanel from "@/components/PermissionsPanel.vue";
import { isDesktop } from "@/lib/wailsCompat/desktop";
import { loadSystemFonts, isMonospace, toPreset } from "@/lib/systemFonts";
import { useProvidersStore, transportLabel } from "@/stores/providers";
import SubagentProfilesPanel from "@/components/agents/SubagentProfilesPanel.vue";
import ScheduledTasksPanel from "@/components/ScheduledTasksPanel.vue";
import SavedSecretsPanel from "@/components/SavedSecretsPanel.vue";
import ProvidersPanel from "@/components/ProvidersPanel.vue";
import Segmented from "@/components/ui/segmented/Segmented.vue";
import { testNtfy } from "@/lib/ntfy";
import { useUpdateStore } from "@/stores/update";
import { THEME_FAMILIES, findTheme } from "@/themes";
import AnimatedBackdrop from "@/components/AnimatedBackdrop.vue";
import { soundsForKind, playSound, type SoundKind } from "@/lib/sounds";
import { eventToShortcut } from "@/lib/shortcuts";
import { useKeybindingsStore } from "@/stores/keybindings";
import { FIXED_SHORTCUTS } from "@/lib/keymap";
import qrcode from "qrcode-generator";
import { effortLabel, effortsFor, ensureModels, visibleModelsFor, parseTextGenerationValue, textGenerationValue } from "@/lib/chatModels";
import { MASCOTS } from "@/lib/mascots";
import WorkingMascot from "@/components/WorkingMascot.vue";
import {
  activeEnvironmentId,
  desktopUsesRemote,
  listEnvironments,
  pairDevice,
  pairingUrl,
  removeEnvironment,
  renameEnvironment,
  setActiveEnvironment,
  setDesktopUsesRemote,
} from "@/runtime/remoteEndpoint";

const emit = defineEmits<{ close: [] }>();
defineProps<{ windowed?: boolean }>();

// Deep-link into one provider instance (chat header → "configure this agent").
const focusId = computed(() => ui.settingsFocusId);

const scriptsStore = useScriptsStore();
const wsStore = useWorkspaceStore();
// Installed fonts, listed alongside the built-in presets. The terminal picker
// only offers the monospace ones — a proportional font there is unusable.
const systemFonts = ref<string[]>([]);
loadSystemFonts().then((f) => (systemFonts.value = f));
const presetLabels = new Set([...UI_FONTS, ...TERMINAL_FONTS].map((f) => f.label));
const installedUiFonts = computed(() =>
  systemFonts.value.filter((f) => !presetLabels.has(f)).map((f) => toPreset(f, "sans-serif"))
);
const installedMonoFonts = computed(() =>
  systemFonts.value.filter((f) => !presetLabels.has(f) && isMonospace(f)).map((f) => toPreset(f, "monospace"))
);
const uiFontOptions = computed(() => [...UI_FONTS, ...installedUiFonts.value.map((font) => ({ ...font, label: `Installed · ${font.label}` }))]);
const terminalFontOptions = computed(() => [...TERMINAL_FONTS, ...installedMonoFonts.value.map((font) => ({ ...font, label: `Installed · ${font.label}` }))]);

const THEME_MODES: { id: "system" | "light" | "dark"; label: string; icon: Component }[] = [
  { id: "system", label: "System", icon: PhDesktop as Component },
  { id: "light", label: "Light", icon: PhSun as Component },
  { id: "dark", label: "Dark", icon: PhMoon as Component },
];

// One card per theme family, with both halves of the pair previewed.
const themeFamilyCards = computed(() =>
  THEME_FAMILIES.map((family) => ({
    family,
    sides: [
      { scheme: "light" as const, theme: findTheme(family.light) },
      { scheme: "dark" as const, theme: findTheme(family.dark) },
    ],
  })),
);

const ui = useUIStore();


function assignedFamily(scheme: "light" | "dark") {
  return scheme === "dark" ? ui.darkFamily.key : ui.lightFamily.key;
}
const providers = useProvidersStore();
const update = useUpdateStore();

// ── Select option lists ──
const chatAgentOptions = computed(() =>
  providers.chatAgents.map((a) => ({ value: a.id, label: a.providerId === "openai-compatible" ? a.name : `${a.name} (${transportLabel(a.transport as Exclude<typeof a.transport, "none">)})` })),
);
const CARD_REVIEWER_MODELS = [
  { value: "claude::claude::claude-opus-5-5", label: "Opus 5.5" },
  { value: "claude::claude::claude-sonnet-5-5", label: "Sonnet 5.5" },
];
const cardReviewerModel = computed({
  get: () => ui.cardReviewerModel || CARD_REVIEWER_MODELS[0].value,
  set: (v: string) => { ui.cardReviewerModel = v; },
});
const AUTO_SLEEP_OPTIONS = [
  { value: "0", label: "Off" },
  { value: "15", label: "After 15 min" },
  { value: "30", label: "After 30 min" },
  { value: "60", label: "After 1 hour" },
  { value: "120", label: "After 2 hours" },
];
const chatAutoSleep = computed({
  get: () => String(ui.chatAutoSleepMinutes),
  set: (value: string) => { ui.chatAutoSleepMinutes = Number(value); },
});
const WORKTREE_INACTIVE_OPTIONS = [
  { value: "0", label: "Off" },
  { value: "7", label: "After 7 days" },
  { value: "14", label: "After 14 days" },
  { value: "30", label: "After 30 days" },
  { value: "90", label: "After 90 days" },
];
// One control for two prefs: "Off" keeps the chosen days for Preview.
const worktreeInactive = computed({
  get: () => (ui.worktreeCleanupInactive ? String(ui.worktreeCleanupInactiveDays) : "0"),
  set: (value: string) => {
    ui.worktreeCleanupInactive = value !== "0";
    if (value !== "0") ui.worktreeCleanupInactiveDays = Number(value);
  },
});
type WorktreeCleanupItem = { id: number; name: string; reason: string };
const cleanupPreview = ref<WorktreeCleanupItem[] | null>(null);
const cleanupBusy = ref(false);
const cleanupError = ref("");
async function onCleanupPreview() {
  cleanupBusy.value = true;
  cleanupError.value = "";
  try {
    cleanupPreview.value = await invoke<WorktreeCleanupItem[]>("worktree_cleanup_preview");
  } catch (e) {
    cleanupError.value = String(e);
  } finally {
    cleanupBusy.value = false;
  }
}
// The previewed list is the confirmation; Go re-checks each one before removing.
async function onCleanupNow() {
  const ids = cleanupPreview.value?.map((w) => w.id) ?? [];
  cleanupBusy.value = true;
  cleanupError.value = "";
  try {
    const removed = await invoke<WorktreeCleanupItem[]>("worktree_cleanup_now", { ids });
    const kept = ids.length - removed.length;
    cleanupPreview.value = null;
    if (kept > 0) cleanupError.value = `${kept} worktree${kept === 1 ? " was" : "s were"} kept: something changed since the preview.`;
  } catch (e) {
    cleanupError.value = String(e);
  } finally {
    cleanupBusy.value = false;
  }
}
const CHANNEL_MARKER_OPTIONS = [
  { value: "art", label: "Artwork" },
  { value: "label", label: "Label only" },
  { value: "off", label: "Off" },
] as const;
const SPAWN_MODE_OPTIONS = [
  { value: "terminal", label: "Terminal tab" },
  { value: "chat", label: "Chat" },
] as const;
// Show each enabled built-in provider with a native one-shot CLI contract.
// Codex's catalog is loaded from the locally logged-in CLI instead of guessed;
// providers without discovery still offer their own Default selection.
const textGenerationAgents = computed(() =>
  providers.active.filter((a) => ["claude", "codex", "gemini", "opencode"].includes(a.providerId)),
);
const textGenModelOptions = computed(() =>
  textGenerationAgents.value.flatMap((agent) =>
    visibleModelsFor(agent.id)
      .map((model) => ({
        value: textGenerationValue(agent.kind, agent.providerId, model.id),
        label: `${agent.name} · ${model.label}`,
      })),
  ).concat(
    // On-device, no provider instance: the core's burrow-fm sidecar (macOS 26+, Apple Intelligence on).
    // Kept while selected even if unavailable, so the picker never shows blank (Go falls back to Claude).
    appleTextGen.value || textGenSelection.value.providerId === "apple"
      ? [{ value: textGenerationValue("apple", "apple", "system"), label: "Apple Intelligence · On-device" }]
      : [],
  ),
);
const appleTextGen = ref(false);
invoke<boolean>("text_gen_apple_available").then((ok) => { appleTextGen.value = ok; }).catch(() => {});
// The preference is one string ("kind::provider::model::effort"); the two
// pickers are views on it, so switching model can't leave an effort behind that
// the new model never published.
const NO_EFFORT = "provider-default";
const textGenSelection = computed(() => parseTextGenerationValue(ui.textGenerationModel));
const textGenAgent = computed(() =>
  textGenerationAgents.value.find(
    (agent) => agent.kind === textGenSelection.value.kind && agent.providerId === textGenSelection.value.providerId,
  ),
);
const textGenModel = computed({
  get: () => textGenerationValue(textGenSelection.value.kind, textGenSelection.value.providerId, textGenSelection.value.modelId),
  set: (value: string) => { ui.textGenerationModel = value; }, // 3-part: drops any pinned effort
});
const textGenEffortOptions = computed(() => {
  const agent = textGenAgent.value;
  const efforts = agent ? effortsFor(agent.id, textGenSelection.value.modelId) : [];
  if (!efforts.length) return [];
  // Codex text generation runs at "low" unless told otherwise (t3code's
  // CODEX_GIT_TEXT_GENERATION_REASONING_EFFORT), so say so rather than pretend
  // the provider's own default applies.
  const fallback = textGenSelection.value.kind === "codex" ? "Low (default)" : "Provider default";
  // NO_EFFORT rather than "": reka-ui's SelectItem rejects an empty value (it
  // reserves it for "clear the selection and show the placeholder").
  return [{ value: NO_EFFORT, label: fallback }, ...efforts.map((effort) => ({ value: effort, label: effortLabel(effort) }))];
});
const textGenEffort = computed({
  get: () => textGenSelection.value.effort || NO_EFFORT,
  set: (effort: string) => {
    const { kind, providerId, modelId } = textGenSelection.value;
    ui.textGenerationModel = textGenerationValue(kind, providerId, modelId, effort === NO_EFFORT ? "" : effort);
  },
});
const textGenPolicyOptions = computed(() => TEXT_GENERATION_POLICIES.map((p) => ({ value: p.id, label: p.label })));
const textGenPolicyDescription = computed(
  () => TEXT_GENERATION_POLICIES.find((p) => p.id === ui.textGenerationPolicy)?.description ?? "",
);
watch(
  textGenerationAgents,
  (agents) => {
    for (const agent of agents) void ensureModels(agent.id, agent.kind, "");
  },
  { immediate: true },
);
const FLOAT_CORNER_OPTIONS = [
  { value: "top-right", label: "Top right" },
  { value: "top-left", label: "Top left" },
  { value: "bottom-right", label: "Bottom right" },
  { value: "bottom-left", label: "Bottom left" },
];
const UI_SCALE_OPTIONS = [
  { value: "0.8", label: "80%" },
  { value: "0.9", label: "90%" },
  { value: "1", label: "100%" },
  { value: "1.1", label: "110%" },
  { value: "1.25", label: "125%" },
  { value: "1.5", label: "150%" },
];
const uiScaleModel = computed({
  get: () => String(ui.uiScale),
  set: (v: string) => { ui.uiScale = Number(v); },
});
const toastPositionOptions = computed(() => TOAST_POSITIONS.map((p) => ({ value: p.id, label: p.label })));
const soundDoneOptions = computed(() => [
  ...soundsForKind("done").map((s) => ({ value: s.id, label: s.label })),
  { value: "custom", label: "Custom file…" },
]);
const soundWaitingOptions = computed(() => [
  ...soundsForKind("waiting").map((s) => ({ value: s.id, label: s.label })),
  { value: "custom", label: "Custom file…" },
]);

// ── Scripts ──
// The active repo's scripts are scoped to the active workspace.
const activeWsId = computed(() => wsStore.active?.id ?? null);
const activeWsPath = computed(() => wsStore.active?.path ?? null);
const activeWsName = computed(() => wsStore.active?.name ?? "");

// Step helpers mutate the reactive Script in place — the store's deep watcher
// persists the change.
function addStep(s: Script) { s.steps.push(""); }
function removeStep(s: Script, i: number) {
  s.steps.splice(i, 1);
  if (s.steps.length === 0) s.steps.push("");
}
function moveStep(s: Script, from: number, to: number) {
  if (to < 0 || to >= s.steps.length) return;
  const [item] = s.steps.splice(from, 1);
  s.steps.splice(to, 0, item);
}
function setStep(s: Script, i: number, value: string) { s.steps[i] = value; }
function scriptPreview(s: Script): string { return scriptsStore.commandLine(s) || "—"; }

// ── Integrations: ntfy.sh ──
const ntfyTesting = ref(false);
const ntfyTestMsg = ref("");
const ntfyTestErr = ref(false);

function toggleNtfyEvent(ev: NtfyEvent, on: boolean) {
  const set = new Set(ui.ntfyEvents);
  if (on) set.add(ev);
  else set.delete(ev);
  // Reassign the array so the store watcher persists the change.
  ui.ntfyEvents = NTFY_EVENTS.map((e) => e.id).filter((id) => set.has(id));
}

async function sendNtfyTest() {
  if (!ui.ntfyTopic) return;
  ntfyTesting.value = true;
  ntfyTestMsg.value = "";
  ntfyTestErr.value = false;
  try {
    await testNtfy({ server: ui.ntfyServer, topic: ui.ntfyTopic, token: ui.ntfyToken || undefined });
    ntfyTestMsg.value = "Sent — check your ntfy app";
  } catch (e) {
    ntfyTestErr.value = true;
    ntfyTestMsg.value = `Failed: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    ntfyTesting.value = false;
  }
}

// ── Integrations: git forge CLIs ──
// The commands live here rather than in Go because they are install advice, not
// behaviour: what Go owns is whether the binary is present (forge_info).
const FORGE_CLIS = [
  { provider: "github", label: "GitHub", bin: "gh", install: "brew install gh", auth: "gh auth login", docs: "https://cli.github.com" },
  { provider: "gitlab", label: "GitLab", bin: "glab", install: "brew install glab", auth: "glab auth login", docs: "https://gitlab.com/gitlab-org/cli" },
  { provider: "azure", label: "Azure DevOps", bin: "az", install: "brew install azure-cli && az extension add --name azure-devops", auth: "az login", docs: "https://learn.microsoft.com/cli/azure/repos/pr" },
  { provider: "gitea", label: "Gitea / Forgejo", bin: "tea", install: "brew install tea", auth: "tea login add", docs: "https://gitea.com/gitea/tea" },
] as const;

const forgeStatus = ref<Record<string, { installed: boolean; authed: boolean }>>({});
const isMac = navigator.platform.toLowerCase().includes("mac");

// A provider with no entry has never been checked (forge_info only answers for
// the active repo's own remote) — that is distinct from "checked, not installed",
// and must not be shown as "missing" for a CLI we simply haven't looked for.
function forgeState(provider: string): "authed" | "installed" | "missing" | "unknown" {
  const s = forgeStatus.value[provider];
  if (!s) return "unknown";
  if (s.authed) return "authed";
  if (s.installed) return "installed";
  return "missing";
}

async function refreshForgeStatus() {
  const cwd = wsStore.active?.path ?? "";
  if (!cwd) return;
  // forge_info answers for the repo's own provider; the other rows stay unset,
  // which forgeState() reads as "unknown" rather than a false "not installed".
  const info = await invoke<{ provider: string; installed: boolean; authed: boolean }>("forge_info", { cwd }).catch(() => null);
  if (info?.provider) forgeStatus.value[info.provider] = { installed: info.installed, authed: info.authed };
}

const forgeInstalling = ref("");
const forgeError = ref<Record<string, string>>({});

// Installing runs in the background in Go. It used to open a terminal tab, but
// the tab was born behind this overlay: the user saw nothing happen, and with
// Settings closed afterwards, an untouched terminal. brew needs no input here.
async function installForge(provider: string) {
  forgeInstalling.value = provider;
  forgeError.value = { ...forgeError.value, [provider]: "" };
  try {
    await invoke("forge_install_cli", { provider });
    await refreshForgeStatus();
    // forge_info only answers for the active repo's provider, so a successful
    // install of any other CLI would still read "unknown" — record it directly.
    if (!forgeStatus.value[provider]) forgeStatus.value[provider] = { installed: true, authed: false };
  } catch (e) {
    forgeError.value = { ...forgeError.value, [provider]: e instanceof Error ? e.message : String(e) };
  } finally {
    forgeInstalling.value = "";
  }
}

// Logging in is interactive, so it stays a terminal tab — and Settings closes,
// otherwise the tab is invisible behind this overlay.
async function logInToForge(cmd: string) {
  const wsId = wsStore.active?.id;
  if (!wsId) return;
  emit("close");
  await perform("new_tab", { workspaceId: wsId, cmd });
}

// Resolved at mount from the Tauri runtime so the displayed version always
// matches the actual bundle, not a hard-coded string.
const appVersion = ref("");
import("@tauri-apps/api/app")
  .then((m) => m.getVersion())
  .then((v) => { appVersion.value = v; })
  .catch(() => { appVersion.value = "dev"; });

// Agent-status repair: force-reclaim hook.port + reinstall hooks. Rescues
// revived/reattached PTYs whose baked port went stale (e.g. after running a dev
// build that clobbered the shared port file).
const repairing = ref(false);
const reinstalling = ref(false);
const repairMsg = ref("");
async function reinstallStatusHooks() {
  reinstalling.value = true;
  repairMsg.value = "";
  try {
    await invoke("reinstall_status_hooks");
    repairMsg.value = "Status hooks reinstalled.";
  } catch (e) {
    repairMsg.value = `Reinstall failed: ${e}`;
  } finally {
    reinstalling.value = false;
  }
}
async function repairAgentStatus() {
  repairing.value = true;
  repairMsg.value = "";
  try {
    const port = await invoke<number>("repair_agent_status");
    repairMsg.value = port ? `Status hooks repaired (port ${port}).` : "Status hooks repaired.";
  } catch (e) {
    repairMsg.value = `Repair failed: ${e}`;
  } finally {
    repairing.value = false;
  }
}

const lastCheckedLabel = computed(() => {
  if (!update.lastChecked) return "never";
  const mins = Math.round((Date.now() - update.lastChecked) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
});

function mimeForPath(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "svg") return "image/svg+xml";
  if (ext === "ico") return "image/x-icon";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  return "image/png";
}

async function pickWsIcon(id: number) {
  const selected = await pickFile({ title: "Set icon", extensions: ["png", "jpg", "jpeg", "svg", "ico"] });
  if (!selected) return;
  const b64 = await invoke<string>("read_file_base64", { path: selected });
  wsStore.setIcon(id, `data:${mimeForPath(selected)};base64,${b64}`);
}

async function pickWorktreesDir() {
  const selected = await pickDir({ title: "Choose folder", start: ui.worktreesDir || "~/" });
  if (selected) ui.worktreesDir = selected;
}

async function pickDefaultProjectDir() {
  const selected = await pickDir({ title: "Choose folder", start: ui.defaultProjectDir || "~/" });
  if (selected) ui.defaultProjectDir = selected;
}
// Notification sounds: choose a custom audio file for done/waiting and store its
// path; sounds.ts reads it lazily via read_file_base64.
async function pickSound(kind: SoundKind) {
  const current = kind === "done" ? ui.soundDoneCustomPath : ui.soundWaitingCustomPath;
  const selected = await pickFile({ title: "Use sound", start: current || "~/", extensions: AUDIO_EXTS });
  if (!selected) return;
  if (kind === "done") {
    ui.soundDoneCustomPath = selected;
    ui.soundDoneId = "custom";
  } else {
    ui.soundWaitingCustomPath = selected;
    ui.soundWaitingId = "custom";
  }
}

function soundFileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

async function pickBgImage() {
  const selected = await pickFile({ title: "Use wallpaper", start: ui.bgImagePath || "~/", extensions: IMAGE_EXTS });
  if (selected) ui.bgImagePath = selected;
}

function bgFileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

// Per-element backdrop-blur sliders (keys map to ui store refs).
const blurControls = [
  { key: "blurPanels", label: "Panels (sidebar, bars)" },
  { key: "blurContent", label: "Dashboard" },
  { key: "blurTerminal", label: "Terminal" },
  { key: "blurOverlay", label: "Overlays (spotlight, settings)" },
  { key: "blurDropdown", label: "Dropdowns (menus, notifications)" },
] as const;

// Deep-link target set by the caller (⌘P → "Keyboard Shortcuts" etc.).
const active = ref(ui.settingsSection || "general");
// Phone: the section list and a section are two screens (list → detail).
// settingsSection is sticky (never reset), so only a focused row is a real
// deep link that skips the list.
const phoneDetail = ref(!!ui.settingsFocusId);
// iOS back-swipe is a history gesture and Settings is an overlay, not a route,
// so mirror it by hand: a rightward swipe from the left edge goes section →
// list → closed.
let edge: { x: number; y: number } | null = null;
function onEdgeStart(e: TouchEvent) {
  const t = e.touches[0];
  edge = compact.value && t.clientX < 32 ? { x: t.clientX, y: t.clientY } : null;
}
function onEdgeEnd(e: TouchEvent) {
  const t = e.changedTouches[0];
  if (!edge || t.clientX - edge.x < 70 || Math.abs(t.clientY - edge.y) > 60) return;
  edge = null;
  if (phoneDetail.value) phoneDetail.value = false;
  else emit("close");
}

// One compact read-model for the Settings number. The backend replays any
// context.usage rows not folded into its durable projection before returning.
const chatUsageCost = ref(0);
const chatUsageLoading = ref(false);
async function loadChatUsage() {
  chatUsageLoading.value = true;
  try {
    const report = await invoke<{ estimated_cost_usd: number }>("get_chat_usage");
    chatUsageCost.value = report.estimated_cost_usd ?? 0;
  } catch (e) {
    console.error("get_chat_usage failed", e);
  } finally {
    chatUsageLoading.value = false;
  }
}
function formatUsageCost(value: number): string {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

// ── Burrow agent docs (skill install/update) ────────────────────────────────
const installingDocs = ref(false);
const installDocsStatus = ref("");

async function installAgentDocs() {
  installingDocs.value = true;
  installDocsStatus.value = "";
  try {
    const App = await import("@/lib/wailsCompat/bindings/burrow/desktopservice");
    await App.InstallAgentDocs();
    installDocsStatus.value = "Updated";
  } catch (e) {
    console.error("InstallAgentDocs failed", e);
    installDocsStatus.value = "Failed";
  } finally {
    installingDocs.value = false;
    setTimeout(() => (installDocsStatus.value = ""), 2500);
  }
}

// ── Skills manager ────────────────────────────────────────────────────────────
type SkillInfo = { name: string; description: string; dir: string; enabled: boolean; source: string };
const skills = ref<SkillInfo[]>([]);
const skillsLoading = ref(false);

async function loadSkills() {
  skillsLoading.value = true;
  try {
    // "" = personal skills only. Settings' toggle/delete resolve `dir` against
    // ~/.claude/skills, so a project row here would act on the wrong path.
    skills.value = await invoke<SkillInfo[]>("list_skills", { cwd: "" });
  } catch (e) {
    console.error("list_skills failed", e);
  } finally {
    skillsLoading.value = false;
  }
}

async function toggleSkill(s: SkillInfo) {
  try {
    await invoke("set_skill_enabled", { dir: s.dir, enabled: !s.enabled });
    s.enabled = !s.enabled;
  } catch (e) {
    console.error("set_skill_enabled failed", e);
  }
}

function revealSkill(s: SkillInfo) {
  invoke("open_path_in", { path: s.dir, target: "finder" }).catch(() => {});
}

async function deleteSkill(s: SkillInfo) {
  if (!confirm(`Delete skill "${s.name}"? This removes its folder permanently.`)) return;
  try {
    await invoke("delete_skill", { dir: s.dir });
    skills.value = skills.value.filter((x) => x.dir !== s.dir);
  } catch (e) {
    console.error("delete_skill failed", e);
  }
}

// ── MCP server manager ────────────────────────────────────────────────────────
type McpServer = { name: string; config: string };
const mcpServers = ref<McpServer[]>([]);
const mcpFormOpen = ref(false);
const mcpEditName = ref<string | null>(null);
const mcpName = ref("");
const mcpConfig = ref("");
const mcpError = ref("");
const mcpSaving = ref(false);

async function loadMcp() {
  try {
    mcpServers.value = await invoke<McpServer[]>("list_mcp_servers");
  } catch (e) {
    console.error("list_mcp_servers failed", e);
  }
}

function startAddMcp() {
  mcpEditName.value = null;
  mcpName.value = "";
  mcpConfig.value = '{\n  "command": "npx",\n  "args": ["-y", "@some/mcp-server"]\n}';
  mcpError.value = "";
  mcpFormOpen.value = true;
}

function editMcp(m: McpServer) {
  mcpEditName.value = m.name;
  mcpName.value = m.name;
  mcpConfig.value = m.config;
  mcpError.value = "";
  mcpFormOpen.value = true;
}

async function saveMcp() {
  mcpError.value = "";
  if (!mcpName.value.trim()) { mcpError.value = "Name is required."; return; }
  try {
    JSON.parse(mcpConfig.value);
  } catch (e) {
    mcpError.value = `Invalid JSON: ${e instanceof Error ? e.message : e}`;
    return;
  }
  mcpSaving.value = true;
  try {
    await invoke("add_mcp_server", { name: mcpName.value.trim(), config: mcpConfig.value });
    mcpFormOpen.value = false;
    await loadMcp();
  } catch (e) {
    mcpError.value = String(e);
  } finally {
    mcpSaving.value = false;
  }
}

async function removeMcp(m: McpServer) {
  if (!confirm(`Remove MCP server "${m.name}"?`)) return;
  try {
    await invoke("remove_mcp_server", { name: m.name });
    mcpServers.value = mcpServers.value.filter((x) => x.name !== m.name);
  } catch (e) {
    console.error("remove_mcp_server failed", e);
  }
}

// ── Local extension registry ────────────────────────────────────────────────
type ExtensionCommand = { id: string; title: string };
type ExtensionSetting = { id: string; title: string; description?: string; placeholder?: string; type: "text"; required?: boolean };
type ExtensionInfo = { id: string; name: string; version: string; description: string; permissions?: string[]; commands?: ExtensionCommand[]; settings?: ExtensionSetting[]; dir: string; enabled: boolean; error?: string };
type ExtensionTask = { id: string; title: string; status: string; progress?: number };
const extensions = ref<ExtensionInfo[]>([]);
const extensionTasks = ref<Record<string, ExtensionTask>>({});
const extensionInstalling = ref(false);
const runningExtensionCommand = ref<string | null>(null);
const extensionMessage = ref("");
const extensionMessageError = ref(false);
const configuringExtensionId = ref<string | null>(null);
const extensionSettings = ref<Record<string, Record<string, string>>>({});
const savingExtensionSettings = ref(false);
let unlistenExtensionTask: UnlistenFn | null = null;

async function listenForExtensionTasks(extensionId: string) {
  unlistenExtensionTask?.();
  unlistenExtensionTask = await listen<ExtensionTask>(`extension-task:${extensionId}`, ({ payload }) => {
    extensionTasks.value = { ...extensionTasks.value, [extensionId]: payload };
  });
}

onUnmounted(() => { unlistenExtensionTask?.(); });

async function loadExtensions() {
  try {
    extensions.value = await invoke<ExtensionInfo[]>("list_extensions");
  } catch (e) {
    extensionMessage.value = `Could not load extensions: ${e}`;
    extensionMessageError.value = true;
  }
}

async function openExtensionsFolder() {
  try {
    const path = await invoke<string>("extensions_directory");
    await invoke("open_path_in", { path, target: "finder" });
  } catch (e) {
    extensionMessage.value = `Could not open the extensions folder: ${e}`;
    extensionMessageError.value = true;
  }
}

async function configureExtension(extension: ExtensionInfo) {
  try {
    extensionSettings.value = { ...extensionSettings.value, [extension.id]: await invoke<Record<string, string>>("get_extension_settings", { extensionId: extension.id }) };
    configuringExtensionId.value = extension.id;
  } catch (e) {
    extensionMessage.value = `Could not load ${extension.name} settings: ${e}`;
    extensionMessageError.value = true;
  }
}

function setExtensionSetting(extensionId: string, settingId: string, value: string) {
  extensionSettings.value = { ...extensionSettings.value, [extensionId]: { ...extensionSettings.value[extensionId], [settingId]: value } };
}

async function saveExtensionSettings(extension: ExtensionInfo) {
  savingExtensionSettings.value = true;
  try {
    await invoke("save_extension_settings", { extensionId: extension.id, values: extensionSettings.value[extension.id] ?? {} });
    configuringExtensionId.value = null;
    extensionMessage.value = `${extension.name} connection saved.`;
    extensionMessageError.value = false;
  } catch (e) {
    extensionMessage.value = `Could not save ${extension.name} settings: ${e}`;
    extensionMessageError.value = true;
  } finally {
    savingExtensionSettings.value = false;
  }
}

async function installExtension(source: string) {
  extensionInstalling.value = true;
  extensionMessage.value = "";
  try {
    await invoke("install_extension", { source });
    extensionMessage.value = "Extension installed.";
    extensionMessageError.value = false;
    await loadExtensions();
  } catch (e) {
    extensionMessage.value = String(e);
    extensionMessageError.value = true;
  } finally {
    extensionInstalling.value = false;
  }
}

async function chooseExtensionFolder() {
  const source = await pickDir({ title: "Choose extension folder", allowCreate: false });
  if (source) await installExtension(source);
}

async function chooseExtensionArchive() {
  const source = await pickFile({ title: "Choose extension ZIP", extensions: ["zip"] });
  if (source) await installExtension(source);
}

async function toggleExtension(extension: ExtensionInfo, enabled: boolean) {
  try {
    await invoke("set_extension_enabled", { id: extension.id, enabled });
    extension.enabled = enabled;
  } catch (e) {
    extensionMessage.value = `Could not update ${extension.name}: ${e}`;
    extensionMessageError.value = true;
  }
}

async function runExtensionCommand(extensionId: string, commandId: string) {
  const key = `${extensionId}:${commandId}`;
  runningExtensionCommand.value = key;
  extensionMessage.value = "";
  extensionTasks.value = { ...extensionTasks.value, [extensionId]: { id: commandId, title: "Starting extension task…", status: "running" } };
  try {
    await listenForExtensionTasks(extensionId);
    const output = await invoke<string>("run_extension_command", { extensionId, commandId });
    extensionMessage.value = output || "Command completed.";
    extensionMessageError.value = false;
  } catch (e) {
    extensionMessage.value = String(e);
    extensionMessageError.value = true;
  } finally {
    runningExtensionCommand.value = null;
  }
}

// Lazy-load each panel's data the first time it's opened.
watch(active, (id) => {
	if (id === "general") loadChatUsage();
  if (id === "skills" && skills.value.length === 0) loadSkills();
  if (id === "mcp" && mcpServers.value.length === 0) loadMcp();
  if (id === "extensions") loadExtensions();
});
if (active.value === "general") loadChatUsage();

// Refresh forge status whenever the Integrations tab is the one showing: on
// mount too, since `active` can already be "integrations" from persisted
// `ui.settingsSection` and a plain watch only fires on a *change* — and again
// whenever the active workspace changes while the tab stays open, so the rows
// don't keep showing the previous repo's provider.
watch(active, (id) => { if (id === "integrations") refreshForgeStatus(); }, { immediate: true });
watch(() => wsStore.active?.id, () => { if (active.value === "integrations") refreshForgeStatus(); });

// --- App keybindings (Keybindings section) ---
const keys = useKeybindingsStore();
const kbRecording = ref<string | null>(null);

// The tray panel's global shortcut (src-wails/trayhotkey.go). Recorded from
// e.code, not e.key: with ⌥ held e.key is already a symbol ("⌥K" → "˚").
const trayHotkeyRecording = ref(false);
const trayHotkeyError = ref("");
const TRAY_KEY_NAMES: Record<string, string> = { Space: "Space", Enter: "Enter", Tab: "Tab", Backquote: "Backquote", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", ArrowUp: "ArrowUp", ArrowDown: "ArrowDown" };
function trayKeyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return TRAY_KEY_NAMES[code] ?? null;
}
async function setTrayHotkey(spec: string) {
  ui.trayHotkey = spec;
  trayHotkeyError.value = await TraySetHotkey(spec).catch((e: unknown) => String(e));
}
function onTrayHotkeyKey(e: KeyboardEvent) {
  if (!trayHotkeyRecording.value) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") { trayHotkeyRecording.value = false; return; }
  if (e.key === "Backspace") { trayHotkeyRecording.value = false; void setTrayHotkey(""); return; }
  const key = trayKeyName(e.code);
  if (!key) return; // a bare modifier, or a key the Go side has no code for
  if (!e.metaKey && !e.altKey && !e.ctrlKey) { trayHotkeyError.value = "Needs ⌘, ⌥ or ⌃ — a bare key would swallow typing."; return; }
  const spec = (e.metaKey ? "⌘" : "") + (e.altKey ? "⌥" : "") + (e.ctrlKey ? "⌃" : "") + (e.shiftKey ? "⇧" : "") + key;
  trayHotkeyRecording.value = false;
  void setTrayHotkey(spec);
}

function startKeyRecord(id: string, e: MouseEvent) {
  kbRecording.value = kbRecording.value === id ? null : id;
  // WebKit doesn't focus a <button> on click, so its @keydown never fires.
  if (kbRecording.value === id) (e.currentTarget as HTMLElement)?.focus();
}

function onKeyRecord(id: string, e: KeyboardEvent) {
  if (kbRecording.value !== id) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") return void (kbRecording.value = null);
  if (e.key === "Backspace" || e.key === "Delete") {
    keys.set(id, "");
    kbRecording.value = null;
    return;
  }
  const sc = eventToShortcut(e);
  if (!sc) return; // wait for a non-modifier key
  keys.set(id, sc);
  kbRecording.value = null;
}

async function openConfigFile() {
  const path = await invoke<string>("config_file_path").catch(() => "");
  if (path) invoke("open_path_in", { path, target: "editor" }).catch(() => {});
}

interface NavItem {
  id?: string;
  label?: string;
  icon?: Component;
  divider?: boolean;
}

const navItems: NavItem[] = [
  { id: "general", label: "General", icon: PhSlidersHorizontal },
  // A phone/browser has no macOS grants of its own to show.
  ...(isDesktop() ? [{ id: "permissions", label: "Permissions", icon: PhShieldCheck }] : []),
  { id: "workspaces", label: "Workspaces", icon: PhFolderOpen },
  { id: "providers", label: "Providers", icon: PhRobot },
  { id: "subagent-profiles", label: "Sub-agent profiles", icon: PhRobot },
  { id: "scheduled", label: "Scheduled", icon: PhClock },
  { id: "scripts", label: "Scripts", icon: PhPlayCircle },
  { id: "skills", label: "Skills", icon: PhSparkle },
  { id: "mcp", label: "MCP Servers", icon: PhPlugsConnected },
  { divider: true },
  { id: "remote", label: "Remote access", icon: PhTerminalWindow },
  { id: "appearance", label: "Appearance", icon: PhPalette },
  { id: "notifications", label: "Notifications", icon: PhBell },
  { id: "integrations", label: "Integrations", icon: PhPlugsConnected },
  { id: "keybindings", label: "Keybindings", icon: PhKeyboard },
  { id: "plugins", label: "Plugins", icon: PhPawPrint },
  { id: "extensions", label: "Extensions", icon: PhPuzzlePiece },
  { id: "experiments", label: "Experiments", icon: PhFlask },
  { id: "about", label: "About", icon: PhInfo },
];

const activeLabel = computed(
  () => navItems.find((i) => i.id === active.value)?.label ?? "",
);
const activeIcon = computed(
  () => navItems.find((i) => i.id === active.value)?.icon ?? PhInfo,
);

function val(e: Event): string {
  return (e.target as HTMLInputElement).value;
}

function clampRange(v: string, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// §5 HTTP/WS transport toggle. Read-only status (port/token path) refreshed
// on mount + after every toggle; actual bind only happens on next restart
// (server::maybe_start runs once at Tauri setup), so this just writes the
// pref file and reflects the pending state back.
const httpEnabled = ref(false);
// No token or pairCode here any more: the shared http.token is gone (phase 6)
// and the pairing code lives in pairStatus below, which is the /v2 chain's.
const httpStatus = ref<{ enabled: boolean; port: number } | null>(null);

async function onRegeneratePairCode() {
  pairStatus.value = await invoke<PairStatus>("remote_regenerate_pair_code");
}
async function refreshHttpStatus() {
  try {
    const s = await invoke<{ enabled: boolean; port: number }>("get_http_server_status");
    httpStatus.value = s;
    httpEnabled.value = s.enabled;
  } catch { /* browser-only dev — no Tauri backend */ }
}
async function onToggleHttp(checked: boolean) {
  httpEnabled.value = checked;
  httpError.value = null;
  try {
    await invoke("set_http_enabled", { enabled: checked });
  } catch (e) {
    // Turning this on can now legitimately FAIL and say why: the server
    // refuses to start when `tailscale funnel` would publish it on the public
    // internet, or when the bind address is not loopback (remoteguard.go).
    // Swallowing that left the toggle looking on while nothing was listening.
    httpError.value = e instanceof Error ? e.message : String(e);
  }
  await refreshHttpStatus();
  await refreshPairing();
}
const httpError = ref<string | null>(null);

// Pairing, /v2 chain. Separate from get_http_server_status's pairCode, which
// belongs to the v1 surface src/mobile still speaks; both are shown until
// phase 6 retires the old client.
interface PairStatus {
  code: string;
  expires_at: number;
  locked: boolean;
}
interface RemoteDevice {
  id: string;
  name: string;
  kind: string;
  scopes: string[];
  added_at: number;
  last_seen: number;
  push: boolean;
}
const pairStatus = ref<PairStatus | null>(null);
// null means "not loaded yet or failed"; [] means "nothing paired". Those are
// different sentences and the template says each of them.
const remoteDevices = ref<RemoteDevice[] | null>(null);

async function refreshPairing() {
  try {
    pairStatus.value = await invoke<PairStatus>("remote_pair_status");
    remoteDevices.value = await invoke<RemoteDevice[]>("remote_devices");
    pairingEndpoint.value = await invoke<PairingEndpoint | null>("remote_pairing_endpoint");
  } catch { /* browser-only dev */ }
}

// The address a phone should use, chosen in Go (selectEndpoint: Tailscale
// Serve's HTTPS MagicDNS name first). null = no route a phone can reach yet.
interface PairingEndpoint {
  kind: string;
  http_base: string;
}
const pairingEndpoint = ref<PairingEndpoint | null>(null);
// Trailing slash: the bundle loads its assets relatively (tailscale.go).
const pairingBaseUrl = computed(() => (pairingEndpoint.value ? `${pairingEndpoint.value.http_base}/` : ""));
// The QR opens the PWA with the code in the fragment (never sent to the
// server); ConnectView pairs on load and strips it from the URL.
const pairingQr = computed(() => {
  const code = pairStatus.value?.code;
  if (!pairingEndpoint.value || !code || pairStatus.value?.locked) return "";
  const qr = qrcode(0, "M");
  qr.addData(pairingUrl(pairingEndpoint.value.http_base, code));
  qr.make();
  return qr.createDataURL(4, 0);
});
// Expiry bar for the pairing code: a 1 s clock, and one refresh when the code
// runs out so the card flips to "expired" without a manual reload.
const PAIR_TTL_MS = 3 * 60 * 1000; // pairCodeTTL in remoteauth.go
const pairNow = ref(Date.now());
const pairTimer = window.setInterval(() => {
  pairNow.value = Date.now();
  if (pairStatus.value?.code && pairNow.value >= pairStatus.value.expires_at) void refreshPairing();
}, 1000);
onUnmounted(() => clearInterval(pairTimer));
const pairRemainingMs = computed(() => Math.max(0, (pairStatus.value?.expires_at ?? 0) - pairNow.value));
const pairRemaining = computed(() => Math.min(1, pairRemainingMs.value / PAIR_TTL_MS));
const pairRemainingLabel = computed(() => {
  const s = Math.ceil(pairRemainingMs.value / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
});
async function onRevokeDevice(id: string) {
  try {
    await invoke("revoke_remote_device", { id });
  } catch { /* the refresh below shows whether it went */ }
  await refreshPairing();
}
function relativeSeen(ms: number): string {
  if (!ms) return "never";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

refreshHttpStatus();
refreshPairing();

// "Connect to another Burrow" — the desktop AS a remote client, not a host.
// Separate credential store from the phone's (both just localStorage under
// their own key), separate concern from the pairing/devices block above:
// that section is about OTHER devices pairing to THIS Mac; this one is about
// THIS window driving a DIFFERENT Burrow instead.
const remoteConnectUrl = ref("");
const remoteConnectCode = ref("");
const remoteConnectError = ref<string | null>(null);
const remoteConnecting = ref(false);
// The same catalog the phone uses (remoteEndpoint.ts): every paired machine,
// one active. The switch below decides whether this window drives it at all.
const remoteEnvs = ref(listEnvironments());
const remoteActiveId = ref(activeEnvironmentId());
const desktopUsesRemoteNow = ref(desktopUsesRemote());
const refreshRemoteEnvs = () => {
  remoteEnvs.value = listEnvironments();
  remoteActiveId.value = activeEnvironmentId();
};

async function onConnectRemote() {
  remoteConnectError.value = null;
  remoteConnecting.value = true;
  try {
    await pairDevice(remoteConnectUrl.value, remoteConnectCode.value, "Desktop", "desktop"); // adds + activates
    remoteConnectUrl.value = "";
    remoteConnectCode.value = "";
    if (desktopUsesRemoteNow.value) window.location.reload();
    refreshRemoteEnvs();
  } catch (e) {
    remoteConnectError.value = e instanceof Error ? e.message : String(e);
  } finally {
    remoteConnecting.value = false;
  }
}

// Same "restart to apply" contract as the toggle below: only reload when the
// change affects which backend this window is talking to right now.
function onUseRemoteEnv(id: string) {
  setActiveEnvironment(id);
  if (desktopUsesRemoteNow.value) window.location.reload();
  refreshRemoteEnvs();
}

function onRenameRemoteEnv(id: string, current: string) {
  const name = window.prompt("Machine name", current);
  if (name === null) return;
  renameEnvironment(id, name);
  refreshRemoteEnvs();
}

function onForgetRemoteEnv(id: string) {
  const wasDriving = desktopUsesRemoteNow.value && id === remoteActiveId.value;
  removeEnvironment(id);
  if (wasDriving) {
    setDesktopUsesRemote(false);
    window.location.reload();
  }
  refreshRemoteEnvs();
}

// Switching which backend this window talks to needs a fresh load: core.ts's
// desktopTransport()/remoteTransport() are cached module-level singletons, and
// every mounted view already holds a socket from whichever one was active at
// boot. Reloading is the same "restart to apply" contract the HTTP/WS toggle
// above already asks for, not a special case invented for this one.
function onToggleDesktopRemote(checked: boolean) {
  setDesktopUsesRemote(checked);
  desktopUsesRemoteNow.value = checked;
  window.location.reload();
}

interface TailscaleStatus {
  installed: boolean;
  logged_in: boolean;
  dns_name: string | null;
  serving: boolean;
  serve_url: string | null;
  // null = older CLI with no capability map: unknown, serve is still tried.
  https_enabled: boolean | null;
}
const tailscaleError = ref<string | null>(null);
const tailscaleStatus = ref<TailscaleStatus | null>(null);
async function refreshTailscaleStatus() {
  try {
    tailscaleStatus.value = await invoke<TailscaleStatus>("get_tailscale_status");
  } catch { /* browser-only dev */ }
}
async function onToggleTailscale(checked: boolean) {
  tailscaleError.value = null;
  try {
    tailscaleStatus.value = await invoke<TailscaleStatus>("set_tailscale_serve", {
      enabled: checked,
      port: httpStatus.value?.port ?? 8420,
    });
  } catch (e) {
    // Toggle snaps back via the server state; say why it did.
    tailscaleError.value = e instanceof Error ? e.message : String(e);
  }
  await refreshTailscaleStatus();
  await refreshPairing();
}
refreshTailscaleStatus();

const copiedLabel = ref<string | null>(null);
async function copyToClipboard(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedLabel.value = label;
    setTimeout(() => { if (copiedLabel.value === label) copiedLabel.value = null; }, 1500);
  } catch { /* clipboard unavailable */ }
}

</script>

<style>
/* Ghostex settings language, applied here once instead of on every page:
   big page title, no rule under it, grouped cards whose consecutive rows join
   into one card split by hairlines. Unlayered on purpose — it has to beat the
   Tailwind utilities the pages already carry (see App.vue's @layer note). */
.settings-root { --radius-card: 14px; }
.phone-settings-back { display: none; }
/* Phone: section list and section are separate screens, full width. Rows wrap
   so a control drops under its label instead of crushing it. */
.settings-phone { padding-top: env(safe-area-inset-top, 0px); }
.settings-phone > nav { width: 100%; padding-top: 52px; padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); border-right: 0; }
.settings-phone > nav > button { height: 46px; font-size: 15px; }
.settings-phone .settings-content { display: none; padding: 8px 16px calc(32px + env(safe-area-inset-bottom, 0px)); }
.settings-phone.phone-detail > nav { display: none; }
.settings-phone.phone-detail .settings-content { display: block; }
.settings-phone .phone-settings-back { display: flex; align-items: center; gap: 2px; height: 40px; margin: 0 0 8px -6px; color: var(--accent); font-size: 15px; }
.settings-phone .settings-content .s-row { flex-wrap: wrap; padding: 12px 14px; }
.settings-phone .settings-content .s-row > .flex-1 { flex-basis: 12rem; }
.settings-phone .settings-content h2 { font-size: 24px; }
.settings-phone .settings-close { top: calc(env(safe-area-inset-top, 0px) + 6px); right: 8px; padding: 10px; }
.settings-phone .settings-close svg { width: 20px; height: 20px; }
.settings-phone > nav > button.bg-selected { background: transparent; border-color: transparent; }
.settings-phone .settings-content .flex.items-baseline:has(> h2) { flex-direction: column; gap: 2px; }
.settings-phone .settings-content .flex.items-center:has(> .items-baseline > h2) { flex-wrap: wrap; row-gap: 8px; }
.settings-phone .prov-split { flex-direction: column; min-height: 0; }
.settings-phone .prov-rail { width: 100%; }
.settings-content > section:not(.s-wide) { max-width: 760px; margin: 0 auto; }
.settings-content > section.s-wide { max-width: 1100px; margin: 0 auto; }
.settings-content h2 { font-size: 22px; font-weight: 600; letter-spacing: -0.01em; }
.settings-content section > .h-px.bg-border { display: none; }
.settings-content .s-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
  padding-left: 4px;
}
.settings-content .s-row {
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--bg-panel);
  padding: 14px 18px;
}
.settings-content :has(> .s-row + .s-row) { row-gap: 0; }
.settings-content :has(> .s-row + .s-row) > * + * { margin-top: 10px; }
.settings-content :has(> .s-row + .s-row) > .s-label:not(:first-child) { margin-top: 22px; }
.settings-content :has(> .s-row + .s-row) > .s-label + * { margin-top: 8px; }
.settings-content .s-row + .s-row {
  margin-top: 0;
  border-top: 0;
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}
.settings-content .s-row:has(+ .s-row) {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}
</style>
