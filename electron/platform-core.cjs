/**
 * Every agent-facing write lands here first.
 *
 * `cli.cjs` and (later) an MCP adapter are transports; this module is the only
 * thing that touches `<ws>/` on an agent's behalf. That matters because the
 * caller is a harness process the agent controls: it can pass any string it
 * likes as a name, a path or a body, and it must still not be able to reach
 * outside the workspace that owns it.
 *
 * One line per mutation goes to `<ws>/audit.jsonl`. An entity that rewrites its
 * own instructions is a real event; without the row, nobody can explain why a
 * run behaved differently last Tuesday.
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const entities = require('./entity-store.cjs')
const memory = require('./memory-store.cjs')
const localData = require('./local-data.cjs')
const audit = require('./platform-audit.cjs')
const pendingClones = require('./pending-clone.cjs')
const pendingWrites = require('./pending-write.cjs')
const { tilde } = require('./frontmatter.cjs')

/** An error with a machine-readable code, so the CLI can exit the right way. */
class PlatformError extends Error {
  constructor(code, message, data = null) {
    super(message)
    this.code = code
    if (data) this.data = data
  }
}

/* the keys `entity set-fields` may write; skills and mcp are the workspace's */
const FIELDS = new Set(['harness', 'model', 'dir', 'startsFrom'])

/**
 * The starter skills — "Starts from", the file's `starts-from:` line — are the
 * entity's own bookmark list, and only skills this workspace has belong on it. A
 * name that matches nothing is still written to the file and then filtered out
 * of the entity's `/` menu — a bookmark that does nothing, which is the failure
 * the entity panel warns about. Refused here instead, naming what the workspace
 * actually has.
 */
function startsFromList(record, value) {
  const wanted = (Array.isArray(value) ? value : String(value ?? '').split(','))
    .map((name) => String(name ?? '').trim())
    .filter(Boolean)
  const available = workspaces
    .skills(record.id)
    .filter((skill) => !skill.missing)
    .map((skill) => skill.name)
  const known = new Map(available.map((name) => [name.toLowerCase(), name]))
  const names = []
  for (const name of wanted) {
    const real = known.get(name.toLowerCase())
    if (!real) {
      throw new PlatformError(
        'invalid',
        `"${name}" is not a skill in this workspace — ${available.length ? available.join(', ') : 'it has no skills yet'}.`,
      )
    }
    if (!names.includes(real)) names.push(real)
  }
  return names
}

/* ── containment ──────────────────────────────────────────────────── */

/**
 * The real path of `target`, or a `denied` error when it is not inside the
 * workspace. The check runs on the **resolved** path, because `entities/x.md`
 * and `../../etc/passwd` are indistinguishable until the filesystem has had its
 * say. `entity-store.safeName` already refuses `..` — this is the second lock,
 * and it is the one that survives a future caller that forgets to use it.
 */
function within(record, target) {
  const root = fs.realpathSync(record.path)
  const parent = path.dirname(target)
  let resolvedParent
  try {
    resolvedParent = fs.realpathSync(parent)
  } catch {
    resolvedParent = path.resolve(parent)
  }
  const full = path.join(resolvedParent, path.basename(target))
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new PlatformError('denied', `${tilde(target)} is outside this workspace.`)
  }
  return full
}

function stamp(file) {
  try {
    const stat = fs.statSync(file)
    return { mtimeMs: stat.mtimeMs, bytes: stat.size }
  } catch {
    return { mtimeMs: 0, bytes: 0 }
  }
}

/** `entity-store.safeName` refuses anything that is not a filename; say so politely. */
function entityName(name) {
  try {
    return entities.safeName(name)
  } catch (error) {
    throw new PlatformError('invalid', String(error?.message || error))
  }
}

/** The entity's file, guaranteed inside this workspace. */
function entityFile(record, name) {
  const safe = entityName(name)
  const file = entities.locate({ workspace: record.id, name: safe })
  within(record, file)
  return file
}

/**
 * `entity-store.write` writes `<entity.name>.md`, taken from frontmatter — so a
 * file whose frontmatter disagrees with its name would silently create a second
 * file. The GUI only saves records it just read, where that cannot happen; the
 * CLI is reachable from a name alone, so it must refuse instead.
 */
