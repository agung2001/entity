/**
 * The Treg connector's HTTP half: catalog search, one metered call, and the
 * save-time token check.
 *
 * Three rules shape this file:
 *
 *   1. **The token stays in headers and never in a URL, row, note or error.**
 *      `X-Treg-Token` is the REST header; a personal token also sends
 *      `X-Treg-Org`, the team slug stored as workspace state on the connector.
 *   2. **Catalog search is free; a call is metered.** Search is what the mention
 *      and the composer use. A call only happens after an explicit tool id and a
 *      price guard, and every call carries `X-Treg-Route-Max-Cost`.
 *   3. **Report what treg actually said.** `X-Treg-Cost-Micro`,
 *      `X-Treg-Result-State`, `X-Treg-Error`, `X-Treg-Routed-Tool` and the call id
 *      are read from response headers, never invented from the provider's body.
 */
const BASE = 'https://treg.to'
const TIMEOUT_MS = 20_000
const ROW_CEILING = 12
/* A mention is allowed one cheap call without asking; anything above this needs
   an explicit max_cost_usd in the mention, and the hard mention ceiling is $1. */
const DEFAULT_MAX_COST_USD = 0.01
const HARD_MAX_COST_USD = 1

const text = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const rawText = (value, max = 400) => String(value ?? '').trim().slice(0, max)

function coded(code, message, extra = {}) {
  const error = new Error(message)
  error.code = code
  Object.assign(error, extra)
  return error
}

const usdText = (value) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  if (number === 0) return '0'
  return number.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
}

function headerOf(headers, name) {
  if (!headers) return ''
  if (typeof headers.get === 'function') return String(headers.get(name) ?? '')
  const wanted = String(name).toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (String(key).toLowerCase() === wanted) return String(value ?? '')
  }
  return ''
}

/** The headers treg puts on every answer that matter to a caller. */
function headersOf(headers) {
  const costRaw = headerOf(headers, 'x-treg-cost-micro')
  const costNumber = Number(costRaw)
  return {
    costMicro:
      costRaw !== '' && Number.isFinite(costNumber) && costNumber >= 0
        ? Math.round(costNumber)
        : null,
    resultState: text(headerOf(headers, 'x-treg-result-state'), 40),
    tregError: text(headerOf(headers, 'x-treg-error'), 40),
    routedTool: text(headerOf(headers, 'x-treg-routed-tool'), 120),
    callId: text(headerOf(headers, 'x-treg-call-id'), 120),
    servedVia: text(headerOf(headers, 'x-treg-served-via'), 120),
    upstreamFailed: text(headerOf(headers, 'x-treg-upstream-failed'), 40),
    cache: text(headerOf(headers, 'x-treg-cache'), 20),
    ownKeyStatus: text(headerOf(headers, 'x-treg-own-key-status'), 40),
  }
}

const headerSuffix = (info) => {
  const bits = []
  if (info.tregError) bits.push(`X-Treg-Error: ${info.tregError}`)
  if (info.costMicro !== null) bits.push(`X-Treg-Cost-Micro: ${info.costMicro}`)
  if (info.resultState) bits.push(`X-Treg-Result-State: ${info.resultState}`)
  if (info.routedTool) bits.push(`X-Treg-Routed-Tool: ${info.routedTool}`)
  return bits.length ? ` [${bits.join(' · ')}]` : ''
}

/** Parse treg's error body: `detail`, `error`, `message` and `hint` all appear. */
function saidOf(raw) {
  try {
    const body = JSON.parse(raw)
    const bits = []
    if (body?.error) bits.push(text(body.error, 120))
    if (body?.detail) bits.push(text(body.detail, 220))
    if (body?.message && text(body.message, 220) !== bits[0]) bits.push(text(body.message, 220))
    if (body?.hint) bits.push(text(body.hint, 180))
    return bits.filter(Boolean).join(' — ')
  } catch {
    return text(raw, 220)
  }
}

