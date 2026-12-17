# DESIGN.md — interface rules

This is the law for anything that touches the interface: dialogs, popovers,
keyboard handling, the top bar, the composer. A page that contradicts it is a bug
in the page. It is written as a register because the same mistakes kept coming
back, and every rule here was paid for at least once:

1. a modal that only closes with the X button or the scrim, so `Esc` does nothing
   when focus is anywhere else;
2. a shortcut typed into a component instead of registered once, so the hint
   drifts from the handler and never appears in the guide;
3. a harness/model inventory rendered as bare text with no search, so a long list
   is unusable and the brand mark is missing;
4. attachments hidden behind a mode switch instead of a direct button and a drop
   target, with no Composer-help entry;
5. keyboard movement that changes the selection without keeping the visible list
   in sync.

## Where the law is

This file is what applies **everywhere** — read it before any UI change. It grew
past three thousand lines, so the law for one surface now lives in its own file
and this one is the map. Open the topic file for the thing you are changing:

| Read | When you are changing |
| --- | --- |
| **this file** | a dialog, a drawer, a popover, an overlay, a shortcut, a key, a new surface, the loading budget, a stylesheet |
| [`docs/design/rosters.md`](docs/design/rosters.md) | a list, a table, a roster, a picker, a mark, a fleet scan |
| [`docs/design/composer.md`](docs/design/composer.md) | the message box, its host, attachments, voice |
| [`docs/design/goals.md`](docs/design/goals.md) | a goal, a plan, a task, a brief, the calendar |
| [`docs/design/threads.md`](docs/design/threads.md) | a conversation, its header, tags, archive, retention, erase-all |
| [`docs/design/delegation.md`](docs/design/delegation.md) | `@entity`, a fan-out, a team, a verdict |
| [`docs/design/artifacts.md`](docs/design/artifacts.md) | the shelf, an artifact, a turn's files, backups |
| [`docs/design/dashboards.md`](docs/design/dashboards.md) | a connector, a dashboard, an account, a cache |
| [`docs/design/common-mistakes.md`](docs/design/common-mistakes.md) | something looks wrong and you want to know whether it is known |

**A rule lives in exactly one place.** When a change teaches a new class of
mistake, add a row to `common-mistakes.md`; when it needs more than a row, write
a section in the topic file it belongs to and cross-link it. Shape — classes,
tokens, skeletons — is `design/contract.json` and the pages beside it; this tree
is behaviour. The rules that can be checked mechanically are enforced by
`tests/unit/ui-contract.test.cjs` (`npm test`).

## Five non-negotiables

### 1. Every dismissible surface closes on `Esc`

A modal, a drawer, a popover, a zoom overlay, a jump card, the keyboard guide —
if a person can dismiss it, `Esc` must do the same thing the scrim or the X
button does. Not a different thing: the *same close function*, so both paths
reset the same state.

Use the shared stack, never a local key listener:

```js
import { useDialogDismiss } from '@/composables/useDialog'

useDialogDismiss({
  active: () => open.value,   // a ref or a getter
  close: () => emit('close'), // same function the scrim calls
  guard: () => busy.value,    // optional: ignore Esc while a request is in flight
})
```

`src/composables/useDialog.js` keeps **one** window keydown listener and a
stack of open surfaces. Whatever opened last closes first: a picker inside a
dialog closes before the dialog; a dialog closes before the page behind it.
Every surface registers itself — dialogs, `PickMenu`, `ModelInput`,
`MarkPicker`, the artifact zoom, the thread minimap card. Components that
render a popover *inside* a dialog must register, or the dialog will close
under the popover.

**Do not** put `@keydown.esc` on the modal element. It only fires while focus is
inside that element, which is exactly the bug this file was written for.
**Do not** add a per-component `document.addEventListener('keydown')` for
Escape; two layers then fight, or close together.

The composer's `/` and `@` menu is a surface in that stack too: it registers with
`useDialogDismiss` while open, so one Escape closes the menu and leaves the
dialog that hosts the composer standing. Before that it listened only on its own
textarea, the capture-phase dialog listener ran first, and the first Escape threw
the dialog away with the menu.

### 2. Every shortcut lives in one catalog

`src/lib/shortcuts.js` is the single source. It holds the action id, the label,
the description, and the two combo variants (desktop app / browser tab). The
top-bar guide (`ShortcutsDialog.vue`) renders this list and nothing else.

