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
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import PickMenu from '@/components/PickMenu.vue'
import PromptEnhanceDialog from '@/components/PromptEnhanceDialog.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { onRunEvent } from '@/composables/localBridge'
import { EFFORT_WORDS, PRIORITY_ORDER, day, lateBy, numberOf, priorityMeaning, priorityWord } from '@/lib/goals'
import { hub, openArtifactPreview, ago } from '@/stores/hub'
import { writeTaskDetail } from '@/stores/goals'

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
  /* a row somebody else owns is readable and nothing else: no note, no plan
     verb, no Save. The prop exists so the rule is drawable and testable — every
     caller today passes nothing, because the row's own `readonly` decides. */
  readonly: { type: Boolean, default: false },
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
const date = ref('')
/* The title composer's attachments are the task's context, and the first one is
   its source — which is why this dialog has no separate Source field. */
const attachments = ref([])
const enhanceOpen = ref(false)

/* ── the brief, and the artifact it produces ───────────────────────────────
   Two things, not one. The **brief** is the row's own instruction — `create a
   poem about three islands` — a field a person writes and rewrites, always on
   screen. The **artifact** is what a turn made from it: an HTML page on the
   shelf, linked from the row. Planning is the step between them: a turn, a
   clock, a stop, and a failure that keeps the brief. */
const NOTE_MAX = 1200
const briefText = ref('')
const writing = ref(false)
const seconds = ref(0)
const steps = ref([])
const failure = ref(null)
/* The detail this dialog's own turn just wrote. The store answers a write with a
   whole new document, so the parent's `task` prop is a record from before the
   turn — reading only the prop would leave the dialog showing "no plan yet"
   over a plan that just landed. */
const written = ref(null)
/* The plan is the entity's, not a harness pick: the row's owner (or the goal's
   planner) writes it, and the harness is whatever that entity runs on. A harness
   chosen here would be a second voice for one row; `TaskBriefDialog` makes the
   same call the same way. */
const planBy = computed(() => String(entity.value || props.goal?.plannedBy || props.agent?.name || ''))
const author = computed(() => {
  const name = planBy.value
  if (!name) return props.agent?.name ? props.agent : null
  return hub.agents.find((entry) => entry.name === name) || null
})
const planHarness = computed(() => String(author.value?.harness || props.harness || ''))
let clock = 0
let stopEvents = null
/* the turn this dialog started, so a second `Plan again` cannot adopt the first
   one's frames */
let draftId = ''

const detail = computed(() => written.value || props.task?.detail || null)
const planBrief = computed(() => detail.value?.brief || null)
/* the file's own name, which is the id it has on the shelf: the card is the door,
   and it says which door it is */
const artifactName = computed(() => {
  const id = String(detail.value?.brief?.id || '')
  return id ? id.split('/').pop() : 'The artifact'
})
const overBrief = computed(() => briefText.value.length > NOTE_MAX)

const elapsedLabel = computed(() => {
  const total = Math.max(0, Math.round(seconds.value))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
})

const stateWord = computed(() => {
  if (props.readonly) return 'read only'
  if (writing.value) return 'planning'
  if (failure.value) return 'the turn failed'
  if (detail.value) return `written ${ago(detail.value.at)}`
  return 'no artifact yet'
})

const priorities = PRIORITY_ORDER
const efforts = Object.entries(EFFORT_WORDS)

const canSave = computed(() => Boolean(title.value.trim()) && !writing.value && !overBrief.value)
/* Planning needs a stored row: the plan is written from the row, and the goal it
   belongs to is read when there is one. A row that stands alone — every task
   added from the Tasks strip — can be planned too. */
const plannable = computed(() => props.stored && !props.readonly)
/* the goal's id, when the row has one: the plan reads it and the band links to it */
const goalOf = computed(() => String(props.goal?.id || props.task?.goalId || ''))
const canPlan = computed(() => plannable.value && Boolean(planHarness.value) && !overBrief.value)
/* who writes the artifact: the row's owner, defaulting to the goal's planner,
   which is who the artifact attributes itself to */
const detailOwner = computed(() => String(planBy.value || 'the planner'))
const footerWhy = computed(() => {
  if (props.readonly) return 'Read only · nothing is written from here.'
  if (writing.value) return 'A plan is a turn · the row is not saved while it runs.'
  if (!props.stored) return 'Changes stay in this draft until you create the goal.'
  return 'Writes this row and links one artifact · no other row is re-dated.'
})

