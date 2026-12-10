/**
 * KPI check (ENTITY-108): the metrics rule a run is told, the deterministic read
 * of its `entity-metrics` block, the on/off-track arithmetic, and the summary a
 * shared run leaves for the team.
 *
 * The bugs this pins:
 *
 * - **a guess drawn as a measurement.** A `null` value is "no value" with its
 *   reason; a string or a missing value is `unreadable`, naming the metric and
 *   its line — never a zero.
 * - **direction read backwards.** Churn under its target is on track; MRR under
 *   its target is off track.
 * - **a shared page that never travels.** What a shared run wrote under
 *   `automations/` is claimed in the scope index at its exit, so it syncs.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-kpi-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { parseMetrics, compactMetrics } = require('../../electron/automation-metrics.cjs')
const { createSharedRuns } = require('../../electron/automation-shared.cjs')

const firing = import('../../electron/automation-firing.mjs')
const kpiLib = import('../../src/lib/kpi.js')

const page = (block) => ['<!doctype html>', '<html><body>', '<h1>Week 14</h1>', block, '</body></html>'].join('\n')
const metricsBlock = (json) => `<script type="application/json" id="entity-metrics">${json}</script>`

test('the rule names every target, its unit and which way is better', async () => {
  const { metricsRule, noteFor, ARTIFACT_RULE, sharedShelfRule } = await firing
  const kpis = [
    { key: 'mrr', label: 'MRR', unit: 'USD', target: 25000, direction: 'up' },
    { key: 'churn', label: 'Churn', unit: '%', target: 3, direction: 'down' },
  ]
  const rule = metricsRule(kpis)
  assert.match(rule, /id="entity-metrics"/)
  assert.match(rule, /mrr — MRR \(USD\), target 25000, higher is better/)
  assert.match(rule, /churn — Churn \(%\), target 3, lower is better/)
  assert.match(rule, /"value":null/)
  assert.match(metricsRule([]), /"metrics":\[\]/)

  assert.equal(noteFor({ output: 'kpi', kpis }), `${ARTIFACT_RULE}\n\n${rule}`)
  const shared = { id: 'aut_team01', name: 'Weekly KPIs!', scope: 'shared', output: 'kpi', kpis }
  assert.equal(noteFor(shared), `${ARTIFACT_RULE}\n\n${sharedShelfRule(shared)}\n\n${rule}`)
  assert.match(sharedShelfRule(shared), /automations\/weekly-kpis\//)
  assert.equal(noteFor({ scope: 'shared', output: 'run_only' }), '', 'a run that writes nothing is told nothing')
})

test('a valid block reads every metric; null is an answer with its reason', () => {
  const read = parseMetrics(
    page(
      metricsBlock(
        JSON.stringify({
          schema: 1,
          period: '2026-W14',
          metrics: [
            { key: 'mrr', value: 24100, source: 'billing', note: '' },
            { key: 'churn', value: null, note: 'the billing connector did not answer' },
          ],
        }),
      ),
    ),
  )
  assert.equal(read.state, 'metrics')
  assert.equal(read.period, '2026-W14')
  assert.deepEqual(read.metrics, [
    { key: 'mrr', value: 24100, source: 'billing', note: '' },
    { key: 'churn', value: null, source: '', note: 'the billing connector did not answer' },
  ])
  assert.equal(parseMetrics(page('<p>no block</p>')), null)
})

test('a block that does not read is unreadable, with the line it failed on', () => {
  const broken = parseMetrics(page(metricsBlock('{"schema":1,\n"metrics":[{"key":"mrr","value":1,}]}')))
  assert.equal(broken.state, 'unreadable')
  assert.equal(broken.line, 5, 'the line of the report file JSON.parse stopped on')
  assert.match(broken.why, /JSON\.parse/)

  const text = parseMetrics(page(metricsBlock('{"schema":1,\n"metrics":[\n{"key":"mrr","value":"24,100"}]}')))
  assert.equal(text.state, 'unreadable')
  assert.equal(text.line, 6)
  assert.match(text.why, /metric mrr's value is not a number/)

  const missing = parseMetrics(page(metricsBlock('{"schema":1,"metrics":[{"key":"mrr"}]}')))
  assert.match(missing.why, /has no value/)
  assert.match(parseMetrics(page(metricsBlock('{"schema":2,"metrics":[]}'))).why, /schema is 2/)
  assert.match(
    parseMetrics(page(metricsBlock('{"schema":1,"metrics":[{"key":"a","value":1},{"key":"a","value":2}]}'))).why,
    /two metrics share the key a/,
  )
  assert.match(parseMetrics(page('<script id="entity-metrics">{}</script>')).why, /not type="application\/json"/)
  assert.deepEqual(compactMetrics(broken), { state: 'unreadable', line: 5, why: broken.why, artifact: '' })
  assert.equal(compactMetrics({ state: 'none' }), null)
})

test('on track follows the direction, and no value is never zero', async () => {
  const { kpiStatus, kpiRows, kpiCounts, valueWord, targetWord, keyOf } = await kpiLib
  const mrr = { key: 'mrr', label: 'MRR', unit: 'USD', target: 25000, direction: 'up' }
  const churn = { key: 'churn', label: 'Churn', unit: '%', target: 3, direction: 'down' }
  assert.equal(kpiStatus(mrr, 25000), 'on')
  assert.equal(kpiStatus(mrr, 24999), 'off')
  assert.equal(kpiStatus(churn, 3), 'on')
  assert.equal(kpiStatus(churn, 2.1), 'on')
  assert.equal(kpiStatus(churn, 3.4), 'off')
  assert.equal(kpiStatus(mrr, null), 'none')
  assert.equal(kpiStatus(mrr, 0), 'off', 'zero is a measurement')
  assert.equal(kpiStatus(mrr, NaN), 'none')
  assert.equal(valueWord(null, 'USD'), '—')
  assert.equal(valueWord(24100, 'USD'), '24,100 USD')
  assert.equal(targetWord(churn), '≤ 3 %')
  assert.equal(keyOf('Churn rate (monthly)'), 'churn-rate-monthly')
  assert.equal(keyOf('2nd signups'), 'nd-signups')

  const runs = [
    { runId: 'r3', at: '2026-03-21T08:00:00Z', state: 'ok', read: 'metrics', values: [{ key: 'mrr', value: 26000 }, { key: 'churn', value: null, note: 'billing was down' }] },
    { runId: 'r2', at: '2026-03-14T08:00:00Z', state: 'ok', read: 'unreadable', line: 12, why: 'JSON.parse stopped', values: [] },
    { runId: 'r1', at: '2026-03-07T08:00:00Z', state: 'ok', read: 'metrics', values: [{ key: 'mrr', value: 24000 }, { key: 'churn', value: 2.5 }] },
  ]
  const [mrrRow, churnRow] = kpiRows([mrr, churn], runs)
  assert.deepEqual(mrrRow.series.map((point) => point.value), [24000, null, 26000], 'oldest on the left, a gap stays a gap')
  assert.equal(mrrRow.latest, 26000)
  assert.equal(mrrRow.status, 'on')
  assert.match(mrrRow.series[1].why, /l\.12/)
  assert.equal(churnRow.latest, null)
  assert.equal(churnRow.status, 'none')
  assert.equal(churnRow.why, 'billing was down')
  assert.deepEqual(kpiCounts([mrrRow, churnRow]), { on: 1, off: 0, none: 1 })
  assert.equal(kpiRows([mrr], [])[0].why, 'no run has measured it yet')
  assert.equal(kpiRows([mrr], [{ runId: 'x', at: 'z', state: 'ok', read: 'none' }])[0].why, 'the run wrote no entity-metrics block')
})

test('the sparkline shares one scale with the target and breaks at a gap', async () => {
  const { sparkline } = await kpiLib
  const line = sparkline([{ value: 1 }, { value: null }, { value: 3 }, { value: 4 }], 2, { width: 100, height: 20, pad: 0 })
  assert.equal(line.lines.length, 1, 'the lone point before the gap is a dot, not a line')
  assert.equal(line.dots.length, 3)
  assert.equal(line.targetY, 13.33, 'target 2 on a 1–4 scale, a third of the way up')
  assert.equal(sparkline([{ value: null }], 5), null)
  const flat = sparkline([{ value: 5 }, { value: 5 }], null, { width: 10, height: 10, pad: 0 })
  assert.equal(flat.targetY, null)
  assert.equal(flat.lines.length, 1)
})

/* ── the summary a shared run leaves ──────────────────────────────────── */

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `kpi-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

test('a shared run settles a summary: its result, the pages it wrote (claimed), and its values', async (t) => {
  const workspace = fresh(t)
  const record = automations.create({
    workspace,
    automation: {
      name: 'Weekly KPIs',
      entity: 'ada',
      prompt: 'Measure.',
      output: 'kpi',
      scope: 'shared',
      kpis: [{ key: 'mrr', label: 'MRR', unit: 'USD', target: 25000 }],
      trigger: { kind: 'schedule', time: { kind: 'at', time: '08:00' }, days: { kind: 'every' }, tz: 'UTC' },
    },
    actor: { name: 'Avery', email: 'avery@example.test' },
  }).automations[0]

  const root = workspaces.workspaceDir(workspace)
  const startedAt = new Date(Date.now() - 4000).toISOString()
  const report = path.join(root, 'artifacts', 'automations', 'weekly-kpis', '2026-03-21.html')
  fs.mkdirSync(path.dirname(report), { recursive: true })
  fs.writeFileSync(report, page(metricsBlock('{"schema":1,"period":"2026-W12","metrics":[{"key":"mrr","value":26000,"source":"billing"}]}')))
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
  assert.deepEqual(summary.wrote, ['automations/weekly-kpis/2026-03-21.html'])
  assert.equal(summary.metrics.state, 'metrics')
  assert.deepEqual(summary.metrics.metrics, [{ key: 'mrr', value: 26000, source: 'billing', note: '' }])
  const scope = JSON.parse(fs.readFileSync(path.join(root, 'artifacts', '.scope.json'), 'utf8'))
  assert.ok(scope.shared['automations/weekly-kpis/2026-03-21.html'], 'the page is claimed, so it travels')
  assert.equal(events[0]?.data?.outcome, 'summary')

  /* the panel's read: the values come from the team's summaries */
  const kpis = await shared.kpis({ workspace, automation: record.id })
  assert.equal(kpis.runs.length, 1)
  assert.equal(kpis.runs[0].read, 'metrics')
  assert.equal(kpis.runs[0].period, '2026-W12')
  assert.deepEqual(kpis.runs[0].values.map((value) => value.value), [26000])

  /* a personal record's run leaves no summary — its log is its history */
  const personal = automations.create({
    workspace,
    automation: { name: 'Mine', entity: 'ada', prompt: 'x', trigger: record.trigger },
  }).automations.find((row) => row.name === 'Mine')
  run.automation = personal.id
  assert.equal(await shared.settle(workspace, run.id), null)
})
