[← Goals](../goals.md)

# Health development

A health goal is a quarter-long build: the outcome is a week that holds, and the rows are
the routines, the fallbacks and the reviews that make it hold. It is the use case that
proves the vocabulary is not about software — nothing here is a file or a screen, the
"place" is a routine or a kitchen, and the metric comes from a habit tracker rather than a
repository. The sentence names the bar (sessions per week, a bedtime, three meals) because
a goal of *"get healthier"* produces rows nobody can tick.

Nothing here is medical advice; this is a worked example of the feature.

## Prompts

- "Build a steady week by 6 July 2026: five training sessions a week, asleep by 23:00 on weeknights, and three meals a day with protein in each."
- "Run a 12-week base block by 28 June 2026: three easy runs and two strength sessions a week, no week above a 10% jump, and no missed week twice in a row."
- "Take the desk out of the back pain by 31 August 2026: one standing block every morning, two walks a day, and the two shoulder exercises five days a week."

Attach `@habitify:` so the plan can be checked against what is already tracked, and set
**Who can see it** to *Only me* unless the point is a shared household plan — a private
goal's brief stays on the personal shelf.

## Simulation

Simulated today **6 April 2026**, deadline **6 July 2026** — 13 weeks. Planned by `Avery`
on `pi`, reading **Plain**, private to its owner.

### Step 1

Title `A week that holds`. The sentence:

> Build a steady week by 6 July 2026: five training sessions a week, asleep by 23:00 on
> weeknights, and three meals a day with protein in each.

`@habitify:` is attached as context, so the digest carries three habits with their current
streaks rather than an empty planner guessing at what "training" means for this person.

### Step 2

Eight rows. Three are the bar itself, and the rest are the fallbacks that make a quarter
survive a bad week — which is the part an untrained plan always misses.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Five sessions are on the calendar for each of the next four weeks | Critical | Avery | Small | 12 Apr | 15% |
| 2 | A 20-minute session exists for the days the hour is missing | Critical | Avery | Small | 19 Apr | 15% |
| 3 | Weeknight bedtime is one time, with the phone out of the room | Critical | Avery | Small | 26 Apr | 15% |
| 4 | Three meals a day are planned a week ahead in one grocery order | Major | Avery | Medium | 3 May | 14% |
| 5 | Every meal on the plan carries a protein and its grams | Major | Avery | Medium | 10 May | 12% |
| 6 | The Sunday review reads Habitify and changes exactly one thing | Major | Avery | Small | 17 May | 10% |
| 7 | One session a week is with another person | Normal | Avery | Small | 7 Jun | 9% |
| 8 | The plan has a written version for a week that goes wrong | Minor | Avery | Small | 21 Jun | 10% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| Sunday night has five sessions in the week ahead | the week is read on Sunday and nothing has to be decided |
| The 23:00 bedtime survives a dinner out | the phone is charged outside the room on a weeknight that went late |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Training sessions per week | Habitify | 2 | 5 | three more sessions a week is the whole goal |
| Weeknights asleep by 23:00 | Habitify, weeknight habit | 1 of 5 | 4 of 5 | four nights of seven hours is the difference the sessions depend on |

Summary: *"This is a week with five sessions, one bedtime and three meals in it, repeated
for a quarter. You would notice it as Sunday no longer needing a decision; the numbers are
two sessions a week today and five, with four of five weeknights asleep by eleven. The row
most likely to miss is row 3: the bedtime is the one the day argues with, and every other
row leans on it."*

Row 3 is **locked**, because the bedtime is the constraint the rest of the quarter is
arranged around.

### Step 3

The goal brief is `a-week-that-holds-brief.html`, on the owner's personal shelf:

| section | what this run puts here |
| --- | --- |
| Header | A week that holds · due 6 Jul 2026 · 13 weeks · planned by Avery |
| **What this is** | two sessions a week and a bedtime that moves; the quarter is spent making a week that repeats rather than a hard month |
| **The impact** | sessions 2 → 5, weeknights asleep by 23:00 1 → 4 of 5, then the two signals and the rows that move them |
| **Where it starts** | Habitify shows two sessions kept per week and one weeknight habit, and the meals are decided at the moment of hunger |
| **What changes** | 1. four weeks of sessions on the calendar · 2. a 20-minute fallback · 3. one bedtime · 4. a week of meals in one order · 5. protein and grams · 6. a Sunday review · 7. one session with someone · 8. a version for a bad week |
| **The plan** | eight numbered rows with due date, owner, what exists at the end, the share of the gap, and what is lost if the row is skipped |
| **Start here** | put four weeks of sessions on the calendar, pick the bedtime and move the charger, order one week of meals |
| **Open decisions** | one bedtime for every weeknight or a later Friday (recommend: one, with Friday's session earlier instead); five sessions in four fixed slots plus one flexible (recommend: yes) |
| **Done means** | four weeks in a row with five sessions kept, four of five weeknights asleep by eleven, and three meals on every weekday |

**A brief for each of 8 tasks** is off by default. On, the one row that carries the quarter:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | Five sessions, four weeks ahead | **Done when**: four calendar weeks each hold five sessions with a time and a place |
| 2 | The 20-minute fallback | **Done when**: one written session takes 20 minutes and needs no equipment, and it is used at least once |
| 3 | One bedtime | **Done when**: the phone is outside the room on four of five weeknights, and the time is the same on each |
| 8 | A version for a bad week | **Done when**: one page says what a week with two sessions and no bedtime still keeps |

### Step 4

Row 8, `⋯` → **Chat with Avery** — the row that is a document about the plan itself:

```
goal: A week that holds — due 6 Jul 2026
task #8 of 8: The plan has a written version for a week that goes wrong

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** creates the thread. `Refresh` on the goal page reads Habitify and reports the two
comparisons — sessions this week, and weeknights asleep by eleven — and nothing else writes
a figure. A week that fails is data on the page, not a reason to rewrite the goal.
