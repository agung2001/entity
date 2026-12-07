<script setup>
/**
 * One task row — the unit the whole destination exists to serve (§2.3).
 *
 * It renders in five places: the draft step, the goal page, the backlog (with the
 * goal column, `.bt-row`'s grid), the calendar's agenda, and read-only. The tick
 * draws 13×13 and carries an `::after` inset so the *hit area* is 29×29 (47×47 at
 * ≤600); the drawn box never grows (§6.3).
 *
 * A row is read, not edited in place: the title is the door to the task's own
 * dialog (`TaskEditDialog`), which is where priority, effort, entity, date and
 * source live. Editing a cell in a table made the table a form and every control
 * a second copy of the dialog. That door is `editable` + `edit` in both shapes —
 * the table's and the agenda's `compact` one, because on a phone the agenda is
 * the only reading of the month there is.
 *
 * Read-only is `aria-disabled`, never absent: whether a task is done is
 * information, not an action. `.tmenu` is absent from the DOM when it is, because
 * a menu that can do nothing is a control that lies.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import EntityMark from '@/components/EntityMark.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { day, effortWord, numberOf, priorityMeaning, priorityWord, taskState } from '@/lib/goals'

const props = defineProps({
  task: { type: Object, required: true },
  editable: { type: Boolean, default: false },
  readonly: { type: Boolean, default: false },
  /** who owns the row when it is read-only, so the disabled tick can say so */
  readonlyOwner: { type: String, default: '' },
  /** the Done reading prints the day the row was ticked, not its due date */
  dateIsTicked: { type: Boolean, default: false },
  /** a task's brief is not every surface's business; Tasks turns it off */
  allowBrief: { type: Boolean, default: true },
  /** the backlog's extra Goal column */
  showGoal: { type: Boolean, default: false },
  goalTitle: { type: String, default: '' },
  /** the agenda's title + priority/goal subline, no token column */
  compact: { type: Boolean, default: false },
  /** the planner's two extra columns: who the job is for, and how big it is */
  showEntity: { type: Boolean, default: false },
  /** effort reads in the priority cell; the table keeps one column for both */
  showEffort: { type: Boolean, default: false },
  /** the table's own wide grid; a row with the backlog's columns is not wide */
  wide: { type: Boolean, default: false },
  /** the draft hides the source: every token there is the goal itself */
  showSource: { type: Boolean, default: true },
  /** a conversation needs a stored task; the goal page and Tasks both offer one */
  allowChat: { type: Boolean, default: false },
  /** on the draft, the box is a lock: a locked row cannot be edited or removed */
  lockable: { type: Boolean, default: false },
  /** on a stored goal, the menu pins the row; the lock survives reloads */
  pinnable: { type: Boolean, default: false },
  /** the goal page's batch column: one box per row, for writing several briefs */
  selectable: { type: Boolean, default: false },
  selected: { type: Boolean, default: false },
})
const emit = defineEmits(['tick', 'update', 'remove', 'chat', 'edit', 'lock', 'brief', 'write-brief', 'select'])

const menuOpen = ref(false)
/* The menu is teleported to <body> and positioned from its button: a row menu
   inside the plan card was clipped by the card's and the list's overflow, so
   the last rows' menus could not be clicked. Same rule as `PickMenu`: a popover
   is never a child of the row it belongs to. */
const menuBtn = ref(null)
const menuEl = ref(null)
const menuStyle = ref({})

function placeMenu() {
  const trigger = menuBtn.value
  const el = menuEl.value
  if (!trigger || !el) return
  const rect = trigger.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = 198
  const left = Math.min(Math.max(8, rect.right - width), vw - width - 8)
  menuStyle.value = { left: `${left}px`, top: '0px', width: `${width}px`, maxHeight: '320px' }
  const height = el.offsetHeight
  const below = vh - rect.bottom - 10
  const above = rect.top - 10
  const down = below >= Math.min(height, 220) || below >= above
  const maxHeight = Math.max(120, Math.min(260, down ? below : above))
  const shown = Math.min(height, maxHeight)
  menuStyle.value = {
    left: `${left}px`,
    top: `${down ? Math.min(rect.bottom + 6, vh - shown - 8) : Math.max(8, rect.top - shown - 6)}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`,
  }
}

