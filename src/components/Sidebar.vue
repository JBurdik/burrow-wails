<template>
  <aside ref="asideEl" class="surface-glow relative isolate [--glow-base:var(--sidebar-bg)] flex w-[var(--sidebar-width,220px)] shrink-0 grow-0 basis-[var(--sidebar-width,220px)] flex-col overflow-hidden border-r border-border bg-[var(--sidebar-bg)] [-webkit-backdrop-filter:var(--blur-panels,none)] [backdrop-filter:var(--blur-panels,none)]">
    <StageBackdrop v-if="!compact" />
    <!-- Top row: new thread + quiet icon actions. The project picker is a
         menu now: the feed below is already grouped by project. -->
    <div class="flex shrink-0 items-center gap-1 px-2 pb-1 pt-2" ref="filterEl">
      <button
        v-if="active"
        class="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] text-secondary-foreground transition-colors hover:bg-hover hover:text-foreground"
        :class="ui.welcomeVisible && 'bg-hover text-foreground'"
        @click="ui.openWelcome()"
      >
        <PhPlus :size="14" class="shrink-0" />
        <span class="truncate whitespace-nowrap">New thread</span>
      </button>
      <span v-else class="flex-1" />
      <button class="sb-icon" title="Projects" :class="filterOpen && 'text-foreground'" @click.stop="filterOpen = !filterOpen"><PhFolders :size="15" /></button>
      <button class="sb-icon" data-keyhint="newProject" title="Open folder…" @click="pickFolder"><PhFolderPlus :size="15" /></button>
      <Teleport to="body">
        <div v-if="filterOpen" class="fixed z-[1000] max-h-[60vh] overflow-y-auto rounded-lg border border-border bg-[var(--bg-dropdown)] p-1 shadow-[0_14px_36px_rgba(0,0,0,0.55)]" :style="filterMenuStyle" @click.stop>
          <button
            class="flex w-full items-center gap-[7px] rounded-md border-0 bg-transparent px-2 py-1.5 text-left font-ui text-[11.5px] text-secondary-foreground hover:bg-hover hover:text-foreground"
            :class="activeFilter == null && 'bg-selected text-foreground'"
            @click="filter = null; filterOpen = false"
          >
            All projects
          </button>
          <template v-if="filterTags.length">
            <div class="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Tags</div>
            <button
              v-for="t in filterTags"
              :key="'tag:' + t"
              class="flex w-full items-center gap-[7px] rounded-md border-0 bg-transparent px-2 py-1.5 text-left font-ui text-[11.5px] text-secondary-foreground hover:bg-hover hover:text-foreground"
              :class="activeFilter && 'tag' in activeFilter && activeFilter.tag === t && 'bg-selected text-foreground'"
              @click="filter = { tag: t }; filterOpen = false"
            >
              <span class="size-2 shrink-0 rounded-full" :style="{ background: tagColor(t) }" />
              {{ t }}
            </button>
            <div class="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Projects</div>
          </template>
          <button
            v-for="repo in filterRepos"
            :key="repo.id"
            class="flex w-full items-center gap-[7px] rounded-md border-0 bg-transparent px-2 py-1.5 text-left font-ui text-[11.5px] text-secondary-foreground hover:bg-hover hover:text-foreground"
            :class="[
              activeFilter && 'repo' in activeFilter && activeFilter.repo === repo.id && 'bg-selected text-foreground',
              isArchived(repo.id) && 'opacity-50',
            ]"
            @click="pickProject(repo)"
            @contextmenu.prevent.stop="openRowMenu(repo, null, $event)"
          >
            <img v-if="store.icons[repo.id]" :src="store.icons[repo.id]" class="h-3.5 w-3.5 shrink-0 rounded-sm object-cover" />
            <PhFolder v-else :size="12" weight="fill" class="shrink-0 text-accent" />
            {{ repo.name }}
          </button>
        </div>
      </Teleport>
    </div>
    <div v-if="activeFilter" class="mx-2 mb-1 flex items-center gap-1.5 rounded-lg bg-hover px-2.5 py-1 text-[12px] text-secondary-foreground">
      Only
      <template v-if="'tag' in activeFilter">
        <span class="size-2 shrink-0 rounded-full" :style="{ background: tagColor(activeFilter.tag) }" />
        <span class="truncate font-medium text-foreground">#{{ activeFilter.tag }}</span>
      </template>
      <span v-else class="truncate font-medium text-foreground">{{ repoById(activeFilter.repo)?.name }}</span>
      <button class="ml-auto text-muted-foreground hover:text-foreground" title="Show all projects" @click="filter = null"><PhX :size="11" weight="bold" /></button>
    </div>

    <div class="flex-1 overflow-y-auto overflow-x-hidden pb-2" @scroll="cancelHoverCard">
      <!-- Live feed, grouped by project (Ghostex-style): a header per repo with
           its uncommitted diffstat, one compact line per thread, a thread's
           sub-agents indented under it. Branch/model/PR live in the hover card. -->
      <!-- Leave hooks only: a row (or a group it empties) slides off when it went to Archived. -->
      <TransitionGroup :css="false" @leave="onRowLeave">
      <div
        v-for="group in inboxGroups"
        :key="group.repoId"
        class="px-2 pt-1.5"
        @pointerenter="group.repoId === WORKING && onShelfHover($event, true)"
        @pointerleave="group.repoId === WORKING && onShelfHover($event, false)"
      >
        <div v-if="group.repoId < 0" class="flex items-center gap-1.5 px-1.5 pb-0.5 pt-1 text-[11.5px] font-medium text-muted-foreground">
          <template v-if="group.repoId === INBOX"><PhTray :size="12" class="shrink-0" />Inbox<span class="opacity-60">{{ group.rows.length }}</span></template>
          <template v-else-if="group.repoId === WORKING">
            <span class="sb-spark text-[11px]">{{ spinnerFrame }}</span>Working<span class="opacity-60">{{ shelfSections.find((x) => x.key === 'working')?.count }}</span>
            <PhCaretRight :size="9" weight="bold" class="cursor-pointer transition-transform" :class="workingExpanded && 'rotate-90'" @click="toggleShelf('working')" />
          </template>
          <template v-else>Pinned</template>
        </div>
        <div
          v-else
          class="group/hdr flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-hover"
          :class="[dropRepo === group.repoId && dragRepo !== group.repoId && 'sb-drop-before', dragRepo === group.repoId && 'opacity-40']"
          :draggable="canDragRepo(group.repoId)"
          @dragstart="onRepoDragStart($event, group.repoId)"
          @dragover="onRepoDragOver($event, group.repoId)"
          @dragleave="dropRepo === group.repoId && (dropRepo = null)"
          @drop.prevent="onRepoDrop(group.repoId)"
          @dragend="onRepoDragEnd"
          @contextmenu.prevent.stop="repoById(group.repoId) && openRowMenu(repoById(group.repoId)!, null, $event)">
          <button class="flex min-w-0 flex-1 items-center gap-2 text-left" @click="toggleGroup(group.repoId)">
            <PhCaretDown :size="11" weight="bold" class="shrink-0 text-muted-foreground transition-transform" :class="isCollapsed(group) && '-rotate-90'" />
            <img v-if="store.icons[group.repoId]" :src="store.icons[group.repoId]" class="h-[18px] w-[18px] shrink-0 rounded-[5px] object-cover" />
            <span v-else class="sb-repo-tile" :style="{ background: repoColor(group.repoId) }">{{ (repoById(group.repoId)?.name ?? '?').slice(0, 1).toUpperCase() }}</span>
            <span class="min-w-0 flex-1 truncate text-[13.5px] text-foreground">{{ repoById(group.repoId)?.name ?? '…' }}</span>
            <span v-if="repoById(group.repoId)?.tags?.length" class="flex shrink-0 items-center gap-[3px]" :title="repoById(group.repoId)!.tags!.map((t) => '#' + t).join(' ')">
              <span v-for="t in repoById(group.repoId)!.tags!.slice(0, 3)" :key="t" class="size-1.5 rounded-full" :style="{ background: tagColor(t) }" />
              <span v-if="repoById(group.repoId)!.tags!.length > 3" class="text-[10px] tabular-nums text-muted-foreground">+{{ repoById(group.repoId)!.tags!.length - 3 }}</span>
            </span>
            <span v-if="isCollapsed(group) && group.rows.length" class="shrink-0 text-[11px] tabular-nums text-muted-foreground">{{ group.rows.length }}</span>
            <span v-if="isCollapsed(group) && groupDot(group.rows.map((r) => r.tab.status))" class="size-1.5 shrink-0 rounded-full" :class="GROUP_DOT[groupDot(group.rows.map((r) => r.tab.status))!]" />
            <span v-if="repoTerms(group.repoId).open" class="shrink-0" :class="repoTerms(group.repoId).running ? 'text-[var(--green)]' : 'text-muted-foreground'" :title="`${repoTerms(group.repoId).open} terminal${repoTerms(group.repoId).open === 1 ? '' : 's'} open${repoTerms(group.repoId).running ? `, ${repoTerms(group.repoId).running} running` : ''}`">
              <PhTerminal :size="12" :weight="repoTerms(group.repoId).running ? 'fill' : 'regular'" />
            </span>
            <PhPushPin v-if="isPinned(group.repoId)" :size="11" weight="fill" class="shrink-0 text-muted-foreground" title="Pinned project" />
          </button>
          <span v-if="repoDiff[group.repoId] && (repoDiff[group.repoId]!.added || repoDiff[group.repoId]!.removed)" class="shrink-0 text-[11.5px] tabular-nums group-hover/hdr:hidden" :title="'Uncommitted changes'">
            <span class="text-[var(--green)]">+{{ repoDiff[group.repoId]!.added }}</span>
            <span class="ml-1 text-[var(--red)]">-{{ repoDiff[group.repoId]!.removed }}</span>
          </span>
          <button class="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground group-hover/hdr:block" title="New thread in this project" @click.stop="repoById(group.repoId) && pickProject(repoById(group.repoId)!, false)"><PhPlus :size="13" /></button>
        </div>
        <TransitionGroup v-if="!isCollapsed(group)" tag="div" :css="false" @leave="onRowLeave">
          <div v-for="(row, i) in group.rows" :key="rowKey(row)" :data-row-key="rowKey(row)" :data-chat="row.tab.chatId ?? undefined">
            <div v-if="group.needs && i === 0" class="sb-inbox-label">Needs you</div>
            <div v-else-if="group.needs && i === group.needs && group.repoId === INBOX" class="sb-inbox-label !text-[var(--blue)]">Unread</div>
            <div v-else-if="group.needs && i === group.needs" class="sb-inbox-sep" />
            <div
              v-if="group.repoId >= 0 && i >= group.needs && row.ws.parent_id && (i === group.needs || row.ws.id !== group.rows[i - 1]?.ws.id)"
              class="group/wt mt-1.5 flex min-w-0 items-center gap-1.5 px-2.5 pb-0.5 text-[11px] text-muted-foreground"
              :title="row.ws.path"
              @contextmenu.prevent.stop="openRowMenu(row.ws, null, $event)"
            >
              <PhGitBranch :size="11" class="shrink-0" />
              <span class="min-w-0 flex-1 truncate">{{ row.ws.worktree_branch || row.ws.name }}</span>
              <button class="hidden shrink-0 rounded p-0.5 hover:text-foreground group-hover/wt:block" title="New thread in this worktree" @click.stop="pickProject(row.ws, false)"><PhPlus :size="12" /></button>
              <button class="hidden shrink-0 rounded p-0.5 hover:text-foreground group-hover/wt:block" title="Worktree actions" aria-label="Worktree actions" @click.stop="openRowMenu(row.ws, null, $event)"><PhDotsThree :size="12" weight="bold" /></button>
            </div>
            <div
              class="sb-row group relative mt-px flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-[7px]"
              :class="[isActiveRow(row) && 'sb-row-active', row.tab.isAgent && `agent-state-${attentionState(row)}`, rowRecedes(row.tab.status, isActiveRow(row)) && 'sb-recede', swipe.live && swipe.key === rowKey(row) && 'sb-swiping']"
              :style="swipe.key === rowKey(row) ? { transform: `translateX(${-swipe.dx}px)` } : undefined"
              @click="onRowClick(row)"
              @contextmenu.prevent.stop="openRowMenu(row.ws, row.tab, $event)"
              :draggable="row.tab.chatId != null"
              @dragstart="onThreadDragStart(row, $event)"
              @wheel="onRowWheel(row, $event)"
              @pointerdown="onRowPointerDown(row, $event)"
              @pointermove="moveLongPress"
              @pointerup="cancelLongPress"
              @pointercancel="cancelLongPress"
              :title="chatRecapOf(row.tab.chatId) || undefined"
              @mouseenter="scheduleHoverCard(hoverInfoFromRow(row), $event)"
              @mouseleave="cancelHoverCard"
            >
              <kbd v-if="jumpHints && jumpIndex(row) >= 0" class="sb-jump-hint">⌘{{ jumpIndex(row) + 1 }}</kbd>
              <!-- In the Inbox the row stands for its project (the group header is gone): its icon / tile. -->
              <template v-if="group.repoId < 0">
                <img v-if="store.icons[row.ws.parent_id ?? row.ws.id]" :src="store.icons[row.ws.parent_id ?? row.ws.id]" class="h-[16px] w-[16px] shrink-0 rounded-[4px] object-cover" />
                <span v-else class="sb-repo-tile !h-[16px] !w-[16px] !text-[9px]" :style="{ background: repoColor(row.ws.parent_id ?? row.ws.id) }">{{ (repoById(row.ws.parent_id ?? row.ws.id)?.name ?? '?').slice(0, 1).toUpperCase() }}</span>
              </template>
              <PhCrown v-else-if="row.tab.chatId != null && childrenOfChat(row.tab.chatId).length" :size="14" weight="fill" class="shrink-0 text-[var(--yellow)]" />
              <PhGitBranch v-else-if="row.ws.parent_id" :size="14" class="shrink-0 text-muted-foreground" />
              <component v-else-if="row.tab.agentIcon" :is="agentIconComp(row.tab.agentIcon)" :size="14" class="shrink-0 text-[#E0876A]" />
              <PhChatCenteredText v-else-if="row.tab.isChat" :size="14" class="shrink-0 text-muted-foreground" />
              <PhTerminal v-else :size="14" class="shrink-0 text-muted-foreground" />
              <PhPushPin v-if="isChatPinned(row.tab.chatId)" :size="11" weight="fill" class="shrink-0 text-muted-foreground" title="Pinned" />
              <PhMoon v-if="chatIsAsleep(row.tab.chatId)" :size="11" weight="fill" class="shrink-0 text-muted-foreground opacity-70" title="Sleeping — sending a message wakes it" />
              <input
                v-if="editingTab?.wsId === row.ws.id && editingTab?.tabId === row.tab.id"
                v-model="editingTabTitle"
                class="ws-term-rename-input m-0 w-full min-w-0 flex-1 border-0 border-b border-accent bg-transparent p-0 text-[13.5px] text-foreground outline-none"
                @blur="commitTabRename"
                @keydown.enter.prevent="commitTabRename"
                @keydown.esc.prevent="cancelTabRename"
                @click.stop
              />
              <span v-else class="min-w-0 flex-1 truncate text-[13.5px]" :class="isActiveRow(row) ? 'font-medium text-foreground' : 'text-foreground/90'" @dblclick.stop="startTabRename(row.ws.id, row.tab)">{{ row.tab.title }}</span>
              <span v-if="group.repoId < 0" class="max-w-[40%] shrink-0 truncate text-[11px] text-muted-foreground group-hover:hidden">{{ repoById(row.ws.parent_id ?? row.ws.id)?.name }}</span>
              <span v-if="row.tab.chatId != null && childrenOfChat(row.tab.chatId).length" class="flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-0.5 text-[11.5px] text-secondary-foreground hover:bg-hover hover:text-foreground" :title="`${childrenOfChat(row.tab.chatId).length} sub-agents — open in the Right Panel`" @click.stop="openSubagent(childrenOfChat(row.tab.chatId)[0].id, row)"><PhUsersThree :size="12" />{{ childrenOfChat(row.tab.chatId).length }}</span>
              <span class="flex shrink-0 items-center gap-1 text-[11.5px] tabular-nums group-hover:hidden" :class="statusClass(row.tab.status)">
                <span v-if="waitingOn(row)" title="Hibernating until its sub-agents finish">Waiting on {{ waitingOn(row) }}</span>
                <PhWarningCircle v-else-if="attentionState(row) === 'needs-input'" :size="11" weight="fill" class="text-[var(--yellow)]" />
                <PhCheck v-else-if="attentionState(row) === 'done-unread' && saidDone(row)" :size="12" weight="bold" class="text-[var(--green)]" title="Done — nothing needed from you" />
                <span v-else-if="attentionState(row) === 'done-unread'" class="h-[7px] w-[7px] rounded-full bg-[var(--blue)]" title="Unread reply" />
                <span v-else-if="row.tab.status === 'running'" class="sb-spark">{{ spinnerFrame }}</span>
                <span v-if="!waitingOn(row) && row.tab.status !== 'running' && attentionState(row) !== 'done-unread'">{{ statusText(row) }}</span>
              </span>
              <span class="sb-hover-acts hidden shrink-0 items-center gap-0.5 group-hover:flex">
                <button class="sb-row-act" title="Archive" @click.stop="toggleSettled(row.tab, row.ws.id)"><PhArchive :size="12" /></button>
                <button class="sb-row-act hover:!text-destructive" title="Delete thread" @click.stop="deleteThread(row.ws.id, row.tab)"><PhX :size="11" weight="bold" /></button>
              </span>
              <!-- Touch has no hover and no right click: this opens the same menu. -->
              <button class="sb-row-more sb-row-act" title="More" aria-label="Thread actions" @click.stop="openRowMenu(row.ws, row.tab, $event)"><PhDotsThree :size="16" weight="bold" /></button>
              <!-- The space a left swipe uncovers (the row is translated, so left:100% is that space). -->
              <div v-if="swipe.key === rowKey(row)" class="sb-swipe-bg" :class="swipePast && 'is-past'" :style="{ width: `${swipe.dx}px` }"><PhArchive :size="14" /></div>
            </div>
            <!-- Recap and sub-agents live in the hover card and the Right Panel's
                 Agents; the row keeps one line (the sub-agent count chip stays). -->
          </div>
        </TransitionGroup>
      </div>
      </TransitionGroup>

      <div v-if="!allRows.length" class="m-2 rounded-lg border border-dashed border-border/60 px-5 py-7 text-center text-[11.5px] leading-[1.7] text-muted-foreground">
        <template v-if="store.workspaces.length === 0">No projects.<br />Open a folder to start.</template>
        <template v-else-if="active">No threads here yet.<br />Start one above.</template>
        <template v-else>Nothing open.<br />Pick a project up top.</template>
      </div>


    </div>

    <!-- Paired browser only: says so when the link to the Mac is down. -->
    <LinkStatus class="mx-2 mb-1 self-start" />
    <!-- Docked at the foot: Snoozed, then Archived (Working moved up top). -->
    <div v-if="dockedSections.length || archiveItems.length" class="flex max-h-[45%] shrink-0 flex-col overflow-y-auto border-t border-border px-2 pb-1.5 pt-0.5" @scroll="cancelHoverCard">
      <div
        v-for="sec in dockedSections"
        :key="sec.key"
      >
        <button class="section-header !mx-0 !w-full" :data-flight-target="sec.key" @click="toggleShelf(sec.key)">
          {{ sec.label }}
          <span class="opacity-60">{{ sec.count }}</span>
          <PhCaretRight :size="9" weight="bold" class="shrink-0 transition-transform" :class="shelfOpen(sec.key) && 'rotate-90'" />
        </button>
        <div>
          <div
            v-for="row in sec.rows"
            :key="rowKey(row)"
            class="sb-row group cursor-pointer rounded-lg px-2.5 py-[5px]"
            :class="[isActiveRow(row) && 'sb-row-active', 'text-muted-foreground opacity-60 transition-opacity hover:opacity-100']"
            @click="onRowClick(row)"
            @contextmenu.prevent.stop="openRowMenu(row.ws, row.tab, $event)"
            @pointerdown="startLongPress(row, $event)"
            @pointermove="moveLongPress"
            @pointerup="cancelLongPress"
            @pointercancel="cancelLongPress"
            @mouseenter="scheduleHoverCard(hoverInfoFromRow(row), $event)"
            @mouseleave="cancelHoverCard"
          >
            <div class="flex items-center gap-1.5">
              <component :is="row.tab.agentIcon ? agentIconComp(row.tab.agentIcon) : row.tab.isChat ? PhChatCenteredText : PhTerminal" :size="10" class="shrink-0" />
              <span class="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[11.5px]">{{ row.tab.title }}</span>
              <component :is="prGlyphOf(row.tab.chatId)!.icon" v-if="prGlyphOf(row.tab.chatId)" :size="10" class="shrink-0" :class="prGlyphOf(row.tab.chatId)!.cls" :title="prGlyphOf(row.tab.chatId)!.title" />
              <span v-if="snoozedUntilOf(row.tab.chatId)" class="flex shrink-0 items-center gap-0.5 text-[10px] tabular-nums" :title="`Snoozed until ${new Date(snoozedUntilOf(row.tab.chatId)).toLocaleString()}`">
                <PhAlarm :size="10" />{{ formatWakeTime(snoozedUntilOf(row.tab.chatId), Date.now()) }}
              </span>
              <!-- Same visibility-in-one-grid-cell trick as the live rows: no hover jump. -->
              <span class="grid shrink-0 justify-items-end">
                <button
                  class="sb-unsettle invisible flex items-center self-center rounded p-0.5 text-muted-foreground transition-colors [grid-area:1/1] hover:bg-hover hover:text-foreground group-hover:visible"
                  :title="sec.key === 'snoozed' ? 'Unsnooze' : 'Move back to active'"
                  @click.stop="sec.key === 'snoozed' ? chats.snooze(row.tab.chatId!, 0) : toggleSettled(row.tab, row.ws.id)"
                >
                  <PhArrowCounterClockwise :size="11" weight="bold" />
                </button>
              </span>
            </div>
            <div class="mt-[2px] flex items-center gap-1.5 pl-[15px]">
              <img v-if="repoIcon(row.ws)" :src="repoIcon(row.ws)!" class="h-2.5 w-2.5 shrink-0 rounded-[2px] object-cover" />
              <PhFolder v-else :size="9" weight="fill" class="shrink-0 text-accent/80" />
              <span class="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[9.5px] opacity-70" :title="row.ws.name">{{ repoName(row.ws) }}</span>
              <span v-if="git.prByWs[row.ws.id]" class="shrink-0 text-[9px] tabular-nums">#{{ git.prByWs[row.ws.id]!.number }}</span>
            </div>
          </div>
        </div>
      </div>
      <!-- Archived: settled + archived threads of every project, newest first. -->
      <div v-if="archiveItems.length">
        <button class="section-header !mx-0 !w-full" data-flight-target="archived" @click="toggleShelf('settled')">
          Archived
          <span class="opacity-60">{{ archiveItems.length }}</span>
          <PhCaretRight :size="9" weight="bold" class="shrink-0 transition-transform" :class="shelfOpen('settled') && 'rotate-90'" />
          <span
            role="button"
            class="ml-auto rounded p-0.5 text-muted-foreground hover:bg-hover hover:text-foreground"
            title="Delete all archived threads (pinned ones are kept; Undo for 8 s)"
            @click.stop="deleteAllSettled"
          >
            <PhTrash :size="10" />
          </span>
        </button>
        <template v-if="shelfOpen('settled')">
          <template v-for="g in archiveGroups" :key="g.repoId">
          <button
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-[5px] text-muted-foreground hover:bg-hover hover:text-foreground"
            @click="toggleArchiveGroup(g.repoId)"
          >
            <img v-if="repoIcon(g.ws)" :src="repoIcon(g.ws)!" class="h-[14px] w-[14px] shrink-0 rounded-[3px] object-cover" />
            <span v-else class="sb-repo-tile !h-[14px] !w-[14px] !text-[8px]" :style="{ background: repoColor(g.repoId) }">{{ repoName(g.ws).slice(0, 1).toUpperCase() }}</span>
            <span class="min-w-0 truncate text-[12px]">{{ repoName(g.ws) }}</span>
            <span class="text-[10px] tabular-nums opacity-60">{{ g.items.length }}</span>
            <PhCaretRight :size="9" weight="bold" class="ml-auto shrink-0 transition-transform" :class="archiveGroupOpen(g) && 'rotate-90'" />
          </button>
          <div
            v-for="it in archiveGroupOpen(g) ? g.items : []"
            :key="it.key"
            class="sb-row group flex cursor-pointer items-center gap-2 rounded-lg py-[5px] pl-[30px] pr-2.5 text-muted-foreground opacity-70 transition-opacity hover:opacity-100"
            :class="it.row && isActiveRow(it.row) && 'sb-row-active'"
            :title="it.title"
            @click="openArchived(it)"
            @contextmenu.prevent.stop="it.row && openRowMenu(it.row.ws, it.row.tab, $event)"
          >
            <span class="min-w-0 flex-1 truncate text-[12px]">{{ it.title }}</span>
            <span class="shrink-0 text-[10px] tabular-nums group-hover:hidden">{{ ago(it.ts) }}</span>
            <span class="hidden shrink-0 items-center gap-0.5 group-hover:flex">
              <button class="rounded p-0.5 hover:bg-hover hover:text-foreground" title="Bring back" @click.stop="restoreArchived(it)"><PhArrowCounterClockwise :size="11" weight="bold" /></button>
              <button class="rounded p-0.5 hover:bg-hover hover:!text-destructive" title="Delete (Undo for 8 s)" @click.stop="deleteArchived(it)"><PhTrash :size="11" /></button>
            </span>
          </div>
          </template>
        </template>
      </div>
    </div>

    <!-- App + provider update banners, docked above the toasts (Ghostex keeps
         its notices in the sidebar, not floating over the work). -->
    <div class="flex shrink-0 flex-col gap-1 px-2 pb-1.5 empty:hidden">
      <UpdateBanner docked />
      <ProviderUpdateBanner docked />
    </div>
    <!-- Toasts docked above the bottom bar (toastPosition "sidebar"), t3code-style. -->
    <!-- Same quiet row as the update notices above, so a running op reads as one more notice. -->
    <TransitionGroup v-if="ui.toastPosition === 'sidebar'" tag="div" name="sb-toast" class="flex shrink-0 flex-col gap-1 px-2 empty:hidden [&:not(:empty)]:pb-1.5">
      <div
        v-for="t in notif.toasts"
        :key="t.id"
        class="sb-notice"
        role="button"
        :title="t.body ? `${t.title} — ${t.body}` : t.title"
        @click="notif.dismiss(t.id)"
      >
        <PhCircleNotch v-if="t.type === 'pending'" :size="15" class="shrink-0 animate-spin text-muted-foreground" />
        <PhWarningCircle v-else-if="t.type === 'error'" :size="15" weight="fill" class="shrink-0 text-destructive" />
        <PhCheckCircle v-else-if="t.type === 'done'" :size="15" weight="fill" class="shrink-0 text-success" />
        <PhInfo v-else :size="15" weight="fill" class="shrink-0 text-accent" />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[12.5px] text-foreground">{{ t.title }}</span>
          <span v-if="t.body" class="block truncate text-[11px] text-muted-foreground">{{ t.body }}</span>
        </span>
        <button v-if="t.action" class="shrink-0 rounded px-1.5 text-[12px] font-semibold text-accent hover:bg-hover" @click.stop="notif.runAction(t.id)">{{ t.action.label }}</button>
        <button v-if="t.type !== 'pending'" class="sb-notice-x" title="Dismiss" @click.stop="notif.dismiss(t.id)"><PhX :size="11" /></button>
      </div>
    </TransitionGroup>

    <!-- Bottom bar: what the vertical ActivityBar used to hold -->
    <div class="flex shrink-0 items-center gap-0.5 border-t border-border px-1.5 py-1">
      <button class="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground active:scale-90" data-keyhint="settings" title="Settings (⌘,)" @click="ui.openSettings()"><PhGear :size="14" /></button>
      <button
        class="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground active:scale-90"
        :disabled="!active"
        :class="!active && 'opacity-35'"
        title="Git manager"
        @click="active && openGitTab(active)"
      ><PhGitBranch :size="14" /></button>
      <button
        class="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground active:scale-90"
        :class="ui.mode === 'dashboard' && 'bg-accent/12 text-accent'"
        title="Dashboard"
        @click="ui.toggleDashboard()"
      ><PhSquaresFour :size="14" /></button>
      <span class="flex-1" />
      <PlanUsageIndicator />
      <div class="relative" ref="scriptsEl">
        <button
          class="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground active:scale-90"
          :class="[scriptsOpen && 'bg-hover text-foreground', !active && 'opacity-35']"
          :disabled="!active"
          title="Run a script"
          @click.stop="scriptsOpen = !scriptsOpen"
        ><PhPlayCircle :size="14" /></button>
      </div>
    </div>
  </aside>

  <!-- Dialogs teleported to body to escape backdrop-filter stacking context -->
  <Teleport to="body">
    <!-- Scripts popover -->
    <div
      v-if="scriptsOpen"
      class="fixed z-[1000] min-w-[240px] max-w-[420px] rounded-lg border border-border bg-[var(--bg-dropdown)] p-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.55)]"
      :style="scriptsMenuStyle"
      @click.stop
    >
      <div class="px-2 pb-1.5 pt-1 text-[10px] font-semibold tracking-wide text-muted-foreground">Run script</div>
      <button
        v-for="sc in scripts"
        :key="sc.id"
        class="flex w-full items-center gap-2 rounded-[5px] bg-transparent px-2 py-1.5 text-left text-foreground hover:bg-accent/12 disabled:cursor-default disabled:opacity-40"
        :disabled="!scriptsStore.commandLine(sc)"
        :title="scriptsStore.commandLine(sc) || 'No steps'"
        @click="runScript(sc)"
      >
        <span class="h-2 w-2 shrink-0 rounded-full" :style="{ background: sc.color || '#60a5fa' }" />
        <span class="shrink-0 text-xs font-medium">{{ sc.name }}</span>
        <code class="ml-auto truncate font-mono text-[10.5px] text-muted-foreground">{{ scriptsStore.commandLine(sc) || "—" }}</code>
      </button>
      <div v-if="scripts.length === 0" class="px-2 py-1.5 text-[11px] text-muted-foreground">
        No scripts. Add some in Settings → Scripts.
      </div>
    </div>
    <!-- Row hover card: full thread details, shown after a short hover delay.
         Shared by live/settled/archived rows via hoverInfoFrom{Row,Archived}. -->
    <div
      v-if="hoverInfo"
      class="pointer-events-none fixed z-[900] w-64 max-w-[calc(100vw-16px)] rounded-lg border border-border bg-[var(--bg-dropdown)] p-2.5 shadow-[0_14px_36px_rgba(0,0,0,0.55)]"
      :style="hoverStyle"
    >
      <div class="mb-1.5 wrap-break-word text-[11px] font-semibold leading-[1.4] text-foreground">{{ hoverInfo.title }}</div>
      <div class="grid gap-1 text-[10.5px] text-muted-foreground">
        <div class="flex min-w-0 items-center gap-1.5">
          <img v-if="repoIcon(hoverInfo.ws)" :src="repoIcon(hoverInfo.ws)!" class="h-3 w-3 shrink-0 rounded-[3px] object-cover" />
          <PhFolder v-else :size="11" weight="fill" class="shrink-0 text-accent/80" />
          <span class="min-w-0 truncate text-foreground/80">{{ repoName(hoverInfo.ws) }}</span>
        </div>
        <div class="min-w-0 truncate font-mono text-[9.5px] text-muted-foreground" :title="hoverInfo.ws.path">{{ hoverInfo.ws.path }}</div>
        <div v-if="branchOf(hoverInfo.ws) || hoverInfo.branch" class="flex min-w-0 items-center gap-1.5">
          <PhGitBranch :size="11" class="shrink-0" />
          <span class="min-w-0 truncate font-mono text-foreground/80">{{ branchOf(hoverInfo.ws) || hoverInfo.branch }}</span>
        </div>
        <!-- Only worth saying when the checkout moved under the thread. -->
        <div v-if="hoverInfo.branch && branchOf(hoverInfo.ws) && hoverInfo.branch !== branchOf(hoverInfo.ws)" class="flex min-w-0 items-center gap-1.5">
          <PhGitBranch :size="11" class="shrink-0 opacity-50" />
          <span class="min-w-0 truncate font-mono text-[9.5px] opacity-70">started on {{ hoverInfo.branch }}</span>
        </div>
        <div v-if="hoverInfo.model" class="flex min-w-0 items-center gap-1.5">
          <PhRobot :size="11" class="shrink-0" />
          <span class="min-w-0 truncate text-foreground/80">{{ hoverInfo.model }}</span>
        </div>
        <div v-if="(hoverInfo.leafCount ?? 1) > 1" class="flex min-w-0 items-center gap-1.5">
          <PhTerminal :size="11" class="shrink-0" />
          <span class="truncate text-foreground/80">{{ hoverInfo.leafCount }} panes running</span>
        </div>
        <div v-if="(hoverInfo.round ?? 0) > 0" class="flex min-w-0 items-center gap-1.5">
          <PhArrowCounterClockwise :size="11" class="shrink-0" />
          <span class="truncate text-foreground/80">{{ hoverInfo.round }} {{ hoverInfo.round === 1 ? "turn" : "turns" }} sent</span>
        </div>
        <div class="flex min-w-0 items-center gap-1.5">
          <span class="truncate">Last activity {{ ago(hoverInfo.ts) }}</span>
        </div>
        <div v-if="hoverInfo.sessionId" class="min-w-0 truncate font-mono text-[9.5px] text-muted-foreground" :title="hoverInfo.sessionId">{{ hoverInfo.sessionId }}</div>
        <div v-if="ui.debugIds && hoverInfo.debugId" class="min-w-0 truncate font-mono text-[9.5px] text-muted-foreground">{{ hoverInfo.debugId }}</div>
        <div
          v-if="git.prByWs[hoverInfo.ws.id]"
          class="flex min-w-0 items-center gap-1.5"
          :class="prClass(git.prByWs[hoverInfo.ws.id]!)"
        >
          <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
          <span class="truncate">{{ prTitle(git.prByWs[hoverInfo.ws.id]!) }}</span>
        </div>
        <div
          v-if="hoverInfo.status && hoverInfo.status !== 'idle'"
          class="flex min-w-0 items-center gap-1.5"
          :class="statusClass(hoverInfo.status)"
        >
          <span class="status-dot" :class="`status-${hoverInfo.status}`" />
          <span class="truncate">{{ statusLabel(hoverInfo.status) }}</span>
        </div>
      </div>
    </div>

    <!-- Row context menu -->
    <div
      v-if="rowMenu"
      class="fixed z-[1000] w-[196px] rounded-lg border border-border bg-[var(--bg-dropdown)] p-1 shadow-[0_14px_36px_rgba(0,0,0,0.55)]"
      :style="rowMenuStyle"
      @click.stop
    >
      <template v-if="rowMenu.tab">
        <button class="menu-item" @click="withMenu((ws, tab) => startTabRename(ws.id, tab!))">Rename tab…</button>
        <button v-if="canOpenWindows()" class="menu-item" @click="withMenu((ws, tab) => termTabs.popOut(ws.id, tab!.id))">Open in window</button>
        <button v-if="rowMenu.tab.isChat" class="menu-item" @click="withMenu((ws, tab) => regenerateTitle(ws, tab!))">Regenerate title</button>
        <button v-if="rowMenu.tab.chatId != null" class="menu-item" @click="withMenu((_ws, tab) => copyThreadRef(tab!))">Copy thread reference</button>
        <button v-if="rowMenu.tab.chatId != null" class="menu-item" @click="withMenu((_ws, tab) => toggleChatPin(tab!.chatId!))">
          <PhPushPin :size="15" class="mr-1.5 shrink-0" :weight="isChatPinned(rowMenu.tab.chatId) ? 'fill' : 'regular'" />
          {{ isChatPinned(rowMenu.tab.chatId) ? "Unpin thread" : "Pin thread to top" }}
        </button>
        <button class="menu-item" @click="withMenu((ws, tab) => toggleSettled(tab!, ws.id))">
          {{ rowMenu.tab.settled ? "Bring back" : "Archive" }}
        </button>
        <!-- t3code's mark-unread: rewinds the shared receipt to just before the last turn ended. -->
        <button v-if="rowMenu.tab.chatId != null && rowMenu.tab.status !== 'review' && rowMenu.tab.status !== 'running'" class="menu-item" @click="withMenu((_ws, tab) => void invoke('seen_mark_unread', { key: `chat:${tab!.chatId}` }).catch(() => {}))">
          Mark unread
        </button>
        <template v-if="rowMenu.tab.isChat && rowMenu.tab.chatId != null">
          <button v-if="snoozedUntilOf(rowMenu.tab.chatId)" class="menu-item" @click="withMenu((_ws, tab) => chats.snooze(tab!.chatId!, 0))">
            <PhAlarm :size="15" class="mr-1.5 shrink-0" />Unsnooze
          </button>
          <button class="menu-item" @click="snoozeMenuOpen = !snoozeMenuOpen">
            <PhAlarm :size="15" class="mr-1.5 shrink-0" />Snooze
            <PhCaretDown :size="9" weight="bold" class="ml-auto shrink-0 transition-transform" :class="!snoozeMenuOpen && '-rotate-90'" />
          </button>
          <template v-if="snoozeMenuOpen">
            <button
              v-for="preset in snoozePresets(Date.now())"
              :key="preset.label"
              class="menu-item !pl-7"
              @click="withMenu((ws, tab) => { flyIfOpen(ws.id, tab!, 'snoozed'); chats.snooze(tab!.chatId!, preset.until); })"
            >
              {{ preset.label }}
            </button>
          </template>
        </template>
        <button class="menu-item" @click="withMenu((ws, tab) => closeTab(ws.id, tab!))">Close tab</button>
        <button class="menu-item !text-destructive hover:!bg-destructive/10" @click="withMenu((ws, tab) => deleteThread(ws.id, tab!))">{{ rowMenu.tab.isChat ? "Delete thread" : "Delete thread…" }}</button>
        <div class="menu-sep" />
      </template>
      <button class="menu-item" @click="withMenu(newChatSession)">New chat</button>
      <button class="menu-item" @click="withMenu(newTerminalTab)">New terminal</button>
      <button v-if="!rowMenu.ws.parent_id" class="menu-item" @click="withMenu(openWtDialog)">New worktree…</button>
      <div class="menu-sep" />
      <button v-if="!rowMenu.ws.parent_id" class="menu-item" @click="withMenu(startRename)">Rename project…</button>
      <button v-if="!rowMenu.ws.parent_id" class="menu-item" @click="withMenu((ws) => togglePin(ws.id))">
        <PhPushPin :size="15" class="mr-1.5 shrink-0" :weight="isPinned(rowMenu.ws.id) ? 'fill' : 'regular'" />
        {{ isPinned(rowMenu.ws.id) ? "Unpin project" : "Pin project to top" }}
      </button>
      <button class="menu-item" @click="withMenu((ws) => toggleArchived(ws.id))">
        <PhArchive :size="15" class="mr-1.5 shrink-0" />
        {{ isArchived(rowMenu.ws.id) ? "Unarchive" : "Archive" }}
      </button>
      <button v-if="isOpened(rowMenu.ws.id)" class="menu-item" @click="withMenu((ws) => store.closeWorkspace(ws.id))">Close project</button>
      <button class="menu-item" @click="withMenu(copyPath)">Copy path</button>
      <button class="menu-item" @click="withMenu((ws) => (ui.projectConfigId = ws.parent_id ?? ws.id))">
        <PhGear :size="15" class="mr-1.5 shrink-0" />
        Project settings…
      </button>
      <!-- Tags of the row's repo, edited in place (worktree/thread rows edit their repo's). -->
      <div class="menu-sep" />
      <div class="px-2.5 pb-1 pt-1">
        <div class="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"><PhTag :size="11" />Tags</div>
        <ProjectTagsEditor :ws-id="rowMenu.ws.id" />
      </div>
      <!-- Every worktree of the repo, also the ones with no thread (the list
           above shows a worktree only through its threads). -->
      <template v-if="!rowMenu.ws.parent_id && store.worktreesByParent[rowMenu.ws.id]?.length">
        <div class="menu-sep" />
        <div class="px-2.5 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Worktrees</div>
        <div class="max-h-[220px] overflow-y-auto">
          <button
            v-for="wt in store.worktreesByParent[rowMenu.ws.id]"
            :key="wt.id"
            class="menu-item group/wtm"
            :title="wt.path"
            @click="withMenu(() => (deleteTarget = wt))"
          >
            <PhGitBranch :size="13" class="mr-1.5 shrink-0" />
            <span class="min-w-0 flex-1 truncate">{{ wt.worktree_branch || wt.name }}</span>
            <PhTrash :size="13" class="ml-2 shrink-0 opacity-50 group-hover/wtm:text-destructive group-hover/wtm:opacity-100" />
          </button>
        </div>
      </template>
      <div class="menu-sep" />
      <button class="menu-item !text-destructive hover:!bg-destructive/10" @click="withMenu((ws) => (deleteTarget = ws))">{{ rowMenu.ws.parent_id ? "Delete worktree…" : "Delete…" }}</button>
    </div>

    <!-- Generic destructive confirm — window.confirm() is a silent no-op in the
         Wails webview (no native dialog delegate wired up), so any delete that
         needs a confirmation must go through this instead. -->
    <div class="fixed inset-0 z-[100] flex items-center justify-center bg-black/60" v-if="confirmDialog" @click.self="confirmDialog = null" @keydown.esc="confirmDialog = null">
      <div class="flex w-[380px] flex-col gap-3 rounded-[10px] border border-border bg-[var(--bg-dropdown)] p-5">
        <p class="text-[12.5px] leading-[1.6] text-foreground">{{ confirmDialog.message }}</p>
        <div class="flex justify-end gap-2">
          <button class="flex items-center gap-[5px] rounded-md border border-border bg-hover px-3.5 py-1.5 text-xs text-secondary-foreground hover:border-[#444] hover:text-foreground" @click="confirmDialog = null">Cancel</button>
          <button class="flex items-center gap-[5px] rounded-md border-0 bg-destructive px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90" v-focus @click="runConfirm">{{ confirmDialog.label ?? "Delete" }}</button>
        </div>
      </div>
    </div>

    <!-- Delete confirm — destructive: a worktree delete removes files from disk -->
    <div class="fixed inset-0 z-[100] flex items-center justify-center bg-black/60" v-if="deleteTarget" @click.self="deleteTarget = null" @keydown.esc="deleteTarget = null">
      <div class="flex w-[420px] flex-col gap-3 rounded-[10px] border border-border bg-[var(--bg-dropdown)] p-6">
        <h3 class="text-sm font-semibold text-foreground">
          Delete {{ deleteTarget!.parent_id ? "worktree" : "project" }} “{{ deleteTarget!.worktree_branch || deleteTarget!.name }}”?
        </h3>
        <p class="text-[11.5px] leading-[1.7] text-secondary-foreground">
          <template v-if="deleteTarget!.parent_id">
            Runs <code class="font-mono text-[11px]">git worktree remove</code> — <strong class="text-destructive">the directory on disk is deleted.</strong>
          </template>
          <template v-else>
            Removes it from Burrow{{ childCount(deleteTarget!.id)
              ? ` and deletes its ${childCount(deleteTarget!.id)} worktree director${childCount(deleteTarget!.id) === 1 ? "y" : "ies"} from disk`
              : "" }}. Your project folder itself stays untouched.
          </template>
        </p>
        <label v-if="deleteTarget!.parent_id" class="flex items-center gap-2 text-[11.5px] text-secondary-foreground">
          <input type="checkbox" v-model="deleteForce" /> Discard uncommitted changes (--force)
        </label>
        <label v-if="deleteTarget!.parent_id && deleteTarget!.worktree_branch" class="flex items-center gap-2 text-[11.5px] text-secondary-foreground">
          <input type="checkbox" v-model="deleteBranch" /> Also delete branch <code class="font-mono text-[11px]">{{ deleteTarget!.worktree_branch }}</code>
        </label>
        <p v-if="deleteError" class="whitespace-pre-wrap break-words text-[11px] text-destructive">{{ deleteError }}</p>
        <div class="flex justify-end gap-2">
          <button class="flex items-center gap-[5px] rounded-md border border-border bg-hover px-3.5 py-1.5 text-xs text-secondary-foreground hover:border-[#444] hover:text-foreground" @click="deleteTarget = null">Cancel</button>
          <button class="flex items-center gap-[5px] rounded-md border-0 bg-destructive px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:cursor-default disabled:opacity-50" v-focus @click="confirmDelete" :disabled="deleteBusy">
            {{ deleteBusy ? "Deleting…" : "Delete" }}
          </button>
        </div>
      </div>
    </div>

    <!-- Rename dialog -->
    <div class="fixed inset-0 z-[100] flex items-center justify-center bg-black/60" v-if="renameId !== null" @click.self="renameId = null">
      <div class="flex w-[400px] flex-col gap-3 rounded-[10px] border border-border bg-[var(--bg-dropdown)] p-6">
        <h3 class="text-sm font-semibold text-foreground">Rename workspace</h3>
        <input
          v-model="renameName"
          class="w-full rounded-md border border-border bg-base px-2.5 py-[7px] text-[13px] text-foreground outline-none focus:border-accent"
          placeholder="Workspace name"
          @keydown.enter="confirmRename"
          @keydown.esc="renameId = null"
          ref="renameInputEl"
        />
        <div class="flex justify-end gap-2">
          <button class="flex items-center gap-[5px] rounded-md border border-border bg-hover px-3.5 py-1.5 text-xs text-secondary-foreground hover:border-[#444] hover:text-foreground" @click="renameId = null">Cancel</button>
          <button class="flex items-center gap-[5px] rounded-md border-0 bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-dim disabled:cursor-default disabled:opacity-50" @click="confirmRename" :disabled="!renameName.trim()">Rename</button>
        </div>
      </div>
    </div>

    <!-- Name dialog -->
    <div class="fixed inset-0 z-[100] flex items-center justify-center bg-black/60" v-if="pendingPath" @click.self="pendingPath = ''">
      <div class="flex w-[400px] flex-col gap-3 rounded-[10px] border border-border bg-[var(--bg-dropdown)] p-6">
        <h3 class="text-sm font-semibold text-foreground">Name this workspace</h3>
        <p class="overflow-hidden text-ellipsis whitespace-nowrap rounded border border-border bg-base px-2 py-1.5 font-mono text-[11px] text-secondary-foreground">{{ pendingPath }}</p>
        <input
          v-model="pendingName"
          class="w-full rounded-md border border-border bg-base px-2.5 py-[7px] text-[13px] text-foreground outline-none focus:border-accent"
          placeholder="Workspace name"
          @keydown.enter="confirmCreate"
          @keydown.esc="pendingPath = ''"
          ref="nameInputEl"
        />
        <div class="flex justify-end gap-2">
          <button class="flex items-center gap-[5px] rounded-md border border-border bg-hover px-3.5 py-1.5 text-xs text-secondary-foreground hover:border-[#444] hover:text-foreground" @click="pendingPath = ''">Cancel</button>
          <button class="flex items-center gap-[5px] rounded-md border-0 bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-dim disabled:cursor-default disabled:opacity-50" @click="confirmCreate" :disabled="!pendingName.trim()">Create</button>
        </div>
      </div>
    </div>

    <!-- New worktree dialog -->
    <div class="fixed inset-0 z-[100] flex items-center justify-center bg-black/60" v-if="wtParent" @click.self="closeWtDialog">
      <div class="flex w-[400px] flex-col gap-3 rounded-[10px] border border-border bg-[var(--bg-dropdown)] p-6">
        <h3 class="text-sm font-semibold text-foreground">New worktree — {{ wtParent?.name }}</h3>
        <label class="-mb-1.5 text-[11px] font-semibold text-secondary-foreground">Branch</label>
        <input
          v-model="wtBranch"
          class="w-full rounded-md border border-border bg-base px-2.5 py-[7px] text-[13px] text-foreground outline-none focus:border-accent"
          placeholder="feature/my-branch"
          list="wt-base-branches"
          spellcheck="false"
          @keydown.enter="confirmWorktree"
          @keydown.esc="closeWtDialog"
          ref="wtBranchEl"
        />
        <label class="-mb-1.5 text-[11px] font-semibold text-secondary-foreground">Base branch <span class="font-normal text-muted-foreground">(only for a new branch)</span></label>
        <div class="relative">
          <input
            v-model="wtBase"
            class="w-full rounded-md border border-border bg-base px-2.5 py-[7px] text-[13px] text-foreground outline-none focus:border-accent"
            placeholder="Search branches — empty = current HEAD"
            spellcheck="false"
            @focus="wtBaseOpen = true"
            @blur="wtBaseOpen = false"
            @input="wtBaseOpen = true"
            @keydown.enter="confirmWorktree"
            @keydown.esc.stop="wtBaseOpen ? (wtBaseOpen = false) : closeWtDialog()"
          />
          <div
            v-if="wtBaseOpen && wtBaseMatches.length"
            class="absolute left-0 right-0 top-full z-10 mt-1 max-h-[200px] overflow-y-auto rounded-md border border-border bg-[var(--bg-dropdown)] py-1"
          >
            <button
              v-for="b in wtBaseMatches"
              :key="b"
              class="block w-full truncate px-2.5 py-1 text-left text-[12px] hover:bg-hover"
              :class="b === wtBase ? 'text-accent' : 'text-foreground'"
              @mousedown.prevent="wtBase = b; wtBaseOpen = false"
            >{{ b }}</button>
          </div>
        </div>
        <datalist id="wt-base-branches">
          <option v-for="b in wtLocalBranches" :key="b" :value="b" />
        </datalist>
        <p class="overflow-hidden text-ellipsis whitespace-nowrap rounded border border-border bg-base px-2 py-1.5 font-mono text-[11px] text-secondary-foreground">{{ wtTargetPath }}</p>
        <p v-if="wtError" class="whitespace-pre-wrap break-words text-[11px] text-destructive">{{ wtError }}</p>
        <div class="flex justify-end gap-2">
          <button class="flex items-center gap-[5px] rounded-md border border-border bg-hover px-3.5 py-1.5 text-xs text-secondary-foreground hover:border-[#444] hover:text-foreground" @click="closeWtDialog">Cancel</button>
          <button class="flex items-center gap-[5px] rounded-md border-0 bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-dim disabled:cursor-default disabled:opacity-50" @click="confirmWorktree" :disabled="!wtBranch.trim() || wtBusy">
            {{ wtBusy ? "Creating…" : "Create" }}
          </button>
        </div>
      </div>
    </div>

    <!-- Git manager — a full-screen surface like Settings, not a dialog: at panel
         scale the diff and file lists were unreadable. -->
    <div class="fixed inset-0 z-[1000] flex flex-col overflow-hidden bg-base [backdrop-filter:var(--blur-overlay,none)] [-webkit-backdrop-filter:var(--blur-overlay,none)]" v-if="gitDialogOpen">
      <div class="relative flex h-[52px] shrink-0 items-center justify-end border-b border-border bg-panel px-6">
        <div class="absolute left-1/2 flex -translate-x-1/2 items-center gap-2.5">
          <PhGitBranch :size="15" class="text-muted-foreground" />
          <span class="text-sm font-semibold text-foreground">Git</span>
        </div>
        <button class="flex rounded p-1 text-muted-foreground hover:bg-hover hover:text-foreground" title="Close (Esc)" @click="gitDialogOpen = false">
          <PhX :size="15" />
        </button>
      </div>
      <GitPanel size="lg" class="min-h-0 flex-1" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { threadRef, THREAD_DRAG_TYPE } from "@/lib/composerDom";
