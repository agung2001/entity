/**
 * arXiv's calls — which is one thing: **Test endpoint**.
 *
 * `dashboard.cjs` is where the registry's contract puts a connector's calls, not a
 * promise that this connector has a tab. It does not: papers are read in the turn,
 * not charted, so the page draws its Dashboard tab disabled. What the calls carry is
 * the endpoint's address (the fact the page prints before anything is spent) and the
 * one query the button spends.
 *
 * **A real query, not a ping.** A reachability check would go green on a connector
 * whose search is broken — the API answers 200 for a query it returns nothing for,
 * and answers HTML for a host that is being proxied. So the probe asks arXiv for one
 * paper (`max_results=1`), and reports how long the real search took.
 *
 * The answer is `{ ok, detail }`, the same shape `news.probe` answers with, so the
 * page's busy/notice/error plumbing is the one it already has: a refusal is a
 * sentence in `.cxn-error`, an answer is a sentence in `.cxn-ok`.
 */
const { ENDPOINT, search } = require('./query.cjs')

/**
 * The one read behind the button: a real search, in milliseconds.
 *
 * `search` itself throws on a refusal (host and status, after the pacing); that
 * sentence is what the page prints, because "the endpoint did not answer" without
 * the reason is the green dot this design exists to refuse.
 */
async function probe({ fetchImpl } = {}) {
  const started = Date.now()
  try {
    /* `all:all` is arXiv's own "everything": the probe is about the endpoint, not
       about a topic, and one result proves it answered a real query. */
    const rows = await search('all', { max: 1, fetchImpl })
    const ms = Date.now() - started
    /* The title is proof it answered a *real* search rather than an empty 200, so it
       rides along — cut to one line, because this sentence lands in a notice. */
    const sample = rows.length ? ` · “${rows[0].label.slice(0, 80)}${rows[0].label.length > 80 ? '…' : ''}”` : ''
    return {
      ok: true,
      endpoint: ENDPOINT,
      ms,
      detail: `reachable · answered in ${ms} ms${sample}`,
      samples: rows.map((row) => row.label),
    }
  } catch (error) {
    return {
      ok: false,
      endpoint: ENDPOINT,
      ms: Date.now() - started,
      detail: String(error?.message || error),
      samples: [],
    }
  }
}

module.exports = { ENDPOINT, probe }
