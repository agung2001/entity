<script setup>
/**
 * An automation's form — one dialog, two branches (§2.3), and **one surface for
 * both verbs**: the page's properties panel opens this on a record, the list opens
 * it empty, and the fields cannot drift into two ideas of an automation.
 *
 * The five fields are the whole object: a name, the entity the turn runs as, the
 * prompt that turn is sent, a reason to start it, and where the answer goes. The
 * reason is the only interesting one, and it is two dials plus a generated
 * sentence — never a cron field.
 *
 * `Esc`, the scrim and `.mo-x` all call the same `close()`, through the one
 * dismiss stack (`useDialogDismiss`); the picker inside pushes its own entry, so
 * one `Esc` closes the menu and the next closes the dialog. A create is not live:
 * nothing exists until the foot's verb, which is what the foot says. An edit is a
 * patch of the same fields, and the foot names the one thing it writes.
 *
 * The entity field is the app's own picker (`PickMenu` with `icons="entity"`), not
 * a second one written here: an entity is a face everywhere, and a native select
 * or a bespoke menu would be a second identity for the same row.
 */
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import EmojiDrawer from '@/components/EmojiDrawer.vue'
import PickMenu from '@/components/PickMenu.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import ScheduleEditor from '@/components/automation/ScheduleEditor.vue'
import WebhookSection from '@/components/automation/WebhookSection.vue'
import ModelInput from '@/components/ModelInput.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { call } from '@/composables/localBridge'
import { SAMPLES, samplePrefill } from '@/lib/automationSamples'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import {
  canFire,
  CATCH_UP_WINDOWS,
  dialsFromTrigger,
  NAME_MAX,
  normaliseTrigger,
  pastOnce,
  scheduleTrigger as triggerOfDials,
  timeZoneName,
} from '@/lib/schedule'
import { automations, entityChoices, loadPostAccounts } from '@/stores/automations'
import { autoSentence } from '@/lib/outbox'
import { activeWorkspace } from '@/stores/workspaces'
import { loadFleet, machineChoices } from '@/stores/fleet'
import { loadModels, harnesses } from '@/stores/harnesses'
import { hub } from '@/stores/hub'
import { projects } from '@/stores/projects'

const props = defineProps({
  workspace: { type: String, default: '' },
  /** a starting point from the empty state — prefill, never create */
  template: { type: Object, default: null },
  /** the record this form edits; `null` and the dialog creates one */
  automation: { type: Object, default: null },
  /** names already in use: the rotate confirmation asks a person to type one */
  taken: { type: Array, default: () => [] },
  /** the write, owned by the page so it can close this surface first (§F3). A
      function prop rather than an event: the dialog has to *await* it to know
      whether the form was refused, and `emit` returns nothing. */
  create: { type: Function, required: true },
  /** the same shape, for the record this dialog was opened on */
  update: { type: Function, default: null },
  /** prefill the owning project when created from a project page */
  project: { type: Object, default: null },
})
const emit = defineEmits(['close', 'created', 'saved'])

const editing = computed(() => Boolean(props?.automation))
/* The one record that seeds the form: a sample, or the automation being edited. A
   sample fills the five fields; the entity is the one it leaves alone, because a
   sample names a job and this workspace names who runs it. */
const seed = props?.automation || props?.template
const seedSchedule = dialsFromTrigger(seed?.trigger?.kind === 'schedule' ? seed.trigger : null)
const seedCanonical = seed?.trigger ? normaliseTrigger(seed.trigger) : null

/* No silent default (ENTITY-100). The roster is sorted by name, so `entities[0]`
   is whichever entity sorts first — not an answer anybody gave, and a field that
   already reads filled is a field nobody checks before `Create`. The one default
   left is the one that is not a choice: a workspace with a single entity. */
const onlyEntity = () => ((hub.agents || []).length === 1 ? String(hub.agents[0]?.name || '') : '')

const form = reactive({
  name: seed?.name || '',
  entity: seed?.entity || onlyEntity(),
  prompt: seed?.prompt || '',
  output: seed?.output || 'run_only',
  catchUp: seed?.catchUp !== false,
  catchUpWindow: seed?.catchUpWindow ?? 24,
  icon: seed?.icon || '📝',
  model: seed?.model || '',
  machine: seed?.machine || 'local',
  kind: seed?.trigger?.kind === 'webhook' ? 'webhook' : 'schedule',
  schedule: {
    repeat: seedSchedule.repeat,
    times: [...seedSchedule.times],
    days: [...seedSchedule.days],
    date: seedSchedule.date,
    anchor: seedSchedule.anchor || '',
    every: { ...seedSchedule.every },
  },
  events: seed?.trigger?.events?.length ? [...seed.trigger.events] : ['pull_request.opened'],
  /* Send a message (ENTITY-107 + Discord/Telegram): the connector and destination,
     and whether a person reviews it first. Review is the default; auto is the
     record's explicit opt-in. */
  post: {
    connector: seed?.post?.connector || 'threads',
    destination: seed?.post?.destination || seed?.post?.account || '',
    account: seed?.post?.account || '',
    mode: seed?.post?.mode === 'auto' ? 'auto' : 'review',
  },
  /* Who it is for (ENTITY-108): just me, or the workspace. A new record starts
     personal, so nothing changes for anybody who never picks; a sample that is a
     team's job (the weekly dashboard) starts as the workspace's. */
  scope: seed?.scope === 'shared' ? 'shared' : 'personal',
  /* Project-owned run (ENTITY-114): the project it reads and reports to, and the
     one pinned artifact path it rewrites when Output writes a page. */
  project: seed?.project || props?.project?.slug || '',
  projectArtifact: seed?.projectArtifact || '',
})

