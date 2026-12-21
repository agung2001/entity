/**
 * A fake YouTrack, as an injectable `fetch` — the dispatch tests write issues to
 * this and never to a network.
 *
 * It answers the REST calls `electron/connectors/youtrack/write.cjs` makes
 * (project lookup, create, command, state read, search/read existing) against an
 * in-memory tracker, and records every request so a test can count writes. `fail`
 * lets a test refuse one kind of call (`create`, `command`, `relate`, `search`,
 * `read`) a fixed number of times.
 *
 * The data is invented: projects `ACME` and `DEMO`, an origin under `example.test`.
 */
function createFakeYouTrack({ projects = ['ACME', 'DEMO'], fail = {} } = {}) {
  const issues = new Map()
  const counters = {}
  const requests = []
  const failing = { ...fail }

  const reply = (status, body) =>
    new Response(body === undefined ? '' : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })

  const take = (kind) => {
    if (failing[kind] > 0) {
      failing[kind] -= 1
      return true
    }
    return false
  }

  const nextKey = (project) => {
    let n = counters[project] || 0
    do n += 1
    while (issues.has(`${project}-${n}`))
    counters[project] = n
    return `${project}-${n}`
  }

  /** Seed an existing issue, as a teammate or another tool would have filed it. */
  function seedIssue({ project = 'ACME', key = '', summary = '', description = '', resolved = null, state = '', links = [], priority = '' } = {}) {
    const idReadable = key ? String(key).toUpperCase() : nextKey(project)
    const prefix = idReadable.split('-')[0]
    const n = Number(idReadable.split('-')[1]) || 0
    counters[prefix] = Math.max(counters[prefix] || 0, n)
    const issue = {
      idReadable,
      summary,
      description,
      links: [...links],
      priority,
      state: state || (resolved ? 'Resolved' : 'Submitted'),
      resolved: resolved || null,
    }
    issues.set(idReadable, issue)
    return issue
  }

  const rowOf = (issue) => ({
    idReadable: issue.idReadable,
    summary: issue.summary,
    description: issue.description,
    resolved: issue.resolved,
    links: issue.links,
    project: { shortName: issue.idReadable.split('-')[0] },
    customFields: [{ name: 'State', value: { name: issue.state } }],
  })

  async function fetch(input, init = {}) {
    const url = new URL(String(input))
    const method = String(init.method || 'GET').toUpperCase()
    const body = init.body ? JSON.parse(init.body) : null
    requests.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, headers: init.headers || {} })
    if (!/^Bearer \S+/.test(String(init.headers?.Authorization || ''))) return reply(401, { error: 'Unauthorized' })

    if (method === 'GET' && url.pathname === '/api/admin/projects') {
      const query = String(url.searchParams.get('query') || '').toUpperCase()
      return reply(
        200,
        projects
          .map((key, index) => ({ id: `0-${index}`, shortName: key }))
          .filter((row) => row.shortName.includes(query)),
      )
    }
    if (method === 'POST' && url.pathname === '/api/issues') {
      if (take('create')) return reply(500, { error: 'server_error', error_description: 'the tracker is down' })
      const key = projects[Number(String(body.project.id).split('-')[1])]
      const idReadable = nextKey(key)
      issues.set(idReadable, { idReadable, summary: body.summary, description: body.description || '', links: [], priority: '', state: 'Submitted', resolved: null })
      return reply(200, { id: `2-${issues.size}`, idReadable })
    }
    if (method === 'POST' && url.pathname === '/api/commands') {
      const query = String(body.query || '')
      const key = body.issues?.[0]?.idReadable
      const issue = issues.get(key)
      if (!issue) return reply(404, { error: 'not found' })
      if (take('command')) return reply(400, { error: 'bad command' })
      const relates = /^relates to (\S+)$/.exec(query)
      if (relates) {
        if (take('relate')) return reply(500, { error: 'link refused' })
        if (!issue.links.includes(relates[1])) issue.links.push(relates[1])
        return reply(200, {})
      }
      const priority = /^Priority (.+)$/.exec(query)
      if (priority) {
        issue.priority = priority[1]
        return reply(200, {})
      }
      return reply(400, { error: 'unknown command' })
    }
    if (method === 'GET' && url.pathname === '/api/issues') {
      const query = String(url.searchParams.get('query') || '')
      if (/^issue id:\s*/.test(query)) {
        if (take('read')) return reply(500, { error: 'server_error', error_description: 'the issue read is down' })
        const keys = query.replace(/^issue id:\s*/, '').split(/,\s*/).map((key) => key.toUpperCase())
        return reply(200, keys.filter((key) => issues.has(key)).map((key) => rowOf(issues.get(key))))
      }
      if (take('search')) return reply(500, { error: 'server_error', error_description: 'search is down' })
      const project = /(?:^|\s)project:\s*([A-Z][A-Z0-9_]*)/i.exec(query)?.[1]?.toUpperCase() || ''
      const unresolvedOnly = /#Unresolved/i.test(query)
      const rows = [...issues.values()]
        .filter((issue) => !project || issue.idReadable.startsWith(`${project}-`))
        .filter((issue) => !unresolvedOnly || !issue.resolved)
      return reply(200, rows.map(rowOf))
    }
    return reply(404, { error: 'no such route' })
  }

  const writes = () => requests.filter((request) => request.method === 'POST')
  return { fetch, issues, requests, writes, failing, seedIssue }
}

/** The tracker as `trackerOf` would answer it from `mcp.json`, minus the file. */
const fakeTracker = () => ({ base: 'https://tracker.example.test', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer test-token-not-real' } })

module.exports = { createFakeYouTrack, fakeTracker }
