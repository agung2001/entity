/**
 * The Last-run cell, and how a run that was *stopped* stops reading as a failure.
 *
 * Three files have to agree, and each one was wrong in the same direction:
 *
 * - `electron/runner-local.cjs` (`endedAs`) decides a run is canceled from the
 *   exit, and a harness that traps SIGTERM reports **code 143 with no signal** —
 *   `pi -p` exits exactly this way. Reading only the signal filed an app shutdown
 *   as the model's failure.
 * - `electron/automations-store.cjs` (`lastRunOf`) has to keep the two fields
 *   that say so, or the row can never draw the word.
 * - `src/lib/schedule.js` (`lastRunText`) has to let `stopped` and `failed` beat
 *   the caught-up receipt: a cell reading `caught up 07:00` over a run that never
 *   finished is the contradiction this cell exists to avoid.
 *
 * The bug behind it: a Morning brief caught up at 07:01, SIGTERM'd at 07:12, read
 * `Today 07:01 · caught up 07:00` in the row while the run panel twelve lines
 * below it read `failed · exit 143 · Request was aborted`.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-last-run-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { endedAs, exitStatus } = require('../../electron/runner-local.cjs')

const schedule = import('../../src/lib/schedule.js')

const MONDAY_MORNING = new Date(2026, 2, 9, 8, 0)

const record = (lastRun) => ({
  id: 'aut_brief',
  name: 'Morning brief',
  status: 'active',
  trigger: {
    kind: 'schedule',
    time: { kind: 'at', time: '07:00' },
    days: { kind: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] },
  },
  createdAt: '2026-03-01T00:00:00.000Z',
  lastRun,
})

/* ── the exit rule ─────────────────────────────────────────────────────── */

test('a harness that traps SIGTERM is stopped, not failed', () => {
  /* pi's print mode exits 143 itself, so Node hands us a code and a null signal */
  const end = endedAs({ code: 143, signal: null })
  assert.equal(end.canceled, true)
  assert.equal(end.stoppedBy, 'signal', 'a kill from outside is what the journal can honestly say')
})

test('the signal path still counts, and names the app as the one who stopped it', () => {
  assert.equal(endedAs({ code: null, signal: 'SIGTERM' }).canceled, true)
  assert.equal(endedAs({ code: null, signal: 'SIGTERM', run: { stoppedBy: 'quit' } }).stoppedBy, 'quit')
  assert.equal(endedAs({ code: 143, run: { stoppedBy: 'reload' } }).stoppedBy, 'reload')
})

test('a run that answers, or fails on its own, is not stopped', () => {
  assert.deepEqual(endedAs({ code: 0 }), { canceled: false, stoppedBy: '' })
  assert.deepEqual(endedAs({ code: 1 }), { canceled: false, stoppedBy: '' })
  /* 129/130 are the other two a signalled CLI reports */
  assert.equal(endedAs({ code: 129 }).canceled, true)
  assert.equal(endedAs({ code: 130 }).canceled, true)
})

test('a journal written before `stoppedBy` existed still reads as stopped', () => {
  /* today's line, verbatim: code 143 from a kill, `canceled` false because the
     build that wrote it could not tell — the journal is append-only, so the fix
     has to be in how it is read */
  assert.equal(exitStatus({ code: 143, ms: 708233, canceled: false }), 'canceled')
  assert.equal(exitStatus({ code: 0, canceled: false }), 'ok')
  assert.equal(exitStatus({ code: 1, canceled: false }), 'error')
  assert.equal(exitStatus({ code: 143, canceled: true }), 'canceled')
  assert.equal(exitStatus(null), '')
})

/* ── what the row says ─────────────────────────────────────────────────── */