/* The facts of *The workspace* before the click (ENTITY-139): a live definition
   synced to every local runner, never executed by a server. */
const sharedFacts = computed(() => [
  { k: 'Runs on', v: 'each member’s machine — enable a local runner there' },
  { k: 'Synced', v: 'prompt and settings update every linked local runner automatically' },
  { k: 'Members', v: 'read and enable locally; you and admins edit; the token stays yours' },
  { k: 'Runs panel', v: 'each local runner keeps its own local run history' },
])

const errors = reactive({ name: '', entity: '', prompt: '', time: '', post: '' })
const failure = ref('')
const busy = ref(false)
const touched = ref(false)
const nameEl = ref(null)
const comboEl = ref(null)
const sheet = ref(null)
const iconOpen = ref(false)
const samplesOpen = ref(false)
const iconDrawer = ref(null)
const iconButton = ref(null)

const name = computed(() => form.name.trim())
/* `0` is any time, so it is a word and not `0 h`. The four values come from the
   one list the derivation reads, in the order a person reads them. */
const windows = CATCH_UP_WINDOWS.filter(Boolean).concat(0)
const windowWords = computed(() => (Number(form.catchUpWindow) === 0 ? 'any time' : `${form.catchUpWindow} h`))
const duplicate = computed(
  () =>
    Boolean(name.value) &&
    props.taken.some((entry) => String(entry).toLowerCase() === name.value.toLowerCase()),
)
const scheduleTrigger = computed(() =>
  triggerOfDials(
    form.schedule,
    /* an edit keeps the zone the record was made in: opening it from a laptop in
       another zone must not move its 07:00 (ENTITY-94) */
    editing.value ? props.automation?.trigger?.tz || timeZoneName() : timeZoneName(),
  ),
)
/* A once-trigger whose day and time are behind now is refused at Save — but only
   when this save changes them: a done record keeps its past date through a
   rename, which is what being done means. The store refuses the same way. */
const sameOnce = computed(() => {
  const was = normaliseTrigger(seed?.trigger)
  const now = normaliseTrigger(scheduleTrigger.value)
  return (
    editing.value &&
    was?.days?.kind === 'once' &&
    now?.days?.kind === 'once' &&
    was.days.date === now.days.date &&
    JSON.stringify(was.time?.times) === JSON.stringify(now.time?.times)
  )
})
const pastWords = computed(() =>
  form.kind === 'schedule' && !sameOnce.value ? pastOnce(scheduleTrigger.value) : '',
)
const trigger = computed(() =>
  form.kind === 'webhook'
    ? { kind: 'webhook', events: [...form.events] }
    : scheduleTrigger.value,
)

/* The rooms a message can go to, read when the Output first becomes a post: one
   list across Threads accounts, Discord channels and Telegram chats. A destination
   that cannot receive is drawn with its reason and cannot be picked. */
const postCap = computed(() => activeWorkspace.value?.autoPostCap || undefined)
const postChoices = ref(null)
const postChoicesError = ref('')
const postProblem = computed(() => {
  if (form.output !== 'post') return ''
  if (postChoices.value === null) return ''
  if (postChoicesError.value) return postChoicesError.value
  if (!postChoices.value.length) {
    return 'No destination yet — add a Discord channel on the Discord connector page, a Telegram chat on the Telegram connector page (or a Threads account), then come back.'
  }
  const selected = postChoices.value.find(
    (row) => row.connector === form.post.connector && row.destination === form.post.destination,
  )
  if (!selected) {
    return postChoices.value.some((row) => row.canPost)
      ? 'Pick a destination for this message.'
      : 'No destination can receive yet — fix the destination on its connector page first.'
  }
  return selected.canPost ? '' : `That destination cannot receive: ${selected.why}`
})
watch(
  () => form.output,
  async (output) => {
    if (output !== 'post' || postChoices.value) return
    try {
      const answer = await loadPostAccounts(props.workspace)
      const rows = Array.isArray(answer?.destinations)
        ? answer.destinations
        : (answer?.accounts || []).map((row) => ({
            connector: 'threads',
            destination: row.account,
            account: row.account,
            label: `@${row.account}`,
            kind: 'Threads account',
            canPost: row.canPost,
            why: row.why,
          }))
      postChoices.value = rows
      postChoicesError.value = ''
      const usable = rows.filter((row) => row.canPost)
      if (!form.post.destination && usable.length === 1) selectDestination(usable[0])
    } catch (problem) {
      postChoices.value = []
      postChoicesError.value = problem?.message || 'The destinations could not be read.'
    }
  },
  { immediate: true },
)

function selectDestination(row) {
  form.post.connector = row.connector || 'threads'
  form.post.destination = row.destination || row.account || ''
  form.post.account = row.connector === 'threads' ? row.destination || row.account || '' : ''
  errors.post = ''
}

const postReady = computed(
  () =>
    form.output !== 'post' ||
    Boolean(
      postChoices.value?.some(
        (row) =>
          row.connector === form.post.connector &&
          row.destination === form.post.destination &&
          row.canPost,
      ),
    ) ||
    /* an edit keeps the destination it saved while the list is still being read */
    (editing.value && postChoices.value === null && Boolean(form.post.destination)),
)

