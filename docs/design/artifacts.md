# The shelf, artifacts and backups

Every file a turn saves: how the shelf groups it into works, how one page reads it,
why its bytes are a version, and what a backup is allowed to contain.

---

## The shelf is a page of folders, and the rail is still the list

The artifact rail answers *which file*. It cannot answer *which folder*, and that
is the question somebody who just finished a mockup actually has: they remember
the shot, not the name of the png inside it. `/w/:workspace/artifacts` is that
page, and it is a second view of the same rows rather than a second store.

- **A work is derived, never stored.** `src/lib/artifact-works.js` groups the
  rows `artifact.list` already returns, by the folders their ids sit in. A folder
  is a work when it holds a document (`.md`, `.html`, `.htm`, `.mjs`, `.cjs`,
  `.css`) or, with no children, a batch of images; a qualifying ancestor takes
  the folder below it, and every remaining row is a *loose* file. It is pure ESM
  with no Vue, no DOM and no imports, so `tests/unit/artifacts-index.test.cjs`
  holds the rule and the page cannot drift from it. Nothing is written to make a
  card, so an upload is a card after one read and a migration is never needed.
- **A cover is a real file, ranked, and never invented.** `cover.png` beats
  `preview.png` beats a numbered shot beats any other image; only rasters under
  900 KB qualify, because a 4 MB screenshot is a card that stutters the grid. A
  work with no shot draws its dominant extension instead of a grey rectangle —
  an absence drawn as an absence.
- **The counts are one partition, and they add up.** `Files`, `Works`, `Loose`,
  the meter's `73 / 94` and every type pill come from the same pass, so the
  pills always sum to the file count. A bucket's count and the filter it runs are
  the same function (`typeOf`), or the number and the list disagree in the one
  place a person is checking.
- **The cards are why this page exists, so the shot is the card.** A 16:10 crop,
  `object-fit: cover` with `object-position: top left` — every capture's identity
  is its top-left corner (breadcrumb, title, first row). One
  `repeat(auto-fill, minmax(298px, 1fr))` at a 14px gap, and the aspect ratio is
  fixed before the image arrives, so a lazy cover never reflows the grid.
- **`Esc` closes the opened work before it leaves the page.** One window listener
  owns the two keys this page has (`inventory-search` from the catalog, and
  `Escape`), and it defers to `dialogDepth()` so a dialog's Escape is still the
  dialog's.
- **The page arrives with the shelf beside it, and the heading opens the page.**
  `RailContext`'s `section` is a route→section map with an `overview` default,
  so a *page* route it does not name silently falls through: `/w/:ws/artifacts`
  listed the machines next to the shelf. Any route that belongs to a section
  goes in that map (`artifact` **and** `artifacts`), and a section that has a
  page carries `to` — its `h2` wraps a `.rail-t2-title` button, so the heading
  that names the page is the way to it instead of a dead end. `AppRail`'s
  `SECTION_TITLES` gets the same name, or the collapsed rail calls the page
  *Configurations*.
- **Reveal is a file verb, so it lives on the opened work.** `artifact.reveal`
  refuses a directory (`That artifact is not a file.`) and there is no directory
  reveal in the call table. The button reveals the deepest row whose own
  `dirname` is the work, falls back to the work's cover, and is omitted entirely
  when the work has neither — a disabled button for a thing that cannot happen is
  furniture.

## Two shelves, two jobs — one tab each, one URL

Artifacts became personal-first, and the settings card did not follow: a personal
file count sat beside a workspace-wide threshold, and the erase section offered
three buttons for two different populations stacked in one column.

- **A rule belongs to the population it governs.** ①/②, the cadence, the
  protections and the one machine that runs the pass are the **shared** shelf's —
  they are workspace configuration every clone reads. Your personal shelf has no
  rule at all: nothing sweeps it, nothing syncs it, and sharing a file is what
  hands it to the rule above. So the card answers one shelf at a time.
- **The tab is the page's own grammar.** The switch is `.sk-tabs` (the app's tab
  look), *inside* the card it belongs to — not a second page and not a second
  navigation.
- **One URL, two axes.** A link into this page keeps `?tab=artifacts`; the shelf
  is `&shelf=personal`, and the default (`shared`) drops the parameter instead of
  spelling out a default. `router.replace`, because a tab is a place — Back
  leaves the page rather than walking through every shelf someone tried.
- **The rule must not leak.** A chart, a threshold and a cadence over a shelf that
  has none is three lies in a row; the personal tab renders none of them and says
  in its own sentence why.
- **The destructive action follows the shelf too.** Shared shows *Erase shared*,
  personal shows *Erase personal*, and *Erase all* stays on both — it is the one
  button whose scope is both populations, and its copy says so.

