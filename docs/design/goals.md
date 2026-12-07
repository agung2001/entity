# Goals, plans and briefs

The goal surface: creating one, planning its rows, writing and reading its briefs,
and the calendar that shows them against the clock. It is the largest surface in
the app, and most of these rules are the second design of a page.

---

## Delete is reachable only from the archive

Archive is reversible; delete is not. The two live one click apart, so the
stronger one is fenced twice.

- **Archive first.** `goals.delete` refuses a goal without `archivedAt` — the row
  must already be out of the index. A permanent delete is never one click from a
  live goal.
- **The dialog names what goes**: the record, its tasks (with their ticks,
  entities, dates and sources), its GOAL.js, its conversation and its background
  image. "Everything that was only its own."
- **The shelf files are a separate, visible decision.** Task briefs are
  documents on a shared shelf, so deleting them is a checkbox, on by default but
  plainly a choice; unchecked, the goal goes and the files stay.
- **A shared brief is not this goal's to delete.** Only briefs no other goal
  links are removed; the dialog counts the ones that stay, because one document
  can be the working brief of two goals.
- **A second checkbox gates the danger primary** — "I understand this cannot be
  undone" — so the button is not armed on open. `Esc` and the scrim close it
  until the delete is running.
- **The record's own sidecars go with it**: its conversation and its background
  image are part of the goal, not the shelf, and are removed without a checkbox.

## Archive is a place, not a disappearance

`goals.remove` stamps `archivedAt`; the record, its tasks, its reads and its
briefs are untouched. Until now the stamp had one visible effect — the row left
the index — and no way back, which reads as "delete" without saying so.

- **The sub-nav carries the archive.** A fourth tab next to Backlog and Calendar,
  with the archived count, so an archived goal is findable from the page that
  lost it.
- **The archive page is a list, not a second index.** Title and privacy, the count
  it stopped at, its deadline, the day it was archived, and `Restore`. Newest
  archive first. The empty state says plainly that nothing was deleted.
- **Restore is clearing the stamp.** `goals.restore` sets `archivedAt = ''` and
  changes nothing else: the goal returns to the index with every task, read and
  brief, and nothing is duplicated.
- **An archived goal still opens.** From the archive, the goal page shows the
  archived date in a bar and swaps `Archive` for `Restore` — the page is the same
  page, not a read-only shadow of it.
- **`archivedAt` is a timestamp.** A date formatter handed an ISO stamp prints
  `—`; the page slices the day first. The same trap caught both the list and the
  goal bar.

### The plan's paragraph is a field, not a verdict

The planner writes the summary, but it is the person's plan. Step 2 renders it as
the report's opening sentence; clicking it opens the app's own composer in place —
`/` skills, `@` mentions and Enhance all work there, because it is the same box
the sentence and a thread use.

- **Click to edit, blur to commit.** A paragraph that is always a textarea makes
  the report look like a form; a paragraph that cannot be edited makes the
  planner's wording final. The editor appears in place, and focus leaving it
  commits — except a click on the composer's own menu, which `relatedTarget`
  keeps from counting as "left".
- **`Esc` reverts, and it is a field's Escape.** Added through one
  `onSummaryKey` handler, not `@keydown.esc` on the element: the composer's menu
  listens first and closes itself; a second Escape puts the committed text back.
- **Enhance rewrites the field it was opened on.** The dialog is one; the target
  is the sentence or the summary. Undo restores the field that changed, not the
  other one.
- **An empty paragraph is still a field.** The planner's "no summary" line is the
  placeholder, and clicking it opens the same editor — an empty brief is an
  invitation, not a dead end.
- **The paragraph fills the card's main column.** It does not keep a 68ch
  reading measure: at rest and in edit it is the same width, so the sentence
  does not jump when the editor opens, and the column's empty right side is not
  a border the text refuses to cross.

## A new goal arrives dressed, dated, and briefed

Three things used to be left to the person after `Create`, and all three are
defaults the surface can answer.

- **A week is the default date.** Step 1's pills already offer `Today + 1 w`;
  opening the page on it means the sentence is the only missing answer, and
  `Create` is never disabled for a date nobody chose.
- **A page is dressed before it exists.** `Create` sends an `appearance` picked
  from the goal's own words — a stable hash chooses one of eight marks, a hue from
  `COLORS`, and `sky` or `stars`. The same sentence always gets the same clothes;
  Customize is for changing them, not for finding them.
- **Two documents, two costs, two checkboxes.** The confirmation offers the goal
  brief — **one turn for the whole plan**, on by default, because it is the page
  that makes the rows legible — and a working brief per task, **off by default**,
  because that one is a turn each. Off is not a refusal: the goal page writes a
  selected row on demand (§*A goal has one brief*). The goal brief runs first, so
  the page that appears already explains the plan.
- **A per-task run is a pool, and the panel counts finished work.** When the
  per-task box is ticked the turns run **up to three at a time** (a goal can have
  many tasks; a queue spends the wall-clock for nothing) and the `brief-run` panel
  shows the task it is on, `N of M`, the elapsed clock, the last steps of the turn
  and a progress bar. A failed brief is counted and skipped, never a reason to
  stop the rest. The page arrives with `?briefs=plan,tasks`, removes the flag
  before starting (a reload must not spend the turns twice), and waits for the
  goal list if the URL is opened directly.
- **The panel is a proxy write, not a raw one.** The first version mutated the
  plain object after putting it in a `ref`; the clock moved and the rows appeared,
  but `done` never rendered and the panel vanished instead of saying "2 of 2".
  `const run = briefRun.value` is the whole fix.
