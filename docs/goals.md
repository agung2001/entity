[← README](../README.md)

# Goals

A goal is one sentence and one date. Everything else in the feature exists to answer
two questions about that pair: *what has to be true for it to land*, and *how would we
know it is moving*. The answer to the first is a list of dated rows; the answer to the
second is a signal a person would notice and a number that proves it.

A goal is not a project tracker and not a chat. It is one record in `goals.json` inside
the workspace directory, with its tasks inside it, so the goal page, the backlog and the
calendar read the same rows — a tick is one write to one task and no page has to be told
what the others did. It works for a sprint, a bug hunt, a redesign, a content month, a
training plan or a portfolio: the vocabulary is deliberately domain-neutral, and nothing
in the flow assumes the work is code.

```mermaid
flowchart LR
  S1["Step 1<br/>the sentence, the date,<br/>the context it names"] --> D["goals.draft<br/>one harness turn"]
  D --> S2["Step 2<br/>tasks · signals · metrics"]
  S2 --> S3["Step 3<br/>the goal brief<br/>+ a brief per task"]
  S3 --> S4["Step 4<br/>chat with the entity<br/>that owns the row"]
  S2 --> R["Refresh<br/>GOAL.js"]
  R --> BAR["the bar, the pace,<br/>the next row"]
```

## The four steps

### Step 1 — write the goal

The create page is the goal's own fields, and nothing is written until **Create goal**.
The review dialog is the same form reopened, not a second design of it.

| field | what it decides | notes |
| --- | --- | --- |
| **Title** | the line the backlog and the calendar print | left empty it takes the first line of the sentence |
| **Planned by** | the entity whose harness runs the draft | its skills are the ones the composer offers; it is *not* who the tasks are for |
| **Harness** | the CLI that answers — `claude`, `codex`, `gemini`, `opencode`, `pi`, … | follows the entity's default until you pick another |
| **Work goes to** | *Automatic* (the planner picks the entity per row) or *Only these* | *Only these* writes each pick into the sentence as `@name`; a mention is the scope, so there is no second list to drift |
| **Goal** | the sentence — the outcome, by when | the thread composer: `/` inserts a skill, `@` mentions an entity, `@orca:<project>` names a repository |
| **Deadline** | the date the outcome has to be true | no default; a goal without a date is a wish |
| **How it reads** | `Plain` · `Practitioner` · `Technical` | depth of *evidence*, never difficulty of prose; the plan, the goal brief and every task brief inherit it |
| **Who can see it** | *Only me* or *The workspace* | a private goal's brief stays on the personal shelf |

Two or three pills sit beside the date field, and the field itself stays empty until a
date is chosen — a pre-filled deadline would be the app inventing the most important
number on the page. The composer's attachments are the other half of the context: a
connector row, a picked Drive file, a tracker board. They travel into every prompt as
*what the goal names*, and they are stored as references — a connector and its account,
never a copy of the connector's data.

**Draft tasks** stays disabled until the sentence is non-empty **and** a date is chosen,
and its refusal prints beside the field that caused it while the button keeps its label.
Below the draft there is a second exit, **Write the tasks myself**, which splits the
sentence into clauses locally: no harness, no turn, still creatable offline.

### Step 2 — the plan

`Draft tasks` is the planning turn (`goals.draft`). The sentence, the deadline, the
reading level, the entity scope and the context digest go to the chosen harness with one
instruction: *turn this sentence into the shortest list of tasks that would make it true
by its deadline.* The turn streams, so the screen shows what is happening — `Reading the
context`, `Reading acme-web`, `Thinking`, `Writing the plan` — with a clock, instead of a
bare spinner.

The answer is JSON, and it is cleaned field by field rather than trusted:

| field | rule |
| --- | --- |
| `title` | the change and its place, in about a dozen words; a row whose only verb is *audit* or *review* is refused by the instruction, not by the parser |
| `priority` | `Critical` · `Major` · `Normal` · `Minor` — **what happens if the row is never done**, not how big it is |
| `effort` | `Small` · `Medium` · `Large` — the size of the job, and allowed to disagree with the priority |
| `date` | `YYYY-MM-DD` **inside the window** between today and the deadline; a date outside it is dropped, not clamped |
| `entity` | must be one of the names this goal allows; anything else is dropped (or, with a scope of one, becomes that one) |
| `impact` | the share of the gap the row closes, 0–100; the plan is expected to be steep, not flat |
| `moves` | the 1-based position of the signal the row moves, or nothing |
| `token` | where the row came from — a file, a doc, a sheet, a connector's read |

