const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-messaging-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const connectorStore = require('../../electron/connector-store.cjs')
const connectorTokens = require('../../electron/connector-tokens.cjs')
const catalog = require('../../electron/connector-catalog.cjs')
const registry = require('../../electron/connectors/registry.cjs')
const router = require('../../electron/connector-router.cjs')
const mentions = require('../../electron/mention-ref.cjs')
const discord = require('../../electron/connectors/discord/dashboard.cjs')
const discordApi = require('../../electron/connectors/discord/api.cjs')
const telegram = require('../../electron/connectors/telegram/dashboard.cjs')
const telegramApi = require('../../electron/connectors/telegram/api.cjs')
const automations = require('../../electron/automations-store.cjs')
const { parsePost, checkParts } = require('../../electron/automation-post.cjs')
const { createOutbox } = require('../../electron/automation-outbox.cjs')
const proposals = require('../../electron/message-proposals.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')

test.after(() => fs.rmSync(PROFILE, { recursive: true, force: true }))

let wsSeq = 0
function freshWorkspace() {
  const record = workspaces.create({ label: `msg-${(wsSeq += 1)}` })
  connectorStore.install({ workspace: record.id, id: 'discord' })
  connectorStore.install({ workspace: record.id, id: 'telegram' })
  return record.id
}

const realFetch = globalThis.fetch
function stubFetch(handler) {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    calls.push({ url, method: String(init.method || 'GET').toUpperCase(), headers: init.headers || {}, body: init.body })
    const answer = await handler(url, init)
    if (answer instanceof Response) return answer
    return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {}), {
      status: answer.status || 200,
      headers: answer.headers || {},
    })
  }
  return calls
}
const restoreFetch = () => {
  globalThis.fetch = realFetch
}

test('Discord and Telegram are send-only connectors with no mention and no route', () => {
  for (const id of ['discord', 'telegram']) {
    const entry = catalog.entryOf(id)
    assert.equal(entry.kind, 'rest')
    assert.equal(entry.sendOnly, true)
    assert.equal(catalog.mentionOf(id), '')
    assert.equal(registry.routingById(id), null)
    assert.ok(registry.FOLDERS.includes(id))
    const row = connectorStore.list({ workspace: freshWorkspace() }).rows.find((item) => item.id === id)
    assert.equal(row.sendOnly, true)
    assert.equal(row.mention, '')
  }
  assert.equal(router.route('send this to discord and telegram').some((card) => ['discord', 'telegram'].includes(card.id)), false)
  assert.notEqual(mentions.parseMention('@discord:probe').kind, 'discord')
  assert.notEqual(mentions.parseMention('@telegram:probe').kind, 'telegram')
})

test('a Discord webhook is validated before any request', async () => {
  const calls = stubFetch(() => ({ status: 200, body: {} }))
  try {
    for (const bad of [
      'http://discord.com/api/webhooks/123/abc',
      'https://example.test/api/webhooks/123/abc',
      'https://discord.com/api/v10/channels',
    ]) {
      await assert.rejects(discord.testWebhook({ webhook: bad }), /https|discord|webhook/i)
    }
    assert.equal(calls.length, 0)
  } finally {
    restoreFetch()
  }
})

test('Discord Test connection issues one GET and posts nothing', async () => {
  const calls = stubFetch((url, init) => {
    assert.equal(String(init.method || 'GET').toUpperCase(), 'GET')
    assert.match(url, /\/api\/webhooks\/123\/ab7Qf$/)
    return { status: 200, body: { id: '123', name: 'builds', channel_id: 'C1', guild_id: 'G1' } }
  })
  try {
    const answer = await discord.testWebhook({ webhook: 'https://discord.com/api/webhooks/123/ab7Qf' })
    assert.equal(answer.ok, true)
    assert.equal(answer.webhook.name, 'builds')
    assert.match(answer.detail, /posted nothing/)
    assert.equal(calls.length, 1)
    assert.ok(calls.every((call) => call.method === 'GET'))
  } finally {
    restoreFetch()
  }
})

test('Discord stores the URL only in the 0600 vault and renders the hint', async () => {
  const workspace = freshWorkspace()
  const webhook = 'https://discord.com/api/webhooks/123/ab7Qf'
  stubFetch(() => ({
    status: 200,
    body: { id: '123', name: 'builds', channel_id: 'C1', guild_id: 'G1' },
  }))
  try {
    const answer = await discord.saveDestination({ workspace, label: '#builds', webhook })
    assert.equal(answer.destination.id, 'builds')
    assert.equal(answer.destination.secret.configured, true)
    assert.equal(answer.destination.secret.hint, '…b7Qf')
    assert.equal(JSON.stringify(answer).includes(webhook), false)
    assert.equal(connectorTokens.tokenFor('discord:builds'), webhook)
    assert.equal(JSON.stringify(discord.read({ workspace })).includes(webhook), false)
    const row = connectorStore.list({ workspace }).rows.find((item) => item.id === 'discord')
    assert.match(row.statusDetail, /1 destination/)
  } finally {
    restoreFetch()
  }
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(connectorTokens.CONFIG).mode & 0o777, 0o600)
  }
})

