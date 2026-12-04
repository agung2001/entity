# Entity — design system (spec)

Companion to `index.html`. Diagnosis + the four ladders to add + rollout, written so `coder` can
implement without asking a question. Nothing here modifies the repo; it is a contract.

Artifact: `design/entity-design-system/index.html`

---

## 1. The five decision lines

- **Who** — a person who opened one of 22 screens to check state (what ran, what is installed, what
  is connected), and a contributor adding the 23rd screen.
- **The one action** — on every card and row: read the title, then take the single verb in the
  footer. Exactly one `.btn--primary` per view; everything else is `.btn`, `.btn--ghost` or a chip.
- **What good looks like** — (a) one card recipe serves all 52 card-ish classes; (b) no load-bearing
  text below `--fs-secondary`; (c) a new screen needs no hand-written padding, radius, shadow or
  transition; (d) `npm test` fails on a violation.
- **Constraints** — no framework, no Tailwind, no component-library dependency. Vue 3 SFCs + global
  sheets; `app.css`'s `@import` order *is* the cascade contract. Two ladders and the stylesheet-split
  rule are already enforced by `tests/unit/ui-contract.test.cjs`. Dark mode is a token override.
  Primitives are **classes**, not `<BaseButton>` wrappers.
- **Out of scope** — brand mark, accent, voxel ornament, rail structure, icon set, breakpoint
  *values* already in use on a given screen, and any screen's information architecture. This changes
  the substrate, not the layout.

Measured state (from 51 sheets / 41,393 lines): 1,533 font-size declarations of which 1,519 are on
the ladder but 65 % are ≤ 11 px and `--fs-body` has **39** uses; 18 radii (all on the ladder —
already solved); 338 distinct paddings; 95 distinct shadows; 55 input-ish selectors; 22 distinct
breakpoint widths; 7 font weights incl. 550/560; 32 CSS vars used but never declared.

---

## 2. Flow (the rollout — each phase shippable, each with a gate)

1. **Phase 0 — tokens only.** Add `--sp-*`, `--edge`, `--t-*`, `--ease`, `--e-*` to
   `tokens.css`. Change zero selectors. Extend `ui-contract.test.cjs` to assert declarations for the
   new prefixes (same shape as the existing `--r` / `--fs` ladders). Add the six breakpoints to
   `DESIGN.md` as documented constants (media queries cannot read vars).
   Gate: `npm test` — the new orphan check fails today on `--fg`, `--text`, `--panel`, `--hover`,
   `--faint`, `--warn`, `--faint`, `--md-floor`.
   Failure path: if the orphan check cannot be added without touching 288 rules, ship the ladder
   declaration check *only* and file the orphan fix separately.
2. **Phase 1 — primitives + styleguide.** New `src/styles/primitives.css`, imported immediately
   after `tokens.css` and before every surface sheet (so any surface may override). Contents:
   `.card` + `.card__*` modifiers, `.field`, `.btn` set, `.chip` set, `.row`, `.skel`.
   Add a DEV-only route `/dev/design` (`import.meta.env.DEV`) rendering every primitive in every
   state at 360 / 768 / 1280.
   Gate: open `/dev/design`; screenshot per PR. Failure path: if a surface overrides a primitive with
   `!important` anywhere, that surface is the Phase-2 first target, not a reason to change the
   primitive.
3. **Phase 2 — migrate one surface per PR**, in this order: `dashboard.css` (50 `dsh-card`) →
   `connector-page.css` (16 `cxn-card`, 22 card rules) → `cards.css` (`.card2`) →
   `artifacts-index.css` → `account-live.css` → the rest. Delete the local recipe in the same PR that
   converts the last use.
   Gate: `npm test && npm run test:smoke`, then the surface eyeballed at 360 / 768 / 1280.
4. **Phase 3 — type promotion.** Enforce "no `--fs-micro` / `--fs-meta` on load-bearing text". Only
   possible after Phase 2, because the titles are then one rule each instead of 561.
   Gate: `npm test` — new assertion rejecting `--fs-micro` inside `.btn`, `.card__title`,
   `.row__name`, `[role="tab"]`.