test('a killed catch-up run says stopped, and keeps the receipt second', async () => {
  const { lastRunText } = await schedule
  const row = record({
    at: '2026-03-09T00:01:16.000Z',
    ok: false,
    ms: 708233,
    runId: 'r_killed',
    exit: 143,
    canceled: true,
    stoppedBy: 'signal',
    caughtUpFrom: '2026-03-09T00:00:00.000Z',
  })
  const cell = lastRunText(row, MONDAY_MORNING)
  assert.match(cell.detail, /stopped/, 'the word the run panel uses, not `failed`')
  assert.doesNotMatch(cell.detail, /exit 143/, "the harness's signal number is not the model's")
  assert.match(cell.detail, /caught up/, 'the lateness is still a fact worth keeping')
  assert.equal(cell.late, true)
})

test('a run that failed on its own says why, over the caught-up receipt', async () => {
  const { lastRunText } = await schedule
  const cell = lastRunText(
    record({
      at: '2026-03-09T00:01:16.000Z',
      ok: false,
      ms: 4200,
      runId: 'r_failed',
      exit: 1,
      canceled: false,
      caughtUpFrom: '2026-03-09T00:00:00.000Z',
    }),
    MONDAY_MORNING,
  )
  assert.equal(cell.detail, 'caught up 07:00 · failed · exit 1')
})

test('a catch-up that ran is still a receipt, and a plain run still a duration', async () => {
  const { lastRunText } = await schedule
  const caught = lastRunText(
    record({ at: '2026-03-09T00:01:16.000Z', ok: true, ms: 41000, runId: 'r_ok', exit: 0, caughtUpFrom: '2026-03-09T00:00:00.000Z' }),
    MONDAY_MORNING,
  )
  assert.equal(caught.detail, 'caught up 07:00')
  assert.equal(caught.caught, true)

  const plain = lastRunText(record({ at: '2026-03-09T00:00:10.000Z', ok: true, ms: 41000, runId: 'r_ok', exit: 0 }), MONDAY_MORNING)
  assert.match(plain.detail, /^ok · /)
})

/* ── the stored shape ──────────────────────────────────────────────────── */

test('the store keeps the two fields that say who stopped the run', () => {
  const workspace = workspaces.create({ label: `last-run-${Math.random().toString(36).slice(2, 8)}` })
  const created = automations
    .create({
      workspace: workspace.id,
      automation: {
        name: 'Morning brief',
        entity: 'chief-of-staff',
        prompt: 'Summarise what moved since yesterday.',
        trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' } },
      },
    })
    .automations[0]

  /* the stamp at start: a receipt nobody has earned yet */
  const started = automations.ran({
    workspace: workspace.id,
    id: created.id,
    lastRun: { runId: 'r_started', at: '2026-03-09T00:01:16.000Z', ok: true, ms: 0 },
  })
  assert.deepEqual(
    { ok: started.automations[0].lastRun.ok, ms: started.automations[0].lastRun.ms },
    { ok: true, ms: 0 },
    'the start stamp is optimistic, by design',
  )
  assert.equal(started.automations[0].lastRun.canceled, false)

  /* the settle: the run's own answer, written over it */
  const settled = automations.ran({
    workspace: workspace.id,
    id: created.id,
    lastRun: {
      runId: 'r_started',
      at: '2026-03-09T00:01:16.000Z',
      ok: false,
      ms: 708233,
      exit: 143,
      canceled: true,
      stoppedBy: 'signal',
      caughtUpFrom: '2026-03-09T00:00:00.000Z',
    },
  })
  const lastRun = settled.automations[0].lastRun
  assert.equal(lastRun.canceled, true)
  assert.equal(lastRun.stoppedBy, 'signal')
  assert.equal(lastRun.exit, 143)
  assert.equal(lastRun.ms, 708233)
  assert.equal(lastRun.caughtUpFrom, '2026-03-09T00:00:00.000Z', 'the receipt survives the settle')

  /* and a plain record from before these fields still reads as not-canceled */
  const again = automations.ran({
    workspace: workspace.id,
    id: created.id,
    lastRun: { runId: 'r_plain', at: '2026-03-09T01:00:00.000Z' },
  })
  assert.deepEqual(
    { canceled: again.automations[0].lastRun.canceled, stoppedBy: again.automations[0].lastRun.stoppedBy },
    { canceled: false, stoppedBy: '' },
  )
})
