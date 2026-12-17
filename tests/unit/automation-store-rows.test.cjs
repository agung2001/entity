/**
 * The store never loses a row it cannot read, and never writes a webhook without
 * a secret.
 *
 * - **ENTITY-96.** A hand-edited row with `25:00` in it used to vanish from the
 *   read without a word, and the next write rewrote the file from the filtered
 *   list — the same silent loss the file-level guard exists to prevent, one level
 *   down. The row must survive every write and be named on the read.
 * - **ENTITY-97.** A schedule switched to a webhook through `automations.update`
 *   got a URL and a `tokenRef` but no entry in the token file, so `Copy` answered
 *   `missing` on a record that looked finished.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-rows-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')

let seq = 0
const fresh = () => workspaces.create({ label: `rows-${(seq += 1)}` }).id
const fileOf = (workspace) => path.join(workspaces.workspaceDir(workspace), automations.FILE)
const onDisk = (workspace) => JSON.parse(fs.readFileSync(fileOf(workspace), 'utf8')).automations

const daily = { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'UTC' }

test('a row the store cannot read is reported, and survives the next write', () => {
  const workspace = fresh()
  const bad = {
    id: 'aut_bbb222',
    name: 'Half written',
    entity: 'ada',
    prompt: 'p',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '25:00' }, days: { kind: 'every' } },
  }
  fs.writeFileSync(
    fileOf(workspace),
    JSON.stringify({
      schema: 1,
      automations: [{ id: 'aut_aaa111', name: 'Keep me', entity: 'ada', prompt: 'p', trigger: daily }, bad],
    }),
  )

  const first = automations.read({ workspace })
  assert.deepEqual(first.automations.map((row) => row.name), ['Keep me'])
  assert.deepEqual(first.unreadable, [
    { row: 2, id: 'aut_bbb222', name: 'Half written', why: 'its trigger cannot fire' },
  ])

  const answer = automations.create({
    workspace,
    automation: { name: 'Another', entity: 'ada', prompt: 'p', trigger: daily },
  })
  assert.equal(answer.unreadable.length, 1, 'still named after the write')
  const rows = onDisk(workspace)
  assert.deepEqual(
    rows.find((row) => row.id === 'aut_bbb222'),
    bad,
    'the bad row is on disk exactly as it was written',
  )
  assert.equal(rows.length, 3)

  /* every write path goes through the same writer */
  const keep = answer.automations.find((row) => row.name === 'Keep me')
  automations.setStatus({ workspace, id: keep.id, status: 'paused' })
  automations.update({ workspace, id: keep.id, patch: { prompt: 'q' } })
  automations.remove({ workspace, id: answer.automations.find((row) => row.name === 'Another').id })
  assert.ok(onDisk(workspace).some((row) => row.id === 'aut_bbb222'))

  /* fixed by hand, it reads again */
  const fixed = onDisk(workspace).map((row) =>
    row.id === 'aut_bbb222' ? { ...row, trigger: { ...row.trigger, time: { kind: 'at', time: '05:00' } } } : row,
  )
  fs.writeFileSync(fileOf(workspace), JSON.stringify({ schema: 1, automations: fixed }))
  const healed = automations.read({ workspace })
  assert.equal(healed.unreadable.length, 0)
  assert.ok(healed.automations.some((row) => row.name === 'Half written'))
})

