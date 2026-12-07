#!/usr/bin/env node
/**
 * Run **only** the unit tests a change can reach.
 *
 * The whole suite is 9 seconds, so this is not a speed rescue — it is a loop: while
 * you are editing one file, running 927 tests tells you 900 things you already knew,
 * and the failing line scrolls past. This answers "what did I break?" with the tests
 * that import the file, directly or through three layers.
 *
 *   npm run test:related                # everything changed vs origin/main + untracked
 *   npm run test:related -- <path>…     # the tests for those files
 *   npm run test:related -- --list      # print the files, run nothing
 *
 * The graph is built by reading `require()` / `import` out of the source, so it costs
 * filesystem walks and no process spawns. A test is "related" when any file it
 * depends on, transitively, is one of the changed files.
 *
 * **A shared module is shared honestly.** `workspace-store.cjs` is imported by 45 test
 * files and a change there really does touch all of them — this refuses to pretend
 * otherwise instead of printing a reassuring short list.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const UNIT = path.join(ROOT, 'tests', 'unit')

/* The source trees a unit test can reach. `src/` is included because the UI contract
   tests read components as text; `scripts/` because a couple of tests import it. */
const TREES = ['electron', 'src', 'scripts', 'server', 'bin'].map((dir) => path.join(ROOT, dir))

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const values = args.filter((value) => !value.startsWith('--'))

const relative = (file) => path.relative(ROOT, file).split(path.sep).join('/')
const isCode = (file) => /\.(cjs|mjs|js|vue|json)$/.test(file)

/** Every file under the trees, so a specifier can be resolved without guessing. */
function walk(dir, out = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (isCode(full)) out.push(full)
  }
  return out
}

/**
 * The specifiers one file names.
 *
 * Deliberately loose: a comment that mentions `require('x')` costs one extra edge and
 * can only ever pull *more* tests in, which is the safe direction for a tool whose job
 * is not to miss one.
 */
function specifiersOf(file) {
  let body
  try {
    body = fs.readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const out = new Set()
  for (const match of body.matchAll(/(?:require\s*\(\s*|from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
    out.add(match[1])
  }
  return [...out]
}

/** Resolve one specifier to a file on disk, or null for a bare package name. */
function resolveSpecifier(from, spec) {
  if (!spec.startsWith('.')) {
    /* The `@/` alias is Vite's for `src/`. */
    if (spec.startsWith('@/')) {
      const base = path.join(ROOT, 'src', spec.slice(2))
      return firstExisting(base)
    }
    return null
  }
  return firstExisting(path.resolve(path.dirname(from), spec))
}

const EXTS = ['', '.cjs', '.mjs', '.js', '.vue', '.json', '/index.cjs', '/index.js']
function firstExisting(base) {
  for (const ext of EXTS) {
    const candidate = `${base}${ext}`
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {
      /* try the next shape */
    }
  }
  return null
}

/* ── what changed ─────────────────────────────────────────────────────── */
function changedFiles() {
  const fromGit = (gitArgs) => {
    try {
      return execFileSync('git', gitArgs, { cwd: ROOT, encoding: 'utf8' })
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    } catch {
      return []
    }
  }
  const base = fromGit(['merge-base', 'HEAD', 'origin/main'])
  const committed = base.length
    ? fromGit(['diff', '--name-only', base[0]])
    : fromGit(['diff', '--name-only', 'HEAD'])
  const staged = fromGit(['diff', '--name-only', '--cached'])
  const untracked = fromGit(['ls-files', '--others', '--exclude-standard'])
  return [...new Set([...committed, ...staged, ...untracked])]
    .map((file) => path.resolve(ROOT, file))
    .filter((file) => fs.existsSync(file))
}

/* ── the graph ────────────────────────────────────────────────────────── */
/**
 * Every file a test depends on, transitively — including itself.
 *
 * A cycle stops at the visited set; a specifier that resolves to nothing (a bare
 * package, a file outside the trees) is simply not an edge.
 */
function dependenciesOf(file, cache) {
  if (cache.has(file)) return cache.get(file)
  const seen = new Set([file])
  cache.set(file, seen)
  const stack = [file]
  while (stack.length) {
    const current = stack.pop()
    for (const spec of specifiersOf(current)) {
      const next = resolveSpecifier(current, spec)
      if (!next || seen.has(next)) continue
      seen.add(next)
      stack.push(next)
    }
  }
  cache.set(file, seen)
  return seen
}

/* ── main ─────────────────────────────────────────────────────────────── */
const testFiles = walk(UNIT, []).filter((file) => file.endsWith('.test.cjs'))
const changed = values.length
  ? values.map((value) => path.resolve(ROOT, value)).filter((file) => fs.existsSync(file))
  : changedFiles()

if (!changed.length) {
  console.log('Nothing changed against origin/main — nothing to target.')
  process.exit(0)
}

const cache = new Map()
const tests = testFiles.filter((test) => {
  /* A test that was itself edited always runs. */
  if (changed.includes(test)) return true
  const deps = dependenciesOf(test, cache)
  return changed.some((file) => deps.has(file))
})

if (flag('--list')) {
  console.log(`${changed.length} changed file(s) → ${tests.length} test file(s):`)
  for (const test of tests) console.log(`  ${relative(test)}`)
  process.exit(0)
}

if (!tests.length) {
  console.log(`${changed.length} changed file(s) reach no unit test — nothing to run.`)
  process.exit(0)
}

console.log(`${changed.length} changed file(s) → ${tests.length} of ${testFiles.length} test file(s)`)
execFileSync(
  process.execPath,
  ['--test', '--test-concurrency', String(Math.max(1, Number(process.env.TEST_JOBS) || 8)), ...tests],
  { cwd: ROOT, stdio: 'inherit' },
)
