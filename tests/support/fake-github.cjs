/**
 * A fake GitHub REST API for the review loop (ENTITY-111) — the routes
 * `electron/review-github.cjs` calls, in memory, through an injectable `fetch`.
 *
 * One repository, `acme/storefront`, unless the caller adds more. Pull requests
 * are added with `addPull`; comments, labels, check runs and statuses are kept as
 * GitHub keeps them, so a test can assert on exactly what Entity wrote.
 */
function createFakeGithub({ login = 'avery-bot', permissions = { push: true, triage: true } } = {}) {
  const repos = new Map()
  let commentId = 100

  function addRepo(name) {
    if (!repos.has(name)) repos.set(name, { labels: new Set(), pulls: new Map(), comments: new Map(), files: new Map(), checks: new Map(), statuses: new Map() })
    return repos.get(name)
  }
  addRepo('acme/storefront')

  function addPull(name, pr) {
    const repo = addRepo(name)
    const full = {
      state: 'open',
      draft: false,
      title: `PR ${pr.number}`,
      body: '',
      base: { ref: 'main', sha: 'b'.repeat(40) },
      mergeable: true,
      mergeable_state: 'clean',
      updated_at: '2026-12-14T08:00:00Z',
      html_url: `https://github.com/${name}/pull/${pr.number}`,
      ...pr,
      labels: (pr.labels || []).map((label) => ({ name: label })),
    }
    repo.pulls.set(pr.number, full)
    repo.comments.set(pr.number, [...(pr.comments || [])])
    repo.files.set(pr.number, pr.files || [{ filename: 'src/cart.ts', status: 'modified', changes: 12 }])
    return full
  }

  const reply = (status, body) => new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  async function fetch(url, init = {}) {
    const u = new URL(String(url))
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    const page = Number(u.searchParams.get('page') || 1)
    const list = (rows) => reply(200, page > 1 ? [] : rows)
    if (u.pathname === '/user') return reply(200, { login })
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(u.pathname)
    if (!m) return reply(404, { message: 'Not Found' })
    const repo = repos.get(m[1])
    if (!repo) return reply(404, { message: 'Not Found' })
    const rest = m[2] || ''
    let hit
    if (!rest && method === 'GET') return reply(200, { full_name: m[1], permissions })
    if (rest === '/pulls' && method === 'GET') return list([...repo.pulls.values()].filter((pr) => pr.state === u.searchParams.get('state') || !u.searchParams.get('state')))
    if ((hit = /^\/pulls\/(\d+)$/.exec(rest)) && method === 'GET') {
      const pr = repo.pulls.get(Number(hit[1]))
      return pr ? reply(200, { number: Number(hit[1]), ...pr }) : reply(404, { message: 'Not Found' })
    }
    if ((hit = /^\/pulls\/(\d+)\/files$/.exec(rest))) return list(repo.files.get(Number(hit[1])) || [])
    if (rest === '/issues' && method === 'GET') {
      const label = u.searchParams.get('labels')
      return list(
        [...repo.pulls.entries()]
          .filter(([, pr]) => pr.state === 'open' && pr.labels.some((row) => row.name === label))
          .map(([number, pr]) => ({ number, pull_request: {}, updated_at: pr.updated_at, labels: pr.labels })),
      )
    }
    if ((hit = /^\/issues\/(\d+)\/comments$/.exec(rest))) {
      const rows = repo.comments.get(Number(hit[1]))
      if (!rows) return reply(404, { message: 'Not Found' })
      if (method === 'GET') return list(rows)
      const row = { id: (commentId += 1), body: body.body, created_at: new Date().toISOString() }
      rows.push(row)
      return reply(201, row)
    }
    if (rest === '/labels') {
      if (method === 'GET') return list([...repo.labels].map((name) => ({ name })))
      repo.labels.add(body.name)
      return reply(201, { name: body.name })
    }
    if ((hit = /^\/issues\/(\d+)\/labels(?:\/(.+))?$/.exec(rest))) {
      const pr = repo.pulls.get(Number(hit[1]))
      if (!pr) return reply(404, { message: 'Not Found' })
      if (method === 'GET') return reply(200, pr.labels)
      if (method === 'DELETE') {
        pr.labels = pr.labels.filter((row) => row.name !== decodeURIComponent(hit[2]))
        return reply(200, pr.labels)
      }
      for (const name of body.labels) if (!pr.labels.some((row) => row.name === name)) pr.labels.push({ name })
      return reply(200, pr.labels)
    }
    if ((hit = /^\/commits\/([^/]+)\/check-runs$/.exec(rest))) return reply(200, { check_runs: repo.checks.get(hit[1]) || [] })
    if ((hit = /^\/commits\/([^/]+)\/status$/.exec(rest))) return reply(200, { statuses: repo.statuses.get(hit[1]) || [] })
    return reply(404, { message: `no fake for ${method} ${u.pathname}` })
  }

  const labelsOf = (name, number) => repos.get(name).pulls.get(number).labels.map((row) => row.name)
  const commentsOf = (name, number) => repos.get(name).comments.get(number)

  return { fetch, addRepo, addPull, repos, labelsOf, commentsOf }
}

module.exports = { createFakeGithub }