- **The log names the turn.** A brief's text step says "Writing the brief", a
  plan's says "Writing the plan" — the same streaming reader serves both.

## A goal has one brief; a task's is its expansion

A plan of rows answers *what* and leaves *why* to the person reading it. The first
version answered that with a brief per task — N turns before the page had been
read, and every one of them blind: `goal-brief.cjs` was handed a title, a date and
an entity, and nothing else, so "concrete" could only mean "concrete about the
title". The result read as a description of an audit, because that is all a blind
turn can write.

- **One document per goal, one turn, read in one place.** It sits in its own card
  between the summary and the table (`Full page` opens the artifact dialog over
  the goal, closable back to it; `Open in shelf` is the routed page). `goals.briefGoal` writes the goal brief:
  where the work starts, what changes, the plan as a numbered table with what each
  row produces, the decisions only the person can make, what done means, and — when
  the work is visual — the screens themselves as HTML. It is read **in place**
  between the summary and the table, in a bounded frame (a full page inline would
  push the rows off the screen), and `Open in shelf` is one click away.
- **The context tree is dealt fairly, because an unfair one writes a wrong page.**
  The first brief on a real repository stated *"the only stylesheet under
  `src/styles/` is `account-backups.css`"* — true of the list it was given and
  false of the repository: the walk stopped at 320 entries before sorting, so
  `docs/` and `electron/` filled it and `src/` was never listed at all. Fixed at
  the source (`listProjectFiles` sorts before it slices; `treeOf` gives every
  top-level directory a share, round-robins a crowded one by its sub-folders, and
  marks a cut with `(+N more)`), and fixed in the prompt (the list is a sample, so
  never say "the only…" and never count a kind of file from it). A sampled context
  must say it is sampled, or the document will report the sample as the world.
- **A brief's ceiling is the harness, so the ceiling is not 300 seconds.** With the
  readability floor, the priority table and the context digest in the prompt, two
  of three briefs in a pool of three hit exactly 300s and were killed. A timeout
  that fires on healthy turns is a bug, not a guard: it is 600s, and a pool of
  three full documents needs the room.
- **Both documents are grounded, not guessed.** The prompt carries the same
  bounded digest the planner read — the `@orca:` project's tree and README/docs,
  plus the composer's attachments — the goal's sentence and summary, and every row
  of the plan. This is the whole fix: a brief that has seen `src/GoalView.vue` can
  name it; one that has not can only rephrase the task title.
- **A task's brief is the expansion of one row.** Same shelf, same reference, same
  draft-then-link rules; it exists for the person doing that task, not for the
  person deciding whether to pursue the goal.
- **Both documents are designed, not typed.** Most people read by looking, so a
  brief is a page with a palette, a mark on every heading and one gesture of
  motion — never a column of grey paragraphs. The rule lives in `DESIGN` in
  `goal-brief.cjs` and is prepended to both instructions, so it cannot be true of
  the goal brief and forgotten by the task brief:
  - **Colour from a `:root` of named tokens** — ink, muted, hairline, paper, tint,
    one accent and its quiet pair — and every colour on the page comes from them.
    A second palette is two pages wearing one name.
  - **An inline `<svg>` on every section heading**, hand-written, `currentColor`,
    `aria-hidden`. A fact that repeats (the deadline, the metric, the owner)
    repeats as the same glyph. Not emoji, not an icon font, not a URL.
  - **Motion in CSS only**, because the preview runs no scripts: cards rise once
    on a staggered `animation-delay`, a bar grows from zero, the one live number
    pulses twice. Two or three gestures that point at what the section says.
  - **A page that is whole under `prefers-reduced-motion: reduce`.** One `@media`
    block turns every animation off; nothing may depend on movement to be read.
  - **Cards and tables, not paragraphs.** One idea per card, the number large and
    its label small. A section that is a heading plus two paragraphs has been
    typed, not designed.
- **The plan asks for an artefact, not an audit.** `INSTRUCTION` in
  `goal-draft.cjs` requires every task to produce a named thing that exists
  afterwards, and names the verbs that fail it (`audit`, `review`, `explore`,
  `define`) — because "Audit the onboarding UX" passes every other rule (one job, a
  person can tick it) and elaborates into a page of things to look at.

### How technical is a field of the goal

The same task is a different document for a founder, a designer and the engineer
who builds it. `goal.level` is one axis with three stops — `plain`,
`practitioner`, `technical` — and it is a field of the **goal**, not of the turn:
one plan, one voice, inherited by the goal brief and by a task brief written a
week later.

- **The axis is depth of evidence, not difficulty of prose.** This was wrong in
  the first version: `technical` was written as "assume fluency, no explanations",
  and the document it produced was accurate and hard to read. A level now decides
  *how much backs the claim* — `plain` says what changes and where, `practitioner`
  adds what is wrong today and why, `technical` adds the guideline, standard,
  research or benchmark it is measured against and the check that proves it.
- **Readability is a floor, not a setting.** `levels.FLOOR` is prepended to both
  prompts at every level: one idea per sentence, the thing before the reason,
  everyday words, a term explained in the same breath, and *"if a sentence needs a
  second read, rewrite it"*. A reader in a hurry is the constraint at all three
  stops, so "easy to understand" cannot be a level somebody chose.
- **The words live in one module.** `electron/goal-level.cjs` is the only place
  the three levels are worded; the store validates the same three ids and
  `src/lib/goals.js` mirrors them for the interface.
