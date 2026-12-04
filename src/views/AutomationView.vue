<script setup>
/**
 * One automation's page (§2.8): the prompt above the log, because the prompt *is*
 * the design.
 *
 * Two columns — what it does and what it did. The prompt is printed in full, in
 * mono and read-only here: it is the turn's first message, and every run row below
 * it is a line `<ws>/runs/<runId>.jsonl` already holds. Nothing on this page is
 * invented; the next firings are derived from the trigger, the runs come from the
 * runs store, the deliveries from the record.
 *
 * `Pause` is not a disable (§F5a): the trigger, the saved next firing and the whole
 * history survive it, and `Resume` restores the cadence instead of recomputing one
 * from the click. Archiving keeps the record and the row's place, and turns the bar's
 * primary verb into `Restore`.
 *
 * ponytail: `Edit` and `Duplicate` from the drawing are **not here**. Editing a
 * stored trigger is its own dialog (the create form is one branch of a two-branch
 * component), and a header with two buttons that do nothing is a header that lies
 * about what exists. Their addresses are the row menu and this head when the write
 * path behind them lands.
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DeliveryLog from '@/components/automation/DeliveryLog.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import AutomationToast from '@/components/automation/AutomationToast.vue'
import PixelBackdrop from '@/components/PixelBackdrop.vue'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import WebhookSection from '@/components/automation/WebhookSection.vue'
import EntityMark from '@/components/EntityMark.vue'
import { cancelRun, loadRuns, runs, startRun } from '@/stores/runs'
import { automationById, firingsOf, loadAutomations, setAutomationStatus, stampRun } from '@/stores/automations'
import { colorById, markFor } from '@/composables/entityMark'
import { loadFleet } from '@/stores/fleet'
import { hub, toast } from '@/stores/hub'
import { clockOf, duration, gap, monthDayOf, outputWord, previewSentence, stampOf } from '@/lib/schedule'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))
const id = computed(() => String(route.params.id || ''))
const record = computed(() => automationById(id.value))

const failure = ref('')
const starting = ref(false)
const toastFor = ref(null)
const stopping = ref(false)

const status = computed(() => (record.value?.blocked ? 'blocked' : record.value?.status || ''))
const statusWord = computed(
  () => ({ active: 'Active', paused: 'Paused', blocked: 'Blocked', archived: 'Archived' })[status.value] || '',
)
const readOnly = computed(() => record.value?.status === 'archived')
const webhook = computed(() => record.value?.trigger?.kind === 'webhook')
const firings = computed(() => (readOnly.value || record.value?.blocked ? [] : firingsOf(record.value, 3)))
const prompt = computed(() => String(record.value?.prompt || ''))
const chars = computed(() => new Intl.NumberFormat('en-GB').format(prompt.value.length))

/** This automation's own turns: same entity, same prompt. The log is the record. */
const history = computed(() => {
  const entity = record.value?.entity
  if (!entity) return []
  return runs.history
    .filter((run) => run.entity === entity && (!run.prompt || run.prompt === prompt.value))
    .slice(0, 8)
})

/* The hero wears the hue of the entity it runs as — the same colour its voxel mark
   is, so the two faces on this page agree. */
const heroColor = computed(() => {
  const entity = record.value?.entity
  if (!entity) return 'var(--accent)'
  const mark = markFor(workspace.value, entity, hub.agents.find((entry) => entry.name === entity)?.mark || null)
  return colorById(mark.color, mark.custom).hex
})
const scheduleSentence = computed(() => previewSentence(record.value?.trigger))
const scheduleNext = computed(() => firings.value[0] || '')
/** The one word on the schedule row. `Blocked` is not `Off`: the schedule is on
    and the machine it names is not answering, which is a different repair. */
