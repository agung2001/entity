import { reactive } from 'vue'
import { call } from '@/composables/localBridge'

/** Discord's destinations and the one write. The URL never crosses to this file. */
export const discord = reactive({
  loaded: false,
  reading: false,
  destinations: [],
  totals: { count: 0, usable: 0 },
  problem: '',
  notice: '',
})

export function summaryOf(state = discord) {
  const gone = state.destinations.filter((row) => row.last?.state === 'gone').length
  const count = state.totals.count || state.destinations.length
  const usable = state.totals.usable || state.destinations.filter((row) => row.secret?.configured && row.last?.state !== 'gone').length
  return {
    word: count ? 'connected' : 'not probed',
    tone: count && usable ? 'ok' : count ? 'warn' : 'mute',
    destinations: count
      ? `${count} · ${usable} usable${gone ? `, ${gone} gone` : ''}`
      : '0',
    detail: count ? `${count} destination${count === 1 ? '' : 's'}` : 'no destination yet',
  }
}

function apply(answer) {
  discord.destinations = Array.isArray(answer?.destinations) ? answer.destinations : []
  discord.totals = {
    count: Number(answer?.totals?.count) || discord.destinations.length,
    usable: Number(answer?.totals?.usable) || 0,
  }
}

export async function readDiscord(workspace) {
  discord.reading = true
  try {
    apply(await call('discord.read', { workspace }))
    discord.problem = ''
  } catch (problem) {
    discord.problem = String(problem?.message || problem)
  } finally {
    discord.reading = false
    discord.loaded = true
  }
  return discord
}

export async function testDiscordWebhook(workspace, webhook) {
  return call('discord.testWebhook', { workspace, webhook })
}

export async function saveDiscordDestination(workspace, { id = '', label = '', webhook }) {
  const answer = await call('discord.saveDestination', { workspace, id, label, webhook })
  apply(answer)
  discord.problem = ''
  return answer
}

export async function removeDiscordDestination(workspace, id) {
  const answer = await call('discord.removeDestination', { workspace, id })
  apply(answer)
  return answer
}

export async function sendDiscordMessage(workspace, { destination, text }) {
  try {
    const answer = await call('discord.send', { workspace, destination, text })
    await readDiscord(workspace)
    return answer
  } catch (problem) {
    await readDiscord(workspace)
    throw problem
  }
}
