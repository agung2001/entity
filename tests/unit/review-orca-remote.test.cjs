/**
 * The server agent's GitHub repository is read, not typed (ENTITY-112): `orca repo
 * list --json` on the ssh host that was picked, its origin URL turned into
 * `owner/name`, and an Orca that is not running said in a sentence.
 *
 * A fake `ssh` stands in for the host: it records the argv it was given and answers
 * with what `orca … --json` prints, so the test checks the transport (one command,
 * argv not a shell) and the reading (which repositories survive) separately.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const { createRemoteOrcaCli, remoteProjects, slugOfRemote } = require('../../electron/review-orca.cjs')

/** An `orca repo list` row, as the CLI prints it on the server. */
const repoRow = (path, remote, label = '') => ({
  id: `id-${path}`,
  path,
  kind: 'git',
  displayName: path.split('/').filter(Boolean).pop(),
  gitRemoteIdentity: remote ? { remoteUrl: remote } : null,
  repoIcon: label ? { label } : null,
})

const statusJson = (running) =>
  JSON.stringify({
    id: 'local-status',
    ok: true,
    result: { app: { running }, runtime: { reachable: running } },
  })

const reposJson = (repos) => JSON.stringify({ id: 'r', ok: true, result: { repos } })

/**
 * A fake ssh: `runs` records every `[host, command]`, and `reply` answers by
 * command. It also proves nothing was shell-quoted into a path: the command is
 * always the fixed `orca … --json` argv.
 */
function fakeSsh(reply) {
  const runs = []
  const exec = (file, args, options, cb) => {
    assert.equal(file, 'ssh', 'every call goes through ssh')
    const host = args[args.length - 2]
    const command = args[args.length - 1]
    runs.push({ args: [...args], host, command })
    const answer = reply(host, command)
    setImmediate(() => {
      if (answer instanceof Error) cb(answer, '', answer.message)
      else cb(null, answer, '')
    })
  }
  return { exec, runs }
}

test('an origin URL names a GitHub repository, an alias included', () => {
  assert.equal(slugOfRemote('git@github.com:acme/storefront.git'), 'acme/storefront')
  assert.equal(slugOfRemote('https://github.com/acme/storefront'), 'acme/storefront')
  assert.equal(slugOfRemote('https://github.com/acme/storefront.git/'), 'acme/storefront')
  /* the ssh alias a laptop uses for a second GitHub account is still GitHub */
  assert.equal(slugOfRemote('git@github-work:acme/storefront.git'), 'acme/storefront')
  /* a repository whose origin is somewhere else is not offered as a GitHub one */
  assert.equal(slugOfRemote('git@gitlab.com:acme/storefront.git'), '')
  assert.equal(slugOfRemote(''), '')
})

test('the repositories come from the server, sorted, with their GitHub name', async () => {
  const { exec, runs } = fakeSsh((host, command) =>
    command === 'orca status --json'
      ? statusJson(true)
      : reposJson([
          repoRow('/home/ubuntu/hotman', 'git@github-artistudio:artistudioxyz/hotman.git'),
          repoRow('/home/ubuntu/cron', '', 'artistudioxyz/ubuntu-cron'),
          repoRow('/home/ubuntu/notes', 'git@gitlab.com:acme/notes.git'),
          repoRow('/home/ubuntu/replay', 'git@github.com:acme/replay.git'),
        ]),
  )
  const answer = await remoteProjects({ server: 'build-1', exec, ask: true })

  assert.equal(answer.running, true)
  assert.deepEqual(answer.repos.map((row) => row.slug), ['acme/replay', 'artistudioxyz/hotman', 'artistudioxyz/ubuntu-cron'])
  /* the GitLab one is counted, not silently dropped */
  assert.equal(answer.skipped, 1)

  /* two commands, both on the picked host, and neither built by the page */
  assert.deepEqual(runs.map((run) => run.command), ['orca status --json', 'orca repo list --json'])
  for (const run of runs) assert.equal(run.host, 'build-1')
  assert.ok(runs[0].args.includes('BatchMode=yes'), 'no prompt can hang a dialog')
  assert.ok(runs[0].args.includes('ConnectTimeout=10'))
})

test('Orca not running over there is a sentence, not a throw and not an empty list', async () => {
  const { exec, runs } = fakeSsh(() => statusJson(false))
  const answer = await remoteProjects({ server: 'build-2', exec, ask: true })

  assert.equal(answer.running, false)
  assert.deepEqual(answer.repos, [])
  assert.match(answer.detail, /not running/)
  assert.equal(runs.length, 1, 'a stopped Orca is not asked for its repositories')
})

test('a host that does not answer is said with ssh’s own line', async () => {
  const { exec } = fakeSsh(() => new Error('ssh: connect to host build-3 port 22: Connection refused'))
  const answer = await remoteProjects({ server: 'build-3', exec, ask: true })

  assert.equal(answer.running, false)
  assert.deepEqual(answer.repos, [])
  assert.match(answer.detail, /Connection refused/)
})

test('a host name that could be read as an ssh option never reaches ssh', async () => {
  const { exec, runs } = fakeSsh(() => statusJson(true))
  for (const server of ['', '-oProxyCommand=calc.exe', 'build 4']) {
    await assert.rejects(() => remoteProjects({ server, exec, ask: true }), /ssh host name/)
    assert.throws(() => createRemoteOrcaCli({ server, exec }), /ssh host name/)
  }
  assert.equal(runs.length, 0)
})

test('the dialog opening again is answered from the half-minute cache', async () => {
  const { exec, runs } = fakeSsh((host, command) =>
    command === 'orca status --json' ? statusJson(true) : reposJson([repoRow('/srv/repo', 'git@github.com:acme/storefront.git')]),
  )
  const first = await remoteProjects({ server: 'build-5', exec })
  const second = await remoteProjects({ server: 'build-5', exec })
  assert.deepEqual(first, second)
  assert.equal(runs.length, 2, 'two commands for the first read, nothing for the second')

  /* *Ask again* is the one way past the cache */
  await remoteProjects({ server: 'build-5', exec, ask: true })
  assert.equal(runs.length, 4)
})
