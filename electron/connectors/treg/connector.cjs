/**
 * The Treg connector: one pasted token for the 4,400+ tool catalog and its
 * metered calls.
 *
 * **This file is the connector's descriptor**: the row id, resolver kind, mention
 * head, catalog entry, routing vocabulary and save-time token check. The registry
 * derives its maps from here and the catalog assembles itself from the registry.
 *
 * Two things are deliberate:
 *
 *   1. **The token is one pasted key**, stored in `connector-tokens.cjs` (`0600`),
 *      never in `connectors.json` or `mcp.json`. `verify()` spends one free,
 *      authenticated `/calls?limit=1` read before anything is written. A personal
 *      token can carry a team slug in workspace state (`fields.org`, sent as
 *      `X-Treg-Org`); a team token needs none.
 *   2. **Search is free; calls cost money.** `@treg:<query>` searches the catalog.
 *      A metered call requires an explicit tool id and `key=value` arguments, is
 *      capped at $0.01 by default (at most $1 via `max_cost_usd`), and the router
 *      only executes two fixed $0 lookup tools for natural language. There is no
 *      dashboard tab.
 */
const api = require('./api.cjs')

function orgFor(workspace) {
  try {
    if (!workspace) return ''
    return api.text(require('../../connector-store.cjs').fieldsOf({ workspace, id: 'treg' }).org, 80)
  } catch {
    return ''
  }
}

/* Natural language questions that map to one of Treg's verified $0 tools. The
   router stays read-only for everything else: a sentence that asks for a catalog
   tool gets the free catalog search, never a metered call. */
