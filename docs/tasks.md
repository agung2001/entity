[← README](../README.md)

# Tasks

A task is one row: a title, a priority, the entity it is for, how big it is and the
day it is due. It belongs to a goal, or it stands alone — and it is **one record**
either way, which is why the backlog, the month, the goal page and the rail's count
all answer from the same read. A tick is one write to one task, so no page has to be
told what another one did.

Tasks is the seventh destination, and it holds the two pages that used to be Goals'
backlog and calendar: `/:workspace/tasks` and `/:workspace/tasks/calendar`. The old
addresses stay as redirects, so a saved link still lands. The sub-nav above both
pages is the second tier — `Tasks` with the open count, then `Calendar` — and the
rail draws one cell for the pair.

## The backlog

Every open task in the workspace in one table, grouped by priority and sorted by
date inside the group (undated rows after dated ones). The columns are the plan's:
**Priority · Task · Goal · Entity · Date**, and the goal cell prints `no goal` rather
than a dash, because standing alone is a fact and not a gap.

A row is the goal page's task object, not a copy. That is what makes the two
readings agree:

- **Open** — the list you work from. A tick is written at once and the row stays
  where it was, struck through, so the press you made is still under your cursor.
  The foot says how many were ticked in this visit and offers **Undo**, which
  un-ticks exactly those. Leaving the page commits: the file already has it, and
  the next read finds the row under Done.
- **Done** — newest tick first, with the day it was ticked in the date column (a
  task with no due date has no date, but it does have a day it was finished). The
  tick here is the way back: pressing it re-opens the task and moves it off the
  page.

The eyebrow and the foot count the **workspace**, never the filter: `12 open · 9
dated, 3 no date · 2 late` is a sentence about the backlog you have, not about the
rows left after a search. `showing 3 of 12` is the sentence about the filter.

A row that is drawn read-only is a row on a **workspace goal owned by somebody
else**: the tick stays visible with `aria-disabled="true"` and says who can move it,
because whether a task is done is information. The menu is absent from the DOM in
that case — a menu that can do nothing is a control that lies (`DESIGN.md`).

## The three filters are the address

Search, one goal, and `late` live in the query, alongside the `state` that picks the
reading, so a filtered page can be pasted into a chat or reopened tomorrow:

| query | what it narrows |
| --- | --- |
| `q` | title, entity, goal title and the task's source label — lowercased, trimmed |
| `goal` | one goal's rows; `All goals` is the absence of the key, not a sentinel value |
| `late` | dated rows whose day has passed and that are not ticked |
| `state=done` | the Done reading |

A miss says so in words (`Nothing matches … “the words”`) with the reasons that are
on, and one button, **Clear the filters**, drops all of them at once.

## Adding one

Two doors, and they are not two designs of the same form:

- **The quick-add strip** above the table — one field and `Enter`. It writes a
  `normal` task with no goal, and the hint chips on the right say exactly that.
  `Enter` on an empty or one-character draft writes nothing and keeps the caret
  where it is; `Esc` clears the draft, then leaves the field. The strip is drawn
  once the backlog has a row, so the first task comes from the empty state's own
  button.
- **New task** (and `⌘⇧T`, `Alt/⌥⇧T` in a browser tab) opens the shipped
  `TaskDialog`: *The task* and *Assign to*, nothing else. Priority, effort and date
  are set on the row afterwards — the dialog says so under the name.

A row is edited in **`TaskEditDialog`**, opened by clicking its title. It writes that
one task: no other row is re-dated and no planning turn is spent. Its fields are the
task's own — title, priority, effort, the signal it moves (on a goal that declares
signals), entity, due — plus the source, which is the first attachment in the
title's composer rather than a second field.

## The detail

A row can carry a plan — the answer to *what does doing this mean*, written for
somebody who is about to do it. It is the same document a task brief is: five fixed
sections (`What this is · Steps · Done when · Risks and open questions · Context`),
written by one harness turn in `electron/goal-brief.cjs`, saved as an artifact and
linked from the row. It works for a goal's row and for a task that stands alone; a
standalone row's plan is written from the row and the note, because there is no
goal to read.

- **The note is optional.** Anything the row does not already say — the cutover
  window, the services involved, the thing that went wrong last time — goes in one
  box before you press **Plan the detail**. It is the app's composer, so `/` picks a
  skill and `@` points at a project or a reference, and an `@orca:` mention there is
  read into the turn. An empty box is a real answer: the plan is then written from
  the row, the goal and the context the goal already named. The ceiling is 1200
  characters, refused at the box and at Save rather than truncated quietly.