function assertNameMatchesFile(entity) {
  if (entity.fileName !== entity.name) {
    throw new PlatformError(
      'invalid',
      `${entity.fileName}.md declares name "${entity.name}". Fix the file before writing through it, or the write would create a second entity.`,
    )
  }
}

function text(value, field) {
  if (typeof value !== 'string') throw new PlatformError('invalid', `${field} must be a string.`)
  return value
}

/** The one shape `entity get` and `entity create` return. */
function describeEntity(record, name) {
  const file = entityFile(record, name)
  const entity = entities.read(record.id, name)
  if (!entity) throw new PlatformError('not_found', `No entity called "${name}" in this workspace.`)
  return {
    name: entity.name,
    harness: entity.harness,
    model: entity.model,
    /* whether this entity's own notes are quoted to its turns; `entity get` is
       how a run finds out, so it is part of the description */
    memory: entity.memory,
    dir: entity.dir,
    /* the starter skills, in `/` menu order. `entity get` is how a run finds out
       what its own page shows, so the list is a first-class field here and not
       something to dig out of `frontmatter`. */
    startsFrom: entity.startsFrom,
    description: String(entity.frontmatter?.description || entity.summary || '').trim(),
    mark: entity.mark,
    instructions: entity.instructions,
    rules: entity.rules,
    summary: entity.summary,
    title: entity.title,
    frontmatter: entity.frontmatter,
    problems: entity.problems,
    ok: entity.ok,
    path: tilde(file),
    stamp: stamp(file),
  }
}

/* ── verbs ────────────────────────────────────────────────────────── */

