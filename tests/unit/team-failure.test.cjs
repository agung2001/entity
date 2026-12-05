/**
 * A teammate whose turn fell over is a decision for the lead, not a status line.
 *
 * Paid for once: a member's harness died, the board left its task in `doing`,
 * the lead read "coder did not finish" as news and went on to the verdict — so
 * nobody was doing the work and the board said someone was. The report now
 * carries the row, its state and what the lead may do with it, and it says when
 * the retry has already been spent.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-team-fail-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const teamStore = require('../../electron/team-store.cjs')
const teamRuntime = require('../../electron/team-runtime.cjs')

const team = teamStore.normaliseTeam({
  leader: 'chief-of-staff',
  members: [{ name: 'coder', role: 'worker', harness: 'claude', model: 'sonnet' }],
  check: '',
})

let seq = 0

function seeded() {
  const record = workspaces.create({ label: `team-failure-${++seq}` })
  entities.scaffold({ workspace: record.id, name: 'chief-of-staff', harness: 'claude' })
  entities.scaffold({ workspace: record.id, name: 'coder', harness: 'claude' })
  const open = workspaces.open(record.id)
  const thread = chats.create({ workspace: open.id, entity: 'chief-of-staff', harness: 'claude' })
  teamStore.writeTeam(open, thread.id, team)
  const plan = {
    intent: 'one haiku, checked',
    done: 'the haiku is on the thread',
    steps: [{ who: ['coder'], job: 'write the haiku', round: 1 }],
    approvedAt: new Date().toISOString(),
  }
  teamStore.writePlan(open, thread.id, plan)
  const board = teamStore.emptyTasks()
  board.tasks = teamStore.planToTasks(plan).map((task) => ({ ...task, state: 'doing' }))
  teamStore.writeTasks(open, thread.id, board)
  return { record: open, threadId: thread.id }
}

/* The member's turn is a real chat turn; the harness is the only thing worth
   faking, so `send` on the store is the seam — the transcript it returns is
   what a dead harness leaves behind. */
function harnessDies(text) {
  const original = chats.send
  chats.send = async () => ({
    messages: [
      { who: 'me', text: 'work', at: new Date().toISOString() },
      { who: 'sys', text, error: true, at: new Date().toISOString() },
    ],
  })
  return () => {
    chats.send = original
  }
}

test('a member that did not finish says which task it left behind, and what to do', async () => {
  const { record, threadId } = seeded()
  const restore = harnessDies('Harness error: Port 4781 is already in use.')
  try {
    await teamRuntime.run({ record, threadId, name: 'coder' })
  } finally {
    restore()
  }
  const [report] = teamStore.takeInbox(record, threadId, 'chief-of-staff')
  assert.equal(report.kind, 'report', 'the lead is told, in the mailbox it wakes on')
  assert.match(report.text, /coder did not finish: Port 4781 is already in use/)
  assert.match(report.text, /Its task `t1` is still `doing`\./, 'the row it owes is named')
  assert.match(report.text, /Re-dispatch it once with that error quoted/, 'and the decision is spelled out')
  assert.doesNotMatch(report.text, /second failure/, 'the first failure is not the second')
  assert.equal(teamStore.memberOf(teamStore.readState(record, threadId), 'coder').state, 'failed')
})

test('the retry is spent once: a second failure hands the task over', async () => {
  const { record, threadId } = seeded()
  const restore = harnessDies('Harness error: Port 4781 is already in use.')
  try {
    await teamRuntime.run({ record, threadId, name: 'coder' })
    teamStore.takeInbox(record, threadId, 'chief-of-staff')
    await teamRuntime.run({ record, threadId, name: 'coder' })
  } finally {
    restore()
  }
  const [report] = teamStore.takeInbox(record, threadId, 'chief-of-staff')
  assert.match(report.text, /second failure in a row/)
  assert.match(report.text, /take the task or give it to another member/, 'the lead takes it over')
  assert.doesNotMatch(report.text, /Re-dispatch it once/, 'no third dispatch is offered')
})

test('the run rules tell the lead the same thing', () => {
  const { record, threadId } = seeded()
  const brief = teamStore.brief(team, {
    threadId,
    plan: teamStore.readPlan(record, threadId),
    tasks: teamStore.readTasks(record, threadId),
    state: teamStore.readState(record, threadId),
  })
  assert.match(brief, /^- A member that \*\*did not finish\*\* owes you a decision/m)
  assert.match(brief, /re-dispatch it once with/)
  assert.match(brief, /Never a\s+third dispatch/, 'the cap is in the rules, not only in the report')
  /* the rules are paragraphs, not characters: they used to be spread a letter
     at a time, so the leader read its own instructions down the page */
  assert.match(brief, /^Rounds: at most 3\. 3 rounds × 2 dispatches/m)
  assert.doesNotMatch(brief, /^\S$/m, 'no rule arrives one character to a line')
})
