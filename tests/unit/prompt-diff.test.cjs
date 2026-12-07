/**
 * The confirmation step of an enhance: previous prompt vs enhanced, site by site.
 *
 * What this pins is the thing the dialog must not get wrong — that a rewrite of
 * one line is reported as one changed site with its context, not as the whole
 * prompt twice. A diff that says "everything changed" when one sentence moved is
 * worse than no diff: the person stops reading it and applies blind.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const diff = import('../../src/lib/promptDiff.js')

const lines = (...list) => list.join('\n')

test('a rewrite of one line is one site, with its context', async () => {
  const { promptDiff } = await diff
  const before = lines('Read every connector.', 'Write a brief.', 'Save it as briefs/<date>.md.', 'If nothing moved, say so.')
  const after = lines('Read every connector.', 'Write a two-minute brief.', 'Save it as briefs/<date>.html.', 'If nothing moved, say so.')

  const answer = promptDiff(before, after)
  assert.deepEqual(answer.stats, { added: 2, removed: 2, same: 2 })
  assert.equal(answer.changed, true)
  assert.equal(answer.sites.length, 1, 'two adjacent edits are one place to look')
  assert.deepEqual(
    answer.sites[0].rows.filter((row) => row.kind !== 'same').map((row) => `${row.kind}:${row.text}`),
    [
      /* the block is read as "what went, then what came": every removal before
         every addition, which is how a person re-reads a replaced paragraph */
      'del:Write a brief.',
      'del:Save it as briefs/<date>.md.',
      'add:Write a two-minute brief.',
      'add:Save it as briefs/<date>.html.',
    ],
  )
  assert.equal(answer.sites[0].line, 1, 'the site opens on the line above the first change')
})

test('two changes far apart are two sites, and the unchanged middle is not printed', async () => {
  const { promptDiff } = await diff
  const before = lines('one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten')
  const after = lines('ONE', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'TEN')

  const answer = promptDiff(before, after)
  assert.equal(answer.sites.length, 2)
  assert.deepEqual(
    answer.sites.map((site) => site.rows.map((row) => row.text)),
    [
      ['one', 'ONE', 'two', 'three'],
      ['eight', 'nine', 'ten', 'TEN'],
    ],
  )
  assert.equal(answer.sites[1].line, 8)
})

test('an unchanged prompt is no site at all, but is not an error', async () => {
  const { promptDiff } = await diff
  const prompt = lines('Ask for the acceptance check.', 'Name the file.')
  const answer = promptDiff(prompt, `${prompt}\n`)
  assert.equal(answer.changed, false)
  assert.equal(answer.sites.length, 0, 'the trailing newline an editor adds is not a change')
  assert.deepEqual(answer.stats, { added: 0, removed: 0, same: 2 })
})

test('an addition at the end carries the line it follows, and nothing else', async () => {
  const { promptDiff } = await diff
  const answer = promptDiff(lines('a', 'b'), lines('a', 'b', 'c'))
  assert.deepEqual(answer.stats, { added: 1, removed: 0, same: 2 })
  assert.equal(answer.sites.length, 1)
  assert.equal(answer.sites[0].rows.at(-1).text, 'c')
  assert.equal(answer.sites[0].rows.at(-1).kind, 'add')
})

test('a line number is the one that side of the diff has', async () => {
  const { lineDiff } = await diff
  const rows = lineDiff(lines('a', 'b'), lines('a', 'B', 'c'))
  const byText = (text) => rows.find((row) => row.text === text)
  assert.deepEqual({ an: byText('b').an, bn: byText('b').bn }, { an: 2, bn: null })
  assert.deepEqual({ an: byText('B').an, bn: byText('B').bn }, { an: null, bn: 2 })
  assert.deepEqual({ an: byText('c').an, bn: byText('c').bn }, { an: null, bn: 3 })
})

test('CRLF and a final newline do not turn a prompt into a full rewrite', async () => {
  const { lineDiff } = await diff
  const rows = lineDiff('a\r\nb\r\n', 'a\nb\n')
  assert.equal(rows.every((row) => row.kind === 'same'), true)
})

test('side by side, a replacement sits opposite the line it replaced', async () => {
  const { promptDiff } = await diff
  const answer = promptDiff(
    lines('Read every connector.', 'Write a brief.', 'Save it as <date>.md.'),
    lines('Read every connector.', 'Write a two-minute brief.', 'Save it as <date>.html.'),
  )
  const pairs = answer.sites[0].pairs
  assert.deepEqual(
    pairs.map((pair) => `${pair.leftNo ?? '-'}|${pair.leftKind} → ${pair.rightNo ?? '-'}|${pair.rightKind}`),
    ['1|same → 1|same', '2|remove → 2|add', '3|remove → 3|add'],
  )
  assert.equal(pairs[1].left, 'Write a brief.')
  assert.equal(pairs[1].right, 'Write a two-minute brief.')
})

test('an unmatched removal gets a hollow right cell, and the reverse', async () => {
  const { pairRows } = await diff
  const removed = pairRows([
    { kind: 'del', text: 'gone', an: 1, bn: null },
    { kind: 'same', text: 'kept', an: 2, bn: 1 },
  ])
  assert.deepEqual(
    removed.map((pair) => [pair.leftKind, pair.rightKind]),
    [['remove', 'blank'], ['same', 'same']],
  )

  const added = pairRows([{ kind: 'add', text: 'new', an: null, bn: 1 }])
  assert.deepEqual(added, [
    { left: '', leftNo: null, right: 'new', rightNo: 1, leftKind: 'blank', rightKind: 'add' },
  ])
})

test('a replacement is one row, not a removal followed by an addition', async () => {
  const { pairRows } = await diff
  const pairs = pairRows([
    { kind: 'del', text: 'a', an: 1, bn: null },
    { kind: 'add', text: 'A', an: null, bn: 1 },
    { kind: 'del', text: 'b', an: 2, bn: null },
    { kind: 'add', text: 'B', an: null, bn: 2 },
  ])
  assert.equal(pairs.length, 2, 'two changed lines read as two rows in two columns')
  assert.deepEqual(pairs.map((pair) => `${pair.left}→${pair.right}`), ['a→A', 'b→B'])
})
