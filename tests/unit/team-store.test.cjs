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

test('an evaluator that is every worker is refused', () => {
  const workers = [member('a', 'worker', 'claude', 'sonnet'), member('b', 'worker', 'claude', 'sonnet')]
  assert.throws(
    () => store.normaliseTeam(team({ members: [...workers, member('j', 'both', 'claude', 'sonnet')] })),
    /same model, same opinion/,
  )
  /* one worker on a different model is already a second opinion */
  const mixed = [workers[0], member('b', 'worker', 'codex', 'o3')]
  assert.equal(
    store.normaliseTeam(team({ members: [...mixed, member('j', 'evaluator', 'claude', 'sonnet')] })).members.length,
    3,
  )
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
