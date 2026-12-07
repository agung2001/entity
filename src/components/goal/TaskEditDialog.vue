<script setup>
/**
 * One task, read as a record before it is edited.
 *
 * The shipped dialog was a form: seven stacked field blocks with eight different
 * label rhythms, and a heading that said "Edit task" and nothing about *which*
 * task. This one opens with the row's identity (#7 · its goal · late · due), then
 * the title as a line, then **one** property list with a mono label column — so
 * the modal reads top to bottom as one thing, and the "what is this" question is
 * answered before the first field.
 *
 * Adding a task is a planning turn; editing a row you are looking at is a local
 * write, so this dialog never spends a harness turn. The entity is `PickMenu` (an
 * entity is an identity), the date is the same `<input type="date">` the goal's
 * own form uses, and priority/size are the app's words, not codes.
 */
import { computed, ref, watch } from 'vue'
import PickMenu from '@/components/PickMenu.vue'
import PromptEnhanceDialog from '@/components/PromptEnhanceDialog.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { EFFORT_WORDS, PRIORITY_ORDER, day, lateBy, numberOf, priorityMeaning, priorityWord } from '@/lib/goals'
import { hub } from '@/stores/hub'

const props = defineProps({
  open: { type: Boolean, default: false },
  task: { type: Object, default: null },
  /* the goal this row belongs to, when the caller has it: the band links to it
     and prints its sentence. Absent on a row that stands alone, which is why
     nothing here may print a goal id as if it were a name. */
  goal: { type: Object, default: null },
  entityOptions: { type: Array, default: () => [] },
  harness: { type: String, default: '' },
  agent: { type: Object, default: () => ({}) },
  /* a stored goal writes on save, and its task can carry a brief; a draft does
     neither, so the field and the copy match where the task lives */
  stored: { type: Boolean, default: false },
  /* a surface that does not host a task brief hides the field and its button */
  briefable: { type: Boolean, default: true },
  /* the goal's signals — what this row claims to move. Empty on a goal with
     none, which is why the field hides rather than asking a question nobody can
     answer yet. */
  signals: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'save', 'brief'])

const title = ref('')
const priority = ref('normal')
const entity = ref('')
const effort = ref('')
const signal = ref('')
const impact = ref('')
const date = ref('')
/* the composer's attachments are the task's context. The first one is its
   source, which is why this dialog has no separate Source field. */
const attachments = ref([])
const enhanceOpen = ref(false)

const priorities = PRIORITY_ORDER
const efforts = Object.entries(EFFORT_WORDS)

const canSave = computed(() => Boolean(title.value.trim()))
const number = computed(() => numberOf(props.task))
const late = computed(() => lateBy(props.task?.date))
const dueLine = computed(() => (props.task?.date ? `due ${day(props.task.date)}` : 'no date'))
const source = computed(() => attachments.value[0] || null)
/* the bar is drawn from the claim, so a row nobody costed draws an empty track
   rather than a guess */
const impactPercent = computed(() => {
  const n = Number(impact.value)
  return impact.value === '' || !Number.isFinite(n) ? 0 : Math.max(0, Math.min(100, Math.round(n)))
})

useDialogDismiss({
  active: () => props.open,
  close: () => emit('close'),
})

watch(
  () => props.open,
  (open) => {
    if (!open || !props.task) return
    title.value = String(props.task.title || '')
    priority.value = String(props.task.priority || 'normal')
    signal.value = String(props.task.signal || '')
    impact.value = typeof props.task.impact === 'number' ? String(props.task.impact) : ''
    entity.value = String(props.task.entity || '')
    effort.value = String(props.task.effort || '')
    date.value = String(props.task.date || '')
    /* a `draft` token is the planner's reasoning label ("goal"), not a source
       anybody attached — it does not become a chip */
    const token = props.task.token || {}
    const linked = Boolean(token.value) || (token.kind && token.kind !== 'draft')
    attachments.value = linked
      ? [{ kind: String(token.kind || 'file'), name: String(token.label || token.value || ''), value: String(token.value || '') }]
      : []
  },
  { immediate: true },
)

