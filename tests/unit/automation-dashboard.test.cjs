/**
 * Dashboard output (ENTITY-108): the dashboard rule a run is told, the
 * deterministic read of its `.dashboard` file, the on/off-track arithmetic, the
 * sibling history the artifact page draws, and the summary a shared run leaves.
 *
 * The bugs this pins:
 *
 * - **a guess drawn as a measurement.** A `null` value is "no value" with its
 *   reason; a string or a missing value is `unreadable`, naming the entry, the
 *   path inside the JSON and the line — never a zero.
 * - **direction read backwards.** Churn under its target is on track; MRR under
 *   its target is off track.
 * - **targets configured twice.** Targets are lines in the prompt; the record
 *   stores no KPI sheet, and old `kpi` records read as `dashboard`.
 * - **a shared dashboard that never travels.** What a shared run wrote under
 *   `automations/` is claimed at its exit, so it syncs and draws its trend.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-dashboard-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { parseDashboard, dashboardOfArtifact } = require('../../electron/automation-dashboard.cjs')
const { createSharedRuns } = require('../../electron/automation-shared.cjs')

const firing = import('../../electron/automation-firing.mjs')
const dashLib = import('../../src/lib/dashboard.js')

const sample = (overrides = {}) => ({
  schema: 1,
  title: 'Weekly KPIs',
  period: '2026-W50',
  metrics: [
    { key: 'mrr', label: 'MRR', value: 24100, unit: 'USD', target: 25000, direction: 'up', source: 'Stripe · billing', readAt: '08:04', note: '' },
    { key: 'churn', label: 'Churn rate', value: null, unit: '%', target: 3, direction: 'down', source: 'support connector', note: 'the support connector was not read' },
  ],
  ...overrides,
})
const textOf = (value) => JSON.stringify(value, null, 2)

test('the rule asks for one .dashboard file, never an HTML page, and the prompt keeps the targets', async () => {
  const { DASHBOARD_RULE, noteFor, ARTIFACT_RULE, sharedShelfRule } = await firing
  assert.match(DASHBOARD_RULE, /one `\.dashboard` file/)
  assert.match(DASHBOARD_RULE, /Do \*\*not\*\* write an HTML page/)
  assert.match(DASHBOARD_RULE, /"schema":1/)
  assert.match(DASHBOARD_RULE, /"metrics":\[/)
  assert.match(DASHBOARD_RULE, /`null` with a `note`/)
  assert.match(DASHBOARD_RULE, /never write 0 for unknown/)
  assert.ok(!DASHBOARD_RULE.includes('entity-metrics'), 'the old HTML block is gone')

  const note = noteFor({ output: 'dashboard' })
  assert.equal(note, DASHBOARD_RULE)
  assert.ok(!note.includes(ARTIFACT_RULE), 'a dashboard is not told to write an HTML page')

  const shared = { id: 'aut_team01', name: 'Weekly KPIs!', scope: 'shared', output: 'dashboard' }
  assert.equal(noteFor(shared), `${sharedShelfRule(shared, '.dashboard')}\n\n${DASHBOARD_RULE}`)
  assert.match(sharedShelfRule(shared, '.dashboard'), /automations\/weekly-kpis\/2025-03-12\.dashboard/)
  assert.equal(noteFor({ scope: 'shared', output: 'run_only' }), '')
})

test('a valid file reads every metric; null with a note is an answer', () => {
  const read = parseDashboard(textOf(sample()))
  assert.equal(read.state, 'ok')
  assert.equal(read.title, 'Weekly KPIs')
  assert.equal(read.period, '2026-W50')
  assert.deepEqual(read.metrics[0], {
    key: 'mrr', label: 'MRR', value: 24100, target: 25000, direction: 'up', unit: 'USD', source: 'Stripe · billing', readAt: '08:04', note: '',
  })
  assert.equal(read.metrics[1].value, null)
  assert.equal(read.metrics[1].note, 'the support connector was not read')
})

test('a file that does not read names the entry and the line it failed on', () => {
  const broken = parseDashboard('{\n  "schema": 1,\n  "metrics": [\n    {"key":"mrr","label":"MRR","value":1,"target":2,"direction":"up"},\n    {"key":"a","label":"A","value":2,"target":2,"direction":"up"}\n  ]\n')
  assert.equal(broken.state, 'unreadable')
  assert.ok(broken.line >= 1)
  assert.match(broken.why, /JSON\.parse/)

  const bad = sample()
  bad.metrics[2] = { key: 'reply', label: 'First reply time', value: 'n/a', target: 3, direction: 'down' }
  const text = textOf(bad)
  const read = parseDashboard(text)
  assert.equal(read.state, 'unreadable')
  assert.equal(read.entry, 3)
  assert.equal(
    read.why,
    'metrics[2].value is the text "n/a". Write a number, or null and a note saying why it could not be measured.',
  )
  const keyLine = text.split('\n').findIndex((line) => line.includes('"key": "reply"')) + 1
  assert.equal(read.line, keyLine)

  assert.match(parseDashboard(textOf(sample({ schema: 2 }))).why, /schema is 2/)
  const dup = sample()
  dup.metrics[1] = { ...dup.metrics[1], key: 'mrr' }
  assert.equal(parseDashboard(textOf(dup)).entry, 2)
  assert.match(parseDashboard(textOf(dup)).why, /metrics\[1\]\.key duplicates/)
  const noNote = sample()
  noNote.metrics[1].note = ''
  assert.match(parseDashboard(textOf(noNote)).why, /metrics\[1\]\.value is null with no note/)
  const missingTarget = sample()
  delete missingTarget.metrics[0].target
  assert.match(parseDashboard(textOf(missingTarget)).why, /metrics\[0\]\.target is not a number/)
  const sideways = sample()
  sideways.metrics[0].direction = 'sideways'
  assert.match(parseDashboard(textOf(sideways)).why, /not up or down/)
  assert.match(parseDashboard('[]').why, /not an object/)
  assert.match(parseDashboard(textOf({ schema: 1 })).why, /no metrics list/)
})

test('on track follows the direction, and no value is never zero', async () => {
  const { metricStatus, deltaWord, valueWord, targetWord, formatNumber, metricCounts, periodWord } = await dashLib
  const mrr = { key: 'mrr', label: 'MRR', unit: 'USD', target: 25000, direction: 'up', value: 24100 }
  const churn = { key: 'churn', label: 'Churn', unit: '%', target: 3, direction: 'down', value: 2.8 }
  assert.equal(metricStatus(mrr), 'off')
  assert.equal(metricStatus(churn), 'on')
  assert.equal(metricStatus({ ...mrr, value: 25000 }), 'on')
  assert.equal(metricStatus({ ...churn, value: 3 }), 'on')
  assert.equal(metricStatus({ ...mrr, value: null }), 'none')
  assert.equal(metricStatus({ ...mrr, value: 0 }), 'off', 'zero is a measurement')
  assert.equal(deltaWord(mrr), '900 short')
  assert.equal(deltaWord(churn), '0.2 inside')
  assert.equal(deltaWord({ ...mrr, value: 25000 }), 'exactly on target')
  assert.equal(deltaWord({ ...churn, value: 3.4 }), '0.4 over')
  assert.equal(deltaWord({ ...mrr, value: null }), '')
  assert.equal(valueWord(24100, 'USD'), '24,100 USD')
  assert.equal(valueWord(null, 'USD'), '—')
  assert.equal(targetWord(mrr), '≥ 25,000')
  assert.equal(targetWord(churn), '≤ 3')
  assert.equal(formatNumber(3100), '3,100')
  assert.deepEqual(metricCounts([mrr, churn, { ...mrr, value: null }]), { on: 1, off: 1, none: 1 })
  assert.equal(periodWord('2026-W50'), 'W50')
})

test('the trend reads sibling dashboards, keeps gaps as gaps, and shares one scale with the target', async () => {
  const { chartSeries, sparkline } = await dashLib
  const history = [
    { id: '2026-W49.dashboard', period: '2026-W49', label: 'w49', metrics: [{ key: 'mrr', value: 24000, target: 25000, direction: 'up' }] },
    { id: '2026-W50.dashboard', period: '2026-W50', label: 'w50', metrics: [{ key: 'mrr', value: null, target: 25000, direction: 'up' }] },
  ]
  const series = chartSeries(history, 'mrr')
  assert.deepEqual(series.map((point) => point.value), [24000, null])
  const line = sparkline(series, 25000, { width: 100, height: 20, pad: 0 })
  assert.equal(line.dots.length, 1)
  assert.equal(line.targetY, 0, 'target 25000 is the top of the 24000–25000 scale')
  assert.equal(line.lines.length, 0, 'one point is a dot, not a line')
  assert.equal(sparkline([{ value: null }], 5), null)
  const flat = sparkline([{ value: 5 }, { value: 5 }], null, { width: 10, height: 10, pad: 0 })
  assert.equal(flat.lines.length, 1)
})

test('a kpi record from the previous build reads as dashboard and drops its KPI sheet', () => {
  const workspace = workspaces.create({ label: 'dashboard-legacy' }).id
  const dir = workspaces.workspaceDir(workspace)
  fs.writeFileSync(
    path.join(dir, automations.FILE),
    JSON.stringify({
      schema: 1,
      automations: [{
        id: 'aut_oldkpi1',
        name: 'Old KPI check',
        entity: 'ada',
        prompt: 'Measure.',
        output: 'kpi',
        kpis: [{ key: 'mrr', label: 'MRR', target: 25000 }],
        status: 'active',
        trigger: { kind: 'schedule', time: { kind: 'at', time: '08:00' }, days: { kind: 'every' }, tz: 'UTC' },
        createdAt: '2026-03-01T00:00:00.000Z',
      }],
    }),
  )
  const [record] = automations.read({ workspace }).automations
  assert.equal(record.output, 'dashboard')
  assert.ok(!('kpis' in record))
  assert.throws(
    () => automations.update({ workspace, id: record.id, patch: { output: 'nonsense' } }),
    /not an output/,
  )
})

test('dashboard artifacts join their sibling files as history and skip one that does not read', () => {
  const workspace = workspaces.create({ label: 'dashboard-history' }).id
  const dir = path.join(workspaces.workspaceDir(workspace), 'artifacts', 'automations', 'weekly-kpis')
  fs.mkdirSync(dir, { recursive: true })
  const first = sample({ period: '2026-W49', metrics: [sample().metrics[0]] })
  fs.writeFileSync(path.join(dir, '2026-W49.dashboard'), textOf(first))
  fs.writeFileSync(path.join(dir, '2026-W50.dashboard'), textOf(sample()))
  fs.writeFileSync(path.join(dir, '2026-W48.dashboard'), '{"schema":1,"metrics":[{"key":"mrr"}]}')
  const read = dashboardOfArtifact({ workspace, id: 'automations/weekly-kpis/2026-W50.dashboard' })
  assert.equal(read.state, 'ok')
  assert.equal(read.title, 'Weekly KPIs')
  assert.equal(read.metrics.length, 2)
  assert.deepEqual(read.history.map((file) => file.label), ['w49', 'w50'], 'oldest first, unreadable sibling skipped')

  fs.writeFileSync(path.join(dir, '2026-W51.dashboard'), textOf(sample({ period: '2026-W51', metrics: [{ ...sample().metrics[0], value: 'n/a' }] })))
  const bad = dashboardOfArtifact({ workspace, id: 'automations/weekly-kpis/2026-W51.dashboard' })
  assert.equal(bad.state, 'unreadable')
  assert.equal(bad.entry, 1)
  assert.equal(bad.path, 'automations/weekly-kpis/2026-W51.dashboard')
  assert.match(bad.why, /metrics\[0\]\.value is the text "n\/a"/)
})

/* ── the summary a shared run leaves ──────────────────────────────────── */

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `dashboard-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

test('a shared dashboard run claims its .dashboard file and leaves a summary with what it wrote', async (t) => {
  const workspace = fresh(t)
  const record = automations.create({
    workspace,
    automation: {
      name: 'Weekly KPIs',
      entity: 'ada',
      prompt: 'Measure.',
      output: 'dashboard',
      scope: 'shared',
      trigger: { kind: 'schedule', time: { kind: 'at', time: '08:00' }, days: { kind: 'every' }, tz: 'UTC' },
    },
    actor: { name: 'Avery', email: 'avery@example.test' },
  }).automations[0]

  const root = workspaces.workspaceDir(workspace)
  const startedAt = new Date(Date.now() - 4000).toISOString()
  const file = path.join(root, 'artifacts', 'automations', 'weekly-kpis', '2026-W50.dashboard')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, textOf(sample()))
  const endedAt = new Date().toISOString()

  const run = {
    id: 'run_srv9',
    automation: record.id,
    entity: 'ada',
    status: 'ok',
    startedAt,
    endedAt,
    ms: 4000,
    exitCode: 0,
    stoppedBy: '',
  }
  const runner = {
    read: ({ runId }) => {
      if (runId !== run.id) throw new Error('no such run')
      return run
    },
    list: () => [run],
  }
  const events = []
  const shared = createSharedRuns({ runner, host: true, emit: (event) => events.push(event) })
  const summary = await shared.settle(workspace, run.id)

  assert.equal(summary.state, 'ok')
  assert.equal(summary.where, 'server')
  assert.deepEqual(summary.wrote, ['automations/weekly-kpis/2026-W50.dashboard'])
  const scope = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', '.scope.json'), 'utf8'))
  assert.ok(scope.shared['automations/weekly-kpis/2026-W50.dashboard'], 'the dashboard is claimed, so it travels')
  assert.equal(events[0]?.data?.outcome, 'summary')
  assert.ok(!('kpis' in shared) && !('kpis' in summary), 'no KPI panel or values copy in the summary')

  /* a personal record's run leaves no summary — its log is its history */
  const personal = automations.create({
    workspace,
    automation: { name: 'Mine', entity: 'ada', prompt: 'x', output: 'dashboard', trigger: record.trigger },
  }).automations.find((row) => row.name === 'Mine')
  run.automation = personal.id
  assert.equal(await shared.settle(workspace, run.id), null)
})
