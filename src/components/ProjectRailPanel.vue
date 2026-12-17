<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import ProjectEmoji from '@/components/ProjectEmoji.vue'
import { matchesQuery } from '@/composables/search'
import { agoOf, statusWord } from '@/lib/projects'
import { hub } from '@/stores/hub'
import { loadProjects, projects } from '@/stores/projects'

/** The second tier on the Projects index: every project, searchable, with its emoji. */
const router = useRouter()
const query = ref('')

const rows = computed(() => {
  const list = projects.items || []
  return list.filter((item) =>
    matchesQuery(
      `${item.name} ${item.coordinator || ''} ${item.slug} ${item.purpose || ''}`,
      query.value,
    ),
  )
})

function open(item) {
  router.push({ name: 'project', params: { workspace: hub.workspace, slug: item.slug } })
}

function reload() {
  loadProjects().catch(() => {})
}
</script>

<template>
  <div class="proj-rail">
    <label class="rail-search">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <circle cx="7" cy="7" r="4.6" />
        <path d="M10.4 10.4L14 14" />
      </svg>
      <input
        v-model="query"
        type="search"
        placeholder="Search projects…"
        aria-label="Search projects"
        autocomplete="off"
      />
      <span class="rail-t2-q">{{ rows.length }}/{{ projects.items.length }}</span>
    </label>

    <div class="rail-t2-list">
      <p v-if="projects.error" class="rail-t2-empty" role="alert">
        {{ projects.error }}
        <button class="rail-t2-link" type="button" @click="reload">Try again</button>
      </p>
      <p v-else-if="!rows.length" class="rail-t2-empty">
        {{ query.trim() ? `No project matches “${query.trim()}”.` : 'No projects yet.' }}
      </p>
      <button
        v-for="item in rows"
        :key="item.slug"
        class="rail-t2-row proj-rail-row"
        type="button"
        :aria-current="undefined"
        @click="open(item)"
      >
        <span class="rail-t2-ic proj-rail-emoji"><ProjectEmoji :emoji="item.emoji" :size="22" /></span>
        <span class="t">
          <b>{{ item.name }}</b>
          <span class="m">
            {{ item.coordinator || 'no coordinator' }} · {{ agoOf(item.updatedAt) }}
          </span>
        </span>
        <span class="c" :data-state="item.status">{{ statusWord(item) }}</span>
      </button>
    </div>
  </div>
</template>
