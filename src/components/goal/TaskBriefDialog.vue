<script setup>
/**
 * A task's brief — the *writing* surface for one task's document.
 *
 * Reading is not this dialog's job any more. The app already has one way to show
 * an artifact: the artifact page as a dialog over whatever it was opened from
 * (`ArtifactDialog` → `ArtifactDetailView modal`), with its bar, its actions, the
 * annotator and Escape. A brief is an artifact, so "open the brief" is that
 * dialog — not a second full-screen presentation of the same file with a second
 * X and a second set of verbs.
 *
 * So this dialog owns the two modes that actually spend or bind something:
 *
 * - **write** — one harness turn by the entity that owns the task, saved to the
 *   shelf and linked. Writing is never a side effect of opening it.
 * - **link** — a reference to an artifact that already exists. Free.
 *
 * After either lands, it closes and opens the artifact dialog, because the thing
 * the person wanted to see is the document.
 *
 * The document is not a field on the task: the shelf owns the file, the task
 * keeps `{ id, format, at }`, and privacy follows the goal (a private goal's
 * brief is saved on the personal shelf, a workspace goal's is shared).
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import PickMenu from '@/components/PickMenu.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { call, onRunEvent } from '@/composables/localBridge'
import { GOAL_LEVELS, day, levelHint, levelOf, levelWord } from '@/lib/goals'
import { plural } from '@/lib/transfer'
import { hub, openArtifactPreview } from '@/stores/hub'
import { goals, linkTaskBrief, updateGoal, writeTaskBrief } from '@/stores/goals'

const props = defineProps({
  open: { type: Boolean, default: false },
  workspace: { type: String, default: '' },
  goal: { type: Object, default: null },
  task: { type: Object, default: null },
})
const emit = defineEmits(['close'])

const mode = ref('write')
const format = ref('html')
/* The goal's reading level, shown here because this is where a document is
   asked for. It is still the goal's field: changing it here changes what the
   plan and every later brief are written at, and the segmented control says so. */
const level = ref(levelOf(props.goal?.level))
const note = ref('')
const error = ref('')
const writing = ref(false)
const seconds = ref(0)
const step = ref('')
const linkId = ref('')
const linkOptions = ref([])
const linking = ref(false)
let clock = null
let stopEvents = null

const taskNumber = computed(() => (Number(props.task?.seq) > 0 ? `#${props.task.seq}` : 'this task'))
const linked = computed(() => Boolean(props.task?.brief?.id))
const agents = computed(() => hub.agents || [])
const author = computed(() => {
  const name = String(props.task?.entity || props.goal?.plannedBy || '')
  return agents.value.find((entry) => entry.name === name) || agents.value.find((entry) => entry.name === props.goal?.plannedBy) || null
})
const authorName = computed(() => String(author.value?.name || props.task?.entity || 'the planner'))
const harness = computed(() => String(author.value?.harness || ''))
const levelWords = computed(() => GOAL_LEVELS)
const levelLine = computed(() => levelHint(level.value))
const dueLine = computed(() => (props.goal?.deadline ? `due ${day(props.goal.deadline)}` : 'no date'))

/**
 * Write the goal's level. It is the goal's field, not a per-brief setting: the
 * plan's rows and every brief it writes inherit it, so one control here beats a
 * second source of truth that would drift from step 1's cards.
 */
async function setLevel(id) {
  if (!props.goal || levelOf(props.goal.level) === id || writing.value) return
  const previous = level.value
  level.value = id
  error.value = ''
  try {
    await updateGoal(props.goal.id, { level: id }, props.workspace)
  } catch (problem) {
    level.value = previous
    error.value = problem?.message || 'That reading level was not saved.'
  }
}

useDialogDismiss({
  active: () => props.open,
  close: () => emit('close'),
})

watch(
  () => props.open,
  (open) => {
    if (!open) return
    error.value = ''
    note.value = ''
    seconds.value = 0
    step.value = ''
    linkId.value = ''
    /* HTML is the brief now: a styled page beats a Markdown file nobody reads */
    format.value = String(props.task?.brief?.format || 'html')
    level.value = levelOf(props.goal?.level)
    /* the dialog only ever writes or links; reading is the artifact dialog */
    mode.value = 'write'
  },
)

