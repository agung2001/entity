# Rosters, tables and pickers

A roster is an inventory, and this is how the app draws one. Read it before a
page grows a card grid, a `<select>`, a second copy of a mark, or a scan result
that arrives as a toast.

---

## A selector is the app's picker

Every axis a person chooses — **entity, machine, harness** — is `PickMenu`, never a
native `<select>` and never a bespoke dropdown. The picker is one control with one
set of behaviours, and a `<select>` can carry none of them. `options` is
`[{ id, label, meta, glyph }]`:

```html
<PickMenu
  class="field-select"
  head="Entity"
  icons="entity"
  :options="entityOptions"
  :model-value="entity"
  @update:model-value="entity = $event"
/>
```

- **The mark is the identity.** `icons="entity"` paints the animated `EntityMark`
  plus `moodGlyph(markFor(workspace, id, mark).mood)` on the trigger and on every
  row; `machine` and `harness` use their own brand marks. A `<select>` can only
  print a name, so two entities read as two strings.
- **It is searchable, teleported and keyboard-complete.** The menu goes to
  `<body>` so a scrolling dialog cannot clip it, flips above the trigger when the
  bottom is near, filters on every axis, and closes with the shared `Esc` stack.
- **A locked axis says it is locked** (`disabled` → lock glyph, title with the
  reason). A disabled native select says nothing.
- Filter and sort strips may stay native selects where the value is a word with
  no identity; the rule is about **choosing an entity, a machine or a harness** —
  where a person is picking a thing that has a face.

The New-thread dialog and the chat's context row are the reference
(`NewThreadDialog.vue`, `ChatView.vue`), and `forms.css` owns `.field-select`
(100 % wide, 36 px, `--border-strong`). Reuse both; do not restyle a select to
look like them.

## A destination's mark is drawn once

The rail, the phone tab bar, an empty state and a note on a page all wear the
**same** drawing, and that drawing has one definition: `src/components/NavIcon.vue`
(or `HarnessIcon` / `MachineIcon` / `VoxelMark` for their own families).

```html
<NavIcon name="goal" />    <!-- rail, tab, empty state, note -->
```

- A page that copies the glyph's `<path>`/`<circle>` markup into its template has
  created a second mark that will drift the first time either changes — and the
  empty state was the copy that stopped matching its own rail.
- The shared component is sized by the context (`svg { width; height }` in the
  surrounding block), so reuse costs no CSS.
- Add a new destination by adding one `<svg v-else-if="name === '…'">` branch to
  `NavIcon.vue`; read it from `NAV` everywhere else.

## A roster is a table, and a copy is a decision

A seven-item roster used to be a three-up card grid: about 60% of the horizontal
band empty, and a two-line description given the height of a card. A roster is an
inventory, and this repo already owns the grammar for one.

- **Draw it as a table with one bounded scroll area** (`max-height:
  min(60vh, 560px)`, sticky header, 58 px rows). A 200-item roster keeps the page
  height fixed; the box scrolls, the page does not.
- **One separator system**: no `border-bottom` on the head, `border-top` on every
  data row, `:first-child` exempt. Never both.
- **The name is the link, the row is not.** `Copy…` and `Detach` live inside the
  row, so a row-wrapping `<a>` would nest interactive elements.
- **State the count once** ("7 of 7 · 10 entities can call them"), not in the page
  head, the tab and the bar. Three counts is three chances to disagree.
- **A search field is on the page, with its shortcut from the catalog.** `/`
  focuses it through `matchesShortcut('inventory-search')` and never fires while
  the caret is in a field (`isEditable`).
- **Draw every list state**: skeleton in the real grid, empty, no-results with the
  query echoed and a way to clear it, unreadable-directory error with the raw
  reason and a retry, and the row whose folder is gone. An inventory that reports
  "0 skills" for a directory it could not read is lying.
- **A copy is a sheet, and the clash is decided before a byte moves.** Destination,
  hand-off (from → to, with file counts) and — when the name exists — Replace or
  Keep both, with the primary disabled until that choice is made. The copy is
  staged in the destination and renamed into place, so a failure leaves nothing
  behind.
- **A renamed copy renames what the skill calls itself.** `x` that landed as `x-2`
  must declare `name: x-2`, or the roster shows two identical names and the slash
  reference resolves to neither.
- **Escape is guarded while the work is in flight** (`guard: () => busy`), and the
  X, Cancel and primary all agree with it.

### A page ornament is a voxel, not an icon

A cabinet needs a mark. The overview's was four stroked squares, the skills
shelf's a hand-traced 16-cell sword — two drawings in a language the character
does not speak, in two files, each with its own keyframes.

- **Draw it the way `entityMark.js` draws a character**: hand-written masks of
  square cells on an integer grid, one flat fill per light angle (`hi` / `fc` /
  `sh`), two extrusion steps behind the face, merged into runs. No path, no
  stroke, no request.
- **One module, one component.** `src/lib/voxel.js` holds the masks and the
  markup, `VoxelMark.vue` paints one by id (`station`, `drone`, `blade`, …). A
  page picks a shape; it never re-traces one.
