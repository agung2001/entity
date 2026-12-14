<script setup>
/**
 * The create flow, steps 1 and 2 in one `.wiz` (§1 F2–F4a, §2.2).
 *
 * Step 1 is three inputs and two radio cards: `Draft tasks` is disabled until the
 * sentence is non-empty **and** a date is chosen, no date is pre-filled, and a
 * refusal prints beside the field that caused it while the button keeps its label.
 * Step 2 is the drafted list — every row editable — and `Create goal` is the only
 * thing that writes.
 *
 * `Draft tasks` is the planning step: the sentence and the context it names go
 * to the chosen entity's harness (`goals.draft`), which reads the mentioned
 * `@orca:` projects and answers with the task list. The skeleton is the screen
 * while it runs. A failure says why and offers the two real exits — Retry, or
 * `Write the tasks myself`, the harness-free clause split that keeps the goal
 * creatable offline.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { call, onRunEvent } from '@/composables/localBridge'
import PromptEnhanceDialog from '@/components/PromptEnhanceDialog.vue'
import DraftCalendar from '@/components/goal/DraftCalendar.vue'
import GoalFields from '@/components/goal/GoalFields.vue'
import GoalChatDrawer from '@/components/goal/GoalChatDrawer.vue'
import RemoveTaskDialog from '@/components/goal/RemoveTaskDialog.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import VoxelMark from '@/components/VoxelMark.vue'
import TaskEditDialog from '@/components/goal/TaskEditDialog.vue'
import TaskDialog from '@/components/goal/TaskDialog.vue'
import DraftShape from '@/components/goal/DraftShape.vue'
import TaskRow from '@/components/goal/TaskRow.vue'
import { COLORS } from '@/composables/entityMark'
import { BRIEF_PARALLEL, DEFAULT_LEVEL, EFFORT_WEIGHT, GOAL_LEVELS, PRIORITY_ORDER, applyOps, blankTask, day, draftFrom, levelWord, nextSeq, pinLocked, priorityWord, today, withSeqs } from '@/lib/goals'
import { markFor, moodGlyph } from '@/composables/entityMark'
import { clearDraft, readDraft, saveDraft, sweepDrafts } from '@/lib/draftCache'
import { dialogDepth, useDialogDismiss } from '@/composables/useDialog'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { plural } from '@/lib/transfer'
import { pickableHarnesses } from '@/stores/harnesses'
import { ago, hub, toast } from '@/stores/hub'

const props = defineProps({
  /** the write, owned by the view: a promise, so a refusal lands beside the button */
  save: { type: Function, required: true },
  initialSentence: { type: String, default: '' },
  initialTitle: { type: String, default: '' },
})
const emit = defineEmits(['cancel', 'update:step'])

const step = ref(1)
const title = ref(props.initialTitle)
const sentence = ref(props.initialSentence)
/* Who plans this goal. It is a real choice, not decoration: the composer's `/`
   menu offers the skills that entity starts from, and the record keeps the name so
   the goal page can say who it was planned by. It is not who the tasks are for —
   that is the scope below. */
const entities = computed(() => hub.agents || [])
/* The chat's own entity picker: the same mark, the same rows, the same search. */
const entityOptions = computed(() =>
  entities.value.map((entry) => ({
    id: entry.id || entry.name,
    label: entry.name,
    meta: entry.harnessLabel,
    glyph: moodGlyph(markFor(hub.workspace, entry.id || entry.name, entry.mark).mood),
  })),
)
const plannedBy = ref(String(entities.value[0]?.id || entities.value[0]?.name || ''))
const agent = computed(
  () => entities.value.find((entry) => (entry.id || entry.name) === plannedBy.value) || entities.value[0] || { name: 'Goal' },
)
/* A harness is the entity's default until the person picks another one; the
   choice rides with the goal so the plan can be run with it later. */
watch(plannedBy, () => {
  const next = String(agent.value?.harness || '')
  if (next) harness.value = next
})
/* One digit per field, from the catalog, so the key on the label and the
   handler below cannot drift — the same contract the New-thread dialog keeps. */
/* Who may be given a task. Automatic is the default; the sentence's `@entity`
   mentions narrow it without asking, because a mention is already a statement. */
const scopeMode = ref('auto')
const mentionedEntities = computed(() => {
  const known = new Map(entityOptions.value.map((option) => [String(option.label).toLowerCase(), option.label]))
  const found = new Set()
  /* no dot in the name: a mention before a full stop would otherwise swallow it */
  for (const hit of sentence.value.matchAll(/(^|[\s(\[])@([A-Za-z0-9_-]+)/g)) {
    const name = known.get(hit[2].toLowerCase())
    if (name) found.add(name)
  }
  return [...found]
})
/* The sentence is the scope: an `@entity` mention is the same fact the chips
   write, so there is no second list to drift from it. */
watch(mentionedEntities, (names) => {
  if (names.length) scopeMode.value = 'only'
})
const effectiveScope = computed(() =>
  mentionedEntities.value.length
    ? { mode: 'only', entities: mentionedEntities.value }
    : { mode: 'auto', entities: [] },
)
const allowedEntities = computed(() =>
  effectiveScope.value.mode === 'only'
    ? effectiveScope.value.entities
    : entityOptions.value.map((option) => option.label),
)
const taskEntityOptions = computed(() =>
  entityOptions.value.filter((option) => allowedEntities.value.includes(option.label)),
)

/* one name, one mention: the chip and the sentence are the same control */
const escapeRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const mentionRe = (name) => new RegExp(`(^|[\\s(\\[])@${escapeRe(name)}(?![\\w-])`, 'i')
const hasMention = (name) => mentionRe(name).test(sentence.value)
/** Taking a mention out must not leave a space before the full stop. */
const tidySentence = (value) =>
  value
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,!?;:])/g, '$1')
    .trim()

/** A chip writes or unwrites `@name`; punctuation stays at the end of the line. */
function toggleScope(name) {
  if (hasMention(name)) {
    sentence.value = tidySentence(sentence.value.replace(mentionRe(name), '$1'))
    return
  }
  const base = sentence.value.trim()
  const tail = base.match(/[.!?]+$/)
  const head = tail ? base.slice(0, -tail[0].length).trimEnd() : base
  sentence.value = `${head ? `${head} ` : ''}@${name}${tail ? tail[0] : ''}`
  scopeMode.value = 'only'
}

/** Automatic is a sentence with no entity mentions, with the one step back. */
function clearScope() {
  const before = sentence.value
  let next = before
  for (const name of mentionedEntities.value) next = next.replace(mentionRe(name), '$1')
  next = tidySentence(next)
  scopeMode.value = 'auto'
  if (next === before) return
  sentence.value = next
  toast('Entity mentions taken out of the sentence', {
    actionLabel: 'Undo',
    onAction: () => {
      sentence.value = before
    },
  })
}