const destinationWord = computed(() => {
  const post = form.post
  const phrase = post.connector === 'threads' ? `@${post.account || post.destination}` : post.destination
  return `${post.connector === 'threads' ? 'Threads' : post.connector === 'discord' ? 'Discord' : 'Telegram'} · ${phrase}`
})

const nameOk = computed(() => Boolean(name.value) && name.value.length <= NAME_MAX && !duplicate.value)
const complete = computed(
  () =>
    nameOk.value &&
    Boolean(form.entity) &&
    Boolean(form.prompt.trim()) &&
    postReady.value &&
    (form.kind === 'webhook' || canFire(scheduleTrigger.value)),
)

/* The goal's own options, field for field — one list, shared with the page's edit. */
const entities = entityChoices
/* A record's own field is `''` for "this machine"; the picker names it `local`,
   which is how the fleet does (`src/stores/fleet.js`), and the write maps it back. */
const machines = computed(() =>
  machineChoices.value.map((entry) => ({ id: entry.remote ? entry.id : 'local', label: entry.label, meta: entry.meta })),
)
/* the machine field's list is the fleet's; a create that never opened it still
   reads the one entry the dialog can name without a probe */
loadFleet().catch(() => {})

/* Explicit context grants for a remote target. The list is names
   and hints only; secret values are typed into the main-process vault and never
   come back in a read. */
const remoteContext = ref(null)
const contextError = ref('')
const secretName = ref('')
const secretValue = ref('')
const contextBusy = ref(false)
const grantField = (kind) => ({ secret: 'secrets', token: 'tokens', oauth: 'oauth', mcp: 'mcp' })[kind]
const contextRows = computed(() => {
  const have = remoteContext.value?.available
  if (!have) return []
  return [
    ...(have.secrets || []).map((entry) => ({ key: `secret:${entry.name}`, kind: 'secret', id: entry.name, label: `${entry.name} ${entry.hint || ''}`.trim() })),
    ...(have.tokens || []).map((entry) => ({ key: `token:${entry.id}`, kind: 'token', id: entry.id, label: `${entry.label} ${entry.hint || ''}`.trim() })),
    ...(have.oauth || []).map((entry) => ({ key: `oauth:${entry.id}`, kind: 'oauth', id: entry.id, label: entry.label })),
    ...(have.mcp || []).map((entry) => ({ key: `mcp:${entry.id}`, kind: 'mcp', id: entry.id, label: entry.label })),
  ]
})
const isGranted = (entry) => Boolean(remoteContext.value?.grants?.[grantField(entry.kind)]?.includes(entry.id))
async function loadRemoteContext() {
  if (form.machine === 'local' || !props.workspace) {
    remoteContext.value = null
    return
  }
  contextError.value = ''
  try {
    remoteContext.value = await call('automations.runtimeContext', { workspace: props.workspace, alias: form.machine })
  } catch (problem) {
    remoteContext.value = null
    contextError.value = problem?.message || 'The context choices could not be read.'
  }
}
async function saveGrants(next) {
  contextBusy.value = true
  contextError.value = ''
  try {
    const answer = await call('automations.setRuntimeGrants', {
      workspace: props.workspace,
      alias: form.machine,
      grants: next,
    })
    if (remoteContext.value) remoteContext.value = { ...remoteContext.value, grants: answer?.grants || next }
  } catch (problem) {
    contextError.value = problem?.message || 'The context grant was not saved.'
  } finally {
    contextBusy.value = false
  }
}
function toggleGrant(entry, checked) {
  if (!remoteContext.value || contextBusy.value) return
  const field = grantField(entry.kind)
  const current = Array.isArray(remoteContext.value.grants?.[field]) ? remoteContext.value.grants[field] : []
  const next = {
    ...remoteContext.value.grants,
    [field]: checked ? [...new Set([...current, entry.id])] : current.filter((id) => id !== entry.id),
  }
  void saveGrants(next)
}
async function saveSecret() {
  if (contextBusy.value || !secretName.value.trim() || !secretValue.value.trim()) return
  contextBusy.value = true
  contextError.value = ''
  try {
    await call('automations.saveRuntimeSecret', { workspace: props.workspace, name: secretName.value.trim(), value: secretValue.value })
    secretName.value = ''
    secretValue.value = ''
    await loadRemoteContext()
  } catch (problem) {
    contextError.value = problem?.message || 'The runtime secret was not saved.'
  } finally {
    contextBusy.value = false
  }
}
watch(
  () => form.machine,
  () => {
    remoteContext.value = null
    loadRemoteContext().catch(() => {})
  },
  { immediate: true },
)
const harness = computed(
  () => hub.agents.find((entry) => entry.name === form.entity)?.harness || '',
)
const modelChoices = computed(() => harnesses.models[harness.value]?.models || [])
/* The suggestion list is a hint, not a whitelist: the harness keeps changing its
   models, and an edit must open with the one the record already carries. */
watch(harness, (id) => loadModels(id).catch(() => {}), { immediate: true })

/* The roster can land after the dialog opens; the single-entity default fills in
   then, and only while nobody has picked anything. */
watch(
  () => (hub.agents || []).length,
  () => {
    if (!form.entity) form.entity = onlyEntity()
  },
)

/** One key per field, from the catalog — the goal page's contract, kept here. */
const keys = {
  name: shortcutLabel('automation-name'),
  entity: shortcutLabel('automation-entity'),
  prompt: shortcutLabel('automation-prompt'),
  time: shortcutLabel('automation-time'),
  days: shortcutLabel('automation-days'),
  output: shortcutLabel('automation-output'),
  create: shortcutLabel('automation-create'),
}