- **It changes the plan too.** The level goes into the planning prompt
  (`How the plan should read: …`), so a plain goal does not get row titles that
  need a glossary.
- **Asked once, changeable where it is read — and written in one place.** Three
  cards in step 1's form (`name="goal-level"`, `⌥⇧6`), a three-button switch in the
  goal brief card's head, and the same three segments in the task-brief dialog.
  All three write `goal.level`, so there is one answer to "how does this goal
  read?" and no per-brief override to drift from step 1.

  The dialog is the one place where that is a *side* effect, so it says so in the
  label: *the goal’s level — the plan and every brief it writes inherit it*. A
  control that quietly changes four other documents has to name them.
- **A level change never rewrites a document behind the click.** The goal brief
  card says the brief below was written at another level and offers the turn; a
  task brief is rewritten by asking for one.

## Goals · Signals · Metrics: the goal is qualitative, its progress is measured

The goal was already the qualitative half — a sentence, deliberately not a number
— and the page already had a number: the bar. The bar counts **tasks ticked**,
which is input. A goal can read 100% and have moved nothing, and one did: three
rows ticked, two of them no-ops. GSM names the two halves that were missing, and
this is what the feature took from it.

- **A signal is what a person would notice, before any number moves.**
  `goal.signals = [{ id, text, notice }]`, one to three, in words — *"people stop
  asking which of the two buttons asks again"* — each with `notice`: how you would
  observe it. A signal that cannot be observed is a hope, so the field asks for
  the observation.
- **A metric is a comparison, not a number.**
  `goal.metrics = [{ id, label, from, baseline, target, unit }]` — *today 4 width
  values → 1 when the goal is done, three fewer*. One number is a fact; the pair
  is the impact, which is what the question "what happens if this finishes?"
  actually asks. `from` is a place a read can reach — a file, a report, a
  connector, "manual, weekly". Both ends are numbers or `null`: an em dash is not
  a zero, and a baseline that was never given is not a measurement.
- **The goal page prints no figure at all.** Three containers were tried and all
  were removed: `.goal-impact` (a hero `3 → 1` above the summary), the same card
  with its header stripped, and `Now → when done` (a chart plus bookkeeping
  counters). The lesson is not "one of them was ugly" — it is that **a figure on
  this page is a card, and a card is a page section**: one number does not earn a
  section, and once it has one the page is a dashboard with a document bolted to
  it. The numbers live in the **brief**, which a person opens as a document, and
  in the goal's definitions (`GoalKnowDialog`), which a person edits. `metricCompare`
  and `pluralUnit` were deleted with the last card rather than left as the only
  readers of themselves.
- **What feeds the document sits at the foot of the document.** The composer's
  connector picks render as `Read from` under the brief frame — name, account, what
  it answers with, and the way out — never in the header, where the controls for
  *writing* the brief already live. A goal with no connector gets no strip.
- **A mockup may not draw a placeholder, and a brief may not invent a figure.**
  Where a screen shows a metric today against its target, or a connector's read,
  the page draws the number and the chart it implies. Where the read was not in the
  context, the document prints an em dash and names the read that fills it: the
  same rule as the rest of the app (`null` is not `0`), applied to a picture.
- **The dialog edits definitions; a measurement is `GOAL.js`'s job.** A declared
  metric the script never returns is not "unread" — it is unimplemented, and the
  definitions dialog says so. `baseline` is what a person counted, `target` is what
  the goal promises, and the read is the only thing that may overrule the first.
- **One ranking per row, and it is the priority column** — most rows Critical or
  Major — which is why `Critical` reads *the outcome does not happen without it*:
  broken today, **or** the change that closes most of the gap. A second number for
  the same judgement (`impact`, "share of the gap") was asked of the planner, printed
  in the brief and edited in the row dialog, and it is gone: two scales for one
  decision disagree the moment either moves, and the person choosing a row read both.
  The goal's own *The impact* section is the metrics table — a measurement, not a
  ranking — and stays.
- **The read reports both.** `readOf()` gained `signals[]` (label + note: a line
  of evidence) and `metrics[]` (label, value, target, unit) next to `sources[]`,
  which was already the provenance ledger. `Refresh` stores the whole object, and
  a metric therefore goes stale with the bar, on the same clock and by the same
  rule.
- **`GOAL.js` still invents nothing.** The default script counts the plan and
  returns `metrics: []` — because task counts are *input*, and dressing them as
  the goal's measure is exactly the mistake GSM is about.
- **The gate: a row names the signal it moves.** `task.signal` is an id, or empty
  for work that is only tidying. The goal page lists the rows that move each
  signal, and says out loud which rows move none — that line is what would have
  caught the plan that "renamed" a button already labelled *Ask this prompt
  again*. Allowed to be empty; not allowed to be invisible.
- **Three fields, no dashboard.** The card sits between the summary and the plan,
  prints what the goal declared and what the last read answered, and offers one
  verb (`Name them` / `Edit`). There is no metrics page, no chart, and no goal
  score: the bar stays plan progress.

The planner proposes all three — signals, metrics, and each row's `moves` (a
1-based position, turned into an id by `cleanTasks`, so a model cannot smuggle a
dangling claim). The brief gains one section, **How we'll know**, in the order the
framework names them, and is told in as many words: *never dress a task count up
as the goal's measure*.

### A priority is what skipping the row costs

