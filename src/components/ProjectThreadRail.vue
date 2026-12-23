<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import EntityMark from '@/components/EntityMark.vue'
import ProjectEmoji from '@/components/ProjectEmoji.vue'
import NewThreadDialog from '@/components/NewThreadDialog.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { agoOf, needsYou, threadStateWord } from '@/lib/projects'
import { previewSentence } from '@/lib/schedule'
import { shareHref } from '@/lib/share-url'
import { copyText } from '@/lib/clipboard'
import { isDesktopApp } from '@/lib/shortcuts'
import { playSfx } from '@/lib/sfx'
import { automations } from '@/stores/automations'
import {
  archiveThread,
  hub,
  isSending,
  pinThread,
  removeThread,
  renameThread,
  toast,
} from '@/stores/hub'
import { projectThreads, projects } from '@/stores/projects'

/**
 * The project's work list in the left rail. Every thread row wears its
 * entity's own mark — the same mark Chat and Entities draw — and names the
 * entity on its second line. Coordinator first, then threads by recency; a
 * scheduled run is a row with a clock, never a second Tasks surface.
 */
const props = defineProps({
  slug: { type: String, required: true },
})
const emit = defineEmits(['new-thread'])

const route = useRoute()
const router = useRouter()
const newOpen = ref(false)
const desktopApp = isDesktopApp()
const editing = ref('')
const editTitle = ref('')
const confirming = ref('')
const menuItem = ref(null)
const menuPos = ref({ top: '0px', left: '0px' })
const hmenu = ref(null)
let menuTrigger = null

const project = computed(
  () => projects.detail?.project || projects.items.find((item) => item.slug === props.slug) || null,
)

const threads = computed(() => {
  const rows = projectThreads(props.slug).slice()
  rows.sort((a, b) => {
    if (Boolean(a.archived) !== Boolean(b.archived)) return Number(Boolean(a.archived)) - Number(Boolean(b.archived))
    if (Boolean(b.coordinator) !== Boolean(a.coordinator)) return Number(Boolean(b.coordinator)) - Number(Boolean(a.coordinator))
    if (Boolean(b.pinned) !== Boolean(a.pinned)) return Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  })
  return rows
})

const runs = computed(() =>
  (automations.items || []).filter((row) => row.project === props.slug && row.status !== 'archived'),
)

function scheduleText(record) {
  const sentence = previewSentence(record?.trigger || null)
  return sentence
    .replace(/^Runs /, '')
    .replace(/^every weekday at /i, 'every weekday ')
    .replace(/^every day at /i, 'every day ')
    .replace(/\.$/, '')
}

const activeId = computed(() => {
  if (route.name === 'project-thread') return String(route.params.threadId || '')
  return ''
})

function openThread(thread) {
  menuItem.value = null
  router.push({
    name: 'project-thread',
    params: { workspace: hub.workspace, slug: props.slug, threadId: thread.id },
  })
}

function openProject() {
  router.push({ name: 'project', params: { workspace: hub.workspace, slug: props.slug } })
}

function openRuns() {
  router.push({ name: 'project', params: { workspace: hub.workspace, slug: props.slug }, hash: '#runs' })
}

function newThread() {
  emit('new-thread')
  newOpen.value = true
}

function onCreated(thread) {
  newOpen.value = false
  if (!thread?.id) return
  router.push({
    name: 'project-thread',
    params: { workspace: hub.workspace, slug: props.slug, threadId: thread.id },
  })
}

function isWorking(thread) {
  return Boolean(thread?.working) || isSending(thread?.id)
}

function stateOf(thread) {
  if (isWorking(thread)) return 'running'
  if (thread.archived) return 'archived'
  return threadStateWord(thread)
}

/* ── the thread context menu ──────────────────────────────────────────
 * Project threads carry the same actions as loose chat rows. The menu is the
 * same teleported `.rchat-menu-pop`; the rail owns one instance because only
 * one row menu can be open at a time. */