const verbs = {
  /* workspace */

  'workspace.get': (record) => ({
    id: record.id,
    label: record.label,
    context: record.context || '',
    mcpStrict: record.mcpStrict,
    path: tilde(record.path),
  }),

  'workspace.setContext': (record, context) => {
    /* trailing newlines are an artifact of `--context-stdin`, not content */
    const body = text(context, 'context').replace(/\s+$/, '')
    workspaces.setContext({ id: record.id, context: body })
    audit.append(record, { verb: 'workspace.setContext', bytes: Buffer.byteLength(body) })
    return { id: record.id, bytes: Buffer.byteLength(body) }
  },

  /* entities */

  'entity.list': (record) =>
    entities.list(record.id).map((entity) => ({
      name: entity.name,
      harness: entity.harness,
      model: entity.model,
      summary: entity.summary,
      ok: entity.ok,
      problems: entity.problems,
    })),

  'entity.get': (record, name) => describeEntity(record, name),

  /**
   * Create a sibling entity from an agent turn.
   *
   * The agent-facing CLI used to stop at read/update, so an agent asked to
   * create an entity had to reverse-engineer `entity-store` and write the
   * markdown itself. This is the same scaffold the window uses, with the
   * workspace checks a name from an untrusted caller needs.
   */
  'entity.create': (record, name, spec) => {
    const input = spec === undefined ? {} : spec
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new PlatformError('invalid', 'The entity definition must be an object.')
    }
    const safe = entityName(name)
    const file = entities.locate({ workspace: record.id, name: safe })
    within(record, file)
    if (fs.existsSync(file)) {
      throw new PlatformError('conflict', `${safe}.md already exists in this workspace.`)
    }

    const current = process.env.ENTITY_ENTITY
      ? entities.read(record.id, process.env.ENTITY_ENTITY)
      : null
    const harness = String(input.harness || current?.harness || 'pi').trim()
    if (!entities.HARNESSES.includes(harness)) {
      throw new PlatformError('invalid', `harness must be one of ${entities.HARNESSES.join(', ')}.`)
    }

    const dir = String(input.dir || '~').trim() || '~'
    try {
      entities.resolveDir({ dir })
    } catch (error) {
      throw new PlatformError('invalid', String(error?.message || error))
    }

    /* No skill or MCP list: those belong to the workspace and every entity gets
       all of them, so there is nothing here to validate or to store. */
    const fields = {
      harness,
      model: text(input.model ?? '', 'model'),
      description: text(input.description ?? '', 'description'),
      shape: text(input.shape ?? '', 'shape'),
      color: text(input.color ?? '', 'color'),
      mood: text(input.mood ?? '', 'mood'),
      dir,
      body: text(input.body ?? '', 'body'),
    }

    /* A run that names no look still gets one, and the *request* has to carry it:
       the parked doc is what the card previews, and `scaffold` would otherwise
       derive a different-ordered look at apply time than the card showed. Fill it
       here, once, so the diff and the file agree. */
    if (!fields.shape && !fields.color && !fields.mood) {
      Object.assign(fields, entities.derivedMark(safe))
    }

    /* A run may not add an agent to the roster unasked — a new entity is a new
       standing prompt, and the person should read it before it exists. Every
       check above already ran, so "that name is taken" fails the run rather
       than parking a request no card could apply. */
    if (String(process.env.ENTITY_ENTITY || '').trim()) {
      const request = pendingWrites.write(record, {
        at: new Date().toISOString(),
        workspace: record.id,
        kind: 'create',
        name: safe,
        ...fields,
        sha256: crypto.createHash('sha256').update(JSON.stringify(fields)).digest('hex'),
        requestedBy: String(process.env.ENTITY_ENTITY || ''),
      })
      throw new PlatformError(
        'needs_consent',
        `${safe}.md is waiting for the person to create it. Nothing was written. ` +
          'Ask them to apply it in the window.',
        { request },
      )
    }

    const created = entities.scaffold({
      workspace: record.id,
      name: safe,
      ...fields,
    })
    const bytes = Buffer.byteLength(created.instructions)
    audit.append(record, { verb: 'entity.create', target: created.name, harness, bytes })
    return describeEntity(record, created.name)
  },

  /**
   * Copy an entity into a workspace.
   *
   * The window already does this with `entity.clone`; the CLI is the half a
   * pinned run reaches. A write into the run's own workspace is an ordinary
   * duplicate. A write into another workspace is the C07 boundary, so a pinned
   * run records the exact source hash and asks the person to allow it in the
   * window. Nothing touches the target until that approval arrives.
   */
  'entity.clone': (record, spec) => {
    const input = spec === undefined ? {} : spec
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new PlatformError('invalid', 'The clone definition must be an object.')
    }
    const name = entityName(input.name)
    const from = String(input.from || record.id).trim()
    const to = String(input.to || record.id).trim()
    const nextName = input.nextName ? entityName(input.nextName) : ''
    if (!from || !to) {
      throw new PlatformError('invalid', 'Both the source and target workspace are required.')
    }

    let sourceRecord
    let targetRecord
    try {
      sourceRecord = workspaces.open(from)
    } catch {
      throw new PlatformError('not_found', `No workspace called "${from}".`)
    }
    try {
      targetRecord = workspaces.open(to)
    } catch {
      throw new PlatformError('not_found', `No workspace called "${to}".`)
    }

    const source = entities.read(from, name)
    if (!source) {
      throw new PlatformError('not_found', `No entity called "${name}" in ${from}.`)
    }

    const targetName = nextName || name
    const targetFile = entities.locate({ workspace: to, name: targetName })
    within(targetRecord, targetFile)
    if (fs.existsSync(targetFile)) {
      throw new PlatformError(
        'conflict',
        `${targetName}.md already exists in ${to}. Rename the entity or pick another name.`,
      )
    }

    const bytes = fs.statSync(entities.locate({ workspace: from, name })).size
    const copy = () =>
      entities.cloneTo({
        from,
        to,
        name,
        nextName,
        shape: text(input.shape ?? '', 'shape'),
        color: text(input.color ?? '', 'color'),
        mood: text(input.mood ?? '', 'mood'),
      })

    const pinned = String(process.env.ENTITY_WORKSPACE || '').trim()
    if (to !== record.id && pinned) {
      const sourceFile = entities.locate({ workspace: from, name })
      within(sourceRecord, sourceFile)
      const sha256 = crypto.createHash('sha256').update(fs.readFileSync(sourceFile)).digest('hex')
      const request = pendingClones.write(record, {
        at: new Date().toISOString(),
        from,
        to,
        name,
        nextName,
        sha256,
        bytes,
        summary: String(source.summary || source.title || '').replace(/\s+/g, ' ').slice(0, 240),
        mark: source.mark || null,
        requestedBy: String(process.env.ENTITY_ENTITY || ''),
      })
      const flags = [`--from ${from}`, `--to ${to}`]
      if (nextName) flags.push(`--name ${nextName}`)
      throw new PlatformError(
        'needs_consent',
        `Copying ${name} into ${to} needs the person's approval. ` +
          'Ask them to allow it in the window, then run the same command again.',
        { request, command: `entity clone ${name} ${flags.join(' ')}` },
      )
    }

    const created = copy()
    audit.append(record, {
      verb: 'entity.clone',
      target: created.name,
      from,
      to,
      bytes: Buffer.byteLength(created.instructions),
    })
    if (to !== record.id) {
      audit.append(targetRecord, {
        verb: 'entity.clone',
        target: created.name,
        from,
        bytes: Buffer.byteLength(created.instructions),
      })
    }
    return describeEntity(to === record.id ? record : targetRecord, created.name)
  },

  /**
   * Rewrite the body — the part the harness receives as instructions. The
   * frontmatter is carried through untouched, including keys this app never
   * edits (`entity-store.serialize` already guarantees that).
   *
   * `expect` is optimistic concurrency, not paranoia: an agent editing its own
   * instructions while a person has the file open in `$EDITOR` is the normal
   * case here, and last-write-wins would silently discard the person's work.
   */
  'entity.setInstructions': (record, name, body, expect) => {
    const file = entityFile(record, name)
    const entity = entities.read(record.id, name)
    if (!entity) throw new PlatformError('not_found', `No entity called "${name}" in this workspace.`)
    assertNameMatchesFile(entity)
    text(body, 'body')

    const before = stamp(file)
    if (expect && typeof expect === 'object') {
      const mtimeDrift = expect.mtimeMs != null && Number(expect.mtimeMs) !== before.mtimeMs
      const sizeDrift = expect.bytes != null && Number(expect.bytes) !== before.bytes
      if (mtimeDrift || sizeDrift) {
        throw new PlatformError(
          'conflict',
          `${name}.md changed since you read it. Read it again; do not overwrite.`,
        )
      }
    }

    const previousBytes = Buffer.byteLength(entity.instructions)

    /* A run may not rewrite an entity's standing prompt behind the person's
       back: the transcript says what it wants, the card shows the diff, and
       only Apply comes back here — from the window, which is nobody's run. */
    if (String(process.env.ENTITY_ENTITY || '').trim()) {
      const request = pendingWrites.write(record, {
        at: new Date().toISOString(),
        workspace: record.id,
        kind: 'write',
        name: entity.name,
        body,
        previousBody: entity.instructions,
        previousBytes,
        bytes: Buffer.byteLength(body),
        sha256: crypto.createHash('sha256').update(body).digest('hex'),
        stamp: before,
        requestedBy: String(process.env.ENTITY_ENTITY || ''),
      })
      throw new PlatformError(
        'needs_consent',
        `${entity.name}.md instructions are waiting for the person to apply them. ` +
          'Nothing was written. Ask them to apply it in the window.',
        { request },
      )
    }

    entities.write({ ...entity, instructions: body })
    const after = stamp(file)
    audit.append(record, {
      verb: 'entity.setInstructions',
      target: entity.name,
      previousBytes,
      bytes: Buffer.byteLength(body),
    })
    return { name: entity.name, bytes: Buffer.byteLength(body), previousBytes, stamp: after }
  },

  /** Config only: harness, model, dir, starts-from. The body has its own verb. */
  'entity.setFields': (record, name, patch) => {
    const file = entityFile(record, name)
    const entity = entities.read(record.id, name)
    if (!entity) throw new PlatformError('not_found', `No entity called "${name}" in this workspace.`)
    assertNameMatchesFile(entity)
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new PlatformError('invalid', 'patch must be an object.')
    }

    /* `prefer` is the old name of the starter list. A script or a prompt that
       still says it means `startsFrom`, so it is normalized once here and the
       rest of the verb only ever sees one spelling. */
    const fields = { ...patch }
    if (fields.prefer !== undefined && fields.startsFrom === undefined) {
      fields.startsFrom = fields.prefer
      delete fields.prefer
    }

    const changed = []
    const next = { ...entity }

    for (const key of Object.keys(fields)) {
      /* `skills`/`mcp` get their own sentence: they are not a typo, they are a
         rule -- those belong to the workspace and every entity gets all of
         them. Refused rather than ignored, so a script cannot believe it
         narrowed something. */
      if (key === 'skills' || key === 'mcp') {
        throw new PlatformError(
          'invalid',
          `"${key}" is not per entity. Attach it to the workspace instead — every entity in this workspace gets all of them.`,
        )
      }
      if (!FIELDS.has(key)) {
        throw new PlatformError('invalid', `"${key}" is not a field you can set here (${[...FIELDS].join(', ')}).`)
      }
    }
    if (fields.harness !== undefined) {
      const harness = text(fields.harness, 'harness').trim()
      if (!entities.HARNESSES.includes(harness)) {
        throw new PlatformError('invalid', `harness must be one of ${entities.HARNESSES.join(', ')}.`)
      }
      next.harness = harness
      changed.push('harness')
    }
    if (fields.model !== undefined) {
      next.model = text(fields.model, 'model').trim()
      changed.push('model')
    }
    if (fields.dir !== undefined) {
      next.dir = text(fields.dir, 'dir').trim()
      changed.push('dir')
    }
    if (fields.startsFrom !== undefined) {
      next.startsFrom = startsFromList(record, fields.startsFrom)
      changed.push('starts-from')
    }
    entities.write(next)
    audit.append(record, { verb: 'entity.setFields', target: entity.name, fields: changed })
    const saved = entities.read(record.id, entity.name)
    return {
      name: entity.name,
      changed,
      problems: saved?.problems || [],
      stamp: stamp(file),
    }
  },

  /* memory: the entity's own notes, one fact per line */

  'memory.list': (record, name) => {
    const index = memory.read(record, entityName(name))
    return { ...index, path: tilde(index.path) }
  },

  /**
   * One dated fact. Memory is the entity's own notes, so this is deliberately
   * *not* a consent path: only instructions get a card (`entity.setInstructions`
   * and `pending-write`). Forgetting is the exception, handled below.
   */
  'memory.add': (record, name, fact, source) => {
    const safe = entityName(name)
    const from = String(source ?? '').trim().toLowerCase()
    if (from && !['you', 'agent', 'learning'].includes(from)) {
      throw new PlatformError('invalid', 'source must be you, agent or learning.')
    }
    const index = memory.add(record, safe, { fact: text(fact, 'fact'), source: from })
    audit.append(record, { verb: 'memory.add', target: safe, source: from || 'agent' })
    return { ...index, path: tilde(index.path) }
  },

  /**
   * The only sanctioned removal. The archive copy is written before the index is
   * edited (`memory-store.forget`), so a fact cannot disappear without a record
   * of the line it was.
   */
  'memory.forget': (record, name, fact) => {
    const safe = entityName(name)
    const result = memory.forget(record, safe, { fact: text(fact, 'fact') })
    if (!result.dropped) {
      throw new PlatformError(
        'not_found',
        `No fact in ${safe}'s memory matches that line. Forget is the only sanctioned removal — list first, then pass the exact text of one fact.`,
      )
    }
    audit.append(record, { verb: 'memory.forget', target: safe, archive: result.archive })
    return { dropped: 1, archive: result.archive }
  },

  /* workspace MCP pool */

  'mcp.list': (record) => {
    const pool = workspaces.mcp(record.id)
    const servers = {}
    for (const [name, entry] of Object.entries(pool.servers)) servers[name] = describeServer(entry)
    return { strict: pool.strict, names: pool.names, servers }
  },

  'mcp.add': (record, name, spec) => {
    const server = normaliseServer(name, spec)
    const pool = workspaces.mcp(record.id)
    if (pool.servers[server.name]) {
      throw new PlatformError('conflict', `"${server.name}" is already in this workspace's MCP pool.`)
    }
    workspaces.writeMcp({ id: record.id, servers: { ...pool.servers, [server.name]: server.entry } })
    audit.append(record, { verb: 'mcp.add', target: server.name })
    return { name: server.name, created: true }
  },

  'mcp.remove': (record, name) => {
    const wanted = String(name || '').trim()
    const pool = workspaces.mcp(record.id)
    if (!pool.servers[wanted]) {
      throw new PlatformError('not_found', `"${wanted}" is not in this workspace's MCP pool.`)
    }
    const servers = { ...pool.servers }
    delete servers[wanted]
    workspaces.writeMcp({ id: record.id, servers })
    /* The pool is the workspace: removing the entry removes it from every
       entity at once, which is why there is no per-entity unmount to report. */
    audit.append(record, { verb: 'mcp.remove', target: wanted })
    return { name: wanted }
  },

  /* skills: attached to the workspace, resolved from this machine's libraries */

  'skill.list': (record) => ({
    attached: workspaces.skills(record.id).map((skill) => skill.name),
    sources: localSkillNames(),
  }),

  /**
   * Create a brand-new workspace skill from an agent turn.
   *
   * `attach` links a skill that already exists in a harness library; `create`
   * is the missing direction — a person asks an entity for a recipe and the
   * entity writes it into `<ws>/skills/<name>/SKILL.md`. The name is grammar-
   * checked, the directory is proved inside the workspace and an existing name
   * is a conflict, never an overwrite.
   */
  'skill.create': (record, name, body, description) => {
    const names = normaliseList(name, 'name')
    if (names.length !== 1) {
      throw new PlatformError('invalid', 'A skill needs exactly one name.')
    }
    const skill = names[0]
    const instructions = String(body ?? '')
    if (!instructions.trim()) {
      throw new PlatformError('invalid', 'A skill needs instructions in its body.')
    }

    const skillsRoot = path.join(record.path, 'skills')
    /* Create the container first, then prove it resolves inside the workspace.
       A workspace under a symlinked root (macOS /var → /private/var) otherwise
       makes `within` compare a resolved root with an unresolved new child. */
    fs.mkdirSync(skillsRoot, { recursive: true })
    within(record, path.join(skillsRoot, '.inside'))
    const dir = path.join(skillsRoot, skill)
    const file = path.join(dir, 'SKILL.md')
    if (fs.existsSync(dir)) {
      throw new PlatformError('conflict', `"${skill}" already exists in this workspace.`)
    }
    fs.mkdirSync(dir, { recursive: true })
    within(record, file)

    const oneLine = String(description || '')
      .replace(/\s+/g, ' ')
      .replace(/"/g, "'")
      .trim()
      .slice(0, 240)
    const doc = [
      '---',
      `name: ${skill}`,
      ...(oneLine ? [`description: ${oneLine}`] : []),
      '---',
      '',
      String(instructions).replace(/^\n+/, '').replace(/\s+$/, ''),
      '',
    ].join('\n')

    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, doc, { encoding: 'utf8', mode: 0o644 })
    fs.renameSync(tmp, file)

    const bytes = Buffer.byteLength(doc)
    audit.append(record, { verb: 'skill.create', target: skill, bytes })
    return { name: skill, description: oneLine, path: tilde(file), bytes }
  },

  'skill.attach': (record, name, harness) => {
    const attached = workspaces.attachSkill({ id: record.id, name: String(name || ''), harness: String(harness || '') })
    audit.append(record, { verb: 'skill.attach', target: attached.name, harness: attached.harness })
    return attached
  },

  'skill.detach': (record, name) => {
    const result = workspaces.detachSkill({ id: record.id, name: String(name || '') })
    if (!result.removed) {
      throw new PlatformError('not_found', `"${name}" is not attached to this workspace.`)
    }
    audit.append(record, { verb: 'skill.detach', target: String(name || '') })
    return result
  },
}

