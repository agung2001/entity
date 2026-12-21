<script setup>
/**
 * One automation, as a row you scan (ENTITY-120).
 *
 * The row states its status once, as a fact in the Next or Last cell — never
 * as a tag column. Its second line is `<rule> · <output>`; the creator belongs
 * to the record. Everything is derived from the one record: the trigger line,
 * the next firing, the last run.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import EntityMark from '@/components/EntityMark.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import {
  anchorOf,
  clockOf,
  gap,
  lastRunText,
  nextRuns,
  outputWord,
  statusOf,
  triggerLine,
} from '@/lib/schedule'
import { automations, isLocalRunner, isShared, rightsOf } from '@/stores/automations'

const props = defineProps({
  automation: { type: Object, required: true },
  workspace: { type: String, default: '' },
  /** just created: it settles into its sorted position, 180 ms (§6.2) */
  fresh: { type: Boolean, default: false },
})
const emit = defineEmits(['action'])

const open = ref(false)
const menu = ref(null)
const button = ref(null)
const style = ref({})
const now = new Date()

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short' })
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

const status = computed(() => statusOf(props.automation, now))
const archived = computed(() => props.automation.status === 'archived')
const shared = computed(() => isShared(props.automation))
const localRunner = computed(() => isLocalRunner(props.automation))
const sourceMissing = computed(() => Boolean(props.automation.sourceMissing))
const can = computed(() => rightsOf(props.automation))
const assignedToMe = computed(() => {
  const email = String(automations.actor?.email || '').toLowerCase()
  if (!email) return false
  return (props.automation.assignees || []).some((entry) => String(entry?.email || '').toLowerCase() === email)
})

/** `<rule> · <output>` — the second line that differs row to row. */
const subtitle = computed(() => {
  const line = triggerLine(props.automation, now)
  const rule = [line.when, line.time].filter(Boolean).join(' ')
  const output = outputWord(props.automation.output, props.automation.post?.connector || 'threads')
  return `${rule} · ${output}`
})

/** The Next cell: due date, or the reason it cannot be due. */
const next = computed(() => {
  const row = props.automation
  if (row.scope === 'shared') {
    const n = row.assignees?.length || 0
    return {
      text: assignedToMe.value ? 'Assigned to you' : n ? `${n} assigned` : 'Workspace library',
      sub: 'enable locally to run',
      late: false,
    }
  }
  if (row.sourceMissing) return { text: 'source removed', sub: 'not firing', late: true }
  if (row.blocked) return { text: 'needs a machine', sub: '', late: true }
  if (row.status === 'paused') return { text: 'paused', sub: '', late: true }
  if (row.status === 'archived') return { text: 'archived', sub: '', late: true }
  if (status.value === 'done') return { text: 'done', sub: 'ran once', late: false }
  if (row.trigger?.kind === 'webhook') {
    const events = row.trigger.events || []
    return { text: 'On an event', sub: events[0] || 'webhook', late: false }
  }
  const runs = nextRuns(row.trigger, { from: now, anchor: anchorOf(row) })
  if (!runs.length) {
    return { text: status.value === 'missed' ? 'missed' : 'no next firing', sub: '', late: status.value === 'missed' }
  }
  const when = new Date(runs[0])
  return { text: DAY.format(when), sub: `${clockOf(when)} · ${gap(now, when)}`, late: false }
})

