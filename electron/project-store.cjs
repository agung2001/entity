/**
 * Projects: one workspace folder per piece of work.
 *
 *   <ws>/projects/<slug>/project.json
 *   <ws>/projects/<slug>/instructions.md
 *   <ws>/projects/<slug>/context/index.json
 *   <ws>/projects/<slug>/context/files/<id>-<name>
 *   <ws>/projects/<slug>/memory.md
 *   <ws>/projects/<slug>/memory/archive.md
 *
 * A project is not a chat type. It is the folder that holds a brief, the
 * context every thread reads, the memory corrections land in, and the owner
 * of a run and its one pinned artifact. The renderer never touches this tree
 * directly — every read and write goes through the call table.
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const workspaces = require('./workspace-store.cjs')
const memoryStore = require('./memory-store.cjs')
const { tilde, expandHome } = require('./frontmatter.cjs')
const { emojiOf } = require('./emoji-glyph.cjs')

const PROJECTS = 'projects'
const FILE = 'project.json'
const INSTRUCTIONS = 'instructions.md'
const CONTEXT = 'context'
const CONTEXT_INDEX = 'index.json'
const CONTEXT_FILES = 'files'
const MEMORY = 'memory.md'
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
const STATUSES = new Set(['active', 'paused', 'archived'])
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
const MAX_FILES = 200
const MAX_FOLDERS = 64

/* A project wears an emoji tile from the app's shared emoji drawer, never an
 * entity's pixel character. The main process still enforces uniqueness in a
 * workspace so two projects cannot share one glyph; the drawer owns the
 * library, so there is no second project-only list to keep in sync. */
const DEFAULT_EMOJI = '🌱'

function refuse(message, code = 'project') {
  const error = new Error(String(message))
  error.code = code
  return error
}

function assertSlug(value) {
  const slug = String(value || '')
  if (!SLUG.test(slug) || slug.includes('..')) {
    throw refuse(`"${slug}" is not a project id (use lowercase letters, digits and dashes).`, 'invalid')
  }
  return slug
}

function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 38)
    .replace(/-+$/g, '') || 'project'
}

function inside(record, file) {
  const base = path.resolve(record.path)
  const full = path.resolve(file)
  if (full !== base && !full.startsWith(`${base}${path.sep}`)) {
    throw refuse(`${tilde(file)} is outside this workspace.`, 'invalid')
  }
  return full
}

function projectsDir(record) {
  return path.join(record.path, PROJECTS)
}

function projectDir(record, slug) {
  return inside(record, path.join(projectsDir(record), assertSlug(slug)))
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, file)
  return file
}

