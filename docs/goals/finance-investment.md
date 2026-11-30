[← Goals](../goals.md)

# Investment

An investment goal is an allocation written down and held: the rows are the decisions that
make the allocation true, and the metric is a comparison the person maintains by hand or
reads from a statement. Nothing in this feature places an order or fetches a price — the
numbers are whatever the person's own `GOAL.js` reads, which is why the goal is a plan and
not a trading surface.

Nothing here is investment advice; this is a worked example of the feature.

## Prompts

- "Move the portfolio to the written allocation by 30 June 2026: 70/20/10 across the three funds, one rebalancing rule, and no position above 25%."
- "Put the pension and the brokerage on one page by 31 July 2026: every account listed with its balance, one target per account, and a quarterly review that takes twenty minutes."
- "Cut the fund fees by half by 31 August 2026: every fund's fee is written beside its position, and the two expensive ones are replaced without a tax event."

The context is manual by design: attach nothing, or attach a sheet the person keeps, and
set **Who can see it** to *Only me*. Every metric in a plan like this comes back
`baseline: null` unless the person supplies the figure in the sentence or the sheet —
which is the honest answer, and the brief leads with "no number yet" plus the decision
that would create one.

## Simulation

Simulated today **6 April 2026**, deadline **30 June 2026** — 12 weeks. Planned by `Avery`
on `claude`, reading **Practitioner**, private to its owner.

### Step 1

Title `The written allocation`. The sentence:

> Move the portfolio to the written allocation by 30 June 2026: 70/20/10 across the three
> funds, one rebalancing rule, and no position above 25%.

The three numbers in the sentence are the plan's spine: a row can be checked against
70/20/10, and *"no position above 25%"* is a rule a reviewer can verify without asking what
the person meant.

### Step 2

Eight rows. The first three establish the target and the rule; the rest make it hold. Fees
and contributions are rows because an allocation drifts fastest through the money that
arrives, not the money that is already invested.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | The target allocation and its one-line reason are written down | Critical | Avery | Small | 10 Apr | 16% |
| 2 | Every current position is measured against the target | Critical | Avery | Small | 14 Apr | 16% |
| 3 | The rebalancing rule names its trigger and its date | Critical | Avery | Small | 20 Apr | 15% |
| 4 | The three funds' fees are compared and the cheaper one chosen | Major | Avery | Medium | 30 Apr | 14% |
| 5 | Contributions are split by the target instead of by hand | Major | Avery | Small | 8 May | 13% |
| 6 | Every position above 25% has a written reason or a trim | Major | Avery | Small | 22 May | 11% |
| 7 | The quarterly review is one page with its four numbers | Normal | Avery | Small | 12 Jun | 9% |
| 8 | The statements all land in one folder | Minor | Avery | Small | 26 Jun | 6% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| Contributions stop needing a spreadsheet | the split is read once from the rule and typed in |
| The quarterly review fits on one page | the page is opened, the four numbers are read, and it closes |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Positions outside their target band | Manual, quarterly | 4 | 0 | four positions decide the outcome by accident rather than on purpose |
| Weighted fund fee | Fund factsheets | 0.62% | 0.21% | two fifths of a percent a year is the largest certain cost on the page |

Summary: *"This is one allocation, written down, with a rule for when it moves. You would
notice it as contributions that no longer need a spreadsheet; the numbers are four
positions outside their band today and a weighted fee of 0.62% against 0.21%. The row most
likely to miss is row 6: trimming a position above 25% can create a tax event, and the
honest answer may be a written reason rather than a trim."*

Row 3 is **locked**: the rebalancing rule is the decision the whole goal exists to make, so
a re-plan works around its trigger rather than proposing a different one.

### Step 3

The goal brief is `the-written-allocation-brief.html`, on the personal shelf. Note what
happens to the metrics section: two of the four numbers were not supplied, so the brief
leads with *no number yet* instead of inventing one.

| section | what this run puts here |
| --- | --- |
| Header | The written allocation · due 30 Jun 2026 · 12 weeks · planned by Avery |
| **What this is** | the allocation exists in a conversation and not on paper, so every contribution and every trim is re-decided from scratch |
| **The impact** | positions outside band 4 → 0, weighted fee 0.62% → 0.21%; the tax cost of trimming is an open question, and the brief says so rather than estimating it |
| **Where it starts** | three funds and two single positions, no written target, and fees chosen when the accounts were opened |
| **What changes** | 1. the target and its reason · 2. every position measured · 3. one rule with a trigger and a date · 4. fees compared · 5. contributions split by target · 6. each oversized position resolved · 7. a one-page review · 8. statements in one folder |
| **The plan** | eight numbered rows with due date, owner, what exists at the end, the share of the gap, and the consequence from each priority |
| **Start here** | write the target and its one-line reason, list the positions with their values, read the two fund factsheets |
| **Open decisions** | trim the position above 25% or write the reason to keep it (recommend: write the reason this quarter, revisit in the review); rebalance on a date or on a band breach (recommend: date, once a year) |
| **Done means** | 70/20/10 on the page, no position above 25% without a written reason, and a review that has happened once |

**A brief for each of 8 tasks** is off by default; on, one row gets a document — the
decision the person has to make:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | The target and its reason | **Done when**: one page holds the three weights, the reason in two sentences, and the date it was agreed |
| 3 | The rebalancing rule | **Done when**: the rule names its trigger, its date, and who checks it, and can be applied in ten minutes |
| 4 | Fees compared | **Done when**: each fund's fee sits beside its position, and the two expensive ones have a named replacement or a reason to stay |
| 6 | Every position above 25% | **Done when**: each oversized position has a written reason to keep or a trim already executed |

### Step 4

Row 4, `⋯` → **Chat with Avery**:

```
goal: The written allocation — due 30 Jun 2026
task #4 of 8: The three funds' fees are compared and the cheaper one chosen

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** creates the thread. When the row is done, `Refresh` re-reads whatever the goal's
script reads — here, a hand-kept file — and reports the two comparisons. A number the
script was never given stays an em dash, which is the one thing this feature will not do
for a portfolio: guess.
