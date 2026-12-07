[← README](../README.md)

# Teams

A team is **one thread where a leader plans, dispatches, and answers for the result** — and
every teammate is a session, not a function call.

That sentence is the whole difference from a fan-out. `@entity <job>` runs one harness,
returns its answer into the turn that asked for it, and is gone. A teammate keeps a
transcript, an inbox and a task; the lead can write to it again an hour later and it
remembers what it did. Nothing about that is simulated: each member is a real child thread
with its own harness process, its own cost row and its own Stop.

```mermaid
flowchart TB
  P["person: one purpose,<br/>a leader and up to four members"] --> C["Start thread<br/>(the create writes the question)"]
  C --> L1["leader's planning turn<br/>team_plan"]
  L1 --> D["the plan dialog<br/>tasks · done-when · proof"]
  D -->|"Approve and start"| B["board: tasks.json<br/>t1 · owner · state · after"]
  B --> W["leader's run turn<br/>send_message → returns immediately"]
  W --> M["member sessions<br/>inboxes/&lt;name&gt;.jsonl"]
  M -->|"report, question, challenge"| W
  W --> V{"team_verdict"}
  V -->|"plan has a command"| E["Entity runs it<br/>exit code · proof: command"]
  V -->|"no command"| J["the leader's judgement<br/>against done-when · proof: judgement"]
```

## What it is not

| not this | because |
| --- | --- |
| a fan-out with more steps | a fan-out's answers land inside the turn that asked. A teammate's work lands on a board, and the teammate outlives the question |
| a swarm | the roster is fixed when the thread is created, and nothing spawns a member during a run. Four is the ceiling |
| a second app | it is a chat thread with a roster. The transcript, the Stop button, the cost rows and the rail are the ones every thread has |
| a way to publish | the run ends with a verdict, never a commit. The leader's instructions say so, and the rules say it again last |
| free | every member turn is a harness process. A four-member team is four conversations you pay for |

## Starting one

**New thread → Team.** The dialog's second strip swaps the single entity for a roster:
the leader is the entity picked above it, and you add members with **Add member**. A member
is a name, a role (`worker`, `evaluator`, `both`), a harness and a model — the same four
pins the rest of the app asks for, so a team is not a different kind of thing.

Four refusals are load-bearing, and each one is said in the dialog before anything is
created:

| refused | the sentence |
| --- | --- |
| no members | `A team needs at least one member.` |
| the leader is the only member | `A team of one is a single thread.` |
| more than four members | `A team is at most 4 members; this one has 5.` |
| a member on a remote machine | `A team thread runs on this machine.` |

**A judge on the workers' own model is not refused, and it is not silent either.** An
entity's role and instructions are most of what it does, so `designer` judging what other
`designer` runs wrote is a real second reading — and refusing it left a machine with one
installed model no check at all. What it is not is an *independent* check: a prompt changes
what a model does, not what it misses. So the roster shows a note —

> **designer judges on the workers' own model.** A different role still reads the work
> differently, but it misses what they miss: the verdict will be a second reading, not an
> independent one — and it will say so.

— the lead's brief says the same thing where it matters (quote the artefact, never the
agreement, and prefer a command if one decides the turn), and the verdict's stamp reads
`judged by designer · no command · shares the workers' model`.

Press **Start thread** and the first message goes with the create — the thread is written
with your question in it, and **the planning turn starts itself**. There is no second click:
the leader is already working before the page finishes painting.

## The planning turn

The leader's first turn is a constrained one: it calls `team_plan` and stops. It opens no
files, runs no commands and messages nobody. While it works the gate card says so and counts:

```
● planning   probed-workspace is writing the plan   12s
Nothing runs until you approve it. The plan arrives when this turn finishes — the steps are
in the transcript above.
```

The bar reads `planning` — not `no plan yet`, which read as a thread that had died. When the
plan lands the card switches to **The plan is waiting for you** and the plan dialog opens by
itself. If the leader's turn ended without a plan, the card says that honestly and offers
**Plan this turn**, which asks again — it does not invent one.

## The plan dialog

A plan is a document, not a form. The dialog reads in the order you would read it:

1. **The intent**, one sentence, as the headline.
2. **The tasks**, numbered, in the order they run — each with `who`, its round, what it waits
   for (`after`), and the job written to be read by the person doing it. **Add a task** and
   per-task edits are live; the numbers are the spine of everything downstream.
3. **Done when…** — the sentence a person would use to call this finished. It is the
   criterion a verdict is judged against when there is no command, which is most turns.
