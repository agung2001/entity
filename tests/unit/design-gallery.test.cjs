/**
 * The gallery is only useful if the class it teaches exists in the app: a page that draws a class
 * the contract does not define documents a component nobody can write, and a contract that lists
 * a class no sheet defines sends an agent hunting for nothing. It also refuses a page that reaches
 * the network, leaks a local path, or has lost the shape the spec requires.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..', '..')
const DESIGN = path.join(ROOT, 'design')
const PAGES = fs.readdirSync(DESIGN).filter((file) => file.endsWith('.html'))
const read = (file) => fs.readFileSync(path.join(DESIGN, file), 'utf8')
const { primitives } = JSON.parse(read('contract.json'))

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

/* Every file the app can define a class in: sheets, components, main process. */
const APP = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'electron'))]
  .filter((file) => /\.(css|vue|js|cjs)$/.test(file))
  .map((file) => fs.readFileSync(file, 'utf8'))
  .join('\n')
const defines = (name) => new RegExp('\\.' + name.replace(/-/g, '\\-') + '(?![\\w-])').test(APP)
const drawnIn = (file) =>
  [...read(file).replace(/<pre[\s\S]*?<\/pre>/g, '').matchAll(/class="([^"]*)"/g)].flatMap(([, attr]) =>
    attr.trim().split(/\s+/).filter(Boolean),
  )

test('the contract parses and every primitive is complete', () => {
  for (const p of primitives) {
    for (const key of ['id', 'page', 'source', 'skeleton']) {
      assert.ok(typeof p[key] === 'string' && p[key].trim(), `${p.id}: empty ${key}`)
    }
    assert.ok(Array.isArray(p.states) && p.states.length, `${p.id}: states`)
    assert.ok(Array.isArray(p.classes), `${p.id}: classes`)
    assert.ok(fs.existsSync(path.join(DESIGN, p.page)), `${p.id}: missing ${p.page}`)
  }
})

test('every class the contract lists is one the app defines', () => {
  for (const p of primitives) {
    for (const name of p.classes) assert.ok(defines(name), `${p.id}: .${name} is in no sheet`)
  }
})

test('the gallery teaches no class the contract does not define', () => {
  for (const p of primitives) if (p.proposed) assert.ok(Array.isArray(p.proposed), `${p.id}: proposed`)
  const known = new Set(primitives.flatMap((p) => [...p.classes, ...(p.proposed || [])]))
  for (const file of PAGES) {
    for (const token of drawnIn(file)) {
      assert.ok(token.startsWith('ds-') || known.has(token), `${file}: .${token}`)
    }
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

test('no page reaches the network or the author machine', () => {
  for (const file of PAGES) {
    const html = read(file)
    for (const [url] of html.matchAll(/https?:\/\/[^\s"'<>)]+/g)) {
      assert.match(url, /^https?:\/\/(www\.)?example\.(com|org|test)\b/, `${file}: ${url}`)
    }
    for (const leak of ['/Users/', 'file://', '~/']) assert.ok(!html.includes(leak), `${file}: ${leak}`)
  }
})
/* The drawing moved to src/lib/markSvg.js when the marketing site started
   rendering the same character; the gallery copy is both halves, in the order
   the app loads them, with the imports and exports shimmed. */
const appBody = (file) =>
  fs.readFileSync(path.join(ROOT, file), 'utf8')
    .replace(/^\/\*\*[\s\S]*?\*\/\n/, '')
    .replace(/^import .*\n/gm, '')
    .replace(/^export \{.*\}\n/gm, '')
    .replace(/^export (const|function) /gm, '$1 ')

test('the gallery runs the app own mark renderer, not a drawing of one', () => {
  const copy = fs.readFileSync(path.join(DESIGN, 'entity-mark.js'), 'utf8')
  for (const file of ['src/lib/markSvg.js', 'src/composables/entityMark.js']) {
    assert.ok(copy.includes(appBody(file)), `design/entity-mark.js drifted from ${file} — re-copy it`)
  }
})

test('every page style block is balanced', () => {
  for (const file of PAGES) {
    const html = read(file)
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'))
    let depth = 0
    for (const ch of css) {
      if (ch === '{') depth++
      else if (ch === '}') depth--
      if (depth < 0) break
    }
    assert.equal(depth, 0, `${file}: a stray brace is swallowing the rules after it`)
  }
})