The four words were a scale with no definition, so `Major` meant "felt important"
and nobody could say whether `Critical` meant "the biggest job" or "this is on
fire". Both are answers to a question nobody asked.

- **One question, four answers.** *What happens if this row is never done?*
  **Critical** — broken today: a person cannot finish the job, or the result is
  wrong and they would not notice. **Major** — it works, but this is the change
  that makes the biggest difference. **Normal** — it works; this makes it
  consistent with the rest. **Minor** — optional, first to cut.
- **Priority is not size, and not urgency.** `effort` is how big the job is, and
  the two are allowed to disagree: a one-line error in a budget is Critical, a week
  of redesign can be Normal. The plan prompt says so, because a planner that
  conflates them produces a table where everything important is also everything
  large.
- **The sentences carry no domain.** No button, no screen, no commit, no deploy —
  "a person cannot finish the job" covers a broken control, an unbalanced budget
  and a meal plan with no protein in it. A test greps the four meanings for
  software words, because that is how a framework silently stops applying to
  health, money and content.
- **Three places read it.** `electron/goal-priority.cjs` is the copy the planner
  and the briefs get; `src/lib/goals.js` mirrors it for the interface, where the
  word appears with its consequence in the chip's title and under the segments in
  the task editor — a word alone is a scale with no definition.

### The brief dialog is a request, not a form

It used to be two big cards (HTML / Markdown) stacked under uppercase field heads,
a five-button footer, and a four-line paragraph explaining that a brief is an
artifact. Nothing was wrong and nothing was pleasant to look at.

- **One line of context per answer, the control on the same line.** `How it reads`
  → three segments, then the note. There is no `Format` row: a brief is a page.
  A choice worth two words does not get a panel; the turn is the only expensive
  thing in the dialog.
- **The head says what is being written**: the task title, then one mono line —
  goal · due · `one turn with <entity>`. Not a paragraph about the store.
- **A linked document is a bar, not a footer full of verbs.** The file name,
  `Open`, `Unlink`. Opening hands off to the artifact dialog, so the dialog keeps
  one job.
- **Three buttons**: `Link an existing artifact` on the left, `Cancel` and the
  primary on the right. A footer with five verbs is a menu in disguise.

### A batch of briefs is a selection, not a second mode

- **The box is its own control.** The goal page's table gains one narrow column;
  the tick beside it is still progress. Both live on one row and neither means the
  other. The draft keeps its tick-as-lock, and the backlog has no box — a filter
  over many plans is not the place that owns one.
- **The bar exists only while something is ticked**, and it says what it will
  spend: `N selected · with a mockup · Write N briefs`. It runs in the same pool as
  the post-create run.
- **The bar is also the receipt, because it is where the button was.** A batch of
  eight rows is eight full documents: minutes, not seconds. The bar is
  `sticky bottom` under the table, so it is the one surface on screen when the
  click happens — and the `brief-run` panel is above the plan card, thousands of
  pixels away. So the ticks stay for the whole run (the timer that ends the
  receipt is what clears them, never the click), the controls step aside, and the
  bar says `Writing 3 of 8 · #4 … · 42s` with a filling track, then
  `8 of 8 briefs written` — or `2 briefs failed — open a row to write it again`,
  because a failure that is only a shorter list is a failure nobody sees.
- **One run, one receipt.** The panel renders only when no box is ticked
  (`v-if="briefRun && !selectedCount"`), which is the post-create path: it ticks
  nothing, so the panel above the rows is where it reports. Two live receipts for
  one run is the same count in two places, which this file has paid for before.
- **A batch rewrites exactly what was ticked.** The post-create run skips rows that
  already have a brief (a reload must not spend a turn twice); a selection writes
  the rows the person chose even if one already has a document, because writing
  allocates a new artifact and relinks — the old file is the history.
- **`with a mockup` is on for the batch.** A batch of rows is usually the visual
  ones, and the mockup is the reason the document is worth a page.
- **A model's preamble is not part of the document.** The first cleaner stripped
  a fence only at position 0. A model that opens with "This is a complete,
  self-contained HTML document…" and *then* fences the page kept its apology, the
  shell was wrapped around it, and the preview printed that sentence above the
  document it apologised for — one file, two doctypes. `clean()` now cuts to the
  first document tag and to the last closing one before touching the fence, and a
  test pins the preamble, the fence and the trailing note.
- **A link is one row and one field.** `goals.brief` used to read the goal, spend
  the turn, then write the **whole task list** back from the copy it had read
  before the turn. In a pool of three, the last turn home won: the panel said
  "3 of 3 briefs written" and the table had one document. A tick has been one
  task and one boolean since the beginning for exactly this reason, so a brief
  link is now the same shape (`goalsStore.briefTask`) — and any future verb that
  writes after an `await` owes the same test.

## A task's brief is an artifact, not a field

A plan row says *what*; a brief says *how*. On step 2 that difference does not
exist yet — the plan is being arranged, and a paragraph per row would turn a
decision screen into a document. On a stored goal it does: the person doing the
task needs the objective, the acceptance checks, the order and the risks, and
that is a document, not a column.

- **The task keeps a reference; the shelf keeps the file.**
  `task.brief = { id, format, at }`. The document is a real artifact — found,
  opened, edited and shared like any other — never a base64 string in
  `goals.json`, which the index reads for every goal.
- **The shelf follows the goal.** A private goal's brief is saved on the personal
  shelf; a workspace goal's is saved and then `share`d. A private document cannot
  leak by living in the wrong tree.