function freeIntent(sentence) {
  const line = String(sentence || '')
  const domainMatch = line.match(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b/i)
  if (
    domainMatch &&
    /(disposable|sekali pakai|throwaway|temporary|webmail|email sementara|domain email)/i.test(line)
  ) {
    return { id: 'tomba.web.domain.disposable', args: { domain: domainMatch[0] } }
  }
  if (/(kode\s+negara|country\s+code|\bnegara\b|\bcountry\b)/i.test(line)) {
    const match = line.match(
      /(?:kode\s+negara|country\s+code(?:\s+for)?|\bnegara\b|\bcountry\b)\s+(?:untuk\s+|for\s+|of\s+)?([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{1,40})/i,
    )
    if (match) {
      const candidate = match[1]
        .replace(/[?.!,;:]+$/g, '')
        .replace(/\b(apa|adalah|itu|yang|di|ke|dari|berapa|saja|mana|code|nya)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      if (candidate && candidate.length >= 2) {
        return { id: 'companyenrich.geo.countries.search', args: { query: candidate } }
      }
    }
  }
  return null
}

async function runFreeIntent(intent, workspace) {
  const token = require('../../connector-tokens.cjs').tokenFor('treg')
  if (!token) throw new Error('Treg has no API key on this machine yet. Paste one on the connector’s page.')
  const org = orgFor(workspace)
  const endpoint = await api.catalogEndpoint(token, intent.id, { org })
  const cost = endpoint?.cost || {}
  const usd = Number(cost.usd ?? (cost.currency === 'USD' ? cost.value : NaN))
  if (!(cost.type === 'free' || (Number.isFinite(usd) && usd === 0))) {
    throw new Error(`${endpoint.id} is not a free Treg tool, so the router did not call it.`)
  }
  const guard = api.guardPrice(endpoint, 0.01)
  const result = await api.callTool(token, endpoint, intent.args, {
    org,
    maxCostUsd: guard.capUsd,
  })
  return {
    rows: api.paidRows(endpoint, result, { capUsd: guard.capUsd, limit: 8 }),
    note: '',
    readAt: new Date().toISOString(),
    stale: false,
  }
}

module.exports = {
  id: 'treg',
  resolver: 'treg',
  mention: 'treg',
  suffix: 'Treg',
  account: false,

  mentionModule: () => require('./mention.cjs'),

  /* The Treg Connections page, read and driven from Entity's main process. The
     provider list and connected accounts stay behind the call table; no token or
     provider key crosses to the renderer. */
  calls: {
    'treg.connections': ({ workspace } = {}) =>
      require('./dashboard.cjs').connections({ workspace }),
    'treg.connectToken': (args = {}) => require('./dashboard.cjs').connectToken(args),
    'treg.connectStart': (args = {}) => require('./dashboard.cjs').connectStart(args),
    'treg.connectStatus': (args = {}) => require('./dashboard.cjs').connectStatus(args),
    'treg.disconnect': (args = {}) => require('./dashboard.cjs').disconnect(args),
  },

  /* "find a tool for backlinks" without writing `@treg:`. The read is a free
     catalog search — never a paid call — plus two verified $0 lookups that natural
     language can ask for directly. Words name the jobs, not provider names. */
  routing: {
    words: [
      'treg',
      'backlink',
      'search volume',
      'scrape',
      'scraping',
      'cari tool',
      'disposable',
      'webmail',
      'kode negara',
      'country code',
    ],
    why: 'the sentence asks for a tool or a free lookup from the Treg catalog',
    samples: [
      'find a tool for backlinks',
      'search volume for this keyword',
      'cari tool untuk scraping',
      'cek apakah example.com domain disposable atau webmail',
      'apa kode negara indonesia',
    ],
    read: async ({ workspace, sentence } = {}) => {
      try {
        const intent = freeIntent(sentence)
        if (intent) return await runFreeIntent(intent, workspace)
        const query = api.text(sentence, 240)
        const found = await api.searchCatalog(
          require('../../connector-tokens.cjs').tokenFor('treg'),
          query,
          { limit: 8, org: orgFor(workspace) },
        )
        if (!found.results.length) {
          return {
            rows: [],
            note: `no tool in the Treg catalog for “${query}”`,
            readAt: new Date().toISOString(),
            stale: false,
          }
        }
        return {
          rows: api.toolRows(found.results, { limit: 8 }),
          note: '',
          readAt: new Date().toISOString(),
          stale: false,
        }
      } catch (error) {
        return {
          rows: [],
          note: String(error?.message || error),
          readAt: '',
          stale: false,
        }
      }
    },
  },

  entry: {
    label: 'Treg',
    kind: 'rest',
    credential: 'token',
    website: 'https://treg.to',
    hero: '#000000',
    summary: 'One API key for 4,400+ agent tools — search the catalog free, call a tool metered.',
    verify: null,
    work: {
      mention: '@treg:',
      resolves: 'matching tools from the Treg catalog, each with its id, price, provider and call template',
      syntax: '@treg:<query> · @treg:<tool-id> key=value max_cost_usd=<usd>',
      examples: [
        '@treg:backlinks for a domain',
        '@treg:keyword search volume',
        '@treg:seranking.web.backlinks.list target=example.com limit=5',
      ],
      returns:
        'for a search: the catalog rows with tool id, what it does, price, provider/reliability and call template — free; for an explicit tool id: the provider answer bounded to a screenful, with the actual cost, cap, call id and `result_state: empty` when the provider found no match',
      resolver: 'treg',
      needs: 'a Treg token pasted once on this machine; a personal token also needs its team slug (X-Treg-Org) as workspace state',
      page: 'connectors.json',
      how: [
        '`@treg:<query>` searches the catalog and spends nothing. A query with no match says so plainly — no provider, price or tool is invented.',
        'A metered call happens **only** by explicit catalog tool id with `key=value` arguments — `@treg:<provider.tool.id> target=example.com limit=5` — never from the router, a sentence or the composer preview.',
        'The mention caps a call at $0.01 by default and at most $1. A tool listed above the cap is refused before anything is sent; add `max_cost_usd=<usd>` to allow a specific price. Every call also sends `X-Treg-Route-Max-Cost` as the hard ceiling.',
        'The answer reports the actual `X-Treg-Cost-Micro`, the cap and the call id. `X-Treg-Result-State: empty` is reported as a valid no-match answer, with its charge — never as an error or a guess.',
        'The token is pasted once on the connector’s page and checked there with a free authenticated call before it is saved. It lives in `connector-tokens.json` (`0600`) and is never returned to the renderer.',
        'A personal sign-in token needs `X-Treg-Org`: save the team slug on the connector’s page as workspace state, not as a secret. A team token carries its team already.',
        'Provider answers are bounded to twelve rows; image and media rows prefer file URLs (`image_url`, `video_url`, `audio_url`, `file_url`) over HTML page links.',
      ],
      samples: [
        { code: '@treg:backlinks for a domain', then: 'free catalog matches with prices and call templates' },
        { code: '@treg:seranking.web.backlinks.list target=example.com limit=5', then: 'one explicit metered call, capped and cost-reported' },
      ],
    },
  },

  /**
   * One free authenticated read proves the token — and the org when sent. It
   * writes nothing; `connector-tokens.save` writes only after this resolves.
   */
  async verify({ token, org, workspaceId } = {}) {
    const key = api.rawText(token, 600)
    if (!key) throw new Error('Paste a Treg token first.')
    await api.verifyToken(key, { org: api.text(org || workspaceId, 80) })
    return { ok: true }
  },
}
