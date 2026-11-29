<script setup>
/**
 * One task's brief — a real artifact, linked from the row.
 *
 * Three readings, one dialog: **view** what is linked, **write** a new one (a
 * harness turn by the entity that owns the task), or **link** an artifact that
 * already exists (free — no turn). Writing is never a side effect of opening
 * this dialog; the primary is the click that spends the turn.
 *
 * The document is not a field on the task: the shelf owns the file, the task
 * keeps `{ id, format, at }`, and privacy follows the goal (a private goal's
 * brief is saved on the personal shelf, a workspace goal's is shared).
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import ArtifactHtmlPreview from '@/components/ArtifactHtmlPreview.vue'
import PickMenu from '@/components/PickMenu.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { call, onRunEvent } from '@/composables/localBridge'
import { loadProse, proseReady, renderProse } from '@/lib/prose'
import { plural } from '@/lib/transfer'
import { hub } from '@/stores/hub'
import { goals, linkTaskBrief, writeTaskBrief } from '@/stores/goals'

const props = defineProps({
  open: { type: Boolean, default: false },
  workspace: { type: String, default: '' },
  goal: { type: Object, default: null },
  task: { type: Object, default: null },
})
const emit = defineEmits(['close'])

const router = useRouter()

const mode = ref('write')
const format = ref('html')
const note = ref('')
const error = ref('')
const writing = ref(false)
const seconds = ref(0)
const step = ref('')
const reading = ref(false)
const artifact = ref(null)
const readError = ref('')
const linkId = ref('')
const linkOptions = ref([])
const linking = ref(false)
let clock = null
let stopEvents = null

const taskNumber = computed(() => (Number(props.task?.seq) > 0 ? `#${props.task.seq}` : 'this task'))
const agents = computed(() => hub.agents || [])
const author = computed(() => {
  const name = String(props.task?.entity || props.goal?.plannedBy || '')
  return agents.value.find((entry) => entry.name === name) || agents.value.find((entry) => entry.name === props.goal?.plannedBy) || null
})
const authorName = computed(() => String(author.value?.name || props.task?.entity || 'the planner'))
const harness = computed(() => String(author.value?.harness || ''))
const rendered = computed(() => {
  /* the engine arrives as a chunk; reading the flag here is what re-renders the
     document once it lands, instead of leaving escaped text on screen */
  void proseReady.value
  return renderProse(artifact.value?.text || '')
})

const isHtml = computed(() => {
  const format = String(artifact.value?.ext || '').toLowerCase()
  return artifact.value?.kind === 'html' || format === '.html' || artifact.value?.briefFormat === 'html'
})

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
    artifact.value = null
    readError.value = ''
    /* HTML is the brief now: a styled page beats a Markdown file nobody reads */
    format.value = String(props.task?.brief?.format || 'html')
    mode.value = props.task?.brief ? 'view' : 'write'
    if (props.task?.brief) read()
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

async function read() {
  const brief = props.task?.brief
  if (!brief) return
  reading.value = true
  readError.value = ''
  artifact.value = null
  try {
    loadProse().catch(() => {})
    const answer = await call('artifact.read', { workspace: props.workspace, id: brief.id })
    artifact.value = { ...answer, briefFormat: brief.format }
    mode.value = 'view'
  } catch (problem) {
    readError.value = problem?.message || 'The brief could not be read.'
  } finally {
    reading.value = false
  }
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
    const answer = await writeTaskBrief(
      props.goal.id,
      props.task.id,
      { format: format.value, note: note.value.trim(), harness: harness.value },
      props.workspace,
    )
    artifact.value = { ...answer.artifact, briefFormat: answer.artifact?.ext === '.html' ? 'html' : format.value }
    /* the page's task list comes from the store, which the call just replaced;
       read the document back so the dialog always shows what was stored */
    const fresh = goals.items.find((entry) => entry.id === props.goal.id)?.tasks?.find((entry) => entry.id === props.task.id)
    if (fresh?.brief) {
      const stored = await call('artifact.read', { workspace: props.workspace, id: fresh.brief.id })
      artifact.value = { ...stored, briefFormat: fresh.brief.format }
    }
    mode.value = 'view'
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
    const fresh = goals.items.find((entry) => entry.id === props.goal.id)?.tasks?.find((entry) => entry.id === props.task.id)
    if (fresh?.brief) {
      const stored = await call('artifact.read', { workspace: props.workspace, id: fresh.brief.id })
      artifact.value = { ...stored, briefFormat: fresh.brief.format }
      mode.value = 'view'
    }
  } catch (problem) {
    error.value = problem?.message || 'The artifact was not linked.'
  } finally {
    linking.value = false
  }
}