/** A sample fills the form; the entity is the one field it leaves alone, because a
    sample names a job and this workspace names who runs it. */
function applySample(picked) {
  const sample = samplePrefill(picked)
  form.name = sample.name
  form.prompt = sample.prompt
  form.output = sample.output
  form.icon = sample.icon
  form.scope = sample.scope === 'shared' ? 'shared' : 'personal'
  if (sample.post) {
    form.post.mode = sample.post.mode === 'auto' ? 'auto' : 'review'
    form.post.connector = 'threads'
    form.post.destination = ''
    form.post.account = ''
  }
  form.kind = sample.trigger.kind === 'webhook' ? 'webhook' : 'schedule'
  if (sample.trigger.kind === 'webhook') {
    form.events = [...sample.trigger.events]
  } else {
    const dials = dialsFromTrigger(sample.trigger)
    form.schedule.repeat = dials.repeat
    form.schedule.times = [...dials.times]
    form.schedule.days = [...dials.days]
    form.schedule.date = dials.date
    form.schedule.anchor = dials.anchor || ''
    form.schedule.every = { ...dials.every }
  }
  samplesOpen.value = false
  nextTick(() => nameEl.value?.focus())
  if (touched.value) validate()
}

/** The composer offers *this* entity's skills and its mentions, so it needs the
    row, not a name. An entity still unpicked gets `{}` and an empty `/` menu. */
const agent = computed(() => hub.agents.find((entry) => entry.name === form.entity) || {})

function validate() {
  errors.name = !name.value
    ? 'Give it a name — it is what the rotate confirmation asks a person to type.'
    : duplicate.value
      ? `An automation called “${name.value}” already exists. Two of them would make that check meaningless.`
      : name.value.length > NAME_MAX
        ? `A name is ${NAME_MAX} characters at most.`
        : ''
  errors.entity = form.entity ? '' : 'Pick the entity this turn runs as.'
  errors.prompt = form.prompt.trim() ? '' : 'Write the prompt — it is the whole turn.'
  errors.time =
    form.kind === 'webhook'
      ? ''
      : !canFire(scheduleTrigger.value)
        ? form.schedule.repeat === 'once'
          ? 'Pick the date it fires on.'
          : form.schedule.repeat === 'interval'
            ? 'Pick an interval — from 15 minutes up to 365 days, or every 2 weeks, every month, and so on.'
            : 'Pick a time it can fire at.'
        : pastWords.value
  errors.post = form.output === 'post' ? postProblem.value || (postReady.value ? '' : 'Pick a destination for this message.') : ''
  return !errors.name && !errors.entity && !errors.prompt && !errors.time && !errors.post
}

function firstInvalid() {
  if (errors.name) return nameEl.value
  if (errors.entity) return comboEl.value?.querySelector('.pickbtn')
  if (errors.prompt) return document.querySelector('.automation-dialog .slash-input')
  if (errors.post) return document.querySelector('.automation-dialog .post-dest')
  if (errors.time) {
    return (
      (form.schedule.repeat === 'once' &&
        document.querySelector('.automation-dialog .sched input[type="date"]')) ||
      document.querySelector('.automation-dialog .time input, .automation-dialog .every-val')
    )
  }
  return null
}

/** A dirty form is still one `Esc` — nothing is written, and the foot says so in
    words rather than leaving the member to guess. */
/** `blur` does not bubble, so the composer's own edits are where a touched form
    re-checks: a gap you have just filled stops shouting before you submit. */
function onPrompt(value) {
  form.prompt = value
  if (touched.value) validate()
}

const dirty = computed(() => {
  if (editing.value) {
    const now = trigger.value
    return (
      name.value !== seed.name ||
      form.entity !== seed.entity ||
      form.prompt !== seed.prompt ||
      form.output !== seed.output ||
      form.post.connector !== (seed.post?.connector || 'threads') ||
      form.post.destination !== (seed.post?.destination || seed.post?.account || '') ||
      form.post.account !== (seed.post?.account || '') ||
      form.post.mode !== (seed.post?.mode || 'review') ||
      form.scope !== (seed.scope === 'shared' ? 'shared' : 'personal') ||
      form.icon !== seed.icon ||
      form.model !== (seed.model || '') ||
      form.machine !== (seed.machine || 'local') ||
      form.catchUp !== (seed.catchUp !== false) ||
      Number(form.catchUpWindow) !== (Number(seed.catchUpWindow) || 24) ||
      now.kind !== seed.trigger?.kind ||
      (now.kind === 'schedule' &&
        JSON.stringify(normaliseTrigger(now)) !== JSON.stringify(seedCanonical))
    )
  }
  if (!seed) return Boolean(name.value || form.entity || form.prompt.trim() || form.scope === 'shared' || form.machine !== 'local')
  return (
    name.value !== seed.name ||
    form.entity !== seed.entity ||
    form.prompt !== seed.prompt ||
    JSON.stringify(form.schedule) !== JSON.stringify(seedSchedule)
  )
})
const why = computed(() =>
  editing.value
    ? dirty.value
      ? 'Esc closes and nothing is kept · Save writes these fields'
      : 'Esc closes · nothing changed yet'
    : dirty.value
      ? 'Esc closes and nothing is kept · Create writes it'
      : 'Esc cancels · nothing exists until Create',
)

