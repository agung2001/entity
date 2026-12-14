/**
 * The control plane is the only place an agent's request meets the filesystem,
 * so these are the four things that must stay true:
 *
 *   1. A body write changes the instructions and nothing else — the frontmatter,
 *      including keys this app never edits, survives.
 *   2. A name cannot escape the workspace.
 *   3. A write that raced a person in `$EDITOR` is refused, not applied.
 *   4. A secret never comes back out. `env` is a list of names.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

/* `workspace-store` resolves ROOT at require time, so this has to come first. */
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-platform-'))
process.env.ENTITY_HOME = PROFILE
/* These call the control plane as a person, and a shell inside a run carries
   ENTITY_ENTITY/ENTITY_WORKSPACE — which parks a body write instead of applying it.
   The precondition is declared here, not inherited from whoever ran the suite. */
delete process.env.ENTITY_ENTITY
delete process.env.ENTITY_WORKSPACE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const core = require('../../electron/platform-core.cjs')
const brief = require('../../electron/platform-brief.cjs')

function freshWorkspace(label) {
  const record = workspaces.create({ label })
  return record.id
}

test('instructions write keeps the frontmatter and unknown keys', () => {
  const workspace = freshWorkspace('write')
  entities.scaffold({ workspace, name: 'py-agent', harness: 'claude' })

  const file = entities.locate({ workspace, name: 'py-agent' })
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace('harness: claude', 'harness: claude\nnote: keep me'),
    'utf8',
  )

  const before = core.call('entity.get', { workspace, name: 'py-agent' })
  assert.equal(before.ok, true)
  assert.equal(before.data.harness, 'claude')

  const written = core.call('entity.setInstructions', {
    workspace,
    name: 'py-agent',
    body: '# py-agent\n\nYou are py-agent.\n\n## Rules\n- Run the tests.\n',
  })
  assert.equal(written.ok, true, written.error)
  assert.equal(written.data.previousBytes > 0, true)

  const after = core.call('entity.get', { workspace, name: 'py-agent' })
  assert.match(after.data.instructions, /You are py-agent/)
  assert.equal(after.data.harness, 'claude', 'frontmatter must survive a body write')
  assert.deepEqual(after.data.rules, ['Run the tests.'])

  /* the key this app never edits is still there, verbatim */
  assert.match(fs.readFileSync(file, 'utf8'), /note: keep me/)

  /* and the write is accountable */
  const audited = fs.readFileSync(path.join(PROFILE, 'workspaces', workspace, 'audit.jsonl'), 'utf8')
  assert.match(audited, /entity\.setInstructions/)
})

test('a name cannot escape the workspace', () => {
  const workspace = freshWorkspace('escape')
  entities.scaffold({ workspace, name: 'safe' })

  for (const name of ['../evil', 'a/b', '..', '']) {
    const result = core.call('entity.get', { workspace, name })
    assert.equal(result.ok, false, `${name} should be refused`)
    assert.equal(result.code, 'invalid')
  }

  const record = workspaces.open(workspace)
  assert.throws(
    () => core.within(record, path.join(os.tmpdir(), 'elsewhere.md')),
    /outside this workspace/,
  )
})

test('a write that raced an external edit is refused', () => {
  const workspace = freshWorkspace('conflict')
  entities.scaffold({ workspace, name: 'runner' })
  const file = entities.locate({ workspace, name: 'runner' })

  const read = core.call('entity.get', { workspace, name: 'runner' })
  assert.equal(read.ok, true)

  /* a person saves the file between the agent's read and its write */
  fs.appendFileSync(file, '\n## Added by a human\n- do not lose this\n', 'utf8')

  const result = core.call('entity.setInstructions', {
    workspace,
    name: 'runner',
    body: '# runner\n\nclobbered\n',
    expect: read.data.stamp,
  })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'conflict')
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /clobbered/)
})

test('an mcp entry never carries a secret value out', () => {
  const workspace = freshWorkspace('mcp')

  const added = core.call('mcp.add', {
    workspace,
    name: 'github',
    spec: { command: 'npx', args: ['-y', 'server-github'], env: ['GITHUB_TOKEN'] },
  })
  assert.equal(added.ok, true, added.error)

  const listed = core.call('mcp.list', { workspace })
  assert.deepEqual(listed.data.names, ['github'])
  assert.deepEqual(listed.data.servers.github.envKeys, ['GITHUB_TOKEN'])
  assert.equal(JSON.stringify(listed.data).includes('ghp_'), false)

  /* a value pasted where a name belongs is rejected, not stored and hidden */
  const smuggled = core.call('mcp.add', {
    workspace,
    name: 'leaky',
    spec: { command: 'npx', env: { GITHUB_TOKEN: 'ghp_notarealtoken' } },
  })
  assert.equal(smuggled.ok, false)

  const duplicate = core.call('mcp.add', { workspace, name: 'github', spec: { command: 'npx' } })
  assert.equal(duplicate.code, 'conflict')
})

