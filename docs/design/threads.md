# Threads and retention

A conversation: what it shows while it runs, the glass bar over it, what the chat
left behind, the three lifetimes a thread has, and the two rules that decide when
one archives itself.

---

## A retention rule is a chart, and a deadline the app can miss

Workspace settings → Chats decides when a silent thread archives itself and when an
archived one is removed. It is the artifacts shelf's shape (two thresholds, a
histogram, a forecast) applied to a different population, so the two pages read as one
system.

- **Two thresholds, two clocks.** ① counts silence since the thread's last message;
  ② counts days *in the archive*. A thread that goes silent today dies at
  `archiveAfter + deleteAfter` days of silence, and moving ① moves both lines. Copy that
  says "delete after 180 days" while the line sits at 210 is the bug to avoid.
- **The chart is the control, not a picture of it.** The dashed lines *are* the
  thresholds; the rows underneath move them. A member who cannot say what "30 days"
  costs tonight has been given a number field, not a setting.
- **The legend describes the axis, the forecast describes the pass.** One object
  (`rowFor`) answers two questions: `region` ignores the protections (where a thread
  sits relative to the two lines — what the legend, the bars and the two effect counts
  show) and `outcome` applies them (what tonight's pass will actually do). Computing
  the legend from the pass would make "Archived 26" disagree with the bars; computing
  the pass from the region would delete threads a protection was holding.
- **`Never` is a unit, not a switch.** Both rules on `Never` is retention off, and the
  card says exactly that instead of leaving two dead rows.
- **A cadence plus a deadline, never a bare hour.** The app is open all day and shut at
  night, so an appointment is a time nothing runs at. `every day by 03:00` means "at most
  a day behind, and not before 03:00"; the boot tick catches a deadline that passed
  while the app was closed, which is why the copy says "or at the next launch".
- **Only an opted-in workspace is swept.** The rule lives in `<workspace>/retention.json`
  and the first read of the tab creates it. No file, no pass: installing the app never
  archives a history nobody has looked at.
- **A shared shelf has one sweeper, and the rule names it.** The artifact rule is workspace
  configuration in `workspace.json` (an owner or admin sets it once, the server refuses
  anyone else), and its `executor` says which machine runs the pass: the owner's machine
  by claim, the machine that was picked, or the sync host. Every other clone shows the
  thresholds and stands down — its tick and its "Archive due now" refuse. A per-machine
  schedule on a shared shelf is not a schedule, it is N machines deleting one file from
  each other's list.
- **A schedule belongs to the workspace, not to a card.** The Chats card and the Artifacts
  card read the same cadence and deadline (the artifact rule in `workspace.json` owns them;
  a chat-cadence edit writes there). The populations still differ: chats never sync, so
  every machine sweeps its own at that schedule, while the artifact sweep runs only on the
  machine that was picked.
- **The picker lives on the machine's own card.** Workspace → Machines shows one card per
  machine it can run on — this machine and the sync host — and the card carries the
  "run the sweep here" action; the top of the page carries a warning only while nothing has
  claimed the sweep. An ssh host is a run target, not a daemon: a sweep only runs where the
  workspace is, so ssh cards have no such action, and the machine inventory has a search
  field like every other list.
- **The rule travels; the facts do not.** Thresholds, cadences and the executor sync.
  The archive folder, the archive date per file, the opened map and the moment this
  machine took the sweep over stay local. A machine that takes an existing sweep over
  inherits no age — a file nobody opened counts from its mtime or the takeover, whichever
  is later — so a hand-over cannot archive a shelf that was healthy elsewhere.
- **A pass is idempotent and its archive date is stamped once.** A scheduler that runs
  every thirty minutes must not reset the clock a "days in the archive" rule counts.
- **The card is counted once, and it dates its own answer.** The card's arithmetic *is*
  the whole workspace: every thread matched against the shelf for ③, every live
  transcript scanned for a reference for ④. On a 148 MB `chats/` that was eleven seconds
  on every visit, because the mount re-read it every time. So the expensive half lives in
  the main process keyed on what the files themselves say — the transcript's
  `mtimeMs:size` plus the shelf's — ③ is asked only about the threads its own line can
  reach (an archived thread inside ② keeps its place whatever it saved), and the card
  prints `read 4 min ago` beside one `Refresh` that carries `force: true`. A pass never
  rides the cache: `run()` forces, because that is the one caller where a minute-old
  shelf must not decide what leaves the disk.
- **A disabled or absent control states its own state.** `only when I ask` removes the
  `by` word and the time field from the row rather than leaving them contradicted.
- **② at ≤ 7 days is a stated consequence, never a modal.** The value is legal, the field
  that caused it is on screen, and the banner outlives the click.
- **The archive is a place, not a lock.** Answering an archived thread brings it back
  (and stops its delete clock) — written as its own write, before the turn's metadata
  baseline, so the turn's later save cannot adopt the archive straight back.
- **Grid tracks that hold cards are `minmax(0, 1fr)`.** A bare `1fr` is
  `minmax(auto, 1fr)`: the track grows to the card's min-content and the shell hides the
  overflow, so a phone silently loses 45 px of every settings card.

### A deadline the person cannot move is a bug report

A turn is stopped by a wall clock, and that number used to be `ENTITY_TURN_TIMEOUT_MS` —
an environment variable nobody sets. The complaint was exact: "there are no options to
control the maximum chat timeout limit".

**Three clocks, three questions, and only one of them was ever a setting.**

| clock | stops | default | range |
| --- | --- | --- | --- |
| `turnTimeoutMs` | a turn that is working and will not finish | 3 h | 10 min – 6 h |
| `idleTimeoutMs` | a harness that says nothing while it thinks | 15 min | 5 – 120 min |
| `toolIdleTimeoutMs` | a harness waiting on a tool it started | 45 min | 10 min – 3 h |

- **A clock is a setting, and it lives on the card it bounds.** Workspace → Chats carries
  *How long a turn may run, and how long it may stay silent* under the two retention
  thresholds: same card, because both are about threads; a separate block, because one
  counts *silence* and the other counts *wall time* — and because the two silence budgets
  are a third question again. Never on the same list.
- **Read it when the turn starts.** A deadline resolved at `require` time cannot move until
  the app restarts, which is not a setting. `turnTimeoutMs()` is called at spawn, so the
  next message is the first one that gets the new clock. The two silence budgets are read
  **once, together** (`turnTimeout.silence()`): the timers are re-armed on every chunk of
  stdout, and a file read there would be a cost paid a thousand times a turn.
- **The environment still wins, per clock, and only that field goes read-only.**
  `ENTITY_TURN_TIMEOUT_MS`, `ENTITY_IDLE_TIMEOUT_MS` and `ENTITY_TOOL_IDLE_TIMEOUT_MS` pin
  the numbers in the E2E suite; a page that silently ignores every edit is worse than one
  that says "this app was started with it". Each row states its own source: `this build's
  default` / `saved in ~/.entity/turn.json` / `set by ENTITY_…`. Pinning the deadline is
  not a statement about the silence budgets, so it must not lock them.
- **Refuse, do not clamp.** 7 minutes or 9 hours is an error the field can show; snapping it
  to the nearest legal step saves a number the person never chose.
- **Zero is not "no limit".** A turn is always bounded — an unbounded one is a leaked
  promise and a card that lies about still thinking.
- **It ships at three hours, and that is a correction.** Ninety minutes was the first
  default, and it is short for the turn people actually run — a review that reads a
  repository, builds it and lands a screenshot — so the stop arrived mid-work and cost the
  whole turn. The ceiling stays at six hours: past that the clock protects nothing and only
  holds a process open. The field still moves it, and the row still says where the number
  came from.
- **Offer the steps, keep the field typeable.** A picker of 10 · 15 · 20 · 30 · 45 · 60 · 90 …
  for the common case, and 25 or 50 still works.
- **The silence timer is a different clock and says so — and it is two clocks.** Fifteen
  minutes with no output is not the same sentence as a whole turn's deadline, and the card
  must not blur them.
- **Silence while a tool is in flight is a different wait.** A `bash` call prints nothing at
  all between `tool_execution_start` and `tool_execution_end`, so a turn running its own
  test suite is *indistinguishable from a wedged process* by byte count alone — and the
  15-minute thinking budget killed it mid-suite. The budget therefore follows what the
  parser holds: an unresolved `tool_use` step switches the clock to `toolIdleTimeoutMs`,
  its result switches it back. `parser.pendingTool()` is the one fact the timer is allowed
  to act on, and it is read at fire time as well as at arm time, because a chunk can carry
  a tool start inside the same bytes that reset the clock.
- **A stop says what it was doing.** `no output for 15 minutes` is arithmetic, not
  evidence: it sent a person looking for a hung harness when the truth was a `npm test`
  that never returned. `stoppedNote(steps)` appends `Last event: bash “npm test”, which
  never returned.` from the same steps the trace draws, so the card and the trace cannot
  disagree. It applies to the deadline message too, not only to the silence one.
- **The sentence quotes the budget that fired, not a constant.** A stopped turn once said
  "15 minutes" whatever the clock was set to; the number on the card and the number in the
  sentence are the same number.
## An erase-all is a dialog, and the scope is the button

Workspace settings → Chats and → Artifacts each carry the one control on the page
that is not a threshold: it removes the whole population. The retention sweep has
an undo (a number), this does not, so its shape is stricter than everything around
it.

- **The card says the scope, the dialog says the count.** Artifacts has three
  populations on screen — the shared shelf (`artifacts/` with its `.archive/` and
  `.trash/`), the personal shelf (`.personal/<account>/artifacts/`), and both — so
  it gets three buttons. One "Erase all" that removed all three could not say
  which half a person meant, and a scope the store does not know is an error, never
  a silent `all`. Chats has one population (every thread, archived included) and
  therefore one button.
- **The erase is one call, not a loop in the window.** `chat.eraseAll` and
  `artifact.eraseAll` are verbs in the call table with a `{ removed, bytes }`
  answer; the renderer never walks files, and the effect on screen (rail rows,
  drafts, the shelf's counts, an open artifact preview) is dropped by the store
  that owns it.
- **A half-truth is the bug.** The archived and trashed files are dot folders the
  shelf walk skips, so "erase the shelf" has to walk them as their own
  populations; an erase that leaves `.archive/` behind is the failure this button
  exists to avoid. A personal shelf is the account's own, so `shared` never
  touches it and `personal` never touches a colleague's folder.
- **A turn in flight refuses the whole erase, before the first file.** A thread's
  final write would put one row back, and a history that is empty except for a
  resurrected row is worse than one that was never erased. The verb throws; the
  dialog shows the reason.
- **The word is a guard, not a ceremony.** The primary stays disabled until
  `ERASE` is typed exactly (case-sensitive — a typo is not consent), the field is
  focused on open, and `Esc` and the scrim are guarded while the write is in
  flight. The primary names the population it removes (`Erase shared`, `Erase
  personal`, `Erase everything`), because three buttons open one dialog.
- **The counts come from the card's own store.** The dialog is handed `{ count,
  bytes, extra }` computed from the retention `meta` the page already draws, so
  the number in the confirmation and the number on the badge beside it cannot
  disagree. The workspace itself, its entities and its rule are stated as staying.
## Chat turns show progress while they run

A harness turn, a tool loop and a remote run can take minutes. Silence is not a
loading state.

- Paint partial assistant text in the live bubble as it streams. The final
  message replaces it and gets the Markdown renderer; the live bubble stays
  plain text so parsing does not run on every token.
- Show elapsed time and the current tool, not only `Working…`.
- Stream text and thinking updates as deltas. Do not resend an accumulated
  answer on every tick, and do not drop a pending delta when throttling.
- Keep first-step and first-text timings on the execution record
  (`ttfbMs`, `firstTextMs`) so a slow turn can be separated from a slow model.
- A live turn owns the loading bubble; do not add a second `Waiting for…` row.
- **The question is on disk before the turn does any work.** `chat.send` resolves
  mentions (and, before them, classifies the message) inside the same call that
  starts the turn, and a fan-out is minutes of that. Writing the question
  afterwards left the thread empty on disk for the whole of it: a reload, a
  second window, or the next boot — a delegated child can outlive the app — read
  a conversation with no question, `working: false` and no Stop to reach the run
  that was still going. So the row and the `sending` lock are written first, the
  mention fills the row in when it resolves, and a refusal takes it back off.
  The file is the transcript; a transcript that is empty while the turn is alive
  is a lie the next reader has no way to catch. The turn's *steps* are the other
  half of the same promise, and they live in the checkpoint below — in their own
  file, because rewriting a long conversation every few seconds would cost more
  than the lie did.
- **A refresh is not a cancel.** The window's `sending` map is memory, so after a
  reload only the summary carries the truth. `isSending(id)` is therefore the
  **union** of that memory and the summary's `working` field, which the main
  process writes from its own live map. Reading memory alone made a genuinely
  running turn — a delegated child can outlive the window that started it — look
  idle: no live bubble, no Stop, and a composer that would start a second turn
  racing the first on one file. The other direction needs `settled`: a summary
  read before the turn finished still says `working`, so the one place that learns
  it first-hand (the `done` event) records that it settled, and only a new send
  clears it.
- **The turn in flight is on the disk, in its own file.** The thread file only grew
  when a turn *ended* — steps and the answer were written in the turn's `finally` —
  so a crash, a force-quit, or a quit that raced that write left the question with
  nothing under it: an hour of work, no trace, `working: false`, and no evidence of
  what to retry. A running turn now checkpoints its own steps to
  `chats/.live/<threadId>.json`.
  - **It is a separate file because the thread is huge.** A long conversation reaches
    megabytes (6.7 MB on a real profile); rewriting that every few seconds — in the
    process that also answers the window — is the cost this design exists to avoid.
    The checkpoint holds the newest steps only, capped by bytes, and costs the turn.
  - **Freshness is the liveness test.** A running turn refreshes it every few seconds,
    so one older than 30 s belongs to a process that is gone — including a second app
    instance, which this process's `sending` map cannot see. An in-flight turn is live
    by definition, whatever the clock says.
  - **A stale one is repaired on open, not by a boot sweep.** `chat.read` folds it into
    the transcript as an `interrupted` turn that keeps the steps it produced and names
    the tool it was waiting on, then drops the session underneath it: a session a
    process wrote while dying mid-call is not one to resume. A fresh one is served as
    `live`, which is what a window that reloaded mid-turn paints instead of an empty
    bubble.
  - **It goes when the record lands.** The turn writes the thread, then deletes the
    checkpoint, so a read never folds a turn in twice; and an erase-all takes the
    folder with it, or the erase would leave the trace it promises to remove.
- **A replay drops whole messages, keeps the first ask, and says so.** The cap on the
  replayed conversation was `text.slice(-48_000)` on the joined string, which cut
  whichever message straddled the boundary — mid-sentence, sometimes mid-`@mention` —
  and dropped the original instruction without a word. Whole messages go now, oldest
  first; the first message stays because it is what the work is *for*, the newest stays
  because it is what the answer stands on, and the turn records the count
  (`execution.promptTrimmed`) beside `stepsDropped` and `compactions`.
- **A turn that settles never moves the reader.** Finishing is an event about a
  thread, not about the person: store the new content, update the rail row and
  let the notification policy speak — never assign the active thread from a
  send, a retry or a failure handler. The chat route follows `hub.chat.active`,
  so one stray assignment is a navigation the reader did not ask for.
- **Following the stream is a state, not a default.** A reader who scrolls up
  mid-turn stays where they are; every scroll-to-newest — the watchers on live
  text and tool steps included — arms the follow flag first. Detaching shows one
  pill above the composer that puts them back on the live turn in a click, and
  reaching the bottom resumes following by itself. A streamed chunk must never
  move the viewport: that is the one case the flag exists for.
- An `@entity` mention is a sub-run, not the outer thread. Show the delegated
  entity, its answer and its trace separately from the outer entity's reply; the
  outer entity must not appear to have run the child's tools.

## Thread metadata shows what the chat left behind

A long thread's useful residue — the YouTrack issue, the PR, the files it read,
the folder it worked in — is spread across answers, tool calls and tool output.
The drawer in the chat header is a second view of that same transcript, not a
second store.

- It is **derived** by `electron/thread-metadata.cjs` from the thread's text, tool
  `input`/`output`, resolved mentions and attachments. Do not persist a parallel
  list that can drift from the messages.
- **URLs** are rows you click to open in the browser; each has a copy button.
  Markdown labels are kept, otherwise a YouTrack id or `repo#42` names the row.
- **Paths** are only listed when they exist on this machine. A row opens a
  reveal/open action set: a file reveals in Finder/Explorer and can open in VS
  Code; a folder opens in Finder/Explorer. Every row also copies its absolute
  path.
- A **remote** thread cannot be stat'ed from here: keep the path candidates, mark
  them `remote`, and offer copy only. Never show a local action that would look
  at the wrong filesystem.
- The list is newest-first, capped, and has a visible filter. Empty, loading,
  filtered-empty and error states each say something; do not render a blank panel.
- The drawer is closed by default. Its toggle is a header button and a catalog
  shortcut; `Esc` folds an expanded path row first, then closes the drawer.

## The chat header is glass over the thread, in three zones

The bar above a thread is a pane of frosted glass, and the thread scrolls
*beneath* it. That is not decoration: a 16px blur over an empty strip is
indistinguishable from white paper, so the bar only reads as glass because body
text passes under it.

- **Out of the flow, on purpose.** `.cp-head` is `position: absolute`, and the
  list pays for it with `padding-top: calc(var(--cp-head-h) + …)`. One variable
  (`--cp-head-h`, declared on `.cpanel`) feeds both, so the bar's height can
  never disagree with the reserve — a first line born under the glass is a line
  nobody can read.
- **Measure the border box.** The `ResizeObserver` reads `borderBoxSize`, not
  `contentRect`: the content box drops the bar's own padding and the transcript
  then reserves ~16px less than the glass actually covers.
- **Observe the elements, not the thread.** Both the bar and the composer are
  replaced with the thread's section — the skeleton is a different section — and
  a `ResizeObserver` bound to a node that left the document reports `0 × 0` once
  and is never heard from again. Re-attach on the refs and ignore a zero: a
  reserve of `14px`/`28px` puts the first message under the glass and the last
  behind the composer, and no later resize corrects it.
- **One row, the top bar's height.** The bar is 56px, the same as `.topbar`. It
  grows only when a long title wraps to a second line. Nothing else in the bar
  may make it taller: tag chips clip, counters hide, the search stays 30px.
- **No decorative second line.** The title is `display: flex` with the text in
  `.cp-title-text` and the pencil as a sibling. A `display: block` heading put
  the pencil on its own line and left an empty gap under every short title.
- **Three zones: identity · search · actions.** The thread search is a header
  child of its own (`cp-mid`), not part of the button cluster, and the middle
  track is the only one that flexes, so the bar reads as three groups instead of
  two clumps pressed against the edges with a hole down the centre.
- **The query/response totals close the composer's context row.** They describe
  the conversation, so `cp-stats` sits immediately before voice and Composer
  help with `margin-left: auto`. They do not take a header track from the title
  and search, and they do not float over the transcript where they would cover
  a line of the answer.
- **The bar is a size container.** Below 1000px of column the tag chips go;
  below 760px the search goes; below 600px the button labels. The shortcut
  chips never go — they are the only place the combo is written before a
  hover, and an icon beside its chip still fits one row. Container queries, not
  media queries: the rail takes 300px, so the column and not the window is what
  runs out of room.
- **Search reads the thread, not the page.** It was removed once for the
  plausible-looking reason that the browser's own `⌘F` would do — and it would
  not: `⌘F` searches the DOM, and `MessageList` only mounts the rows near the
  pin, so a line further up is not on the page to be found. The header field
  walks `thread.messages`, which is the whole conversation whatever is mounted,
  and `jumpTo` mounts down to the hit before it scrolls. Keep the two apart in
  your head: the rail finds *which* conversation, this finds *where* in it.
- **Search is a jump, not a filter.** `cp-search` counts the messages that
  contain the text, highlights each row, and Enter / Shift+Enter move through
  them. It never rewrites the Markdown or hides context. The count is announced,
  not printed: the arrows and the highlighted row say where you are, and a `1/3`
  chip was one number too many in a bar that already carries a title, a date and
  a tag button — so the match counter is `.sr-only` (`role="status"`), never
  drawn.
- The tint is roughly two-thirds of `--bg` over `blur(16px) saturate(1.8)`. Keep
  it light enough that a line of text under the bar stays readable as a smudge.

### A thread that is not in memory yet says it is opening

Clicking a rail row whose conversation is not loaded is a disk read. Until it
lands there is nothing honest to paint: the transcript is either the thread you
just left or — on the first open — an empty page that reads as “no thread”.
That is the moment the app looked frozen, so the store records the read
(`chat.opening`, one wrapper around `chat.read` so no call site can skip it) and
the chat page draws the shape of what is coming.

- **The skeleton is the transcript's shape**, not a spinner over white: a short
  question on the right, answers on the left, swept once per second
  (`.og-line`), with the row's title under it so the wait names the thread.
- **It waits a beat (140ms) before showing.** A local read finishes inside that
  beat, and a skeleton that flashes on every switch is worse than none.
- **The flag belongs to the newest read.** A second click must not be
  un-flagged by the first read's slower answer, so the wrapper counts and only
  the last one clears it; a failure clears it too, and the caller's catch turns
  that into a toast rather than a stranded skeleton.
- **The list read counts as opening.** Before `chat.list` answers there is no
  thread either, so `chat.loading` shows the same surface instead of claiming
  “No thread open” for the few hundred milliseconds it takes to find out — and
  the rail says “Reading your conversations…” rather than “No chats yet”.
- **A thread already in memory never shows it.** It paints from memory and
  refreshes underneath — that rule predates the skeleton and still wins.
### Any page with its own top bar reuses the thread's header, material and all

`.entp-bar` (entity and MCP detail pages) is not a container: it is the page's
own top edge, the same 56px sticky pane of frosted glass as `.cp-head` — the
same tint, the same `blur(16px) saturate(1.8)`, the same hairline. The page
scrolls *beneath* it, which is what proves it is glass.

**A back button has two shapes, and a size rule names the one it means.** The bar's
back control is either a bare chevron (`Entities` index: a 30 px square, 44 px on a
phone) or a glyph with its label (`Connectors`, `MCP`, `Entities`, `Skills`). A
page-scoped `width: 30px` written for the first shape silently squeezed the second:
flex gave up the 12 px glyph to fit the label, so four pages rendered their label
with no arrow at all — a zero-width `<svg>` is invisible but still in the DOM, which
is why it read as "missing icon". `entities-page.css` now sizes `.back-icon`, the
marker the bare button carries, and `tests/unit/ui-contract.test.cjs` fails if the
square is keyed on `.back` again or if a labelled back button loses its glyph.

**This is the app's navigation standard, not a detail-page detail.** Every page
that draws its own *sticky* bar — `.entp-bar` on the entity and MCP pages,
`.ash-bar` on the artifact shelf — is the same 56px surface at the same x, and
each one is verified that way: compare the bar's `x`/`width` with `.entp-bar`'s
at 1440, not by eye. (`.ovc-bar` on the overview is a different object: a 58px
row inside that page's column, not a sticky pane, and it is not what the rule
is about.) Three numbers must agree: the bar's content box equals the
scroll area's (rail open, folded, or 1920), its padding is `0 var(--view-pad)`,
and the column below is inset by that same pad. Position the column instead —
wrap the bar *inside* the `min(100% - 2 * var(--view-pad), 1180px)` measure —
and the hairline stops ~60px short of both window edges and the crumb sits right
of the one above it, which is exactly what "containerised" means.

- **`position: sticky; top: 0`** on the bar, `z-index: 3`; nothing else needs to
  know its height, because it is in the flow and the page's own scroll container
  starts after it.
- **The top bar's geometry, exactly.** Same 56px, same `padding: 0 var(--view-pad)`,
  no margin, no measure of its own. A bar that centres its contents to the 1180px
  reading column puts the breadcrumb 192px to the right of the crumb directly
  above it on a 1920px screen — that is what makes it read as a separate
  container instead of the page's top edge. Verify by comparing
  `.entp-bar .back` with `.topbar .crumbs` x at **1920**, not just at 1280: they
  coincide at 1280 by accident.
- **Percentages, never `100vw`.** The page starts after the rail: `100vw` is the
  window, and a bar built from it overlaps the rail by its width.
- **The crumb is one object on every second row.** Mono, `--fs-micro`, `0.09em`,
  uppercase, `--muted`, with the value one rung stronger — `.entp-crumb`,
  `.ovc-barcrumb` and `.ash-crumb` are the same style, because a breadcrumb that
  changes its type on every page is three bars, not one.
- **The body keeps its measure.** Only the bar is full-bleed; `.detail-view > :not(.entp-bar)`
  is `min(100% - 2 * var(--view-pad), 1180px)`, centred, with the bar's height as
  its only top gap.
- Never a card. A bordered box around a breadcrumb and a button is furniture the
  top bar already provides.

## Thread tags are metadata, not a second title

A long history is navigated by what a conversation was *about*, not only by
remembering its opening sentence.

- Tags live on the thread (`tags: []` in the thread JSON), like the title and
  the pin. `chat.tags` normalises them: trimmed, case-insensitively deduped,
  capped at 12 tags of 32 characters. The dialog previews exactly what will be
  saved.
- The header shows the chips in the meta line and opens `ThreadTagsDialog` on
  click. It is a comma-separated field, because the file is hand-editable and one
  syntax must serve both. Every preview chip carries its own `×`; removing it
  rewrites the same field.
- The history rail shows every row's tags and filters by tag alongside time and
  status. A tag chip in a row is a filter button, not decoration.
- Tags belong in the rail search text too: a person searching `billing` should
  find the thread even when the title never says it.

## A thread has three lifetimes, and archive is the middle one

Delete is the only exit a thread had, so every finished conversation either
stayed in the list forever or was destroyed. Archive is the honest middle.

- **Archive is one click with an Undo; Delete keeps its two-click guard.** A
  confirm on a reversible action makes it as expensive as the irreversible one
  and teaches that both are dangerous. The undo *is* the confirmation.
- **The state is one field on the record** (`archived`, `archivedAt`), mirroring
  `pinned`. Restoring **deletes** both keys rather than writing `false`, so a
  thread that came back is byte-identical to one that never left.
- **`archivedAt` is stamped once, on the false→true transition, and the write is
  idempotent.** A click survives re-stamping; a rule that runs on every boot does
  not — anything that counts *days in the archive* would have its clock reset each
  tick. The same function is the one a scheduled pass calls, so it takes a state
  (`{ archived }`), never a verb, and writes nothing when the state already
  matches.
- **One list, one collapsed group at the foot.** No second page and no scope
  switch: a route change unmounts the open thread and resets every filter.
  The group is collapsed by default and **force-opens under any query**, with
  its count switched to matches — an empty result while an archived thread
  matches would be a lie.
- **The header counts the working list only.** A count that includes the
  archive can disagree with the rows above the divider, so it never does.
- **The archived row is the active row.** No `ARCHIVED` chip and no pin glyph
  (the archive sort ignores the pin, so the glyph would claim an order the list
  is not in). One hover-revealed `Restore` where the pin used to be, and the
  menu offers Restore in place of Pin.
- **The menu measures itself.** It used to assume 152 px to flip above the row;
  a five-item menu is 170 px. Read `offsetHeight` after render instead of adding
  a second constant.
- **A disabled menu item must look disabled.** Nothing styled `[disabled]` on
  `.rchat-menu-item`, so a mid-turn action was pixel-identical to an enabled one.
- **Escape closes the row menu** and returns focus to the ⋯ that opened it:
  `useDialogDismiss`, like every other dismissible surface.
