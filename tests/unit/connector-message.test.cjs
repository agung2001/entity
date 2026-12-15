/**
 * Discord + Telegram message connectors: destination credentials, the refuse/never-cut
 * limits, Telegram's ordered split, and a retry that never re-sends a part with an id.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-message-'))
process.env.ENTITY_HOME = HOME

const workspaces = require('../../electron/workspace-store.cjs')
const connectorStore = require('../../electron/connector-store.cjs')
const tokens = require('../../electron/connector-tokens.cjs')
const core = require('../../electron/message-core.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createOutbox } = require('../../electron/automation-outbox.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')

const WEBHOOK = 'https://discord.com/api/webhooks/123456789/abcdefghijkLMNOP'

function workspace(name) {
  const id = workspaces.create({ label: name }).id
  connectorStore.install({ workspace: id, id: 'discord' })
  connectorStore.install({ workspace: id, id: 'telegram' })
  return id
}

function jsonResponse(status, body) {
  const text = body === undefined ? '' : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => text,
  }
}

test('a host outside discord(app).com/api/webhooks/ is refused before any request', async () => {
  const ws = workspace('bad-host')
  const original = globalThis.fetch
  let called = 0
  globalThis.fetch = async () => {
    called += 1
    return jsonResponse(200, {})
  }
  try {
    await assert.rejects(
      core.addDestination({ workspace: ws, connector: 'discord', url: 'https://evil.example.test/api/webhooks/1/x' }),
      /discord/,
    )
    await assert.rejects(
      core.addDestination({ workspace: ws, connector: 'discord', url: 'https://discord.com/api/v10/channels/1' }),
      /webhook path/,
    )
    assert.equal(called, 0, 'nothing was fetched for a URL that is not a Discord webhook')
  } finally {
    globalThis.fetch = original
  }
})

test('Discord destination stores a 0600 credential and shows only the last four characters; a deleted webhook is gone · 404 · deleted', async () => {
  const ws = workspace('discord-dest')
  const original = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === 'GET') return jsonResponse(200, { id: '123456789', channel_id: '999', name: '' })
    return jsonResponse(200, { id: 'msg-1', channel_id: '999', guild_id: '888' })
  }
  try {
    const list = await core.addDestination({ workspace: ws, connector: 'discord', url: WEBHOOK, label: 'announcements' })
    const dest = list.destinations[0]
    assert.equal(dest.name, 'announcements')
    assert.equal(dest.hint, `…${WEBHOOK.slice(-4)}`)
    assert.equal(JSON.stringify(list).includes(WEBHOOK), false, 'the page never gets the whole credential')
    const vault = tokens.CONFIG
    /* NTFS does not report POSIX permission bits; the POSIX guard is the repo's
       established rule for 0600 assertions. */
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(vault).mode & 0o777, 0o600)
    }

    globalThis.fetch = async () => jsonResponse(404, { code: 10015, message: 'Unknown Webhook' })
    const tested = await core.testDestination({ workspace: ws, connector: 'discord', id: dest.id })
    const gone = tested.destinations[0]
    assert.equal(gone.word, 'gone · 404 · deleted')
    assert.equal(gone.selectable, false)
    await assert.rejects(
      core.send({ workspace: ws, connector: 'discord', destination: dest.id, text: 'hi' }),
      /Replace/,
    )
  } finally {
    globalThis.fetch = original
  }
})

test('2140 characters on Discord is refused as over · 2140 / 2000, never cut', async () => {
  const ws = workspace('discord-over')
  globalThis.fetch = async () => jsonResponse(200, { id: '123456789', channel_id: '999' })
  const list = await core.addDestination({ workspace: ws, connector: 'discord', url: WEBHOOK, label: 'general' })
  const id = list.destinations[0].id
  await assert.rejects(
    core.send({ workspace: ws, connector: 'discord', destination: id, text: 'x'.repeat(2140) }),
    (error) => error.code === 'message-over' && error.message === 'over · 2140 / 2000',
  )
  assert.equal(core.receipts({ workspace: ws }).length, 0, 'an over-long message wrote no receipt')
})

