/**
 * The Orca review contract (ENTITY-111), spoken byte for byte.
 *
 * orca-board's servers and the laptop that reviews never call each other: they
 * meet on GitHub, through the `orca:*` labels on a pull request and the HTML
 * comment markers in its comments. The servers' revise loop reads the newest
 * `orca-review` marker and does not care who wrote it — so Entity can take the
 * laptop's place without a change on the servers, **as long as what it writes is
 * exactly what `orca_review.py` writes.** This file is that agreement, and
 * nothing else: no network, no git, no clock it is not handed.
 *
 * The source is the Orca scripts' `orca-contract.json` (version 1) and the
 * functions of `orca_common.py` / `orca_review.py` named beside each port below.
 * `tests/unit/orca-contract.test.cjs` checks every port against output the real
 * Python produced once (`tests/fixtures/orca-contract.json`), so a drift is a
 * failing test, not a server that silently stops revising.
 *
 * Three details are easy to get wrong and each breaks the server:
 *
 * - **`data=` is padded.** `base64.urlsafe_b64encode` keeps `=`; Node's
 *   `base64url` drops it, and Python's `urlsafe_b64decode` then refuses the
 *   marker — the reviser sees a round with no items.
 * - **`data=` is ASCII JSON.** `json.dumps` escapes every character outside
 *   space…`~` as `\uXXXX` (lower-case hex, surrogate pairs above U+FFFF);
 *   `JSON.stringify` writes them raw. Same object, different bytes.
 * - **Cells print like Python.** The comment is rendered with `str()`: a missing
 *   value is `None`, not `undefined` or an empty cell.
 */

const VERSION = 1

/* `labels` — the order is the pipeline's, and a PR carries one of them at a time */
const LABELS = {
  'orca:needs-review': { color: 'fbca04', description: 'Waiting for orca-review (local)' },
  'orca:reviewing': { color: '1d76db', description: 'orca-review in progress' },
  'orca:changes-requested': { color: 'd93f0b', description: 'Waiting for orca-revise (server)' },
  'orca:revising': { color: '5319e7', description: 'orca-revise in progress' },
  'orca:video-ready': { color: 'c2e0c6', description: 'Tutorial video ready for a human to watch (no AI review)' },
  'orca:merge-ready': { color: '0e8a16', description: 'Reviewed and ready for a human to merge' },
  'orca:needs-human': { color: 'b60205', description: 'Blocked: needs a human decision or manual test' },
}
/* `STATES` in orca_common: the short name after `orca:` → the label */
const STATES = Object.fromEntries(Object.keys(LABELS).map((name) => [name.split(':')[1], name]))
const MAX_ROUNDS = 3
const STALE_MINUTES = 120
const META_FIELDS = ['key', 'parent', 'cluster', 'branch', 'issues', 'server', 'kind']
const VIDEO_KIND = 'video'

const MARKER_SOURCE = '<!--\\s*orca-(review|revise|claim|meta)\\s+([^>]*?)\\s*-->'
const META_RE = /^[ \t]*<!--[ \t]*orca-meta[ \t]+([^>\n]*?)[ \t]*-->[ \t]*$/gm
const ISSUE_ID_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g
const KEY_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const KEY_MAX_LENGTH = 48

/* ── data= (orca_common.encode_data / decode_data) ───────────────────── */

