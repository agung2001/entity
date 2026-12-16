/**
 * Telegram's workspace state: one bot token in the `0600` vault (`telegram:bot`),
 * its own identity in the row's workspace fields, and the chats metadata beside
 * it. A read never returns the token, only `{ configured, hint }`.
 */
const connectorStore = require('../../connector-store.cjs')
const connectorTokens = require('../../connector-tokens.cjs')
const api = require('./api.cjs')

const ID = 'telegram'
const SECRET = 'telegram:bot'

const slug = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '')

function fieldsOf(workspace) {
  return connectorStore.fieldsOf({ workspace, id: ID })
}

function saveFields(workspace, fields) {
  return connectorStore.setFields({ workspace, id: ID, fields })
}

function chattersOf(workspace) {
  return fieldsOf(workspace).destinations
}

function read({ workspace } = {}) {
  const fields = fieldsOf(workspace)
  const status = connectorTokens.statusOf(SECRET)
  return {
    connector: ID,
    configured: Boolean(status.configured),
    hint: status.configured ? status.hint : '',
    bot: fields.bot || null,
    chats: fields.destinations,
    totals: {
      count: fields.destinations.length,
      usable: fields.destinations.filter((row) => row.last?.state !== 'unreachable' && row.last?.state !== 'cannot-post').length,
    },
  }
}

async function testToken({ token } = {}) {
  const bot = await api.getMe(token)
  const username = api.text(bot?.username, 80)
  const name = api.text([bot?.first_name, bot?.last_name].filter(Boolean).join(' '), 120)
  if (!username && !name) throw new Error('Telegram answered getMe but named no bot.')
  return {
    ok: true,
    detail: `@${username || name} · can send · reads no messages`,
    bot: {
      id: String(bot?.id || ''),
      username,
      name,
      canSend: true,
    },
  }
}

async function saveToken({ workspace, token } = {}) {
  const checked = await testToken({ token })
  connectorTokens.put(SECRET, String(token || '').trim())
  saveFields(workspace, { bot: checked.bot })
  return read({ workspace })
}

async function addChat({ workspace, chat, label = '' } = {}) {
  const token = connectorTokens.tokenFor(SECRET)
  if (!token) throw new Error('Save a Telegram bot token first — the chat list is locked until it answers.')
  const wanted = api.text(chat, 120)
  if (!wanted) throw new Error('Name a chat by @username or numeric id.')
  let found
  try {
    found = await api.getChat(token, wanted)
  } catch (problem) {
    throw api.failureOf(problem)
  }
  const chats = chattersOf(workspace)
  const chatId = String(found?.id ?? wanted).trim()
  const title = api.text(found?.title || found?.username || wanted, 80)
  let id = slug(label || title)
  if (!id) id = `chat-${slug(chatId) || 'telegram'}`
  const old = chats.find((row) => row.id === id) || chats.find((row) => row.chatId === chatId) || null
  if (old) id = old.id
  const row = {
    id,
    label: api.text(label, 80) || old?.label || title,
    chatId,
    kind: api.text(found?.type, 24) || 'private',
    username: api.text(found?.username, 80),
    addedAt: old?.addedAt || new Date().toISOString(),
    last: null,
  }
  const next = old ? chats.map((entry) => (entry.id === id ? row : entry)) : [...chats, row]
  saveFields(workspace, { destinations: next })
  const state = read({ workspace })
  return { ...state, chat: state.chats.find((entry) => entry.id === id) || null }
}

function removeChat({ workspace, id = '' } = {}) {
  const chatId = slug(id)
  const chats = chattersOf(workspace)
  if (!chatId || !chats.some((row) => row.id === chatId)) {
    throw new Error(`No Telegram chat called “${id}”.`)
  }
  saveFields(workspace, { destinations: chats.filter((row) => row.id !== chatId) })
  return read({ workspace })
}

function noteLast(workspace, id, last) {
  const chats = chattersOf(workspace)
  saveFields(workspace, {
    destinations: chats.map((row) => (row.id === id ? { ...row, last } : row)),
  })
}