function writeJson(file, value) {
  return writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`)
}

function clean(value, max = 600) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function normaliseRecord(raw) {
  if (!raw || raw.schema !== 1 || typeof raw.slug !== 'string') return null
  const slug = String(raw.slug)
  if (!SLUG.test(slug)) return null
  return {
    schema: 1,
    slug,
    name: clean(raw.name, 80) || slug,
    emoji: emojiOf(raw.emoji) || DEFAULT_EMOJI,
    coordinator: clean(raw.coordinator, 120),
    machine: clean(raw.machine, 120) || 'local',
    status: STATUSES.has(String(raw.status || '')) ? String(raw.status) : 'active',
    pinnedArtifact: typeof raw.pinnedArtifact === 'string' && raw.pinnedArtifact ? raw.pinnedArtifact : '',
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
  }
}

function recordFile(record, slug) {
  return path.join(projectDir(record, slug), FILE)
}

function instructionsFile(record, slug) {
  return path.join(projectDir(record, slug), INSTRUCTIONS)
}

function contextDir(record, slug) {
  return path.join(projectDir(record, slug), CONTEXT)
}

function contextIndexFile(record, slug) {
  return path.join(contextDir(record, slug), CONTEXT_INDEX)
}

function contextFilesDir(record, slug) {
  return path.join(contextDir(record, slug), CONTEXT_FILES)
}

function readInstructions(record, slug) {
  try {
    return fs.readFileSync(instructionsFile(record, slug), 'utf8')
  } catch {
    return ''
  }
}

function purposeOf(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
  for (const line of lines) {
    const trimmed = line.trim().replace(/^#{1,6}\s*/, '').replace(/^[-*+]\s+/, '').trim()
    if (trimmed) return trimmed.slice(0, 180)
  }
  return ''
}

function readRecord(record, slug) {
  const raw = readJson(recordFile(record, slug), null)
  const normal = normaliseRecord(raw)
  if (!normal) return null
  return { ...normal, slug: assertSlug(slug) }
}

function readAll(record) {
  let entries = []
  try {
    entries = fs.readdirSync(projectsDir(record), { withFileTypes: true })
  } catch {
    return []
  }
  const rows = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    if (!SLUG.test(entry.name)) continue
    try {
      const p = readRecord(record, entry.name)
      if (p) rows.push(p)
    } catch {
      /* a malformed folder is skipped, not a reason to lose the others */
    }
  }
  return rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.name.localeCompare(b.name))
}

function assertUnique(record, { slug, name, emoji, ignore = '' }) {
  const rows = readAll(record).filter((row) => row.slug !== ignore)
  if (slug && rows.some((row) => row.slug === slug)) {
    throw refuse(`A project with the id "${slug}" already exists.`, 'conflict')
  }
  if (name && rows.some((row) => row.name.toLowerCase() === name.toLowerCase())) {
    throw refuse(`A project called "${name}" already exists.`, 'conflict')
  }
  if (emoji && rows.some((row) => row.emoji === emoji)) {
    const used = rows.find((row) => row.emoji === emoji)
    throw refuse(`${used?.name || 'Another project'} already uses ${emoji} — pick another emoji.`, 'conflict')
  }
}

function nextSlug(record, name) {
  const base = slugify(name)
  let slug = base
  let n = 2
  while (fs.existsSync(path.join(projectsDir(record), slug))) {
    slug = `${base.slice(0, 36)}-${n}`
    n += 1
  }
  return slug
}

function nextEmoji(record) {
  const used = new Set(readAll(record).map((row) => row.emoji))
  if (!used.has(DEFAULT_EMOJI)) return DEFAULT_EMOJI
  /* Only a create with no emoji reaches this: walk the face block of the
     shared library rather than keeping a second shortlist of project glyphs. */
  for (let code = 0x1f600; code <= 0x1f64f; code += 1) {
    const glyph = String.fromCodePoint(code)
    if (emojiOf(glyph) && !used.has(glyph)) return glyph
  }
  return DEFAULT_EMOJI
}

/* ── context ──────────────────────────────────────────────────────── */

function readContext(record, slug) {
  const raw = readJson(contextIndexFile(record, slug), null)
  const files = Array.isArray(raw?.files) ? raw.files.filter((f) => f && typeof f === 'object' && f.id && f.stored) : []
  const folders = Array.isArray(raw?.folders) ? raw.folders.filter((f) => f && typeof f === 'object' && f.id && f.path) : []
  return { schema: 1, files, folders }
}

function writeContext(record, slug, index) {
  writeJson(contextIndexFile(record, slug), {
    schema: 1,
    files: index.files || [],
    folders: index.folders || [],
  })
  return readContext(record, slug)
}

function safeFileName(value, fallback = 'file') {
  const base = path.basename(String(value || '')).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return base.slice(0, 100) || fallback
}

function folderReachability(folder) {
  if (String(folder.machine || 'local') !== 'local') return null
  try {
    const abs = expandHome(String(folder.path || ''))
    return fs.statSync(abs).isDirectory()
  } catch {
    return false
  }
}

function contextView(record, slug) {
  const index = readContext(record, slug)
  return {
    files: index.files.map((f) => ({
      id: f.id,
      name: String(f.name || path.basename(f.stored || '')),
      bytes: Number(f.bytes) || 0,
      addedAt: String(f.addedAt || ''),
      stored: String(f.stored || ''),
    })),
    folders: index.folders.map((f) => ({
      id: f.id,
      label: String(f.label || path.basename(String(f.path || '')) || 'Folder'),
      path: tilde(String(f.path || '')),
      machine: String(f.machine || 'local'),
      addedAt: String(f.addedAt || ''),
      reachable: folderReachability(f),
    })),
  }
}

function addFile({ workspace, slug, name, dataUrl } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const match = /^data:([^;,]+)?;base64,(.+)$/s.exec(String(dataUrl || ''))
  if (!match) throw refuse('Upload only base64 data URLs.', 'invalid')
  const buffer = Buffer.from(match[2], 'base64')
  if (!buffer.length) throw refuse('An attached file is empty.', 'invalid')
  if (buffer.length > MAX_UPLOAD_BYTES) throw refuse('An attached file is over 25 MB.', 'invalid')
  const index = readContext(record, project.slug)
  if (index.files.length >= MAX_FILES) throw refuse(`A project can hold at most ${MAX_FILES} uploaded files.`, 'invalid')
  const id = `f_${crypto.randomBytes(6).toString('hex')}`
  const display = clean(name, 200) || `file-${index.files.length + 1}`
  const safe = safeFileName(display, 'file')
  const stored = `${id}-${safe}`
  const target = path.join(contextFilesDir(record, project.slug), stored)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(tmp, buffer)
  fs.renameSync(tmp, target)
  index.files.push({ id, name: display, stored, bytes: buffer.length, addedAt: new Date().toISOString() })
  writeContext(record, project.slug, index)
  touch(record, project.slug)
  return contextView(record, project.slug)
}

function linkFolder({ workspace, slug, path: rawPath, machine = 'local', label } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const entered = String(rawPath || '').trim()
  if (!entered || /[\0\r\n]/.test(entered)) throw refuse('Choose a folder path.', 'invalid')
  const chosenMachine = clean(machine, 120) || 'local'
  const absolute = expandHome(entered)
  if (!path.isAbsolute(absolute)) throw refuse('A linked folder must be an absolute path or start with ~.', 'invalid')
  if (chosenMachine === 'local') {
    let stat
    try {
      stat = fs.statSync(absolute)
    } catch {
      throw refuse(`${tilde(absolute)} does not exist on this machine.`, 'invalid')
    }
    if (!stat.isDirectory()) throw refuse(`${tilde(absolute)} is not a folder.`, 'invalid')
  }
  const index = readContext(record, project.slug)
  if (index.folders.some((f) => String(f.path) === absolute && String(f.machine || 'local') === chosenMachine)) {
    throw refuse('That folder is already linked to this project.', 'conflict')
  }
  if (index.folders.length >= MAX_FOLDERS) throw refuse(`A project can link at most ${MAX_FOLDERS} folders.`, 'invalid')
  const id = `d_${crypto.randomBytes(6).toString('hex')}`
  index.folders.push({
    id,
    label: clean(label, 120) || path.basename(absolute) || tilde(absolute),
    path: absolute,
    machine: chosenMachine,
    addedAt: new Date().toISOString(),
  })
  writeContext(record, project.slug, index)
  touch(record, project.slug)
  return contextView(record, project.slug)
}

function unlinkContext({ workspace, slug, kind, id } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const index = readContext(record, project.slug)
  const wanted = String(id || '')
  if (kind === 'file') {
    const at = index.files.findIndex((f) => f.id === wanted)
    if (at < 0) throw refuse('That context file is not in this project.', 'not_found')
    const [removed] = index.files.splice(at, 1)
    try {
      fs.rmSync(path.join(contextFilesDir(record, project.slug), path.basename(removed.stored)), { force: true })
    } catch {
      /* the index is the record; a file that vanished already is fine */
    }
  } else if (kind === 'folder') {
    const at = index.folders.findIndex((f) => f.id === wanted)
    if (at < 0) throw refuse('That linked folder is not in this project.', 'not_found')
    index.folders.splice(at, 1)
  } else {
    throw refuse('Unknown context kind.', 'invalid')
  }
  writeContext(record, project.slug, index)
  touch(record, project.slug)
  return contextView(record, project.slug)
}

/* ── project memory ───────────────────────────────────────────────── */

function memoryView(record, slug) {
  return memoryStore.projectRead(record, slug)
}

function memoryAdd({ workspace, slug, fact, source } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const data = memoryStore.projectAdd(record, project.slug, { fact, source })
  touch(record, project.slug)
  return data
}

function memoryForget({ workspace, slug, fact } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const result = memoryStore.projectForget(record, project.slug, { fact })
  touch(record, project.slug)
  return result
}

/* ── record lifecycle ─────────────────────────────────────────────── */

function touch(record, slug) {
  const p = readRecord(record, slug)
  if (!p) return null
  p.updatedAt = new Date().toISOString()
  writeJson(recordFile(record, slug), p)
  return p
}

function requireProject(record, slug) {
  const p = readRecord(record, slug)
  if (!p) throw refuse('That project does not exist.', 'not_found')
  return p
}

function list({ workspace } = {}) {
  const record = workspaces.open(workspace)
  return readAll(record).map((p) => {
    const instructions = readInstructions(record, p.slug)
    const context = readContext(record, p.slug)
    const memory = memoryStore.projectRead(record, p.slug)
    return {
      ...p,
      purpose: purposeOf(instructions),
      hasBrief: Boolean(instructions.trim()),
      context: { files: context.files.length, folders: context.folders.length },
      memoryCount: memory.facts.length,
    }
  })
}

function read({ workspace, slug } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const instructions = readInstructions(record, project.slug)
  return {
    project: { ...project, purpose: purposeOf(instructions), hasBrief: Boolean(instructions.trim()) },
    instructions,
    purpose: purposeOf(instructions),
    paths: {
      folder: `${PROJECTS}/${project.slug}`,
      instructions: `${PROJECTS}/${project.slug}/${INSTRUCTIONS}`,
      instructionsDisplay: tilde(instructionsFile(record, project.slug)),
      folderDisplay: tilde(projectDir(record, project.slug)),
      memory: `${PROJECTS}/${project.slug}/${MEMORY}`,
    },
    context: contextView(record, project.slug),
    memory: memoryView(record, project.slug),
  }
}

function create({ workspace, name, emoji, brief = '', coordinator = '', machine = 'local' } = {}) {
  const record = workspaces.open(workspace)
  const label = clean(name, 80)
  if (!label) throw refuse('Give the project a name.', 'invalid')
  const asked = String(emoji ?? '').trim()
  const glyph = asked ? emojiOf(asked) : nextEmoji(record)
  if (!glyph) throw refuse('Pick an emoji for the project.', 'invalid')
  const chosen = clean(coordinator, 120)
  if (chosen) {
    const entities = require('./entity-store.cjs')
    if (!entities.read(workspace, chosen)) throw refuse(`No entity called "${chosen}" in this workspace.`, 'invalid')
  }
  assertUnique(record, { name: label, emoji: glyph })
  const slug = nextSlug(record, label)
  const now = new Date().toISOString()
  const project = {
    schema: 1,
    slug,
    name: label,
    emoji: glyph,
    coordinator: chosen,
    machine: clean(machine, 120) || 'local',
    status: 'active',
    pinnedArtifact: '',
    createdAt: now,
    updatedAt: now,
  }
  const dir = projectDir(record, slug)
  fs.mkdirSync(path.join(dir, CONTEXT, CONTEXT_FILES), { recursive: true })
  writeJson(recordFile(record, slug), project)
  writeAtomic(instructionsFile(record, slug), String(brief || '').replace(/\r\n/g, '\n'))
  writeJson(contextIndexFile(record, slug), { schema: 1, files: [], folders: [] })
  writeAtomic(path.join(dir, MEMORY), '')
  return read({ workspace, slug })
}

function update({ workspace, slug, patch = {} } = {}) {
  const record = workspaces.open(workspace)
  const current = requireProject(record, slug)
  const next = { ...current }
  if (patch.name !== undefined) {
    const label = clean(patch.name, 80)
    if (!label) throw refuse('Give the project a name.', 'invalid')
    next.name = label
  }
  if (patch.emoji !== undefined) {
    const glyph = emojiOf(patch.emoji)
    if (!glyph) throw refuse('Pick an emoji for the project.', 'invalid')
    next.emoji = glyph
  }
  if (patch.coordinator !== undefined) {
    const chosen = clean(patch.coordinator, 120)
    if (chosen) {
      const entities = require('./entity-store.cjs')
      if (!entities.read(workspace, chosen)) throw refuse(`No entity called "${chosen}" in this workspace.`, 'invalid')
    }
    next.coordinator = chosen
  }
  if (patch.machine !== undefined) next.machine = clean(patch.machine, 120) || 'local'
  if (patch.status !== undefined) {
    if (!STATUSES.has(String(patch.status))) throw refuse('Unknown project state.', 'invalid')
    next.status = String(patch.status)
  }
  if (patch.pinnedArtifact !== undefined) {
    const id = String(patch.pinnedArtifact || '').replace(/\\/g, '/').trim()
    if (id && (id.startsWith('/') || /^[A-Za-z]:/.test(id) || id.split('/').some((p) => p === '..' || p === '.'))) {
      throw refuse('That is not an artifact on the workspace shelf.', 'invalid')
    }
    next.pinnedArtifact = id
  }
  assertUnique(record, { name: next.name, emoji: next.emoji, ignore: current.slug })
  next.updatedAt = new Date().toISOString()
  writeJson(recordFile(record, current.slug), next)
  return read({ workspace, slug: current.slug })
}

function setInstructions({ workspace, slug, instructions } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const body = String(instructions ?? '').replace(/\r\n/g, '\n')
  if (Buffer.byteLength(body, 'utf8') > 1024 * 1024) throw refuse('The project brief is over 1 MB.', 'invalid')
  writeAtomic(instructionsFile(record, project.slug), body)
  touch(record, project.slug)
  return read({ workspace, slug: project.slug })
}

function remove({ workspace, slug, removeRuns = [] } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const dir = projectDir(record, project.slug)
  fs.rmSync(dir, { recursive: true, force: true })
  const runsDir = path.join(record.path, 'runs')
  for (const runId of Array.isArray(removeRuns) ? removeRuns : []) {
    const id = String(runId || '')
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$/.test(id) || id.includes('..')) continue
    try {
      fs.rmSync(path.join(runsDir, `${id}.jsonl`), { force: true })
    } catch {
      /* a run log already gone is not a failure */
    }
  }
  return { removed: project.slug, name: project.name }
}

/* ── what a turn reads ────────────────────────────────────────────── */

/**
 * One project's context for a turn on `machine`.
 *
 * Local linked folders that no longer exist throw here, before any harness is
 * spawned. A folder for another machine is listed on the page but is not handed
 * to a turn on this machine. Remote folders are passed as paths on their own
 * host; the remote runner validates them where it runs.
 */
function turnContext({ workspace, slug, machine = 'local' } = {}) {
  const record = workspaces.open(workspace)
  const project = requireProject(record, slug)
  const instructions = readInstructions(record, project.slug).trim()
  const memory = memoryStore.projectBlock(record, project.slug)
  const index = readContext(record, project.slug)
  const target = String(machine || 'local')
  const files = []
  for (const entry of index.files) {
    const stored = path.basename(String(entry.stored || ''))
    const absolute = path.join(contextFilesDir(record, project.slug), stored)
    let ok = false
    try {
      ok = fs.statSync(absolute).isFile()
    } catch {
      ok = false
    }
    if (!ok) throw refuse(`Project context file "${entry.name || stored}" is missing from this workspace.`, 'context')
    files.push({ id: entry.id, name: String(entry.name || stored), path: absolute })
  }
  const folders = []
  for (const entry of index.folders) {
    if (String(entry.machine || 'local') !== target) continue
    const absolute = expandHome(String(entry.path || ''))
    if (target === 'local') {
      let ok = false
      try {
        ok = fs.statSync(absolute).isDirectory()
      } catch {
        ok = false
      }
      if (!ok) {
        throw refuse(
          `Project context folder ${tilde(absolute)} is not reachable on local — threads there wait.`,
          'context',
        )
      }
    }
    folders.push({ id: entry.id, label: String(entry.label || path.basename(absolute)), path: absolute, machine: target })
  }
  return { project, instructions, memory, files, folders }
}

/** The context block for a turn (uploaded file paths + linked folders). */
function contextBlock(ctx, { filePaths = null } = {}) {
  if (!ctx) return ''
  const fileRows = Array.isArray(filePaths) ? filePaths : ctx.files.map((f) => f)
  const lines = []
  if (fileRows.length) {
    lines.push('Project context files (uploaded copies — read these paths):', ...fileRows.map((f) => `- ${f.path || f}`))
  }
  if (ctx.folders?.length) {
    lines.push(
      'Project context folders (read where they live on this machine):',
      ...ctx.folders.map((f) => `- ${f.label}: ${f.path}`),
    )
  }
  return lines.length ? `## Project context\n\n${lines.join('\n')}` : ''
}