import LinkStatus from "@/components/LinkStatus.vue";
import { canOpenWindows as canOpenWindowsFn, openWindow } from "@/lib/windows";
import { ref, reactive, computed, shallowRef, nextTick, onMounted, onUnmounted, watch, inject } from "vue";
import {
  PhFolder,
  PhFolderPlus,
  PhCaretDown,
  PhArrowCounterClockwise,
  PhX,
  PhTerminal,
  PhRobot,
  PhPlus,
  PhGitBranch,
  PhGitPullRequest,
  PhGitMerge,
  PhChatCenteredText,
  PhGear,
  PhCircleNotch,
  PhCheckCircle,
  PhInfo,
  PhSquaresFour,
  PhPlayCircle,
  PhTrash,
  PhArchive,
  PhCheck,
  PhPushPin,
  PhTag,
  PhWarningCircle,
  PhFolders,
  PhCrown,
  PhUsersThree,
  PhMoon,
  PhDotsThree,
  PhAlarm,
  PhCaretRight,
  PhTray,
} from "@phosphor-icons/vue";
import GitPanel from "./GitPanel.vue";
import UpdateBanner from "./UpdateBanner.vue";
import StageBackdrop from "./StageBackdrop.vue";
import ProviderUpdateBanner from "./ProviderUpdateBanner.vue";
import PlanUsageIndicator from "./PlanUsageIndicator.vue";
import { pickDir } from "@/lib/pickPath";
import { invoke } from "@tauri-apps/api/core";
import { useWorkspaceStore, type Workspace } from "@/stores/workspace";
import { useTerminalTabsStore, type TabSummary } from "@/stores/terminalTabs";
import { chatAsleep, useClaudeChatsStore, type ClaudeSession } from "@/stores/claudeChats";
import { useUIStore } from "@/stores/ui";
import { router } from "@/router";
import { compact, isWeb } from "@/lib/viewport";
import { spinnerFrame } from "@/lib/spinner";
import { agentIconComp } from "@/lib/agentIcons";
import {
  getAgentAttentionState,
  type AgentAttentionState,
  type TermStatus,
} from "@/lib/terminalStatus";
import { useGitStore, type PrInfo } from "@/stores/git";
import { useNotificationsStore } from "@/stores/notifications";
import { isPinned, pinnedIds, togglePin, unpin } from "@/lib/pinnedWorkspaces";
import { moveProject, projectOrder } from "@/lib/projectOrder";
import { isChatPinned, toggleChatPin, unpinChat } from "@/lib/pinnedChats";
import { createPendingDeletes } from "@/lib/pendingDeletes";
import { isArchived, toggleArchived, forgetArchived } from "@/lib/archivedWorkspaces";
import {
  buildActivityRows,
  groupByRepo,
  parseShortstat,
  splitSections,
  groupDot,
  rowRecedes,
  stepWorkingShelf,
  routeRowOnly,
  EMPTY_WORKING_SHELF,
  type ActivityRow,
  needsYouFirst,
  nextNeedsYou,
  nextAfterArchive,
  liftInbox,
} from "@/lib/sidebarGroups";
import { useKeybindingsStore } from "@/stores/keybindings";
import { childrenOf, activeChatIdFor } from "@/stores/chatTree";
import { useChatAttentionStore } from "@/stores/chatAttention";
import { toggleTabSettled } from "@/lib/settledTabs";
import { archiveNotice, inboxZero } from "@/lib/archiveFlow";
import { flyToShelf } from "@/lib/archiveFlight";
import { formatWakeTime, snoozePresets } from "@/lib/snoozePresets";
import { getProjectSettings } from "@/lib/projectSettings";
import { allTags, filterRepoIds, liveFilter, loadFilter, saveFilter, tagColor, type ProjectFilter } from "@/lib/projectTags";
import ProjectTagsEditor from "@/components/ProjectTagsEditor.vue";


