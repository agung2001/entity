<script setup>
/**
 * Discord — destinations, the webhook handshake and the one write.
 *
 * One incoming webhook belongs to one channel, so the list is a destination list
 * and every secret lives on this machine under `discord:<id>`. The page never
 * receives the URL: `secret.hint` is the last four characters. Test connection
 * is one GET and posts nothing; Send is the only write and returns a receipt.
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { hub } from '@/stores/hub'
import {
  discord,
  readDiscord,
  removeDiscordDestination,
  saveDiscordDestination,
  sendDiscordMessage,
  summaryOf,
  testDiscordWebhook,
} from './useDiscord'

const props = defineProps({ workspace: { type: String, default: '' } })
const emit = defineEmits(['state'])

const workspace = computed(() => props.workspace || hub.workspace)
const form = reactive({ webhook: '', replacing: '', label: '' })
const tested = ref(null)
const busy = ref('')
const problem = ref('')
const notice = ref('')
const send = reactive({ destination: '', text: '', sending: false, result: null, problem: '' })
const reveal = ref(false)

const usable = computed(() =>
  discord.destinations.filter((row) => row.secret?.configured && row.last?.state !== 'gone'),
)
const count = computed(() => [...send.text].length)
const over = computed(() => count.value > 2000)
const canSend = computed(
  () =>
    !send.sending &&
    Boolean(send.destination) &&
    usable.value.some((row) => row.id === send.destination) &&
    send.text.trim().length > 0 &&
    !over.value,
)

function publishState() {
  emit('state', summaryOf(discord))
}

watch(() => discord.destinations, publishState, { deep: true })
watch(workspace, () => load(), { immediate: false })

async function load() {
  if (!workspace.value) return
  await readDiscord(workspace.value)
  if (!usable.value.some((row) => row.id === send.destination)) {
    send.destination = usable.value[0]?.id || ''
  }
  publishState()
}

onMounted(async () => {
  await load()
})

async function test() {
  if (busy.value) return
  busy.value = 'test'
  problem.value = ''
  notice.value = ''
  tested.value = null
  try {
    const answer = await testDiscordWebhook(workspace.value, form.webhook)
    tested.value = answer?.webhook || { name: 'channel' }
    notice.value = answer?.detail || 'Webhook answered — nothing was posted.'
  } catch (error) {
    problem.value = String(error?.message || error)
  } finally {
    busy.value = ''
  }
}

async function save() {
  if (busy.value) return
  busy.value = 'save'
  problem.value = ''
  notice.value = ''
  try {
    const answer = await saveDiscordDestination(workspace.value, {
      id: form.replacing || '',
      label: form.label,
      webhook: form.webhook,
    })
    form.webhook = ''
    form.label = ''
    form.replacing = ''
    tested.value = null
    notice.value = `Saved ${answer?.destination?.label || 'destination'} — the webhook is in the 0600 vault on this machine.`
    await load()
  } catch (error) {
    problem.value = String(error?.message || error)
  } finally {
    busy.value = ''
  }
}

function replace(row) {
  form.replacing = row.id
  form.label = row.label || ''
  form.webhook = ''
  tested.value = null
  problem.value = ''
  notice.value = `Paste a replacement webhook for ${row.label}.`
}

async function remove(row) {
  if (busy.value) return
  busy.value = `remove:${row.id}`
  problem.value = ''
  try {
    await removeDiscordDestination(workspace.value, row.id)
    if (send.destination === row.id) send.destination = usable.value[0]?.id || ''
    notice.value = `Removed ${row.label}.`
    publishState()
  } catch (error) {
    problem.value = String(error?.message || error)
  } finally {
    busy.value = ''
  }
}

async function sendNow() {
  if (!canSend.value) return
  send.sending = true
  send.problem = ''
  send.result = null
  try {
    const answer = await sendDiscordMessage(workspace.value, {
      destination: send.destination,
      text: send.text,
    })
    send.result = answer
    send.text = ''
    await load()
  } catch (error) {
    send.problem = String(error?.message || error)
  } finally {
    send.sending = false
  }
}

function rowWord(row) {
  const last = row.last
  if (!row.secret?.configured) return 'no webhook saved'
  if (last?.state === 'gone') return 'gone · 404 · deleted'
  if (last?.state === 'rate-limited') return 'still rate-limited — not sent'
  if (last?.state === 'failed') return `failed · ${last.code || 'refused'}`
  if (last?.state === 'sent') return `sent · ${last.detail || 'ok'}`
  return 'ready'
}

function rowTone(row) {
  if (row.last?.state === 'gone') return 'bad'
  if (row.last?.state === 'rate-limited' || row.last?.state === 'failed') return 'warn'
  if (row.secret?.configured) return 'ok'
  return 'mute'
}
</script>

<template>
  <section class="cxn-card msg-card">
    <div class="cxn-card-head">
      <h2>Destinations</h2>
      <span class="spacer"></span>
      <span class="msg-count">{{ discord.totals.count }} · {{ discord.totals.usable }} usable<template v-if="discord.destinations.some((row) => row.last?.state === 'gone')">, {{ discord.destinations.filter((row) => row.last?.state === 'gone').length }} gone</template></span>
    </div>

    <p v-if="!discord.loaded" class="cxn-note">Reading this workspace's destinations…</p>
    <p v-else-if="!discord.destinations.length" class="cxn-note">
      No Discord destination yet. Paste a channel webhook below — Test connection asks Discord what it is attached to and posts nothing.
    </p>
    <div v-else class="msg-rows" role="table" aria-label="Discord destinations">
      <div v-for="row in discord.destinations" :key="row.id" class="msg-row" role="row">
        <div class="msg-row-main">
          <b>{{ row.label }}</b>
          <span class="msg-row-meta">
            channel {{ row.channel || '—' }}<template v-if="row.guild"> · guild {{ row.guild }}</template>
            <template v-if="row.channelName"> · {{ row.channelName }}</template>
          </span>
          <span class="msg-row-sub">
            <template v-if="row.secret?.configured">webhook ends •{{ row.secret.hint.replace(/^…/, '') }} · stored 0600</template>
            <template v-else>no webhook saved</template>
            · added {{ String(row.addedAt || '').slice(0, 10) || '—' }}
          </span>
        </div>
        <div class="msg-row-state">
          <span class="mcpp-chip" :data-tone="rowTone(row)"><i aria-hidden="true"></i>{{ rowWord(row) }}</span>
          <div class="msg-row-acts">
            <template v-if="row.last?.state === 'gone'">
              <button class="btn btn-sm" type="button" :disabled="Boolean(busy)" @click="replace(row)">Replace</button>
            </template>
            <template v-else>
              <button class="btn btn-sm btn-ghost" type="button" :disabled="Boolean(busy)" @click="remove(row)">Remove</button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <div class="msg-form">
      <div class="cxn-fields">
        <label>
          {{ form.replacing ? `Replacement webhook for ${form.replacing}` : 'Discord webhook URL' }}
          <input
            v-model="form.webhook"
            :type="reveal ? 'text' : 'password'"
            placeholder="https://discord.com/api/webhooks/…"
            autocomplete="off"
            spellcheck="false"
          />
        </label>
      </div>
      <p class="cxn-note">
        In Discord: <b>Server settings → Integrations → Webhooks → New Webhook</b>. You need
        <b>Manage Webhooks</b> in that server. One webhook belongs to one channel; it cannot read history.
      </p>
      <div class="cxn-acts">
        <button class="btn btn-sm" type="button" :disabled="Boolean(busy) || !form.webhook.trim()" @click="test">
          {{ busy === 'test' ? 'Testing…' : 'Test connection' }}
        </button>
        <button class="btn btn-sm btn-ink" type="button" :disabled="Boolean(busy) || !form.webhook.trim()" @click="save">
          {{ busy === 'save' ? 'Saving…' : form.replacing ? 'Save replacement' : 'Save destination' }}
        </button>
        <button class="btn btn-sm" type="button" @click="reveal = !reveal">{{ reveal ? 'Hide webhook' : 'Show webhook' }}</button>
        <button v-if="form.replacing" class="btn btn-sm btn-ghost" type="button" @click="form.replacing = ''">Cancel replace</button>
      </div>
      <p v-if="tested" class="cxn-ok" role="status">
        <b>{{ notice || `Discord answered: ${tested.name}` }}</b>
        <span v-if="tested.channel">channel {{ tested.channel }}<template v-if="tested.guild"> · guild {{ tested.guild }}</template></span>
      </p>
      <p v-else-if="notice" class="cxn-ok" role="status">{{ notice }}</p>
      <p v-if="problem" class="cxn-error" role="alert">{{ problem }}</p>
    </div>
  </section>

  <section v-if="usable.length" class="cxn-card msg-card">
    <div class="cxn-card-head">
      <h2>Send a message</h2>
      <span class="spacer"></span>
      <span class="msg-count">{{ count }} / 2000</span>
    </div>
    <div class="msg-form">
      <div class="cxn-fields">
        <label>
          Destination
          <select v-model="send.destination">
            <option v-for="row in usable" :key="row.id" :value="row.id">{{ row.label }}</option>
          </select>
        </label>
        <label>
          Message
          <textarea v-model="send.text" class="input msg-text" rows="6" placeholder="Write it as the message itself — line breaks survive."></textarea>
        </label>
      </div>
      <p class="cxn-note">
        <b>{{ count }} / 2000 characters</b><template v-if="over"> — {{ count - 2000 }} over; Discord will refuse it and nothing is cut.</template>.
        A run proposes; a person presses Send. Nothing is sent until this button.
      </p>
      <div class="cxn-acts">
        <button class="btn btn-sm btn-ink" type="button" :disabled="!canSend" @click="sendNow">
          {{ send.sending ? 'Sending…' : 'Send message' }}
        </button>
      </div>
      <p v-if="send.problem" class="cxn-error" role="alert">{{ send.problem }}</p>
      <div v-if="send.result" class="cxn-ok" role="status">
        <b>Sent to {{ send.result.label || send.destination }}<template v-if="send.result.retries"> after {{ send.result.retries }} retr{{ send.result.retries === 1 ? 'y' : 'ies' }} of {{ (Number(send.result.waitedMs || 0) / 1000).toFixed(1) }} s</template></b>
        <span>message id <code class="mono">{{ send.result.id }}</code></span>
        <a v-if="send.result.url" :href="send.result.url" target="_blank" rel="noopener noreferrer">{{ send.result.url }}</a>
      </div>
    </div>
  </section>
</template>
