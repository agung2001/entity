/**
 * The Orca review contract (ENTITY-111) against the real thing.
 *
 * `tests/fixtures/orca-contract.json` is what the Orca scripts' own `orca_common.py` and
 * `orca_review.py` returned for invented inputs — the encoder, the markers, the
 * meta line, the Test Plan section, and five whole verdict comments. A server's
 * revise loop reads exactly these bytes, so every case here is byte-equal or the
 * test fails: "close enough" is a reviser that sees a round with no items.
 */
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const contract = require('../../electron/orca-contract.cjs')

const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'orca-contract.json'), 'utf8'))

test('data= is the same bytes Python writes: padded, URL-safe, ASCII JSON', () => {
  for (const row of FIXTURE.data) {
    assert.equal(contract.pythonJson(row.value), row.json, 'json.dumps(separators=(",",":"))')
    assert.equal(contract.encodeData(row.value), row.encoded, 'base64.urlsafe_b64encode')
    assert.deepEqual(contract.decodeData(row.encoded), row.value, 'and it reads back')
  }
  const padded = FIXTURE.data.find((row) => row.encoded.endsWith('='))
  assert.ok(padded, 'the fixture holds a padded value, the case Node’s base64url gets wrong')
})

test('decodeData answers null for anything that is not a data= value', () => {
  for (const bad of ['', 'not base64!', 'abc', '%%%', Buffer.from('{oops').toString('base64')]) {
    assert.equal(contract.decodeData(bad), null, bad)
  }
  assert.deepEqual(contract.decodeData(contract.encodeData({ a: 1 }).replace(/=+$/, '')), { a: 1 }, 'unpadded still reads')
})

test('slugify cuts where Python cuts', () => {
  for (const row of FIXTURE.slugify) assert.equal(contract.slugify(row.text), row.slug, row.text)
  assert.equal(contract.slugify('!!!'), '', 'Python raises here; the port answers empty')
})

test('readMeta reads the last orca-meta line, validates the key and the issue ids', () => {
  for (const row of FIXTURE.meta) assert.deepEqual(contract.readMeta(row.body), row.meta, row.body.slice(0, 40))
})

test('markers come back in comment order with every attribute', () => {
  const { comments } = FIXTURE.markers
  const strip = (list) => list.map((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith('_'))))
  for (const kind of ['review', 'revise', 'claim']) {
    assert.deepEqual(strip(contract.markers(comments, kind)), FIXTURE.markers[kind], kind)
  }
  const [review] = contract.markers(comments, 'review')
  assert.equal(review._id, 2)
  assert.deepEqual(contract.decodeData(review.data), { items: [{ id: 'R1-1', kind: 'test', text: 'x' }], failed_tests: ['T1'] })
})

test('the Test Plan section is the one orca-review hands the reviewer', () => {
  for (const row of FIXTURE.sections) assert.equal(contract.extractSection(row.body, 'Test Plan'), row.section, row.body.slice(0, 30))
})

test('five verdict comments are byte-identical to orca_review.py post', () => {
  for (const row of FIXTURE.comments) {
    const raw = contract.buildItems(row.result, row.ci_failing, row.conflict)
    const items = contract.numberItems(raw, row.round)
    assert.deepEqual(items, row.items, `items, round ${row.round}`)
    const [verdict, reason] = contract.decide(row.result, items, row.round, contract.MAX_ROUNDS)
    assert.equal(verdict, row.verdict)
    assert.equal(reason, row.reason)
    const body = contract.renderComment({
      round: row.round,
      result: row.result,
      verdict,
      reason,
      items,
      ciFailing: row.ci_failing,
      ciPending: row.ci_pending,
      mergeState: row.merge_state,
      profile: row.profile,
    })
    assert.equal(body, row.body, `comment, ${row.verdict} round ${row.round}`)
  }
})

test('the verdict table: setup, blocking items, the round limit, manual tests', () => {
  const pass = { sha: 'a', tests: [{ id: 'T1', status: 'pass' }] }
  assert.equal(contract.decide(pass, [], 1)[0], 'merge-ready')
  assert.equal(contract.decide({ ...pass, setup: { status: 'fail' } }, [], 1)[0], 'needs-human')
  assert.equal(contract.decide(pass, [['R1-1', 'test', 'x']], 2)[0], 'changes-requested')
  assert.equal(contract.decide(pass, [['R3-1', 'test', 'x']], 3)[0], 'needs-human', 'round 3 hands over')
  assert.equal(contract.decide({ sha: 'a', tests: [{ status: 'manual' }] }, [], 1)[0], 'needs-human')
})

test('a claim locks the PR only while it is fresh and the label is reviewing', () => {
  const now = 1_765_700_000
  const comments = [{ body: contract.claimBody({ round: 2, sha: 'f'.repeat(40), at: now - 600 }) }]
  assert.match(comments[0].body, /^🔎 Orca review round 2 started on `fffffff`\.\n<!-- orca-claim role=review round=2 sha=f{40} at=\d+ -->$/)
  assert.equal(contract.lastClaimAge(comments, 'review', now), 600)
  assert.equal(contract.freshClaimAge(comments, 'review', 'orca:reviewing', 'orca:reviewing', 120, now), 600)
  assert.equal(contract.freshClaimAge(comments, 'review', 'orca:needs-review', 'orca:reviewing', 120, now), null)
  assert.equal(contract.freshClaimAge(comments, 'review', 'orca:reviewing', 'orca:reviewing', 5, now), null, 'stale after 5 minutes')
})

test('prContext carries what the reviewer needs, rounds counted from the markers', () => {
  const { comments } = FIXTURE.markers
  const ctx = contract.prContext({
    repo: 'acme/storefront',
    pr: {
      number: 214,
      title: 'ACME-161: keep the coupon on reload',
      html_url: 'https://github.com/acme/storefront/pull/214',
      state: 'open',
      body: FIXTURE.sections[0].body,
      labels: [{ name: 'orca:needs-review' }, { name: 'bug' }],
      head: { ref: 'checkout-coupons', sha: 'b'.repeat(40) },
      base: { ref: 'main', sha: 'c'.repeat(40) },
    },
    comments,
    files: [{ filename: 'src/cart.ts', status: 'modified', changes: 12 }],
  })
  assert.equal(ctx.round, 2)
  assert.equal(ctx.label, 'orca:needs-review')
  assert.deepEqual(ctx.issue_ids, ['ACME-161'])
  assert.equal(ctx.test_plan, FIXTURE.sections[0].section)
  assert.equal(ctx.previous_review.verdict, 'changes-requested')
  assert.deepEqual(ctx.last_revision.data.items[0], { id: 'R1-1', status: 'fixed', note: 'done' })
})

test('CI failing and pending come from check runs and statuses alike', () => {
  const ci = contract.ciStatusOf(
    { check_runs: [{ name: 'lint', status: 'completed', conclusion: 'failure' }, { name: 'e2e', status: 'in_progress' }, { name: 'unit', status: 'completed', conclusion: 'skipped' }] },
    { statuses: [{ context: 'deploy', state: 'pending' }, { context: 'legacy', state: 'error' }] },
  )
  assert.deepEqual(ci, { failing: ['lint', 'legacy'], pending: ['e2e', 'deploy'] })
})

test('the labels are the contract’s seven, one state name each', () => {
  assert.equal(Object.keys(contract.LABELS).length, 7)
  assert.equal(contract.STATES['needs-review'], 'orca:needs-review')
  assert.equal(contract.STATES['merge-ready'], 'orca:merge-ready')
  assert.equal(contract.VERSION, 1)
})