```js
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'

if (matchesShortcut('rail', event)) { /* ... */ }   // handler
const hint = shortcutLabel('rail')                  // tooltip / <kbd>
```

- Never write a combo into a template or a handler. `⌘N`, `Ctrl+Shift+L`,
  `⌘⇧E` and friends must not appear outside `shortcuts.js`.
- A browser tab cannot use several Cmd/Ctrl combos its chrome owns; the catalog
  carries a `browser` variant (`Alt/Option+Shift`) and matching accepts either.
- When the desktop combo is something the browser already does — Ctrl/Cmd+Shift+V
  is paste-as-plain — the tab must *require* the browser variant:
  `matchesShortcut(id, event) && (isDesktopApp() || event.altKey)`. See `voice`.
- Adding a shortcut is two edits: an item in `SHORTCUT_GROUPS` and a
  `matchesShortcut('<id>', event)` branch in the handler. The guide updates
  itself; no second list to keep in sync.
- If an action gets a shortcut, it belongs in the guide. A shortcut nobody can
  discover is a private joke.

- **A key printed on a control inside a dialog is that dialog's promise.** The page
  handler returns as soon as any surface is open (`dialogDepth()`), which is right —
  but the confirmation printed its primary's key on `Create goal`, and the key did
  nothing: the guard returned before the match. A dialog whose footer advertises a
  combo answers it itself (the confirmation handles `goal-draft` before the guard
  and hands everything else, Escape included, to the dismiss stack). The rule is
  narrow and worth stating: **if a hint is visible while a dialog is open, the
  dialog is what makes it true.**

### 3. Inventories are searchable and carry their brand marks

A machine's harness/model inventory is a list, not a paragraph. It can hold
hundreds of model ids, so the page must let a person narrow it without relying
on the browser's Find.

- Every harness id/name shown in a list, card, detail row or picker uses
  `<HarnessIcon :name="id" />` from `src/components/HarnessIcon.vue` next to the
  label. The icon is the `thesvg.org` mark for that harness, not a generic dot.
- A harness/model list (machine detail, capability panel, future runtime picker)
  has a visible search input. It filters case-insensitively over the harness id,
  label, path, default model and model ids.
- Show the result count and an empty state ("No harness or model matches …").
  Do not render an empty panel with no explanation.
- Keep the search input on the page; do not hide it behind a menu or require
  `Ctrl/Cmd+F`.
- Long model lists stay inside a bounded scroll area; do not let the page grow
  by hundreds of rows.
- **A shipped connector's mark always carries its own colour.**
  `IntegrationMark` draws two kinds of mark: `int-mark-brand` brings its own
  palette (Gmail, Drive, YouTube, Clockify, Fitbit, Lynk.id, YouTrack), and
  `int-mark-mono` is one path drawn with `currentColor` (GitHub, X, Threads,
  Reddit, Tailscale, Open Design). A mono mark has no palette of its own, so its
  **tile is the brand**: `src/styles/connectors.css` gives every mono id a
  `--mk-ground` and a `--mk-ink`, and the glyph is knocked out of that ground.
  Drawing it as a flat glyph on the neutral tile made those six read as “no
  colour” beside Gmail's red — and it was paid for twice, because the first fix
  recoloured the glyph and left the tile blank. `tests/unit/ui-contract.test.cjs`
  reads every `int-mark-mono` block and fails one with no ground, so a new
  connector's mark cannot ship colourless.

#### A capability read is two calls, and the cheap one paints first

Account → Integrations is three services, each answering "is this usable" by
spawning a binary or searching a remote server. One response carrying all of it
made the page paint nothing until the slowest probe answered.

- **Split the read by its cost.** `integrations.list` is the preference file and
  one `stat` per binary; `integrations.probe` is the status line, and it is the
  only call that spawns anything. The rows land from the first, each saying
  `not probed`, and the page is usable while the CLIs are still being asked.
- **Cache the expensive half, and say whose clock it is.** The probe is cached in
  main for minutes and in the store for the session; the bar prints `just now ·
  cached` so a stale line is never mistaken for a fresh one.
- **`Refresh` is the only thing that pays again.** One button, one call with
  `force: true`. Do not re-probe on mount, on every tab focus or on every write —
  a switch patches its own row and nothing else.
- **A status that could not be read is a sentence, not a zero.** "not probed" is
  a state; "not runnable · ENOENT" is the answer a person can act on.

#### Inventory row density

