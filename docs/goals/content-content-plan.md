[← Goals](../goals.md)

# Content plan

A content plan is a goal whose rows are artefacts: a brief, a calendar entry, a draft, an
SEO line, a cover. The sentence names the month's output and the one quality bar, and the
plan is only useful if every row ends in a file somebody can read — "write the posts" is a
heading, "eight briefs with a reader and a takeaway each" is a row. The context is a Drive
folder of drafts and, when a channel is involved, its connector.

## Prompts

- "Publish the April launch month for the acme blog by 30 April 2026: eight posts scheduled, one newsletter, and every post's SEO title and description written."
- "Fill the Q2 series on `@drive:` by 15 May 2026: six posts on one theme, each with a cover at the blog's one size, and the series page linking all six."
- "Keep the changelog monthly in `@orca:acme-web` by 30 June 2026: a post on the first working day of each month, written from the merged pull requests and scheduled a week ahead."

Attach the drafts folder from the composer's `@` menu (Google Drive). Set **How it reads**
to `Plain` for a plan an outside writer will follow: no paths, no numbers that are not the
point, and every step something one person can do in one sitting.

## Simulation

Simulated today **6 April 2026**, deadline **30 April 2026** — 24 days. Planned by `Casey`
on `gemini`, reading **Plain**, visible to the workspace.

### Step 1

Title `April launch month`. The sentence:

> Publish the April launch month for the acme blog by 30 April 2026: eight posts scheduled,
> one newsletter, and every post's SEO title and description written.

Plain is the deliberate choice here: the plan will be executed by a writer who is new to
the workspace, and the rows have to say where to do the work rather than what the data
model is.

### Step 2

Eight rows, each ending in a file or a scheduled date. The first three carry 51% of the gap.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Eight post briefs are written, each with its reader and one takeaway | Critical | Casey | Medium | 9 Apr | 18% |
| 2 | The publishing calendar holds the eight dates and their owners | Critical | Casey | Small | 10 Apr | 15% |
| 3 | The launch post is drafted, edited and scheduled for 14 April | Critical | Casey | Large | 13 Apr | 18% |
| 4 | Every post has an SEO title under 60 characters and a description under 155 | Major | Casey | Medium | 20 Apr | 14% |
| 5 | Every post has a cover at the blog's one size | Major | Blake | Medium | 24 Apr | 12% |
| 6 | The newsletter's four sections are drafted from the posts | Major | Casey | Medium | 27 Apr | 10% |
| 7 | The three evergreen posts become threads the week after they publish | Normal | Casey | Small | 29 Apr | 8% |
| 8 | The style sheet lists the six words this launch does not use | Minor | Casey | Small | 30 Apr | 5% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| A post is published on its date without a reminder | the calendar row is opened once and closes |
| Nobody rewrites a post's opening paragraph in review | the review comment is about a fact, not a rewrite |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Posts published per month | Drive folder, dated filenames | 2 | 8 | six more posts a month out of the same hands |
| Days a draft sits in review | Drive folder's last-modified dates | 9 | 2 | a week of waiting is what makes a month slip |

Summary: *"This is a month of publishing that happens on its dates, not a bigger content
strategy. You would notice it as posts going out without a reminder; the numbers are two
posts a month today and eight at the end, with review dropping from nine days to two. The
row most likely to miss is row 3: the launch post is the only row that needs a real
argument, and it lands earliest."*

Row 1 is **locked** once the eight briefs are agreed — the rest of the month is written
from that list, so a re-plan may re-date the writing but not reopen what the eight posts
are.

### Step 3

The goal brief is `april-launch-month-brief.html`:

| section | what this run puts here |
| --- | --- |
| Header | April launch month · due 30 Apr 2026 · 24 days · planned by Casey |
| **What this is** | the blog publishes when somebody remembers; this month has eight dated posts, a newsletter, and one place that says what each post is for |
| **The impact** | posts per month 2 → 8, days in review 9 → 2, then the two signals and the rows that move them |
| **Where it starts** | the Drive folder holds four undated drafts, the blog's calendar is empty, and no post has a description written before publishing |
| **What changes** | 1. eight briefs · 2. a dated calendar · 3. the launch post · 4. SEO lines · 5. covers at one size · 6. the newsletter's four sections · 7. three threads · 8. the style sheet's six words |
| **The plan** | eight numbered rows with due date, owner, what exists at the end, the share of the gap, and what is lost if skipped |
| **Start here** | pick the eight titles (an hour), put the eight dates in the calendar, write the launch brief |
| **Open decisions** | eight posts or six and a longer launch piece (recommend: eight, the series is the month); one newsletter in the last week, or two shorter ones (recommend: one) |
| **Done means** | eight posts published on their dates, one newsletter sent, and every post carrying its SEO title and description |

**A brief for each of 8 tasks** is off by default — writing eight documents for eight
pages would cost more than the posts. Turned on for the one row that needs it:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | Eight briefs, one takeaway each | **Done when**: each brief names its reader, its one takeaway, and the two or three facts it will use |
| 3 | The launch post | **Done when**: the post is 900–1,200 words, has been edited by a second reader, and is scheduled for 14 April |
| 6 | The newsletter's four sections | **Done when**: four sections exist, each pointing at one published post, and the send is scheduled |

### Step 4

Row 3, `⋯` → **Chat with Casey** — the row that needs the argument, not the calendar:

```
goal: April launch month — due 30 Apr 2026
task #3 of 8: The launch post is drafted, edited and scheduled for 14 April

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** creates the thread, and because the goal reads at Plain, everything written from
it — the brief, and any later rewrite — skips the file paths and the tooling and says
*where to do it* instead. A writer who joins in June can read the same goal and the same
brief and know what 14 April was for.