async function submit() {
  touched.value = true
  failure.value = ''
  if (!validate()) {
    nextTick(() => firstInvalid()?.focus())
    return
  }
  busy.value = true
  try {
    /* One payload, both verbs: a create carries every field, an edit is the same
       fields through `automations.update`. `machine` is written by both doors,
       with '' meaning this desktop. */
    const payload = {
      name: name.value,
      entity: form.entity,
      prompt: form.prompt,
      output: form.output,
      scope: form.scope,
      machine: form.machine === 'local' ? '' : form.machine,
      /* kept when the Output moves away, so switching back restores the destination */
      ...(form.post.connector === 'threads'
        ? form.post.account
          ? { post: { account: form.post.account, mode: form.post.mode } }
          : {}
        : form.post.destination
          ? { post: { connector: form.post.connector, destination: form.post.destination, mode: form.post.mode } }
          : {}),
      catchUp: form.catchUp,
      catchUpWindow: Number(form.catchUpWindow),
      icon: form.icon,
      model: form.model,
      project: form.project || '',
      ...(form.projectArtifact ? { projectArtifact: form.projectArtifact } : {}),
      trigger: trigger.value,
    }
    /* the parent owns the write, so it can close this surface before the row
       settles into its sorted position (§F3) */
    if (editing.value) {
      const answer = await props.update?.(payload)
      const rows = Array.isArray(answer?.automations) ? answer.automations : []
      const saved =
        rows.find((row) => row.id === seed.id) ||
        /* Moving a shared definition back to Just me on a machine that runs it
           detaches its local runner, whose id is not the definition's id. */
        rows.find((row) => row.scope !== 'shared' && !row.sourceId && row.name === name.value) ||
        null
      emit('saved', saved)
    } else {
      const answer = await props.create({
        ...payload,
        createdBy: hub.session?.name || '',
      })
      const created = (answer?.automations || []).find((row) => row.name === name.value) || null
      emit('created', created)
    }
  } catch (problem) {
    /* A refused write keeps the dialog open and puts the message where the form
       is, never in the foot: the foot is a promise, not a place to report. */
    failure.value =
      problem?.message || (editing.value ? 'Those changes were not saved.' : 'The automation was not written.')
  } finally {
    busy.value = false
  }
}

const close = () => {
  if (!busy.value) emit('close')
}

/**
 * The focus trap. `Tab` wraps inside the sheet instead of walking out into the page
 * behind it: twenty controls and a scrim is exactly the case where a stray `Tab`
 * lands on a button nobody can see. The ends are enough — the browser keeps the
 * order in between, and the picker's own menu is a separate surface on top.
 */
/** A digit per field, so a form of five sections is walkable without the mouse.
    The same catalog the labels render, so a key and its hint cannot drift. */
function onFieldKey(event) {
  if (matchesShortcut('automation-create', event)) {
    event.preventDefault()
    event.stopPropagation()
    if (complete.value && !busy.value && !editing.value) submit()
    return
  }
  const target =
    (matchesShortcut('automation-name', event) && nameEl.value) ||
    (matchesShortcut('automation-entity', event) && comboEl.value?.querySelector('.pickbtn')) ||
    (matchesShortcut('automation-prompt', event) && sheet.value?.querySelector('.slash-input')) ||
    (matchesShortcut('automation-time', event) &&
      form.kind === 'schedule' &&
      sheet.value?.querySelector('.time input, .every-val')) ||
    (matchesShortcut('automation-days', event) &&
      form.kind === 'schedule' &&
      sheet.value?.querySelector('.sched .day, .sched input[type="date"]')) ||
    (matchesShortcut('automation-output', event) && sheet.value?.querySelector('.radio[aria-checked="true"]')) ||
    null
  if (!target) return
  event.preventDefault()
  event.stopPropagation()
  target.focus?.()
}

function onTab(event) {
  if (event.key !== 'Tab' || !sheet.value) return
  const items = [...sheet.value.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((el) => el.offsetParent !== null)
  if (!items.length) return
  const first = items[0]
  const last = items[items.length - 1]
  if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  }
}

useDialogDismiss({ active: () => true, close, guard: () => busy.value })

/* The emoji drawer is its own surface: one Esc closes the drawer, the next closes
   the dialog — the same order the entity picker keeps. */
useDialogDismiss({
  active: () => iconOpen.value,
  close: () => {
    iconOpen.value = false
    iconButton.value?.focus?.()
  },
})

function toggleIcons() {
  iconOpen.value = !iconOpen.value
  if (iconOpen.value) nextTick(() => iconDrawer.value?.focus?.())
}

function chooseIcon(item) {
  form.icon = item?.glyph || form.icon
  iconOpen.value = false
}

/** A record written before the emoji picker holds a `NavIcon` key; the tile still
    knows how to draw it, and the button says what it is. */
const iconLabel = computed(() => (form.icon === 'news' ? 'Icon' : `Icon ${form.icon}`))

onMounted(() =>
  nextTick(() => {
    if (seed?.name) comboEl.value?.querySelector('.pickbtn')?.focus()
    else nameEl.value?.focus()
  }),
)
</script>

