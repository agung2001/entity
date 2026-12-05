/**
 * A team is refused while it cannot work: no leader, one member, five members,
 * an evaluator that would grade its own model. The plan and the verdict have
 * their own two refusals, because a plan that cannot fit a turn and a verdict
 * nobody checked are the two ways a team turn lies about itself.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const store = require('../../electron/team-store.cjs')

const member = (name, role, harness, model) => ({ name, role, harness, model })
const team = (over = {}) => ({
  leader: 'chief-of-staff',
  members: [member('scout', 'worker', 'claude', 'sonnet'), member('judge', 'evaluator', 'codex', 'gpt-5')],
  check: 'npm run test:gate',
  ...over,
})

test('a team needs a leader, a member, and no more than four of them', () => {
  assert.throws(() => store.normaliseTeam(team({ leader: '' })), /needs a leader/)
  assert.throws(() => store.normaliseTeam(team({ members: [] })), /at least one member/)
  assert.throws(
    () => store.normaliseTeam(team({ members: [member('chief-of-staff', 'worker', 'a', 'b')] })),
    /a team of one is a single thread/i,
  )
  const five = [1, 2, 3, 4, 5].map((n) => member(`m${n}`, 'worker', `h${n}`, `m${n}`))
  assert.throws(() => store.normaliseTeam(team({ members: five })), /at most 4 members/)
  assert.match(store.normaliseTeam(team()).check, /test:gate/)
  assert.equal(store.normaliseTeam(team({ rounds: 9 })).rounds, 3)
})

test('an evaluator on the workers\' own model is recorded, not refused', () => {
  /* A role is most of what an entity does, so `designer` judging `designer`'s
     work is worth running — and refusing it left a one-model machine with no
     check at all. What it is not is independent, and `correlatedOf` is the
     name the brief and the verdict use to say so. */
  const workers = [member('a', 'worker', 'claude', 'sonnet'), member('b', 'worker', 'claude', 'sonnet')]
  const same = store.normaliseTeam(team({ members: [...workers, member('j', 'both', 'claude', 'sonnet')] }))
  assert.equal(same.members.length, 3, 'nothing is refused')
  assert.deepEqual(store.correlatedOf(same), ['j'])
  /* one worker on a different model is already a second opinion */
  const mixed = [workers[0], member('b', 'worker', 'codex', 'o3')]
  const second = store.normaliseTeam(team({ members: [...mixed, member('j', 'evaluator', 'claude', 'sonnet')] }))
  assert.deepEqual(store.correlatedOf(second), [], 'a different model among the workers is enough')
  assert.deepEqual(store.correlatedOf(store.normaliseTeam(team())), [], 'workers alone are not a judge')
})

