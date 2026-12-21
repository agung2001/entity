/**
 * The words Dispatch draws (ENTITY-105): the run row's cell, the dialog's
 * sentence and the receipt — and the rule that keeps the renderer's copy of
 * `dispatchGaps` in step with the store's.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const store = require('../../electron/automations-store.cjs')
const words = import('../../src/lib/dispatch.js')

const SRC = path.join(__dirname, '..', '..', 'src')

test('the renderer names the same gaps the store refuses on', async () => {
  const { dispatchGaps, defaultPick } = await words
  const cases = [
    {},
    { kind: 'code' },
    { kind: 'general', tracker: { project: 'ACME', parentProject: 'DEMO' }, executor: { type: 'entity' } },
    { kind: 'code', tracker: { project: 'ACME', parentProject: 'DEMO' }, executor: { type: 'orca', repo: 'acme/storefront' } },
    { kind: 'code', tracker: { project: 'ACME', parentProject: 'DEMO' }, executor: { type: 'orca' } },
    { kind: 'code', tracker: { project: 'ACME', parentProject: 'DEMO' }, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } },
  ]
  for (const raw of cases) {
    const normal = store.dispatchOf(raw)
    assert.deepEqual(dispatchGaps(normal), store.dispatchGaps(normal), JSON.stringify(raw))
  }
  assert.deepEqual(defaultPick('code'), store.defaultPick('code'))
  assert.deepEqual(defaultPick('general'), store.defaultPick('general'))
})

test('the run row says one of four things, and nothing for a report with no block', async () => {
  const { runCell } = await words
  assert.equal(runCell(null).kind, '')
  assert.equal(runCell({ state: 'none' }).kind, '')
  assert.equal(runCell({ state: 'empty', items: [] }).label, '0 items')
  assert.equal(runCell({ state: 'unreadable', line: 12, why: 'x' }).label, 'unreadable · l.12')
  const items = [{ id: 'F-1' }, { id: 'F-2' }]
  assert.equal(runCell({ state: 'items', items }).label, 'Dispatch 2')
  assert.equal(runCell({ state: 'items', items, dispatch: { auto: { state: 'done', filed: 8, already: 2 }, items: [] } }).note, 'auto-dispatched 8 · 2 already filed')
  assert.equal(runCell({ state: 'items', items, dispatch: { auto: { state: 'done', filed: 1, existing: 2 }, items: [] } }).note, 'auto-dispatched 1 · 2 existing')
  const ambiguous = runCell({ state: 'items', items, dispatch: { auto: { state: 'needs-match', filed: 0, existing: 0, needsMatch: 2, error: 'Needs a match choice' }, items: [] } })
  assert.equal(ambiguous.note, 'auto-dispatched 0 · 2 need a match choice')
  assert.equal(ambiguous.title, 'Needs a match choice')
  const failed = runCell({ state: 'items', items, dispatch: { auto: { state: 'failed' }, items: [] } })
  assert.equal(failed.note, 'auto-dispatch failed')
  assert.equal(failed.retry, true)
  assert.match(runCell({ state: 'items', items, dispatch: { auto: { state: 'over-cap', count: 23, cap: 10 }, items: [] } }).note, /23 over the auto limit of 10/)
})

test('the sentence says what the click writes, and where it stops', async () => {
  const { dispatchSentence, pickWord } = await words
  const base = { tracker: { project: 'ACME' } }
  /* the click writes the issues; the executor is a second verb, so the sentence
     never promises a spawn or a run */
  assert.equal(dispatchSentence({ ...base, executor: { type: 'none' } }, 9), 'Creates 1 parent in ACME + 9 issues in ACME.')
  assert.equal(dispatchSentence({ ...base, executor: { type: 'entity', entity: 'writer' } }, 3), 'Creates 1 parent in ACME + 3 issues in ACME.')
  assert.equal(dispatchSentence({ ...base, executor: { type: 'orca', server: 'build-1', reviewer: 'blake' } }, 1), 'Creates 1 parent in ACME + 1 issue in ACME.')
  assert.doesNotMatch(dispatchSentence(base, 9), /spawns agents|starts 9 runs/)
  assert.equal(dispatchSentence(base, 0), 'Pick at least one item.')
  assert.equal(
    dispatchSentence(base, 1, { existing: 2 }),
    'Reuses 2 existing issues in ACME + creates 1 parent in ACME and 1 new issue.',
  )
  assert.equal(
    dispatchSentence(base, 0, { existing: 2 }),
    'Reuses 2 existing issues in ACME. Creates no parent and files nothing new.',
  )
  assert.equal(
    dispatchSentence(base, 1, { parentKey: 'ACME-1', parentReused: true, existing: 2 }),
    'Reuses 2 existing issues in ACME + links 1 new issue to existing parent ACME-1.',
  )
  assert.match(dispatchSentence(base, 1, { existing: 2, needsChoice: 1 }), /1 needs a match choice/)
  assert.match(dispatchSentence(base, 1, { failed: 1 }), /1 item could not be checked/)
  assert.equal(pickWord(['critical', 'high', 'medium']), 'Critical–Medium')
  assert.equal(pickWord(['high', 'medium']), 'High–Medium')
  assert.equal(pickWord(['critical', 'low']), 'Critical, Low')
})

