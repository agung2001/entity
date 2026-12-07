/**
 * Sources: one migration, one route built into an address, one URL refused.
 *
 * The index is written by hand the way an older build left it — a feed is no longer a
 * connector row, so `connectors.add({ kind: 'rss' })` is exactly what must not exist.
 * `node --test tests/unit/news-sources.test.cjs`.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-sources-'))
process.env.ENTITY_HOME = HOME
const workspaces = require('../../electron/workspace-store.cjs')
const connectors = require('../../electron/connector-store.cjs')
const newsSources = require('../../electron/news-sources.cjs')

const dir = path.join(HOME, 'workspaces', 'acme')
const indexFile = path.join(dir, connectors.FILE)

const fresh = () => {
  fs.rmSync(dir, { recursive: true, force: true })
  workspaces.create({ label: 'acme' })
}

test('rss rows move out of connectors.json, once', () => {
  fresh()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    indexFile,
    JSON.stringify({
      schema: 1,
      rows: {
        reddit: {
          label: 'r/indonesia',
          kind: 'rss',
          url: 'https://www.reddit.com/r/indonesia/hot.rss',
          createdAt: '2027-01-02T03:04:05.000Z',
          fields: { itemLimit: 50 },
        },
        notes: { label: 'notes', kind: 'rss', url: 'https://example.test/notes.xml' },
        tool: { label: 'tool', kind: 'cli', binary: 'tool' },
      },
    }),
  )

  const first = newsSources.read({ workspace: 'acme' })
  assert.equal(first.moved, 2)
  assert.deepEqual(first.labels.sort(), ['notes', 'r/indonesia'])
  assert.deepEqual(first.sources.map((source) => source.id).sort(), ['notes', 'reddit'])
  /* A shipped feed keeps its own kind, and its ceiling travels with it. */
  assert.equal(first.sources.find((source) => source.id === 'reddit').kind, 'preset')
  assert.equal(first.sources.find((source) => source.id === 'reddit').limit, 50)
  /* The index is rewritten without them and keeps the row that is not a feed. */
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(indexFile, 'utf8')).rows), ['tool'])
  /* A second open answers zero: nothing is migrated twice. */
  const second = newsSources.read({ workspace: 'acme' })
  assert.equal(second.moved, 0)
  assert.equal(second.sources.length, 2)
})

test('an rsshub row builds <instance><route> from its params', () => {
  fresh()
  newsSources.setInstance({ workspace: 'acme', instance: 'https://rsshub.example.test/' })
  newsSources.add({
    workspace: 'acme',
    id: 'github-repos',
    label: 'RSSHub · GitHub repos',
    kind: 'rsshub',
    route: '/github/repos/:user/:repo',
    params: { user: 'DIYgod', repo: 'RSSHub' },
  })
  const document = newsSources.read({ workspace: 'acme' })
  assert.equal(document.instance, 'https://rsshub.example.test')
  assert.equal(
    newsSources.buildUrl(document.sources[0], document.instance),
    'https://rsshub.example.test/github/repos/DIYgod/RSSHub',
  )
})

test('a URL that cannot be fetched is refused at the door', () => {
  fresh()
  assert.throws(
    () => newsSources.add({ workspace: 'acme', id: 'passwd', kind: 'feed', url: 'file:///etc/passwd' }),
    /http or https/,
  )
  /* Cloudflare answers this host with HTML, which the reader refuses by name. */
  assert.throws(
    () => newsSources.setInstance({ workspace: 'acme', instance: 'https://rsshub.app' }),
    /Cloudflare/,
  )
  assert.deepEqual(newsSources.read({ workspace: 'acme' }).sources, [])
})
