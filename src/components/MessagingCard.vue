<script setup>
/**
 * The connector page's own door for Discord and Telegram.
 *
 * It lists destinations (one webhook per Discord channel; Telegram chats added
 * through getChat), keeps the credential in the 0600 vault on this machine and
 * shows only its last four characters, and composes one message that is proposed
 * here and sent only when Send is pressed. The send verb is shared with the
 * automation Outbox and the chat proposal card.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { call } from '@/composables/localBridge'

const props = defineProps({
  connector: { type: String, required: true },
  workspace: { type: String, default: '' },
})

const state = ref({ destinations: [], credential: null, limit: 0, maxParts: 5 })
const loading = ref(true)
const error = ref('')
const notice = ref('')
const busy = ref('')
const receipt = ref(null)

const text = ref('')
const picked = ref('')
const addUrl = ref('')
const addLabel = ref('')
const addChat = ref('')
const token = ref('')
const replacing = ref('')
const replaceUrl = ref('')

const isDiscord = computed(() => props.connector === 'discord')
const label = computed(() => (isDiscord.value ? 'Discord' : 'Telegram'))
const limit = computed(() => Number(state.value.limit) || (isDiscord.value ? 2000 : 4096))
const rows = computed(() => state.value.destinations || [])
const usable = computed(() => rows.value.filter((row) => row.selectable))
const selected = computed(() => usable.value.find((row) => row.id === picked.value) || null)

const count = computed(() => [...String(text.value || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim()].length)
const over = computed(() => {
  if (!isDiscord.value) return count.value > limit.value * 5
  return count.value > limit.value
})
const overWords = computed(() => {
  if (!over.value) return ''
  return isDiscord.value ? `over · ${count.value} / ${limit.value}` : `over · ${count.value} / ${limit.value * 5}`
})
const partsPreview = computed(() => {
  if (!count.value) return 0
  if (isDiscord.value) return 1
  return Math.max(1, Math.ceil(count.value / limit.value))
})

async function load() {
  loading.value = true
  try {
    const answer = await call('message.destinations', { workspace: props.workspace, connector: props.connector })
    state.value = answer || { destinations: [], credential: null, limit: limit.value, maxParts: 5 }
    if (!usable.value.some((row) => row.id === picked.value)) picked.value = usable.value[0]?.id || ''
    error.value = ''
  } catch (problem) {
    error.value = String(problem?.message || problem)
  } finally {
    loading.value = false
  }
}

watch(() => props.connector, () => {
  picked.value = ''
  replacing.value = ''
  receipt.value = null
  notice.value = ''
  error.value = ''
  load()
})

onMounted(load)

async function act(name, work) {
  if (busy.value) return
  busy.value = name
  error.value = ''
  try {
    await work()
  } catch (problem) {
    error.value = String(problem?.message || problem)
  } finally {
    busy.value = ''
  }
}

function addDestination() {
  return act('add', async () => {
    const answer = isDiscord.value
      ? await call('message.addDestination', {
          workspace: props.workspace,
          connector: props.connector,
          url: addUrl.value,
          label: addLabel.value,
        })
      : await call('message.addDestination', {
          workspace: props.workspace,
          connector: props.connector,
          chatId: addChat.value,
          label: addLabel.value,
        })
    state.value = answer
    if (isDiscord.value) addUrl.value = ''
    else addChat.value = ''
    addLabel.value = ''
    notice.value = `${isDiscord.value ? 'Webhook' : 'Chat'} added to ${label.value}.`
    if (!picked.value) picked.value = usable.value[0]?.id || ''
  })
}

function replaceDestination(dest) {
  return act(`replace:${dest.id}`, async () => {
    const answer = await call('message.replaceDestination', {
      workspace: props.workspace,
      connector: props.connector,
      id: dest.id,
      ...(isDiscord.value ? { url: replaceUrl.value } : { chatId: addChat.value }),
    })
    state.value = answer
    replaceUrl.value = ''
    addChat.value = ''
    replacing.value = ''
    notice.value = `${dest.name} replaced.`
  })
}

function removeDestination(dest) {
  return act(`remove:${dest.id}`, async () => {
    state.value = await call('message.removeDestination', {
      workspace: props.workspace,
      connector: props.connector,
      id: dest.id,
    })
    if (picked.value === dest.id) picked.value = usable.value[0]?.id || ''
    notice.value = `${dest.name} removed.`
  })
}

function testDestination(dest = null) {
  return act(dest ? `test:${dest.id}` : 'test', async () => {
    state.value = await call('message.testDestination', {
      workspace: props.workspace,
      connector: props.connector,
      ...(dest ? { id: dest.id } : {}),
    })
    if (!usable.value.some((row) => row.id === picked.value)) picked.value = usable.value[0]?.id || ''
    notice.value = dest ? `Tested ${dest.name} — nothing was sent.` : `Tested every destination — nothing was sent.`
  })
}

function saveToken() {
  return act('token', async () => {
    const answer = await call('message.saveTelegramToken', { workspace: props.workspace, token: token.value })
    state.value = answer
    token.value = ''
    notice.value = answer?.bot?.username ? `Bot token saved for @${answer.bot.username}.` : 'Bot token saved on this machine.'
  })
}

function retry() {
  return act('retry', async () => {
    const answer = await call('message.retry', { workspace: props.workspace, id: receipt.value?.id })
    receipt.value = answer
    if (answer?.ok) notice.value = `Sent to ${answer.destinationName} after retry.`
    await load()
  })
}

function send() {
  return act('send', async () => {
    receipt.value = null
    const answer = await call('message.send', {
      workspace: props.workspace,
      connector: props.connector,
      destination: picked.value,
      text: text.value,
    })
    receipt.value = answer
    if (answer?.ok) {
      notice.value = `Sent to ${answer.destinationName} — ${answer.parts.length} ${answer.parts.length === 1 ? 'part' : 'parts'} delivered.`
      text.value = ''
    } else {
      notice.value = ''
    }
    await load()
  })
}
</script>

<template>
  <section class="cxn-card msg-card">
    <div class="cxn-card-head">
      <h2>{{ isDiscord ? 'Discord destinations' : 'Telegram bot and chats' }}</h2>
      <span class="spacer"></span>
      <button class="btn btn-sm" type="button" :disabled="Boolean(busy) || loading || !rows.length" @click="testDestination()">
        {{ busy === 'test' ? 'Testing…' : 'Test destinations' }}
      </button>
    </div>

    <p v-if="loading" class="cxn-note">Reading {{ label }} destinations on this machine…</p>
    <p v-else-if="!rows.length" class="cxn-note">
      No {{ label }} destination yet — add one below, then pick it to send a message or on an automation.
    </p>
    <dl v-if="!isDiscord" class="cxn-facts cxn-key-state">
      <dt>bot token</dt>
      <dd>
        <template v-if="state.credential?.configured">
          <code class="mono">{{ state.credential.hint }}</code> — stored 0600 on this machine
        </template>
        <template v-else>none on this machine yet</template>
      </dd>
    </dl>

    <ul v-if="rows.length" class="msg-dests">
      <li v-for="dest in rows" :key="dest.id" class="msg-dest" :data-status="dest.status">
        <div class="msg-dest-main">
          <b>{{ dest.name }}</b>
          <span class="msg-word">{{ dest.word }}</span>
          <span v-if="isDiscord && dest.hint" class="mono msg-hint">{{ dest.hint }}</span>
        </div>
        <div v-if="replacing === dest.id" class="msg-inline">
          <input
            v-model="replaceUrl"
            type="text"
            class="input"
            placeholder="https://discord.com/api/webhooks/…"
            autocomplete="off"
            spellcheck="false"
            :aria-label="`Replacement webhook URL for ${dest.name}`"
          />
          <button class="btn btn-sm btn-ink" type="button" :disabled="Boolean(busy)" @click="replaceDestination(dest)">
            {{ busy === `replace:${dest.id}` ? 'Replacing…' : 'Save replacement' }}
          </button>
          <button class="btn btn-sm btn-ghost" type="button" :disabled="Boolean(busy)" @click="replacing = ''">Cancel</button>
        </div>
        <div v-else class="msg-dest-acts">
          <template v-if="dest.status === 'gone'">
            <button class="btn btn-sm" type="button" @click="replacing = dest.id">Replace</button>
          </template>
          <template v-else>
            <button class="btn btn-sm" type="button" :disabled="Boolean(busy)" @click="testDestination(dest)">Test</button>
            <button class="btn btn-sm btn-ghost" type="button" :disabled="Boolean(busy)" @click="removeDestination(dest)">Remove</button>
          </template>
        </div>
      </li>
    </ul>

    <div v-if="!isDiscord" class="msg-form">
      <h3>Bot token</h3>
      <div class="cxn-fields">
        <label>
          bot token
          <input v-model="token" type="password" placeholder="verified with getMe before it is saved" autocomplete="off" />
        </label>
      </div>
      <div class="cxn-acts">
        <button class="btn btn-sm" type="button" :disabled="Boolean(busy)" @click="saveToken">
          {{ busy === 'token' ? 'Checking…' : 'Save bot token' }}
        </button>
      </div>
    </div>

    <div class="msg-form">
      <h3>Add a destination</h3>
      <div v-if="isDiscord" class="cxn-fields">
        <label>
          webhook URL
          <input
            v-model="addUrl"
            type="text"
            placeholder="https://discord.com/api/webhooks/…"
            autocomplete="off"
            spellcheck="false"
          />
        </label>
        <label>
          channel name (optional)
          <input v-model="addLabel" type="text" placeholder="announcements" autocomplete="off" />
        </label>
      </div>
      <div v-else class="cxn-fields">
        <label>
          chat id or @username
          <input v-model="addChat" type="text" placeholder="-1001234567890 or @channel" autocomplete="off" />
        </label>
        <label>
          chat name (optional)
          <input v-model="addLabel" type="text" placeholder="launch room" autocomplete="off" />
        </label>
      </div>
      <div class="cxn-acts">
        <button class="btn btn-sm" type="button" :disabled="Boolean(busy)" @click="addDestination">
          {{ busy === 'add' ? 'Checking…' : isDiscord ? 'Add webhook' : 'Add chat' }}
        </button>
      </div>
      <p class="cxn-note">
        <template v-if="isDiscord">The host and webhook path are checked before any request; Test is a GET and posts nothing.</template>
        <template v-else>Chats are resolved through getChat. A chat that never started the bot shows blocked and cannot be selected.</template>
      </p>
    </div>

    <div class="msg-form msg-compose">
      <h3>Send a message</h3>
      <label class="msg-pick">
        destination
        <select v-model="picked" aria-label="Message destination">
          <option value="">Pick a destination…</option>
          <option
            v-for="dest in rows"
            :key="dest.id"
            :value="dest.id"
            :disabled="!dest.selectable"
          >
            {{ dest.name }}{{ dest.selectable ? '' : ` — ${dest.word}` }}
          </option>
        </select>
      </label>
      <textarea
        v-model="text"
        class="input"
        rows="4"
        placeholder="Write the message proposition…"
        aria-label="Message text"
      ></textarea>
      <p class="msg-meta">
        <span class="mono">{{ count }} / {{ limit }}</span>
        <span v-if="!isDiscord"> · {{ partsPreview }} {{ partsPreview === 1 ? 'part' : 'parts' }}</span>
        <span v-if="over" class="msg-over"> · {{ overWords }}</span>
      </p>
      <div class="cxn-acts">
        <button class="btn btn-sm btn-ink" type="button" :disabled="Boolean(busy) || !selected || !count || over" @click="send">
          {{ busy === 'send' ? 'Sending…' : 'Send' }}
        </button>
      </div>
      <p v-if="!rows.some((row) => row.selectable)" class="cxn-note">
        No destination can be selected — add one above (a gone webhook needs Replace).
      </p>
      <p class="cxn-note">Nothing is sent until you press Send.</p>
    </div>

    <div v-if="receipt" class="msg-receipt" :data-state="receipt.state">
      <b>{{ receipt.ok ? 'Receipt' : receipt.state === 'failed' ? 'Not sent' : receipt.state }}</b>
      <span>
        {{ receipt.destinationName }} · {{ receipt.ok ? 'sent' : receipt.error || 'failed' }}
      </span>
      <ul>
        <li v-for="(part, index) in receipt.parts" :key="index">
          part {{ index + 1 }} · {{ part.id ? `id ${part.id}` : part.error || 'not sent' }}
        </li>
      </ul>
      <div v-if="!receipt.ok && receipt.state === 'failed'" class="cxn-acts">
        <button class="btn btn-sm" type="button" :disabled="Boolean(busy)" @click="retry">
          {{ busy === 'retry' ? 'Retrying…' : 'Retry' }}
        </button>
      </div>
    </div>

    <div v-if="error" class="cxn-error" role="alert">{{ error }}</div>
    <div v-else-if="notice" class="cxn-ok" role="status"><b>{{ notice }}</b></div>
  </section>
</template>