test('the receipt is one line per write, and a failed line can be retried', async () => {
  const { receiptLines } = await words
  const { lines, retry } = receiptLines({
    parent: { key: 'DEMO-1', title: 'Code audit — 2026-12-10' },
    items: [
      { id: 'F-1', title: 'a', key: 'ACME-1', linked: true },
      { id: 'F-2', title: 'b', key: '', error: 'YouTrack answered 500' },
      { id: 'F-3', title: 'c', already: 'ACME-0' },
    ],
    executor: { type: 'orca', server: 'build-1', state: 'spawned', job: '12' },
  })
  assert.deepEqual(lines.map((line) => line.state), ['ok', 'ok', 'failed', 'ok', 'ok'])
  assert.equal(lines[3].detail, 'already ACME-0')
  assert.equal(lines[4].detail, 'job #12')
  assert.equal(retry, true)

  const reused = receiptLines({
    parent: { skipped: true, why: 'Every picked item already exists — no parent filed.' },
    items: [
      { id: 'F-1', title: 'a', key: 'ACME-2', existingKey: 'ACME-2', match: 'existing', matchWhy: 'repo acme/storefront · src/a.js · title “a”' },
    ],
  })
  assert.equal(reused.lines[0].label, 'No parent filed')
  assert.equal(reused.lines[1].state, 'ok')
  assert.match(reused.lines[1].detail, /^existing ACME-2 · repo acme\/storefront/)
  assert.equal(reused.retry, false)

  const ambiguous = receiptLines({
    parent: { skipped: true },
    items: [{ id: 'F-1', title: 'a', match: 'needs-match', error: 'Needs a match choice — ACME-1, ACME-2 match.' }],
  })
  assert.equal(ambiguous.lines[1].state, 'waiting')
  assert.match(ambiguous.lines[1].detail, /Needs a match choice/)
})

test('the server and PR cells follow the job the server board answered', async () => {
  const { serverCell, executorWord, existingWord } = await words
  assert.equal(existingWord({ existing: 'reuse' }), 'reuse open matches')
  assert.equal(existingWord({ existing: 'ask' }), 'ask before reusing an open issue')
  assert.equal(existingWord({ existing: 'create' }), 'always create new')
  assert.equal(existingWord({}), 'reuse open matches')
  const entry = (executor) => ({ executor: { type: 'orca', server: 'build-1', ...executor } })
  assert.deepEqual(serverCell({ executor: null }, {}), { label: '—', pr: null, title: '' })
  assert.equal(serverCell(entry({ state: 'failed', error: 'build-1 could not be reached over ssh' }), {}).label, 'failed · build-1 could not be reached over ssh')
  assert.equal(serverCell(entry({ state: 'spawned', job: '12' }), { key: 'ACME-1' }).label, 'spawned · job #12')
  const read = entry({ state: 'spawned', job: '12', jobStatus: 'running', clusters: [{ name: 'checkout', issues: ['ACME-1'], status: 'pr-opened', pr: 214 }] })
  assert.deepEqual(serverCell(read, { key: 'ACME-1' }), { label: 'checkout · pr-opened', pr: 214, title: '' })
  assert.equal(serverCell(read, { key: 'ACME-9' }).label, 'job #12 · running', 'an issue no cluster took yet')
  assert.equal(executorWord({ executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }), 'server agents on build-1 · acme/storefront · reviewed by blake')
})

test('the review loop names a stage, a round’s verdict, and the PR cell', async () => {
  const { reviewStage, reviewRunCell, prStageWord } = await words
  assert.deepEqual(reviewStage('needs-review'), { s: 'sleep', label: 'needs review' })
  assert.deepEqual(reviewStage('merge-ready'), { s: 'ok', label: 'merge-ready' })
  assert.deepEqual(reviewStage('needs-human'), { s: 'fail', label: 'needs human' })
  assert.equal(reviewRunCell(null).kind, '')
  assert.equal(reviewRunCell({ number: 213, stage: 'posted', verdict: 'changes-requested', items: 3, round: 1 }).label, '#213 · changes · 3 items')
  assert.equal(reviewRunCell({ number: 211, stage: 'posted', verdict: 'merge-ready', items: 0, round: 2 }).label, '#211 · merge-ready')
  assert.equal(reviewRunCell({ number: 216, stage: 'requeued', round: 1 }).label, '#216 · re-queued')
  assert.equal(reviewRunCell({ number: 214, stage: 'reviewing', round: 2 }).label, '#214 · reviewing r2')
  assert.equal(prStageWord(null, null), '—')
  assert.equal(prStageWord(214, null), '#214')
  assert.equal(prStageWord(214, { stage: 'reviewing', round: 2 }), '#214 · reviewing r2')
  assert.equal(prStageWord(209, { stage: 'needs-human', round: 3 }), '#209 · needs human')
})