A capability row is a compact control, not a card heading.

- Keep three visual levels in the summary: `HarnessIcon` (12px), the label
  (12px / 600), and one muted count (10px). Do not let the row inherit the
  page's heading or body size.
- Use **one separator system**. Put a top border on rows after the first
  (`border-top` + `:first-child { border-top: 0 }`), or a bottom border on all
  but the last. Never add a container top border *and* a row bottom border —
  the first row then reads as a double border.
- Do not repeat a state that the count already implies. “0 models” is enough in
  the summary; put “no model list reported” in a tooltip or the expanded body.
- Keep model/ID chips at 9.5–10px, and their container scrollable.
- Check at least one zero-model harness and one harness with hundreds of models
  before calling the row finished.
- The expanded body is where the path, default model, source note and model
  list belong. The summary stays one line.

### 4. The composer separates prompts from attachments

The message box is for the prompt. Attachments belong in a tray below it.

- The composer dock accepts dropped files and has a paperclip/folder button
  immediately before send. The same attachment path works for local and remote
  runs; there is no attachment-mode tab or toggle.
- Files, MCP servers and mention attachments are chips below the prompt, not
  text inside it.
- Selecting `@file` or `@mcp` adds/removes a chip; removing the chip removes the
  attachment without rewriting the sentence.
- A dropped file is read into the attachment list; it is not pasted into the
  prompt.
- Skills are not attachments in the `@` language. They keep the slash forms
  from Composer help: `/workspace:<name>`, `/<harness>:<name>`, `/<name>`.
- A **single** slash resolves against the active execution context. On a remote
  thread that means the skill must already exist on the target, and the `/` menu
  lists that host's skills.
- **Double** slash (`//workspace:<name>`, `//<harness>:<name>`, `//<name>`) sends
  the local copy; on remote it installs there and backs up the previous skill.
  The `//` menu deliberately lists this machine's skills, not the remote host's.
- Double at (`@@<mention>`) marks a local mention. A single `@` belongs to the
  thread's execution context; a remote thread must not resolve it locally.
- Every attachment token shown in the UI must appear in **Composer help** in the
  same change. Do not invent a token that the help does not document.
- Remote `@file` uploads are temporary; remote `/workspace:` skills are
  persistent in the target harness and need a backup.
- **"Share" and "copy" say what they will actually do.** A browser tab can hand
  over a URL and has the Web Share API; the packaged app has neither, so it puts
  the *id* (rail) or the *link* (`entity://`, message) on the clipboard and the
  label says which. Never a quoted reference block — it pasted as prose wherever
  a link was wanted.
- **A dialog over a rendered page owes Escape twice.** The one dismiss stack
  covers every surface in the app window, but a click inside an iframe takes
  focus out of that window, so the key never arrives. A frame that hosts page
  content forwards Escape itself (`@escape`), and any picker inside it registers
  with `useDialogDismiss` so one Escape still closes one layer.
- **A control belongs to the composer, not to the page that hosts it.** The
  composer is mounted in the chat dock and, unchanged, on the goal form. Its
  controls' CSS therefore lives in `SlashComposer.vue`, scoped to the component
  — `.slash-enh` was styled under `.cp-dock`, so on the goal page the same
  button rendered as a raw `<button>` with a bevel and a `⌥⇧↵` keycap inside it.
  A host styles the host; it does not own the box's buttons. The shortcut for a
  control goes in its tooltip, never as a second keycap inside it.
- **A draft belongs to the thread it was typed in.** The composer is one box for
  every conversation, so the text is keyed by thread in the store and persisted
  in `localStorage` (`src/lib/drafts.js`) — never in the workspace files, which
  the renderer only writes through the call table. Switching threads swaps the
  box; leaving and coming back restores it, and a reload does too. A send
  empties only its own thread, and a failed send puts the words back.

### 5. Keyboard movement follows the visible selection

- Arrow-key movement in a list must also move the scroll position. Use
  `scrollIntoView({ block: 'nearest' })` in a `nextTick` after changing the
  active index.
- A rail search shortcut targets the **active** rail, not a fixed panel. Query
  the visible second-tier search field instead of importing one component.
- Previous/next conversation shortcuts live in the shortcut catalog and wrap at
  the ends only if the rail wraps; they are not a hidden component handler.
## A dialog reads as a dialog, and its scrim is not a drawer's

