/**
 * The work-items block a report carries (ENTITY-105), read deterministically.
 *
 * Whether `Dispatch N` is drawn is a rule, never a model's judgement, so these are
 * the ways the rule could lie: a block that parses but is wrong, a JSON error
 * reported on the wrong line, two items with one id, a block past its ceiling, a
 * `</script>` inside a string, and the escaping an agent might add on its own.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-items-'))

const { parseItems, itemsOfRun, locatedCount, MAX_ITEMS, MAX_BLOCK_BYTES } = require('../../electron/automation-items.cjs')
const workspaces = require('../../electron/workspace-store.cjs')

const item = (id, extra = {}) => ({
  id,
  title: `Fix ${id}`,
  priority: 'high',
  kind: 'bug',
  description: 'The cart total ignores the discount.',
  acceptance: 'The total matches the receipt.',
  location: 'src/cart.js:42',
  ...extra,
})
const page = (json, { before = '<html>\n<body>\n<h1>Audit</h1>\n' } = {}) =>
  `${before}<script type="application/json" id="entity-items">${typeof json === 'string' ? json : JSON.stringify(json)}</script>\n</body></html>`

test('a valid block answers its items and the repository it names', () => {
  const found = parseItems(page({ schema: 1, repo: 'acme/storefront', items: [item('F-1'), item('F-2', { priority: 'Critical' })] }))
  assert.equal(found.state, 'items')
  assert.equal(found.repo, 'acme/storefront')
  assert.deepEqual(found.items.map((entry) => entry.id), ['F-1', 'F-2'])
  assert.equal(found.items[1].priority, 'critical', 'a priority is read case-insensitively and stored lower-case')
  assert.equal(locatedCount(found.items), 2)
})

test('a valid block with no items is `empty`, not `none`', () => {
  assert.deepEqual(parseItems(page({ schema: 1, items: [] })), { state: 'empty', repo: '', items: [] })
})

test('no block, or a script that is not the block, is `null` — nothing is drawn', () => {
  assert.equal(parseItems('<html><body><p>No work today.</p></body></html>'), null)
  assert.equal(parseItems('<script type="application/json" id="other">{}</script>'), null)
  assert.equal(parseItems(''), null)
})

test('attribute order and quotes do not matter', () => {
  const html = `<script id='entity-items' type='application/json'>${JSON.stringify({ schema: 1, items: [item('A')] })}</script>`
  assert.equal(parseItems(html).state, 'items')
})

test('a JSON error names the line of the report file the parser stopped on', () => {
  const json = '{\n  "schema": 1,\n  "items": [\n    {"id": "F-1",,}\n  ]\n}'
  const found = parseItems(page(json))
  assert.equal(found.state, 'unreadable')
  /* 3 lines before the script tag + the tag's own line holds `{`; `,,` is 4 lines into the block */
  assert.equal(found.line, 7)
  assert.match(found.why, /JSON\.parse stopped/)
})

test('an unterminated block is unreadable at the end of the body, not line 0', () => {
  const found = parseItems(page('{"schema": 1, "items": ['))
  assert.equal(found.state, 'unreadable')
  assert.equal(found.line, 4)
})

test('a missing field is unreadable and names the item and the field', () => {
  const found = parseItems(page({ schema: 1, items: [item('F-1'), item('F-2', { acceptance: '' })] }))
  assert.equal(found.state, 'unreadable')
  assert.match(found.why, /item 2 has no acceptance/)
  for (const key of ['id', 'title', 'priority', 'kind', 'description']) {
    const raw = item('X')
    delete raw[key]
    assert.match(parseItems(page({ schema: 1, items: [raw] })).why, new RegExp(`has no ${key}`))
  }
})

test('a priority off the ladder, a wrong schema, a missing list and a bad repo are each refused', () => {
  assert.match(parseItems(page({ schema: 1, items: [item('F-1', { priority: 'urgent' })] })).why, /not one of critical/)
  assert.match(parseItems(page({ schema: 2, items: [] })).why, /schema is 2/)
  assert.match(parseItems(page({ schema: 1 })).why, /no items list/)
  assert.match(parseItems(page({ schema: 1, repo: 'https://example.test/x', items: [] })).why, /owner\/name/)
  assert.match(parseItems(page('[1,2]')).why, /not an object/)
})

test('two items with one id are refused on the second one’s line', () => {
  const json = `{"schema":1,"items":[\n${JSON.stringify(item('F-1'))},\n${JSON.stringify(item('F-2'))},\n${JSON.stringify(item('F-2', { title: 'Again' }))}\n]}`
  const found = parseItems(page(json))
  assert.equal(found.state, 'unreadable')
  assert.match(found.why, /two items share the id F-2/)
  assert.equal(found.line, 7, 'the line of the second F-2, not the first')
})