const number = computed(() => numberOf(props.task))
const late = computed(() => lateBy(props.task?.date))
const dueLine = computed(() => (props.task?.date ? `due ${day(props.task.date)}` : 'no date'))
const source = computed(() => attachments.value[0] || null)
useDialogDismiss({
  active: () => props.open,
  close: () => emit('close'),
  /* While the turn runs, Escape stops the turn instead of closing the dialog:
     the plan is about to become a file on the shelf, and a document that landed
     behind a closed dialog is the one loss nobody can see coming. */
  guard: () => {
    if (!writing.value) return false
    stop()
    return true
  },
})

watch(
  () => props.open,
  (open) => {
    if (!open || !props.task) return
    title.value = String(props.task.title || '')
    priority.value = String(props.task.priority || 'normal')
    signal.value = String(props.task.signal || '')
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
    /* the brief is the row's own field, so it comes back with the row — the note a
       landed artifact recorded is only a snapshot of it */
    briefText.value = String(props.task.briefText || props.task.detail?.note || '')
    written.value = null
    failure.value = null
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (clock) clearInterval(clock)
  clock = 0
  stopEvents?.()
  stopEvents = null
})

function startClock() {
  if (clock) clearInterval(clock)
  const started = Date.now()
  seconds.value = 0
  clock = setInterval(() => {
    seconds.value = (Date.now() - started) / 1000
  }, 250)
}

function stopClock() {
  if (clock) clearInterval(clock)
  clock = 0
}

/** The four lines a `goal.draft` turn streams, in the words this dialog uses:
    the row's own question is what is being read, so the turn says so. */
function onDetailEvent(event) {
  if (!event || event.kind !== 'goal.draft' || !draftId || event.draftId !== draftId) return
  if (event.phase !== 'step' || !event.data) return
  const step = event.data
  const label = String(step.tool || '').trim()
  if (!label) return
  const words = label.replace(/^Reading the goal$/i, 'Reading the row and the goal')
  const list = steps.value
  /* a text block grows; refresh its row instead of stacking one per chunk */
  if (list[list.length - 1] === words) return
  steps.value = [...list, words]
}

async function planDetail() {
  if (writing.value || !plannable.value || !props.task) return
  if (overBrief.value) return
  failure.value = null
  steps.value = []
  writing.value = true
  draftId = crypto.randomUUID()
  /* The turn this call started. `Stop` bumps it, so an answer that arrives after
     the person stopped is not adopted into a dialog that says it failed — the
     file still lands on the shelf, and the next open shows it. */
  const mine = draftId
  startClock()
  stopEvents?.()
  stopEvents = onRunEvent(onDetailEvent)
  const started = Date.now()
  try {
    const answer = await writeTaskDetail(
      goalOf.value,
      props.task.id,
      { brief: briefText.value.trim(), harness: planHarness.value },
      hub.workspace,
    )
    if (draftId !== mine) return
    /* the turn's own answer carries the link it just wrote, so the artifact block
       draws the file without a second read of the shelf */
    written.value = answer?.detail || null
  } catch (problem) {
    if (draftId !== mine) return
    failure.value = {
      harness: planHarness.value || 'the harness',
      message: problem?.message || 'The harness answered nothing usable.',
      seconds: Math.max(1, Math.round((Date.now() - started) / 1000)),
    }
  } finally {
    if (draftId === mine) {
      writing.value = false
      stopClock()
      stopEvents?.()
      stopEvents = null
      steps.value = []
    }
  }
}

/**
 * Stop ends the *waiting*, and says exactly that.
 *
 * The turn is a harness process in the main process, and `goals.detail` has no
 * cancel verb (a plan and a brief share one writer, and the writer has no
 * handle to kill). So a turn already in flight can still land its page on the
 * shelf and link it. What this refuses is a dialog that lies about it: the
 * answer is not adopted, and the block names what may still happen.
 *
 * ponytail: the ceiling is a shared writer with no abort. The upgrade is one
 * `AbortController` threaded through `runStreaming` and a `goals.detail.cancel`
 * verb — then this sentence becomes "the turn was stopped" and the shelf is
 * untouched.
 */