function toggleMenu() {
  menuOpen.value = !menuOpen.value
  if (menuOpen.value) nextTick(placeMenu)
}

function onViewportChange() {
  if (menuOpen.value) placeMenu()
}

function onDocumentClick(event) {
  if (!menuOpen.value) return
  if (menuBtn.value?.contains(event.target) || menuEl.value?.contains(event.target)) return
  menuOpen.value = false
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})

const state = computed(() => {
  const found = taskState(props.task)
  return found === 'done' || found === 'overdue' ? found : undefined
})
const due = computed(() => {
  const found = taskState(props.task)
  return { late: found === 'overdue', soon: found === 'soon', none: found === 'none' }
})
/* `day('')` is an em dash, which is right for a goal's missing deadline but
   wrong for a task's date cell: §6 says the word, never `—`. */
const dateLabel = computed(() => {
  const value = props.dateIsTicked ? props.task.doneAt : props.task.date
  return value ? day(value) : 'no date'
})
const locked = computed(() => props.task.locked === true)
const number = computed(() => numberOf(props.task))
const editable = computed(() => props.editable && !props.readonly && !locked.value)
const tickLabel = computed(() => {
  if (props.lockable) {
    return `${locked.value ? 'Unlock' : 'Lock'} “${props.task.title || 'this task'}”${
      locked.value ? '' : ' — kept when you draft again'
    }`
  }
  if (props.readonly) {
    return props.readonlyOwner
      ? `Only ${props.readonlyOwner} can tick this`
      : `${props.task.title || 'This task'} — read only`
  }
  return `Mark “${props.task.title || 'this task'}” ${props.task.done ? 'not done' : 'done'}`
})

useDialogDismiss({
  active: () => menuOpen.value,
  close: () => {
    menuOpen.value = false
  },
})

/** The same box, two readings: on the goal it completes a task; on the draft it
    locks the row so a plan edit can leave it alone. */
function hit() {
  if (props.lockable) {
    emit('lock', !locked.value)
    return
  }
  if (props.readonly || props.task.done === undefined) return
  emit('tick', !props.task.done)
}
</script>