- **The plan is a document on the shelf.** The row keeps `{ note, by, harness, at,
  brief }` — four small fields and one id, never the page itself. **`Edit` changes
  its words in place**: the sections open as one box, and Save writes them back into
  the same file — the page keeps its own header and design, the row keeps its link,
  and no turn is spent. The box follows **the page's own headings**: the five a plan
  is asked for when it has them, whatever the page actually wrote when it does not,
  and the page itself when it has no headings to cut on. A blank line starts a
  paragraph, a line beginning “- ” is a bullet, and “1. ” numbers a step. For links,
  tables or a chart, `Open` hands the whole page to the artifact reader. `Copy`
  takes the plan's plain text; reading either costs nothing.
- **Planning is one turn per row, and never automatic.** Creating a goal does not
  plan its rows; a re-plan replaces the document and keeps the note. `Plan again`
  is a small button on purpose: a plan behind every row of a fresh plan is a queue
  nobody asked for.
- **A read-only row draws none of it.** No note, no plan verb, no Save — the header
  says `read only` and the footer's second button is `Close`. A control that cannot
  act is not drawn.

The row says it has one with a quiet `detail` mark, the way the lock pin says it is
pinned, and the menu grows one verb — **Read the detail** — which is a free read.

## The month

The calendar is the same rows on the month their dates fall on. The month is a place
and stays in the address (`?month=YYYY-MM`), validated against the closed set.

- A **task chip** is a task: it opens the row's own dialog, whichever goal the task
  happens to belong to.
- A **due chip** is a deadline, not a task — a goal's date is drawn in the day but
  capped at two per day, because a calendar is not a list.
- A task with no date has no month, so the page says how many are undated instead of
  inventing a bucket for them.
- ≤760 px the grid is a spark and the **agenda** under it is the reading: the same
  tasks, grouped by day, in a form you can read on a phone.

## What a task keeps

A goal's rows live inside the goal, in `<workspace>/goals.json`; the ones that stand
alone live in the same file's top-level `tasks`. Both are normalised by the same
function, so a field means the same thing in either home.

| key | what it is |
| --- | --- |
| `id`, `seq` | the row's identity, and the number a person points at (`#3`). `seq` is assigned once and never reused |
| `title`, `priority`, `effort`, `date`, `entity` | what the row asks for, and who it is for |
| `done`, `doneAt` | one boolean and the day it became true; an un-tick clears the day, and re-ticking a done row keeps the day it was finished |
| `goalId`, `origin` | which goal wrote the row (`''` for a loose one), and where it came from — `manual`, `goal`, `chat`, `connector`. Provenance is not a filter |
| `signal` | which of the goal's signals the row claims to move |
| `token`, `brief` | where it came from (a file, a connector read) and its brief, as a reference to the shelf — never the document |
| `detail` | the row's plan: `{ note, by, harness, at, brief }` — the note that produced it and an id on the shelf, never the page. `null` when there is none |
| `locked` | the planner's pin: a locked row survives a re-draft, a re-plan and a plan conversation |

Archiving a goal keeps its rows. They are drawn as goal-less in the backlog — no task
is duplicated — and **Restore** puts the plan back as it was, because the record never
left.

## A session from a row

The row's menu offers **Chat with «entity»** (or **Chat about this task** when no
entity is set). It does not start a turn from the row: it opens the shipped
new-thread dialog with the entity picked and the first message already written, so
the instruction is on screen before anything runs.

```
goal: {title} — due {deadline}
task #3 of 12: {title}
brief: {artifact-id}          ← only when the row has a brief

Let's work on this task together. Start by telling me how you'd approach it.
```

A loose row has no `goal:` line and no number. A bare `@word` in a title is quoted
(`‘@mention’`) before it reaches the composer, because a task title is data and not a
command — the mention grammar would otherwise read it as an entity.

## Two fields that used to be lost

Both defects found against the first release of the destination are closed, and
`tests/e2e/full/25-tasks-destination.spec.js` asserts each one rather than
expected it to fail:

- **ENTITY-91** — a field the row dialog offered was dropped by the loose-task
write, so it reopened empty. `goals.taskUpdate` now names every field that dialog
still has — the signal a row moves among them — and normalises each exactly as
`taskOf` does, which is what the goal-owned path already got by replacing the whole
task list. A field a control can set is in every verb that can save that control's
row.
- **ENTITY-92** — on a phone the agenda row could not be opened, so the month's only
readable reading was inert apart from the tick. `TaskRow` now draws a `compact`
row's title as a button when `editable` (the same door the table's row uses), and
`TasksCalendarView` passes `editable` and listens for `edit` to open the dialog it
already owned. The tick stays a separate control and the desktop layout is
unchanged, because the agenda is only drawn ≤760 px.