A plan also comes back with two more things, and they are what step 2 adds beyond a task
list:

- **signals** — one to three things a person could *notice* changing, in words, before
  any number moves, each with how you would notice it;
- **metrics** — up to two **comparisons**: label, where the number comes from, today's
  value, the value when the goal is complete, unit, and one sentence saying what the
  change is worth. `null` is "not numbered yet" — never a guess dressed as a
  measurement, and never `0`, which is a claim.

Every row is editable in step 2, and a row can be **locked** (the pin on the row): a
re-draft, a re-plan or a conversation leaves a locked row's id, title, date and entity
exactly as they are. The plan chat (`Chat`, beside `+ Task`) goes through `goals.chat`:
one turn, a short reply in words **and** a proposal of `add` / `edit` / `remove`
operations, which move the plan only when you apply the card. It is not the rail's chat,
and it does not answer with a plan rewrite.

When the draft fails, the failure says why and offers the two real exits: **Retry**, or
**Write the tasks myself**.

### Step 3 — the documents

**Create goal** writes the record and, if it is on, one more turn for the **goal brief**.
The goal brief is the elaboration of step 2 — the document you read to understand the
work before starting it — so it is written once for the whole plan instead of once per
row. It is on by default; a brief per task is off by default and is picked per row on
the goal page afterwards.

| | the goal brief | a task brief |
| --- | --- | --- |
| **how many** | one per goal, one turn | one per row, on demand, up to three at a time |
| **the question it answers** | what is this, where does it start, what changes, what must I decide | what do I do for this one row, and how do I know it is done |
| **the sections** | header, *What this is*, *The impact*, *Where it starts*, *What changes*, *(mockup)*, *The plan*, *Start here*, *Open decisions*, *Done means* | header, *Done when*, *Steps*, *Risks and open questions*, *Context* |
| **when the work is visual** | a **mockup** section: the screens drawn in HTML and CSS inside the page, real layout and real states | a single screen, when the row is one screen |

Both are **HTML pages**, not Markdown: a `.md` brief is a document the shelf can only
show as source, and most people take a page in at a glance. Both are written like a
designer's handover rather than typed out — named colour tokens, an inline icon on every
heading, one or two CSS-only gestures that point at what the section says, and everything
switched off under `prefers-reduced-motion: reduce`. No scripts, no remote fonts, no
images, so the sandboxed preview needs no network.

Both are **artifacts on the workspace shelf**, and the record keeps only a reference
(`goal.brief = { id, format, at }`, `task.brief = { id, format, at }`). A workspace goal's
brief is shared on the team shelf; a private goal's brief stays personal. Rewriting a
brief allocates a new file — the old one stays on the shelf.

Both are **grounded**, not guessed: the prompt carries the goal's own sentence and
summary, every row of the plan *numbered* (`#1`, `#2` …) so the document cannot renumber
its rows out from under the table beside it, the metrics as today → when the goal is
done, the attached connectors as reads, and the same bounded context digest the planner
read — the `@orca:` project's file tree and its README/`package.json`/`docs`, cut fairly
across folders, plus the composer's attachments. A folder that was cut says so
(`(+N more in this folder)`), so nobody quotes a partial list as a total.

### Step 4 — chat with the entity

A row's own entity is the one that should do it, so the row's menu has **Chat with
«entity»**. It does not start a turn from the row: it opens the new-conversation dialog
with the entity picked and the composer already written, so you can see the instruction
before anything runs.

```
goal: {title} — due {deadline}
task #{n} of {rows}: {title}
brief: {artifact id}            ← only when the row already has a brief

Let's work on this task together. Start by telling me how you'd approach it.
```

A task title is data, not a command: a bare `@word` in it would be read as an entity
mention, so the seeder quotes the token (`@mention` → `‘@mention’`) and keeps the words.
**Start** creates a normal thread in the rail, and the task's brief is named in the
opening message when there is one — so the entity opens the document the person is
looking at instead of re-deriving it.

