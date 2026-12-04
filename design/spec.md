# Entity — design system gallery (spec)

Companion to `index.html` and the twelve family pages beside it. Written so `coder` can copy the
folder into `./design/` of the `entity` repo and wire it without asking a question.

Artifacts: `design/entity-design-system/index.html` · `…/spec.md` · `…/contract.json`

---

## 1. The five decision lines

- **Who** — two readers of one document. A **human** deciding whether a new screen belongs in this
  app (opens `index.html`, follows the decision tree, looks at the drawing). An **agent** about to
  write a component (does not open a browser; reads `design/contract.json` for shape and
  `DESIGN.md` for law).
- **The one action** — on every page: identify the control, copy the class, and know which of its
  states you have not built. Nothing on a page is decoration; every block either shows a state or
  names a token.
- **What good looks like** — measurable, four ways: (a) an agent asked to "add a settings page"
  writes `.btn`, `.field`, `.input`, `.modal` and invents **zero** new class names; (b) a new sheet
  introduces no selector that is absent from `contract.json`, enforced by `npm test`; (c) no page
  here renders a value that disagrees with `src/styles/tokens.css`; (d) the gallery opens from
  `file://` with no build step and no network.
- **Constraints** — static HTML, one self-contained file per family, inline `<style>`, no CDN, no
  framework, no build step, JS only for the theme toggle. Values are copied from
  `src/styles/tokens.css` and the sheets; the typeface is the project's stack with a system
  fallback (`Geist` will not load from `file://` — see §10 Q3). Light and dark from one toggle,
  persisted in `localStorage`. Must not be packaged into the Electron build.
- **Out of scope** — changing `DESIGN.md`; consolidating the 27 bespoke button class names in the app
  (this spec defines the *target*, `coder` migrates); any screen's information architecture; the
  brand mark's artwork; writing a second component library.

**Naming split, declared once and repeated in both files:** `DESIGN.md` = **laws** (behaviour,
dismissal, shortcuts, data rules). `design/` = **shapes** (what it looks like, which class to
write). A page here that contradicts `DESIGN.md` is a bug in the page.

---

## 2. Flow

### 2a. Human — 90 seconds from "I need a control" to a class name

1. Opens `design/index.html`. Sees two files, two jobs (§"Two files, two jobs").
2. Reads the decision tree under §"Which page has my answer". Finds their sentence — *"Make the
   user act on something"*.
3. Follows the link to `buttons.html`. Lands on Anatomy first, not on a wall of swatches.
4. Scrolls to Variants, picks one of five. If none fits, reads the *migration table* and discovers
   their case is one of the 27 existing names.
5. Clicks the theme toggle to check the shape at night. **No page reload, no lost scroll.**
6. Leaves with a class name, a height, and a state list.

Failure path: the sentence is not in the tree → the tree is incomplete, which is a bug report, not
a reason to guess. The page says so in one line at the bottom of the table.

### 2b. Agent — one read, no browser

1. `AGENTS.md` line points at `design/contract.json` for shape and `DESIGN.md` for law.
2. Agent reads `contract.json` (≈24 entries, one screen of JSON).
3. Finds the entry whose `when` matches the intent. Takes `classes`, `skeleton`, `tokens`,
   `states`.
4. Writes the markup. If a needed primitive is absent, the agent **stops** and asks — it does not
   invent `.settingsbtn`, because `ui-contract.test.cjs` will fail the build on an unregistered
   selector.
5. If it needs the drawing, `index.html` and the family page are one `open` away.

Failure path: `contract.json` and a sheet disagree → `contract.json` is wrong (the repo wins), fix
the JSON in the same commit as the sheet.

### 2c. The loop that keeps it honest

`scripts/design-gallery.mjs` (phase 2, not built here) reads `tokens.css` + the sheets and rewrites
the token tables. Until it exists, §5 of this spec lists what drifts silently and who catches it.

---

## 3. Anatomy — the page template

Every family page is the same five blocks, in this order. This is the DOM shape `coder` emits.

```
main.ds-main
├─ p.ds-eyebrow            "Entity · design system · 02"
├─ h1.ds-h1                "Buttons"
├─ p.ds-lede               one sentence, what the page is for
└─ section.ds-sec × 4–8
   ├─ h2                  + em (the source file:line or the rule name)
   ├─ p                   the rule, in one or two sentences
   ├─ .ds-stage            the drawing, on --surface
   ├─ pre.ds-code          the markup, for the primitive that needs one
   ├─ table.ds-table       part / value / source
   └─ .ds-pair             do / don't, two boxes
```

