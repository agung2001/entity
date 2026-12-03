<script setup>
/**
 * Rotating a webhook token is a confirmation, not a toast (§F4a).
 *
 * Every sender pastes the URL this call invalidates, and a message after the fact
 * cannot un-break one of them. So the dialog states the consequence in the body,
 * makes the member type the automation's own name — which is why names are unique
 * per workspace (§10.6) — and keeps `.btn-danger` disabled until the two agree.
 *
 * `Esc` closes this surface only: it is its own entry on the one dismiss stack.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { rotateWebhook } from '@/stores/automations'

const props = defineProps({
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
})
const emit = defineEmits(['close', 'rotated'])

const typed = ref('')
const busy = ref(false)
const failure = ref('')
const field = ref(null)

const name = computed(() => String(props.automation?.name || ''))
const matches = computed(() => typed.value.trim() === name.value)
const wrong = computed(() => typed.value.length > 0 && !matches.value)

useDialogDismiss({
  active: () => true,
  close: () => {
    if (!busy.value) emit('close')
  },
  guard: () => busy.value,
})

watch(
  () => props.automation,
  () => nextTick(() => field.value?.focus()),
  { immediate: true },
)

async function confirm() {
  if (!matches.value || busy.value) return
  busy.value = true
  failure.value = ''
  try {
    await rotateWebhook(props.automation.id, props.workspace)
    emit('rotated')
    emit('close')
  } catch (problem) {
    failure.value = problem?.message || 'The token was not rotated.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="scrim scrim-dialog" data-open="1" @click="busy || emit('close')" />
    <div
      class="modal automation-dialog rotate-dialog"
      data-open="1"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="rotate-t"
    >
      <header class="mo-head">
        <h2 id="rotate-t">Rotate the webhook token?</h2>
        <p>Every sender using the current URL starts getting <b>401</b> the moment you confirm.</p>
      </header>
      <div class="mo-body">
        <div v-if="failure" class="errbar" role="status"><div><b>Could not rotate</b><p>{{ failure }}</p></div></div>
        <div class="fld">
          <label for="rotate-name">Type the automation's name to confirm</label>
          <input
            id="rotate-name"
            ref="field"
            v-model="typed"
            class="acct-input"
            type="text"
            autocomplete="off"
            :aria-invalid="wrong ? 'true' : undefined"
            @keydown.enter.prevent="confirm"
          />
          <span v-if="wrong" class="err">Does not match “{{ name }}”.</span>
        </div>
      </div>
      <footer class="mo-foot">
        <span class="why">Esc cancels</span>
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
        <button
          class="btn btn-danger"
          type="button"
          :aria-disabled="matches && !busy ? undefined : 'true'"
          :disabled="!matches || busy"
          @click="confirm"
        >
          {{ busy ? 'Rotating…' : 'Rotate token' }}
        </button>
      </footer>
    </div>
  </Teleport>
</template>
