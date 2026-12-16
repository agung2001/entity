<script setup>
/**
 * Telegram — one bot token, its chats and the one write.
 *
 * The token is verified with `getMe` before it is written and never comes back to
 * this file. The chat list stays locked until a bot token answers. A chat is named
 * back by `getChat` before it is saved, and a refused send updates that row with
 * the one thing that stops it (blocked / not admin).
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { hub } from '@/stores/hub'
import {
  addTelegramChat,
  checkTelegramChats,
  readTelegram,
  removeTelegramChat,
  saveTelegramToken,
  sendTelegramMessage,
  summaryOf,
  telegram,
  testTelegramToken,
} from './useTelegram'

const props = defineProps({ workspace: { type: String, default: '' } })
const emit = defineEmits(['state'])

const workspace = computed(() => props.workspace || hub.workspace)
const token = ref('')
const reveal = ref(false)
const chat = reactive({ value: '', label: '' })
const tested = ref(null)
const busy = ref('')
const problem = ref('')
const notice = ref('')
const send = reactive({ destination: '', text: '', sending: false, result: null, problem: '' })

const usable = computed(() =>
  telegram.chats.filter((row) => !['unreachable', 'cannot-post'].includes(row.last?.state)),
)
const count = computed(() => [...send.text].length)
const parts = computed(() => Math.max(1, Math.ceil(count.value / 4096)))
const canSend = computed(
  () =>
    !send.sending &&
    Boolean(send.destination) &&
    usable.value.some((row) => row.id === send.destination) &&
    send.text.trim().length > 0 &&
    parts.value <= 5,
)

function publishState() {
  emit('state', summaryOf(telegram))
}

watch(() => [telegram.chats, telegram.configured, telegram.bot], publishState, { deep: true })
watch(workspace, () => load(), { immediate: false })

async function load() {
  if (!workspace.value) return
  await readTelegram(workspace.value)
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
    const answer = await testTelegramToken(workspace.value, token.value)
    tested.value = answer?.bot || null
    notice.value = answer?.detail || 'Bot answered getMe.'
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
    const answer = await saveTelegramToken(workspace.value, token.value)
    token.value = ''
    tested.value = null
    notice.value = `Saved @${answer?.bot?.username || 'bot'} — the token is in the 0600 vault on this machine.`
    await load()
  } catch (error) {
    problem.value = String(error?.message || error)
  } finally {
    busy.value = ''
  }
}

async function add() {
  if (busy.value || !chat.value.trim()) return
  busy.value = 'add'
  problem.value = ''
  notice.value = ''
  try {
    const answer = await addTelegramChat(workspace.value, chat.value, chat.label)
    chat.value = ''
    chat.label = ''
    notice.value = `Added ${answer?.chat?.label || 'chat'} — Telegram named it back.`
    await load()
  } catch (error) {
    problem.value = String(error?.message || error)
  } finally {
    busy.value = ''
  }
}

async function check() {
  if (busy.value) return
  busy.value = 'check'
  problem.value = ''
  try {
    await checkTelegramChats(workspace.value)
    await load()
  } catch (error) {
    problem.value = String(error?.message || error)
  } finally {
    busy.value = ''
  }
}

async function remove(row) {
  if (busy.value) return
  busy.value = `remove:${row.id}`
  problem.value = ''
  try {
    await removeTelegramChat(workspace.value, row.id)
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
    const answer = await sendTelegramMessage(workspace.value, {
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
  if (last?.state === 'unreachable') return `cannot reach · ${last.code || 403} · ${last.reason || 'blocked'}`
  if (last?.state === 'cannot-post') return `cannot post · ${last.code || 403} · ${last.reason || 'not admin'}`
  if (last?.state === 'failed') return `failed · ${last.code || 'refused'}`
  if (last?.state === 'sent') return `sent · ${last.detail || 'ok'}`
  return 'can send'
}

function rowTone(row) {
  if (['unreachable', 'cannot-post', 'failed'].includes(row.last?.state)) return 'bad'
  if (row.last?.state === 'sent') return 'ok'
  return 'mute'
}

function fixOf(row) {
  if (row.last?.state === 'unreachable') {
    return 'Open Telegram, find the bot and press Start (or add it to the group), then check chats again.'
  }
  if (row.last?.state === 'cannot-post') {
    return 'Make the bot an administrator of that channel with permission to post, then check chats again.'
  }
  return ''
}
</script>

<template>
  <section class="cxn-card msg-card">
    <div class="cxn-card-head">
      <h2>Bot</h2>
      <span class="spacer"></span>
      <span class="msg-count">{{ telegram.configured ? `@${telegram.bot?.username || 'bot'} · can send · reads no messages` : 'no bot token yet' }}</span>
    </div>
    <dl v-if="telegram.configured" class="cxn-facts">
      <dt>bot</dt>
      <dd>
        <b>@{{ telegram.bot?.username || telegram.bot?.name || 'bot' }}</b>
        <template v-if="telegram.bot?.name"> · {{ telegram.bot.name }}</template>
      </dd>
      <dt>can</dt>
      <dd>send · reads no messages</dd>
      <dt>token</dt>
      <dd><code class="mono">ends •{{ telegram.hint.replace(/^…/, '') }}</code> — stored 0600 on this machine</dd>
    </dl>
    <div class="cxn-fields">
      <label>
        {{ telegram.configured ? 'Replace bot token' : 'Bot token' }}
        <input
          v-model="token"
          :type="reveal ? 'text' : 'password'"
          placeholder="the token @BotFather returns"
          autocomplete="off"
          spellcheck="false"
        />
      </label>
    </div>
    <div class="cxn-acts">
      <button class="btn btn-sm" type="button" :disabled="Boolean(busy) || !token.trim()" @click="test">
        {{ busy === 'test' ? 'Testing…' : 'Test connection' }}
      </button>
      <button class="btn btn-sm btn-ink" type="button" :disabled="Boolean(busy) || !token.trim()" @click="save">
        {{ busy === 'save' ? 'Saving…' : telegram.configured ? 'Replace token' : 'Save token' }}
      </button>
      <button class="btn btn-sm" type="button" @click="reveal = !reveal">{{ reveal ? 'Hide token' : 'Show token' }}</button>
    </div>
    <p v-if="notice" class="cxn-ok" role="status"><b>{{ notice }}</b></p>
    <p v-if="problem" class="cxn-error" role="alert">{{ problem }}</p>
    <p class="cxn-note">
      Paste the token @BotFather returns. Test connection calls <code class="mono">getMe</code> and names the bot;
      a refused token writes nothing.
    </p>
  </section>

  <section class="cxn-card msg-card">
    <div class="cxn-card-head">
      <h2>Chats</h2>
      <span class="spacer"></span>
      <button v-if="telegram.configured" class="btn btn-sm" type="button" :disabled="Boolean(busy)" @click="check">
        {{ busy === 'check' ? 'Checking…' : 'Check chats' }}
      </button>
    </div>

    <p v-if="!telegram.configured" class="cxn-note">
      The chat list is locked until the bot token answers. Save a verified token above, then add a chat by @name or numeric id.
    </p>
    <template v-else>
      <p v-if="!telegram.chats.length" class="cxn-note">
        No chats yet. Add one by @username or numeric id — <code class="mono">getChat</code> names it back before it is written.
      </p>
      <div v-else class="msg-rows" role="table" aria-label="Telegram chats">
        <div v-for="row in telegram.chats" :key="row.id" class="msg-row" role="row">
          <div class="msg-row-main">
            <b>{{ row.label }}</b>
            <span class="msg-row-meta">
              {{ row.kind || 'chat' }} · {{ row.chatId }}<template v-if="row.username"> · @{{ row.username }}</template>
            </span>
            <span class="msg-row-sub">added {{ String(row.addedAt || '').slice(0, 10) || '—' }}</span>
            <span v-if="row.last && ['unreachable', 'cannot-post'].includes(row.last.state)" class="msg-row-fix">
              <b>How to fix:</b> {{ fixOf(row) }}
            </span>
          </div>
          <div class="msg-row-state">
            <span class="mcpp-chip" :data-tone="rowTone(row)"><i aria-hidden="true"></i>{{ rowWord(row) }}</span>
            <div class="msg-row-acts">
              <button class="btn btn-sm btn-ghost" type="button" :disabled="Boolean(busy)" @click="remove(row)">Remove</button>
            </div>
          </div>
        </div>
      </div>

      <div class="msg-form">
        <div class="cxn-fields">
          <label>
            Add a chat
            <input v-model="chat.value" type="text" placeholder="@name or numeric id" autocomplete="off" spellcheck="false" />
          </label>
        </div>
        <div class="cxn-acts">
          <button class="btn btn-sm" type="button" :disabled="Boolean(busy) || !chat.value.trim()" @click="add">
            {{ busy === 'add' ? 'Checking…' : 'Add chat' }}
          </button>
        </div>
      </div>
    </template>
  </section>

  <section v-if="telegram.configured && usable.length" class="cxn-card msg-card">
    <div class="cxn-card-head">
      <h2>Send a message</h2>
      <span class="spacer"></span>
      <span class="msg-count">{{ count }} / 4096<template v-if="parts > 1"> · {{ parts }} parts</template></span>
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
        <b>{{ count }} / 4096 characters</b><template v-if="parts > 1"> — becomes {{ parts }} parts sent in order</template><template v-if="parts > 5"> — over the 5-part cap; nothing is sent</template>.
        A run proposes; a person presses Send. Nothing is sent until this button.
      </p>
      <div class="cxn-acts">
        <button class="btn btn-sm btn-ink" type="button" :disabled="!canSend" @click="sendNow">
          {{ send.sending ? 'Sending…' : 'Send message' }}
        </button>
      </div>
      <p v-if="send.problem" class="cxn-error" role="alert">{{ send.problem }}</p>
      <div v-if="send.result" class="cxn-ok" role="status">
        <b>Sent to {{ send.result.label || send.destination }}<template v-if="send.result.parts > 1"> · {{ send.result.parts }} parts</template></b>
        <template v-for="part in send.result.messages || [send.result]" :key="part.id">
          <span>message id <code class="mono">{{ part.id }}</code></span>
          <a v-if="part.url" :href="part.url" target="_blank" rel="noopener noreferrer">{{ part.url }}</a>
        </template>
      </div>
    </div>
  </section>
</template>
