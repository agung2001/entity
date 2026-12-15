/**
 * Projects: one folder under <ws>/projects holds a brief, context, memory and the
 * fixed current artifact a project run overwrites. Every thread under it reads
 * that folder, and deleting the project unlinks its threads without deleting them.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-projects-'))

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const projects = require('../../electron/project-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createScheduler } = require('../../electron/automation-scheduler.cjs')
const platform = require('../../electron/platform-brief.cjs')

let seq = 0
function fresh() {
  const id = workspaces.create({ label: `projects-${++seq}` }).id
  entities.scaffold({ workspace: id, name: 'chief', harness: 'pi', dir: '~' })
  return id
}

test('a project is a folder with an emoji identity, brief, context and memory', () => {
  const workspace = fresh()
  assert.throws(() => projects.create({ workspace, name: 'morning', emoji: '' }), /emoji/i)
  assert.throws(() => projects.create({ workspace, name: 'Bad Name', emoji: '👑' }), /lowercase/i)

  const created = projects.create({
    workspace,
    name: 'morning-brief',
    emoji: '👑',
    entity: 'chief',
    brief: '# Morning brief\n\nKeep the daily report current.',
    context: 'The audience is the whole team.',
  })
  assert.equal(created.emoji, '👑')
  assert.equal(created.entity, 'chief')
  assert.equal(created.status, 'active')
  assert.equal(created.summary, 'Keep the daily report current.')
  assert.equal(created.context.trim(), 'The audience is the whole team.')
  const folder = path.join(workspaces.workspaceDir(workspace), 'projects', 'morning-brief')
  assert.ok(fs.existsSync(path.join(folder, 'project.md')))
  assert.ok(fs.existsSync(path.join(folder, 'context.md')))

  assert.equal(projects.list(workspace).length, 1)
  const added = projects.addMemory({ workspace, name: 'morning-brief', fact: 'Ship the brief by 07:00.', source: 'you' })
  assert.equal(added.facts.length, 1)
  assert.match(added.facts[0].line, /Ship the brief by 07:00\. · from: you$/)

  const block = projects.block(workspace, 'morning-brief')
  assert.match(block, /## Project 👑 morning-brief/)
  assert.match(block, /Keep the daily report current\./)
  assert.match(block, /## Project context[\s\S]*The audience is the whole team\./)
  assert.match(block, /## Project memory[\s\S]*Ship the brief by 07:00\./)
  const composed = platform.compose({
    record: { context: 'Workspace rules.' },
    entity: { instructions: 'Entity body.' },
    project: block,
  })
  assert.ok(composed.indexOf('Workspace rules.') < composed.indexOf('Project 👑 morning-brief'))
  assert.ok(composed.indexOf('Project 👑 morning-brief') < composed.indexOf('Entity body.'))

  const forgotten = projects.forgetMemory({ workspace, name: 'morning-brief', fact: 'Ship the brief by 07:00.' })
  assert.equal(forgotten.dropped, 1)
  assert.equal(forgotten.facts.length, 0)
  assert.match(fs.readFileSync(path.join(folder, 'archive.md'), 'utf8'), /Ship the brief by 07:00\./)
})

test('pause and archive are states, and a project run writes the fixed current artifact', async () => {
  const workspace = fresh()
  projects.create({ workspace, name: 'morning-brief', emoji: '📰', entity: 'chief', brief: 'Daily.' })
  const record = automations.create({
    workspace,
    automation: {
      name: 'Morning brief',
      entity: 'chief',
      project: 'morning-brief',
      prompt: 'Write the brief.',
      output: 'artifact',
      trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'UTC' },
    },
  }).automations[0]
  assert.equal(record.project, 'morning-brief')

  const current = projects.currentPath(workspace, 'morning-brief')
  assert.ok(current.endsWith(path.join('projects', 'morning-brief', 'current.html')))
  assert.match(projects.artifactRule(workspace, 'morning-brief'), /current\.html/)

  const starts = []
  const runner = {
    activeFor: () => '',
    async start(args) {
      starts.push(args)
      return { runId: `run_${starts.length}` }
    },
  }
  const at = () => new Date('2027-03-04T07:00:20.000Z')
  await createScheduler({ runner, now: at }).tick()
  assert.equal(starts.length, 1)
  assert.equal(starts[0].project, 'morning-brief')
  assert.match(starts[0].note, /replacing the file that is there/)
  assert.ok(starts[0].note.includes(current))

  projects.setStatus({ workspace, name: 'morning-brief', status: 'paused' })
  await createScheduler({ runner, now: () => new Date('2027-03-05T07:00:20.000Z') }).tick()
  assert.equal(starts.length, 1, 'a paused project does not fire its runs')

  projects.setStatus({ workspace, name: 'morning-brief', status: 'active' })
  await createScheduler({ runner, now: () => new Date('2027-03-06T07:00:20.000Z') }).tick()
  assert.equal(starts.length, 2)
})

test('threads under a project carry it, and deleting the project unlinks them', () => {
  const workspace = fresh()
  projects.create({ workspace, name: 'morning-brief', emoji: '📰', entity: 'chief', brief: 'Daily.' })
  const thread = chats.create({ workspace, entity: 'chief', harness: 'pi', project: 'morning-brief' })
  assert.equal(thread.project, 'morning-brief')
  const summary = chats.list({ workspace }).find((row) => row.id === thread.id)
  assert.equal(summary.project, 'morning-brief')
  assert.throws(
    () => chats.create({ workspace, entity: 'chief', harness: 'pi', project: 'missing' }),
    /No project called/,
  )

  projects.remove({ workspace, name: 'morning-brief' })
  assert.equal(projects.list(workspace).length, 0)
  const file = path.join(workspaces.workspaceDir(workspace), 'chats', `${thread.id}.json`)
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal('project' in stored, false)
  assert.ok(stored.messages || Array.isArray(stored.messages))
})

test('the emoji library is the full set and crown is searchable', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'composables', 'entityMark.js'), 'utf8')
  assert.match(src, /EMOJI_SOURCE/)
  assert.match(src, /Crown/)
  assert.ok(src.length > 100000, 'the library is the full emoji set, not a shortlist')
  assert.match(src, /Jack-O-Lantern/)
})