test('workspace context is prepended to the entity body', () => {
  const text = brief.compose({
    record: { context: 'House rule: never push to main.' },
    entity: { instructions: 'You are py-agent.' },
    extra: 'Artifacts live in ~/x.',
  })
  assert.ok(text.indexOf('House rule') < text.indexOf('You are py-agent'))
  assert.ok(text.indexOf('You are py-agent') < text.indexOf('Artifacts live'))
  /* the CLI brief is always there, or the agent never learns the CLI exists */
  assert.match(text, /ENTITY_CLI_PATH/)
})

test('a bounded turn is told how long it has, before the workspace rules', () => {
  /* Two threads here ran 90 minutes each, wrote "let me plan" fifteen times and
     edited nothing. A deadline the harness cannot see is only a way to lose the
     work, so the turn is handed the number and the order that fits inside it. */
  const text = brief.compose({
    record: { context: 'House rule: never push to main.' },
    entity: { instructions: 'You are py-agent.' },
    budget: brief.turnBudget(90),
  })
  assert.match(text, /90 minutes/)
  assert.match(text, /turn is on a clock/)
  /* the platform constraint precedes a workspace rule, which may narrow it but
     must not hide it */
  assert.ok(text.indexOf('turn is on a clock') < text.indexOf('House rule'))
  assert.ok(text.indexOf('turn is on a clock') < text.indexOf('You are py-agent'))
})

test('a run is not given a turn budget, because it has no turn deadline', () => {
  /* `runHarness` (chat) stops at a wall clock; a queued run does not. A budget
     on a run would be a lie that changes how the work is done. */
  const text = brief.compose({
    record: { context: 'House rule.' },
    entity: { instructions: 'You are py-agent.' },
  })
  assert.doesNotMatch(text, /turn is on a clock/)
  assert.equal(brief.turnBudget(''), '', 'no budget text without a number')
  assert.equal(brief.turnBudget(0), '')
})

test('an entity cannot be given an exclusive skill or MCP list', () => {
  const workspace = freshWorkspace('fields')
  entities.scaffold({ workspace, name: 'a' })
  core.call('mcp.add', { workspace, name: 'github', spec: { url: 'https://example.com/mcp' } })

  /* The pool belongs to the workspace. Setting a list on one entity would be
     deciding what its siblings may use, so the verb refuses rather than
     pretending it stored something. */
  for (const patch of [{ mcp: 'github' }, { skills: 'writing' }]) {
    const refused = core.call('entity.setFields', { workspace, name: 'a', patch })
    assert.equal(refused.ok, false, JSON.stringify(patch))
    assert.equal(refused.code, 'invalid')
    assert.match(refused.error, /not per entity/)
  }

  /* A config field it does own still works, and never writes a stale list. */
  const ok = core.call('entity.setFields', { workspace, name: 'a', patch: { model: 'opus' } })
  assert.equal(ok.ok, true, ok.error)
  assert.deepEqual(ok.data.changed, ['model'])
  const file = fs.readFileSync(path.join(PROFILE, 'workspaces', workspace, 'entities', 'a.md'), 'utf8')
  assert.doesNotMatch(file, /^(skills|mcp):/m)
})

/* An agent that wants a workspace skill to open with it could not say so: the
   MCP surface had no update verb and `set-fields` had no starter list. The line is
   also the one place a typo is silent — it is written, then filtered out of the
   `/` menu — so the verb checks the workspace and refuses by name. */
test('the starts-from line names real workspace skills, in order, and clears cleanly', () => {
  const workspace = freshWorkspace('starts-from')
  entities.scaffold({ workspace, name: 'designer', harness: 'pi' })
  const skills = path.join(PROFILE, 'workspaces', workspace, 'skills')
  for (const name of ['design-maka', 'design-entity']) {
    fs.mkdirSync(path.join(skills, name), { recursive: true })
    fs.writeFileSync(path.join(skills, name, 'SKILL.md'), `---\nname: ${name}\n---\n\n# ${name}\n`)
  }
  const file = () => fs.readFileSync(path.join(PROFILE, 'workspaces', workspace, 'entities', 'designer.md'), 'utf8')

  const refused = core.call('entity.setFields', { workspace, name: 'designer', patch: { startsFrom: ['design-makka'] } })
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'invalid')
  assert.match(refused.error, /design-makka/)
  assert.match(refused.error, /design-maka/, 'the refusal names what the workspace has')
  assert.doesNotMatch(file(), /^starts-from:/m, 'nothing was written')

  const ok = core.call('entity.setFields', {
    workspace,
    name: 'designer',
    patch: { startsFrom: ['design-maka', 'Design-Entity', 'design-maka'] },
  })
  assert.equal(ok.ok, true, ok.error)
  assert.deepEqual(ok.data.changed, ['starts-from'])
  /* order kept, casing canonical, the duplicate dropped, one line only */
  assert.match(file(), /^starts-from: design-maka, design-entity$/m)
  assert.equal((file().match(/^starts-from:/gm) || []).length, 1)
  assert.match(file(), /^name: designer$/m)

  const cleared = core.call('entity.setFields', { workspace, name: 'designer', patch: { startsFrom: [] } })
  assert.equal(cleared.ok, true, cleared.error)
  assert.doesNotMatch(file(), /^starts-from:/m, 'an empty list removes the line instead of writing a blank one')
})

