[← Goals](../goals.md)

# Usability issue

A usability goal fixes the place where people stop, and it is the hardest kind of goal to
write honestly: the outcome is *a person finishes*, which is not something a row can
claim by itself. So the sentence names the person's stop and the proof — who gets through,
in what attempt — and the first rows produce evidence (a session replay, a list of the
three stops) before any row produces a fix. Without that ordering the plan becomes five
opinions about a button.

## Prompts

- "Stop people getting stuck on step 1 of the goal form in `@orca:acme-web` by 24 April 2026: everybody who wants a plan reaches Draft tasks on the first try, and nobody asks why the button was grey."
- "Make adding the second account obvious in `@orca:acme-web` by 30 April 2026: a person with one account signed in adds the second without opening settings, and support stops explaining it."
- "Fix the three stops in the invite flow in `@orca:acme-web` by 8 May 2026: an invited person accepts on a phone, sees why a domain is refused, and lands in the workspace they were invited to."

Attach the repository as `@orca:acme-web`. If the session replays live in a tracker or a
Drive folder, attach that too — the planner is told the connector's *read* is a data
point, and a row that names "the replay where the field is refused twice" is worth more
than a row that names a hypothesis.

## Simulation

Simulated today **6 April 2026**, deadline **24 April 2026** — 18 days. Planned by `Blake`
on `claude`, reading **Practitioner**, visible to the workspace.

### Step 1

Title `Nobody stuck on step 1`. The sentence:

> Stop people getting stuck on step 1 of the goal form in `@orca:acme-web` by 24 April
> 2026: everybody who wants a plan reaches Draft tasks on the first try, and nobody asks
> why the button was grey.

*Draft tasks* is the real button name in this flow, which is what makes the sentence
checkable: the row that follows can name the same label the app prints.

### Step 2

Seven rows, and the first one is research — but it is written as a **deliverable**, not as
an activity: *the three stops each are listed*. That is the row shape the instruction
enforces, and it is the difference between a plan that starts with evidence and one that
starts with a redesign.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Five people are watched writing a goal, and the three stops each hit are listed | Critical | Casey | Medium | 10 Apr | 20% |
| 2 | The disabled Draft tasks button says which field is missing | Critical | Blake | Small | 13 Apr | 18% |
| 3 | A refused date prints its reason beside the date field | Critical | Blake | Small | 15 Apr | 16% |
| 4 | The sentence field keeps what was typed when step 2 is reopened | Major | Blake | Small | 17 Apr | 14% |
| 5 | The deadline offers the three dates a person actually picks | Major | Blake | Small | 20 Apr | 12% |
| 6 | The reading-level cards show their effect in one example sentence each | Normal | Casey | Small | 22 Apr | 12% |
| 7 | The form's error text is one line and points at one field | Minor | Blake | Small | 24 Apr | 8% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| Nobody asks what the grey button wants | the question stops arriving in support and in the room |
| Step 1 is finished on the first try | a replay shows no third attempt at the same field |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Form restarts per goal | Session replays, weekly | 1.9 | 0.3 | two attempts per goal is a person re-deciding what they already decided |
| Sessions reaching Draft tasks | Product analytics, weekly | 62% | 90% | the plan step stops being a funnel drop |

Summary: *"Three small refusals make the first step look broken: a grey button with no
reason, a date that fails silently, and a sentence that is lost when the page is
reopened. You would notice it as the question about the grey button disappearing; the
numbers are 1.9 form restarts per goal today and 0.3 when the field explains itself. The
risk is row 1: if five sessions produce five different stops, the plan is aimed at the
wrong fix and the rest of these rows are cosmetic."*

Row 1 is **locked** so a re-plan cannot quietly drop the evidence step in favour of a
faster-looking fix.

### Step 3

The goal brief is `nobody-stuck-on-step-1-brief.html`:

| section | what this run puts here |
| --- | --- |
| Header | Nobody stuck on step 1 · due 24 Apr 2026 · 18 days · planned by Blake |
| **What this is** | a person who wants a plan cannot tell what the form is waiting for, and the two most common refusals print nothing |
| **The impact** | form restarts 1.9 → 0.3, sessions reaching Draft tasks 62% → 90%, then the signals and the rows that move them |
| **Where it starts** | `GoalCreate.vue` disables *Draft tasks* on two conditions and prints no reason; the date field validates on blur with an empty `dateWhy`; leaving step 2 clears the composer |
| **What changes** | 1. the three stops, named from real sessions · 2. one refusal line beside the button · 3. the date's reason beside the field · 4. the sentence survives the round trip · 5. three real date pills · 6. one example per level · 7. one error line, one field |
| **The plan** | seven numbered rows with owner, due date, what exists at the end, the share of the gap, and the consequence from each priority |
| **Start here** | read the two conditions that disable the button, watch one replay end to end, print the refusal beside the button |
| **Open decisions** | one refusal line under the button, or one per field plus a summary (recommend: per field, and the button repeats the first); keep the pill dates or drop them for the field alone (recommend: keep three pills, they are the fastest path) |
| **Done means** | five sessions in a row reach the plan on the first attempt, no goal is started twice for the same field, and every refusal names one field |

**A brief for each of 7 tasks** is off by default. On, the first and the fourth:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | Five sessions, three stops listed | **Done when**: each of the five sessions has a timestamp, the stop it hit, and the third attempt if there was one, on one page |
| 2 | The button says what is missing | **Done when**: with an empty date the button prints the refusal beside it and the label does not change |
| 3 | The date's reason beside the field | **Done when**: a refused date prints one sentence under the field and the field keeps its value |
| 4 | The sentence survives step 2 | **Done when**: going to step 2 and back leaves the composer's text and its tokens intact |

### Step 4

Row 4, `⋯` → **Chat with Blake** — no brief yet, so the seeder writes two lines:

```
goal: Nobody stuck on step 1 — due 24 Apr 2026
task #4 of 7: The sentence field keeps what was typed when step 2 is reopened

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** creates the thread. The row is small on purpose — this is the use case where a
plan of seven small, checkable rows beats four large ones, and where the first row is
allowed to be research *only because it names what exists afterwards*. Ticking row 1 when
the five sessions are written up is the moment the rest of the plan stops being a guess.
