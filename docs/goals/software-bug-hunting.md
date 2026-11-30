[← Goals](../goals.md)

# Bug hunting

A bug hunt is a goal with a short deadline and a list of defects that have to stop
happening. The sentence says what stops; the rows say what exists afterwards — a
reproducing case, a fix on a named build, a gate that keeps the class of bug from coming
back. The context is the crash or defect list and the repository the fix lands in, and
the plan is only honest if each row ends in something a person can open: a ticket with a
repro, a shipped patch, a check that fails.

## Prompts

- "Clear the repeat crashes from the 2.4 release of `@orca:acme-web` by 10 April 2026: all 11 repeats have a reproducing case, the top two are fixed and shipped, and the crash-free week goes above 99.5%."
- "Stop the sync loop that duplicates tasks for `@orca:acme-web` by 17 April 2026: one write per change on both directions, the 40 duplicated rows from last week merged, and a test that fails if a merge is skipped."
- "Get the import failures out of the CSV path for `@orca:acme-web` by 14 April 2026: every rejected row says which column broke it, and the four files support resends all import clean."

The `acme web` crash board is attached from the composer's `@` menu; the repository is
named as `@orca:acme-web`. Deadline pills make a four-day hunt one click; the sentence
still has to say what is true at the end.

## Simulation

Simulated today **6 April 2026**, deadline **10 April 2026** — a four-day hunt. Planned
by `Ada` on `codex`, reading **Technical**, visible to the workspace.

### Step 1

Title `2.4 crash clear`. The sentence:

> Clear the repeat crashes from the 2.4 release of `@orca:acme-web` by 10 April 2026: all
> 11 repeats have a reproducing case, the top two are fixed and shipped, and the
> crash-free week goes above 99.5%.

Technical is the right level here: every claim in the brief will be measured against the
release's own rule (`crash-free ≥ 99.5%` for a week) and against the file the crash is in,
so a reader can check it.

### Step 2

Six rows, ordered so the reproductions come before the fixes and the gate comes last.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | All 11 repeat crashes have a reproducing case on the tracker | Critical | Ada | Medium | 7 Apr | 25% |
| 2 | Opening a saved view no longer crashes on 2.4.3 | Critical | Ada | Medium | 8 Apr | 30% |
| 3 | A workspace switch no longer crashes on 2.4.3 | Critical | Avery | Large | 9 Apr | 25% |
| 4 | Every crash report carries build, route and last tool call | Major | Ada | Small | 8 Apr | 10% |
| 5 | The release check refuses a build with a new repeat crash | Normal | Avery | Small | 10 Apr | 7% |
| 6 | The crash card names the owner and links the repro | Minor | Blake | Small | 10 Apr | 3% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| Support stops asking which build it was | a crash ticket arrives with the build already in it |
| The crash card in the release check stops being yellow | it is read once and closes |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Repeat crashes per release | Crash board, `repeat` label | 11 | 0 | eleven stacks are being read by hand every week |
| Crash-free week | Release health page | 97.2% | 99.5% | the difference between "a few people crash" and "we ship" |

The summary: *"This is one week of crashes removed from the 2.4 release, not a rewrite of
the crash handling. The signal is support tickets that arrive with the build already in
them; the number is the crash-free week, 97.2% today and 99.5% when this is done. The risk
is row 3: a workspace switch touches the session store, which nobody has read since the
2.2 release."*

Row 1 is **locked** the moment it lands — it is the row that must not be re-dated,
whatever the rest of the hunt does.

### Step 3

The goal brief is written on create and lands on the shared shelf as
`2-4-crash-clear-brief.html`:

| section | what this run puts there |
| --- | --- |
| Header | 2.4 crash clear · due 10 Apr 2026 · 4 days · planned by Ada |
| **What this is** | 11 stacks repeat across two classes: a saved view restored before its workspace is open, and a session switch that writes while the store is torn down |
| **The impact** | repeat crashes 11 → 0, crash-free week 97.2% → 99.5%, then the two signals and the rows that move them |
| **Where it starts** | `view-store.cjs` restores from disk before `workspace.open`, `session.cjs` writes on a debounce that outlives the store, and the 2.4.2 crash card is yellow with no owner |
| **What changes** | 1. the restore waits for the workspace · 2. the session flush is awaited on teardown · 3. reports gain build/route/tool · 4. the release check reads the repeat label |
| **The plan** | six numbered rows with owner, due date, what exists at the end, the share of the gap, and — from each priority — what is lost if it is skipped |
| **Start here** | reproduce crash #1 from the stack, read the restore order, run the 2.4.2 build against a saved view |
| **Open decisions** | ship 2.4.3 on Thursday as a patch, or hold for the week (recommend: patch); delete the 40 rows created by the crash loop, or keep them (recommend: keep, they are evidence) |
| **Done means** | zero repeats on the board, seven days at or above 99.5%, and a release check that refuses the class |

Per-task briefs are off by default; turned on for the two fixes, each is a working
document for one patch:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | A reproducing case for all 11 | **Done when**: each ticket has steps, the build, and a stack that matches, and the `repeat` label is applied by hand |
| 2 | The saved-view crash | **Done when**: opening a saved view on a cold start restores after the workspace and the 2.4.2 stack no longer reproduces |
| 3 | The workspace-switch crash | **Done when**: switching workspaces while a session write is in flight leaves no half-written store, proven by the flush test |
| 4 | Reports carry build, route, tool | **Done when**: a report from staging shows the three fields, and a report missing them is refused |
| 5 | The release check refuses repeats | **Done when**: a build whose repeat count rose fails the check with the ticket named |
| 6 | The crash card names an owner | **Done when**: every card shows one owner and links the repro, with no card unowned for a day |

### Step 4

On row 3, `⋯` → **Chat with Avery** seeds the conversation — the row has no brief yet, so
the third line is absent:

```
goal: 2.4 crash clear — due 10 Apr 2026
task #3 of 6: A workspace switch no longer crashes on 2.4.3

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** opens the thread with Avery on the goal's harness. The row's own `token` is the
crash board label it came from, so the ticket and the conversation point at the same
stack — and when the fix ships, ticking the row leaves the read to `Refresh`, which
re-counts repeats from the board instead of trusting a number typed by hand.
