/**
 * The four samples added for the kinds of output the feature grew (docs rows
 * 07–10): each is a record the store accepts exactly as the dialog writes it from
 * the sample. `automation-usecases.test.cjs` keeps the first six.
 *
 * `src/lib/automationSamples.js` imports through the `@/` alias, which plain node
 * cannot resolve, so the sample file is read as text for the facts a drift would
 * break, and the records are written the way the dialog writes them.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-samples-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'lib', 'automationSamples.js'), 'utf8')
const workspace = workspaces.create({ label: 'samples-kinds' }).id

/** A day a week ahead, as `samplePrefill` works it out. */
const weekAhead = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)

const ROWS = [
  {
    name: 'Content audit',
    output: 'items',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '08:00' }, days: { kind: 'weekly', daysOfWeek: [1] } },
  },
  {
    name: 'Threads tip',
    output: 'post',
    /* the dialog asks for the account; the sample leaves it empty on purpose */
    post: { account: 'avery', mode: 'review' },
    trigger: { kind: 'schedule', time: { kind: 'at', time: '09:00' }, days: { kind: 'weekly', daysOfWeek: [1, 3, 5] } },
  },
  {
    name: 'Pre-release check',
    output: 'artifact',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '10:00' }, days: { kind: 'once', date: weekAhead }, tz: 'UTC' },
  },
  {
    name: 'Team KPI check',
    output: 'kpi',
    scope: 'shared',
    kpis: [
      { key: 'weekly_orders', label: 'Weekly orders', unit: 'orders', target: 40, direction: 'up' },
      { key: 'revenue', label: 'Revenue', unit: 'USD', target: 3200, direction: 'up' },
      { key: 'return_rate', label: 'Return rate', unit: '%', target: 4, direction: 'down' },
    ],
    trigger: { kind: 'schedule', time: { kind: 'at', time: '08:00' }, days: { kind: 'weekly', daysOfWeek: [1] } },
  },
]

test('the sample file still carries one sample per new kind of output', () => {
  for (const row of ROWS) assert.ok(SOURCE.includes(`name: '${row.name}'`), `${row.name} is a sample`)
  assert.match(SOURCE, /output: 'items'/)
  assert.match(SOURCE, /output: 'post',\s+\/\*[^]*?\*\/\s+post: \{ account: '', mode: 'review' \}/)
  assert.match(SOURCE, /days: \{ kind: 'once', inDays: 7 \}/)
  assert.match(SOURCE, /output: 'kpi',\s+scope: 'shared',\s+kpis: \[/)
  assert.match(SOURCE, /export function samplePrefill/)
})

test('each new sample is a record the store accepts, with its kind intact', () => {
  for (const row of ROWS) {
    const answer = automations.create({
      workspace,
      automation: { entity: 'writer', prompt: `Do the ${row.name.toLowerCase()} job.`, createdBy: 'Ada', ...row },
    })
    const record = answer.automations.find((entry) => entry.name === row.name)
    assert.ok(record, `${row.name} was saved`)
    assert.equal(record.output, row.output, `${row.name} keeps its output`)
    assert.equal(record.trigger.days.kind, row.trigger.days.kind, `${row.name} keeps its days`)
    if (row.post) assert.deepEqual({ account: record.post.account, mode: record.post.mode }, row.post)
    if (row.scope) assert.equal(record.scope, 'shared', `${row.name} is the workspace's`)
    if (row.kpis) {
      assert.deepEqual(record.kpis.map((kpi) => [kpi.key, kpi.target, kpi.direction]), row.kpis.map((kpi) => [kpi.key, kpi.target, kpi.direction]))
    }
    if (row.trigger.days.kind === 'once') assert.equal(record.trigger.days.date, weekAhead)
  }
})

test('a Threads sample without an account is refused, so the dialog must ask for one', () => {
  assert.throws(
    () => automations.create({ workspace, automation: { ...ROWS[1], name: 'Threads tip 2', entity: 'writer', prompt: 'x', post: { account: '', mode: 'review' } } }),
    /needs an account/,
  )
})