function upstreamError(status, headers, raw, extra = {}) {
  const info = headersOf(headers)
  const said = saidOf(raw)
  const suffix = headerSuffix(info)
  const say = said ? `: ${said}` : ''
  if (status === 400 && /choose an org|X-Treg-Org|org/i.test(said)) {
    return coded(
      'treg-org',
      `Treg needs X-Treg-Org for this personal token (400${say}). Add the team slug on the connector’s page, or paste a team token.${suffix}`,
      { status, ...info },
    )
  }
  if (status === 401) {
    return coded(
      'treg-401',
      `Treg rejected the token (401${say}). The token is invalid or revoked, or a personal token needs X-Treg-Org and a team — check the pasted key and the team slug on the connector’s page.${suffix}`,
      { status, ...info },
    )
  }
  if (status === 402 && /route_max_cost/i.test(said)) {
    const cap = Number.isFinite(extra.capUsd) ? `$${usdText(extra.capUsd)}` : 'the requested'
    return coded(
      'treg-cap',
      `Treg refused this call at ${cap} max cost (402 route_max_cost) — the reservation would exceed the cap and nothing was charged.${suffix}`,
      { status, ...info },
    )
  }
  if (status === 402) {
    return coded(
      'treg-402',
      `Treg needs payment or a team balance for this call (402${say}). Check the team balance or connect the team’s own key.${suffix}`,
      { status, ...info },
    )
  }
  if (status === 403) {
    return coded(
      'treg-403',
      `Treg refused this call (403${say}). Check the team’s access, balance and that the tool is available to it.${suffix}`,
      { status, ...info },
    )
  }
  if (status === 429) {
    const retry = text(headerOf(headers, 'retry-after'), 20)
    return coded(
      'treg-429',
      `Treg rate-limited this request (429${say}).${retry ? ` Retry after ${retry}s.` : ' Try again later.'}${suffix}`,
      { status, ...info },
    )
  }
  if (status >= 500) {
    return coded(
      'treg-5xx',
      `Treg answered ${status}${say}.${suffix}`,
      { status, ...info },
    )
  }
  return coded('treg-http', `Treg answered ${status}${say}.${suffix}`, { status, ...info })
}