/** The Last cell: the result, or the missed promise in `--late`. */
const last = computed(() => {
  const row = props.automation
  if (row.scope === 'shared') {
    return { when: '—', detail: 'workspace definition', late: false, caught: false }
  }
  if (row.sourceMissing) {
    const run = row.lastRun
    return { when: run?.at ? lastRunText(row, now).when : '—', detail: run?.at ? lastRunText(row, now).detail : 'definition removed', late: true, caught: false }
  }
  const base = lastRunText(row, now)
  if (row.blocked) {
    const run = row.lastRun
    if (!run?.at) return { when: '—', detail: 'never ran', late: false, caught: false }
    const at = new Date(run.at)
    const days = Math.round(
      (new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000,
    )
    const when =
      days <= 0
        ? `Today ${clockOf(at)}`
        : days <= 6
          ? `${WEEKDAY.format(at)} ${clockOf(at)}`
          : `${DAY_MONTH.format(at)} ${clockOf(at)}`
    return {
      when,
      detail: run.ok === false ? 'failed' : `ok · ${Math.round((Number(run.ms) || 0) / 1000)} s`,
      late: run.ok === false,
      caught: false,
    }
  }
  if (status.value === 'missed' && !row.lastRun) {
    return { when: '—', detail: 'missed · never ran', late: true, caught: false }
  }
  return base
})

const rowLabel = computed(
  () =>
    `${props.automation.name}, ${subtitle.value}, next ${next.value.text}${next.value.sub ? ` ${next.value.sub}` : ''}, last ${last.value.when === '—' ? last.value.detail : `${last.value.when} ${last.value.detail}`}`,
)

const actions = computed(() => {
  if (shared.value) {
    const list = [{ id: 'enableLocal', label: 'Enable on this machine', disabled: archived.value }]
    if (can.value.edit) list.push({ id: 'delete', label: 'Delete…', tone: 'danger' })
    return list
  }
  if (localRunner.value) {
    const list = [{ id: 'run', label: 'Run now', disabled: archived.value || props.automation.blocked || sourceMissing.value }]
    list.push(
      props.automation.status === 'paused'
        ? { id: 'resume', label: 'Resume' }
        : { id: 'pause', label: 'Pause' },
    )
    list.push({ id: 'delete', label: 'Delete…', tone: 'danger' })
    return list
  }
  if (!can.value.edit) {
    return [{ id: 'run', label: 'Run now', disabled: archived.value || props.automation.blocked }]
  }
  if (props.automation.blocked) {
    return [
      { id: 'bind', label: 'Bind a machine' },
      { id: 'run', label: 'Run now', disabled: true, title: 'Bind a machine first — a blocked automation has nowhere to run.' },
      { id: 'delete', label: 'Delete…', tone: 'danger' },
    ]
  }
  const list = [{ id: 'run', label: 'Run now', disabled: archived.value }]
  if (archived.value) {
    list.push({ id: 'restore', label: 'Restore' }, { id: 'delete', label: 'Delete…', tone: 'danger' })
    return list
  }
  list.push(
    props.automation.status === 'paused'
      ? { id: 'resume', label: 'Resume' }
      : { id: 'pause', label: 'Pause' },
    { id: 'delete', label: 'Delete…', tone: 'danger' },
  )
  return list
})

function toggle() {
  open.value = !open.value
  if (!open.value) return
  nextTick(() => {
    const rect = button.value?.getBoundingClientRect()
    if (!rect) return
    style.value = {
      right: `${Math.max(8, window.innerWidth - rect.right)}px`,
      top: `${Math.min(rect.bottom + 6, window.innerHeight - 8)}px`,
    }
  })
}

function take(action) {
  if (action.disabled) return
  open.value = false
  emit('action', action.id, props.automation)
}

function onDocumentClick(event) {
  if (!open.value) return
  if (menu.value?.contains(event.target) || button.value?.contains(event.target)) return
  open.value = false
}

useDialogDismiss({
  active: () => open.value,
  close: () => {
    open.value = false
    button.value?.focus()
  },
})

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))
</script>

<template>
  <router-link
    class="arow"
    :class="{ 'is-new': fresh, 'is-late': Boolean(last.late && status === 'missed') }"
    :to="{ name: 'automation', params: { workspace, id: automation.id } }"
    :aria-label="rowLabel"
    :aria-disabled="archived ? 'true' : undefined"
  >
    <AutomationIcon :icon="automation.icon" />
    <span class="nm">
      <b :title="automation.name">{{ automation.name }}</b>
      <span>
        <span v-if="shared" class="nm-shared" title="A workspace definition — enable a local runner to execute it">Workspace</span>
        <span v-if="localRunner" class="nm-shared" :title="sourceMissing ? 'The workspace definition was removed' : 'A local runner synced from the workspace definition'">From workspace</span>
        {{ subtitle }}
      </span>
    </span>
    <span class="c-agent">
      <span class="ent">
        <EntityMark v-if="automation.entity" animate :entity="automation.entity" :workspace="workspace" />
        <span class="ent-nm" :title="automation.entity">{{ automation.entity }}</span>
      </span>
    </span>
    <span class="c-next" :class="{ 'is-late': next.late }">
      <b class="nx">{{ next.text }}</b>
      <em v-if="next.sub" :title="next.sub">{{ next.sub }}</em>
    </span>
    <span class="c-last" :class="{ 'is-late': last.late }">
      <span class="when">{{ last.when }}<em :class="{ 'is-late': last.late, 'is-caught': last.caught }">{{ last.detail }}</em></span>
    </span>
    <button
      ref="button"
      class="tmenu"
      type="button"
      :aria-label="`Actions for ${automation.name}`"
      :aria-expanded="open ? 'true' : 'false'"
      @click.prevent.stop="toggle"
    >
      <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <circle cx="8" cy="3.4" r="1.2" />
        <circle cx="8" cy="8" r="1.2" />
        <circle cx="8" cy="12.6" r="1.2" />
      </svg>
    </button>
  </router-link>

  <Teleport to="body">
    <div
      v-if="open"
      ref="menu"
      class="tmenu-pop"
      data-for="automation"
      :style="style"
      role="menu"
      :aria-label="`Actions for ${automation.name}`"
    >
      <button
        v-for="action in actions"
        :key="action.id"
        type="button"
        role="menuitem"
        :data-tone="action.tone"
        :disabled="action.disabled"
        :title="action.title"
        @click="take(action)"
      >
        {{ action.label }}
      </button>
    </div>
  </Teleport>
</template>