test('Output offers the third option, and the page draws Dispatch only from the main process', () => {
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationDialog.vue'), 'utf8')
  const view = fs.readFileSync(path.join(SRC, 'views', 'AutomationView.vue'), 'utf8')
  const sheet = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationDispatchDialog.vue'), 'utf8')
  assert.match(dialog, /form\.output = 'items'/)
  assert.match(dialog, /Write a report with work items/)
  assert.match(view, /runItems\(/, 'the row asks automations.items')
  assert.doesNotMatch(view, /entity-items/, 'the renderer never parses a report')
  /* Dispatch is its own panel: the four facts that decide where a report's items go
     are configuration, and Properties is what the turn does. One panel per
     question, so the split is checked rather than remembered. */
  assert.match(
    view,
    /<section v-if="itemsMode \|\| record\.dispatch" class="panel">[\s\S]*?<span class="t">Dispatch<\/span>/,
    'Dispatch has its own panel, not rows inside Properties',
  )
  assert.match(sheet, /useDialogDismiss\(/)
  assert.match(sheet, /Retry failed lines/)
  assert.match(sheet, /previewDispatch/, 'the dialog reads the match preview')
  assert.match(sheet, /Existing ·/, 'items carry an Existing / New / Needs a match choice label')
  assert.match(sheet, /Create new/, 'a person can force Create new')
  assert.match(sheet, /choicesFor\(/, 'the preview choice is passed to dispatch')
})

test('one dispatch click files the issues, and starting the executor is its own verb', () => {
  const dialog = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationDispatchDialog.vue'), 'utf8')
  /* the click files and stops: no second file-only button, and the one primary verb
     never starts agents on a server by surprise */
  assert.ok(!dialog.includes('File issues only'), 'a second file-only button is the same click twice')
  assert.ok(dialog.includes('send(picked.value, { through: false })'), 'the primary verb writes the issues and stops')
  assert.ok(dialog.includes('startExecutor = () => send('), 'starting the executor is a verb of its own')
  assert.ok(dialog.includes('{ through: true }'), 'and it is the one that starts')
  assert.match(dialog, /Start the agents|Start the runs|Start the executor/)
})

test('the Dispatches panel groups by report and hides the stale ones until asked', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'AutomationView.vue'), 'utf8')
  assert.ok(view.includes('reportGroups'), 'one group per dispatched report')
  assert.ok(view.includes('slice(0, 1)'), 'the newest report alone by default')
  assert.match(view, /older {{ hiddenReports/, 'the rest behind one verb')
  assert.match(view, /const retryable = lines\.filter/, 'auto Retry retries every un-settled line, not only the fresh pick')
})
test('a YouTrack key in the panel is a link to that issue (ENTITY-105)', () => {
  const view = fs.readFileSync(path.join(SRC, 'views', 'AutomationView.vue'), 'utf8')
  assert.ok(view.includes('/issue/'), 'the link is built from the tracker origin and the key')
  assert.ok(view.includes('disp-group'), 'one block per dispatched report')
  assert.ok(view.includes('run-yt-cell'), 'the sub-issue key is a link, and the cell opts out of the stretched row')
  assert.match(view, /target="_blank"/, 'a link opens outside this window')
})
test('one tracker project, picked from YouTrack — no parent project field (ENTITY-105)', () => {
  const sheet = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationDispatchSettings.vue'), 'utf8')
  assert.match(sheet, /data-project-pick/, 'the project is a picker over the tracker')
  assert.doesNotMatch(sheet, /id="dispatch-parent"/, 'the parent project field is gone')
  assert.doesNotMatch(sheet, /parentProject/, 'the sheet never sends a second project key')
  assert.match(sheet, /Existing issues/, 'Properties exposes the existing-issue rule')
  assert.match(sheet, /Reuse open matches/)
  assert.match(sheet, /Always create new/)
})
test('the server agent’s fields are pickers, never typed text (ENTITY-112)', () => {
  const sheet = fs.readFileSync(path.join(SRC, 'components', 'automation', 'AutomationDispatchSettings.vue'), 'utf8')
  /* Server = the ssh hosts Entity already reads; GitHub repository = `orca repo
     list` on that host. A typed `owner/name` failed hours later, on the server. */
  assert.match(sheet, /data-server-pick/, 'the server is a picker over ~/.ssh/config')
  assert.match(sheet, /data-repo-pick/, 'the GitHub repository is a picker over orca repo list')
  assert.doesNotMatch(sheet, /id="dispatch-repo"/, 'the repository is not a text field')
  assert.match(sheet, /automations\.serverRepos|serverRepos\(/, 'the list comes from the main process')
  assert.match(sheet, /Orca not running/, 'a stopped Orca carries a sign in the Local repository field')
})