- **Two ways to get one, one of them free.** `Write a brief` is one harness turn
  by the entity that owns the task; `Link an existing artifact` is a reference and
  spends nothing. Writing is never a side effect of opening the dialog — the
  primary is the click that pays.
- **HTML is the brief — there is no other format.** A styled, self-contained page
  with the sections — *Done when*, *Steps*, *Risks and open questions*, *Context* —
  and, when the task is visual, the mockup itself inside it. Markdown was offered
  beside it for a year and produced a file the shelf can only show as source, so
  the choice is gone rather than defaulted: `goal-brief.cjs` writes one format,
  `briefName` names every file `.html`, the dialog has no format control, and
  `goals.briefLink` refuses a file that is not a page. **The record has one value,
  not two with one of them retired:** `briefOf` writes `format: 'html'` and there
  is no `md` in the schema to fall back to. What a link *wears* is the file's own
  answer — the goal page paints `ArtifactHtmlPreview` when `artifact.read` says
  `ext: '.html'` — so an old `.md` reference opens as the text it is without the
  record ever claiming a second format.
- **Unlink does not delete.** The brief is somebody's afternoon; removing the
  reference leaves the artifact where it is. Writing a new one allocates a new
  artifact and relinks, so the old one is the history.
- **Where it shows.** A document mark on the row, `Open brief` / `Write a brief` /
  `Write a new brief` in its menu, and a `Brief` field in the task editor — but
  only on a stored goal (`stored`), because step 2 has no shelf promise to make.
- **Reading is the artifact dialog, and writing is the only thing the brief
  dialog does.** A brief used to get its own full-screen `view` mode: a second
  presentation of the same file, with a second X and a second footer of verbs
  (Open in the shelf / Unlink / Write a new one) to keep in step with the
  artifact page — and a 760 px column showing a 1200 px design through a
  letterbox. There is one reader in the app (`ArtifactDialog` →
  `ArtifactDetailView modal`) and the goal page mounts it; "Full page" on the goal
  brief and the row's document mark both open it, and closing it returns to the
  goal. `TaskBriefDialog` keeps two modes, both of which spend or bind something:
  **write** (a turn) and **link** (free). After either lands it closes and hands
  the new file to the reader, because the thing the person wanted was the
  document. Two doors, because they are two verbs: `openBrief` reads,
  `writeBrief` writes.
- **A view mode is a second implementation of a surface that exists.** When a
  file needs a viewer, mount the one the app has; a per-feature `view` mode drifts
  the moment the shared one gains an action, an annotation or a shortcut.
## The goal page is the report step 2 ended on

The page you land on after `Create` used to be a different design: four stat
cards, a bar, a list grouped by priority with a `+ task` per group, and three
prose panels down the right. It was the same plan as step 2 wearing another
layout, and the second layout is where the page got ugly.

- **Same band, same three parts.** The brief card, one table
  (`Priority · Task · Entity · Effort · Due`), and the List / Calendar reading.
- **The brief reads in this order: summary → numbers → timeline.** The
  paragraph the planner wrote (`goal.summary`, stored by `Create`) is the
  summary; an older goal without one gets a computed line instead. The four-number
  floor (`Done · Open · Late · Deadline`) follows; the bar is its own row **under**
  the numbers, because it is a reading of them, not their header. The next-up
  list was removed: it duplicated the table's order, and a goal page that ranks
  its own rows twice says the ranking matters more than the work.
- **The name is edited where it is read.** The title is a click target; it
  becomes a field in place, `Enter` saves, `Escape` reverts (a field's Escape is
  a revert, not a dismissible surface). `goals.update` accepts `title` and
  refuses an empty one.
- **One table, one `+ Task`, one `Chat`.** No per-priority groups and no
  per-group add button: the groups repeated the column the table already sorts
  by. `Edit task` opens `TaskEditDialog`, `+ Task` opens `TaskDialog`.
- **Sources is gone.** The page already says `not read yet · Refresh` twice; a
  panel that repeated the absence of a read was the third time.

## A page's clothes are not its data

`Customize` changes the goal's icon and backdrop. Both are stored on the goal;
the picture is not.

- **An icon is a mark, not a label, and its picker is the entity's.** The icon
  control opens the same searchable emoji drawer (`EMOJI_GROUPS` in
  `entityMark.js`) the entity mark uses, not a text field with suggestions. It is
  one emoji (`appearance.icon`), shown before the title and in the goals index.
- **A colour is a colour, and its wheel is the entity's.** `appearance.color` is
  a hex from the same `COLORS` palette and the same `mk-wheel`, and the page
  wears it: a wash on the background, the hue of the `sky`/`stars` stage, and a
  tint in the picture's overlay. Empty means the app accent, not a second grey.
- **A backdrop is a name.** `none | sky | stars | image`, validated in the store.
  `GoalBackdrop` renders `sky` and `stars`; `image` renders no animation at all,
  and the page draws the picture underneath with a washing overlay so the report
  stays readable.
- **The picture is an image, not a field.** It is downscaled in the dialog
  (1600 px, JPEG 0.82) and stored in `goals.images.json`, read only when the page
  asks; a base64 upload in `goals.json` would ride along on every index read.
  Switching to `Sky` keeps the file — only `Remove` deletes it.
- **A lock is a control, not a menu item.** A stored row shows a padlock button
  beside its `⋯`; the menu keeps the same verb for a phone, where the button is
  hidden. `Lock task` / `Unlock task` is the second thing a person reaches for
  while adjusting a goal that already exists.