- **The fill is the character's own recipe** (`--mk`, mixed toward white for the
  lit edge and toward `oklch(… var(--mk-h))` for the depth steps), never a page's
  second palette. A four-grey ornament beside a `--mk` character reads as two
  species on one paper.
- **Frame the painted cells, not the field.** A station is five rows tall in a
  nine-row box; a viewBox of the whole field leaves a third of the slot empty and
  every ornament arrives as the same small smudge at card size.
- **An ornament does not animate like a character.** One glint in two hard pixel
  steps, and nothing under `prefers-reduced-motion`. No gaze, no blink, no
  requestAnimationFrame loop for a 36px drawing.

### A scan result is a fact about a row, not a notification

Workspace → Machines was a three-up gallery of `.mcard`s — a roster drawn as a
gallery, which [`common-mistakes.md`](common-mistakes.md) names as a mistake. Each
card owned five
buttons, and a scan's result arrived as a **toast**: red for eight seconds, then gone.
Two decisions the page made were therefore invisible — why a host is red, and which
machine runs the artifact sweep.

- **A row answers for itself.** Five cells, always in this order: the station's tile,
  the host, its state, its inventory, its actions. The grid depends on that order, so
  the row never reflows; assert `children.length === 5`.
- **The failure reason is a cell, not a toast.** `.mfcap .l1` carries ssh's own words
  with `data-fail="1"`, and `.l2` keeps the last known count (`kept from <date>`) so an
  unreachable host is never mistaken for an unscanned one. A toast may confirm; it may
  not be the record.
- **The control exists where the capability does.** The sweep lives on the two machines
  that can run a pass (`local`, the sync host) and reads `owner decides` on every ssh
  row — an ssh host is a run target, not a daemon. A member sees the same words as
  text, never a button that fails after a click.
- **A name wraps, a count ellipses.** An identifier clipped to `build-box-west…`
  cannot be told from `build-box-east…`, so the name track is sized by its content
  (`auto`) and wraps rather than truncating; the inventory track is the flexible one,
  because its whole string travels in `title`. Fixed tracks for the state and the
  actions, whose words are the app's own.
- **The page height is the hero plus the box.** One bounded scroller
  (`min(62vh, 620px)`), sticky desk, 60 px rows: fourteen hosts and two hundred hosts
  are the same page.
- **A gallery is not fixed by adding a column.** If a card grid cannot say what a row
  needs to say, the answer is the table, not a taller card.
- **A reading rail beside a five-column roster is a tax, not a service.** The entity
  page's rail earns its 306 px because the columns beside it are prose. A roster's
  columns are cells, and the rail took a third of the band to repeat what the hero and
  the rows already said — so its facts become a **row** above the table (`.mach-strip`,
  same `entp-facts` grammar, laid horizontally) and the table gets the whole measure.
  The rule is the shape of the neighbour: prose gets a rail, an inventory gets the band.
- **A custom property is not an inline style.** `.entp-hero` mixes its paper, its grid
  and its shadow from `--hero`; a page that renders the cabinet must publish it
  (`style="--hero: var(--accent)"`), or every `color-mix(in oklab, var(--hero) …)` is
  invalid and the hero falls back to `background: none` — a white rectangle with a
  `currentColor` border. `background: none` on a shared surface is the tell.
- **A roster with a glyph column folds the glyph into the row's first cell.** A
  30px track plus its 14px gutter is 44px of air before the name every row has to
  read; `.skt .nm` puts a skill's sigil inside the name cell for the same reason.
  Keep one flexible track that eats the spare width and three fixed ones, a uniform
  14px everywhere, and let the last label right-align over its column — that is the
  grammar both rosters use.
- **A table's columns are the reader's.** One `FLEET_COLS` declares all four with
  `min`/`max`/`base`, and `fleetTracks` writes the single template the desk and the
  cells both take. A handle lives in the desk (the one row always fully visible), is a
  real `<button>` — focusable, arrow-nudgeable, double-click resets — and sits pinned to
  its own track, because a grid places in flow and unpinned absolute children all land
  in the first free cell.
- **No column takes the whole spare track.** A count needs a reading column, not the
  widest one: an inventory handed 420px beside a 292px name is a table that looks
  broken even though nothing overflows.
- **One drawing per fact per row.** The station's tile in the first column already
  draws a machine; a server glyph beside the name is the same claim twice, one row
  down from the first.
- **`auto` and `max-content` in a table's track list resolve per row.** The desk and the
  cells below it then get different columns and the header labels run together. Use
  lengths, and cap the track whose content is bounded rather than letting a fraction
  hand it dead space.
- **A page-wide verb belongs on the second row.** `.entp-bar` is the entity page's
  top edge — way back, where you are, and the actions that belong to the whole page.
  *Reload*, *Test every host* and *Forget every fact* act on the fleet, so they go
  there, not in a card above the roster that pushes the roster down.
- **A detail shell is the parent's, and it is not re-entrant.** `WorkspaceView` already
  renders `.view.detail-view` for this tab, so the embedded page's root must not bring
  another: two nested shells inset the hero by 56px instead of 28 and put the roster on
  a different measure from the bar above it. Assert one `.detail-view`, and one child.
