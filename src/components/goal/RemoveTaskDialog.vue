<script setup>
/**
 * Removing a task is the one plan verb that loses a row, so it asks first.
 *
 * The menu item is a sentence away from the loss — "Remove task" under a row you
 * meant to edit — and a plan is a list somebody arranged. A confirmation is the
 * only surface where the task's own words can be read back before it goes.
 *
 * The dialog does not know where the plan lives: `note` is the host's sentence
 * (a draft is unwritten, a stored goal is written at once), and `confirm` is the
 * host's write. `Session`, `draftId` — none of that belongs here.
 */
import { computed } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { day, effortWord, priorityWord } from '@/lib/goals'

const props = defineProps({
  open: { type: Boolean, default: false },
  task: { type: Object, default: null },
  /** the host's line: what this removal means where the plan actually lives */
  note: { type: String, default: '' },
})
const emit = defineEmits(['close', 'confirm'])

const title = computed(() => String(props.task?.title || 'this task'))
/** The facts that make the row recognisable — the same words the list prints. */
const meta = computed(() => {
  const task = props.task
  if (!task) return ''
  return [
    priorityWord(task.priority),
    task.effort ? effortWord(task.effort) : '',
    task.date ? `due ${day(task.date)}` : '',
    task.entity || '',
  ]
    .filter(Boolean)
    .join(' · ')
})

useDialogDismiss({
  active: () => props.open,
  close: () => emit('close'),
})
</script>

<template>
  <Teleport v-if="open && task" to="body">
    <div class="scrim scrim-dialog" data-open="1" @click="emit('close')" />
    <div
      class="modal taskremove"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="taskremove-t"
      tabindex="-1"
    >
      <div class="mo-head">
        <h2 id="taskremove-t">Remove this task?</h2>
        <p class="tasklede">{{ note }}</p>
        <button class="x mo-x" type="button" aria-label="Close" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>

      <div class="mo-body goals-page taskremove-body">
        <p class="rm-title">{{ title }}</p>
        <p v-if="meta" class="rm-meta">{{ meta }}</p>
      </div>

      <div class="mo-foot">
        <span class="galfoot-why">The task comes off the plan.</span>
        <button class="btn" type="button" @click="emit('close')">Cancel</button>
        <button class="btn btn-danger" type="button" @click="emit('confirm')">Remove task</button>
      </div>
    </div>
  </Teleport>
</template>