`.modal` is 520 px and a drawer is 430 px; both sat behind the same 24% scrim, so
"a place you must answer" and "a second view of this row" looked the same. And one
surface took a width class nobody had written a rule for, which is how a dialog
became a 1080 px slab.

- **A dialog is `min(px, vw)`, and the ceiling is a reading decision.** 520 px is
  the default; a surface that shows a two-column diff may ask for ~860 px, and
  beyond that the extra width buys nothing but a slab. Never a bare width, and
  never a class with no rule behind it (`modal-wide` had none for two releases).
- **One padding scale per dialog.** Declare it on the surface's own selector
  (`.learn-modal { --learn-pad: 20px }`) and spend it on `.mo-head`, `.mo-body`
  and `.mo-foot`, so all three bands line up on one left edge. `.mo-head` owes
  the body a bottom gap; a head with `padding-bottom: 0` butts a scrolling body.
- **The two-column diff is a wide-window luxury.** Below **760px** it stacks into
  one labelled column and gives the body its only scroller; `min-width: 0` and
  `overflow-wrap: anywhere` stay on every cell. A second scrollbar at 390 px is
  the failure, not a clipped line.
- **The close control is the shell's, never the dialog's.** A close is
  `<button class="x mo-x">` — `.x` draws the 28 px hit, the hover fill and the
  focus ring; `.mo-x` only says *top-right*. A bare `<button class="mo-x">` gets
  the user agent's border, which is what the goal dialogs shipped: an X in a box
  that belonged to no design system. If a dialog needs a different X, the shell
  changes for every dialog.
- **`scrim-dialog` is the one dialog variant**, next to `.scrim` in
  `surfaces.css`: deeper (42%) and blurred. Drawers keep the base scrim. Do not
  fork one variant per dialog — `EntityLearnDialog` is the surface that paid for
  the rule, and a second dialog that needs a third darkness is a third mistake.

### A review is bought once, with its scope on screen

Learning used to open, spend a harness turn, and only then say how much it had
read. The scope is the thing a person is paying for, so it is chosen first.

- **Opening a dialog is not running it.** `EntityLearnDialog` shows its scope
  form with one primary in the *body*; the footer keeps its three verbs. The
  clock starts when that primary is pressed, not on open.
- **The count, the dates and the ceiling are named.** A number field capped at
  the entity's own conversation count, presets (`5 / 10 / 25 / All`), a `since` /
  `until` pair where empty means no bound, and a busy line that says `Reading 12
  of 34 conversations, since 2026-11-01` beside a ticking `mm:ss`.
- **The renderer proposes, the main process validates.** `limit`, `since`,
  `until` and `ids` are re-read at the trust boundary (`electron/learn.cjs`
  `scopeOf`): a non-integer, a `0`, an unparseable day or an empty id list throws
  with a sentence — never a silent fall back to the ten most recent.
- **A scope is filtered before it is counted.** Dates and ids narrow the set,
  then the limit cuts it, so "3 of 5 asked" means five matching threads existed
  and three were read — not three inside a scan of three.
- **A ceiling nobody can move is stated.** The wait names its limit
  (`gives up after 5 minutes`) from a constant that mirrors `TIMEOUT_MS`; there
  is no streaming for `entity.learn`, so a clock is what the wait has.

### A write is confirmed by a summary; the goal is edited in step 1

`Create goal` used to store on click, then briefly opened a second copy of step 1's
form. Both were wrong: a count confirms nothing, and a form in a dialog is not a
confirmation — it is the same form twice, with two validation states to keep in
sync. Editing the goal belongs in the step that owns it.

- **One form, one mount.** `GoalFields` is rendered by step 1 and nothing else.
  Step 2's `Back` returns there; if the fields still match the plan the primary is
  `Back to the tasks`, and if they changed it is `Draft again`. That button, not a
  dialog, is the explicit act that changes the plan's shape.
- **Two documents, two drawings.** The confirmation's two cost choices were one
  bordered box with two paragraphs at 540 px: a footnote, not a choice, and the
  second option's price line was cut by the shell's 620 px ceiling. It is one row
  per document now — a checkbox, a drawing of what you get (a page, a stack of
  pages), the sentence, and the price in a mono line of its own — in a 700 px
  dialog with its own height cap. A page and a stack of pages are different things
  and different costs; they should not share a line.
- **The confirmation reads the plan back as facts.** `Title · Plan · Work goes to
  · Deadline · Planned by · Who can see it`, then `Edit the goal` (closes and
  returns to step 1), `Cancel`, `Create goal`. No fields, no second step.