import { useScriptsStore, type Script } from "@/stores/scripts";


const store = useWorkspaceStore();
const termTabs = useTerminalTabsStore();
const canOpenWindows = canOpenWindowsFn;
const chats = useClaudeChatsStore();
const attention = useChatAttentionStore();
const snoozedUntilOf = (chatId: number | null | undefined) =>
  (chatId != null && chats.sessions.find((s) => s.id === chatId)?.snoozedUntil) || 0;
// Linked PR glyph (chatpr.go): state as last refreshed, no polling.
const PR_GLYPH = {
  open: { icon: PhGitPullRequest, cls: "text-success" },
  draft: { icon: PhGitPullRequest, cls: "text-muted-foreground" },
  merged: { icon: PhGitMerge, cls: "text-accent" },
  closed: { icon: PhGitPullRequest, cls: "text-destructive" },
} as const;
const prGlyphOf = (chatId: number | null | undefined) => {
  const s = chatId != null ? chats.sessions.find((c) => c.id === chatId) : undefined;
  return s?.prNumber && s.prState ? { ...PR_GLYPH[s.prState], title: `PR #${s.prNumber} ${s.prState}` } : null;
};
const chatIsAsleep = (chatId: number | null | undefined) => chatId != null && chatAsleep(chats.sessions.find((s) => s.id === chatId));
const chatRecapOf = (chatId: number | null | undefined) => (chatId != null && ui.chatRecaps ? chats.sessions.find((s) => s.id === chatId)?.recap : undefined);
const ui = useUIStore();
const git = useGitStore();
const notif = useNotificationsStore();
const keys = useKeybindingsStore();
const scriptsStore = useScriptsStore();