function openRowMenu(event, thread) {
  event?.stopPropagation?.()
  event?.preventDefault?.()
  if (menuItem.value?.id === thread.id) {
    closeMenu(false)
    return
  }
  menuTrigger = event?.currentTarget || null
  const rect = menuTrigger.getBoundingClientRect()
  const width = 170
  const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8)
  menuPos.value = { top: `${rect.bottom + 5}px`, left: `${left}px` }
  menuItem.value = thread
  nextTick(() => {
    const el = hmenu.value
    const height = el?.offsetHeight || 200
    let top = rect.bottom + 5
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 5)
    menuPos.value = { top: `${top}px`, left: `${left}px` }
    el?.querySelector('button:not([disabled])')?.focus()
  })
}

function closeMenu(refocus = true) {
  const trigger = menuTrigger
  menuItem.value = null
  menuTrigger = null
  if (refocus && trigger instanceof HTMLElement) nextTick(() => trigger.focus())
}

useDialogDismiss({ active: () => Boolean(menuItem.value), close: () => closeMenu() })

function menuPin() {
  const thread = menuItem.value
  menuItem.value = null
  if (thread) togglePin(thread)
}

async function menuArchive() {
  const thread = menuItem.value
  closeMenu(false)
  if (!thread) return
  playSfx('tap')
  try {
    await archiveThread(thread.id, !thread.archived)
  } catch {
    /* the store already put the row back and said why */
  }
}

async function restoreThread(thread) {
  playSfx('open')
  try {
    await archiveThread(thread.id, false)
  } catch {
    /* the store already put the row back and said why */
  }
}

function menuRename() {
  const thread = menuItem.value
  menuItem.value = null
  if (thread) startRename(thread)
}

async function menuCopyLink() {
  const thread = menuItem.value
  menuItem.value = null
  if (!thread) return
  const href = router.resolve({
    name: 'project-thread',
    params: { workspace: hub.workspace, slug: props.slug, threadId: thread.id },
  }).href
  const url = desktopApp ? '' : shareHref(href, hub.workspace)
  const payload = url || thread.id
  const copied = await copyText(payload)
  if (copied) playSfx('confirm')
  toast(
    copied
      ? desktopApp || !url
        ? 'Thread id copied'
        : 'Thread link copied'
      : 'The thread could not be copied.',
  )
}

async function menuDelete() {
  const thread = menuItem.value
  if (!thread) return
  const final = confirming.value === thread.id
  await deleteThread(thread)
  if (final && menuItem.value?.id === thread.id) menuItem.value = null
}

function startRename(thread) {
  editing.value = thread.id
  editTitle.value = thread.title || ''
  nextTick(() => document.getElementById(`proj-thread-rename-${thread.id}`)?.focus())
}

function cancelRename() {
  editing.value = ''
  editTitle.value = ''
}

async function saveRename(thread) {
  if (editing.value !== thread.id) return
  const title = editTitle.value.trim()
  try {
    await renameThread(thread.id, title)
    playSfx('confirm')
    toast(title ? 'Thread title saved' : 'Thread title cleared')
    cancelRename()
  } catch (error) {
    toast(error?.message || 'The title could not be saved.')
  }
}

function onRenameKey(event, thread) {
  event.stopPropagation()
  if (event.key === 'Enter') {
    event.preventDefault()
    saveRename(thread)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    cancelRename()
  }
}

async function togglePin(thread) {
  try {
    await pinThread(thread.id, !thread.pinned)
    toast(thread.pinned ? 'Thread unpinned' : 'Thread pinned')
  } catch (error) {
    toast(error?.message || 'The thread could not be pinned.')
  }
}

