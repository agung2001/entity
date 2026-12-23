/**
 * Static contract for the interface rules in DESIGN.md.
 *
 * These are cheap checks over the source, not a browser test: they exist so a
 * dialog added without an Escape handler (or a shortcut typed into a component
 * instead of the catalog) fails `npm test` instead of surviving review.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..', '..')
const SRC = path.join(ROOT, 'src')

/* Repo-relative paths are compared as POSIX strings, so the suite reads the
   same on Windows as it does on macOS and Linux. */
const relPosix = (full) => path.relative(ROOT, full).split(path.sep).join('/')

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.vue')) out.push(full)
  }
  return out
}

const FILES = walk(SRC).map((file) => ({
  file,
  rel: relPosix(file),
  text: fs.readFileSync(file, 'utf8'),
}))

/* ── stylesheets ──────────────────────────────────────────────────────────
   Styling is split by surface: `src/styles/app.css` is a list of @imports, one
   per file, and that list is the cascade order. The contract reads the sheet the
   app actually loads — app.css with its imports flattened, in that same order —
   so a rule moving to another file never changes what these tests see. */
const STYLES = path.join(SRC, 'styles')
const SHARED_SHEETS = ['login.css', 'skill.css', 'welcome.css']
const SHEETS = [...fs.readFileSync(path.join(STYLES, 'app.css'), 'utf8').matchAll(/@import '\.\/([\w-]+\.css)'/g)].map(
  (match) => match[1],
)

function allStyles() {
  assert.ok(SHEETS.length >= 20, 'app.css should import the per-surface sheets')
  for (const name of SHARED_SHEETS) {
    assert.ok(SHEETS.includes(name), `${name} is no longer imported`)
  }
  return SHEETS.map((name) => fs.readFileSync(path.join(STYLES, name), 'utf8')).join('\n')
}

/** Each sheet with its comments and its token declarations removed: only what a
    surface actually paints, which is what the ladders below are about. */
function paintedSheets() {
  return SHEETS.map((name) => ({
    name,
    css: fs
      .readFileSync(path.join(STYLES, name), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '') /* a commented-out rule is not a rule */
      .replace(/:root(\[[^\]]*\])?\s*\{[^}]*\}/g, '') /* a ladder declares itself */,
  }))
}

/** The steps of one ladder, read from the `:root` block in tokens.css. */
function ladder(prefix, label, minSteps) {
  const tokens = fs.readFileSync(path.join(STYLES, 'tokens.css'), 'utf8')
  const root = tokens.match(/:root \{[\s\S]*?\n\}/)
  assert.ok(root, 'tokens.css has no :root block to declare the ladders in')
  const steps = [...root[0].matchAll(new RegExp(`(${prefix}(?:-[a-z0-9]+)?):\\s*([^;]+);`, 'g'))]
    .map(([, name, value]) => ({ name, value: value.trim() }))
  assert.ok(steps.length >= minSteps, `the ${label} ladder lost its steps (${steps.length})`)
  for (const step of steps) {
    assert.match(step.value, /^\d+(\.\d+)?px$/, `${step.name} is not a plain px step: ${step.value}`)
  }
  /* ascending, and no two steps on the same number: a duplicate is a step that
     was added next to an existing one instead of reused */
  const px = steps.map((step) => Number.parseFloat(step.value))
  for (let i = 1; i < px.length; i += 1) {
    assert.ok(px[i] > px[i - 1], `the ${label} ladder is out of order at ${steps[i].name}`)
  }
  return new Set(steps.map((step) => step.name))
}

test('the composer keeps attachments below the prompt and documents them', () => {
  const composer = fs.readFileSync(path.join(SRC, 'components', 'SlashComposer.vue'), 'utf8')
  const help = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')
  assert.match(composer, /attach-btn/, 'the composer needs an attachment button before send')
  assert.match(composer, /attach-file-input/, 'the attachment button opens file and folder pickers')
  assert.match(help, /@file:/, 'Composer help documents file attachments')
  assert.match(help, /@mcp:/, 'Composer help documents MCP attachments')
  assert.doesNotMatch(help, /@skill:/, 'skills stay on the slash syntax')
})

test('a page ornament is drawn once, in the mark\'s own language', () => {
  /* One module owns the silhouettes and one component paints them: a page that
     re-traces its own drawing is how the app grew two pixel languages. */
  const voxel = fs.readFileSync(path.join(SRC, 'lib', 'voxel.js'), 'utf8')
  assert.match(voxel, /export const VOXELS/, 'the silhouettes live in one list')
  assert.match(voxel, /mask: \[/, 'a silhouette is a hand-written mask')
  assert.match(voxel, /function bounds/, 'the viewBox frames the painted cells')

  const mark = fs.readFileSync(path.join(SRC, 'components', 'VoxelMark.vue'), 'utf8')
  assert.match(mark, /from '@\/lib\/voxel'/, 'the ornament reads the shared module')
  assert.doesNotMatch(mark, /<svg[\s>]/, 'the mark is generated, not re-traced in the template')

  /* the pages that open on an ornament use it, and neither hand-draws one */
  for (const [file, shape] of [
    ['views/OverviewView.vue', 'station'],
    ['views/SkillsView.vue', 'blade'],
  ]) {
    const text = fs.readFileSync(path.join(SRC, file), 'utf8')
    assert.match(text, new RegExp(`<VoxelMark[^>]*shape="${shape}"`), `${file} lost its ${shape}`)
    /* the ornament's slot holds the component and nothing else: no second
       hand-drawn `<svg>` inside the crest it was moved into */
    const slot = text.match(/(?:ovc-hero-mark|sk-crest)[^>]*>([\s\S]{0,240}?)<\/span>/)
    assert.ok(slot, `${file} has no ornament slot`)
    assert.doesNotMatch(slot[1], /<svg[\s>]/, `${file} draws its own pixels`)
  }

  /* the fills are the character's recipe, so an ornament never brings a palette */
  const brand = fs.readFileSync(path.join(SRC, 'styles', 'brand.css'), 'utf8')
  assert.match(brand, /\.vx \.vx-fc \{[^}]*fill: var\(--mk\)/, 'the face is the mark colour')
  assert.match(brand, /\.vx \.vx-hi \{[^}]*color-mix/, 'the lit edge is derived, not a grey')
})

test('the artifacts card answers one shelf at a time', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'WorkspaceArtifactsView.vue'), 'utf8')

  /* Two populations with two different answers: the shared shelf has a rule that
     syncs, the personal one has none at all. One column holding both put a
     personal count beside a workspace-wide threshold. */
  assert.match(view, /role="tablist"\s+aria-label="Which shelf"/, 'the card needs a shelf switch')
  assert.match(view, /setShelf\('personal'\)/, 'the personal shelf is not reachable')
  assert.match(view, /query\.shelf/, 'the tab state belongs to the URL, or Back loses it')
  assert.match(view, /tab: 'artifacts'/, 'the switch must keep the page\'s own tab')

  /* The rule — chart, thresholds, cadence, protections, the pass — is the shared
     shelf's, and must not render over the personal one. */
  /* the rule renders only while the shared shelf is the one on screen: it sits
     between the shared template and the personal one */
  const openAt = view.indexOf("<template v-if=\"shelf === 'shared'\">")
  const ruleAt = view.indexOf('The rule ②')
  const personalAt = view.indexOf('the personal shelf ────')
  assert.ok(openAt > 0 && ruleAt > openAt, 'the rule is not inside the shared-only block')
  assert.ok(personalAt > ruleAt, 'the shared rule leaks onto the personal shelf')

  /* And the one action the personal shelf owns is emptying it. */
  assert.match(view, /openPersonalShelf/, 'the personal shelf has no way out')
  assert.match(view, /shelf === 'personal'\s*\?/, 'the erase section does not follow the shelf')
})

test('a retention card is counted once, and Refresh is the only thing that pays again', () => {
  /* Chats and Artifacts both answer by reading the whole workspace: the shelf
     walk, every transcript matched against it for a protection, every live
     transcript scanned for a reference. That answer does not change while nobody
     writes, so the card keeps it and prints how old it is — the main process
     caches the expensive half on the files' own signatures, and one button asks
     past it. Paid for once: a 148 MB workspace took eleven seconds to open
     Settings → Chats, on every visit, because the mount re-read it every time. */
  const cards = [
    {
      name: 'Chats',
      view: fs.readFileSync(path.join(SRC, 'views', 'WorkspaceChatsView.vue'), 'utf8'),
      store: fs.readFileSync(path.join(SRC, 'stores', 'retention.js'), 'utf8'),
      call: 'chat.retention',
    },
    {
      name: 'Artifacts',
      view: fs.readFileSync(path.join(SRC, 'views', 'WorkspaceArtifactsView.vue'), 'utf8'),
      store: fs.readFileSync(path.join(SRC, 'stores', 'artifactRetention.js'), 'utf8'),
      call: 'artifact.retention',
    },
  ]

  for (const card of cards) {
    /* the button, and it is a button a person can see is working */
    assert.match(card.view, /@click="refreshNow"/, `${card.name}: no Refresh`)
    assert.match(card.view, /refreshing \? 'Refreshing…' : 'Refresh'/, `${card.name}: the button never says it is reading`)
    /* it must reach the main process, or it re-paints the same cached answer */
    assert.match(card.store, /force/, `${card.name}: the refresh is renderer-only`)
    assert.ok(
      card.store.includes(`'${card.call}', { workspace, force }`),
      `${card.name}: the read does not carry \`force\` to the store that caches it`,
    )
    /* a cached count that is not dated is a count pretending to be live */
    assert.match(card.store, /readAt/, `${card.name}: the read is not stamped`)
    assert.match(card.view, /readAt/, `${card.name}: the card never prints how old its answer is`)
    /* and arriving is not a refresh */
    assert.match(card.view, /onMounted\(\(\) => \{?\s*load(Retention|ArtifactRetention)/, `${card.name}: nothing reads on mount`)
    assert.doesNotMatch(
      card.view,
      /onMounted\(\(\) => \{\s*loadRetention\(\{ force: true \}\)\s*\}\)/,
      `${card.name}: the mount still pays for a fresh read`,
    )
  }
})

test('the turn deadline is a setting the page actually offers', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'WorkspaceChatsView.vue'), 'utf8')
  const store = fs.readFileSync(path.join(SRC, 'stores', 'turn.js'), 'utf8')
  const backend = fs.readFileSync(path.join(ROOT, 'electron', 'turn-timeout-store.cjs'), 'utf8')
  const chat = fs.readFileSync(path.join(ROOT, 'electron', 'chat-store.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')

  /* a clock a person cannot change is the complaint this feature answers */
  assert.match(view, /type="number"[\s\S]{0,400}Stop a turn after|Stop a turn after/, 'no field')
  assert.match(view, /setTurnMinutes|typeTurn/, 'the field never writes')
  assert.match(store, /turn\.set/, 'the renderer has no write')
  assert.match(rpc, /'turn\.set'/, 'the call table has no write')
  assert.match(backend, /function set\(/, 'the store has no write')

  /* the turn path must read it per turn, not once at require time */
  assert.match(chat, /turnTimeout\.turnTimeoutMs\(\)/, 'the deadline is not read from the store')
  assert.doesNotMatch(chat, /const HARNESS_TURN_MS/, 'the deadline is a constant again')

  /* the silence budgets are the second half of the same sentence, and they are
     read the same way: once per turn, from the store, never a constant */
  assert.match(chat, /turnTimeout\.silence\(\)/, 'the silence budgets are not read from the store')
  assert.doesNotMatch(chat, /const HARNESS_IDLE_MS/, 'the silence clock is a constant again')
  assert.match(chat, /pendingTool\(\)/, 'the silence clock ignores whether a tool is in flight')
  assert.match(view, /Stop a silent turn after/, 'no thinking-silence row')
  assert.match(view, /Stop a waiting tool after/, 'no tool-silence row')
  assert.match(store, /setIdleMinutes|setToolIdleMinutes/, 'the silence rows never write')

  /* the environment still wins per clock, and a refusal may not look like a save */
  assert.match(backend, /'environment'/, 'the environment case is not reported')
  assert.match(backend, /editable: !env/, 'a clock the environment pinned must not stay editable')
  assert.match(view, /clock\.editable/, 'the fields do not follow the read-only case')
  assert.match(backend, /RANGE_MS/, 'nothing bounds the number')
})

test('the connectors page paints its rows before it probes the CLIs', () => {
  /* Account → Integrations and Account → MCP are one page now, in the workspace
     that owns their definitions: `ConnectorsView` is the surface, and the rule it
     was paid for — rows first, status second, cached — still holds. */
  const view = fs.readFileSync(path.join(SRC, 'views', 'ConnectorsView.vue'), 'utf8')
  const store = fs.readFileSync(path.join(SRC, 'stores', 'integrations.js'), 'utf8')
  const backend = fs.readFileSync(path.join(ROOT, 'electron', 'integrations-store.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')

  /* two calls, because the two halves cost different things */
  assert.match(rpc, /'integrations\.probe'/, 'the status line needs its own call')
  assert.match(backend, /async function probe\(/, 'the probe is a function of its own')
  assert.match(backend, /PROBE_TTL/, 'the probe has to be cached')
  const connectorStore = fs.readFileSync(path.join(SRC, 'stores', 'connectors.js'), 'utf8')
  assert.match(connectorStore, /export async function probeConnectors/, 'the renderer owns the second read')
  assert.ok(
    connectorStore.indexOf('probeIntegrations({') > connectorStore.indexOf('await loadIntegrations({'),
    'the rows must land before the probe is asked for',
  )
  assert.match(rpc, /'connector\.list'/, 'the merged row list needs its own call')

  /* a roster is a table, and one searchable */
  assert.match(view, /type="search"/, 'the roster needs a visible filter')
  assert.match(view, /shortcutLabel\('inventory-search'\)/, 'the search carries the catalog key')
  assert.match(view, /role="table"/, 'the roster is a table, not a card grid')
  assert.match(view, /class="ct-head"/, 'the roster needs its own head')
  const css = allStyles()
  /* One source of truth for the tracks: the head and every row read the same
     `--ct-tracks`, and the state overrides change that variable rather than
     swapping in a second template — two templates is how a head drifts off its
     columns. Every one of them still has to let a column shrink. */
  const tracks = [...css.matchAll(/--ct-tracks:\s*([^;]+);/g)].map((match) => match[1].trim())
  assert.ok(tracks.length >= 1, 'the tracks are declared once, as a variable')
  for (const value of tracks) {
    assert.match(value, /minmax\(0,/, `a column has to be able to shrink: ${value}`)
  }
  const table = css.match(/\n\.ct-head,\n\.ct-row \{[^}]*\}/)
  assert.ok(table, '.ct-head/.ct-row have no base track rule')
  assert.match(
    table[0],
    /grid-template-columns:\s*var\(--ct-tracks\)/,
    'the head and the row take their template from the one variable',
  )

  /* the merge's own rule: every row states a scope, a machine row may only be
     copied, an unmanaged row may only be adopted */
  const row = fs.readFileSync(path.join(SRC, 'components', 'ConnectorRow.vue'), 'utf8')
  assert.match(row, /Copy here/, 'a machine row needs its one verb')
  assert.match(row, /Adopt/, 'an unmanaged row must be adoptable')
  assert.match(row, /row\.scope === 'machine'/, 'the scope is a column on every row')
  assert.match(
    row,
    /row\.scope === 'machine'[\s\S]{0,400}Copy here/,
    'a machine row\'s only verb is `Copy here`',
  )
  assert.match(
    row,
    /row\.unmanaged[\s\S]{0,400}Adopt/,
    'an unmanaged row\'s only verb is `Adopt`',
  )

  /* DESIGN.md → "The name is the link, the row is not": a row holds the verbs, so
     wrapping it in an anchor would nest interactive elements. The row links out
     from its *name* instead, and a connector has its own page. */
  assert.match(row, /<router-link[\s\S]{0,200}class="ct-who"/, 'the name is the link')
  assert.doesNotMatch(
    row,
    /<router-link[^>]*>[\s\S]{0,600}?<button/,
    'no button inside the row\'s link',
  )
  /* The row element itself must not be the link, whatever it is wrapped in. */
  assert.doesNotMatch(
    row,
    /<router-link[^>]*class="ct-row"|<div[^>]*class="ct-row"[^>]*\n?\s*<router-link[^>]*>\s*\n?\s*<span class="ct-mk"/,
    'the row is not an anchor: only the name is',
  )
  /* One roster, one address: an MCP server and a cli/rest row are both
     `connectors/:id`, and the page switches on the row's own kind. The route is
     not duplicated per kind, and a name both kinds could hold must not depend on
     which route object the router matched first. */
  assert.doesNotMatch(
    row,
    /name: 'mcp-server'/,
    'the row links to one address, not one per kind',
  )
  assert.match(
    row,
    /name: 'connector-page'[\s\S]{0,120}id: row\.id/,
    'a row links to its connector page',
  )
  const connectorPage = fs.readFileSync(path.join(SRC, 'views', 'ConnectorPageView.vue'), 'utf8')
  /* An unknown id stays on the MCP page, because the MCP page already draws the
     states an unknown id can be in and this one would call them "no connector".
     So the cli shell is gated on a *known* non-mcp row, not on `kind === 'mcp'`. */
  assert.match(
    connectorPage,
    /isCliPage = computed\(\(\) => Boolean\(row\.value\) && row\.value\.kind !== 'mcp'\)/,
    'the connector page decides on the row\'s own kind, defaulting to the MCP page',
  )
  assert.match(
    connectorPage,
    /<McpServerView v-else-if="!isCliPage" \/>/,
    'the connector page draws the MCP page for an mcp row',
  )
  /* A failed roster read must not leave the page blank: `loaded` never turns
     true on an error, so the gate falls through instead of waiting forever. */
  assert.match(
    connectorPage,
    /const pending = computed\(\(\) => !connectors\.loaded && !connectors\.error\)/,
    'the kind gate falls through when the roster read fails',
  )
  assert.match(view, /role="table"/, 'the roster is one table')
  /* A refused credential still has to say so on both surfaces that can take one:
     the add sheet in the roster, and the connector's own page. */
  assert.match(view, /Nothing was saved/, 'a rejected credential must say nothing was written')
  const page = fs.readFileSync(path.join(SRC, 'views', 'ConnectorPageView.vue'), 'utf8')
  assert.match(page, /nothing is written|Nothing was saved/i, 'the connector page says the same')
})

/* A mark with no palette of its own must still carry its connector's colour.

   `IntegrationMark` draws six shipped marks as one path with `currentColor`
   (GitHub, X, Threads, Reddit, Tailscale, Open Design). Without a ground in
   `connectors.css` each one painted the tile's `--accent-ink` — a brown glyph on a
   blank tile — and the roster read as "some connectors have no colour". Paid for
   twice: the first fix recoloured the glyph and left the tile empty. */
test('every single-colour mark carries its connector’s own ground', () => {
  const mark = fs.readFileSync(path.join(SRC, 'components', 'IntegrationMark.vue'), 'utf8')
  const css = allStyles()
  const mono = [
    ...mark.matchAll(/v-else-if="name === '([a-z-]+)'"[\s\S]{0,200}?int-mark-mono/g),
  ].map((match) => match[1])
  assert.ok(mono.length >= 6, `the shipped mono marks could not be read (found ${mono.length})`)
  for (const id of mono) {
    assert.match(
      css,
      new RegExp(`\\.ct-mk\\[data-mk='${id}'\\]`),
      `@${id}'s mark is drawn with currentColor but declares no --mk-ground/--mk-ink, so its tile is blank`,
    )
  }
})

test('the machine capability page brands harnesses and offers search', () => {
  const file = path.join(SRC, 'views', 'MachineDetailView.vue')
  const text = fs.readFileSync(file, 'utf8')
  assert.match(text, /<HarnessIcon\b/, 'harnesses need their thesvg mark')
  assert.match(text, /type="search"/, 'the harness/model inventory needs a search input')
  /* One tablist, one tab per section, one live panel: a section that loses its
     tab, or a second panel drawn beside it, is a report the member cannot read
     section by section, and nothing else in the suite opens this page. */
  assert.equal([...text.matchAll(/role="tab"/g)].length, 6, 'one tab per report section')
  assert.equal([...text.matchAll(/role="tabpanel"/g)].length, 1, 'the strip owns one panel')
  assert.match(text, /class="rpt-gap"/, 'an unread group draws the note, never an empty table')
  for (const label of ['Harnesses', 'Overview', 'Cron', 'Docker', 'Skills', 'Orca']) {
    assert.match(text, new RegExp(`id="rep-tab-${label.toLowerCase()}"`), `${label} needs its tab`)
  }
})

test('the machines page is a roster with a rail, not a card gallery', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'MachinesView.vue'), 'utf8')
  const shelf = fs.readFileSync(path.join(SRC, 'views', 'WorkspaceView.vue'), 'utf8')
  /* The other embedded list that opens a detail pane: it must obey the same rule. */
  const connectorsView = fs.readFileSync(path.join(SRC, 'views', 'ConnectorsView.vue'), 'utf8')

  /* DESIGN.md → "A roster is a table": a gallery of five-button cards was the
     shape this page had, and it could not say why a row was red. */
  assert.doesNotMatch(view, /class="mgrid"/, 'the roster is a table, not a card grid')
  assert.doesNotMatch(view, /class="mcard"/, 'the roster is a table, not a card grid')
  assert.match(view, /class="mrow"/, 'the roster needs its rows')
  assert.match(view, /class="mfhead"/, 'a roster has a sticky desk')

  /* a scan result that arrives as a toast and nothing else is the defect: the
     reason has to survive on the row */
  /* DESIGN.md: a template may not carry layout in a `style` attribute. A data
     value does (a progress bar's own width is not a margin), and so does a
     custom property a shared recipe reads — `--hero` is the cabinet's input, not
     this page's decision about margins. */
  const inline = [...view.matchAll(/\sstyle="([^"]*)"/g)]
    .map((match) => match[1].trim())
    .filter((decl) => !decl.startsWith('--'))
  assert.deepEqual(inline, [], `inline layout in the template: ${inline.join(', ')}`)
  assert.match(view, /data-fail/, 'a failed scan states its reason on the row')

  /* an embedded tab owns no page head, and this one takes the wide measure */
  /* one drawing per meaning, from the vendored iconoir set — no hand-drawn
     arrows: the set that shipped before used a table grid for two different
     "forget" actions, a pixel apart */
  assert.match(view, /<UiIcon name="refresh" \/>/, 'reload needs the refresh glyph')
  assert.match(view, /<UiIcon name="refresh-double" \/>/, 'the fleet needs its own glyph')
  assert.match(view, /<UiIcon name="scanning"/, 'a host read needs the scanning glyph')
  assert.match(view, /<UiIcon name="trash"/, 'forget needs the bin')
  /* and the vendored files still match the component's paths */
  const icons = path.join(SRC, 'components', 'icons')
  const component = fs.readFileSync(path.join(SRC, 'components', 'UiIcon.vue'), 'utf8')
  for (const name of ['refresh', 'refresh-double', 'scanning', 'nav-arrow-right', 'trash']) {
    assert.ok(fs.existsSync(path.join(icons, `${name}.svg`)), `${name}.svg is not vendored`)
    const real = [...fs.readFileSync(path.join(icons, `${name}.svg`), 'utf8').matchAll(/d="([^"]+)"/g)]
      .map((match) => match[1])
    const key = name.includes('-') ? `'${name}'` : name
    const block = component.match(new RegExp(`  ${key.replace(/'/g, "\\'")}: \\[\\n((?:.*\\n)*?)  \\],`))
    assert.ok(block, `${name} has no entry in UiIcon`)
    assert.deepEqual([...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]), real, `${name} drifted from its file`)
  }
  assert.match(fs.readFileSync(path.join(icons, 'LICENSE.iconoir.md'), 'utf8'), /MIT License/, 'the licence travels with the vendored glyphs')

  /* the page is a fragment: bar and shelf are siblings under the parent's shell */
  assert.doesNotMatch(view, /class="mach-page"/, 'no wrapper: the bar must be a direct child of .detail-view')
  assert.match(shelf, /view detail-view/, 'a five-column roster needs the measure the entity page uses')

  /* the fleet facts are a row above the table, not a rail beside it: a 306px
     column cost the roster a third of the band and repeated the hero */
  assert.doesNotMatch(view, /class="entp-rail"/, 'the fleet facts are a row, not a rail')
  assert.doesNotMatch(view, /class="entp-grid"/, 'the page is one column, so the table is full width')
  assert.match(view, /class="mach-strip"/, 'the facts strip is missing')
  assert.ok(
    view.indexOf('class="mach-strip"') < view.indexOf('class="mftable"'),
    'the strip sits after the banner and before the table',
  )

  /* the page's verbs live on the entity profile's second row, not under the
     facts: a settings page with three page-wide actions in a card is a toolbar
     that forgot where it belongs */
  assert.match(view, /class="entp-bar"/, 'the page needs the entity shell\'s second row')
  assert.match(view, /class="entp-crumb"/, 'the second row states where you are')
  assert.ok(
    view.indexOf('class="entp-bar"') < view.indexOf('class="entp-hero"'),
    'the bar is the page\'s top edge, above the hero',
  )
  const actions = view.slice(view.indexOf('class="entp-bar"'), view.indexOf('class="mach-shelf"'))
  for (const verb of ['Test every host', 'Forget every fact', 'Reload']) {
    assert.ok(actions.includes(verb), `${verb} belongs on the second row, not in the roster`)
  }
  assert.doesNotMatch(view, /class="mach-actions"/, 'the facts row must not carry the verbs too')

  /* no section head over the roster: the hero's counter and the facts row have
     said it, and a heading between them and the field is a gap nobody reads */
  assert.doesNotMatch(view, /class="entp-sec-head"/, 'the roster needs no heading')
  assert.match(view, /class="mbar"[\s\S]*?class="mftable"/, 'the field sits straight on the table')

  /* DESIGN.md → "The name is the link, the row is not": the name carries the
     route, the row wraps buttons, and the address is text */
  assert.match(view, /<router-link[\s\S]{0,400}?class="nm"/, 'the host name is the link')
  assert.doesNotMatch(view, /class="addr"[^>]*>\s*<router-link/, 'the address must not be a second link')
  assert.doesNotMatch(view, /class="mrow"[^>]*\n?\s*<router-link/, 'the row is not an anchor')

  /* one filter, the band's full width — no sentence beside it */
  assert.match(view, /class="mbar"/, 'the search bar is missing')
  assert.match(view, /id="inventory-search"/, 'the roster needs its one filter')
  /* the sentence that used to share the bar with the search field */
  assert.doesNotMatch(view, /local<\/b> is always available/, 'the tagline that shared the bar is gone')
  assert.doesNotMatch(view, /class="mbar">[\s\S]*?<span class="mnote"/, 'the bar holds the field alone')
  assert.match(allStyles(), /\.mbar \.wsl-search \{[^}]*flex: 1 1 100%/, 'the filter must take the band')

  /* the shell is the parent's: nesting `.detail-view` inside `.detail-view`
     insets the page by 56px and puts the roster on a second measure. The rule is
     "WorkspaceView decides, an embedded view brings no shell of its own" — not
     the shape of the ternary, which also carries Connectors, the other list with
     a detail pane. */
  assert.doesNotMatch(view, /class="[^"]*\bview detail-view\b/, 'the embedded root must not bring a second shell')
  assert.doesNotMatch(
    connectorsView,
    /class="[^"]*\bview detail-view\b/,
    'the embedded root must not bring a second shell',
  )
  const shell = shelf.match(/:class="([^"]*detail-view[^"]*)"/)
  assert.ok(shell, 'WorkspaceView owns the detail shell')
  assert.match(shell[1], /tab === 'machines'/, 'the machines tab gets the detail shell')
  assert.match(shell[1], /'view detail-view'/, 'the detail shell is the detail-view measure')

  /* `--hero` is what the cabinet mixes its paper, grid and shadow from; without
     it every color-mix(var(--hero) …) is invalid and the hero is a white box */
  assert.match(view, /--hero:\s*var\(--accent\)/, 'the hero must publish --hero')

  /* the ornament is the shared voxel, not a second drawing */
  assert.match(view, /<VoxelMark shape="station"/, 'the hero wears the specimen sheet station')
  assert.match(view, /shortcutLabel\('inventory-search'\)/, 'the search carries the catalog key')

  const css = allStyles()
  assert.match(css, /\.mrow \{[^}]*min-height: 60px/, 'a data row is 60 px')
  assert.match(css, /\.mfhead \{[^}]*position: sticky/, 'the desk sticks to the scroll box')
  /* The row is a grid of exactly five tracks, and the desk and the cells take
     the SAME template — written by `fleetTracks`, because a reader may drag it.
     A track list in CSS would be a second source of truth and the header would
     drift off the cells. */
  const row = css.match(/\n\.mfhead,\n\.mrow \{[^}]*grid-template-columns:([^;]+);/)
  assert.ok(row, '.mfhead/.mrow have no base track rule')
  assert.equal(row[1].trim().split(/\s+(?![^(]*\))/).filter(Boolean).length, 4, 'the row is four columns')
  assert.match(view, /FLEET_COLS\s*=\s*\[/, 'the five columns are declared once')
  assert.match(view, /const fleetTracks = computed/, 'one template for the desk and the cells')
  /* one bound style, so the desk and every cell cannot disagree */
  assert.match(view, /const gridStyle = computed\(/, 'the template needs one binding')
  /* the desk, the skeleton rows and the data rows are three bindings of one
     value — three places that would otherwise each keep their own copy */
  assert.equal(
    (view.match(/:style="gridStyle"/g) || []).length,
    3,
    'the desk and both kinds of row must take the same template',
  )
  /* and it is applied only in the band that uses five columns */
  assert.match(view, /narrow\.value\s*\?\s*null/, 'a bound template wins over the mobile container query')
  /* a column a reader may drag needs a floor, or its header label is truncated */
  /* one flexible track that eats the spare width, three fixed ones */
  assert.match(
    view,
    /const ceiling = index === 0 \? '1fr' : `\$\{width\}px`/,
    'the machine track is the flexible one',
  )
  for (const id of ['host', 'state', 'cap', 'fact']) {
    assert.match(view, new RegExp(`id: '${id}', label: '[^']+', min: \\d+, max: \\d+`), `${id} has no bounds`)
  }
  /* `auto` / `max-content` resolve per element, which is what misaligns a desk */
  assert.doesNotMatch(view, /fleetTracks[\s\S]{0,400}?(auto|max-content)/, 'tracks must be lengths')
})