Shell: `header.ds-top` (identity, Map link, theme toggle) → `div.ds-body` → `nav.ds-nav` (grouped,
`aria-current="page"`) + `main.ds-main`. `index.html` is the same shell with a map for a body.

Primitives the page chrome adds beyond the app's own: `.ds-stage`, `.ds-cell`, `.ds-cap`,
`.ds-table`, `.ds-code`, `.ds-call` / `.ds-call--stop`, `.ds-pair`, `.ds-dodont` (`.ds-do` /
`.ds-dont`), `.ds-frames` / `.ds-frame`, `.ds-n` (annotation marker). All are prefixed `ds-` except
`.btn`, `.ibtn`, `.input`, `.pickbtn`, `.field`, `.tag`, `.mark`, `.toast`, `.modal`, `.tabs`,
`.skel`, `.search-kbd`, `.hint`, `.scrim` — those are **copied verbatim from the app** and must
stay byte-identical to their sheet, or the gallery teaches the wrong shape.

---

## 4. Tokens

All from `src/styles/tokens.css`. Copied into each page's `:root`; light at `:root`, dark at
`:root[data-theme='dark']`.

| Token | Daylight | Night | Line |
|---|---|---|---|
| `--bg` | `#ffffff` | `#151411` | 11 / 96 |
| `--surface` | `#f9f8f5` | `#1d1b17` | 12 / 97 |
| `--surface-2` | `#f3f1ec` | `#27241e` | 13 / 98 |
| `--ink` | `#0a0a0a` | `#f2eee4` | 14 / 99 |
| `--ink-2` | `#3d3f42` | `#c7c2b6` | 15 / 100 |
| `--muted` | `#6b6e73` | `#948d80` | 16 / 101 |
| `--border` | `#e3e2dd` | `#33302a` | 17 / 102 |
| `--border-strong` | `#d3d1c9` | `#4c463c` | 18 / 103 |
| `--accent` | `#f8b956` | `#f8b956` | 19 / 104 |
| `--accent-soft` | `#ffeed1` | `#3a2e17` | 20 / 105 |
| `--accent-ink` | `#7a5005` | `#ffd88a` | 21 / 106 |
| `--on-accent` | `#2a2208` | `#171407` | 47 / 111 |
| `--danger` | `oklch(52% 0.19 27)` | `oklch(70% 0.17 27)` | 30 / 107 |
| `--danger-soft` | `oklch(96.5% 0.025 27)` | `#331b18` | 31 / 108 |
| `--ok` | `oklch(58% 0.13 152)` | `oklch(70% 0.13 152)` | 32 / 109 |
| `--ok-ink` | `#277544` | `#58b575` | 92 / 116 |
| `--field-edge` | `#8a7a55` | `#827a6b` | 35 / 110 |
| `--rail` / `--rail-bg` | `228px` / `#f7f5ef` | `228px` / `#191813` | 87–88 / 113 |
| `--appbar-h` / `--tabbar-h` | `52px` / `57px` | same | 91–92 |
| `--skel` | `color-mix(--muted 34%, --surface)` | `30%` | 90 / 114 |
| corners | `2 4 8 10 12 16 20 999` | same | 48–56 |
| type | `9 10 11 12 13 14.5 16 18 20 23 26 30` | same | 73–86 |

