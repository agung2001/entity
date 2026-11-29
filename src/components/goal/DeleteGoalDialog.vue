<script setup>
/**
 * Deleting a goal is the one thing in this feature that cannot be undone.
 *
 * The dialog names exactly what goes — the record, its tasks, its GOAL.js, its
 * conversation and its background image — and makes the shelf files a separate,
 * visible decision: a brief is a document on a shared shelf, and another goal may
 * link the same file. A brief still linked elsewhere is never deleted, and the
 * dialog says so.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { day } from '@/lib/goals'

const props = defineProps({
  open: { type: Boolean, default: false },
  goal: { type: Object, default: null },
  /** the briefs this delete would remove from the shelf (not linked elsewhere) */
  briefs: { type: Array, default: () => [] },
  /** how many briefs another goal still links, so they stay */
  keptBriefs: { type: Number, default: 0 },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'confirm'])

const alsoBriefs = ref(true)
const understood = ref(false)

const title = computed(() => String(props.goal?.title || 'this goal'))
const tasks = computed(() => (props.goal?.tasks || []).length)
const archived = computed(() => day(String(props.goal?.archivedAt || '').slice(0, 10)))
const canDelete = computed(() => understood.value && !props.busy)

useDialogDismiss({
  active: () => props.open,
  close: () => {
    if (!props.busy) emit('close')
  },
  guard: () => props.busy,
})

watch(
  () => props.open,
  (open) => {
    if (!open) return
    alsoBriefs.value = props.briefs.length > 0
    understood.value = false
    nextTick(() => {
      /* the dialog opens with the decision in front of the person, not the page
         behind it */
      const check = document.getElementById('delete-understood')
      check?.focus?.()
    })
  },
)

function submit() {
  if (!canDelete.value) return
  emit('confirm', { purgeArtifacts: alsoBriefs.value && props.briefs.length > 0 })
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="busy || emit('close')" />
    <div
      v-if="open"
      class="modal modal-narrow confirm-modal deletegoal"
      data-open="1"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="deletegoal-t"
      tabindex="-1"
    >
      <header class="mo-head">
        <p class="eyebrow">Delete for ever</p>
        <h2 id="deletegoal-t">Delete “{{ title }}”?</h2>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <p class="confirm-lead">
          This removes the goal and everything that was only its own. There is no Trash and no undo.
        </p>

        <ul class="confirm-list">
          <li>
            <b>{{ tasks }} {{ tasks === 1 ? 'task' : 'tasks' }}</b>
            <span>with their ticks, entities, dates and sources</span>
          </li>
          <li>
            <b>GOAL.js, the conversation and the background image</b>
            <span>they belong to this goal</span>
          </li>
          <li v-if="archived">
            <b class="mono">archived {{ archived }}</b>
            <span>the record is already out of your list</span>
          </li>
        </ul>

        <label v-if="briefs.length" class="del-check">
          <input id="delete-artifacts" v-model="alsoBriefs" type="checkbox" />
          <span>
            <b>Also delete {{ briefs.length }} {{ briefs.length === 1 ? 'brief' : 'briefs' }} from the artifact shelf</b>
            <span>The files are removed from the shelf, not just unlinked. Unchecked, they stay.</span>
          </span>
        </label>
        <p v-else-if="!keptBriefs" class="confirm-note">This goal has no briefs on the artifact shelf.</p>
        <p v-if="keptBriefs" class="confirm-note">
          {{ keptBriefs }} {{ keptBriefs === 1 ? 'brief is' : 'briefs are' }} linked by another goal, so
          {{ keptBriefs === 1 ? 'it stays' : 'they stay' }} on the shelf.
        </p>

        <label class="del-check del-understand">
          <input id="delete-understood" v-model="understood" type="checkbox" />
          <span>
            <b>I understand this cannot be undone</b>
            <span>A deleted goal cannot be restored, and its tasks leave the backlog and the calendar.</span>
          </span>
        </label>

        <div v-if="error" class="errbar" role="status">
          <b>That goal was not deleted.</b>
          <p>{{ error }}</p>
        </div>
      </div>

      <div class="mo-foot">
        <span class="galfoot-why">{{ understood ? 'Nothing else on the shelf changes.' : 'Confirm before deleting.' }}</span>
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
        <button class="btn btn-danger" type="button" :disabled="!canDelete" @click="submit">
          {{ busy ? 'Deleting…' : 'Delete for ever' }}
        </button>
      </div>
    </div>
  </Teleport>
</template>
