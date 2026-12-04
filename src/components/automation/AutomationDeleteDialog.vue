<script setup>
/**
 * Deleting an automation is the one thing on this surface that cannot be undone,
 * so it asks first — in a dialog, not in the row's menu.
 *
 * The dialog names the two things that go (the saved turn and, when it has one,
 * the webhook token) and the one thing that stays (the runs it already started,
 * which are the entity's own history). That distinction is the whole reason the
 * confirmation exists: "delete the schedule" and "delete what it did" are not the
 * same request, and only the first one is on the button.
 */
import { computed, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { deleteAutomation } from '@/stores/automations'

const props = defineProps({
  open: { type: Boolean, default: false },
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
})
const emit = defineEmits(['close', 'deleted'])

const busy = ref(false)
const error = ref('')

const name = computed(() => String(props.automation?.name || 'this automation'))
const webhook = computed(() => props.automation?.trigger?.kind === 'webhook')

useDialogDismiss({
  active: () => props.open,
  close: () => {
    if (!busy.value) emit('close')
  },
  guard: () => busy.value,
})

/* A refusal belongs to the dialog that asked, and the next open starts clean. */
watch(
  () => props.open,
  (open) => {
    if (open) error.value = ''
  },
)

async function remove() {
  if (busy.value || !props.automation) return
  busy.value = true
  error.value = ''
  try {
    await deleteAutomation(props.automation.id, props.workspace)
    emit('deleted', props.automation)
    emit('close')
  } catch (problem) {
    error.value = problem?.message || 'The automation could not be deleted.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="busy || emit('close')" />
    <div
      v-if="open"
      class="modal modal-narrow confirm-modal"
      data-open="1"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="automation-delete-title"
      aria-describedby="automation-delete-body"
      tabindex="-1"
    >
      <header class="mo-head">
        <p class="eyebrow">Delete automation</p>
        <h2 id="automation-delete-title">Delete “{{ name }}”?</h2>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <p id="automation-delete-body" class="confirm-lead">
          This removes the saved turn and stops it from firing. There is no Trash and no undo.
        </p>

        <ul class="confirm-list">
          <li>
            <b>The automation</b>
            <span>name, prompt, trigger, machine</span>
          </li>
          <li v-if="webhook">
            <b>The webhook token</b>
            <span>old URLs stop working</span>
          </li>
          <li>
            <b>Runs it started</b>
            <span>stay in the entity's history</span>
          </li>
        </ul>

        <p class="confirm-note">
          The runs it already started are the entity's own history. Deleting the automation removes the reason to
          run, not what it did.
        </p>

        <p v-if="error" class="confirm-error">
          <b>That automation was not deleted.</b>
          {{ error }}
        </p>
      </div>

      <div class="mo-foot">
        <span class="galfoot-why">Nothing else in the workspace changes.</span>
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Keep it</button>
        <button class="btn btn-danger" type="button" :disabled="busy" @click="remove">
          {{ busy ? 'Deleting…' : 'Delete automation' }}
        </button>
      </div>
    </div>
  </Teleport>
</template>
