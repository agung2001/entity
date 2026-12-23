<script setup>
/**
 * One run, opened from the log — drawn with the **thread's** timeline, because it is
 * the same question ("where did the time go?") about the same kind of process.
 *
 * Same frame (`.td`), same Gantt (`ExecutionTimeline`), same outline-and-pane body,
 * same foot, so a run you started from an automation reads exactly like a turn you
 * started in a conversation. New journals carry the parser's own steps (thinking,
 * tool calls with input/output, text, errors, usage); older plain-text journals
 * fall back to one wait + the output chunks rather than pretending they had tools.
 *
 * The shelf section is a derivation from the run's own `artifact://` references and
 * origin stamp first, with the clock window only as fallback (`src/lib/runlog.js`).
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import ArtifactIcon from '@/components/ArtifactIcon.vue'
import ExecutionTimeline from '@/components/ExecutionTimeline.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { copyText } from '@/lib/clipboard'
import { formatTokens, formatUsd } from '@/lib/chart-math'
import { clockOf, duration, stampOf } from '@/lib/schedule'
import { artifactsInRun, exitWord } from '@/lib/runlog'
import { artifacts, loadArtifacts } from '@/stores/artifacts'
import { toast } from '@/stores/hub'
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
let pollTimer = null

useDialogDismiss({ active: () => true, close: () => emit('close') })

const wrote = computed(() => artifactsInRun(run.value, artifacts.items))

const missingRefs = computed(() => {
  const refs = Array.isArray(run.value?.artifactRefs) ? run.value.artifactRefs : []
  if (!refs.length) return []
  const items = artifacts.items || []
  const names = new Map()
  for (const item of items) {
    const name = String(item?.name || '')
    if (name) names.set(name, (names.get(name) || 0) + 1)
  }
  return refs.filter((ref) => !items.some((item) => item.id === ref || (item.name === ref && names.get(item.name) === 1)))
})

/** The journal as the timeline's steps: parser steps first, legacy output second. */
const steps = computed(() => {
  const detail = run.value
  if (!detail) return []
  const real = Array.isArray(detail.steps)
    ? detail.steps
        .filter((step) => step && Number.isFinite(Number(step.seq)))
        .map((step) => ({ ...step, seq: Number(step.seq) }))
        .sort((a, b) => a.seq - b.seq)
    : []
  if (real.length) return real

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
  if (!list.length && detail.stdout) {
    list.push({
      seq: 1,
      at: detail.endedAt || detail.startedAt || '',
      type: 'text',
      content: detail.stdout,
    })
  }
  return list
})