test('Discord refuses a 2 140-character message without cutting or sending it', async () => {
  assert.throws(
    () => discordApi.checkText('x'.repeat(2140)),
    (problem) => problem.code === 'discord-too-long' && problem.length === 2140 && problem.limit === 2000,
  )
  const workspace = freshWorkspace()
  const calls = stubFetch((url, init) => {
    if (String(init.method || 'GET').toUpperCase() === 'GET') {
      return { status: 200, body: { id: '1', name: 'builds', channel_id: 'C1', guild_id: 'G1' } }
    }
    return { status: 200, body: { id: 'M1', channel_id: 'C1' } }
  })
  try {
    await discord.saveDestination({
      workspace,
      label: 'builds',
      webhook: 'https://discord.com/api/webhooks/1/tok7Qf',
    })
    await assert.rejects(
      discord.send({ workspace, destination: 'builds', text: 'x'.repeat(2140) }),
      (problem) => problem.code === 'discord-too-long' && problem.length === 2140 && problem.limit === 2000,
    )
    assert.equal(calls.some((call) => call.method === 'POST'), false)
  } finally {
    restoreFetch()
  }
})

test('Discord send returns a message id + jump link, and 404 marks the row gone', async () => {
  const workspace = freshWorkspace()
  const webhook = 'https://discord.com/api/webhooks/123/ab7Qf'
  let mode = 'ok'
  const calls = stubFetch((url, init) => {
    if (String(init.method || 'GET').toUpperCase() === 'GET') {
      return { status: 200, body: { id: '123', name: 'builds', channel_id: 'C1', guild_id: 'G1' } }
    }
    if (mode === 'gone') return { status: 404, body: { message: 'Unknown Webhook' } }
    return { status: 200, body: { id: 'M9', channel_id: 'C1' } }
  })
  try {
    await discord.saveDestination({ workspace, label: 'builds', webhook })
    const sent = await discord.send({ workspace, destination: 'builds', text: 'hello' })
    assert.equal(sent.id, 'M9')
    assert.equal(sent.url, 'https://discord.com/channels/G1/C1/M9')
    assert.match(calls.find((call) => call.method === 'POST').url, /wait=true/)
    mode = 'gone'
    await assert.rejects(discord.send({ workspace, destination: 'builds', text: 'again' }), /gone · 404 · deleted/)
    const row = discord.read({ workspace }).destinations[0]
    assert.equal(row.last.state, 'gone')
    assert.equal(row.last.code, '404')
    assert.equal(row.last.reason, 'deleted')
  } finally {
    restoreFetch()
  }
})