test('ceilings refuse rather than cut: items, block size, field length', () => {
  const many = Array.from({ length: MAX_ITEMS + 1 }, (_, index) => item(`F-${index}`))
  assert.match(parseItems(page({ schema: 1, items: many })).why, new RegExp(`ceiling is ${MAX_ITEMS}`))
  const huge = { schema: 1, items: [item('F-1', { description: 'x'.repeat(MAX_BLOCK_BYTES) })] }
  assert.match(parseItems(page(huge)).why, /over 256 KB/)
  assert.match(parseItems(page({ schema: 1, items: [item('F-1', { title: 't'.repeat(241) })] })).why, /title is over 240/)
})

test('escaping: \\u003c/script> survives, markup stays text, HTML entities are not JSON', () => {
  const json = JSON.stringify({ schema: 1, items: [item('F-1', { title: 'Close the \u003c/script> tag', description: '<b>bold</b> & co' })] })
    .replace(/<\//g, '\\u003c/')
  const found = parseItems(page(json))
  assert.equal(found.state, 'items')
  assert.equal(found.items[0].title, 'Close the </script> tag')
  assert.equal(found.items[0].description, '<b>bold</b> & co', 'markup in a field is text, drawn escaped by the page')

  /* a raw `</script>` inside a string ends the element, as a browser would */
  const raw = `{"schema":1,"items":[{"id":"F-1","title":"a </script> b"}]}`
  assert.equal(parseItems(page(raw)).state, 'unreadable')

  /* an agent that HTML-escaped the JSON wrote something that is not JSON */
  const entities = JSON.stringify({ schema: 1, items: [] }).replace(/"/g, '&quot;')
  assert.equal(parseItems(page(entities)).state, 'unreadable')
})

test('a block of the wrong type is unreadable, not silently skipped', () => {
  const found = parseItems('<script type="text/plain" id="entity-items">{}</script>')
  assert.equal(found.state, 'unreadable')
  assert.match(found.why, /application\/json/)
})

test('the run reads the newest HTML report it wrote, and a running run reads nothing', async (t) => {
  const workspace = workspaces.create({ label: 'items-run' }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(workspace), { recursive: true, force: true }))
  const dir = path.join(workspaces.workspaceDir(workspace), 'artifacts', 'reports')
  fs.mkdirSync(dir, { recursive: true })
  const startedAt = new Date(Date.now() - 60_000).toISOString()
  const endedAt = new Date().toISOString()
  fs.writeFileSync(path.join(dir, 'audit.html'), page({ schema: 1, items: [item('F-1')] }))
  fs.writeFileSync(path.join(dir, 'notes.md'), '# not a report')
  const run = { status: 'ok', startedAt, endedAt, ms: 60_000 }
  const found = await itemsOfRun({ workspace, run })
  assert.equal(found.state, 'items')
  assert.equal(found.artifact, 'reports/audit.html')
  assert.deepEqual(await itemsOfRun({ workspace, run: { ...run, status: 'running' } }), { state: 'none' })
  /* a run whose window wrote nothing reads nothing */
  const old = { status: 'ok', startedAt: '2026-01-01T00:00:00.000Z', endedAt: '2026-01-01T00:01:00.000Z', ms: 60_000 }
  assert.deepEqual(await itemsOfRun({ workspace, run: old }), { state: 'none' })
})

test('the items rule rides on the note, beside the artifact rule, from one source', async () => {
  const { ITEMS_RULE, ARTIFACT_RULE, noteFor } = await import('../../electron/automation-firing.mjs')
  assert.equal(noteFor({ output: 'items' }), `${ARTIFACT_RULE}\n\n${ITEMS_RULE}`)
  assert.equal(noteFor({ output: 'artifact' }), ARTIFACT_RULE)
  assert.equal(noteFor({ output: 'run_only' }), '')
  assert.match(ITEMS_RULE, /id="entity-items"/)
  for (const key of ['id', 'title', 'priority', 'kind', 'description', 'acceptance', 'location', 'repo']) {
    assert.match(ITEMS_RULE, new RegExp(`"${key}"`), `the rule shows ${key}`)
  }
  /* the example the rule prints is itself a block the reader accepts */
  const example = /<script[\s\S]*?<\/script>/.exec(ITEMS_RULE)[0].replace(/…/g, 'x')
  assert.equal(parseItems(example).state, 'items')
})
