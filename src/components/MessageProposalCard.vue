<script setup>
/**
 * A Discord/Telegram message a harness proposed, waiting for a person to send.
 * The card is the confirmation: Send runs the one message.send verb; Dismiss
 * drops the proposal. Nothing leaves this machine until Send is pressed.
 */
import { computed, onMounted, ref } from 'vue'
import { call } from '@/composables/localBridge'
import { toast } from '@/stores/hub'

const props = defineProps({
  threadId: { type: String, required: true },
  workspace: { type: String, default: '' },
  proposal: { type: Object, required: true },
})
const emit = defineEmits(['sent', 'dismissed'])

const sending = ref(false)
const armed = ref(false)
const error = ref('')

const text = computed(() => String(props.proposal?.text || ''))
const connector = computed(() => (props.proposal?.connector === 'telegram' ? 'Telegram' : 'Discord'))
const destination = computed(() => String(props.proposal?.destinationName || props.proposal?.destination || ''))
const source = computed(() => String(props.proposal?.source || ''))
const limit = computed(() => (connector.value === 'Telegram' ? 4096 : 2000))
const count = computed(() => [...text.value].length)
const over = computed(() => count.value > limit.value)
const canSend = computed(() => armed.value && !sending.value && Boolean(destination.value) && !over.value)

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
    const answer = await call('message.sendProposal', {
      threadId: props.threadId,
      proposal: props.proposal.id,
      workspace: props.workspace,
    })
    if (!answer?.ok) {
      error.value = answer?.error || 'The message was not sent.'
      return
    }
    toast(`Sent to ${answer.destinationName || destination.value} on ${connector.value}`)
    emit('sent', answer)
  } catch (problem) {
    error.value = String(problem?.message || problem)
  } finally {
    sending.value = false
  }
}

async function dismiss() {
  if (sending.value) return
  try {
    await call('chat.messageDismiss', { id: props.threadId, proposal: props.proposal.id, workspace: props.workspace })
  } catch {
    /* a card that could not be dismissed still goes away here: the store sweeps it */
  }
  emit('dismissed', props.proposal.id)
}
</script>

<template>
  <section class="tw-card msg-proposal-card" aria-label="A message waiting for you">
    <header class="tw-head">
      <span class="tw-kicker">Proposed {{ connector }} message</span>
      <span class="tw-meta">
        <template v-if="destination">to <span class="mono">{{ destination }}</span></template>
        <template v-else>no destination chosen</template>
        <span class="sep" aria-hidden="true">·</span>
        <span class="mono">{{ count }}</span> characters
      </span>
    </header>

    <blockquote class="tw-body">{{ text }}</blockquote>

    <p v-if="source" class="tw-source">{{ source }}</p>
    <p v-if="over" class="tw-error" role="alert">over · {{ count }} / {{ limit }} — write a shorter message or split it into parts</p>
    <p v-if="error" class="tw-error" role="alert">{{ error }}</p>

    <footer class="tw-foot">
      <button class="btn btn-sm" type="button" :disabled="sending" @click="dismiss">Dismiss</button>
      <button
        class="btn btn-sm btn-ink"
        type="button"
        :disabled="!canSend"
        :title="destination ? `Send this to ${destination} on ${connector}` : 'Add a destination on the connector page first'"
        @click="send"
      >
        {{ sending ? 'Sending…' : `Send to ${connector}` }}
      </button>
      <span class="tw-hint">Nothing is sent until you press this.</span>
    </footer>
  </section>
</template>