async function request(path, { method = 'GET', token = '', org = '', query, body, headers = {}, timeoutMs = TIMEOUT_MS } = {}) {
  const url = new URL(`${BASE}${path}`)
  if (query && typeof query === 'object') {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
  }
  const out = { Accept: 'application/json', ...headers }
  if (token) out['X-Treg-Token'] = String(token)
  if (org) out['X-Treg-Org'] = String(org)
  if (body !== undefined) out['Content-Type'] = 'application/json'
  let response
  try {
    response = await fetch(url, {
      method,
      headers: out,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw coded('treg-timeout', `Treg did not answer within ${Math.round(timeoutMs / 1000)} seconds.`)
  }
  const raw = await response.text().catch(() => '')
  return { response, raw, status: response.status, headers: response.headers }
}

function parseJson(raw, what) {
  if (!raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed
  } catch {
    throw new Error(`Treg returned an unreadable ${what} payload.`)
  }
}

/* ── the three reads ────────────────────────────────────────────────────── */

/** Free catalog search. `query` is the job, not a provider name. */
async function searchCatalog(token, query, { limit = ROW_CEILING, org = '' } = {}) {
  const wanted = text(query, 240)
  if (!wanted) return { query: '', count: 0, total: 0, results: [], hints: [] }
  const max = Math.max(1, Math.min(Number(limit) || ROW_CEILING, 50))
  const { response, raw, status, headers } = await request('/catalog/search', {
    query: { q: wanted, limit: max },
    token,
    org,
  })
  if (!response.ok) throw upstreamError(status, headers, raw)
  const data = parseJson(raw, 'catalog search')
  const results = Array.isArray(data?.results) ? data.results.filter((row) => row && typeof row === 'object') : []
  return {
    query: text(data?.query || wanted, 240),
    count: Number.isFinite(Number(data?.count)) ? Number(data.count) : results.length,
    total: Number.isFinite(Number(data?.total)) ? Number(data.total) : results.length,
    results,
    hints: Array.isArray(data?.hints) ? data.hints : [],
  }
}

/** One catalog entry: method, path, inputs and the cost block. Free. */
async function catalogEndpoint(token, id, { org = '' } = {}) {
  const wanted = text(id, 200)
  if (!wanted) throw new Error('Which Treg tool id?')
  const { response, raw, status, headers } = await request(
    `/catalog/endpoints/${encodeURIComponent(wanted)}`,
    { token, org },
  )
  if (!response.ok) {
    if (status === 404) {
      throw coded(
        'treg-unknown-tool',
        `No tool in the Treg catalog by the id “${wanted}”. Search with @treg:<job>, then call the id it lists.`,
      )
    }
    throw upstreamError(status, headers, raw)
  }
  const data = parseJson(raw, 'tool')
  const endpoint = data?.endpoint && typeof data.endpoint === 'object' ? data.endpoint : data
  if (!endpoint || typeof endpoint !== 'object' || !endpoint.id) {
    throw new Error(`Treg returned no definition for “${wanted}”.`)
  }
  return endpoint
}

/**
 * The save-time check: `GET /calls?limit=1` is free, authenticated, and works
 * whether the token is a team token or a personal one with an org header. It
 * proves the token and the org without spending a metered call.
 */
async function verifyToken(token, { org = '' } = {}) {
  const key = rawText(token, 600)
  if (!key) throw new Error('Paste a Treg token first.')
  const { response, raw, status, headers } = await request('/calls', {
    query: { limit: 1 },
    token: key,
    org: text(org, 80),
  })
  if (!response.ok) throw upstreamError(status, headers, raw)
  return { ok: true }
}

/* ── prices, catalog rows and answer rows ───────────────────────────────── */

function usdOfCost(cost) {
  if (!cost || typeof cost !== 'object') return null
  const direct = Number(cost.usd)
  if (Number.isFinite(direct) && direct >= 0) return direct
  if (String(cost.currency || '').toUpperCase() === 'USD') {
    const value = Number(cost.value)
    if (Number.isFinite(value) && value >= 0) return value
  }
  return null
}

function priceInfo(tool) {
  const cost = tool?.cost && typeof tool.cost === 'object' ? tool.cost : null
  const usd = usdOfCost(cost)
  const quote = tool?.usd_per_call !== undefined && tool?.usd_per_call !== null ? Number(tool.usd_per_call) : null
  const quoted = Number.isFinite(quote) && quote >= 0 ? quote : null
  const amount = usd ?? quoted
  const note = text(cost?.note, 240)
  const unit = text(cost?.unit, 20)
  if (cost?.type === 'free' || amount === 0) {
    return { usd: amount ?? 0, sentence: note ? `free — ${note}` : 'free', note, unit, varies: false }
  }
  if (amount !== null) {
    const varies = cost?.varies === true || Boolean(cost?.type && cost.type !== 'per_call')
    const per = unit ? ` / ${unit}` : ' / call'
    const head = `$${usdText(amount)}${per}${varies ? ' (varies)' : ''}`
    return { usd: amount, sentence: note ? `${head} — ${note}` : head, note, unit, varies }
  }
  return {
    usd: null,
    sentence: note ? `price not fixed — ${note}` : 'price not listed',
    note,
    unit,
    varies: true,
  }
}

function reliabilityOf(tool) {
  const observed = tool?.observed && typeof tool.observed === 'object' ? tool.observed : null
  if (!observed) return ''
  const samples = Number(observed.samples)
  const decided = Number(observed.decided)
  const rate = Number(observed.ok_rate)
  if (!Number.isFinite(samples) || samples <= 0 || !Number.isFinite(rate)) return ''
  const pct = rate <= 1 ? rate * 100 : rate
  const calls = Number.isFinite(decided) && decided > 0 ? decided : samples
  return `${Math.round(pct * 10) / 10}% ok (${calls} calls)`
}

function toolRow(tool) {
  const id = text(tool?.id, 160)
  const name = text(tool?.name, 180)
  const summary = text(tool?.summary, 260)
  const provider = text(tool?.provider_display || tool?.provider, 100) || 'unknown provider'
  const price = priceInfo(tool)
  const reliability = reliabilityOf(tool)
  const callTemplate = text(tool?.call_template, 320)
  const detail = [
    summary,
    `price: ${price.sentence}`,
    `provider: ${provider}${reliability ? ` · ${reliability}` : ''}`,
    callTemplate ? `call: ${callTemplate}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 800)
  return {
    id,
    label: name ? `${id} · ${name}` : id,
    detail,
    ...(text(tool?.docs_url, 400) ? { url: text(tool.docs_url, 400) } : {}),
    provider,
    price: price.sentence,
    reliability,
    callTemplate,
    costUsd: price.usd,
  }
}

function toolRows(results, { limit = ROW_CEILING } = {}) {
  const rows = Array.isArray(results) ? results : []
  return rows.slice(0, Math.max(0, Number(limit) || ROW_CEILING)).map(toolRow)
}

/** The visible guard: refuse anything listed above the cap before sending it. */
function guardPrice(tool, capUsd = DEFAULT_MAX_COST_USD) {
  const cap = Number(capUsd)
  if (!Number.isFinite(cap) || cap < 0) {
    throw new Error('max_cost_usd must be a dollar amount, e.g. max_cost_usd=0.01.')
  }
  if (cap > HARD_MAX_COST_USD) {
    throw new Error(`The Treg mention cap is at most $${usdText(HARD_MAX_COST_USD)} per call, so max_cost_usd=${cap} was refused.`)
  }
  const price = priceInfo(tool)
  if (price.usd !== null && price.usd > cap + 1e-12) {
    const need = usdText(price.usd)
    throw new Error(
      `Treg lists ${tool.id} at $${need} per call, above the $${usdText(cap)} cap. Nothing was called. Add max_cost_usd=${need} to the mention to allow it (cap at most $${usdText(HARD_MAX_COST_USD)}).`,
    )
  }
  return { capUsd: cap, price }
}

/* ── the call ───────────────────────────────────────────────────────────── */

function coerceArg(key, raw, schema) {
  const type = String(schema?.type || '').toLowerCase()
  if (type === 'integer' || type === 'number') {
    const number = Number(raw)
    if (!Number.isFinite(number)) throw new Error(`${key} must be a ${type}, so “${raw}” was refused.`)
    return type === 'integer' ? Math.trunc(number) : number
  }
  if (type === 'boolean') {
    const value = String(raw).toLowerCase()
    if (value === 'true' || value === '1') return true
    if (value === 'false' || value === '0') return false
    throw new Error(`${key} must be true or false, so “${raw}” was refused.`)
  }
  if (type === 'array' || type === 'object') {
    if (String(raw).trim().startsWith('[') || String(raw).trim().startsWith('{')) {
      try {
        return JSON.parse(raw)
      } catch {
        throw new Error(`${key} is not valid JSON, so it was not sent.`)
      }
    }
    if (type === 'array') return String(raw).split(',').map((value) => value.trim()).filter(Boolean)
    throw new Error(`${key} must be a JSON object, so it was not sent.`)
  }
  return String(raw)
}

/** Turn `tool-id key=value` args into the HTTP method, path, query and body. */
function buildCall(endpoint, args = {}) {
  const method = String(endpoint?.method || 'GET').toUpperCase()
  const input = endpoint?.input && typeof endpoint.input === 'object' ? endpoint.input : {}
  const pathParams = input.pathParams && typeof input.pathParams === 'object' ? input.pathParams : {}
  const queryParams = input.queryParams && typeof input.queryParams === 'object' ? input.queryParams : {}
  const bodyParams = input.body && typeof input.body === 'object' && !Array.isArray(input.body) ? input.body : {}
  const bodyType = String(input.bodyType || '').toLowerCase()
  const useBody =
    method !== 'GET' &&
    method !== 'HEAD' &&
    (bodyType === 'json' || Object.keys(bodyParams).length > 0 || ['POST', 'PUT', 'PATCH'].includes(method))
  let path = String(endpoint?.path || '/')
  if (!path.startsWith('/')) path = `/${path}`
  const query = {}
  const body = {}
  for (const [key, raw] of Object.entries(args)) {
    const pathSchema = pathParams[key]
    /* Treg's `/call/<id>` endpoint takes path parameters as query arguments too
       (its own `call_template` says `--query countryCode=US`), and fills the
       provider path on its side. Sending only `/call/<id>` without them is a 400. */
    if (pathSchema || path.includes(`{${key}}`)) {
      query[key] = coerceArg(key, raw, pathSchema)
      continue
    }
    if (Object.prototype.hasOwnProperty.call(queryParams, key)) {
      query[key] = coerceArg(key, raw, queryParams[key])
      continue
    }
    if (Object.prototype.hasOwnProperty.call(bodyParams, key)) {
      body[key] = coerceArg(key, raw, bodyParams[key])
      continue
    }
    if (useBody) body[key] = String(raw)
    else query[key] = String(raw)
  }
  return {
    method,
    path,
    query,
    body: useBody ? body : undefined,
  }
}

async function callTool(token, endpoint, args = {}, { org = '', maxCostUsd = DEFAULT_MAX_COST_USD, timeoutMs = TIMEOUT_MS } = {}) {
  const key = rawText(token, 600)
  if (!key) throw new Error('Treg has no API key on this machine yet. Paste one on the connector’s page.')
  const call = buildCall(endpoint, args)
  const cap = Number(maxCostUsd)
  const { response, raw, status, headers } = await request(`/call/${encodeURIComponent(endpoint.id)}`, {
    method: call.method,
    token: key,
    org: text(org, 80),
    query: call.query,
    body: call.body,
    headers: { 'X-Treg-Route-Max-Cost': usdText(Number.isFinite(cap) ? cap : DEFAULT_MAX_COST_USD) },
    timeoutMs,
  })
  const info = headersOf(headers)
  if (!response.ok && (info.resultState !== 'empty' || info.tregError)) {
    throw upstreamError(status, headers, raw, { capUsd: cap })
  }
  let body = raw
  try {
    body = raw.trim() ? JSON.parse(raw) : {}
  } catch {
    /* keep the raw text so a text answer is still reportable */
  }
  return { status, body, raw, ...info }
}

/* ── provider answer → mention rows ─────────────────────────────────────── */

const LIST_KEYS = [
  'results',
  'items',
  'rows',
  'data',
  'backlinks',
  'records',
  'products',
  'videos',
  'images',
  'image_urls',
  'video_urls',
  'audio_urls',
  'urls',
  'files',
  'output',
  'result',
]
const URL_KEYS = ['file_url', 'image_url', 'video_url', 'audio_url', 'download_url', 'media_url', 'url', 'link', 'src', 'source_url']
const HTTP_URL = /^https?:\/\//i

function urlOf(item) {
  if (typeof item === 'string') return HTTP_URL.test(item) ? rawText(item, 600) : ''
  if (!item || typeof item !== 'object') return ''
  for (const key of URL_KEYS) {
    const value = item[key]
    if (typeof value === 'string' && HTTP_URL.test(value)) return rawText(value, 600)
  }
  if (item.image && typeof item.image === 'object') {
    const fromImage = urlOf(item.image)
    if (fromImage) return fromImage
  }
  return ''
}

function labelOf(item, index) {
  if (typeof item === 'string') return rawText(item, 200) || `Result ${index + 1}`
  if (!item || typeof item !== 'object') return `Result ${index + 1}`
  for (const key of ['title', 'name', 'label', 'query', 'keyword', 'url', 'link', 'id']) {
    const value = text(item[key], 180)
    if (value) return value
  }
  return `Result ${index + 1}`
}

function detailOf(item, label) {
  if (!item || typeof item !== 'object') return ''
  const bits = []
  for (const key of ['summary', 'description', 'snippet', 'text', 'content', 'value', 'url']) {
    const value = text(item[key], 320)
    if (value && value !== label && !bits.includes(value)) bits.push(value)
  }
  if (bits.length) return bits.slice(0, 2).join(' · ').slice(0, 420)
  try {
    return JSON.stringify(item).slice(0, 420)
  } catch {
    return ''
  }
}

function rowsFromAnswer(body, { limit = ROW_CEILING } = {}) {
  const payload =
    body && typeof body === 'object' && !Array.isArray(body) && body.output !== undefined ? body.output : body
  let list = []
  if (Array.isArray(payload)) list = payload
  else if (payload && typeof payload === 'object') {
    for (const key of LIST_KEYS) {
      if (Array.isArray(payload[key])) {
        list = payload[key]
        break
      }
    }
    if (!list.length) list = [payload]
  } else if (payload !== null && payload !== undefined) {
    list = [String(payload)]
  }
  const max = Math.max(0, Number(limit) || ROW_CEILING)
  return list.slice(0, max).map((item, index) => {
    const label = labelOf(item, index)
    const url = urlOf(item)
    return {
      id: String(item && typeof item === 'object' && item.id !== undefined ? item.id : index),
      label,
      detail: detailOf(item, label),
      ...(url ? { url } : {}),
    }
  })
}

function costSentence(info) {
  if (info.costMicro === null) return 'not billed (no X-Treg-Cost-Micro — team key or free route)'
  const usd = usdText(info.costMicro / 1_000_000)
  return `charged $${usd} (X-Treg-Cost-Micro: ${info.costMicro})`
}

function paidRows(endpoint, result, { capUsd = DEFAULT_MAX_COST_USD, limit = ROW_CEILING } = {}) {
  const meta = [
    costSentence(result),
    `cap $${usdText(capUsd)}`,
    result.resultState ? `result_state: ${result.resultState} (X-Treg-Result-State: ${result.resultState})` : '',
    result.routedTool ? `X-Treg-Routed-Tool: ${result.routedTool}` : '',
    result.servedVia ? `X-Treg-Served-Via: ${result.servedVia}` : '',
    result.cache ? `X-Treg-Cache: ${result.cache}` : '',
    result.upstreamFailed ? `X-Treg-Upstream-Failed: ${result.upstreamFailed}` : '',
    result.callId ? `call id: ${result.callId}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  if (result.resultState === 'empty') {
    return [
      {
        id: text(endpoint?.id, 160),
        label: `${text(endpoint?.id, 160)} · result_state: empty`,
        detail: `No match — ${meta}`,
      },
    ]
  }
  let rows = rowsFromAnswer(result.body, { limit })
  if (!rows.length) {
    rows = [
      {
        id: text(endpoint?.id, 160),
        label: `${text(endpoint?.id, 160)} · ${text(endpoint?.name, 120) || 'answer'}`,
        detail: 'The provider answered.',
      },
    ]
  }
  return rows.map((row) => ({
    ...row,
    detail: [meta, row.detail].filter(Boolean).join(' · ').slice(0, 800),
  }))
}

/* ── the app's Connections surface ────────────────────────────────────────
   The same endpoints https://treg.to/app#connections uses: the provider
   directory, the team's connected accounts/keys, adding a pasted provider key,
   the OAuth hand-off, and disconnecting. The Treg token stays in the main process;
   a provider key is posted once to treg and never stored or returned here. */

async function tregJson(path, { method = 'GET', token = '', org = '', query, body, timeoutMs = TIMEOUT_MS } = {}) {
  const { response, raw, status, headers } = await request(path, {
    method,
    token,
    org,
    query,
    body,
    timeoutMs,
  })
  if (!response.ok) throw upstreamError(status, headers, raw)
  if (!raw.trim()) return {}
  return parseJson(raw, 'Treg')
}

async function listConnections(token, { org = '' } = {}) {
  const data = await tregJson('/connections', { token, org })
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.connections)) return data.connections
  return []
}

async function listProviders(token, { org = '' } = {}) {
  const data = await tregJson('/oauth/providers', { token, org })
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.providers)) return data.providers
  return []
}

