[← Goals](../goals.md)

# Personal finance

Personal finance is the most literal use of the feature: the goal is a month that holds, the
rows are the accounts, the categories, the budget and the habit that keeps them current, and
the metric is a share of income. The plan earns its keep by ordering the evidence before the
decision — a budget written from the real average, not the hoped one — and by putting the one
habit that fails (the check nobody does) on the calendar with a time on it.

Nothing here is financial advice; this is a worked example of the feature.

## Prompts

- "Get three months of spending under one plan by 30 June 2026: every account in one sheet, a budget that holds for April, May and June, and 20% of income set aside before it is spent."
- "Close the subscription leak by 31 May 2026: every recurring charge has an owner and a last-used date, and the six nobody uses are cancelled."
- "Make the household one budget by 31 July 2026: both incomes in one sheet, one category list, and a ten-minute Sunday check that either of us can run."

A sheet can be attached as context if it lives in Drive; otherwise the plan is grounded in
the sentence alone, and every metric comes back `baseline: null` until the person supplies
the figure — which the brief states as a decision, not a gap to fill with a guess.

## Simulation

Simulated today **6 April 2026**, deadline **30 June 2026** — 12 weeks. Planned by `Avery`
on `codex`, reading **Plain**, private to its owner.

### Step 1

Title `One plan for three months`. The sentence:

> Get three months of spending under one plan by 30 June 2026: every account in one sheet,
> a budget that holds for April, May and June, and 20% of income set aside before it is
> spent.

Plain keeps the rows in the language of the kitchen table: no ledger jargon, no paths, and
every step something one person can do in one sitting.

### Step 2

Eight rows. The first three are the evidence and the first budget; the rest are the habit
and the exceptions.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Every account and card appears in one sheet with its balance | Critical | Avery | Small | 10 Apr | 16% |
| 2 | Three months of transactions are sorted into seven categories | Critical | Avery | Medium | 17 Apr | 16% |
| 3 | April's budget is written from the real average, not the hoped one | Critical | Avery | Small | 20 Apr | 15% |
| 4 | 20% of each payday moves out on the day it lands | Major | Avery | Small | 24 Apr | 14% |
| 5 | Every subscription has an owner and a last-used date | Major | Avery | Small | 1 May | 13% |
| 6 | May and June reuse April's sheet with one change each | Normal | Avery | Small | 1 Jun | 10% |
| 7 | The Sunday check takes ten minutes and is on the calendar | Normal | Avery | Small | 10 May | 9% |
| 8 | The plan has a version for a month with a large one-off | Minor | Avery | Small | 30 Jun | 7% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| The month is answerable without opening four apps | the question "how much is left" is answered from one sheet |
| A large purchase is decided before it happens | it is discussed against a category, not after the statement |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Categories per month | The sheet, monthly | 31 | 7 | twenty-four labels stop being a monthly sorting job |
| Income set aside before it is spent | Payday transfer | 0% | 20% | a fifth of income moves on the day, not at the end of the month |

Summary: *"This is one sheet and one habit, so the month can be answered in a minute instead
of an evening. You would notice it as not opening four apps to check a balance; the numbers
are 31 categories today and seven, and nothing set aside against 20% of each payday. The row
most likely to miss is row 7: the ten-minute check is the only row that has to keep
happening after this goal is met."*

Row 3 is **locked** once April's budget is agreed — May and June reuse it, so a re-plan may
add rows but not re-decide the baseline.

### Step 3

The goal brief is `one-plan-for-three-months-brief.html`, on the personal shelf:

| section | what this run puts here |
| --- | --- |
| Header | One plan for three months · due 30 Jun 2026 · 12 weeks · planned by Avery |
| **What this is** | four accounts and a card, each with its own month, and a budget that is re-invented every time money lands |
| **The impact** | categories 31 → 7, income set aside 0% → 20%, then the two signals and the rows that move them |
| **Where it starts** | two banks, one card and one savings account; 31 category labels grown over three years; no payday transfer |
| **What changes** | 1. one sheet · 2. seven categories from the real three months · 3. April's budget from the average · 4. the payday transfer · 5. the subscription list · 6. May and June from April's sheet · 7. the Sunday check · 8. a version for a large one-off |
| **The plan** | eight numbered rows with due date, owner, what exists at the end, the share of the gap, and what is lost if the row is skipped |
| **Start here** | list the accounts with today's balances, export three months of transactions, add up the real monthly average |
| **Open decisions** | seven categories or nine (recommend: seven — the two extra are where the month gets lost); move 20% by standing order or by hand on payday (recommend: standing order) |
| **Done means** | one sheet with every account, three months of budgets that held, and a fifth of each payday moved on the day |

**A brief for each of 8 tasks** is off by default. On, the row that decides the rest:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | Every account in one sheet | **Done when**: one sheet names every account and card with a balance dated today |
| 2 | Three months, seven categories | **Done when**: every transaction has one of the seven categories and nothing is left uncategorised |
| 3 | April's budget from the real average | **Done when**: each category's number is the three-month average, and the difference from the hoped number is written down |
| 4 | 20% on payday | **Done when**: the transfer leaves on the day the income lands, for two paydays in a row |

### Step 4

Row 5, `⋯` → **Chat with Avery**:

```
goal: One plan for three months — due 30 Jun 2026
task #5 of 8: Every subscription has an owner and a last-used date

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** creates the thread. The row is a list, and the conversation is where the list
gets argued down to six cancellations — the plan does not move on its own, and `Refresh`
reports only what the sheet it was pointed at actually says.
