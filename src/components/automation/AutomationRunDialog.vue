<script setup>
/**
 * One run, opened from the log — drawn with the **thread's** timeline, because it is
 * the same question ("where did the time go?") about the same kind of process.
 *
 * Same frame (`.td`), same Gantt (`ExecutionTimeline`), same outline-and-pane body,
 * same foot, so a run you started from an automation reads exactly like a turn you
 * started in a conversation. What differs is only what a run has: one prompt, one
 * exit, a journal with no tool calls — every `stdout` chunk is a *response*, every
 * `stderr` chunk an *error*, and the silence between them is a *thinking* step, which
 * is precisely the bar that explains a three-minute run.
 *
 * The shelf section is a derivation from the run's own `artifact://` references and
 * origin stamp first, with the clock window only as fallback (`src/lib/runlog.js`).
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import ArtifactIcon from '@/components/ArtifactIcon.vue'
import ExecutionTimeline from '@/components/ExecutionTimeline.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { clockOf, duration, stampOf } from '@/lib/schedule'
import { artifactsInRun, exitWord } from '@/lib/runlog'
import { artifacts, loadArtifacts } from '@/stores/artifacts'
import { readRun } from '@/stores/runs'

const props = defineProps({
  runId: { type: String, required: true },
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
})
const emit = defineEmits(['close', 'open-artifact'])

const run = ref(null)
const loading = ref(true)
const failure = ref('')
const selectedSeq = ref(-1)

useDialogDismiss({ active: () => true, close: () => emit('close') })

const wrote = computed(() => artifactsInRun(run.value, artifacts.items))

/** The journal as the timeline's steps: the wait, the output, the errors. */
const steps = computed(() => {
  const detail = run.value
  if (!detail) return []
  const list = []
  if (detail.startedAt) {
    list.push({
      seq: 0,
      at: detail.startedAt,
      type: 'thinking',
      content: `Prompt sent to ${detail.harness || 'the harness'}${
        detail.dir ? ` in ${detail.dir}` : ''
      }. Nothing was printed until the first line below — that gap is this bar.`,
    })
  }
  for (const event of detail.events || []) {
    if (event.kind !== 'stdout' && event.kind !== 'stderr') continue
    list.push({
      seq: list.length + 1,
      at: event.at,
      type: event.kind === 'stderr' ? 'error' : 'text',
      content: event.text || '(an empty chunk)',
    })
  }
  return list
})

const execution = computed(() => ({
  startedAt: run.value?.startedAt || '',
  endedAt: run.value?.endedAt || '',
  ms: run.value?.ms ?? null,
  harness: run.value?.harness || '',
  model: props.automation?.model || '',
  exitCode: run.value?.exitCode ?? null,
  status: run.value?.status || '',
}))

const tone = computed(() => {
  if (!run.value) return 'sleep'
  if (run.value.status === 'running') return 'live'
  return run.value.status === 'ok' ? 'ok' : 'fail'
})

const stepIndex = computed(() => steps.value.findIndex((step) => step.seq === selectedSeq.value))
const selectedStep = computed(() => steps.value[stepIndex.value] || null)