/** `json.dumps(obj, separators=(",", ":"))` — compact, `ensure_ascii`. */
function pythonJson(value) {
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/** `base64.urlsafe_b64encode(pythonJson(obj))`, padding kept. */
function encodeData(value) {
  return Buffer.from(pythonJson(value), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
}

/** The object a `data=` holds, or `null` when it is not one (Python's answer too). */
function decodeData(text) {
  const raw = String(text || '')
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(raw) || raw.replace(/=+$/, '').length % 4 === 1) return null
  try {
    return JSON.parse(Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
  } catch {
    return null
  }
}

/* ── markers (orca_common.parse_marker / markers / read_meta) ────────── */

/** `key=value` pairs of a marker's attributes; a word without `=` is ignored. */
function parseMarker(attrs) {
  const out = {}
  for (const word of String(attrs || '').split(/\s+/)) {
    const at = word.indexOf('=')
    if (at > 0) out[word.slice(0, at)] = word.slice(at + 1)
  }
  return out
}

/**
 * Every `orca-<kind>` marker in comment order, each with its comment: `_body`,
 * `_created` and `_id` are the fields `orca_common.markers` adds.
 */
function markers(comments, kind) {
  const found = []
  for (const comment of Array.isArray(comments) ? comments : []) {
    const body = String(comment?.body || '')
    for (const match of body.matchAll(new RegExp(MARKER_SOURCE, 'g'))) {
      if (match[1] !== kind) continue
      found.push({ ...parseMarker(match[2]), _body: body, _created: comment?.created_at || null, _id: comment?.id ?? null })
    }
  }
  return found
}

/** The PR body's last `orca-meta` line; missing fields are `''`. The body is untrusted. */
function readMeta(body) {
  const meta = Object.fromEntries(META_FIELDS.map((field) => [field, '']))
  const found = [...String(body || '').matchAll(META_RE)]
  if (!found.length) return meta
  const attrs = parseMarker(found[found.length - 1][1])
  for (const field of META_FIELDS) meta[field] = attrs[field] || ''
  if (!validKey(meta.key)) meta.key = ''
  meta.issues = (meta.issues.match(ISSUE_ID_RE) || []).join(',')
  return meta
}

const validKey = (key) => Boolean(key) && key.length <= KEY_MAX_LENGTH && KEY_RE.test(key)

/**
 * `orca_common.slugify` — runs of `[^a-z0-9]` become `-`, cut at `max` on a `-`
 * boundary. Python raises on an empty slug; this answers `''` and the caller says why.
 */
function slugify(text, max = KEY_MAX_LENGTH) {
  let slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (slug.length > max) {
    let cut = slug.slice(0, max)
    if (slug[max] !== '-' && cut.includes('-')) cut = cut.slice(0, cut.lastIndexOf('-'))
    slug = cut.replace(/^-+|-+$/g, '')
  }
  return slug
}

/** `orca_common.pr_key` — the meta key when valid, else the branch slug. */
const prKey = (pr) => {
  const key = readMeta(pr?.body).key
  return validKey(key) ? key : slugify(pr?.head?.ref)
}

/** The PR's `orca:*` label, or `null`. */
function currentState(pr) {
  for (const label of pr?.labels || []) {
    const name = typeof label === 'string' ? label : label?.name
    if (Object.hasOwn(LABELS, name)) return name
  }
  return null
}

/* ── claims (post_claim / last_claim_age / fresh_claim_age) ──────────── */

/** The claim comment `orca_review.py sync` posts when a round starts. */
function claimBody({ round, sha, at }) {
  return [
    `🔎 Orca review round ${round} started on \`${String(sha).slice(0, 7)}\`.`,
    `<!-- orca-claim role=review round=${round} sha=${sha} at=${Math.floor(Number(at))} -->`,
  ].join('\n')
}

/** Seconds since the newest claim of `role`, or `null` when there is none. */
function lastClaimAge(comments, role, nowSec) {
  const claims = markers(comments, 'claim').filter((claim) => claim.role === role)
  if (!claims.length) return null
  return nowSec - Number(claims[claims.length - 1].at || 0)
}

/** A claim that still locks the PR: the label is the active one and the claim is fresh. */
function freshClaimAge(comments, role, label, activeLabel, staleMinutes, nowSec) {
  if (label !== activeLabel) return null
  const age = lastClaimAge(comments, role, nowSec)
  return age !== null && age < staleMinutes * 60 ? age : null
}

/* ── Python's str(), for the comment ─────────────────────────────────── */

function pyStr(value) {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (Array.isArray(value)) return `[${value.map(pyRepr).join(', ')}]`
  if (typeof value === 'object') return `{${Object.entries(value).map(([k, v]) => `${pyRepr(k)}: ${pyRepr(v)}`).join(', ')}}`
  return String(value)
}
const pyRepr = (value) => (typeof value === 'string' ? `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` : pyStr(value))

/** `dict.get(key, fallback)` — the fallback only when the key is absent. */
const get = (object, key, fallback = null) => (object && Object.hasOwn(object, key) ? object[key] : fallback)

/* ── the verdict (orca_review.build_items / decide) ──────────────────── */

const STATUS_ICON = { pass: '✅', fail: '❌', manual: '⚠️', skip: '⏭️', done: '✅', partial: '🟡', missing: '❌' }
const icon = (status) => (Object.hasOwn(STATUS_ICON, status) ? STATUS_ICON[status] : status)

/** Every blocking problem as `[kind, text]`, in the order the reviser answers them. */
function buildItems(result, ciFailing = [], conflict = false) {
  const items = []
  if (get(get(result, 'setup', {}), 'status') === 'fail') {
    items.push(['setup', `App setup failed: ${pyStr(get(result.setup, 'detail', ''))}`])
  }
  for (const check of get(result, 'checks', []) || []) {
    if (get(check, 'status') === 'fail') items.push(['check', `\`${pyStr(check.name)}\` fails: ${pyStr(get(check, 'detail', ''))}`])
  }
  for (const t of get(result, 'tests', []) || []) {
    if (get(t, 'status') === 'fail') {
      items.push(['test', `Test ${pyStr(get(t, 'id', ''))} "${pyStr(get(t, 'scenario', ''))}" fails: ${pyStr(get(t, 'notes', ''))}`])
    }
  }
  for (const cov of get(result, 'coverage', []) || []) {
    if (['partial', 'missing'].includes(get(cov, 'status'))) {
      items.push(['coverage', `${pyStr(cov.issue)} is ${pyStr(cov.status)}: ${pyStr(get(cov, 'notes', ''))}`])
    }
  }
  for (const f of get(result, 'findings', []) || []) {
    if (['P0', 'P1'].includes(get(f, 'severity'))) {
      const loc = get(f, 'file') ? `${pyStr(get(f, 'file'))}:${pyStr(get(f, 'line'))}` : ''
      items.push(['finding', `[${pyStr(f.severity)}] ${loc} ${pyStr(get(f, 'title', ''))} → ${pyStr(get(f, 'fix', ''))}`.trim()])
    }
  }
  for (const name of ciFailing) items.push(['ci', `CI check \`${name}\` is failing`])
  if (conflict) items.push(['conflict', 'Branch conflicts with the base branch; merge the base branch and resolve'])
  return items
}

/** Ids `R<round>-<n>`, in order: `[[id, kind, text], …]`. */
const numberItems = (raw, round) => raw.map(([kind, text], i) => [`R${round}-${i + 1}`, kind, text])

/** The verdict and its reason. The model never chooses it; this table does. */
function decide(result, items, round, maxRounds = MAX_ROUNDS) {
  if (get(get(result, 'setup', {}), 'status') === 'fail') {
    return ['needs-human', 'The app could not be set up locally, so nothing could be tested.']
  }
  if (items.length) {
    if (round >= maxRounds) return ['needs-human', `Still failing after ${round} review rounds.`]
    return ['changes-requested', `${items.length} item(s) must be fixed.`]
  }
  if ((get(result, 'tests', []) || []).some((t) => get(t, 'status') === 'manual')) {
    return ['needs-human', 'Automated checks pass; some scenarios need a human to test them.']
  }
  return ['merge-ready', 'All checks, tests and coverage pass with no P0/P1 findings.']
}

/* ── the comment (orca_review.table / render_comment) ────────────────── */

function table(headers, rows) {
  if (!rows.length) return '_none_\n'
  const out = [`| ${headers.join(' | ')} |`, `|${'---|'.repeat(headers.length)}`]
  for (const row of rows) out.push(`| ${row.map((cell) => pyStr(cell).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`)
  return `${out.join('\n')}\n`
}

const HEADS = { 'merge-ready': '✅ MERGE READY', 'changes-requested': '❌ CHANGES REQUESTED', 'needs-human': '🙋 NEEDS HUMAN' }

/**
 * The verdict comment, exactly as `orca_review.py post` writes it, ending in the
 * `orca-review` marker the reviser reads.
 */
function renderComment({ round, result, verdict, reason, items, ciFailing = [], ciPending = [], mergeState, profile = null }) {
  const sha = String(result.sha)
  const checks =
    (get(result, 'checks', []) || []).map((c) => `${pyStr(c.name)} ${pyStr(icon(get(c, 'status')))}`).join(' · ') || '_none_'
  const ci = !ciFailing.length && !ciPending.length ? '✅' : ciFailing.length ? `❌ ${ciFailing.join(', ')}` : '⏳ pending'
  const tests = get(result, 'tests', []) || []
  const lines = [
    `## 🤖 Orca Review — Round ${round} · \`${sha.slice(0, 7)}\` · ${HEADS[verdict]}`,
    '',
    `**Verdict:** ${reason}`,
    '',
    `**Profile:** \`${pyStr(get(result, 'profile', get(profile || {}, 'type', 'unknown')))}\` · ` +
      `**Checks:** ${checks} · **CI:** ${ci} · **Mergeable:** ${mergeState}`,
    '',
    '### Manual tests',
    table(
      ['#', 'Scenario', 'Result', 'Notes', 'Evidence'],
      tests.map((t) => [get(t, 'id', ''), get(t, 'scenario', ''), icon(get(t, 'status')), get(t, 'notes', ''), get(t, 'evidence', '')]),
    ),
    '### Issue coverage',
    table(
      ['Issue', 'Status', 'Notes'],
      (get(result, 'coverage', []) || []).map((c) => [get(c, 'issue'), icon(get(c, 'status')), get(c, 'notes', '')]),
    ),
    '### Code review',
    table(
      ['Sev', 'Location', 'Problem', 'Suggested fix'],
      (get(result, 'findings', []) || []).map((f) => [
        get(f, 'severity'),
        get(f, 'file') ? `\`${pyStr(get(f, 'file'))}:${pyStr(get(f, 'line'))}\`` : '',
        get(f, 'title', ''),
        get(f, 'fix', ''),
      ]),
    ),
  ]
  if (items.length) lines.push('### To fix', '', ...items.map(([id, , text]) => `- [ ] **${id}** ${text}`), '')
  const manual = tests.filter((t) => get(t, 'status') === 'manual')
  if (manual.length) {
    lines.push('### Please test manually', '', ...manual.map((t) => `- [ ] ${pyStr(get(t, 'scenario'))}: ${pyStr(get(t, 'notes', ''))}`), '')
  }
  if (get(result, 'summary')) lines.push('### Summary', '', pyStr(result.summary), '')
  const data = {
    items: items.map(([id, kind, text]) => ({ id, kind, text })),
    failed_tests: tests.filter((t) => get(t, 'status') === 'fail').map((t) => get(t, 'id')),
  }
  lines.push(`<!-- orca-review round=${round} sha=${sha} verdict=${verdict} data=${encodeData(data)} -->`)
  return lines.join('\n')
}

/* ── the round's context (orca_review.pr_context) ────────────────────── */

/** `## Test Plan` (any depth ≥ 2) up to the next `## ` heading — `extract_section`. */
function extractSection(body, title) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`^##+\\s*${escaped}\\s*$([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'im').exec(String(body || ''))
  return match ? match[1].trim() : null
}

/**
 * What the reviewer is told about the round: the same fields `context` prints,
 * from the PR, its comments and its files as GitHub returns them.
 */
function prContext({ repo, pr, comments, files }) {
  const reviews = markers(comments, 'review')
  const revisions = markers(comments, 'revise')
  const lastReview = reviews[reviews.length - 1]
  const lastRevise = revisions[revisions.length - 1]
  const text = `${pr.title}\n${pr.body || ''}`
  return {
    repo,
    number: pr.number,
    title: pr.title,
    url: pr.html_url,
    state: pr.state,
    draft: pr.draft === true,
    label: currentState(pr),
    head: { ref: pr.head?.ref, sha: pr.head?.sha },
    base: { ref: pr.base?.ref, sha: pr.base?.sha },
    round: reviews.length + 1,
    max_rounds: MAX_ROUNDS,
    issue_ids: [...new Set(text.match(ISSUE_ID_RE) || [])].sort(),
    test_plan: extractSection(pr.body, 'Test Plan'),
    body: pr.body || '',
    changed_files: (files || []).map((f) => ({ file: f.filename, status: f.status, changes: f.changes })),
    previous_review: lastReview
      ? { round: Number(lastReview.round || 0), sha: lastReview.sha, verdict: lastReview.verdict, data: decodeData(lastReview.data) }
      : null,
    last_revision: lastRevise
      ? { round: Number(lastRevise.round || 0), sha: lastRevise.sha, data: decodeData(lastRevise.data) }
      : null,
  }
}

/** `ci_status` — failing and pending names from check runs and commit statuses. */
function ciStatusOf(checkRuns, statuses) {
  const failing = []
  const pending = []
  for (const run of checkRuns?.check_runs || []) {
    if (run.status !== 'completed') pending.push(run.name)
    else if (!['success', 'neutral', 'skipped'].includes(run.conclusion)) failing.push(run.name)
  }
  for (const status of statuses?.statuses || []) {
    if (status.state === 'pending') pending.push(status.context)
    else if (['failure', 'error'].includes(status.state)) failing.push(status.context)
  }
  return { failing, pending }
}

module.exports = {
  VERSION,
  LABELS,
  STATES,
  MAX_ROUNDS,
  STALE_MINUTES,
  META_FIELDS,
  VIDEO_KIND,
  pythonJson,
  encodeData,
  decodeData,
  parseMarker,
  markers,
  readMeta,
  validKey,
  slugify,
  prKey,
  currentState,
  claimBody,
  lastClaimAge,
  freshClaimAge,
  pyStr,
  buildItems,
  numberItems,
  decide,
  table,
  renderComment,
  extractSection,
  prContext,
  ciStatusOf,
}
