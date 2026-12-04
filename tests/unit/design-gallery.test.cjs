/**
 * The gallery is only useful if the class it teaches exists in the app: a page
 * that draws a class `contract.json` does not define is documentation for a
 * component nobody can write. It also refuses a page that reaches the network,
 * leaks a local path, or has lost the shape the spec requires.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..', '..')
const DESIGN = path.join(ROOT, 'design')

const PAGES = fs.readdirSync(DESIGN).filter((file) => file.endsWith('.html'))
const read = (file) => fs.readFileSync(path.join(DESIGN, file), 'utf8')

test('the contract parses and every primitive is complete', () => {
  const contract = JSON.parse(read('contract.json'))
  for (const p of contract.primitives) {
    for (const key of ['id', 'page', 'source', 'skeleton']) {
      assert.ok(typeof p[key] === 'string' && p[key].trim(), `${p.id}: empty ${key}`)
    }
    assert.ok(Array.isArray(p.states) && p.states.length, `${p.id}: states`)
    assert.ok(Array.isArray(p.classes) && p.classes.length, `${p.id}: classes`)
    assert.ok(fs.existsSync(path.join(DESIGN, p.page)), `${p.id}: missing ${p.page}`)
  }
})

test('every page carries the shape the spec requires', () => {
  for (const file of PAGES) {
    const html = read(file)
    for (const shape of ['ds-sec', 'ds-stage', 'ds-pair']) {
      assert.ok(html.includes(shape), `${file}: no ${shape}`)
    }
  }
})

test('the gallery teaches no class the contract does not define', () => {
  const contract = JSON.parse(read('contract.json'))
  const known = new Set(contract.primitives.flatMap((p) => p.classes))
  for (const file of PAGES) {
    /* Snippets are escaped markup, not drawn — only real class attributes count. */
    const html = read(file).replace(/<pre[\s\S]*?<\/pre>/g, '')
    for (const [, attr] of html.matchAll(/class="([^"]*)"/g)) {
      for (const token of attr.trim().split(/\s+/).filter(Boolean)) {
        assert.ok(token.startsWith('ds-') || known.has(token), `${file}: .${token}`)
      }
    }
  }
})

test('no page reaches the network or the author machine', () => {
  for (const file of PAGES) {
    const html = read(file)
    for (const [url] of html.matchAll(/https?:\/\/[^\s"'<>)]+/g)) {
      assert.match(url, /^https?:\/\/(www\.)?example\.(com|org|test)\b/, `${file}: ${url}`)
    }
    for (const leak of ['/Users/', 'file://', '~/']) {
      assert.ok(!html.includes(leak), `${file}: ${leak}`)
    }
  }
})