/* ── input shaping ────────────────────────────────────────────────── */

function normaliseList(value, field) {
  if (value == null) return []
  const list = Array.isArray(value) ? value : String(value).split(',')
  const out = []
  for (const entry of list) {
    const name = String(entry ?? '').trim()
    if (!name) continue
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name) || name.includes('..')) {
      throw new PlatformError('invalid', `${field}: "${name}" is not a name.`)
    }
    if (!out.includes(name)) out.push(name)
  }
  return out
}

/**
 * An MCP server entry this app can actually run. `env` is a list of variable
 * **names** — the workspace file never holds a value, and neither does this
 * response, so an agent cannot read a secret back out of the pool by listing it.
 */
function normaliseServer(name, spec) {
  const serverName = String(name || '').trim()
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(serverName) || serverName.includes('..')) {
    throw new PlatformError('invalid', 'An MCP server name is letters, digits, dots, dashes and underscores.')
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new PlatformError('invalid', 'The server definition must be an object.')
  }

  const entry = {}
  if (spec.command !== undefined) {
    const command = String(spec.command || '').trim()
    if (!command) throw new PlatformError('invalid', 'command cannot be empty.')
    if (/[\n\r]/.test(command)) throw new PlatformError('invalid', 'command must be one line.')
    entry.command = command
  }
  if (spec.url !== undefined) {
    const url = String(spec.url || '').trim()
    if (!/^https?:\/\//.test(url)) throw new PlatformError('invalid', 'url must start with http:// or https://.')
    entry.url = url
  }
  if (!entry.command && !entry.url) {
    throw new PlatformError('invalid', 'A server needs a command or a url.')
  }
  const args = normaliseArgs(spec.args)
  if (args.length) entry.args = args
  const env = normaliseList(spec.env, 'env')
  if (env.length) entry.env = env
  return { name: serverName, entry }
}