/* The list used to be spelled `prefer:`, on the file and in the patch. A file
   written then is read the same way and the next save moves it to `starts-from:`,
   and a caller that still says `prefer` means the same field — so neither an old
   file nor an old prompt has to be rewritten by hand, and no file ends up
   carrying two lists that disagree. */
test('an old prefer line is read as the starter skills and rewritten as starts-from', () => {
  const workspace = freshWorkspace('starter-migration')
  entities.scaffold({ workspace, name: 'designer', harness: 'pi' })
  const skills = path.join(PROFILE, 'workspaces', workspace, 'skills')
  for (const name of ['design-maka', 'design-entity']) {
    fs.mkdirSync(path.join(skills, name), { recursive: true })
    fs.writeFileSync(path.join(skills, name, 'SKILL.md'), `---\nname: ${name}\n---\n\n# ${name}\n`)
  }
  const file = path.join(PROFILE, 'workspaces', workspace, 'entities', 'designer.md')
  const legacy = fs.readFileSync(file, 'utf8').replace(/^dir: .*$/m, 'dir: ~\nprefer: design-maka, design-entity')
  fs.writeFileSync(file, legacy)

  /* the reader sees the old line as the starter list */
  assert.deepEqual(entities.read(workspace, 'designer').startsFrom, ['design-maka', 'design-entity'])

  /* the old patch key still writes the same field, in the same order */
  const ok = core.call('entity.setFields', { workspace, name: 'designer', patch: { prefer: ['design-entity'] } })
  assert.equal(ok.ok, true, ok.error)
  assert.deepEqual(ok.data.changed, ['starts-from'])
  const saved = fs.readFileSync(file, 'utf8')
  assert.match(saved, /^starts-from: design-entity$/m)
  assert.doesNotMatch(saved, /^prefer:/m, 'one list, one spelling — the old line is gone')
  assert.deepEqual(entities.read(workspace, 'designer').startsFrom, ['design-entity'])
})

test('a described entity can be duplicated and deleted', () => {
  const workspace = freshWorkspace('lifecycle')
  const created = entities.scaffold({
    workspace,
    name: 'reviewer',
    harness: 'claude',
    description: 'Reviews pull requests\nand reports real defects first.',
    shape: 'shield',
    color: 'orchid',
    mood: 'focus',
  })

  assert.equal(created.mark.shape, 'shield')
  assert.equal(created.mark.color, 'orchid')
  assert.equal(created.mark.mood, 'focus')
  assert.match(created.summary, /Reviews pull requests/)
  assert.match(created.instructions, /reports real defects first/)

  const copy = entities.duplicate({ workspace, name: 'reviewer' })
  assert.equal(copy.name, 'reviewer-copy')
  assert.deepEqual(copy.mark, created.mark)
  assert.equal(copy.instructions, created.instructions)
  assert.equal(fs.existsSync(entities.locate({ workspace, name: 'reviewer' })), true)

  entities.remove({ workspace, name: 'reviewer' })
  assert.equal(fs.existsSync(entities.locate({ workspace, name: 'reviewer' })), false)
  assert.deepEqual(entities.list(workspace).map((item) => item.name), ['reviewer-copy'])
})

