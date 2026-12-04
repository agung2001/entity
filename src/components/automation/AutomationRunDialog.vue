<script setup>
/**
 * One run, opened from the log (§F5's Runs panel).
 *
 * The page's Runs table answers *when* and *how long*; this answers *what happened*
 * — the same `runs/<runId>.jsonl` the history summarises, replayed from its first
 * line: the state it started with (entity, harness, directory, the exact prompt), a
 * stamped timeline of the output, the exit, and the pages it left on the shelf.
 *
 * The shelf section is a derivation, not a claim by the log: a harness writes files
 * wherever its prompt tells it, so "wrote" here means "an artifact on this workspace
 * changed while this run was open" (`src/lib/runlog.js` says so in the code and in
 * the panel's own sentence).
 */
import { computed, onMounted, ref } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { clockOf, duration, stampOf } from '@/lib/schedule'
import { artifactsInRun, exitWord } from '@/lib/runlog'
import { loadArtifacts, artifacts } from '@/stores/artifacts'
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

useDialogDismiss({ active: () => true, close: () => emit('close') })

const wrote = computed(() => artifactsInRun(run.value, artifacts.items))
const timeline = computed(() =>
  (run.value?.events || []).filter((event) => event.kind !== 'state' || event.text === ''),
)
const output = computed(() => String(run.value?.stdout || '').trim())
const errors = computed(() => String(run.value?.stderr || '').trim())

const tone = computed(() => {
  if (!run.value) return 'sleep'
  if (run.value.status === 'running') return 'live'
  return run.value.status === 'ok' ? 'ok' : 'fail'
})

onMounted(async () => {
  try {
    if (!artifacts.loaded || artifacts.workspace !== props.workspace) {
      await loadArtifacts(props.workspace).catch(() => {})
    }
    run.value = await readRun(props.runId, props.workspace)
  } catch (problem) {
    failure.value = problem?.message || 'That run could not be read.'
  } finally {
    loading.value = false
  }
})

const openArtifact = (item) => {
  emit('open-artifact', item)
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div class="scrim scrim-dialog" data-open="1" @click="emit('close')" />
    <div class="modal automation-dialog run-dialog" data-open="1" role="dialog" aria-modal="true" aria-labelledby="run-t">
      <header class="mo-head">
        <h2 id="run-t">Run · {{ run?.startedAt ? stampOf(run.startedAt) : 'reading…' }}</h2>
        <p v-if="run">
          <span class="state" :data-s="tone"><i aria-hidden="true"></i>{{ exitWord(run) }}</span>
          <span class="run-h-meta">{{ run.entity }}</span>
          <span class="run-h-meta">{{ run.harness }}</span>
          <span class="run-h-meta">{{ run.ms === null ? '—' : duration(run.ms) }}</span>
        </p>
        <button class="mo-x" type="button" aria-label="Close" @click="emit('close')">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <div v-if="failure" class="errbar" role="status">
          <div>
            <b>Could not read that run</b>
            <p>{{ failure }}</p>
          </div>
        </div>

        <p v-else-if="loading" class="run-loading">Reading the log…</p>

        <template v-else-if="run">
          <dl class="run-facts">
            <div><dt>Started</dt><dd>{{ run.startedAt ? stampOf(run.startedAt) : '—' }}</dd></div>
            <div><dt>Took</dt><dd>{{ run.ms === null ? '—' : duration(run.ms) }}</dd></div>
            <div><dt>Exit</dt><dd>{{ run.exitCode === null ? '—' : run.exitCode }}</dd></div>
            <div><dt>Where</dt><dd class="mono">{{ run.dir || 'the entity’s own directory' }}</dd></div>
          </dl>

          <section class="run-sec">
            <h3>What it was asked</h3>
            <pre class="run-prompt">{{ run.prompt || 'No prompt in the log.' }}</pre>
          </section>

          <section class="run-sec">
            <h3>Timeline</h3>
            <ol class="run-tl">
              <li v-for="event in timeline" :key="event.seq" class="run-tl-row" :data-kind="event.kind">
                <span class="run-tl-at">{{ event.at ? clockOf(event.at) : '—' }}</span>
                <span class="run-tl-kind">{{ event.kind }}</span>
                <span class="run-tl-tx">
                  <template v-if="event.kind === 'exit'">
                    {{ event.data?.canceled ? 'stopped' : event.data?.code === 0 ? 'finished cleanly' : `exited ${event.data?.code}` }}
                    · {{ event.data?.ms === undefined ? '' : duration(event.data.ms) }}
                  </template>
                  <template v-else>{{ event.text || '—' }}</template>
                </span>
              </li>
            </ol>
          </section>

          <section v-if="output" class="run-sec">
            <h3>Output</h3>
            <pre class="run-out">{{ output }}</pre>
          </section>

          <section v-if="errors" class="run-sec">
            <h3>Errors</h3>
            <pre class="run-out run-out-err">{{ errors }}</pre>
          </section>

          <section class="run-sec">
            <h3>On the shelf</h3>
            <p v-if="!wrote.length" class="run-none">
              Nothing on this workspace changed while the run was open. A run only writes a page if its prompt
              tells it where — this one did not, or the turn failed before it wrote.
            </p>
            <ul v-else class="run-wrote">
              <li v-for="item in wrote" :key="item.id">
                <button class="run-file" type="button" @click="openArtifact(item)">
                  <span class="run-file-name">{{ item.name }}</span>
                  <span class="run-file-meta">{{ clockOf(item.modifiedAt) }} · {{ item.kind }}</span>
                </button>
              </li>
            </ul>
            <p class="run-hint">
              Derived from the shelf's own clock: a page whose <b>modifiedAt</b> falls inside the run's window.
              The run log records the process, not the files.
            </p>
          </section>
        </template>
      </div>

      <footer class="mo-foot">
        <span class="why">Esc closes · the log stays in runs/{{ runId }}.jsonl</span>
        <button class="btn" type="button" @click="emit('close')">Close</button>
      </footer>
    </div>
  </Teleport>
</template>
