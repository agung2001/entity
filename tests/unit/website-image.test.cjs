/**
 * Static contract for the site image's build context.
 *
 * `website/Dockerfile` copies named paths, not the repo, so the site render is
 * only as complete as that list. The site deliberately imports the app's own
 * files — `website/vite.config.js` aliases `@` to `src/`, and pages reach
 * sideways into `src/` for the mark drawing and the connector marks — so a page
 * that imports one more app file, without a matching `COPY`, breaks the deploy
 * build only (the local render still sees the whole checkout).
 *
 * Paid for once: the hero page imported `src/components/IntegrationMark.vue` and
 * `src/lib/markSvg.js` and build 239 failed on the server with
 * `Could not resolve '../../src/components/IntegrationMark.vue'`.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..', '..')
const SITE = path.join(ROOT, 'website')
const DOCKERFILE = path.join(SITE, 'Dockerfile')

const relPosix = (full) => path.relative(ROOT, full).split(path.sep).join('/')

const SKIP = new Set(['node_modules', 'dist', '.ssr'])

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(vue|js|mjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

/* `import X from 'p'`, `import 'p'`, `export … from 'p'` and `import('p')` — the
   four ways a module names another one. */
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g

/* Every file the site pulls in from outside `website/`, as repo-relative paths. */
function appImports() {
  const needed = new Map()
  for (const file of walk(SITE)) {
    const text = fs.readFileSync(file, 'utf8')
    for (const match of text.matchAll(SPECIFIER)) {
      const spec = match[1]
      let target
      if (spec.startsWith('@/')) target = path.join(ROOT, 'src', spec.slice(2))
      else if (spec.startsWith('.')) target = path.resolve(path.dirname(file), spec)
      else continue
      if (target === SITE || target.startsWith(SITE + path.sep)) continue
      const rel = relPosix(target)
      if (!needed.has(rel)) needed.set(rel, relPosix(file))
    }
  }
  return needed
}

/* The sources one `COPY` line brings in. The last word is the destination; the
   rest are paths inside the build context. Flags (`--chown=…`, `--from=…`) are
   not sources and are dropped. */
function copiedSources() {
  const text = fs.readFileSync(DOCKERFILE, 'utf8')
  const sources = []
  for (const line of text.split('\n')) {
    const match = /^\s*COPY\s+(.+)$/.exec(line)
    if (!match) continue
    const parts = match[1].trim().split(/\s+/).filter((part) => !part.startsWith('--'))
    parts.pop()
    sources.push(...parts.map((part) => part.replace(/^\.\//, '').replace(/\/$/, '')))
  }
  return sources
}

const covered = (rel, sources) =>
  sources.some((source) => rel === source || rel.startsWith(`${source}/`))

test('every app file the site imports is in the site image', () => {
  const sources = copiedSources()
  const missing = []
  for (const [rel, importer] of appImports()) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `${importer}: imports ${rel}, which is not in the repo`)
    if (!covered(rel, sources)) missing.push(`${importer} imports ${rel} — add \`COPY ${rel} ./${rel}\` to website/Dockerfile`)
  }
  assert.deepEqual(missing, [], `the site image would build without these files:\n${missing.join('\n')}`)
})

/* The other direction, so the list does not rot into a copy of the repo: a
   `COPY` of a module nothing imports is dead weight in the image and noise in
   the list. Only modules are checked — a sheet and its typeface are reached
   through `@import` and a `url()` inside it (`website/site.css` imports the app's
   token sheet), and a bundled image through the component that imports it, which
   is why the scan above reads import statements rather than every reference. */
test('the site image copies no app module the site does not import', () => {
  const needed = [...appImports().keys()]
  const extra = copiedSources().filter(
    (source) =>
      /^src\/.*\.(vue|js|mjs)$/.test(source) &&
      !needed.some((rel) => rel === source || rel.startsWith(`${source}/`)),
  )
  assert.deepEqual(extra, [], `nothing under website/ imports these, so they need no COPY: ${extra.join(', ')}`)
})