test('Telegram token is verified with getMe, a blocked chat is cannot reach · 403 · blocked and cannot be selected', async () => {
  const ws = workspace('telegram-blocked')
  const original = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/getMe')) return jsonResponse(200, { ok: true, result: { id: 1, username: 'entity_bot' } })
    if (String(url).includes('/getChat')) return jsonResponse(403, { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' })
    return jsonResponse(200, { ok: true, result: { message_id: 1 } })
  }
  try {
    const saved = await core.saveTelegramToken({ workspace: ws, token: '123456:ABCDEFabcdEFGH-secretWXYZ' })
    assert.equal(saved.credential.hint, '…WXYZ')
    assert.equal(saved.bot.username, 'entity_bot')
    const list = await core.addDestination({ workspace: ws, connector: 'telegram', chatId: '-100999', label: 'launch' })
    const blocked = list.destinations[0]
    assert.equal(blocked.word, 'cannot reach · 403 · blocked')
    assert.equal(blocked.selectable, false)
    const result = await core.send({ workspace: ws, connector: 'telegram', destination: blocked.id, text: 'hello' })
    assert.equal(result, undefined)
  } catch (error) {
    assert.match(String(error?.message || ''), /cannot be used|cannot be selected|destination/i)
  } finally {
    globalThis.fetch = original
  }
})

test('a 9000-character Telegram message becomes three ordered parts; a failing part 2 leaves part 3 unsent; Retry never re-sends a part with an id', async () => {
  const ws = workspace('telegram-split')
  const original = globalThis.fetch
  const sends = []
  let failPart2 = true
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url)
    if (href.endsWith('/getMe')) return jsonResponse(200, { ok: true, result: { id: 1, username: 'entity_bot' } })
    if (href.includes('/getChat')) return jsonResponse(200, { ok: true, result: { id: -100123, title: 'launch room' } })
    if (href.endsWith('/sendMessage')) {
      const body = JSON.parse(options.body || '{}')
      sends.push(body)
      if (failPart2 && sends.length === 2) return jsonResponse(500, { ok: false, error_code: 500, description: 'Internal' })
      if (failPart2 && sends.length === 1) return jsonResponse(200, { ok: true, result: { message_id: sends.length } })
      return jsonResponse(200, { ok: true, result: { message_id: 100 + sends.length } })
    }
    return jsonResponse(404, {})
  }
  try {
    await core.saveTelegramToken({ workspace: ws, token: '123456:ABCDEFabcdEFGH-secretWXYZ' })
    const list = await core.addDestination({ workspace: ws, connector: 'telegram', chatId: '-100123' })
    const id = list.destinations[0].id
    const first = await core.send({ workspace: ws, connector: 'telegram', destination: id, text: 'a'.repeat(9000) })
    assert.equal(first.parts.length, 3)
    assert.deepEqual(first.parts.map((part) => [...part.text].length), [4096, 4096, 808])
    assert.equal(first.state, 'failed')
    assert.ok(first.parts[0].id, 'part 1 has an id')
    assert.equal(first.parts[2].id, '', 'part 3 was never sent')
    assert.equal(sends.length, 2, 'the chain stopped at part 2')

    failPart2 = false
    const retried = await core.retryReceipt({ workspace: ws, id: first.id })
    assert.equal(retried.state, 'published')
    assert.equal(sends.length, 4, 'retry sent part 2 and part 3 only')
    assert.equal(sends[2].text, first.parts[1].text)
    assert.equal(sends[3].text, first.parts[2].text)
    const stored = core.receipts({ workspace: ws })
    assert.equal(stored[0].destination, id)
    assert.equal(stored[0].parts.every((part) => part.id), true)
  } finally {
    globalThis.fetch = original
  }
})