async function unlink() {
  if (!props.task || !props.goal) return
  error.value = ''
  try {
    await linkTaskBrief(props.goal.id, props.task.id, '', props.workspace)
    artifact.value = null
    mode.value = 'write'
    format.value = 'html'
  } catch (problem) {
    error.value = problem?.message || 'The brief was not unlinked.'
  }
}

function openInShelf() {
  const brief = artifact.value?.id || props.task?.brief?.id
  if (!brief) return
  emit('close')
  router.push({ name: 'artifact', params: { workspace: props.workspace, id: brief } })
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
        <p class="tasklede">
          The working document for “{{ task?.title || 'this task' }}” — {{ goal?.title || 'the goal' }}.
          It is an artifact, not a field: the shelf owns the file.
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

        <!-- view: the linked artifact, rendered -->
        <template v-if="mode === 'view'">
          <div v-if="reading" class="brief-wait" role="status">
            <span class="model-spin" aria-hidden="true"></span>
            Reading the brief…
          </div>
          <div v-else-if="readError" class="brief-empty">
            <b>That brief could not be read.</b>
            <p>{{ readError }}</p>
            <div class="row"><button class="btn" type="button" @click="unlink">Unlink it</button></div>
          </div>
          <template v-else-if="artifact">
            <div class="brief-file">
              <span class="bf-name">{{ artifact.name }}</span>
              <span class="bf-meta">{{ artifact.ext }} · {{ artifact.scope === 'shared' ? 'workspace shelf' : 'your shelf' }}</span>
            </div>
            <ArtifactHtmlPreview
              v-if="isHtml"
              :html="artifact.text"
              :id="artifact.id"
              :name="artifact.name"
              class="brief-preview"
            />
            <div v-else class="msg-md brief-prose" v-html="rendered"></div>
          </template>
        </template>

        <!-- write: the format is a choice, the turn is the click -->
        <template v-else-if="mode === 'write'">
          <div v-if="writing" class="brief-wait" role="status">
            <span class="model-spin" aria-hidden="true"></span>
            <b>{{ authorName }} is writing… {{ seconds }}s</b>
            <span v-if="step" class="d">{{ step }}</span>
          </div>
          <template v-else>
            <section class="brief-fld">
              <div class="brief-fld-head">
                <b>Format</b>
                <span>HTML by default: a brief that reads like a page, not a file.</span>
              </div>
              <div class="brief-formats">
                <button type="button" class="brief-format" :aria-pressed="format === 'html' ? 'true' : 'false'" @click="format = 'html'">
                  <b>HTML brief</b>
                  <span>A styled, self-contained document — the default</span>
                </button>
                <button type="button" class="brief-format" :aria-pressed="format === 'md' ? 'true' : 'false'" @click="format = 'md'">
                  <b>Markdown</b>
                  <span>Plain text, for a file you will edit elsewhere</span>
                </button>
              </div>
            </section>

            <section class="brief-fld">
              <div class="brief-fld-head">
                <b>Anything to say first?</b>
                <span>Optional. It goes into the brief as the person's note.</span>
              </div>
              <textarea v-model="note" class="brief-note" rows="3" placeholder="What this task must cover, or what to leave out…"></textarea>
            </section>

            <p v-if="!harness" class="brief-why">
              {{ authorName }} has no harness to write with. Pick an entity for the task, or link an artifact.
            </p>
            <p v-else class="brief-why">
              One turn with <b>{{ authorName }}</b>. Nothing is written to the plan; the brief lands on
              {{ goal?.privacy === 'workspace' ? 'the workspace shelf' : 'your shelf' }} and is linked to {{ taskNumber }}.
            </p>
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
        <template v-if="mode === 'view'">
          <button class="btn" type="button" @click="openInShelf">Open in the shelf</button>
          <span class="sp"></span>
          <button class="btn" type="button" @click="unlink">Unlink</button>
          <button class="btn btn-primary" type="button" @click="mode = 'write'; format = artifact?.briefFormat || 'md'">
            Write a new one
          </button>
        </template>
        <template v-else-if="mode === 'write'">
          <button class="btn" type="button" :disabled="writing" @click="openLink">Link an existing artifact</button>
          <span class="sp"></span>
          <button class="btn" type="button" :disabled="writing" @click="emit('close')">Cancel</button>
          <button class="btn btn-primary" type="button" :disabled="writing || !harness" @click="generate">
            {{ writing ? `Writing… ${seconds}s` : 'Write the brief' }}
          </button>
        </template>
        <template v-else>
          <span class="galfoot-why">{{ plural(linkOptions.length, 'artifact') }} on the shelf</span>
          <span class="sp"></span>
          <button class="btn" type="button" @click="mode = task?.brief ? 'view' : 'write'">Back</button>
        </template>
      </div>
    </div>
  </Teleport>
</template>