- **Nothing is written until the primary says so**, and a refusal lands in the
  dialog that asked — closing it to read the error moves the person away from the
  fix.
- **A confirmation is dismissible like any surface.** `useDialogDismiss`, the
  `scrim-dialog` variant, and the `x mo-x` shell control.
## A popover is never a child of the row it belongs to

The task row's `⋯` menu was `position: absolute; top: 28px` inside the plan card.
The card and the task list both set `overflow: hidden` (for their rounded
corners), so the menu was clipped by the very surfaces it opened over: on the
last rows it was cut in half, and `Remove task` — the bottom item — could not be
clicked. A menu that is drawn but not hittable is worse than no menu.

**The rule.** Every anchored overlay (a row menu, a picker, a filter popover, the
composer's `/` and `@` menu) is teleported to `<body>` and `position: fixed`,
with coordinates computed from the trigger. `PickMenu` already worked this way;
the row menu and the composer menu did not.

**A full-screen surface is teleported too**, and for a different reason: a
stacking context. `ArtifactDialog` was a child of the view it covered, and the
app top bar is `position: relative; z-index: 30` — so the dialog's `z-index: 95`
counted for nothing outside its own ancestor, and the top bar painted over the
artifact's bar. The X, Share, Download, Reveal and Delete all sat at y ≈ 19 under
the chrome: drawn, focusable, unclickable. `z-index` only competes inside one
stacking context, so the surface that is meant to own the window is mounted on
the window (`<Teleport to="body">`), not on the page beneath it.

The composer menu was the second instance of the same bug, one surface away:
absolute inside the composer, so in a task dialog whose body scrolls it opened
upward under the body's top edge — visible in the DOM, half of it unreachable.
It is teleported now, and its stylesheet `max-height` moved to 320 px so the
placement can measure the natural height before choosing a side; a clamp applied
by CSS before the measurement is how a menu ends up 50 px taller than the space
that was reserved for it.

- **Teleport, do not nest.** `position: fixed` is not enough if the element is
  still a DOM child of a scrolling or clipped box: the browser clips it before
  the viewport matters. `Teleport to="body"` makes the overlay a sibling of the
  page, so no ancestor's `overflow` can reach it.
- **Measure, clamp, flip.** Read the trigger's rect, choose the side with room
  (below if it fits, otherwise above), cap `max-height` to the space on that
  side, and clamp `left` to the viewport with an 8 px gutter.
- **Re-place on scroll and resize**, in capture phase for scroll — the trigger
  can move under the overlay, and a menu left at the old coordinates is a menu
  pointing at the wrong row.
- **Close on outside click and on Escape.** Escape goes through
  `useDialogDismiss`, so it closes the menu before the dialog beneath it.
- **`z-index: 110`** (the picker's number) — above panels and dialogs, below the
  artifact and command overlays that must cover everything.

**Checklist for any new dropdown.** Teleported · fixed · measured · flipped ·
clamped · re-placed on scroll/resize · closes on outside click · closes on Esc ·
focusable items. A `position: absolute` menu inside a card is a bug, even when it
looks right in the row you happened to test.

**A desktop track needs a phone rule.** The goal table grew a second menu column
for the lock button (54 px). Written after the media queries, that grid also
applied at 430 px, where the title had no room and rendered one letter per line.
Any per-surface grid override belongs either inside the mobile block or below it
with its own phone override — and it needs a screenshot at 430 before it lands.
## A control that cannot act is not drawn

A composer draws a stop button while `sending`, and an `Enhance` while there is
text. In the plan's drawer neither has a handler — the turn is a one-shot and
nothing enhances a message — so both were visible and dead. Pass
`show-enhance="false"` and do not pass `sending`; show the work with the app's
spinner in the drawer's own wait row instead. A disabled control is honest; a
live-looking one that swallows the click is not.
## Surfaces and where they live

| Surface | File | Dismissal |
| --- | --- | --- |
| Keyboard guide | `src/components/ShortcutsDialog.vue` | Esc, scrim, Done; top-bar button, `?` |
| Command palette | `src/components/CommandPalette.vue` | Esc, `⌘K` |
| New thread | `src/components/NewThreadDialog.vue` | Esc, scrim, Cancel (guarded while saving) |
| Projects index / project page | `src/views/ProjectsView.vue`, `src/views/ProjectDetailView.vue` | page surfaces; `.entp-bar` geometry, `Projects` is the only current rail destination; second tier is the project list or that project's work list |
| New project | `src/components/ProjectCreateDialog.vue` | Esc, scrim, X (guarded while saving); focus returns to the invoking button |
| Project delete / archive / memory forget | `src/views/ProjectDetailView.vue`, `src/components/ProjectMemorySection.vue` | Esc via `useDialogDismiss`, scrim, Cancel (guarded while busy) |
| Harness & MCP dialogs | `src/components/ChatHarnessDialog.vue`, `ChatMcpDialog.vue` | Esc, scrim, X |
| Execution timeline | `src/components/TimelineDialog.vue` | Esc, scrim, Done (arrows step) |
| Entity create / clone / configuration | `EntityCreateDialog.vue`, `EntityCloneDialog.vue`, `views/EntityDetailView.vue` | Esc, scrim, X (guarded while saving) |
| MCP add / pool JSON | `src/views/McpView.vue` | Esc, scrim, Cancel (guarded while saving) |
| Remote connect / status | `RemoteConnectDialog.vue`, `RemoteSyncPanel.vue` | Esc, scrim, X (connect guarded while busy) |
| Workspace wizard | `src/layouts/HubLayout.vue` + `WorkspaceWizard.vue` | Esc, scrim |
| Entity / MCP detail toolbar (`.detail-view` + `.entp-bar`) | `EntityDetailView.vue`, `McpServerView.vue` | Sticky glass in the thread header's material — not a card: spans the content area, flush under the top bar, page scrolls beneath it |
| Entity learning review | `src/components/EntityLearnDialog.vue` | Esc, scrim, Cancel (guarded while applying); the scope is chosen in the body, the footer keeps Cancel / Copy / Apply; `entity.learn` writes nothing |
| Mark picker, pick menus, model suggestions, zoom, minimap card | `MarkPicker.vue`, `PickMenu.vue`, `ModelInput.vue`, `ChatArtifacts.vue`, `ThreadMinimap.vue` | Esc via the same stack |
| Thread tags | `src/components/ThreadTagsDialog.vue` | Esc, scrim, Cancel (guarded while saving) |
| Artifact document editor | `src/views/ArtifactDetailView.vue` | page surface; Save button and the catalog `save` shortcut |
| Artifact shelf (works, not rows) | `src/views/ArtifactsIndexView.vue` | page surface; `.ash-bar` is the page's top edge (`.entp-bar`'s geometry, full-bleed, 56px, sticky glass); `Esc` closes the opened work before it leaves the page |
| Thread metadata | `src/components/ThreadMetadataPanel.vue` | Esc (an open path row folds first), close button; chat-header toggle + shortcut |
| Delegation hold (a plan waiting for you) | `src/components/DelegationHold.vue` | Esc cancels (not while Run is in flight); Cancel, Stop and expiry settle it |
| Definition write (a rewrite waiting for you) | `src/components/DefinitionWriteCard.vue` | Esc = `Not now` (not while Apply is in flight); Apply is the only other answer |
| Transfer sheets (send one connector out, a connector file in, where a workspace lands) | `src/components/ConnectorShareDialog.vue`, `ConnectorAlreadyHereDialog.vue`, `TransferPlacementDialog.vue` | Esc, scrim, Cancel (guarded while a file is being written); the passphrase question comes before the arrival choice |
| Voice mode | `src/components/VoiceChatDialog.vue` | Esc, scrim, close button; composer microphone + shortcut |
| Composer failure band | `src/components/SlashComposer.vue` | Esc (the same `dismiss` emit as its `×`; an open attach menu closes first, it is its own stack entry); `Try again` re-sends the preserved draft; it also clears when another thread is opened |
## Every searchable list says ⌘/ (⌥/ in a tab), in the same pill

A rail or a roster that can be searched carries the key in the field itself:
`<kbd class="search-kbd">{{ shortcutLabel('inventory-search') }}</kbd>`, one class,
one look (control border, mono, micro type), hidden on `:focus-within` because the
key has done its job by then. The conversations rail set the pattern; the artifact
rail, the entity rail, the skills roster and an MCP server's tool list all wear it.

One key, one meaning, whichever list is on screen — the **conversations rail**, a
second-tier **rail**, the **skills roster**, the **tool list**. The id is always
`inventory-search`; a surface owns the handler only if it owns the field:

| surface | handler | target |
| --- | --- | --- |
| conversations rail | `ChatHistoryRail` | `.rchat-search input` |
| second-tier rails (artifacts, entities, …) | `HubLayout` | `.rail-t2 input[type="search"]` |
| skills roster | `SkillsView` | the roster's search |
| MCP server tools | `McpServerView` | the tool list's search |
| an entity's memory | `EntityDetailView` | the Memory section's search |

**A search key carries a modifier, never a bare character.** It began as a bare
`/` and that was wrong in the only way that matters: a bare key fires wherever the
caret is, so typing `http://…` into *any* field jumped to the rail and ate the
slash. `⌘/` (Option+/ in a browser tab) cannot be typed by accident, which also
means the handlers no longer needs an `isEditable` guard — a `/` inside the
composer is still the skill menu, a `/` in a path still types.
`metadata` moved to `⌘⇧/` because one combo may not answer two questions.

The other two keys that name a *place* rather than a list: `thread-search`
(Option+Shift+F) puts the caret in **this thread's** search — which reads the
thread's own messages, not the DOM, so `⌘F` cannot replace it — and
`entity-chat` (Option+Shift+N) opens a chat with the entity whose page you are
on. A digit combo is matched by its **physical key** (`event.code`), because
Option+Shift+1 produces `!` on a Mac — the character never survives the
modifier.
## The guide in the top bar

The small keyboard button sits next to **Search** in the app top bar and opens
the same dialog from every hub page. `?` opens it when focus is not in a field;
`Esc` closes it. It is generated from `shortcutGroups()` — there is no content
to hand-edit when a combo changes.

`Composer help` (the `?` inside the message box) is separate on purpose: it
documents everything the composer itself understands — `/` skills, `@` mentions,
arrow keys, `Tab`, Enter/Shift+Enter and sending — not app-wide navigation.
## Loading budget

The renderer starts as a shell and fetches a screen only when it is opened. The
sign-in page must not download the chat, the chat must not download the MCP
inventory, and Markdown parsing must not happen until a reply needs it.

- **Screens are chunks.** Every `component:` in `src/router.js` is a
  `() => import(...)`. The entry (`main.js`, stores, `App.vue`) imports no view,
  no layout and no component.
- **The parser is a chunk.** `marked` and `dompurify` are imported only by
  `src/lib/prose-engine.js`; components call `renderProse()` / `proseReady`
  from `src/lib/prose.js`, which loads the engine on first use and renders
  escaped text until it arrives.
- **Heavy overlays are async.** The command palette uses
  `defineAsyncComponent`; the workspace wizard is `v-if`-mounted. A dialog that
  is only opened from an already-loaded screen does not need its own chunk.
- **Prefetch on intent.** The sign-in form warms the hub shell when a field is
  focused or the submit button is hovered; nothing is fetched for a visitor who
  never reaches for it. Never prefetch on the critical path.
- **Charts are a chunk of their own.** `EChart.vue` imports
  `src/lib/echarts-core.js` with `import()`. Views import formatting from
  `src/lib/chart-math.js`, never the renderer, or the library lands in a route
  chunk.
- **The code editor is a chunk until a code artifact is opened.** `CodeEditor.vue`
  imports `codemirror` and `@codemirror/lang-python` with `import()` inside
  `onMounted`, so the artifact route does not pay for an editor a reader never
  opens.
- **The terminal is a chunk until it is opened.** `@xterm/xterm` (287 kB) and its
  fit addon are imported by `src/lib/terminal.js` on first open, behind a cached
  promise that retries after a failure. A conversation that never opens a shell
  never downloads an emulator.
- **Read locally, in parallel.** Independent reads go out together
  (`loadScope`), and nothing is awaited that the first paint does not need.
- **Long lists mount from the end.** A thread paints its newest rows first and
  fills older ones on the next frames or when someone scrolls back into them
  (`MessageList`). Do not measure every row on scroll — `ThreadMinimap` tracks
  the reading position with an IntersectionObserver, not a per-row rect loop.

`npm test` fails if a view is imported statically, if the entry reaches for a
screen, or if `marked`/`dompurify` appear outside the prose engine. `npm run
build` prints the chunk list — the entry chunk should not grow without a reason.
## Stylesheets are split by surface

`src/styles/app.css` is a list of `@import`s and nothing else, and **that list is
the cascade order**. Each sheet beside it owns one area of the interface. The
split is order-preserving by construction: the sheets in import order rebuild the
single file this used to be, so a rule may move between them without changing
what wins.

| Sheet | Owns |
| --- | --- |
| `tokens.css` | `:root` — the palette, the type stacks, the corner and type ladders — and the dark override |
| `brand.css` | the character's mark and the mark picker |
| `rail.css`, `chat-rail.css`, `chat-rail-rows.css`, `rail-two-tier.css` | the rails, in the order they were built |
| `chat.css`, `chat-thread.css`, `chat-history.css`, `chat-minimap.css` | the thread: page, turns, history, jump pill |
| `surfaces.css`, `responsive.css` | dialogs, palette, toast, and every breakpoint |
| `messages.css`, `context.css`, `inventory.css`, `cards.css` | the primitives a page is assembled from |
| everything else | one screen family each: `directory.css`, `dashboard.css`, `wizards.css`, `forms.css`, `backdrops.css`, `account-*.css`, … |

Rules that keep it that way:

1. **A rule lives with the surface it paints**, not with the screen that happened
   to add it. A new sheet means a new `@import` in `app.css`, in the place that
   matches where its rules sit in the cascade.
2. **`border-radius` and `font-size` are steps on a ladder**, never a number:
   corners `--r-2xs` 2px → `--r-xl` 20px → `--r-pill` 999px; type `--fs-micro`
   9px, `--fs-meta` 10px, `--fs-label` 11px, `--fs-secondary` 12px, `--fs-small`
   13px, `--fs-body` 14.5px, then `--fs-h6` 16px → `--fs-h1` 30px. Two values stay
   literal on purpose because they are not steps: `50%` (a circle, not a corner)
   and any relative size (`em`, `%`, `clamp()`, `inherit`) — those are meant to
   follow their context. `npm test` fails on a raw number or a `var(--r-…)` /
   `var(--fs-…)` that is not declared; a typo in a step name would silently fall
   back to a square corner or an inherited size.
3. **Find a selector with `grep`, not by guessing the sheet**: rule names are the
   stable thing, file names are the map.
## When you add a surface or a key

1. New dialog/drawer/popover: add the close button, the scrim, and
   `useDialogDismiss({ active, close, guard })`.
2. New shortcut: add it to `SHORTCUT_GROUPS` in `src/lib/shortcuts.js`, then
   match it in the handler with `matchesShortcut`.
3. Render every hint through `shortcutLabel` — never a literal.
4. Run `npm test` (static contract) and open the guide with `?` to confirm the
   new row appears and closes the surface it belongs to.
5. If the page renders harnesses, use `HarnessIcon` beside every label.
6. If the page renders an inventory (harnesses, models, MCP tools, files), add
   a search input unless it is guaranteed to stay shorter than one screen.
7. If the page has a composer, put a direct attachment button before send, accept
   drops on the dock, and document every token in Composer help.
8. If arrow keys move a selection, scroll the active row into view. If a shortcut
   targets a rail, resolve the active rail instead of a fixed component.
9. For inventory rows, test zero data, hundreds of items, one separator system,
   and a compact summary. Details belong in the expanded body.
10. If the page lists links or paths, derive them from the transcript, stat every
    local path, and validate membership again in the main process before acting.
11. If the change taught you a new failure mode, add a row to
   [`docs/design/common-mistakes.md`](docs/design/common-mistakes.md). If it
   introduced a new kind of surface, add it to **Surfaces** above.
12. If the page reads a remote service into numbers, it is a dashboard: cache it
   for a day in a JSON file under `~/.entity/`, re-read only on an explicit verb
   or the expiry, and print the rule from `cacheTtlMs` (see
   [`dashboards.md`](docs/design/dashboards.md#a-dashboard-caches-for-a-day-in-a-file)).
   If the service also limits by the hour, count the calls and refuse before
   spending them (see
   [`dashboards.md`](docs/design/dashboards.md#a-read-only-dashboard-still-spends-somebodys-budget)).
13. A dashboard tab with more than one view keeps its view in the address —
   `?tab=dashboard`, and any filter that is a place a person would want to reopen.
   Validate what came in the URL against a closed set and drop the rest; never
   resolve "today" in the renderer, and never send a value the main process did
   not define back to it.
14. Styles go in the sheet for the surface (see **Stylesheets are split by
   surface**), and a corner and a type size come from the ladders in
   `tokens.css`.