### A calendar chip says what it is

The chip is 20 px and most of a task's title is not in it. Both calendars (the
draft's and the stored goal's) draw the same chip, so the answer is one tooltip
in `DraftCalendar`, teleported to the body and fixed: a day cell cannot clip it,
and the month and week views cannot disagree. It carries the title, priority,
entity, effort, date and the source label, and opens on hover **and** focus.
A native `title` was the cheap version and it could not be read with a keyboard.

### A page's verbs are coloured by what they do

The goal head reads `Archive` (quiet, with the box), `Refresh` (ink, the one
verb that writes a figure) and `Customize` (the accent: the only one that
changes how the page looks, not what it says). A row of three identical grey
buttons made the page look unfinished and made the important one impossible to
find.

### A brief is read at its own size

The brief dialog opens full-bleed (`calc(100vw - 40px)` × `calc(100dvh - 40px)`)
when it is **showing** a document: the artifact is a real page with its own
1200 px and 430 px rules, and a 760 px column showed it through a letterbox. The
header keeps the number and the file line and drops the long explanation in
view mode; the body stops scrolling so the document's own scroll owns the page.
**Writing** stays a narrow dialog — a form is still a form.

### A row's conversation is a session

`Chat with {entity}` in a task's menu used to open the plan drawer. It opens the
**New thread** dialog instead, with the entity pre-picked and the first message
written:

```
goal: Entity UX Improvement — due 6 Dec 2026
task #1 of 3: …
brief: entity-ux-improvement-1-….html
```

- **`goal:` is the context.** The entity is being asked about a task that came
  out of a plan; naming the goal means it does not have to reconstruct one.
- **The dialog still asks the four choices** (entity, machine, harness, model),
  and the message is editable. Start creates the thread and hands the message to
  the chat page, whose composer sends it — one owner for a turn, one live fold,
  one Stop control. The plan drawer stays available for `Chat` on the goal
  itself; a row starts work, it does not revise the plan.
- **The handover is taken where the thread becomes active, not only at mount.**
  `ChatView` took it in `onMounted`, which is right when the dialog was opened
  from another page: the view mounts, and the message goes. Opened from the chat
  page itself — the rail's `+`, `mod+N`, the team tab's purpose composer — the
  view never remounts, so nothing took the message and the new thread arrived
  empty: a Start button that starts a thread and asks nothing. `onCreated` takes
  it too, and the take is one-shot, so the two paths can never both send it.
- **A title is data, not mention syntax.** The mention grammar claims every bare
  `@word` and refuses the turn when no entity has that name, so `the @mention
  and slash pickers` stopped the message before it started. The message builder
  quotes `@…` in a title (`‘@mention’`); the words survive, the grammar does not
  fire.

### The table reads in the plan's order

The rows carry `#1…` numbers and the drawer, the chat and the brief all name a
task by its number. Sorting the table by priority printed `#1, #3, #2` — the
numbers read as a bug and the order the planner chose (the order the work
happens) disappeared. Priority is a column; `seq` is the order.

### The table is a table, and the row is a door

The plan table used to be a form drawn as a table: the title swapped into a text
field, priority into a `<select>`, the date into a date input, each with its own
commit rules. Every row was a second copy of `TaskEditDialog`, with fewer fields
and different behaviour.

- **Clicking a task opens its dialog.** The title is a button that emits `edit`;
  priority, effort, entity, date and source are read, not edited in place. One
  editor means one place rules live, and the row's columns stay columns.
- **Priority and effort share one cell.** The effort reads under the priority
  pill (`CRITICAL` then `MEDIUM`) and the header says `Priority · effort`; the
  separate effort column gave a word its own 66 px to say "Medium".
- **A brief is an action, not a hint.** A document button sits beside the lock
  and the menu when a task has one; a glyph inside the title was too quiet to
  find and could not be clicked separately from the title that opened the editor.

## A plan's conversation belongs to the plan, not the rail

Step 2 asks you to operate a plan. Sometimes the next move is easier to say than
to click — and sometimes you do not know the move until you have talked it
through. So the plan has a conversation, on its right, and it is **not a
thread**:

- **No goal, no drawer.** A conversation about a plan needs a plan to point at,
  so the drawer exists on step 2 and step 3 and nowhere else. Step 1 has no
  right panel; there is nothing to talk about yet.
- **It stays with the plan.** `goals.chat` is one harness turn that answers with
  prose *and* a proposal. The transcript is stored beside the goal
  (`goals.chats.json`), never in the chat rail: the index does not read it, the
  rail does not list it, and "spawn an entity" does not mean "add a thread".
- **Any entity can be asked, and each keeps its own conversation.** Entities
  have specialised knowledge; the drawer's header is the app's `PickMenu`, and
  switching it switches conversations rather than merging two voices.
- **The answer is a proposal, and the card is the confirmation.** The drawer
  renders `sentence · add · edit · remove` against the plan's own numbers, with
  `Apply to the plan` and `Discard`. The drawer never writes: it emits `apply`,
  and the page that owns the plan performs one local edit. Applying refreshes the
  draft's signature — a change you accepted is not drift.
- **Locked rows are off limits to the model too.** The brief says so, and the
  server drops an operation that names one. A pin that only holds on the button
  path is not a pin.
- **A turn is not a re-plan.** No turn is spent applying the card, and no card
  applies itself. Prose without operations stays prose.