test('an agent proposes a new entity, and the person creates it', () => {
  const workspace = freshWorkspace('create')
  entities.scaffold({ workspace, name: 'lead', harness: 'claude' })
  const previous = process.env.ENTITY_ENTITY
  process.env.ENTITY_ENTITY = 'lead'

  try {
    /* The run gets a parked request, not a file: a new entity is a new standing
       prompt, and the person reads it before it exists. */
    const parked = core.call('entity.create', {
      workspace,
      name: 'researcher',
      spec: {
        description: 'Researches questions on the web\nand returns sources.',
        body: '# researcher\n\nResearches questions on the web.\n\n## Rules\n- Open the page before citing it.\n',
        shape: 'hex',
        color: 'mint',
        mood: 'focus',
      },
    })
    assert.equal(parked.ok, false)
    assert.equal(parked.code, 'needs_consent')
    assert.equal(parked.data.request.kind, 'create')
    assert.equal(parked.data.request.harness, 'claude', 'defaults to the creating entity harness')
    assert.equal(entities.read(workspace, 'researcher'), null, 'the run created the file anyway')

    /* Every refusal that is provable still fails the run instead of parking a
       request no card could apply. */
    const duplicate = core.call('entity.create', { workspace, name: 'lead', spec: {} })
    assert.equal(duplicate.ok, false)
    assert.equal(duplicate.code, 'conflict')

    const badHarness = core.call('entity.create', {
      workspace,
      name: 'bad',
      spec: { harness: 'not-a-harness' },
    })
    assert.equal(badHarness.ok, false)
    assert.equal(badHarness.code, 'invalid')

    /* A person's own shell (no ENTITY_ENTITY) writes the file. `harness` is
       explicit here because the "creating entity's harness" default only exists
       inside a run, which is exactly the identity that was just removed. */
    delete process.env.ENTITY_ENTITY
    const created = core.call('entity.create', {
      workspace,
      name: 'researcher',
      spec: {
        harness: 'claude',
        description: 'Researches questions on the web\nand returns sources.',
        body: '# researcher\n\nResearches questions on the web.\n\n## Rules\n- Open the page before citing it.\n',
        shape: 'hex',
        color: 'mint',
        mood: 'focus',
      },
    })
    assert.equal(created.ok, true, created.error)
    assert.equal(created.data.name, 'researcher')
    assert.equal(created.data.harness, 'claude')
    assert.equal(created.data.description, 'Researches questions on the web and returns sources.')
    assert.deepEqual(created.data.mark, { shape: 'hex', color: 'mint', mood: 'focus' })
    assert.equal(created.data.ok, true)

    const file = entities.locate({ workspace, name: 'researcher' })
    const text = fs.readFileSync(file, 'utf8')
    assert.match(text, /harness: claude/)
    assert.match(text, /shape: hex/)
    assert.match(text, /Open the page before citing it/)

    const audited = fs.readFileSync(
      path.join(PROFILE, 'workspaces', workspace, 'audit.jsonl'),
      'utf8',
    )
    assert.match(audited, /entity\.create/)
    assert.match(audited, /researcher/)

    /* `skills`/`mcp` are not entity create fields any more, so a script that
       still sends them does not silently believe it narrowed anything. */
    const created2 = core.call('entity.create', {
      workspace,
      name: 'plain',
      spec: { skills: ['not-there'], mcp: ['ghost'] },
    })
    assert.equal(created2.ok, true, created2.error)
    const body = fs.readFileSync(
      path.join(PROFILE, 'workspaces', workspace, 'entities', 'plain.md'),
      'utf8',
    )
    assert.doesNotMatch(body, /^(skills|mcp):/m)
  } finally {
    if (previous === undefined) delete process.env.ENTITY_ENTITY
    else process.env.ENTITY_ENTITY = previous
  }
})

test('a new workspace skill is contained, audited and never overwrites', () => {
  const workspace = freshWorkspace('skill-create')

  const created = core.call('skill.create', {
    workspace,
    name: 'writing',
    description: 'Short, plain prose',
    body: '# Writing\n\nName the reader and end with one step.\n',
  })
  assert.equal(created.ok, true, created.error)
  assert.equal(created.data.name, 'writing')

  const file = path.join(PROFILE, 'workspaces', workspace, 'skills', 'writing', 'SKILL.md')
  assert.equal(fs.existsSync(file), true)
  const text = fs.readFileSync(file, 'utf8')
  assert.match(text, /name: writing/)
  assert.match(text, /description: Short, plain prose/)
  assert.match(text, /end with one step/)

  const listed = core.call('skill.list', { workspace })
  assert.ok(listed.data.attached.includes('writing'))
  const audited = fs.readFileSync(
    path.join(PROFILE, 'workspaces', workspace, 'audit.jsonl'),
    'utf8',
  )
  assert.match(audited, /skill\.create/)

  const duplicate = core.call('skill.create', {
    workspace,
    name: 'writing',
    body: 'clobbered\n',
  })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.code, 'conflict')
  assert.match(fs.readFileSync(file, 'utf8'), /end with one step/)

  for (const name of ['../evil', 'a/b', '']) {
    const result = core.call('skill.create', { workspace, name, body: 'x\n' })
    assert.equal(result.ok, false, `${name} should be refused`)
    assert.equal(result.code, 'invalid')
  }
  assert.equal(fs.existsSync(path.join(PROFILE, 'evil')), false)

  const empty = core.call('skill.create', { workspace, name: 'empty', body: '   ' })
  assert.equal(empty.ok, false)
  assert.equal(empty.code, 'invalid')
})
