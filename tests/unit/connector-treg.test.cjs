/**
 * Treg's connector contract, against a stub `fetch` — no live treg.to call and no
 * real token in the suite.
 *
 * The assertions pin the four promises the connector makes: a free catalog search
 * never touches `/call/`, a paid call needs an explicit tool id and a visible cap,
 * the response reports the actual cost/result state, and a rejected token writes
 * nothing to the `0600` vault.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-treg-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const connectorStore = require('../../electron/connector-store.cjs')
const connectorTokens = require('../../electron/connector-tokens.cjs')
const mentionRef = require('../../electron/mention-ref.cjs')
const registry = require('../../electron/connectors/registry.cjs')
const catalog = require('../../electron/connector-catalog.cjs')
const connector = require('../../electron/connectors/treg/connector.cjs')
const tregMention = require('../../electron/connectors/treg/mention.cjs')
const api = require('../../electron/connectors/treg/api.cjs')
const dashboard = require('../../electron/connectors/treg/dashboard.cjs')
const sentenceSources = require('../../electron/sentence-sources.cjs')

const realFetch = globalThis.fetch

function stubFetch(handler) {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    calls.push({ url, method: String(init.method || 'GET').toUpperCase(), headers: init.headers || {}, body: init.body })
    const answer = await handler(url, init)
    if (answer instanceof Response) return answer
    const headers = new Headers(answer.headers || {})
    const status = answer.status || 200
    const body =
      status === 204
        ? null
        : typeof answer.body === 'string' || answer.body === undefined
          ? answer.body ?? ''
          : JSON.stringify(answer.body)
    return new Response(body, { status, headers })
  }
  return calls
}

function restoreFetch() {
  globalThis.fetch = realFetch
}

async function seedToken(token = 'stub-treg-token', org = '') {
  const calls = stubFetch(() => ({ status: 200, body: [] }))
  try {
    await connectorTokens.save({ connector: 'treg', token, org })
    return calls
  } finally {
    restoreFetch()
  }
}

const SEARCH_BODY = {
  query: 'backlinks for a domain',
  count: 1,
  total: 47,
  results: [
    {
      id: 'seranking.web.backlinks.list',
      provider: 'seranking',
      provider_display: 'SE Ranking',
      name: 'Backlinks by domain or URL',
      summary: 'Individual backlinks with source page, anchor and follow status',
      method: 'GET',
      path: '/v1/backlinks/all',
      call_template: 'treg call seranking.web.backlinks.list --query target=example.test',
      cost: {
        type: 'per_result',
        value: 1,
        currency: 'credit',
        unit: 'row',
        usd: 0.000179,
        note: '1 credit per backlink returned',
      },
      observed: { samples: 21151, decided: 15883, ok_rate: 0.9995 },
    },
  ],
}

test('Treg is a shipped paste-once connector with free search routing', () => {
  assert.equal(connector.id, 'treg')
  assert.equal(connector.resolver, 'treg')
  assert.equal(connector.mention, 'treg')
  assert.equal(connector.entry.kind, 'rest')
  assert.equal(connector.entry.credential, 'token')
  assert.equal(connector.entry.website, 'https://treg.to')
  assert.ok(registry.FOLDERS.includes('treg'))
  assert.equal(catalog.entryOf('treg').credential, 'token')
  assert.equal(catalog.mentionOf('treg'), '@treg:')
  assert.ok(catalog.mentionKinds().some((entry) => entry.id === 'treg' && entry.resolver === 'treg'))
  assert.ok(registry.routingById('treg'))
})

test('a rejected token rolls back and writes nothing', async () => {
  connectorTokens.forget('treg')
  const calls = stubFetch(() => ({
    status: 401,
    headers: { 'X-Treg-Error': '1' },
    body: { detail: 'invalid token', hint: 'use a current key' },
  }))
  try {
    await assert.rejects(
      connectorTokens.save({ connector: 'treg', token: 'bad-token' }),
      (error) =>
        /401/.test(error.message) &&
        /invalid|revoked/i.test(error.message) &&
        /X-Treg-Org/.test(error.message) &&
        /team/i.test(error.message) &&
        /X-Treg-Error: 1/.test(error.message),
    )
  } finally {
    restoreFetch()
  }
  assert.equal(calls.length, 1)
  assert.equal(connectorTokens.tokenFor('treg'), '')
  assert.equal(connectorTokens.statusOf('treg').configured, false)
})

test('verify sends X-Treg-Org and saves a valid token in the 0600 vault', async () => {
  connectorTokens.forget('treg')
  const calls = stubFetch((url, init) => {
    assert.match(url, /https:\/\/treg\.to\/calls\?limit=1$/)
    assert.equal(init.headers['X-Treg-Token'], 'good-token')
    assert.equal(init.headers['X-Treg-Org'], 'acme-team')
    return { status: 200, body: [] }
  })
  try {
    const saved = await connectorTokens.save({
      connector: 'treg',
      token: 'good-token',
      org: 'acme-team',
    })
    assert.equal(saved.configured, true)
    assert.equal(saved.hint, '…oken')
  } finally {
    restoreFetch()
  }
  assert.equal(calls.length, 1)
  assert.equal(connectorTokens.tokenFor('treg'), 'good-token')
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(connectorTokens.CONFIG).mode & 0o777, 0o600)
  }
})

test('the team slug is workspace state, not a secret', async () => {
  await seedToken('saved-token')
  const ws = workspaces.create({ label: 'treg-org-demo' })
  connectorStore.install({ workspace: ws.id, id: 'treg' })
  const saved = connectorStore.setFields({ workspace: ws.id, id: 'treg', fields: { org: 'acme-team' } })
  assert.equal(saved.org, 'acme-team')
  assert.equal(connectorStore.fieldsOf({ workspace: ws.id, id: 'treg' }).org, 'acme-team')
  assert.throws(
    () => connectorStore.setFields({ workspace: ws.id, id: 'treg', fields: { org: 'not a slug' } }),
    /team slug/i,
  )
  const row = connectorStore.list({ workspace: ws.id }).rows.find((entry) => entry.id === 'treg')
  assert.equal(row.status, 'connected')
  assert.match(row.statusDetail, /API key verified on save · …oken/)
  assert.equal(/no verify command/.test(row.statusDetail), false)
})

test('@treg:<query> returns catalog matches without touching /call/', async () => {
  await seedToken()
  const calls = stubFetch(() => ({ status: 200, body: SEARCH_BODY }))
  try {
    const rows = await tregMention.resolve({}, { query: 'backlinks for a domain' })
    assert.equal(rows.length, 1)
    assert.match(rows[0].label, /seranking\.web\.backlinks\.list/)
    assert.match(rows[0].detail, /Individual backlinks/)
    assert.match(rows[0].detail, /\$0\.000179/)
    assert.match(rows[0].detail, /SE Ranking/)
    assert.match(rows[0].detail, /99\.95% ok|100% ok/)
    assert.match(rows[0].detail, /treg call seranking\.web\.backlinks\.list/)
    assert.equal(calls.length, 1)
    assert.match(calls[0].url, /\/catalog\/search\?q=backlinks/)
    assert.equal(calls.some((call) => call.url.includes('/call/')), false)
  } finally {
    restoreFetch()
  }
})

test('composer preview searches the catalog and never spends a paid call', async () => {
  await seedToken()
  const calls = stubFetch(() => ({ status: 200, body: SEARCH_BODY }))
  try {
    const rows = await tregMention.preview(['backlinks'])
    assert.equal(rows.length, 1)
    assert.equal(rows[0].mention, '@treg:seranking.web.backlinks.list ')
    assert.equal(calls.length, 1)
    assert.match(calls[0].url, /\/catalog\/search\?/)
    assert.equal(calls.some((call) => call.url.includes('/call/')), false)
  } finally {
    restoreFetch()
  }
})

test('an unknown catalog query says so plainly', async () => {
  await seedToken()
  const ws = workspaces.create({ label: 'treg-empty-search' })
  connectorStore.install({ workspace: ws.id, id: 'treg' })
  const record = workspaces.open(ws.id)
  const calls = stubFetch(() => ({
    status: 200,
    body: { query: 'nothing here', count: 0, total: 0, results: [] },
  }))
  try {
    const answer = await mentionRef.rewrite(record, '@treg:nothing here')
    assert.match(answer.answer, /no tool in the Treg catalog for “nothing here”/i)
    assert.equal(answer.answer.includes('provider:'), false)
    assert.equal(calls.length, 1)
  } finally {
    restoreFetch()
  }
})

const ENDPOINT = {
  id: 'seranking.web.backlinks.list',
  provider: 'seranking',
  provider_display: 'SE Ranking',
  name: 'Backlinks by domain or URL',
  summary: 'Individual backlinks',
  method: 'GET',
  path: '/v1/backlinks/all',
  input: {
    queryParams: {
      target: { type: 'string', required: true },
      limit: { type: 'integer' },
    },
  },
  cost: { type: 'per_result', unit: 'row', usd: 0.000179, note: 'per backlink' },
}

test('a paid mention requires an explicit tool id, passes the cap, and reports cost', async () => {
  await seedToken('paid-token')
  const calls = stubFetch((url) => {
    if (url.includes('/catalog/endpoints/')) return { status: 200, body: { endpoint: ENDPOINT } }
    if (url.includes('/call/')) {
      return {
        status: 200,
        headers: {
          'X-Treg-Cost-Micro': '179',
          'X-Treg-Call-Id': 'call_123',
        },
        body: {
          backlinks: [
            {
              title: 'Example link',
              url: 'https://example.test/page',
              image_url: 'https://cdn.example.test/shot.png',
            },
          ],
        },
      }
    }
    return { status: 404, body: {} }
  })
  try {
    const rows = await tregMention.resolve(
      {},
      { query: 'seranking.web.backlinks.list target=example.test limit=5' },
    )
    assert.equal(rows.length, 1)
    assert.match(rows[0].detail, /charged \$0\.000179/)
    assert.match(rows[0].detail, /X-Treg-Cost-Micro: 179/)
    assert.match(rows[0].detail, /cap \$0\.01/)
    assert.match(rows[0].detail, /call_123/)
    const call = calls.find((entry) => entry.url.includes('/call/'))
    assert.ok(call, 'the explicit tool id reached /call/')
    assert.equal(call.method, 'GET')
    assert.match(call.url, /\/call\/seranking\.web\.backlinks\.list\?target=example\.test&limit=5/)
    assert.equal(call.headers['X-Treg-Token'], 'paid-token')
    assert.equal(call.headers['X-Treg-Route-Max-Cost'], '0.01')
  } finally {
    restoreFetch()
  }
})

test('max_cost_usd raises the guard, is not forwarded, and is capped at $1', async () => {
  await seedToken()
  const expensive = { ...ENDPOINT, cost: { type: 'per_call', unit: 'call', usd: 0.09 } }
  const calls = stubFetch((url) => {
    if (url.includes('/catalog/endpoints/')) return { status: 200, body: { endpoint: expensive } }
    return { status: 200, headers: { 'X-Treg-Cost-Micro': '90000' }, body: { backlinks: [] } }
  })
  try {
    await assert.rejects(
      tregMention.resolve({}, { query: 'seranking.web.backlinks.list target=example.test' }),
      (error) => /above the \$0\.01 cap/.test(error.message) && /max_cost_usd=0\.09/.test(error.message),
    )
    assert.equal(calls.some((entry) => entry.url.includes('/call/')), false)

    const rows = await tregMention.resolve(
      {},
      { query: 'seranking.web.backlinks.list target=example.test max_cost_usd=0.09' },
    )
    assert.equal(rows.length, 1)
    const call = calls.find((entry) => entry.url.includes('/call/'))
    assert.equal(call.headers['X-Treg-Route-Max-Cost'], '0.09')
    assert.equal(call.url.includes('max_cost_usd'), false)

    await assert.rejects(
      tregMention.resolve(
        {},
        { query: 'seranking.web.backlinks.list target=example.test max_cost_usd=2' },
      ),
      /at most \$1/,
    )
  } finally {
    restoreFetch()
  }
})

test('result_state empty is reported honestly with its actual charge', async () => {
  await seedToken()
  const emptyTool = { ...ENDPOINT, cost: { type: 'per_call', unit: 'call', usd: 0.001 } }
  const calls = stubFetch((url) => {
    if (url.includes('/catalog/endpoints/')) return { status: 200, body: { endpoint: emptyTool } }
    return {
      status: 200,
      headers: {
        'X-Treg-Cost-Micro': '250',
        'X-Treg-Result-State': 'empty',
        'X-Treg-Call-Id': 'call_empty',
      },
      body: { backlinks: [] },
    }
  })
  try {
    const rows = await tregMention.resolve({}, { query: 'seranking.web.backlinks.list target=example.test' })
    assert.equal(rows.length, 1)
    assert.match(rows[0].label, /result_state: empty/)
    assert.match(rows[0].detail, /No match/)
    assert.match(rows[0].detail, /charged \$0\.00025/)
    assert.match(rows[0].detail, /X-Treg-Result-State: empty/)
    assert.equal(calls.filter((entry) => entry.url.includes('/call/')).length, 1)
  } finally {
    restoreFetch()
  }
})

test('treg refusals surface error/cost/result headers and 402 route_max_cost', async () => {
  await seedToken()
  const calls = stubFetch((url) => {
    if (url.includes('/catalog/endpoints/')) return { status: 200, body: { endpoint: ENDPOINT } }
    return {
      status: 402,
      headers: {
        'X-Treg-Error': '1',
        'X-Treg-Cost-Micro': '0',
        'X-Treg-Result-State': 'empty',
      },
      body: { error: 'route_max_cost', message: 'reservation exceeds cap' },
    }
  })
  try {
    await assert.rejects(
      tregMention.resolve({}, { query: 'seranking.web.backlinks.list target=example.test' }),
      (error) =>
        /402 route_max_cost/.test(error.message) &&
        /nothing was charged/.test(error.message) &&
        /X-Treg-Error: 1/.test(error.message) &&
        /X-Treg-Cost-Micro: 0/.test(error.message) &&
        /X-Treg-Result-State: empty/.test(error.message),
    )
  } finally {
    restoreFetch()
  }
  assert.equal(calls.filter((entry) => entry.url.includes('/call/')).length, 1)
})

test('routed answers keep file URLs for media instead of page links', () => {
  const rows = api.rowsFromAnswer({
    output: {
      images: [
        {
          title: 'Campaign shot',
          url: 'https://example.test/gallery/1',
          image_url: 'https://cdn.example.test/campaign.png',
        },
      ],
    },
  })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].label, 'Campaign shot')
  assert.equal(rows[0].url, 'https://cdn.example.test/campaign.png')
})

test('Treg connections read the provider directory and connected accounts safely', async () => {
  await seedToken('connections-token')
  const ws = workspaces.create({ label: 'treg-connections' })
  connectorStore.install({ workspace: ws.id, id: 'treg' })
  connectorStore.setFields({ workspace: ws.id, id: 'treg', fields: { org: 'acme-team' } })
  const calls = stubFetch((url, init) => {
    assert.equal(init.headers['X-Treg-Token'], 'connections-token')
    assert.equal(init.headers['X-Treg-Org'], 'acme-team')
    if (url.endsWith('/oauth/providers')) {
      return {
        status: 200,
        body: [
          {
            service: 'serper',
            display_name: 'Serper',
            category: 'SEO',
            summary: 'Google search results',
            auth_kind: 'key',
            configured: true,
            token_label: 'API key',
            setup_steps: ['Create a key'],
            provider_secret: 'must-not-cross',
          },
          {
            service: 'google-analytics',
            display_name: 'Google Analytics',
            category: 'SEO',
            summary: 'GA4 reports',
            auth_kind: 'oauth',
            configured: true,
            capabilities: ['read', 'write'],
            default_capability: 'read',
            connect_default_capability: 'read',
            authorization_methods: [
              { name: 'oauth', display_name: 'Google', configured: true, capabilities: ['read'], connect_capability: 'read' },
            ],
          },
          { service: 'disabled', display_name: 'Disabled', configured: false, auth_kind: 'key' },
        ],
      }
    }
    if (url.endsWith('/connections')) {
      return {
        status: 200,
        body: [
          {
            id: 7,
            provider: 'serper',
            name: 'serper',
            health: 'ok',
            capabilities: ['read'],
            provider_token: 'must-not-cross',
          },
        ],
      }
    }
    return { status: 404, body: {} }
  })
  try {
    const answer = await dashboard.connections({ workspace: ws.id })
    assert.equal(answer.providers.length, 2)
    assert.equal(answer.providers.some((entry) => entry.service === 'disabled'), false)
    assert.equal(answer.providers[0].display_name, 'Serper')
    assert.equal(answer.providers[1].auth_kind, 'oauth')
    assert.equal(answer.connections.length, 1)
    assert.equal(answer.connections[0].provider, 'serper')
    assert.equal(answer.connections[0].health, 'ok')
    const serialized = JSON.stringify(answer)
    assert.equal(serialized.includes('must-not-cross'), false)
    assert.equal(serialized.includes('connections-token'), false)
    assert.equal(calls.length, 2)
  } finally {
    restoreFetch()
  }
})

test('Entity can add a provider key, start OAuth, check status and disconnect through Treg', async () => {
  await seedToken('actions-token')
  const ws = workspaces.create({ label: 'treg-actions' })
  connectorStore.install({ workspace: ws.id, id: 'treg' })
  const calls = stubFetch((url, init) => {
    if (url.endsWith('/connections/token')) {
      assert.equal(init.method, 'POST')
      assert.deepEqual(JSON.parse(init.body), {
        provider: 'serper',
        token: 'provider-key-value',
      })
      return { status: 200, body: { ok: true } }
    }
    if (url.endsWith('/oauth/providers')) {
      return {
        status: 200,
        body: [
          {
            service: 'google-analytics',
            display_name: 'Google Analytics',
            auth_kind: 'oauth',
            configured: true,
            capabilities: ['read', 'write'],
            default_capability: 'read',
            connect_default_capability: 'read',
            authorization_methods: [{ name: 'oauth', configured: true, capabilities: ['read'], connect_capability: 'read' }],
          },
        ],
      }
    }
    if (url.endsWith('/oauth/start')) {
      assert.equal(init.method, 'POST')
      const body = JSON.parse(init.body)
      assert.equal(body.provider, 'google-analytics')
      assert.equal(body.capability, 'read')
      assert.equal(body.connection_id, null)
      return {
        status: 200,
        body: { consent_url: 'https://accounts.example.test/consent', state: 'state-1' },
      }
    }
    if (url.includes('/oauth/status/state-1')) {
      return { status: 200, body: { status: 'done', secret_id: 42 } }
    }
    if (url.endsWith('/connections/7')) {
      assert.equal(init.method, 'DELETE')
      return { status: 204, body: '' }
    }
    return { status: 404, body: {} }
  })
  try {
    const saved = await dashboard.connectToken({
      workspace: ws.id,
      provider: 'serper',
      token: 'provider-key-value',
    })
    assert.deepEqual(saved, { ok: true })
    assert.equal(JSON.stringify(saved).includes('provider-key-value'), false)

    const started = await dashboard.connectStart({ workspace: ws.id, provider: 'google-analytics' })
    assert.equal(started.consent_url, 'https://accounts.example.test/consent')
    assert.equal(started.state, 'state-1')

    const status = await dashboard.connectStatus({ workspace: ws.id, state: 'state-1' })
    assert.equal(status.status, 'done')
    assert.equal(status.secretId, '42')

    const removed = await dashboard.disconnect({ workspace: ws.id, id: 7 })
    assert.deepEqual(removed, { ok: true })
    assert.ok(calls.some((entry) => entry.url.includes('/connections/7')))
  } finally {
    restoreFetch()
  }
})

test('path parameters go on the query string, as Treg call templates expect', () => {
  const call = api.buildCall(
    {
      id: 'companyenrich.geo.country.get',
      method: 'GET',
      path: '/v2/geo/countries/{countryCode}',
      input: { pathParams: { countryCode: { type: 'string' } } },
    },
    { countryCode: 'ID' },
  )
  assert.equal(call.method, 'GET')
  assert.equal(call.query.countryCode, 'ID')
})

test('natural language free lookups call the $0 tools without mention syntax', async () => {
  await seedToken('natural-token')
  const ws = workspaces.create({ label: 'treg-natural' })
  const calls = stubFetch((url) => {
    if (url.includes('/catalog/endpoints/tomba.web.domain.disposable')) {
      return {
        status: 200,
        body: {
          endpoint: {
            id: 'tomba.web.domain.disposable',
            method: 'GET',
            path: '/v1/domain-status',
            input: { queryParams: { domain: { type: 'string' } } },
            cost: { type: 'free', value: 0, currency: 'USD', usd: 0, unit: 'call' },
          },
        },
      }
    }
    if (url.includes('/call/tomba.web.domain.disposable')) {
      assert.match(url, /domain=example\.com/)
      return {
        status: 200,
        headers: { 'X-Treg-Cost-Micro': '0' },
        body: { disposable: false, domain: 'example.com', webmail: false },
      }
    }
    return { status: 404, body: {} }
  })
  try {
    const answer = await sentenceSources.read({
      workspace: ws.id,
      sentence: 'cek apakah example.com domain disposable atau webmail',
    })
    assert.equal(answer.sources.length, 1)
    assert.equal(answer.sources[0].id, 'treg')
    assert.ok(answer.sources[0].rows >= 1)
    assert.match(answer.text, /disposable/)
    assert.match(answer.text, /false/)
    assert.ok(calls.some((entry) => entry.url.includes('/call/tomba.web.domain.disposable')))
  } finally {
    restoreFetch()
  }
})
