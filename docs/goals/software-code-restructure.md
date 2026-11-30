[← Goals](../goals.md)

# Code restructure

A restructure is a goal whose outcome is a property of the codebase rather than a
capability: one module per verb, no page longer than 400 lines, one date helper. The
sentence has to name the property **and** the thing that must not change, because a
restructure that also changes behaviour is a rewrite wearing a move's clothes. The rows
are the moves, ordered so the tests can follow, and the context is the repository.

## Prompts

- "Move the goals surface off the one call table in `@orca:acme-web` by 30 April 2026: one module per verb, no page in `src/views` longer than 400 lines, and the existing tests passing throughout."
- "Collapse the four date helpers in `@orca:acme-web` into one by 24 April 2026: every screen prints the same format, and the twenty-one duplicated parsers are gone."
- "Split the settings page in `@orca:acme-web` by 15 May 2026: five sections, one file each, and every setting keeps the key it is stored under today."

The repository is named as `@orca:acme-web`. Naming the property in the sentence matters
more than usual here: the planner reads the file tree, and a sentence without a property
produces rows like *"refactor the call table"*, which the instruction rejects as an
activity rather than a change.

## Simulation

Simulated today **6 April 2026**, deadline **30 April 2026** — 24 days. Planned by `Ada`
on `opencode`, reading **Technical**, visible to the workspace.

### Step 1

Title `One module per verb`. The sentence:

> Move the goals surface off the one call table in `@orca:acme-web` by 30 April 2026: one
> module per verb, no page in `src/views` longer than 400 lines, and the existing tests
> passing throughout.

Technical, because every row will be checked against a number — a line count, a call name,
a file path — and a reader should be able to verify it without asking anyone.

### Step 2

Eight rows. The ordering is the point: the moves come first, the guard rails after, so the
last week is spent making the property stick rather than discovering it.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | The goals verbs move into their own module, with their call names unchanged | Critical | Ada | Large | 13 Apr | 20% |
| 2 | The artifacts verbs move into their own module, with their call names unchanged | Critical | Ada | Large | 20 Apr | 18% |
| 3 | The renderer calls one goals client instead of 14 raw call sites | Major | Ada | Medium | 16 Apr | 15% |
| 4 | No file in `src/views` is longer than 400 lines | Major | Ada | Medium | 24 Apr | 15% |
| 5 | The tests for both modules run without Electron | Major | Avery | Medium | 27 Apr | 12% |
| 6 | A preload guard fails the build when a page imports `electron/` directly | Normal | Avery | Small | 28 Apr | 10% |
| 7 | The 21 duplicated date parsers collapse into one | Normal | Ada | Small | 22 Apr | 5% |
| 8 | The README's call table is generated from the modules | Minor | Casey | Small | 30 Apr | 5% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| A new verb is one file, not a hunt through 900 lines | the next feature adds a module and no table entry by hand |
| Two people change two features without touching one file | a branch's diff names one module, not the table |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Lines in the call table | `electron/rpc.cjs` | 1,240 | 120 | the table stops being the place features argue |
| Files over 400 lines in `src/views` | `wc -l`, one command | 9 | 0 | nine pages nobody can hold in their head |

Summary: *"This moves the goal feature's verbs out of the one file every feature edits,
without changing a single call name. You would notice it as a feature arriving as one new
module instead of a diff in a 1,200-line table; the numbers are the table's line count and
the nine oversized view files. The row most likely to miss is the guard, because a build
check that blocks work gets disabled the first time it blocks something reasonable."*

Row 1 is **locked** at the moment it lands — it is the move the other seven are ordered
around.

### Step 3

The goal brief is `one-module-per-verb-brief.html`:

| section | what this run puts here |
| --- | --- |
| Header | One module per verb · due 30 Apr 2026 · 24 days · planned by Ada |
| **What this is** | every feature in this app adds verbs to one call table, and the table has become the file where two branches always conflict |
| **The impact** | table lines 1,240 → 120, oversized views 9 → 0, then the two signals with the rows that move them |
| **Where it starts** | `electron/rpc.cjs` holds 41 verbs across nine features, four of them goals; `src/views/GoalView.vue` is 1,295 lines and does its own reads |
| **What changes** | 1. `goals.cjs` owns the goals verbs · 2. `artifacts.cjs` owns artifacts · 3. the renderer imports a client, not `call()` · 4. views split at their sections · 5. tests run without a window · 6. a preload guard · 7. one date module · 8. the table generated |
| **The plan** | eight numbered rows, each with what exists at the end and the share of the gap; each row's consequence is taken from its priority, not re-judged |
| **Start here** | list the goals verbs from the table (an hour), move the two read verbs with tests, run the suite with no Electron window |
| **Open decisions** | keep `rpc.cjs` as the registration point or discover modules from a folder (recommend: discover — a registration file is the table again); break the 400-line rule for one complex view or split it by section (recommend: split) |
| **Done means** | a new goals verb is one module and one import, no view over 400 lines, and the suite runs both with and without Electron |

**A brief for each of 8 tasks** is off by default. On, the moves get one each:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | Goals verbs into their own module | **Done when**: the seven goals verbs are called with the same names from a module, and no goal call reaches the old table |
| 2 | Artifacts verbs into their own module | **Done when**: the artifacts verbs answer with the same shapes and the shelf still reads in the app |
| 3 | One goals client in the renderer | **Done when**: `grep` finds no `call('goals.` in `src/views`, and the page reads through the client |
| 4 | No view over 400 lines | **Done when**: `wc -l src/views/*.vue` prints no number above 400 |
| 5 | Tests without Electron | **Done when**: the two module suites pass in CI with no window, and are not skipped |
| 6 | The preload guard | **Done when**: importing `electron/` from a page fails the build with the file named |
| 7 | One date helper | **Done when**: one module parses and prints dates, and the duplicated parsers are deleted rather than wrapped |
| 8 | The table is generated | **Done when**: deleting the generated table and re-running the script reproduces it exactly |

### Step 4

Row 4, `⋯` → **Chat with Ada**, which is where a line-count row turns into an actual
split:

```
goal: One module per verb — due 30 Apr 2026
task #4 of 8: No file in src/views is longer than 400 lines

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** creates the thread. Because the goal's reading level is Technical, every brief
this goal writes — including one written for row 4 later — is measured against a rule a
reader can check, which is why the row says *400 lines* rather than *"split the large
views"*. The claim is verified by a command, not by a feeling.
