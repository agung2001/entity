<script setup>
/**
 * The automation page's always-on rail: Configure beside the prompt, and Ask on
 * the same surface.
 *
 * It is the connector page's own `#ask-rail` — the same `.ar-head` / `.ar-body` /
 * `.ar-foot` / `.ar-resize` anatomy and the same sheet under 1024 px — so the two
 * right-hand rails in the app are one surface, not two ideas of one.
 *
 * Configure edits the record field by field; every write goes through the same
 * `automations.update` the dialog uses. Ask proposes a patch to the prompt and
 * never saves it: Apply only sets the draft, so the prompt stays dirty until the
 * page's own Save.
 */
import { computed, reactive, ref, watch } from 'vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import WebhookSection from '@/components/automation/WebhookSection.vue'
import {
  CATCH_UP_WINDOWS,
  WEEKDAYS,
  WEBHOOK_EVENTS,
  monthDayOf,
  outputWord,
  previewSentence,
  scheduleTrigger,
  timeZoneName,
} from '@/lib/schedule'
import { promptDiff } from '@/lib/promptDiff'
import { entityChoices, rightsOf } from '@/stores/automations'
import { machineChoices } from '@/stores/fleet'

const props = defineProps({
  automation: { type: Object, required: true },
  workspace: { type: String, default: '' },
  locked: { type: Boolean, default: false },
  promptDraft: { type: String, default: '' },
  save: { type: Function, required: true },
  width: { type: Number, default: 372 },
})
const emit = defineEmits(['update:promptDraft', 'update:width'])

const tab = ref('configure')
const busy = ref(false)
const error = ref('')
const rail = ref(null)

const OUTPUTS = ['run_only', 'artifact', 'items', 'post', 'kpi']
const outputs = computed(() => {
  const list = [...OUTPUTS]
  if (props.automation?.output && !list.includes(props.automation.output)) list.push(props.automation.output)
  return list
})

const schedule = computed(() => props.automation?.trigger?.kind !== 'webhook')
const selectedDays = computed(() => {
  const days = props.automation?.trigger?.days
  if (days?.kind === 'weekly') return days.daysOfWeek || []
  if (days?.kind === 'every') return WEEKDAYS.map((day) => day.n)
  return []
})
const once = computed(() => props.automation?.trigger?.days?.kind === 'once')
const timeValue = computed(() => props.automation?.trigger?.time?.time || '07:00')
const events = computed(() => props.automation?.trigger?.events || [])
const catchUpOn = computed(() => props.automation?.catchUp !== false)
const catchUpWindow = computed(() => {
  const hours = Number(props.automation?.catchUpWindow)
  return CATCH_UP_WINDOWS.includes(hours) ? hours : 24
})
const entityValue = computed(() => props.automation?.entity || '')
const machineValue = computed(() => (props.automation?.machine ? props.automation.machine : 'local'))
const machines = computed(() => machineChoices.value.map((entry) => ({ id: entry.remote ? entry.id : 'local', label: entry.label })))
const shared = computed(() => props.automation?.scope === 'shared')
const can = computed(() => rightsOf(props.automation))

const createdLine = computed(() => {
  const who = props.automation?.createdBy || 'a member'
  const when = props.automation?.createdAt ? monthDayOf(props.automation.createdAt) : ''
  return when ? `${who} · ${when}` : who
})

async function apply(patch, message = 'Saved') {
  if (props.locked || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await props.save(patch, message)
  } catch (problem) {
    error.value = problem?.message || 'That was not saved.'
  } finally {
    busy.value = false
  }
}

function saveTrigger(next, message = 'Trigger saved') {
  return apply({ trigger: next }, message)
}

function setTime(event) {
  const value = String(event.target.value || '')
  if (!/^\d{2}:\d{2}$/.test(value)) return
  if (once.value) return saveTrigger({ ...props.automation.trigger, time: { kind: 'at', time: value } }, 'Time saved')
  return saveTrigger(scheduleTrigger({ time: value, days: selectedDays.value, once: false, date: '' }, props.automation.trigger?.tz || timeZoneName()), 'Time saved')
}