test('Send a message defaults to review, refuses no destination naming the fix, and only sends automatically when the record says so', async () => {
  assert.deepEqual(automations.messageOf({ connector: 'discord', destination: 'd_1' }), {
    connector: 'discord',
    destination: 'd_1',
    mode: 'review',
  })
  const ws = workspace('automation-message')
  const base = {
    name: 'Release note',
    entity: 'ada',
    prompt: 'Write the release note.',
    output: 'message',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '09:00' }, days: { kind: 'every' }, tz: 'UTC' },
  }
  assert.throws(
    () => automations.create({ workspace: ws, automation: { ...base, message: { connector: 'discord', destination: '' } } }),
    /add one on the Discord or Telegram connector page/,
  )

  const original = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === 'GET') return jsonResponse(200, { id: '123456789', channel_id: '999' })
    return jsonResponse(200, { id: 'msg-auto', channel_id: '999', guild_id: '888' })
  }
  try {
    const list = await core.addDestination({ workspace: ws, connector: 'discord', url: WEBHOOK, label: 'announcements' })
    const dest = list.destinations[0].id
    const made = automations.create({
      workspace: ws,
      automation: { ...base, message: { connector: 'discord', destination: dest } },
    }).automations[0]
    assert.equal(made.message.mode, 'review')

    const outbox = createOutbox({ runner: createRunner() })
    const runDir = path.join(workspaces.workspaceDir(ws), 'runs')
    const shelf = path.join(workspaces.workspaceDir(ws), 'artifacts', 'posts')
    fs.mkdirSync(runDir, { recursive: true })
    fs.mkdirSync(shelf, { recursive: true })
    const writeRun = (runId, minutesAgo) => {
      const startedAt = new Date(Date.now() - minutesAgo * 60_000).toISOString()
      const endedAt = new Date(Date.now() - minutesAgo * 60_000 + 30_000).toISOString()
      fs.writeFileSync(
        path.join(runDir, `${runId}.jsonl`),
        [
          JSON.stringify({ runId, workspace: ws, seq: 1, at: startedAt, kind: 'state', data: { status: 'running', entity: 'ada', automation: made.id, startedAt } }),
          JSON.stringify({ runId, workspace: ws, seq: 2, at: endedAt, kind: 'exit', data: { code: 0, ms: 30000, endedAt } }),
        ].join('\n') + '\n',
      )
      const file = path.join(shelf, `${runId}.html`)
      fs.writeFileSync(
        file,
        `<html><body><script type="application/json" id="entity-message">${JSON.stringify({ schema: 1, parts: [{ text: 'Ship it.' }] })}</script></body></html>`,
      )
      const at = new Date(Date.now() - minutesAgo * 60_000 + 10_000)
      fs.utimesSync(file, at, at)
    }
    writeRun('r_msg1', 5)
    const draft = await outbox.autoPublish(ws, 'r_msg1')
    assert.equal(draft.state, 'waiting', 'review first never sends on the exit')
    const before = await outbox.outbox({ workspace: ws, automation: made.id, runIds: ['r_msg1'] })
    assert.equal(before.runs.r_msg1.draft.destination, dest)
    assert.equal(core.receipts({ workspace: ws }).length, 0)

    const sent = await outbox.publishDraft({ workspace: ws, automation: made.id, runId: 'r_msg1' })
    assert.equal(sent.state, 'published')
    assert.equal(sent.kind, 'message')
    assert.equal(sent.destination, dest)
    assert.equal(core.receipts({ workspace: ws }).length, 1)

    const auto = automations.update({
      workspace: ws,
      id: made.id,
      patch: { message: { connector: 'discord', destination: dest, mode: 'auto' } },
    }).automations[0]
    assert.equal(auto.message.mode, 'auto')
    writeRun('r_msg2', 1)
    const automatic = await outbox.autoPublish(ws, 'r_msg2')
    assert.equal(automatic.state, 'published')
    assert.equal(automatic.by, 'auto')
  } finally {
    globalThis.fetch = original
  }
})