## An artifact is a file with the chat's bar, not a card in a page

The artifact detail page is a full-height surface with its own scroll. It uses
the chat header recipe rather than a floating rounded card.

- `.artifact-bar` is absolute glass over `.artifact-scroll`. The bar carries
  three text lines and is taller than 56px, so the view measures its **border
  box** into `--abar-h`; the scroll and the media stage reserve that, never a
  hard-coded number.
- A **Markdown** artifact opens in `MarkdownEditor` as the document itself:
  `.artifact-scroll--document` removes the frame and the bottom padding, and the
  editor fills the column under the bar. A short document must not leave a white
  strip below the editor. Save writes back to the same id through
  `artifact.writeText` — `saveText` allocates a new name and is only for derived
  exports. `save` is in the shortcut catalog, and the Save button **appears**
  (`.btn-ink`, with its keycap) only while the draft is dirty: a button that is
  born `:disabled` and becomes true after one keystroke is furniture, and
  `.artifact-unsaved` in the meta line already says the state in words.
- **A document has a measure, and it is the text's, not the surface's.** Markdown
  prose is set at **34em** — `max-width: 34em; margin-inline: auto` on the
  editor's `.ProseMirror` host, 34 × 14.5 px = **493 px**, about **68
  characters** — because the full 1 120 px column set a note across ~150
  characters, and a paragraph is read by turning the head rather than the eye.
  The scroller around the column keeps its own padding and the whole width, so a
  short document still leaves no strip below it. `Source` keeps the full width
  and its own horizontal scroll: code has long lines and a 493 px column would be
  a lie. The rail takes width from the page, never from the text — the column
  re-centres and keeps every pixel.
- **One toolbar row per page.** The document's `Editor` / `Source` switch is the
  same `.artifact-mode` control in `.artifact-bar` that a rendered page has
  always used for `Preview` / `Source`, and this page mounts the editor with
  `:bar="false"`. The `.md-bar` row it used to draw 44 px under the glass bar was
  a second toolbar for one decision — and the word count it carried is a
  `Reading` fact in the rail. The component keeps its own bar for the two hosts
  that are a field inside a page (`AutomationView`'s prompt, an entity's
  Instructions), so those pages are untouched.
- **The details rail is the chat's metadata drawer, reused.** The same
  `thread-metadata.css` sheet and the same `.tmeta` rows, beside the page instead
  of beside a transcript — every value is a field `artifact.list` or the read
  already carries, so there is no second store. It is open by default for a
  document or a page and **closed for media** (a screenshot is opened to be
  looked at), closed below 1 040 px, and `Esc` closes it through
  `useDialogDismiss` — the one stack peels a popover, then a menu, then the rail.
  Only the width is this page's (300 px, 268 below 1 260 px; the chat keeps its
  322), and the page publishes it as `--rail-w` so the HTML preview's fixed
  annotate dock sits inside the page area and never over the rail.
- **Hand-offs belong in the rail, and a capability the file lacks is absent, not
  disabled.** `Reveal in Finder` / `Show in folder`, `Open in VS Code`, `Open in
  browser` and `Copy link` are `Open with` rows gated by `item.capabilities`; the
  bar's action row is four controls (the mode, Download, `⋯`, Share), and Delete
  is reachable only through `⋯` with `rchat-menu-danger`, because a red
  two-click destructive was one control away from the only filled button on the
  page.
- **A media artifact's zoom label reports the drawn scale, not the transform.**
  `zoom` is the factor; the picture is drawn at `max-width/height: 100%`, so a
  1 200 px poster on a 632 px stage sits at `zoom === 1` and the label used to
  claim `100%` for a 53% drawing. It prints
  `getBoundingClientRect().width / img.naturalWidth` (the rect includes the
  transform) and is re-measured by a `ResizeObserver` on the image, so a window
  or a rail resize moves the number with the picture.
- **A document has two surfaces, and both formats name them the same way**: prose
  in an editor, and the file's own text. An HTML artifact shows
  `Preview` (the rendered page) / `Source`; a Markdown document shows
  `Editor` (Tiptap) / `Source` (CodeMirror). The default differs because the
  formats differ — a page is opened to be seen, a document to be written — but
  `Source` is always the same component, `CodeEditor`, lazily imported, so there
  is one escape hatch rather than two. There is deliberately no `Review` tab: it
  was a second renderer of the same string that could not edit anything.