function stop() {
  if (!writing.value) return
  draftId = ''
  writing.value = false
  stopClock()
  stopEvents?.()
  stopEvents = null
  steps.value = []
  failure.value = {
    harness: planHarness.value || 'the harness',
    message: 'You stopped waiting. A turn already in flight may still land its plan on the shelf; the row is otherwise unchanged.',
    seconds: Math.max(1, Math.round(seconds.value)),
  }
}

/**
 * One door, and it is the file itself: the artifact reader is where a document is
 * read, annotated, edited (source editor, save shortcut, unsaved-changes mark) and
 * acted on. The reader stacks over this dialog, so closing it comes back here with
 * the row's other fields intact.
 */
function openPlan() {
  const id = detail.value?.brief?.id
  if (!id) return
  openArtifactPreview(String(id))
}

/** The save carries no document: the plan is already a file on the shelf, and
    the row keeps the link. */
function save() {
  const next = title.value.trim()
  if (!next || writing.value || props.readonly) return
  if (overBrief.value) return
  emit('save', {
    title: next,
    priority: priority.value,
    signal: signal.value,
    entity: entity.value,
    effort: effort.value,
    date: date.value,
    token: tokenOfAttachments(),
    /* the brief travels with the row, so a plan can be made from it later */
    briefText: briefText.value.trim(),
  })
}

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
        <!-- Read-only is a real state: the shell disables every field in one
             attribute, so a control that cannot write is not drawn as if it could.
             The detail block below is outside it: a plan is still readable. -->
        <fieldset class="td-fields" :disabled="readonly">
          <!-- ② the title is the app's composer, drawn as a line: a task can name a
               skill (`/`) or point at the entity it is about (`@`) in its own title,
               and the first attachment here is the row's source. -->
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
                <!-- the source is the title composer's first attachment; nothing here
                     asks a person to type a path the box already keeps -->
                <span v-if="source" class="td-src" :data-kind="source.kind" :title="source.value || source.name">
                  {{ source.name || source.value }}
                </span>
                <span v-else class="td-muted">no source — the goal’s context passed down</span>
              </dd>
            </div>
          </dl>
        </fieldset>

        <!-- The brief stays: a detail is the row's reasoning, a brief is the
             document a person works from, and neither replaces the other (spec §10.1
             keeps them beside). It is a link, not a field, so it does not become
             the property list's eighth row. -->
        <div v-if="stored && briefable && !readonly" class="brief-field">
          <div class="brief-link-row">
            <span class="brief-state" :data-on="task?.brief ? '1' : undefined">
              {{ task?.brief ? 'The brief' : 'No brief yet' }}
            </span>
            <button class="btn btn-sm" type="button" @click="emit('brief')">
              {{ task?.brief ? 'Open brief' : 'Write or link a brief' }}
            </button>
          </div>
        </div>

        <!-- ④ the brief — the row's own instruction, always on screen. A person
             writes it, rewrites it, and presses the one verb that turns it into a
             file: this is the input, never the result. -->
        <section v-if="plannable || readonly" class="td-detail td-briefblock">
          <div class="td-detail-h">
            <span class="t">Task brief</span>
            <span class="sp"></span>
            <span class="by">{{ readonly ? 'read only' : `${detailOwner} ${planBrief ? 'wrote the artifact below' : 'writes the artifact'}` }}</span>
          </div>
          <div class="td-detail-b">
            <!-- read-only: the brief is still information, so it is printed -->
            <template v-if="readonly">
              <p class="td-ro">Read only · this row belongs to someone else. Nothing is written from here.</p>
              <p v-if="briefText" class="td-brieftext">{{ briefText }}</p>
            </template>

            <template v-else>
              <!-- the same composer the goal's own form uses: `/` a skill, `@` a
                   mention, and native undo and IME in the box -->
              <div class="td-note" :data-over="overBrief ? '1' : undefined">
                <div class="cm cm-composer" :data-disabled="writing ? '1' : undefined">
                  <SlashComposer
                    label="Task brief — / for a skill, @ to mention"
                    :agent="agent"
                    :show-send="false"
                    :show-enhance="false"
                    :show-attach="false"
                    :disabled="writing"
                    machine="local"
                    base-dir=""
                    placeholder="What should this task produce? The brief the artifact is planned from — / for a skill, @ to mention."
                    :draft="briefText"
                    @update:draft="briefText = $event"
                  />
                </div>
                <span class="c">{{ briefText.length }} / {{ NOTE_MAX }}</span>
              </div>

              <!-- planning: the streamed lines, a clock, and Stop -->
              <div v-if="writing" class="td-run" role="status">
                <span class="spin" aria-hidden="true"></span>
                <span class="st">Thinking</span>
                <span class="clk">{{ elapsedLabel }}</span>
              </div>
              <ol v-if="writing && steps.length" class="td-steps">
                <li v-for="(line, at) in steps" :key="`${at}-${line}`" :data-on="at === steps.length - 1 ? '1' : undefined">
                  <span class="b" aria-hidden="true"></span>{{ line }}
                </li>
              </ol>
              <div v-if="writing" class="td-ask">
                <button class="btn btn-sm" type="button" @click="stop">Stop</button>
                <span class="sp"></span>
                <span class="opt">Nothing is written until the artifact lands</span>
              </div>

              <!-- the failure: which harness answered, what it said, how long. The brief
                   keeps what was typed — the row was never invalid. -->
              <template v-else-if="failure">
                <div class="td-stop" role="alert">
                  <div>
                    <span class="b">The harness exited before it wrote the artifact.</span>
                    <p>
                      <code>{{ failure.harness }}</code> answered “{{ failure.message }}” after
                      {{ failure.seconds }}s. The row is unchanged and nothing was written to the shelf.
                    </p>
                  </div>
                </div>
                <div class="td-ask">
                  <button class="btn btn-sm btn-primary" type="button" @click="planDetail">Retry</button>
                  <span class="sp"></span>
                  <span class="opt">{{ detailOwner }} still writes it</span>
                </div>
              </template>

              <template v-else>
                <div class="td-ask">
                  <button class="btn btn-sm" type="button" :disabled="!canPlan" @click="planDetail">
                    {{ planBrief ? 'Plan again' : 'Plan the artifact' }}
                  </button>
                  <span class="sp"></span>
                  <span class="opt">{{ goalOf ? 'reads the goal and the row' : 'reads the row' }}</span>
                </div>
                <p class="hint">
                  {{
                    overBrief
                      ? 'A brief is 1200 characters at most.'
                      : !planHarness
                        ? `${detailOwner} has no harness to write with — give the row an entity, or set one on the goal.`
                        : planBrief
                          ? 'Plan again spends one turn and keeps this artifact on the shelf; edit the artifact itself below to change a word without a turn.'
                          : 'One turn turns this brief into an HTML page on the artifact shelf. The row keeps the link, never the document.'
                  }}
                </p>
              </template>
            </template>
          </div>
        </section>

        <!-- ⑤ the artifact — what the turn made from the brief: one file on the
             shelf, drawn as the file it is. A preview here would be a second reader
             with its own scroll, its own page and its own blur; the card is the
             door, and the reader behind it is where a document is read and edited. -->
        <section v-if="planBrief || writing" class="td-detail td-artifactblock">
          <div class="td-detail-h">
            <span class="t">Artifact</span>
            <span class="tag" :data-tone="writing ? 'run' : failure ? 'bad' : detail ? 'ok' : undefined">{{ stateWord }}</span>
            <span class="sp"></span>
            <span v-if="detail" class="by">{{ detail.by || 'the planner' }} · {{ detail.harness || 'a harness' }}</span>
          </div>
          <div class="td-detail-b">
            <button
              v-if="planBrief && !writing"
              class="td-doc"
              type="button"
              :title="`Open ${artifactName} in the artifact reader`"
              @click="openPlan"
            >
              <span class="ico" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                  <path d="M3 2h6l4 4v8H3z" /><path d="M9 2v4h4M5.5 8.5h5M5.5 11h3.5" />
                </svg>
              </span>
              <span class="nm"><b>{{ artifactName }}</b><span>artifact · html</span></span>
              <span class="sp"></span>
              <span class="open">Open</span>
            </button>
            <p v-else class="td-ro">The turn is writing the page — it lands on the shelf, then here.</p>
          </div>
        </section>
      </div>

      <div class="mo-foot">
        <span class="td-why">{{ footerWhy }}</span>
        <button class="btn" type="button" @click="emit('close')">{{ readonly ? 'Close' : 'Cancel' }}</button>
        <button
          v-if="!readonly"
          class="btn btn-primary"
          type="button"
          :disabled="!canSave"
          @click="save"
        >Save task</button>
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