<template>
  <li
    class="task"
    :class="{
      'bt-row': showGoal,
      'task-compact': compact,
      'task-wide': wide || (!showGoal && (showEntity || showEffort)),
      'task-no-source': !showSource,
      'task-locked': locked,
    }"
    :data-state="state"
    :data-locked="locked ? '1' : undefined"
    :data-selected="selected ? '1' : undefined"
  >
    <!-- The batch box is its own control, not a second meaning on the tick: a
         tick is progress, a selection is which documents to buy. It sits before
         the tick so every grid column after it keeps its place. -->
    <input
      v-if="selectable"
      class="pick"
      type="checkbox"
      :checked="selected"
      :aria-label="`Select “${task.title || 'this task'}”`"
      @change="emit('select')"
    />
    <button
      class="chk"
      :class="{ 'chk-lock': lockable }"
      type="button"
      :role="lockable ? 'switch' : 'checkbox'"
      :aria-checked="lockable ? (locked ? 'true' : 'false') : task.done ? 'true' : 'false'"
      :aria-disabled="!lockable && readonly ? 'true' : undefined"
      :aria-label="tickLabel"
      @click="hit"
    >
      <svg v-if="lockable" class="lock-glyph" width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
        <path v-if="locked" d="M3.4 5.3V3.9a2.6 2.6 0 0 1 5.2 0v1.4" />
        <path v-else d="M3.4 5.3V3.9a2.6 2.6 0 0 1 4.9-1.3" />
        <rect x="2.2" y="5.3" width="7.6" height="5" rx="1" />
      </svg>
    </button>

    <template v-if="compact">
      <!-- The agenda is the only reading of the month on a phone, so a compact
           row's title is the same door a desktop row's is: the button exists
           only when `editable`, because a control that can do nothing lies. -->
      <button
        v-if="editable"
        class="tx"
        type="button"
        :title="task.title"
        :data-seq="number || undefined"
        :aria-label="`Edit “${task.title || 'this task'}”`"
        @click="emit('edit')"
      >
        <b>{{ task.title || 'Untitled task' }}</b>
        <span class="crumb">
          <span class="pri" :data-p="task.priority">{{ priorityWord(task.priority) }}</span>
          <template v-if="goalTitle"> · {{ goalTitle }}</template>
        </span>
      </button>
      <span v-else class="tx" :data-seq="number || undefined">
        <b>{{ task.title || 'Untitled task' }}</b>
        <span class="crumb">
          <span class="pri" :data-p="task.priority">{{ priorityWord(task.priority) }}</span>
          <template v-if="goalTitle"> · {{ goalTitle }}</template>
        </span>
      </span>
    </template>

    <template v-else>
      <span class="pri-wrap">
        <!-- the word alone is a scale with no definition; the title carries what
             skipping the row costs, which is the only thing the word means -->
        <span class="pri" :data-p="task.priority" :title="priorityMeaning(task.priority).when">{{ priorityWord(task.priority) }}</span>
        <span v-if="showEffort && task.effort" class="eff-in">{{ effortWord(task.effort) }}</span>
      </span>

      <button
        v-if="editable"
        class="tx"
        type="button"
        :title="task.title"
        :data-seq="number || undefined"
        :aria-label="`Edit “${task.title || 'this task'}”`"
        @click="emit('edit')"
      >
        <svg v-if="locked && pinnable" class="tlock" width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
          <path d="M3.4 5.3V3.9a2.6 2.6 0 0 1 5.2 0v1.4" />
          <rect x="2.2" y="5.3" width="7.6" height="5" rx="1" />
        </svg>
        {{ task.title || 'Untitled task' }}
      </button>
      <span v-else class="tx" :title="task.title" :data-seq="number || undefined">
        <svg v-if="locked && pinnable" class="tlock" width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
          <path d="M3.4 5.3V3.9a2.6 2.6 0 0 1 5.2 0v1.4" />
          <rect x="2.2" y="5.3" width="7.6" height="5" rx="1" />
        </svg>
        {{ task.title || 'Untitled task' }}
        <!-- read-only is information, not an absent control: the row still says
             why the tick cannot move -->
        <span
          v-if="readonly"
          class="ro"
          :title="readonlyOwner ? `Only ${readonlyOwner} can tick this` : 'Read only'"
        >read only</span>
      </span>

      <!-- Goal before Entity: the two columns the table's head names in that
           order, and the one row shape the tasks page reads. -->
      <span v-if="showGoal" class="gl" :title="goalTitle" :data-none="goalTitle ? undefined : '1'">{{ goalTitle || 'no goal' }}</span>

      <span v-if="showEntity" class="te" :title="task.entity || 'No entity assigned'">
        <EntityMark v-if="task.entity" mini animate :entity="task.entity" />
        <span class="l">{{ task.entity || '—' }}</span>
      </span>

      <span v-if="showSource" class="tk">
        <span v-if="task.token?.label" class="tok" :data-kind="task.token.kind" :title="task.token.label">
          <span class="l">{{ task.token.label }}</span>
        </span>
      </span>
    </template>

    <span
      class="tdate"
      :data-late="due.late ? '1' : undefined"
      :data-soon="due.soon ? '1' : undefined"
      :data-none="due.none ? '1' : undefined"
    >{{ dateLabel }}</span>

    <span v-if="!compact && !readonly && (!locked || pinnable)" class="tmenu-wrap">
      <!-- A row with a plan says so with a quiet mark, exactly the way the lock
           pin does: present draws, absent draws nothing. It is not a button —
           reading the detail is the menu's one verb, and two doors to the same
           free read would be two controls for one action. -->
      <span
        v-if="task.detail"
        class="tdetail"
        :title="`This row has a plan, written by ${task.detail.harness || 'a harness'}`"
      >detail</span>
      <button
        v-if="task.brief && allowBrief"
        class="tbrief-btn"
        type="button"
        :title="`Open the brief for “${task.title || 'this task'}”`"
        aria-label="Open brief"
        @click="emit('brief')"
      >
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
          <path d="M2.6 1.6h4.6l2.2 2.2v6.6H2.6z" />
          <path d="M7.2 1.6v2.2h2.2M4.2 6h3.6M4.2 8h2.6" />
        </svg>
      </button>
      <button
        v-if="pinnable"
        class="tlock-btn"
        type="button"
        :aria-pressed="locked ? 'true' : 'false'"
        :title="locked ? 'Unlock this task' : 'Lock this task — plan edits leave it alone'"
        :aria-label="locked ? 'Unlock this task' : 'Lock this task'"
        @click="emit('lock')"
      >
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
          <path v-if="locked" d="M3.4 5.3V3.9a2.6 2.6 0 0 1 5.2 0v1.4" />
          <path v-else d="M3.4 5.3V3.9a2.6 2.6 0 0 1 4.9-1.3" />
          <rect x="2.2" y="5.3" width="7.6" height="5" rx="1" />
        </svg>
      </button>
      <button
        ref="menuBtn"
        class="tmenu"
        type="button"
        aria-label="Task actions"
        aria-haspopup="menu"
        :aria-expanded="menuOpen ? 'true' : 'false'"
        @click="toggleMenu"
      >⋯</button>
    </span>

    <Teleport to="body">
      <span v-if="menuOpen" ref="menuEl" class="tmenu-pop" :style="menuStyle" role="menu">
        <button v-if="!locked" type="button" role="menuitem" @click="menuOpen = false; emit('edit')">
          Edit task
        </button>
        <!-- A read, not a turn: the plan is a document on the shelf, so this opens
             it in the app's one reader and spends nothing. Drawn only when there
             is a detail to read. -->
        <button
          v-if="task.detail"
          type="button"
          role="menuitem"
          @click="menuOpen = false; emit('detail')"
        >
          Read the detail
        </button>
        <button
          v-if="allowChat"
          type="button"
          role="menuitem"
          @click="menuOpen = false; emit('chat')"
        >
          {{ task.entity ? `Chat with ${task.entity}` : 'Chat about this task' }}
        </button>
        <!-- Two doors, because they are two verbs: reading is the artifact
             dialog (free), writing is a harness turn. A row with a brief gets
             both; a row without gets the one that makes a document. -->
        <button
          v-if="!compact && !readonly && allowBrief"
          type="button"
          role="menuitem"
          @click="menuOpen = false; task.brief ? emit('brief') : emit('write-brief')"
        >
          {{ task.brief ? 'Open brief' : 'Write a brief' }}
        </button>
        <button
          v-if="!compact && !readonly && allowBrief && task.brief"
          type="button"
          role="menuitem"
          @click="menuOpen = false; emit('write-brief')"
        >
          Write a new brief
        </button>
        <button
          v-if="pinnable"
          type="button"
          role="menuitem"
          @click="menuOpen = false; emit('lock')"
        >
          {{ locked ? 'Unlock task' : 'Lock task' }}
        </button>
        <button v-if="!locked" type="button" role="menuitem" @click="menuOpen = false; emit('remove')">
          Remove task
        </button>
      </span>
    </Teleport>
  </li>
</template>