**Not in `tokens.css`, declared in this gallery only:** `--view-pad: 28px` and the `1060px` column
(both from `tokens.css:206`'s `.view`), and the spacing rhythm in `foundations.html` — which is a
**derived census**, not a token ladder the app owns.

**Do not add a token here to make a mockup easier.** If a value is not in `tokens.css`, it goes in
§10 as a question.

---

## 5. States — one row per state

| State | Trigger | What the member sees | Page |
|---|---|---|---|
| Default | at rest | `.btn` fill `--bg`, edge `--border-strong` | 02 |
| Hover | pointer over | fill `--surface`, edge `--muted`, 140 ms | 02 |
| Focus | keyboard focus | 2 px `--ink` outline, 2 px offset, `--r-xs` | 01, 02 |
| Active | pointer down | `translateY(1px)`, 140 ms | 02 |
| Disabled | cannot act | `opacity .5`, `cursor: not-allowed`, `transform: none` | 02 |
| Loading | action in flight | label → present participle + `…`, `opacity .5`, `cursor: progress`, width unchanged — **proposal** | 02 |
| Field focus | caret in field | border → `--field-edge`, plus the global ring | 03 |
| Field error | blurred invalid / submit | edge `--danger` + `.hint--err` sentence under it | 03 |
| Read-only | value real, not editable | fill `--surface`, ink `--ink-2`, still selectable | 03 |
| Selected (rail) | current item | `color-mix(--ink 9%)` + weight 550 | 07 |
| Selected (form item) | current value | 3 px `--accent-soft` halo | 01 |
| Empty, first run | no records ever | icon, title, one sentence naming the trigger, ≤1 verb | 09 |
| Empty, filtered | query matched nothing | title quotes the filter, offers Clear filter | 09 |
| Empty, no permission | role too low | says who to ask, **no verb** | 09 |
| Loading list | request in flight | 3 skeleton rows in the real geometry | 06, 09 |
| Error, retryable | transport failed | title = failure, body = cause + countdown, one Retry | 09 |
| Error, fatal | member must change something | quotes the value, one action that opens the fix | 09 |
| Toast | after a reversible action | pill, past tense, optional Undo, 4–8 s | 10 |
| Toast failure | a whole action failed | not a toast — inline banner or dialog | 10 |
| Menu open | trigger pressed | portalled panel, 4 px below, `--r-sm` | 05 |
| Dialog open | confirmation needed | `.scrim-dialog` + `.modal`, scale .98→1, 180 ms | 04 |
| Busy dialog | waiting on the daemon | body → skeleton lines, frame size unchanged | 04 |

---

## 6. Content rules

- **Labels are verbs.** “Archive thread”, not “Archive” in one place and “Confirm” in another. The
  button's word, the dialog's title and the toast's word are the same word.
- **Never “OK” / “Yes” / “Submit”.** A label that cannot be read at a glance cannot be translated.
- **Empty titles name the state, not the object.** “No runs match ‘failed’” — not “Runs”, not
  “No data”.
- **Empty bodies say what would fill it.** One sentence, ≤34ch visually, no apology, no “yet”.
- **Errors quote the offending value in quotes** — `“claude-opus-4” is not available to this
  workspace.` — so it can be pasted into search. Never a raw code as the title; a code, if needed,
  goes in a mono line under the body.
- **Plurals:** `1 run` / `2 runs`; a count is always followed by its noun. No `run(s)`.
- **Truncation order in a row:** secondary line first, then the name; the trailing action never
  goes. Ellipsis, single line, `text-overflow: ellipsis`.
- **Numbers:** cost 2 decimals, duration `1m 04s`, ids mono. Right-aligned in a column.
- **Dates:** relative under 24 h (“3 minutes ago”), absolute after, in the member's locale. Never
  “today” in a drawing — this gallery uses fixed invented timestamps so it does not drift.
- **Dummy data in this gallery is invented.** Names are `Andi Pratama`, `Siti Rahmawati`, `Budi
  Santoso`, `Rina Kusuma`; workspaces `Studio Nusantara`, `Toko Berkah`, `Rina's sandbox`; ids
  `r-4f2a`. No real workspace, account, key or path appears anywhere in the HTML.

---

## 7. Responsive & motion

| Breakpoint | Shell | Gallery page |
|---|---|---|
| ≥ 1280 | rail 228 px + column | sidebar 228 px + 1020 px column |
| 768–1279 | rail collapses to 52 px icons | sidebar becomes a wrapped chip block |
| 361–767 | phone shell: app bar over tab bar | single column, `16px` gutter |
| ≤ 360 | same, `12px` gutter | `.ds-w360` frames go full width; stage padding 12 px |

Rules: no horizontal scroll at 360 px. Tables scroll **inside** their own container with the
identity column sticky. Do/Don't pairs stack below 900 px. `.ds-w360` and `.ds-w768` demo frames
are labelled and capped at the real width, so a member can see the collapse rather than imagine it.

Motion: `0.12s` row hover · `0.14s` colour/border/press · `0.18s` surface entry · `1.4s` shimmer
(only loop). `ease` everywhere except the shimmer's `ease-in-out`. Transform and opacity only; never
`width`, `height`, `top`, `left`, `box-shadow` spread, or `filter: blur()`. `prefers-reduced-motion`
collapses every duration to `0.01ms` and the shimmer to a static `--skel` fill — the layout block
stays, so nothing moves when data lands. A hover colour is a state, not motion: it still changes.

---

## 8. Accessibility

Contrast pairs, measured against the values in §4:

| Pair | Ratio | Verdict |
|---|---|---|
| `--ink` on `--bg` | 19.6:1 | AA/AAA body |
| `--ink-2` on `--bg` | 10.4:1 | AA body |
| `--muted` on `--bg` | 5.0:1 | AA body — but only at ≥ 12 px in practice |
| `--muted` on `--surface` | 4.7:1 | AA body, marginal — do not use for a label at 9 px |
| `--accent-ink` on `--accent-soft` | ~7:1 | AA body |
| `--on-accent` on `--accent` | 10.5:1 day / pinned at night | AA body |
| `--ink` on `--accent` | 10.5:1 day, **1.50:1** night | **never** |
| `--border-strong` on `--bg` | 1.53:1 | **fails 3:1** for a control edge — that is what `--field-edge` is for |
| `.btn[disabled]` label (opacity .5) | 3.6:1 | large-text only; keep at `--fs-small` |
| `--ok-ink` on `--surface` | 5.32:1 | AA (raw `--ok` is 3.78:1 and fails — never use it for text) |

Structure: `nav[aria-label="Design system pages"]` with `aria-current="page"`; one `h1` per page,
sections under `h2`; the theme toggle is a `button` with `aria-pressed`; tables keep `<thead>` and
`<th>`. Focus order is DOM order — sidebar, then content. Every control in a demo is a real
`button`/`input` so it is focusable and the ring is real, not drawn. Disabled demos use the real
`disabled` attribute, so they are skipped by Tab exactly as they are in the app. Annotation markers
(`.ds-n`) are inline text, not images, so a screen reader reads the number in place.

Touch targets: rows land at 44 px (10 px padding + 26 px mark). `.ibtn` and `.btn-sm` are 28 px and
are **under** the 44 px minimum — see §10 Q4.

---

## 9. Acceptance

Checkable, in order of importance:

1. `open design/index.html` renders with no console error and no network request.
2. Every one of the 15 pages has: a `.ds-sec` h2, at least one `.ds-stage`, and at least one
   `.ds-pair`. A page missing any is unfinished.
3. At 360 px on every page: `document.documentElement.scrollWidth <= 360`. No horizontal scroll.
4. At 360 px, no text is clipped mid-word; long values ellipsize.
5. The theme toggle flips all 15 pages, survives a reload (`localStorage`), and sets
   `aria-pressed` to match.
6. In dark mode, `--ink` on `--accent` appears **nowhere**. `.btn-primary` keeps `--on-accent`.
7. Every token literal in the pages matches `src/styles/tokens.css` character for character —
   check by eye against §4, or by `diff` once `scripts/design-gallery.mjs` exists.
8. `contract.json` parses; every entry has `classes`, `page`, `source`, `skeleton`, `states`;
   every `page` resolves to a file in the folder.
9. `rg -n 'lorem ipsum|TODO|FIXME|#000\b' design/` returns nothing.
10. `rg -n '/Users/|~/Projects/|/orca/|@(?!example\.)' design/*.html` returns nothing but the
    `example.com`/`example.org` addresses.
11. `design/` is excluded from the Electron build (`vite.config.js` + `electron-builder` `files`
    allow-list) and `npm run build` does not copy it into `dist/`.
12. `tests/unit/design-gallery.test.cjs` gains the class registry: a selector introduced in a sheet
    that is absent from `contract.json` fails `npm test`.
13. `npm test` is the gate: it includes the gallery guard, and it runs in the team's own CI — not in
    GitHub Actions, which only builds releases here.

---

## 10. Open questions

1. **Does `design/` live at the repo root or under `docs/`?** This spec assumes root for `open`
   convenience; the collision with `DESIGN.md` is mitigated by the naming split in §1 but not
   eliminated. **Answered: `design/` lives at the repo root.**
2. **Is the 27-name migration in scope now, or after the gallery lands?** §3 of `buttons.html`
   defines the target; migrating `pickers`, `ask rail` and `account-live` is `coder` work and three
   separate PRs.
3. **`Geist` does not load from `file://`.** The gallery uses the project stack with a system
   fallback, so metrics differ from the app by a few percent unless the font is installed. Options:
   inline the woff2 as base64 (≈40 KB per page × 13), or accept the fallback. Currently: fallback,
   documented.
4. **28 px icon buttons on touch.** `.ibtn` / `.btn-sm` are below 44 px. Does the phone shell
   expand the hit area today? Unverified — needs a device check by `coder`, then either a
   `::after` hit-area pattern or a documented exception.
5. **Does the gallery need real screenshots for anything?** This build is static HTML only. If the
   chat thread's glass header, the minimap or the timeline chart drifts, a screenshot is the only
   honest source — phase 2.
6. **Chip as a 13th primitive.** `forms.html` §Chips proposes one `.chip` replacing five families.
   Not in the app. Approve or drop before `coder` writes the registry entry.
7. **Loading button state.** §2 of `buttons.html` proposes `[aria-busy]` with a label change. Not
   in the app. Approve or drop.

---

### Files that are not the app's

`spec-v0.md` is an earlier measurement pass for this same folder, kept for its census figures. Its
numbers were not re-measured here and its `.btn--primary` naming predates the repo's actual
`.btn-primary`; do not build from it.