function toggleDay(day) {
  if (once.value) return
  const set = new Set(selectedDays.value)
  if (set.has(day)) set.delete(day)
  else set.add(day)
  const next = [...set]
  if (!next.length) return
  return saveTrigger(scheduleTrigger({ time: timeValue.value, days: next, once: false, date: '' }, props.automation.trigger?.tz || timeZoneName()), 'Days saved')
}

function setOnceDate(event) {
  const date = String(event.target.value || '')
  if (!date) return
  return saveTrigger(scheduleTrigger({ time: timeValue.value, days: [], once: true, date }, props.automation.trigger?.tz || timeZoneName()), 'Date saved')
}

function toggleEvent(eventName) {
  const set = new Set(events.value)
  if (set.has(eventName)) set.delete(eventName)
  else set.add(eventName)
  const next = [...set]
  if (!next.length) return
  return saveTrigger({ ...props.automation.trigger, kind: 'webhook', events: next }, 'Events saved')
}

const setCatchUp = (on) => apply({ catchUp: on }, 'Catch-up saved')
const setWindow = (event) => apply({ catchUpWindow: Number(event.target.value) }, 'Catch-up window saved')
const setOutput = (value) => apply({ output: value }, 'Output saved')
const setScope = (value) => apply({ scope: value }, 'Audience saved')
const setEntity = (event) => apply({ entity: String(event.target.value || '') }, 'Entity saved')
const setMachine = (event) => {
  const value = String(event.target.value || 'local')
  return apply({ machine: value === 'local' ? '' : value }, 'Machine saved')
}

/* ── Ask: patch answers, never a silent write ───────────────────────────── */
const question = ref('')
const answers = ref([])
let seq = 0

function rewriteFor(text, promptText) {
  const lines = String(text || '').split('\n')
  const first = lines.findIndex((line) => line.trim())
  if (first < 0) return promptText
  const trimmed = lines[first].replace(/\s+$/, '')
  lines[first] = `${trimmed} — ${promptText}`
  return lines.join('\n')
}

function ask() {
  const promptText = String(question.value || '').trim() || 'keep it concrete and check the result'
  const before = String(props.promptDraft || '')
  const after = rewriteFor(before, promptText)
  const diff = promptDiff(before, after)
  answers.value.unshift({
    id: (seq += 1),
    question: promptText,
    proposed: after,
    diff,
  })
  question.value = ''
}

function applyPatch(answer) {
  emit('update:promptDraft', answer.proposed)
}

/* ── the rail's one free edge ───────────────────────────────────────────── */
const MIN = 320
const MAX = 560
const resizing = ref(false)
let startX = 0
let startWidth = 372

function startResize(event) {
  if (event.button !== 0) return
  event.preventDefault()
  resizing.value = true
  startX = event.clientX
  startWidth = props.width
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', stopResize)
}
function onResizeMove(event) {
  if (!resizing.value) return
  const next = Math.min(MAX, Math.max(MIN, startWidth - (event.clientX - startX)))
  emit('update:width', Math.round(next))
}
function stopResize() {
  if (!resizing.value) return
  resizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', stopResize)
}
function nudgeResize(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const delta = event.key === 'ArrowLeft' ? 16 : -16
  emit('update:width', Math.min(MAX, Math.max(MIN, props.width + delta)))
}

watch(
  () => props.automation?.id,
  () => {
    answers.value = []
    question.value = ''
    error.value = ''
  },
)
</script>

