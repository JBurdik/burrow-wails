---
name: burrow-visuals
description: Show charts, stat tiles, tables, screenshots/images and mermaid diagrams inline in a Burrow chat (```visual / ```mermaid blocks), link an HTML page you wrote as an openable card, ask the user several questions at once as a clickable form with a ```questions block, or offer 2+ looks (images, videos, HTML pages) to compare and pick from with an ```options block. A message you drafted for the user to send (Slack, email, Jira or GitHub comment, Teams) goes in a ```draft block, never a plain code block. A reply can also carry one-press buttons (```action) that start a sub-agent with your brief or send a message to another chat. Use only inside a Burrow chat (the BURROW_CHAT_ID environment variable is set), when a chart, table or set of numbers says it better than prose, or when you need the user's decisions on two or more questions, or when you aren't sure how something should look.
---

# burrow-visuals

A Burrow chat draws three kinds of fenced code block natively. `visual` and
`questions` hold **one JSON object** and nothing else; `mermaid` holds mermaid
source. Invalid JSON is shown as a plain code block, so
check your JSON before you send it.

They only render in a Burrow **chat** (`BURROW_CHAT_ID` is set). A Burrow
terminal tab (`BURROW_PTY_ID` set) shows them as raw JSON, so don't use them there.

Don't repeat in prose what the visual already shows. Add only what it doesn't
show: the conclusion, a caveat, the next step.

## ```visual

The block is one of:

- **A chart**: a Vega-Lite-style spec with a top-level `"mark"`.
- **A composition**: `{"title"?: "…", "rows": [part, …]}`, drawn top to
  bottom. A part is one of the following, and any part may have `"title"`:
  - `{"chart": <chart spec>}`
  - `{"stats": [{"label": "…", "value": 42, "note"?: "…", "tone"?: "good" | "bad"}]}`
  - `{"table": {"columns": ["…"], "rows": [["…", 1], …]}}`. Rows may also be
    objects keyed by column name, and then `columns` is optional.
  - `{"text": "markdown"}`
  - `{"columns": [part, …]}`: parts side by side
  - `{"page": {"title": "…", "path": "…", "description"?: "…"}}`: a card with
    an Open button for an HTML page you wrote (see below)
  - `{"image": {"path": "…", "caption"?: "…"}}`: an image file shown inline
    (see below)

### Chart subset

- `mark`: `bar`, `line`, `area`, `point`, or `arc` (pie). Use
  `{"type": "arc", "innerRadius": 50}` for a donut and
  `{"type": "line", "point": true}` for a line with dots.
- `data`: always inline, as `{"values": [{…}, …]}`.
- `encoding`:
  - `x` and `y`, each `{"field": "…"}`. `y` must be numeric.
  - optional `color: {"field": "…"}`. It splits the data into series
    (grouped bars or several lines) with a legend.
  - for `arc`, use `theta: {"field": "…"}` with `color: {"field": "…"}`.
- `title` and `height` (pixels, default 220) are optional.
- `x` is treated as categories: values are spaced evenly in data order. Sort
  the data the way you want it drawn. A true scatter plot is not supported.

```visual
{"title": "Test run", "rows": [
  {"stats": [{"label": "Passed", "value": 412, "tone": "good"}, {"label": "Failed", "value": 3, "tone": "bad"}, {"label": "Duration", "value": "48 s"}]},
  {"chart": {"title": "Failures by package", "mark": "bar",
    "data": {"values": [{"pkg": "api", "n": 2}, {"pkg": "ui", "n": 1}]},
    "encoding": {"x": {"field": "pkg"}, "y": {"field": "n"}}}}
]}
```

## ```mermaid

Use it for structure prose explains badly: a flow or state machine, a sequence
of calls between components, an ER model, a dependency graph. Not for data
(use a chart) and not for a list of steps (use a list). Keep it small, a dozen
nodes or so; plain labels only (no HTML in labels). Invalid source is shown as
a code block.

```mermaid
flowchart LR
  UI -->|invoke| Go --> SQLite
```

## Page cards

For a mockup or a small interactive tool, write **one self-contained HTML
file** (inline CSS and JS; images as `data:` URLs) and link it with a page
part. Put it under `$BURROW_SESSION_DIR` unless it belongs in the project. The
path is absolute or relative to the chat's working directory and must end in
`.html`.

```visual
{"rows": [{"page": {"title": "Settings mockup", "description": "Two layouts side by side", "path": "/abs/path/settings.html"}}]}
```

The page opens in a sandbox: scripts run, but it has **no network at all**
(no fetch, no CDN scripts or fonts, no form posts) and no access to the app.

## Images