function setScope(mode) {
  if (mode === 'auto') clearScope()
  else scopeMode.value = 'only'
}

const draftKey = shortcutLabel('goal-draft')
const taskKey = shortcutLabel('task-new')
const elapsedLabel = computed(() => {
  const seconds = Math.max(0, Math.round(draftElapsed.value / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})

function startClock() {
  stopClock()
  draftStartedAt.value = Date.now()
  draftElapsed.value = 0
  elapsedTimer = setInterval(() => {
    draftElapsed.value = Date.now() - draftStartedAt.value
  }, 250)
}

function stopClock() {
  if (!elapsedTimer) return
  clearInterval(elapsedTimer)
  elapsedTimer = null
}

/* The planning turn streams the same way a thread does: the main process emits
   `goal.draft` phases, and this page draws the steps and the clock it owns. */
function onDraftEvent(event) {
  if (!event || event.kind !== 'goal.draft' || !draftId.value || event.draftId !== draftId.value) return
  if (event.phase === 'start') {
    draftSteps.value = []
    return
  }
  if (event.phase !== 'step' || !event.data) return
  const step = event.data
  const list = draftSteps.value
  const last = list[list.length - 1]
  /* a text block grows; refresh its row instead of stacking a row per chunk */
  if (step.type === 'text' && last && last.type === 'text') {
    draftSteps.value = [...list.slice(0, -1), step]
    return
  }
  draftSteps.value = [...list.slice(-9), step]
}
const attachments = ref([])
const harness = ref(String(entities.value[0]?.harness || ''))
const harnessOptions = computed(() =>
  pickableHarnesses.value.map((item) => ({
    id: item.id,
    label: item.label,
    meta: item.installed ? 'installed' : 'not found',
  })),
)
const enhanceOpen = ref(false)
const restoredAt = ref(0)
const draftId = ref('')
const draftSteps = ref([])
const draftStartedAt = ref(0)
const draftElapsed = ref(0)
let elapsedTimer = null
let stopDraftEvents = null
const CACHE_KEY = `goals-new:${hub.workspace}`
let saveTimer = null
const fields = ref(null)
/* the confirmation: a summary of what will be stored, not a second form. The
   goal's fields are edited in step 1, which is where `Back` goes. */
const adjustOpen = ref(false)
/* list is the plan; calendar is the same plan where it lands */
const planView = ref('list')
/* A plan edit is a local write: adding, editing and removing never buy a
   planning turn. The dates were reasoned together, so a hand-edited plan can
   drift — that is a deliberate trade for not paying per keystroke. */
const taskOpen = ref(false)
const removeTarget = ref(null)
/* The plan's own conversation, per entity, is part of the draft: it is why the
   plan looks the way it does, so it is restored with it. */
const chats = ref({})
/* The plan's paragraph is a field, not a verdict: it opens in the app's own
   composer, so a `/` skill, an `@` mention and Enhance all work on it. */
const summaryEditing = ref(false)
const summaryBackup = ref('')
const summaryComposer = ref(null)
const summaryAttachments = ref([])
/* which field the Enhance dialog is rewriting: the sentence or the summary */
const enhanceTarget = ref('sentence')
/* After the write, two documents and two different costs, so two checkboxes:
   the goal brief is ONE turn for the whole plan and is what makes the rows
   readable, so it is on; a brief per task is one turn each, so it is a choice
   made on the goal page — where rows can be selected — instead of here. */
const planBrief = ref(true)
const taskBriefs = ref(false)
/* How technical the plan and every document it writes are. A field of the goal,
   so it is asked here, once. */
const goalLevel = ref(DEFAULT_LEVEL)
const chatOpen = ref(false)
/* the row's own dialog: editing it is a local write, unlike adding or removing */
const editingTask = ref(null)
const deadline = ref('')
/* A stable pick, not a random one: the same sentence gets the same mark on
   every draft, and the goal page opens with clothes instead of white. */
const GOAL_ICONS = ['🎯', '🚀', '🧭', '✨', '🔧', '📌', '🌱', '🧠']
const hashOf = (value) => {
  let hash = 0
  for (const char of String(value)) hash = (hash * 31 + char.codePointAt(0)) | 0
  return Math.abs(hash)
}
const defaultAppearance = () => {
  const hash = hashOf(`${titleOf.value}|${sentence.value}`)
  return {
    icon: GOAL_ICONS[hash % GOAL_ICONS.length],
    backdrop: hash % 3 === 0 ? 'stars' : 'sky',
    color: COLORS[hash % COLORS.length].hex,
  }
}
const privacy = ref('private')
const touched = ref({ sentence: false, date: false })
const tasks = ref([])
const drafting = ref(false)
const draftError = ref('')
const draftSource = ref('')
const draftSummary = ref('')
/* GSM: the plan proposes what would tell us the goal moved — a signal in words
   and a number with a source. They ride with the draft and are stored with the
   goal; nothing here measures anything. */
const draftSignals = ref([])
const draftMetrics = ref([])
const draftModel = ref('')
const creating = ref(false)
const refused = ref('')

const pad = (value) => String(value).padStart(2, '0')
const addDays = (days) => {
  const now = new Date()
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

const pills = computed(() => [
  { label: 'Today', value: today() },
  { label: 'Today + 1 w', value: addDays(7) },
  { label: 'Today + 2 w', value: addDays(14) },
  { label: 'Today + 1 m', value: addDays(30) },
])

const required = computed(() => (sentence.value.trim() ? 1 : 0) + (deadline.value ? 1 : 0))
const canDraft = computed(() => required.value === 2)
const sentenceWhy = computed(() =>
  touched.value.sentence && !sentence.value.trim()
    ? 'Write one sentence. Draft tasks stays disabled.'
    : '',
)
const dateWhy = computed(() => (touched.value.date && !deadline.value ? 'No date yet' : ''))

const titleOf = computed(() => {
  const typed = title.value.trim()
  if (typed) return typed
  /* a token is context, not a title: strip `@mention` and `/skill` before the
     sentence's first clause becomes the default title */
  const first = sentence.value
    .trim()
    .split(/[.,;\n]/)[0]
    .replace(/(^|\s)[@/][\w:.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return (first || 'A new goal').slice(0, 90)
})

const criticalCount = computed(() => tasks.value.filter((task) => task.priority === 'critical').length)
const effortPoints = computed(() =>
  tasks.value.reduce((sum, task) => sum + (EFFORT_WEIGHT[task.effort] || 1), 0),
)

/* one table, priority as a column: a stack of four cards for four priorities
   reads as four lists, and the plan is one plan */
const sortedTasks = computed(() => {
  const rank = (priority) => {
    const index = PRIORITY_ORDER.indexOf(priority)
    return index === -1 ? PRIORITY_ORDER.length : index
  }
  return [...tasks.value].sort(
    (a, b) =>
      rank(a.priority) - rank(b.priority) ||
      String(a.date || '9999').localeCompare(String(b.date || '9999')) ||
      String(a.title).localeCompare(String(b.title)),
  )
})
const entitiesUsed = computed(() => new Set(tasks.value.map((task) => task.entity).filter(Boolean)).size)

const broken = computed(
  () => tasks.value.length > 0 && tasks.value.some((task) => !String(task.title || '').trim()),
)
const canCreate = computed(
  () =>
    tasks.value.length > 0 &&
    !broken.value &&
    !creating.value &&
    Boolean(sentence.value.trim()) &&
    Boolean(deadline.value),
)
const createWhy = computed(() => {
  if (!sentence.value.trim()) return 'Write the sentence first.'
  if (!deadline.value) return 'Pick a date before creating the goal.'
  if (!tasks.value.length) return 'Draft at least one task.'
  if (broken.value) return 'Every task needs a title before it can be stored.'
  return ''
})

/* What the plan was drafted from. `Back` keeps the plan; step 1 knows whether
   the fields still say what the plan was made of, so it can offer the way back
   instead of asking for another (paid) planning turn. */
const draftSignature = ref('')
const signature = () =>
  JSON.stringify({
    sentence: sentence.value.trim(),
    deadline: deadline.value,
    plannedBy: plannedBy.value,
    harness: harness.value,
    goalLevel: goalLevel.value,
    scope: effectiveScope.value.mode,
    entities: effectiveScope.value.entities,
    context: attachments.value.map((entry) => entry.value || entry.label || ''),
  })
const planStale = computed(() => tasks.value.length > 0 && draftSignature.value !== signature())

const lockedCount = computed(() => tasks.value.filter((task) => task.locked).length)
/** Locked rows survive a new deadline or scope by design, so the consequence is
    said out loud instead of being rewritten behind the lock. */
const lockedIssues = computed(() => {
  const issues = []
  for (const task of tasks.value.filter((entry) => entry.locked)) {
    if (deadline.value && task.date && task.date > deadline.value) {
      issues.push(`“${task.title}” is locked and lands after the deadline.`)
    }
    if (
      effectiveScope.value.mode === 'only' &&
      task.entity &&
      !effectiveScope.value.entities.some((name) => name.toLowerCase() === String(task.entity).toLowerCase())
    ) {
      issues.push(`“${task.title}” is locked and assigned outside the scope.`)
    }
  }
  return issues
})

const stats = computed(() => [
  {
    label: 'Tasks',
    value: tasks.value.length,
    tip: 'Every task in the draft. Adding or removing one re-plans the rest around it.',
  },
  {
    label: 'Critical',
    value: criticalCount.value,
    tip: 'Rows that are broken today: a person cannot finish the job, or the result is wrong. Fix these first.',
  },
  {
    label: 'Entities',
    value: entitiesUsed.value,
    tip: 'How many different entities the plan hands work to.',
  },
  {
    label: 'Effort',
    value: effortPoints.value,
    tip: 'Small 1 · Medium 2 · Large 3, added up. A relative size, not hours.',
  },
  {
    label: 'Days',
    value: days.value,
    tip: 'Calendar days from today to the deadline — the window every date has to fit in.',
  },
])

const days = computed(() => {
  if (!deadline.value) return 0
  const start = new Date()
  const [year, month, date] = deadline.value.split('-').map(Number)
  return Math.max(0, Math.round((Date.UTC(year, month - 1, date) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86_400_000))
})

function onTouch(field) {
  if (field === 'sentence' || field === 'date') touched.value[field] = true
}

/* The review dialog is a dismissible surface: Escape and the scrim close it, and
   it registers with the same stack every other dialog uses. */
useDialogDismiss({
  active: () => adjustOpen.value && !creating.value,
  close: () => {
    adjustOpen.value = false
  },
})

/** `Create goal` never writes from a button that is not a confirmation: it
    reopens the goal's own fields, with the plan it is about to store. */
function openAdjust() {
  if (!canCreate.value) {
    toast(createWhy.value || 'The goal is not ready to be created.')
    return
  }
  refused.value = ''
  adjustOpen.value = true
}

/** The editor for the goal is step 1; this dialog only confirms the plan. */
async function editGoal() {
  adjustOpen.value = false
  step.value = 1
  await nextTick()
  document.getElementById('goal-title')?.focus()
}

/* The page owns its keys at the window, like the thread dialog: focus moves
   between a text input, a picker, a composer, a date field and two radios, and a
   handler on one element would only work while that element had focus. The
   composer's own send handler runs first on its textarea and prevents default,
   so a Cmd+Enter inside it is not also handled here. */
function onKey(event) {
  if (event.defaultPrevented) return
  /* The confirmation is the top surface and it prints its primary's key on the
     button, so that key has to work *inside* it. It could not: `dialogDepth()`
     returned above this, so the key printed on `Create goal` was a drawing of a
     shortcut that did nothing. The dialog answers one key and hands the rest to the dismiss
     stack (Escape closes it, as the shell's rule says). */
  if (adjustOpen.value) {
    if (matchesShortcut('goal-draft', event) && canCreate.value && !creating.value) {
      event.preventDefault()
      runStep()
    }
    return
  }
  /* any other modal owns the keyboard while it is open (the guide, a picker) */
  if (dialogDepth()) return
  if (matchesShortcut('goal-draft', event)) {
    event.preventDefault()
    runStep()
    return
  }
  if (step.value === 2 && matchesShortcut('task-new', event)) {
    event.preventDefault()
    addTask()
    return
  }
  if (step.value !== 1) return
  if (matchesShortcut('enhance-prompt', event) && sentence.value.trim()) {
    event.preventDefault()
    openEnhance()
    return
  }
  const targets = {
    'goal-title': 'title',
    'goal-entity': 'entity',
    'goal-scope': 'scope',
    'goal-sentence': 'sentence',
    'goal-deadline': 'deadline',
    'goal-privacy': 'privacy',
  }
  for (const [id, field] of Object.entries(targets)) {
    if (!matchesShortcut(id, event)) continue
    event.preventDefault()
    /* the picker opens; a field or the composer takes the caret */
    if (field === 'entity') fields.value?.toggleEntity()
    else fields.value?.focus(field)
    return
  }
}

/* Cmd+Enter takes the step: draft on step 1, create on step 2. Blur first, so a
   row that is mid-edit commits before the goal is stored from the task list. */
function backToTasks() {
  if (!tasks.value.length) return
  step.value = 2
}

/** Step 1's primary: a plan that still matches the fields is one click away;
    a plan the fields have outgrown is a new planning turn. */
function draftOrReturn() {
  if (tasks.value.length && !planStale.value) backToTasks()
  else draft()
}

async function runStep() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  await nextTick()
  if (step.value === 1) draftOrReturn()
  else if (adjustOpen.value) await create()
  else openAdjust()
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  stopDraftEvents = onRunEvent(onDraftEvent)
  /* a restored draft can already be on step 2; the listener is bound by now, so
     the page can widen before the first paint of the list */
  emit('update:step', step.value)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopClock()
  stopDraftEvents?.()
  stopDraftEvents = null
})

function openEnhance() {
  if (!sentence.value.trim()) return
  enhanceTarget.value = 'sentence'
  enhanceOpen.value = true
}

function openSummaryEnhance() {
  if (!draftSummary.value.trim()) return
  enhanceTarget.value = 'summary'
  enhanceOpen.value = true
}

function startSummary() {
  summaryBackup.value = draftSummary.value
  summaryEditing.value = true
  nextTick(() => summaryComposer.value?.focus?.())
}

function commitSummary() {
  if (!summaryEditing.value) return
  summaryEditing.value = false
  draftSummary.value = draftSummary.value.trim()
}

function cancelSummary() {
  draftSummary.value = summaryBackup.value
  summaryEditing.value = false
}

/** A click on the composer's menu must not commit the field: only focus that
    really left the editor does. */
function onSummaryBlur(event) {
  const wrapper = event.currentTarget
  if (event.relatedTarget instanceof Node && wrapper?.contains?.(event.relatedTarget)) return
  commitSummary()
}

function onSummaryKey(event) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  cancelSummary()
}

/* A rewrite replaces the sentence, in place, and offers the one step back the
   chat's own enhance offers. */
function applyEnhancement({ text, index }) {
  const summary = enhanceTarget.value === 'summary'
  const previous = summary ? draftSummary.value : sentence.value
  if (summary) draftSummary.value = text
  else sentence.value = text
  enhanceOpen.value = false
  toast(`Applied variation ${index + 1} · the ${summary ? 'summary' : 'sentence'} was replaced`, {
    actionLabel: 'Undo',
    onAction: () => {
      if (summary) draftSummary.value = previous
      else sentence.value = previous
    },
  })
}

/** The composer's send is this flow's `Draft tasks`: the sentence stays in the
    box (a goal is written once and edited, not sent away). */
function onSend(text) {
  draft()
  nextTick(() => {
    sentence.value = text
  })
}

/** The agent's answer lands in the list with the same merge a retry keeps. */
/* the page widens for step 2: the plan, its charts and its columns need the band */
watch(step, (value) => emit('update:step', value), { immediate: true })

/** A new plan replaces the old one; the locked rows are the only survivors. */
function applyDraft(proposed, source) {
  const pinned = tasks.value.filter((task) => task.locked)
  tasks.value = withSeqs(pinLocked(proposed, pinned))
  draftSource.value = source
  step.value = 2
}

/**
 * `Draft tasks` is a planning turn: the sentence plus the context it names go to
 * the chosen entity's harness, and the tasks come back from it. The skeleton is
 * the screen while it runs; a failure says why and offers the two real exits.
 */
async function draft() {
  touched.value.sentence = true
  touched.value.date = true
  if (!canDraft.value || drafting.value) return
  drafting.value = true
  draftError.value = ''
  draftId.value = crypto.randomUUID()
  draftSteps.value = []
  startClock()
  try {
    const pinned = tasks.value.filter((task) => task.locked)
    const answer = await call('goals.draft', {
      workspace: hub.workspace,
      draftId: draftId.value,
      plannedBy: plannedBy.value,
      harness: harness.value,
      sentence: sentence.value,
      deadline: deadline.value,
      context: attachments.value,
      entities: allowedEntities.value,
      /* the level the plan is written in, so its rows and its summary already
         read the way the briefs will */
      level: goalLevel.value,
      scope: effectiveScope.value.mode,
      /* the planner plans around these; they are not its rows to rewrite */
      locked: pinned,
    })
    /* `planned`, not `tasks`: the function must not shadow the page's ref it
       pinned from a few lines above (a TDZ error the catch reported as "no answer") */
    const planned = Array.isArray(answer?.tasks) ? answer.tasks : []
    if (!planned.length) throw new Error('The harness answered with no task list.')
    draftSummary.value = String(answer?.summary || '')
    draftSignals.value = Array.isArray(answer?.signals) ? answer.signals : []
    draftMetrics.value = Array.isArray(answer?.metrics) ? answer.metrics : []
    draftModel.value = String(answer?.model || '')
    draftSignature.value = signature()
    applyDraft(planned, 'harness')
  } catch (problem) {
    draftError.value = problem?.message || 'The draft did not answer.'
  } finally {
    stopClock()
    drafting.value = false
  }
}

/** The F4b exit that never needs a harness: one task per clause, locally. */
function draftLocally() {
  if (!canDraft.value) return
  draftError.value = ''
  const answer = draftFrom(sentence.value, deadline.value, tasks.value)
  tasks.value = withSeqs(pinLocked(answer.tasks, tasks.value))
  draftSource.value = 'local'
  draftSignature.value = signature()
  draftSummary.value = ''
  draftSignals.value = []
  draftMetrics.value = []
  step.value = 2
}

function addTask() {
  if (drafting.value) return
  taskOpen.value = true
}

/** Local by design: the row is on the list before the dialog has closed, and no
    harness turn is spent. Priority, effort and date are the row's to edit. */
function submitTask(text, entityName, attached = []) {
  taskOpen.value = false
  const title = String(text || '').trim()
  if (!title) return
  const owner = String(entityName || '').trim()
  const first = Array.isArray(attached) ? attached[0] : null
  const token = first
    ? {
        kind: String(first.kind || 'file'),
        label: String(first.name || first.value || first.label || ''),
        value: String(first.value || ''),
      }
    : { kind: 'draft', label: '', value: '' }
  tasks.value = [...tasks.value, { ...blankTask('normal'), seq: nextSeq(tasks.value), title, entity: owner, token }]
}

function openTaskEdit(task) {
  if (drafting.value || !task || task.locked) return
  editingTask.value = task
}

function saveTask(patch) {
  if (!editingTask.value) return
  updateTask(editingTask.value, patch)
  editingTask.value = null
}

function updateTask(task, patch) {
  tasks.value = tasks.value.map((entry) => (entry.id === task.id ? { ...entry, ...patch } : entry))
}

/** A locked row is exactly that: plan edits leave it alone. */
/** A menu item under the row you meant to edit is one sentence from the wrong
    loss, so removal asks on the task's own words first. */
function askRemove(task) {
  if (task?.locked) return
  removeTarget.value = task
}

function removeTask() {
  const task = removeTarget.value
  if (!task || task.locked) return
  tasks.value = tasks.value.filter((entry) => entry.id !== task.id)
  removeTarget.value = null
}

/**
 * A card's proposal, applied. The sentence first, then the rows — one local write,
 * no planning turn. Applying is a deliberate edit, so the plan is not stale
 * afterwards: `Draft again` is for changes made on step 1, not for chat.
 */
function applyProposal(proposal) {
  const nextSentence = String(proposal?.sentence || '').trim()
  if (nextSentence) sentence.value = nextSentence
  const ops = Array.isArray(proposal?.ops) ? proposal.ops : []
  if (ops.length) tasks.value = applyOps(tasks.value, ops)
  draftSignature.value = signature()
}

function toggle(task, done) {
  updateTask(task, { done })
}

/** What this tab remembers while the person is away from the page. */
function snapshot() {
  return {
    step: step.value,
    title: title.value,
    sentence: sentence.value,
    deadline: deadline.value,
    privacy: privacy.value,
    level: goalLevel.value,
    plannedBy: plannedBy.value,
    harness: harness.value,
    tasks: tasks.value,
    draftSource: draftSource.value,
    summary: draftSummary.value,
    signals: draftSignals.value,
    metrics: draftMetrics.value,
    chats: chats.value,
    /* a local file's bytes are not a draft: they are what the quota cannot hold,
       and the goal keeps the reference anyway */
    attachments: attachments.value.map(({ data, ...rest }) => rest),
  }
}

const RESTORE_ENTITY = (value) =>
  entityOptions.value.some((option) => option.id === value) ? String(value) : plannedBy.value
const RESTORE_HARNESS = (value) =>
  harnessOptions.value.some((option) => option.id === value) ? String(value) : harness.value
const RESTORE_TASK = (task) =>
  task && typeof task === 'object' && typeof task.id === 'string' && typeof task.title === 'string'

function restore() {
  sweepDrafts()
  const hit = readDraft(CACHE_KEY)
  const value = hit?.value
  if (!value || typeof value !== 'object') return
  const meaningful =
    value.step === 2 ||
    Boolean(String(value.title || '').trim() || String(value.sentence || '').trim() || value.deadline)
  if (!meaningful) {
    clearDraft(CACHE_KEY)
    return
  }
  if (value.step === 2) step.value = 2
  title.value = typeof value.title === 'string' ? value.title : ''
  sentence.value = typeof value.sentence === 'string' ? value.sentence : ''
  deadline.value = typeof value.deadline === 'string' ? value.deadline : ''
  if (value.privacy === 'workspace' || value.privacy === 'private') privacy.value = value.privacy
  if (GOAL_LEVELS.some((entry) => entry.id === value.level)) goalLevel.value = value.level
  plannedBy.value = RESTORE_ENTITY(value.plannedBy ?? value.entity)
  harness.value = RESTORE_HARNESS(value.harness)
  tasks.value = Array.isArray(value.tasks) ? withSeqs(value.tasks.filter(RESTORE_TASK)) : []
  chats.value = value.chats && typeof value.chats === 'object' ? value.chats : {}
  if (value.draftSource === 'local' || value.draftSource === 'harness') draftSource.value = value.draftSource
  draftSummary.value = typeof value.summary === 'string' ? value.summary : ''
  draftSignals.value = Array.isArray(value.signals) ? value.signals : []
  draftMetrics.value = Array.isArray(value.metrics) ? value.metrics : []
  attachments.value = Array.isArray(value.attachments) ? value.attachments : []
  restoredAt.value = hit.savedAt
  if (tasks.value.length) draftSignature.value = signature()
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    saveDraft(CACHE_KEY, snapshot())
  }, 350)
}

function startOver() {
  clearDraft(CACHE_KEY)
  restoredAt.value = 0
  step.value = 1
  title.value = ''
  sentence.value = ''
  deadline.value = addDays(7)
  privacy.value = 'private'
  goalLevel.value = DEFAULT_LEVEL
  tasks.value = []
  attachments.value = []
  draftSource.value = ''
  draftSummary.value = ''
  draftSignals.value = []
  draftMetrics.value = []
  draftError.value = ''
  chats.value = {}
}

function cancel() {
  clearDraft(CACHE_KEY)
  emit('cancel')
}

restore()
/* A goal needs a date, and the pills already offer "Today + 1 w" as the one
   people pick; opening on it means the sentence is the only missing answer. */
if (!deadline.value) deadline.value = addDays(7)
watch(
  [
    step,
    title,
    sentence,
    deadline,
    privacy,
    plannedBy,
    harness,
    tasks,
    draftSource,
    attachments,
    chats,
  ],
  scheduleSave,
  { deep: true },
)
onBeforeUnmount(() => {
  if (saveTimer) clearTimeout(saveTimer)
  if (step.value === 2 || sentence.value.trim() || title.value.trim() || deadline.value) {
    saveDraft(CACHE_KEY, snapshot())
  }
})

async function create() {
  if (!canCreate.value) return
  creating.value = true
  refused.value = ''
  try {
    await props.save({
      title: titleOf.value,
      sentence: sentence.value.trim(),
      summary: draftSummary.value,
      signals: draftSignals.value,
      metrics: draftMetrics.value,
      deadline: deadline.value,
      privacy: privacy.value,
      plannedBy: plannedBy.value,
      scope: effectiveScope.value.mode,
      entities: effectiveScope.value.entities,
      level: goalLevel.value,
      harness: harness.value,
      /* the page opens with a mark and a stage, and Create is the last chance to
         choose them before the goal exists */
      appearance: defaultAppearance(),
      planBrief: planBrief.value,
      taskBriefs: taskBriefs.value,
      context: attachments.value,
      /* a pin made while arranging the plan survives the write: the goal page
         offers the same lock, so dropping it here would break the promise */
      tasks: tasks.value.map((task) => ({ ...task, title: String(task.title).trim() })),
    })
    /* the write landed and the view is leaving: the tab has nothing to restore */
    clearDraft(CACHE_KEY)
    restoredAt.value = 0
  } catch (problem) {
    refused.value = problem?.message || 'The goal could not be created.'
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <div class="goal-wiz" :class="{ 'chat-open': chatOpen && step === 2 }">
    <!-- The page's cabinet, the entities index's material: the crest, the one
         sentence that says what the flow is, the verbs, and a meter that states
         which of the three steps is on screen. The wizard below is the form. -->
    <header class="ent-hero goal-wiz-hero">
      <div class="ent-hero-id">
        <span class="ent-crest" aria-hidden="true"><VoxelMark shape="case" /></span>
        <div class="ent-hero-main">
          <p class="eyebrow">
            Goals <span class="sep" aria-hidden="true">·</span> new
            <template v-if="step === 2"><span class="sep" aria-hidden="true">·</span> draft</template>
          </p>
          <h1>{{ step === 2 ? titleOf : 'New goal' }}</h1>
          <p class="ent-lede">
            One sentence and one date. The agent drafts the tasks from the sentence; you edit every
            row before anything is stored, and nothing appears in Wake Space.
          </p>
          <div class="head-actions">
            <button v-if="step === 2" class="btn" type="button" :disabled="creating" @click="step = 1">Back</button>
            <button v-if="step === 1" class="btn" type="button" @click="cancel()">Cancel</button>
            <button v-else class="btn btn-primary" type="button" :disabled="!canCreate" @click="openAdjust">
              Create goal<span class="btn-kbd">{{ draftKey }}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="ent-meter" role="group" aria-label="Step progress">
        <div class="ent-meter-lv"><span>STEP</span><b>{{ step }}</b></div>
        <div class="ent-meter-main">
          <div class="ent-meter-head">
            <span>{{ step === 2 ? 'Draft the tasks' : 'Describe the goal' }}</span>
            <b>{{ step }} / 3</b>
          </div>
          <div
            class="ent-meter-track"
            role="progressbar"
            :aria-valuemin="0"
            aria-valuemax="3"
            :aria-valuenow="step"
            :aria-valuetext="`Step ${step} of 3`"
          >
            <i :style="{ width: `${(step / 3) * 100}%` }"></i>
          </div>
          <div class="ent-meter-foot">
            <span>{{ step === 2 ? plural(tasks.length, 'task') + ' drafted' : `${required} of 2 required` }}</span>
          </div>
        </div>
      </div>
    </header>

    <div class="steps" :aria-label="`Step ${step} of 3`">
      <span class="st" :data-done="step === 2 ? '1' : undefined" :data-on="step === 1 ? '1' : undefined" :aria-current="step === 1 ? 'step' : undefined">
        <span class="num">{{ step === 2 ? '✓' : '1' }}</span><span class="lb">Describe</span>
      </span>
      <span class="ln"></span>
      <span class="st" :data-on="step === 2 ? '1' : undefined" :aria-current="step === 2 ? 'step' : undefined">
        <span class="num">2</span><span class="lb">Draft the tasks</span>
      </span>
      <span class="ln"></span>
      <span class="st"><span class="num">3</span><span class="lb">Work the goal</span></span>
    </div>

    <!-- the tab's own draft, with the day it expires -->
    <div v-if="restoredAt" class="notebar restored-bar">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
        <circle cx="8" cy="8" r="6" /><path d="M8 4.6V8l2.4 1.6" stroke-linecap="round" />
      </svg>
      <p>
        <b>Draft restored.</b> Saved {{ ago(new Date(restoredAt).toISOString()) }} — this tab keeps it for
        24 hours. <button class="lnk" type="button" @click="startOver">Start over</button>
      </p>
    </div>

    <!-- ── step 1 ─────────────────────────────────────────────────────── -->
    <div v-if="step === 1" class="wiz">
      <div v-if="drafting" class="skel-list" aria-busy="true" aria-label="Planning the tasks">
        <div class="draft-live" role="status">
          <span class="model-spin" aria-hidden="true"></span>
          <span class="draft-live-t">Planning with {{ agent.name || 'the entity' }}</span>
          <b class="draft-live-clock">{{ elapsedLabel }}</b>
        </div>
        <ol v-if="draftSteps.length" class="draft-steps" aria-live="polite">
          <li v-for="(step, index) in draftSteps" :key="`${index}-${step.tool}`" :data-type="step.type">
            <b>{{ step.tool }}</b><span v-if="step.detail">{{ step.detail }}</span>
          </li>
        </ol>
        <p v-else class="ctx-note draft-note">Reading the sentence and the context it names…</p>
        <div v-for="n in 4" :key="n" class="task skel-task"><span class="skel" :style="{ width: `${70 - n * 7}%`, height: '10px' }"></span></div>
      </div>

      <GoalFields
        v-if="!drafting"
        ref="fields"
        v-model:title="title"
        v-model:level="goalLevel"
        v-model:plannedBy="plannedBy"
        :scope="scopeMode"
        :entities="mentionedEntities"
        @update:scope="setScope"
        @toggle-scope="toggleScope"
        @clear-scope="clearScope"
        :mentioned="mentionedEntities"
        v-model:harness="harness"
        v-model:sentence="sentence"
        v-model:deadline="deadline"
        v-model:privacy="privacy"
        v-model:attachments="attachments"
        :entity-options="entityOptions"
        :harness-options="harnessOptions"
        :agent="agent"
        :pills="pills"
        :title-placeholder="titleOf"
        :sentence-why="sentenceWhy"
        :date-why="dateWhy"
        @enhance="openEnhance"
        @send="onSend"
        @touch="onTouch"
      />

      <div v-if="draftError" class="errbar" role="status">
        <b>The draft did not answer.</b>
        <p>{{ draftError }}</p>
        <div class="err-actions">
          <button class="btn btn-sm" type="button" :disabled="!canDraft || drafting" @click="draft">Retry</button>
          <button class="btn btn-sm" type="button" :disabled="!canDraft || drafting" @click="draftLocally">
            Write the tasks myself
          </button>
        </div>
      </div>

      <div class="wiz-foot">
        <span class="why">
          <template v-if="tasks.length && !planStale">
            Your plan is still here — {{ plural(tasks.length, 'task') }}.
          </template>
          <template v-else-if="tasks.length">The fields changed, so this drafts again.</template>
          <template v-else>{{ required }} of 2 required</template>
        </span>
        <button class="btn" type="button" :disabled="drafting" @click="cancel()">Cancel</button>
        <button
          v-if="tasks.length && !planStale"
          class="btn btn-primary"
          type="button"
          @click="backToTasks"
        >
          Back to the tasks<span class="btn-kbd">{{ draftKey }}</span>
        </button>
        <button v-else class="btn btn-primary" type="button" :disabled="!canDraft || drafting" @click="draft">
          {{ drafting ? `Drafting… ${elapsedLabel}` : tasks.length ? 'Draft again' : 'Draft tasks'
          }}<span class="btn-kbd">{{ draftKey }}</span>
        </button>
      </div>
    </div>

    <!-- ── step 2 ─────────────────────────────────────────────────────── -->
    <template v-else>
      <!-- the verdict first: the paragraph, then what the plan is made of -->
      <section class="panel draft-brief">
        <div class="dbrief-main">
          <div class="dsh-head">
            <span class="dsh-t">The plan</span>
            <span class="dsh-by">{{ draftSource === 'local' ? 'written locally' : `planned by ${agent.name}` }}</span>
          </div>
          <div
            v-if="!summaryEditing"
            class="dsh-body dsh-editable"
            :class="{ 'dsh-empty': !draftSummary }"
            role="button"
            tabindex="0"
            title="Click to edit the plan's paragraph"
            @click="startSummary"
            @keydown.enter.prevent="startSummary"
          >
            <p v-if="draftSummary">{{ draftSummary }}</p>
            <p v-else>The plan came back without a paragraph. Click to write one — the tasks below are the whole of it otherwise.</p>
            <span class="dsh-edit" aria-hidden="true">Edit</span>
          </div>

          <!-- GSM's two other halves, as the plan proposed them. Visible before
               Create so they can be rejected, editable on the goal afterwards. -->
          <div v-if="draftSource === 'harness'" class="draft-know">
            <div v-if="draftSignals.length" class="dk-row">
              <span class="dk-label">Signals</span>
              <ul class="dk-signals">
                <li v-for="(signal, index) in draftSignals" :key="index">
                  {{ signal.text }}
                  <span v-if="signal.notice" class="dk-notice">— {{ signal.notice }}</span>
                  <span class="dk-moves">
                    {{ tasks.filter((task) => task.signal === signal.id).length
                      ? `· #${tasks.filter((task) => task.signal === signal.id).map((task) => task.seq).join(', #')}`
                      : '· no row yet' }}
                  </span>
                </li>
              </ul>
            </div>
            <div v-if="draftMetrics.length" class="dk-row">
              <span class="dk-label">Numbers</span>
              <ul class="dk-metrics">
                <li v-for="(metric, index) in draftMetrics" :key="index">
                  <b>{{ metric.label }}</b>
                  <span v-if="metric.from"> · from {{ metric.from }}</span>
                  <span v-if="metric.target"> · good is {{ metric.target }} {{ metric.unit }}</span>
                </li>
              </ul>
            </div>
            <p v-if="draftSource === 'harness' && !draftSignals.length" class="dk-none">
              The plan named no signal — worth fixing before you start: a goal with no way to notice it moved
              is a list of tasks.
            </p>
          </div>

          <div
            v-else
            class="dsh-body dsh-editor"
            @focusout="onSummaryBlur"
            @keydown="onSummaryKey"
          >
            <div class="cm cm-composer">
              <SlashComposer
                ref="summaryComposer"
                :agent="agent"
                :harness="harness"
                :show-send="false"
                :draft="draftSummary"
                :attachments="summaryAttachments"
                machine="local"
                base-dir=""
                placeholder="The plan in a paragraph — / skills · @ mentions"
                label="Plan summary — / for a skill, @ to mention"
                @update:draft="draftSummary = $event"
                @update:attachments="summaryAttachments = $event"
                @enhance="openSummaryEnhance"
              />
            </div>
          </div>
        </div>

        <div class="dbrief-side">
          <DraftShape :tasks="tasks" />
        </div>

        <!-- full width: the numbers are the plan's floor, not a footnote to the
             paragraph. Each one says what it counts on hover and on focus. -->
        <dl class="dsh-stats">
          <div v-for="stat in stats" :key="stat.label" tabindex="0">
            <dt>{{ stat.label }}</dt>
            <dd>{{ stat.value }}</dd>
            <span class="stat-tip" role="tooltip">{{ stat.tip }}</span>
          </div>
        </dl>
      </section>

      <section class="panel draft-plan">
        <div class="dph">
          <h2>The tasks</h2>
          <span class="c">{{ plural(tasks.length, 'task') }}</span>
          <span class="pview" role="tablist" aria-label="How to read the plan">
            <button type="button" role="tab" :aria-selected="planView === 'list' ? 'true' : 'false'" @click="planView = 'list'">List</button>
            <button type="button" role="tab" :aria-selected="planView === 'calendar' ? 'true' : 'false'" @click="planView = 'calendar'">Calendar</button>
          </span>
          <span class="sp"></span>
          <button class="chat-plan" type="button" :disabled="drafting" @click="chatOpen = true">
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
              <path d="M2.4 3.6h11.2v7.2H8l-3.4 2.8v-2.8H2.4z" />
            </svg>
            Chat
          </button>
          <button class="add" type="button" :disabled="drafting" @click="addTask">
            + Task<kbd class="add-kbd">{{ taskKey }}</kbd>
          </button>
        </div>

        <p v-if="lockedIssues.length" class="plan-warn">
          <b>Locked:</b> {{ lockedIssues.join(' ') }}
        </p>

        <div v-if="drafting" class="skel-list" aria-busy="true" aria-label="Drafting the tasks">
          <div v-for="n in 6" :key="n" class="task skel-task"><span class="skel" :style="{ width: `${72 - n * 5}%`, height: '10px' }"></span></div>
        </div>

        <template v-else>
          <DraftCalendar v-if="planView === 'calendar'" :tasks="tasks" :deadline="deadline" />

          <div v-if="tasks.length && planView === 'list'" class="dtable">
            <div class="dhead" aria-hidden="true">
              <span></span><span>Priority · effort</span><span>Task</span><span>Entity</span><span>Due</span><span></span>
            </div>
            <ul class="tasks">
              <TaskRow
                v-for="task in sortedTasks"
                :key="task.id"
                :task="task"
                editable
                lockable
                wide
                show-entity
                show-effort
                :show-source="false"
                @lock="updateTask(task, { locked: $event })"
                @tick="toggle(task, $event)"
                @update="updateTask(task, $event)"
                @edit="openTaskEdit(task)"
                @remove="askRemove(task)"
              />
            </ul>
          </div>

          <div v-if="!tasks.length" class="blank">
            <h3>No task came back</h3>
            <p>
              The sentence produced no clause to work from. Write the sentence as a few clauses — one job
              each — and draft again. Nothing was created.
            </p>
          </div>
        </template>
      </section>

      <div class="plan-foot">
        <span class="why">{{ createWhy || 'Nothing is written until you create the goal.' }}</span>
        <button class="btn" type="button" :disabled="creating" @click="step = 1">Back</button>
        <button class="btn btn-primary" type="button" :disabled="!canCreate" @click="openAdjust()">
          Create goal<span class="btn-kbd">{{ draftKey }}</span>
        </button>
      </div>
    </template>

    <RemoveTaskDialog
      :open="Boolean(removeTarget)"
      :task="removeTarget"
      note="Nothing is written yet — the goal does not exist. Add the task again from + Task if you change your mind."
      @close="removeTarget = null"
      @confirm="removeTask"
    />

    <TaskEditDialog
      :open="Boolean(editingTask)"
      :task="editingTask"
      :entity-options="taskEntityOptions"
      :harness="harness"
      :agent="agent"
      @close="editingTask = null"
      @save="saveTask"
    />

    <TaskDialog
      :open="taskOpen"
      :agent="agent"
      :harness="harness"
      :plan-size="tasks.length"
      :deadline="deadline"
      :entity="plannedBy"
      :entity-options="taskEntityOptions"
      @close="taskOpen = false"
      @submit="submitTask"
    />

    <!-- ── the confirmation: a summary, not a second copy of step 1 ──────── -->
    <Teleport v-if="adjustOpen" to="body">
      <div class="scrim scrim-dialog" data-open="1" @click="adjustOpen = false" />
      <div
        class="modal goalconfirm"
        data-open="1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="goalconfirm-t"
        tabindex="-1"
      >
        <div class="mo-head">
          <h2 id="goalconfirm-t">Create this goal?</h2>
          <p class="galede">
            Nothing is written until you press Create. The goal's own fields are edited in step 1.
          </p>
          <button class="x mo-x" type="button" aria-label="Close" @click="adjustOpen = false">
            <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </button>
        </div>

        <div class="mo-body goals-page goalconfirm-body">
          <dl class="conf-facts">
            <div><dt>Title</dt><dd>{{ titleOf }}</dd></div>
            <div>
              <dt>Plan</dt>
              <dd>{{ plural(tasks.length, 'task') }} · {{ criticalCount }} critical · {{ effortPoints }} effort points</dd>
            </div>
            <div>
              <dt>Work goes to</dt>
              <dd>{{ effectiveScope.mode === 'only' ? effectiveScope.entities.join(', ') : 'Any entity that fits' }}</dd>
            </div>
            <div><dt>Deadline</dt><dd>{{ day(deadline) }} · {{ days }} days</dd></div>
            <div>
              <dt>How we’ll know</dt>
              <dd>
                {{ draftSignals.length ? plural(draftSignals.length, 'signal') : 'no signal' }}
                <template v-if="draftMetrics.length"> · {{ plural(draftMetrics.length, 'number') }}</template>
              </dd>
            </div>
            <div><dt>How it reads</dt><dd>{{ levelWord(goalLevel) }}</dd></div>
            <div><dt>Planned by</dt><dd>{{ agent.name || 'the entity' }}</dd></div>
            <div><dt>Who can see it</dt><dd>{{ privacy === 'workspace' ? 'The workspace' : 'Only me' }}</dd></div>
          </dl>

          <p v-if="lockedCount" class="conf-note">
            <b>{{ plural(lockedCount, 'locked task') }}</b> kept exactly as they are.
          </p>
          <p v-for="issue in lockedIssues" :key="issue" class="conf-note danger">{{ issue }}</p>
          <p v-if="createWhy" class="ctx-note">{{ createWhy }}</p>

          <!-- Two documents, two costs. A page and a stack are different things,
               so they are different drawings, and the cost sits in a line of its
               own instead of at the end of a paragraph. -->
          <div v-if="tasks.length" class="conf-briefs">
            <label class="conf-brief" :data-on="planBrief ? '1' : '0'">
              <input v-model="planBrief" type="checkbox" />
              <span class="cb-ico" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round">
                  <path d="M3.4 2.2h6l3.2 3.2v8.4H3.4z" />
                  <path d="M9.4 2.2v3.2h3.2M5.6 8h4.8M5.6 10.4h3.4" />
                </svg>
              </span>
              <span class="cb-text">
                <b>Write the goal brief</b>
                <span>
                  One page for the whole plan: the problem in detail, what changes, every task with what it
                  produces, the decisions only you can make, and the mockup when the work is visual.
                </span>
                <em>One turn · what makes the rows readable</em>
              </span>
            </label>
            <label class="conf-brief" :data-on="taskBriefs ? '1' : '0'">
              <input v-model="taskBriefs" type="checkbox" />
              <span class="cb-ico" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round">
                  <path d="M5.2 4.4h6l2.6 2.6v6.4H5.2z" />
                  <path d="M10.6 4.4v2.6h2.6" />
                  <path d="M2.6 2.2h6l1.2 1.2M2.2 5.2v8.4h6.4" />
                </svg>
              </span>
              <span class="cb-text">
                <b>A brief for each of {{ plural(tasks.length, 'task') }}</b>
                <span>
                  A working document per row — what done looks like, the steps, the risks — for whoever
                  does that one task. Off by default: pick the rows you want on the goal page.
                </span>
                <em>{{ plural(tasks.length, 'turn') }} · up to {{ Math.min(BRIEF_PARALLEL, tasks.length) }} at a time</em>
              </span>
            </label>
          </div>

          <div v-if="refused" class="errbar" role="status">
            <b>Could not create the goal.</b>
            <p>{{ refused }}</p>
          </div>
        </div>

        <div class="mo-foot">
          <button class="btn" type="button" :disabled="creating" @click="editGoal">Edit the goal</button>
          <span class="sp"></span>
          <button class="btn" type="button" :disabled="creating" @click="adjustOpen = false">Cancel</button>
          <button class="btn btn-primary" type="button" :disabled="!canCreate" @click="create">
            {{ creating ? 'Creating…' : 'Create goal' }}<span class="btn-kbd">{{ draftKey }}</span>
          </button>
        </div>
      </div>
    </Teleport>

    <PromptEnhanceDialog
      :open="enhanceOpen"
      :seed="enhanceTarget === 'summary' ? draftSummary : sentence"
      :harness="harness"
      @close="enhanceOpen = false"
      @apply="applyEnhancement"
    />

    <GoalChatDrawer
      :open="chatOpen && step === 2"
      :workspace="hub.workspace"
      goal-id=""
      :plan="{ sentence, deadline, tasks, scope: effectiveScope.mode, entities: allowedEntities }"
      :default-entity="plannedBy"
      v-model:chats="chats"
      @close="chatOpen = false"
      @apply="applyProposal"
    />
  </div>
</template>
