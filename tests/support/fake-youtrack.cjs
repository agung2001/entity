/**
 * A fake YouTrack, as an injectable `fetch` — the dispatch tests write issues to
 * this and never to a network.
 *
 * It answers the four REST calls `electron/connectors/youtrack/write.cjs` makes
 * (project lookup, create, command, state read) against an in-memory tracker, and
 * records every request so a test can count writes. `fail` lets a test refuse one
 * kind of call (`create`, `command`, `relate`) a fixed number of times.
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
      counters[key] = (counters[key] || 0) + 1
      const idReadable = `${key}-${counters[key]}`
      issues.set(idReadable, { idReadable, summary: body.summary, description: body.description, links: [], priority: '', state: 'Submitted', resolved: null })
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
        issue.links.push(relates[1])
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
      const keys = String(url.searchParams.get('query') || '').replace(/^issue id:\s*/, '').split(/,\s*/)
      return reply(
        200,
        keys.filter((key) => issues.has(key)).map((key) => {
          const issue = issues.get(key)
          return { idReadable: key, resolved: issue.resolved, customFields: [{ name: 'State', value: { name: issue.state } }] }
        }),
      )
    }
    return reply(404, { error: 'no such route' })
  }

  const writes = () => requests.filter((request) => request.method === 'POST')
  return { fetch, issues, requests, writes, failing }
}

/** The tracker as `trackerOf` would answer it from `mcp.json`, minus the file. */
const fakeTracker = () => ({ base: 'https://tracker.example.test', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer test-token-not-real' } })

module.exports = { createFakeYouTrack, fakeTracker }
