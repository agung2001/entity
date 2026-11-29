/**
 * `@arxiv:[relevance|new|updated:]<query>` — five papers off arXiv's public search.
 *
 * **Read-only and credentialless.** The whole connector is an address, so there is
 * no account to scope, no token to refresh and nothing to write; this file reads and
 * returns, and the query it builds is the only thing it sends.
 *
 * The sort word is optional and closed. arXiv's own syntax puts colons *inside* a
 * query (`au:lecun`, `cat:cs.LG`), which is why the grammar only reads a first word
 * before a colon as a sort when it is one of the three — anything else is the query,
 * colons and all. The ceiling is five because an abstract is long, and a mention is
 * a prompt rather than a reading list.
 *
 * Zero rows is not an error here: `[]` means arXiv answered and has nothing, and the
 * turn says exactly that. Only a refusal throws.
 */
const { ROW_CEILING, search } = require('./query.cjs')

/**
 * The rows `@arxiv:` resolves to. `limit` arrives from the caller's row budget and is
 * clamped by this connector's own ceiling — a mention is never five *hundred* papers.
 */
async function resolve(ctx, segment, { limit = ROW_CEILING } = {}) {
  const max = Math.max(1, Math.min(Number(limit) || ROW_CEILING, ROW_CEILING))
  return search(segment.query, { sort: segment.sort || 'relevance', max })
}

module.exports = { ROW_CEILING, resolve }
