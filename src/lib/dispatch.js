/**
 * The words Dispatch draws (ENTITY-105) — the run row's cell, the dialog's one
 * sentence, the receipt's lines — derived from what the main process answered.
 *
 * Nothing here decides anything the main process did not: whether a run *has*
 * items is `automations.items`; whether a line was written is `dispatches.json`.
 * This file only turns those answers into the few words a row has room for, so the
 * row, the dialog and the panel cannot word one fact three ways.
 */

export const PRIORITIES = ['critical', 'high', 'medium', 'low', 'info']
export const PRIORITY_WORDS = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Info' }

/** The default pick when a person confirms a kind — the same rule the store writes. */
export const defaultPick = (kind) => (kind === 'code' ? ['critical', 'high', 'medium'] : ['high', 'medium'])

/**
 * What is still missing before a dispatch can act without asking — a copy of
 * `dispatchGaps` in `electron/automations-store.cjs`, kept in step by this
 * comment and by `tests/unit/automation-dispatch-words.test.cjs`, for the same
 * reason `triggerOf` is copied: that file is CommonJS and this one is not.
 */
export function dispatchGaps(dispatch) {
  const gaps = []
  if (!dispatch?.kind) gaps.push('confirm Code or General')
  if (!dispatch?.tracker?.project) gaps.push('pick the project the issues go to')
  const executor = dispatch?.executor || {}
  if (executor.type === 'entity' && !executor.entity) gaps.push('pick the entity that runs the items')
  if (executor.type === 'orca' && !executor.server) gaps.push('name the server (an ssh host)')
  if (executor.type === 'orca' && !executor.repo) gaps.push('name the GitHub repository')
  if (executor.type === 'orca' && !executor.reviewer) gaps.push('pick the reviewer entity')
  if (!dispatch?.pick?.length) gaps.push('choose the default pick')
  return gaps
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** `Code work` · `General work` · `not confirmed`. */
export const kindWord = (dispatch) =>
  dispatch?.kind === 'code' ? 'Code work' : dispatch?.kind === 'general' ? 'General work' : 'not confirmed'

/** The rule for issues already open in the tracker, in words. */
export function existingWord(dispatch) {
  const rule = dispatch?.existing || 'reuse'
  if (rule === 'ask') return 'ask before reusing an open issue'
  if (rule === 'create') return 'always create new'
  return 'reuse open matches'
}

/** Where the items go after the tracker, in words. */
export function executorWord(dispatch) {
  const executor = dispatch?.executor || {}
  if (executor.type === 'entity') return `a run per item on ${executor.entity || 'an entity'}`
  if (executor.type === 'orca') {
    return `server agents on ${executor.server || 'no server'} · ${executor.repo || 'no repository'} · reviewed by ${executor.reviewer || 'nobody yet'}`
  }
  return 'nobody — the issues wait for a person'
}

/** `Critical–Medium` for the ticked ladder, or the list when it has a gap. */
export function pickWord(pick) {
  const ticked = PRIORITIES.filter((p) => (pick || []).includes(p))
  if (!ticked.length) return 'none'
  const first = PRIORITIES.indexOf(ticked[0])
  const contiguous = ticked.every((p, index) => PRIORITIES.indexOf(p) === first + index)
  if (contiguous && ticked.length > 1) return `${PRIORITY_WORDS[ticked[0]]}–${PRIORITY_WORDS[ticked.at(-1)]}`
  return ticked.map((p) => PRIORITY_WORDS[p]).join(', ')
}

/**
 * The dialog's one sentence: what the click writes or reuses. **Issues only,
 * always** — the executor is a second, explicit verb on the receipt (`Start the
 * agents`), because a click that silently started agents on a server was a
 * surprise with a bill. `Reuses 2 existing issues in ACME + creates 1 parent in
 * ACME and 1 new issue.` or all-existing `Reuses 2 existing issues in ACME.
 * Creates no parent and files nothing new.`
 *
 * The parent needs no second project: it is filed in the same project as the
 * issues (the chosen one), because a sub-issue is related to it by key and the
 * backend creates it on the first click. A person picks one project, not two.
 */
export function dispatchSentence(
  dispatch,
  count,
  { parentExists = false, existing = 0, needsChoice = 0, failed = 0, parentReused = false, parentKey = '' } = {},
) {
  const tracker = dispatch?.tracker || {}
  const project = tracker.project || '—'
  const fresh = Number(count) || 0
  const reuse = Number(existing) || 0
  const needs = Number(needsChoice) || 0
  const errors = Number(failed) || 0
  if (!fresh && !reuse && !needs && !errors) return 'Pick at least one item.'
  if (!reuse && !needs && !errors) {
    const parent = parentExists ? 'Links them to the parent already filed' : `Creates 1 parent in ${project}`
    const issues = `${plural(fresh, 'issue')} in ${project}`
    return parentExists ? `Files ${issues}. ${parent}.` : `${parent} + ${issues}.`
  }
  const freshBit = parentExists
    ? `files ${plural(fresh, 'new issue')} in ${project} under the parent already filed`
    : parentReused
      ? `links ${plural(fresh, 'new issue')} to existing parent ${parentKey || 'already filed'}`
      : `creates 1 parent in ${project} and ${plural(fresh, 'new issue')}`
  const reuseBit = `Reuses ${plural(reuse, 'existing issue')} in ${project}`
  let sentence = ''
  if (reuse && fresh) sentence = `${reuseBit} + ${parentReused || parentExists ? freshBit : freshBit.replace(/^creates/, 'creates')}`
  else if (reuse) sentence = `${reuseBit}. Creates no parent and files nothing new.`
  else if (fresh) {
    sentence = parentExists
      ? `Files ${plural(fresh, 'issue')} in ${project}. Links them to the parent already filed.`
      : `Creates 1 parent in ${project} + ${plural(fresh, 'issue')} in ${project}.`
  }
  if (sentence && !sentence.endsWith('.')) sentence += '.'
  const notes = []
  if (needs) notes.push(`${needs} ${needs === 1 ? 'needs' : 'need'} a match choice`)
  if (errors) notes.push(`${plural(errors, 'item')} could not be checked — nothing will be written for ${errors === 1 ? 'it' : 'them'}`)
  if (notes.length) sentence += ` ${notes.join(' · ')}.`
  return sentence.trim()
}

/** The items a kind's default pick ticks in one report. */
export const pickedIn = (items, pick) => (items || []).filter((item) => (pick || []).includes(item.priority)).map((item) => item.id)

/**
 * What the run row's Wrote cell says beside the report — one of the four outcomes
 * of the rule, plus the auto dispatch's own receipt when there is one.
 * `{ kind: 'dispatch' | 'empty' | 'unreadable' | '', label, note, title }`.
 */
export function runCell(read) {
  if (!read) return { kind: '' }
  if (read.state === 'empty') return { kind: 'empty', label: '0 items', title: 'The report says the run found nothing to do.' }
  if (read.state === 'unreadable') {
    return { kind: 'unreadable', label: `unreadable · l.${read.line}`, title: read.why || 'The items block could not be read.' }
  }
  if (read.state !== 'items') return { kind: '' }
  const count = read.items?.length || 0
  const auto = read.dispatch?.auto
  const filed = (read.dispatch?.items || []).filter((line) => line.key && line.linked).length
  const cell = { kind: 'dispatch', label: `Dispatch ${count}`, note: '', title: `Dispatch the ${plural(count, 'item')} this report names` }
  const existing = auto?.existing ?? auto?.already ?? 0
  const needsMatch = auto?.needsMatch || 0
  if (auto?.state === 'over-cap') cell.note = `${auto.count} over the auto limit of ${auto.cap}`
  else if (auto?.state === 'failed') cell.note = 'auto-dispatch failed'
  else if (auto?.state === 'needs-match') {
    cell.note = `auto-dispatched ${auto.filed || 0}${existing ? ` · ${existing} existing` : ''} · ${needsMatch} ${needsMatch === 1 ? 'needs' : 'need'} a match choice`
    cell.title = auto.error || cell.title
  } else if (auto?.state === 'done') {
    if (auto.existing !== undefined) {
      cell.note = `auto-dispatched ${auto.filed}${auto.existing ? ` · ${auto.existing} existing` : ''}${needsMatch ? ` · ${needsMatch} needs a match choice` : ''}`
    } else {
      cell.note = `auto-dispatched ${auto.filed}${auto.already ? ` · ${auto.already} already filed` : ''}`
    }
  } else if (filed) cell.note = `${filed} filed`
  cell.retry = auto?.state === 'failed'
  return cell
}

/**
 * The Server and PR cells of one dispatched item on the code executor (ENTITY-111):
 * the cluster the server's job put the item's issue in, and the pull request that
 * cluster opened — read back by Refresh. Before the job is read it is the spawn's
 * own state. `{ label, pr, title }`; `pr` is a number or `null`.
 */
export function serverCell(entry, line) {
  const exec = entry?.executor
  if (!exec || exec.type !== 'orca') return { label: '—', pr: null, title: '' }
  const title = exec.readError || exec.error || ''
  if (exec.state === 'failed') return { label: `failed · ${exec.error || 'the spawn failed'}`, pr: null, title }
  if (exec.state !== 'spawned') return { label: exec.state || '—', pr: null, title }
  const cluster = (exec.clusters || []).find((row) => (row.issues || []).includes(line?.key))
  if (cluster) return { label: `${cluster.name} · ${cluster.status || 'queued'}`, pr: cluster.pr || null, title: cluster.error || title }
  if (exec.jobStatus) return { label: `job #${exec.job} · ${exec.jobStatus}`, pr: null, title }
  return { label: `spawned · job #${exec.job}`, pr: null, title }
}

/**
 * The receipt: one line per write, in the order they were made. A failed line
 * carries its cause; `retry` is true when any line can be written again.
 */
export function receiptLines(entry) {
  if (!entry) return { lines: [], retry: false }
  const lines = []
  const parent = entry.parent || {}
  if (parent.skipped && !parent.key) {
    lines.push({
      id: 'parent',
      label: 'No parent filed',
      state: 'ok',
      detail: parent.why || 'Every picked item already exists.',
    })
  } else {
    lines.push({
      id: 'parent',
      label: parent.title || (parent.reused ? `Existing parent ${parent.key || ''}`.trim() : 'The parent issue'),
      state: parent.key ? 'ok' : parent.error ? 'failed' : 'waiting',
      detail: parent.key || parent.error || 'not written',
    })
  }
  for (const line of entry.items || []) {
    if (line.match === 'existing' || line.existingKey) {
      const key = line.existingKey || line.key
      const ok = Boolean(key && !line.error)
      const extra = line.matchWhy ? ` · ${line.matchWhy}` : ''
      const skipped = line.linkSkipped ? ` · link skipped (${line.linkSkipped})` : ''
      lines.push({
        id: line.id,
        label: `${line.id} · ${line.title}`,
        state: ok ? 'ok' : line.error ? 'failed' : 'waiting',
        detail: ok ? `existing ${key}${extra}${skipped}` : line.error || 'not written',
      })
    } else if (line.already) {
      lines.push({ id: line.id, label: `${line.id} · ${line.title}`, state: 'ok', detail: `already ${line.already}` })
      continue
    } else if (line.match === 'needs-match') {
      lines.push({
        id: line.id,
        label: `${line.id} · ${line.title}`,
        state: 'waiting',
        detail: line.error || 'Needs a match choice — pick an existing issue or choose Create new.',
      })
    } else {
      const ok = Boolean(line.key && line.linked && !line.error)
      lines.push({
        id: line.id,
        label: `${line.id} · ${line.title}`,
        state: ok ? 'ok' : line.error ? 'failed' : 'waiting',
        detail: ok ? `${line.key}${line.priorityNote ? ` · ${line.priorityNote}` : ''}` : line.error || (parent.key ? 'not written' : 'waits for the parent'),
      })
    }
    const exec = line.executor
    if (exec?.type === 'entity') {
      const reused = exec.state === 'reused'
      lines.push({
        id: `${line.id}:run`,
        label: `run on ${exec.entity}`,
        state: exec.state === 'failed' ? 'failed' : exec.state === 'ok' || reused ? 'ok' : 'waiting',
        detail: exec.state === 'failed' ? exec.error || 'the run failed' : reused ? exec.detail || 'existing issue — not started' : exec.state,
      })
    }
  }
  if (entry.executor?.type === 'orca') {
    lines.push({
      id: 'spawn',
      label: `spawn on ${entry.executor.server}`,
      state: entry.executor.state === 'spawned' ? 'ok' : entry.executor.state === 'failed' ? 'failed' : 'waiting',
      detail: entry.executor.state === 'spawned' ? `job #${entry.executor.job}` : entry.executor.error || entry.executor.state,
    })
  }
  return { lines, retry: lines.some((line) => line.state === 'failed') }
}

/* ── the review loop (ENTITY-111) ─────────────────────────────────────
   A pull request's stage is its `orca:*` label; these words only name it. */

/** The stage chip: `{ s, label }` for `.state[data-s]`. */
export function reviewStage(stage) {
  const words = {
    'needs-review': ['sleep', 'needs review'],
    reviewing: ['live', 'reviewing'],
    'changes-requested': ['testing', 'changes requested'],
    revising: ['testing', 'revising'],
    'merge-ready': ['ok', 'merge-ready'],
    'needs-human': ['fail', 'needs human'],
    'video-ready': ['sleep', 'video ready'],
  }
  const [s, label] = words[stage] || ['sleep', stage || 'no label']
  return { s, label }
}

const VERDICT_WORDS = { 'merge-ready': 'merge-ready', 'changes-requested': 'changes', 'needs-human': 'needs human' }

/**
 * The Wrote cell of a review round's run: the verdict Entity posted, or why it
 * posted none. `round` is the loop's line for that run.
 */
export function reviewRunCell(round) {
  if (!round?.number) return { kind: '' }
  const pr = `#${round.number}`
  if (round.stage === 'posted' && round.verdict) {
    const items = round.items ? ` · ${round.items} ${round.items === 1 ? 'item' : 'items'}` : ''
    return { kind: 'review', label: `${pr} · ${VERDICT_WORDS[round.verdict] || round.verdict}${items}`, title: `Round ${round.round}: the verdict Entity posted on ${pr}` }
  }
  if (round.stage === 'requeued') return { kind: 'review', label: `${pr} · re-queued`, title: 'Nothing was posted; the pull request went back to needs review' }
  return { kind: 'review', label: `${pr} · reviewing r${round.round || 1}`, title: `Round ${round.round || 1} is running` }
}

/** The Dispatches PR cell with the review stage beside the number. */
export function prStageWord(number, row) {
  if (!number) return '—'
  if (!row) return `#${number}`
  const stage = reviewStage(row.stage).label
  return `#${number} · ${row.stage === 'reviewing' ? `reviewing r${row.round}` : stage}`
}