- **Source is what makes the roundtrip safe, not a second editor.**
  `@tiptap/markdown` writes a document back in its own dialect the first time a
  key is pressed — `*` bullets become `-`, setext headings become ATX, blocks
  gain a blank line, table columns are padded to align. That is a real
  normalisation of the person's file, and a hand-written serialiser would be
  worse. Without `Source` it was invisible and unfixable inside the app; with it,
  what the editor re-spelled is one click away and editable as text. Keep the two
  reading one string (`modelValue`): a mode is a view, never a copy.
- **The Write surface is a Tiptap editor over the same Markdown the file holds**
  (`MarkdownEditor` shell, lazy `MarkdownRichText`). The artifact document and
  the entity Instructions field mount the same shell, so both get the same
  document, the same find, the same formatting and the same `Source`. The
  roundtrip is `@tiptap/markdown` in both directions — `contentType: 'markdown'`
  in, `getMarkdown()` out — never an HTML detour and never a hand-written
  serialiser. The editor is the heavy chunk (Tiptap + ProseMirror); the shell
  that draws the bar is a few kB, so a page that only reads a document never
  downloads an editor, and one that only fixes a line in `Source` never downloads
  Tiptap either.
- **Tables and images are in the schema for their reading value.** StarterKit has
  no node for either, so `| a | b |` and `` ![alt](src) `` were dropped on parse — a
  brief with a table opened as prose with the table missing, and one keystroke
  then saved the loss. `@tiptap/extension-table` (via `TableKit`, not resizable)
  and `@tiptap/extension-image` both carry markdown parse *and* render handlers,
  so the construct round-trips. `allowBase64` is on, because a screenshot in a
  brief is a `data:` URL; a relative `src` points at a sibling file the app
  cannot reach and falls back to its alt text, as the preview does. Install them
  **exactly pinned** to `@tiptap/core`'s version (`--save-exact`): every
  `@tiptap/*` peer-requires an exact core version, and `^3.35.0` resolves to a
  patch npm then refuses to install.
- **Formatting is a pill over the selection, not a permanent tool strip.** The
  shape is Multica's issue editor: `md-pill` teleported to `body`, drawn at the
  selection's own coordinates (flipped above the range near the bottom edge),
  carrying bold / italic / strike / inline code / link, a separator, then the
  heading cycle, bullet list and quote. Link swaps the pill for one address
  field rather than inserting a placeholder to hunt down. It appears when a range
  is picked and goes when it collapses, because a bar that is always there costs
  the document a row and acts on a caret it is not describing. The prose tier
  follows the same benchmark: a 14.5px body at 1.625 leading over 10px paragraph
  spacing and 20px of list indent, so the editor is one measure and the text does
  not shift sideways when the tab changes.
- **Find is the page's, not the editor's.** `PageFind` is the app's counterpart
  of a browser's find bar: one field, mounted once in `HubLayout`, that walks
  every text node on screen. The Markdown document is searched with everything
  else, because by the time you search it, what you wrote is ordinary text in the
  DOM — so an entity's Instructions and an artifact's prose need no find of their
  own, and no surface may grow one. `find` in the shortcut catalog opens it,
  Escape closes it through `useDialogDismiss`, Enter and Shift+Enter step, and
  the bar reports `3 / 17` or `no matches` with `aria-live="polite"`. It skips
  itself (`[data-find-skip]`) and anything `aria-hidden`, so the field cannot
  match its own placeholder.
- **`Source` is the one surface this walk cannot see whole.** CodeMirror only
  keeps its rendered lines in the DOM, so a page find in `Source` counts what is
  on screen and grows as the document scrolls. That is a real limit of the
  virtualised editor, not a bug in `PageFind`, and it is why `Source` is a
  deliberate second click rather than the default: for full coverage of a
  document, read it in `Editor`, where the text is real DOM text. Do not "fix"
  this by letting a surface report phantom matches — a count nobody can highlight
  is worse than a count of what is on screen.
- **The highlight is the Custom Highlight API, never a wrapper element.** Painting
  a match by wrapping it in a `<mark>` would rewrite the nodes ProseMirror
  derives its document from — the next `setContent` would have to explain a
  `<mark>` it never wrote. `::highlight(page-find)` and
  `::highlight(page-find-on)` in `page-find.css` paint the ranges instead, so
  finding text inside the editor is the same operation as finding it anywhere
  else.
- Other text artifacts keep a plain scrollable preview; PDFs keep the iframe;
  binaries keep Download. Editing is not offered where it would corrupt the
  file.

### The bytes are a version, never just an id

An artifact's id survives a revision. A harness told to "make the button blue"
rewrites `design/page/index.html` **in place** — same id, same place on the
shelf — and the turn's card, the inline image in the answer and the artifact page
all still point at it. A read cache keyed by the id answers with the file from the
turn before, so the card looks correct and shows yesterday's design, and asking
for a change keeps referring to the old file. Paid for once.