test('Telegram verifies a bot token, locks chats before it, and never writes a refused token', async () => {
  const workspace = freshWorkspace()
  const calls = stubFetch((url, init) => {
    if (url.endsWith('/getMe')) return { status: 200, body: { ok: true, result: { id: 42, is_bot: true, first_name: 'Northwind', username: 'northwind_bot' } } }
    if (url.endsWith('/getChat')) {
      const body = JSON.parse(String(init.body || '{}'))
      if (String(body.chat_id || '').includes('blocked')) {
        return { status: 403, body: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' } }
      }
      return { status: 200, body: { ok: true, result: { id: -1001, type: 'supergroup', title: 'Builds', username: 'builds_room' } } }
    }
    return { status: 200, body: { ok: true, result: { message_id: 77 } } }
  })
  try {
    const tested = await telegram.testToken({ token: '123:good' })
    assert.match(tested.detail, /@northwind_bot/)
    assert.match(tested.detail, /can send · reads no messages/)
    assert.equal(calls.length, 1)
    assert.equal(connectorTokens.statusOf('telegram:bot').configured, false)
    await telegram.saveToken({ workspace, token: '123:good' })
    assert.equal(connectorTokens.tokenFor('telegram:bot'), '123:good')
    const added = await telegram.addChat({ workspace, chat: '@builds_room' })
    assert.equal(added.chat.label, 'Builds')
    assert.equal(added.chat.chatId, '-1001')
    await assert.rejects(telegram.addChat({ workspace, chat: '@blocked' }), /cannot reach · 403 · blocked/)
  } finally {
    restoreFetch()
  }

  const failCalls = stubFetch(() => ({
    status: 401,
    body: { ok: false, error_code: 401, description: 'Unauthorized' },
  }))
  try {
    const before = telegram.read({ workspace })
    await assert.rejects(telegram.saveToken({ workspace, token: '123:bad' }), /Unauthorized/)
    assert.equal(telegram.read({ workspace }).configured, before.configured)
    assert.equal(telegram.read({ workspace }).chats.length, before.chats.length)
    assert.equal(connectorTokens.tokenFor('telegram:bot'), '123:good')
    assert.equal(failCalls.length, 1)
  } finally {
    restoreFetch()
  }
})

test('Telegram splits 9 000 characters into three parts and maps blocked / not-admin', async () => {
  assert.equal(telegramApi.splitMessage('x'.repeat(9000)).length, 3)
  const workspace = freshWorkspace()
  const sent = []
  let failure = ''
  stubFetch((url, init) => {
    if (url.endsWith('/getMe')) return { status: 200, body: { ok: true, result: { id: 42, username: 'northwind_bot', first_name: 'Northwind' } } }
    if (url.endsWith('/getChat')) {
      const body = JSON.parse(String(init.body || '{}'))
      if (String(body.chat_id || '') === 'second') {
        return { status: 200, body: { ok: true, result: { id: -1002, type: 'channel', title: 'Second', username: 'second_room' } } }
      }
      return { status: 200, body: { ok: true, result: { id: -1001, type: 'supergroup', title: 'Builds', username: 'builds_room' } } }
    }
    if (url.endsWith('/sendMessage')) {
      const body = JSON.parse(String(init.body || '{}'))
      if (failure === 'blocked') {
        return { status: 403, body: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' } }
      }
      if (failure === 'admin') {
        return { status: 403, body: { ok: false, error_code: 403, description: 'Forbidden: not enough rights to send text messages' } }
      }
      sent.push(body.text)
      return { status: 200, body: { ok: true, result: { message_id: sent.length } } }
    }
    return { status: 404, body: {} }
  })
  try {
    await telegram.saveToken({ workspace, token: '123:good' })
    await telegram.addChat({ workspace, chat: '@builds_room' })
    const answer = await telegram.send({ workspace, destination: 'builds', text: 'x'.repeat(9000) })
    assert.equal(answer.parts, 3)
    assert.equal(answer.messages.length, 3)
    assert.deepEqual(sent.map((text) => text.length), [4096, 4096, 808])
    failure = 'blocked'
    await assert.rejects(telegram.send({ workspace, destination: 'builds', text: 'hi' }), /cannot reach · 403 · blocked/)
    let row = telegram.read({ workspace }).chats[0]
    assert.equal(row.last.state, 'unreachable')
    assert.equal(row.last.code, '403')
    assert.equal(row.last.reason, 'blocked')
    await assert.rejects(telegram.send({ workspace, destination: 'builds', text: 'hi' }), /cannot receive/i)
    failure = 'admin'
    await telegram.addChat({ workspace, chat: 'second', label: 'second' })
    await assert.rejects(telegram.send({ workspace, destination: 'second', text: 'hi' }), /cannot post · 403 · not admin/)
    row = telegram.read({ workspace }).chats.find((entry) => entry.id === 'second')
    assert.equal(row.last.state, 'cannot-post')
  } finally {
    restoreFetch()
  }
})

test('a Discord page with a 2 140-character part reads as over; Telegram 9 000 reads as three parts', () => {
  const page = (json) => `<html><body><script type="application/json" id="entity-post">${json}</script></body></html>`
  const long = parsePost(page(JSON.stringify({ schema: 1, posts: [{ text: 'x'.repeat(2140) }] })), { connector: 'discord' })
  assert.deepEqual([long.state, long.part, long.count, long.limit], ['over', 1, 2140, 2000])
  const split = parsePost(page(JSON.stringify({ schema: 1, posts: [{ text: 'y'.repeat(9000) }] })), { connector: 'telegram' })
  assert.equal(split.state, 'draft')
  assert.equal(split.posts.length, 3)
  assert.deepEqual(split.posts.map((entry) => entry.text.length), [4096, 4096, 808])
  assert.throws(() => checkParts(['x'.repeat(2140)], { connector: 'discord' }), /Discord allows 2000/)
})

test('message Outbox sends parts in order, stops at part 2, and retries only the rest', async () => {
  const workspace = freshWorkspace()
  fs.writeFileSync(
    path.join(workspaces.workspaceDir(workspace), automations.FILE),
    JSON.stringify({
      schema: 1,
      automations: [
        {
          id: 'aut_msg1',
          name: 'Launch note',
          entity: 'ada',
          prompt: 'Write the launch note.',
          output: 'post',
          post: { connector: 'telegram', destination: 'builds', mode: 'review' },
          status: 'active',
          trigger: { kind: 'schedule', time: { kind: 'at', time: '09:00' }, days: { kind: 'every' }, tz: 'UTC' },
          createdAt: '2026-03-01T00:00:00.000Z',
        },
      ],
    }),
  )
  const runner = createRunner()
  const calls = []
  let failOnce = true
  const sender = async ({ text }) => {
    calls.push(text)
    if (calls.length === 2 && failOnce) {
      failOnce = false
      throw Object.assign(new Error('cannot reach · 403 · blocked'), { code: 'telegram-blocked' })
    }
    return { id: `M${calls.length}`, url: `https://t.me/builds_room/${calls.length}` }
  }
  const outbox = createOutbox({
    runner,
    accounts: () => [],
    destinations: () => [{ connector: 'telegram', destination: 'builds', label: 'Builds', canPost: true, why: '' }],
    messageSender: sender,
  })
  const dir = path.join(workspaces.workspaceDir(workspace), 'runs')
  fs.mkdirSync(dir, { recursive: true })
  const startedAt = new Date(Date.now() - 60_000).toISOString()
  const endedAt = new Date(Date.now() - 30_000).toISOString()
  fs.writeFileSync(
    path.join(dir, 'r_tg.jsonl'),
    [
      { runId: 'r_tg', workspace, seq: 1, at: startedAt, kind: 'state', data: { status: 'running', entity: 'ada', harness: 'claude', prompt: 'write', automation: 'aut_msg1', startedAt } },
      { runId: 'r_tg', workspace, seq: 2, at: endedAt, kind: 'exit', data: { code: 0, ms: 30_000, endedAt } },
    ].map((line) => JSON.stringify(line)).join('\n') + '\n',
  )
  const shelf = path.join(workspaces.workspaceDir(workspace), 'artifacts', 'posts')
  fs.mkdirSync(shelf, { recursive: true })
  fs.writeFileSync(
    path.join(shelf, 'r_tg.html'),
    `<html><body><script type="application/json" id="entity-post">${JSON.stringify({ schema: 1, posts: [{ text: 'z'.repeat(9000) }] })}</script></body></html>`,
  )
  const pageAt = new Date(Date.now() - 45_000)
  fs.utimesSync(path.join(shelf, 'r_tg.html'), pageAt, pageAt)
  const draft = await outbox.autoPublish(workspace, 'r_tg')
  assert.equal(draft.state, 'waiting')
  assert.equal(draft.parts.length, 3)
  const failed = await outbox.publishDraft({ workspace, automation: 'aut_msg1', runId: 'r_tg' })
  assert.equal(failed.state, 'failed')
  assert.equal(calls.length, 2, 'part 3 was not sent after part 2 failed')
  assert.match(failed.error, /^part 2:/)
  assert.match(failed.parts[1].error, /cannot reach/)
  assert.equal(failed.parts[0].id, 'M1')
  assert.equal(failed.parts[2].error, '')
  assert.equal(failed.parts[2].id, '')
  const retried = await outbox.publishDraft({ workspace, automation: 'aut_msg1', runId: 'r_tg' })
  assert.equal(retried.state, 'published')
  assert.deepEqual(calls.map((text) => text.length), [4096, 4096, 4096, 808])
})

test('message proposals are taken only by the connector send', async () => {
  proposals.reset()
  const held = proposals.propose({
    threadId: 't_msg',
    workspace: 'ws',
    connector: 'discord',
    destination: 'builds',
    text: 'hello room',
  })
  assert.equal(proposals.take('t_msg', held.id).text, 'hello room')
  assert.equal(proposals.take('other', held.id), null)
  assert.equal(proposals.listFor('t_msg').length, 1)
  proposals.drop('t_msg', held.id)
  assert.equal(proposals.take('t_msg', held.id), null)
})

test('the automation store accepts Discord/Telegram destinations and defaults review', () => {
  const workspace = freshWorkspace()
  const base = {
    name: 'Message tip',
    entity: 'ada',
    prompt: 'Write a message.',
    output: 'post',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '09:00' }, days: { kind: 'every' }, tz: 'UTC' },
  }
  const made = automations.create({
    workspace,
    automation: { ...base, post: { connector: 'discord', destination: 'builds', mode: 'auto' } },
  }).automations[0]
  assert.deepEqual(made.post, { connector: 'discord', destination: 'builds', mode: 'auto' })
  assert.throws(
    () =>
      automations.create({
        workspace,
        automation: { ...base, name: 'No destination', post: { connector: 'telegram', destination: '' } },
      }),
    /needs a destination/,
  )
})