function applyEnhance(answer) {
  title.value = String(answer?.text || title.value)
  enhanceOpen.value = false
}

/** The first attachment is the source. Only its reference travels with the task:
    the bytes the composer read are this turn's, not the goal's. */
function tokenOfAttachments() {
  const first = attachments.value[0]
  if (!first) return { kind: 'draft', label: '', value: '' }
  return {
    kind: String(first.kind || 'file'),
    label: String(first.name || first.value || first.label || ''),
    value: String(first.value || ''),
  }
}

function save() {
  const next = title.value.trim()
  if (!next) return
  emit('save', {
    title: next,
    priority: priority.value,
    signal: signal.value,
    impact: impact.value === '' ? null : Number(impact.value),
    entity: entity.value,
    effort: effort.value,
    date: date.value,
    token: tokenOfAttachments(),
  })
}
</script>

<template>
  <Teleport v-if="open && task" to="body">
    <div class="scrim scrim-dialog" data-open="1" @click="emit('close')" />
    <div
      class="modal taskdlg taskedit"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="taskedit-t"
      tabindex="-1"
    >
      <!-- ① the identity band: the row a person points at, before any field. The
           dialog's name stays the verb a screen reader announces and the one an
           end-to-end test looks up — the band is what a person reads, not what
           the dialog is called. -->
      <div class="mo-head">
        <h2 id="taskedit-t" class="sr-only">Edit task</h2>
        <div class="td-ident">
          <span v-if="number" class="td-n">#{{ number }}</span>
          <router-link
            v-if="goal?.id"
            class="td-goal"
            :to="{ name: 'goal', params: { workspace: hub.workspace, id: goal.id } }"
            :title="goal.title || ''"
          >
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
              <circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.4" />
            </svg>
            <span>{{ goal.sentence || goal.title }}</span>
          </router-link>
          <span v-if="late" class="tag tag--danger">{{ late }}</span>
          <span class="td-due" :data-late="late ? '1' : undefined">{{ dueLine }}</span>
        </div>
        <button class="x mo-x" type="button" aria-label="Close" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>

      <div class="mo-body goals-page">
        <!-- ② the title is a line, not a form field: the app's composer, so `/`
             and `@` still work and the box keeps native undo and IME -->
        <div class="cm cm-composer td-title">
          <SlashComposer
            :agent="agent"
            :show-send="false"
            :show-enhance="false"
            machine="local"
            base-dir=""
            placeholder="What has to happen — / skills · @ mentions"
            label="Task — / for a skill, @ to mention"
            :draft="title"
            v-model:attachments="attachments"
            @update:draft="title = $event"
            @send="canSave && save()"
          />
        </div>
        <div class="td-title-foot">
          <button
            class="task-enh"
            type="button"
            title="Enhance this task with the planner"
            :disabled="!title.trim()"
            @click="enhanceOpen = true"
          >
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
              <path d="M8 1.8l1.5 4.7L14.2 8l-4.7 1.5L8 14.2l-1.5-4.7L1.8 8l4.7-1.5z" />
              <path d="M12.6 2.2l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5z" opacity=".55" />
            </svg>
            Enhance
          </button>
        </div>

        <!-- ③ one property list. Seven blocks with eight label styles became one
             `dt` column, so the modal reads as a record instead of a form. -->
        <dl class="td-props">
          <div class="td-prop">
            <dt>Priority</dt>
            <dd>
              <div class="seg seg-pri" role="group" aria-label="Priority">
                <button
                  v-for="word in priorities"
                  :key="word"
                  type="button"
                  :data-p="word"
                  :aria-pressed="priority === word ? 'true' : 'false'"
                  @click="priority = word"
                ><i class="dot"></i>{{ priorityWord(word) }}</button>
              </div>
              <!-- a scale with no definition is a guess: the word states what
                   skipping the row costs -->
              <span class="hint">{{ priorityMeaning(priority).when }}</span>
            </dd>
          </div>

          <div class="td-prop">
            <dt>Size</dt>
            <dd>
              <div class="seg" role="group" aria-label="Effort">
                <button
                  v-for="[value, label] in efforts"
                  :key="value"
                  type="button"
                  :aria-pressed="effort === value ? 'true' : 'false'"
                  @click="effort = effort === value ? '' : value"
                >{{ label }}</button>
              </div>
            </dd>
          </div>

          <div class="td-prop">
            <dt><label for="task-impact">Impact</label></dt>
            <dd>
              <!-- Pareto, by the row's own claim: how much of the gap to the number
                   this one closes. Empty is "not costed", which is not 0. -->
              <span class="td-impact">
                <input
                  id="task-impact"
                  v-model="impact"
                  type="number"
                  min="0"
                  max="100"
                  step="5"
                  placeholder="—"
                  aria-label="Share of the gap this row closes, in percent"
                />
                <span class="u">% of the gap{{ impact === '' ? ' · not claimed' : '' }}</span>
                <span class="td-bar" aria-hidden="true"><i :style="{ width: `${impactPercent}%` }"></i></span>
              </span>
            </dd>
          </div>

          <div v-if="signals.length" class="td-prop">
            <dt><label for="task-signal">Moves</label></dt>
            <dd>
              <!-- The gate, in one control: a row that names the signal it moves is
                   work; a row that names none is tidying. -->
              <select id="task-signal" v-model="signal" class="task-signal">
                <option value="">No signal — tidying</option>
                <option v-for="entry in signals" :key="entry.id" :value="entry.id">{{ entry.text }}</option>
              </select>
            </dd>
          </div>

          <div class="td-prop">
            <dt>For</dt>
            <dd>
              <PickMenu
                class="field-select td-pick"
                head="Entity"
                icons="entity"
                :options="entityOptions"
                :model-value="entity"
                @update:model-value="entity = $event"
              />
            </dd>
          </div>

          <div class="td-prop">
            <dt><label for="taskedit-date">Due</label></dt>
            <dd><input id="taskedit-date" v-model="date" class="td-fld" type="date" /></dd>
          </div>

          <div class="td-prop">
            <dt>Source</dt>
            <dd>
              <!-- the source is the composer's first attachment; nothing here asks
                   a person to type a path the box already keeps the reference to -->
              <span v-if="source" class="td-src" :data-kind="source.kind" :title="source.value || source.name">
                {{ source.name || source.value }}
              </span>
              <span v-else class="td-muted">no source — the goal’s context passed down</span>
            </dd>
          </div>
        </dl>

        <!-- The brief stays: a detail is the row's reasoning, a brief is the
             document a person works from, and neither replaces the other (spec §10.1
             keeps them beside). It is a link, not a field, so it does not become
             the property list's eighth row. -->
        <div v-if="stored && briefable" class="brief-field">
          <div class="brief-link-row">
            <span class="brief-state" :data-on="task?.brief ? '1' : undefined">
              {{ task?.brief ? 'The brief' : 'No brief yet' }}
            </span>
            <button class="btn btn-sm" type="button" @click="emit('brief')">
              {{ task?.brief ? 'Open brief' : 'Write or link a brief' }}
            </button>
          </div>
        </div>
      </div>

      <div class="mo-foot">
        <span class="td-why">{{
          stored
            ? 'Writes this row and links one artifact · no other row is re-dated.'
            : 'Changes stay in this draft until you create the goal.'
        }}</span>
        <button class="btn" type="button" @click="emit('close')">Cancel</button>
        <button class="btn btn-primary" type="button" :disabled="!canSave" @click="save">
          Save task
        </button>
      </div>
    </div>

    <PromptEnhanceDialog
      :open="enhanceOpen"
      :seed="title"
      :harness="harness"
      from="plan"
      scope="the task"
      @close="enhanceOpen = false"
      @apply="applyEnhance"
    />
  </Teleport>
</template>
