/**
 * The difference between the prompt a person wrote and the one a rewrite
 * proposes — line by line, and grouped into *sites* (hunks).
 *
 * Why a line diff and not a character diff: a prompt is a list of instructions,
 * and the person confirming a rewrite is checking *which instructions changed*.
 * A character diff of a reflowed paragraph reports every line as different and
 * hides the one line that was actually rewritten, which is the opposite of the
 * confirmation this exists for.
 *
 * No dependency and no syntax colouring: the dialog draws `del` rows in the
 * danger ink and `add` rows in the found ink, and this module only says which is
 * which. It is pure and synchronous, so it is unit-tested without a DOM.
 */

/** A prompt is capped at 20 000 characters upstream; this keeps the O(n·m) table bounded. */
const MAX_LINES = 1200

/** Lines as a person sees them: no CRLF, and no phantom line after a final newline. */
function linesOf(text) {
  const rows = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  /* an editor that ends the file with a newline is not a change of content, and
     reporting the empty line after it turns every rewrite into a diff */
  if (rows.length > 1 && rows[rows.length - 1] === '') rows.pop()
  return rows
}

/**
 * The longest common subsequence table, walked from the end so the result can be
 * emitted front-to-back without a second pass.
 */
function lcsTable(a, b) {
  const width = b.length + 1
  const table = new Int32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }
  return table
}

/**
 * One row per line: `{ kind, text, an, bn }` where `an` is the line's number in
 * the previous prompt and `bn` the number in the enhanced one (`null` on the
 * side it does not exist). `kind` is `same`, `del` or `add`.
 *
 * A prompt too long for the table is reported as one site of removals followed by
 * one of additions — a coarser answer, never a wrong one, and never a hang.
 */
export function lineDiff(before, after) {
  const a = linesOf(before)
  const b = linesOf(after)
  if (a.length > MAX_LINES || b.length > MAX_LINES) {
    return [
      ...a.map((text, index) => ({ kind: 'del', text, an: index + 1, bn: null })),
      ...b.map((text, index) => ({ kind: 'add', text, an: null, bn: index + 1 })),
    ]
  }

  const table = lcsTable(a, b)
  const width = b.length + 1
  const rows = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      rows.push({ kind: 'same', text: a[i], an: i + 1, bn: j + 1 })
      i += 1
      j += 1
      continue
    }
    if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      rows.push({ kind: 'del', text: a[i], an: i + 1, bn: null })
      i += 1
    } else {
      rows.push({ kind: 'add', text: b[j], an: null, bn: j + 1 })
      j += 1
    }
  }
  for (; i < a.length; i += 1) rows.push({ kind: 'del', text: a[i], an: i + 1, bn: null })
  for (; j < b.length; j += 1) rows.push({ kind: 'add', text: b[j], an: null, bn: j + 1 })
  return rows
}

/** `{ added, removed, same }` — the numbers the confirmation line states. */
export function diffStats(rows) {
  const stats = { added: 0, removed: 0, same: 0 }
  for (const row of rows || []) {
    if (row.kind === 'add') stats.added += 1
    else if (row.kind === 'del') stats.removed += 1
    else stats.same += 1
  }
  return stats
}

/**
 * The changed places, each with `context` unchanged lines around it.
 *
 * A rewrite touches a sentence or two; the person confirming it wants those
 * sentences with enough of the prompt around them to see where they sit, not the
 * whole document twice. Two changes closer together than `2 × context` read as
 * one site, because they are one edit in the reader's head.
 */
export function diffSites(rows, context = 2) {
  const list = rows || []
  const sites = []
  let at = 0
  while (at < list.length) {
    if (list[at].kind === 'same') {
      at += 1
      continue
    }
    const start = Math.max(0, at - context)
    let end = at
    let quiet = 0
    while (end < list.length) {
      if (list[end].kind === 'same') {
        quiet += 1
        if (quiet > context * 2) break
      } else {
        quiet = 0
      }
      end += 1
    }
    /* keep only `context` unchanged lines after the last change in the run */
    const slice = list.slice(start, end)
    let lastChange = -1
    slice.forEach((row, index) => {
      if (row.kind !== 'same') lastChange = index
    })
    const rows = lastChange < 0 ? [] : slice.slice(0, lastChange + 1 + context)
    if (rows.length) {
      const first = rows.find((row) => row.an) || rows.find((row) => row.bn) || rows[0]
      sites.push({ at: sites.length + 1, line: first.an || first.bn || 1, rows })
    }
    at = end
  }
  return sites
}

/** The whole answer the confirmation step needs, from two strings. */
export function promptDiff(before, after, { context = 2 } = {}) {
  const rows = lineDiff(before, after)
  const stats = diffStats(rows)
  return {
    rows,
    stats,
    sites: diffSites(rows, context).map((site) => ({ ...site, pairs: pairRows(site.rows) })),
    changed: stats.added > 0 || stats.removed > 0,
  }
}

/**
 * The same rows read **side by side**: one entry per printed line, carrying the
 * previous prompt's line on the left and the enhanced prompt's on the right.
 *
 * A replacement is a pair, so a changed sentence sits opposite the sentence it
 * replaced instead of one above the other — that is the whole point of two
 * columns. A run of removals or additions that has no counterpart on the other
 * side gets `blank` there, which the shared diff table paints as a hollow cell
 * rather than a line that exists.
 *
 * `kind` per side is the vocabulary `definition-write.css` already defines:
 * `same`, `remove`, `add`, `blank`.
 */
export function pairRows(rows) {
  const pairs = []
  let removals = []
  let additions = []

  const flush = () => {
    const count = Math.max(removals.length, additions.length)
    for (let index = 0; index < count; index += 1) {
      const left = removals[index]
      const right = additions[index]
      pairs.push({
        left: left ? left.text : '',
        leftNo: left ? left.an : null,
        right: right ? right.text : '',
        rightNo: right ? right.bn : null,
        leftKind: left ? 'remove' : 'blank',
        rightKind: right ? 'add' : 'blank',
      })
    }
    removals = []
    additions = []
  }

  for (const row of rows || []) {
    if (row.kind === 'del') removals.push(row)
    else if (row.kind === 'add') additions.push(row)
    else {
      flush()
      pairs.push({
        left: row.text,
        leftNo: row.an,
        right: row.text,
        rightNo: row.bn,
        leftKind: 'same',
        rightKind: 'same',
      })
    }
  }
  flush()
  return pairs
}