- **The second row shares the top bar's gutter, not the reading measure.** `.entp-bar`
  pads `0 var(--view-pad)` and centres nothing, so it bleeds the whole window and its
  first item starts exactly where the top nav's does. A page that "helpfully" centres
  its own bar on the 1180px measure puts the crumb 28px right of the nav above it — the
  one thing a second row must not do.
- **A drawing means one thing.** The Machines page shipped a table grid for *forget
  every fact* and a smaller grid for *forget this host*, a pixel apart, and two broken
  arcs for *reload*. Use the vendored set (`src/components/icons/`, rendered by
  `UiIcon.vue`), and give a fleet-wide verb a different glyph from its single-host
  counterpart — sharing one makes the bar look like it does what a row does.
- **`directory.css` hides `.entp-bar .entp-actions .btn:first-child` below 760px.**
  That is right on the entity page, whose first action duplicates *Open chat* a few
  pixels below. A page whose first action is *Reload* must override it: a hidden
  reload is a page that cannot recover from a stale read.
## A row may not be a button, and a skeleton's height is pinned

Three classes of bug, all paid for once in the automations draft and all cheaper to
recognise than to rediscover.

- **A row that contains a control is a link, not a button.** `.arow` was a
  `<button>` with a `.tmenu` button inside it. Chrome parses a nested button by
  *hoisting* the inner one out, so the DOM written is not the DOM rendered: the
  row's click target silently shrank and the menu became the row's sibling. A link
  may contain a button; a button may not.
- **A skeleton's height is pinned, never derived.** `padding: 11px 12px` and
  nothing else gave a 59 px row and a **38 px** skeleton, because a skeleton has
  one bar where a row has two lines — the table jumped when the read landed, which
  is the one thing a skeleton exists to prevent. `min-height` is on the row and
  the skeleton is measured against it.
- **`position: absolute` needs the ancestor you mean, and "the page" is not a
  box.** A toast with `right: 22px; bottom: 22px` inside a `static` `.main`
  measured the whole window instead of a corner. Two fixes, both now the rule:
  give the surface a positioned ancestor, and when the box you mean is the corner
  of the window *while the page scrolls under it*, `position: fixed` names that box
  outright rather than hoping an ancestor agrees.

**A shared class name is a shared stylesheet.** The delivery log is a `.dl`, and
`cards.css` already owns `.dl` as a two-column definition list — so its `display:
grid` and `88px 1fr` template quietly re-laid the panel out and every column
collided. Scoping a name (`.automations-page .dl`) does not win against another
sheet's *layout* declarations when they do not compete; declare the display you
mean, or pick a name. The same trap one level down: `.trgrow .b span` is a
two-line cell rule, so a hint nested inside `.b` inherited `display: block` and the
mono micro voice. A block with its own typography is a *sibling* of the cell, not a
child of it.

## Memory is notes, one fact per line

An entity's memory is its own notes on a workspace, and it is a file, not a store:
`<ws>/memories/<name>.md` is the index every turn loads, `<ws>/memories/<name>/<topic>.md`
is the detail, `<ws>/memories/<name>/archive.md` keeps what was removed. Never under
`entities/` — `entity-store.list()` reads every `.md` there as an agent.

- **One fact is one line**, `- YYYY-MM-DD <text> · from: <you|agent|learning>`, newest
  first. `memory-store.cjs` writes that line; nothing else assembles it by hand, and a
  duplicate fact is not added twice.
- **The index is capped at 200 lines when a turn loads it**, and the brief says how many
  it left out. The cap is applied on read, never on write: a fact is not deleted because
  a counter reached a number.
- **Memory is quoted as notes, never as orders.** `platform-brief.compose()` puts it after
  the workspace context and before the entity body, under `## MEMORY.md`, with the
  sentence that says it cannot override the brief, the workspace or the person. It is not
  a system prompt, and it is not a second instructions file.
- **`forget` is the only sanctioned removal**, and it archives the line word for word
  before removing it. A write from inside a turn is auto-applied — memory is the entity's
  own notes, and the consent card belongs to instructions. Forgetting from the entity page
  is the one carded memory action (`Esc` and the scrim run the same close).
- **A tidy-up proposes before it writes.** `memory-tidy.cjs` runs one one-shot and writes
  nothing during the review; `apply` re-reads the index first and refuses if it moved.
  Whatever the new index no longer carries is archived, derived from the diff rather than
  from the model's list — and a line filed into a topic file is not archived, because it
  is not gone. There is no timer: a night's run is somebody's automation calling the same
  button the page draws.
- **The section is searchable, and memory is a switch.** The filter is the shared
  `.sksearch` field with the `inventory-search` key, and it draws its no-results state
  with the query echoed. The rail's switch after *Last chat* writes `memory: off` to the
  entity file: the notes stay on disk and in the section, but later turns are not quoted
  them. `on` is the default and is spelled by the absence of the key.
- **A missing file is an empty memory, never an error.** An entity that has written nothing
  yet is the normal case, so the section says so and the brief has no section at all.
