<script setup>
import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { artifacts, loadArtifacts } from '@/stores/artifacts'
import { hub, openArtifactPreview } from '@/stores/hub'
import { pinProjectArtifact } from '@/stores/projects'
import { agoOf } from '@/lib/projects'

/**
 * What the project leaves behind: the one pinned artifact first (the file a run
 * rewrites in place), then whatever the project wrote on the shelf. Opening one
 * uses the artifact dialog over the project page, so Projects stays the only
 * current rail destination.
 */
const props = defineProps({
  slug: { type: String, required: true },
  pinned: { type: String, default: '' },
  writable: { type: Boolean, default: true },
})

const router = useRouter()

onMounted(() => {
  if (!artifacts.loaded) loadArtifacts().catch(() => {})
})

const normalizedPinned = computed(() => String(props.pinned || '').replace(/^artifacts\//, '').replace(/^\/+/, ''))
const projectPrefix = computed(() => `projects/${props.slug}/`)

const rows = computed(() =>
  (artifacts.items || []).filter(
    (item) => item.id === normalizedPinned.value || String(item.id || '').startsWith(projectPrefix.value),
  ),
)
const pinnedRow = computed(() => rows.value.find((item) => item.id === normalizedPinned.value) || null)
const others = computed(() => {
  const sorted = rows.value
    .filter((item) => item.id !== normalizedPinned.value)
    .slice()
    .sort((a, b) => String(b.modifiedAt || '').localeCompare(String(a.modifiedAt || '')))
  return sorted
})

function open(item) {
  openArtifactPreview(item.id)
}

async function pin(item) {
  try {
    await pinProjectArtifact(props.slug, item.id)
  } catch {
    /* the page keeps showing the previous pin */
  }
}
</script>

<template>
  <section id="artifacts" class="entp-sec proj-artifacts-sec">
    <div class="entp-sec-head">
      <h2>Artifacts</h2>
      <span class="n">{{ rows.length }}</span>
      <div class="entp-sec-actions">
        <button
          class="btn btn-sm"
          type="button"
          @click="router.push({ name: 'artifacts', params: { workspace: hub.workspace } })"
        >Open the shelf</button>
      </div>
    </div>

    <div v-if="pinnedRow" class="proj-artifact proj-artifact--pinned">
      <div class="proj-artifact-id">
        <span class="proj-artifact-pin">Pinned</span>
        <b>{{ pinnedRow.name || pinnedRow.id }}</b>
        <span class="mono">{{ pinnedRow.id }}</span>
      </div>
      <span class="ent-seen">{{ agoOf(pinnedRow.modifiedAt) }}</span>
      <button class="btn btn-sm" type="button" @click="open(pinnedRow)">Open</button>
    </div>
    <div v-else-if="normalizedPinned" class="proj-artifact proj-artifact--missing">
      <span>Pinned artifact <code class="mono">{{ normalizedPinned }}</code> has not been written yet.</span>
    </div>

    <div v-for="item in others" :key="item.id" class="proj-artifact">
      <div class="proj-artifact-id">
        <b>{{ item.name || item.id }}</b>
        <span class="mono">{{ item.id }}</span>
      </div>
      <span class="ent-seen">{{ agoOf(item.modifiedAt) }}</span>
      <button v-if="writable" class="mem-link" type="button" @click="pin(item)">pin</button>
      <button class="btn btn-sm" type="button" @click="open(item)">Open</button>
    </div>

    <div v-if="!rows.length" class="entp-thr-empty">
      <b>No artifacts written by this project yet.</b>
      <p>A run owned by this project rewrites its one pinned file on the shelf.</p>
    </div>
  </section>
</template>
