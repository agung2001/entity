<script setup>
/**
 * A Discord or Telegram message a harness **proposed**, waiting for a person to
 * press Send. The card shows every word and names the room; the press runs the
 * same send the connector page runs, and a refusal leaves the draft in the card.
 */
import { computed, onMounted, ref } from 'vue'
import { call } from '@/composables/localBridge'
import { toast } from '@/stores/hub'

const props = defineProps({
  threadId: { type: String, required: true },
  proposal: { type: Object, required: true },
  room: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['posted', 'dismissed'])

const sending = ref(false)
const armed = ref(false)
const error = ref('')

const connector = computed(() => String(props.proposal?.connector || '').toLowerCase())
const isDiscord = computed(() => connector.value === 'discord')
const label = computed(() => String(props.room?.label || props.proposal?.destination || ''))
const text = computed(() => String(props.proposal?.text || ''))
const characters = computed(() => [...text.value].length)
const source = computed(() => String(props.proposal?.source || ''))
const limit = computed(() => (isDiscord.value ? 2000 : 4096))
const over = computed(() => isDiscord.value && characters.value > limit.value)
const tooMany = computed(() => !isDiscord.value && characters.value > 4096 * 5)
const canSend = computed(() => armed.value && !sending.value && !over.value && !tooMany.value)

onMounted(() => {
  setTimeout(() => {
    armed.value = true
  }, 400)
})

async function send() {
  if (!canSend.value) return
  sending.value = true
  error.value = ''
  try {
    const answer = await call(isDiscord.value ? 'discord.sendProposal' : 'telegram.sendProposal', {
      threadId: props.threadId,
      proposal: props.proposal.id,
    })
    toast(`Sent to ${label.value || props.proposal.destination}`)
    emit('posted', answer)
  } catch (problem) {
    error.value = String(problem?.message || problem)
  } finally {
    sending.value = false
  }
}

async function dismiss() {
  if (sending.value) return
  try {
    await call('chat.messageDismiss', { id: props.threadId, proposal: props.proposal.id })
  } catch {
    /* the card still goes away here; the main process sweeps expired drafts */
  }
  emit('dismissed', props.proposal.id)
}
</script>

<template>
  <section class="tw-card msg-proposal" :aria-label="`A ${isDiscord ? 'Discord' : 'Telegram'} message waiting for you`">
    <header class="tw-head">
      <span class="tw-kicker">Proposed {{ isDiscord ? 'Discord' : 'Telegram' }} message</span>
      <span class="tw-meta">
        to <b>{{ room?.label ? `${room.label}${room.kind ? ` · ${room.kind}` : ''}` : label }}</b>
        <span class="sep" aria-hidden="true">·</span>
        <span class="mono">{{ characters }}</span> characters
        <template v-if="!isDiscord && characters > 4096"> · {{ Math.ceil(characters / 4096) }} parts</template>
      </span>
    </header>

    <blockquote class="tw-body">{{ text }}</blockquote>

    <p v-if="source" class="tw-source">{{ source }}</p>
    <p v-if="over" class="tw-error" role="alert">
      Over Discord's 2 000-character limit by {{ characters - 2000 }} — it cannot be sent until the draft is shorter.
    </p>
    <p v-if="tooMany" class="tw-error" role="alert">
      Over Telegram's five-part limit — shorten the draft before sending.
    </p>
    <p v-if="error" class="tw-error" role="alert">{{ error }}</p>

    <footer class="tw-foot">
      <button class="btn btn-sm" type="button" :disabled="sending" @click="dismiss">Dismiss</button>
      <button
        class="btn btn-sm btn-ink"
        type="button"
        :disabled="!canSend"
        :title="over || tooMany ? 'Shorten the message first' : `Send this to ${label}`"
        @click="send"
      >
        {{ sending ? 'Sending…' : 'Send message' }}
      </button>
      <span class="tw-hint">Nothing is sent until you press this.</span>
    </footer>
  </section>
</template>
