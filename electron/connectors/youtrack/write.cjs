/**
 * Writing to YouTrack — the one write this connector has (ENTITY-105).
 *
 * **Every other file in this folder is a read, on purpose**, and that is still true:
 * the dashboard reaches two MCP tools by a literal branch and nothing else. Dispatch
 * is the reversal, so it lives here, in one file with a handful of verbs, the way
 * `connectors/threads/publish.cjs` holds the one Threads post — adding another write
 * means editing this file, which is exactly the friction a reversal should have.
 *
 * What it can do, and nothing more:
 *
 *   createIssue   POST /api/issues            a summary and a description in a project
 *   command       POST /api/commands          `relates to <KEY>`, `Priority <value>`
 *   readStates    GET  /api/issues?query=…    State and resolved, for the Dispatches panel
 *   searchIssues  GET  /api/issues?query=…    read-only project search for existing issues
 *   readIssue     GET  /api/issues?query=…    read-only validation of one issue key
 *
 * **The tracker comes from the workspace, never from this file.** The REST origin and
 * the `Authorization` header are the ones the read-only connector already uses, from
 * `mcp.json`'s `youtrack` server (`definitionOf`). No board, sprint or project key is
 * a constant here — the project keys are the automation's own dispatch settings — so a
 * reviewer can point a scratch profile at a fake tracker by changing one URL.
 *
 * **The token never leaves the request.** No error, log line or reply carries a
 * header value: a refusal names the status and the tracker's own sentence, and the
 * body it quotes is cut to 200 characters.
 *
 * **Never sets `tutorial-video`** (orca-board turns that tag into a video job), and
 * never writes a comment, a state or an assignee: an issue is filed and linked.
 *
 * `fetch` is injected so the unit pack talks to a fake; nothing here opens a socket
 * on its own.
 */
const { definitionOf } = require('./dashboard.cjs')

const TIMEOUT_MS = 15_000
/* The item's priority, on the ladder YouTrack ships with. An audit's severity is
   its priority (`critical` → Critical); a tracker whose Priority field holds other
   names still gets the issue — the priority line says it was not set. */
const PRIORITY = { critical: 'Critical', high: 'Major', medium: 'Normal', low: 'Minor', info: 'Minor' }
const KEY = /^[A-Z][A-Z0-9_]*-\d+$/
const PROJECT = /^[A-Z][A-Z0-9_]{0,19}$/
const ISSUE_FIELDS = 'idReadable,summary,description,resolved,project(shortName),customFields(name,value(name)),links(direction,linkType(name),issues(idReadable,summary,resolved))'

function coded(code, message, extra = {}) {
  const error = new Error(message)
  error.code = code
  Object.assign(error, extra)
  return error
}

