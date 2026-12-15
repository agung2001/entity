/**
 * An automation's own runs, found by identity and not by prompt.
 *
 * The bug this pins was reported from the page: editing the prompt emptied `Runs`
 * with no way back, though every run file was still in `<ws>/runs/`. The page had
 * been asking for "runs of this entity whose prompt equals the saved prompt", so an
 * edit to that one field — the field the page exists to edit — unhappened the whole
 * history. A run now says *whose* it is, in the same state line the page already
 * reads, and the prompt stops being identity.
 *
 * Three contracts, one file: the runner writes the id, the reader hands it back,
 * and the filter uses the id (falling back to the prompt only for a log written
 * before the field existed).
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-runs-'))

const workspaces = require('../../electron/workspace-store.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')

const load = () => import('../../src/lib/runlog.js')

const label = () => `automation-runs-${Math.random().toString(36).slice(2, 8)}`

/** One run file, written the way `publish()` writes it: a state line, then an exit. */
function writeRun(workspace, id, { entity, prompt, automation = '', code = 0 }) {
  const dir = path.join(workspaces.workspaceDir(workspace.id), 'runs')
  fs.mkdirSync(dir, { recursive: true })
  const state = {
    runId: id,
    workspace: workspace.id,
    seq: 1,
    at: '2025-03-01T07:00:00.000Z',
    kind: 'state',
    data: {
      status: 'running',
      entity,
      harness: 'pi',
      dir: '/tmp',
      prompt,
      ...(automation ? { automation } : {}),
      startedAt: '2025-03-01T07:00:00.000Z',
    },
  }
  const exit = {
    runId: id,
    workspace: workspace.id,
    seq: 2,
    at: '2025-03-01T07:00:41.000Z',
    kind: 'exit',
    data: { code, ms: 41_000, endedAt: '2025-03-01T07:00:41.000Z', canceled: false, stoppedBy: '' },
  }
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${JSON.stringify(state)}\n${JSON.stringify(exit)}\n`, 'utf8')
}

test('the runner writes which automation started the turn, and reads it back', () => {
  const workspace = workspaces.create({ label: label() })
  writeRun(workspace, 'r_owned', { entity: 'chief-of-staff', prompt: 'Be brief.', automation: 'aut_1' })
  writeRun(workspace, 'r_plain', { entity: 'chief-of-staff', prompt: 'Be brief.' })

  const runner = createRunner()
  const list = runner.list({ workspace: workspace.id })
  const owned = list.find((run) => run.id === 'r_owned')
  const plain = list.find((run) => run.id === 'r_plain')

  assert.equal(owned.automation, 'aut_1')
  /* a turn a person started belongs to no automation, and says so with '' */
  assert.equal(plain.automation, '')
  assert.equal(runner.read({ workspace: workspace.id, runId: 'r_owned' }).automation, 'aut_1')
})

test('a review round says so, and the record history draws only its own turns', async () => {
  const { runsOfAutomation } = await load()
  const record = { id: 'aut_1', entity: 'chief-of-staff', prompt: 'Be brief.' }
  const history = [
    { id: 'r_day1', entity: 'chief-of-staff', prompt: 'Be brief.', automation: 'aut_1', role: '' },
    /* the review loop's round: same record id, reviewer entity, a role */
    { id: 'r_review', entity: 'tester', prompt: 'Review pull request #59 …', automation: 'aut_1', role: 'review' },
    { id: 'r_day2', entity: 'chief-of-staff', prompt: 'Be brief.', automation: 'aut_1', role: '' },
  ]
  /* two mornings, two rows: the round is the Review loop panel's, not a firing */
  assert.deepEqual(runsOfAutomation(history, record).map((run) => run.id), ['r_day1', 'r_day2'])
})

test('a journal with no child behind it reads as canceled, the same way list reads it', () => {
  const workspace = workspaces.create({ label: label() })
  const dir = path.join(workspaces.workspaceDir(workspace.id), 'runs')
  fs.mkdirSync(dir, { recursive: true })
  /* a run that died with the hub: the state line says running, and there is no exit */
  const state = {
    runId: 'r_dead',
    workspace: workspace.id,
    seq: 1,
    at: '2025-03-01T07:00:00.000Z',
    kind: 'state',
    data: { status: 'running', entity: 'chief-of-staff', harness: 'pi', dir: '/tmp', prompt: 'Be brief.', automation: 'aut_1', startedAt: '2025-03-01T07:00:00.000Z' },
  }
  fs.writeFileSync(path.join(dir, 'r_dead.jsonl'), JSON.stringify(state) + String.fromCharCode(10), 'utf8')
  const runner = createRunner()
  const read = runner.read({ workspace: workspace.id, runId: 'r_dead' })
  assert.equal(read.status, 'canceled', 'the reader agrees with list, or the review loop waits on a dead round')
  assert.equal(read.note, 'hub closed')
  assert.equal(runner.list({ workspace: workspace.id }).find((row) => row.id === 'r_dead').status, 'canceled')
})
test('editing the prompt does not take the history away', async () => {
  const { runsOfAutomation } = await load()
  const history = [
    { id: 'r_1', entity: 'chief-of-staff', prompt: 'Be brief.', automation: 'aut_1' },
    { id: 'r_2', entity: 'chief-of-staff', prompt: 'Be brief.', automation: 'aut_1' },
    { id: 'r_3', entity: 'chief-of-staff', prompt: 'Be brief.', automation: 'aut_2' },
    { id: 'r_4', entity: 'other-agent', prompt: 'Be brief.', automation: 'aut_1' },
  ]
  /* the saved prompt was edited after both runs of `aut_1` were written */
  const record = { id: 'aut_1', entity: 'chief-of-staff', prompt: 'Be brief — two lines, please.' }

  assert.deepEqual(runsOfAutomation(history, record).map((run) => run.id), ['r_1', 'r_2'])
  /* and with the prompt they were written with — the bug was not prompt-sensitive
     the other way, it was prompt-*dependent*, which is the wrong axis entirely */
  const unchanged = { ...record, prompt: 'Be brief.' }
  assert.deepEqual(runsOfAutomation(history, unchanged).map((run) => run.id), ['r_1', 'r_2'])
})

test('a run written before the field existed keeps the prompt it had', async () => {
  const { runsOfAutomation } = await load()
  const legacy = [
    { id: 'r_old', entity: 'chief-of-staff', prompt: 'Be brief.' },
    { id: 'r_older', entity: 'chief-of-staff', prompt: 'Something else.' },
  ]
  /* the first run has no `automation` key: it is matched the only way it can be */
  const record = { id: 'aut_1', entity: 'chief-of-staff', prompt: 'Be brief.' }
  assert.deepEqual(runsOfAutomation(legacy, record).map((run) => run.id), ['r_old'])
})

test('the stamp is the newest row back for a prompt edited before the field existed', async () => {
  const { runsOfAutomation } = await load()
  /* A profile burned by the bug: the prompt was edited after the run, so no prompt
     matches, and the log predates `automation`. `lastRun` is the one link left. */
  const legacy = [
    { id: 'r_newest', entity: 'chief-of-staff', prompt: 'the prompt as it was' },
    { id: 'r_older', entity: 'chief-of-staff', prompt: 'the prompt as it was' },
  ]
  const record = {
    id: 'aut_1',
    entity: 'chief-of-staff',
    prompt: 'the prompt as it is now',
    lastRun: { runId: 'r_newest', at: '2025-03-01T07:00:00.000Z' },
  }
  assert.deepEqual(runsOfAutomation(legacy, record).map((run) => run.id), ['r_newest'])
  /* without the stamp, nothing is claimed — an unclaimed run stays in `<ws>/runs/`
     rather than being guessed into another automation's history */
  assert.deepEqual(runsOfAutomation(legacy, { ...record, lastRun: null }), [])
})

test('a record with no id or no entity claims no runs', async () => {
  const { runsOfAutomation } = await load()
  const history = [{ id: 'r_1', entity: 'chief-of-staff', prompt: 'Be brief.', automation: 'aut_1' }]
  assert.deepEqual(runsOfAutomation(history, null), [])
  assert.deepEqual(runsOfAutomation(history, { id: '', entity: 'chief-of-staff' }), [])
  assert.deepEqual(runsOfAutomation(history, { id: 'aut_1', entity: '' }), [])
})

test('a review round is not the record’s own turn (ENTITY-111)', async () => {
  const { runsOfAutomation } = await load()
  const history = [
    { id: 'r_audit', entity: 'chief-of-staff', prompt: 'Audit.', automation: 'aut_1', role: '' },
    { id: 'r_round', entity: 'code-reviewer', prompt: 'Review pull request #214 …', automation: 'aut_1', role: 'review' },
    { id: 'r_other', entity: 'code-reviewer', prompt: 'Review pull request #9 …', automation: 'aut_2', role: 'review' },
    { id: 'r_chat', entity: 'code-reviewer', prompt: 'hello' },
  ]
  const record = { id: 'aut_1', entity: 'chief-of-staff', prompt: 'Audit.', dispatch: { kind: 'code', executor: { type: 'orca', reviewer: 'code-reviewer' } } }
  /* one record, one row per firing: the round belongs to the Review loop panel, and
     a reviewer's chat turn was never this record's either */
  assert.deepEqual(runsOfAutomation(history, record).map((run) => run.id), ['r_audit'])
  /* a round with no role on it — a log written before the field existed — is kept
     only when it is this record's own entity */
  const legacy = [{ id: 'r_legacy_round', entity: 'code-reviewer', prompt: 'Review pull request #214 …', automation: 'aut_1' }]
  assert.deepEqual(runsOfAutomation(legacy, record).map((run) => run.id), [])
})