4. **Proof** — folded away, because it is optional. A command that decides the turn, if one
   really does. A model's sentence ("each poem is 8–16 lines") is shown as a suggestion and
   never run.

**Approve and start** is one verb doing two things: it writes the board (`tasks.json`, one
task per step, keeping owners and dependencies) and creates every member's session. That is
why a teammate exists before the first dispatch — you can open its thread, or message it,
while the lead is still deciding what to send it.

## The board

A plan is a file a person approved; **the board is what is happening**.

| field | what it is |
| --- | --- |
| `id` | `t1`… stable for the life of the turn — the lead and the members both name tasks by it |
| `state` | `pending`, `doing`, `done`, `failed` |
| `who` | one member, or several doing it together |
| `after` | the tasks this one waits for. Written by the dialog, or derived from the rounds |
| `report` | what the member said it did. Required to finish — a `done` with no report is refused |

The transcript's run section draws one card per task: the owner's mark, its harness and
model, the state, the report, and two verbs per card — **open session** and
**message `<name>`**. `N/M tasks` sits above them, so a run in progress is readable at a
glance.

Members read and move the board with `task_list` and `task_update`; the lead does the same.
A task does not move because a message was sent — it moves because somebody says it moved.

## The mailbox

Every member has `inboxes/<name>.jsonl`. It is how work is dispatched:

- **`send_message` delivers and returns.** The recipient works in its own session and the
  answer arrives in the sender's inbox. A leader that awaited an answer inside one call
  would hold its turn for the length of the slowest teammate.
- **`wait_for_messages` blocks until something arrives, or two minutes pass** — comfortably
  under the harness's own silence budget (15 minutes by default, never below 5), which is
  why a waiting lead is not a dead lead.
- **Only a message starts a turn.** A task notice that lands mid-turn is bookkeeping: it is
  read with the next real message. Waking on it is how one dispatch became two turns, the
  second with nothing to do.

A member's session is a child thread: it does not crowd the rail, it opens from the team
thread or from the panel, and it keeps its transcript after the run.

## What a member is told

A dispatch is a message, and a message can be read on its own — which is why a job
alone is not enough. Every member turn also carries the conversation the team was
started in:

```
Context from the conversation this team was started in — how the ask was framed, not a second instruction.

Conversation: Atlas : News Page

Original ask at the start of this team thread:
@orca:entity I want you to create a design mockup for news page

Where it pointed — resolved by the app, not by you:
- @orca:entity → /Users/avery/Projects/atlas — entity
```

The person's own sentence travels, and so do the references the app resolved for it:
a repository, a folder, a file, an issue. A delegated entity's **answer** does not — that
belongs to a different turn and would read as a second task. The block is framed as the
*ask*, not as a second instruction: the task on the board still decides what the member
does, and the job the lead wrote still comes first, so the two cannot be mistaken for
each other.

The planning turn's rules say the same thing the other way round: a resolved mention is
part of the brief, so a job that touches the repository names it, and no job replaces it
with a reading of the sentence on its own. They also say a page the ask names may already
exist — the first task finds out, and every task after it draws *that page*, not an invented
layout under the same name. Paid for once: a person mentioned a repository and asked for a
mockup of its news page, the plan specified a generic newspaper front page, and every member
built a page nobody asked for.

