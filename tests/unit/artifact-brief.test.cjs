/**
 * The turn brief lists the workspace shelf with its true count. A shelf of 61
 * files used to say `60+` but only ever printed the sliced length, so the count
 * could never be right past the cap.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-artifact-brief-'))

const workspaces = require('../../electron/workspace-store.cjs')
const artifacts = require('../../electron/artifact-store.cjs')

test('the brief reports the full shelf count and caps the listed paths', () => {
  const record = workspaces.create({ label: 'catalogue-shelf' })
  const dir = path.join(record.path, 'artifacts', 'products')
  fs.mkdirSync(dir, { recursive: true })
  for (let i = 1; i <= 61; i += 1) {
    fs.writeFileSync(path.join(dir, `product-${String(i).padStart(2, '0')}.md`), `# Product ${i}\n`)
  }
  fs.writeFileSync(path.join(record.path, 'artifacts', 'katalog-produk.md'), '# Katalog Produk\n\n- Product 1\n')
  const brief = artifacts.brief(record.id)
  assert.match(brief, /\(62\+ on the shelves\)/, 'the total includes every file, not the sliced 60')
  assert.doesNotMatch(brief, /60\+/)
  assert.match(brief, /katalog-produk\.md/)
})