/** The tracker's own sentence, short, and never a header. */
function saidOf(raw, status) {
  let said = ''
  try {
    const parsed = JSON.parse(raw)
    said = String(parsed?.error_description || parsed?.error || parsed?.message || '')
  } catch {
    said = String(raw || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  }
  return `YouTrack answered ${status}${said ? ` — ${said.slice(0, 200)}` : ''}`
}

/**
 * Where to write and with which header, from this workspace's `mcp.json`.
 * Refused with a sentence when there is no YouTrack server to write to.
 */
function trackerOf(workspace) {
  const definition = definitionOf(workspace)
  if (!definition.server) {
    throw coded('youtrack-missing', 'This workspace has no YouTrack server in mcp.json, so there is nowhere to file the items.')
  }
  if (!definition.base) throw coded('youtrack-missing', 'The YouTrack server in mcp.json has no valid url.')
  const unbare = (value) => String(value || '').replace(/^Bearer\s+/i, '')
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
  let token = false
  for (const [key, value] of Object.entries(definition.headers)) {
    if (/^authorization$/i.test(key)) {
      if (!unbare(value) || /^[*•]+$/.test(unbare(value))) continue
      headers.Authorization = `Bearer ${unbare(value)}`
      token = true
    }
  }
  if (!token) {
    throw coded('youtrack-token', 'The YouTrack server in mcp.json carries no token (a synced definition arrives parked) — paste it on the connector page.')
  }
  return { base: definition.base, headers }
}

function createClient({ base, headers, fetch: send = globalThis.fetch } = {}) {
  /* a project's internal id, by its key — asked once per client */
  const projectIds = new Map()

  async function request(method, path, { query = {}, body } = {}) {
    const url = new URL(base + path)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    let response
    try {
      response = await send(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw coded('youtrack-upstream', `YouTrack did not answer within ${TIMEOUT_MS / 1000} seconds.`)
    }
    const raw = await response.text().catch(() => '')
    if (!response.ok) {
      const code = response.status === 401 || response.status === 403 ? 'youtrack-token' : 'youtrack-upstream'
      throw coded(code, saidOf(raw, response.status), { status: response.status })
    }
    if (!raw) return {}
    try {
      return JSON.parse(raw)
    } catch {
      throw coded('youtrack-upstream', 'YouTrack returned an unreadable payload.')
    }
  }

  async function projectId(key) {
    if (projectIds.has(key)) return projectIds.get(key)
    const rows = await request('GET', '/api/admin/projects', { query: { fields: 'id,shortName', query: key, $top: '50' } })
    const hit = (Array.isArray(rows) ? rows : []).find((row) => String(row?.shortName || '').toUpperCase() === key)
    if (!hit?.id) throw coded('youtrack-project', `YouTrack has no project ${key} this token can write to.`)
    projectIds.set(key, String(hit.id))
    return String(hit.id)
  }

  /**
   * The projects this token can write to, `[{ key, name }]`, sorted by key: the
   * options of Properties → Dispatch's *Issues go to* picker. Read, so a tracker
   * that refuses is said here with its own sentence instead of being a typed key
   * that fails at dispatch.
   */
  async function projects() {
    const rows = await request('GET', '/api/admin/projects', { query: { fields: 'id,shortName,name', $top: '500' } })
    return (Array.isArray(rows) ? rows : [])
      .map((row) => ({ key: String(row?.shortName || '').toUpperCase(), name: String(row?.name || row?.shortName || '') }))
      .filter((row) => /^[A-Z][A-Z0-9_]{0,19}$/.test(row.key))
      .sort((a, b) => a.key.localeCompare(b.key))
  }

  /** One REST issue row, in the small shape dispatch matches against. */
  function issueView(row) {
    const key = String(row?.idReadable || '').toUpperCase()
    const projectValue = row?.project && typeof row.project === 'object' ? row.project.shortName : row?.project
    const project = String(projectValue || key.split('-')[0] || '').toUpperCase()
    const state = (row?.customFields || []).find((field) => field?.name === 'State')?.value?.name || ''
    const links = []
    for (const link of Array.isArray(row?.links) ? row.links : []) {
      if (typeof link === 'string') links.push(link.toUpperCase())
      else for (const issue of Array.isArray(link?.issues) ? link.issues : []) {
        const linked = typeof issue === 'string' ? issue : issue?.idReadable
        if (linked) links.push(String(linked).toUpperCase())
      }
    }
    return {
      key,
      summary: String(row?.summary || ''),
      description: String(row?.description || ''),
      resolved: Boolean(row?.resolved),
      state: String(state),
      project,
      links: [...new Set(links.filter((item) => KEY.test(item)))],
    }
  }

  /**
   * Read-only search in one project. `query` is extra YouTrack search terms; the
   * project and `#Unresolved` (unless `includeResolved`) are always added here.
   */
  async function searchIssues({ project, query = '', includeResolved = false, limit = 200 } = {}) {
    const key = String(project || '').trim().toUpperCase()
    if (!PROJECT.test(key)) throw coded('youtrack-project', `“${project || '(empty)'}” is not a YouTrack project key.`)
    const extra = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 500)
    const terms = [`project: ${key}`, includeResolved ? '' : '#Unresolved', extra].filter(Boolean).join(' ')
    const top = Math.min(Math.max(Number(limit) || 200, 1), 200)
    const rows = await request('GET', '/api/issues', {
      query: { query: terms, fields: ISSUE_FIELDS, $top: String(top) },
    })
    return (Array.isArray(rows) ? rows : []).map(issueView).filter((row) => row.project === key)
  }

  /** Read one issue for validation — a readable issue key, never a write. */
  async function readIssue(key) {
    const wanted = String(key || '').trim().toUpperCase()
    if (!KEY.test(wanted)) throw coded('youtrack-key', `“${key || '(empty)'}” is not a YouTrack issue key.`)
    const rows = await request('GET', '/api/issues', {
      query: { query: `issue id: ${wanted}`, fields: ISSUE_FIELDS, $top: '1' },
    })
    const found = (Array.isArray(rows) ? rows : []).map(issueView).find((row) => row.key === wanted)
    if (!found) throw coded('youtrack-missing-issue', `${wanted} was not found or is not readable in YouTrack.`)
    return found
  }

  /** One issue. Answers its readable key (`ACME-12`). */
  async function createIssue({ project, summary, description }) {
    const id = await projectId(project)
    const made = await request('POST', '/api/issues', {
      query: { fields: 'id,idReadable' },
      body: { project: { id }, summary: String(summary).slice(0, 250), description: String(description || '') },
    })
    const key = String(made?.idReadable || '')
    if (!KEY.test(key)) throw coded('youtrack-upstream', 'YouTrack created the issue but returned no key, so it cannot be linked.')
    return key
  }

  /** A command on one issue — the way YouTrack links and sets fields. */
  const command = (key, query) => request('POST', '/api/commands', { body: { query, issues: [{ idReadable: key }] } })

  /** `relates to <parent>` — the link orca-board reads, in either direction. */
  const relate = (key, parent) => command(key, `relates to ${parent}`)

  /** Priority, best-effort: a tracker with other value names keeps the issue. */
  async function prioritise(key, priority) {
    const value = PRIORITY[priority]
    if (!value) return ''
    try {
      await command(key, `Priority ${value}`)
      return value
    } catch (error) {
      return ''
    }
  }

  /** State and resolved for a list of keys — the Dispatches panel's one read. */
  async function readStates(keys) {
    const wanted = [...new Set((keys || []).filter((key) => KEY.test(key)))].slice(0, 100)
    if (!wanted.length) return {}
    const rows = await request('GET', '/api/issues', {
      query: {
        query: `issue id: ${wanted.join(', ')}`,
        fields: 'idReadable,resolved,customFields(name,value(name))',
        $top: String(wanted.length),
      },
    })
    const out = {}
    for (const row of Array.isArray(rows) ? rows : []) {
      const state = (row?.customFields || []).find((field) => field?.name === 'State')?.value?.name || ''
      out[String(row.idReadable)] = { state: String(state), resolved: Boolean(row?.resolved) }
    }
    return out
  }

  return { createIssue, command, relate, prioritise, readStates, searchIssues, readIssue, projects }
}

module.exports = { PRIORITY, trackerOf, createClient, saidOf }