test('the account has a reachable backups page with smart as the default', () => {
  const router = fs.readFileSync(path.join(SRC, 'router.js'), 'utf8')
  assert.match(router, /name: 'account-backups'/, 'the backups page needs a route')

  const rail = fs.readFileSync(path.join(SRC, 'components', 'RailContext.vue'), 'utf8')
  assert.match(rail, /'\/account\/backups'/, 'the account rail needs a backups row')

  const view = fs.readFileSync(
    path.join(SRC, 'views', 'account', 'AccountBackupView.vue'),
    'utf8',
  )
  assert.match(view, /backup\.status/, 'the page reads the schedule and the shelf')
  assert.match(view, /backup\.run/, 'the page can run a backup now')
  assert.match(view, /backup\.restore/, 'a snapshot can be restored as a copy')
  assert.match(view, /backup\.setDirectory/, 'the target folder is a setting')
  assert.match(view, /backup\.chooseFolder/, 'desktop builds can open a folder picker')
  assert.match(view, /Backup folder/, 'the target folder has a visible control')

  const store = fs.readFileSync(path.join(ROOT, 'electron', 'backup-store.cjs'), 'utf8')
  assert.match(store, /const DEFAULT_MODE = 'smart'/, 'smart is the default')
  assert.match(store, /\.remote\.token/, 'secrets stay out of snapshots')
  assert.match(store, /new yazl\.ZipFile/, 'a snapshot is a ZIP file')
  assert.match(store, /backup\.setDirectory|function setDirectory/, 'the target is persisted')
})