const active = computed(() => store.active);
const activeRepo = computed(() =>
  active.value ? repoById(active.value.parent_id ?? active.value.id) ?? null : null,
);

function repoById(id: number): Workspace | undefined {
  return store.topLevel.find((w) => w.id === id);
}
function repoName(ws: Workspace): string {
  return repoById(ws.parent_id ?? ws.id)?.name ?? ws.name;
}
function repoIcon(ws: Workspace): string | undefined {
  return store.icons[ws.parent_id ?? ws.id];
}
/** A worktree shows its own branch; a repo shows whatever the 60s sweep saw. */
function branchOf(ws: Workspace): string {
  return ws.worktree_branch || git.branchByWs[ws.id] || "";
}
function isOpened(id: number): boolean {
  return store.opened.some((w) => w.id === id);
}
function childCount(id: number): number {
  return (store.worktreesByParent[id] || []).length;
}

// ── the feed ─────────────────────────────────────────────────────────────────
// One filter at a time — a project or a tag — remembered across restarts.
// A filter whose project/tag is gone reads as "all" (liveFilter), not cleared,
// so it survives the moment before workspaces load.
const FILTER_KEY = "burrow.sidebar.filter";
const filter = ref<ProjectFilter>(loadFilter(FILTER_KEY));
watch(filter, (f) => saveFilter(FILTER_KEY, f));
const activeFilter = computed(() => liveFilter(filter.value, store.workspaces));
const filterRepoIdSet = computed(() => filterRepoIds(activeFilter.value, store.workspaces));
const filterTags = computed(() => allTags(store.workspaces));
const filterOpen = ref(false);
const filterEl = ref<HTMLElement>();
const filterMenuStyle = ref<Record<string, string>>({});

watch(filterOpen, (open) => {
  if (open && filterEl.value) {
    const r = filterEl.value.getBoundingClientRect();
    filterMenuStyle.value = { left: `${r.left + 6}px`, top: `${r.bottom - 4}px`, width: `${r.width - 12}px` };
  }
});

const filterRepos = computed(() =>
  [...store.topLevel].sort((a, b) => Number(isArchived(a.id)) - Number(isArchived(b.id))),
);

// Chats deleted inside their undo window are hidden here, not gone yet.
const pendingDeletes = createPendingDeletes();
// A paired browser mounts only the active workspace's Terminal (App.vue's
// mountedWorkspaces), so only that one mirrors its tabs. Every other project's
// threads come straight from the chats table; a row's id is -chatId, which
// selectTab routes through the `?chat=` deep link.
// ponytail: chat threads only — an unmounted workspace's PTY tabs stay unlisted.
function chatRowsFor(wsId: number): TabSummary[] {
  return chats.sessions
    .filter((s) => s.workspaceId === wsId && !s.parentChatId && s.kind !== "side" && !s.archivedAt)
    .map((s) => ({ id: -s.id, title: s.title, isAgent: false, isChat: true, busy: false, status: s.status ?? "idle", chatId: s.id, settled: chats.isSettled(s), model: s.model, branch: s.branch }));
}
const visibleTabsByWs = computed(() => {
  const src: Record<number, TabSummary[]> = { ...termTabs.tabsByWs };
  if (isWeb) for (const w of store.workspaces) if (!src[w.id]) src[w.id] = chatRowsFor(w.id);
  // One row per chat: a chat with tabs in two Terminals (a stale one, a moved
  // chat's old workspace) shows once — in the workspace that owns it, else the first.
  const owner = (chatId: number) => chats.sessions.find((x) => x.id === chatId)?.workspaceId;
  const homeOf = new Map<number, number>();
  for (const [ws, tabs] of Object.entries(src)) {
    for (const t of tabs) {
      if (t.chatId == null) continue;
      const cur = homeOf.get(t.chatId);
      if (cur === undefined || (Number(ws) === owner(t.chatId) && cur !== owner(t.chatId))) homeOf.set(t.chatId, Number(ws));
    }
  }
  const out: Record<number, TabSummary[]> = {};
  for (const [ws, tabs] of Object.entries(src)) {
    out[Number(ws)] = tabs.filter((t) => t.chatId == null || (homeOf.get(t.chatId) === Number(ws) && !pendingDeletes.isHidden(t.chatId)));
  }
  return out;
});

