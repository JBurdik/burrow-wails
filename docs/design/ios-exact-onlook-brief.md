# Burrow for iPhone — design brief (Onlook)

Paste everything below the line into Onlook. The mockup is a **reference for layout, hierarchy and states**,
not shipped code: the real app is built in Expo **Exact**, which renders real UIKit. Anything left to the platform
(nav bars, tab bar, lists, sheets, switches, system font) becomes the native control, so design *with* iOS, not over it.

---

## What you are designing

Burrow is a Mac app that runs AI coding agents (Claude Code, Codex) in parallel threads. This is its **iPhone
companion**: the developer is away from the Mac and wants to see which agents need them, answer them, and send
follow-ups. It is a remote control and inbox, not an IDE. Sessions are short: open, scan, answer one thing, lock.

Users: professional developers, macOS power users. Personality: **focused, precise, unobtrusive** — a well-worn
workshop, not a marketing site. Dense but calm. Status must read at a glance.

## Build setup in Onlook

- Next.js + Tailwind, one route per screen, mock data inline. iPhone frame **402 × 874** (iPhone 17 Pro), safe areas respected.
- Every color, radius, spacing and type size as a **CSS variable / Tailwind token** in one place — they get translated
  by hand into Exact's Contract language, so a hardcoded hex in a component is a bug.
- **Light and dark** for every screen. Text contrast WCAG AA. Layout must survive Dynamic Type at XL (no clipped rows).
- Typography: system font stack (SF Pro); SF Mono **only** inside code blocks and command text.

## Hard rules

- iOS-native structure: large-title navigation bar, inset grouped lists, bottom tab bar, sheets with grabber, swipe actions.
- No cream / off-white background (plain system backgrounds). No gradients, no glow, no hero cards, no big metric tiles.
- No italic accent words, no numbered "01/02" section labels, no monospace labels, **no pill-shaped buttons**
  (rounded rectangles, ~10 px radius).
- Status is never color alone: every status has a **glyph shape + text** (see table).
- One accent color for the primary action; status colors are the only other color in the UI.

## Status vocabulary (used everywhere)

| Status | Meaning | Glyph |
|---|---|---|
| Needs you · permission | agent blocked on an approval | filled orange shield |
| Needs you · question | agent asked a question / end of turn asks | filled orange question mark |
| Working | turn running | animated thin ring (spinner) in accent |
| Unread | finished, reply not read yet | solid blue dot |
| Done (nothing to do) | finished, said it needs nothing | green tick |
| Failed | turn errored | red triangle |
| Idle / read | settled | no glyph |
| Sleeping | process stopped to save resources | small moon, secondary color |

## Screens

### 1. Pair (first launch)
Burrow logo (small), one sentence ("Connect to the Burrow on your Mac"), **Scan QR** primary button, "Enter code" secondary
(6-digit code field + Mac URL). Below: list of already-saved Macs (name, last connected) to switch between. Error state:
"Code expired — show a new one on your Mac".

### 2. Threads (tab 1, the home screen)
Large title "Threads", search field, project filter (horizontal scroll of project chips — rounded rect, not pills).
Sections in this order, empty sections hidden:
- **Needs you** — each row expands into its decision inline (see card in 4b), so a question can be answered from the list.
- **Working** — spinner glyph, live one-line activity ("Running tests…").
- **Unread**
- **Recent** (5)
Row (one line + one sub-line, ~60 pt): status glyph · title · trailing relative time (`4m`). Sub-line: project name · recap
(one sentence of what happened). Optional trailing meta: sub-agent count (`↳ 3`), linked PR glyph (open/draft/merged/closed).
Swipe: Archive, Snooze. Pull to refresh. Top: connection banner (5).
Floating "New thread" action in the bottom-right corner is **not** wanted — use a compose button in the nav bar.

### 3. New thread sheet
Project picker (list of Mac projects with icon), agent picker (Claude / Codex), multi-line prompt field, Send.

### 4. Thread (pushed from a row)
Nav bar: title, project as subtitle, ⋯ menu (Archive, Snooze, Rename, Restart, Open on Mac).
Transcript, top to bottom, of these row types:
- **User message** — right-aligned bubble, attached image thumbnails.
- **Assistant reply** — full-width markdown (headings, lists, code blocks with copy, tables, links). Not a bubble.
- **Tool group** — collapsed row "Ran 6 commands" with chevron; expanded = list of commands (mono) with ✓/✗.
- **Worked fold** — on a finished turn, all tool rows collapse into "Worked for 4m 12s".
- **Gap divider** — thin centered line "6 min later · sub-agent finished" (an automatic follow-up, not typed by the user).
- **Note** — small secondary row with icon ("Sub-agent started: Fix tests", "Plan updated").

#### 4a. Permission request card (pinned above composer while blocked)
"Claude wants to run" + tool name + the command in a mono block (max 4 lines, expandable). Buttons: **Allow**, **Always**,
**Deny** (Deny destructive). Counter "+2 more" when several are queued.

#### 4b. End-of-turn card (pinned above composer when the turn ended)
- *Needs you*: one question at a time, 2–6 options as stacked rounded-rect buttons, each **label + one-line description**,
  the suggested one marked "Suggested". Multi-select variant with checkboxes. "Something else…" opens the composer.
  Optional **Run** button with the command shown (for a command the user must run). Pager "1 of 3".
- *Done*: "Done" header, up to 3 follow-up suggestions as tappable rows, a **Loose ends** list (uncommitted files,
  unpushed commits, open PR, sub-agents still running), and Archive.

#### 4c. Composer
Multi-line field, attach image, Send. While the turn runs: Send becomes **Steer** (deliver into the running turn) plus a
**Stop** button. Above it, a collapsible **Queue** of messages waiting for the turn to finish (edit, delete, reorder,
"Send now"); offline items labelled "Waiting for connection".

#### 4d. Banners inside a thread
- Usage limit: "Limit reached · resets 15:00" with [Resume automatically] [Dismiss].
- Network: "Waiting for connection — will continue" with [Don't].

### 5. Connection banner (global)
Nothing while connected. "Reconnecting…" after 1.5 s, "Offline" after 3 s. Thin bar under the nav bar, tap = retry.

### 6. Thread details sheet
Title (editable), project + branch, linked PR (number, state, link/unlink), launch settings (model, effort, permission mode —
native menus), sub-agents list (status glyph + title, tap opens), pins (files/links the agent pinned, with note).

### 7. Projects (tab 2)
List of Mac projects (icon, name, branch, count of active threads). Tap = Threads filtered to that project + its worktrees.

### 8. More (tab 3)
Connected Mac (name, switch, unpair), notifications toggle, appearance, Archived threads (grouped by project), version.

## States to draw

Empty Threads ("No active threads — start one from your Mac or tap compose"), loading skeleton rows, offline with cached
data (dimmed, banner), a very long assistant reply with a wide code block (horizontal scroll inside the block, page never
scrolls sideways), a thread with 3 pending permission requests.

## Deliverables

Screens 1–8 in light + dark, the 4a/4b/4c variants, the state list above, and one **tokens** file (colors per mode,
type scale, spacing, radii, status glyph set).

## Out of scope (v1)

Terminals, diffs, file browser, git panel, settings beyond screen 8, iPad layout.
