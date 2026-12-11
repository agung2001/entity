<script setup>
/**
 * The review loop panel (ENTITY-111) on a record whose Dispatch hands code to the
 * server's agents: one row per pull request the server opened for this
 * automation, its stage (the PR's `orca:*` label, read from GitHub), the round
 * toward the limit of three, and the one action that row allows.
 *
 * Entity acts only on `needs review`: it claims the PR, checks out the head, and
 * one run of the reviewer entity tests and reviews it; the verdict and the label
 * are posted by rule from the result that run writes. `changes requested` is the
 * server's to revise, and the loop stops at `merge-ready` or `needs human` — Entity
 * never merges.
 *
 * The page reads `automations.reviewLoop` once and passes it down, so the Runs
 * panel's Wrote cell and this panel cannot disagree about a round.
 *
 * **Open worktree** (ENTITY-112) opens the PR's review worktree — the same head,
 * with the copied `.env` and the setup already run — in VS Code, so a person can
 * test by hand exactly what the reviewer tested.
 */
import { computed, ref } from 'vue'
import { reviewStage } from '@/lib/dispatch'
import { reviewAct, reviewOpen, setReviewLoop } from '@/stores/automations'
import { toast } from '@/stores/hub'

const props = defineProps({
  automation: { type: Object, required: true },
  workspace: { type: String, default: '' },
  status: { type: Object, default: null },
  editable: { type: Boolean, default: true },
  loading: { type: Boolean, default: false },
})
const emit = defineEmits(['changed', 'open-run'])

const busy = ref('')
const orcaBlocked = computed(() => /^Orca is not running/.test(String(props.status?.blocked || '')))

const head = computed(() => {
  const s = props.status
  if (!s) return props.loading ? 'reading…' : ''
  const who = s.reviewer ? ` · reviewer ${s.reviewer}` : ''
  if (s.enabled && s.blocked) return /^Orca/.test(s.blocked) ? 'on · waiting for Orca' : `on · waiting — another loop is on`
  if (s.enabled) return `on · every minute · ${s.maxParallel} at a time${who}`
  return `off${who}`
})

async function toggle() {
  if (busy.value || !props.status) return
  busy.value = 'toggle'
  try {
    const next = await setReviewLoop(props.automation.id, { enabled: !props.status.enabled }, props.workspace)
    toast(next.enabled ? 'Review loop on — it takes needs-review pull requests every minute' : 'Review loop paused')
    emit('changed')
  } catch (problem) {
    toast(problem?.message || 'The review loop could not be switched.')
  } finally {
    busy.value = ''
  }
}

/** The one action a row offers, by its stage. */
function actionOf(row) {
  if (row.stage === 'needs-review') return { kind: 'review', label: 'Review now' }
  if (row.stage === 'reviewing' && row.running && row.runId) return { kind: 'open', label: 'Open run' }
  if (row.stage === 'reviewing') return { kind: 'unlock', label: 'Unlock' }
  if (row.stage === 'needs-human') return { kind: 'rereview', label: 'Re-review' }
  return { kind: 'link', label: 'Open PR' }
}

async function openWorktree(row) {
  if (busy.value) return
  busy.value = `wt-${row.number}`
  try {
    await reviewOpen(props.automation.id, { repo: row.repo, number: row.number, key: row.key }, props.workspace)
    toast(`Opened #${row.number}'s worktree in VS Code`)
  } catch (problem) {
    toast(problem?.message || 'The worktree could not be opened.')
  } finally {
    busy.value = ''
  }
}

async function act(row) {
  const action = actionOf(row)
  if (action.kind === 'open') {
    emit('open-run', row.runId)
    return
  }
  if (busy.value) return
  busy.value = `${row.number}`
  try {
    await reviewAct(props.automation.id, { repo: row.repo, number: row.number, action: action.kind }, props.workspace)
    toast(action.kind === 'unlock' ? `#${row.number} is back to needs review` : `Round started on #${row.number}`)
    emit('changed')
  } catch (problem) {
    toast(problem?.message || 'That did not start.')
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <section class="panel" data-review-loop="1">
    <div class="panel-h">
      <span class="t">Review loop</span>
      <span class="pact">
        <span class="sm">{{ head }}</span>
        <button
          v-if="editable && status"
          class="btn btn-sm"
          type="button"
          :disabled="Boolean(busy)"
          @click="toggle"
        >
          {{ status.enabled ? 'Pause' : 'Turn on' }}
        </button>
      </span>
    </div>
    <div class="panel-b">
      <div v-if="status?.enabled && status?.blocked && orcaBlocked" class="errbar" role="status" data-orca-down>
        <div>
          <b>Orca is not running</b>
          <p>Reviews run in Orca worktrees of your local repository, so the loop waits. Start the Orca app; this loop picks up on its next tick.</p>
        </div>
      </div>
      <div v-else-if="status?.enabled && status?.blocked" class="errbar" role="status">
        <div>
          <b>Another review loop answers on this machine</b>
          <p>{{ status.blocked }}. Two loops would claim the same pull request, so this one waits. Pause that loop there; this one starts on its next tick.</p>
        </div>
      </div>
      <div v-if="status?.error" class="errbar" role="status">
        <div>
          <b>GitHub could not be read</b>
          <p>{{ status.error }}</p>
        </div>
      </div>
      <div class="runs" data-review="1">
        <div class="run-h"><span>Pull request · last</span><span>Stage</span><span>Round</span><span></span></div>
        <div v-if="!status?.rows?.length" class="runs-empty">
          {{
            loading && !status
              ? 'Reading the pull requests…'
              : 'No pull request from this automation yet. The server opens them after a dispatch; Entity reviews each one marked needs review.'
          }}
        </div>
        <div v-for="row in status?.rows || []" :key="row.number" class="run-r">
          <span :title="row.title">
            #{{ row.number }} {{ row.key }}
            <em class="caught-up">{{ row.note || row.title }}</em>
          </span>
          <span class="why">
            <span class="why-txt">
              <span class="state" :data-s="reviewStage(row.stage).s"><i aria-hidden="true"></i>{{ reviewStage(row.stage).label }}</span>
            </span>
          </span>
          <span>{{ row.round ? `${row.round}/${row.maxRounds}` : '—' }}</span>
          <span class="run-wrote-cell">
            <button
              v-if="editable && row.worktree"
              class="btn btn-sm btn-ghost"
              type="button"
              :title="row.worktree"
              :disabled="busy === `wt-${row.number}`"
              data-open-worktree
              @click="openWorktree(row)"
            >
              Open worktree
            </button>
            <a
              v-if="actionOf(row).kind === 'link'"
              class="btn btn-sm btn-ghost"
              :href="row.url"
              target="_blank"
              rel="noopener noreferrer"
            >Open PR</a>
            <button
              v-else-if="editable || actionOf(row).kind === 'open'"
              class="btn btn-sm btn-ghost"
              type="button"
              :disabled="busy === `${row.number}`"
              @click="act(row)"
            >
              {{ actionOf(row).label }}
            </button>
          </span>
        </div>
      </div>
      <p class="ctx-note">
        While on, Entity takes each <b>needs review</b> pull request every minute: it claims it, checks out its head, and one run of
        {{ status?.reviewer || 'the reviewer' }} tests and reviews it. The verdict is posted by rule; the server revises what it asks for,
        and Entity never merges.
      </p>
    </div>
  </section>
</template>