// t3code's stable order: a row keeps the place it got when it entered the live
// list; activity and status never move it. Leaving (settle / snooze) drops the
// anchor, so coming back lands on top again (t3code's unsettledAt).
// ponytail: in-memory — a reload re-anchors by recency, once.
const anchors = new Map<string, number>();
function anchorAt(row: ActivityRow): number {
  const key = rowKey(row);
  if (row.tab.settled || snoozedUntilOf(row.tab.chatId) > 0) {
    anchors.delete(key);
    return row.ts;
  }
  let at = anchors.get(key);
  if (at === undefined) anchors.set(key, (at = row.ts));
  return at;
}

const feed = computed(() =>
  buildActivityRows({
    openedWorkspaces: isWeb ? store.workspaces : store.opened,
    tabsByWs: visibleTabsByWs.value,
    // A chat's recency is the DB-backed `last_activity_at` on its row, not the
    // localStorage stamp: the stamps are pruned for any key a setTabs list
    // doesn't mention, so a restart (chat tabs restore after the pty ones) wiped
    // them and every thread came back reading "now". Plain pty tabs have no
    // durable row of their own, so they still use the stamp.
    activityAt: (wsId, tab) =>
      (tab.chatId != null
        ? chats.sessions.find((s) => s.id === tab.chatId)?.lastActivityAt
        : undefined) ?? termTabs.activityAt(wsId, tab),
    filterRepoIds: filterRepoIdSet.value,
    isPinned: (tab) => isChatPinned(tab.chatId),
    anchorAt,
  }),
);

// ── sections (t3code-style): Pinned + Active scroll on top; Working, Snoozed
// and Settled are docked at the bottom. Search lives in Spotlight (⌘P).
const allRows = computed(() => [...feed.value.live, ...feed.value.settledChats]);

// The Working shelf's own state: when each turn started, and the exit grace
// that keeps a row that just stopped in place for a beat (stepWorkingShelf).
const shelf = shallowRef(EMPTY_WORKING_SHELF);
const workingHover = ref(false);
let shelfTimer: number | undefined;
const runningKeys = computed(() =>
  allRows.value.filter((r) => r.tab.status === "running" || waitingOn(r) > 0).map(rowKey).sort().join(","),
);
function stepShelf() {
  window.clearTimeout(shelfTimer);
  const { state, wakeAt } = stepWorkingShelf(shelf.value, new Set(runningKeys.value.split(",").filter(Boolean)), Date.now(), workingHover.value);
  shelf.value = state;
  if (wakeAt != null) shelfTimer = window.setTimeout(stepShelf, Math.max(0, wakeAt - Date.now()));
}
watch([runningKeys, workingHover], stepShelf, { immediate: true });
// Touch has no hover: a finger lifting would otherwise "leave" and drop rows mid-read.
function onShelfHover(e: PointerEvent, inside: boolean) {
  if (e.pointerType === "mouse") workingHover.value = inside;
}

const sections = computed(() =>
  splitSections(allRows.value, {
    isPinned: (r) => isChatPinned(r.tab.chatId),
    isSnoozed: (r) => snoozedUntilOf(r.tab.chatId) > 0,
    inWorking: (r) => shelf.value.shown.has(rowKey(r)),
    startedAt: (r) => shelf.value.startedAt.get(rowKey(r)) ?? r.ts,
  }),
);
const filteredSettled = computed(() => sections.value.settled);

const WORKING_EXPANDED_KEY = "burrow.sidebar.workingExpanded";
const workingExpanded = ref(localStorage.getItem(WORKING_EXPANDED_KEY) !== "0");
function shelfOpen(key: "working" | SectionKey): boolean {
  return key === "working" ? workingExpanded.value : !collapsed.value.includes(key);
}
function toggleShelf(key: "working" | SectionKey) {
  if (key !== "working") return toggleSection(key);
  workingExpanded.value = !workingExpanded.value;
  try { localStorage.setItem(WORKING_EXPANDED_KEY, workingExpanded.value ? "1" : "0"); } catch { /* private mode */ }
}
const shelfSections = computed(() => {
  const s = sections.value;
  return [
    // Collapsed Working still shows the thread on screen (t3code's routeThreadOnly).
    { key: "working" as const, label: "Working", count: s.working.length, rows: workingExpanded.value ? s.working : routeRowOnly(s.working, isActiveRow) },
    { key: "snoozed" as const, label: "Snoozed", count: s.snoozed.length, rows: shelfOpen("snoozed") ? s.snoozed : [] },
    { key: "settled" as const, label: "Settled", count: s.settled.length, rows: shelfOpen("settled") ? settledChatsVisible.value : [] },
  ].filter((sec) => sec.count);
});

const dockedSections = computed(() => shelfSections.value.filter((sec) => sec.key === "snoozed"));

// Archived (threadbear): one list for everything put away — settled threads
// (process asleep, tab kept) and archived ones (tab closed) — across every
// project, newest first, each with its project's icon.
interface ArchiveItem { key: string; title: string; ts: number; ws: Workspace; row?: ActivityRow; chatId?: number }
const archiveItems = computed<ArchiveItem[]>(() => {
  const items: ArchiveItem[] = filteredSettled.value.map((row) => ({ key: "s" + rowKey(row), title: row.tab.title, ts: row.ts, ws: row.ws, row, chatId: row.tab.chatId ?? undefined }));
  const listed = new Set(items.map((i) => i.chatId).filter((id) => id != null));
  for (const c of chats.sessions) {
    if (!c.archivedAt || c.parentChatId || c.kind === "side" || listed.has(c.id) || pendingDeletes.isHidden(c.id)) continue;
    const ws = store.workspaces.find((w) => w.id === c.workspaceId);
    if (ws) items.push({ key: "a" + c.id, title: c.title, ts: c.archivedAt, ws, chatId: c.id });
  }
  return items.sort((x, y) => y.ts - x.ts);
});
// One sub-group per project (newest project first), folded until opened — a
// flat newest-first list buried a quiet project's threads under "Show more".
interface ArchiveGroup { repoId: number; ws: Workspace; items: ArchiveItem[] }
const archiveGroups = computed<ArchiveGroup[]>(() => {
  const byRepo = new Map<number, ArchiveGroup>();
  for (const it of archiveItems.value) {
    const repoId = it.ws.parent_id ?? it.ws.id;
    let g = byRepo.get(repoId);
    if (!g) byRepo.set(repoId, (g = { repoId, ws: it.ws, items: [] }));
    g.items.push(it);
  }
  return [...byRepo.values()]; // items are newest first, so groups are too
});
const openArchiveRepos = reactive(new Set<number>()); // ponytail: not persisted, add if folding back every launch annoys
function archiveGroupOpen(g: ArchiveGroup): boolean {
  return openArchiveRepos.has(g.repoId) || g.items.some((it) => it.row && isActiveRow(it.row));
}
function toggleArchiveGroup(repoId: number) {
  if (openArchiveRepos.has(repoId)) openArchiveRepos.delete(repoId);
  else openArchiveRepos.add(repoId);
}
function openArchived(it: ArchiveItem) {
  if (it.row) return onRowClick(it.row);
  void router.push(`/ws/${it.ws.id}?chat=${it.chatId}`); // opening an archived chat unarchives it
}
function restoreArchived(it: ArchiveItem) {
  if (it.row) return toggleSettled(it.row.tab, it.row.ws.id);
  void router.push(`/ws/${it.ws.id}?chat=${it.chatId}`);
}
function deleteArchived(it: ArchiveItem) {
  if (it.row) return deleteThread(it.row.ws.id, it.row.tab);
  deleteChatsWithUndo([{ wsId: it.ws.id, chatId: it.chatId! }], `Deleted “${it.title}”`);
}

// ── project groups (Ghostex-style feed) ─────────────────────────────────────
const liveGroups = computed(() =>
  groupByRepo(
    sections.value.active,
    activeRepo.value ? [activeRepo.value.id] : [],
    // Archive only sinks a repo in the picker; a pin still wins here (the header shows its pin icon).
    pinnedIds.value.filter((id) => repoById(id)),
    projectOrder.value,
  ),
);

// Drag a project header to reorder (t3code's manual project order). Pinned
// projects keep their spot on top, so only the others drag.
const dragRepo = ref<number | null>(null);
const dropRepo = ref<number | null>(null);
function canDragRepo(repoId: number): boolean {
  return repoId > 0 && !isPinned(repoId);
}
function onRepoDragStart(e: DragEvent, repoId: number) {
  dragRepo.value = repoId;
  e.dataTransfer?.setData("text/plain", String(repoId)); // Safari/WebKit won't start a drag without data
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}
function onRepoDragOver(e: DragEvent, repoId: number) {
  if (dragRepo.value == null || !canDragRepo(repoId)) return;
  e.preventDefault();
  dropRepo.value = repoId;
}
function onRepoDrop(repoId: number) {
  const from = dragRepo.value;
  dragRepo.value = dropRepo.value = null;
  if (from == null || from === repoId || !canDragRepo(repoId)) return;
  moveProject(liveGroups.value.map((g) => g.repoId).filter(canDragRepo), from, repoId);
}
function onRepoDragEnd() {
  dragRepo.value = dropRepo.value = null;
}
/** Pinned rows sit above every repo group, as one pseudo-group under this id. */
const PINNED = -1;
const topGroups = computed(() =>
  sections.value.pinned.length ? [{ repoId: PINNED, rows: sections.value.pinned }, ...liveGroups.value] : liveGroups.value,
);

// Per-project inbox (threadbear): rows waiting on the user lead their group —
// a permission / input prompt, or a finished turn whose end_turn asked
// something. Running rows already sit in the Working shelf.
// Threadbear's tick: a finished turn whose end_turn said nothing is needed.
function saidDone(row: ActivityRow): boolean {
  return row.tab.chatId != null && !!chats.sessions.find((s) => s.id === row.tab.chatId)?.saidDone;
}
// Hibernating (plan 013): a finished thread waiting on its own sub-agents sits
// in Working, out of the Inbox. Go computes the count; the in-flight gate is ours.
function waitingOn(row: ActivityRow): number {
  if (row.tab.chatId == null || ["running", "permission", "waiting"].includes(row.tab.status)) return 0;
  return chats.sessions.find((s) => s.id === row.tab.chatId)?.waitingOn ?? 0;
}
function needsYou(row: ActivityRow): boolean {
  if (attentionState(row) === "needs-input") return true;
  if (row.tab.chatId == null || row.tab.status === "running") return false;
  return !!chats.sessions.find((s) => s.id === row.tab.chatId)?.needsYou;
}
// Global Inbox (Settings → General, uiPrefs.sidebarInbox): needs-you + unread
// rows from every project lifted into one group on top (Pinned stays put);
// off = each project leads with its own "Needs you".
const INBOX = -2;
// Opening an unread row reads it; it stays in the Inbox while it's the open
// one, so it doesn't jump away under the cursor.
const inboxSticky = ref<string | null>(null);
const inboxUnread = (r: ActivityRow) => waitingOn(r) === 0 && (attentionState(r) === "done-unread" || (inboxSticky.value === rowKey(r) && isActiveRow(r)));
const inboxGroups = computed(() => {
  if (!ui.sidebarInbox) return withWorking(topGroups.value.map((g) => ({ ...g, ...needsYouFirst(g.rows, needsYou) })));
  const { inbox, needs, groups } = liftInbox(topGroups.value, needsYou, inboxUnread, (id) => id === PINNED);
  const rest = groups.map((g) => ({ ...g, needs: 0 }));
  return withWorking(inbox.length ? [{ repoId: INBOX, rows: inbox, needs }, ...rest] : rest);
});
// Working leads too, under the Inbox (it used to be a shelf docked at the foot).
const WORKING = -3;
function withWorking<G extends { repoId: number; rows: ActivityRow[]; needs: number }>(groups: G[]): G[] {
  const working = shelfSections.value.find((sec) => sec.key === "working");
  if (!working?.count) return groups;
  const at = groups[0]?.repoId === INBOX ? 1 : 0;
  return [...groups.slice(0, at), { repoId: WORKING, rows: working.rows, needs: 0 } as G, ...groups.slice(at)];
}

// ⌥⌘↓ (keymap "nextInbox"): the next thread waiting on you, across projects.
function goNextInbox(): boolean {
  const rows = inboxGroups.value.flatMap((g) => g.rows);
  const row = nextNeedsYou(rows, needsYou, isActiveRow);
  if (row) selectTab(row);
  else notif.push({ type: "info", title: "All caught up — nothing waits on you", duration: 2500 });
  return true;
}

// Projects start folded (states lead on top: Inbox, Working): a project opens
// when you open it, and the one holding the thread on screen opens by itself.
const EXPANDED_KEY = "burrow.sidebar.expandedRepos";
function loadExpanded(): Set<number> {
  try { return new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "[]")); } catch { return new Set(); }
}
const expandedGroups = reactive(loadExpanded());
function isCollapsed(group: { repoId: number; rows: ActivityRow[] }): boolean {
  if (group.repoId < 0) return false; // Inbox / Working / Pinned never fold
  return !expandedGroups.has(group.repoId) && !group.rows.some(isActiveRow);
}
function toggleGroup(repoId: number) {
  if (expandedGroups.has(repoId)) expandedGroups.delete(repoId);
  else expandedGroups.add(repoId);
  try { localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expandedGroups])); } catch { /* private mode */ }
}

const GROUP_DOT = { attention: "bg-[var(--yellow)]", failed: "bg-[var(--red)]", unread: "bg-[var(--blue)]", working: "bg-accent" } as const;

const REPO_TILE_COLORS = ["#7C6FF0", "#4C8B6A", "#C26A4A", "#3D7FB8", "#A0558C", "#8A7A3A"];
function repoColor(repoId: number): string {
  return REPO_TILE_COLORS[repoId % REPO_TILE_COLORS.length];
}

// Uncommitted +/− per repo header (`git diff --shortstat HEAD`: staged and
// unstaged tracked changes; untracked files don't count).
// ponytail: polled every 15 s + on window focus for the repos on screen; a
// file watcher in Go is the upgrade if this ever shows up in a profile.
const repoDiff = reactive<Record<number, { added: number; removed: number } | undefined>>({});
async function refreshRepoDiffs() {
  for (const g of liveGroups.value) {
    const repo = repoById(g.repoId);
    if (!repo) continue;
    // Not gated on `is_git`: a stale row can say false for a real repo; a
    // non-repo simply fails here and keeps no stat.
    const out = await invoke<{ stdout: string; success: boolean }>("run_git", { cwd: repo.path, args: ["diff", "--shortstat", "HEAD"] }).catch(() => null);
    if (out?.success) repoDiff[g.repoId] = parseShortstat(out.stdout);
  }
}
watch(() => liveGroups.value.map((g) => g.repoId).join(","), () => void refreshRepoDiffs(), { immediate: true });
let diffTimer: number | undefined;
onMounted(() => {
  diffTimer = window.setInterval(() => void refreshRepoDiffs(), 15_000);
  window.addEventListener("focus", refreshRepoDiffs);
});
onUnmounted(() => {
  window.clearInterval(diffTimer);
  window.removeEventListener("focus", refreshRepoDiffs);
});

function childrenOfChat(chatId: number): ClaudeSession[] {
  return childrenOf(chats.sessions, chatId);
}
const openRightPanelSubagent = inject<(chatId: number, workspaceId: number) => void>("openRightPanelSubagent", () => {});
// The Right Panel only shows children of the thread on screen and drops an
// open child on any thread switch — so open the parent first, then the child
// once the parent is the active row.
function openSubagent(chatId: number, row: ActivityRow) {
  // Same source the Right Panel reads its active thread from.
  const parentShown = () => ui.viewingTabs && store.active?.id === row.ws.id
    && activeChatIdFor(termTabs.tabsByWs, termTabs.activeByWs, row.ws.id) === row.tab.chatId;
  if (parentShown()) return openRightPanelSubagent(chatId, row.ws.id);
  selectTab(row);
  const stop = watch(parentShown, (on) => {
    if (!on) return;
    stop(); clearTimeout(timer);
    void nextTick(() => openRightPanelSubagent(chatId, row.ws.id));
  });
  const timer = setTimeout(stop, 3000); // ponytail: navigation never landed — give up silently
}

