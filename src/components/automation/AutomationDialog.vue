<script setup>
/**
 * New automation — one dialog, two branches (§2.3).
 *
 * The five fields are the whole object: a name, the entity the turn runs as, the
 * prompt that turn is sent, a reason to start it, and where the answer goes. The
 * reason is the only interesting one, and it is two dials plus a generated
 * sentence — never a cron field.
 *
 * `Esc`, the scrim and `.mo-x` all call the same `close()`, through the one
 * dismiss stack (`useDialogDismiss`); the picker inside pushes its own entry, so
 * one `Esc` closes the menu and the next closes the dialog. The form is not live:
 * nothing exists until `Create`, which is what the foot says.
 *
 * The entity field is the app's own picker (`PickMenu` with `icons="entity"`), not
 * a second one written here: an entity is a face everywhere, and a native select
 * or a bespoke menu would be a second identity for the same row.
 */
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import EmojiDrawer from '@/components/EmojiDrawer.vue'
import PickMenu from '@/components/PickMenu.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import ScheduleEditor from '@/components/automation/ScheduleEditor.vue'
import WebhookSection from '@/components/automation/WebhookSection.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { canFire, DEFAULT_TIME, NAME_MAX, timeZoneName, WEEKDAYS } from '@/lib/schedule'
import { hub } from '@/stores/hub'

const props = defineProps({
  workspace: { type: String, default: '' },
  /** a starting point from the empty state — prefill, never create */
  template: { type: Object, default: null },
  /** names already in use: the rotate confirmation asks a person to type one */
  taken: { type: Array, default: () => [] },
  /** the write, owned by the page so it can close this surface first (§F3). A
      function prop rather than an event: the dialog has to *await* it to know
      whether the form was refused, and `emit` returns nothing. */
  create: { type: Function, required: true },
})
const emit = defineEmits(['close', 'created'])

const seed = props.template
const allDays = WEEKDAYS.map((day) => day.n)
const seedDays = seed?.trigger?.days?.kind === 'weekly' ? [...seed.trigger.days.daysOfWeek] : allDays

const form = reactive({
  name: seed?.name || '',
  entity: seed?.entity || '',
  prompt: seed?.prompt || '',
  output: seed?.output || 'run_only',
  icon: seed?.icon || '📝',
  kind: seed?.trigger?.kind === 'webhook' ? 'webhook' : 'schedule',
  schedule: {
    time: seed?.trigger?.time?.kind === 'at' ? seed.trigger.time.time : DEFAULT_TIME,
    days: seedDays,
  },
  events: seed?.trigger?.events?.length ? [...seed.trigger.events] : ['pull_request.opened'],
})

const errors = reactive({ name: '', entity: '', prompt: '', time: '' })
const failure = ref('')
const busy = ref(false)
const touched = ref(false)
const nameEl = ref(null)
const comboEl = ref(null)
const sheet = ref(null)
const iconOpen = ref(false)
const iconDrawer = ref(null)
const iconButton = ref(null)

const name = computed(() => form.name.trim())
const duplicate = computed(
  () => Boolean(name.value) && props.taken.some((entry) => String(entry).toLowerCase() === name.value.toLowerCase()),
)
const scheduleTrigger = computed(() => ({
  kind: 'schedule',
  time: { kind: 'at', time: form.schedule.time },
  days:
    form.schedule.days.length === 7
      ? { kind: 'every' }
      : { kind: 'weekly', daysOfWeek: [...form.schedule.days] },
  tz: timeZoneName(),
}))
const trigger = computed(() =>
  form.kind === 'webhook'
    ? { kind: 'webhook', events: [...form.events] }
    : scheduleTrigger.value,
)

const nameOk = computed(() => Boolean(name.value) && name.value.length <= NAME_MAX && !duplicate.value)
const complete = computed(
  () =>
    nameOk.value &&
    Boolean(form.entity) &&
    Boolean(form.prompt.trim()) &&
    (form.kind === 'webhook' || canFire(scheduleTrigger.value)),
)

