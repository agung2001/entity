/**
 * The six use cases `docs/automations.md` documents, run through the store that
 * actually saves them.
 *
 * The doc is a promise: *a sample is a record, and a record fires*. The risk it
 * carries is drift in two directions, and both are cheap to catch here:
 *
 * - the **samples** (`src/lib/automationSamples.js`) and the **trigger model**
 *   (`src/lib/schedule.js`) are two files that must agree — a sample whose
 *   `uses:` line claims a schedule its trigger does not carry is a row that reads
 *   one thing and does another;
 * - the **store** (`electron/automations-store.cjs`) keeps a deliberate copy of
 *   that model, because the main process cannot `require` an ESM module. A copy
 *   that drifts refuses a sample the dialog happily accepted.
 *
 * Everything here is written against a throwaway `ENTITY_HOME`, the way
 * `automation-delete.test.cjs` is, so no real workspace is touched.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-usecases-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')

const schedule = import('../../src/lib/schedule.js')

/** The six rows of the doc's use-case table, verbatim. */
const USE_CASES = [
  {
    name: 'Morning brief',
    output: 'artifact',
    sentence: 'Runs every weekday at 07:00.',
    when: { when: 'Weekdays', time: '07:00' },
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '07:00' },
      days: { kind: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] },
    },
  },
  {
    name: 'Pull request triage',
    output: 'run_only',
    sentence: 'Runs when this event arrives: pull_request.opened.',
    when: { when: 'Webhook', time: 'pull_request.opened' },
    trigger: { kind: 'webhook', events: ['pull_request.opened'] },
  },
  {
    name: 'Release notes draft',
    output: 'artifact',
    sentence: 'Runs on Friday at 16:30.',
    when: { when: 'Fridays', time: '16:30' },
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '16:30' },
      days: { kind: 'weekly', daysOfWeek: [5] },
    },
  },
  {
    name: 'Stale entity sweep',
    output: 'run_only',
    sentence: 'Runs every day at 18:00.',
    when: { when: 'Daily', time: '18:00' },
    trigger: { kind: 'schedule', time: { kind: 'at', time: '18:00' }, days: { kind: 'every' } },
  },
  {
    name: 'Connector health report',
    output: 'artifact',
    sentence: 'Runs every day at 06:00.',
    when: { when: 'Daily', time: '06:00' },
    trigger: { kind: 'schedule', time: { kind: 'at', time: '06:00' }, days: { kind: 'every' } },
  },
  {
    name: 'Weekly ops digest',
    output: 'run_only',
    sentence: 'Runs on Monday at 09:00.',
    when: { when: 'Mondays', time: '09:00' },
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '09:00' },
      days: { kind: 'weekly', daysOfWeek: [1] },
    },
  },
]

let seq = 0
/** A fresh workspace per test, so one case cannot read another's rows. */
const fresh = () => workspaces.create({ label: `usecase-${(seq += 1)}` }).id

const save = (workspace, useCase, extra = {}) =>
  automations.create({
    workspace,
    automation: {
      name: useCase.name,
      entity: 'chief-of-staff',
      prompt: useCase.name === 'Morning brief'
        ? '1. Read every connector that changed since the last run.\n2. Write a two-minute brief.'
        : `Do the ${useCase.name.toLowerCase()} job.`,
      output: useCase.output,
      trigger: useCase.trigger,
      ...extra,
    },
  })

test('each documented use case is a record the store accepts, with the trigger it claims', async () => {
  const { previewSentence, whenText } = await schedule
  const workspace = fresh()

  for (const useCase of USE_CASES) {
    const answer = save(workspace, useCase)
    const record = answer.automations.find((row) => row.name === useCase.name)

    assert.ok(record, `${useCase.name} was saved`)
    assert.equal(record.output, useCase.output, `${useCase.name} keeps its output`)
    assert.equal(record.entity, 'chief-of-staff')
    assert.equal(record.status, 'active')

    /* The trigger survived the store's copy of the model: same kind, same clock,
       same days — the sample and the saved row are the same fact. */
    assert.equal(record.trigger.kind, useCase.trigger.kind, `${useCase.name} trigger kind`)
    assert.deepEqual(
      whenText(record.trigger),
      useCase.when,
      `${useCase.name} reads the words the doc prints`,
    )
    /* And the sentence the dialog promised is the sentence the doc promised. */
    assert.equal(previewSentence(record.trigger), useCase.sentence)
  }

  assert.equal(automations.read({ workspace }).automations.length, USE_CASES.length)
})

