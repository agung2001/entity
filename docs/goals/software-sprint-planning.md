[← Goals](../goals.md)

# Sprint planning

A sprint plan is a goal whose deadline is the end of the sprint and whose rows are the
work the team commits to. The sentence is the sprint's **outcome** — what is true at the
end that is not true today — and the plan is what makes it true, dated inside the sprint.
The context is a tracker board for the tickets and an `@orca:` project for the code, and
the rows land on the entities who own them.

## Prompts

- "Ship the checkout reliability sprint for `@orca:acme-web` by 24 April 2026: no order is lost on a retry, refunds land in under two minutes, and the flaky payment tests are green."
- "Close the two-factor rollout for `@orca:acme-web` by 8 May 2026: every owner account can enrol, support can reset a lost device in one call, and nobody is locked out of their own workspace."
- "Land the billing migration for `@orca:acme-web` by 30 April 2026: every invoice is on the new price table, the old table is read-only, and the April statements reconcile to the cent."

All three want the `acme web` board attached from the composer's `@` menu (YouTrack) and
`@orca:acme-web` typed into the sentence. With **Work goes to** left *Automatic*, the
planner gives each row to the entity that fits; naming `@Ada` in the sentence narrows
every row to her.

## Simulation

Simulated today **6 April 2026**, deadline **24 April 2026** — an 18-day sprint. Planned
by `Ada` on `claude`, reading **Practitioner**, visible to the workspace.

### Step 1

Title `Checkout reliability sprint`. The sentence, exactly as typed:

> Ship the checkout reliability sprint for `@orca:acme-web` by 24 April 2026: no order is
> lost on a retry, refunds land in under two minutes, and the flaky payment tests are
> green.

`Draft tasks` is pressed. The skeleton shows `Reading the context` → `Context read · 38 kB`
→ `Thinking` → `Writing the plan`, with a clock running, for about 40 s.

### Step 2

`goals.draft` answers with seven rows, numbered in the order the work has to happen. The
impact column is what the plan claims, not a forecast: the first three rows carry 70% of
the gap, which is the "vital few" shape the instruction asks for.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | A retried capture reuses the first order instead of writing a second | Critical | Ada | Medium | 9 Apr | 30% |
| 2 | A refund shows in the queue within two minutes of the request | Critical | Ada | Large | 15 Apr | 25% |
| 3 | The payment tests pass 20 runs in a row in CI | Critical | Avery | Medium | 12 Apr | 15% |
| 4 | Support sees the last 50 capture attempts and how each ended | Major | Ada | Small | 17 Apr | 12% |
| 5 | The order page prints the retry count beside the order id | Major | Blake | Small | 20 Apr | 10% |
| 6 | The release checklist names the two payment flags a sprint can change | Normal | Avery | Small | 23 Apr | 5% |
| 7 | The Blocked column has one rule for a row to leave it | Minor | Blake | Small | 24 Apr | 3% |

It also proposed the two halves the rows hang on:

| signals (what you would notice) | how you would notice |
| --- | --- |
| Support stops asking which order the customer means | a week of support threads holds no reply asking which order |
| A refund stops appearing twice on the board | the board's refund column is read once and no row is closed twice |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Duplicate orders per week | Support queue export | 9 | 0 | nine people a week are reconciling by hand instead of shipping |
| Median refund time | YouTrack refund tickets | 6 min | 2 min | four minutes back on every refund request |

The plan summary, as returned: *"Checkout stops losing orders when a capture is retried,
which is the one failure a customer cannot work around. You would notice it as support
no longer asking which order a payment belongs to; the number that proves it is duplicate
orders per week, nine today and zero when this lands. The row most likely to move is the
refund queue, because two minutes may need a decision from finance, not a change in the
code."*

Row 2 is then **locked** on the plan, because finance has already picked the target — a
re-draft will plan around it without re-dating it.

### Step 3

`Create goal` writes the record and runs one turn for the **goal brief** (on by default,
`One turn · what makes the rows readable`). It lands as an HTML page on the shared shelf,
named `checkout-reliability-sprint-brief.html`, and the goal page prints it in place of
the plan's summary. The page it returns:

| section | what this run puts there |
| --- | --- |
| Header | Checkout reliability sprint · due 24 Apr 2026 · 18 days · planned by Ada |
| **What this is** | three sentences: a retried capture can create a second order, a refund waits six minutes, and the payment tests fail at random, so nobody trusts a green run |
| **The impact** | the table leads: duplicate orders 9 → 0, median refund 6 min → 2 min; then the signals under a small heading, each with the rows that move it |
| **Where it starts** | `capture.cjs` writes a new order row on every attempt, the refund queue polls every three minutes, and three payment specs share one fixture that resets a clock |
| **What changes** | 1. the capture path keys on the attempt id · 2. the refund queue reads on write · 3. the payment specs own their fixtures · 4. support gets the attempt log · 5. the order page prints the retry count |
| **The plan** | seven numbered rows with due date, owner, what exists when it is done, the share of the gap, and what is lost if skipped — taken from the priority meanings, not re-judged |
| **Start here** | the three moves small enough to do today: reproduce the retry by hand, read the refund poll interval, run the payment suite 20 times locally |
| **Open decisions** | keep the old order row for audit or delete it (recommend: keep, 30 days); two minutes needs a queue change or a finance SLA (recommend: the queue) |
| **Done means** | a retried capture leaves one order, a refund shows in under two minutes for a week, and CI is green 20 times at the end of the sprint |

**A brief for each of 7 tasks** is off by default. Turned on, each row gets its own page
(`checkout-reliability-sprint-4-capture-attempts.html`), three at a time:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | A retried capture reuses the first order | **Done when**: a captured retry with the same attempt id leaves one order row, and the second response is the first response |
| 2 | A refund shows within two minutes | **Done when**: a refund requested at T appears in the queue at T+2 min, measured on the staging path, with the wait written down |
| 3 | The payment tests pass 20 runs | **Done when**: 20 consecutive CI runs are green on the same commit, and the fixture that resets a clock is gone |
| 4 | Support sees the last 50 attempts | **Done when**: a support user opens one order and reads 50 attempts with their outcome and time |
| 5 | The order page prints the retry count | **Done when**: an order captured twice shows "2 attempts" beside its id, and a single capture shows nothing |
| 6 | The release checklist names two flags | **Done when**: the checklist has a line per flag, and a release with an unknown flag is refused |
| 7 | The Blocked column has one rule | **Done when**: the board's own help text states the rule and the two columns it moves between |

### Step 4

On row 4, `⋯` → **Chat with Ada** opens the new-conversation dialog with the entity
picked and this text already in the composer — nothing has been sent yet:

```
goal: Checkout reliability sprint — due 24 Apr 2026
task #4 of 7: Support sees the last 50 capture attempts and how each ended

Let's work on this task together. Start by telling me how you'd approach it.
```

The row has no brief, so no `brief:` line appears. **Start** creates a thread in the rail
and the turn begins from that message; if the brief from step 3 had been written for this
row, the second line would have carried `brief: <artifact id>` and Ada would have opened
the page rather than re-deriving the plan. Ticking the row done, later, is one write to
one task — and `Refresh` on the goal page re-reads the plan's own numbers rather than
counting ticks by eye.