test('the skills roster is the band, and a skill keeps the settings rail', () => {
  const rail = fs.readFileSync(path.join(SRC, 'components', 'RailContext.vue'), 'utf8')
  const router = fs.readFileSync(path.join(SRC, 'router.js'), 'utf8')

  /* The roster is an inventory: the page *is* the list, and the panel beside it
     was the same rows drawn narrower. No `skills` branch in the route map. */
  assert.doesNotMatch(rail, /return \{ id: 'skills'/, 'the skills rail section is back')
  assert.doesNotMatch(rail, /section\.id === 'skills'/, 'the skills panel template is back')
  /* and the phone must not offer a drawer that opens nothing */
  assert.match(
    router,
    /name: 'skills',[\s\S]{0,220}rail: false/,
    'the skills route still claims a second tier',
  )

  /* A skill's own page is a detail page: it shows the workspace settings list,
     with the way back to the roster in its header. */
  assert.match(rail, /name === 'machine' \|\| name === 'skill' \|\| name === 'connector-page'/)
  assert.match(rail, /name === 'skill' \? 'skills'/)
})

test('voice mode is a dismissible full dialog wired into the composer', () => {
  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')
  const dialog = fs.readFileSync(
    path.join(SRC, 'components', 'VoiceChatDialog.vue'),
    'utf8',
  )
  const catalog = fs.readFileSync(path.join(SRC, 'lib', 'shortcuts.js'), 'utf8')

  assert.match(chat, /<VoiceChatDialog\b/, 'the chat page owns the voice dialog')
  assert.match(chat, /import VoiceChatDialog from/, 'the dialog is mounted by ChatView')
  /* the button closes the composer context row, immediately before help. The
     read is a prefix so an extra class (`cp-icon`) does not break it. */
  const voiceAt = chat.indexOf('class="compose-voice')
  const helpAt = chat.indexOf('class="compose-help')
  assert.ok(voiceAt > 0 && helpAt > voiceAt, 'the voice button must precede Composer help')

  assert.match(dialog, /useDialogDismiss\s*\(/, 'Esc must close the voice dialog')
  assert.match(dialog, /aria-label="Close"/, 'the dialog needs a visible close button')
  assert.match(dialog, /class="scrim"/, 'the dialog needs a backdrop that closes it')
  assert.match(dialog, /<EntityMark\b/, 'the entity animation is the centrepiece')
  assert.match(dialog, /voice-emoji/, 'the entity mood emoji is shown large')
  assert.match(dialog, /startMicrophone/, 'the local listener is wired up')
  assert.match(dialog, /voice\.transcribe/, 'the local listener transcribes through the call table')
  /* the spoken answer is also shown, because the voice may be hard to follow */
  assert.match(dialog, /class="voice-reply"/, 'the dialog shows the reply text while speaking')
  assert.match(dialog, /replyChunks/, 'the spoken text is split and highlighted')

  /* every finished answer can be read aloud from the thread itself */
  const list = fs.readFileSync(path.join(SRC, 'components', 'MessageList.vue'), 'utf8')
  assert.match(list, /from '@\/lib\/voice'/, 'the thread reuses the voice module')
  assert.match(list, /Read response aloud/, 'answers get a read-aloud action')
  assert.match(list, /msg-act/, 'it sits with copy, share and save')

  /* the reply must not be cut off by its own voice */
  assert.match(dialog, /mic\?\.hold\(\)/, 'the microphone is held while the entity speaks')
  assert.match(dialog, /onBargeIn/, 'barge-in comes from the strict local gate')
  assert.ok(
    dialog.indexOf('isStopPhrase(clean)') < dialog.indexOf('echoLikely(clean'),
    'a spoken "stop" must be handled before the echo test',
  )

  assert.match(catalog, /id: 'voice'/, 'the shortcut belongs in the catalog')
  assert.match(chat, /matchesShortcut\('voice'/, 'the catalog entry needs a handler')
  /* a browser tab's paste-as-plain keeps the combo inside a text field */
  assert.match(chat, /isField\(event\.target\)/, 'voice must not steal paste-as-plain')
  assert.match(chat, /voiceShortcut = shortcutLabel\('voice'\)/, 'the hint comes from the catalog')
})

test('the header title has a catalog key, and the combo is never hidden', () => {
  const catalog = fs.readFileSync(path.join(SRC, 'lib', 'shortcuts.js'), 'utf8')
  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')

  assert.match(catalog, /id: 'thread-title'/, 'renaming a thread is a catalog action')
  assert.match(chat, /matchesShortcut\('thread-title'/, 'the catalog entry needs a handler')
  assert.match(chat, /titleShortcut = shortcutLabel\('thread-title'\)/, 'the hint comes from the catalog')
  /* the key has to land in the field with the old name selected, not just open it */
  const start = chat.indexOf('function startTitleEdit')
  assert.ok(start > 0, 'startTitleEdit is gone')
  assert.match(
    chat.slice(start, start + 400),
    /titleInput\.value\?\.select\(\)/,
    'the rename key leaves the old title untouched instead of selected',
  )

  /* The chip is the only place a combo is written before a hover: hiding it
     left a button that read "Timeline" and said nothing about `⌥⇧T`. A comment
     naming the class is not a rule, so the sheets are read commented-out. */
  const hidden = paintedSheets()
    .filter(({ css }) => /\.trace-kbd[^{]*\{[^}]*display:\s*none/.test(css))
    .map(({ name }) => name)
  assert.deepEqual(hidden, [], `the shortcut chip is hidden again in ${hidden.join(', ')} — drop the label, keep the chip`)
})

test('opening a thread says so instead of showing an empty page', () => {
  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')
  const store = fs.readFileSync(path.join(SRC, 'stores', 'hub.js'), 'utf8')

  /* One read wrapper owns the flag, so the rail, the address bar and the first
     open all say the same thing — a second call site would silently skip it. */
  assert.match(store, /opening: ''/, 'the chat state has nowhere to record a read in flight')
  assert.match(store, /async function readThread\(id\)/, 'no single read wrapper')
  assert.match(store, /hub\.chat\.opening = id/, 'the read never sets the flag')
  assert.match(store, /if \(seq === threadReadSeq\) hub\.chat\.opening = ''/, 'a slow early read clears the newest flag')

  const open = store.slice(store.indexOf('export async function openThread'))
  const select = store.slice(store.indexOf('export async function selectThread'))
  assert.match(open, /await readThread\(id\)/, 'openThread reads around the flag')
  assert.match(select, /await readThread\(id\)/, 'selectThread reads around the flag')

  /* The skeleton is a surface of its own, before the transcript and after the
     no-entity note, and it is announced rather than only painted. */
  const panel = chat.indexOf('class="cpanel cpanel-empty cpanel-opening"')
  const body = chat.indexOf('v-else-if="thread"')
  assert.ok(panel > 0, 'the chat view has no opening surface')
  assert.ok(panel < body, 'the opening surface comes after the thread it replaces')
  assert.match(chat, /v-else-if="openingSlow"/, 'the skeleton shows on the first frame of every read')
  assert.match(chat, /aria-busy="true"/, 'the loading surface is not announced')
  assert.match(chat, /role="status"/, 'the loading surface has no live region')
  /* the row the rail already lists names what is coming */
  assert.match(chat, /summaryFor\(openingSlow\.value\)/, 'the skeleton cannot name the thread it opens')
})

test('the thread metadata drawer is dismissible and belongs to the chat header', () => {
  const panel = fs.readFileSync(
    path.join(SRC, 'components', 'ThreadMetadataPanel.vue'),
    'utf8',
  )
  assert.match(panel, /useDialogDismiss\s*\(/, 'the drawer must register an Escape entry')
  assert.match(panel, /aria-label="Close thread metadata"/, 'the drawer needs a close button')
  assert.match(panel, /type="search"/, 'a list of links and paths needs a visible filter')

  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')
  assert.match(chat, /<ThreadMetadataPanel\b/, 'the chat owns the drawer')
  assert.match(chat, /matchesShortcut\('metadata'/, 'the catalog entry needs a handler')
})

test('every modal registers an Escape handler', () => {
  const modals = FILES.filter((entry) => /class="[^"]*\bmodal\b/.test(entry.text))
  assert.ok(modals.length > 0, 'expected at least one modal in src/')
  const missing = modals
    .filter((entry) => !/useDialogDismiss\s*\(/.test(entry.text))
    .map((entry) => entry.rel)
  assert.deepEqual(missing, [], `modals without useDialogDismiss: ${missing.join(', ')}`)
})

test('no dialog relies on @keydown.esc on its own element', () => {
  const offenders = FILES.filter((entry) => /@keydown\.esc\b/.test(entry.text)).map(
    (entry) => entry.rel,
  )
  assert.deepEqual(offenders, [], `use useDialogDismiss instead: ${offenders.join(', ')}`)
})

test('the shortcut guide reads the catalog instead of its own combos', () => {
  const guide = fs.readFileSync(path.join(SRC, 'components/ShortcutsDialog.vue'), 'utf8')
  assert.match(guide, /from '@\/lib\/shortcuts'/)
  assert.match(guide, /shortcutGroups\(\)/)
  assert.doesNotMatch(guide, /['"`]⌘|['"`]Ctrl\+/)
})

test('the guide is reachable from the hub layout', () => {
  const layout = fs.readFileSync(path.join(SRC, 'layouts/HubLayout.vue'), 'utf8')
  assert.match(layout, /import ShortcutsDialog from '@\/components\/ShortcutsDialog.vue'/)
  assert.match(layout, /<ShortcutsDialog/)
  assert.match(layout, /matchesShortcut\('guide'/)
})

test('no component hard-codes a shortcut combo', () => {
  const offenders = FILES.filter(
    (entry) =>
      !entry.rel.endsWith('src/components/ShortcutsDialog.vue') &&
      /⌘|⌥|⇧|Ctrl\+/.test(entry.text),
  ).map((entry) => entry.rel)
  assert.deepEqual(offenders, [], `use shortcutLabel() instead: ${offenders.join(', ')}`)
})

test('every field in the New thread dialog carries its own catalog key', () => {
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'NewThreadDialog.vue'), 'utf8')
  const runBox = fs.readFileSync(path.join(SRC, 'components', 'TeamRun.vue'), 'utf8')
  const catalog = fs.readFileSync(path.join(SRC, 'lib', 'shortcuts.js'), 'utf8')

  /* Four fields, four combos: a dialog that hints at three of them and leaves the
     fourth to the mouse is the bug this test exists for. */
  const ids = ['pick-entity', 'pick-machine', 'pick-harness', 'pick-model']
  for (const id of ids) {
    assert.match(catalog, new RegExp(`id: '${id}'`), `the catalog lost ${id}`)
    assert.match(dialog, new RegExp(`shortcutLabel\\('${id}'\\)`), `the hint for ${id} is missing`)
    assert.match(dialog, new RegExp(`matchesShortcut\\('${id}'|\\['${id}'`), `nothing handles ${id}`)
  }
  /* the hint is rendered, not typed: the label carries the catalog's string */
  for (const key of ['entity', 'machine', 'harness', 'model']) {
    assert.match(dialog, new RegExp(`pickKeys\\.${key}`), `the ${key} label has no key`)
  }
  assert.doesNotMatch(dialog, /⌥⇧|Ctrl\+/, 'a combo may not be typed into the dialog')
})

test('the shortcut catalog is well formed and unique', () => {
  const catalog = fs.readFileSync(path.join(SRC, 'lib/shortcuts.js'), 'utf8')
  for (const group of ['anywhere', 'chat']) {
    assert.match(catalog, new RegExp(`id: '${group}'`), `missing group ${group}`)
  }
  const ids = [...catalog.matchAll(/^\s{8}id: '([a-z-]+)',$/gm)].map((match) => match[1])
  assert.equal(new Set(ids).size, ids.length, 'duplicate shortcut ids')
  for (const id of ['palette', 'rail', 'theme', 'new-thread', 'escape', 'guide', 'focus', 'send', 'timeline', 'metadata', 'voice', 'terminal']) {
    assert.ok(ids.includes(id), `missing shortcut ${id}`)
  }
})

test('the composer ceiling lives in CSS, not in the component', () => {
  const css = allStyles()
  const composer = fs.readFileSync(path.join(SRC, 'components/SlashComposer.vue'), 'utf8')
  const rule = css.match(/\.slash-input\s*\{[^}]*max-height:\s*([^;]+);/)
  assert.ok(rule, '.slash-input has no max-height')
  const ceiling = rule[1].trim()
  /* viewport-relative, so a short window still leaves the transcript a screen */
  assert.match(ceiling, /vh/, `the ceiling does not follow the window: ${ceiling}`)
  const px = Number.parseFloat(ceiling.replace(/^min\(/, '').split(',').pop())
  assert.ok(px >= 320, `a long draft stops growing too early: ${ceiling}`)
  /* one ceiling: the component reads it instead of repeating the number */
  assert.match(composer, /getComputedStyle\(el\)\.maxHeight/, 'the component reads the ceiling')
  assert.doesNotMatch(composer, /Math\.min\(el\.scrollHeight,\s*\d+\)/, 'the ceiling is hard-coded')
})

/* ── the chat header ─────────────────────────────────────────────────────
   The bar floats over the thread as glass with the identity on the left and the
   actions on the right; the counters live on the composer. A header back in the
   flow has nothing to blur, and one that does not pay for its own measured
   height hides the first line of the thread. */

test('the chat header floats over the thread with three zones of glass', () => {
  const css = allStyles()
  const view = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')

  const rule = css.match(/\n\.cp-head \{[^}]*\}/)
  assert.ok(rule, '.cp-head has no base rule')
  assert.match(rule[0], /position:\s*absolute/, 'the header is still in the flow')
  assert.match(rule[0], /container-type:\s*inline-size/, 'the header does not answer to its own column')
  /* the tint and the blur live in one place, over the pixel field */
  const glass = css.match(/\n\.cpanel > \.cp-head \{[^}]*\}/)
  assert.ok(glass, 'the header has no glass rule')
  assert.match(glass[0], /backdrop-filter:\s*blur\(/, 'the header is not glass')
  assert.match(glass[0], /background:[^;]*transparent/, 'the header is painted opaque')

  const columns = rule[0].match(/grid-template-columns:\s*([^;]+);/)
  assert.ok(columns, 'the header is not a grid')
  /* one entry per track: collapse minmax(...) first, its contents hold spaces */
  const tracks = columns[1].trim().replace(/\([^()]*\)/g, 'track').split(/\s+/)
  assert.equal(tracks.length, 3, `the header needs three zones: ${columns[1]}`)
  /* the bar matches the app top bar and only grows when the title wraps */
  assert.match(rule[0], /height:\s*auto/, 'the header cannot grow with the title')
  assert.match(rule[0], /min-height:\s*56px/, 'the header is not the top bar height')
  assert.match(view, /headObserver/, 'the header height is not measured')
  assert.match(view, /borderBoxSize/, 'the header reserves only its content box')

  /* the list owes the floating bar its height, from the same variable */
  const list = css.match(/\n\.c-thread \{[^}]*\}/)
  assert.ok(list, '.c-thread has no base rule')
  assert.match(
    list[0],
    /padding:\s*calc\(var\(--cp-head-h/,
    'the transcript does not reserve the floating header',
  )

  /* identity, search, actions: the middle is not another button clump. The
     search stays because `⌘F` is not the same question — it reads the DOM, and
     the transcript only mounts the rows near the pin (`MessageList.jumpTo`). */
  const header = view.match(/<header[^>]*class="cp-head"[^>]*>[\s\S]*?<\/header>/)
  assert.ok(header, 'no chat header in the view')
  assert.match(header[0], /class="cp-left"/, 'the identity is not a zone of its own')
  assert.match(header[0], /class="cp-mid"/, 'the search is not a zone')
  assert.match(header[0], /type="search"/, 'the thread needs a visible search field')
  assert.match(header[0], /role="status"/, 'the match count is not announced')
  assert.doesNotMatch(header[0], /cp-search-count/, 'the printed 1/3 counter came back')
  assert.match(header[0], /class="cp-right"/, 'the actions are not a zone of their own')
  assert.doesNotMatch(header[0], /cp-stats|cp-floatstats/, 'the totals do not belong in the bar')

  /* the composer's head carries the controls for what this turn runs against
     and nothing that counts: the queries/responses totals left with the dock
     rebuild, and they are not coming back to the header either */
  assert.doesNotMatch(view, /cp-stats/, 'the queries/responses totals do not belong in the dock')
  const dock = css.match(/\n\.cp-stats \{[^}]*\}/)
  assert.equal(dock, null, '.cp-stats still has a rule')
  assert.doesNotMatch(css, /\.cp-floatstats/, 'the floating pill came back')
})

test('grading a thread is a tag list, not a second title', () => {
  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')
  const rail = fs.readFileSync(path.join(SRC, 'components', 'ChatHistoryRail.vue'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'ThreadTagsDialog.vue'), 'utf8')
  const store = fs.readFileSync(path.join(SRC, 'stores', 'hub.js'), 'utf8')
  const backend = fs.readFileSync(path.join(ROOT, 'electron', 'chat-store.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')

  assert.match(chat, /<ThreadTagsDialog\b/, 'the chat owns the tag dialog')
  assert.match(chat, /class="cp-tags"/, 'tags show in the header')
  assert.match(rail, /liveTags\(\)/, 'the rail lists the workspace tags')
  assert.match(rail, /toggleTag\(/, 'a rail tag narrows the list')
  assert.match(dialog, /useDialogDismiss\s*\(/, 'Esc closes the tag dialog')
  assert.match(dialog, /Comma separated/, 'the dialog explains its one syntax')
  assert.match(dialog, /tagdlg-chip-x/, 'a saved tag cannot be removed before saving')
  assert.match(dialog, /removeTag\(/, 'the chip has no remove handler')
  assert.match(store, /chat\.tags/, 'the renderer has a tag call')
  assert.match(backend, /function tags\(/, 'the main process stores tags')
  assert.match(rpc, /'chat\.tags'/, 'the call table exposes tags')
})

test('a code artifact is editable with the lazy code editor', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'ArtifactDetailView.vue'), 'utf8')
  const editor = fs.readFileSync(path.join(SRC, 'components', 'CodeEditor.vue'), 'utf8')
  assert.match(view, /<CodeEditor\b/, 'the artifact page does not mount the code editor')
  assert.match(view, /canEditText/, 'only Markdown is treated as editable')
  assert.match(editor, /import\('codemirror'\)/, 'the editor is not lazy')
  assert.match(editor, /lang-python/, 'Python has no language support')
  assert.match(editor, /updateListener/, 'the editor never reports its text')
})

test('workspace members are people with an avatar, not a row of fields', () => {
  const view = fs.readFileSync(
    path.join(SRC, 'views', 'workspace', 'WorkspaceMembersView.vue'),
    'utf8',
  )
  const page = fs.readFileSync(path.join(SRC, 'views', 'WorkspaceView.vue'), 'utf8')
  const css = allStyles()
  assert.match(page, /<WorkspaceMembersView\b/, 'the members tab does not mount the roster')
  assert.match(view, /from '@\/lib\/gravatar'/, 'members do not show a Gravatar')
  assert.match(view, /class="member-avatar"/, 'the member row has no avatar')
  assert.match(view, /mbr-name"[\s\S]{0,400}aria-label="Member name/, 'the name field is unlabelled')
  assert.match(view, /aria-label="Member email/, 'the email field is unlabelled')
  assert.match(view, /entry\.desc/, 'the role description is not on the page')
  assert.match(view, /Remove from workspace/, 'remove is not a menu item')
  assert.match(view, /<PickMenu\b/, 'the role is a native select, not the app picker')
  /* at rest a row is text, not inputs: the fields appear for the edited row */
  assert.match(view, /v-if="editIndex === row\.index"/, 'every row is a live form')
  assert.match(view, /class="mbr-name-ro"/, 'the name has no read state')
  const avatar = css.match(/\n\.member-avatar \{[^}]*\}/)
  assert.ok(avatar, '.member-avatar has no base rule')
  assert.match(css, /\.member-avatar img \{[^}]*object-fit:\s*cover/, 'the avatar is not cropped')
})

test('the artifact page reuses the chat glass bar and edits Markdown', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'ArtifactDetailView.vue'), 'utf8')
  const css = allStyles()
  const store = fs.readFileSync(path.join(SRC, 'stores', 'artifacts.js'), 'utf8')
  const backend = fs.readFileSync(path.join(ROOT, 'electron', 'artifact-store.cjs'), 'utf8')

  assert.match(view, /class="artifact-bar"/, 'the file needs the chat glass bar')
  assert.match(view, /MarkdownEditor/, 'a Markdown artifact opens in the editor')
  assert.match(view, /writeArtifactText/, 'the editor saves back to the file')
  assert.match(store, /artifact\.writeText/, 'the renderer has an in-place text write')
  assert.match(backend, /function writeText\(/, 'the main process writes the same artifact')
  assert.match(css, /\.artifact-bar \{[^}]*backdrop-filter:\s*blur\(/, 'the bar is not glass')
  assert.doesNotMatch(
    css,
    /\.media-top \{[\s\S]{0,400}?border-radius:\s*(14px|var\(--r-lg\))/,
    'the floating card came back',
  )
})

test('a popover inside a dialog is a teleported, measured layer', () => {
  const input = fs.readFileSync(path.join(SRC, 'components', 'ModelInput.vue'), 'utf8')
  const css = allStyles()
  assert.match(input, /<Teleport to="body">/, 'model suggestions are clipped by the dialog')
  assert.match(input, /positionMenu/, 'the layer is measured from the field')
  assert.match(input, /window\[method\]\('scroll'/, 'the layer does not follow its field')
  const menu = css.match(/\n\.model-menu \{[^}]*\}/)
  assert.ok(menu, '.model-menu has no base rule')
  assert.match(menu[0], /position:\s*fixed/, 'the suggestions still live inside the dialog')
  assert.doesNotMatch(menu[0], /max-height:\s*280px/, 'the suggestion list is still capped at 280px')
})

test('a card or row menu is a teleported layer, not a native dropdown', () => {
  /* A card is its own paint layer — its hover lift is a `transform` — so a
     `<details>` dropdown positioned inside it is covered by the next card and
     its lower items stop taking clicks. Every card/row menu is the same layer
     the rail uses: in the body, measured from the trigger, closed by Escape. */
  const css = allStyles()
  const pop = css.match(/\n\.wsl-menu-pop \{[^}]*\}/)
  assert.ok(pop, '.wsl-menu-pop has no base rule')
  assert.match(pop[0], /position:\s*fixed/, 'the workspace menu is still painted inside the card')

  const view = fs.readFileSync(path.join(SRC, 'views', 'ManageWorkspacesView.vue'), 'utf8')
  assert.match(view, /<Teleport to="body">/, 'the workspace menu is not teleported out of the card')
  assert.match(view, /openRowMenu/, 'the workspace menu is not measured from its trigger')
  assert.match(view, /useDialogDismiss\s*\(/, 'Escape does not close the workspace menu')
  assert.doesNotMatch(view, /<details class="wsl-menu"/, 'a native dropdown is clipped by the next card')
})

test('the terminal sheet is a closed card, not a flap', () => {
  const css = allStyles()
  const rule = css.match(/\n\.term-panel \{[^}]*\}/)
  assert.ok(rule, '.term-panel has no base rule')
  assert.doesNotMatch(rule[0], /border-bottom:\s*0/, 'the sheet is drawn open at the bottom')
  assert.match(rule[0], /border:\s*1px solid/, 'the sheet has no border of its own')
  assert.match(rule[0], /border-radius:\s*var\(--r-md\)/, 'the sheet is not rounded on all four corners')
})

test("a goal's selector and its mark come from the shared components", () => {
  const goalFiles = FILES.filter((entry) => /(^|\/)components\/goal\/|(^|\/)views\/Goal/.test(entry.rel))
  assert.ok(goalFiles.length >= 5, 'the goals surface is still there')

  /* An entity is an identity, so its axis is `PickMenu`: a native select cannot
     carry the entity's mark, its search, its teleported menu or its locked state.
     (A compact priority chip may stay a select — it is a word, not a thing.) */
  /* The fields are one component (step 1 and the review render it), so the
     picker is asserted where the form lives, and neither file may own a native
     select for the entity. */
  const fields = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalFields.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  assert.match(
    fields,
    /<PickMenu[\s\S]{0,240}?icons="entity"/,
    "the entity selector is the app's picker",
  )
  assert.doesNotMatch(fields, /<select[\s>]/, 'no native select for the entity')
  assert.doesNotMatch(create, /<select[\s>]/, 'no native select in the flow either')

  /* One drawing per destination: an empty state or a note wears the rail's own
     glyph. A copied `<circle>` here is a second mark that drifts. */
  const redrawn = goalFiles
    .filter((entry) => /circle cx="8" cy="8" r="2\.2"/.test(entry.text))
    .map((entry) => entry.rel)
  assert.deepEqual(redrawn, [], `the goal mark belongs to NavIcon, not ${redrawn.join(', ')}`)
  const blank = fs.readFileSync(path.join(SRC, 'views', 'GoalsView.vue'), 'utf8')
  assert.match(blank, /<NavIcon name="goal"\s*\/>/, "the empty state wears the rail's glyph")

  /* The planning turn is long enough to narrate: the call streams its phases and
     the page draws them with a clock, instead of a spinner that says nothing. */
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')
  assert.match(
    rpc,
    /'goals\.draft': \(args\) => goalDraft\.draft\(\{ \.\.\.args, emit \}\)/,
    'the planning turn is streamed',
  )
  assert.match(create, /onRunEvent\(/, 'the page listens to its own stream')
  assert.match(create, /draft-live-clock/, 'the planning turn shows elapsed time')
  assert.match(create, /draft-steps/, 'the planning turn shows what it is doing')
})

/* ── a write is confirmed on the form that owns it ─────────────────────────
   `Create goal` used to store on click from a button that showed a count, and a
   plan edit used to splice a row into a list of dates the planner had reasoned
   about. Both are the same mistake: the surface skipped the thing that owns the
   consequence. */

test('creating a goal is confirmed by a summary, not a second form', () => {
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const fields = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalFields.vue'), 'utf8')

  /* one form, one mount: step 1 edits the goal. The dialog is a confirmation of
     what is about to be stored, not a second copy of the fields. */
  assert.equal((create.match(/<GoalFields/g) || []).length, 1, 'the fields live in step 1 only')
  assert.match(fields, /id="goal-title"/, 'the fields keep their ids, so the shortcuts still find them')
  assert.match(create, /class="modal goalconfirm"/, 'the confirmation is its own dialog')
  assert.match(create, /class="conf-facts"/, 'it reads the plan back as facts')
  assert.match(create, /Edit the goal/, 'the way to change the goal is step 1')
  assert.match(create, /step\.value = 1/, 'Edit the goal returns there')
  assert.match(create, /@click="openAdjust"/, 'Create opens the confirmation')
  assert.match(create, /class="x mo-x"/, 'the close control is the shell\'s')
  assert.match(create, /useDialogDismiss\(\{[\s\S]{0,120}?adjustOpen/, 'the confirmation closes on Esc')

  /* The primary prints its key on the button, so that key has to work *inside*
     the dialog. It did not: `dialogDepth()` returned before the handler, and the
     `⌘↵` on `Create goal` was a drawing of a shortcut that did nothing. */
  assert.match(
    create,
    /if \(adjustOpen\.value\) \{\n\s+if \(matchesShortcut\('goal-draft', event\)/,
    'the key on the primary runs while the confirmation is open',
  )
  assert.match(create, /if \(dialogDepth\(\)\) return/, 'and any other modal still owns the keyboard')
  assert.doesNotMatch(create, /Adjust goal/, 'there is no second editing surface')
})

test('on the draft, a row\'s tick is a lock', () => {
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')

  assert.match(row, /lockable: \{ type: Boolean, default: false \}/, 'only the draft asks for a lock')
  assert.match(row, /emit\('lock', !locked\.value\)/, 'the box toggles the lock')
  assert.match(row, /props\.editable && !props\.readonly && !locked\.value/, 'a locked row is not editable')
  assert.match(row, /!compact && !readonly && \(!locked \|\| pinnable\)/, 'a draft lock hides the menu; a stored pin keeps it, to unlock')
  assert.match(create, /lockable/, 'the draft turns the box into a lock')
  assert.match(create, /if \(task\?\.locked\) return/, 'a locked row does not even ask')
  assert.match(create, /if \(!task \|\| task\.locked\) return/, 'and a locked row cannot be removed')
  assert.doesNotMatch(create, /\(\{ locked, \.\.\.task \}\)/, 'a pin made on the draft survives the write')
  assert.match(store, /locked: raw\.locked === true/, 'a reload of the draft keeps the lock')
})

test('the composer menu escapes the dialog it sits in', () => {
  const composer = fs.readFileSync(path.join(SRC, 'components', 'SlashComposer.vue'), 'utf8')
  const context = fs.readFileSync(path.join(SRC, 'styles', 'context.css'), 'utf8')

  /* the `/` and `@` menu opened upward into a scrolling dialog body and was cut
     by its top edge; it is a body-level panel now, like PickMenu */
  assert.match(composer, /<Teleport to="body">[\s\S]{0,400}class="ask-cmdbox"/, 'the menu is teleported')
  assert.match(composer, /function placeMenu/, 'it measures the composer')
  assert.match(composer, /window\.addEventListener\('scroll', onMenuViewportChange, true\)/, 'and follows a scroll')
  assert.match(context, /\.ask-cmdbox \{[\s\S]{0,260}position: fixed/, 'the menu is fixed, not absolute')
  assert.doesNotMatch(composer, /class="ask-cmdbox"[\s\S]{0,80}data-open="0"/, 'it is not rendered hidden for a clip to hide it')
})

test('briefs run in a pool, as HTML, and the receipt says so', () => {
  const lib = fs.readFileSync(path.join(SRC, 'lib', 'goals.js'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const brief = fs.readFileSync(path.join(ROOT, 'electron', 'goal-brief.cjs'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskBriefDialog.vue'), 'utf8')

  assert.match(lib, /export const BRIEF_PARALLEL = 3/, 'one pool size, shared')
  assert.match(create, /up to\s*\n?\s*\{\{ Math\.min\(BRIEF_PARALLEL, tasks\.length\) \}\} at a time/, 'the receipt names it')
  assert.match(create, /A brief for each of \{\{ plural\(tasks\.length, 'task'\) \}\}/, 'and the per-task row, which is the expensive one')
  assert.match(view, /const parallel = Math\.min\(BRIEF_PARALLEL, pending\.length\)/, 'the run uses it')
  assert.match(view, /await Promise\.all\(Array\.from\(\{ length: parallel \}, worker\)\)/, 'tasks run together, not in a queue')
  assert.match(view, /\{ harness: harnessFor\(task\), mockup \}/, 'the run carries the harness and the mockup choice, and no format')
  assert.match(view, /run\.completed \+= 1/, 'progress counts finished, not started')
  assert.match(view, /br-pool/, 'the panel names the pool')
  assert.match(brief, /const INSTRUCTION_HTML = \[/, 'the HTML instruction exists')
  assert.match(brief, /\*\*Done when\*\*/, 'as a document with the sections, not a mockup-only prompt')
  /* One format. A Markdown brief was offered here and produced a file the shelf
     could only show as source, so the choice is gone rather than defaulted. */
  assert.ok(!/INSTRUCTION_MD/.test(brief), 'there is no markdown instruction left')
  assert.ok(!/ref\('md'\)/.test(dialog), 'and no markdown format state in the dialog')
  assert.ok(!/aria-label="Brief format"/.test(dialog) && !/>Markdown</.test(dialog), 'and no Markdown control')
  assert.match(dialog, /const mode = ref\('write'\)/, 'writing still starts at a choice, never at a turn')
})

test('a brief is a designed page: palette, marks and motion, in CSS', () => {
  const brief = fs.readFileSync(path.join(ROOT, 'electron', 'goal-brief.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')

  /* The person a brief is for reads by looking. The design rule is part of the
     prompt, not a preference — and it is the same rule for both documents. */
  assert.match(brief, /const DESIGN = \[/, 'the design rule is one block both instructions share')
  assert.match(brief, /Design it like a designer hands over a screen/, 'named for what it is')
  assert.match(brief, /An icon on every section heading/, 'a mark on every heading')
  assert.match(brief, /Motion, in CSS only/, 'movement without a script')
  assert.match(brief, /prefers-reduced-motion/, 'and a page that stands still on request')

  /* The filename cannot come back as `.md`: the writer names every brief a page. */
  assert.match(rpc, /function briefName\(goal, task\)/, 'the name is built from the goal and the row')
  assert.doesNotMatch(rpc, /\.\$\{format === 'html' \? 'html' : 'md'\}/, 'and has one extension')
  assert.match(rpc, /A brief is an HTML page, and that file is not one/, 'a link to a non-page is refused')
})

test('the goal says how we would know it moved, and names the rows that move it', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const know = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalKnowDialog.vue'), 'utf8')
  const edit = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskEditDialog.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const lib = fs.readFileSync(path.join(SRC, 'lib', 'goals.js'), 'utf8')

  /* The page prints no figure at all. Two attempts at a dedicated number card were
     removed — the first as `.goal-impact`, the second as `Now → when done` — so the
     number now lives in the brief (a table it writes) and nowhere else on this
     page. Metrics stay as definitions: the dialog edits them, the brief prints
     them, the read answers them. */
  assert.ok(!/goal-impact|impact-nums|impact-note/.test(view), 'the impact card is gone, all of it')
  assert.ok(!/GoalProjection|goal-projection|proj-chart/.test(view), 'and so is the projection card')
  assert.ok(!/paretoOf\(|know-pareto|km-track|know-gap/.test(view), 'and the blocks the first one owned')
  assert.ok(!/metricCompare\(/.test(view), 'no comparison is computed on the page')
  assert.ok(!/rowsMoving\(goal, signal\.id\)/.test(view), 'and no signal list is drawn on the page')
  assert.match(view, /<GoalKnowDialog/, 'definitions are still editable')
  assert.ok(!/read\?\.metrics/.test(view), 'the page reads no metric at all, so none can be typed here')
  assert.match(view, /@click="refresh"/, 'measured by Refresh, not by typing')
  assert.match(view, /<GoalKnowDialog/, 'edited in its own dialog')

  /* the brief's footer names the connectors that fed it — from the composer's
     picks, never invented, and absent when the goal has none */
  assert.match(view, /class="gb-sources"/, 'the brief card ends with the sources it read')
  assert.match(view, /connectorsOf\(goal\.value\)/, 'which come from the goal’s own context')
  assert.ok(
    view.indexOf('class="gb-sources"') > view.indexOf('class="gb-frame"'),
    'at the bottom of the card, under the document',
  )
  assert.match(lib, /export function connectorsOf/, 'kind “connector” only, in one place')

  /* the dialog edits definitions only: no value, no target-by-a-number */
  assert.match(know, /Signals[\s\S]{0,200}Metrics|Signals<\/b>/, 'both halves are asked for')
  assert.match(know, /Nothing here measures anything/, 'and it says so')
  /* the two ends of the comparison are numbers — that is the whole point of an
     impact metric — and nothing here can enter a *reading*; that is Refresh's */
  assert.equal((know.match(/type="number"/g) || []).length, 2, 'today and when-done, and nothing else')
  assert.match(know, /<span>Today<\/span>/, 'the comparison starts at today')
  assert.match(know, /<span>When done<\/span>/, 'and ends when the goal is done')
  assert.match(know, /Refresh<\/b> prints the live value/, 'a reading comes from the script')

  /* the gate reaches the row editor */
  assert.match(edit, /v-if="signals\.length"/, 'the row can name a signal')
  assert.match(edit, /No signal — tidying/, 'and "none" is a word, not a blank')
  assert.match(edit, /signal: signal\.value/, 'the claim is saved with the row')

  /* the plan step shows what it proposed, before Create */
  assert.match(create, /class="draft-know"/, 'the plan step carries the proposal')
  assert.match(create, /signals: draftSignals\.value/, 'and it is sent with the create')
  assert.match(create, /How we’ll know/, 'the confirmation names it')

  assert.match(lib, /export const rowsMoving/, 'the mapping lives in one place')
  assert.ok(!/metricCompare|pluralUnit/.test(lib), 'the removed cards’ arithmetic left with them')
  assert.ok(!/paretoOf|rowsMovingNothing/.test(lib), 'the 80/20 helper left with the card that printed it')
})

test('a surface that covers the window is mounted on the window', () => {
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'ArtifactDialog.vue'), 'utf8')
  const rail = fs.readFileSync(path.join(SRC, 'styles', 'rail.css'), 'utf8')
  const artifact = fs.readFileSync(path.join(SRC, 'styles', 'artifact-page.css'), 'utf8')

  /* The top bar is `position: relative; z-index: 30`. A dialog nested inside the
     view it covers is confined to that ancestor's stacking context, so its own
     `z-index: 95` counts for nothing: the chrome painted the artifact's bar over
     — X, Share, Download, Reveal, Delete all at y ≈ 19 and unclickable. z-index
     only competes inside one context, so the surface is mounted on the body. */
  assert.match(rail, /\.topbar \{[^}]*z-index: 30/, 'the top bar is its own layer')
  assert.match(dialog, /<Teleport to="body">[\s\S]{0,240}class="artifact-dialog"/, 'the reader is teleported past it')
  assert.match(artifact, /\.artifact-dialog \{[^}]*z-index: 95/, 'and still declares the top layer')
})

test("a goal has one brief, and a task's brief is its expansion", () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')
  const fields = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalFields.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const brief = fs.readFileSync(path.join(ROOT, 'electron', 'goal-brief.cjs'), 'utf8')

  /* ONE document for the whole plan. A brief per row bought N turns before the
     person had read anything, and none of them could say what the plan was for;
     the goal brief is one turn and it is the page that makes the rows legible. */
  assert.match(rpc, /'goals\.briefGoal'/, 'the goal brief has its own verb')
  assert.match(brief, /async function writeGoal/, 'and its own writer')
  assert.match(brief, /const INSTRUCTION_GOAL = \[/, 'with its own instruction — a page, not a task brief')
  assert.match(view, /async function startGoalBriefRun/, 'the page writes it with a live log')
  assert.match(view, /class="panel goal-doc"/, 'it has a card between the summary and the table')
  assert.match(view, /<ArtifactHtmlPreview/, 'and it is read in place, not described')
  assert.match(store, /brief: briefOf\(raw\.brief\)/, 'the goal keeps a reference, never the document')

  /* The reading level: one axis, chosen per goal, inherited by every document. */
  assert.match(store, /level: levels\.levelOf\(raw\.level\)/, 'stored on the goal')
  assert.match(rpc, /level: goal\.level/, 'the main process hands over the goal’s level, not the caller’s')
  assert.match(fields, /name="goal-level"/, 'asked once, in the goal’s own form')
  assert.match(view, /role="radiogroup" aria-label="How technical the brief is"/, 'and changeable where the brief is read')
  assert.match(create, /level: goalLevel\.value/, 'the plan is drafted in it too')

  /* Batch selection: a box per row, and a bar that exists only while something
     is ticked. A tick is progress; a selection is which documents to buy. */
  assert.match(row, /selectable: \{ type: Boolean, default: false \}/, 'the row can carry a batch box')
  assert.match(row, /class="pick"/, 'as its own control, not a second meaning on the tick')
  assert.match(view, /:selectable="editable"/, 'offered on the goal page, where briefs are written')
  assert.match(view, /:selected="selected\.has\(task\.id\)"/, 'and it shows what is ticked')
  assert.match(view, /v-if="selectedCount"/, 'the bar exists only while a row is ticked')
  assert.match(view, /writeSelectedBriefs/, 'and its one verb is the batch')
  assert.match(view, /rewrite: true, mockup: bulkMockup\.value/, 'a batch writes exactly what was ticked, with the mockup')

  /* A link is one row and one field. Writing the whole list back from the copy
     read before a three-minute turn is how a pool of three kept one link. */
  assert.match(
    rpc,
    /goalsStore\.briefTask\(\{ workspace, id: goal\.id, task: task\.id, brief \}\)/,
    'the brief link is a targeted write, not a whole-list rewrite',
  )
  assert.doesNotMatch(
    rpc,
    /tasks: goal\.tasks\.map\(\(entry\) => \(entry\.id === task\.id \? \{ \.\.\.entry, brief \} : entry\)\)/,
    'and the stale whole-list write is gone',
  )

test('a batch reports itself in the bar, where the button was pressed', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const css = fs.readFileSync(path.join(STYLES, 'goals.css'), 'utf8')

  /* The bar is `sticky bottom` under the rows; the `brief-run` panel sits above the
     plan card. A batch of eight turns runs for minutes, so it used to start, clear
     the ticks and report somewhere thousands of pixels above the cursor — the
     click looked like nothing at all. */
  assert.match(view, /class="bulkbar" :data-run="briefRun \? '1' : undefined"/, 'the bar knows it is running')
  assert.match(view, /Writing \$\{briefRun\.completed\} of \$\{briefRun\.total\}/, 'and says what it is on')
  assert.match(view, /class="bulk-now"/, 'naming the row being written')
  assert.match(view, /class="bulk-prog"/, 'with a bar that fills')
  assert.match(view, /v-else-if="briefRun\.failed\.length"/, 'and a failure is stated, not swallowed')
  assert.match(view, /v-if="briefRun && !selectedCount" class="panel brief-run"/, 'one run, one receipt: the panel stands down while the bar carries it')

  /* The ticks end with the receipt, not at the click. */
  const write = view.slice(view.indexOf('async function writeSelectedBriefs'))
  const body = write.slice(0, write.indexOf('\n}'))
  assert.doesNotMatch(body, /clearSelection\(\)/, 'the batch does not clear its own box before it starts')
  const run = view.slice(view.indexOf('async function startBriefRun'))
  const timer = run.slice(run.indexOf('briefTimer = setTimeout'), run.indexOf('}', run.indexOf('briefTimer = setTimeout') + 200))
  assert.match(timer, /briefRun\.value = null[\s\S]{0,60}clearSelection\(\)/, 'the timer ends both together')

  /* And the bar's own colour change is not the only signal on a quiet machine. */
  assert.match(css, /\.goals-page \.bulkbar\[data-run='1'\]/, 'a running bar is tinted')
  assert.match(css, /\.goals-page \.bulkbar \.bulk-prog span/, 'and its fill is drawn')
  assert.match(css, /prefers-reduced-motion[\s\S]{0,120}bulk-prog/, 'which holds still on request')
})
})

test('a task starts a session with the goal in its first message', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const tasks = fs.readFileSync(path.join(SRC, 'views', 'TasksBacklogView.vue'), 'utf8')
  const goals = fs.readFileSync(path.join(SRC, 'lib', 'goals.js'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'NewThreadDialog.vue'), 'utf8')
  const runBox = fs.readFileSync(path.join(SRC, 'components', 'TeamRun.vue'), 'utf8')
  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')

  /* the row's conversation is a session, not a second drawer: entity, harness
     and model are asked once, and the message carries the goal by name. Both
     pages build it in `taskChatText`, so they cannot disagree. */
  assert.match(view, /<NewThreadDialog/, 'the goal page mounts the session dialog')
  assert.match(tasks, /<NewThreadDialog/, 'Tasks mounts the same session dialog')
  assert.match(goals, /goal: \$\{quoted\(goal\.title\)\}/, 'the first message names the goal')
  assert.match(goals, /task #\$\{numberOf\(task\)\} of \$\{\(goal\.tasks \|\| \[\]\)\.length\}/, 'and the task by number')
  assert.match(goals, /export function quoted\(/, 'a title is data, not mention syntax')
  assert.match(view, /taskChatText\(task, goal\.value\)/, 'the goal page builds the message in one place')
  assert.match(tasks, /taskChatText\(task, parent\)/, 'so does the backlog, with its row\'s goal')
  assert.match(tasks, /allow-chat/, 'a backlog row offers the conversation')
  assert.match(dialog, /message: \{ type: String, default: '' \}/, 'the dialog accepts a first message')
  assert.match(dialog, /v-model="form\.message"/, 'and shows it')
  /* The first message travels with the create call and the store starts the
     turn, so a session opened from a goal is never handed a sentence a window
     could drop. Only the Single tab carries one: a team thread is created empty
     and its purpose is typed in the thread's own composer, which is the box the
     leader's plan arrives under — one door for the first message, never two. */
  assert.match(dialog, /message: tab\.value === 'single' \? form\.message\.trim\(\) : ''/, 'Start sends the message with the create, from the Single tab')
  assert.match(dialog, /\.\.\.\(roster \? \{ team: roster \} : \{\}\)/, 'and the roster with it')
  assert.doesNotMatch(dialog, /What this team does/, 'the team tab no longer asks what the team is for: the thread does')
  assert.doesNotMatch(dialog, /pick-purpose/, 'and the key that focused that field is gone with it')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'chat-store.cjs'), 'utf8')
  assert.match(store, /function create\(\{[^}]*message/, 'the create accepts a first message')
  assert.match(store, /if \(intro\) \{/, 'a create with a question starts a turn')
  /* The turn is promised to `list()` before it is started, so the page that
     pressed Start paints it instead of an idle thread that offers the same
     question again. */
  assert.match(
    store,
    /starting\.add\(thread\.id\)\n    setImmediate/,
    'and starts it on the next tick, once the question is on disk and the row is promised',
  )
  assert.match(store, /const starting = new Set\(\)/, 'the promise is its own set')
  assert.match(store, /working: sending\.has\(thread\.id\) \|\| starting\.has\(thread\.id\)/, 'and the history reports it as working')
  assert.match(store, /async function askExisting/, 'the turn for an existing question has one entry point')
  assert.match(store, /appended \? userRow\(\) : thread\.messages\[thread\.messages\.length - 1\]/, 'the question is filled in, never pushed twice')
  assert.match(store, /if \(appended\) \{\n        const at = thread\.messages\.indexOf\(pendingRow\)/, 'a refusal keeps the person\'s sentence')
  assert.doesNotMatch(chat, /takeFirstMessage|handOff/, 'the chat no longer owns a handed-over message')

  /* A judge on the workers' own model is allowed and labelled, never refused:
     an entity's role is most of what it does, and the refusal cost a one-model
     machine its only check. The dialog warns, the verdict says which reading it
     was. */
  assert.doesNotMatch(dialog, /same model, same opinion/, 'the roster no longer refuses it')
  assert.match(dialog, /const sharedModel = computed/, 'it is computed instead')
  assert.match(dialog, /class="note"/, 'and said out loud in the pane')
  assert.match(runBox, /shares the workers' model/, 'the verdict names the kind of reading it was')
})

test('the plan keeps the order it was planned in', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')

  /* a row number is a reference; sorting by priority printed #1, #3, #2 */
  assert.match(view, /sort\(\(a, b\) => Number\(a\.seq \|\| 0\) - Number\(b\.seq \|\| 0\)\)/, 'the table reads by seq')
  assert.doesNotMatch(view, /const rank = \(task\)/, 'priority is a column, not the sort')
})

test('the table is a table: one column for priority and effort', () => {
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const css = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')

  assert.match(row, /class="eff-in">\{\{ effortWord\(task\.effort\) \}\}<\/span>/, 'effort renders in the priority cell')
  assert.doesNotMatch(row, /class="eff"/, 'and has no cell of its own')
  for (const host of [create, view]) {
    assert.match(host, /<span>Priority · effort<\/span>/, 'the header says what the column is')
  }
  assert.match(css, /\.goals-page \.task \.eff-in/, 'styled as a second line, not a second column')
})

test('a row menu escapes the card it opens over', () => {
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')
  const styles = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')

  /* the plan card and the task list clip for their rounded corners; a menu
     nested inside them is drawn but not clickable */
  assert.match(row, /<Teleport to="body">[\s\S]{0,900}class="tmenu-pop"/, 'the menu is teleported to the body')
  assert.match(row, /function placeMenu/, 'it positions itself from the trigger')
  assert.match(row, /getBoundingClientRect/, 'with a measured rect, not a guessed offset')
  assert.match(row, /window\.addEventListener\('scroll', onViewportChange, true\)/, 're-placed on scroll')
  assert.match(row, /onDocumentClick/, 'and closed by an outside click')
  assert.match(styles, /^\.tmenu-pop \{[\s\S]{0,120}position: fixed/m, 'the menu is fixed, not absolute')
  assert.match(
    styles,
    /@media \(max-width: 760px\)[\s\S]{0,400}\.goal-plan \.task\.task-wide/,
    'the goal table returns to four columns on a phone',
  )
  assert.doesNotMatch(styles, /\.goals-page \.tmenu-pop \{[\s\S]{0,120}position: absolute/, 'no scoped absolute menu is left')
})

test('removing a task asks on the row\'s own words', () => {
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'goal', 'RemoveTaskDialog.vue'), 'utf8')
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')

  /* the row still only says "remove"; each host decides what that means */
  assert.doesNotMatch(row, /confirm\(/, 'the row does not ask a question of its own')
  for (const host of [create, view]) {
    assert.match(host, /@remove="askRemove\(task\)"/, 'the menu asks before it writes')
    assert.match(host, /<RemoveTaskDialog/, 'one shared question, not a copy per page')
    assert.match(host, /:open="Boolean\(removeTarget\)"/, 'the dialog is mounted by the row it asks about')
  }
  assert.match(create, /note="Nothing is written yet/, 'a draft says the goal does not exist')
  assert.match(view, /note="This is saved to the goal/, 'a stored goal says it lands at once')
  assert.match(dialog, /useDialogDismiss\(\{/, 'the question closes on Esc')
  assert.match(dialog, /class="x mo-x"/, 'the close control is the shell\'s')
  assert.match(dialog, /btn-danger/, 'the write is the one that loses a row')
  assert.match(dialog, /emit\('confirm'\)/, 'the dialog asks; it does not write')
  assert.doesNotMatch(dialog, /call\(/, 'a question does not reach the call table')
})

test('the goal page is the report step 2 ended on', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')

  /* one band, a brief, a floor of numbers, one table — the page you land on is
     the plan you decided, not a second design of it */
  assert.match(view, /class="panel draft-brief goal-brief"/, 'the brief is step 2\'s brief')
  assert.match(view, /class="dsh-stats goal-stats"/, 'the numbers are the plan\'s floor')
  assert.match(view, /class="panel draft-plan goal-plan"/, 'one plan card')
  assert.match(view, /class="dhead"/, 'the table names its columns')
  assert.match(view, /v-for="task in sortedTasks"/, 'one list in reading order')
  assert.doesNotMatch(view, /tgroup|v-for="group in groups"/, 'no priority sections with a second add button')
  assert.equal((view.match(/class="add"/g) || []).length, 1, 'one + Task, in the plan header')
  assert.match(view, /DraftShape/, 'the shape is the same shape')
  assert.doesNotMatch(view, /planView === 'calendar'/, 'the calendar left the goal page for Tasks')
  assert.match(view, /TaskEditDialog/, 'the row opens the full editor step 2 offers')
  assert.match(view, /TaskDialog/, 'and + Task is the composer, not a blank row')
  assert.match(view, /Open in Tasks/, 'the plan links out to the destination its rows live in')
})

test('deleting a goal is archived-only, confirmed, and named', () => {
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalsArchiveView.vue'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'goal', 'DeleteGoalDialog.vue'), 'utf8')

  assert.match(store, /function deleteGoal/, 'one hard delete')
  assert.match(store, /Archive this goal before deleting it/, 'reachable only from the archive')
  assert.match(store, /entry\.tasks\.map\(\(task\) => task\.brief\?\.id\)/, 'it counts the goal\'s briefs')
  assert.match(store, /briefs: unique, keptBriefs/, 'and keeps the ones another goal links')
  assert.match(store, /if \(chats\[goal\.id\]\) \{[\s\S]{0,60}delete chats\[goal\.id\]/, 'the conversation goes with the record')
  assert.match(store, /images\[goal\.id\]/, 'and the picture')
  assert.match(rpc, /'goals\.delete'/, 'the verb')
  assert.match(rpc, /args\?\.purgeArtifacts === true/, 'the shelf files are an opt-in')
  assert.match(rpc, /artifacts\.remove\(\{ workspace: args\.workspace, id \}\)/, 'and are real files, not links')

  assert.match(view, /openDelete\(goal\)/, 'the row opens the dialog')
  assert.match(view, /targetBriefs/, 'the dialog is given only the deletable briefs')
  assert.match(dialog, /Also delete .* from the artifact shelf/, 'the briefs are a visible decision')
  assert.match(dialog, /I understand this cannot be undone/, 'and a second one')
  assert.match(dialog, /:disabled="!canDelete"/, 'the danger button waits for it')
  assert.match(dialog, /linked by another goal/, 'a shared brief is named as staying')
  assert.match(dialog, /useDialogDismiss/, 'the dialog closes on Esc')
})

test('the archive is a place, not a disappearance', () => {
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')
  const router = fs.readFileSync(path.join(SRC, 'router.js'), 'utf8')
  const subnav = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalsSubnav.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalsArchiveView.vue'), 'utf8')
  const goal = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const goals = fs.readFileSync(path.join(SRC, 'stores', 'goals.js'), 'utf8')

  assert.match(store, /function restore\(\{ workspace, id \} = \{\}\)/, 'restore clears the stamp')
  assert.match(store, /goal\.archivedAt = ''/, 'and changes nothing else')
  assert.match(rpc, /'goals\.restore'/, 'one verb for the archive page')
  assert.match(router, /name: 'goals-archive'/, 'the archive has an address')
  assert.match(subnav, /link\('goals-archive'\)/, 'and a tab, with a count')
  assert.match(subnav, /archivedGoalCount\(\)/, 'the count is the archive')
  assert.match(goals, /export const archivedGoals/, 'the page reads archived goals only')
  assert.match(view, /restoreGoal\(goal\.id, workspace\.value\)/, 'the row restores')
  /* the row prints the day, never the ISO stamp it is stored as */
  assert.match(
    view,
    /archived: day\(String\(goal\.archivedAt\)\.slice\(0, 10\)\)/,
    'the archived day is a day, not an ISO stamp',
  )
  assert.match(view, /archived \{\{ row\.archived \}\}/, 'and the roster prints that day')
  assert.match(view, /Nothing archived/, 'the empty state says nothing was deleted')
  assert.match(goal, /const archived = computed/, 'the goal page knows it is archived')
  assert.match(goal, /v-if="editable && archived"[\s\S]{0,160}Restore/, 'and offers restore instead of archive')
  assert.match(goal, /Archived \{\{ day\(String\(goal\.archivedAt\)\.slice\(0, 10\)\) \}\}/, 'with the same date')
})

test('the plan paragraph is a field, not a verdict', () => {
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')

  /* click the paragraph and it opens the app's composer: skills, mentions,
     Enhance — the same box the sentence and a thread use */
  assert.match(create, /class="dsh-body dsh-editable"/, 'the paragraph is a control')
  assert.match(create, /function startSummary/, 'a click opens it')
  assert.match(create, /class="dsh-body dsh-editor"/, 'in place, not in a dialog')
  assert.match(create, /<SlashComposer[\s\S]{0,500}summaryComposer/, 'the shared composer, not a textarea')
  assert.match(create, /@enhance="openSummaryEnhance"/, 'Enhance works on this field')
  assert.match(create, /enhanceTarget = ref\('sentence'\)/, 'the Enhance dialog knows which field it rewrites')
  assert.match(create, /draftSummary\.value = text/, 'and writes the summary when that is the target')
  assert.match(create, /function commitSummary/, 'blur commits')
  assert.match(create, /function cancelSummary/, 'Escape reverts')
  assert.match(create, /function onSummaryKey/, 'a field Escape is a revert, not a dialog dismissal')
  assert.match(create, /function onSummaryBlur[\s\S]{0,140}relatedTarget/, 'clicking the composer menu does not commit it')
  assert.match(create, /Click to write one/, 'an empty paragraph opens the same editor')
})

test('the summary fills the card, not a narrower reading measure', () => {
  const styles = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')
  assert.match(
    styles,
    /\.goals-page \.dbrief-main \.dsh-body,[\s\S]{0,140}max-width: none/,
    'the paragraph and its editor share the main column',
  )
  assert.match(styles, /\.goals-page \.dsh-editor \.cm,[\s\S]{0,80}width: 100%/, 'the composer fills it')
})

test('a new goal arrives dressed, dated, and with its briefs', () => {
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalCreateView.vue'), 'utf8')
  const goalPage = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')

  /* the pills already call it "Today + 1 w"; opening on it is the default */
  assert.match(create, /if \(!deadline\.value\) deadline\.value = addDays\(7\)/, 'a week is preselected')
  assert.match(create, /deadline\.value = addDays\(7\)/, 'and Start over keeps it')
  assert.match(create, /const defaultAppearance = \(\) =>/, 'a mark, a stage and a hue are picked')
  assert.match(create, /appearance: defaultAppearance\(\)/, 'Create sends them')
  assert.match(store, /appearance: appearanceOf\(goal\?\.appearance\)/, 'the store keeps them')
  assert.match(create, /backdrop: hash % 3 === 0 \? 'stars' : 'sky'/, 'a backdrop is selected, not white')
  assert.match(create, /color: COLORS\[hash % COLORS\.length\]\.hex/, 'and a colour')

  /* Two documents, two costs, two checkboxes. The goal brief is ONE turn and is
     what makes the rows readable, so it is on; a brief per task is a turn each,
     so it is chosen on the page where rows can be selected. */
  /* Two documents, two costs, two drawings. They shared one box and one line of
     prose at 540 px, which read as a footnote rather than a choice. */
  assert.match(create, /class="conf-brief" :data-on="planBrief/, 'one row per document, with its own state')
  assert.match(create, /class="conf-brief" :data-on="taskBriefs/, 'and the second one beside it')
  assert.equal((create.match(/class="cb-ico"/g) || []).length, 2, 'each option carries its own drawing')
  assert.equal((create.match(/<em>.*turn/g) || []).length, 2, 'and its price on a line of its own')
  const goalsCss = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')
  assert.match(goalsCss, /\.modal\.goalconfirm \{\n  width: min\(700px, 94vw\)/, 'the dialog grew to hold them')

  assert.match(create, /const planBrief = ref\(true\)/, 'the goal brief is on by default')
  assert.match(create, /const taskBriefs = ref\(false\)/, 'the per-task run is a choice')
  assert.match(create, /class="conf-briefs"/, 'named in the confirmation')
  assert.match(create, /planBrief: planBrief\.value/, 'the plan brief is sent with the create')
  assert.match(create, /taskBriefs: taskBriefs\.value/, 'and the per-task choice')
  assert.match(view, /const \{ planBrief, taskBriefs, \.\.\.goal \} = payload/, 'neither is stored on the goal')
  assert.match(view, /if \(runs\) query\.briefs = runs/, 'the page is told which runs to make')
  assert.match(goalPage, /async function startBriefRun/, 'one turn per task, in order')
  assert.match(goalPage, /const run = briefRun\.value/, 'mutating the proxy, so a finished run is visible')
  assert.match(goalPage, /event\.kind !== 'goal\.brief'/, 'the log comes from the turn')
  assert.match(goalPage, /class="panel brief-run"/, 'with the live panel')
  assert.match(goalPage, /run\.failed\.push/, 'a failed brief does not stop the rest')
  assert.match(goalPage, /delete query\.briefs/, 'the flag is removed so a reload does not spend twice')
})

test('a task brief is an artifact, linked not embedded', () => {
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const brief = fs.readFileSync(path.join(ROOT, 'electron', 'goal-brief.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')
  const edit = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskEditDialog.vue'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskBriefDialog.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')

  /* the task keeps a reference; the document lives on the shelf */
  assert.match(store, /function briefOf/, 'the brief is a small record, not a body')
  assert.match(store, /brief: briefOf\(raw\.brief\)/, 'a reload keeps the link')
  assert.ok(!/INSTRUCTION_MD/.test(brief), 'markdown is not a format a brief can be')
  assert.match(brief, /INSTRUCTION_HTML/, 'and a mockup is a self-contained document')
  assert.match(brief, /no scripts, no remote fonts|No scripts, no remote fonts/, 'with no network in the preview')
  assert.match(rpc, /'goals\.brief'/, 'one verb runs the turn, saves and links')
  assert.match(rpc, /'goals\.briefLink'/, 'linking an existing artifact spends nothing')
  assert.match(rpc, /artifacts\.saveText/, 'the document becomes a real artifact')
  assert.match(rpc, /goal\.privacy === 'workspace'\) artifact = artifacts\.share/, 'the shelf follows the goal privacy')
  assert.match(rpc, /if \(id\)[\s\S]{0,120}artifacts\.read/, 'an unlink never deletes the file')

  /* Reading is not this dialog's job: a brief is an artifact, so it is read in
     the one artifact surface the app already has — the page as a dialog over
     whatever opened it, with its own bar, actions and Escape. A second
     full-screen presentation of the same file was a second X and a second set
     of verbs to keep in sync. */
  assert.match(row, /class="tbrief-btn"/, 'a linked brief has a visible action')
  assert.match(row, /emit\('brief'\)/, 'and opens from the menu')
  assert.match(row, /emit\('write-brief'\)/, 'writing is its own door, because it spends a turn')
  assert.match(dialog, /useDialogDismiss/, 'the dialog closes on Esc')
  assert.match(dialog, /writeTaskBrief/, 'the page store owns the turn')
  assert.match(dialog, /<PickMenu/, 'link reuses the app picker')
  assert.match(dialog, /mode = ref\('write'\)/, 'opening starts at a choice, never at a turn')
  assert.match(dialog, /openArtifactPreview/, 'and the document opens in the app artifact dialog')

  /* The level is asked where the document is asked for — and it is still the
     goal's field: one truth, inherited by the plan and every later brief. A
     per-brief override would be a second answer to the same question. */
  assert.match(dialog, /await updateGoal\(props\.goal\.id, \{ level: id \}/, 'the level writes the goal')
  assert.match(dialog, /role="radiogroup" aria-label="How technical the brief is"/, 'as one segmented choice')
  assert.match(dialog, /v-for="option in levelWords"/, 'from the shared three words')
  assert.doesNotMatch(dialog, /class="brief-format"/, 'no card inside the card: a format is a segment, not a panel')
  assert.doesNotMatch(dialog, /ArtifactHtmlPreview/, 'the brief dialog does not render a second preview')
  assert.doesNotMatch(dialog, /data-mode="view"|mode = 'view'/, 'it has no view mode')

  /* the goal page owns both doors, and mounts the artifact dialog itself —
     ChatView is not on this route, so "Full page" would open nothing */
  assert.match(view, /<TaskBriefDialog/, 'the goal page hosts the writing dialog')
  assert.match(view, /<ArtifactDialog \/>/, 'and the artifact dialog')
  assert.match(
    view,
    /function openBrief\(task\) \{[\s\S]{0,200}?openArtifactPreview\(task\.brief\.id\)/,
    'a linked brief is read through that dialog',
  )
  assert.match(view, /Full page/, 'the goal brief offers the same full page')
  assert.match(view, /@click="openArtifactPreview\(goal\.brief\.id\)"/, 'which is the artifact dialog over this page')

  /* The plan card's two verbs are shortcuts like every other control, and the
     key is printed on the control it belongs to. */
  const catalog = fs.readFileSync(path.join(SRC, 'lib', 'shortcuts.js'), 'utf8')
  assert.match(catalog, /id: 'goal-chat'/, 'Chat has a catalog entry')
  assert.match(catalog, /id: 'task-new'[\s\S]{0,220}Add a task dialog/, 'and Add a task covers the goal page too')
  assert.match(view, /const chatKey = shortcutLabel\('goal-chat'\)/, 'the page reads the key from the catalog')
  assert.match(view, /\+ Task<kbd class="add-kbd">\{\{ taskKey \}\}<\/kbd>/, 'the button prints its key')
  assert.match(view, /Chat<kbd class="add-kbd">\{\{ chatKey \}\}<\/kbd>/, 'and so does Chat')
  assert.match(view, /if \(dialogDepth\(\)\) return/, 'a modal owns the keyboard while it is open')
  assert.match(view, /el\.closest\('input, textarea, select, \[contenteditable="true"\]'\)/, 'and a key typed into a field is text')
})

test('the goals sub-pages share one roster and one calendar', () => {
  const index = fs.readFileSync(path.join(SRC, 'views', 'GoalsView.vue'), 'utf8')
  const archive = fs.readFileSync(path.join(SRC, 'views', 'GoalsArchiveView.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'views', 'GoalCreateView.vue'), 'utf8')
  const backlog = fs.readFileSync(path.join(SRC, 'views', 'GoalsBacklogView.vue'), 'utf8')
  const calendarPage = fs.readFileSync(path.join(SRC, 'views', 'GoalsCalendarView.vue'), 'utf8')
  const calendar = fs.readFileSync(path.join(SRC, 'components', 'goal', 'DraftCalendar.vue'), 'utf8')
  const styles = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')

  /* The index, the archive and the create step are the roster band — the
     entities page's material — and none of them draws a scene behind the page.
     A cabinet is the page's paper, not an animation under a table. */
  for (const [name, source] of [['index', index], ['archive', archive], ['create', create]]) {
    assert.match(source, /class="ent-band goals-page/, `${name} is on the roster band`)
    assert.doesNotMatch(source, /<GoalBackdrop/, `${name} draws no backdrop`)
  }
  assert.match(index, /<GoalsSubnav>/, 'the index keeps the second tier')
  assert.match(index, /class="ent-hero"/, 'and the cabinet')
  assert.match(index, /class="ent-table goals-table"/, 'with a bounded roster')
  assert.match(index, /id="inventory-search"/, 'the roster carries its one filter')
  assert.match(styles, /\.goals-table \{[\s\S]{0,120}--cols:/, 'the column list is the page\'s')

  /* The backlog and the calendar are still on the old stage: they left Goals for
     Tasks but render under their old addresses with the backdrop they had. */
  for (const [name, source] of [['backlog', backlog], ['calendar', calendarPage]]) {
    assert.match(source, /class="view detail-view goals-stage"/, `${name} is on the stage`)
    assert.match(source, /<GoalBackdrop variant="sky"/, `${name} draws the backdrop`)
  }
  assert.match(styles, /\.view\.detail-view\.goals-stage > \.goals-sky/, 'the stage positions the sky')
  assert.match(styles, /\.goals-stage > \.goals-subnav,[\s\S]{0,80}position: relative/, 'and keeps the page above it')
  assert.match(
    styles,
    /\.view\.detail-view\.goals-stage,[\s\S]{0,120}min-height: 100%/,
    'a short stage fills the scroller, so the sky has no white strip under it',
  )

  /* the calendar page is the plan calendar, not a second one */
  assert.match(calendarPage, /<DraftCalendar/, 'the calendar page mounts the shared calendar')
  assert.match(calendarPage, /:due-goals="openGoals\(\)"/, 'goal deadlines are due chips')
  assert.match(calendarPage, /v-model:month="monthModel"/, 'the month stays in the address')
  assert.match(calendarPage, /class="agenda"/, 'a phone gets the agenda, not 53 px cells')
  assert.match(calendar, /entries: \{ type: Array/, 'the grid can span goals')
  assert.match(calendar, /dcal-chip-due/, 'a deadline is its own chip')
  assert.match(calendar, /emit\('update:month'/, 'the month can be owned by the page')
})

test('the tasks pages wear the goals roster band', () => {
  const backlog = fs.readFileSync(path.join(SRC, 'views', 'TasksBacklogView.vue'), 'utf8')
  const calendarPage = fs.readFileSync(path.join(SRC, 'views', 'TasksCalendarView.vue'), 'utf8')
  const subnav = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TasksSubnav.vue'), 'utf8')
  const calendar = fs.readFileSync(path.join(SRC, 'components', 'goal', 'DraftCalendar.vue'), 'utf8')
  const styles = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')

  /* Both pages are the roster band, with no scene behind them — the same bargain
     the goals index keeps. */
  for (const [name, source] of [['backlog', backlog], ['calendar', calendarPage]]) {
    assert.match(source, /class="ent-band goals-page tasks-band/, `${name} is on the roster band`)
    assert.doesNotMatch(source, /<GoalBackdrop/, `${name} draws no backdrop`)
    assert.match(source, /class="ent-hero"/, `${name} has the cabinet`)
    assert.match(source, /class="ent-strip"/, `${name} states its facts as keys`)
  }
  assert.match(backlog, /id="inventory-search"/, 'the backlog carries its one filter')
  assert.match(backlog, /class="ent-tool"/, 'and the roster toolbar')
  assert.match(backlog, /class="ent-seg"/, 'with the state segments')
  assert.match(backlog, /class="bt-scroll"/, 'the rows are one bounded scroller')
  assert.match(styles, /\.tasks-band \.bt-scroll \{[\s\S]{0,120}max-height:/, 'bounded by the band')
  assert.match(styles, /\.tasks-band \.bt-foot \{[\s\S]{0,80}border-radius/, 'the footer stays outside it')

  /* the bar's verbs are the page's, and the calendar keeps `Today` there while
     the month itself is still the shared `DraftCalendar` */
  assert.match(subnav, /\$slots\.actions/, 'the tasks bar offers the page actions')
  assert.match(calendarPage, /<TasksSubnav>/, 'the calendar mounts that bar')
  assert.match(calendarPage, /@click="go\(stamp\(today\(\)\)\)"[\s\S]{0,40}Today/, 'with Today on it')
  assert.match(calendarPage, /<DraftCalendar/, 'the calendar page mounts the shared calendar')
  assert.match(calendarPage, /:due-goals="openGoals\(\)"/, 'goal deadlines are due chips')
  assert.match(calendarPage, /v-model:month="monthModel"/, 'the month stays in the address')
  assert.match(calendarPage, /class="agenda"/, 'a phone gets the agenda, not 53 px cells')
  assert.match(calendar, /entries: \{ type: Array/, 'the grid can span goals')
  assert.match(calendar, /dcal-chip-due/, 'a deadline is its own chip')
  assert.match(calendar, /emit\('update:month'/, 'the month can be owned by the page')
})

test('a page\u2019s main verb in the top bar is the primary button', () => {
  /* `btn-ink` is a screen whose whole purpose is one commit (an editor's Save),
     not a page's main action. The second bar's main verb is the accent primary
     on every destination that has one, so a reader cannot mistake the black
     commit button for "this page does one thing". */
  const bar = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')
  const expectPrimary = (file, pattern, label) => {
    const source = fs.readFileSync(path.join(SRC, 'views', file), 'utf8')
    assert.match(source, pattern, label)
  }

  expectPrimary(
    'EntitiesView.vue',
    /class="btn btn-sm btn-primary" type="button" @click="newEntity"/,
    'New entity is the page primary',
  )
  expectPrimary(
    'EntityDetailView.vue',
    /class="btn btn-primary" type="button" @click="chat"/,
    'the entity page opens chat with the primary',
  )
  expectPrimary(
    'GoalsView.vue',
    /class="btn btn-sm btn-primary" :to="\{ name: 'goal-new'/,
    'New goal is the page primary',
  )
  expectPrimary(
    'TasksBacklogView.vue',
    /class="btn btn-sm btn-primary" type="button" @click="openNew"/,
    'New task is the page primary',
  )
  expectPrimary(
    'TasksCalendarView.vue',
    /class="btn btn-sm btn-primary" type="button" @click="go\(stamp\(today\(\)\)\)"/,
    'Today is the calendar bar\u2019s one verb, and it is primary',
  )
  expectPrimary(
    'AutomationsView.vue',
    /class="btn btn-sm btn-primary" type="button" @click="openDialog\(\)"/,
    'New automation is the page primary',
  )
  expectPrimary('AutomationView.vue', /class="btn btn-sm btn-primary"/, 'Run now is primary on the detail')
  expectPrimary(
    'ArtifactsIndexView.vue',
    /class="btn btn-primary" type="button" :disabled="uploading" @click="pickUpload"/,
    'Upload is the shelf\u2019s primary',
  )
  expectPrimary(
    'MachineDetailView.vue',
    /class="btn btn-primary" type="button" :disabled="Boolean\(busy\) \|\| missing" @click="scan"/,
    'Test & scan is the machine primary',
  )
  expectPrimary('SkillDetailView.vue', /class="btn btn-sm btn-primary"[\s\S]{0,100}@click="attach"/, 'Attach is primary')
  expectPrimary('OverviewView.vue', /class="btn btn-primary" type="button" @click="newThread"/, 'New conversation is primary')

  /* one primary per surface: the empty state repeats the bar's verb, not the
     accent */
  assert.match(
    fs.readFileSync(path.join(SRC, 'views', 'EntitiesView.vue'), 'utf8'),
    /<button class="btn btn-sm" type="button" @click="newEntity">New entity<\/button>/,
    'the empty state does not draw a second accent',
  )
  assert.match(bar, /\.tasks-band \.ent-tool/, 'the band keeps the toolbar grammar')
})

test('the automations pages: calendar box and rail-led index (ENTITY-119/120)', () => {
  const list = fs.readFileSync(path.join(SRC, 'views', 'AutomationsView.vue'), 'utf8')
  const calendar = fs.readFileSync(path.join(SRC, 'views', 'AutomationsCalendarView.vue'), 'utf8')
  const grid = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationsCalendar.vue'), 'utf8')
  const row = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationRow.vue'), 'utf8')
  const subnav = fs.readFileSync(
    path.join(SRC, 'components', 'automation', 'AutomationsSubnav.vue'),
    'utf8',
  )
  const filterRail = fs.readFileSync(
    path.join(SRC, 'components', 'automation', 'AutomationsFilterRail.vue'),
    'utf8',
  )
  const calendarRail = fs.readFileSync(
    path.join(SRC, 'components', 'automation', 'AutomationsCalendarRail.vue'),
    'utf8',
  )
  const styles = fs.readFileSync(path.join(SRC, 'styles', 'automations-views.css'), 'utf8')

  /* The tab is Calendar on both pages; the old Month page name is gone. */
  assert.match(subnav, /link\('automations-calendar'\)/, 'the calendar is a tab')
  assert.match(subnav, />\s*Calendar\s*<\/router-link>/, 'the tab reads Calendar')
  assert.doesNotMatch(subnav, />\s*Month\s*<\/router-link>/, 'the tab no longer reads Month')
  assert.doesNotMatch(calendar, /The month/, 'the calendar page has no old h1')
  assert.doesNotMatch(calendar, /class="ent-hero"/, 'the calendar has no hero band')
  assert.doesNotMatch(calendar, /class="ent-strip"/, 'the calendar has no facts strip')
  assert.match(calendar, /@click="go\(monthKey\(now\)\)"[\s\S]{0,30}Today/, 'Today sits in the bar')
  assert.match(calendar, /<AutomationsCalendar/, 'the calendar page mounts the shared grid')
  assert.match(calendar, /class="agenda"/, 'the phone keeps the agenda')

  /* The calendar box: toolbar, week | month, fitted 06–20 grid beside the shell rail. */
  assert.match(grid, /class="calbar2"/, 'one toolbar')
  assert.match(grid, /class="calrange"/, 'the range switch')
  assert.match(grid, />Week<\/button>[\s\S]{0,160}>Month<\/button>/, 'Week | Month')
  assert.doesNotMatch(grid, /class="calrail"/, 'the calendar key lives in the shell rail')
  assert.match(calendarRail, /class="calrail-body"/, 'the calendar key has a shell rail body')
  assert.match(calendarRail, /class="calrow"/, 'one row per automation in the rail')
  assert.match(calendarRail, /class="minimonth"/, 'the mini-month is in the shell rail')
  assert.match(grid, /class="wcard"/, 'a firing is a card')
  assert.match(grid, /class="wgrid"/, 'week time grid')
  assert.match(grid, /06:00|hourLabels|46/, 'the fitted hour scale')
  assert.match(grid, /class="mgrid"/, 'Month survives in the same box')
  assert.match(styles, /\.calbody\s*\{[\s\S]{0,180}display:\s*flex;/, 'the calendar fills the page beside the shell rail')
  assert.match(styles, /grid-template-rows:\s*44px 24px 644px 24px/, '06–20 at 46px/h with collapsed night')

  /* The index: shell rail filters, full-width two-component list, no status tag column. */
  assert.doesNotMatch(list, /class="arail"/, 'filters live in the shell rail, not inside the page')
  assert.match(filterRail, /class="arail-body"/, 'filters are the shell rail body')
  assert.match(filterRail, /type="checkbox"/, 'facets are multi-select checkboxes')
  assert.match(filterRail, /class="aviews"/, 'saved views are in the rail')
  assert.match(list, /class="amain"/, 'the full-width list column')
  const main = list.slice(list.indexOf('<div class="amain">'), list.indexOf('<AutomationDialog'))
  assert.match(main, /class="afilter"/, 'component 1 is the search filter bar')
  assert.match(main, /class="alist"/, 'component 2 is the table')
  assert.match(list, /class="achip"/, 'applied filters are removable chips')
  assert.match(list, /class="agroup-h"/, 'rows are grouped by when they next fire')
  assert.match(list, /class="ent-search afilter-search"/, 'search lives in the filter bar')
  assert.doesNotMatch(list, /class="ent-hero"/, 'the index has no hero band')
  assert.doesNotMatch(list, /class="ent-seg"/, 'the old status segments are gone')
  assert.doesNotMatch(row, /class="c-st"/, 'no status tag column in a row')
  assert.doesNotMatch(row, /run by/, 'the creator moved to the record')
  assert.match(row, /class="c-next"/, 'Next cell carries blocked/paused facts')
  assert.match(styles, /--at:\s*22px minmax\(0, 1fr\) 168px 176px 148px 24px/, 'the six tracks')
  assert.match(styles, /width:\s*min\(100% - \(2 \* var\(--view-pad\)\), 1440px\)/, 'the wide band')
})

test("an automation's page: countdown hero and a toggled Ask rail", () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'AutomationView.vue'), 'utf8')
  const rail = fs.readFileSync(
    path.join(SRC, 'components', 'automation', 'AutomationAskRail.vue'),
    'utf8',
  )
  const styles = fs.readFileSync(path.join(SRC, 'styles', 'automations.css'), 'utf8')

  assert.match(view, /class="entp-xp automation-xp automation-countdown"/, 'the hero carries the countdown block')
  assert.match(view, /previousFiring\(/, 'the track is the elapsed fraction of the interval')
  assert.doesNotMatch(view, />\s*LV\s*</, 'the hero no longer dresses runs as levels')
  assert.doesNotMatch(view, /const experience = computed\(/, 'no level arithmetic remains')
  assert.doesNotMatch(view, /class="entp-chips"[\s\S]{0,900}run by/, 'the hero chips drop run by')
  assert.match(view, /:data-ask="ask\.open \? '1' : '0'"/, 'the page root toggles the rail like the connector page')
  assert.match(view, /<AskButton[\s\S]{0,120}subject="this automation"/, 'the bar carries the connector Ask toggle')
  assert.match(view, /<AutomationAskRail/, 'the connector page rail is mounted')
  assert.doesNotMatch(view, /PromptEnhanceDialog/, 'the Enhance dialog is retired')
  assert.doesNotMatch(view, /automation-enh/, 'no Enhance button remains')
  assert.doesNotMatch(view, /class="[^"]*prompt-b/, 'the dead prompt-b class is gone')
  assert.doesNotMatch(view, /<span class="t">Properties<\/span>/, 'Properties leaves the page')
  assert.doesNotMatch(view, /<span class="t">Next firings<\/span>/, 'Next firings leaves the page')
  const frame = fs.readFileSync(path.join(SRC, 'components', 'ask', 'AskRailFrame.vue'), 'utf8')
  assert.match(rail, /<AskRailFrame/, 'the automation rail uses the shared frame')
  assert.match(rail, /<RailFoot/, 'the automation rail uses the shared composer foot')
  assert.match(frame, /id="ask-rail"/, 'the shared rail id')
  assert.match(frame, /class="ar-head"/, 'the shared rail head')
  assert.match(frame, /class="ar-body"/, 'the shared rail body')
  assert.match(frame, /class="ar-resize"/, 'the shared rail resize edge')
  assert.match(frame, /class="ar-x"/, 'the shared rail close control')
  assert.match(frame, /useDialogDismiss/, 'Escape closes the rail through the stack')
  assert.match(rail, /Ask for a change to the prompt/, 'Ask names the automation prompt change')
  assert.doesNotMatch(rail, />\s*Configure\s*</, 'no Configure tab in the rail')
  assert.match(rail, /Apply to prompt/, 'Apply to prompt leaves the draft dirty')
  assert.match(styles, /\.automations-page \.panel-b \{\s*padding: 0/, 'panel bodies are flush')
  assert.match(styles, /\.run-del \{\s*opacity: 0/, 'the run Delete is hidden at rest')
  assert.match(view, /allRuns\.value\.slice\(0,/, 'the log is bounded by the last eight')
})

test('the backlog is searchable and names the entity', () => {
  const backlog = fs.readFileSync(path.join(SRC, 'views', 'GoalsBacklogView.vue'), 'utf8')

  assert.match(backlog, /class="bt-search"/, 'a keyword field in the filter row')
  assert.match(backlog, /v-model="search"/, 'bound to the query')
  assert.match(backlog, /<PickMenu head="Goal"/, 'and a goal picker')
  assert.match(backlog, /goalFilter\.value && row\.goal\.id !== goalFilter\.value/, 'both filter the rows')
  assert.match(backlog, /writeQuery\(\{ q: search\.value\.trim\(\) \}\)/, 'the search is in the address')
  assert.match(backlog, /writeQuery\(\{ goal: id \}\)/, 'and so is the goal')
  assert.doesNotMatch(backlog, /<span>Source<\/span>/, 'the source column is gone')
  assert.match(backlog, /show-entity[\s\S]{0,80}:show-source="false"/, 'the entity takes its place')
})

test('the goal brief reads summary, next, numbers, timeline', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')

  /* the paragraph the plan was decided on survives the write */
  assert.match(create, /summary: draftSummary\.value/, 'Create stores the plan\'s paragraph')
  assert.match(store, /summary: text\(raw\.summary, 1_400\)/, 'and the file keeps it')
  assert.match(view, /const summaryText = computed/, 'an older goal still gets a sentence')

  /* summary, then the numbers, then the timeline — the bar is a reading of the
     numbers, not their header; the next-up list was removed from the brief */
  assert.match(view, /dsh-t">Summary</, 'the brief is the summary')
  assert.doesNotMatch(view, /GoalNext/, 'the next-up list is gone from the page')
  assert.match(view, /class="dsh-stats goal-stats"/, 'the numbers follow')
  assert.match(view, /class="goal-timeline"[\s\S]{0,120}<GoalBar/, 'the timeline is its own row, last')
  assert.doesNotMatch(view, /GoalSources/, 'the sources panel is gone')
  assert.match(store, /function appearanceOf/, 'appearance is validated at the write')

  /* the goal page is not a second design of step 2 */
  assert.match(view, /DraftShape/, 'the shape is shared')
  assert.match(view, /TaskEditDialog|TaskDialog/, 'the editors are shared')
})

test('the goal name is edited where it is read', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')

  assert.match(view, /function startTitle/, 'a click starts the edit')
  assert.match(view, /class="goal-title-input"/, 'the title becomes a field in place')
  assert.match(view, /function onTitleKey/, 'one handler for the field')
  assert.match(view, /if \(event\.key === 'Enter'\)[\s\S]{0,80}commitTitle/, 'Enter saves')
  assert.match(view, /event\.key === 'Escape'[\s\S]{0,80}cancelTitle/, 'Escape puts it back')
  assert.match(store, /if \(title !== undefined\)/, 'the store accepts a rename')
  assert.match(store, /A goal needs a title/, 'and refuses an empty one')
})

test('the brief is four numbers and the next rows, nothing else', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const next = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalNext.vue'), 'utf8')

  assert.match(view, /class="dsh-stats goal-stats"/, 'the goal page sizes its own strip')
  assert.doesNotMatch(view, /label: 'Next'/, 'the Next cell is gone')
  assert.equal((view.match(/label: '(Done|Open|Late|Deadline)'/g) || []).length, 4, 'four numbers')
  assert.match(next, /<div v-if="!bare" class="panel-h">/, 'inside the brief the list has no heading')
  assert.match(next, /<div v-if="!bare" class="panel-note">/, 'and no ranking footnote')
})

test('a calendar chip says what it is', () => {
  const calendar = fs.readFileSync(path.join(SRC, 'components', 'goal', 'DraftCalendar.vue'), 'utf8')
  const styles = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')

  assert.match(calendar, /function showTip/, 'one tooltip for the grid')
  assert.match(calendar, /class="dcal-tip"/, 'the chip carries its own reading')
  assert.match(calendar, /priorityWord\(tip\.task\.priority\)/, "with the row's facts")
  assert.match(calendar, /effortWord\(tip\.task\.effort\)/, 'effort included')
  assert.match(calendar, /tabindex="0"[\s\S]{0,200}showTip/, 'focus opens it too')
  assert.match(styles, /\.dcal-tip \{[\s\S]*position: fixed/, 'fixed, so a day cell cannot clip it')
})

test('a goal can wear its own appearance', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCustomizeDialog.vue'), 'utf8')
  const backdrop = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalBackdrop.vue'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')
  const index = fs.readFileSync(path.join(SRC, 'views', 'GoalsView.vue'), 'utf8')

  assert.match(view, /Customize/, 'the head offers it')
  assert.match(view, /class="btn btn-primary"[\s\S]{0,400}Customize/, 'Customize is the coloured verb')
  assert.match(view, /@click="archive"/, 'Archive stays a verb of its own')
  assert.match(dialog, /useDialogDismiss/, 'it closes on Esc')
  assert.match(dialog, /EMOJI_GROUPS/, 'the entity page\'s emoji library')
  assert.match(dialog, /class="gc-drawer"/, 'opened as a drawer, not a row of guesses')
  assert.match(dialog, /mk-wheel/, 'and the same colour wheel the mark picker uses')
  assert.match(dialog, /const BACKDROPS/, 'a backdrop picker')
  assert.match(dialog, /canvas\.toDataURL\('image\/jpeg', 0\.82\)/, 'an upload is downscaled')
  assert.match(dialog, /1600/, 'to a bounded edge')
  assert.match(dialog, /emit\('apply', \{ appearance: next, image \}\)/, 'the page owns the write')
  assert.match(dialog, /cleared\.value = true/, 'switching away does not delete the picture')
  assert.match(view, /async function applyAppearance/, 'the page saves it')
  assert.match(view, /saveGoalImage/, 'and the image with it')
  assert.match(store, /const IMAGE_FILE = 'goals\.images\.json'/, 'the picture is not in the goals file')
  assert.match(store, /MAX_IMAGE/, 'and it is bounded')
  assert.match(rpc, /'goals\.image'/, 'read on demand')
  assert.match(rpc, /'goals\.imageSave'/, 'written once')
  assert.match(backdrop, /variant/, 'the same backdrop, chosen')
  assert.match(backdrop, /goals-stars/, 'with a second animated option')
  assert.match(index, /appearance\?\.icon/, 'the icon is the mark the index shows')
})

test('a stored goal can pin a row', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')
  const lib = fs.readFileSync(path.join(SRC, 'lib', 'goals.js'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')

  assert.match(row, /pinnable: \{ type: Boolean, default: false \}/, 'a pin is its own prop, not the draft lock')
  assert.match(row, /emit\('lock'\)/, 'the menu toggles it')
  assert.match(row, /\{\{ locked \? 'Unlock task' : 'Lock task' \}\}/, 'the word says which way it goes')
  assert.match(row, /v-if="!locked" type="button" role="menuitem"[^>]*emit\('edit'\)/, 'a pinned row is not edited')
  assert.match(row, /v-if="!locked" type="button" role="menuitem"[^>]*emit\('remove'\)/, 'and not removed')
  assert.match(view, /:pinnable="editable"/, 'only an editable goal offers the pin')
  assert.match(row, /class="tlock-btn"/, 'the lock is a visible control, not only a menu item')
  assert.match(row, /aria-pressed="locked \? 'true' : 'false'"/, 'and it says whether it is on')
  assert.match(view, /async function toggleLock/, 'the page writes it')
  assert.match(lib, /numberOf\(task\) === n && !task\.locked/, 'a proposal cannot edit a pin')
  assert.match(store, /is locked, so it cannot be removed/, 'and the store refuses to drop one')
})

test('a task has a number a sentence can point at', () => {
  const lib = fs.readFileSync(path.join(SRC, 'lib', 'goals.js'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const styles = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')

  /* one number per row, assigned once: a renumber would make every earlier "#3"
     in a conversation or a commit point at another row */
  assert.match(lib, /export const numberOf/, 'the number is read in one place')
  assert.match(lib, /export const nextSeq/, 'a new row takes the next number')
  assert.match(lib, /export function withSeqs/, 'a draft is numbered as it is arranged')
  assert.doesNotMatch(lib, /seq:\s*Math\.random|seq:\s*Date\.now/, 'a number is not a timestamp')

  assert.match(store, /seq: Number\.isInteger\(Number\(raw\.seq\)\)/, 'the file keeps the number')
  assert.match(store, /numbers\.has\(task\.seq\)/, 'two rows never share a number')

  assert.match(row, /:data-seq="number \|\| undefined"/, 'the row prints the number it has')
  assert.match(styles, /content: '#' attr\(data-seq\)/, 'the number is a prefix, not a new column')
  assert.match(create, /withSeqs\(/, 'a drafted plan is numbered')
  assert.match(create, /seq: nextSeq\(tasks\.value\)/, 'an added row takes the next number')
  assert.match(view, /seq: nextSeq\(goal\.value\?\.tasks\)/, 'a stored add is numbered too')
})

test('a composer outside the dock keeps document order', () => {
  const drawer = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalChatDrawer.vue'), 'utf8')
  const chat = fs.readFileSync(path.join(SRC, 'styles', 'chat.css'), 'utf8')
  const goals = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')
  const composer = fs.readFileSync(path.join(SRC, 'components', 'SlashComposer.vue'), 'utf8')

  /* the dock orders its row; every other host uses the markup's order, so the
     send button is the last thing in the row instead of sitting before a grow
     that was ordered after it */
  assert.match(chat, /\.cp-dock \.slash-grow \{/, 'the order belongs to the dock')
  const base = chat.slice(chat.indexOf('.slash-grow {'), chat.indexOf('.cp-dock .slash-grow'))
  assert.doesNotMatch(base, /order:/, 'no order outside the dock')

  /* the `/` and `@` menu is absolute: a host that mounts the composer directly
     gives it a positioning context, or the menu opens off the panel */
  assert.match(goals, /\.goalchat \.slash-compose \{[^}]*position: relative/, 'the drawer anchors its composer')

  /* the menu is a surface: Escape closes it before the dialog it sits in */
  assert.match(composer, /useDialogDismiss\(\{ active: \(\) => boxOpen\.value, close: settle \}\)/, 'the menu is in the Escape stack')
})

test('a control that cannot act is not drawn', () => {
  const drawer = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalChatDrawer.vue'), 'utf8')

  /* the drawer cannot stop a oneshot turn and has no enhance handler, so it
     draws neither — a visible control that does nothing is worse than none */
  assert.match(drawer, /:show-enhance="false"/, 'no Enhance in the drawer')
  assert.doesNotMatch(drawer, /:sending="sending"/, 'no stop button for a turn that cannot stop')
  assert.match(drawer, /class="model-spin"/, 'the wait is the app spinner, not a bespoke pulse')
})

test('a conversation about a plan lives with the plan', () => {
  const drawer = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalChatDrawer.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const rpc = fs.readFileSync(path.join(ROOT, 'electron', 'rpc.cjs'), 'utf8')
  const chat = fs.readFileSync(path.join(ROOT, 'electron', 'goal-chat.cjs'), 'utf8')

  /* no rail: a goal conversation is not a thread, and it must not spawn one */
  assert.doesNotMatch(drawer, /createThread|setChatDraft|hub\.chat/, 'the drawer does not touch the chat store')
  assert.match(rpc, /'goals\.chat': \(args\) => goalChat\.chat/, 'one verb runs one turn')
  assert.match(rpc, /'goals\.chats'/, 'the transcript is read when the drawer opens')
  assert.match(rpc, /'goals\.chatSave'/, 'and saved with the goal')
  assert.match(store, /const CHAT_FILE = 'goals\.chats\.json'/, 'the index never pays for a transcript')
  assert.match(store, /MAX_CHAT_MESSAGES/, 'a conversation is bounded')
  assert.match(chat, /They are not the plan|locked/, 'the model is told what it may not touch')

  /* step 2 and step 3 only: a plan is what a conversation can point at */
  assert.match(create, /chatOpen && step === 2/, 'step 1 has no drawer')
  assert.match(view, /chatOpen && editable/, 'the goal page has one, and a read-only goal does not')

  /* the card asks; the host writes */
  assert.match(drawer, /emit\('apply', entry\.proposal\)/, 'the card hands the proposal over')
  assert.match(drawer, /Apply to the plan/, 'the verb says what it does')
  assert.match(drawer, /function discard/, 'a proposal can be dropped without a write')
  assert.match(drawer, /useDialogDismiss/, 'Esc closes the drawer')
  assert.match(drawer, /class="x mo-x gc-x"/, 'the close control is the shell\'s')
  assert.match(create, /function applyProposal/, 'the page owns the draft write')
  assert.match(create, /applyOps\(/, 'the page applies the operations')
  assert.match(view, /function applyProposal/, 'the goal page owns the stored write')
  assert.match(view, /patch\.tasks = applyOps/, 'one write for sentence and rows')
})

test('a plan edit is local, not a planning turn', () => {
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskDialog.vue'), 'utf8')

  /* adding, editing and removing are writes to the list. Dates were reasoned
     together, but buying a whole re-plan per keystroke is the thing that made
     the step expensive; a hand-edited plan may drift, and that is the trade. */
  assert.doesNotMatch(create, /revisePlan\(/, 'no planning turn on an edit')
  assert.match(create, /function submitTask[\s\S]{0,500}?tasks\.value = \[\.\.\.tasks\.value/, 'adding appends')
  assert.match(create, /function removeTask[\s\S]{0,200}?tasks\.value = tasks\.value\.filter/, 'removing filters')
  assert.doesNotMatch(create, /revising/, 'there is no busy list for a turn that does not run')
  assert.match(create, /@click="addTask"/, '+ Task opens the composer')
  assert.match(dialog, /SlashComposer/, "the new task is written in the app's composer, not a form")
  assert.match(dialog, /Add task/, 'the dialog says what pressing it does')
  assert.match(dialog, /no planning\s+turn is spent/, 'the copy says the turn is not spent')
  /* the task's entity is picked with the app's picker, the same one the goal's
     own form uses — not a native select and not the planner's guess alone */
  assert.match(dialog, /<PickMenu[\s\S]{0,220}?icons="entity"/, "the entity is the app's picker")
  assert.match(dialog, /class="x mo-x"/, "the close control is the shell's")
})

test("a task's source is an attachment, not a second field", () => {
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const add = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskDialog.vue'), 'utf8')
  const edit = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskEditDialog.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')

  /* the composer already carries attachments; a second Source input asked the
     person to type a path the box could have kept */
  assert.doesNotMatch(edit, /Source <span class="opt">/, 'there is no separate Source field')
  assert.doesNotMatch(edit, /file\.reveal/, 'nothing asks the OS to reveal a source')
  assert.match(add, /v-model:attachments="attachments"/, 'the add dialog keeps them')
  assert.match(edit, /v-model:attachments="attachments"/, 'the edit dialog keeps them')
  assert.match(create, /submitTask\(text, entityName, attached/, 'the attachment list reaches the page')
  assert.match(create, /attached\[0\]/, 'the first one is the source')
  /* only the reference is stored: the bytes belong to the turn, not the goal */
  assert.match(store, /value: text\(raw\?\.value, 1000\)/, 'a token keeps its location, not its data')
})

test('a forced close is the app\'s `.x`, never a bare `.mo-x`', () => {
  /* `docs/design/common-mistakes.md`, *a dialog's close X floats over the page's
     own toolbar*: `.mo-x` is placement only (`position: absolute`), so a button
     that carries it alone is a browser default box. Three dialogs shipped that
     way — the enhance sheet, the child-instruction dialog and the automation
     form — because no test read the class. */
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return walk(full)
      return entry.name.endsWith('.vue') ? [full] : []
    })
  const files = [...walk(SRC), ...walk(path.join(ROOT, 'design'))].filter((file) => !file.includes('node_modules'))
  const offenders = files.filter((file) => /class="mo-x"/.test(fs.readFileSync(file, 'utf8')))
  assert.deepEqual(offenders, [], 'every close button is `class="x mo-x"`')
  assert.match(
    fs.readFileSync(path.join(SRC, 'components', 'PromptEnhanceDialog.vue'), 'utf8'),
    /class="x mo-x"/,
    'including the enhance sheet',
  )
})

test('a sentence under a field is a sentence, not a pill', () => {
  /* `.hint` is the composer's filter pill (`surfaces.css`): border, radius,
     mono, pointer. A `<p class="hint">` in a form reads as a dead chip, which is
     what the enhance sheet's two explanations did. */
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'PromptEnhanceDialog.vue'), 'utf8')
  assert.doesNotMatch(dialog, /class="hint"/, 'the sheet does not borrow the filter pill')
  assert.match(dialog, /class="enhhint"/, 'it uses its own sentence')
})

test('a task can be enhanced in place, once', () => {
  const add = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskDialog.vue'), 'utf8')
  const edit = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskEditDialog.vue'), 'utf8')
  const composer = fs.readFileSync(path.join(SRC, 'components', 'SlashComposer.vue'), 'utf8')

  for (const dialog of [add, edit]) {
    assert.match(dialog, /class="task-enh"/, 'the dialog offers Enhance')
    assert.match(dialog, /<PromptEnhanceDialog/, 'it reuses the enhance dialog')
    assert.match(dialog, /@apply="applyEnhance"/, 'the answer replaces the field')
  }
  /* the add dialog draws Enhance next to its label, so the composer's own copy of
     the same action is turned off — two buttons for one verb */
  assert.match(add, /:show-enhance="false"/, 'one Enhance, not two')
  assert.match(composer, /showEnhance: \{ type: Boolean, default: true \}/, 'the composer can stand down')
})

test('a task can be edited where it is read, and in full from its menu', () => {
  const edit = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskEditDialog.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')

  assert.match(edit, /<PickMenu[\s\S]{0,220}?icons="entity"/, 'the entity is the app\'s picker')
  assert.match(edit, /id="taskedit-date"/, 'the edit dialog owns the due date')
  assert.doesNotMatch(edit, /id="taskedit-source"/, 'the source is the composer\'s attachments')
  /* A task brief is an input that is always there — the title is the app's composer,
     and so is the brief, because a skill (`/`) and a mention (`@`) describe what to
     produce as often as a sentence does */
  assert.match(edit, /<SlashComposer[\s\S]{0,400}?label="Task — \/ for a skill, @ to mention"/, 'the title is the shared composer')
  assert.match(edit, /label="Task brief — \/ for a skill, @ to mention"/, 'and so is the brief')
  assert.match(edit, /class="t">Task brief</, 'the brief is named, always on screen')
  assert.match(edit, /class="t">Artifact</, 'and the artifact is its own thing, not the input')
  assert.match(edit, /:show-enhance="false"/, 'the composer does not duplicate the dialog\'s Enhance')
  assert.match(edit, /class="x mo-x"/, 'the close control is the shell\'s')
  assert.match(edit, /role="group" aria-label="Priority"/, 'priority is a group of words, not a code field')
  assert.match(create, /<TaskEditDialog/, 'the page mounts it')
  assert.match(create, /@edit="openTaskEdit\(task\)"/, 'the row menu opens it')
})

test('the goal mark is sized by the title, not the body', () => {
  const css = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')

  /* the emoji is a sibling of the h1: `0.82em` resolved against 14 px and drew
     an 11 px mark beside a 34 px title */
  assert.match(css, /\.goals-page \.goal-emoji \{\n  font-size: calc\(var\(--fs-h1\) \* 0\.9\)/, 'the mark follows the h1 step')
  assert.doesNotMatch(css, /\.goals-page \.goal-emoji \{\n  font-size: 0\.82em/, 'not the body em')
})

test('a brief is read at the artifact dialog’s size, not in a letterbox', () => {
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskBriefDialog.vue'), 'utf8')
  const goals = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')
  const artifact = fs.readFileSync(path.join(SRC, 'styles', 'artifact-page.css'), 'utf8')

  /* The form stays a form: a whole-plan document in a 760 px column was read
     through a letterbox, which is why the brief dialog grew a second
     full-screen mode — and a second X, and a second footer of verbs. There is
     one reader now, and it is the artifact page as a dialog. */
  assert.match(goals, /\.modal\.taskbrief \{\n  width: min\(760px, 94vw\)/, 'writing is narrow')
  assert.doesNotMatch(goals, /data-mode='view'/, 'there is no second full-screen presentation to keep in sync')
  assert.doesNotMatch(goals, /\.taskbrief \.brief-(preview|prose|file)/, 'and no private preview styles')

  assert.match(artifact, /\.artifact-dialog \{\n  position: fixed;\n  inset: 0;/, 'the reader takes the surface')
  assert.match(artifact, /\.artifact-dialog-panel \{[^}]*flex: 1/, 'the page fills it')
  assert.match(dialog, /function showArtifact\(id\) \{\n  emit\('close'\)\n  nextTick\(\(\) => openArtifactPreview/, 'and the brief hands off to it after closing itself')
})

test('a task row opens its dialog instead of editing in place', () => {
  const row = fs.readFileSync(path.join(SRC, 'components', 'goal', 'TaskRow.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')
  const css = fs.readFileSync(path.join(SRC, 'styles', 'goals.css'), 'utf8')

  /* the table is a table: one dialog owns the fields, and a title is the door */
  assert.doesNotMatch(row, /v-if="editing === 'title'"/, 'no inline title field')
  assert.doesNotMatch(row, /class="tx tx-input"/, 'the row has no field of its own')
  assert.doesNotMatch(row, /<select[\s\S]{0,200}class="pri"/, 'priority is not a select')
  assert.doesNotMatch(row, /type="date"/, 'the date is not an input in the row')
  assert.match(row, /@click="emit\('edit'\)"/, 'the title opens the editor')
  assert.match(create, /@edit="openTaskEdit\(task\)"/, 'step 2 hears it')
  assert.match(view, /@edit="openTaskEdit\(task\)"/, 'and the goal page')
  assert.match(css, /\.goals-page \.task \.eff-in/, 'effort reads under the priority, one column')
})

test('going back from the plan keeps the plan', () => {
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')

  /* Back is navigation, not discard: step 1 offers the way back to the drafted
     list until the fields the plan was made from change, and only then asks for
     another planning turn */
  assert.match(create, /const draftSignature/, 'the plan remembers what it was drafted from')
  assert.match(create, /const planStale/, 'step 1 knows whether the plan still fits')
  assert.match(create, /function backToTasks/, 'the plan is one click away')
  assert.match(create, /function draftOrReturn/, 'the primary chooses between returning and drafting')
  assert.match(create, /Back to the tasks/, 'the button says what it does')
  assert.match(create, /Draft again/, 'a stale plan is re-drafted, and says so')
  assert.match(create, /draftSignature\.value = signature\(\)/, 'a landed draft stamps its signature')
})

test('the goal form numbers its fields in the order they appear', () => {
  const catalog = fs.readFileSync(path.join(SRC, 'lib', 'shortcuts.js'), 'utf8')
  const fields = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalFields.vue'), 'utf8')

  /* digits follow the form: a new field between two others takes its number, and
     the ones after it move, so the hint never points at the wrong box */
  /* the reading level was added between the deadline and the privacy pair, so it
     takes 6 and privacy moves to 7 — which is this rule applied, not an exception */
  const order = [
    'goal-title',
    'goal-entity',
    'goal-scope',
    'goal-sentence',
    'goal-deadline',
    'goal-level',
    'goal-privacy',
  ]
  const numbers = order.map((id) => {
    const block = catalog.split(`id: '${id}'`)[1]?.slice(0, 400) || ''
    const hit = block.match(/'alt', 'shift', '(\d)'/)
    return hit ? Number(hit[1]) : null
  })
  assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7], 'the catalog counts the form in reading order')
  assert.match(fields, /keys\.scope/, 'the scope label prints its own digit')
  assert.match(fields, /if \(field === 'scope'\)/, 'the digit lands on the checked scope card')
})

test('a goal has a planner and a scope, and they are separate answers', () => {
  const store = fs.readFileSync(path.join(ROOT, 'electron', 'goals-store.cjs'), 'utf8')
  const planner = fs.readFileSync(path.join(ROOT, 'electron', 'goal-draft.cjs'), 'utf8')
  const fields = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalFields.vue'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'GoalView.vue'), 'utf8')

  /* one picker used to be asked to mean both "who runs the draft" and "who may be
     given a task"; the record keeps them apart, and old records keep the planner */
  assert.match(store, /plannedBy: text\(raw\.plannedBy \?\? raw\.entity/, 'old records keep their planner')
  assert.match(store, /const SCOPES = \['auto', 'only'\]/, 'the scope is a closed set')
  assert.match(store, /entities: namesOf\(/, 'scope names are deduplicated')

  assert.match(fields, /Planned by <kbd/, 'the planner is named what it is')
  assert.match(fields, /Work goes to/, 'the scope is its own question')
  assert.match(fields, /Automatic/, 'automatic is offered')
  assert.match(fields, /Only these/, 'a closed scope is offered')
  assert.match(fields, /emit\('toggle-scope'/, 'a chip toggles the mention, it does not keep a second list')
  assert.match(fields, /written into the sentence as/, 'the copy says where a pick lands')

  assert.match(create, /const mentionedEntities/, 'the sentence can set the scope')
  assert.match(create, /function toggleScope/, 'a pick writes the mention')
  assert.match(create, /function clearScope/, 'automatic takes the mentions out')
  assert.match(create, /tidySentence/, 'taking a mention out does not leave a space before a full stop')
  assert.match(create, /watch\(mentionedEntities/, 'the card follows the sentence')
  assert.match(create, /scope: effectiveScope\.value\.mode/, 'the draft turn is told the scope')
  assert.match(create, /taskEntityOptions/, 'the task dialogs only offer entities in scope')
  assert.match(planner, /function scopeLine/, 'the brief states the scope')
  assert.match(
    planner,
    /scope === 'only' && allowed\.length === 1/,
    'a one-entity scope is closed, not a suggestion the model may ignore',
  )
  assert.match(view, /goal\.plannedBy/, 'the goal page prints the planner')
})

test('the plan can be read by month or by week', () => {
  const calendar = fs.readFileSync(path.join(SRC, 'components', 'goal', 'DraftCalendar.vue'), 'utf8')

  assert.match(calendar, /const view = ref\('month'\)/, 'the month is the default')
  assert.match(calendar, /role="tab"[^>]*@click="setView\('week'\)"/, 'the week is a tab, not a second page')
  assert.match(calendar, /const weekCells = computed/, 'a week is its own seven cells')
  assert.match(calendar, /shiftDay\(weekOf\.value, delta \* 7\)/, 'stepping in week view moves seven days')
  assert.match(calendar, /data-view="view"/, 'the grid knows which reading it is')
})

test('every verb on step 2 has a shortcut and renders its hint', () => {
  const catalog = fs.readFileSync(path.join(SRC, 'lib', 'shortcuts.js'), 'utf8')
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')

  assert.match(catalog, /id: 'task-new'/, 'Add a task is in the one catalog')
  assert.match(create, /matchesShortcut\('task-new'/, 'the add key is handled')
  assert.doesNotMatch(catalog, /id: 'goal-adjust'/, 'a removed verb leaves no dead key behind')
  assert.match(catalog, /id: 'goal-draft'/, 'create still has its key')
})

test('a re-draft keeps the rows somebody locked', () => {
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  const lib = fs.readFileSync(path.join(SRC, 'lib', 'goals.js'), 'utf8')
  const planner = fs.readFileSync(path.join(ROOT, 'electron', 'goal-draft.cjs'), 'utf8')

  assert.match(lib, /export function pinLocked/, 'the pin is one function')
  assert.match(create, /pinLocked\(proposed, pinned\)/, 'a new plan keeps them')
  assert.match(create, /locked: pinned/, 'the planner is told what not to touch')
  assert.match(planner, /These tasks are locked\. Do not rewrite, duplicate, drop or re-date them/, 'the brief says so')
  assert.match(create, /const lockedIssues = computed/, 'a locked row outside a new deadline is flagged')
  assert.match(create, /lockedIssues/, 'the confirmation shows the consequence')
})

test('a page draft is per-tab and expires', () => {
  const source = fs.readFileSync(path.join(SRC, 'lib', 'draftCache.js'), 'utf8')
  const cache = source.replace(/\/\*[\s\S]*?\*\//g, '') /* a comment is not storage */
  /* a draft belongs to the tab it was written in; localStorage would hand it to
     a second window and keep it for ever */
  assert.match(cache, /sessionStorage/, 'a draft is per-tab')
  assert.doesNotMatch(cache, /localStorage/, 'a draft is not a preference')
  assert.match(cache, /expiresAt/, 'every entry carries its own expiry')
  assert.match(cache, /export const DRAFT_TTL_MS/, 'the TTL is one declared number')
  assert.match(cache, /Date\.now\(\) - \+ ttl|expiresAt: Date\.now\(\) \+ ttl|Date\.now\(\) \+ ttl/, 'the write stamps an expiry')
  assert.match(cache, /expiresAt\) > Date\.now\(\)|Number\(entry\.expiresAt\) > Date\.now\(\)/, 'the read enforces it')
  assert.match(cache, /removeItem/, 'an expired entry is removed, not merely ignored')
  /* the goal form is the caller, and it clears on both exits */
  const create = fs.readFileSync(path.join(SRC, 'components', 'goal', 'GoalCreate.vue'), 'utf8')
  assert.match(create, /clearDraft\(CACHE_KEY\)/, 'the draft is cleared when the goal is created or cancelled')
  assert.match(create, /restored-bar/, 'a restored draft says so, with a way out')
})

/* ── one ladder each ─────────────────────────────────────────────────────
   A radius is a step on the scale in tokens.css, and so is an absolute type
   size. Twenty-six raw radii and forty-seven raw sizes used to live in the
   sheets — one sheet carried nine micro sizes — so the rule that keeps either
   from growing back is worth a test. Shapes and relative sizes stay literal:
   `50%` is a circle, and `em`, `%`, `clamp()` and `inherit` are supposed to
   follow their context. */

test('every corner is a step on one ladder, declared once', () => {
  const declared = ladder('--r', 'corner', 4)
  const allowed = new Set([...declared].map((name) => `var(${name})`))
  for (const literal of ['0', '50%', 'inherit']) allowed.add(literal)

  const problems = []
  for (const { name: sheet, css } of paintedSheets()) {
    for (const [, raw] of css.matchAll(/border-radius:\s*([^;}]+)/g)) {
      for (const corner of raw.trim().split(/\s+/)) {
        if (!allowed.has(corner)) problems.push(`${sheet}: border-radius: ${raw.trim()}`)
      }
    }
    /* a typo in a step name would silently fall back to a square corner */
    for (const [, name] of css.matchAll(/var\((--r(?:-[a-z0-9]+)?)\)/g)) {
      if (!declared.has(name)) problems.push(`${sheet}: var(${name}) is not on the corner ladder`)
    }
  }

  assert.deepEqual(
    [...new Set(problems)],
    [],
    'corners must come from the ladder in tokens.css, not from a number at the surface',
  )
})

test('every absolute type size is a step on the type ladder', () => {
  const declared = ladder('--fs', 'type', 6)
  const RELATIVE = /^(inherit|initial|unset|revert|0|-?[\d.]+(em|rem|%|vw|vh|vmin|vmax|ch|ex)|(clamp|min|max|calc)\(.*)$/

  const problems = []
  for (const { name: sheet, css } of paintedSheets()) {
    for (const [, raw] of css.matchAll(/font-size:\s*([^;}]+)/g)) {
      const value = raw.trim().replace(/\s*!important$/, '')
      if (/^var\(--fs(?:-[a-z0-9]+)?\)$/.test(value)) continue
      if (RELATIVE.test(value)) continue
      problems.push(`${sheet}: font-size: ${raw.trim()}`)
    }
    for (const [, name] of css.matchAll(/var\((--fs(?:-[a-z0-9]+)?)\)/g)) {
      if (!declared.has(name)) problems.push(`${sheet}: var(${name}) is not on the type ladder`)
    }
  }

  assert.deepEqual(
    [...new Set(problems)],
    [],
    'type sizes come from the ladder in tokens.css; only relative sizes may be written at the surface',
  )
})

/* ── a failure carries its one action ─────────────────────────────────────
   `@entity` runs settle in the transcript, and a run can fail after its turn
   landed — a timeout, a missing binary, a provider 500. The card said "Failed"
   and offered Continue only, so a ten-run fan-out with six timeouts meant six
   sessions opened and six jobs retyped. The session is the thing that knows the
   question, so every retry re-runs it there, and every surface that can show a
   failure has to offer the fix. */

test('a failed session is retried from the card, the fan-out and the tree', () => {
  const card = fs.readFileSync(path.join(SRC, 'components', 'DelegationCard.vue'), 'utf8')
  const list = fs.readFileSync(path.join(SRC, 'components', 'MessageList.vue'), 'utf8')
  const tree = fs.readFileSync(path.join(SRC, 'components', 'SpawnTreeDialog.vue'), 'utf8')
  const rail = fs.readFileSync(path.join(SRC, 'components', 'ChatHistoryRail.vue'), 'utf8')
  const store = fs.readFileSync(path.join(SRC, 'stores', 'hub.js'), 'utf8')

  /* the card: the failure has a reason and an action, and both disappear when a
     retry has answered — a card stays red only while it is still a failure */
  assert.match(card, /msg-delegation-retry/, 'a failed card offers no retry')
  assert.match(card, /\$emit\('retry', mention\.threadId\)/, 'the card retry does not name its session')
  assert.match(card, /msg-delegation-fail/, 'a failed card does not say why it failed')
  assert.match(card, /recovered/, 'the card cannot tell a retried session from a dead one')
  assert.match(card, /hub\.chat\.summaries/, 'the card reads the stored failure, not the session')

  /* the fan-out: one line with the count and the bulk action */
  assert.match(list, /msg-delegations-alert/, 'a fan-out with failures says nothing about them')
  assert.match(list, /msg-delegations-retry/, 'the fan-out cannot retry its failures')
  assert.match(list, /emit\('retry-sessions'/, 'the fan-out retry is not wired out')
  assert.match(list, /emit\('retry-session'/, 'the per-card retry is not wired out')
  assert.match(list, /hub\.chat\.summaries/, 'the alert counts the stored status, not the sessions')

  /* the tree: a row can be retried, and the footer takes the whole tree */
  assert.match(tree, /spawn-tree-retry/, 'a failed row in the tree offers no retry')
  assert.match(tree, /retrySessions\(failed\.value\.map/, 'the bulk retry is not the whole tree')

  /* the rail: a fan-out that failed while you were elsewhere says so */
  assert.match(rail, /failingKidsOf/, 'the rail does not know which sessions failed')
  assert.match(allStyles(), /\[data-failing='1'\]/, 'the rail indicator has no style of its own')

  /* the store: one retry path, guarded by the row, not awaited */
  assert.match(store, /export function retrySession/, 'there is no single-session retry')
  assert.match(store, /retry: true/, 'a session retry does not use the retry turn')
  assert.match(store, /!row\?\.failed \|\| row\.working/, 'a retry can start on top of a live turn')
})

/* ── retrying the prompt itself ───────────────────────────────────────────
   The failed turn's row has its own Retry, but the question is what a person
   re-asks, and that row disappears as soon as a retry answers — so the prompt
   carries the action too. A retry spends a real turn and a prompt that was
   already answered gets a second question at the foot of the thread, so both
   buttons go through one confirmation instead of sending on the click. */

test('a prompt is retried from its own row, behind one confirmation', () => {
  const list = fs.readFileSync(path.join(SRC, 'components', 'MessageList.vue'), 'utf8')
  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'PromptRetryDialog.vue'), 'utf8')

  /* the prompt's own foot: the action is on the row the person wrote, and the
     failure row's button routes through the same event */
  assert.match(list, /msg-act--retry/, 'the prompt has no retry in its own actions row')
  assert.match(list, /Ask this prompt again/, 'the prompt retry has no accessible name')
  assert.match(list, /emit\('retry', m\)/, 'the prompt retry is not wired out')

  /* one dialog, dismissible like every other surface */
  assert.match(dialog, /useDialogDismiss\s*\(/, 'Esc must close the retry dialog')
  assert.match(dialog, /aria-label="Close"/, 'the retry dialog needs a visible close button')
  assert.match(dialog, /class="scrim"/, 'the retry dialog needs a backdrop that closes it')
  assert.match(dialog, /prompt-retry-go/, 'the dialog has no confirm button')
  assert.match(dialog, /replace/, 'the dialog cannot say that the failure is replaced')
  assert.match(chat, /<PromptRetryDialog\b/, 'the chat does not mount the retry dialog')

  /* the mode is read from the transcript, not remembered on the row */
  assert.match(chat, /function replacesFailedTurn/, 'the retry cannot tell a failure from an answer')
  assert.match(chat, /every\(\(entry\) => entry\.who === 'sys' && entry\.error\)/, 'a retry replaces rows that are not a failed turn')

  /* and nothing is sent before the confirmation */
  const open = chat.indexOf('function retryFailed')
  const confirm = chat.indexOf('async function confirmRetry')
  assert.ok(open > 0 && confirm > open, 'the retry open and confirm handlers are not both there')
  assert.doesNotMatch(
    chat.slice(open, confirm),
    /chatSend\(/,
    'the retry sends before it is confirmed',
  )
})

/* ── loading budget ────────────────────────────────────────────────────────
   The app is a desktop shell around local files; a screen that is never
   opened should never be downloaded. These checks keep the entry chunk from
   quietly collecting every view again. */

const MODULES = []
function walkModules(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkModules(full)
    else if (entry.name.endsWith('.js')) {
      MODULES.push({ file: full, rel: relPosix(full), text: fs.readFileSync(full, 'utf8') })
    }
  }
}
walkModules(SRC)

test('every route component is a dynamic import', () => {
  const router = fs.readFileSync(path.join(SRC, 'router.js'), 'utf8')
  assert.doesNotMatch(router, /^import \w+ from '@\/views\//m, 'a view is imported statically')
  assert.doesNotMatch(router, /^import \w+ from '@\/layouts\//m, 'the layout is imported statically')
  const lazy = new Set([...router.matchAll(/const (\w+) = \(\) => import\('@\/[^']+'\)/g)].map((m) => m[1]))
  const used = [...router.matchAll(/component: (\w+)/g)].map((m) => m[1])
  const eager = used.filter((name) => !lazy.has(name))
  assert.deepEqual(eager, [], `route components without a dynamic import: ${eager.join(', ')}`)
})

test('the entry module does not pull a screen or the parser', () => {
  const main = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8')
  assert.doesNotMatch(main, /@\/views\//)
  assert.doesNotMatch(main, /@\/layouts\//)
  assert.doesNotMatch(main, /@\/components\//)
})

test('the chart renderer is imported only behind the lazy chart component', () => {
  const importers = MODULES.filter((entry) => /from 'echarts\//.test(entry.text)).map(
    (entry) => entry.rel,
  )
  assert.deepEqual(importers, ['src/lib/echarts-core.js'])
  const chart = FILES.find((entry) => entry.rel.endsWith('src/components/EChart.vue'))
  assert.match(chart.text, /import\('@\/lib\/echarts-core'\)/)
})

test('marked and dompurify live behind the lazy prose engine', () => {
  const importers = MODULES.filter((entry) => /from '(marked|dompurify)'/.test(entry.text)).map(
    (entry) => entry.rel,
  )
  assert.deepEqual(importers, ['src/lib/prose-engine.js'])
})

/* ── a store never calls a function that was deleted ───────────────────────
 *
 * ENTITY-31: `workspaces.js` kept calling `afterScopeWrite()` after the function
 * itself was removed in an unrelated refactor. The write landed, then the call
 * threw `afterScopeWrite is not defined` — so the toast said "saved" and the
 * page kept its stale copy until a manual refresh, which reads as the save
 * having half-failed.
 *
 * No linter runs over this repository, and a renamed local is not something a
 * Vue template check would catch: a bare `name(` resolves at runtime or not at
 * all. This walks the store modules and demands a definition for every bare call
 * it makes, so deleting one end of a pair fails here instead of in the UI.
 */
test('a store calls no function it does not define or import', () => {
  /* The globals a store may legitimately reach for, and nothing else. */
  const BUILTINS = new Set([
    'Promise', 'Object', 'Array', 'JSON', 'Number', 'String', 'Boolean', 'Map', 'Set',
    'Date', 'Math', 'isNaN', 'parseInt', 'parseFloat', 'setTimeout', 'clearTimeout',
    'setInterval', 'clearInterval', 'fetch', 'structuredClone', 'encodeURIComponent',
    'decodeURIComponent', 'btoa', 'atob', 'Error', 'RegExp', 'WeakMap', 'queueMicrotask',
    'requestAnimationFrame', 'cancelAnimationFrame', 'URL', 'Blob', 'FormData',
    /* language keywords that are followed by `(` and are not calls */
    'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'instanceof',
    'function', 'await', 'async', 'void', 'new', 'delete', 'do', 'else', 'with',
    'yield', 'super', 'constructor', 'case',
  ])
  /* Prose is not code: this file's comments are full of `name()` examples, and a
     store's comments explain the shapes it writes. Strip comments and template
     strings before looking for calls, or every sentence becomes a finding. */
  const strip = (text) =>
    text
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
      .replace(/`(?:\\[\s\S]|[^`\\])*`/g, '``')
      .replace(/'(?:\\[\s\S]|[^'\\])*'/g, "''")
      .replace(/"(?:\\[\s\S]|[^"\\])*"/g, '""')
  const problems = []
  for (const entry of MODULES.filter((item) => /^src\/stores\/.+\.js$/.test(item.rel))) {
    const text = entry.text
    const code = strip(text)
    /* Every name this module can call: its own declarations, imports, and
       destructured or declared locals. */
    const known = new Set()
    for (const match of code.matchAll(/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) known.add(match[1])
    for (const match of code.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g)) known.add(match[1])
    /* `const { a, b } = thing` binds a and b without a `= name` of their own. */
    for (const match of code.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
      for (const piece of match[1].split(',')) {
        const name = piece.split(':').pop().split(/\s+as\s+/).pop().trim()
        if (/^[A-Za-z_$][\w$]*$/.test(name)) known.add(name)
      }
    }
    for (const match of text.matchAll(/import\s+(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from/g)) {
      if (match[1]) known.add(match[1])
      for (const piece of (match[2] || '').split(',')) {
        const name = piece.split(/\s+as\s+/).pop().trim()
        if (name) known.add(name)
      }
    }
    for (const match of code.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) known.add(match[1])
    /* A call: `name(` not preceded by `.` (a method), or by `function`/`new`/
       `async`, and not a `name: (a, b) =>` definition's parameter list. */
    for (const match of code.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = match[1]
      if (BUILTINS.has(name) || known.has(name)) continue
      const before = code.slice(Math.max(0, match.index - 40), match.index)
      if (/(function|new|async|\.)\s*$/.test(before)) continue
      problems.push(`${entry.rel}: ${name}()`)
    }
  }
  assert.deepEqual(problems, [], `bare calls with no definition in the module: ${problems.join(', ')}`)
})

/* A refresh is not a cancel. The window's `sending` map is memory, so after a
   reload only the summary carries the truth — and a turn that is still running
   must not read as idle, or the bubble, the Stop and the composer lock all
   disappear while a delegated child is still working. */
test('a turn that is still running survives a refresh', () => {
  const store = fs.readFileSync(path.join(SRC, 'stores', 'hub.js'), 'utf8')
  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')
  const backend = fs.readFileSync(path.join(ROOT, 'electron', 'chat-store.cjs'), 'utf8')

  /* the backend answers `working` from its own live map */
  assert.match(
    backend,
    /working:\s*sending\.has\(thread\.id\)/,
    'the summary does not report a turn that is still running',
  )
  /* the renderer reads that answer as well as its own memory */
  const isSending = store.match(/export const isSending =[^\n]*\n(?:[^\n]*\n)*?[^\n]*settled/)
  assert.ok(isSending, 'isSending ignores the summary, so a refresh forgets the turn')
  assert.match(store, /settled:\s*\{\}/, 'the store keeps no memory of what it saw settle')
  assert.match(store, /export function markSettled/, 'a settled turn cannot overrule a stale summary')
  assert.match(chat, /markSettled\(id\)/, 'the done event does not record that the turn settled')

  /* A send that arrives while the thread is answering must say so. Returning
     quietly cleared the composer and left the words nowhere: the view only
     restores a draft for a falsy result *with* `hub.chat.error` set. */
  assert.match(
    store,
    /isSending\(thread\.id\)\)\s*\{\s*hub\.chat\.error\s*=/,
    'a refused send says nothing, so the words are lost',
  )
  assert.match(store, /already answering/, 'the refusal does not name the reason')

  /* and the turn in flight leaves its steps where a reload can find them */
  const live = store.match(/thread\.live/) && true
  assert.ok(live, 'a reload mid-turn paints an empty bubble')
})

/* A stopped turn still delegated.
   
   The sessions a turn filed outlive it: `chat.send` writes one per entity
   mention before the harness answers, and a Stop does not take them back. The
   card that links to them was rendered only on an `agent` row, so a turn that
   ended as "Stopped by you." showed no card at all and read as "nothing was
   spawned" — while the session sat in the rail under its parent. */
test('a session a stopped turn filed is still reachable from the transcript', () => {
  const list = fs.readFileSync(path.join(SRC, 'components', 'MessageList.vue'), 'utf8')
  const sysBranch = list.slice(
    list.indexOf("v-if=\"m.who === 'sys'\""),
    list.indexOf('v-else', list.indexOf("v-if=\"m.who === 'sys'\"")),
  )
  assert.ok(sysBranch.length > 0, 'the sys branch moved; update this contract')
  assert.match(
    sysBranch,
    /v-if="delegations\(m\)\.length"/,
    'a sys row never draws its delegation cards, so a stopped turn hides its sessions',
  )
  assert.match(sysBranch, /<DelegationCard\b/, 'the card itself is missing from the sys branch')
})

test('a back button keeps its glyph whether or not it carries a label', () => {
  /* Measured, not assumed: `.view.detail-view > .entp-bar .back { width: 30px }` was
     written for the Entities index's bare chevron, and it also matched the four pages
     whose back button has a label. The flex item that gave way was the 12px glyph, so
     `Connectors`, `MCP`, `Entities` and `Skills` each rendered their label with an
     `svg` 0px wide — a button that looks like it is missing its icon. */
  const css = fs.readFileSync(path.join(SRC, 'styles', 'entities-page.css'), 'utf8')
  assert.doesNotMatch(
    css,
    /\.entp-bar \.back \{/,
    'the square back button is keyed on `.back` again — a labelled button loses its glyph',
  )
  assert.match(css, /\.entp-bar \.back-icon \{/, 'the bare chevron needs its square')

  const views = fs.readdirSync(path.join(SRC, 'views'))
  const labelled = []
  for (const name of views) {
    if (!name.endsWith('.vue')) continue
    const text = fs.readFileSync(path.join(SRC, 'views', name), 'utf8')
    if (!/class="back\b/.test(text)) continue
    /* The button's own text, outside the `<svg>`: the label a person reads. */
    const body = text.slice(text.search(/class="back\b/))
    const close = body.search(/<\/(button|router-link)>/)
    const inner = body.slice(0, close < 0 ? 400 : close)
    const withoutSvg = inner.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').trim()
    if (/\.back-icon\b/.test(inner)) {
      assert.equal(withoutSvg, '', `${name}: a .back-icon button must not carry a label`)
      continue
    }
    labelled.push(name)
    assert.match(inner, /<svg\b/, `${name}'s back button has a label but no glyph`)
  }
  assert.ok(labelled.length >= 4, 'the labelled back buttons are the ones this rule is for')
})

/* ENTITY-149: project chat rows carry the same thread menu, and the loose Chat
   destination never inherits a project thread or its project context. */
test('project chat rows carry the chat menu and Chat stays loose', () => {
  const rail = fs.readFileSync(path.join(SRC, 'components', 'ProjectThreadRail.vue'), 'utf8')
  for (const label of [
    'Pin thread',
    'Unpin thread',
    'Restore thread',
    'Rename thread',
    'Copy thread id',
    'Copy link',
    'Archive thread',
    'Delete thread',
    'Click again to delete',
  ]) {
    assert.ok(rail.includes(label), `ProjectThreadRail is missing the ${label} action`)
  }
  assert.match(rail, /useDialogDismiss\(\{ active: \(\) => Boolean\(menuItem\.value\)/, 'the row menu must close on Esc through the shared stack')
  assert.match(rail, /:disabled="isWorking\(menuItem\)"/, 'Archive and Delete must disable while a thread is working')
  assert.match(rail, /class="rchat-menu-pop"/, 'the project menu must reuse the regular chat menu shape')
  assert.match(rail, /class="rchat-dots"/, 'the project row must reuse the regular row trigger')
  assert.match(rail, /<EntityMark\b[^>]*:entity="thread\.entity"/, 'project thread rows must use the same entity mark as Chat and Entities')

  const nav = fs.readFileSync(path.join(SRC, 'lib', 'nav.js'), 'utf8')
  assert.match(nav, /!thread\?\.project/, 'the Chat destination must not link to a project thread')
  assert.match(nav, /activeIsProject/, 'the Chat destination must not reuse a project active thread')

  const chat = fs.readFileSync(path.join(SRC, 'views', 'ChatView.vue'), 'utf8')
  assert.match(
    chat,
    /const projectSlug = computed\(\(\) =>\s*route\.name === 'project-thread' \? String\(route\.params\.slug \|\| ''\) : '',?\s*\)/,
    'ChatView must only take project context from the project-thread route',
  )
  assert.match(chat, /if \(route\.name === 'chat' && active\?\.project\) \{\s*if \(routeThreadId\.value !== id\) return/, 'a bare Chat URL must not bounce a stale project active back to the project')
  assert.match(chat, /activeRow\?\.project\) hub\.chat\.active = ''/, 'entering loose Chat must drop a stale project active')
  assert.match(
    chat,
    /class="cp-mark-link proj-cp-mark"[\s\S]{0,400}<EntityMark\b[^>]*:entity="agent\.name"/,
    'a project thread header wears the same entity mark as a loose entity chat',
  )
})

/* ENTITY-150 / ENTITY-151: the project and automation hero faces open the one
   shared EmojiDrawer, save through their existing write path, and never keep a
   second project-only emoji list or a second picker. */
test('hero emoji pickers reuse EmojiDrawer and save from the hero', () => {
  const picker = fs.readFileSync(path.join(SRC, 'components', 'EmojiPicker.vue'), 'utf8')
  const projectView = fs.readFileSync(path.join(SRC, 'views', 'ProjectDetailView.vue'), 'utf8')
  const projectCreate = fs.readFileSync(path.join(SRC, 'components', 'ProjectCreateDialog.vue'), 'utf8')
  const automationView = fs.readFileSync(path.join(SRC, 'views', 'AutomationView.vue'), 'utf8')
  const automationDialog = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationDialog.vue'), 'utf8')
  const projectLib = fs.readFileSync(path.join(SRC, 'lib', 'projects.js'), 'utf8')
  const projectStore = fs.readFileSync(path.join(ROOT, 'electron', 'project-store.cjs'), 'utf8')
  const automationStore = fs.readFileSync(path.join(ROOT, 'electron', 'automations-store.cjs'), 'utf8')
  const glyphStore = fs.readFileSync(path.join(ROOT, 'electron', 'emoji-glyph.cjs'), 'utf8')
  const calendar = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationsCalendar.vue'), 'utf8')

  assert.match(picker, /import EmojiDrawer from '@\/components\/EmojiDrawer\.vue'/, 'the shared drawer is the picker')
  assert.match(picker, /useDialogDismiss\(/, 'Esc closes the hero drawer through the one stack')
  assert.match(picker, /open\.value = false\s+emit\('pick'/, 'a pick closes the drawer before the save')
  assert.match(picker, /document\.addEventListener\('click', onDocumentClick\)/, 'clicking outside closes it')

  assert.match(projectView, /import EmojiPicker from '@\/components\/EmojiPicker\.vue'/)
  assert.match(projectView, /button-class="proj-hero-emoji"/, 'the hero emoji tile itself is the trigger')
  assert.match(projectView, /@pick="updateEmoji"/, 'picking saves through the existing updateEmoji path')
  assert.match(projectView, /updateProject\(slug\.value, \{ emoji: glyph \}\)/, 'the save path is unchanged')
  assert.match(projectView, /That emoji could not be saved\./, 'the failure message stays')
  assert.doesNotMatch(projectView, /PROJECT_EMOJI/, 'the hero keeps no project shortlist')
  assert.doesNotMatch(projectView, /proj-emoji-change/, 'the hardcoded details menu is gone')

  assert.doesNotMatch(projectLib, /PROJECT_EMOJI/, 'no duplicate project emoji list in the renderer helpers')
  assert.doesNotMatch(projectStore, /const EMOJI = \[/, 'no duplicate project emoji list in the main process')
  assert.match(projectStore, /require\('\.\/emoji-glyph\.cjs'\)/, 'the project store shares the glyph validator')
  assert.match(automationStore, /require\('\.\/emoji-glyph\.cjs'\)/, 'the automation store shares the glyph validator too')
  assert.match(glyphStore, /function emojiOf\(/, 'one validator accepts any glyph from the shared library')
  assert.match(glyphStore, /Regional_Indicator/, 'flags are emoji glyphs too')
  assert.match(projectStore, /emojiOf\(raw\.emoji\) \|\| DEFAULT_EMOJI/, 'a saved glyph survives normalisation')
  assert.match(projectStore, /already uses .*pick another emoji/, 'uniqueness still refuses a duplicate glyph')

  assert.match(projectCreate, /import EmojiDrawer from '@\/components\/EmojiDrawer\.vue'/, 'the create dialog shares the drawer too')
  assert.doesNotMatch(projectCreate, /PROJECT_EMOJI/, 'the create dialog has no separate shortlist either')
  assert.match(projectCreate, /EMOJI_GROUPS/, 'the first free default comes from the shared library')
  assert.doesNotMatch(projectCreate, /proj-emoji-grid/, 'the create dialog does not keep a hardcoded grid either')

  assert.match(automationView, /import EmojiPicker from '@\/components\/EmojiPicker\.vue'/)
  assert.match(automationView, /button-class="automation-face"/, 'the hero face is the picker trigger')
  assert.match(automationView, /v-if="!locked"[\s\S]{0,900}button-class="automation-face"/, 'the picker is only offered where the page can edit')
  assert.match(automationView, /v-else class="automation-face" aria-hidden="true"/, 'read-only and synced-local faces stay decorative')
  assert.match(automationView, /@pick="saveIcon"/, 'picking saves through the detail page')
  assert.match(automationView, /saveAutomation\(\{ icon: next \}\)/, 'the save uses the existing write path')
  assert.match(automationView, /That icon could not be saved\./, 'a failed save keeps the page failure bar')
  assert.match(automationDialog, /import EmojiDrawer from '@\/components\/EmojiDrawer\.vue'/, 'the modal picker keeps sharing EmojiDrawer')

  assert.match(calendar, /import AutomationIcon from '@\/components\/automation\/AutomationIcon\.vue'/)
  assert.match(calendar, /<AutomationIcon :icon="entry\.record\.icon" xs \/>/, 'the calendar month draws the saved icon')
})
