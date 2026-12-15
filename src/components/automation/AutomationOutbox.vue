<script setup>
/**
 * The Outbox (ENTITY-107) — where a Post to Threads automation's drafts wait, on
 * the record's own page.
 *
 * Each draft is read back as **facts**: the run it came from, the account it posts
 * as, and every part of the chain in full with its count against Threads' limit —
 * the same read-back the Dashboard's Post dialog gives before its Post. There is no
 * field here; **Edit…** opens the one place the words are changed, and saving there
 * lands back on this read-back, where Publish is pressed.
 *
 * **This component holds the renderer's only call to `publishDraft`** — Publish and
 * Retry, both a person's click. A stale draft (the automation has run again since)
 * or one that repeats a recent post is refused once with the reason, and the button
 * then reads *Publish anyway*: the ask is the main process's, the second click is
 * the answer. Nothing here publishes on mount or on a refresh.
 */
import { computed, ref } from 'vue'
import AutomationPostEditDialog from '@/components/automation/AutomationPostEditDialog.vue'
import { draftWord, partLength, TEXT_MAX } from '@/lib/outbox'
import { stampOf } from '@/lib/schedule'
import { discardDraft, publishDraft } from '@/stores/automations'
import { toast } from '@/stores/hub'

const props = defineProps({
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
  /** `automations.outbox`' drafts, newest first */
  drafts: { type: Array, default: () => [] },
  error: { type: String, default: '' },
})
const emit = defineEmits(['changed'])

/* draft id → the sentence the main process asked with; the next click confirms */
const asked = ref({})
const busy = ref('')
const editing = ref(null)

const isMessage = computed(() => props.automation?.output === 'message')
const messageConnector = computed(() => (props.automation?.message?.connector === 'telegram' ? 'Telegram' : 'Discord'))
const shown = computed(() => props.drafts.slice(0, 10))
const open = computed(() => props.drafts.filter((entry) => ['waiting', 'failed', 'publishing'].includes(entry.state)).length)
const mode = computed(() => {
  if (isMessage.value) return props.automation?.message?.mode === 'auto' ? 'sends automatically' : 'review first'
  return props.automation?.post?.mode === 'auto' ? 'publishes automatically' : 'review first'
})
const partLimit = computed(() =>
  isMessage.value ? (props.automation?.message?.connector === 'telegram' ? 4096 : 2000) : TEXT_MAX,
)
const headerFact = computed(() => {
  if (isMessage.value) {
    const name = props.automation?.message?.destination || 'no destination'
    return `${messageConnector.value} · ${name}`
  }
  return props.automation?.post?.account ? `@${props.automation.post.account}` : 'no account'
})
const settled = (entry) => entry.state === 'published' || entry.state === 'discarded'
const verb = (entry) =>
  busy.value === entry.id
    ? isMessage.value ? 'Sending…' : 'Posting…'
    : asked.value[entry.id]
      ? 'Send anyway'
      : entry.state === 'failed'
        ? 'Retry'
        : isMessage.value ? 'Send' : 'Publish'

