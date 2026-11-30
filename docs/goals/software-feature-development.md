[← Goals](../goals.md)

# Feature development

Feature development is the use case the goal record was shaped for: one capability that
does not exist today, a date by which it does, and rows that each end in something a
person can open. The sentence names the capability and its three proofs — what a user
can do, what they can undo, and who can see it — because "add sharing" is a heading, not
an outcome. The context is the repository, so the planner can name the real files instead
of inventing them.

## Prompts

- "Let a person publish a saved view to the whole workspace in `@orca:acme-web` by 8 May 2026: a view can be shared, unshared and opened read-only by anyone, and the rail shows who shared it."
- "Add a weekly digest to `@orca:acme-web` by 22 May 2026: one email per workspace on Monday, scoped to what the reader can already see, with a one-click off switch."
- "Ship the offline draft for `@orca:acme-web` by 12 June 2026: a message written with no network is kept, and lands in the same thread when the machine reconnects."

Attach the repository as `@orca:acme-web` and leave **Work goes to** *Automatic*: the
planner will hand the copy to a writing entity and the schema to an engineering one
without being told.

## Simulation

Simulated today **6 April 2026**, deadline **8 May 2026** — four and a half weeks. Planned
by `Ada` on `claude`, reading **Practitioner**, visible to the workspace.

### Step 1

Title `Share a saved view`. The sentence:

> Let a person publish a saved view to the whole workspace in `@orca:acme-web` by 8 May
> 2026: a view can be shared, unshared and opened read-only by anyone, and the rail shows
> who shared it.

The planner is told the workspace's entities, so "opened read-only" becomes a row about
permissions rather than a row about a button — which is the failure mode the sentence is
written to avoid.

### Step 2

Eight rows, in the order the work has to happen. The plan is steep: the first four carry
69% of the gap.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | A saved view can be shared to the workspace from its own menu | Critical | Ada | Medium | 14 Apr | 22% |
| 2 | A shared view opens read-only for someone else in one click | Critical | Ada | Medium | 17 Apr | 20% |
| 3 | Unsharing removes a view from everyone's rail on the next read | Critical | Ada | Small | 21 Apr | 15% |
| 4 | A shared view's filters are locked to the wording of the person who shared it | Major | Ada | Medium | 29 Apr | 12% |
| 5 | The rail row says who shared a view, and when | Major | Blake | Small | 24 Apr | 12% |
| 6 | The empty state says what sharing does before it is clicked | Normal | Casey | Small | 1 May | 8% |
| 7 | Workspace settings lists every shared view with its owner | Normal | Ada | Small | 5 May | 6% |
| 8 | The share action is reachable from the keyboard, with its hint | Minor | Blake | Small | 7 May | 5% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| A teammate asks to join a view instead of re-creating it | the same filter set stops appearing under two names |
| The rail stops holding near-duplicates | one workspace's rail is read and the copies are gone |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Views per person | `views.json` in the demo workspace | 14 | 9 | five near-duplicates per person become one shared view |
| Views opened by someone who did not create them | Read log, weekly | 0 | 40 | the capability is either used by others or it is a rename |

Summary, as returned: *"One person can hand a saved view to the team without a screenshot
and a re-creation. The signal is asking to join a view instead of rebuilding it; the
number is views per person, fourteen today and nine when duplicates stop. The row most
likely to miss is the read-only mode, because the current read path has no notion of a
viewer."*

Row 4 is **locked**: the product decision behind it (shared filters are frozen) is not
something a re-plan gets to reopen.

### Step 3

The goal brief is one page, `share-a-saved-view-brief.html`:

| section | what this run puts here |
| --- | --- |
| Header | Share a saved view · due 8 May 2026 · 32 days · planned by Ada |
| **What this is** | a saved view is private today, so a team either re-creates one per person or shares a screenshot of a filter set |
| **The impact** | views per person 14 → 9, views opened by others 0 → 40/week, then the two signals and the rows that move them |
| **Where it starts** | `views.json` is keyed by owner with no `shared` flag, the rail reads every row as editable, and `views.open` returns a writable object to whoever asks |
| **What changes** | 1. a `shared` flag and an owner on the record · 2. a read-only open path · 3. an unshare that removes on next read · 4. frozen filters · 5. the rail line and the settings list · 6. the empty state and the key hint |
| **The plan** | eight numbered rows with due date, owner, what exists when it is done, the share of the gap, and the consequence from each priority |
| **Start here** | add the flag and read it in the rail (half a day), open a shared view read-only behind a flag, write the unshare test |
| **Open decisions** | does a shared view follow the sharer's later edits, or freeze at share time (recommend: follow, with the sharer's name on the row); who may unshare — the owner only, or any workspace admin (recommend: owner only) |
| **Done means** | a second person opens the shared view read-only in one click, unshare removes it on the next read, and no duplicate is created for a week |

**A brief for each of 8 tasks** is off by default. On, the two critical ones:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | Share a saved view | **Done when**: the row's menu has Share, the record carries `shared` and `owner`, and the rail shows the view to a second account |
| 2 | Open a shared view read-only | **Done when**: a second account opens the view in one click and cannot save a change to it, with the refusal in words |
| 3 | Unshare removes it on the next read | **Done when**: after unshare, the second account's next read has no row and a stale tab is refused |
| 4 | Filters are frozen for others | **Done when**: a viewer sees the sharer's filter wording and the editing controls are gone, not disabled |

### Step 4

Row 2, `⋯` → **Chat with Ada**, with the brief from step 3 already linked — so the
seeded composer carries its id and Ada opens the page instead of re-deriving the design:

```
goal: Share a saved view — due 8 May 2026
task #2 of 8: A shared view opens read-only for someone else in one click
brief: 5d0b1c8e-…

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** creates the thread and the turn begins from that message. From here the work is
a normal conversation — the plan does not move unless the person edits it, and the row is
ticked when the read-only open lands.