/** The markdown block appended to a project turn's brief. */
function promptBlock(ctx, { filePaths = null } = {}) {
  if (!ctx) return ''
  const parts = []
  if (ctx.instructions) parts.push(`## Project: ${ctx.project.name}\n\n${ctx.instructions}`)
  const block = contextBlock(ctx, { filePaths })
  if (block) parts.push(block)
  return parts.join('\n\n')
}

/** The project's memory block, or '' when empty/unreadable. */
function memoryBlock(ctx) {
  return String(ctx?.memory || '').trim()
}

/** Resolve a project by slug for another store (chat, automation). */
function exists({ workspace, slug } = {}) {
  try {
    const record = workspaces.open(workspace)
    return requireProject(record, slug)
  } catch {
    return null
  }
}

module.exports = {
  MAX_UPLOAD_BYTES,
  SLUG,
  assertSlug,
  list,
  read,
  create,
  update,
  setInstructions,
  remove,
  exists,
  readRecord: (workspace, slug) => readRecord(workspaces.open(workspace), slug),
  contextView: (workspace, slug) => contextView(workspaces.open(workspace), assertSlug(slug)),
  addFile,
  linkFolder,
  unlinkContext,
  memoryView,
  memoryAdd,
  memoryForget,
  turnContext,
  contextBlock,
  promptBlock,
  memoryBlock,
  purposeOf,
}