const settledChatsLimit = ref(12);
const settledChatsVisible = computed(() => filteredSettled.value.slice(0, settledChatsLimit.value));

// Confirm dialogs focus their action, so Enter confirms and Esc (bubbling to
// the overlay) cancels without reaching for the mouse.
const vFocus = { mounted: (el: HTMLElement) => el.focus() };
const confirmDialog = ref<{ message: string; onConfirm: () => void; label?: string } | null>(null);
function runConfirm() {
  confirmDialog.value?.onConfirm();
  confirmDialog.value = null;
}
// Deleting a chat asks nothing: its rows hide at once and an Undo toast holds
// the real delete for 8 s (t3code's undo notice). A plain terminal tab keeps
// its confirm — closing it kills the process, which no undo can bring back.
function deleteChatsWithUndo(items: { wsId: number; tabId?: number; chatId: number }[], title: string) {
  // The thread on screen is about to vanish from the list — send the view
  // home, same as settling it does.
  if (items.some((i) => i.tabId != null && store.active?.id === i.wsId && termTabs.activeByWs[i.wsId] === i.tabId)) ui.openWelcome();
  const undo = pendingDeletes.schedule(items.map((i) => i.chatId), async () => {
    for (const i of items) {
      // close() is a single request slot — let Terminal take each one. Sequential
      // remove(): it stops each chat's process before deleting its row.
      if (i.tabId != null) { termTabs.close(i.wsId, i.tabId); await nextTick(); }
      unpinChat(i.chatId);
      await chats.remove(i.chatId);
    }
  });
  notif.push({ type: "info", title, duration: 8000, action: { label: "Undo", run: undo } });
}
function deleteAllSettled() {
  const rows = filteredSettled.value.filter((r) => !(r.tab.isChat && isChatPinned(r.tab.chatId)));
  const chatRows = rows.filter((r) => r.tab.isChat && r.tab.chatId != null);
  const ptyRows = rows.filter((r) => !chatRows.includes(r));
  // The Archived list also holds closed (archived) chats: they go too, Undo included.
  const closed = archiveItems.value.filter((it) => !it.row && it.chatId != null && !isChatPinned(it.chatId));
  const run = () => {
    for (const r of ptyRows) termTabs.close(r.ws.id, r.tab.id);
    const items = [
      ...chatRows.map((r) => ({ wsId: r.ws.id, tabId: r.tab.id, chatId: r.tab.chatId! })),
      ...closed.map((it) => ({ wsId: it.ws.id, chatId: it.chatId! })),
    ];
    if (items.length) deleteChatsWithUndo(items, items.length === 1 ? "Deleted 1 thread" : `Deleted ${items.length} threads`);
  };
  if (!ptyRows.length) return run();
  confirmDialog.value = {
    message: `Close ${ptyRows.length} settled terminal tab${ptyRows.length === 1 ? "" : "s"} and kill their processes? Pinned threads are kept; deleted chats can be undone.`,
    onConfirm: run,
  };
}
// Last step of a thread's life: settled → archived → gone. A chat row is a
// stored session, so it needs the store's hard delete; a plain terminal tab
// only exists as long as its PTY, so closing it *is* the delete.
function deleteThread(wsId: number, tab: TabSummary) {
  if (tab.isChat && tab.chatId != null) {
    deleteChatsWithUndo([{ wsId, tabId: tab.id, chatId: tab.chatId }], `Deleted “${tab.title}”`);
    return;
  }
  confirmDialog.value = {
    message: `Delete “${tab.title}” permanently? This cannot be undone.`,
    onConfirm: () => termTabs.close(wsId, tab.id),
  };
}
// Closing a chat tab archives it (Terminal's stopChatSession); reopening the
// chat is the existing unarchive path, so that is the Undo.
// ponytail: an Undo landing before archive()'s process stop resolves gets
// re-archived by it; 8 s window vs a stop of a few ms, not worth a lock.
function closeTab(wsId: number, tab: TabSummary) {
  if (!tab.isChat || tab.chatId == null) return termTabs.close(wsId, tab.id);
  const chatId = tab.chatId;
  guardSubagents(chatId, () => {
    // archive() cascades onto the children; Undo brings them back with the thread.
    const kids = childrenOf(chats.sessions, chatId).map((c) => c.id);
    termTabs.close(wsId, tab.id);
    notif.push({
      type: "info",
      title: `Archived “${tab.title}”`,
      duration: 8000,
      action: { label: "Undo", run: () => { termTabs.openChat(wsId, chatId); for (const id of kids) chats.unarchive(id); } },
    });
  });
}
// Archiving a thread closes its sub-agents. Finished ones go quietly; a working
// one is about to be stopped, so that alone asks first.
const IN_FLIGHT = new Set(["running", "waiting_input", "waiting_approval"]);
function guardSubagents(chatId: number | null | undefined, run: () => void) {
  const busy = chatId == null ? 0
    : childrenOf(chats.sessions, chatId).filter((c) => IN_FLIGHT.has(attention.phaseFor(c.id)?.state ?? "")).length;
  if (!busy) return run();
  confirmDialog.value = {
    message: `${busy} sub-agent${busy === 1 ? " is" : "s are"} still working. Archiving the thread stops ${busy === 1 ? "it" : "them"}.`,
    label: "Archive",
    onConfirm: run,
  };
}
function toggleSettled(tab: TabSummary, wsId: number) {
  if (tab.settled || !tab.isChat) return settleRow(tab, wsId);
  guardSubagents(tab.chatId, () => settleRow(tab, wsId));
}
function settleRow(tab: TabSummary, wsId: number) {
  // Archiving the thread on screen moves on to the next Inbox thread, or to
  // the composer saying the Inbox is empty. Archiving any other row is a
  // background action: the view must not move.
  const wasFocused = ui.viewingTabs && store.active?.id === wsId && termTabs.activeByWs[wsId] === tab.id;
  const wasSettled = tab.settled;
  const chat = tab.chatId != null ? chats.sessions.find((c) => c.id === tab.chatId) : undefined;
  const prev = chat && { settledOverride: chat.settledOverride, settledSince: chat.settledSince };
  // Picked before settling: the row's place in the Inbox is gone after.
  const next = !wasSettled && wasFocused ? nextInboxRow(`${wsId}:${tab.id}`) : null;
  if (!wasSettled) flyIfOpen(wsId, tab, "archived");
  let closedKids: number[] = [];
  if (tab.isChat) {
    if (tab.chatId == null) return;
    if (wasSettled) chats.unsettle(tab.chatId);
    else {
      chats.settle(tab.chatId);
      closedKids = childrenOf(chats.sessions, tab.chatId).map((c) => c.id);
      for (const id of closedKids) void chats.archive(id);
    }
  } else {
    toggleTabSettled(wsId, tab.id);
  }
  if (wasSettled) return;
  const route = tab.id < 0 ? `/ws/${wsId}?chat=${tab.chatId}` : `/ws/${wsId}/tab/${tab.id}`;
  archiveNotice.value = {
    title: tab.title,
    undo: () => {
      if (tab.isChat && tab.chatId != null) chats.unsettle(tab.chatId, prev);
      else toggleTabSettled(wsId, tab.id);
      for (const id of closedKids) chats.unarchive(id);
      if (wasFocused) void router.push(route);
    },
  };
  if (!wasFocused) return;
  if (next) selectTab(next);
  else {
    inboxZero.value = true;
    ui.openWelcome();
  }
}

// Archive flight (uiPrefs.archiveFlight): the open thread's page flies into the
// heading it went to. Called before the state change, so the page is still there.
const asideEl = ref<HTMLElement | null>(null);
function flyIfOpen(wsId: number, tab: TabSummary, shelf: "archived" | "snoozed") {
  if (!ui.archiveFlight || compact.value) return;
  if (!(ui.viewingTabs && store.active?.id === wsId && termTabs.activeByWs[wsId] === tab.id)) return;
  void flyToShelf({
    title: tab.title,
    source: document.querySelector(".ide-main"),
    sidebar: asideEl.value,
    heading: () => asideEl.value?.querySelector(`[data-flight-target="${shelf}"]`) ?? null,
  });
}

// After archiving the open thread: the Inbox row after it (wrapping), else
// any thread that needs you. null = inbox zero.
function nextInboxRow(skip: string): ActivityRow | null {
  const top = inboxGroups.value[0];
  const all = inboxGroups.value.flatMap((g) => g.rows);
  const current = all.find((r) => rowKey(r) === skip);
  return nextAfterArchive(top?.repoId === INBOX ? top.rows : [], all, current as ActivityRow, needsYou);
}
watch(() => ui.welcomeVisible, (on) => { if (!on) inboxZero.value = false; });

// ── archive motion ───────────────────────────────────────────────────────────
// A row that left the live list *for Archived* slides off, whatever archived
// it (button, ⌘E, menu, swipe, another device's chats-changed); any other
// leave (moving between groups) is instant.
const archivedKeys = computed(() => new Set(archiveItems.value.flatMap((it) => (it.chatId != null ? [it.key, `c${it.chatId}`] : [it.key]))));
function wentToArchive(el: HTMLElement): boolean {
  const rows = el.dataset.rowKey ? [el] : [...el.querySelectorAll<HTMLElement>("[data-row-key]")];
  return rows.some((r) => archivedKeys.value.has(`s${r.dataset.rowKey}`) || (!!r.dataset.chat && archivedKeys.value.has(`c${r.dataset.chat}`)));
}
function onRowLeave(el: Element, done: () => void) {
  const box = el as HTMLElement;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !wentToArchive(box)) return done();
  const h = `${box.offsetHeight}px`;
  box.style.overflow = "hidden";
  box.animate(
    [
      { height: h, opacity: 1, transform: "none" },
      { height: h, opacity: 0, transform: "translateX(-60%)", offset: 0.6 },
      { height: "0px", opacity: 0, transform: "translateX(-60%)", paddingTop: "0px" },
    ],
    { duration: 280, easing: "ease-in" },
  ).onfinish = done;
}

// ── swipe left to archive ────────────────────────────────────────────────────
// Two-finger trackpad swipe (wheel deltaX) or a mouse drag. A gesture's axis
// is fixed by its first move, so a mostly vertical one stays a scroll.
const SWIPE_PAST = 0.4; // share of the row's width that commits on release
const SWIPE_GAP_MS = 250; // no wheel event for this long = a new gesture
const swipe = reactive({ key: "", dx: 0, w: 1, live: false });
const swipePast = computed(() => swipe.dx >= swipe.w * SWIPE_PAST);
let swipeAxis: "x" | "y" | null = null;
let swipeLastWheel = 0;
let swipeLocked = false; // after a commit, until the gesture (and its momentum) ends
let swipeFlick = false;
let swipeEndTimer: number | undefined;
function swipeBegin(row: ActivityRow, el: HTMLElement) {
  if (swipe.key !== rowKey(row)) Object.assign(swipe, { key: rowKey(row), dx: 0, w: el.offsetWidth || 1 });
  swipe.live = true;
  cancelHoverCard();
}
function swipeTo(dx: number) {
  swipe.dx = Math.max(0, Math.min(swipe.w, dx));
}
function swipeEnd(row: ActivityRow) {
  swipe.live = false;
  const commit = swipePast.value || (swipeFlick && swipe.dx > 24);
  swipeFlick = false;
  if (!commit) {
    Object.assign(swipe, { key: "", dx: 0 });
    return;
  }
  swipeLocked = true;
  swipe.dx = swipe.w;
  toggleSettled(row.tab, row.ws.id);
  // The row is unmounted by now unless it stayed (e.g. pinned): then it slides back.
  window.setTimeout(() => { if (swipe.key === rowKey(row)) Object.assign(swipe, { key: "", dx: 0 }); }, 400);
}
function onRowWheel(row: ActivityRow, e: WheelEvent) {
  if (e.timeStamp - swipeLastWheel > SWIPE_GAP_MS) { swipeAxis = null; swipeLocked = false; }
  swipeLastWheel = e.timeStamp;
  if (!swipeAxis && (e.deltaX || e.deltaY)) swipeAxis = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? "x" : "y";
  if (swipeAxis !== "x" || swipeLocked || (swipe.key && swipe.key !== rowKey(row))) return;
  e.preventDefault();
  swipeBegin(row, e.currentTarget as HTMLElement);
  // Fingers moving left: positive deltaX with natural scrolling, negative
  // without. WebKit says which; absent, assume natural scrolling.
  const inverted = (e as WheelEvent & { webkitDirectionInvertedFromDevice?: boolean }).webkitDirectionInvertedFromDevice;
  const left = inverted === false ? -e.deltaX : e.deltaX;
  if (left > 40) swipeFlick = true;
  swipeTo(swipe.dx + left);
  window.clearTimeout(swipeEndTimer);
  swipeEndTimer = window.setTimeout(() => swipeEnd(row), 150);
}
let mouseDrag: { row: ActivityRow; el: HTMLElement; x: number; y: number; lastX: number; t: number; v: number; on: boolean } | null = null;
function onRowPointerDown(row: ActivityRow, e: PointerEvent) {
  startLongPress(row, e);
  if (e.pointerType !== "mouse" || e.button !== 0) return;
  mouseDrag = { row, el: e.currentTarget as HTMLElement, x: e.clientX, y: e.clientY, lastX: e.clientX, t: e.timeStamp, v: 0, on: false };
  window.addEventListener("pointermove", onMouseDragMove);
  window.addEventListener("pointerup", onMouseDragUp);
}
function onMouseDragMove(e: PointerEvent) {
  const d = mouseDrag;
  if (!d) return;
  const dx = d.x - e.clientX;
  const dy = Math.abs(e.clientY - d.y);
  if (!d.on) {
    if (dy > 8 && dy >= Math.abs(dx)) return stopMouseDrag();
    if (dx < 8 || dx < dy * 1.5) return;
    d.on = true;
    window.getSelection()?.removeAllRanges();
    swipeBegin(d.row, d.el);
  }
  if (e.timeStamp > d.t) d.v = (d.lastX - e.clientX) / (e.timeStamp - d.t);
  d.t = e.timeStamp;
  d.lastX = e.clientX;
  swipeTo(dx);
}
function onMouseDragUp() {
  const d = mouseDrag;
  stopMouseDrag();
  if (!d?.on) return;
  swipeFlick = d.v > 0.8; // px/ms at release
  swallowClick = true; // the click this pointerup fires must not open the row
  window.setTimeout(() => (swallowClick = false), 0);
  swipeEnd(d.row);
}
// Dragging a thread row anywhere but left (that's the archive swipe) drags a
// reference to it, which the open chat takes as a chip (AgentChat / composer).
function onThreadDragStart(row: ActivityRow, e: DragEvent) {
  const d = mouseDrag;
  if (d && d.x - e.clientX > 0 && d.x - e.clientX >= Math.abs(e.clientY - d.y)) return e.preventDefault();
  stopMouseDrag();
  if (row.tab.chatId == null || !e.dataTransfer) return;
  e.dataTransfer.setData(THREAD_DRAG_TYPE, JSON.stringify({ id: row.tab.chatId, title: row.tab.title }));
  e.dataTransfer.setData("text/plain", threadRef(row.tab.chatId, row.tab.title)); // a drop outside the app
  e.dataTransfer.effectAllowed = "copy";
}
function copyThreadRef(tab: TabSummary) {
  void navigator.clipboard.writeText(threadRef(tab.chatId!, tab.title)).catch(() => {});
}
function stopMouseDrag() {
  mouseDrag = null;
  window.removeEventListener("pointermove", onMouseDragMove);
  window.removeEventListener("pointerup", onMouseDragUp);
}