const at = (value) => {
  const ms = Date.parse(value || '')
  const start = Date.parse(run.value?.startedAt || '')
  if (!Number.isFinite(ms) || !Number.isFinite(start)) return '—'
  const seconds = Math.max(0, Math.round((ms - start) / 1000))
  return `+${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const kindLabel = (step) =>
  step.type === 'thinking' ? 'Thinking' : step.type === 'error' ? 'Error' : 'Response'

const summaryOf = (step) => String(step?.content || '').replace(/\s+/g, ' ').trim().slice(0, 120)

const stepDuration = (step) => {
  const index = steps.value.indexOf(step)
  if (index < 0) return ''
  const next = steps.value[index + 1]
  const end = Date.parse(next?.at || run.value?.endedAt || '')
  const start = Date.parse(step.at || '')
  if (!Number.isFinite(end) || !Number.isFinite(start) || end <= start) return ''
  return duration(end - start)
}

function stepBy(delta) {
  const next = steps.value[stepIndex.value + delta]
  if (next) selectedSeq.value = next.seq
}

const openArtifact = (item) => {
  emit('open-artifact', item)
  emit('close')
}

/* ↑ ↓ walk the steps, as the hint in the head promises — one listener while open. */
function onKey(event) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const target = event.target
  /* the head's controls and the pane's own buttons keep their arrows */
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return
  event.preventDefault()
  stepBy(event.key === 'ArrowDown' ? 1 : -1)
}

onMounted(async () => {
  window.addEventListener('keydown', onKey)
  try {
    if (!artifacts.loaded || artifacts.workspace !== props.workspace) {
      await loadArtifacts(props.workspace).catch(() => {})
    }
    run.value = await readRun(props.runId, props.workspace)
    selectedSeq.value = steps.value.at(-1)?.seq ?? -1
  } catch (problem) {
    failure.value = problem?.message || 'That run could not be read.'
  } finally {
    loading.value = false
  }
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <div class="scrim scrim-dialog" data-open="1" @click="emit('close')" />
    <div
      class="modal modal-timeline td run-td"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-t"
    >
      <header class="td-head">
        <div class="td-top">
          <AutomationIcon :icon="automation?.icon || ''" lg />
          <div class="td-id">
            <h2 id="run-t">
              Run
              <span class="td-sub">
                {{ run?.entity || automation?.entity || 'workspace' }} · {{ run?.harness || 'harness' }} ·
                {{ run?.startedAt ? stampOf(run.startedAt) : 'reading…' }}
              </span>
            </h2>
          </div>
          <span class="td-hint"><kbd>↑</kbd><kbd>↓</kbd> steps <span aria-hidden="true">·</span> <kbd>esc</kbd> close</span>
          <button class="x mo-x" type="button" aria-label="Close the run" @click="emit('close')">
            <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </button>
        </div>
      </header>

      <div v-if="failure" class="td-empty">
        <div class="empty-note">
          <b>Could not read that run</b>
          <span>{{ failure }}</span>
        </div>
      </div>
      <div v-else-if="loading" class="td-empty">
        <div class="empty-note"><b>Reading the log…</b><span>{{ runId }}.jsonl</span></div>
      </div>

      <template v-else-if="run">
        <section class="td-sum">
          <div class="td-q">
            <p>{{ run.prompt || 'No prompt was recorded for this run.' }}</p>
            <dl>
              <div>
                <dt>Status</dt>
                <dd><span class="state" :data-s="tone"><i aria-hidden="true"></i>{{ exitWord(run) }}</span></dd>
              </div>
              <div><dt>When</dt><dd>{{ run.startedAt ? stampOf(run.startedAt) : '—' }}</dd></div>
              <div><dt>Took</dt><dd>{{ run.ms === null ? '—' : duration(run.ms) }}</dd></div>
              <div><dt>Exit</dt><dd class="mono">{{ run.exitCode === null ? '—' : run.exitCode }}</dd></div>
              <!-- Who stopped it, when it was not the run's own idea: `quit`,
                   `reload`, `shutdown` and `stop` are this app's, `signal` is a
                   kill from outside it. Absent on a run that ended by itself. -->
              <div v-if="run.canceled && run.stoppedBy"><dt>Stopped by</dt><dd class="mono">{{ run.stoppedBy }}</dd></div>
              <div><dt>Model</dt><dd class="mono">{{ automation?.model || 'the entity’s own' }}</dd></div>
            </dl>
            <div class="td-runmeta">
              <span>Directory</span>
              <code>{{ run.dir || 'the entity’s own directory' }}</code>
            </div>
            <div class="td-runmeta">
              <span>Log</span>
              <code>runs/{{ runId }}.jsonl</code>
            </div>
          </div>
          <ExecutionTimeline :steps="steps" :execution="execution" :selected-seq="selectedSeq" @select="selectedSeq = $event" />
        </section>

        <div class="td-body">
          <nav class="td-outline" aria-label="Steps">
            <div class="td-grp">Steps <span>{{ steps.length }}</span></div>
            <button
              v-for="step in steps"
              :key="step.seq"
              class="td-orow"
              type="button"
              :aria-current="selectedSeq === step.seq ? 'true' : 'false'"
              :data-error="step.type === 'error' ? '1' : '0'"
              @click="selectedSeq = step.seq"
            >
              <span class="td-off">{{ at(step.at) }}</span>
              <span class="td-ot">
                <span class="td-kind">{{ kindLabel(step) }}</span>
                <span class="td-osm">{{ summaryOf(step) }}</span>
              </span>
              <span class="td-od">{{ stepDuration(step) }}</span>
            </button>
            <p v-if="!steps.length" class="td-empty-note">The harness did not print anything.</p>
          </nav>

          <div class="td-pane">
            <template v-if="selectedStep">
              <div class="td-phead">
                <span class="td-kind">{{ kindLabel(selectedStep) }}</span>
                <span class="td-off">{{ at(selectedStep.at) }}</span>
                <span v-if="stepDuration(selectedStep)" class="td-od">{{ stepDuration(selectedStep) }}</span>
                <span class="td-pos">{{ stepIndex + 1 }} / {{ steps.length }}</span>
              </div>
              <div class="td-pbody">
                <pre v-if="selectedStep.type === 'error'" class="td-error">{{ selectedStep.content }}</pre>
                <pre v-else class="td-text" :data-kind="selectedStep.type">{{ selectedStep.content }}</pre>
              </div>
              <div class="td-nav">
                <button type="button" :disabled="stepIndex <= 0" @click="stepBy(-1)">← Previous step</button>
                <button type="button" :disabled="stepIndex >= steps.length - 1" @click="stepBy(1)">Next step →</button>
                <span class="td-posn">{{ stepIndex + 1 }} / {{ steps.length }}</span>
              </div>
            </template>
          </div>
        </div>

        <section class="run-shelf" aria-label="What the run wrote">
          <header>
            <h3>On the shelf <span>{{ wrote.length }}</span></h3>
            <p>A page whose <b>modifiedAt</b> falls inside this run's window — the log records the process, not the files.</p>
          </header>
          <ul v-if="wrote.length" class="run-wrote">
            <li v-for="item in wrote" :key="item.id">
              <button class="run-file" type="button" @click="openArtifact(item)">
                <ArtifactIcon :kind="item.kind" :ext="item.ext" />
                <span class="run-file-name">{{ item.name }}</span>
                <span class="run-file-meta">{{ clockOf(item.modifiedAt) }} · {{ item.kind }}</span>
              </button>
            </li>
          </ul>
          <p v-else class="td-empty-note">
            Nothing on this workspace changed while the run was open. A run writes a page only if its prompt
            says where — this one did not, or the turn failed before it wrote.
          </p>
        </section>

        <footer class="td-foot">
          <p>{{ run.entity }} · {{ run.harness }} · the log is append-only</p>
          <div class="td-foot-actions">
            <button class="td-done" type="button" @click="emit('close')">Done</button>
          </div>
        </footer>
      </template>
    </div>
  </Teleport>
</template>
