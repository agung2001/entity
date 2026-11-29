/**
 * The arXiv search API: one URL, five papers, and no credential anywhere in it.
 *
 * arXiv publishes a search endpoint any caller may address — no key, no sign-in, no
 * OAuth — so this connector's whole "credential" is the address below. That is also
 * why the connector page reads **liveness** rather than a key card: the only thing
 * that can be wrong here is the service, and only a real query proves it.
 *
 * The Atom is read with string tools, the way `news-store` reads a feed: `blocksOf`
 * is imported from there rather than written a second time, because a dependency
 * that parses XML would be a dependency to pin, audit and ship for one shape.
 *
 * arXiv rate-limits hard. A 429 (or a 5xx, or a transport error) is retried on the
 * pacing below — 1 s, 2 s, 4 s — and then reported as what it was: host and status.
 * A connector that printed "nothing found" while the API refused it would be the
 * one lie this whole file exists to avoid. Zero results is the opposite case: arXiv
 * answered, and `[]` says so.
 */
const ENDPOINT = 'https://export.arxiv.org/api/query'
const ROW_CEILING = 5
/* Ten seconds hard, so a wedged connection cannot hold a turn open: the pacing
   below is about arXiv asking politely, not about waiting longer. */
const TIMEOUT_MS = 10_000
const RETRY_WAITS = [1000, 2000, 4000]
/* arXiv asks to be identified, and a bare `node` is what it throttles first. */
const UA = 'entity/arxiv-connector (+https://github.com/agung2001/entity)'

/** The sort a person typed → the parameter arXiv names it by. */
const SORT_BY = {
  relevance: 'relevance',
  new: 'submittedDate',
  updated: 'lastUpdatedDate',
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch {
    return ENDPOINT
  }
}

/** The address one query is asked at. `sort` is checked against the closed list, so
 *  a word this app did not choose can never reach the API. */
function urlFor(query, { sort = 'relevance', max = ROW_CEILING } = {}) {
  const sortBy = SORT_BY[sort] || SORT_BY.relevance
  return `${ENDPOINT}?search_query=all:${encodeURIComponent(String(query || '').trim())}&start=0&max_results=${max}&sortBy=${sortBy}&sortOrder=descending`
}

/* ── reading the Atom ──────────────────────────────────────────────────
   `&amp;` last, so arXiv's own escaped entity survives one decode. */
const decode = (value) =>
  String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, '')
    /* A title is one line and an abstract arrives hard-wrapped: both are collapsed
       here, so no row and no prompt carries the API's line breaks. */
    .replace(/\s+/g, ' ')
    .trim()

const tagOf = (chunk, name) => {
  const hit = chunk.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'))
  return hit ? decode(hit[1]) : ''
}

/** The first three authors and a count — a seven-author paper is one row, not seven. */
function namesOf(authors) {
  if (!authors.length) return 'authors unlisted'
  if (authors.length <= 3) return authors.join(', ')
  return `${authors.slice(0, 3).join(', ')} +${authors.length - 3}`
}

/**
 * One `<entry>` as a row.
 *
 * `id` is the arXiv id with the version stripped (`2408.06717`), because a citation
 * that carries `v3` stops meaning the same paper once v4 lands. The `abs` address is
 * built from it for the same reason: `url` is the *paper's* page, not this reply's
 * copy of it.
 */
function rowOf(chunk) {
  const fromApi = tagOf(chunk, 'id')
  const id = String(fromApi.split('/abs/')[1] || fromApi).replace(/v\d+$/, '')
  const authors = chunk
    .split(/<author[\s>]/i)
    .slice(1)
    .map((block) => tagOf(block, 'name'))
    .filter(Boolean)
  const published = tagOf(chunk, 'published')
  const updated = tagOf(chunk, 'updated')
  const date = (published || updated).slice(0, 10)
  return {
    id,
    label: tagOf(chunk, 'title'),
    detail: [namesOf(authors), date ? `published ${date}` : ''].filter(Boolean).join(' · '),
    url: `https://arxiv.org/abs/${id}`,
    authors,
    published,
    updated,
    abstract: tagOf(chunk, 'summary'),
  }
}

/** The entries in an Atom document — `[]` when arXiv answered and had none. */
function parse(body) {
  /* An HTML error page, a truncated reply and a proxy's interstitial all parse to
     zero entries, which would read as "arXiv has nothing". The feed element is the
     one thing every real answer carries, so its absence is a refusal. */
  if (!/<feed[\s>]/i.test(String(body || ''))) {
    throw new Error('arXiv answered something that is not Atom — nothing was read.')
  }
  const { blocksOf } = require('../../news-store.cjs')
  return blocksOf(String(body)).map(rowOf).filter((row) => row.id && row.label)
}

/* ── fetching ───────────────────────────────────────────────────────── */

/**
 * One GET, on the pacing arXiv asks for.
 *
 * A 429 means "wait", a 5xx means "unwell", and a transport error means the request
 * never landed — all three are worth the same three waits. Everything else (a 400
 * from a malformed query) is reported at once, because waiting only delays the
 * sentence a person needs.
 */
async function fetchText(url, { fetchImpl = fetch, waits = RETRY_WAITS } = {}) {
  let last = 'no answer'
  let attempts = 0
  for (let attempt = 0; attempt <= waits.length; attempt += 1) {
    attempts = attempt + 1
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    let retry = true
    try {
      const response = await fetchImpl(url, {
        redirect: 'follow',
        headers: {
          'user-agent': UA,
          accept: 'application/atom+xml, application/xml;q=0.9, */*;q=0.5',
        },
        signal: controller.signal,
      })
      if (response.ok) return await response.text()
      last = `${response.status} ${response.statusText}`.trim()
      retry = response.status === 429 || response.status >= 500
    } catch (error) {
      /* A timeout and a dead host both arrive as transport errors; both are worth
         the same waits, and both read as a sentence at the end. */
      last = /abort|timeout/i.test(String(error?.name || error)) ? `no answer within ${TIMEOUT_MS / 1000} s` : String(error?.message || error)
    } finally {
      clearTimeout(timer)
    }
    if (!retry || attempt === waits.length) break
    await sleep(waits[attempt])
  }
  throw new Error(
    `arXiv (${hostOf(url)}) answered ${last}${attempts > 1 ? ` after ${attempts} attempts` : ''} — so nothing was read. Check the API, or try again in a minute.`,
  )
}

/* ── the search ────────────────────────────────────────────────────── */

/**
 * One query, at most `max` rows. Throws on an empty query (there is nothing to ask)
 * and on a refusal (the sentence above); answers `[]` when arXiv simply has nothing,
 * which is the caller's cue to say so in its own words.
 */
async function search(query, { sort = 'relevance', max = ROW_CEILING, fetchImpl } = {}) {
  const asked = String(query || '').trim()
  if (!asked) throw new Error('@arxiv: needs something to search for.')
  /* One retry budget for the whole read, not one per row: five rows are one reply. */
  const body = await fetchText(urlFor(asked, { sort, max }), { fetchImpl })
  return parse(body).slice(0, max)
}

module.exports = { ENDPOINT, RETRY_WAITS, ROW_CEILING, SORT_BY, TIMEOUT_MS, parse, search, urlFor }