A teammate's turn is **composed** by the app, not typed by a person, so it is never read for
`/skills` or `@mentions`. The block above quotes the person's ask, and a quote is not syntax:
paid for once as well, the app's own resolution header inside that block (`… the @tokens are
references to them`) was parsed as a mention on the way to the member, and every dispatch in
that team died in 23 ms with `@tokens is not an entity in this workspace` before its harness
started. `chat.send` takes `composed: true` from this path and skips both rewrites.

## When a member fails

A turn that failed is not a turn that reported. The harness says so in a `sys` row, and a
member marked idle with "(no report)" would send the lead straight back into the same broken
harness.

So the failure is detected (`failed` when it still owes a task, `idle` when it died after
finishing — a column saying `failed` next to finished work is a lie), and it arrives in the
lead's inbox as a decision:

```
coder did not finish: Harness error: 429 rate limit exceeded.
Its task `t1` is still `doing`.
Re-dispatch it once with that error quoted, take the task, or mark it `failed`.
```

The rules put a budget on it: **one retry**, with the error quoted so the retry is not the
same turn again. A second failure in a row says so — *take the task or give it to another
member, and mark this one `failed`; do not dispatch it again*. A broken harness does not get
better because it was asked a third time.

## The verdict

The lead finishes with `team_verdict`, and there are exactly two kinds of proof. Which one
applies is decided by the plan, not by the leader:

| proof | when | who decides | the word on screen |
| --- | --- | --- | --- |
| `command` | the plan has a `check` command | Entity runs it; the exit code is the verdict | **verified** (exit 0) |
| `judgement` | the plan has none | the lead, against **Done when…** | **passed**, and `judged by <lead> · no command` |

The second kind never says *verified*. A judgement is a judgement; a test that exited 0 is
not. Both are refusals before they are records:

- A command verdict needs `{cmd, exit, ran: true}` — the record of the run that happened.
- A passing verdict pastes what it printed as `evidence`.
- A failing verdict lists at least one `{where, why, fix}`. "It failed" is not a report.
- A judgement with no evidence is refused: *say what you looked at, or it is an opinion.*

The verdict card shows the command and its exit code, or the done-when sentence and the
evidence, plus the fails each with their fix and one `next` step.

## The surfaces

| where | what it says |
| --- | --- |
| the rail row | **one face** — the leader — plus a `👥N` chip and the run word. A row is a thread; the team is the chip |
| the team bar | `chief-of-staff · leader` `👥 coder judge`, then the state word: `planning`, `plan · not approved`, `2 working · 3/5 tasks · no verdict`, `verdict · passed` |
| the run section | the gate card (planning, plan waiting, or nothing yet), then one card per task, then the verdict |
| the team column | **Show team** opens it; closed by default and remembered (`entity.team.column`). Sections: Lead, Members, Tasks, Messages, Verdict |
| the panel's members | a pill per member with its face, its mood (`idle`, `working`, `failed`, `closed`, and `done` for a lead that has a verdict) and three verbs: open session, message, stop |

## Files and verbs

Everything lives beside the thread, not in it — a transcript can be shared, and a team's
bookkeeping should not travel with it:

```
<workspace>/teams/<threadId>/
  team.json        the roster, the rounds, the check
  plan.json        what was approved: intent, steps, done-when, check, approvedAt
  tasks.json       the board: one task per step, its state, owner, after, report
  state.json       per member: state, session thread id, cost, turns, last error
  verdict.json     pass, proof, check or evidence, fails, next
  inboxes/<name>.jsonl
  .token           the team MCP server's own secret