test('a schedule has two firings ahead of it, and a webhook has none to promise', async () => {
  const { nextRuns } = await schedule
  const from = new Date(2025, 2, 10, 22, 0) /* Monday 22:00 — "today 07:00" is now wrong */

  for (const useCase of USE_CASES) {
    const runs = nextRuns(useCase.trigger, { from })
    if (useCase.trigger.kind === 'webhook') {
      assert.deepEqual(runs, [], `${useCase.name}: an event decides when a webhook runs`)
      continue
    }
    assert.equal(runs.length, 2, `${useCase.name}: the record page asks for more than one`)
    for (const when of runs) {
      assert.ok(when.getTime() > from.getTime(), `${useCase.name}: a firing is never in the past`)
    }
    const [hour, minute] = useCase.trigger.time.time.split(':').map(Number)
    assert.equal(runs[0].getHours(), hour)
    assert.equal(runs[0].getMinutes(), minute)
  }
})

test('the store and the renderer agree on what cannot fire', async () => {
  const { normaliseTrigger } = await schedule
  const workspace = fresh()
  const entity = 'chief-of-staff'
  const prompt = 'A prompt.'

  /* The doc's first refusal: a form with a gap is not a record with a guess. */
  const impossible = [
    { kind: 'schedule', time: { kind: 'at', time: '7:00' }, days: { kind: 'every' } },
    { kind: 'schedule', time: { kind: 'at', time: '24:00' }, days: { kind: 'every' } },
    { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'weekly', daysOfWeek: [] } },
    { kind: 'schedule', time: { kind: 'every', hours: 0 }, days: { kind: 'every' } },
    { kind: 'schedule', time: { kind: 'every', hours: 25 }, days: { kind: 'every' } },
    { kind: 'cron', expr: '0 7 * * *' },
    null,
  ]

  for (const trigger of impossible) {
    assert.equal(normaliseTrigger(trigger), null, `the renderer refuses ${JSON.stringify(trigger)}`)
    assert.throws(
      () => automations.create({ workspace, automation: { name: `nope ${JSON.stringify(trigger)}`, entity, prompt, trigger } }),
      (error) => error.code === 'invalid' && /Nothing was changed/.test(error.message),
      `the store refuses ${JSON.stringify(trigger)}`,
    )
  }
  assert.equal(automations.read({ workspace }).automations.length, 0, 'no refusal wrote a record')
})

test('pausing keeps the reason to run; resuming and archiving only move one word', async () => {
  const { nextRuns } = await schedule
  const workspace = fresh()
  const record = save(workspace, USE_CASES[0]).automations[0]

  const paused = automations.setStatus({ workspace, id: record.id, status: 'paused' }).automations[0]
  assert.equal(paused.status, 'paused')
  assert.deepEqual(paused.trigger, record.trigger, 'pausing is not a disable: the trigger is untouched')
  assert.equal(
    nextRuns(paused.trigger).length,
    2,
    'the next firing is still derivable while paused — Resume restores the cadence',
  )

  const resumed = automations.setStatus({ workspace, id: record.id, status: 'active' }).automations[0]
  assert.equal(resumed.status, 'active')
  assert.ok(resumed.statusAt, 'the member can see when it was moved')

  const archived = automations.setStatus({ workspace, id: record.id, status: 'archived' }).automations[0]
  assert.equal(archived.status, 'archived')
  assert.ok(
    automations.read({ workspace }).automations.some((row) => row.id === record.id),
    'archiving keeps the record: Delete is the delete',
  )

  assert.throws(
    () => automations.setStatus({ workspace, id: record.id, status: 'blocked' }),
    (error) => error.code === 'invalid',
    'blocked is derived from the fleet, never written',
  )
})