<template>
  <aside
    id="ask-rail"
    ref="rail"
    class="ask-rail automation-rail"
    :data-resizing="resizing ? '1' : '0'"
    aria-label="Configure and ask about this automation"
  >
    <button
      class="ar-resize"
      type="button"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the automation rail"
      :aria-valuenow="width"
      :aria-valuemin="320"
      :aria-valuemax="560"
      title="Drag to resize"
      @pointerdown="startResize"
      @keydown="nudgeResize"
    ></button>

    <div class="ar-head">
      <span class="ar-mk" aria-hidden="true"><AutomationIcon :icon="automation.icon" /></span>
      <div class="ar-title">
        <h2>Automation</h2>
        <span class="ar-scope">{{ previewSentence(automation.trigger) }}</span>
      </div>
      <div class="amr-tabs" role="tablist" aria-label="Automation rail">
        <button
          type="button"
          role="tab"
          class="amr-tab"
          :aria-selected="tab === 'configure' ? 'true' : 'false'"
          @click="tab = 'configure'"
        >
          Configure
        </button>
        <button
          type="button"
          role="tab"
          class="amr-tab"
          :aria-selected="tab === 'ask' ? 'true' : 'false'"
          @click="tab = 'ask'"
        >
          Ask
        </button>
      </div>
    </div>

    <div class="ar-body amr-body">
      <p v-if="error" class="amr-error" role="status">{{ error }}</p>

      <div v-if="tab === 'configure'" class="amr-pane" role="tabpanel" aria-label="Configure">
        <p v-if="locked" class="amr-note">
          {{ automation.status === 'archived' ? 'Archived — restore it to edit.' : 'A workspace automation — its owner or an admin edits it.' }}
        </p>

        <section class="amr-sec">
          <h3>Trigger</h3>
          <template v-if="schedule">
            <div class="amr-row">
              <label class="amr-lab" for="amr-time">Time</label>
              <input
                id="amr-time"
                class="amr-input"
                type="time"
                :value="timeValue"
                :disabled="locked || busy"
                @change="setTime"
              />
              <span class="amr-meta">{{ automation.trigger?.tz || 'this machine' }}</span>
            </div>
            <div v-if="once" class="amr-row">
              <label class="amr-lab" for="amr-date">Date</label>
              <input
                id="amr-date"
                class="amr-input"
                type="date"
                :value="automation.trigger?.days?.date || ''"
                :disabled="locked || busy"
                @change="setOnceDate"
              />
            </div>
            <div v-else class="amr-days" role="group" aria-label="Days">
              <button
                v-for="day in WEEKDAYS"
                :key="day.n"
                type="button"
                class="amr-day"
                :aria-pressed="selectedDays.includes(day.n) ? 'true' : 'false'"
                :disabled="locked || busy"
                :title="day.long"
                @click="toggleDay(day.n)"
              >
                {{ day.short }}
              </button>
            </div>
            <p class="amr-meta">{{ previewSentence(automation.trigger) }}</p>
          </template>
          <template v-else>
            <div class="amr-opts amr-events" role="group" aria-label="Events">
              <button
                v-for="name in WEBHOOK_EVENTS"
                :key="name"
                type="button"
                class="amr-opt"
                :aria-pressed="events.includes(name) ? 'true' : 'false'"
                :disabled="locked || busy"
                @click="toggleEvent(name)"
              >
                {{ name }}
              </button>
            </div>
            <p class="amr-meta">{{ previewSentence(automation.trigger) }}</p>
            <WebhookSection
              v-if="can.token"
              compact
              :automation="automation"
              :events="events"
              :workspace="workspace"
            />
            <p v-else class="amr-meta">
              The webhook URL carries a token, and only {{ automation.owner?.name || 'the person who made it' }} holds it.
            </p>
          </template>
        </section>

        <section v-if="schedule" class="amr-sec">
          <h3>If missed</h3>
          <div class="amr-opts" role="group" aria-label="If missed">
            <button
              type="button"
              class="amr-opt"
              :aria-pressed="catchUpOn ? 'true' : 'false'"
              :disabled="locked || busy"
              @click="setCatchUp(true)"
            >
              Catch up once
            </button>
            <button
              type="button"
              class="amr-opt"
              :aria-pressed="!catchUpOn ? 'true' : 'false'"
              :disabled="locked || busy"
              @click="setCatchUp(false)"
            >
              Leave it missed
            </button>
          </div>
          <div v-if="catchUpOn" class="amr-row">
            <label class="amr-lab" for="amr-window">Window</label>
            <select
              id="amr-window"
              class="amr-input"
              :value="catchUpWindow"
              :disabled="locked || busy"
              @change="setWindow"
            >
              <option v-for="hours in CATCH_UP_WINDOWS" :key="hours" :value="hours">
                {{ hours ? `${hours} h` : 'any time' }}
              </option>
            </select>
          </div>
        </section>

        <section class="amr-sec">
          <h3>Output</h3>
          <div class="amr-opts" role="group" aria-label="Output">
            <button
              v-for="value in outputs"
              :key="value"
              type="button"
              class="amr-opt"
              :aria-pressed="automation.output === value ? 'true' : 'false'"
              :disabled="locked || busy"
              @click="setOutput(value)"
            >
              {{ outputWord(value) }}
            </button>
          </div>
        </section>

        <section class="amr-sec">
          <h3>Who it is for</h3>
          <div class="amr-opts" role="group" aria-label="Who it is for">
            <button
              type="button"
              class="amr-opt"
              :aria-pressed="!shared ? 'true' : 'false'"
              :disabled="locked || busy"
              @click="setScope('personal')"
            >
              Just me
            </button>
            <button
              type="button"
              class="amr-opt"
              :aria-pressed="shared ? 'true' : 'false'"
              :disabled="locked || busy"
              @click="setScope('shared')"
            >
              The workspace
            </button>
          </div>
        </section>

        <section class="amr-sec">
          <h3>Entity</h3>
          <div class="amr-row">
            <label class="amr-lab" for="amr-entity">Runs as</label>
            <select
              id="amr-entity"
              class="amr-input"
              :value="entityValue"
              :disabled="locked || busy"
              @change="setEntity"
            >
              <option v-for="entry in entityChoices" :key="entry.id" :value="entry.label">
                {{ entry.label }}
              </option>
              <option v-if="entityValue && !entityChoices.some((entry) => entry.label === entityValue)" :value="entityValue">
                {{ entityValue }}
              </option>
            </select>
          </div>
        </section>

        <section class="amr-sec">
          <h3>Machine</h3>
          <div class="amr-row">
            <label class="amr-lab" for="amr-machine">Runs on</label>
            <select
              id="amr-machine"
              class="amr-input"
              :value="machineValue"
              :disabled="locked || busy"
              @change="setMachine"
            >
              <option v-for="entry in machines" :key="entry.id" :value="entry.id">{{ entry.label }}</option>
              <option v-if="machineValue && !machines.some((entry) => entry.id === machineValue)" :value="machineValue">
                {{ machineValue }}
              </option>
            </select>
          </div>
        </section>

        <section class="amr-sec">
          <h3>Created as</h3>
          <p class="amr-created">{{ createdLine }}</p>
          <p class="amr-meta">{{ shared ? 'The workspace · shared shelf' : 'Just me · my own shelf' }}</p>
        </section>
      </div>

      <div v-else class="amr-pane" role="tabpanel" aria-label="Ask">
        <div class="amr-ask">
          <label class="amr-lab" for="amr-question">Ask for a change to the prompt</label>
          <textarea
            id="amr-question"
            v-model="question"
            class="amr-input amr-textarea"
            rows="3"
            placeholder="What should the prompt do differently? e.g. name the acceptance check"
          ></textarea>
          <div class="amr-actions">
            <button class="btn btn-sm btn-primary" type="button" @click="ask">Ask</button>
          </div>
        </div>
        <div v-if="!answers.length" class="amr-note">
          Ask for a change and read the patch before it touches the prompt. Nothing is applied until you press
          Apply to prompt, and nothing is saved until Save prompt.
        </div>
        <article v-for="answer in answers" :key="answer.id" class="amr-answer">
          <p class="amr-question">{{ answer.question }}</p>
          <div class="amr-patch" aria-label="Proposed patch">
            <div
              v-for="(row, index) in answer.diff.rows.filter((entry) => entry.kind !== 'same')"
              :key="`${answer.id}-${index}`"
              class="amr-line"
              :class="row.kind === 'del' ? 'amr-del' : 'amr-add'"
            >
              <span class="amr-sign" aria-hidden="true">{{ row.kind === 'del' ? '−' : '+' }}</span>
              <span>{{ row.text }}</span>
            </div>
          </div>
          <div class="amr-actions">
            <button class="btn btn-sm" type="button" @click="applyPatch(answer)">Apply to prompt</button>
          </div>
        </article>
      </div>
    </div>

    <div class="ar-foot amr-foot">
      <span>{{ tab === 'configure' ? 'Changes save as you pick them.' : 'Apply changes the draft; Save prompt keeps it.' }}</span>
    </div>
  </aside>
</template>
