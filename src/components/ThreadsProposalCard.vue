<script setup>
/**
 * A Threads draft a harness **proposed**, waiting for a person to send it.
 *
 * The card exists because a post speaks in somebody's name to their audience, and the
 * app's rule for a write an agent reaches is that the agent proposes and the card is
 * the confirmation (DESIGN.md, "the answer is a proposal, and the card is the
 * confirmation"). `Post` here runs the same two-step publish the Dashboard tab runs —
 * one publish path, so there is one place a post can double.
 *
 * The card shows **the whole post**, never an excerpt: the person is agreeing to the
 * exact words, and a clipped quote hides the half that would embarrass them. It also
 * says which account, because the harness does not choose that — the machine does.
 *
 * `Post` is armed after a beat (the Enter that sent the message is still travelling,
 * the same reason `DelegationHold` arms late) and never takes focus on open.
 */
import { computed, onMounted, ref } from 'vue'
import { call } from '@/composables/localBridge'
import { shortcutLabel } from '@/lib/shortcuts'
import { toast } from '@/stores/hub'

const props = defineProps({
  threadId: { type: String, required: true },
  proposal: { type: Object, required: true },
  /* The Threads account that answers on this machine. */
  account: { type: String, default: '' },
})
const emit = defineEmits(['posted', 'dismissed'])

const sending = ref(false)
const armed = ref(false)
const error = ref('')

const text = computed(() => String(props.proposal?.text || ''))
/* Code points, so the number in the card matches the number the composer showed. */
const characters = computed(() => [...text.value].length)
const source = computed(() => String(props.proposal?.source || ''))
const isReply = computed(() => Boolean(props.proposal?.replyTo))
const canPost = computed(() => armed.value && !sending.value && Boolean(props.account))

onMounted(() => {
  /* One beat: a keypress that lands here by accident is not a post. */
  setTimeout(() => {
    armed.value = true
  }, 400)
})

async function post() {
  if (!canPost.value) return
  sending.value = true
  error.value = ''
  try {
    const answer = await call('threads.postProposal', {
      threadId: props.threadId,
      proposal: props.proposal.id,
      account: props.account,
    })
    toast(`Posted to Threads as @${answer?.account || props.account}`)
    emit('posted', answer)
  } catch (problem) {
    /* The draft is still on Meta's side of nothing — it stays in the card, because
       the person may want to retry it, and a failed post must not lose the words. */
    error.value = String(problem?.message || problem)
  } finally {
    sending.value = false
  }
}

async function dismiss() {
  if (sending.value) return
  try {
    await call('chat.threadsDismiss', { id: props.threadId, proposal: props.proposal.id })
  } catch {
    /* a card that could not be dismissed still goes away here: the store sweeps it */
  }
  emit('dismissed', props.proposal.id)
}
</script>

<template>
  <section class="tw-card" aria-label="A Threads post waiting for you">
    <header class="tw-head">
      <span class="tw-kicker">Proposed Threads {{ isReply ? 'reply' : 'post' }}</span>
      <span class="tw-meta">
        <template v-if="account">as <span class="mono">@{{ account }}</span></template>
        <template v-else>no Threads account on this machine</template>
        <span class="sep" aria-hidden="true">·</span>
        <span class="mono">{{ characters }}</span> characters
      </span>
    </header>

    <!-- The whole post: this is the thing being agreed to. -->
    <blockquote class="tw-body">{{ text }}</blockquote>

    <p v-if="source" class="tw-source">{{ source }}</p>

    <p v-if="error" class="tw-error" role="alert">{{ error }}</p>

    <footer class="tw-foot">
      <button class="btn btn-sm" type="button" :disabled="sending" @click="dismiss">Dismiss</button>
      <button
        class="btn btn-sm btn-ink"
        type="button"
        :disabled="!canPost"
        :title="account ? `Post this as @${account}` : 'Add a Threads account first'"
        @click="post"
      >
        {{ sending ? 'Posting…' : 'Post to Threads' }}
      </button>
      <span class="tw-hint">Nothing is sent until you press this.</span>
    </footer>
  </section>
</template>