- **The drawer pushes the page on a wide screen.** It is fixed at 380–400 px;
  above 1180 px the content makes room, so the head's `Create goal` is never
  hidden behind the panel it opened with. Under it, the drawer overlays and its
  own `x mo-x` is the exit.

## Three sub-pages, one roster, one calendar

The goals index, the archive and the create step now speak the entities
roster's language: the same bar, cabinet, facts strip, search field and bounded
table (`entities-page.css`), with `goals.css` declaring only each page's column
list and the facts its own bar carries. A goal is one line — mark and sentence,
the dated tasks it closed, where the work sits against the clock, its state and
deadline — because six goals drawn as cards were mostly empty paper. Tasks and
Automations wear the same band, one destination over.

**There is no scene behind a roster.** The backdrop is a goal's own clothes on
its detail page (`sky` / `stars` / `image`); a table, a form and an archive read
it as a second thing to look at. The create step lost the sky too, so the wizard
is plain paper with the same cabinet as the index.

- **A roster is the band, not a second list language.** `.ent-band`'s container
  queries are the ladder; a page that reuses the band gets the tiers. The goals
  tables declare their own `--cols`, and the tier that drops a column keeps the
  progress bar on the goals roster — the bar is what the page is about, and the
  state chip repeats it.
- **The sub-nav carries the page's verbs.** `GoalsSubnav` is the bar the goals
  pages already had; its `actions` slot is where `Reload` and `New goal` sit, the
  position `.entp-bar` gives them on the roster it was drawn for. The goal detail
  passes nothing and keeps the bar it had.
- **Tasks wears the same band.** The backlog keeps its own `.bt` grid — a task
  row carries a tick, a priority, a goal, an entity and a menu that a generic
  cell cannot — but the band bounds it: the head and the footer stay outside one
  scroller (a hundred rows are the same page as five, and `Undo` never scrolls
  out of reach), each priority band pins while its rows pass under it, and the
  toolbar is the roster's search plus two segment groups. The calendar is a
  panel under the same cabinet, with `Today` in the bar. The old
  `goals/backlog` and `goals/calendar` views are redirects now and only they
  still render the stage.
