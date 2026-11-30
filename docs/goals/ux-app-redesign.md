[← Goals](../goals.md)

# App redesign (UI improvement)

A redesign goal is about a product property, not a feature: one spacing scale, one row
height, every screen holding at 430 px. The sentence names the property and the size at
which it has to hold; the rows are the screens and the tokens that change. This is the use
case where step 3 does the most work, because the goal brief carries a **mockup**: the
screens are drawn in HTML and CSS inside the page, at the page's own palette, rather than
described in a paragraph.

## Prompts

- "Make the workspace rail and the goal page read as one product in `@orca:acme-web` by 15 May 2026: one spacing scale, one row height, and every screen holds at 430 px."
- "Bring the settings pages onto the design tokens in `@orca:acme-web` by 22 May 2026: no screen has a colour the tokens do not name, and the two button styles become one."
- "Give the empty states a voice in `@orca:acme-web` by 29 May 2026: each one says what fills it in one sentence, and none of them is a grey box with a plus."

Attach `@orca:acme-web` for the screens and, when the design system lives in its own
project, `@orca:scope-shelf` too — naming both is how the planner gets to compare cadences
instead of describing one in isolation. Set **How it reads** to `Practitioner`: the rows
then name the specific value that is wrong (`240px` vs `236px`), which is what a redesign
row is worth reading.

## Simulation

Simulated today **6 April 2026**, deadline **15 May 2026** — 39 days. Planned by `Blake`
on `claude`, reading **Practitioner**, visible to the workspace.

### Step 1

Title `One product, one scale`. The sentence:

> Make the workspace rail and the goal page read as one product in `@orca:acme-web` by 15
> May 2026: one spacing scale, one row height, and every screen holds at 430 px.

`@orca:acme-web` is in the sentence, so the digest carries its file tree and its
`README`; the planner sees `src/components/` and `src/views/` as separate folders rather
than one alphabetical cut.

### Step 2

Eight rows. The first four carry 63% of the gap, and the last three are consistency work —
the shape the instruction asks for, not an even spread.

| # | Task | Priority | Entity | Effort | Due | Closes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | The rail is one width on every screen | Critical | Blake | Small | 10 Apr | 18% |
| 2 | Row height is one number across rail, list and settings | Critical | Blake | Medium | 14 Apr | 16% |
| 3 | The goal page holds at 430 px with no horizontal scroll | Critical | Blake | Medium | 20 Apr | 15% |
| 4 | Spacing comes from five tokens instead of 23 values | Major | Ada | Medium | 24 Apr | 14% |
| 5 | The two button styles collapse into one action row | Major | Blake | Small | 28 Apr | 12% |
| 6 | Every empty state says what fills it, in one sentence | Normal | Casey | Small | 4 May | 10% |
| 7 | The focus ring is visible on every interactive row | Normal | Blake | Small | 8 May | 9% |
| 8 | The mark's motion runs once on open and stops | Minor | Blake | Small | 13 May | 6% |

| signals (what you would notice) | how you would notice |
| --- | --- |
| Screenshots of two pages stop looking like two products | the two are put side by side and the eye stops catching a jump |
| Nobody asks which width is right | the question stops appearing in review threads |

| metric | from | today | target | note |
| --- | --- | --- | --- | --- |
| Width and spacing values in the stylesheets | `grep` over `src/` | 23 | 5 | eighteen values stop being a decision every screen re-makes |
| Screens with horizontal scroll at 430 px | 430 px run over six routes | 6 | 0 | a phone stops being a second-class way in |

Summary: *"This is one scale applied to two surfaces, so the app stops looking like two
teams built it. You would notice it as screenshots that sit side by side without a jump;
the numbers are 23 spacing values down to five, and six screens that stop scrolling
sideways on a phone. The row most likely to miss is row 3, because the goal page's table
is wider than the viewport by construction and will need a real small-screen layout, not a
narrower one."*

Row 4 is **locked**: the five tokens are already agreed with the design system, so a
re-plan works around that list rather than proposing a sixth.

### Step 3

The goal brief is written on create, one turn, and lands as
`one-product-one-scale-brief.html`. Because the work is visual, the page carries a
**mockup** section between *What changes* and *The plan*:

| section | what this run puts here |
| --- | --- |
| Header | One product, one scale · due 15 May 2026 · 39 days · planned by Blake |
| **What this is** | the rail and the goal page were built four months apart and every screen since has picked its own numbers |
| **The impact** | 23 → 5 values, 6 → 0 screens scrolling at 430 px, then the two signals and the rows that move them |
| **Where it starts** | the rail sets `width: 240px` in one place and `236px` in another, row height is `32`, `34` and `2.125rem` across three lists, and the goal table has a fixed `760px` measure |
| **What changes** | 1. one rail width from one token · 2. one row height · 3. the goal table stacks below 560 px · 4. five spacing tokens · 5. one action row · 6. written empty states · 7. a visible focus ring · 8. one motion on open |
| **Mockup** | three drawn screens — the rail at 240 px with its rows at one height, the goal page at 430 px with the table stacked, and the empty state in words — with the page's palette, an icon per heading, and one staggered rise on load that is off under `prefers-reduced-motion` |
| **The plan** | eight numbered rows with due date, owner, what exists when it is done, the share of the gap, and what is lost if skipped |
| **Start here** | read the two rail widths, set the row-height token and apply it to the list, take a 430 px screenshot of the goal page |
| **Open decisions** | five spacing tokens with a 4 px base, or six with a 2 px step for dense rows (recommend: five, and let dense rows use the small end); does the mark keep its motion at all (recommend: keep one gesture, once) |
| **Done means** | one rail width, one row height, no horizontal scroll at 430 px on six routes, and five spacing values in the stylesheets |

**A brief for each of 8 tasks** is off by default; on, the three screen rows get a page
that draws the screen it is about:

| # | Row | What the task brief opens with |
| --- | --- | --- |
| 1 | The rail is one width | **Done when**: one token sets the rail's width, and the 236 px rule is deleted, with both screens measured |
| 2 | Row height is one number | **Done when**: rail, list and settings rows resolve to the same height at 100% zoom, shown as a screenshot |
| 3 | The goal page holds at 430 px | **Done when**: the goal page loads at 430 px with no horizontal scroll and the table stacks with its numbers readable |
| 5 | One action row | **Done when**: a screen with two primary buttons has one, and the second is a link or a menu item |
| 6 | Empty states in words | **Done when**: each of the six empty states names what fills it, and none reads "nothing here" |

### Step 4

Row 3, `⋯` → **Chat with Blake**, with the brief linked so the conversation starts from the
drawn screen rather than from a description of it:

```
goal: One product, one scale — due 15 May 2026
task #3 of 8: The goal page holds at 430 px with no horizontal scroll
brief: 8a24be02-…

Let's work on this task together. Start by telling me how you'd approach it.
```

**Start** creates the thread. The row's `token` names the stylesheet it came from, so the
conversation and the plan point at the same file — and because the goal's level is
Practitioner, any brief written later for this row names the value that is wrong, not the
feeling that it is wrong.
