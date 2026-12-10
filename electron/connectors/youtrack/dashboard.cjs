/**
 * What the team's YouTrack holds right now, read over the MCP endpoint this
 * workspace already declares in its own `mcp.json`.
 *
 * Two answers:
 *
 *   probe({ workspace })            can this tab be opened at all, and in whose name
 *   dashboard({ workspace, force }) every unresolved issue, and the resolved last 30 days,
 *                                   plus the current sprint on the board
 *
 * **No token is ever read out of this module into a reply.** The credential is one
 * header in one file (`servers.youtrack.headers.Authorization`); it is copied into
 * a request and nowhere else. A reply carries the *path* of the header, never its
 * value, and never the file's other headers — which is why a refused tab can say
 * "401 at that line" without putting a bearer in a renderer, a log or a screenshot.
 *
 * **Two reads, not twenty-seven.** YouTrack has no count endpoint, so every number
 * on the tab is computed from rows that already carry `State`, `Priority`,
 * `Assignee`, `project`, `created` and `resolved`. One `#Unresolved` read and one
 * `#Resolved resolved date: …` read carry all of them; summing per-tile queries
 * would cost ~20 round trips to re-derive what these two rows already say.
 *
 * **Every tool call is one of two reads.** `search_issues` and `get_current_user`
 * are the only tools this module can reach — not a filtered list of a bigger one,
 * a literal branch. The pool declares `create_issue`, `update_issue`, `log_work`
 * and their siblings; none of them has a call site here, so no amount of input can
 * reach one.
 *
 * **The sprint is the one read the pool cannot make.** Sprint membership is not a
 * custom field (this tracker has no `Sprint` field at all — measured) and the pool
 * declares no agile tool, so the board is only at `/agiles/<board>`. It is read with
 * two plain `GET`s on the REST origin of the same `url`, sending the same header: a
 * read, never a write, and a failure there downgrades that one card instead of the
 * tab. The board id is a constant, not a setting — the same one board this team
 * uses, so a workspace cannot point its sprint card at somebody else's.
 *
 * **Five minutes in this process's memory.** A dashboard is a moving number, so the
 * answer is cached per workspace for `CACHE_MS` and nothing is written to disk:
 * a restart reads again, `force` reads again, and the expiry does the rest.
 *
 * ponytail: `search_issues` caps `limit` at 20, so a count *is* a pagination. Read 1
 * alone is ~16 round trips on a 305-issue tracker. That is ~3 s cold and 0 ms
 * cached, which is why the tab paints its chrome first and the cache is warm on a
 * second open — not a spinner over an empty box.
 */
const path = require('node:path')
const workspaces = require('../../workspace-store.cjs')
const { createStore } = require('../_read-cache.cjs')

/* One workspace, one entry: the notion of a server called `youtrack` lives in
   `mcp.json`, and the tab's lock reads the same fact. */
const SERVER = 'youtrack'
const HEADER_PATH = `${SERVER}.headers.Authorization`
const PROTOCOL = '2025-06-18'
const CLIENT = { name: 'entity', version: '0.1.0' }

/* `limit` is capped at 20 by the server, so a page is 20 rows whatever is asked. */
const PAGE = 20
/* The hard stop: 60 pages a read. A tracker past this prints `truncated` and the
   tab says so rather than presenting a partial sum as the whole. */
const MAX_ROWS = 1200
/* How far back the resolved column looks. */
const WINDOW_DAYS = 30
/* Five minutes: long enough that flipping tabs costs nothing, short enough that a
   number is not stale by the time somebody acts on it. */
const CACHE_MS = 5 * 60_000
/* A probe is one question on the way to a tab that must not block: 8 s. A read is
   twenty-six of them: 12 s each, and the tab has already painted by then. */
const PROBE_TIMEOUT_MS = 8_000
const READ_TIMEOUT_MS = 12_000
/* Pages in flight. Two is measured, not guessed: six serial pages cost ~1.5 s and
   the same six in flight cost ~0.6 s, while sixteen at once is *slower* than
   serial — this server does not reward a burst. */
const CONCURRENCY = 2