5. **Phase 4 — spacing + breakpoint debt as a ratchet.** Never a sweep. Current counts become a
   recorded baseline that may only fall.
   Gate: `npm test` — declaration counts may not exceed the baseline file.
   Ambiguous case: a new screen legitimately needs a new 1px offset → it uses an existing step, or
   `--sp-hair`. If neither fits, that is a proposal to change the ladder, not a raw number.

---

## 3. Anatomy

### `.card` — one recipe for 52 classes

```
.card                      border 1px var(--border); radius var(--r); background var(--bg);
                           padding var(--sp-3); display flex column; gap var(--sp-2);
                           min-width 0
  .card__head              flex; align-items flex-start; justify space-between; gap var(--sp-2)
    .card__mark            22×22, radius var(--r-xs), background var(--accent-soft) — the
                           placeholder for a brand mark or entity mark; grey block, not a logo
    .card__title           font-family var(--font); --fs-small; weight 600; letter-spacing -.01em;
                           margin 0; line-height 1.35; flex row; gap var(--sp-1)
    .chip / .chip--ok / .chip--bad / .chip--quiet   the kind, in the head, right side
  .card__meta              --fs-secondary; color var(--muted); margin 0
  .card__foot              margin-top auto; padding-top var(--sp-2);
                           border-top 1px var(--border); flex; justify space-between; gap var(--sp-2)
    .tiny                  --fs-secondary; color var(--muted)   (the timestamp)
    .btn                   the one verb
```

Modifiers, all additive — never a new radius or fill:

| Modifier | Rule |
| --- | --- |
| `.card--flat` | `background: var(--surface)` instead of `--bg` (use inside a `--bg` page; never nest two flats) |
| `.card--selectable` | `cursor: pointer`; hover sets `background: var(--surface)` |
| `.is-selected` | `border-color: var(--ink)` + `box-shadow: inset 0 0 0 1px var(--ink)` |
| `.card--denied` | `background: var(--surface-2)`; `border-style: dashed`; `color: var(--muted)` |
| `.card[aria-disabled="true"]` | `opacity: .55`; `background: var(--surface-2)`; inner `.btn` disabled |

Cards must never be an `<a>` wrapping an `<a>`; if the whole card is a link, the card is a
`<button>`/`<a>` with `display: flex` and the footer verb is the only nested interactive element —
which means the footer verb is omitted and the card itself carries the label (see §8 keyboard order).

### `.row` — the card, flattened

```
.row          display flex; align-items center; gap var(--sp-2); padding var(--sp-2);
              min-height 38px; border-bottom 1px var(--border); --fs-small
  .row__name  weight 600; flex none; ellipsis
  .row__what  flex 1; min-width 0; --fs-secondary; color var(--muted); ellipsis
  .chip       right side
.row.is-denied  repeating-linear-gradient hatch + color var(--muted)
```