const scheduleChip = computed(() =>
  record.value?.blocked
    ? { word: 'Blocked', status: 'blocked' }
    : readOnly.value || record.value?.status === 'paused'
      ? { word: 'Off', status: record.value?.status }
      : { word: 'On', status: 'active' },
)
const scheduleMeta = computed(() => {
  if (record.value?.blocked) return `${record.value.machine || 'a machine'} is not answering`
  if (scheduleNext.value) return `next ${stampOf(scheduleNext.value)}`
  return readOnly.value ? 'archived' : record.value?.status === 'paused' ? 'paused — the time is kept' : 'nothing scheduled'
})

async function setStatus(next) {
  failure.value = ''
  try {
    await setAutomationStatus(id.value, next, workspace.value)
  } catch (problem) {
    failure.value = problem?.message || 'That was not saved.'
  }
}

async function runNow() {
  if (!record.value || record.value.blocked || readOnly.value) return
  starting.value = true
  failure.value = ''
  try {
    const answer = await startRun({ name: record.value.entity, prompt: prompt.value })
    if (answer?.runId) {
      toastFor.value = answer.runId
      await stampRun(id.value, answer.runId, workspace.value)
    }
    loadRuns(workspace.value).catch(() => {})
  } catch (problem) {
    failure.value = problem?.message || 'The run could not start.'
  } finally {
    starting.value = false
  }
}

async function stop() {
  if (!toastFor.value) return
  stopping.value = true
  try {
    await cancelRun(toastFor.value)
    toast(`Stopped ${record.value?.name || 'the run'}`)
  } catch (problem) {
    toast(problem?.message || 'The run could not be stopped.')
  } finally {
    stopping.value = false
    toastFor.value = null
  }
}

onMounted(() => {
  loadFleet().catch(() => {})
  if (!runs.loaded || runs.workspace !== workspace.value) loadRuns(workspace.value).catch(() => {})
  if (!automationById(id.value)) loadAutomations(workspace.value)
})
</script>

