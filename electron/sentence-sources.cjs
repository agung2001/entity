/**
 * The reads a sentence asks for, resolved by the connectors themselves.
 *
 * A person does not write `@youtube-studio:summary`. They write "what do you know about
 * my channel" in a thread, or "check the trend" in a goal. A REST connector is not a
 * tool the harness can call, so unless the app reads it *before* the turn the model gets
 * no data — and a model with a shell will go looking for one, which is how a chat came to
 * answer a YouTube question by reading a repository on disk.
 *
 * **The vocabulary is not here.** Which words mean which connector is the connector's own
 * business (`routing` in `connectors/<id>/connector.cjs`), and `connector-router.cjs`
 * answers with the cards that matched. This module does the part a turn owns: read the
 * matched cards, bound the block, and state the rule that keeps the answer honest.
 *
 * Three rules of its own:
 *
 * 1. **Nothing is required.** A message with no such words reads nothing and costs
 *    nothing — this is not a step that makes every turn slower.
 * 2. **A failure is a sentence, never an empty list.** "No Google Trends feed is
 *    installed" and "237 views" must not look alike to the model.
 * 3. **Nothing here invents or computes a number.** The rows are the connector's own, and
 *    the prompt says so; an answer that needs a figure nobody read has to say "unknown".
 */
const registry = require('./connectors/registry.cjs')
const router = require('./connector-router.cjs')
const workspaces = require('./workspace-store.cjs')

/** The block stops growing here whatever the sources answer with. */
const MAX_BLOCK = 24_000
/** A connector that does not answer in this long is reported, not waited for: a turn a
 *  person is watching must not hang on somebody else's API. */
const READ_TIMEOUT_MS = 6_000

/**
 * Which sources this sentence asks for — the router's answer, in registry order.
 *
 * Kept as this module's own name because the planner and the brief both ask it, and
 * because a caller that wants the words themselves should not have to know how the
 * router is spelled.
 */
function intents(sentence) {
  return router.route(sentence)
}

const trim = (value, limit) => {
  const text = String(value ?? '').trim()
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

/** A read that does not answer in time answers with a sentence instead. The abandoned
 *  promise is left to settle on its own; nothing it returns can reach the turn. */
function withTimeout(promise, timeoutMs = READ_TIMEOUT_MS) {
  const wait = Math.max(1_000, Number(timeoutMs) || READ_TIMEOUT_MS)
  let timer = null
  const limit = new Promise((resolve) => {
    timer = setTimeout(
      () => resolve({ rows: [], note: `did not answer within ${Math.round(wait / 1_000)}s` }),
      wait,
    )
    timer.unref?.()
  })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

/** A context value is data, never a credential. */
function safeValue(key, value) {
  if (/token|secret|password|authorization|api[_-]?key/i.test(String(key || ''))) return '[redacted]'
  if (typeof value === 'string' && value.length > 2_000) return `${value.slice(0, 2_000)}…`
  return value
}

function clipJson(value, cap) {
  if (value === null || value === undefined) return ''
  try {
    const text = JSON.stringify(value, safeValue)
    if (!text) return ''
    return text.length > cap ? `${text.slice(0, cap)}\n…(truncated)` : text
  } catch {
    return ''
  }
}

/**
 * Every read the sentence asks for, and the block the planner is handed.
 *
 * `sources` is what the goal page may show and what a plan can cite; `text` is the same
 * thing written for a model. A source that failed is in `sources` with its `note` so the
 * failure survives into the plan rather than being flattened into "no data".
 */
async function read({
  workspace,
  sentence,
  limit = MAX_BLOCK,
  fresh = false,
  timeoutMs = READ_TIMEOUT_MS,
} = {}) {
  const asked = intents(sentence)
  if (!asked.length) return { sources: [], text: '' }
  try {
    workspaces.open(workspace)
  } catch {
    /* An unknown workspace is not this module's refusal to make: each connector fails
       with its own sentence, and the plan is still written — it just says no source was
       read, which is the truth. */
  }
  /* Read them at once: a sentence that names three connectors must not pay for three
     sequential reads, and the slowest connector sets the time. `Promise.all` keeps the
     order, so the block reads in registry order however the reads finish. */
  const sources = await Promise.all(
    asked.map(async (intent) => {
      const card = registry.routingById(intent.id)
      let answer = { rows: [], note: `${intent.label} cannot answer yet` }
      if (card) {
        try {
          answer = await withTimeout(card.read({ workspace, sentence, force: fresh === true }), timeoutMs)
        } catch (error) {
          answer = { rows: [], note: String(error?.message || error) }
        }
      }
      /* A fresh read is a promise about the source, not a preference: a connector
         that could only hand back its stored answer is reported as not read, so the
         model never quotes yesterday's number as today's. */
      const refusedCache = fresh === true && (answer?.cached === true || answer?.stale === true)
      if (refusedCache && !answer?.note) {
        answer = { ...answer, rows: [], note: 'only a cached answer was available — a fresh read is required' }
      }
      const rows = refusedCache ? [] : Array.isArray(answer?.rows) ? answer.rows : []
      return {
        id: intent.id,
        label: intent.label,
        why: intent.why,
        rows: rows.length,
        note: answer?.note || '',
        readAt: answer?.readAt || '',
        stale: answer?.stale === true,
        fresh: fresh === true,
        data: rows,
      }
    }),
  )
  /* The rule travels with the block, so a consumer cannot forget it — the chat path
     spent a turn with the rows and no rule and went looking on disk anyway. */
  const block = blockFor(sources)
  return { sources, text: trim(block ? `${block}\n\n${RULE}` : '', limit) }
}

/** The block a planner reads: the rows, then the reason for whatever is missing. */
function blockFor(sources) {
  if (!sources.length) return ''
  const lines = []
  for (const source of sources) {
    if (!source.rows) {
      lines.push(`- ${source.label}: not read — ${source.note || 'no data'}`)
      continue
    }
    const stamp = [source.readAt ? `read ${source.readAt}` : '', source.stale ? 'stale' : '']
      .filter(Boolean)
      .join(', ')
    lines.push(`- ${source.label}${stamp ? ` (${stamp})` : ''}:`, '```json', clipJson(source.data, 8_000), '```')
  }
  return lines.join('\n')
}

/** The rule that keeps the answer honest, appended where the reads are read. */
const RULE = [
  'These reads are the only numbers you have. Use them exactly, and say which',
  'source a figure came from. A source marked "not read" is unknown: write unknown',
  'and name what would be needed — never estimate it, never recall a figure from an',
  'earlier session.',
  '',
  'Do not go looking for this data yourself. Never read a connector\'s cache or token',
  'file, an app directory, or a repository on disk to answer it, and never call a',
  'connector\'s API by hand: that is a stale copy at best and another app\'s state at',
  'worst. If a read is missing, say which one is missing and stop there.',
].join('\n')

module.exports = { intents, read, blockFor, RULE, MAX_BLOCK, READ_TIMEOUT_MS }