type SectionKey = "snoozed" | "settled" | "archived";
const collapsed = ref<SectionKey[]>(["snoozed", "settled", "archived"]);
function toggleSection(key: SectionKey) {
  collapsed.value = collapsed.value.includes(key)
    ? collapsed.value.filter((k) => k !== key)
    : [...collapsed.value, key];
}

// ── row hover card ───────────────────────────────────────────────────────────
// Stolen from pingdotgg/t3code's SidebarThreadTooltip: a short delay before
// showing (so a fast mouse pass doesn't flash it) but instant on leave.
// Generic shape so live/settled rows (ActivityRow) and archived sessions
// (ClaudeSession, no live tab) can share one card.
interface HoverInfo {
  title: string;
  ws: Workspace;
  branch?: string;
  model?: string;
  leafCount?: number;
  round?: number;
  sessionId?: string;
  status?: TermStatus;
  /** Settings → Developer → Show internal IDs. */
  debugId?: string;
  ts: number;
}

const HOVER_DELAY_MS = 150;
const hoverInfo = ref<HoverInfo | null>(null);
const hoverStyle = ref<Record<string, string>>({});
let hoverTimer: number | undefined;

function hoverInfoFromRow(row: ActivityRow): HoverInfo {
  return {
    title: row.tab.title,
    ws: row.ws,
    branch: row.tab.branch,
    model: row.tab.model,
    leafCount: row.tab.leafCount,
    round: row.tab.isAgent ? row.tab.round : undefined,
    sessionId: row.tab.sessionId,
    status: row.tab.status,
    debugId: row.tab.chatId != null ? `chat ${row.tab.chatId}` : `tab ${row.tab.id}`,
    ts: row.ts,
  };
}


function statusLabel(status: TermStatus): string {
  switch (status) {
    case "running": return "Working";
    case "permission": return "Needs input";
    case "waiting": return "Waiting";
    case "error": return "Error";
    case "review": return "Done";
    default: return "Idle";
  }
}

function scheduleHoverCard(info: HoverInfo, e: MouseEvent) {
  cancelHoverCard();
  const el = e.currentTarget as HTMLElement;
  hoverTimer = window.setTimeout(() => {
    const r = el.getBoundingClientRect();
    hoverStyle.value = {
      left: `${r.right + 6}px`,
      top: `${Math.min(r.top, window.innerHeight - 160)}px`,
    };
    hoverInfo.value = info;
  }, HOVER_DELAY_MS);
}
function cancelHoverCard() {
  if (hoverTimer) clearTimeout(hoverTimer);
  hoverTimer = undefined;
  hoverInfo.value = null;
}

function rowKey(row: ActivityRow): string {
  return `${row.ws.id}:${row.tab.id}`;
}
function isActiveRow(row: ActivityRow): boolean {
  // termTabs.activeByWs keeps pointing at the last focused tab even once the
  // welcome composer is up — gate on viewingTabs so "new thread" doesn't leave
  // the thread it came from looking focused with nothing behind it.
  if (!ui.viewingTabs) return false;
  return store.active?.id === row.ws.id && termTabs.activeByWs[row.ws.id] === row.tab.id;
}

// ── relative time ────────────────────────────────────────────────────────────
// One shared clock; every row's label recomputes off it instead of its own timer.
const now = ref(Date.now());
let clock: number | undefined;

function ago(ts: number): string {
  if (!ts) return "";
  const s = Math.max(0, Math.round((now.value - ts) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function statusText(row: ActivityRow): string {
  switch (row.tab.status) {
    case "running": return `Working ${ago(row.ts)}`;
    case "permission": return "Needs input";
    case "waiting": return "Waiting";
    case "error": return "Error";
    case "review": return "Done";
    default: return ago(row.ts);
  }
}

function statusClass(status: TermStatus): string {
  switch (status) {
    case "running": return "text-accent";
    case "permission": return "text-[var(--yellow)]";
    case "waiting": return "text-[var(--yellow)]";
    case "error": return "text-destructive";
    case "review": return "text-[var(--blue)]";
    default: return "text-muted-foreground";
  }
}

function attentionState(row: ActivityRow): AgentAttentionState {
  return getAgentAttentionState(row.tab.status, termTabs.isCompletionUnseen(row.ws.id, row.tab.id));
}



function prClass(info: PrInfo): string {
  if (info.checks === "fail") return "text-destructive bg-[color-mix(in_srgb,var(--red)_14%,transparent)]";
  if (info.checks === "pending") return "text-[var(--yellow)] bg-[color-mix(in_srgb,var(--yellow)_14%,transparent)]";
  if (info.state === "merged") return "text-accent bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]";
  if (info.state === "closed") return "text-destructive bg-[color-mix(in_srgb,var(--red)_12%,transparent)]";
  if (info.isDraft) return "text-muted-foreground";
  return "text-[var(--green)] bg-[color-mix(in_srgb,var(--green)_12%,transparent)]";
}
function prTitle(info: PrInfo): string {
  const state = info.isDraft && info.state === "open" ? "draft" : info.state.toLowerCase();
  const checks = info.checks === "none" ? "" : ` · checks ${info.checks}`;
  return `PR #${info.number} (${state})${checks}`;
}

// ── selection ────────────────────────────────────────────────────────────────
/**
 * Picking a project in the filter both narrows the feed and opens that repo on
 * the composer — the sidebar no longer lists projects, so this is how a repo
 * with no threads gets mounted at all. A group header's "+" passes
 * `narrow = false`: it starts a thread, it doesn't pick a filter.
 */
function pickProject(repo: Workspace, narrow = true) {
  if (narrow) filter.value = { repo: repo.id };
  filterOpen.value = false;
  // Navigate to welcome BEFORE store.open(): App.vue's watcher on
  // ws.active?.id force-navigates to /ws/:id whenever the active workspace
  // changes while a workspace/tab route is showing, so opening the workspace
  // first raced that watcher's router.replace against this push and could
  // land back on the workspace's last (old) tab instead of welcome.
  void ui.openWelcome().then(() => { // picking a project is an explicit "compose something new"
    store.open(repo);
    const parent = repo.parent_id ?? repo.id;
    for (const wt of store.worktreesByParent[parent] || []) store.ensureOpen(wt);
  });
}

function selectWs(ws: Workspace) {
  store.open(ws);
  // Keep the repo's worktrees mounted so their rows stay in the feed.
  const parent = ws.parent_id ?? ws.id;
  for (const wt of store.worktreesByParent[parent] || []) store.ensureOpen(wt);
  // Navigate last: showTabs() reads the now-active workspace and lands on the
  // composer instead when that workspace has nothing live to show.
  ui.showTabs();
}

function selectTab(row: ActivityRow) {
  const top = inboxGroups.value[0];
  inboxSticky.value = top?.repoId === INBOX && top.rows.includes(row) ? rowKey(row) : null;
  // Navigate only. Opening the workspace here first would set `ws.active`
  // synchronously while the route still named the OLD workspace, and App.vue's
  // `ws.active` watcher reads that as a stale URL and replaces it with a bare
  // `/ws/<id>` — dropping the tab. That is why clicking a thread in another
  // project used to take two clicks: the first one only switched projects.
  // The route watcher opens the workspace itself, in the right order.
  void router.push(row.tab.id < 0 ? `/ws/${row.ws.id}?chat=${row.tab.chatId}` : `/ws/${row.ws.id}/tab/${row.tab.id}`);
}

// "New chat" opens the project picker (⌘⇧O's Spotlight mode) rather than a
// chat tab directly — same command-palette → Welcome composer flow either way.
function newChatSession(_ws: Workspace) {
  ui.pickProjectThenWelcome();
}

const gitDialogOpen = ref(false);

function openGitTab(ws: Workspace) {
  selectWs(ws);
  // Desktop: its own native window (single instance per key). A paired
  // browser / phone can't open windows, so it keeps the full-screen overlay.
  if (canOpenWindows()) void openWindow("git", `/window/git?ws=${ws.id}`, "Git", 1100, 780);
  else gitDialogOpen.value = true;
}

function newTerminalTab(ws: Workspace) {
  const wasOpen = isOpened(ws.id);
  selectWs(ws);
  const add = () => termTabs.add(ws.id);
  wasOpen ? add() : nextTick(add);
}

// ── row context menu ─────────────────────────────────────────────────────────
const rowMenu = ref<{ ws: Workspace; tab: TabSummary | null; x: number; y: number } | null>(null);
const rowMenuStyle = computed(() =>
  rowMenu.value
    ? {
        left: `${Math.min(rowMenu.value.x, window.innerWidth - 206)}px`,
        top: `${Math.min(rowMenu.value.y, window.innerHeight - 420)}px`,
      }
    : {},
);
const snoozeMenuOpen = ref(false);
function openRowMenu(ws: Workspace, tab: TabSummary | null, e: { clientX: number; clientY: number }) {
  rowMenu.value = { ws, tab, x: e.clientX, y: e.clientY };
  snoozeMenuOpen.value = false;
}

// Long press = right click on touch (iOS Safari never fires `contextmenu` for it).
// Mouse and pen keep right click; a finger that moves is a scroll, not a press.
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;
let longPress: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
let swallowClick = false;
function startLongPress(row: ActivityRow, e: PointerEvent) {
  cancelLongPress();
  if (e.pointerType !== "touch") return;
  const { clientX: x, clientY: y } = e;
  longPress = {
    x, y,
    timer: setTimeout(() => {
      longPress = null;
      swallowClick = true; // the finger lifting after this must not open the row
      navigator.vibrate?.(10);
      openRowMenu(row.ws, row.tab, { clientX: x, clientY: y });
    }, LONG_PRESS_MS),
  };
}
function moveLongPress(e: PointerEvent) {
  if (longPress && Math.hypot(e.clientX - longPress.x, e.clientY - longPress.y) > LONG_PRESS_SLOP) cancelLongPress();
}
function cancelLongPress() {
  if (longPress) clearTimeout(longPress.timer);
  longPress = null;
}
function onRowClick(row: ActivityRow) {
  if (swallowClick) { swallowClick = false; return; }
  // Opening a thread marks it read, which would drop it down the list right
  // under the cursor. Hold its pre-click rank until another row is focused.
  selectTab(row);
}
// Terminal tabs (not chats) open in a repo or any of its worktrees; running =
// something is executing in one.
function repoTerms(repoId: number) {
  let open = 0, running = 0;
  for (const id of [repoId, ...(store.worktreesByParent[repoId] || []).map((w) => w.id)]) {
    for (const t of termTabs.tabsByWs[id] ?? []) {
      if (t.isChat) continue;
      open++;
      if (t.busy || t.status === "running") running++;
    }
  }
  return { open, running };
}
function copyPath(ws: Workspace) { void navigator.clipboard.writeText(ws.path).catch(() => {}); }
/** Run an action against the menu's row, then close the menu. */
function withMenu(fn: (ws: Workspace, tab: TabSummary | null) => void) {
  const entry = rowMenu.value;
  rowMenu.value = null;
  if (entry) fn(entry.ws, entry.tab);
}

// ── delete ───────────────────────────────────────────────────────────────────
const deleteTarget = ref<Workspace | null>(null);
const deleteForce = ref(false);
const deleteBranch = ref(false);
const deleteBusy = ref(false);
const deleteError = ref("");

watch(deleteTarget, () => { deleteForce.value = false; deleteBranch.value = false; deleteError.value = ""; });

async function confirmDelete() {
  const ws = deleteTarget.value;
  if (!ws || deleteBusy.value) return;
  deleteBusy.value = true;
  deleteError.value = "";
  try {
    // store.remove cascades into the repo's worktrees; removeWorktree handles one.
    const repoPath = ws.parent_id ? store.workspaces.find((w) => w.id === ws.parent_id)?.path : undefined;
    if (ws.parent_id) await store.removeWorktree(ws.id, deleteForce.value);
    else await store.remove(ws.id);
    // After the tree is gone (git won't delete a checked-out branch). -d keeps
    // unmerged work unless "discard" was ticked too.
    if (deleteBranch.value && repoPath && ws.worktree_branch) {
      const out = await invoke<{ stdout: string; stderr: string; code: number }>("run_git", {
        cwd: repoPath,
        args: ["branch", deleteForce.value ? "-D" : "-d", ws.worktree_branch],
      }).catch((e) => ({ stdout: "", stderr: String(e), code: 1 }));
      if (out.code !== 0) notif.push({ type: "error", title: `Branch ${ws.worktree_branch} kept`, body: (out.stderr || out.stdout).trim(), source: "system" });
    }
    forgetArchived(ws.id);
    unpin(ws.id);
    termTabs.clear(ws.id);
    deleteTarget.value = null;
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : String(err);
  } finally {
    deleteBusy.value = false;
  }
}

// ── tab inline rename ────────────────────────────────────────────────────────
const editingTab = ref<{ wsId: number; tabId: number } | null>(null);
const editingTabTitle = ref("");
let renameReadyAt = 0;

// Rebuild a chat's title from its full transcript, not just the first prompt
// (`refineTitle` in AgentChat.vue only sees that). Best-effort: falls back to
// the transcript-less current title as the seed if the load fails, and is a
// no-op if generation comes back empty.
async function regenerateTitle(ws: Workspace, tab: TabSummary) {
  if (!tab.isChat || tab.chatId == null) return;
  const chatId = tab.chatId;
  const toastId = notif.push({ type: "pending", title: "Regenerating title…", source: "agent" });
  let text = tab.title;
  try {
    const raw = await invoke<string>("load_chat_messages", { chatId });
    const messages = JSON.parse(raw) as { role: string; text?: string }[];
    const transcript = messages
      .filter((m) => m.text?.trim())
      .map((m) => `${m.role}: ${m.text}`)
      .join("\n");
    if (transcript) text = transcript;
  } catch {
    // fall back to current title as the seed
  }
  let title = "";
  try {
    title = await invoke<string>("generate_chat_title", {
      cwd: ws.path,
      model: ui.textGenerationModel,
      policy: ui.textGenerationPolicy,
      text,
    });
  } catch {
    notif.resolve(toastId, { type: "error", title: "Title regeneration failed", source: "agent" });
    return;
  }
  if (title) {
    chats.sync(chatId, { title });
    notif.resolve(toastId, { type: "done", title: "Title regenerated", source: "agent" });
  } else {
    notif.resolve(toastId, { type: "error", title: "Title regeneration failed", source: "agent" });
  }
}

function startTabRename(wsId: number, tab: TabSummary) {
  editingTab.value = { wsId, tabId: tab.id };
  editingTabTitle.value = tab.title;
  renameReadyAt = Date.now() + 200; // blur within 200ms of focus = noise, ignore
  nextTick(() => {
    const el = document.querySelector<HTMLInputElement>(".ws-term-rename-input");
    el?.focus();
    el?.select();
  });
}

function commitTabRename() {
  if (Date.now() < renameReadyAt) return; // spurious blur before user could type
  if (!editingTab.value) return;
  const title = editingTabTitle.value.trim();
  if (title) termTabs.rename(editingTab.value.wsId, editingTab.value.tabId, title);
  editingTab.value = null;
}

function cancelTabRename() {
  editingTab.value = null;
}

// ── PR + branch polling ──────────────────────────────────────────────────────
// gh/git run out of process and failures cache null, so this never blocks the UI.
let prTimer: number | undefined;
// Branches only. Cheap local git, so unlike the gh sweep below it runs on
// mount rather than behind requestIdleCallback — a branch chip that says
// "HEAD" for the first 2.5s is a wrong answer, not a pending one.
function refreshAllBranches() {
  for (const ws of store.workspaces) if (ws.path) git.ensureBranch(ws.id, ws.path);
}

function refreshAllPrs() {
  // Concurrency-capped pool (max 3 in flight) so a many-workspace sweep can't
  // spawn N blocking gh subprocesses at once.
  git.fetchPrs(store.workspaces.filter((ws) => ws.path).map((ws) => ({ wsId: ws.id, cwd: ws.path })));
}

// Mount the active workspace + its worktree siblings, so each Terminal restores
// its sessions into tabsByWs. NOT every workspace: mounting them all had their
// Terminals race to adopt the daemon's sessions, so a freshly-activated
// workspace showed another one's tabs.
function mountSections() {
  const a = active.value;
  if (!a) return;
  store.ensureOpen(a);
  const parent = a.parent_id ?? a.id;
  for (const wt of store.worktreesByParent[parent] || []) store.ensureOpen(wt);
}

function onDocClick() { filterOpen.value = false; rowMenu.value = null; scriptsOpen.value = false; cancelHoverCard(); }

// ── scripts (bottom bar) ─────────────────────────────────────────────────────
const scriptsOpen = ref(false);
const scriptsEl = ref<HTMLElement>();
const scriptsMenuStyle = ref<Record<string, string>>({});
const scripts = computed(() => scriptsStore.scriptsFor(active.value?.path));

watch(scriptsOpen, (open) => {
  if (!open || !scriptsEl.value) return;
  const r = scriptsEl.value.getBoundingClientRect();
  scriptsMenuStyle.value = { left: `${r.left}px`, bottom: `${window.innerHeight - r.top + 6}px` };
});

// The scripts of a workspace are read from its config file on demand.
watch(() => active.value?.path, (path) => { if (path) scriptsStore.loadForPath(path); }, { immediate: true });

function runScript(sc: Script) {
  scriptsOpen.value = false;
  const cmd = scriptsStore.commandLine(sc);
  const ws = active.value;
  if (!cmd || !ws) return;
  ui.closeWelcome();
  termTabs.add(ws.id, cmd);
}

// ⌘1-9 jumps to the Nth visible thread row (t3code); holding ⌘ alone for a
// moment shows the numbers, so a quick ⌘C never flashes them.
const JUMP_HINT_DELAY_MS = 450;
const jumpHints = ref(false);
let jumpTimer: number | undefined;
const jumpRows = computed(() =>
  inboxGroups.value.filter((g) => !isCollapsed(g)).flatMap((g) => g.rows).slice(0, 9),
);
function jumpIndex(row: ActivityRow): number {
  return jumpRows.value.indexOf(row);
}
function hideJumpHints() {
  window.clearTimeout(jumpTimer);
  jumpHints.value = false;
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && gitDialogOpen.value) gitDialogOpen.value = false;
  if (e.key === "Meta") {
    if (!e.repeat) { window.clearTimeout(jumpTimer); jumpTimer = window.setTimeout(() => (jumpHints.value = true), JUMP_HINT_DELAY_MS); }
    return;
  }
  if (keys.matches(e, "nextInbox")) {
    e.preventDefault();
    goNextInbox();
    return;
  }
  if (keys.matches(e, "archiveThread")) {
    const row = feed.value.live.find(isActiveRow);
    if (row && !row.tab.settled) { e.preventDefault(); toggleSettled(row.tab, row.ws.id); }
    return;
  }
  // Thread history = router history (Back / Forward in the TitleBar).
  if (keys.matches(e, "historyBack")) { e.preventDefault(); router.back(); return; }
  if (keys.matches(e, "historyForward")) { e.preventDefault(); router.forward(); return; }
  if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
    const row = jumpRows.value[Number(e.code.slice(5)) - 1];
    if (row) { e.preventDefault(); selectTab(row); }
    return;
  }
  hideJumpHints(); // any other chord (⌘C, ⌘K…) is not a jump
}
function onKeyup(e: KeyboardEvent) {
  if (e.key === "Meta") hideJumpHints();
}
// Mouse side buttons: 3 = back, 4 = forward.
function onMouseNav(e: MouseEvent) {
  if (e.button === 3) router.back();
  else if (e.button === 4) router.forward();
}

onMounted(() => {
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKeydown);
  document.addEventListener("keyup", onKeyup);
  window.addEventListener("mouseup", onMouseNav);
  window.addEventListener("blur", hideJumpHints);
  mountSections();
  refreshAllBranches();
  clock = window.setInterval(() => { now.value = Date.now(); }, 15_000);
  // Defer the first PR sweep off the critical startup path. Firing gh for every
  // workspace synchronously here saturated the command workers and stalled the
  // real startup invokes → the window painted gray for seconds.
  const startPrs = () => { refreshAllPrs(); prTimer = window.setInterval(refreshAllPrs, 60_000); };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(startPrs, { timeout: 2500 });
  } else {
    window.setTimeout(startPrs, 2500);
  }
});
onUnmounted(() => {
  document.removeEventListener("keyup", onKeyup);
  window.removeEventListener("mouseup", onMouseNav);
  stopMouseDrag();
  window.removeEventListener("blur", hideJumpHints);
  hideJumpHints();
  if (prTimer) clearInterval(prTimer);
  if (clock) clearInterval(clock);
  if (hoverTimer) clearTimeout(hoverTimer);
  window.clearTimeout(shelfTimer);
  document.removeEventListener("click", onDocClick);
  document.removeEventListener("keydown", onKeydown);
});