`.row:last-child { border-bottom: 0 }`. Rows live inside a `var(--bg)` container with a single
`.card`-like frame; do not give each row its own border+radius (that is the "card grid that cannot be
scanned" anti-pattern).

### `.field` — replaces 55 input selectors

```
.field               display flex column; gap var(--sp-1); max-width 320px
  label              --fs-secondary; weight 500; color var(--ink-2)
  input              32px; padding 0 var(--sp-2); font inherit; --fs-small;
                     border 1px var(--edge); radius var(--r-sm); background var(--bg)
  .hint              --fs-secondary; color var(--muted)
  .err               --fs-secondary; color var(--danger); flex; gap var(--sp-1)
```

Focus: `outline: none` **only** because the ring is replaced by `box-shadow: 0 0 0 3px
var(--accent-soft)` + `border-color: var(--ink)`. Never remove the ring without both.

### `.btn` — 4 intents, 2 heights

Base is the existing one in `context.css:87-120`, with three changes: border `var(--edge)` instead of
`var(--border-strong)`, height 32px, transition `var(--t-quick) var(--ease)`. Intents:
`.btn--primary`, `.btn--ghost`, `.btn--danger`, and base (secondary). `.btn--lg` = 44px, phone only.

### `.chip` — the mono uppercase family, one tracking value

`--fs-micro`, `letter-spacing: .06em` (not the current nine values .02–.2em), `padding 2px
var(--sp-hair)`, radius `--r-xs`. Tones: `.chip--ok`, `.chip--bad`, `.chip--quiet` (replacing the
per-surface tone classes).

---

## 4. Tokens — exact values and source

Existing, from `src/styles/tokens.css:11-113` (do not change):

| Token | Light | Dark |
| --- | --- | --- |
| `--bg` | `#ffffff` | `#151411` |
| `--surface` | `#f9f8f5` | `#1d1b17` |
| `--surface-2` | `#f3f1ec` | `#27241e` |
| `--ink` | `#0a0a0a` | `#f2eee4` |
| `--ink-2` | `#3d3f42` | `#c7c2b6` |
| `--muted` | `#6b6e73` | `#948d80` |
| `--border` | `#e3e2dd` | `#33302a` |
| `--border-strong` | `#d3d1c9` | `#4c463c` |
| `--accent` | `#f8b956` | `#f8b956` |
| `--accent-soft` | `#ffeed1` | `#3a2e17` |
| `--accent-ink` | `#7a5005` | `#ffd88a` |
| `--on-accent` | `#2a2208` | `#171407` |
| `--danger` | `oklch(52% 0.19 27)` | `oklch(70% 0.17 27)` |
| `--ok-ink` | `#277544` | `#58b575` |
| `--field-edge` | `#8a7a55` | `#827a6b` |
| radii | `--r-2xs` 2 / `--r-xs` 4 / `--r-sm` 8 / `--r` 10 / `--r-md` 12 / `--r-lg` 16 / `--r-xl` 20 / `--r-pill` 999 | same |
| type | `--fs-micro` 9 / `--fs-meta` 10 / `--fs-label` 11 / `--fs-secondary` 12 / `--fs-small` 13 / `--fs-body` 14.5 / `--fs-h6` 16 / `--fs-h5` 18 / `--fs-h4` 20 / `--fs-h3` 23 / `--fs-h2` 26 / `--fs-h1` 30 | same |

**Proposed, to add to `tokens.css`:**

```css
--sp-hair: 2px; --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 20px;
--sp-6: 24px; --sp-7: 32px; --sp-8: 40px; --sp-9: 56px;

--edge: #8a8274;                 /* light — 3.80:1 on --bg, 3.58:1 on --surface */
                                 /* dark (in [data-theme='dark']) — #7a7163: 3.83:1 / 3.58:1 */

--t-quick: 120ms; --t-base: 160ms; --t-enter: 200ms; --t-slow: 280ms;
--ease: cubic-bezier(.2, .7, .3, 1);

--e-raise: 0 1px 2px rgba(10,10,10,.06);
--e-pop:   0 12px 32px rgba(10,10,10,.14), 0 2px 6px rgba(10,10,10,.06);
--e-modal: 0 28px 70px rgba(10,10,10,.16);
```

Plus, inside a `prefers-reduced-motion: reduce` block:
`:root { --t-quick: 1ms; --t-base: 1ms; --t-enter: 1ms; --t-slow: 1ms }`.

`--field-edge` (`#8a7a55`, 4.20:1) is **superseded** by `--edge`; keep the name for one release as an
alias (`--field-edge: var(--edge)`) then delete.

---

## 5. States

| Surface | State | Trigger | What the person sees |
| --- | --- | --- | --- |
| `.card` | default | — | 1px `--border`, `--bg`, radius `--r` |
| | hover | pointer over | border → `--border-strong`, `--e-raise` shadow, in `--t-base`. Fill does **not** change |
| | focus-within | any child focused | border → `--ink`, ring `0 0 0 3px var(--accent-soft)` |
| | selected | `aria-selected="true"` / `.is-selected` | border `--ink` + inset 1px `--ink` |
| | loading | data pending | same card, text replaced by `--skel` bars at the same heights; no reflow on resolve |
| | empty | collection empty | grid not rendered; a single empty state: `<b>No {noun} yet</b>` + one `.btn--primary` |
| | error | fetch failed | one inline `.err` row above the grid + one `.btn` "Try again"; never a toast for a failed page |
| | permission-denied | 403 / not a member | `.card--denied` with the reason in `.card__meta`, no footer verb |
| | long content | title/description longer than the card | title wraps to 2 lines max then ellipsis (`-webkit-line-clamp: 2`); `.card__meta` 1 line ellipsis |
| `.row` | default / hover / is-denied | as above | 38px min height; hover `--surface`; denied gets the hatch |
| `.btn` | default / hover / focus / active / disabled / loading | — | hover `--surface-2` + border `--muted`; active `translateY(1px)`; disabled `--surface-2` + `--border` + `--muted` (4.82:1, passes); loading keeps width, shows `.skel` 40×8 inside, `aria-busy="true"` |
| `.field` | default / hover / focus / error / disabled | — | focus = border `--ink` + 3px `--accent-soft` ring; error = border `--danger` + `.err` text, never red-only (icon + text) |
| any list | skeleton | initial load | `.skel` blocks, `animation: skel 1.2s ease-in-out infinite`, `none` under reduced-motion |

---

## 6. Content rules

- **Labels are sentence case**; the mono chip family is the only uppercase in the app.
- **Buttons** are verbs from the app's existing copy: `Try again`, `Cancel`, `Close`, `New entity`,
  `Erase all`, `Open`, `Save`. One word where one word is true.
- **Empty state** = a bold line + one sentence + one verb, and it names the noun:
  `No conversations yet.` / `No work matches "file"` (the app already does this in
  `ArtifactsIndexView.vue:648-670` — copy that shape, do not invent a second one).
- **Error copy** states what happened and what is safe: `Could not share <name>. Nothing was moved.`
  (existing pattern, `ArtifactDetailView.vue:729`) — never `Something went wrong`.
- **Truncation**: one line for `.card__meta` and `.row__what`; two lines for `.card__title`; the
  mono chip never truncates (short by construction).
- **Plurals**: `1 skill` / `2 skills`; counts are tabular-nums in the mono face.
- **Dates** keep the app's existing format; `12 Nov 2024` in cards, `14:32` for run times.
- No lorem ipsum, no "Sample text", no invented brand names in a mockup.

---

## 7. Responsive & motion

Six breakpoints, recorded in `DESIGN.md` (media queries cannot read custom properties):

| px | Name | What changes |
| --- | --- | --- |
| 360 | phone | `.grid3`→1 col; rails hidden, `--appbar-h` 52 / `--tabbar-h` 57 visible; controls 44px (`.btn--lg`); `.view` pad `--sp-3` |
| 620 | phone-landscape | grid 2 col; controls back to 32px |
| 820 | tablet | rail returns as overlay; `.view` pad `--sp-4` |
| 980 | laptop | rail permanent; chat split (thread + minimap) appears |
| 1120 | desktop | grid 3 col; `.view` max-width 1060px, pad 28px (unchanged) |
| 1440 | wide | nothing — the column already stops growing |

Migration of the existing 22 widths: fold 400/430 → 360, 460/480/520/560/600 → 620, 640/700/720/760 →
820, 860/880/900/940 → 980, 1024/1080 → 1120. Fold only when a sheet is already being touched.

Motion: `--t-quick` 120ms (hover/focus/colour), `--t-base` 160ms (card hover, chip, disclosure),
`--t-enter` 200ms (popover/dialog: opacity + 2px translate), `--t-slow` 280ms (drawer/scrim only).
All use `--ease`; `linear` is reserved for progress. Transform/opacity only — never `width`, `top`,
`box-shadow` on a repeating animation. Everything collapses to 1ms under `prefers-reduced-motion`,
which the app already honours in 32 places; this makes it one place.

---

## 8. Accessibility

Measured in a real browser against the computed background of each element (Chromium, `getComputedStyle` + canvas-resolved colour for the `oklch` values), not by hand:

| Pair | Ratio | Use |
| --- | --- | --- |
| `--ink` on `--bg` | 19.80:1 | body text, card title, button label |
| `--ink-2` on `--bg` | 10.56:1 | field label |
| `--ink-2` on `--surface-2` | 9.36:1 | gate/code block |
| `--muted` on `--bg` | 5.12:1 | card meta, row secondary, hints, tiny timestamps |
| `--muted` on `--surface` | 4.82:1 | meta copy on a flat card — passes, this is the floor |
| `--muted` on `--surface-2` | **4.53:1** | `.chip--quiet` — the lowest passing pair in the system; do not go below this fill |
| `--on-accent` on `--accent` | 9.07:1 | primary button label, both themes |
| `--accent-ink` on `--accent-soft` | 6.18:1 | chip label |
| `--ok-ink` on `color-mix(--ok 14%, --bg)` | 4.78:1 | `.chip--ok` "installed" |
| `--danger` on `--bg` | 6.08:1 | `.btn--danger` label, field error text |
| `--danger` on `--danger-soft` | 5.41:1 | `.chip--bad` |
| `--border` on `--bg` | **1.30:1** | decorative only — must never be the sole boundary of a control |
| `--edge` on `--bg` | **3.80:1** | control edge (WCAG 1.4.11) |
| `--edge` dark on `--bg` dark | 3.83:1 | same |

Requirements:

- Roles: a card grid is a `<ul>` of `<li>`; a `.row` list is a `<table>` when it has column meaning,
  otherwise `<ul>`; never a `div` soup.
- Each card's verb is a real `<button>` / `<a>`; the card itself is not clickable unless it is the
  only interactive thing in it (then it is a link and carries the accessible name).
- Focus order: card title → footer verb → next card. Nothing in the head is focusable except a menu
  button if one exists, and that button precedes the verb.
- `.card:focus-within` must show the ring; `:focus-visible` global rule (`tokens.css:174`) stays.
- Touch targets 44×44 on ≤ 620px — including the chip if the chip is clickable (it usually is not).
- Status is never colour-only: `.chip--ok` carries the word, `.card--denied` carries a sentence.
- The skeleton block gets `aria-hidden="true"` and the container `aria-busy="true"`; a live region
  announces the count when it resolves.

---

## 9. Acceptance

1. `tokens.css` declares `--sp-*` (10 steps), `--edge` (both themes), `--t-*` (4), `--ease`, `--e-*`
   (3), and `npm test` passes; a `var(--sp-hair)` written as `var(--sp-hiar)` fails.
2. No CSS var is used that is not declared — the count of orphans drops from **32** to **0**.
3. `/dev/design` renders `.card`, `.field`, `.btn`, `.chip`, `.row`, `.skel` in every state of §5 at
   360, 768 and 1280 px in one page, with no pointer interaction required to see a hover or focus
   state.
4. At 360 px: `.grid3` is one column, no horizontal page scroll (`document.documentElement.scrollWidth
   <= 360`), no `.card__title` is clipped, and every control is ≥ 44×44.
5. `.card` is the only rule in `primitives.css` that sets a card radius or a card padding; after
   Phase 2, `grep -c 'border-radius: var(--r' src/styles/dashboard.css` on card selectors is 0.
6. After Phase 3, `--fs-micro` appears 0 times on `.btn`, `.card__title`, `.row__name`, `[role=tab]`.
7. After Phase 3, `--fs-body` uses increase from **39** to at least one per surface (dialog bodies,
   descriptions, empty-state copy).
8. Padding declarations in `src/styles/` never increase above the recorded baseline file; the
   baseline only descends.
9. Every new `@media` uses one of the six widths in §7.
10. Contrast, verified in a rendered browser at all three widths: every text pair in §8 passes
    4.5:1 (lowest is `.chip--quiet` at 4.53:1); `--edge` on `--bg` ≥ 3.0:1 in both themes (3.80 /
    3.83); disabled `.btn` label 4.53:1.
11. No file inside a repo is modified, created or staged by the design work; no `git` command is run
    against it.

---

## 10. Open questions

1. Is `--edge` at 3.80:1 too heavy visually? Fallback `#958d7f` (3.28:1) still passes and reads
   lighter. This is the only proposal that visibly changes the app.
2. Is `.card2` (`cards.css:12`) dead? Zero Vue references — delete or migrate?
3. Should `/dev/design` ship behind a flag in production builds (screenshotable by a member) or stay
   `import.meta.env.DEV` only?
4. Is the 9px mono chip family load-bearing? Exempting it is what keeps Phase 3 small; if it counts
   as load-bearing, Phase 3 grows to ~561 sites.
5. Who reviews Phases 2's six PRs per surface? I can write the per-sheet conversion notes; the
   merges are `coder`'s.

---

> **SUPERSEDED.** This is an earlier measurement pass for the same folder. Kept for its census figures, not as a build order. The current contract is `spec.md`.