test('a schedule switched to a webhook through update gets a token Copy can hand out', () => {
  const workspace = fresh()
  const created = automations.create({
    workspace,
    automation: { name: 'Switch me', entity: 'ada', prompt: 'p', trigger: daily },
  }).automations[0]

  const updated = automations
    .update({ workspace, id: created.id, patch: { trigger: { kind: 'webhook', events: ['push'] } } })
    .automations.find((row) => row.id === created.id)
  assert.equal(updated.trigger.kind, 'webhook')
  assert.equal(updated.trigger.tokenRef, `${automations.TOKEN_FILE}#${created.id}`)

  const { url } = automations.token({ workspace, id: created.id })
  assert.match(url, /^https:\/\/whk_[^@]+@hooks\.example\.test\/automations\//)

  /* an events edit afterwards keeps the same secret: senders already hold it */
  automations.update({ workspace, id: created.id, patch: { trigger: { kind: 'webhook', events: ['push', 'issue.created'] } } })
  assert.equal(automations.token({ workspace, id: created.id }).url, url)
})

test('the scheduler receipt is read back, and an old file without it loads unchanged', () => {
  const workspace = fresh()
  const created = automations.create({
    workspace,
    automation: { name: 'Clocked', entity: 'ada', prompt: 'p', trigger: daily },
  }).automations[0]
  assert.equal(created.lastFiring, null)

  const after = automations
    .fired({
      workspace,
      id: created.id,
      firing: { occurrence: '2026-03-04T07:00:00.000Z', outcome: 'started', runId: 'run_1' },
      lastRun: { runId: 'run_1', at: '2026-03-04T07:00:12.000Z', caughtUpFrom: '' },
    })
    .automations[0]
  assert.equal(after.lastFiring.occurrence, '2026-03-04T07:00:00.000Z')
  assert.equal(after.lastRun.runId, 'run_1')

  /* a window settling the same run without the receipt keeps the one on file */
  automations.fired({
    workspace,
    id: created.id,
    firing: { occurrence: '2026-03-05T07:00:00.000Z', outcome: 'started', runId: 'run_2' },
    lastRun: { runId: 'run_2', at: '2026-03-05T09:00:00.000Z', caughtUpFrom: '2026-03-05T07:00:00.000Z' },
  })
  const settled = automations.ran({ workspace, id: created.id, lastRun: { runId: 'run_2', at: '2026-03-05T09:00:00.000Z', ms: 900 } })
    .automations[0]
  assert.equal(settled.lastRun.caughtUpFrom, '2026-03-05T07:00:00.000Z')
  assert.equal(settled.lastRun.ms, 900)
})

test('flexible triggers normalise in the store copy, with legacy shapes upgraded', () => {
  const multi = {
    kind: 'schedule',
    time: { kind: 'at', times: ['17:00', '07:00', '07:00'] },
    days: { kind: 'every' },
    tz: 'UTC',
  }
  const canonical = {
    kind: 'schedule',
    time: { kind: 'at', times: ['07:00', '17:00'] },
    days: { kind: 'every' },
    tz: 'UTC',
  }
  assert.deepEqual(automations.triggerOf(multi), canonical)
  assert.deepEqual(
    automations.triggerOf({
      kind: 'schedule',
      time: { kind: 'at', time: '07:00' },
      days: { kind: 'every' },
      tz: 'UTC',
    }),
    { kind: 'schedule', time: { kind: 'at', times: ['07:00'] }, days: { kind: 'every' }, tz: 'UTC' },
  )
  assert.deepEqual(
    automations.triggerOf({
      kind: 'schedule',
      time: { kind: 'every', minutes: 15 },
      days: { kind: 'every' },
      tz: 'UTC',
    }),
    { kind: 'schedule', time: { kind: 'every', minutes: 15 }, days: { kind: 'every' }, tz: 'UTC' },
  )
  assert.deepEqual(
    automations.triggerOf({
      kind: 'schedule',
      time: { kind: 'every', hours: 6 },
      days: { kind: 'weekly', daysOfWeek: [1, 3] },
      tz: 'UTC',
    }).time,
    { kind: 'every', minutes: 360 },
    'legacy hours upgrade to minutes and an interval is always daily',
  )
  for (const time of [
    { kind: 'at', times: [] },
    { kind: 'at', times: ['07:00', '25:00'] },
    { kind: 'at', times: Array.from({ length: 25 }, (_, i) => `${String(i % 24).padStart(2, '0')}:00`) },
    { kind: 'every', minutes: 5 },
    { kind: 'every', minutes: 1441 },
  ]) {
    assert.equal(
      automations.triggerOf({ kind: 'schedule', time, days: { kind: 'every' }, tz: 'UTC' }),
      null,
      JSON.stringify(time),
    )
  }
})
