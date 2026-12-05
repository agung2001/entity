#!/usr/bin/env node
/**
 * A real team turn, end to end, against a scratch profile.
 *
 *   ENTITY_HOME=/tmp/entity-team-poc node scripts/team-poc.mjs
 *
 * Creates a workspace and three invented entities, opens a team thread, approves
 * a plan and lets the leader run it. Prints the board, the mailboxes and the
 * verdict as they land, so a broken runtime is visible in seconds.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ROOT = path.resolve(import.meta.dirname, '..')
const store = (name) => require(path.join(ROOT, 'electron', name))

const HOME = process.env.ENTITY_HOME
if (!HOME) throw new Error('Run me with ENTITY_HOME=/tmp/… so the real profile is never touched.')
const WORK = path.join(HOME, 'work')
fs.mkdirSync(WORK, { recursive: true })

const workspaces = store('workspace-store.cjs')
const entities = store('entity-store.cjs')
const chats = store('chat-store.cjs')
const teams = store('team-store.cjs')

/* One invented account owns the workspace, so the run can also be opened in the
   window (the UI needs a session, and a workspace with no owner needs none). */
const auth = store('auth-store.cjs')
const owner = { name: 'ada', email: 'ada@example.test', password: 'poem-team-proof' }
try {
  await auth.register(owner)
} catch {
  /* already registered by an earlier run */
}

const label = 'Team Proof'
let workspace
try {
  workspace = workspaces.create({ label, owner: { name: owner.name, email: owner.email } }).id
} catch {
  workspace = workspaces.list().find((entry) => entry.label === label)?.id
}
if (!workspace) throw new Error('No workspace.')
console.log('workspace', workspace)

function entity(name, harness, model, description) {
  try {
    entities.scaffold({ workspace, name, harness, model, description, dir: WORK })
  } catch {
    /* already there */
  }
}

entity('lead', 'claude', '', 'Coordinates the team. Writes no poem.')
entity('poet', 'pi', '', 'Writes short poems.')
entity('critic', 'claude', '', 'Reads a poem and says what does not work.')

/* POC_CHECK='' proves the other kind of verdict: no command, so the leader
   judges against "Done when" and the verdict says it is not verified. */
const check = process.env.POC_CHECK ?? 'test -s poem.txt && test -s critique.txt'
const done = 'poem.txt holds a four-line poem about the sea and critique.txt says what works and what to change.'
const thread = chats.create({
  workspace,
  entity: 'lead',
  harness: 'claude',
  dir: WORK,
  message: 'Write a four-line poem about the sea, then have it critiqued.',
  team: {
    leader: 'lead',
    members: [
      { name: 'poet', role: 'worker', harness: 'pi', model: '' },
      { name: 'critic', role: 'evaluator', harness: 'claude', model: '' },
    ],
    check,
    rounds: 2,
  },
})
console.log('thread', thread.id)
fs.writeFileSync(
  path.join(HOME, 'ui.json'),
  `${JSON.stringify({ user: owner.name, email: owner.email, workspace, thread: thread.id }, null, 2)}\n`,
)

const plan = chats.approveTeamPlan({
  workspace,
  id: thread.id,
  plan: {
    intent: 'A four-line poem about the sea, critiqued by a second reader.',
    done,
    check,
    rounds: 2,
    steps: [
      {
        round: 1,
        who: 'poet',
        role: 'worker',
        job: 'Write a four-line poem about the sea into poem.txt in this directory. Then report the file and the four lines.',
      },
      {
        round: 2,
        who: 'critic',
        role: 'evaluator',
        job: 'Read poem.txt. Write critique.txt with one thing that works and one line to change. Report both.',
      },
    ],
  },
})
console.log('approved', plan.approvedAt)

const record = workspaces.open(workspace)
const show = (tag) => {
  const state = teams.readState(record, thread.id)
  const board = teams.readTasks(record, thread.id)
  console.log(`\n── ${tag} ──`)
  console.log(
    'members:',
    Object.entries(state.members)
      .map(([name, entry]) => `${name}=${entry.state}${entry.turns ? `(${entry.turns})` : ''}`)
      .join(' '),
  )
  console.log(
    'tasks:',
    board.tasks.map((task) => `${task.id}:${task.state}:${task.who.join('+')}`).join(' '),
  )
  for (const name of ['lead', 'poet', 'critic']) {
    const inbox = teams.listMessages(record, thread.id, name)
    if (inbox.length) {
      console.log(
        `inbox ${name}:`,
        inbox.map((message) => `${message.from}→${message.kind}`).join(' '),
      )
    }
  }
  const verdict = teams.readVerdict(record, thread.id)
  if (verdict) {
    const proof = verdict.proof === 'command' ? `${verdict.check?.cmd} exit ${verdict.check?.exit}` : 'judged against "Done when"'
    console.log('verdict:', verdict.pass ? 'PASS' : 'FAIL', '·', proof)
  }
}

const ticker = setInterval(() => show(new Date().toISOString().slice(11, 19)), 15_000)

try {
  const result = await chats.send({ workspace, id: thread.id, text: 'Run the approved plan.' })
  clearInterval(ticker)
  show('after the turn')
  console.log('\nmessages:', (result.messages || []).map((m) => `${m.who}${m.error ? '!' : ''}`).join(' '))
  const last = [...(result.messages || [])].reverse().find((message) => message.who === 'agent')
  console.log('\nlead answered:\n', String(last?.text || '').slice(0, 1_200))
  const failed = (result.messages || []).filter((message) => message.error)
  for (const row of failed) console.log('\nerror row:\n', String(row.text || '').slice(0, 1_500))
  const exec = [...(result.messages || [])].reverse().find((row) => row.execution)?.execution
  if (exec) console.log('\nexecution:', JSON.stringify({ mcp: exec.mcp, mcpNote: exec.mcpNote, status: exec.status }, null, 2))
  const steps = [...(result.messages || [])].reverse().find((row) => row.steps)?.steps || []
  for (const step of steps.filter((s) => s.type === 'tool_use')) console.log('tool:', step.tool, JSON.stringify(step.input || {}).slice(0, 300))
  console.log('\npoem.txt:\n', fs.readFileSync(path.join(WORK, 'poem.txt'), 'utf8'))
  console.log('critique.txt:\n', fs.readFileSync(path.join(WORK, 'critique.txt'), 'utf8'))
  const verdict = teams.readVerdict(record, thread.id)
  console.log('\nverdict:', JSON.stringify(verdict, null, 2))
} catch (error) {
  clearInterval(ticker)
  show('failed')
  console.error('\nThe turn failed:', error?.message || error)
  process.exitCode = 1
} finally {
  /* The MCP listener is a real HTTP server: it would keep this process alive
     after the run, which is a hang, not a test. */
  require(path.join(ROOT, 'electron', 'mcp-server.cjs')).stop()
  process.exit(process.exitCode || 0)
}