onBeforeUnmount(() => {
  stopEvents?.()
  stopClock()
})

function startClock() {
  stopClock()
  const started = Date.now()
  seconds.value = 0
  clock = setInterval(() => {
    seconds.value = Math.round((Date.now() - started) / 1000)
  }, 1000)
}

function stopClock() {
  if (clock) clearInterval(clock)
  clock = null
}

/** Hand the file to the one artifact surface, once this dialog is out of the way. */
function showArtifact(id) {
  emit('close')
  nextTick(() => openArtifactPreview(String(id || '')))
}

/** Read what the write just linked, so the dialog that opens shows the stored file. */
function linkedId() {
  return goals.items.find((entry) => entry.id === props.goal?.id)?.tasks?.find((entry) => entry.id === props.task?.id)?.brief?.id || ''
}

async function generate() {
  if (writing.value || !props.task || !props.goal) return
  error.value = ''
  writing.value = true
  startClock()
  stopEvents = onRunEvent((event) => {
    if (!event || event.kind !== 'goal.brief') return
    if (event.phase === 'step' && event.data?.type !== 'status') {
      step.value = String(event.data?.detail || event.data?.tool || '')
    }
  })
  try {
    await writeTaskBrief(
      props.goal.id,
      props.task.id,
      { format: format.value, note: note.value.trim(), harness: harness.value },
      props.workspace,
    )
    showArtifact(linkedId())
  } catch (problem) {
    error.value = problem?.message || 'The brief was not written.'
  } finally {
    writing.value = false
    stopClock()
    stopEvents?.()
    stopEvents = null
    step.value = ''
  }
}

async function openLink() {
  mode.value = 'link'
  error.value = ''
  if (linkOptions.value.length) return
  linking.value = true
  try {
    const answer = await call('artifact.list', { workspace: props.workspace })
    const items = Array.isArray(answer?.items) ? answer.items : []
    linkOptions.value = items
      .filter((item) => item.kind === 'text' || item.kind === 'html')
      .slice(0, 200)
      .map((item) => ({
        id: item.id,
        label: item.name,
        meta: `${item.ext || ''} · ${item.scope === 'shared' ? 'workspace' : 'yours'}`,
      }))
  } catch (problem) {
    error.value = problem?.message || 'The artifact shelf could not be read.'
  } finally {
    linking.value = false
  }
}

async function link(id) {
  if (!id || !props.task || !props.goal) return
  linking.value = true
  error.value = ''
  try {
    await linkTaskBrief(props.goal.id, props.task.id, id, props.workspace)
    showArtifact(linkedId() || id)
  } catch (problem) {
    error.value = problem?.message || 'The artifact was not linked.'
  } finally {
    linking.value = false
  }
}