- **The cache is keyed by the id and validated by the version.**
  `src/lib/artifact-read-cache.js` stamps every entry with the file's own
  `modifiedAt:size` — the signature both the shelf listing and a read already
  carry — so a rewrite is a miss by construction rather than by remembering to
  clear something. `npm test` (`artifact-read-cache`) holds the rule.
- **One counter says "the bytes you painted are not current".** Dropping an entry
  moves `artifacts.revision`, and nothing else does; a card, an inline image and
  the artifact page remember the generation they painted at and ask again when it
  moves. Each paints the previous picture while the new one loads, so a revision
  never blanks a cell. Nothing polls, and a turn that saved nothing bumps
  nothing, so the read-once memory survives it.
- **A finished turn is `refreshArtifacts()`.** It re-reads the shelf, compares
  every row with what the cache holds and drops only the entries that moved —
  the metadata the cards paint and the bytes are the same claim, so they move
  together. `loadArtifacts()` alone was the old habit, and it left the pictures
  behind.
- **A writer outside this window is a `workspace-changed` event.** The watcher
  names the `artifacts/` paths that changed; the renderer drops exactly those ids
  and re-reads the shelf, and the main process drops its own 2 s shelf snapshot
  (`chat.forgetWorkspaceCaches`) so the next thread read attaches the version on
  disk instead of the one before.
- **An unsaved draft wins.** The artifact page does not reload under a person's
  half-written sentence; their words outrank a revision that arrived underneath.

## A turn's files are one grid, and the tile is the file

The chat card that lists what a turn saved used to be `display: flex;
flex-wrap: wrap` around a 440 px centred column: a 440 px screenshot, then a pair
of 215 px ones, then five chips of three different widths, some centred and some
not, with the file cards a second row taller than the image cards because their
actions had a line of their own. Twelve files came out **2698 px tall and ragged**.
That is not a density problem, it is a missing unit.

- **One cell shape, whatever the file is.** A 16:10 tile over a one-line caption
  (name, then size). A screenshot's tile is the shot (`object-fit: cover`,
  `object-position: top left`, because a page capture's identity is its top
  left); a file's tile is its extension and its kind. No hatch behind a name that
  pretends to be a preview.
- **The tile is the link; the actions ride over it.** At 150–180 px a caption
  cannot hold a name, a size and four icon buttons without overflowing, so the
  action row is an overlay that fades in on `:hover` and `:focus-within`, and is
  always visible under `@media (hover: none)`. It is positioned out of the grid's
  rhythm, so it never changes a cell's height.
- **The count decides the columns, not the content.** One file takes the width,
  two split it, three or more auto-fill at 150 px. `data-alone` keeps a lone
  `.md` from becoming a 560 px hatch behind one name — a lone screenshot may be
  large, a lone note is a chip.
- **The shared selectors are the contract.** `.msg-attach`, `.msg-attach-copy`,
  `.msg-attach-img`, `.msg-attach-acts`, `.msg-act` all survive the layout, the
  artifact page's own click path goes through them, and the e2e specs read
  `.msg-attach`'s text — so the file name stays in the DOM, never only in a
  `title`.

## Backups are copies, not exports

The backups page (Account → Backups) owns a schedule and a shelf; it is not a
one-off export button. One main-process timer, one retention policy, one snapshot
format — do not add a second backup path that writes somewhere else.

- A snapshot is **one ZIP** under `<target>/<workspace-id>/<timestamp>.zip`, with a
  `backup.json` manifest. The workspace is at the archive root. Do not reuse the
  export bundle: it is a portable hand-off, not a backup, and it omits the
  workspace context and run state.
- The **target folder** is per workspace, defaults to `~/.entity/backups`, and must
  be outside the workspace (otherwise the archive tries to contain itself). It is
  stored in `backups/settings.json`, not in the target, so moving the folder keeps
  the schedule. Changing it moves the existing ZIPs and rolls back if a move fails.
- The desktop uses `dialog.showOpenDialog`; a browser build types the path. Both
  reach the same `backup.setDirectory` validation.
- Leave secrets and transient state out: `.remote.token`, `.remote.json`,
  `.remote-trash/`, `.bin/` and `runs/`. A backup that carries a token is a leak
  with a schedule.
- **Restore creates a new workspace** from the snapshot; it never overwrites the
  live one. Drop skill links whose target is gone and say so.
- Retention is one union of calendar buckets (daily / this month's weeks / this
  year's months); prune after every run, not on a separate timer.
- **Smart is the default**, and an unset config must mean smart, not off.
- The scheduler is an unref'd timer in the main process, started and stopped with
  the call table. Opening the settings page must not be what makes a backup happen.