test('a webhook mints a token, keeps it off every read, and loses it with the record', () => {
  const workspace = fresh()
  const record = save(workspace, USE_CASES[1]).automations[0]

  assert.equal(record.trigger.url, `https://hooks.example.test/automations/${record.id.slice(4)}`)
  const tokenFile = path.join(workspaces.workspaceDir(workspace), automations.TOKEN_FILE)
  const tokens = () => JSON.parse(fs.readFileSync(tokenFile, 'utf8')).tokens

  assert.match(tokens()[record.id], /^whk_/, 'the secret is in its own file')
  assert.ok(
    !JSON.stringify(automations.read({ workspace })).includes(tokens()[record.id]),
    'no read payload carries the secret',
  )
  assert.equal(
    Math.round(fs.statSync(tokenFile).mode & 0o777),
    0o600,
    'the token file is not world-readable',
  )

  const copied = automations.token({ workspace, id: record.id }).url
  assert.equal(copied, `https://${tokens()[record.id]}@hooks.example.test/automations/${record.id.slice(4)}`)

  /* Rotate is the one-button answer to a leaked URL: the old secret stops being
     the URL the app hands out. */
  const before = tokens()[record.id]
  automations.rotate({ workspace, id: record.id })
  assert.notEqual(tokens()[record.id], before, 'Rotate mints a new secret')

  automations.remove({ workspace, id: record.id })
  assert.equal(tokens()[record.id], undefined, 'a sender holding the old URL has nothing to reach')
})

test('the delivery log keeps five rows and seven days, and never invents one', () => {
  const workspace = fresh()
  const record = save(workspace, USE_CASES[1]).automations[0]
  const at = (daysAgo, minutesAgo = 0) =>
    new Date(Date.now() - daysAgo * 86_400_000 - minutesAgo * 60_000).toISOString()

  /* An old request is dropped on write, so the panel cannot claim last month. */
  automations.recordDelivery({
    workspace,
    id: record.id,
    delivery: { at: at(8), event: 'push', status: 200, ms: 40 },
  })
  assert.deepEqual(automations.readDeliveries({ workspace, id: record.id }).deliveries, [])

  /* Six inside the week: the five newest survive, and a 401 keeps its status —
     that row is the whole reason the panel exists. */
  for (let index = 0; index < 6; index += 1) {
    automations.recordDelivery({
      workspace,
      id: record.id,
      delivery: { at: at(0, 60 - index), event: 'push', status: index === 5 ? 401 : 200, ms: 12 },
    })
  }
  const kept = automations.readDeliveries({ workspace, id: record.id }).deliveries
  assert.equal(kept.length, 5)
  assert.equal(kept.at(-1).status, 401, 'the failing delivery is the one that must not be dropped')

  assert.throws(
    () => automations.recordDelivery({ workspace, id: record.id, delivery: { event: 'push' } }),
    (error) => error.code === 'invalid',
    'a delivery with no time is refused, not stamped with now',
  )
})

test('a machine-bound automation is blocked by the probe, not by the file', () => {
  const workspace = fresh()
  const record = save(workspace, USE_CASES[5], { machine: 'build-box' }).automations[0]

  const silent = automations.read({ workspace, probes: { 'build-box': { state: 'down' } } }).automations[0]
  assert.equal(silent.status, 'active', 'the file still says active')
  assert.equal(silent.blocked, true, 'the row says blocked because the machine is not answering')

  const answering = automations.read({ workspace, probes: { 'build-box': { state: 'ok' } } }).automations[0]
  assert.equal(answering.blocked, false, 'and it stops being blocked the moment the machine answers')

  automations.setStatus({ workspace, id: record.id, status: 'paused' })
  const paused = automations.read({ workspace, probes: { 'build-box': { state: 'down' } } }).automations[0]
  assert.equal(paused.blocked, false, 'a paused automation has no machine to wait for')
})

test('one name, one automation — the rotate confirmation types it back', () => {
  const workspace = fresh()
  save(workspace, USE_CASES[0])

  assert.throws(
    () => save(workspace, USE_CASES[0]),
    (error) => error.code === 'conflict' && /already exists/.test(error.message),
  )
  assert.throws(
    () => save(workspace, USE_CASES[0], { name: ' MORNING BRIEF ' }),
    (error) => error.code === 'conflict',
    'the check is case-insensitive, so two rows cannot read the same',
  )
})