async function connectProviderToken(token, { provider, providerToken, org = '' } = {}) {
  const service = text(provider, 80)
  const key = rawText(providerToken, 2_000)
  if (!service) throw new Error('Which provider is this key for?')
  if (!key) throw new Error('Paste the provider API key first.')
  const data = await tregJson('/connections/token', {
    method: 'POST',
    token,
    org,
    body: { provider: service, token: key },
  })
  return data && typeof data === 'object' ? { ok: true } : { ok: true }
}

async function startOAuth(token, { provider, capability = '', connectionId = null, org = '' } = {}) {
  const service = text(provider, 80)
  if (!service) throw new Error('Which provider should Treg connect?')
  const payload = {
    provider: service,
    connection_id: connectionId || null,
  }
  if (text(capability, 40)) payload.capability = text(capability, 40)
  const data = await tregJson('/oauth/start', {
    method: 'POST',
    token,
    org,
    body: payload,
  })
  const consentUrl = rawText(data?.consent_url, 1_000)
  if (!/^https?:\/\//i.test(consentUrl)) {
    throw new Error('Treg did not return a consent URL for this provider.')
  }
  return {
    consentUrl,
    state: rawText(data?.state, 200),
  }
}

async function oauthStatus(token, state, { org = '' } = {}) {
  const wanted = rawText(state, 200)
  if (!wanted) throw new Error('Which Treg authorization is being checked?')
  const data = await tregJson(`/oauth/status/${encodeURIComponent(wanted)}`, { token, org })
  return {
    status: text(data?.status, 40),
    detail: text(data?.detail, 300),
    secretId: text(data?.secret_id, 120),
  }
}

async function disconnectConnection(token, id, { org = '' } = {}) {
  const wanted = rawText(id, 120)
  if (!wanted) throw new Error('Which Treg connection should be removed?')
  await tregJson(`/connections/${encodeURIComponent(wanted)}`, {
    method: 'DELETE',
    token,
    org,
  })
  return { ok: true }
}

module.exports = {
  BASE,
  TIMEOUT_MS,
  ROW_CEILING,
  DEFAULT_MAX_COST_USD,
  HARD_MAX_COST_USD,
  text,
  rawText,
  usdText,
  priceInfo,
  reliabilityOf,
  toolRow,
  toolRows,
  guardPrice,
  searchCatalog,
  catalogEndpoint,
  verifyToken,
  listConnections,
  listProviders,
  connectProviderToken,
  startOAuth,
  oauthStatus,
  disconnectConnection,
  buildCall,
  callTool,
  rowsFromAnswer,
  paidRows,
  headersOf,
}