/* The agile board. One board, not a setting: `/agiles/117-31` is this instance's
   project board, and a workspace that pointed it elsewhere would be reading a
   different team's sprint under this team's name. */
const SPRINT_BOARD = '117-31'
/* A sprint is a card beside the report, not the report: 8 s, then the card says it
   could not be read. */
const SPRINT_TIMEOUT_MS = 8_000
const SPRINT_FIELDS =
  'idReadable,summary,resolved,customFields(name,value(name)),links(linkType(name),issues(idReadable,resolved))'

/** `answer` per workspace, in this process only — a board is today's, not a month's.
 *  The shared store (`connectors/_read-cache.cjs`) brings the rule that matters here:
 *  an answer past its five minutes is **painted** with `stale: true` and re-read in the
 *  background, instead of holding the tab on a nine-second read. */
const cache = createStore({ ttlMs: CACHE_MS })

const DAY_MS = 86_400_000

const dayOf = (date) => date.toISOString().slice(0, 10)

function windowOf(now = Date.now()) {
  const until = new Date(now)
  const since = new Date(now - WINDOW_DAYS * DAY_MS)
  return { days: WINDOW_DAYS, since: dayOf(since), until: dayOf(until) }
}

/**
 * The definition this workspace holds, resolved once per call.
 *
 * `mcp(id)` hands back the pool as it is on disk — headers included — because the
 * main process is where a request is built. Nothing from `headers` travels back
 * out of `probe`/`dashboard`; only `HEADER_PATH` does.
 */
function definitionOf(id) {
  const record = workspaces.open(id)
  const pool = workspaces.mcp(id)
  const server = pool.servers?.[SERVER] || null
  const url = String(server?.url || '').trim()
  const headers =
    server?.headers && typeof server.headers === 'object' && !Array.isArray(server.headers)
      ? Object.fromEntries(
          Object.entries(server.headers).filter(([, value]) => typeof value === 'string'),
        )
      : {}
  let host = ''
  let base = ''
  try {
    const parsed = new URL(url)
    host = parsed.host
    /* Links, not requests: the pane builds `${base}/issue/<ID>` from this, so it is
       the origin and never the `/mcp` path. */
    base = parsed.origin
  } catch {
    host = ''
    base = ''
  }
  return {
    file: path.join(record.path, 'mcp.json'),
    server,
    url,
    headers,
    host,
    base,
  }
}

/** `HTTP <status>` is the whole sentence a person needs; the body is the server's. */
class Refusal extends Error {
  constructor(status, body) {
    super(`HTTP ${status}${body ? `: ${body}` : ''}`)
    this.status = status
    this.body = body
  }
}

/**
 * One Streamable-HTTP JSON-RPC session against the pool's own endpoint.
 *
 * Same shape as `mcp-tools.cjs`'s `httpSession` — the auth headers verbatim, the
 * MCP session id echoed back, SSE or JSON depending on what the server answers —
 * because a probe without the pool's bearer would report "no tools" for a server a
 * harness can use perfectly. The protocol version is the newer one: this endpoint
 * negotiates `2025-06-18`, and a stale version is a downgrade nobody asked for.
 */
