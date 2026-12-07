/**
 * Memory is a main-feature module: every turn reads what this file parses, so a
 * quiet bug here corrupts the notes of every run. One round trip, end to end —
 * add, read, cap, forget — because that is the whole risk surface in one test.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-memory-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const memory = require('../../electron/memory-store.cjs')

test('a fact round-trips: added once, loaded under the cap, forgotten into the archive', () => {
  const id = workspaces.create({ label: 'memory' }).id
  entities.scaffold({ workspace: id, name: 'reviewer' })
  const record = workspaces.open(id)

  /* A missing index is an empty memory, not a throw and not an invented count. */
  const empty = memory.read(record, 'reviewer')
  assert.deepEqual(empty.facts, [])
  assert.equal(empty.lines, 0)
  assert.equal(memory.loaded(record, 'reviewer').block, '')

  memory.add(record, 'reviewer', { fact: 'Never merge without my say.', source: 'you' })
  /* the same fact twice is one line, and the line is the documented format */
  memory.add(record, 'reviewer', { fact: 'Never merge without my say.', source: 'agent' })
  memory.add(record, 'reviewer', { fact: 'One test: `pnpm vitest run <file>`.', source: 'agent' })

  const added = memory.read(record, 'reviewer')
  assert.equal(added.facts.length, 2, 'a duplicate fact is not a second line')
  assert.deepEqual(
    added.facts.map((fact) => [fact.source, fact.text]),
    [
      ['agent', 'One test: `pnpm vitest run <file>`.'],
      ['you', 'Never merge without my say.'],
    ],
    'newest first',
  )
  assert.match(added.facts[1].line, /^- \d{4}-\d{2}-\d{2} Never merge without my say\. · from: you$/)

  /* Over the cap: the turn gets the first 200 lines and is told what it missed. */
  for (let i = 0; i < 250; i += 1) memory.add(record, 'reviewer', { fact: `fact number ${i}`, source: 'agent' })
  const full = memory.read(record, 'reviewer')
  assert.equal(full.lines, 252)
  assert.equal(full.omitted, 52)
  const loaded = memory.loaded(record, 'reviewer')
  assert.equal(loaded.omitted, 52)
  assert.equal(loaded.loaded, 200)
  assert.match(loaded.block, /^memories\/reviewer\.md — 200 of 252 lines/)
  assert.match(loaded.block, /\(52 more lines are in memory\/reviewer\.md and were not loaded\.\)$/)

  /* Forget is the removal: the line is archived word for word before it goes. */
  const result = memory.forget(record, 'reviewer', { fact: 'Never merge without my say.' })
  assert.equal(result.dropped, 1)
  const archived = fs.readFileSync(memory.archivePath(record, 'reviewer'), 'utf8')
  assert.match(archived, /^- \d{4}-\d{2}-\d{2} Never merge without my say\. · from: you · forgotten: \d{4}-\d{2}-\d{2}$/m)
  assert.ok(!memory.read(record, 'reviewer').facts.some((fact) => fact.text === 'Never merge without my say.'))
  /* a line that is not there is a miss, never a silent archive write */
  assert.equal(memory.forget(record, 'reviewer', { fact: 'Never merge without my say.' }).dropped, 0)
})