function facts(entry) {
  const parts = entry.parts?.length || 0
  if (isMessage.value || entry.kind === 'message') {
    return [
      entry.destinationName ? `to ${entry.destinationName}` : '',
      parts === 1 ? '1 part' : `${parts} parts, in order`,
      entry.edited ? 'edited' : '',
      entry.refused?.why || '',
    ]
      .filter(Boolean)
      .join(' · ')
  }
  return [
    `as @${entry.account}`,
    parts === 1 ? '1 part' : `${parts} parts, each a reply to the one before`,
    entry.edited ? 'edited' : '',
    entry.refused?.why || '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Publish, or Retry: the one renderer path to a post. */
async function publish(entry) {
  if (busy.value) return
  busy.value = entry.id
  try {
    const answer = await publishDraft(props.automation.id, entry.runId, { confirm: Boolean(asked.value[entry.id]) }, props.workspace)
    asked.value = { ...asked.value, [entry.id]: '' }
    if (answer?.state === 'published') {
      toast(isMessage.value ? `Sent to ${answer.destinationName || answer.destination}` : `Posted as @${answer.account}`)
    } else if (answer?.state === 'failed') {
      toast(`${isMessage.value ? 'Not sent' : 'Not posted'} — ${answer.error}`)
    }
  } catch (problem) {
    if (problem?.code === 'confirm' || /(Publish|Send) again to (post|send) it anyway/.test(String(problem?.message))) {
      asked.value = { ...asked.value, [entry.id]: String(problem.message) }
    } else {
      toast(problem?.message || 'The draft was not posted.')
    }
  } finally {
    busy.value = ''
    emit('changed')
  }
}

async function discard(entry) {
  if (busy.value) return
  busy.value = entry.id
  try {
    await discardDraft(props.automation.id, entry.runId, props.workspace)
    toast(isMessage.value ? 'Draft discarded — nothing was sent' : 'Draft discarded — nothing was posted')
  } catch (problem) {
    toast(problem?.message || 'The draft was not discarded.')
  } finally {
    busy.value = ''
    emit('changed')
  }
}

function onEdited() {
  const id = editing.value?.id
  editing.value = null
  if (id) asked.value = { ...asked.value, [id]: '' }
  toast(isMessage.value ? 'Draft saved — read it back, then Send' : 'Draft saved — read it back, then Publish')
  emit('changed')
}

/** The run row's Retry lands here, on the same button a person would press. */
function retry(runId) {
  const entry = props.drafts.find((row) => row.runId === runId)
  if (entry) publish(entry)
}
defineExpose({ retry })
</script>

<template>
  <section class="panel">
    <div class="panel-h">
      <span class="t">Outbox</span>
      <span class="sm">{{ headerFact }} · {{ mode }} · {{ open }} open</span>
    </div>
    <div class="panel-b">
      <div v-if="error" class="errbar" role="status">
        <div>
          <b>The Outbox could not be read</b>
          <p>{{ error }}</p>
        </div>
      </div>
      <p v-if="!shown.length" class="ctx-note">
        <template v-if="isMessage">Nothing is waiting. A run that writes its message into its page puts a draft here — checked part by part before it is shown; {{ mode }}.</template>
        <template v-else>Nothing is waiting. A run that writes its post into its page puts a draft here — checked part by part before it is shown.</template>
      </p>
      <div v-for="entry in shown" :key="entry.id" class="trgrow">
        <div class="b">
          <b>{{ stampOf(entry.runStartedAt || entry.createdAt) }} · {{ draftWord(entry) }}</b>
          <span>{{ facts(entry) }}</span>
          <template v-for="(part, index) in entry.parts" :key="index">
            <blockquote class="prompt-retry-quote">{{ part.text }}</blockquote>
            <span>
              part {{ index + 1 }} · {{ partLength(part.text) }} / {{ partLimit }}
              <template v-if="part.id"> · posted</template>
              <template v-else-if="part.containerId"> · container kept for Retry</template>
              <template v-if="part.error"> · {{ part.error }}</template>
            </span>
            <a v-if="part.url" class="lnk" :href="part.url" target="_blank" rel="noopener noreferrer">{{ part.url }}</a>
          </template>
          <p v-if="asked[entry.id]" class="confirm-error" role="status">{{ asked[entry.id] }}</p>
          <div v-if="!settled(entry) && entry.state !== 'publishing'" class="danger-row">
            <button class="btn btn-sm btn-primary" type="button" :disabled="Boolean(busy)" @click="publish(entry)">
              {{ verb(entry) }}
            </button>
            <button
              class="btn btn-sm"
              type="button"
              :disabled="Boolean(busy) || entry.parts.some((part) => part.id || part.containerId)"
              @click="editing = entry"
            >
              Edit…
            </button>
            <button class="btn btn-sm btn-ghost" type="button" :disabled="Boolean(busy)" @click="discard(entry)">
              Discard
            </button>
          </div>
        </div>
      </div>
    </div>

    <AutomationPostEditDialog
      :open="Boolean(editing)"
      :automation="automation"
      :workspace="workspace"
      :draft="editing"
      @saved="onEdited"
      @close="editing = null"
    />
  </section>
</template>
