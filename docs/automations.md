[**A dispatch turns the server's revise loop on.** Job, cluster and revise are three
different halves of orca-board: `POST /api/spawn` starts the work, but
`orca:changes-requested` becomes another round only while the board's **revise loop** is
enabled — and that switch ships **off**. So every dispatch to the server executor reads
`GET /api/state` first and calls `POST /api/loop/resume` only when the loop is off, on
whichever host was picked (any ssh host from `~/.ssh/config`); the result is recorded
on the run's executor line (`loop: { enabled, resumed, detail }`) and never fails the
dispatch. Without it a reviewed pull request sat in `orca:changes-requested` for hours.

← README](../README.md)

# Automations

An automation is **a saved turn with a reason to start it**. One entity, one prompt,
and a trigger — a time on a clock, or a webhook the workspace receives. When it fires,
the run it starts lands in the entity's own history, exactly where `Run now` would have
put it: the same `<workspace>/runs/<runId>.jsonl` a conversation writes.

It produces nothing new and it stores no output of its own. The record holds the
*reason*, the run file holds what happened, and the shelf holds any page the prompt
asked for. That is the whole feature, and everything below is a consequence of it.

```mermaid
flowchart LR
  S["the saved turn<br/>entity · prompt · output"] --> T{"the reason<br/>to start it"}
  T -->|"a clock"| N["next firing<br/>(derived, never stored)"]
  N --> C["the scheduler<br/>(main process, every 30 s)"]
  T -->|"a webhook"| W["URL with a token<br/>+ delivery log"]
  C --> R["runner.start — the one turn path"]
  W --> R
  M["Run now"] --> R
  R --> H["&lt;ws&gt;/runs/&lt;runId&gt;.jsonl"]
  R --> L["last run cell<br/>ok · 41 s"]
```

## What it is not

| not this | because |
| --- | --- |
| a cron editor | there is no field that accepts `*`. The trigger is a time and a set of days — the preview sentence's own input, so what you read is what was saved |
| a second chat | a run is the entity's own turn; open it and you are reading the transcript that produced it |
| a scheduler you configure elsewhere | one record, one trigger, one page. Nothing is disabled by pausing, so resuming restores the cadence instead of recomputing it |
| a status you can fake | `blocked` is **derived** from the fleet's probes, never stored: a stored flag goes stale the moment a machine answers |

## The dialog, and the three refusals

The create dialog writes one record and nothing else. `Create` stays disabled until the
record could actually fire, and the sentence under the dials is generated from them on
every keystroke — `Runs every weekday at 07:00.` — so a schedule that reads wrong is
visible before it exists.

Three refusals are load-bearing, and each one says the second sentence a person needs:

1. **No cron string.** `normaliseTrigger` answers `null` for a time it cannot read, a
   weekly schedule with no day ticked, more than 24 times a day, a `once` schedule with
   more than one time, and an interval outside 15–1440 minutes. `null` is a form with a
   gap, not a record with a guess in it.
2. **A malformed file is a read error, never a crash** — and never an empty list.
   Answering `[]` would let the next `Create` replace every automation with the one just
   written, so the read names the file and the line `JSON.parse` stopped on. The same rule
   holds one level down: a **row** this build cannot read (a hand-edited `25:00`, a field a
   newer build wrote) is kept on disk exactly as written through every write, and the read
   names it in `unreadable` (`row`, `id`, `name`, `why`) — the list draws a ribbon over it
   instead of the row vanishing.
3. **A run whose machine is not answering is `blocked`, not `active`.** The list ranks
   `blocked` first, `Run now` becomes `Bind a machine`, and nothing in the file changed.

## The record

`<workspace>/automations.json` holds every record, `{ schema: 1, automations: [...] }`.
One record is drawn in four places — the list, the month, the record page and the rail's
count — and every write answers with the whole list, so the four cannot disagree.

