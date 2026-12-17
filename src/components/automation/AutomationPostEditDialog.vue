<script setup>
/**
 * Edit a waiting draft's words (ENTITY-107) — the one place the Outbox's text is a
 * field. It saves through `automations.editDraft`, where every part goes through
 * the publish's own `check()` again; **it never posts**. Saving lands back on the
 * Outbox's read-back, where Publish is pressed — a form is not a confirmation
 * (`DESIGN.md`), so the field and the consent stay two places.
 *
 * A chain keeps its shape here: each part is a reply to the one above, a reply can
 * be added up to the ceiling and the last one removed. The counter counts as the
 * check does (code points), and warns before the round trip.
 */
import { computed, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { limitFor, partLength } from '@/lib/outbox'
import { stampOf } from '@/lib/schedule'
import { editDraft } from '@/stores/automations'

/* the reader's ceiling (`MAX_PARTS` in electron/automation-post.cjs) */
const PARTS_MAX = 5

const props = defineProps({
  open: { type: Boolean, default: false },
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
  /** the Outbox entry being edited */
  draft: { type: Object, default: null },
})
const emit = defineEmits(['close', 'saved'])

const texts = ref([])
const busy = ref(false)
const error = ref('')

watch(
  () => props.open,
  (open) => {
    if (!open) return
    error.value = ''
    texts.value = (props.draft?.parts || []).map((part) => part.text)
  },
  { immediate: true },
)

const over = computed(() => {
  const limit = limitFor(props.draft?.connector || props.automation?.post?.connector || 'threads')
  return texts.value.some((text) => partLength(text) > limit || !partLength(text))
})
const limit = computed(() => limitFor(props.draft?.connector || props.automation?.post?.connector || 'threads'))
const dirty = computed(() => JSON.stringify(texts.value) !== JSON.stringify((props.draft?.parts || []).map((part) => part.text)))

const close = () => {
  if (!busy.value) emit('close')
}
useDialogDismiss({ active: () => props.open, close, guard: () => busy.value })

async function save() {
  if (busy.value || over.value || !dirty.value) return
  busy.value = true
  error.value = ''
  try {
    const answer = await editDraft(props.automation.id, props.draft.runId, texts.value, props.workspace)
    emit('saved', answer)
  } catch (problem) {
    error.value = problem?.message || 'The draft was not saved.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="close" />
    <div
      v-if="open"
      class="modal automation-dialog"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="post-edit-title"
      tabindex="-1"
    >
      <header class="mo-head">
        <p class="eyebrow">Outbox · {{ automation?.name }} · {{ draft ? stampOf(draft.runStartedAt || draft.createdAt) : '' }}</p>
        <h2 id="post-edit-title">Edit the draft</h2>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="close">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <p class="confirm-lead">
          <template v-if="(draft?.connector || automation?.post?.connector || 'threads') === 'threads'">
            Posts as @{{ draft?.account }}<template v-if="texts.length > 1">; each part is a reply to the one above</template>.
          </template>
          <template v-else>
            Sends to {{ draft?.destination }}<template v-if="texts.length > 1">; each part is sent in order</template>.
          </template>
          Saving checks every part again and sends nothing — Send is on the Outbox.
        </p>
        <div v-for="(text, index) in texts" :key="index" class="field">
          <label :for="`post-part-${index}`">{{ texts.length > 1 ? `Part ${index + 1}` : 'The message' }}</label>
          <textarea :id="`post-part-${index}`" v-model="texts[index]" class="input" rows="5" :disabled="busy"></textarea>
          <p class="hint" role="status" aria-live="polite">
            <template v-if="partLength(text) > limit">
              <b>{{ partLength(text) }} / {{ limit }}</b> — {{ partLength(text) - limit }} over, and the service will refuse it.
            </template>
            <template v-else-if="!partLength(text)">Empty — write it, or remove the part.</template>
            <template v-else>{{ partLength(text) }} / {{ limit }}</template>
          </p>
        </div>
        <div class="samples-bar">
          <button class="btn btn-sm" type="button" :disabled="busy || texts.length >= PARTS_MAX" @click="texts.push('')">
            Add a reply
          </button>
          <button class="btn btn-sm btn-ghost" type="button" :disabled="busy || texts.length <= 1" @click="texts.pop()">
            Remove the last part
          </button>
        </div>
        <p v-if="error" class="confirm-error" role="alert">{{ error }}</p>
      </div>

      <footer class="mo-foot">
        <span class="why">{{ dirty ? 'Esc closes and nothing is kept · Save checks and keeps it' : 'Esc closes · nothing changed yet' }}</span>
        <button class="btn" type="button" :disabled="busy" @click="close">Cancel</button>
        <button class="btn btn-primary" type="button" :disabled="busy || over || !dirty" @click="save">
          {{ busy ? 'Saving…' : 'Save draft' }}
        </button>
      </footer>
    </div>
  </Teleport>
</template>
