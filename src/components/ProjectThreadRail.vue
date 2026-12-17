<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ProjectEmoji from '@/components/ProjectEmoji.vue'
import NewThreadDialog from '@/components/NewThreadDialog.vue'
import { agoOf, needsYou, threadStateWord, workEmojiOf } from '@/lib/projects'
import { previewSentence } from '@/lib/schedule'
import { automations } from '@/stores/automations'
import { hub, isSending } from '@/stores/hub'
import { projectThreads, projects } from '@/stores/projects'

/**
 * The project's work list in the left rail. Every row wears an emoji of the
 * work it does, the entity is named on its second line, and no entity pixel
 * character appears at all. Coordinator first, then threads by recency; a
 * scheduled run is a row with a clock, never a second Tasks surface.
 */
const props = defineProps({
  slug: { type: String, required: true },
})
const emit = defineEmits(['new-thread'])

const route = useRoute()
const router = useRouter()
const newOpen = ref(false)

const project = computed(
  () => projects.detail?.project || projects.items.find((item) => item.slug === props.slug) || null,
)

const threads = computed(() => {
  const rows = projectThreads(props.slug).slice()
  rows.sort((a, b) => {
    if (Boolean(b.coordinator) !== Boolean(a.coordinator)) return Number(Boolean(b.coordinator)) - Number(Boolean(a.coordinator))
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

function stateOf(thread) {
  if (isSending(thread.id)) return 'running'
  return threadStateWord(thread)
}

defineExpose({ newThread, openProject })
</script>

<template>
  <div class="proj-thread-rail">
    <div class="rail-t2-list">
      <p v-if="!threads.length && !runs.length" class="rail-t2-empty">
        No threads in this project yet. Use + to start one.
      </p>
      <button
        v-for="thread in threads"
        :key="thread.id"
        class="rail-t2-row proj-thread-row"
        type="button"
        :aria-current="activeId === thread.id ? 'page' : undefined"
        @click="openThread(thread)"
      >
        <span class="rail-t2-ic proj-rail-emoji">
          <ProjectEmoji :emoji="workEmojiOf(thread, project)" :size="22" />
        </span>
        <span class="t">
          <b>{{ thread.title || (thread.coordinator ? 'Coordinator' : `Thread with ${thread.entity}`) }}</b>
          <span class="m">{{ thread.entity }} · {{ agoOf(thread.updatedAt) }}</span>
        </span>
        <span
          class="c proj-thread-state"
          :data-state="thread.working || isSending(thread.id) ? 'live' : thread.failed ? 'fail' : needsYou(thread) ? 'needs' : 'done'"
        >{{ stateOf(thread) }}</span>
      </button>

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
  </div>
</template>