const entities = computed(() =>
  (hub.agents || []).map((agent) => ({
    id: agent.name,
    label: agent.name,
    meta: agent.harnessLabel || agent.runtime || '',
  })),
)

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
  errors.time = form.kind === 'webhook' || canFire(scheduleTrigger.value) ? '' : 'Pick a time it can fire at.'
  return !errors.name && !errors.entity && !errors.prompt && !errors.time
}

function firstInvalid() {
  if (errors.name) return nameEl.value
  if (errors.entity) return comboEl.value?.querySelector('.pickbtn')
  if (errors.prompt) return document.querySelector('.automation-dialog .slash-input')
  if (errors.time) return document.querySelector('.automation-dialog .time input')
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
  if (!seed) return Boolean(name.value || form.entity || form.prompt.trim())
  return (
    name.value !== seed.name ||
    form.entity !== seed.entity ||
    form.prompt !== seed.prompt ||
    form.schedule.time !== (seed.trigger?.time?.time || DEFAULT_TIME)
  )
})
const why = computed(() =>
  dirty.value ? 'Esc closes and nothing is kept · Create writes it' : 'Esc cancels · nothing exists until Create',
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
    /* the parent owns the write, so it can close this surface before the row
       settles into its sorted position (§F3) */
    const answer = await props.create({
      name: name.value,
      entity: form.entity,
      prompt: form.prompt,
      output: form.output,
      icon: form.icon,
      trigger: trigger.value,
      createdBy: hub.session?.name || '',
    })
    const created = (answer?.automations || []).find((row) => row.name === name.value) || null
    emit('created', created)
  } catch (problem) {
    /* A refused write keeps the dialog open and puts the message where the form
       is, never in the foot: the foot is a promise, not a place to report. */
    failure.value = problem?.message || 'The automation was not written.'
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
    >
      <header class="mo-head">
        <h2 id="automation-t">New automation</h2>
        <p>A saved turn with a reason to start it.</p>
        <button class="mo-x" type="button" aria-label="Close" @click="close">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <div v-if="failure" class="errbar" role="status">
          <div>
            <b>The automation was not written</b>
            <p>{{ failure }}</p>
          </div>
        </div>

        <div class="fld">
          <div class="fld-head">
            <label for="automation-name">Name <b>*</b></label>
            <!-- One emoji, chosen from the app's own drawer. It replaces a strip of
                 five fixed glyphs: the automation's icon is a face you recognise,
                 and the library behind it is the one the entity page already opens. -->
            <div class="iconpick">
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
              <div v-if="iconOpen" id="automation-icon" class="iconpick-pop">
                <EmojiDrawer
                  ref="iconDrawer"
                  label="Automation icon"
                  :model-value="form.icon"
                  @pick="chooseIcon"
                />
              </div>
            </div>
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
        </div>

        <div ref="comboEl" class="fld">
          <label>Entity <b>*</b></label>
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

        <div class="fld">
          <label for="automation-prompt">Prompt <b>*</b></label>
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
          </div>
          <span v-if="touched && errors.prompt" class="err" aria-live="polite">{{ errors.prompt }}</span>
          <span v-if="!errors.prompt || !touched" class="hint">
            Sent as the turn's first message. It has no memory of the last run except the files it wrote,
            which is why step 1 says <b>since the last run</b>.
          </span>
        </div>

        <div class="fld">
          <label>Starts on <b>*</b></label>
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

          <ScheduleEditor v-if="form.kind === 'schedule'" v-model="form.schedule" />
          <WebhookSection
            v-else
            v-model:events="form.events"
            :automation="null"
            :workspace="workspace"
          />
          <span v-if="touched && errors.time" class="err">{{ errors.time }}</span>
        </div>

        <div class="fld">
          <label>Output</label>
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
                <span>The prompt says where. The run row links to the file it wrote.</span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <footer class="mo-foot">
        <span class="why">{{ why }}</span>
        <button class="btn" type="button" :disabled="busy" @click="close">Cancel</button>
        <button class="btn btn-primary" type="button" :disabled="!complete || busy" @click="submit">
          {{ busy ? 'Creating…' : 'Create' }}
        </button>
      </footer>
    </div>
  </Teleport>
</template>
