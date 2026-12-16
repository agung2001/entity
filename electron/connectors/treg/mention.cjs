/**
 * `@treg:<query>` — search the Treg catalog, or call one explicit tool with a
 * visible price guard.
 *
 * The default form is a **free catalog search**: `@treg:backlinks` returns the
 * matching tools with their ids, prices, providers and reliability. A paid call
 * only happens when the first word is an explicit catalog tool id (at least two
 * dots) followed by `key=value` arguments, e.g.
 * `@treg:seranking.web.backlinks.list target=example.com limit=5`. The router and
 * the composer preview never call a paid tool.
 *
 * A paid call is capped at $0.01 by default and at most $1; pass
 * `max_cost_usd=<usd>` in the mention to allow a higher priced tool. Anything
 * listed above the cap is refused before the request is sent, and the response
 * reports the actual `X-Treg-Cost-Micro` and `X-Treg-Result-State`.
 */
const api = require('./api.cjs')

const tokenOf = () => require('../../connector-tokens.cjs').tokenFor('treg')

function orgOf(ctx) {
  try {
    const workspace = ctx?.record?.id
    if (!workspace) return ''
    return api.text(
      require('../../connector-store.cjs').fieldsOf({ workspace, id: 'treg' }).org,
      80,
    )
  } catch {
    return ''
  }
}

/** Catalog ids are dotted (`provider.capability.tool`), unlike a search phrase. */
function looksLikeToolId(word) {
  return /^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+){2,}$/i.test(String(word || ''))
}

function tokenize(line) {
  const out = []
  let cur = ''
  let quote = ''
  for (const ch of String(line || '')) {
    if (quote) {
      if (ch === quote) quote = ''
      else cur += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur)
        cur = ''
      }
      continue
    }
    cur += ch
  }
  if (quote) throw new Error('A Treg call argument has an unclosed quote.')
  if (cur) out.push(cur)
  return out
}

/**
 * Read `tool-id key=value ...`, or null when the line is a search.
 *
 * A token without `=` after an explicit tool id is refused rather than guessed:
 * silently searching for a call the person meant to make hides the mistake.
 */
function parseCall(query) {
  const words = tokenize(query)
  const first = words[0] || ''
  if (!looksLikeToolId(first)) return null
  const rest = words.slice(1)
  /* A tool id with no arguments stays a catalog lookup. The paid path needs at
     least one `key=value`, so a preview click cannot silently become a call. */
  if (!rest.length) return null
  const args = {}
  let maxCostUsd = api.DEFAULT_MAX_COST_USD
  for (const token of rest) {
    const at = token.indexOf('=')
    if (at <= 0) {
      throw new Error(
        `Treg call arguments are key=value pairs, e.g. @treg:${first} target=example.com — “${token}” is not one.`,
      )
    }
    const key = token.slice(0, at).trim()
    const value = token.slice(at + 1)
    if (!/^[A-Za-z0-9_.-]+$/.test(key)) {
      throw new Error(`“${key}” is not a valid Treg argument name.`)
    }
    if (key === 'max_cost_usd') {
      maxCostUsd = Number(value)
      continue
    }
    args[key] = value
  }
  return { id: first, args, maxCostUsd }
}

async function resolve(ctx, segment, { limit = api.ROW_CEILING } = {}) {
  const query = api.rawText(segment?.query, 240)
  if (!query) {
    throw new Error(
      'Treg needs something to search for, e.g. @treg:backlinks — or call a tool with @treg:<tool-id> target=example.com',
    )
  }
  const token = tokenOf()
  const org = orgOf(ctx)
  const call = parseCall(query)
  if (call) {
    if (!token) {
      throw new Error(
        'Treg has no API key on this machine yet. Paste one on the connector’s page before calling a metered tool.',
      )
    }
    const endpoint = await api.catalogEndpoint(token, call.id, { org })
    const guard = api.guardPrice(endpoint, call.maxCostUsd)
    const result = await api.callTool(token, endpoint, call.args, {
      org,
      maxCostUsd: guard.capUsd,
    })
    return api.paidRows(endpoint, result, {
      capUsd: guard.capUsd,
      limit: Math.min(Number(limit) || api.ROW_CEILING, api.ROW_CEILING),
    })
  }
  const found = await api.searchCatalog(token, query, {
    limit: Math.min(Number(limit) || api.ROW_CEILING, api.ROW_CEILING),
    org,
  })
  return api.toolRows(found.results, {
    limit: Math.min(Number(limit) || api.ROW_CEILING, api.ROW_CEILING),
  })
}

/**
 * The composer's suggestions: catalog search only, free, and only while the
 * query is not a paid call. Never throws and never touches `/call/`.
 */
async function preview(fields = [], { limit = 8 } = {}) {
  try {
    const typed = api.rawText((Array.isArray(fields) ? fields : [fields]).join(':'), 240)
    if (!typed) return []
    try {
      if (parseCall(typed)) return []
    } catch {
      /* malformed call arguments are reported on send, not in the menu */
    }
    const found = await api.searchCatalog(tokenOf(), typed, { limit: Math.min(limit, api.ROW_CEILING) })
    return api.toolRows(found.results, { limit }).map((row) => ({
      id: row.id,
      label: row.label,
      detail: row.detail,
      mention: `@treg:${row.id} `,
    }))
  } catch {
    return []
  }
}

module.exports = {
  ROW_CEILING: api.ROW_CEILING,
  DEFAULT_MAX_COST_USD: api.DEFAULT_MAX_COST_USD,
  looksLikeToolId,
  parseCall,
  resolve,
  preview,
}