/** The file stays on the shelf: removing the reference is not deleting it. */
async function unlink() {
  if (!props.task || !props.goal) return
  error.value = ''
  try {
    await linkTaskBrief(props.goal.id, props.task.id, '', props.workspace)
    emit('close')
  } catch (problem) {
    error.value = problem?.message || 'The brief was not unlinked.'
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="emit('close')" />
    <div
      v-if="open"
      class="modal taskbrief"
      :data-mode="mode"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="taskbrief-t"
      tabindex="-1"
    >
      <div class="mo-head">
        <h2 id="taskbrief-t">
          Brief <span class="brief-n">{{ taskNumber }}</span>
        </h2>
        <p class="tasklede">{{ task?.title || 'This task' }}</p>
        <p class="brief-meta">
          <span>{{ goal?.title || 'the goal' }}</span>
          <span>{{ dueLine }}</span>
          <span>{{ mode === 'link' ? 'a link spends nothing' : `one turn with ${authorName}` }}</span>
        </p>
        <button class="x mo-x" type="button" aria-label="Close" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>

      <div class="mo-body goals-page taskbrief-body">
        <div v-if="error" class="errbar" role="status">
          <b>Nothing changed.</b>
          <p>{{ error }}</p>
        </div>

        <!-- write: the format is a choice, the turn is the click -->
        <template v-if="mode === 'write'">
          <div v-if="writing" class="brief-wait" role="status">
            <span class="model-spin" aria-hidden="true"></span>
            <b>{{ authorName }} is writing… {{ seconds }}s</b>
            <span v-if="step" class="d">{{ step }}</span>
          </div>
          <template v-else>
            <div class="brief-row">
              <div class="brief-label">
                <b>How it reads</b>
                <span>The goal’s level — the plan and every brief it writes inherit it.</span>
              </div>
              <div class="brief-seg" role="radiogroup" aria-label="How technical the brief is">
                <button
                  v-for="option in levelWords"
                  :key="option.id"
                  type="button"
                  role="radio"
                  :aria-checked="level === option.id ? 'true' : 'false'"
                  :title="option.hint"
                  @click="setLevel(option.id)"
                >{{ option.label }}</button>
              </div>
            </div>
            <p class="brief-hint">{{ levelLine }}</p>

            <div class="brief-row">
              <div class="brief-label">
                <b>Format</b>
                <span>A page, or a plain file you will edit elsewhere.</span>
              </div>
              <div class="brief-seg" role="radiogroup" aria-label="Brief format">
                <button type="button" role="radio" :aria-checked="format === 'html' ? 'true' : 'false'" @click="format = 'html'">HTML</button>
                <button type="button" role="radio" :aria-checked="format === 'md' ? 'true' : 'false'" @click="format = 'md'">Markdown</button>
              </div>
            </div>

            <label class="brief-label brief-note-label" for="taskbrief-note">
              <b>Anything to say first?</b>
              <span>Optional. It goes in as your note.</span>
            </label>
            <textarea
              id="taskbrief-note"
              v-model="note"
              class="brief-note"
              rows="3"
              placeholder="What this one must cover, or what to leave out…"
            ></textarea>

            <p v-if="!harness" class="brief-why">
              <b>{{ authorName }} has no harness to write with.</b> Pick an entity for the task, or link an
              artifact instead.
            </p>

            <!-- the document this row already points at: open it, or let go of it -->
            <div v-if="linked" class="brief-linked">
              <span class="bl-file">{{ task?.brief?.id }}</span>
              <button class="lnk" type="button" @click="showArtifact(task?.brief?.id)">Open</button>
              <button class="lnk" type="button" @click="unlink">Unlink</button>
            </div>
          </template>
        </template>

        <!-- link: an artifact that already exists costs no turn -->
        <template v-else>
          <div class="brief-fld">
            <div class="brief-fld-head">
              <b>Link an artifact</b>
              <span>The shelf already holds it — no turn is spent.</span>
            </div>
            <div v-if="linking" class="brief-wait" role="status">
              <span class="model-spin" aria-hidden="true"></span>
              Reading the shelf…
            </div>
            <PickMenu
              v-else
              head="Artifact"
              :options="linkOptions"
              :model-value="linkId"
              @update:model-value="link"
            />
            <p v-if="!linking && !linkOptions.length" class="brief-why">The shelf has no text artifact to link yet.</p>
          </div>
        </template>
      </div>

      <div class="mo-foot">
        <template v-if="mode === 'write'">
          <button class="btn" type="button" :disabled="writing" @click="openLink">Link an existing artifact</button>
          <span class="sp"></span>
          <button class="btn" type="button" :disabled="writing" @click="emit('close')">Cancel</button>
          <button class="btn btn-primary" type="button" :disabled="writing || !harness" @click="generate">
            {{ writing ? `Writing… ${seconds}s` : linked ? 'Write a new one' : 'Write the brief' }}
          </button>
        </template>
        <template v-else>
          <span class="galfoot-why">{{ plural(linkOptions.length, 'artifact') }} on the shelf</span>
          <span class="sp"></span>
          <button class="btn" type="button" @click="mode = 'write'">Back</button>
        </template>
      </div>
    </div>
  </Teleport>
</template>