- **Automations wears it too, and keeps its record page.** The list keeps its own
  `.alist` grid (seven tracks, a 59 px row and a menu that is a link's child) in
  one bounded box, with the search and the status segments in the toolbar; the
  month is a calendar panel under the same cabinet, with `Today` in the bar. The
  single record page is a *detail* page, so it keeps its own `.entp-bar`, its
  panels and its run log.
- **The stage fills the scroller, not its content.** An absolutely positioned sky
  inside a view that shrinks to its content ends where the last row does, leaving
  a white strip under a page with one goal. `min-height: 100%` on the stage views
  (and the goal detail, which keeps the goal's own backdrop) makes the view as
  tall as the scroller at minimum; tall content still grows it.

- **One calendar, not two.** The calendar page mounts `DraftCalendar` instead of
  its own 42-cell grid: the same month/week toggle, range heading, stepping and
  chip tooltip the goal page uses. Extra props make it span goals — `entries`
  (`{ task, goal }`) links a chip to its goal, `dueGoals` adds a `due` chip, and
  `v-model:month` keeps the month in the address on the calendar page while the
  goal page keeps it internal.
- **A phone gets an agenda.** A month cell on a phone is 53 px, so the grid is a
  spark there; the day-grouped `agenda` under it is the same tasks with room to
  read and tick them. This is the one thing the old custom page had right.
- **A deadline is not a task.** `due` chips are capped at two per day with a
  `+N goals due` line, because sixteen goals sharing a date must not fill a cell.

## A backlog filter has to change the table

The backlog's filter row used to hold a fake `All goals` token and one real
`late` switch, with a comment saying a goal picker would be a control that
changes nothing. That was true before there was a search: with one, the goal
picker is the filter that makes a long backlog readable.

- **Search over the row's own words** — title, entity, goal, source label — and
  **one goal**, both in the address (`?q=`, `?goal=`), both cleared by the same
  button. `router.replace`, so a keystroke is not a history entry.
- **The entity replaces the source column.** A backlog row is read outside its
  goal, where the entity is who does the job; the token is the planner's
  reasoning, not a fact the table needs. `TaskRow` gained `wide` so the backlog
  keeps its own five-column grid instead of inheriting the plan table's eight.

## A goal has a planner and a scope, and they are not one picker

Step 1 asked one `Entity` control to mean two things: whose harness and skills run
the draft, and who the tasks are for. It only ever did the first; the second was
already "any entity that fits", decided by the model with no way to say
otherwise. One label, two questions, and the wrong one seemed answered.

- **`Planned by` is the technical answer.** It is a single entity because a
  harness turn has one harness: it decides the skills the composer offers and
  the model that plans. Its hint says so — *who writes the plan, not who the
  tasks are for*.
- **`Work goes to` is the product answer.** Two cards: `Automatic` (the default —
  each task goes to whichever entity fits) and `Only these`, a row of entity
  chips. Automatic is not a fallback for a missing selection; it is the honest
  default, because the planner has the whole roster.
- **A mention is a structured fact, not prose.** `@reviewer` is already a token
  the composer writes, so the sentence is the scope. Choosing an entity chip
  **writes the mention into the sentence** (before the final full stop), and
  choosing it again takes it out; `Automatic` removes the entity mentions with
  one undo. The chips are a shortcut for the sentence, not a second list — a
  selection the sentence does not say is a selection nobody can read. Do not
  parse names out of prose: a mention is a token, which is why it can win.
- **A scope is enforced at the draft boundary.** The brief lists only the scoped
  names and says `Work goes to: only …`; `cleanTasks` assigns a one-entity scope
  to any row that omitted or invented another. The prompt is a request — the
  closed set is the rule. An empty scope is `automatic`, never "plan nothing".
- **The record says `plannedBy`, not `entity`.** Old records are read as
  `plannedBy`; a new write never produces `entity` again. The goal page prints
  the constraint only when there is one: `… · planned by broken-dir · only
  reviewer`.

### A plan edit is local; coherence is bought, not charged per click

A drafted plan is dates, entities and efforts the planner reasoned about
together — so a hand edit can leave it incoherent. The answer used to be a
planning turn on every add and remove, which made arranging your own list cost
tokens and time per keystroke. It is not the answer:

- **Adding, editing and removing are local writes.** The row is on the list
  immediately, the table stays editable, and no harness is called. A row's menu
  edits it in full; `+ Task` writes what you typed.
- **On the draft, the row's tick is a lock.** A task cannot be "done" before the
  goal exists, so the box toggles a lock instead: a locked row keeps its edit
  menu hidden, its title unclickable and its remove refused. The lock is stored
  with the draft (a reload keeps it) and **kept when the goal is created**: the
  goal page offers the same pin on the row's menu, so the promise made while
  arranging survives the write.
- **A pin on a stored row is a real one.** `Lock task` / `Unlock task` lives in
  the row's menu; a pinned row hides `Edit task` and `Remove task`, keeps its
  tick (progress is not the plan), and names the lock in the row. The store
  refuses an `update` that would drop a pinned row, and a chat proposal cannot
  edit or remove one. A lock that only lives in the component would be a
  suggestion, not a pin.
- **A lock is a pin across a re-draft, not just a disabled row.** `Draft again`
  replaces the plan with the planner's new one, except the locked rows: they are
  kept verbatim (id, title, date, entity), named to the planner as untouchable,
  and a planned row with the same title yields to them (`pinLocked`). A locked
  row outside a *new* deadline or scope is kept and **flagged**, never silently
  moved or reassigned — the plan's confirmation prints those consequences.
- **A plan may be dirty.** Dates that no longer fit after a removal are visible
  as dates, not silently re-dated under you. Drift is the accepted price of
  cheap edits; a re-plan, when it exists, is an explicit action in the plan's
  header — never a consequence of a click.
- **The planner is still the author of the first plan.** `goals.draft` plans;
  `goals.revise` (kept in the main process) is instructed as a change — keep
  titles the change does not touch, a removed task must not come back — for the
  day the explicit button ships. It is not wired to add or remove.
- **A task's source is an attachment, not a second field.** The composer already
  carries the paperclip; the first attachment becomes the task's token
  (`kind`/`label`/`value`), and only the reference is stored — the bytes belong
  to the turn, not the goal. A separate `Source` input asked the person to type a
  path the box could already keep, and a planner's `draft` label is not a file,
  so it does not become one.
- **An enhance belongs to the field it rewrites.** Both task dialogs offer
  `Enhance` next to the field and reuse `PromptEnhanceDialog`; the answer applies
  to that one field. Where a dialog draws its own Enhance, the composer's copy
  stands down (`show-enhance="false"`) — two buttons for one verb is a bug.
- **A rewrite of a saved prompt is confirmed as a difference.** On a record's
  field the same dialog runs in its two-step mode (`from="automation"`): step 1
  asks who rewrites it and how it should read; step 2 is the **diff**, site by
  site, in place of the list of variations — a variation list asks a person to
  re-read a paragraph to find the sentence that changed. Applying writes the
  field and nothing else; the record's own `Save` still commits it.
- **The difference is two columns, and it is the table the app already has.**
  `DefinitionWriteCard`'s `.dw-diff` (`Current instructions | Proposed`, the
  `remove`/`add`/`blank` cell kinds, the spoken prefix) is that table; a second
  diff drawn for the enhance sheet is a second idea of what a change looks like.
  Side by side is the point: a replaced sentence sits opposite the one it
  replaced. The dialog is wider than the variation list for the same reason, and
  under 600 px it folds into the unified form the card already uses (one column,
  `−` / `+` prefixes, blank cells gone) rather than two columns of one word each.
- **`+ Task` opens a composer, not a form.** Title, priority, entity, effort and
  date are set in the row or its edit dialog; a modal that asks for all of them
  first asks the person to do the planning. The dialog says `Add task`, not
  "and re-plan".
- **A task's number is a reference, assigned once.** The plan prints `#3`, a
  conversation says "move #3", and the card's diff says `#3`. The number is
  `seq`, taken when a row enters the plan and never reused — a positional
  number would renumber on the next removal and make every earlier reference
  point at a different row. A row that arrives without one is numbered; two rows
  that arrive with the same one are split. It survives `Create`, so step 3 reads
  the same numbers the conversation used.
- **A removal asks on the row's own words.** `Remove task` sits one item under
  `Edit task` in a menu opened on a row you are reading quickly, and a plan is a
  list somebody arranged. So removal opens `RemoveTaskDialog`, which reads the
  task back — title, priority, effort, date, entity — before the list shrinks.
  The dialog does not know where the plan lives: the host passes the sentence
  that says what the loss means (`Nothing is written yet` on a draft, `saved to
  the goal` on the stored page) and performs the write on `confirm`. The dialog
  owns the question; the host owns the write.