<template>
  <Teleport to="body">
    <div class="scrim scrim-dialog" data-open="1" @click="close" />
    <div
      ref="sheet"
      class="modal automation-dialog"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="automation-t"
      @keydown="onTab"
      @keydown.capture="onFieldKey"
    >
      <header class="mo-head">
        <h2 id="automation-t">{{ editing ? 'Edit automation' : 'New automation' }}</h2>
        <p>{{ editing ? 'One save writes every field on this sheet.' : 'A saved turn with a reason to start it.' }}</p>
        <button class="x mo-x" type="button" aria-label="Close" @click="close">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <!-- A bar, not a sentence with a link glued to the end: the door to the six
             starting points is a control with its own row, so the subtitle stays one
             clean line and the affordance is where a person looks for one. -->
        <!-- The samples are the empty form's starting points; a record already has
             every field, so the bar would be a second thing to read on an edit. -->
        <div v-if="!editing" class="samples-bar">
          <button
            class="btn btn-sm"
            type="button"
            :aria-expanded="samplesOpen ? 'true' : 'false'"
            aria-controls="automation-samples"
            @click="samplesOpen = !samplesOpen"
          >
            {{ samplesOpen ? 'Hide the samples' : 'Load from a sample' }}
          </button>
          <span class="samples-bar-h">
            {{ SAMPLES.length }} saved turns — work items, a Threads post, a run once, a team dashboard among them. Pick one and edit every word before it exists.
          </span>
        </div>

        <div v-if="samplesOpen" id="automation-samples" class="samples-panel">
          <p class="samples-h">
            {{ SAMPLES.length }} starting points <span>· each is a prompt somebody already writes by hand</span>
          </p>
          <button
            v-for="(sample, index) in SAMPLES"
            :key="sample.name"
            class="sample"
            type="button"
            @click="applySample(sample)"
          >
            <span class="sample-mk">{{ String(index + 1).padStart(2, '0') }}</span>
            <span class="sample-b">
              <b>{{ sample.name }}</b>
              <span>{{ sample.summary }}</span>
              <span class="uses">{{ sample.uses }}</span>
            </span>
            <span class="sample-go">Use</span>
          </button>
        </div>

        <div v-if="failure" class="errbar" role="status">
          <div>
            <b>{{ editing ? 'Those changes were not saved' : 'The automation was not written' }}</b>
            <p>{{ failure }}</p>
          </div>
        </div>

        <div class="fld">
          <div class="fld-head">
            <label for="automation-name">Name <b>*</b> <kbd class="fld-key">{{ keys.name }}</kbd></label>
            <!-- One emoji, chosen from the app's own drawer. It replaces a strip of
                 five fixed glyphs: the automation's icon is a face you recognise,
                 and the library behind it is the one the entity page already opens. -->
            <button
              ref="iconButton"
              class="iconpick-b"
              type="button"
              :aria-expanded="iconOpen ? 'true' : 'false'"
              aria-controls="automation-icon"
              :aria-label="iconLabel"
              :title="'Row icon — the emoji drawer'"
              @click="toggleIcons"
            >
              <AutomationIcon :icon="form.icon" />
            </button>
          </div>
          <input
            id="automation-name"
            ref="nameEl"
            v-model="form.name"
            class="acct-input"
            type="text"
            autocomplete="off"
            :maxlength="NAME_MAX"
            :aria-invalid="touched && errors.name ? 'true' : undefined"
            @blur="touched && validate()"
          />
          <span v-if="touched && errors.name" class="err">{{ errors.name }}</span>
          <span v-else class="hint">
            The row's first line. Changes freely; the runs it already made keep their ids.
          </span>

          <!-- The drawer expands **in the flow**, under its field, the way the entity
               page's does. A popover here would sit exactly on the Name input — two
               rounded fields a pixel apart read as two inputs, which is what it looked
               like before. -->
          <div v-if="iconOpen" id="automation-icon" class="iconpick-panel">
            <p class="iconpick-h">
              Row icon <span>· the emoji the list, the month and the agenda draw</span>
            </p>
            <EmojiDrawer
              ref="iconDrawer"
              label="Automation icon"
              :model-value="form.icon"
              @pick="chooseIcon"
            />
          </div>
        </div>

        <div class="fld automation-project">
          <label for="automation-project">Project <span class="hint">optional</span></label>
          <select id="automation-project" v-model="form.project" class="acct-input">
            <option value="">No project — a loose automation</option>
            <option
              v-for="item in (projects.items || []).filter((row) => row.status !== 'archived' || row.slug === form.project)"
              :key="item.slug"
              :value="item.slug"
            >{{ item.emoji }} {{ item.name }}</option>
          </select>
          <span class="hint">A project run reads that project's brief, context and memory, and rewrites its one pinned artifact.</span>
        </div>

        <div ref="comboEl" class="fld">
          <label>Entity <b>*</b> <kbd class="fld-key">{{ keys.entity }}</kbd></label>
          <!-- `field-select` is the app's searchable select (the goal's "Planned by"):
               the same component, the same border, the same full width. -->
          <PickMenu
            v-model="form.entity"
            class="field-select"
            head="Entity"
            icons="entity"
            :options="entities"
            :invalid="touched && Boolean(errors.entity)"
          />
          <span v-if="touched && errors.entity" class="err">{{ errors.entity }}</span>
          <span v-else class="hint">
            The turn runs in this entity's own directory, with its own instructions.
          </span>
        </div>

        <!-- The two fields the properties panel used to keep to itself. An override
             is the one part of the turn an automation owns; the harness and its
             instructions stay the entity's, so empty is the honest default. -->
        <div class="fld">
          <label>Model</label>
          <ModelInput v-model="form.model" :options="modelChoices" label="Model" />
          <span class="hint">Empty means the entity's own model.</span>
        </div>

        <div class="fld">
          <label>Machine</label>
          <PickMenu v-model="form.machine" class="field-select" head="Machine" icons="machine" :options="machines" />
          <span class="hint">
            {{
              form.machine === 'local'
                ? 'This machine starts the run when Entity is open.'
                : `Runs on ${form.machine} with its own clock and pulls results back when this machine reconnects.`
            }}
          </span>
        </div>

        <div v-if="form.machine !== 'local'" class="fld">
          <label>Context on {{ form.machine }}</label>
          <span class="hint">
            Only ticked items travel to {{ form.machine }}; applied on the next deploy, sync, or Run now.
            Credentials stay in the main process and are written to the target vault (0600). Saved secrets are exposed on the target as ENTITY_RUNTIME_SECRET_NAME.
          </span>
          <div v-if="contextError" class="err">{{ contextError }}</div>
          <template v-if="remoteContext">
            <label v-for="entry in contextRows" :key="entry.key">
              <input
                type="checkbox"
                :checked="isGranted(entry)"
                :disabled="contextBusy"
                @change="toggleGrant(entry, $event.target.checked)"
              />
              {{ entry.label }}
              <span class="hint">{{ entry.kind }}</span>
            </label>
            <div v-if="!contextRows.length" class="hint">
              No local connector tokens, OAuth accounts, MCP servers or runtime secrets yet.
            </div>
            <div class="hint">
              <input v-model="secretName" placeholder="secret_name" :disabled="contextBusy" />
              <input v-model="secretValue" type="password" placeholder="value" :disabled="contextBusy" />
              <button class="btn btn-sm" type="button" :disabled="contextBusy || !secretName.trim() || !secretValue.trim()" @click="saveSecret">
                Save secret
              </button>
            </div>
          </template>
          <span v-else class="hint">Reading local context…</span>
        </div>

        <div class="fld">
          <label for="automation-prompt">Prompt <b>*</b> <kbd class="fld-key">{{ keys.prompt }}</kbd></label>
          <!-- The thread composer, not a textarea: `/` inserts this entity's skill and
               `@` a mention, and both survive into the run — `runner.start` resolves
               them before a run id is spent. The box is the host's job (§DESIGN). -->
          <div class="cm cm-composer" :data-state="touched && errors.prompt ? 'error' : undefined">
            <SlashComposer
              id="automation-prompt"
              :agent="agent"
              :draft="form.prompt"
              :show-send="false"
              :show-attach="false"
              :show-enhance="false"
              machine="local"
              base-dir=""
              label="Automation prompt — / for a skill, @ to mention"
              placeholder="What this turn should do, in order — / skills · @ mentions"
              @update:draft="onPrompt"
            />
            <div class="cm-acts">
              <span class="cm-hint" :class="{ danger: touched && errors.prompt }">
                {{
                  touched && errors.prompt
                    ? errors.prompt
                    : 'Sent as the turn’s first message — / skills and @ mentions become tokens in it.'
                }}
              </span>
            </div>
          </div>
        </div>

        <div class="fld">
          <label>
            Starts on <b>*</b>
            <kbd v-if="form.kind === 'schedule'" class="fld-key">{{ keys.time }}</kbd>
            <kbd v-if="form.kind === 'schedule'" class="fld-key">{{ keys.days }}</kbd>
          </label>
          <div class="kinds" role="group" aria-label="Trigger kind">
            <button class="kind" type="button" :aria-pressed="form.kind === 'schedule' ? 'true' : 'false'" @click="form.kind = 'schedule'">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                <circle cx="8" cy="8" r="5.6" />
                <path d="M8 4.9V8l2.2 1.6" />
              </svg>
              A schedule
            </button>
            <button class="kind" type="button" :aria-pressed="form.kind === 'webhook' ? 'true' : 'false'" @click="form.kind = 'webhook'">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                <path d="M6.2 4.4L3 7.6l3.2 3.2M9.8 4.4L13 7.6l-3.2 3.2" />
              </svg>
              A webhook
            </button>
          </div>

          <ScheduleEditor v-if="form.kind === 'schedule'" v-model="form.schedule" :tz="scheduleTrigger.tz" />
          <WebhookSection
            v-else
            v-model:events="form.events"
            :automation="null"
            :workspace="workspace"
          />
          <span v-if="touched && errors.time" class="err">{{ errors.time }}</span>
        </div>

        <div class="fld">
          <label>Who it is for</label>
          <div class="radios" role="radiogroup" aria-label="Who it is for">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.scope === 'personal' ? 'true' : 'false'"
              @click="form.scope = 'personal'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Just me</b>
                <span>It lives and fires on this machine; its output lands on your own shelf.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.scope === 'shared' ? 'true' : 'false'"
              @click="form.scope = 'shared'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>The workspace</b>
                <span>A synced definition the team can enable on their own machines — prompt and settings stay in sync, execution stays local.</span>
              </span>
            </button>
          </div>
          <ul v-if="form.scope === 'shared'" class="confirm-list">
            <li v-for="fact in sharedFacts" :key="fact.k">
              <b>{{ fact.k }}</b>
              <span>{{ fact.v }}</span>
            </li>
          </ul>
        </div>

        <div class="fld">
          <label>Output <kbd class="fld-key">{{ keys.output }}</kbd></label>
          <div class="radios" role="radiogroup" aria-label="Output">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'run_only' ? 'true' : 'false'"
              @click="form.output = 'run_only'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Run only</b>
                <span>The run row lands in the entity's history and nowhere else.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'artifact' ? 'true' : 'false'"
              @click="form.output = 'artifact'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Write an artifact</b>
                <span>The prompt says where. The page is written as HTML — the shelf reads Markdown as source.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'items' ? 'true' : 'false'"
              @click="form.output = 'items'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Write a report with work items</b>
                <span>
                  The same HTML page, with a work-items block Entity adds to the instructions — never to your prompt.
                  A run that names its items gets a Dispatch button.
                </span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'post' ? 'true' : 'false'"
              @click="form.output = 'post'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Send a message</b>
                <span>
                  The run writes the message (or a short chain) into its page; Entity checks every part and sends it to a Threads account,
                  Discord channel or Telegram chat — the model never does.
                </span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'dashboard' ? 'true' : 'false'"
              @click="form.output = 'dashboard'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Dashboard</b>
                <span>
                  The run writes only the numbers; Entity draws the tiles, the charts and the on/off track. The targets
                  are lines in your prompt — there is no KPI sheet to fill in.
                </span>
              </span>
            </button>
          </div>
        </div>

        <!-- Send a message: the destination across Threads, Discord and Telegram,
             then who presses Send. A destination that cannot receive is drawn with
             its reason and is not pickable. -->
        <div v-if="form.output === 'post'" class="fld">
          <label>Send to</label>
          <p v-if="postChoices === null" class="under-card">Reading the destinations on this machine…</p>
          <p v-else-if="postChoicesError" class="under-card">{{ postChoicesError }}</p>
          <p v-else-if="!postChoices.length" class="under-card">
            No destination yet — add a Discord channel on the Discord connector page, a Telegram chat on the Telegram connector page (or a Threads account), then come back.
          </p>
          <div v-else class="radios post-dest" role="radiogroup" aria-label="Send to">
            <button
              v-for="row in postChoices"
              :key="`${row.connector}:${row.destination}`"
              class="radio"
              type="button"
              role="radio"
              :disabled="!row.canPost"
              :aria-checked="form.post.connector === row.connector && form.post.destination === row.destination ? 'true' : 'false'"
              @click="selectDestination(row)"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>{{ row.label }} <span class="mono">· {{ row.connector === 'threads' ? 'Threads' : row.connector === 'discord' ? 'Discord' : 'Telegram' }}</span></b>
                <span>{{ row.canPost ? `Can send — ${row.kind}` : `Cannot send: ${row.why}` }}</span>
              </span>
            </button>
          </div>
          <p v-if="postProblem && postChoices && postChoices.length" class="confirm-error" role="alert">{{ postProblem }}</p>
        </div>
        <div v-if="form.output === 'post'" class="fld">
          <label>Before it sends</label>
          <div class="radios" role="radiogroup" aria-label="Before it sends">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.post.mode === 'review' ? 'true' : 'false'"
              @click="form.post.mode = 'review'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Review first</b>
                <span>Each draft waits in the Outbox on this automation's page. Send is a button.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.post.mode === 'auto' ? 'true' : 'false'"
              @click="form.post.mode = 'auto'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Send automatically</b>
                <span>Entity sends right after a run that finishes ok, through the same send.</span>
              </span>
            </button>
          </div>
          <div v-if="form.post.mode === 'auto'" class="cx-said">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
              <path d="M8 2.2l5.6 10H2.4z" />
              <path d="M8 6.6v2.6M8 10.9v.1" />
            </svg>
            <p><b>No review.</b> {{ autoSentence(form.post.connector === 'threads' ? form.post.account : form.post.destination, postCap, form.post.connector) }}</p>
          </div>
        </div>

        <div class="fld">
          <label>If a firing is missed</label>
          <div class="radios" role="radiogroup" aria-label="If a firing is missed">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.catchUp ? 'true' : 'false'"
              @click="form.catchUp = true"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Catch up</b>
                <span>Runs the most recent missed firing once, as soon as the machine is free.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.catchUp ? 'false' : 'true'"
              @click="form.catchUp = false"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Skip</b>
                <span>A missed firing stays missed. The next one runs on the clock.</span>
              </span>
            </button>
          </div>
          <p class="under-card">
            Only if the firing is under
            <select v-model.number="form.catchUpWindow" class="win-sel" aria-label="Catch-up window">
              <option v-for="hours in windows" :key="hours" :value="hours">
                {{ hours === 0 ? 'any time' : `${hours} h` }}
              </option>
            </select>
            old — older ones stay in Missed.
          </p>
          <div class="cx-said">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
              <circle cx="8" cy="8" r="5.6" />
              <path d="M8 4.9V8l2.2 1.6" />
            </svg>
            <p>
              <b>A missed firing</b> runs once, when the machine is free —
              {{ form.catchUpWindow ? `skipped if older than ${windowWords}.` : 'however old it is.' }}
            </p>
          </div>
        </div>
      </div>

      <footer class="mo-foot">
        <span class="why">{{ why }}</span>
        <button class="btn" type="button" :disabled="busy" @click="close">Cancel</button>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="!complete || busy"
          :title="editing ? 'Save' : `Create (${keys.create})`"
          @click="submit"
        >
          <template v-if="editing">{{ busy ? 'Saving…' : 'Save' }}</template>
          <template v-else>{{ busy ? 'Creating…' : 'Create' }} <kbd class="btn-kbd">{{ keys.create }}</kbd></template>
        </button>
      </footer>
    </div>
  </Teleport>
</template>
