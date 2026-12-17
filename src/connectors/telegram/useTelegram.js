import { reactive } from 'vue'
import { call } from '@/composables/localBridge'

/** Telegram's bot handshake, chats and the one write. The token never reaches here. */
export const telegram = reactive({
  loaded: false,
  reading: false,
  configured: false,
  hint: '',
  bot: null,
  chats: [],
  totals: { count: 0, usable: 0 },
  problem: '',
  notice: '',
})

export function summaryOf(state = telegram) {
  const blocked = state.chats.filter((row) => ['unreachable', 'cannot-post'].includes(row.last?.state)).length
  const count = state.totals.count || state.chats.length
  const usable = state.totals.usable || state.chats.filter((row) => !['unreachable', 'cannot-post'].includes(row.last?.state)).length
  return {
    word: state.configured ? 'connected' : 'not probed',
    tone: state.configured ? (usable ? 'ok' : 'warn') : 'mute',
    destinations: count
      ? `${count} · ${usable} usable${blocked ? `, ${blocked} cannot reach` : ''}`
      : state.configured
        ? '0 chats'
        : 'no bot yet',
    detail: state.configured ? `@${state.bot?.username || 'bot'}` : 'no token saved yet',
  }
}

function apply(answer) {
  telegram.configured = Boolean(answer?.configured)
  telegram.hint = String(answer?.hint || '')
  telegram.bot = answer?.bot || null
  telegram.chats = Array.isArray(answer?.chats) ? answer.chats : []
  telegram.totals = {
    count: Number(answer?.totals?.count) || telegram.chats.length,
    usable: Number(answer?.totals?.usable) || 0,
  }
}

export async function readTelegram(workspace) {
  telegram.reading = true
  try {
    apply(await call('telegram.read', { workspace }))
    telegram.problem = ''
  } catch (problem) {
    telegram.problem = String(problem?.message || problem)
  } finally {
    telegram.reading = false
    telegram.loaded = true
  }
  return telegram
}

export async function testTelegramToken(workspace, token) {
  return call('telegram.testToken', { workspace, token })
}

export async function saveTelegramToken(workspace, token) {
  const answer = await call('telegram.saveToken', { workspace, token })
  apply(answer)
  return answer
}

export async function addTelegramChat(workspace, chat, label = '') {
  const answer = await call('telegram.addChat', { workspace, chat, label })
  apply(answer)
  return answer
}

export async function removeTelegramChat(workspace, id) {
  const answer = await call('telegram.removeChat', { workspace, id })
  apply(answer)
  return answer
}

export async function checkTelegramChats(workspace) {
  const answer = await call('telegram.checkChats', { workspace })
  apply(answer)
  return answer
}

export async function sendTelegramMessage(workspace, { destination, text }) {
  try {
    const answer = await call('telegram.send', { workspace, destination, text })
    await readTelegram(workspace)
    return answer
  } catch (problem) {
    await readTelegram(workspace)
    throw problem
  }
}