```

The leader and the members reach all of it through the team MCP server, which is mounted on
a team thread only:

| tool | who | what it does |
| --- | --- | --- |
| `team_plan` | leader, planning turn | writes the plan. Dispatches nobody |
| `send_message` | anyone | `to` a member, `lead`, or `team`; optional `task`. Delivers, returns |
| `read_inbox` | anyone | unread messages; reading marks them read. `wait` up to 120 s |
| `wait_for_messages` | usually the lead | block until something arrives, or two minutes pass |
| `task_list` | anyone | the board as it is now |
| `task_update` | anyone | move a task; `report` required to finish; `who` reassigns |
| `team_verdict` | leader only | finish the run: the command's exit code, or the judgement against done-when |
| `shutdown` | leader | close a member's session for this run. The transcript stays |

## Use cases

Each is a purpose sentence, a roster, and a proof — a *thread*, not a template. The same
contract runs through all of them: **write the purpose, Start thread, read the plan, approve
it, read the cards, read the verdict.**

| # | team | the job | proof |
| --- | --- | --- | --- |
| 01 | **Two-model review** | one member reads the diff, a second on another model argues with it, the lead settles | `npm run test:gate` |
| 02 | **Release gate** | check the changelog, the version and the tests; a fixer in the loop | `npm run build` |
| 03 | **Migration sweep** | one member per module, the lead merges and re-runs | `npm run test` |
| 04 | **Design critique** | two designers, one evaluator, a written verdict on the screens | judgement |
| 05 | **Research brief** | three readers, one writer, every claim tied to a file | judgement |
| 06 | **Bug triage** | four hypotheses in parallel, one reproduction that decides | a reproduction command |
| 07 | **The two-poem round** | one poem per member, a lead that judges the form | judgement |

### 1 · Two-model review — *the command decides, the argument is what gets it there*

*For* a pull request you would otherwise read alone. The purpose names the branch and the
standard, and the roster puts the second reader on a different harness **and** a different
model where the machine has one — a reviewer that thinks like the author approves of it. On a
one-model machine the second reader still runs: the note in the roster says what kind of
second reading it is, and the verdict stamp repeats it.

The lead gives `t1` to one reader, `t2` to the other in the same round, and both write their
objections to the board. Round two is one fixer. **Proof: `npm run test:gate`** — Entity runs
it and the exit code is the verdict, whatever the lead thinks of the diff.

Check it worked: the plan dialog shows two tasks in round 1 and one in round 2; both task
cards carry a report with a file and a line in it; the verdict card shows the command, its
exit code and the tail of its output.

### 2 · Release gate — *one command that must pass, three things a machine cannot read*

*For* the release that is "done" except for the parts nobody checked. The purpose lists what
must be true — changelog written, version bumped, tests green — and the roster is one member
per check plus a fixer who takes whatever comes back red. Four people, four tasks.

**Proof: `npm run build`** decides the machine-readable half on its own. The changelog and the
version bump land as reports on the board, under the same verdict, and the lead's evidence
names them rather than assuming them.

Check it worked: `4/4 tasks`, and either a `failed` verdict listing `{where, why, fix}` for
what the build broke on, or a passing one whose evidence quotes the build's last lines and
the two reports it read.

### 3 · Migration sweep — *parallel where the work is independent, one voice where it is not*

*For* the change that touches fourteen files and has one obvious shape. Three members take an
area each — the app, the electron layer, the tests — in round 1; the lead merges the pieces in
round 2 and re-runs the suite.

The board is the reason this works — `after` keeps the merge behind all three, so the lead is
not guessing at ordering from a mailbox. **Proof: `npm run test:gate`.**

Check it worked: the merge task's `after` cell lists all three, and the `M/M tasks` counter
only reaches the last one after the merge.

### 4 · Design critique — *a judged verdict, and the sentence it is judged against*

*For* the screens that are "fine" and nobody loves. The purpose is the standard, not the
task: *every screen has one obvious primary action, and no page uses more than two type
sizes above body*. Two designers critique independently, the evaluator writes what it saw.

There is no command for taste, so **the proof is the judgement**, and the done-when sentence
is the whole verdict. That is why the dialog asks for it in a person's words: a criterion you
would not say out loud is one a model will grade itself against.

Check it worked: the verdict card shows `done when` with your sentence, the evidence quoting
the screens it looked at, and the stamp reads **passed** with `judged by <lead> · no command`.

### 5 · Research brief — *three readers, one writer, every claim tied to a file*

*For* the question that needs six documents read before it can be answered. Three readers
take one part each in round 1, and the writer assembles in round 2 — with `after` pointing at
all three, so it cannot start from two thirds of the evidence.

**Proof: judgement**, against a done-when that names the shape of the answer: *every claim
names the file it came from, and the section for each part is present*.

Check it worked: the writer's task card has the three readers' reports quoted in its own, and
the verdict's evidence names the files rather than the topic.

### 6 · Bug triage — *four hypotheses at once, one that has to reproduce it*

*For* the intermittent failure that eats an afternoon. Four members take one hypothesis each
and say what would prove it; the lead picks the one that reproduced.

**Proof: a reproduction command** — the test that fails before the fix and passes after. The
verdict is not "probably"; it is the exit code of the command in the plan.

Check it worked: a wrong hypothesis still produces a verdict worth reading — the command, its
`exit 1` and the failing assertion in the output. That is a *useful* red: the next run starts
from a reproduction instead of from a theory.

### 7 · The two-poem round — *a team whose whole verdict is a judgement*

*For* the request with no repository behind it: *one limerick per member, about the same
thing, each addressed to the person who wrote it*. The lead plans it, dispatches to each
member, and judges the form — syllables, rhyme, whether the thing asked for is actually in
the text.

This is the case that keeps the judgement path honest: with no command to hide behind, the
done-when sentence has to be checkable by reading, and the lead has to quote what it read.

Check it worked: one task card per member with the poem in its report, and a verdict whose
evidence quotes the lines it counted.

## Ceilings

- **Four members, three rounds, two dispatches per round.** The plan dialog refuses more, and
  the refusal does the arithmetic: *"6 steps over 3 rounds, and a turn is 90 min — at most
  two dispatches per round."*
- **A turn is 90 minutes.** A member's own turn is stopped at 45. `wait_for_messages` returns
  in two, so a lead cannot hang on a teammate that never writes.
- **This machine only.** Sessions are local threads; a remote host has no team runtime.
- **One team per thread**, decided at creation. The roster does not change mid-run.
- **No publish.** No commit, push, merge or deploy is part of a run, and the rules say so in
  the last line of the lead's brief.
- **A retry is one message, not a scheduler.** After the second failure the work changes
  hands; nothing re-runs a team by itself.

For the multi-turn half of the story, [Conversations](conversations.md) is the transcript,
the timeline and the delegation session; [Goals](goals.md) and [Tasks](tasks.md) are what a
team can be given, and [`DESIGN.md`](../DESIGN.md) is the interface contract the plan dialog
and the panel are held to.
