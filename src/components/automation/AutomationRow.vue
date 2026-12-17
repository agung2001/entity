<script setup>
/**
 * One automation, as a row you scan (§2.2).
 *
 * The row is an `<a>` and **not** a `<button>`: a row that contains a `.tmenu`
 * button cannot be a button itself — nested buttons are invalid HTML, and Chrome
 * hoists the inner one out of the row, which silently shrinks the row's own click
 * target and leaves the menu as the row's sibling. A link may contain a button.
 *
 * Everything the row says is derived from the one record: the trigger line, the
 * last-run line, the status word. `blocked` is passed in, never stored — it is the
 * fleet's answer (`src/stores/automations.js`), and a stored one would go stale
 * the moment a machine came back.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import EntityMark from '@/components/EntityMark.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { lastRunText, monthDayOf, owedFiring, outputWord, STATUS_WORDS, statusOf, triggerLine } from '@/lib/schedule'
import { firesOnWords, isShared, rightsOf } from '@/stores/automations'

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

/* `Missed` is derived, never stored, and only ever shown for the three ways the
   promise breaks. `Blocked` still wins the chip: a firing nobody could run says
   why it could not run, not that it was skipped. A once-trigger that ran is
   `Done` — finished, not paused and not a fault (ENTITY-106). */
const owed = computed(() => owedFiring(props.automation))
const status = computed(() => statusOf(props.automation))
/* the late edge and the second line: a missed firing, or a once-trigger missed */
const cause = computed(() => owed.value?.cause || (status.value === 'missed' ? 'missed' : ''))
const statusWord = computed(() => STATUS_WORDS[status.value])
const line = computed(() => triggerLine(props.automation))
const last = computed(() => lastRunText(props.automation))
const archived = computed(() => props.automation.status === 'archived')
/* who it is for (ENTITY-108): a shared row wears the Workspace mark, and a laptop
   says where — or whether — it fires */
const shared = computed(() => isShared(props.automation))
const can = computed(() => rightsOf(props.automation))

/** `writes an artifact · run by Avery` — and the pause note when there is one. */
const subtitle = computed(() => {
  const output = outputWord(props.automation.output, props.automation.post?.connector || 'threads')
  const who = props.automation.createdBy
  if (archived.value) return `archived ${monthDayOf(props.automation.statusAt || props.automation.createdAt)} · ${output}`
  if (props.automation.status === 'paused') {
    const when = props.automation.statusAt ? ` · ${monthDayOf(props.automation.statusAt)}` : ''
    return `${output} · paused${who ? ` by ${who}` : ''}${when}`
  }
  const base = who ? `${output} · run by ${who}` : output
  return shared.value ? `${base} · ${firesOnWords(props.automation)}` : base
})

const rowLabel = computed(
  () =>
    `${props.automation.name}, ${statusWord.value}, ${line.value.when} ${line.value.time}`.trim() +
    (line.value.detail ? `, ${line.value.detail}` : '') +
    `, ${last.value.when === '—' ? last.value.detail : `${last.value.when} ${last.value.detail}`}`,
)

const actions = computed(() => {
  /* a member who may not edit a shared record keeps the one verb every member
     has: the main process would refuse the rest, so the menu does not offer it */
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
    :class="{ 'is-new': fresh, 'is-late': Boolean(cause) }"
    :to="{ name: 'automation', params: { workspace, id: automation.id } }"
    :aria-label="rowLabel"
    :aria-disabled="archived ? 'true' : undefined"
  >
    <AutomationIcon :icon="automation.icon" />
    <span class="nm">
      <b :title="automation.name">{{ automation.name }}</b>
      <span><span v-if="shared" class="tag" data-st="shared" title="A workspace automation — the whole team sees it">Workspace</span> {{ subtitle }}</span>
    </span>
    <span class="c-agent">
      <span class="ent">
        <EntityMark v-if="automation.entity" animate :entity="automation.entity" :workspace="workspace" />
        <span class="ent-nm" :title="automation.entity">{{ automation.entity }}</span>
      </span>
    </span>
    <span class="c-trg">
      <span class="trg">
        <svg v-if="automation.trigger?.kind === 'webhook'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <path d="M6.2 4.4L3 7.6l3.2 3.2M9.8 4.4L13 7.6l-3.2 3.2" />
        </svg>
        <svg v-else viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <circle cx="8" cy="8" r="5.6" />
          <path d="M8 4.9V8l2.2 1.6" />
        </svg>
        <span class="t">
          <b>{{ line.when }}</b> {{ line.time }}<em v-if="line.detail"> · {{ line.detail }}</em>
        </span>
      </span>
      <!-- Under 820 px the last-run column is gone, and it is the column that says
           why. Same words, one line lower. -->
      <span v-if="cause" class="trg-late">{{ last.detail }}</span>
    </span>
    <span class="c-st"><span class="tag" :data-st="status">{{ statusWord }}</span></span>
    <span class="c-last">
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