## Refresh — the only path a number takes

`Refresh` runs the goal's own script (`GOAL.js`) in the main process, in a `vm` context
that holds `goal`, `sources`, `connectors`, `cache`, `log` and `signal` and nothing else
— no `require`, no `fetch`, no `fs`, no environment. The object it returns is the whole
read the page may print: `done`, `total`, `late`, `next`, `deadlineDays`, `slip`, and
the observed signals and metrics. A tick writes a `done` boolean, and that is the one
figure the sandbox does not own: the bar's fill counts the rows on the page, so a tick
moves it at once and the fraction beside it can never disagree with the drawing.

A new goal starts with a real script on the record — it counts the dated tasks the person
accepted, and says so in its own comment that these are *input* metrics. A goal's outcome
metric is declared on the goal and implemented in that script by hand; the runner will
not invent one. A throw, a timeout, a non-function export or a malformed answer all end
as `read: null`, which prints an em dash. `0` would be a claim.

The bar's **words** are derived from the **last read** and the deadline, never from
today's tick count: `unread`, `ahead`, `behind`, `stale` (a read older than a day), `met`,
or `missed`. A goal with no read says `not read yet · Refresh`; a missed goal says
`missed by N days` even with no read, because a deadline is a date fact and not a figure.
The fill is the other half of the bar: the share of the plan's dated rows that are closed,
counted from the rows themselves — so an unread goal still draws its work, and the tick
(today, between start and deadline) sits where the calendar is.

## Use cases

Ten worked examples, each one a full run: the prompts, the plan it generates, the
documents it writes, and the message the `Chat with` menu seeds.

| use case | what the goal is | the context it reads |
| --- | --- | --- |
| [Sprint planning](goals/software-sprint-planning.md) | what is true at the end of a sprint | a tracker board + the repository |
| [Bug hunting](goals/software-bug-hunting.md) | a crash list, reproduced, fixed and shipped | crash reports + the repository |
| [Feature development](goals/software-feature-development.md) | one capability, end to end, by a date | the repository |
| [Code restructure](goals/software-code-restructure.md) | a move that keeps behaviour and the tests | the repository |
| [App redesign](goals/ux-app-redesign.md) | one product, one spacing scale, every screen | the repository, and the brief draws screens |
| [Usability issue](goals/ux-usability-issue.md) | the place people get stuck, unstuck | session replays + the repository |
| [Content plan](goals/content-content-plan.md) | a month of posts, scheduled and written | a Drive folder of drafts |
| [Health development](goals/health-health-development.md) | a week that holds for a quarter | Habitify |
| [Investment](goals/finance-investment.md) | an allocation, written down and held | a manual weekly read |
| [Personal finance](goals/finance-personal-finance.md) | spending under one plan | a sheet, updated monthly |

The examples are fictional — a demo workspace, invented projects and placeholder people.
The numbers in each table are what a planner returned in that simulated run, not a
forecast of yours.

## The record

`<workspace>/goals.json` holds every goal. One goal carries its rows, its documents'
references and its last read; the conversations about a plan live beside it in
`goals.chats.json`, and a custom background in `goals.images.json`, so opening the goal
list never reads a transcript.

| key | what it is |
| --- | --- |
| `id`, `createdAt`, `archivedAt` | the record's own bookkeeping — archive keeps the record; nothing in the feature offers an undo |
| `title`, `sentence`, `summary` | the line, the outcome, and the planner's paragraph about the plan |
| `deadline`, `privacy`, `owner` | the date the outcome is true, who can see it, whose goal it is |
| `plannedBy`, `harness`, `scope`, `entities`, `level` | who plans, what answers, and who may be given a row |
| `signals`, `metrics` | what a person would notice, and the comparisons that prove it |
| `tasks` | the rows: `seq`, `title`, `priority`, `date`, `entity`, `effort`, `done`, `locked`, `signal`, `impact`, `token`, `brief` |
| `brief` | `{ id, format, at }` — the goal brief's artifact |
| `script`, `read`, `readAt` | `GOAL.js`, the last read, and when |

`seq` is assigned once, when a row enters the plan, and never reused: a renumber would
make every earlier reference — in a chat, a brief or a commit — point at another row.
`0` means "not numbered yet", which is what an older draft carries.
