/**
 * The starting points, each a prompt somebody already writes by hand — the six
 * first jobs, then one per kind of output the feature grew: a report with work
 * items, a Threads post, a run that happens once, and a dashboard the team shares.
 *
 * One list, two doors: the empty state draws them as the page's first lesson, and
 * the dialog offers the same list behind `Load from a sample…` — because after the
 * first automation exists the empty state is gone, and a starting point you can
 * only reach on a blank page is a starting point you lose on the second day.
 *
 * Applying one pre-fills the form and creates nothing: the dialog still has to be
 * submitted, which is what keeps a sample a starting point rather than a side
 * effect. The entity is left alone — a sample names a job, not who runs it here.
 */
import { dayIn, outputWord, timeZoneName, whenText } from '@/lib/schedule'

export const SAMPLES = [
  {
    name: 'Morning brief',
    entity: '',
    icon: '📝',
    output: 'artifact',
    summary: 'Read the connectors that changed overnight and write the two-minute version.',
    prompt:
      '1. Read every connector that changed since the last run.\n2. Write a two-minute brief: what moved, what broke, what needs a decision today.\n3. Save it as artifacts/briefs/<date>.html and link the three source rows underneath.\n4. If nothing moved, write one line saying so — do not pad it.',
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '07:00' },
      days: { kind: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] },
    },
  },
  {
    name: 'Pull request triage',
    entity: '',
    icon: '🧠',
    output: 'run_only',
    summary: 'When a pull request opens, read the diff, label it, and say who should review it.',
    prompt:
      '1. Read the diff of the pull request named in the payload.\n2. Label it from what changed, not from the title.\n3. Name the person who last touched the files it changes.\n4. Answer in one comment; do not approve and do not request changes.',
    trigger: { kind: 'webhook', events: ['pull_request.opened'] },
  },
  {
    name: 'Release notes draft',
    entity: '',
    icon: '🚀',
    output: 'artifact',
    summary: "Collect everything merged since the last tag and write the notes in the changelog's voice.",
    prompt:
      "1. Collect everything merged since the last tag.\n2. Write the notes in the changelog's voice: what changed for a person first, then what changed under it.\n3. Save them as artifacts/releases/<tag>.html.\n4. Leave the version number to a person — that is the decision this run does not make.",
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '16:30' },
      days: { kind: 'weekly', daysOfWeek: [5] },
    },
  },
  {
    name: 'Stale entity sweep',
    entity: '',
    icon: '🫧',
    output: 'run_only',
    summary: 'Find entities nobody has opened in 30 days and list them, with what each one was for.',
    prompt:
      '1. Find the entities nobody has opened in 30 days.\n2. List each one with what it was for, in its own words.\n3. Do not edit, merge or delete anything — the list is the whole output.',
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '18:00' },
      days: { kind: 'every' },
    },
  },
  {
    name: 'Connector health report',
    entity: '',
    icon: '🔬',
    output: 'artifact',
    summary: 'Probe every connector and write the one that is failing, with the error it returns.',
    prompt:
      '1. Probe every connector that is installed in this workspace.\n2. Write the one that is failing, with the error it returns and the row that shows it.\n3. If every one answers, write one line saying so.\n4. Save it as artifacts/health/<date>.html.',
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '06:00' },
      days: { kind: 'every' },
    },
  },
  {
    name: 'Weekly ops digest',
    entity: '',
    icon: '⚙️',
    output: 'run_only',
    summary: "Summarise the week's runs, what failed, and how much each harness cost.",
    prompt:
      "1. Read this week's runs.\n2. Summarise what ran, what failed and how much each harness cost.\n3. Name the one automation whose failures would matter next week.\n4. Keep it under a screen.",
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '09:00' },
      days: { kind: 'weekly', daysOfWeek: [1] },
    },
  },
  {
    name: 'Content audit',
    entity: '',
    icon: '🔎',
    output: 'items',
    summary: "Audit last week's published pieces and list each fix as a work item — Dispatch files them in the tracker.",
    prompt:
      '1. Read every piece published in the last seven days.\n2. Check each one for a broken link, a stale price or date, a missing image description and a buried offer.\n3. List each fix as one work item: a title a person can act on, why it matters, and how to tell it is done.\n4. Rank them: High for anything a reader sees first, Low for polish.',
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '08:00' },
      days: { kind: 'weekly', daysOfWeek: [1] },
    },
  },
  {
    name: 'Threads tip',
    entity: '',
    icon: '🧵',
    output: 'post',
    /* the account is this workspace's to pick; review first is the safe default */
    post: { account: '', mode: 'review' },
    summary: 'Write one practical tip from what the week taught us; it waits in the Outbox until someone presses Publish.',
    prompt:
      "1. Read this week's runs, briefs and notes.\n2. Pick the one thing a small team could use tomorrow.\n3. Write it as a post of at most 500 characters — or a chain of two — with one number you measured and no hashtags.\n4. Say on the page why this tip, and where the number came from.",
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '09:00' },
      days: { kind: 'weekly', daysOfWeek: [1, 3, 5] },
    },
  },
  {
    name: 'Pre-release check',
    entity: '',
    icon: '🧹',
    output: 'artifact',
    summary: 'Runs once, a week from today: read what is about to ship and write what must be fixed first.',
    prompt:
      '1. Read everything merged since the last release.\n2. Run the checks the project already has and note every failure with its command.\n3. Write what must be fixed before the release, what can wait, and what changed for a person using it.\n4. Save it as artifacts/releases/pre-release-<date>.html.',
    /* a distance, not a date: `samplePrefill` turns it into a day when the sample is used */
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '10:00' },
      days: { kind: 'once', inDays: 7 },
    },
  },
  {
    name: 'Weekly KPI check',
    entity: '',
    icon: '📊',
    output: 'dashboard',
    scope: 'shared',
    summary: 'Every Monday, for the whole workspace: write the week’s numbers as a dashboard Entity draws — on track, off track, or no value and why.',
    prompt:
      "1. Read this week's orders, revenue and returns from the connected sources.\n2. Measure three KPIs: weekly orders, target at least 40 — revenue in USD, target at least 3,200 — return rate in %, target at most 4.0.\n3. Write artifacts/automations/weekly-kpi-check/<week>.dashboard with one entry per KPI: the value, the target you measured it against, and where the number came from. No layout, no prose — Entity draws the page.\n4. If a connector did not answer, write null and say what would be needed. Never write 0 for unknown.\n5. Nothing else. Do not write an HTML page.",
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '08:00' },
      days: { kind: 'weekly', daysOfWeek: [1] },
    },
  },
].map((entry) => ({ ...entry, uses: usesOf(entry) }))

/** The `uses` line is generated from the prefill, so a sample cannot claim a
    schedule it does not carry. */
function usesOf(entry) {
  const head =
    entry.trigger.kind === 'webhook'
      ? `Webhook · ${entry.trigger.events[0]}`
      : entry.trigger.days.kind === 'once'
        ? `Once · ${entry.trigger.days.inDays} days after you use it, ${entry.trigger.time.time}`
        : `${whenText(entry.trigger).when} ${whenText(entry.trigger).time}`
  const scope = entry.scope === 'shared' ? ' · for the workspace' : ''
  return `${head} · ${outputWord(entry.output)}${scope}`
}

/**
 * A sample as the dialog's seed. A once-trigger names a distance (`inDays`), not a
 * date that would be behind us next month, so the day is worked out the moment
 * the sample is used, in the zone the record will be saved in.
 */
export function samplePrefill(sample, now = Date.now()) {
  const days = sample?.trigger?.days
  if (days?.kind !== 'once') return sample
  const tz = timeZoneName()
  const date = dayIn(now + (days.inDays || 1) * 86_400_000, tz)
  return { ...sample, trigger: { ...sample.trigger, days: { kind: 'once', date }, tz } }
}
