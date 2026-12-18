<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { toast, hub } from '@/stores/hub'
import { automations, loadAutomations, stampRun } from '@/stores/automations'
import { loadRuns, runs, startRun } from '@/stores/runs'
import { duration, previewSentence } from '@/lib/schedule'
import { noteFor } from '@/lib/runlog'
import { shortDate } from '@/lib/projects'

/**
 * The project's Runs section: the scheduled automation(s) owned by the project,
 * the last firings with their outcome, duration and failure cause, and one
 * `Run now` that uses the existing runner. No second tasks surface exists.
 */
const props = defineProps({
  slug: { type: String, required: true },
  project: { type: Object, default: null },
})

const router = useRouter()
const busy = ref('')
const error = ref('')

onMounted(() => {
  if (!automations.loaded) loadAutomations().catch(() => {})
  if (!runs.loaded) loadRuns().catch(() => {})
})

const owned = computed(() =>
  (automations.items || []).filter((row) => row.project === props.slug && row.status !== 'archived'),
)
const runIds = computed(() => new Set(owned.value.map((row) => row.lastRun?.runId).filter(Boolean)))
const history = computed(() => {
  const ids = new Set(owned.value.map((row) => row.id))
  return (runs.history || [])
    .filter((run) => run.automation && ids.has(run.automation))
    .slice(0, 8)
})

function scheduleOf(record) {
  return previewSentence(record?.trigger || null).replace(/\.$/, '')
}

function durationText(run) {
  if (run.ms === null || run.ms === undefined) return ''
  return duration(run.ms)
}

function causeOf(run) {
  if (run.error) return String(run.error)
  if (run.exitCode && run.exitCode !== 0) return `exit ${run.exitCode}`
  return ''
}

function outcomeOf(run) {
  if (run.status === 'failed' || run.status === 'error' || (run.exitCode && run.exitCode !== 0)) return 'failed'
  if (run.status === 'ok' || run.exitCode === 0) return 'ok'
  if (run.status === 'canceled' || run.status === 'stopped') return 'stopped'
  return run.status || 'running'
}

async function runNow(record) {
  if (busy.value) return
  busy.value = record.id
  error.value = ''
  try {
    const answer = await startRun({
      name: record.entity,
      prompt: record.prompt,
      model: record.model || '',
      note: noteFor(record),
      automation: record.id,
      project: props.slug,
    })
    if (answer?.runId) {
      await stampRun(record.id, answer.runId, hub.workspace)
      await loadRuns().catch(() => {})
    }
    toast(`${record.name} started`)
  } catch (problem) {
    error.value = problem?.message || 'The run could not start.'
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <section id="runs" class="entp-sec proj-runs-sec">
    <div class="entp-sec-head">
      <h2>Runs</h2>
      <span class="n">{{ owned.length }} {{ owned.length === 1 ? 'run' : 'runs' }}</span>
    </div>

    <div v-if="!owned.length" class="entp-thr-empty">
      <b>No scheduled run yet.</b>
      <p>A run owned by this project reads the same brief, context and memory.</p>
      <button
        class="btn btn-sm"
        type="button"
        @click="router.push({ name: 'automations', params: { workspace: hub.workspace } })"
      >Open automations</button>
    </div>

    <div v-for="record in owned" :key="record.id" class="proj-run">
      <div class="proj-run-head">
        <div class="proj-run-id">
          <b>{{ record.name }}</b>
          <span>{{ record.entity }} · {{ scheduleOf(record) }} · {{ record.status }}</span>
        </div>
        <button
          class="btn btn-sm btn-primary"
          type="button"
          :disabled="!!busy || record.status !== 'active' || (project && project.status !== 'active')"
          :title="
            project?.status === 'paused'
              ? 'Resume the project before running it'
              : project?.status === 'archived'
                ? 'Restore the project before running it'
                : undefined
          "
          @click="runNow(record)"
        >{{ busy === record.id ? 'Starting…' : 'Run now' }}</button>
      </div>
      <div v-if="record.lastRun" class="proj-run-last">
        <span class="state" :data-s="record.lastRun.ok ? 'live' : 'fail'">
          <i></i>{{ record.lastRun.ok ? 'ok' : 'failed' }}
        </span>
        <span>{{ shortDate(record.lastRun.at) }} · {{ duration(record.lastRun.ms || 0) }}</span>
        <span v-if="!record.lastRun.ok && record.lastRun.exit" class="mono">exit {{ record.lastRun.exit }}</span>
      </div>
      <div v-if="history.length" class="proj-run-history">
        <div v-for="run in history" :key="run.id" class="proj-run-row">
          <span class="proj-run-date">{{ shortDate(run.startedAt || run.at) }}</span>
          <span class="state" :data-s="outcomeOf(run) === 'ok' ? 'live' : outcomeOf(run) === 'failed' ? 'fail' : 'idle'">
            <i></i>{{ outcomeOf(run) }}
          </span>
          <span>{{ durationText(run) }}</span>
          <span v-if="causeOf(run)" class="proj-run-cause">{{ causeOf(run) }}</span>
          <button
            class="mem-link"
            type="button"
            @click="router.push({ name: 'automation', params: { workspace: hub.workspace, id: record.id } })"
          >history</button>
        </div>
      </div>
    </div>

    <p v-if="error" class="confirm-error" role="alert">{{ error }}</p>
  </section>
</template>
