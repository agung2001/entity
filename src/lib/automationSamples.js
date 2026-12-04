/**
 * The six starting points, each a prompt somebody already writes by hand.
 *
 * One list, two doors: the empty state draws them as the page's first lesson, and
 * the dialog offers the same six behind `Load from a sample…` — because after the
 * first automation exists the empty state is gone, and a starting point you can
 * only reach on a blank page is a starting point you lose on the second day.
 *
 * Applying one pre-fills the form and creates nothing: the dialog still has to be
 * submitted, which is what keeps a sample a starting point rather than a side
 * effect. The entity is left alone — a sample names a job, not who runs it here.
 */
import { outputWord, whenText } from '@/lib/schedule'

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
].map((entry) => ({ ...entry, uses: usesOf(entry) }))

/** The `uses` line is generated from the prefill, so a sample cannot claim a
    schedule it does not carry. */
function usesOf(entry) {
  const head =
    entry.trigger.kind === 'webhook'
      ? `Webhook · ${entry.trigger.events[0]}`
      : `${whenText(entry.trigger).when} ${whenText(entry.trigger).time}`
  return `${head} · ${outputWord(entry.output)}`
}