<template>
  <div class="view detail-view automations-stage automations-page automation-view">
    <GoalBackdrop variant="sky" />
    <div class="entp-bar">
      <button
        class="back"
        type="button"
        aria-label="Back to automations"
        @click="router.push({ name: 'automations', params: { workspace } })"
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
          <path d="M9.8 3.6L5.4 8l4.4 4.4" />
        </svg>
      </button>
      <span class="ttl">{{ record?.name || 'Automation' }}</span>
      <span v-if="record" class="tag" :data-st="status">{{ statusWord }}</span>
      <div class="grow-r">
        <button
          v-if="!record?.blocked && !readOnly"
          class="btn btn-sm"
          type="button"
          @click="setStatus(record.status === 'paused' ? 'active' : 'paused')"
        >
          {{ record?.status === 'paused' ? 'Resume' : 'Pause' }}
        </button>
        <button
          v-if="record?.blocked"
          class="btn btn-sm btn-primary"
          type="button"
          @click="router.push({ name: 'machines', params: { workspace } })"
        >
          Bind a machine
        </button>
        <button
          v-else-if="readOnly"
          class="btn btn-sm btn-primary"
          type="button"
          @click="setStatus('active')"
        >
          Restore
        </button>
        <button
          v-else
          class="btn btn-sm btn-primary"
          type="button"
          :disabled="starting"
          :title="record?.blocked ? 'Bind a machine first — a blocked automation has nowhere to run.' : undefined"
          @click="runNow"
        >
          {{ starting ? 'Starting…' : 'Run now' }}
        </button>
      </div>
    </div>

    <div class="dwrap">
      <div v-if="!record" class="blank">
        <h3>That automation is not here</h3>
        <p>
          It may have been written in another workspace, or the file was edited outside the app.
          <router-link class="lnk" :to="{ name: 'automations', params: { workspace } }">Back to the list</router-link>
        </p>
      </div>

      <template v-else>
        <div v-if="failure" class="errbar" role="status">
          <div>
            <b>That was not saved</b>
            <p>{{ failure }}</p>
          </div>
        </div>

        <!-- The entity page's hero, in an automation's words: the face, the name, the
             promise and the facts on one band, with the pixel field sweeping behind
             it. Same component, same dark band, same `--hero` hue as the entity's own
             mark — so the page a row opens looks like the page its entity opens. -->
        <section class="entp-hero automation-hero" :style="{ '--hero': heroColor }">
          <PixelBackdrop variant="hero" :color="heroColor" :count="16" />
          <div class="entp-hero-inner">
            <header class="entp-idhead">
              <span class="automation-face" aria-hidden="true"><AutomationIcon :icon="record.icon" /></span>
              <div class="entp-title">
                <p class="eyebrow">Automation · {{ record.trigger?.kind === 'webhook' ? 'on a webhook' : 'on a clock' }}</p>
                <h1>{{ record.name }}</h1>
                <p class="entp-desc">{{ scheduleSentence }}</p>
                <div class="entp-chips">
                  <span class="state" :data-s="record.blocked ? 'fail' : record.status === 'active' ? 'ok' : 'sleep'">
                    <i aria-hidden="true"></i>{{ statusWord }}
                  </span>
                  <span class="entp-chip">{{ outputWord(record.output) }}</span>
                  <span class="entp-chip"><EntityMark mini :entity="record.entity" :workspace="workspace" />{{ record.entity }}</span>
                  <span class="entp-chip">run by {{ record.createdBy || 'a member' }}</span>
                  <span class="entp-chip">created {{ monthDayOf(record.createdAt) }}</span>
                </div>
              </div>
            </header>
          </div>
        </section>

        <div class="dgrid">
          <div class="dcol">
            <section class="panel">
              <div class="panel-h">
                <span class="t">Prompt</span>
                <span class="sm">{{ chars }} chars · sent verbatim</span>
              </div>
              <div class="panel-b">
                <pre class="prompt">{{ prompt }}</pre>
              </div>
            </section>

            <section class="panel">
              <div class="panel-h">
                <span class="t">Triggers</span>
                <span class="sm">1</span>
              </div>
              <div class="panel-b">
                <div v-if="!webhook" class="trgrow">
                  <span class="mk2" aria-hidden="true">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">
                      <circle cx="8" cy="8" r="5.6" />
                      <path d="M8 4.9V8l2.2 1.6" />
                    </svg>
                  </span>
                  <span class="b">
                    <b>{{ scheduleSentence }}</b>
                    <span>{{ record.trigger?.tz || 'this machine' }} · {{ scheduleMeta }}</span>
                  </span>
                  <span class="r">
                    <span class="tag" :data-st="scheduleChip.status">{{ scheduleChip.word }}</span>
                  </span>
                </div>

                <template v-else>
                  <div class="trgrow">
                    <span class="mk2" aria-hidden="true">
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">
                        <path d="M6.2 4.4L3 7.6l3.2 3.2M9.8 4.4L13 7.6l-3.2 3.2" />
                      </svg>
                    </span>
                    <span class="b">
                      <b>Webhook · {{ (record.trigger?.events || []).length }} events</b>
                      <span>{{ (record.trigger?.events || []).join(' · ') }}</span>
                    </span>
                  </div>
                  <!-- The URL block is a sibling, not a child of `.b`: `.trgrow .b span`
                       is a two-line cell rule, and a hint nested inside it inherits
                       `display: block` and the mono micro voice. -->
                  <WebhookSection
                    compact
                    :automation="record"
                    :events="record.trigger?.events || []"
                    :workspace="workspace"
                  />
                </template>
              </div>
            </section>

            <section class="panel">
              <div class="panel-h">
                <span class="t">Runs</span>
                <span class="sm">last {{ history.length }} · from the run log</span>
              </div>
              <div class="panel-b">
                <div class="runs">
                  <div class="run-h">
                    <span>Started</span><span>Result</span><span>Took</span>
                  </div>
                  <div v-if="!history.length" class="runs-empty">
                    Nothing has run yet. `Run now` starts one, and a schedule starts one when it fires.
                  </div>
                  <div
                    v-for="run in history"
                    :key="run.id"
                    class="run-r"
                    :aria-label="`${stampOf(run.startedAt)}: ${run.status}`"
                  >
                    <span>{{ run.startedAt ? stampOf(run.startedAt) : '—' }}</span>
                    <span class="why">
                      <span class="state" :data-s="run.status === 'ok' ? 'ok' : run.status === 'running' ? 'live' : 'fail'">
                        <i aria-hidden="true"></i>{{ run.status === 'canceled' ? 'stopped' : run.status }}
                      </span>
                      <template v-if="run.error"> · {{ run.error }}</template>
                    </span>
                    <span>{{ run.ms === null || run.ms === undefined ? '—' : duration(run.ms) }}</span>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div class="dcol">
            <section class="panel">
              <div class="panel-h"><span class="t">Properties</span></div>
              <div class="panel-b">
                <dl class="props">
                  <div class="prop"><dt>Status</dt><dd><span class="tag" :data-st="status">{{ statusWord }}</span></dd></div>
                  <div class="prop">
                    <dt>Entity</dt>
                    <dd>
                      <span class="c-agent">
                        <span class="ent">
                          <EntityMark animate :entity="record.entity" :workspace="workspace" />
                          <span class="ent-nm">{{ record.entity }}</span>
                        </span>
                      </span>
                    </dd>
                  </div>
                  <div class="prop"><dt>Machine</dt><dd class="mono">{{ record.machine || 'this machine' }}</dd></div>
                  <div class="prop"><dt>Output</dt><dd>{{ outputWord(record.output) }}</dd></div>
                  <div class="prop">
                    <dt>Last run</dt>
                    <dd class="mono">
                      {{ record.lastRun ? `${clockOf(record.lastRun.at)} · ${duration(record.lastRun.ms)}` : 'never ran' }}
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Created by</dt>
                    <dd>{{ record.createdBy || 'a member' }} <span class="mono">{{ monthDayOf(record.createdAt) }}</span></dd>
                  </div>
                </dl>
              </div>
            </section>

            <section v-if="webhook" class="panel">
              <div class="panel-h">
                <span class="t">Deliveries</span>
                <span class="sm">last 5 · kept 7 days</span>
              </div>
              <div class="panel-b">
                <DeliveryLog :deliveries="record.deliveries || []" />
              </div>
            </section>

            <section class="panel">
              <div class="panel-h">
                <span class="t">Next firings</span>
                <span class="sm">{{ webhook ? 'on an event' : 'computed' }}</span>
              </div>
              <div class="panel-b">
                <div v-if="webhook" class="trgrow">
                  <span class="b">
                    <b>No clock</b>
                    <span>a webhook starts it — {{ (record.trigger?.events || []).join(', ') || 'no event ticked' }}</span>
                  </span>
                </div>
                <div v-else-if="!firings.length" class="trgrow">
                  <span class="b">
                    <b>—</b>
                    <span>{{ readOnly ? 'archived' : record.blocked ? 'needs a machine' : 'paused' }}</span>
                  </span>
                </div>
                <div v-for="when in firings" :key="when" class="trgrow">
                  <span class="b">
                    <b>{{ stampOf(when) }}</b>
                    <span>{{ gap(new Date(), when) }}</span>
                  </span>
                </div>
              </div>
            </section>

            <section class="panel">
              <div class="panel-h"><span class="t">Danger</span></div>
              <div class="panel-b">
                <div class="danger-row">
                  <button
                    v-if="!readOnly"
                    class="btn btn-sm btn-danger"
                    type="button"
                    @click="setStatus('archived')"
                  >
                    Archive
                  </button>
                  <button v-else class="btn btn-sm" type="button" @click="setStatus('active')">Restore</button>
                </div>
                <p class="ctx-note">Archiving keeps the record, the row's place and every run. Nothing is deleted here.</p>
              </div>
            </section>
          </div>
        </div>
      </template>
    </div>

    <AutomationToast
      v-if="toastFor"
      :run-id="toastFor"
      :busy="stopping"
      @stop="stop"
      @close="toastFor = null"
    />
  </div>
</template>