| key | what it is |
| --- | --- |
| `id`, `createdAt`, `createdBy` | `aut_…`, and who saved it |
| `name` | unique in the workspace, case-insensitively, at most 96 characters — the rotate confirmation asks a person to type it |
| `entity` | the entity whose harness runs the turn; its skills and its model are the ones in play |
| `prompt` | the turn, up to 20 000 characters, `/` skills and `@` mentions included |
| `output` | `run_only`, `artifact`, `items`, `post` or `dashboard`. `artifact` adds the artifact rule to the turn's instructions; `items` (*Write a report with work items*) adds the artifact rule **and** the items rule; `post` (*Send a message*) adds the artifact rule **and** the post rule for Threads, Discord or Telegram; `dashboard` (*Dashboard*) adds the dashboard rule — one `.dashboard` JSON file per run — and never rewrites the member's prompt, which carries the targets. An old `kpi` record reads as `dashboard` and its old `kpis` field is ignored |
| `scope` | `personal` (the default, and every record written before the field) or `shared` — *Who it is for*. See [Shared automations](#shared-automations) |
| `owner` | `{ name, email }` — the account the main process saw create the record (or share it), never a name the window sent. A shared record's edit and token rights compare against it; `createdBy` stays the display name |
| `post` | `null` unless the Output is (or was) *Send a message*, then `{ account, mode }` for Threads or `{ connector, destination, mode }` for Discord/Telegram: the destination and `review` (the default) or `auto` — see [Post to Threads](#post-to-threads). A file without it loads unchanged; `output: 'post'` with no destination is refused |
| `dispatch` | `null` until Properties → Dispatch is saved, then `{ kind, confirmedBy, confirmedAt, tracker: { project }, executor: { type, entity, server, repo }, pick, existing, auto: { enabled, cap, through } }` — see [Dispatch](#dispatch). `existing` is `reuse` (default), `ask` or `create`. A file without it loads unchanged (as `reuse`), and one written before `parentProject` was dropped still loads: that key is read and ignored |
| `icon` | an emoji; the five legacy `NavIcon` keys are still read |
| `trigger` | the reason — see below |
| `status` | `active` · `paused` · `archived`. Pausing does not touch the trigger |
| `machine` | `''` is this machine, an alias is the user's own ssh host |
| `model` | `''` means the entity's own model; this only ever overrides one |
| `lastRun` | `{ at, ok, ms, runId, exit, canceled, stoppedBy, caughtUpFrom }` — stamped when a run starts, settled by its exit line |
| `lastFiring` | `{ occurrence, at, outcome, reason, runId }` — the scheduler's receipt: the scheduled instant it last acted on and what it did (`started` · `skipped` · `failed`). `null` until the clock first acts; a file without it loads unchanged |
| `answeredUntil` | an ISO stamp, `''` by default — written only when a person deletes the run `lastRun` named. `lastRun` moves back to the run before it, and this keeps the firing the deleted run answered *answered*, so the clock does not owe it again |
| `deliveries` | the last five webhook requests, seven days at most |

A run's own file names the automation that started it (`automation` on the state
line, `''` for a turn a person started), and the record page finds its `Runs` by
that id — never by comparing prompts. The prompt is the one field a person edits
most, so it cannot also be identity: matching on it emptied the panel the moment a
prompt was fixed, while every run file was still in `<ws>/runs/`. A run written
before the field existed keeps the prompt it was written with, and the record's own
`lastRun.runId` brings back the newest row; older runs of an already-edited prompt
were never written down anywhere, so they stay on disk rather than being guessed
into a record by entity name.

`lastRun` is written twice for one run on purpose. The first write happens when the turn
starts, because the row has to answer “when” before the answer exists; the second happens
when the run's `exit` line lands, and carries what actually happened — the duration, the
exit code, and whether the app itself stopped it (`canceled` + `stoppedBy`: `quit`,
`reload`, `shutdown`, `stop`, or `signal` for a kill from outside). A run killed mid-turn
is not a failure: it reads `stopped` in the cell and in the run panel, never
`failed · exit 143`. A stamp that outlived a window reload is settled from the run log on
the next read, so the row cannot disagree with the panel under it.

### The trigger

| shape | written by | fires when |
| --- | --- | --- |
| `{ kind: 'schedule', time: { kind: 'at', times: ['HH:MM', …] }, days: { kind: 'every' } }` | the dialog | every day at each time, sorted ascending, at most 24 a day |
| `… days: { kind: 'weekly', daysOfWeek: [1…0] }` | the dialog | on those weekdays, Monday-first, Sunday is `0` |
| `… days: { kind: 'once', date: 'YYYY-MM-DD' }` | the dialog (Repeat → *Once, on a date*) | once, on that date at one clock time, in `tz` — then never again |
| `{ kind: 'schedule', time: { kind: 'every', minutes: 15…1440 }, days: { kind: 'every' } }` | the dialog (Repeat → *Interval*) | every N minutes (15 min–24 h), anchored on the last run so pausing does not slide the cadence |
| `{ kind: 'webhook', url, events: [...], tokenRef }` | the dialog | an event arrives: `pull_request.opened`, `pull_request.synchronize`, `pull_request.closed`, `issue.created`, `push` |

The canonical shapes are `time.times` and `time.minutes`; the old single
`time: { kind: 'at', time: 'HH:MM' }` and `time: { kind: 'every', hours: 1…24 }`
are still accepted on read, normalise to the canonical shape, and upgrade on the
next save. A `once` trigger takes exactly one time; an interval ignores weekdays
and always runs every day. Multiple times a day are ordinary occurrences: the
clock still runs at most one catch-up — the most recent missed one — and never
replays every earlier slot.

`nextRuns` and `runsBetween` derive the next firings (and the month grid) from one
trigger on every read. Nothing about a *future* firing is stored: a saved next-run goes
stale the moment the clock moves, and then the list lies about the one thing it is for.

**The zone is the clock's.** A schedule carries `tz` (the IANA zone it was made in), and
`07:00` means 07:00 *in that zone* on every machine that reads the record — the
scheduler, the record page and the month grid compute the same instant whether the
process runs in Jakarta or in UTC. The record page prints the time in that zone beside
its name; the month grid places a chip on the viewer's own day. Editing a record keeps
its zone. A record with no `tz` (or one the runtime does not know) reads in the
runtime's own zone, which is what it always meant. A clock inside a spring-forward gap
fires an hour later on the wall, the way calendars do.

The arithmetic lives in one file, `electron/automation-firing.mjs`, which the scheduler
imports and `src/lib/schedule.js` re-exports, so the page and the clock cannot disagree.

### Run once

A one-off job — *post the launch thread on 15 Dec 09:00* — is a **day mode**, not a new
trigger kind: `days: { kind: 'once', date }` beside `every` and `weekly`, on the same
clock and the same `tz`. So `nextRuns`, the sentence, the month and the scheduler keep
one code path. The dialog's schedule box gets a **Repeat** choice (*Every week* · *Interval* ·
*Once, on a date*); picking once swaps the weekday chips for a native date field (`min` is the
zone's today, so past days are greyed out), and the sentence reads
`Runs once, on Tue 15 Dec at 09:00.` with `Fires Tue 15 Dec 09:00, then it is done` under
it.

| rule | where |
| --- | --- |
| a date + time already behind now is **refused at Save**, with the sentence `… has already passed — pick a date and time ahead of now.` | the dialog (`pastOnce`) and the store (`refusePast`), so a second door cannot write it either. Only a save that *changes* the date or time is checked: a done record keeps its past date through a rename |
| `nextRuns` answers the one occurrence while it is ahead (whatever `count` asks for), `[]` after | `automation-firing.mjs` |
| it fires through the scheduler on time, or once as a catch-up inside its window — and never again | `owedFiring`, unchanged: the fired occurrence is answered |
| after it ran, the record is **done**: the status tag says `Done`, the trigger cell `Once Tue 15 Dec 09:00 · done`, the last-run cell `ran once · ok · 41 s`. The month keeps the dot on that day | `onceState` → `done`, derived, never stored |
| a once-trigger that passed without running — shut beyond the window, catch-up off, paused through it, or skipped by the clock — is **missed**, `missed · Tue 15 Dec 09:00`, never done | `onceState` → `missed` |
| `Run now` still works on a done record; **Edit → a new date** re-arms it | a new occurrence is ahead of every answered mark |

`done` is derived, not a stored status: a stored one would outlive the edit that re-arms
the record. The list counts it apart — its own filter (`Done`), its own number in the
meter's foot (`2 paused · 1 done`) — and never as paused or blocked: nobody stopped it,
and nothing is wrong with it. It is not counted as a row that can fire.

## The clock

The scheduler (`electron/automation-scheduler.cjs`) runs in the process that owns the
runner — the desktop app, `npm run dev`'s server process and the shared server all build
the call table, so all three tick. One clock per process: it starts once with the call
table, a reloaded table retires the previous one, and its timers are `unref()`'d.
`ENTITY_SCHEDULER=off` turns it off.

Every 30 s (and once right after start) it reads every workspace's `automations.json`
and asks `owedFiring` — the same function the page's `missed` chip reads — whether an
**active schedule** owes a firing. When it does, it starts the run through
`runner.start`, the call `Run now` reaches over `run.start`, with the same note
(`noteFor`: the artifact rule for `output: 'artifact'`), and writes `lastFiring` and the
`lastRun` start stamp in one write. The run's own exit line settles `lastRun` as it does
for `Run now`. The window hears `automations-changed` on the event stream and re-reads.

| case | what happens |
| --- | --- |
| the tick lands within 2 min of the occurrence | **on time**: it runs, whatever the catch-up setting says |
| the app was shut at 07:00 and opened at 09:30 | **missed**: it runs **once**, on the first tick, if the record catches up and 07:00 is inside its window. The row says `caught up 07:00` |
| the machine slept over 07:00 | the same: the first tick after wake is the catch-up |
| the app was quit for three days | **one** run for the most recent occurrence, never one per missed day — and only inside the window (24 h by default), else the row says `missed · too old` |
| the record does not catch up | a missed occurrence stays missed (`missed · skipped`) and the next one runs on the clock |
| the previous run of this automation is still going | the occurrence is **skipped**, recorded `lastFiring: skipped · running`, and not run later — two turns writing one artifact is the bug, and an hourly job that outlives its hour must not queue |
| the entity is busy with another turn, or a bound machine does not answer its probe | a **wait**, not a refusal: nothing is written and the next tick inside the window runs it |
| the runner refuses the start (no such entity, a disabled harness) | recorded `lastFiring: failed` with the runner's own words, and not retried every tick |

**Workspace definitions never fire; local runners do.** The clock skips every `scope: 'shared'` record everywhere (`host` included): a workspace automation is a live definition, not a job. A member enables it on their machine and gets a linked local runner row (`sourceId`) that fires locally with that machine's scheduler, credentials and run history. See [Shared automations](#shared-automations).

A fired occurrence is never fired again: the record's `lastRun.at` and
`lastFiring.occurrence` mark everything before them as answered, so a second tick, a
restart or a second process reading the same file starts nothing. The window fires
nothing on its own — it used to sweep missed firings when the list loaded, and two
owners of one firing is a double run waiting for a race. `automations.schedulerStatus`
says whether a clock is running in the process the page talks to and when it last
looked; the record page's Next firings head prints it, and its Properties panel shows
the `Last firing` when the clock skipped or could not start one.

### The token

The webhook URL is `https://<whk_…>@hooks.example.test/automations/<id>`. The secret
never sits in `automations.json` and never rides on a read: it lives in
`automations.tokens.json` with mode `0600`, and `tokenRef` names the entry. `Copy` asks
for the full URL at click time — `automations.token` is the only verb that hands out a
secret. `Rotate token…` mints a new one behind a confirmation, and every sender still holding
the old URL starts getting 401.

`hooks.example.test` can never be registered, so a URL printed in a screenshot cannot
be a real endpoint.

## The surfaces

| surface | what it answers |
| --- | --- |
| **Automations** (`/<ws>/automations`) | every record: icon, name, entity, trigger, status, last run. Sorted `blocked → paused → active → archived`, then by the soonest firing. Filter by status, and the starting points while the list is empty |
| **Month** (`/<ws>/automations/calendar`) | the same records as chips on a month grid — a projection of the trigger, never a second store |
| **The record page** | the hero (the entity page's band: face, name, schedule, chips, and the `LV`/XP block counted in this automation's runs), the prompt (editor + source, saved through `automations.update`, with `Enhance`), Triggers, Runs, Deliveries and Next firings. `Run now` in the header, and a running row in Runs carrying its own `Stop` |
| **Enhance** (the prompt's own verb) | `PromptEnhanceDialog` in its two-step mode: who rewrites it + how it should read (the app composer, so `/` and `@` describe the change), then the **difference** site by site, side by side in the app's own diff table. `Apply` writes the field, `Save prompt` commits it — nothing here starts a turn |
| **The create dialog** | the five fields, the live preview sentence, the entity and model selectors, `Load from a sample` |
| **The row menu** | `Run now` · `Pause`/`Resume` · `Archive`/`Restore` · `Delete…`, plus `Bind a machine` on a blocked row |
| **The run dialog** | one run's timeline in the chat timeline's `.td` frame: parser steps (thinking, tool calls with input/output, responses, errors), usage, catch-up provenance, full output, Copy timeline, and what it wrote to the shelf |
| **Delete a run** | the record page's Runs panel: a quiet `Delete` on every settled row this record started (where `Stop` sits on a running row), and **Clear failed runs · N** in the panel head while a failed or stopped run exists. The confirm names the run by its start, lists what goes (the log) and what stays (what it wrote, what it sent elsewhere, the automation), and offers an unticked **Also delete what it wrote** with every file listed |

A row is a link, not a button: it contains a menu button, and a button may not contain a
button. The delete dialog names what goes (the record and its webhook token) and what
stays (the runs it already started).

## Files and verbs

| path | what it holds |
| --- | --- |
| `<ws>/automations.json` | the records |
| `<ws>/automations.tokens.json` | `{ schema: 1, tokens: { [id]: "whk_…" } }`, mode `0600` |
| `<ws>/runs/<runId>.jsonl` | the runs — the entity's own history, not this feature's file. The state line carries `automation`, the id of the record that started it |
| `<ws>/dispatches.json` | the dispatch receipts, one entry per run — see [Dispatch](#dispatch) |
| `<ws>/outbox.json` | the Threads drafts, one entry per run — see [Post to Threads](#post-to-threads) |
| `<ws>/automations/<id>.json` | one **workspace** automation definition, `{ schema: 1, automation }` — synced; assignment metadata, never runtime state |
| `<ws>/automations.json` | personal automations **and** linked local runners (`sourceId` points at a workspace definition) — local only |
| `<ws>/automations/<id>/firing.json` | old server runtime from ENTITY-108 — ignored on read and not synced by this build |
| `<ws>/automations/<id>/runs/<runId>.json` | old shared run summaries from ENTITY-108 — ignored on read and not synced by this build |

| verb | what it answers |
| --- | --- |
| `automations.read` | the whole list, `blocked` already derived from the probes, and `unreadable`: the rows on disk it could not draw |
| `automations.create` | the whole list, after the record and (for a webhook) its token |
| `automations.update` | the whole list — name, entity, prompt, model, output, machine, trigger. A switch to a webhook writes its token if none is on file; an existing one is never replaced. A local runner's workspace-owned fields are refused (edit the workspace definition instead) |
| `automations.status` | the whole list — `active`, `paused`, `archived` (on a local runner this pauses/resumes that runner locally) |
| `automations.enableLocal` | the whole list — creates (or returns) the linked local runner for a workspace definition on this machine |
| `automations.assign` | the whole list — sets which workspace members a workspace automation is assigned to (owner/admin edit right) |
| `automations.delete` | the whole list, minus the record and its token |
| `automations.rotate` | the whole list, with a new token in the token file |
| `automations.token` | the full URL, at click time |
| `automations.ran` | the whole list, with `lastRun` stamped (once at the start, again with the run's own exit) |
| `automations.schedulerStatus` | `{ running, startedAt, lastTickAt, intervalMs, lastError }` — the clock in this process |
| `automations.deleteRun` | `{ workspace, automation, runId, deleteArtifacts?, artifacts? }` → the whole list, plus `removed: { runIds, artifacts }`. Refuses a run whose log does not carry `automation: <id>` (a chat's run, another record's, a log older than the field), a run still going (`running` — Stop first), and a run id that is not a filename. Removes `<ws>/runs/<runId>.jsonl`; with `deleteArtifacts` it also removes the shelf files `artifactsInRun` derives for that run — the list the dialog showed — and refuses the whole delete if `artifacts` names a file the run did not write or a path that leaves the shelf. `lastRun` follows the newest run that is left |
| `automations.items` | `{ workspace, automation, runIds }` → `{ runs: { [runId]: { state, items, repo, line, why, artifact, dispatch } } }` — what each run's report carries (`items` · `empty` · `unreadable` · `none`), and the dispatch entry it already has |
| `automations.detect` | `{ workspace, automation }` → `{ suggest, repo, signals }` — the five Code-or-General signals, read now |
| `automations.dispatchPreview` | `{ workspace, automation, runId, itemIds? }` → `{ rule, repo, items: [{ id, state, action, key, matchWhy, error, candidates }], error }` — read-only per-item match preview (`existing` · `new` · `needs-choice` · `error`) from a project-scoped YouTrack search |
| `automations.dispatch` | `{ workspace, automation, runId, itemIds, through?, choices? }` → the run's entry (the receipt). `choices` maps an item id to `{ action: 'reuse', key }` or `{ action: 'create' }` for a person's ambiguity/override decision. Refuses before writing when the settings have a gap, the run is not this record's or its block is unreadable; idempotent per run + item; reuses open existing issues before creating |
| `automations.dispatches` | `{ workspace, automation, refresh? }` → `{ dispatches, error, readAt }` — the panel; `refresh` reads each issue's State back, and the server's job for the server executor |
| `automations.dispatchReadiness` | `{ workspace, automation, server?, repo? }` → `{ rows: [{ id, ok, label, detail }] }` — can the server executor be reached: the ssh host, the server board, GitHub as the signed-in login, and no other review loop on this machine |
| `automations.reviewLoop` | `{ workspace, automation }` → `{ enabled, maxParallel, blocked, reviewer, repo, rows, rounds, error, readAt }` — the Review loop panel: one row per PR this loop has a line for (or whose `orca-meta` names a parent it filed), and each review run's outcome. Its own line is enough: a PR the server's spawner opened from an issue carries no `orca-meta`, and filtering on that made a running round invisible |
| `automations.reviewLoopSet` | `{ workspace, automation, enabled?, maxParallel? }` — the workspace's switch (edit right) |
| `automations.reviewAct` | `{ workspace, automation, repo, number, action }` — `review` · `rereview` · `unlock` · `pause` · `resume` on one PR (edit right) |
| `automations.reviewOpen` | `{ workspace, automation, repo, number, key, action? }` — opens the PR's review worktree in VS Code (`folder`: the file manager); only a worktree the loop made or marked (edit right) |
| `automations.orcaRepos` | `{}` → `{ running, detail, repos: [{ id, name, path, slug }] }` — the Local repository picker: Orca's repositories and the GitHub `owner/name` of each origin |
| `automations.postAccounts` | `{ workspace }` → `{ accounts: [{ account, canPost, why }] }` — the connected Threads accounts, and why one cannot post |
| `automations.outbox` | `{ workspace, automation, runIds }` → `{ drafts, runs: { [runId]: { state, posts, part, count, line, why, draft } }, cap }` — the Outbox panel and the run rows (`draft` · `over` · `unreadable` · `none`). A read never publishes |
| `automations.editDraft` | `{ workspace, automation, runId, texts }` → the entry. Every part through `check()` again; refused once any part reached Threads |
| `automations.publishDraft` | `{ workspace, automation, runId, confirm? }` → the entry — **Publish** and **Retry**. Refused with code `confirm` for a stale draft or a repeat until `confirm: true`; resumes a kept container instead of creating one |
| `automations.discardDraft` | `{ workspace, automation, runId }` → the entry. Refused for a draft already posted |
| `automations.clearFailedRuns` | `{ workspace, automation }` → the whole list, plus `removed`. Every `failed` or `stopped` run of this record, never a running one and never another record's; what they wrote stays. On a shared record it clears the failed summaries too |
| `artifact.dashboard` | `{ workspace, id }` → the checked `.dashboard` artifact and its sibling `.dashboard` files as history, so the preview can draw tiles, target lines, status and a trend without a model |

Every list a read or a write answers is **decorated** for the account asking: each row
carries `can: { read, run, edit, token }` and `firesOn` (`here` · `server` · `nowhere`),
and the answer carries `sharedServer: { here, connected }` and `actor: { name, role }`. A
verb the account may not use on a shared record is refused before anything is written,
with code `forbidden` (see [Who may do what](#who-may-do-what)).

Every write refuses before it writes: an unknown `id` answers `not_found`, a duplicate
name answers `conflict`, and a record that could not fire answers `invalid`. Each
refusal ends with *Nothing was changed.*

## Dispatch

A run's report can name **work**, and Dispatch turns that work into YouTrack issues
and, when the automation says so, hands them to an executor (ENTITY-105). Three
layers, each with one job, none depending on the next:

| layer | what it is | where it lives |
| --- | --- | --- |
| **items** | what the report names — read deterministically, never by a model; an item may carry an explicit `issueKey`/`issue` | `electron/automation-items.cjs` |
| **tracker** | YouTrack: search open issues first and reuse matches; create a parent only when new issues are created; each new or reused issue may **relate to** the parent | `electron/connectors/youtrack/write.cjs` |
| **executor** | nobody · one run per item on an entity · server agents (the server's orca-board, through Entity's own ssh tunnel) with Entity reviewing | `electron/automation-dispatch.cjs`, `electron/orca-server.cjs` |

```mermaid
flowchart LR
  R["run → HTML report<br/>+ entity-items block"] --> I{"automations.items<br/>(deterministic)"}
  I -->|"≥ 1 item"| D["Dispatch N<br/>(run row)"]
  I -->|"0 items"| E["0 items"]
  I -->|"does not parse"| U["unreadable · l.12"]
  D --> S["YouTrack search: project + repository/path/title<br/>reuse open matches; ask on ambiguity"]
  S --> Y["only fresh items: parent + issues in ACME<br/>reused existing issues linked, never duplicated"]
  Y --> X{"executor"}
  X -->|"none"| N["issues wait for a person"]
  X -->|"entity"| EN["one run per item,<br/>queued per entity"]
  X -->|"orca"| O["ssh tunnel → server board<br/>POST /api/spawn {parent, repo}"]
```

### When Dispatch appears

On the record's page, Dispatch is **its own panel**, not rows inside Properties:
*Properties* is what the turn does — entity, model, machine, Output, trigger — and
*Dispatch* is where the items a report names go afterwards (kind, tracker, executor,
auto). One panel per question, so reading what an automation does does not mean walking
past the tracker it files into; the panel's head says what a click still needs
(`2 to fill`, `ready to dispatch`), read from the same `dispatchGaps` the write refuses on.

1. **Output says it.** The third option, *Write a report with work items*
   (`output: 'items'`), adds `ITEMS_RULE` to the run's instructions through the same
   `noteFor` the clock and `Run now` share — the artifact rule plus one sentence that
   asks for this block inside the HTML:

   ```html
   <script type="application/json" id="entity-items">
   {"schema":1,"repo":"acme/storefront","items":[{"id":"F-1","title":"…","priority":"high","kind":"bug",
     "description":"…","acceptance":"…","location":"src/cart.js:42"}]}
   <!-- an item may instead force an existing issue: "issueKey":"ACME-142" (or "issue") -->
   </script>
   ```

2. **The run writes the work.** The AI decides *what the work is*, never whether a
   button is drawn.
3. **Entity reads the report the run wrote** — the HTML files `artifactsInRun`
   derives for that run, newest first — and answers one of four states:

| the report carries | the run row's Wrote cell |
| --- | --- |
| a valid block with ≥ 1 item | **`Dispatch N`** |
| a valid block with 0 items | `0 items` |
| a block that does not parse or check | `unreadable · l.12` — the line of the report file the parser stopped on (a shape error names the item: `item 3 has no acceptance`, `two items share the id F-2`) |
| no block, no report, a run still going, or Output is not *items* | nothing |

The reader refuses rather than cuts: 100 items, a 256 KB block and per-field limits
(title 240, description 8 000, acceptance 4 000 characters) are ceilings; a priority
off `critical · high · medium · low · info`, a schema other than `1` or a `repo` that
is not `owner/name` is `unreadable` with the reason. An optional `issueKey` (or its
alias `issue`) must be a YouTrack key shape (`ACME-142`); it is validated again at
dispatch time. A raw `</script>` inside a string ends the element, as a browser
would — the rule asks for `</script>`.

### Code or general

A separate fact from whether Dispatch appears: it only decides where the items go.
**Properties → Dispatch** reads five signals in the main process
(`automations.detect`, `electron/automation-detect.cjs`) and prints **the ones that
answered** as facts — a signal that found nothing is not printed, because a list of
dashes reads as a list of failures:

| # | signal | how |
| --- | --- | --- |
| 1 | the last report's block names a `repo` | `entity-items.repo` |
| 2 | the prompt mentions `@orca:<project>` | `orca repo list` (only while the Orca connector is on) → path → `git remote get-url origin` |
| 3 | the prompt names an absolute path in a git work tree | `git -C <path> rev-parse --is-inside-work-tree` → origin |
| 4 | the entity's `dir` is a git work tree | the same check |
| 5 | the items carry `path:line` locations | a count, never decisive |

Any of 1–4 resolving to a GitHub origin **suggests Code** with the repository
prefilled; otherwise General, and orca-board is not offered. Every git call has a 5 s
timeout; a missing `git` or `orca` is a signal that says so. The suggestion is never
applied: the person flips `Code | General` and the stored `dispatch.kind` is what
dispatch uses. A suggestion that differs from the stored answer is said, not applied.

### Existing issues — reuse, never duplicate (ENTITY-140)

Before creating anything, Dispatch searches the configured tracker project for an
issue that already tracks the same work. The search is **read-only** and scoped to
that project (no cross-project search); it never writes a comment, state, assignee or
any other field.

| lookup | rule |
| --- | --- |
| project | `project: <tracker.project>` always — an issue in another project is never a candidate |
| open vs resolved | normal lookup asks `#Unresolved`; a resolved issue is never reused automatically. The manual picker can still show a resolved candidate so a person may explicitly choose it |
| code identity | repository (`entity-items.repo`, else the record/prompt/configured repository detected by the five signals) + normalized path (`/` separators, no leading `./`, line number ignored) + normalized title (case and whitespace collapsed) |
| general identity | normalized title + kind when the existing issue carries a `Kind:` marker |
| explicit key | an item's `issueKey`/`issue` (or a person's choice) is read back and must be readable and belong to the target project; it forces reuse even if resolved, and an invalid key is an error — never a blind create |
| ambiguity | two or more open issues matching equally well are never guessed: manual Dispatch marks the item **Needs a match choice** (pick a candidate or **Create new**); auto dispatch records `needs-match` and does not file that item or retry it forever |
| search failure | the tracker's own sentence is recorded on that item (`match: 'error'`); nothing is written for it and there is no fallback create |

The existing-issue rule lives in Properties → Dispatch:

- **Reuse open matches** (default) — one open match is reused; several ask for a choice;
- **Ask before reusing** — any open match becomes Needs a match choice in the dialog;
- **Always create new** — skips the search for automatic matching (an explicit item
  `issueKey` still forces reuse; a person can still pick an existing issue in the
  dialog).

A reused issue is recorded with `key`, `existingKey`, `match: 'existing'` and
`matchWhy` (for example `repo acme/storefront · src/cart.js · title “Fix cart”`);
nothing is created and its title, description and human-written fields are **never
overwritten**. Its priority is left untouched too — only freshly created issues get
the priority command. When a mixed report has a parent, a reused issue is related to
that parent (`relates to`) if the link is not already present; it is not related twice.
If the reused issue already has an active downstream execution/PR/cluster (local or on
the server board), the link is skipped so the board cannot spawn it a second time —
the line records `linkSkipped` and stays `existing`. If every picked item resolves to
an existing issue, **no parent is created** and no POST is sent at all. If an associated parent can be identified safely from an earlier
dispatch receipt — readable, in the target project, and still unresolved — a mixed
report reuses that parent instead of creating another one; a resolved or unreadable
old parent is not reused.

A **Dispatch dialog** click previews the match state first via
`automations.dispatchPreview`: every item is labelled `Existing · KEY`,
`New · will create`, `Needs a match choice` or `Lookup failed`, with a select to pick
a different candidate or **Create new**. The footer sentence states what will actually
happen: `Reuses 2 existing issues in ACME + creates 1 parent in ACME and 1 new issue.`
or `Reuses 2 existing issues in ACME. Creates no parent and files nothing new.`

### The settings, and the dialog

Set once in Properties → Dispatch and read back by the dialog as facts with
*Change in Properties*: kind, **tracker project** (one picker over the workspace's
YouTrack projects, `automations.trackerProjects` — a key is never typed), the
**existing issues rule**, executor, and the **default pick** — Critical–Medium for
code, High–Medium for general. No board, sprint or project key is a constant in the
code; the project is the record's.

**One project, not two.** The parent issue of a report is filed in the same project
as the items, by the backend, on the first click — and only when at least one new
issue is created. The person picks where the work goes and nothing else, and every
new or reused sub-issue may be related to that parent by key. There is no *parent
project* field and no gap for it — a record written before the change keeps the key
it stored, and dispatch ignores it.

The **Dispatch dialog** ticks the default pick, lists every item (priority · id ·
title · kind · location) with its existing-issue match state and choice, and says in
one sentence what the click writes — `Creates 1 parent in ACME + 9 issues in ACME.`,
`Reuses 2 existing issues in ACME + creates 1 parent in ACME and 1 new issue.` or
`Reuses 2 existing issues in ACME. Creates no parent and files nothing new.` After the
click it is the **receipt**: one line per write (`DEMO-1`, `ACME-14`) or reuse
(`existing ACME-14 · repo acme/storefront · …`), a failed line names its cause, and
**Retry failed lines** writes only those. For an all-existing report the receipt says
`No parent filed` and lists the reused keys.

**A manual click files and stops.** The issues are written, the executor is not
started, and the receipt says so (*The issues are filed. Nothing runs until you say
so.*) with **Start the agents** / **Start the runs** as its primary verb — the same
write with the same ids, so nothing is filed twice and the spawn happens once. Come
back to the same run later: the row still says `Dispatch N` with `N filed`, and the
receipt offers the start again. One click in the dialog, one click to start, and never
a server bill nobody asked for.

*Go through to the executor* is the **auto** half of the same flag: `through` `false`
stops at YouTrack, `true` starts, and it applies only to a dispatch nobody clicked
(`auto.through`). Nothing a person clicks goes through on their behalf.

### What is written

| step | REST call | notes |
| --- | --- | --- |
| the lookup | `GET /api/issues?query=project: <KEY> #Unresolved …` | read-only candidate search; `automations.dispatchPreview` includes resolved candidates for an explicit picker choice, automatic dispatch asks unresolved only |
| the parent | `POST /api/issues` in the chosen project | `<automation name> — <run date>`; only when at least one new issue is created, created once, never in a second project, and skipped entirely for an all-existing report (an associated parent from a local receipt may be reused) |
| each new item | `POST /api/issues` in the tracker project | summary = title; description = description + **Acceptance** + kind + location + repository + where it came from |
| each reused item | no create, no field mutation | `relates to <parent>` may be sent if a parent exists and the link is absent; priority, title, description, state and assignees are left untouched |
| the link | `POST /api/commands` `relates to <parent>` | the shape orca-board reads |
| the priority | `POST /api/commands` `Priority <value>` | new issues only: critical → Critical, high → Major, medium → Normal, low/info → Minor. Best-effort: a tracker whose Priority holds other names keeps the issue, and the line says `priority not set` |

The base URL and the token are the YouTrack connector's own (`<ws>/mcp.json`'s
`youtrack` server: the REST origin of its `url`, its `Authorization` header). No
reply, error or log line carries the token. Nothing here sets `tutorial-video`, a
state, a comment or an assignee, and nothing overwrites a reused issue.

### `<ws>/dispatches.json` — the receipt and the idempotence

`{ schema: 1, dispatches: [...] }`, one entry per run, `id: "<automation>:<runId>"`:
`parent { key, title, error, skipped?, reused?, why? }`, `order`, `items { [itemId]: {
key, existingKey, match, matchWhy, links, linked, linkSkipped, fingerprint, repo,
issueKey, already, priorityTried, error, state, resolved, executor } }`, the orca
`executor` `{ server, repo, job, state, error }` — plus `jobStatus`, `clusters`,
`readAt` and `readError` once Refresh has read the job back — and `auto`. `match` is
`existing` · `created` · `needs-match` · `error` (an old entry without it still
reads). Every write is saved the moment it lands, so a refusal or a crash halfway
leaves a file that says which lines exist:

- a retry **never duplicates** — a line with a key is skipped, a filed issue whose
  link failed retries only the link, an existing link is not related twice, a parent
  is created once, a priority command is sent once, and a lookup error retries its
  lookup;
- a **failed line retries alone**;
- a reused existing key is kept on the line (`existingKey`, `match: 'existing'`,
  `matchWhy`) and an ambiguous item stays `needs-match` until a person picks a
  candidate or Create new;
- a file that does not parse is refused, never read as empty (an empty receipt is
  how one click files everything twice).

### Executors

| executor | what happens | the Dispatches panel's last column |
| --- | --- | --- |
| `none` | the issues wait for a person | — |
| `entity` | one run per **fresh** filed item on the chosen entity, through `runner.start` — `queued` in the file, started one at a time because the runner allows one turn per entity; the file is the queue, so a restart only loses the wait. A reused existing item is skipped when it already has an active local execution (or the auto path is running), shown as `reused`; a person's explicit Start runs may start it only when no downstream run is active | **Run** — `queued · running · ok · failed` (or `reused`) |
| `orca` — *Server agents · Entity review* (code only, **off by default**) | one `POST /api/spawn` per parent to the server's orca-board, headers `Content-Type: application/json` + `X-Orca-Board: 1`, body `{ parent, repo }`, through an ssh tunnel Entity opens for the call (`ssh -N -L 127.0.0.1:<free port>:127.0.0.1:17768 <server>`) and closes after. An all-existing report has no parent and never spawns; a matched existing issue with an active local execution/PR/cluster or a server board cluster is reused/linked without spawning a second job. `server` is an ssh host from `~/.ssh/config`; `reviewer` is the entity whose runs review the pull requests (ENTITY-111). A server that does not answer is a line with ssh's own sentence: *build-1 could not be reached over ssh — …* | **Server** — the item's cluster and its state (`checkout · pr-opened`), and **PR** — `#214`, both read back by Refresh (`GET /api/spawn/:id`) |

The server's orca-board clusters the issues itself (`autoSpawn`). No orca-board runs
on this machine — Entity is its local half (below); the Orca app is needed only for
the review worktrees of a picked **Local repository**. **Check** in
Properties → Dispatch (`automations.dispatchReadiness { workspace, automation, server? }`)
opens the tunnel, asks `GET /api/health`, and answers one row per fact — the ssh host
answers, and what answers is a *server* board. `ENTITY_ORCA_BOARD_ORIGIN` points
every call at one origin and skips ssh, for the fake board in tests and the demo. An executor run is not this
automation's run (it carries no `automation` id), so it never lands in Runs and never
auto-dispatches.

#### The permission prompt a server agent stops on

A spawner can stop and ask — *Permission required · Access external directory
`/tmp`* — and `GET /api/spawn/:id` still calls its cluster `running`, so the job
table alone cannot tell a working agent from one that will wait for ever. Refresh
therefore reads `GET /api/state` too (one call per server, beside the job read),
keeps the cluster's `waitingInput` as `executor.waiting { terminal, kind, title,
detail, options }`, and the Dispatches panel draws it above that report's rows:
the title, the detail, and **one button per option** the board listed (`Allow once`
· `Allow always` · `Reject`).

The button is `automations.boardAnswer { workspace, automation, dispatch, terminal,
option }` → `POST /api/terminals/:handle/answer { option }` through the same ssh
tunnel. The terminal and the option are the strings from that stored prompt, never
from the page: a terminal that does not match the prompt on screen is refused
(*that prompt is no longer the one on screen — Refresh the panel*), a choice that
is not one of the listed options is refused before anything is sent, a prompt that
is gone answers `404` (*not waiting for input any more*) and one already being
answered `409` (*an answer is already being sent*). An answer clears `waiting` and
records `answered`/`answeredAt`; the next Refresh reads the board's own opinion.
When the state read itself fails, the panel says *the input dialog could not be
read* with the board's sentence rather than pretending the agent is working.

**A `/tmp` permission is answered for you.** A suite that makes a temp directory
per spec stops an agent at every `mkdtemp`, and a temp file is not a secret, so a
permission whose every `patterns` entry is under `/tmp/` is answered
automatically — *Allow always*, so it does not come back — by two callers: the
panel's Refresh, and the automation scheduler's minute pass
(`dispatcher.sweepBoard`, wired as the scheduler's `onWorkspace` hook), which is
the only clock that looks at a dispatch without a click. The panel then shows
*answered automatically · Allow always · /tmp/\**. A permission that names any
other path — or no path at all — is **never** answered unclicked: it stays a strip
with its buttons, because that is the one moment a person must look before a
keystroke lands in a live terminal. `safeOption` in
`electron/automation-dispatch.cjs` is the whole rule.


### Auto dispatch

**Properties → Dispatch → Dispatch automatically after each run** — drawn disabled
until kind, tracker project, executor and default pick are answered,
with the missing fact named. It is the same write minus the click, heard in the main
process on the run's exit (`dispatcher.onRunEvent`, fed every runner event beside the
scheduler), so it follows `Run now`, a catch-up and a clock firing alike:

- the **default pick** chooses the items;
- **never the same work twice across runs**: local receipts are a fast cache, but
  the lookup also searches YouTrack for open matches. A local cached key is read back
  from YouTrack first; a resolved issue no longer matches and is filed fresh, even if
  the panel has not been Refreshed. Code fingerprints include repository + path +
  title; general fingerprints use title + kind. Matched existing issues are reused
  (`existing ACME-160` / `already ACME-160`), never duplicated, and can supply their
  previously associated parent to a mixed report;
- **a cap, then a person**: only items that will create **new** issues count toward
  the cap (default **10**); reused existing issues do not. More fresh items than the
  cap writes nothing and the row says `Dispatch 23 · 23 over the auto limit of 10`;
- **ambiguity waits**: ambiguous items are recorded as `needs-match` with the reason
  and are not filed or retried on their own; a person resolves them in the dialog.
  A search failure records the tracker's sentence and writes nothing for that item;
- **never on an unreadable block**;
- **YouTrack only** by default; *Go through to the executor* is a second opt-in, and
  it governs auto dispatch alone — a person's own dispatch always stops at YouTrack.
  Auto through starts only fresh items; reused existing issues are not started again;
- the row says `auto-dispatched 3 · 2 existing` (created vs reused), `auto-dispatched
  1 · 1 existing · 1 needs a match choice`, or `auto-dispatch failed · Retry` — a
  failure is never retried on its own and never blocks the next run.

### The Dispatches panel

Read-only, on the record page under Runs: **one block per dispatched report**, newest
first — its date, its `Parent` (a link to the issue) and its item count, then the
items as `Item · Title · YouTrack · Run | Server`. The newest report is open and the
older ones are behind *Show N older reports*, because a daily automation files a report
a day and a flat table grew without end; nothing is deleted, nothing is reordered. Each
YouTrack key — the parent's and every item's — is a link built from the tracker's own
origin, which the main process puts on the payload (`tracker.base`), never a host the
window guessed. A reused existing key is prefixed `existing` (and an all-existing
report shows `no new parent`), so created and reused lines read differently. It draws
`dispatches.json` on open (no network); **Refresh** is the one read that asks YouTrack
for each issue's State (`GET /api/issues?query=issue id: …`).

### The review loop — Entity reviews the server's pull requests

The server's orca-board clusters, implements and revises; every pull request it opens
waits in `orca:needs-review` for a reviewer. Entity is that reviewer (ENTITY-111) — the
local orca-board's job, done by Entity, so no board process and no Python run on this
machine. The two sides never call each
other: they meet on GitHub through the `orca:*` labels and the comment markers, and
`electron/orca-contract.cjs` writes them byte for byte as the Orca scripts do — the
test compares it with their own output (`tests/fixtures/orca-contract.json`).

```mermaid
flowchart LR
  S["server: PR<br/>orca:needs-review"] --> C["Entity: claim<br/>orca:reviewing + claim comment"]
  C --> W["detached worktree<br/>at the PR head"]
  W --> R["one run of the reviewer entity<br/>→ .entity-review/result.json"]
  R --> V{"verdict by rule"}
  V -->|"changes-requested"| SR["server revises → needs-review"]
  SR --> C
  V -->|"merge-ready"| H["a person merges"]
  V -->|"needs-human"| H
```

**One loop per workspace, off until a person turns it on** (*Turn on* on the Review
loop panel). While on, every minute (±10%, never overlapping):

| step | what happens | where |
| --- | --- | --- |
| candidates | open PRs labelled `orca:needs-review`, plus `orca:reviewing` whose claim is older than 120 minutes, in every repository a record on the server executor names — oldest change first, at most **1** round at a time (up to 5) | `electron/review-loop.cjs` |
| claim | `orca:reviewing` (every other `orca:*` label removed first) and the claim comment `🔎 Orca review round R started on …` with its `orca-claim` marker | `review-github.cjs` — `gh api`, never a token |
| worktree | with a **Local repository** (ENTITY-112): an **Orca worktree** of that checkout, as the Orca scripts make one — found by name (`<key>`, or `<key>-review` when `<key>` is the PR's own implementation worktree on a branch) or created with `orca worktree create --repo path:<checkout> --name <key> --no-parent --setup skip`, forced onto `pull/<N>/head` detached, marked `.entity-review/.role = review`, shown in Orca as `#N key`. Without one: Entity's own clone (`gh repo clone`, once) under `~/.entity/review/<owner__name>/repo` and a detached worktree there. Either way reused across rounds, the previous round's output archived first | `review-worktree.cjs`, `review-orca.cjs` |
| prepare | the record's **Copy into each review** files (untracked only, `.env*` by default; a tracked file is never overwritten) copied from the checkout, then its **Setup command** (`npm ci`) run in the worktree, the log in `.entity-review/setup.log`; the reviewer is told both, and a failed setup is its `setup.status: fail` | `review-worktree.cjs` `prepare` |
| run | one ordinary run of the record's **reviewer** entity, in that worktree, with the review rule on its instructions and the round's context in `.entity-review/context.json`. It carries the record's id **and `role: 'review'`**, so the record's Runs list stays one row per *firing* — the round is drawn on its Review loop row, where **Open run** reads the transcript | `runner.start({ cwd, role })` — `cwd` accepted only inside `~/.entity/review/` |
| verdict | on the run's exit Entity reads `result.json`, CI (check runs + statuses) and mergeability, builds the blocking items and decides: setup failed or round 3 still failing → `needs-human`; a blocking item → `changes-requested`; only manual tests left → `needs-human`; otherwise `merge-ready`. The comment and the label are Entity's | `orca-contract.cjs` |

**A round that cannot be trusted posts nothing** and puts the PR back to
`orca:needs-review`, with the reason on its row: no `result.json`, a result for
another commit, a head that moved during the review, a run that failed or was
stopped. A reviewer that **changed tracked files** gets `needs-human` — the
worktree is detached, so nothing was ever pushed. A draft, a closed PR and a video
PR are skipped.

**Archiving the previous round never blocks a round.** Before a new round the previous
round's output in `.entity-review/` is moved into `.entity-review/archive/<sha>-<time>/`.
On Windows that rename is `EPERM` while another process holds a directory open — a VS
Code window on the worktree, an indexer, a terminal in `baseline/` — and it used to end
the round *before* the reviewer started, which read as *Review now* doing nothing. Now a
file is moved or copied, a directory that cannot be moved is emptied and left, and the
round runs.

**Orca must be running** for a record with a Local repository: `orca status` is asked
each tick, and while it does not answer the loop waits and the panel says *Orca is not
running* — Entity never starts it. **Local repository** in Properties → Dispatch is a
picker over `orca repo list` (`automations.orcaRepos`) — **every** git repository
registered in Orca on this machine, with the GitHub `owner/name` its origin names as
the row's note, because the list is Orca's and not the automation's. The one matching
the picked GitHub repository is suggested, and picked by itself when it is the only
match; while Orca does not answer the field carries an *Orca not running* tag and an
*Ask again*.

**Neither server field is typed.** **Server** is a picker over the same `~/.ssh/config`
hosts the Machines page lists (`ssh.hosts`) — a host name is never free text, so it
cannot be read by `ssh` as an option. **GitHub repository** is `orca repo list --json`
run on that host (`automations.serverRepos`, one `ssh`, `orca status` first), its
`gitRemoteIdentity.remoteUrl` turned into `owner/name`; the list is sorted, a
repository with no GitHub origin is counted rather than offered, and a read is cached
for 30 s with *Ask again* as the way past it. An Orca that is not running **there** is
the same shape of answer as here — `{ running: false, detail, repos: [] }` with Orca's
(or ssh's) own sentence — never an empty list that reads as "there are none".

**Cleanup**, as on the Orca board: a PR this loop reviewed that is merged or closed has
its review worktree removed an hour after it closed — never while it has uncommitted
work, through `orca terminal close --all` and `orca worktree rm` for an Orca worktree
(waiting while Orca is down, never `rm -rf` behind its back). The PR's line in
`review-loop.json` records `cleanup { status, detail }` (`pending`, `done`,
`blocked · uncommitted work`, `waiting`). **Open worktree** on a Review loop row
opens the PR's worktree in VS Code **in a window of its own** (`automations.reviewOpen`),
never over the checkout you already have open, so the same head can be tested by hand
beside your own work.

**Two loops would claim the same PR.** When orca-board's own laptop loop answers on
`127.0.0.1:17767` with its loop on, this one waits and the panel says why; Check in
Properties → Dispatch says so too.

**Which GitHub login does the work.** By default, the machine's active `gh` login.
**Properties → Dispatch → GitHub account** (server executor) or **Connectors → GitHub
CLI → Use for Entity** — the same machine-wide choice, shown even in a workspace that
never installed the connector — names another one (ENTITY-112,
`~/.entity/gh-account.json`, `{ schema: 1, login }`) without `gh auth switch`: each
`gh` and `git` spawn Entity makes for its work — the loop's `gh api`, the clone and
fetches, Check, `@github:`, and a local run's or chat turn's harness — gets that
login's key from `gh auth token --hostname github.com --user <login>` as `GH_TOKEN`,
and git gets `gh auth git-credential` for github.com through `GIT_CONFIG_COUNT`. The
key is held in memory for five minutes and never written anywhere; a terminal on the
same machine keeps answering as the active login. A named login whose key `gh`
cannot hand over fails the loop and Check with that sentence rather than doing the
work as somebody else; a chat turn goes on with the machine's login. The GitHub
dashboard still reads the active login.

`<ws>/review-loop.json` is this machine's: the switch, the limit, and one line per PR
it touched (round, run, note, verdict). The stage of a PR is always its label on
GitHub. The loop ticks in the desktop app and the dev server, never in the shared
server build; `ENTITY_REVIEW_LOOP=off` turns it off. For tests and the demo,
`ENTITY_GITHUB_API_ORIGIN` sends the GitHub calls to `tests/support/fake-github.cjs`
and `ENTITY_REVIEW_GIT_URL` (with `{repo}`) clones from a local repository.

**The Review loop panel** (on a record whose Dispatch is the server executor): one
row per PR this loop has a line for — or whose `orca-meta` names a parent this
automation filed, which covers a PR nobody has reviewed yet. A server-spawned PR has
no `orca-meta` in its body, so the local line is the fact that keeps a running round
on the panel — `#N key`, the
last note, the stage chip, the round `R/3`, and one action: *Review now* (needs
review), *Open run* (reviewing here), *Unlock* (a claim held elsewhere), *Re-review*
(needs human), *Open PR* (otherwise). A round's run row says what it posted
(`#213 · changes · 3 items`, `#216 · re-queued`), and the Dispatches PR cell carries
the stage (`#214 · reviewing r2`).

## Post to Threads

A scheduled automation that **posts to Threads** (ENTITY-107): the run writes the
post, and Entity publishes it through the connector's own `publish.cjs` — after a
person presses Publish, or on its own only when the record says so. The pattern is
Dispatch's: an Output that states the intent, a block the run writes, a
deterministic reader, a receipt file, and an opt-in automatic mode with guards.

```mermaid
flowchart LR
  R["run → HTML page<br/>+ entity-post block"] --> P{"automation-post.cjs<br/>check() on every part"}
  P -->|"valid"| O["outbox.json<br/>waiting"]
  P -->|"a part over 500"| V["over · part 2 · 612/500"]
  P -->|"does not parse"| U["unreadable · l.12"]
  O -->|"Publish (a button)"| T["publish.cjs"]
  O -->|"mode: auto, guards pass"| T
  O -->|"mode: auto, a guard refuses"| W["waits, with the reason"]
  T --> D["posted · permalink"]
  T --> F["failed · reason → Retry<br/>(the container is resumed)"]
```

### The Output, and the rule

*Post to Threads* is the fourth Output. The dialog lists the Threads accounts this
machine holds (`automations.postAccounts`): one that cannot publish — no token here,
`needs sign-in`, or a workspace whose Threads tier is *Read posts* (the `full` tier is
the one with `threads_content_publish`) — is drawn with that reason and cannot be
picked. Under it, **Before it posts**: *Review first* (the default) or *Publish
automatically*. `noteFor` adds `POST_RULE` after the artifact rule:

```html
<script type="application/json" id="entity-post">
{"schema":1,"posts":[{"text":"Launch day — the notes are up."},{"text":"What changed, in three lines…"}]}
</script>
```

inside a short HTML page that says *why this post* (the sources, the angle). Several
entries are a **chain**: part 2 is posted as a reply to part 1, at most **5** parts. The
rule tells the run not to post — it has nothing to post with.

### The reader

`electron/automation-post.cjs` reads the page the run wrote (the same report rule as
the work items: the run's HTML files, newest first) and runs **every part through
`check()`** from `publish.cjs`, the function the publish itself runs:

| the page carries | the run row's Wrote cell |
| --- | --- |
| a valid block | the Outbox outcome below |
| a part over 500 characters | `over · part 2 · 612/500` — refused with the count, never cut |
| a block that does not parse or check (an empty part, more than 5, schema ≠ 1) | `unreadable · l.12`, the why on hover |
| no block, no page, a run still going | nothing |

### The Outbox — `<ws>/outbox.json`

`{ schema: 1, drafts: [...] }`, one entry per run, `id: "<automation>:<runId>"`:
`account`, `state` (`waiting` · `publishing` · `published` · `failed` · `discarded`),
`parts [{ text, id, url, containerId, postedAt, error }]`, `refused { reason, why }`,
`auto`, `edited`, `by`. The entry is written when the run's exit is heard (or, after a
restart, on the next read — and then it waits for a person whatever the mode says).
The record page draws it as the **Outbox** panel under Runs.

| run row | Outbox panel | meaning |
| --- | --- | --- |
| `waiting for review` | the chain, each part `132 / 500`, **Publish · Edit… · Discard** | the default |
| `waiting for review · stale` | the same, and Publish asks once | the automation has run again since — derived on every read, never stored |
| `refused · duplicate` · `waiting for review · over the daily cap` | the same, with the reason | the automatic path declined it |
| `posted` + **permalink** | each part's permalink | |
| `failed · <Meta's reason>` + **Retry** | `container kept for Retry` | |
| `discarded` | — | nothing was posted |

- **Publish is a button**, and the panel is the read-back: the account, every part in
  full and its count. **Edit…** is the one place the words are a field
  (`automations.editDraft`, every part through `check()` again) and it posts nothing.
- **A retry never double-posts.** A part with a post id is never sent again; a publish
  that failed after Meta created the container keeps `containerId`, and Retry finishes
  *that* container with `publishContainer`. A draft any part of which reached Meta
  cannot be edited.
- A publish that died with its process (`publishing` with no process publishing it)
  reads `failed — the publish was interrupted`, and Retry resumes from the part that
  did not post.
- A file that does not parse is refused, never read as empty.

### Publish automatically

`post.mode: 'auto'`, off by default, chosen in the dialog with one sentence naming the
account and both guards. It is the same `publishEntry` minus the click, heard in the
main process on the run's exit (`outbox.onRunEvent`, beside the dispatcher), so it
follows `Run now`, a catch-up and a clock firing alike. Attempted **once per draft**;
four guards, all deterministic, each landing the draft back in the Outbox with its
reason instead of posting:

| guard | rule |
| --- | --- |
| **duplicate** | a part whose text (case and spacing folded) matches a post this automation published in the last **7 days** → `refused · duplicate`. A person can still post it, after one ask |
| **cap** | at most the workspace's **Automatic posts per destination per day** (default **3**, set in Workspace settings → General → Automations) per account in 24 hours → falls back to review |
| **account** | the account cannot publish now (re-read at the moment of posting) |
| **run** | the run did not finish ok |

An invalid draft (`over`, `unreadable`) never reaches the Outbox, so it is never posted.

### The rule this keeps

`docs/connectors/threads.md`: *the one write lives in `publish.cjs` and is reached by a
button, never by a mention.* An automation adds exactly one door, and it is on the
record: `publishDraft` (a person's Publish or Retry — the renderer's only caller is the
Outbox panel) and `autoPublish` (only when `post.mode === 'auto'`). A read never
publishes, no call-table verb reaches the auto path, and a prompt or a mention cannot
change the mode — `npm test` (`automation-outbox`) pins all of it.

### A manual pass without Meta

`ENTITY_THREADS_ORIGIN` points every Threads call — reads, the post, the token's
identity read and its refresh — at another host. `tests/support/fake-threads-server.cjs`
is that host: `node tests/support/fake-threads-server.cjs 18766 avery`, start the app
with `ENTITY_THREADS_ORIGIN=http://127.0.0.1:18766`, paste any token on the Threads
connector page, and posts land there (`GET /__posts` lists them; `POST
/__fail?publish=1` fails the next publish after its container exists).

## Shared automations

An automation can belong to the whole workspace (ENTITY-139). *Who it is for* in the
dialog is **Just me** (the default; every personal record) or **The workspace**: a live
definition that syncs like an entity, while execution stays local on each member's
machine.

| | personal (*Just me*) | workspace definition (*The workspace*) | local runner |
| --- | --- | --- | --- |
| where it lives | `<ws>/automations.json` | `<ws>/automations/<id>.json` (synced) | `<ws>/automations.json` row with `sourceId` (local) |
| executes on | this machine | **nowhere** — it is a definition | the machine that enabled it |
| prompt/settings | local | workspace source of truth | overlaid live from the definition, read-only |
| runtime (lastRun, logs, secrets) | local | never stored | local |
| in Automations | **Local** tab | **Workspace** tab | **Local** tab (`From workspace` mark) |

### Workspace definition, local runner

A workspace definition contains the reusable setup: name, icon, entity, prompt, output,
dispatch/post/dashboard settings, trigger and assignment metadata. It contains no
`lastRun`, `lastFiring`, server receipt or run summaries — old ENTITY-108
`firing.json`/`runs/*.json` files are ignored on read and skipped by sync.

Enabling a workspace automation on a machine (`Enable on this machine` /
`automations.enableLocal`) adds a linked **local runner** row in that machine's
`automations.json` with `sourceId` pointing at the definition. It is not a detached
copy: every read overlays the live definition's prompt/settings onto the runner, so an
edit synced to the workspace definition reaches every linked runner automatically — no
manual update step and no detach. Only the runner's local id, status (pause/resume on
this machine), last run, run history, artifacts/output and local secrets belong to the
runner.

Sharing an existing personal automation (`Just me` → `The workspace`) is the same
relationship in one write: a new workspace definition is created, and the existing
local row becomes its linked runner with its id, status, runtime and webhook URL
intact. It therefore stays in the **Local** tab as `From workspace` and keeps firing;
moving that definition back to `Just me` on the same machine detaches the runner again
instead of leaving an orphan.

If the workspace definition is deleted, linked runners show `source removed`, keep their
cached copy for display, stand down from the scheduler and offer Delete.

### The clock and local execution

The scheduler fires only personal records and local runners. It skips every
`scope: 'shared'` definition on every process (the shared server included) and skips a
runner whose `sourceMissing` is true. A runner fires once per occurrence on its own
machine with local timezone, harness, model login, connectors and credentials; five
members are five independent local runners. The shared server is storage + sync only.

### Assignment and permissions

Workspace owners/admins (and the definition's author) can assign a definition to
workspace members through `Assign…` (`automations.assign`). Assignment is management
metadata and an inbox entry in the assignee's **Workspace** tab, not remote execution.
Every member reads definitions, can enable a local runner, and edits only their local
runner's runtime state; changing the definition needs the owner/admin edit right. A
local runner's workspace-owned fields are read-only in the UI and refused by
`automations.update`; webhook tokens are minted per local runner and never synced.

| right | who | verbs |
| --- | --- | --- |
| read | every member | `automations.read`, `items`, `outbox`, `dispatches` |
| run/enable | every member | `automations.enableLocal`, local `Run now` on a runner they own |
| edit definition / assign | record owner, workspace owners/admins | `update`, `status`, `delete`, `assign`, dispatch/outbox settings |
| token | the definition/runner owner on that machine | `token`, `rotate` |

The main-process call table (`electron/automation-access.cjs`) enforces the same table
as the shared server's sync route; a workspace definition is a file pushed by its
editor and refused to everyone else.

### Two tabs in Automations

The index has **Workspace | Local** tabs: **Workspace** lists synced definitions and
assignment state (no next firing or server runs), **Local** lists personal automations
and linked local runners. The record page shows a workspace definition's prompt/settings
editor, assigned members and `Enable on this machine`; a local runner shows a `Source`
panel, read-only synced prompt/settings and local Run now, Pause and run history.

### Open decisions, answered here

- **A prompt is visible to every member** — it is part of the synced definition.
- **Notifying a member when a local run finishes or a KPI turns off track** is not
  implemented (ENTITY-101 #9).

## Dashboard output

The first team use case on top of shared automations: set the company's KPIs together,
and check them on a clock. Output **Dashboard** (`output: 'dashboard'`) is one new
output; it writes `.dashboard` files, and the targets live as lines in the member's own
prompt — there is **no KPI sheet on the record and no second editor**. Changing a target
means editing its line in the prompt; the next run measures the new target, and each
earlier `.dashboard` keeps the target it measured against instead of being silently
re-graded.

`noteFor` adds the dashboard rule (`DASHBOARD_RULE`): write **one `.dashboard` file per
run** holding one JSON object — no layout, no HTML, no prose:

```json
{
  "schema": 1,
  "title": "Weekly KPIs",
  "period": "2026-W50",
  "metrics": [
    { "key": "mrr", "label": "MRR", "value": 24100, "unit": "USD", "target": 25000,
      "direction": "up", "source": "Stripe · billing", "readAt": "08:04", "note": "" }
  ]
}
```

`electron/automation-dashboard.cjs` reads it deterministically: `ok` with every metric,
or `unreadable` naming the entry and the line — `Entry 3: metrics[2].value is the text
"n/a". Write a number, or null and a note saying why it could not be measured.` `null`
with a note is an answer — *no value*, with the reason; a string or a missing value is
`unreadable`, never a zero. At most 50 metrics per file; keys are unique.

### The artifact page

A `.dashboard` artifact opens in the shelf as **Preview** or **Source**. Entity draws the
tiles (`value`, `target ≥ 25,000`, status *on track / off track / no value*, and by how
much), the trend across the sibling `.dashboard` files in the same folder (dashed line is
the target; a run with no value stays a gap), and **Where these numbers came from**. A
file that does not read says **This file does not read**, names the entry and line, links
to the source, and shows the four-state legend. The run writes numbers, targets and
sources — it does not decide whether a KPI is on track.

The values history is the sibling `.dashboard` files themselves, so it is shared with the
team without a new store. A personal record can be a dashboard too; its history is its own
folder's dashboards.

**Off-track KPIs as Dispatch items** is a follow-up, not built: the dashboard file and
the items block are separate contracts, and joining them (an off-track KPI becoming an
`entity-items` item) needs a rule for its priority and its acceptance that nobody has
decided yet.

## Use cases

The starting points are jobs people already do by hand: the first six, then one for
each kind of output the feature grew (rows 07–10), so `Load from a sample` shows every
shape a record can take. Each one is a prompt, a trigger and an output — a *record*,
not a template language.

| # | automation | the job | trigger | output |
| --- | --- | --- | --- | --- |
| 01 | **Morning brief** | read what changed overnight and write the two-minute version | daily 07:00, weekdays | an artifact |
| 02 | **Pull request triage** | on a new pull request: read the diff, label it, name the reviewer | webhook `pull_request.opened` | run only |
| 03 | **Release notes draft** | collect what merged since the last tag, in the changelog's voice | Fridays 16:30 | an artifact |
| 04 | **Stale entity sweep** | list the entities nobody has opened in 30 days, and what each was for | daily 18:00 | run only |
| 05 | **Connector health report** | probe every connector, write the one that is failing | daily 06:00 | an artifact |
| 06 | **Weekly ops digest** | the week's runs: what failed, what each harness cost | Mondays 09:00 | run only |
| 07 | **Content audit** | last week's published pieces, each fix a work item that Dispatch files | Mondays 08:00 | a report with work items |
| 08 | **Threads tip** | one practical tip from the week, waiting in the Outbox for Publish | Mon, Wed, Fri 09:00 | posts to Threads (review first; the account is picked in the dialog) |
| 09 | **Pre-release check** | read what is about to ship and write what must be fixed first | once, a week from the day the sample is used, 10:00 | an artifact |
| 10 | **Weekly KPI check** | write the team's targets as a dashboard Entity draws | Mondays 08:00 | Dashboard, *for the workspace*, three target lines in the prompt |

A once-sample carries a distance (`inDays`), not a date — a date in a sample would be in
the past a month later — and `samplePrefill` turns it into the day it lands on when the
sample is used. The dashboard sample's targets are lines in its prompt; after that they change in the prompt, the one place to read and edit them.

Applying a sample fills the form and creates nothing: the entity stays empty, because a
sample names a job and the workspace names who runs it. The create dialog never fills the
entity on its own — the roster is sorted by name, so "the first entity" is an accident,
not an answer — except in a workspace with exactly one entity, where there is no choice
to make. The contract for every one of
them is the same four steps — **open it, press `Create`, then press `Run now` and read
the run** — and the run's row is the proof.

### 1 · Morning brief — *the clock, and an artifact you can open on the shelf*

*For* the person who opens the app at 08:00 and wants the overnight read already done.
The prompt names the three connectors it reads, the length (two minutes), where the page
goes (`artifacts/briefs/<date>.html`) and what to write when nothing moved. **Output
`artifact`** is what makes the last sentence possible: the artifact rule rides in the
turn's instructions, and the run row links the page it wrote.

Check it worked: the row's Trigger cell reads `Weekdays 07:00`, the record page's
**Next firings** lists the next three weekday mornings, and after `Run now` the Last
run cell reads `Today 08:0x` + `ok · 41 s`.

### 2 · Pull request triage — *the webhook, and the log that proves it arrived*

*For* a repository whose pull requests wait a day for a first look. The prompt answers in
one comment, labels from the diff and never approves. **Output `run_only`** because the
answer lives in the pull request, not on the shelf.

Check it worked: the row's Trigger cell reads `Webhook` + `pull_request.opened`, `Copy`
answers a `whk_…` URL, and the record page's **Deliveries** panel shows the first request
as `200 · ran` — or as a 401, which is the whole reason the panel exists. A webhook that
stopped working and a repository that stopped opening pull requests look identical
without it.

### 3 · Release notes draft — *a weekly clock with a human-shaped hole in it*

*For* the release that ships on Friday and whose notes are written on Monday. The prompt
collects what merged since the last tag, writes the notes in the changelog's voice, and
**leaves the version number to a person** — the run does not make the last decision.
Output `artifact`, at `artifacts/releases/<tag>.html`.

Check it worked: the row reads `Fridays 16:30`, the month view puts four chips in the
month and nothing on the weekend, and the run's shelf section names the file it wrote.

### 4 · Stale entity sweep — *a read-only run, and the point of `run_only`*

*For* a workspace with 40 entities and no idea which 12 are dead. The prompt finds the
ones nobody opened in 30 days, lists each with what it was for, and **edits, merges and
deletes nothing** — the list is the whole output.

Check it worked: `Daily 18:00`, and a run whose steps are reads. `run_only` is not an
apology for a missing artifact; it is the record saying *the answer is the transcript*.

### 5 · Connector health report — *the schedule that finds the silent failure first*

*For* a workspace whose connectors fail quietly. The prompt probes each installed
connector, writes the failing one with the error it returns and the row that shows it,
and writes one line when everything answers. Output `artifact`, daily at 06:00 — before
anyone reads the brief that depends on those connectors.

Check it worked: `Daily 06:00`, and a shelf page with one row per connector.

### 6 · Weekly ops digest — *the automation that reads the other automations*

*For* the person who wants to know what ran, what failed and what it cost, without
opening five record pages. The prompt reads the week's runs, summarises them and names
the one automation whose failures would matter next week. Output `run_only`, Mondays
09:00 — sitting in the inbox the week starts with.

Check it worked: `Mondays 09:00`, and a run whose timeline shows it reading run files.

### 7 · The lifecycle — *what a record does after it exists*

| verb | on the row | what it means |
| --- | --- | --- |
| **Run now** | row menu, record page header | the one turn path: `run.start`, then `automations.ran`. Blocked rows say `Bind a machine` instead. The receipt is the app's own toast — one line, and the run is already a row in Runs |
| **Stop** | the running run's own row in Runs | `run.cancel` on that run id. The row is the receipt: its state pill reads `running` until the signal answers `stopped`, and the toast only says the ask went out |
| **Delete** (a run) | a settled run's own row in Runs | `automations.deleteRun`, behind a confirmation. The log goes; the artifact stays unless ticked; a run still going has `Stop` in that place instead |
| **Clear failed runs · N** | the Runs panel head, only while N > 0 | `automations.clearFailedRuns` — the clean-up after a model outage in one click |
| **Pause / Resume** | row menu | `status` only. The trigger, the next firing and the history survive, so resuming restores the cadence rather than recomputing one from the click |
| **Archive / Restore** | row menu | the record leaves `active` and is never deleted by it. `Delete` is the delete |
| **Delete…** | row menu | the dialog names the record and what goes with it: the record and its webhook token. The runs it already started stay in the entity's history |
| **Rotate token…** | record page, webhook section | a new token, behind a confirmation that types the name back; the old URL answers 401 within a minute |
| **The prompt is editable** | record page | editor + source, saved through `automations.update`. The prompt *is* the design of the automation, so it is not a read-only `<pre>` |
| **`/` and `@`** | the prompt field | a prompt is the composer, not a text area: `/` inserts a skill, `@` mentions an entity |

## Current state

What the surface actually does today, so nobody schedules a brief that never arrives:

| capability | state |
| --- | --- |
| saving, editing, pausing, archiving, deleting a record | works — every write answers with the whole list |
| `Run now`, both doors | works — a real turn through `run.start`, and the Last run cell is stamped |
| the trigger model, the preview sentence, Next firings, the month grid | works — all derived from one trigger by `electron/automation-firing.mjs`, in the record's own zone |
| a trigger that fires once on a date | works — fires once (on time or caught up), then reads `done`; a past date is refused at save |
| deleting a run, and clearing failed runs | works — from the record page's Runs panel; the artifact goes only when ticked |
| Output *Write a report with work items*, and `Dispatch N` / `0 items` / `unreadable · l.N` on the run row | works — read deterministically from the report the run wrote |
| Dispatch to YouTrack with existing-issue lookup (reuse open matches, repo + path + title, explicit `issueKey`, ambiguity choice, all-existing no parent), the receipt, retry of failed lines | works — idempotent per run + item in `dispatches.json`; search failures write nothing for the item |
| Code or General detection and the Dispatch settings | works — five signals, a person confirms |
| executor: an entity (one run per item, queued) · server agents (spawn through Entity's own ssh tunnel, off by default) | works — nothing of orca-board runs on this machine; Check says whether the host and its board answer |
| auto dispatch after a run | works — opt-in, capped at 10 fresh items (reused existing issues do not count), remote + local lookup, ambiguity recorded as `needs-match`, YouTrack only unless opted through |
| the server job read back (each item's cluster and pull request) | works — on Refresh |
| Entity's own review loop for the server's pull requests: claim, worktree, a reviewer run, the verdict and label by rule, round limit, re-queue on an untrusted round, the guard against a second loop | works — off until turned on per workspace |
| placing issues on a board or sprint | not implemented — the issue lands in the project; the board is the project's own |
| Output *Post to Threads*: the post rule, the deterministic reader, the Outbox (Publish · Edit · Discard · Retry), run-row outcomes | works — every part checked by `publish.cjs`'s `check()`; a retry resumes a kept container |
| publish automatically | works — opt-in per record, 7-day duplicate guard, the workspace's daily cap (default 3) per account, fallback to the Outbox with the reason |
| the month view showing what was posted or is waiting | works — the day cell draws each post automation's posted/waiting/failed/discarded draft from the posting plan |
| the daily cap as a workspace setting | works — Workspace settings → General → Automations, 1–1000 per destination per day (default 3) |
| a retention rule (keep the last N runs) | not implemented — `automations.deleteRun` is its primitive (ENTITY-101 #17) |
| webhook URL, `Copy`, `Rotate`, the token file at `0600` | works — the secret is never on a read |
| a schedule firing on its own | works — the main-process scheduler ticks every 30 s, catches a missed firing up once inside its window, and never starts a second run of an automation still going |
| **a webhook actually being received** | **not implemented** — there is no receiver and no `recordDelivery` caller, so the Deliveries panel is always empty (ENTITY-95) |
| the `tz` on a schedule | works — every firing is computed in the stored zone |
| a record whose row is malformed on disk | kept on disk through every write, and named in a ribbon over the list |
| switching a record from schedule to webhook | works — the token is written with the switch |
| a schedule bound to an ssh host | runs on that host from its own crontab-installed runtime; the desktop deploys/syncs definitions and pulls run logs, artifacts and outbox drafts (when present) back on reconnect. Local scheduler never fires a machine-bound record. `Run now` queues an inbound run on the target. Remote sync is fire-and-forget from the clock tick, so an unreachable host cannot delay a local catch-up. |
| a run's detailed log | works — local and remote automation runs stream the harness JSON into step events (`thinking` · `tool_use` · `tool_result` · `text` · `error`) with tool input/output, usage and trigger/catch-up provenance; older journals fall back to one wait plus their output chunks. The run dialog reuses the chat timeline's frame, Gantt, outline and Copy timeline |
| connector data in an automation | works — connector words in an automation prompt resolve through `sentence-sources` with `fresh: true`; routing reads force-bypass dashboard caches (Lynk.id, YouTube Studio, Calendar, Clockify, Fitbit, Habitify, GitHub, YouTrack, Google Trends, Threads mentions). A connector that can only return cached/stale data is reported as not read, never quoted as current. Remote **Run now** carries the fresh block in the inbound request; a scheduled headless run on a target has no desktop connector process |
| *Who it is for* — a workspace definition synced beside `entities/`, the Workspace mark, and the Workspace/Local tabs | works (ENTITY-139) |
| workspace definition prompt/settings syncing to linked local runners | works — each read overlays the live definition; runners fire locally on their own machine |
| assignment to workspace members | works — owner/admin assigns; assignee sees it in Workspace tab; enabling creates a local runner in Local tab |
| a workspace definition firing on a server | **removed** — definitions never execute; enabling locally is the only path |
| Output *Dashboard*: target lines in the prompt, the dashboard rule, the deterministic reader, and a `.dashboard` artifact page with tiles, trend, status and source list | works |
| telling a member a local run finished or a KPI turned off track | not implemented (ENTITY-101 #9) |
| an off-track KPI becoming a Dispatch item | not implemented — a follow-up |

Until the **not implemented** row is closed, a webhook automation is a **saved turn with a
one-click start**; a schedule fires on its own.

## Ceilings

- **No cron string in the record.** A time, several times of day, a set of days (or one date), or an interval of 15–1440 minutes. Remote targets use an internal crontab marker that ticks the runtime once a minute; the record still has no cron field.
- **Remote context is explicit.** A remote runtime only receives connectors/OAuth/MCP/custom secrets granted for that workspace + target; nothing from the local vaults travels by default, and browser cookies/sessions never travel. Loopback MCP servers stay laptop-local unless the target has its own equivalent.
- **No manual-only trigger.** A record that exists only to be started by `Run now` still
  carries a clock; a once-trigger that has run is the closest thing (it stays `done`).
- **A run's own `artifact://` references and stamped origin own its files.**
  `Also delete what it wrote` removes only those files (and a silent legacy run
  falls back to the files modified inside its window, excluding files stamped to
  another run) — the same derivation the run dialog and Wrote cell use. One shared
  normalizer strips markdown wrappers (`**`, backticks, links, sentence punctuation)
  on every path; remote pulls keep the server file mtime and repair old origin stamps.
- **A dispatch reads the report the run wrote**, like `Wrote`: the run's own
  references and origin stamp are checked first, then the time window as fallback
  for a legacy run; a report stamped to another concurrent run is never read.
- **A post's day is 24 hours, not a calendar day**: the cap counts automatic posts whose first part went out in the last 24 hours.
- **The month view is a posting plan**: every Post to Threads automation's day cell also shows each Outbox draft's outcome (`posted`, `waiting for review`, `refused · duplicate`, `failed`, `discarded`) on the day it went out or was run, derived from `automations.postingPlan` — a read that never publishes.
- **A publish that dies between Meta's answer and the file write** can leave a container this app never recorded; Retry then creates a new one. The window is one request long.
- **Resolved is what Refresh last read.** Auto dispatch's de-duplication treats an issue as unresolved until the panel's Refresh read it resolved.
- **Workspace definition edits reach local runners on the next sync**, like an entity file: the runner reads are overlaid from the live definition, so there is no copy to update or detach.
- **A local runner follows one workspace definition** (`sourceId`); its schedule, credentials and run history stay on its machine, and deleting the definition makes it stand down safely.
- **One trigger per record.** Two reasons to run are two automations.
- **Names are unique**, case-insensitively: the rotate confirmation types the name back.
- **Five deliveries, seven days.** The panel is a window on the recent past, not an audit
  log; the run history is the record of what happened.
- **A webhook's events cannot be emptied by an edit** — an empty list keeps the previous
  one, so a sender that already holds the URL does not start failing silently.