To show a screenshot (or any png / jpg / gif / webp you produced), save it
to a file and reference it with an image part. The path is absolute or
relative to the chat's working directory. The transcript stores **only the
path**, so save the file somewhere that lasts: `$BURROW_SESSION_DIR` or the
project, **not** `/tmp`. Put two images in `columns` for a before/after.

```visual
{"rows": [{"image": {"path": "/abs/path/after.png", "caption": "Settings after the fix"}}]}
```

## ```questions

Use this when you need the user's decisions, especially on several questions
at once. The user sees a form: clickable options for each question, an
"Other / note" field under each one, a notes box, and Send / Skip all
buttons.

```questions
{"questions": [
  {"header": "Storage", "question": "Where should drafts be saved?",
   "options": [{"label": "SQLite", "description": "Survives restarts", "recommended": true}, {"label": "localStorage"}]},
  {"question": "Which platforms need it?", "multiSelect": true,
   "options": ["Desktop", "Phone"]},
  {"question": "Name for the setting?", "options": []}
]}
```

- An option is a string, or `{"label", "description"?, "recommended"?}`. Mark at most one
  option per question as recommended.
- A question with `"options": []` is free text.
- End your turn after the block and wait for the user. The answer arrives as
  your next user message, in this shape:
  `Answers:\n1. <question>\n   → <choices>`. `(skipped)` means the user left
  that question blank, so decide it yourself and don't ask it again.

## ```options

Use this when you aren't sure how something should look: render 2 or more
versions (screenshots, short screen recordings, or HTML mockups) and let the
user compare them. The reply shows thumbnails and a Compare button that opens
a big side-by-side viewer where the user ticks one or more options (or None),
adds a note and sends.

```options
{"question": "Which sidebar density?",
 "options": [
   {"label": "Dense", "note": "8px rows", "media": ["shots/dense.png", "shots/dense-drag.mp4"]},
   {"label": "Airy", "media": ["shots/airy.png"]},
   {"label": "Cards", "media": ["mockups/cards.html"]}
 ],
 "current": ["shots/today.png"]}
```

- `media`: image (png, jpg, gif, webp, svg, avif), video (mp4, webm, mov) or
  `.html` files, relative to your cwd or absolute. An option's several media are
  its shots (overview, mid-interaction, a detail).
- `current` (optional): today's version, which the user can flick to while
  comparing.
- HTML runs sandboxed with no network: inline its CSS/JS/images or use local files.
- End your turn after the block. The answer arrives as your next user message:
  `Picked: B (Airy)` (several joined with ", "), a note on the following lines,
  or `None of them: <note>`.

## ```action

A button in your reply, drawn where the block is (put it under the line it is
about). Nothing runs until the user presses it, and it runs once.

```action
{"label": "Fill in the form", "kind": "new_thread", "brief": "Fill in the signup form at ... and report what failed."}
```

- `kind: "new_thread"` starts a sub-agent of this thread with `brief` as its
  task (its result comes back to you like any sub-agent's). A sub-agent's
  buttons can't start threads.
- `kind: "send"` + `"chat_id": N` sends `brief` to chat N as a message.
- Hovering shows the brief, so write it as the full task, not a title.
- Presses are checked against this thread's own permission mode, as if you
  had called `spawn` / `chat_send` yourself.
- The user's next message ends with one `[Pressed: <label>]` line per button
  pressed since; that job is already running, so don't start it again.

## ```draft

A message you wrote for the user to send: a Slack or Teams message, an email,
a Jira or GitHub comment. Always this block, never a plain code block — Burrow
also lists every draft of the thread under Highlights → Drafts. The first line
is JSON, the rest is the message exactly as it should go out:

```draft
{"kind": "jira", "to": "WEB-1234"}
Fixed per the review from 3 Dec:

- **Menu banner, target link:** category and URL can be picked again.
- **Cache:** the list reloads after a banner is created.
```

- `kind`: `"slack"`, `"email"`, `"jira"`, `"teams"` or `"github"`. `to` is optional
  (channel / recipient / issue key / PR), `subject` only for email.
- Slack: write Slack's own formatting — `*bold*`, `_italic_`, `<https://…|text>`
  (markdown links work too), `- ` for bullets (drawn as `•`). Every line is kept.
- Email: plain text; blank lines are kept, URLs and addresses become links.
- Jira, Teams, GitHub: markdown (`**bold**`, lists, `code`, links); line breaks kept.
- One block per message. Notes to the user (what to check, open questions) go
  outside the block, in your reply.
- The user gets a Copy button that puts the formatted message on the clipboard.
  Burrow draws it in the chat only when the user has turned drafts on; otherwise
  it shows as a plain code block, still readable — so never put anything but the
  message in it.