const execution = computed(() => ({
  startedAt: run.value?.startedAt || '',
  endedAt: run.value?.endedAt || '',
  ms: run.value?.ms ?? null,
  harness: run.value?.harness || '',
  model: run.value?.model || props.automation?.model || '',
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

const offset = (value) => {
  const ms = Date.parse(value || '')
  const start = Date.parse(run.value?.startedAt || '')
  if (!Number.isFinite(ms) || !Number.isFinite(start)) return ''
  const seconds = Math.max(0, Math.floor((ms - start) / 1000))
  return `+${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function formatMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`
}

function stepDuration(step) {
  if (!step) return ''
  let ms = step.durationMs
  if (!Number.isFinite(ms) && step.at && step.endedAt) {
    const start = Date.parse(step.at)
    const end = Date.parse(step.endedAt)
    if (Number.isFinite(start) && Number.isFinite(end)) ms = end - start
  }
  if (!Number.isFinite(ms)) {
    const index = steps.value.indexOf(step)
    const next = steps.value[index + 1]
    const end = Date.parse(next?.at || run.value?.endedAt || '')
    const start = Date.parse(step.at || '')
    if (Number.isFinite(end) && Number.isFinite(start) && end > start) ms = end - start
  }
  return Number.isFinite(ms) ? formatMs(ms) : ''
}

function kindLabel(step) {
  if (step.type === 'thinking') return 'Thinking'
  if (step.type === 'text') return 'Response'
  if (step.type === 'tool_use') return step.tool || 'Tool'
  if (step.type === 'tool_result') return step.tool || 'Tool result'
  if (step.type === 'compaction') return 'Context summarized'
  return 'Error'
}

function toolSummary(step) {
  const input = step.input
  if (!input || typeof input !== 'object') return ''
  if (typeof input.command === 'string') return input.command
  if (typeof input.cmd === 'string') return input.cmd
  if (Array.isArray(input.changes)) return `${input.changes.length} file${input.changes.length === 1 ? '' : 's'} changed`
  if (typeof input.file_path === 'string') return input.file_path
  if (typeof input.path === 'string') return input.path
  if (typeof input.query === 'string') return input.query
  try {
    const text = JSON.stringify(input)
    return text.length > 180 ? `${text.slice(0, 177)}…` : text
  } catch {
    return ''
  }
}

function stepSummary(step) {
  if (step.type === 'thinking' || step.type === 'text') {
    return String(step.content || '').replace(/\s+/g, ' ').slice(0, 120)
  }
  if (step.type === 'tool_use' || step.type === 'tool_result') {
    return toolSummary(step) || String(step.output || '').replace(/\s+/g, ' ').slice(0, 120) || 'tool call'
  }
  return String(step.content || step.output || 'error').replace(/\s+/g, ' ').slice(0, 120)
}

function prettyInput(step) {
  if (!step.input) return ''
  try {
    return JSON.stringify(step.input, null, 2)
  } catch {
    return String(step.input)
  }
}

const usageText = computed(() => {
  const usage = run.value?.usage
  if (!usage || typeof usage !== 'object') return ''
  const input = usage.input ?? usage.input_tokens ?? usage.prompt_tokens
  const output = usage.output ?? usage.output_tokens ?? usage.completion_tokens
  const total = usage.total ?? usage.total_tokens ?? usage.totalTokens
  const parts = []
  if (Number.isFinite(input)) parts.push(`${formatTokens(input)} in`)
  if (Number.isFinite(output)) parts.push(`${formatTokens(output)} out`)
  if (!parts.length && Number.isFinite(total)) parts.push(`${formatTokens(total)} total`)
  return parts.join(' · ')
})

const costText = computed(() => {
  const cost = run.value?.costUsd ?? run.value?.usage?.cost?.total
  return Number.isFinite(cost) && cost > 0 ? formatUsd(cost) : ''
})

const provenance = computed(() => {
  const detail = run.value
  if (!detail) return ''
  if (detail.caughtUpFrom) {
    return `Scheduled ${clockOf(detail.occurrence || detail.caughtUpFrom)} · caught up ${clockOf(detail.caughtUpFrom)}`
  }
  if (detail.trigger === 'schedule' && detail.occurrence) return `Scheduled ${clockOf(detail.occurrence)}`
  if (detail.trigger === 'manual') return 'Run now'
  return ''
})

function stepBy(delta) {
  const next = steps.value[stepIndex.value + delta]
  if (next) selectedSeq.value = next.seq
}

const openArtifact = (item) => {
  emit('open-artifact', item)
  emit('close')
}

async function copyTimeline() {
  if (!run.value) return
  const lines = [
    `Execution timeline · ${run.value.entity || 'workspace'}`,
    `Automation: ${props.automation?.name || run.value.automation || '—'}`,
    `Status: ${exitWord(run.value)}`,
    `When: ${run.value.startedAt ? stampOf(run.value.startedAt) : '—'}`,
    `Duration: ${run.value.ms === null ? '—' : duration(run.value.ms)}`,
    `Model: ${execution.value.model || 'harness default'}`,
    `Harness: ${run.value.harness || '—'}`,
    ...(provenance.value ? [`Trigger: ${provenance.value}`] : []),
    '',
    ...steps.value.map((step) => {
      const head = `[${offset(step.at) || '+00:00'}] ${kindLabel(step)}${stepDuration(step) ? ` (${stepDuration(step)})` : ''}`
      const body =
        step.type === 'tool_use' || step.type === 'tool_result'
          ? [toolSummary(step), prettyInput(step), step.output].filter(Boolean).join('\n')
          : step.content || step.output || ''
      return `${head}\n${body}`.trim()
    }),
  ]
  const copied = await copyText(lines.join('\n\n'))
  toast(copied ? 'Timeline copied' : 'The timeline could not be copied.')
}

/* ↑ ↓ walk the steps, as the hint in the head promises — one listener while open. */
function onKey(event) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const target = event.target
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return
  event.preventDefault()
  stepBy(event.key === 'ArrowDown' ? 1 : -1)
}

function keepSelection(selectLast = false) {
  if (selectLast || !steps.value.some((step) => step.seq === selectedSeq.value)) {
    selectedSeq.value = steps.value.at(-1)?.seq ?? -1
  }
}

function startPoll() {
  if (pollTimer) return
  pollTimer = setInterval(() => void refresh(true), 1500)
}

function stopPoll() {
  if (!pollTimer) return
  clearInterval(pollTimer)
  pollTimer = null
}

async function refresh(silent = false) {
  try {
    const next = await readRun(props.runId, props.workspace)
    const initial = !run.value
    run.value = next
    keepSelection(initial)
    if (next.status === 'running') startPoll()
    else stopPoll()
  } catch (problem) {
    if (!silent) failure.value = problem?.message || 'That run could not be read.'
    stopPoll()
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKey)
  try {
    if (!artifacts.loaded || artifacts.workspace !== props.workspace) {
      await loadArtifacts(props.workspace).catch(() => {})
    }
    await refresh(false)
  } finally {
    loading.value = false
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopPoll()
})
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
                <template v-if="run?.remote?.alias"> · {{ run.remote.alias }}</template>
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
              <div><dt>Model</dt><dd class="mono">{{ execution.model || 'the entity’s own' }}</dd></div>
              <div v-if="usageText"><dt>Tokens</dt><dd>{{ usageText }}</dd></div>
              <div v-if="costText"><dt>Cost</dt><dd>{{ costText }}</dd></div>
              <!-- Who stopped it, when it was not the run's own idea: `quit`,
                   `reload`, `shutdown` and `stop` are this app's, `signal` is a
                   kill from outside it. Absent on a run that ended by itself. -->
              <div v-if="run.canceled && run.stoppedBy"><dt>Stopped by</dt><dd class="mono">{{ run.stoppedBy }}</dd></div>
              <div v-if="provenance"><dt>Trigger</dt><dd>{{ provenance }}</dd></div>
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
              :data-error="step.type === 'error' || step.isError ? '1' : '0'"
              @click="selectedSeq = step.seq"
            >
              <span class="td-off">{{ offset(step.at) }}</span>
              <span class="td-ot">
                <span class="td-kind">{{ kindLabel(step) }}</span>
                <span class="td-osm">{{ stepSummary(step) }}</span>
              </span>
              <span class="td-od">{{ stepDuration(step) }}</span>
            </button>
            <p v-if="!steps.length" class="td-empty-note">The harness did not print anything.</p>
          </nav>

          <div class="td-pane">
            <template v-if="selectedStep">
              <div class="td-phead">
                <span class="td-kind">{{ kindLabel(selectedStep) }}</span>
                <span class="td-off">{{ offset(selectedStep.at) }}</span>
                <span v-if="stepDuration(selectedStep)" class="td-od">{{ stepDuration(selectedStep) }}</span>
                <span class="td-pos">{{ stepIndex + 1 }} / {{ steps.length }}</span>
              </div>
              <div class="td-pbody">
                <template v-if="selectedStep.type === 'thinking' || selectedStep.type === 'text'">
                  <pre class="td-text" :data-kind="selectedStep.type">{{ selectedStep.content }}</pre>
                </template>
                <template v-else-if="selectedStep.type === 'tool_use' || selectedStep.type === 'tool_result'">
                  <div v-if="toolSummary(selectedStep)" class="td-command">
                    <span>Command / arguments</span>
                    <code>{{ toolSummary(selectedStep) }}</code>
                  </div>
                  <details v-if="selectedStep.input" class="td-detail" open>
                    <summary>Input</summary>
                    <pre>{{ prettyInput(selectedStep) }}</pre>
                  </details>
                  <details v-if="selectedStep.output" class="td-detail" open>
                    <summary>{{ selectedStep.isError ? 'Error output' : 'Output' }}</summary>
                    <pre>{{ selectedStep.output }}</pre>
                  </details>
                  <p v-if="!selectedStep.input && !selectedStep.output" class="td-empty-note">
                    No input or output was recorded for this tool call.
                  </p>
                </template>
                <template v-else-if="selectedStep.type === 'compaction'">
                  <p class="td-empty-note">
                    {{ selectedStep.content || `Summarized its own transcript (${selectedStep.reason || 'threshold'}).` }}
                  </p>
                </template>
                <pre v-else class="td-error">{{ selectedStep.content || selectedStep.output || 'The harness reported an error.' }}</pre>
              </div>
              <div class="td-nav">
                <button type="button" :disabled="stepIndex <= 0" @click="stepBy(-1)">← Previous step</button>
                <button type="button" :disabled="stepIndex >= steps.length - 1" @click="stepBy(1)">Next step →</button>
                <span class="td-posn">{{ stepIndex + 1 }} / {{ steps.length }}</span>
              </div>
            </template>
            <div v-else class="empty-note">
              <b>No steps were recorded for this run.</b>
              <span>The harness did not emit a stream and left no output.</span>
            </div>
          </div>
        </div>

        <section class="run-shelf" aria-label="What the run wrote">
          <header>
            <h3>On the shelf <span>{{ wrote.length }}</span></h3>
            <p>Files this run referenced with <b>artifact://</b> or stamped to it — not inferred from a clock.</p>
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
          <p v-else-if="missingRefs.length" class="td-empty-note">
            This run referenced <b>{{ missingRefs.join(', ') }}</b>, but no matching file is on the shelf.
          </p>
          <p v-else class="td-empty-note">
            This run did not reference a file. A page is written only when the prompt asks for one and the turn succeeds.
          </p>
        </section>

        <footer class="td-foot">
          <p>{{ run.entity }} · {{ run.harness }} · the log is append-only</p>
          <div class="td-foot-actions">
            <button type="button" @click="copyTimeline">Copy timeline</button>
            <button class="td-done" type="button" @click="emit('close')">Done</button>
          </div>
        </footer>
      </template>
    </div>
  </Teleport>
</template>