// Watch only the STRUCTURE of the workspace set (its id list), not every nested
// property — a deep watch re-ran the mount sweep on any tab/PR mutation.
watch(() => store.workspaces.map((ws) => ws.id).join(","), () => { mountSections(); refreshAllBranches(); refreshAllPrs(); });
watch(() => active.value?.id, mountSections);

// ── branch helpers (worktree dialog) ─────────────────────────────────────────
interface GitOutput { stdout: string; stderr: string; code: number; }

// ── new worktree dialog ──────────────────────────────────────────────────────
const wtParent = ref<Workspace | null>(null);
const wtBranch = ref("");
const wtBase = ref("");
const wtBaseList = ref<string[]>([]);
const wtBaseOpen = ref(false);
// The Branch field suggests existing local branches to check out; the base
// picker lists remote-tracking ones too (origin/x).
const wtLocalBranches = ref<string[]>([]);
const wtBaseMatches = computed(() => {
  const q = wtBase.value.trim().toLowerCase();
  // The prefilled default must not hide the rest of the list.
  if (!q || wtBaseList.value.includes(wtBase.value)) return wtBaseList.value;
  return wtBaseList.value.filter((b) => b.toLowerCase().includes(q));
});
const wtBusy = ref(false);
const wtError = ref("");
const wtBranchEl = ref<HTMLInputElement>();

const wtTargetPath = computed(() => {
  if (!wtParent.value) return "";
  const repo = wtParent.value.path.split("/").filter(Boolean).pop() || "repo";
  const branch = wtBranch.value.trim() || "<branch>";
  return `${getProjectSettings(wtParent.value?.id ?? -1).worktreesDir || ui.worktreesDir}/${repo}/${branch}`;
});

async function openWtDialog(parent: Workspace) {
  wtParent.value = parent;
  wtBranch.value = "";
  wtBase.value = "";
  wtError.value = "";
  wtBaseList.value = [];
  wtLocalBranches.value = [];
  await nextTick();
  wtBranchEl.value?.focus();
  const [refs, def] = await Promise.all([
    gitLines(parent.path, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"]),
    gitLines(parent.path, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
  ]);
  if (wtParent.value !== parent) return;
  wtLocalBranches.value = refs.filter((r) => r.startsWith("refs/heads/")).map((r) => r.slice("refs/heads/".length));
  const remote = refs
    .filter((r) => r.startsWith("refs/remotes/") && !r.endsWith("/HEAD"))
    .map((r) => r.slice("refs/remotes/".length));
  wtBaseList.value = [...wtLocalBranches.value, ...remote];
  // Default to the repo's default branch (origin/HEAD, else main/master), else leave HEAD.
  const defBranch = def[0]?.replace(/^origin\//, "") ?? ["main", "master"].find((b) => wtLocalBranches.value.includes(b));
  if (!wtBase.value && defBranch && wtBaseList.value.includes(defBranch)) wtBase.value = defBranch;
}

async function gitLines(cwd: string, args: string[]): Promise<string[]> {
  try {
    const out = await invoke<GitOutput>("run_git", { cwd, args });
    if (out.code === 0) return out.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {}
  return [];
}

function closeWtDialog() {
  wtParent.value = null;
}

async function confirmWorktree() {
  const branch = wtBranch.value.trim();
  if (!wtParent.value || !branch || wtBusy.value) return;
  wtBusy.value = true;
  wtError.value = "";
  try {
    const ws = await store.createWorktree(wtParent.value.id, branch, wtBase.value.trim() || null, wtTargetPath.value);
    wtParent.value = null;
    store.open(ws);
  } catch (err) {
    wtError.value = err instanceof Error ? err.message : String(err);
  } finally {
    wtBusy.value = false;
  }
}

// ── rename dialog ────────────────────────────────────────────────────────────
const renameId = ref<number | null>(null);
const renameName = ref("");
const renameInputEl = ref<HTMLInputElement>();

async function startRename(w: Workspace) {
  renameId.value = w.id;
  renameName.value = w.name;
  await nextTick();
  renameInputEl.value?.focus();
  renameInputEl.value?.select();
}
async function confirmRename() {
  const name = renameName.value.trim();
  if (renameId.value === null || !name) return;
  await store.rename(renameId.value, name);
  renameId.value = null;
}

// ── open folder ──────────────────────────────────────────────────────────────
const pendingPath = ref("");
const pendingName = ref("");
const nameInputEl = ref<HTMLInputElement>();

async function pickFolder() {
  // In-app picker (PathPicker.vue) instead of the native panel — same browse UI
  // everywhere a folder is chosen, and it can create the folder too.
  const selected = await pickDir({ title: "Add project", start: ui.defaultProjectDir || "~/" });
  if (!selected) return;
  pendingPath.value = selected;
  pendingName.value = selected.split("/").pop() || selected;
  await nextTick();
  nameInputEl.value?.focus();
  nameInputEl.value?.select();
}

async function confirmCreate() {
  if (!pendingName.value.trim()) return;
  const ws = await store.create(pendingName.value.trim(), pendingPath.value);
  pendingPath.value = "";
  pendingName.value = "";
  store.open(ws);
}
</script>

<style scoped>
.sb-toast-enter-active, .sb-toast-leave-active { transition: opacity 0.18s ease, transform 0.18s ease; }
.sb-toast-enter-from, .sb-toast-leave-to { opacity: 0; transform: translateY(6px); }
.section-header {
  display: flex;
  width: calc(100% - 8px);
  align-items: center;
  gap: 4px;
  margin: 8px 4px 2px;
  border-radius: 6px;
  padding: 4px 8px;
  text-align: left;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--text-muted);
  transition: color .12s, background .12s;
}
.section-header:hover { background: var(--bg-hover); color: var(--text-secondary); }
.sb-inbox-label { padding: 6px 10px 2px; font-size: 11px; font-weight: 600; color: var(--yellow); }
.sb-inbox-sep { margin: 6px 10px; border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent); }

.menu-item {
  display: flex;
  width: 100%;
  align-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  padding: 6px 8px;
  text-align: left;
  font-size: 11.5px;
  color: var(--text-secondary);
  cursor: pointer;
}
.menu-item:hover { background: var(--bg-hover); color: var(--text-primary); }
.menu-sep { margin: 4px 0; height: 1px; background: var(--border); }

/* Agent state tints the whole feed row, so it stays scannable at a glance. */
.agent-state-needs-input { background: color-mix(in srgb, var(--status-permission) 9%, transparent); }
.agent-state-error       { background: color-mix(in srgb, var(--red) 10%, transparent); }
.agent-state-done-unread { background: color-mix(in srgb, var(--green) 8%, transparent); }
.agent-state-needs-input .ws-term-icon-agent { color: var(--status-permission); }
.agent-state-error .ws-term-icon-agent { color: var(--red); }
.agent-state-done-unread .ws-term-icon-agent { color: var(--green); }
.agent-state-idle .ws-term-icon-agent { color: var(--text-muted); }

/* Ghostex-style feed */
.sb-icon { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex-shrink: 0; border-radius: 7px; color: var(--text-muted); transition: background-color .12s, color .12s; }
.sb-icon:hover { background: var(--bg-hover); color: var(--text-primary); }
.sb-repo-tile { display: flex; align-items: center; justify-content: center; width: 18px; height: 18px; flex-shrink: 0; border-radius: 5px; font-size: 10px; font-weight: 700; color: #fff; }
.sb-row { transition: background-color .12s, transform .18s ease; border: 1px solid transparent; -webkit-touch-callout: none; }
.sb-row.sb-swiping { transition: background-color .12s; user-select: none; }
.sb-swipe-bg { position: absolute; top: -1px; bottom: -1px; left: 100%; display: flex; align-items: center; justify-content: flex-end; padding-right: 12px; overflow: hidden; border-radius: 8px; pointer-events: none; color: var(--text-primary); background: color-mix(in srgb, var(--accent) 28%, transparent); transition: width .18s ease, background-color .12s; }
.sb-swiping .sb-swipe-bg { transition: background-color .12s; }
.sb-swipe-bg.is-past { background: var(--accent); color: var(--bg-base); }
@media (prefers-reduced-motion: reduce) { .sb-row, .sb-swipe-bg { transition: none !important; } }
.sb-row-more { display: none; }
/* Finger, no hover: the ⋮ replaces the hover-only buttons, and the settled
   row's restore button replaces its age. */
@media (pointer: coarse) {
  .sb-row-more { display: flex; padding: 6px; }
  .sb-hover-acts { display: none !important; }
  .sb-unsettle { visibility: visible !important; padding: 6px; }
  .sb-ago { visibility: hidden; }
  .sb-row { padding-top: 10px; padding-bottom: 10px; }
}
.sb-row:hover { background: var(--bg-hover); }
/* t3code: a row that needs nothing from you recedes; hover / unread / blocked stay full. */
.sb-jump-hint { flex-shrink: 0; min-width: 22px; padding: 0 4px; border-radius: 4px; font: 600 10px/16px var(--font-sans, inherit); text-align: center; color: var(--text-primary); background: var(--bg-selected); border: 1px solid color-mix(in srgb, var(--text-primary) 14%, transparent); }
.sb-drop-before { box-shadow: inset 0 2px 0 var(--accent); }
.sb-recede { opacity: .62; transition: opacity .12s, background-color .12s, transform .18s ease; }
.sb-recede:hover { opacity: 1; }
.sb-row-active { background: var(--bg-selected); border-color: color-mix(in srgb, var(--text-primary) 10%, transparent); }
.sb-row-act { display: flex; padding: 3px; border-radius: 5px; color: var(--text-muted); }
.sb-row-act:hover { color: var(--text-primary); background: color-mix(in srgb, var(--text-primary) 8%, transparent); }
.sb-spark { color: #E0876A; font-size: 12px; }
</style>