async function checkChats({ workspace } = {}) {
  const token = connectorTokens.tokenFor(SECRET)
  if (!token) throw new Error('Save a Telegram bot token first — the chat list is locked until it answers.')
  const chats = chattersOf(workspace)
  for (const row of chats) {
    try {
      const found = await api.getChat(token, row.chatId)
      if (row.last && ['unreachable', 'cannot-post'].includes(row.last.state)) {
        noteLast(workspace, row.id, null)
      }
      if (found?.type && found.type !== row.kind) {
        const next = chattersOf(workspace).map((entry) => (entry.id === row.id ? { ...entry, kind: found.type } : entry))
        saveFields(workspace, { destinations: next })
      }
    } catch (problem) {
      const failed = api.failureOf(problem)
      noteLast(workspace, row.id, {
        at: new Date().toISOString(),
        state: failed.state || 'unreachable',
        code: String(failed.status || 403),
        reason: failed.reason || 'blocked',
        detail: String(failed.description || failed.message).slice(0, 200),
      })
    }
  }
  return read({ workspace })
}

async function send({ workspace, destination, text } = {}) {
  const id = slug(destination)
  const row = chattersOf(workspace).find((entry) => entry.id === id)
  if (!row) throw new Error(`No Telegram chat called “${destination}”. Nothing was sent.`)
  if (row.last && ['unreachable', 'cannot-post'].includes(row.last.state)) {
    throw new Error(`That chat cannot receive: ${row.last.state === 'cannot-post' ? 'cannot post' : 'cannot reach'} · ${row.last.code || 403} · ${row.last.reason || 'blocked'}.`)
  }
  const token = connectorTokens.tokenFor(SECRET)
  if (!token) throw new Error('No Telegram bot token is saved on this machine. Save one on the Telegram connector page.')
  const parts = api.splitMessage(text)
  const sent = []
  for (const [index, part] of parts.entries()) {
    try {
      const message = await api.sendMessage(token, row.chatId, part)
      sent.push({
        id: String(message?.message_id ?? ''),
        url: api.linkOf(row, message?.message_id ?? ''),
        chatId: row.chatId,
        part: index + 1,
      })
    } catch (problem) {
      if (problem?.code === 'telegram-token') {
        throw problem
      }
      const failed = api.failureOf(problem)
      noteLast(workspace, row.id, {
        at: new Date().toISOString(),
        state: failed.state || 'unreachable',
        code: String(failed.status || 403),
        reason: failed.reason || 'blocked',
        detail: String(failed.description || failed.message).slice(0, 200),
      })
      failed.part = index + 1
      failed.parts = parts.length
      failed.sent = sent
      throw failed
    }
  }
  const last = sent[sent.length - 1] || { id: '', url: '' }
  noteLast(workspace, row.id, {
    at: new Date().toISOString(),
    state: 'sent',
    code: '200',
    reason: '',
    detail: `message ${last.id}`,
  })
  const receipts = sent
  const first = receipts[0] || { id: '', url: '' }
  return {
    id: first.id,
    url: first.url,
    destination: row.id,
    label: row.label,
    chatId: row.chatId,
    parts: parts.length,
    messages: receipts,
  }
}

async function sendProposal({ threadId, proposal } = {}) {
  const held = require('../../message-proposals.cjs').take(String(threadId || ''), String(proposal || ''))
  if (!held || held.connector !== ID) {
    throw new Error('That Telegram draft is no longer waiting — propose it again.')
  }
  const sent = await send({
    workspace: held.workspace,
    destination: held.destination,
    text: held.text,
  })
  require('../../message-proposals.cjs').drop(String(threadId || ''), String(proposal || ''))
  return sent
}

module.exports = {
  ID,
  SECRET,
  slug,
  read,
  testToken,
  saveToken,
  addChat,
  removeChat,
  checkChats,
  send,
  sendProposal,
}