async function session(definition, work, timeoutMs) {
  let id = ''

  const request = async (method, params) => {
    const notify = method.startsWith('notifications/')
    const payload = { jsonrpc: '2.0', method, ...(params ? { params } : {}) }
    if (!notify) payload.id = (request._next = (request._next || 0) + 1)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(definition.url, {
        method: 'POST',
        headers: {
          ...definition.headers,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(id ? { 'Mcp-Session-Id': id } : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      id = response.headers.get('mcp-session-id') || id
      const text = await response.text()
      if (response.status === 401 || response.status === 403) {
        throw new Refusal(response.status, text.slice(0, 200))
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`)
      }
      const messages = parsePayload(text, response.headers.get('content-type'))
      if (notify) return null
      const reply = messages.find((entry) => entry.id === payload.id)
      if (!reply) throw new Error('The server sent no JSON-RPC response.')
      if (reply.error) throw new Error(reply.error.message || 'The MCP request failed.')
      return reply.result
    } finally {
      clearTimeout(timer)
    }
  }

  await request('initialize', {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: CLIENT,
  })
  await request('notifications/initialized').catch(() => {})
  return work({ request })
}

function parsePayload(text, contentType) {
  if (String(contentType || '').includes('text/event-stream')) {
    const messages = []
    for (const block of String(text).split(/\n\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('\n')
      if (!data) continue
      try {
        messages.push(JSON.parse(data))
      } catch {
        /* an SSE comment or a partial frame */
      }
    }
    return messages
  }
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

/** Which of the five sentences a failure earns. Order matters: a refusal is a
 *  refusal before it is a timeout, and a DNS failure is offline before it is
 *  anything else. */
function stateOf(error) {
  if (error instanceof Refusal) return 'refused'
  if (error?.name === 'AbortError') return 'timeout'
  const code = String(error?.cause?.code || error?.code || '')
  if (['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) {
    return 'offline'
  }
  /* `fetch failed` with no code is still the network: the tab's banner says so
     rather than blaming the token for a dropped connection. */
  if (/fetch failed|network|getaddrinfo/i.test(String(error?.message || ''))) return 'offline'
  return 'offline'
}

function messageOf(state, error, timeoutMs, definition) {
  if (state === 'timeout') {
    return `${definition.host || 'The server'} did not answer in ${Math.round(timeoutMs / 1000)} s.`
  }
  if (state === 'refused') {
    return `${definition.host || 'The server'} refused the token — ${error.status}.`
  }
  return `Could not reach ${definition.host || 'the server'}: ${String(error?.message || error)}`
}

/** The lock's answer, asked once on mount so the tab can unlock before any count
 *  is fetched. `tools` is a count, not a list: the pool declares writes and this
 *  module must not be the place that names them. */
async function probe({ workspace } = {}) {
  const definition = definitionOf(workspace)
  const checkedAt = new Date().toISOString()
  const base = {
    state: 'missing',
    host: definition.host,
    file: definition.file,
    headerPath: HEADER_PATH,
    status: 0,
    message: '',
    login: '',
    name: '',
    tools: 0,
    checkedAt,
  }

  if (!definition.server || !definition.url) {
    return {
      ...base,
      message: `Dashboard needs a \`${SERVER}\` entry with a \`url\` in this workspace's \`mcp.json\`. The pool has ${definition.server ? 'one with no url' : 'none'}.`,
    }
  }

  try {
    return await session(
      definition,
      async ({ request }) => {
        /* The tools first: a server that answers `initialize` and declares no
           `search_issues` is not a dashboard, and saying so here is cheaper than
           discovering it on the first page of a read. */
        const listed = await request('tools/list', {})
        const tools = Array.isArray(listed?.tools) ? listed.tools : []
        if (!tools.some((tool) => tool?.name === 'search_issues')) {
          return {
            ...base,
            state: 'missing',
            message: `The endpoint answered, but declares no \`search_issues\` tool.`,
          }
        }
        /* Whose seat the token is: the "you" band is `for: me`, and `me` in
           YouTrack is the account behind the token, not the Entity user. */
        let login = ''
        let name = ''
        try {
          const me = await request('tools/call', { name: 'get_current_user', arguments: {} })
          const who = payloadOf(me)
          login = String(who?.login || '')
          name = String(who?.name || '')
        } catch {
          /* A token that may read issues but not name itself still unlocks the
             tab; the "you" band then says it cannot name the seat. */
        }
        /* One row: the cheapest proof that this token may actually read issues.
           `initialize` answering is not the same permission. */
        await request('tools/call', {
          name: 'search_issues',
          arguments: { query: '#Unresolved', limit: 1, offset: 0, customFieldsToReturn: FIELDS },
        })
        return { ...base, state: 'ok', status: 200, login, name, tools: tools.length }
      },
      PROBE_TIMEOUT_MS,
    )
  } catch (error) {
    const state = stateOf(error)
    return {
      ...base,
      state,
      status: Number(error?.status) || 0,
      message: messageOf(state, error, PROBE_TIMEOUT_MS, definition),
    }
  }
}

/** What `search_issues` needs in a reply for every number on the tab to be
 *  computable locally. Asking for fewer fields is asking for a second read. */
const FIELDS = ['Type', 'State', 'Priority', 'Assignee']

/** The tool's own envelope: `result.content[0].text` is a JSON string, and a tool
 *  that failed still answers 200 — `isError` is the only place that says so. */
function payloadOf(result) {
  if (result?.isError) {
    const text = result?.content?.[0]?.text
    throw new Error(String(text || 'The tool reported an error.').slice(0, 200))
  }
  const text = result?.content?.[0]?.text
  if (typeof text !== 'string') throw new Error('The tool returned no text payload.')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('The tool returned a payload that is not JSON.')
  }
}

/** `Assignee` arrives as a comma-joined string of logins, `[]` when empty, and —
 *  on a server that changes its mind — as objects. All three become logins. */
function assigneeList(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',')
  const out = []
  for (const entry of raw) {
    const login =
      typeof entry === 'string' ? entry.trim() : String(entry?.login || entry?.name || '').trim()
    if (login && login !== '[]') out.push(login)
  }
  return out
}

/** A REST custom field's display name, or `''`. The sprint read wants the same
 *  `State` the tool's rows carry, and REST spells it `[{name, value:{name}}]`.
 *  Structural on purpose: a field the instance does not declare is absent, not an
 *  error, and `''` is what the callers compare against. */
function customName(issue, field) {
  const list = Array.isArray(issue?.customFields) ? issue.customFields : []
  for (const entry of list) {
    if (String(entry?.name || '').toLowerCase() !== field.toLowerCase()) continue
    const value = entry?.value
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return String(value.name || value.login || '')
    }
    return String(value ?? '')
  }
  return ''
}

/** A row, cut to the eleven facts the tab reads. Everything else the tool sends
 *  stays in the main process. */
function rowOf(issue) {
  const fields = issue?.customFields && typeof issue.customFields === 'object' ? issue.customFields : {}
  return {
    id: String(issue?.id || ''),
    url: String(issue?.url || ''),
    summary: String(issue?.summary || ''),
    project: String(issue?.project || ''),
    reporter: String(issue?.reporter || ''),
    createdAt: String(issue?.createdAt || ''),
    updatedAt: String(issue?.updatedAt || ''),
    resolvedAt: issue?.resolvedAt ? String(issue.resolvedAt) : '',
    type: String(fields.Type || ''),
    state: String(fields.State || ''),
    priority: String(fields.Priority || ''),
    assignees: assigneeList(fields.Assignee),
  }
}

/**
 * One query, every page. `hasNextPage` decides whether to ask again and
 * `nextPageOffset` says where; the loop stops at `MAX_ROWS` and reports it.
 *
 * Ids are deduped: a tracker that changes under a paginated read can hand the same
 * issue back on two pages, and a count that double-counted one issue would be
 * wrong by exactly the amount nobody can see.
 */
async function readAll(call, query) {
  const rows = []
  const seen = new Set()
  const inFlight = new Set()
  let pages = 0
  let truncated = false
  let failure = null
  /* The frontier is the offset no answer has covered yet; the pump keeps
     `CONCURRENCY` pages in the air behind it. It overshoots by at most one page at
     the end, where an offset past the last row answers with an empty page and
     `hasNextPage: false` — which is the stop signal, not an error. */
  let frontier = 0
  let more = true
  let done = false

  const pump = () => {
    while (!done && more && inFlight.size < CONCURRENCY) {
      const offset = frontier
      frontier += PAGE
      const task = Promise.resolve()
        .then(() =>
          call({
            name: 'search_issues',
            arguments: { query, limit: PAGE, offset, customFieldsToReturn: FIELDS },
          }),
        )
        .then(payloadOf)
        .then((page) => {
          pages += 1
          const issues = Array.isArray(page?.issuesPage) ? page.issuesPage : []
          for (const issue of issues) {
            const row = rowOf(issue)
            if (!row.id || seen.has(row.id)) continue
            seen.add(row.id)
            rows.push(row)
          }
          if (rows.length >= MAX_ROWS) {
            /* The ceiling was reached: the rows in hand are real, the set is not
               whole, and the tab says so instead of summing it. */
            truncated = Boolean(page?.hasNextPage) || issues.length > 0
            done = true
            return
          }
          if (!page?.hasNextPage) {
            more = false
            return
          }
          const next = Number(page?.nextPageOffset)
          if (Number.isFinite(next) && next >= frontier) frontier = next
        })
        /* Swallowed here, re-thrown below: a rejection nobody awaited is a warning
           in the log and a half-read dashboard that looks complete. */
        .catch((error) => {
          failure = failure || error
          done = true
        })
        .finally(() => inFlight.delete(task))
      inFlight.add(task)
    }
  }

  pump()
  while (inFlight.size) {
    await Promise.race([...inFlight])
    pump()
  }
  if (failure) throw failure

  return { rows, pages, truncated }
}

/**
 * The current sprint, from the agile board.
 *
 * Two `GET`s on the REST origin of the same `url` with the same headers: the board
 * answers which sprint is current, the sprint answers its work items. Both are reads.
 * Sprint membership is *board* membership — this tracker has no `Sprint` custom
 * field at all (measured: `Priority, Type, State, Assignee, Subsystem, Fix versions,
 * Affected versions, Fixed in build, Due Date, Spent time, Issue points, Evaluator`),
 * so `/agiles/<board>/sprints/<id>/issues` is the only place the items exist and the
 * MCP tool pool cannot answer this at all.
 *
 * Four honest answers, because `sprint: null` alone cannot say which one:
 *
 *   ok          items were read
 *   empty       the sprint exists and has no work items yet
 *   no-sprint   the board answered "no current sprint" (all archived)
 *   unreadable  a read failed, and `detail` is the tracker's own sentence
 *
 * A failure here never fails the tab: it downgrades one card.
 */
async function readSprint(definition) {
  const base = definition.base
  if (!base) return { sprint: null, sprintState: { kind: 'unreadable', board: SPRINT_BOARD, detail: 'The connector\'s `url` is not a valid address.' } }
  const unbare = (value) => String(value || '').replace(/^Bearer\s+/i, '')
  const headers = { Accept: 'application/json' }
  for (const [key, value] of Object.entries(definition.headers)) {
    headers[key] = /^authorization$/i.test(key) ? `Bearer ${unbare(value)}` : value
  }

  const get = async (path, params) => {
    const url = new URL(base + path)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SPRINT_TIMEOUT_MS)
    try {
      const response = await fetch(url, { headers, signal: controller.signal })
      if (response.status === 401 || response.status === 403) {
        throw new Refusal(response.status, (await response.text()).slice(0, 200))
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`)
      }
      return await response.json()
    } finally {
      clearTimeout(timer)
    }
  }

  let current
  try {
    const agile = await get(`/api/agiles/${encodeURIComponent(SPRINT_BOARD)}`, {
      fields: 'currentSprint(id,name,start,finish)',
    })
    current = agile?.currentSprint
  } catch (error) {
    return {
      sprint: null,
      sprintState: {
        kind: 'unreadable',
        board: SPRINT_BOARD,
        detail: String(error?.message || error),
      },
    }
  }
  if (!current?.id) return { sprint: null, sprintState: { kind: 'no-sprint', board: SPRINT_BOARD } }

  let raw
  try {
    raw = await get(
      `/api/agiles/${encodeURIComponent(SPRINT_BOARD)}/sprints/${encodeURIComponent(current.id)}/issues`,
      { fields: SPRINT_FIELDS, $top: '200' },
    )
  } catch (error) {
    return {
      sprint: null,
      sprintState: {
        kind: 'unreadable',
        board: SPRINT_BOARD,
        detail: String(error?.message || error),
      },
    }
  }
  if (!Array.isArray(raw)) {
    return {
      sprint: null,
      sprintState: {
        kind: 'unreadable',
        board: SPRINT_BOARD,
        detail: 'The sprint issues could not be read.',
      },
    }
  }

  /* The card measures *related* work, not just items: each sprint item links the
     real tasks through "Relates", and a per-item bar that said 1/1 for "done"
     would hide twenty open tasks behind one finished container. An item's own state
     names a column; its links name the progress. `relatedDone` is deduplicated by
     id across the whole sprint, because two items may link the same task. */
  const progressState = /progress|review|test|discuss|verify/i
  const relatedDone = new Map()
  const items = raw.map((issue) => {
    const seen = new Set()
    let done = 0
    for (const link of issue?.links || []) {
      if (String(link?.linkType?.name || '').toLowerCase() !== 'relates') continue
      for (const linked of link?.issues || []) {
        const id = String(linked?.idReadable || '')
        if (!id || seen.has(id)) continue
        seen.add(id)
        const resolved = Boolean(linked?.resolved)
        if (resolved) done += 1
        relatedDone.set(id, Boolean(relatedDone.get(id)) || resolved)
      }
    }
    const state = customName(issue, 'State') || '—'
    return {
      id: String(issue?.idReadable || ''),
      summary: String(issue?.summary || ''),
      state,
      resolved: Boolean(issue?.resolved),
      related: seen.size,
      relatedDone: done,
    }
  })

  const total = items.length
  const done = items.filter((item) => item.resolved).length
  const open = items.filter(
    (item) => !item.resolved && !progressState.test(String(item.state)),
  ).length
  const relatedResolved = [...relatedDone.values()].filter(Boolean).length

  return {
    sprint: {
      id: String(current.id),
      name: String(current.name || 'Current sprint'),
      start: Number(current.start) || null,
      finish: Number(current.finish) || null,
      total,
      done,
      inProgress: total - done - open,
      open,
      related: relatedDone.size,
      relatedDone: relatedResolved,
      board: SPRINT_BOARD,
      // Most-linked work first: the items actually being worked on.
      items: items.sort((a, b) => b.related - a.related || a.id.localeCompare(b.id)),
    },
    sprintState: { kind: total ? 'ok' : 'empty', board: SPRINT_BOARD },
  }
}

/**
 * Both reads, side by side, with one of them allowed to fail.
 *
 * The unresolved read carries every tile but two; the resolved read carries the
 * other two and both "done" columns. A tracker that answers the first and times
 * out on the second is a *partial* tab — the tiles derived from the first are
 * real, the rest print `—` — never an empty box.
 */
async function readBoth(definition, timeoutMs) {
  const window = windowOf()
  const unresolvedQuery = '#Unresolved'
  const resolvedQuery = `#Resolved resolved date: ${window.since} .. ${window.until}`
  const queries = { unresolved: unresolvedQuery, resolved: resolvedQuery }
  const empty = { rows: null, pages: 0, truncated: false }
  /* Every tool call, counted where it is made. The reads card prints this rather
     than "2 reads": a count on this server *is* a pagination. */
  let calls = 0

  const answer = await session(
    definition,
    async ({ request }) => {
      const mine = async () => {
        try {
          calls += 1
          const who = payloadOf(
            await request('tools/call', { name: 'get_current_user', arguments: {} }),
          )
          return { login: String(who?.login || ''), name: String(who?.name || '') }
        } catch {
          /* A token that may read issues but not name itself still fills the tab;
             the "you" band then says it cannot name the seat. */
          return null
        }
      }
      const read = (query) =>
        readAll(
          async (payload) => {
            calls += 1
            return request('tools/call', payload)
          },
          query,
        ).catch((error) => ({ error }))

      const [me, first, second] = await Promise.all([
        mine(),
        read(unresolvedQuery),
        read(resolvedQuery),
      ])
      return { me, first, second }
    },
    timeoutMs,
  ).catch((error) => ({ error: error || new Error('The session did not open.') }))

  if (answer.error) {
    /* The session itself never opened, so neither read made it: one state for the
       whole tab, and the pane draws its refused panel from it. */
    const state = stateOf(answer.error)
    return {
      state,
      status: Number(answer.error?.status) || 0,
      message: messageOf(state, answer.error, timeoutMs, definition),
      window,
      me: null,
      unresolved: null,
      resolved: null,
      truncated: { unresolved: false, resolved: false },
      calls,
      errors: [{ read: 'both', state, message: String(answer.error?.message || answer.error) }],
      queries,
    }
  }

  const errors = []
  const settle = (name, value) => {
    if (value?.error) {
      errors.push({
        read: name,
        state: stateOf(value.error),
        /* The code the tracker itself sent, carried out of the read so the pane's
           refused panel can print 401, 403 or whatever else without guessing. */
        status: Number(value.error?.status) || 0,
        message: String(value.error?.message || value.error),
      })
      return empty
    }
    return value
  }
  const first = settle('unresolved', answer.first)
  const second = settle('resolved', answer.second)

  /* One read down is a *partial* tab, not a broken one: the tiles the other read
     carries render, the rest print `—`. Both down keeps the failure's own class so
     the pane can say "refused — 401" instead of the generic sentence. */
  const both = first.rows === null && second.rows === null
  const state = both ? errors[0]?.state || 'offline' : 'ok'

  return {
    state,
    /* This read's own code. `0` when the failure had none (a dropped connection has
       no HTTP status), which the pane turns into its 401 fallback. */
    status: both ? Number(errors[0]?.status) || 0 : 200,
    message: both ? errors[0]?.message || '' : '',
    window,
    me: answer.me,
    unresolved: first.rows,
    resolved: second.rows,
    truncated: { unresolved: first.truncated, resolved: second.truncated },
    calls,
    errors,
    queries,
  }
}

/**
 * The tab's data. Cached per workspace for `CACHE_MS`; `force` is the Refresh
 * button and nothing else.
 *
 * The reply carries `file` and `headerPath` and never the header itself — a
 * screenshot of a refused tab must not be a leaked token.
 */
async function dashboard({ workspace, force } = {}) {
  const definition = definitionOf(workspace)
  const readAt = new Date().toISOString()
  const base = {
    state: 'missing',
    host: definition.host,
    file: definition.file,
    headerPath: HEADER_PATH,
    status: 0,
    message: '',
    readAt,
    cached: false,
    cacheTtlMs: CACHE_MS,
    window: windowOf(),
    base: definition.base,
    me: null,
    unresolved: null,
    resolved: null,
    sprint: null,
    sprintState: { kind: 'unreadable', board: SPRINT_BOARD, detail: 'No read has answered yet.' },
    truncated: { unresolved: false, resolved: false },
    calls: 0,
    errors: [],
  }

  if (!definition.server || !definition.url) {
    return {
      ...base,
      message: `Dashboard needs a \`${SERVER}\` entry with a \`url\` in this workspace's \`mcp.json\`.`,
    }
  }

  const key = String(workspace)
  const held = cache.answer(key, { force })
  if (held) return held

  /* The sprint is a plain REST read beside the MCP session, not inside it: it is
     independent of the tool pool and of the two issue reads, so it runs alongside
     them and a failure on either side leaves the other standing. */
  const [answer, sprintAnswer] = await Promise.all([
    readBoth(definition, READ_TIMEOUT_MS),
    readSprint(definition),
  ])
  /* Named, not spread: `readBoth` owns the tab's `state` and `message`, and a
     spread of the sprint answer would paint that card's kind over them. */
  const full = {
    ...base,
    ...answer,
    sprint: sprintAnswer.sprint,
    sprintState: sprintAnswer.sprintState,
    readAt,
  }

  /* A failed read is not cached: the next open should try again rather than serve
     a refusal that a replaced token already fixed. */
  if (answer.state === 'ok') cache.store(key, full)
  else cache.drop(key)

  return full
}

/** The cache, dropped: a workspace switch must not paint one tracker's numbers into
 *  another's page. */
function forget(workspace) {
  if (workspace === undefined) cache.clear()
  else cache.delete(String(workspace))
}

module.exports = {
  probe,
  dashboard,
  /* The one reading of `mcp.json`'s youtrack server: the dispatch write
     (`write.cjs`) takes its origin and header from here, so the two cannot
     disagree about where the tracker is or which token it takes. */
  definitionOf,
  /* The cache, dropped. A test wants a clean read; nothing on the page calls it. */
  forget,
}