test('the brief tells the lead when its judge shares the workers\' model', () => {
  const workers = [member('a', 'worker', 'claude', 'sonnet')]
  const same = store.normaliseTeam(team({ members: [...workers, member('j', 'both', 'claude', 'sonnet')] }))
  const plan = {
    intent: 'one check',
    done: 'it is checked',
    steps: [{ who: ['a'], job: 'write it', round: 1 }],
    approvedAt: new Date().toISOString(),
  }
  const brief = store.brief(same, {
    threadId: 't_1',
    plan,
    tasks: { tasks: store.planToTasks(plan) },
  })
  assert.match(brief, /\*\*j judges on the workers' own model\.\*\*/)
  assert.match(brief, /second reading, not an independent one/)
  const blind = store.brief(store.normaliseTeam(team()), { threadId: 't_1', plan, tasks: { tasks: [] } })
  assert.doesNotMatch(blind, /second reading, not an independent one/, 'a different model is not noted')
})

test('a plan that cannot fit the cap is refused, and so is an unknown name', () => {
  const one = store.normaliseTeam(team({ rounds: 1 }))
  const three = store.normaliseTeam(team())
  assert.throws(
    () => store.validatePlan({ steps: [{ round: 1, who: 'scout', job: 'read' }, { round: 1, who: 'judge', job: 'read' }, { round: 1, who: 'scout', job: 'read' }] }, one),
    /3 steps over 1 rounds, and a turn is 90 min/,
  )
  assert.throws(() => store.validatePlan({ steps: [{ round: 4, who: 'scout', job: 'x' }] }, three), /round 1\.\.3/)
  assert.throws(() => store.validatePlan({ steps: [{ round: 1, who: 'nobody', job: 'x' }] }, three), /not on the team/)
  const plan = store.validatePlan({ intent: 'ship', steps: [{ round: 1, who: 'scout', job: 'read' }] }, three)
  assert.equal(plan.check, 'npm run test:gate')
  assert.equal(plan.rounds, 1)
})

test('a verdict without a real check, or without its evidence, is refused', () => {
  const check = { cmd: 'npm run test:gate', exit: 0 }
  assert.throws(() => store.verdictOf({ pass: true, check }), /ran: true/)
  assert.throws(
    () => store.verdictOf({ pass: true, check: { ...check, ran: true } }),
    /evidence/,
  )
  assert.throws(
    () => store.verdictOf({ pass: false, check: { ...check, exit: 1, ran: true }, evidence: 'boom' }),
    /where, why, fix/,
  )
  const verdict = store.verdictOf({ pass: false, check: { ...check, exit: 1, ran: true }, fails: [{ where: 'a.js:1', why: 'broke', fix: 'undo' }] })
  assert.equal(verdict.fails[0].where, 'a.js:1')
})

/* ── the board, the mailbox, and the two rules that make them a team ──── */

const board = (plan) => ({ schema: 1, approvedAt: '', intent: '', check: '', tasks: store.planToTasks(plan) })

test('a plan becomes a board: one task per step, and the rounds are the order', () => {
  const plan = store.validatePlan(
    {
      intent: 'ship it',
      steps: [
        { round: 1, who: 'scout', job: 'read the issue' },
        { round: 1, who: 'scout', job: 'repro it' },
        { round: 2, who: 'judge', job: 'check it' },
      ],
    },
    store.normaliseTeam(team()),
  )
  const tasks = store.planToTasks(plan)
  assert.deepEqual(tasks.map((task) => task.id), ['t1', 't2', 't3'])
  assert.deepEqual(tasks[2].after, ['t1', 't2'], 'round 2 waits for both round-1 tasks')
  assert.deepEqual(tasks[0].after, [])
  assert.equal(tasks[2].state, 'pending')
})

test('an explicit order wins over the round, and it is a real dependency', () => {
  const tasks = store.planToTasks({
    steps: [
      { round: 1, who: 'scout', job: 'a' },
      { round: 1, who: 'scout', job: 'b' },
      { round: 1, who: 'judge', job: 'c', after: [2] },
    ],
  })
  assert.deepEqual(tasks[2].after, ['t2'])
  assert.equal(store.nextTaskFor({ tasks }, 'judge'), null, 'a blocked task is not offered')
  const done = { ...tasks[1], state: 'done', report: 'b is done' }
  assert.equal(store.nextTaskFor({ tasks: [tasks[0], done, tasks[2]] }, 'judge')?.id, 't3')
})

test('a task cannot start while it waits, and cannot finish without a report', () => {
  const plan = { steps: [{ round: 1, who: 'scout', job: 'a' }, { round: 2, who: 'judge', job: 'b' }] }
  const start = board(plan)
  assert.throws(() => store.patchTask(start, 't2', { state: 'doing' }), /waits for t1/)
  assert.throws(() => store.patchTask(start, 't1', { state: 'done' }), /needs a report/)
  /* a task id is a board id, and nothing else is one */
  assert.throws(() => store.patchTask(start, 't9', { state: 'done' }), /no task t9/)
  assert.throws(() => store.patchTask(start, 'drop table', { state: 'done' }), /not a task id/)

  const doing = store.applyTask(start, 't1', { state: 'doing' })
  assert.equal(doing.tasks[0].state, 'doing')
  const done = store.applyTask(doing, 't1', { state: 'done', report: 'read the issue' })
  assert.equal(done.tasks[0].report, 'read the issue')
  assert.equal(store.nextTaskFor(done, 'judge')?.id, 't2', 'finishing a task unblocks the next')
})

test('a recipient is a name, the lead, or the whole team — nothing else', () => {
  const one = store.normaliseTeam(team())
  assert.equal(store.resolveRecipient(one, 'scout'), 'scout')
  assert.equal(store.resolveRecipient(one, '@Scout'), 'scout')
  assert.equal(store.resolveRecipient(one, 'lead'), 'chief-of-staff')
  assert.equal(store.resolveRecipient(one, 'chief-of-staff'), 'chief-of-staff')
  assert.equal(store.resolveRecipient(one, 'team'), '*')
  assert.throws(() => store.resolveRecipient(one, 'nobody'), /not on this team/)
  /* the lead is not a member, so naming it as one is refused — even when the
     team is otherwise big enough to be a team */
  assert.throws(
    () =>
      store.normaliseTeam(
        team({ members: [member('chief-of-staff', 'worker', 'a', 'b'), member('scout', 'worker', 'c', 'd')] }),
      ),
    /leads the team/,
  )
})

test('the mailbox is append-only and reading marks what it read', () => {
  const os = require('node:os')
  const fs = require('node:fs')
  const path = require('node:path')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-team-mail-'))
  const record = { path: root }
  const threadId = 't_mail'
  store.appendMessage(record, threadId, { from: 'scout', to: 'judge', text: 'look at this' })
  store.appendMessage(record, threadId, { from: 'judge', to: 'scout', text: 'done' })
  store.appendMessage(record, threadId, { from: 'scout', to: 'judge', text: 'and this' })
  assert.equal(store.listMessages(record, threadId, 'judge').length, 2)
  assert.deepEqual(store.takeInbox(record, threadId, 'judge').map((m) => m.text), ['look at this', 'and this'])
  assert.deepEqual(store.takeInbox(record, threadId, 'judge'), [], 'the second read is empty')
  assert.equal(store.unread(record, threadId, 'judge').length, 0)
  /* a message with no body is refused rather than delivered as an empty one */
  assert.throws(() => store.appendMessage(record, threadId, { from: 'a', to: 'judge', text: '  ' }), /needs a body/)
  fs.rmSync(root, { recursive: true, force: true })
})

test('a turn with no command is judged, and says so', () => {
  const plan = { done: 'both poems exist, four lines each', check: '' }
  const verdict = store.judgementOf(
    { pass: true, evidence: 'read poem-coder.md and poem-designer.md; four lines each' },
    plan,
  )
  assert.equal(verdict.proof, 'judgement')
  assert.equal(verdict.pass, true)
  assert.equal(verdict.done, plan.done)
  /* a model writing "true" means the same as true */
  assert.equal(store.judgementOf({ pass: 'true', evidence: 'read both files' }, plan).pass, true)
  /* and a judgement without evidence is an opinion */
  assert.throws(() => store.judgementOf({ pass: true }, plan), /Say what you looked at/)
  assert.throws(
    () => store.judgementOf({ pass: false, evidence: 'one file' }, plan),
    /where, why, fix/,
  )
})