async function deleteThread(thread) {
  if (isWorking(thread)) {
    toast('Stop the turn before deleting this thread.')
    return
  }
  if (confirming.value !== thread.id) {
    confirming.value = thread.id
    setTimeout(() => {
      if (confirming.value === thread.id) confirming.value = ''
    }, 2600)
    return
  }
  confirming.value = ''
  const wasActive =
    hub.chat.active === thread.id ||
    (route.name === 'project-thread' && String(route.params.threadId || '') === thread.id)
  const next = threads.value.find((row) => row.id !== thread.id)
  try {
    await removeThread(thread.id)
    toast('Thread deleted')
    if (wasActive) {
      if (next) {
        router.push({
          name: 'project-thread',
          params: { workspace: hub.workspace, slug: props.slug, threadId: next.id },
        })
      } else {
        router.push({ name: 'project', params: { workspace: hub.workspace, slug: props.slug } })
      }
    }
  } catch (error) {
    toast(error?.message || 'The thread could not be deleted.')
  }
}

function onDocumentClick(event) {
  if (!menuItem.value) return
  const target = event.target
  if (target instanceof Element && target.closest('.rchat-menu-pop, .rchat-dots')) return
  menuItem.value = null
}

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))

defineExpose({ newThread, openProject })
</script>

<template>
  <div class="proj-thread-rail">
    <div class="rail-t2-list">
      <p v-if="!threads.length && !runs.length" class="rail-t2-empty">
        No threads in this project yet. Use + to start one.
      </p>
      <div
        v-for="thread in threads"
        :key="thread.id"
        class="rail-t2-row proj-thread-row"
        :data-thread-id="thread.id"
        :data-on="activeId === thread.id ? '1' : '0'"
        :data-archived="thread.archived ? '1' : '0'"
        :data-pinned="thread.pinned && !thread.archived ? '1' : '0'"
      >
        <div
          class="proj-thread-open"
          role="button"
          tabindex="0"
          :aria-current="activeId === thread.id ? 'page' : undefined"
          :title="thread.title || (thread.coordinator ? 'Coordinator' : `Thread with ${thread.entity}`)"
          @click="openThread(thread)"
          @keydown.enter="openThread(thread)"
          @keydown.space.prevent="openThread(thread)"
        >
          <EntityMark mini animate :entity="thread.entity" />
          <span class="t">
            <span class="proj-thread-title">
              <svg
                v-if="thread.pinned && !thread.archived"
                class="rchat-pin"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                aria-label="Pinned"
              >
                <path d="M6 2.4h4l-.7 3.1 2.2 2.2-2.9.9-1.4 4.9-1.4-4.9-2.9-.9 2.2-2.2z" />
              </svg>
              <input
                v-if="editing === thread.id"
                :id="`proj-thread-rename-${thread.id}`"
                v-model="editTitle"
                class="rchat-rename"
                type="text"
                placeholder="Thread title"
                spellcheck="false"
                @click.stop
                @keydown="onRenameKey($event, thread)"
                @blur="cancelRename"
              />
              <b v-else>{{ thread.title || (thread.coordinator ? 'Coordinator' : `Thread with ${thread.entity}`) }}</b>
            </span>
            <span class="m">{{ thread.entity }} · {{ agoOf(thread.updatedAt) }}</span>
          </span>
          <span
            class="c proj-thread-state"
            :data-state="isWorking(thread) ? 'live' : thread.archived ? 'archived' : thread.failed ? 'fail' : needsYou(thread) ? 'needs' : 'done'"
          >{{ stateOf(thread) }}</span>
        </div>
        <button
          v-if="thread.archived"
          class="rchat-restore proj-thread-restore"
          type="button"
          data-sfx="open"
          title="Restore thread"
          aria-label="Restore thread"
          @click.stop="restoreThread(thread)"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M3.4 7.2a4.6 4.6 0 118 3" />
            <path d="M3.2 3.4v3.9h3.9" />
          </svg>
        </button>
        <button
          class="rchat-dots"
          type="button"
          :aria-expanded="menuItem?.id === thread.id ? 'true' : 'false'"
          title="Thread actions"
          aria-label="Thread actions"
          @click="openRowMenu($event, thread)"
        >
          <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <circle cx="3.2" cy="8" r="1.2" />
            <circle cx="8" cy="8" r="1.2" />
            <circle cx="12.8" cy="8" r="1.2" />
          </svg>
        </button>
      </div>

      <button
        v-for="run in runs"
        :key="`run-${run.id}`"
        class="rail-t2-row proj-thread-row proj-run-row"
        type="button"
        :title="`Open the project's runs`"
        @click="openRuns"
      >
        <span class="rail-t2-ic proj-rail-emoji">
          <ProjectEmoji emoji="⏰" :size="22" />
        </span>
        <span class="t">
          <b>{{ run.name }}</b>
          <span class="m">{{ run.entity }} · {{ scheduleText(run) }}</span>
        </span>
        <span class="c">{{ run.status === 'paused' ? 'paused' : 'scheduled' }}</span>
      </button>
    </div>

    <NewThreadDialog
      :open="newOpen"
      :project="project"
      :defaults="{ entity: project?.coordinator || '' }"
      @close="newOpen = false"
      @created="onCreated"
    />

    <Teleport to="body">
      <div
        v-if="menuItem"
        ref="hmenu"
        class="rchat-menu-pop"
        role="menu"
        aria-label="Thread actions"
        :style="{ top: menuPos.top, left: menuPos.left }"
        @click.stop
      >
        <button
          v-if="!menuItem.archived"
          class="rchat-menu-item"
          type="button"
          role="menuitem"
          data-sfx="pin"
          @click="menuPin"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M6 2.4h4l-.7 3.1 2.2 2.2-2.9.9-1.4 4.9-1.4-4.9-2.9-.9 2.2-2.2z" />
          </svg>
          {{ menuItem.pinned ? 'Unpin thread' : 'Pin thread' }}
        </button>
        <button
          v-else
          class="rchat-menu-item"
          type="button"
          role="menuitem"
          data-sfx="open"
          @click="menuArchive"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M3.4 7.2a4.6 4.6 0 118 3" />
            <path d="M3.2 3.4v3.9h3.9" />
          </svg>
          Restore thread
        </button>
        <button class="rchat-menu-item" type="button" role="menuitem" @click="menuRename">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M3 11.7l.5-2.6 6.7-6.7 2.4 2.4-6.7 6.7z" />
            <path d="M9.4 3.2l2.4 2.4" />
          </svg>
          Rename thread
        </button>
        <button class="rchat-menu-item" type="button" role="menuitem" @click="menuCopyLink">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M6.4 9.6l3.2-3.2M5.2 10.8l-1 .9a2.2 2.2 0 01-3.1-3.1l2-2a2.2 2.2 0 013.1 0" />
            <path d="M10.8 5.2l1-.9a2.2 2.2 0 013.1 3.1l-2 2a2.2 2.2 0 01-3.1 0" />
          </svg>
          {{ desktopApp ? 'Copy thread id' : 'Copy link' }}
        </button>
        <button
          v-if="!menuItem.archived"
          class="rchat-menu-item"
          type="button"
          role="menuitem"
          :disabled="isWorking(menuItem)"
          :title="isWorking(menuItem) ? 'Stop the turn before archiving this thread' : ''"
          @click="menuArchive"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M2.6 3.6h10.8v2.6H2.6z" />
            <path d="M3.6 6.2v6.2h8.8V6.2" />
            <path d="M8 7.6v3.4M6.4 9.4L8 11l1.6-1.6" />
          </svg>
          Archive thread
        </button>
        <button
          class="rchat-menu-item rchat-menu-danger"
          type="button"
          role="menuitem"
          :class="{ confirming: confirming === menuItem.id }"
          :disabled="isWorking(menuItem)"
          :title="isWorking(menuItem) ? 'Stop the turn before deleting this thread' : ''"
          @click="menuDelete"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M3.2 4.4h9.6M6.1 4.4V2.8h3.8v1.6M4.4 4.4l.6 8.8h6l.6-8.8" />
          </svg>
          {{ confirming === menuItem.id ? 'Click again to delete' : 'Delete thread' }}
        </button>
      </div>
    </Teleport>
  </div>
</template>