function normaliseArgs(value) {
  if (value == null) return []
  const list = Array.isArray(value) ? value : String(value).split(',')
  return list.map((arg) => String(arg ?? '')).filter((arg) => arg.length > 0)
}

function describeServer(entry) {
  const env = entry.env
  return {
    command: entry.command || '',
    url: entry.url || '',
    args: Array.isArray(entry.args) ? entry.args : [],
    /* keys only, never values: the pool may hold a token, but nothing that
       reads it back — an agent, a log line, or a transcript — gets to see it */
    envKeys: Array.isArray(env) ? env : env && typeof env === 'object' ? Object.keys(env) : [],
    headerKeys:
      entry.headers && typeof entry.headers === 'object' ? Object.keys(entry.headers) : [],
  }
}

function localSkillNames() {
  try {
    return [...new Set(localData.scanSkillLibrary().map((skill) => skill.name))].sort()
  } catch {
    return []
  }
}

/* ── dispatch ─────────────────────────────────────────────────────── */

/**
 * `verbs` is the contract; this is the only entry point. Everything it returns
 * is an envelope, so a caller never has to distinguish "threw" from "refused".
 */
function call(fn, args = {}) {
  const handler = verbs[String(fn || '')]
  if (!handler) return { ok: false, code: 'unknown_verb', error: `Unknown verb "${fn}".` }

  const workspaceId = args?.workspace
  if (!workspaceId) {
    return { ok: false, code: 'invalid', error: 'A workspace id is required.' }
  }

  let record
  try {
    record = workspaces.open(String(workspaceId))
  } catch (error) {
    return { ok: false, code: 'not_found', error: String(error?.message || error) }
  }

  try {
    const { workspace: _ignored, ...rest } = args
    /* verbs are positional in the contract, so the CLI and any future transport
       must pass the same argument names; this keeps `call` honest about it */
    const positional = POSITIONAL[fn] || []
    const values = positional.map((key) => (key in rest ? rest[key] : undefined))
    return { ok: true, data: handler(record, ...values) }
  } catch (error) {
    const code = error instanceof PlatformError ? error.code : 'error'
    return {
      ok: false,
      code,
      error: String(error?.message || error),
      ...(error?.data ? { data: error.data } : {}),
    }
  }
}

/** Named arguments in the order each verb expects them after `record`. */
const POSITIONAL = {
  'entity.clone': ['spec'],
  'entity.create': ['name', 'spec'],
  'entity.get': ['name'],
  'entity.setInstructions': ['name', 'body', 'expect'],
  'entity.setFields': ['name', 'patch'],
  'mcp.add': ['name', 'spec'],
  'mcp.remove': ['name'],
  'memory.add': ['name', 'fact', 'source'],
  'memory.forget': ['name', 'fact'],
  'memory.list': ['name'],
  'skill.create': ['name', 'body', 'description'],
  'skill.attach': ['name', 'harness'],
  'skill.detach': ['name'],
  'workspace.setContext': ['context'],
}

function verbsList() {
  return Object.keys(verbs).sort()
}

module.exports = {
  PlatformError,
  call,
  verbsList,
  within,
  POSITIONAL,
}
