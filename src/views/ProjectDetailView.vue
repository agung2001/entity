<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import NewThreadDialog from '@/components/NewThreadDialog.vue'
import ArtifactDialog from '@/components/ArtifactDialog.vue'
import EmojiPicker from '@/components/EmojiPicker.vue'
import ProjectEmoji from '@/components/ProjectEmoji.vue'
import ProjectContextSection from '@/components/ProjectContextSection.vue'
import ProjectMemorySection from '@/components/ProjectMemorySection.vue'
import ProjectRunsSection from '@/components/ProjectRunsSection.vue'
import ProjectArtifactsSection from '@/components/ProjectArtifactsSection.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { copyText } from '@/lib/clipboard'
import { agoOf, contextCount, needsYou } from '@/lib/projects'
import { automations, loadAutomations } from '@/stores/automations'
import { heldRuns, hub, isSending, machineById, toast } from '@/stores/hub'
import {
  loadProjects,
  projectThreads,
  projects,
  readProject,
  removeProject,
  saveProjectInstructions,
  updateProject,
} from '@/stores/projects'

/**
 * One project's page, modelled on the entity page: bar, hero, full-width
 * sections in the order the work reads — Runs, Instructions, Context, Memory,
 * Artifacts — and a facts rail with the state and actions.
 */
const route = useRoute()
const router = useRouter()
const slug = computed(() => String(route.params.slug || ''))
const form = reactive({ instructions: '' })
const saving = ref(false)
const newThreadOpen = ref(false)
const confirmKind = ref('')
const busy = ref('')
const error = ref('')

const detail = computed(() => (projects.detail?.project?.slug === slug.value ? projects.detail : null))
const project = computed(() => detail.value?.project || projects.items.find((item) => item.slug === slug.value) || null)
const instructionsPath = computed(
  () => detail.value?.paths?.instructions || `projects/${slug.value}/instructions.md`,
)
const instructionsDisplay = computed(
  () => detail.value?.paths?.instructionsDisplay || instructionsPath.value,
)
const folderDisplay = computed(
  () => detail.value?.paths?.folderDisplay || `projects/${slug.value}`,
)

const threads = computed(() => projectThreads(slug.value))
const waitingCount = computed(
  () => threads.value.filter((thread) => needsYou(thread, heldRuns(thread.id))).length,
)
const runningCount = computed(
  () => threads.value.filter((thread) => thread.working || isSending(thread.id)).length,
)
const doneCount = computed(() => Math.max(0, threads.value.length - runningCount.value - waitingCount.value))
const threadMeasure = computed(() => String(threads.value.length).padStart(2, '0'))
const contextLine = computed(() => contextCount(detail.value?.context || { files: [], folders: [] }))
const lastRun = computed(() => {
  const rows = (automations.items || [])
    .filter((row) => row.project === slug.value && row.lastRun?.at)
    .map((row) => row.lastRun.at)
    .sort()
  return rows[rows.length - 1] || ''
})
const memoryCount = computed(() => (detail.value?.memory?.facts || []).length)
const dirty = computed(
  () => Boolean(project.value) && form.instructions !== String(detail.value?.instructions || ''),
)
const instructionLines = computed(() => String(form.instructions || '').split('\n').length)
const instructionRows = computed(() => Math.max(14, instructionLines.value + 2))
const machineLabel = computed(() => {
  const machine = project.value?.machine || 'local'
  if (machine === 'local') return machineById('local')?.label || 'this machine'
  return machineById(machine)?.label || machine
})

function seedForm() {
  form.instructions = String(detail.value?.instructions || '')
}

watch(
  slug,
  async (value) => {
    if (!value) return
    /* A new project starts from its own brief; any later detail refresh (memory,
       context, emoji, pause) must not overwrite an unsaved draft. */
    form.instructions = ''
    await readProject(value)
    seedForm()
    if (!automations.loaded) loadAutomations().catch(() => {})
  },
  { immediate: true },
)

onMounted(() => {
  if (!projects.loaded) loadProjects().catch(() => {})
  if (!automations.loaded) loadAutomations().catch(() => {})
})

function goProjects() {
  router.push({ name: 'projects', params: { workspace: route.params.workspace } })
}

async function saveInstructions() {
  if (saving.value || !project.value) return
  saving.value = true
  error.value = ''
  try {
    await saveProjectInstructions(slug.value, form.instructions)
    seedForm()
    toast('Project brief saved')
  } catch (problem) {
    error.value = problem?.message || 'The project brief could not be saved.'
  } finally {
    saving.value = false
  }
}

async function togglePause() {
  if (!project.value || busy.value) return
  const next = project.value.status === 'paused' ? 'active' : 'paused'
  busy.value = next
  error.value = ''
  try {
    await updateProject(slug.value, { status: next })
    toast(next === 'paused' ? `${project.value.name} paused` : `${project.value.name} resumed`)
  } catch (problem) {
    error.value = problem?.message || 'The project state could not be changed.'
  } finally {
    busy.value = ''
  }
}

/* The hero tile is an EmojiPicker wrapping the shared EmojiDrawer; a pick
   closes the drawer and saves through the existing project update path. */
async function updateEmoji(glyph) {
  if (!glyph || !project.value || busy.value || glyph === project.value.emoji) return
  busy.value = 'emoji'
  error.value = ''
  try {
    await updateProject(slug.value, { emoji: glyph })
  } catch (problem) {
    error.value = problem?.message || 'That emoji could not be saved.'
  } finally {
    busy.value = ''
  }
}

async function updateCoordinator(event) {
  if (!project.value || busy.value) return
  const coordinator = event.target.value || ''
  busy.value = 'coordinator'
  error.value = ''
  try {
    await updateProject(slug.value, { coordinator })
  } catch (problem) {
    error.value = problem?.message || 'That coordinator could not be saved.'
  } finally {
    busy.value = ''
  }
}

function openConfirm(kind) {
  confirmKind.value = kind
}

function closeConfirm() {
  if (busy.value) return
  confirmKind.value = ''
}

useDialogDismiss({
  active: () => Boolean(confirmKind.value),
  close: closeConfirm,
  guard: () => Boolean(busy.value),
})

async function confirmAction() {
  const kind = confirmKind.value
  if (!kind || busy.value) return
  busy.value = kind
  error.value = ''
  try {
    if (kind === 'archive') {
      await updateProject(slug.value, { status: 'archived' })
      toast(`${project.value?.name || 'Project'} archived — kept on disk`)
      confirmKind.value = ''
    } else if (kind === 'restore') {
      await updateProject(slug.value, { status: 'active' })
      toast(`${project.value?.name || 'Project'} restored`)
      confirmKind.value = ''
    } else if (kind === 'delete') {
      const answer = await removeProject(slug.value)
      confirmKind.value = ''
      toast(
        `Project deleted — ${answer.threads || 0} threads and ${answer.automations || 0} runs removed; artifacts kept`,
      )
      goProjects()
    }
  } catch (problem) {
    error.value = problem?.message || 'That action could not be completed.'
  } finally {
    busy.value = ''
  }
}

async function copyFolder() {
  try {
    await copyText(folderDisplay.value)
    toast('Folder path copied')
  } catch {
    toast(folderDisplay.value)
  }
}

function openNewThread() {
  newThreadOpen.value = true
}

function onThreadCreated(thread) {
  newThreadOpen.value = false
  if (!thread?.id) return
  router.push({
    name: 'project-thread',
    params: { workspace: hub.workspace, slug: slug.value, threadId: thread.id },
  })
}

</script>

<template>
  <div class="view detail-view proj-page">
    <div class="entp-bar">
      <button class="back back-icon" type="button" aria-label="Back to projects" @click="goProjects">
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <path d="M7.5 2.5L4 6l3.5 3.5" />
        </svg>
      </button>
      <span class="entp-crumb">
        Projects<span class="crumb-n">/ {{ project?.name || slug }}</span>
      </span>
      <span class="spacer"></span>
      <div class="entp-actions">
        <button
          v-if="project"
          class="btn btn-sm"
          type="button"
          :disabled="!!busy"
          @click="project.status === 'paused' ? openConfirm('restore') : togglePause()"
        >{{ project.status === 'paused' ? 'Resume' : project.status === 'archived' ? 'Restore' : 'Pause' }}</button>
        <button class="btn btn-sm btn-primary" type="button" :disabled="!project || project.status !== 'active'" @click="openNewThread">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
          New thread
        </button>
      </div>
    </div>

    <template v-if="project">
      <div class="ent-band">
        <section class="entp-hero proj-hero" :style="{ '--hero': 'var(--accent)' }">
          <div class="entp-hero-inner">
            <header class="entp-idhead">
              <EmojiPicker
                :model-value="project.emoji"
                label="Project emoji"
                heading="Project emoji"
                hint="the emoji the rail, list and dialog preview draw"
                :title="'Change the project emoji'"
                :aria-label="`Change the project emoji — currently ${project.emoji}`"
                button-class="proj-hero-emoji"
                drawer-id="project-emoji-drawer"
                :disabled="!!busy"
                :busy="busy === 'emoji'"
                @pick="updateEmoji"
              >
                <ProjectEmoji :emoji="project.emoji" :size="44" />
                <span class="proj-hero-emoji-edit" aria-hidden="true">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M3 11.7l.5-2.6 6.7-6.7 2.4 2.4-6.7 6.7z" /></svg>
                </span>
              </EmojiPicker>
              <div class="entp-title">
                <p class="eyebrow">Project · {{ project.status }}</p>
                <h1>{{ project.name }}</h1>
                <p class="entp-desc">{{ detail?.purpose || 'No brief line yet — write one below so every thread knows the work.' }}</p>
                <div class="entp-chips">
                  <span class="state" :data-s="project.status === 'active' ? 'live' : project.status === 'paused' ? 'sleep' : 'idle'">
                    <i></i>{{ project.status }}
                  </span>
                  <span class="entp-chip">{{ project.coordinator || 'no coordinator' }}</span>
                  <span class="entp-chip">{{ machineLabel }}</span>
                  <span class="entp-chip">{{ contextLine }}</span>
                </div>
              </div>
            </header>

            <aside class="entp-xp proj-hero-meter" aria-label="Project threads">
              <div class="entp-lv"><span>THR</span><b>{{ threadMeasure }}</b></div>
              <div class="entp-xp-main">
                <div class="entp-xp-head">
                  <span>Threads</span>
                  <b>{{ threads.length }}</b>
                </div>
                <div
                  class="entp-xp-track"
                  role="progressbar"
                  :aria-valuemin="0"
                  :aria-valuemax="Math.max(threads.length, 1)"
                  :aria-valuenow="threads.length"
                >
                  <i :style="{ width: threads.length ? '100%' : '0%' }"></i>
                </div>
                <div class="entp-xp-foot">
                  <span :class="{ 'proj-needs': waitingCount }">{{ waitingCount }} need you</span>
                  <span>{{ runningCount }} running · {{ doneCount }} done</span>
                </div>
              </div>
            </aside>
          </div>
        </section>

        <div class="entp-grid proj-grid">
          <div class="entp-main">
            <p v-if="project.status !== 'active'" class="proj-state-note">
              <b>{{ project.name }} is {{ project.status }}.</b>
              {{ project.status === 'paused'
                ? 'Pages and threads stay readable; new threads and runs wait until it is resumed.'
                : 'It is archived; restore it to start new threads and runs.' }}
            </p>

            <ProjectRunsSection :slug="slug" :project="project" />

            <section id="instructions" class="entp-sec">
              <div class="entp-sec-head">
                <h2>Instructions</h2>
                <span class="n">{{ instructionLines }} lines</span>
                <span class="entp-path mono" :title="instructionsDisplay">{{ instructionsPath }}</span>
              </div>
              <MarkdownEditor
                v-model="form.instructions"
                :rows="instructionRows"
                :disabled="saving"
                placeholder="Write the project brief in Markdown…"
              />
              <div class="entp-savebar">
                <span v-if="dirty" class="entp-dirty"><i></i> Unsaved changes</span>
                <span v-else class="entp-saved">Markdown — the brief every thread in this project reads.</span>
                <span class="r">
                  <button class="btn btn-ink btn-sm" type="button" :disabled="saving || !dirty" @click="saveInstructions">
                    {{ saving ? 'Saving…' : 'Save project' }}
                  </button>
                </span>
              </div>
            </section>

            <ProjectContextSection :slug="slug" :context="detail?.context || { files: [], folders: [] }" />

            <ProjectMemorySection :slug="slug" :memory="detail?.memory || { facts: [] }" />

            <ProjectArtifactsSection :slug="slug" :pinned="project.pinnedArtifact || ''" />
          </div>

          <aside class="entp-rail proj-rail">
            <p class="entp-rail-h">This project</p>
            <dl class="entp-facts">
              <div>
                <dt>Coordinator</dt>
                <dd>
                  <select
                    class="acct-input proj-fact-select"
                    :value="project.coordinator || ''"
                    :disabled="!!busy"
                    aria-label="Project coordinator"
                    @change="updateCoordinator"
                  >
                    <option value="">No coordinator</option>
                    <option v-for="agent in hub.agents" :key="agent.id" :value="agent.id">{{ agent.name }}</option>
                  </select>
                </dd>
              </div>
              <div><dt>Default machine</dt><dd>{{ machineLabel }}</dd></div>
              <div><dt>Threads</dt><dd>{{ threads.length }} · {{ waitingCount }} need you</dd></div>
              <div><dt>Folder</dt><dd class="mono" :title="folderDisplay">{{ detail?.paths?.folder || `projects/${slug}` }}</dd></div>
              <div><dt>Last run</dt><dd>{{ lastRun ? agoOf(lastRun) : 'never' }}</dd></div>
              <div><dt>Memory</dt><dd>{{ memoryCount }} {{ memoryCount === 1 ? 'fact' : 'facts' }}</dd></div>
              <div><dt>Pinned artifact</dt><dd class="mono">{{ project.pinnedArtifact || 'none' }}</dd></div>
            </dl>

            <div class="entp-rail-actions proj-rail-actions">
              <button type="button" :disabled="!!busy" @click="project.status === 'paused' ? openConfirm('restore') : togglePause()">
                <span class="nm">{{ project.status === 'paused' ? 'Resume' : 'Pause' }}</span>
              </button>
              <button
                v-if="project.status !== 'archived'"
                type="button"
                :disabled="!!busy"
                @click="openConfirm('archive')"
              ><span class="nm">Archive project</span></button>
              <button v-else type="button" :disabled="!!busy" @click="openConfirm('restore')">
                <span class="nm">Restore project</span>
              </button>
              <button type="button" @click="copyFolder"><span class="nm">Copy folder path</span></button>
              <button type="button" :disabled="project.status !== 'active'" @click="openNewThread">
                <span class="nm">New thread</span>
              </button>
            </div>

            <button class="mem-link proj-delete-link" type="button" :disabled="!!busy" @click="openConfirm('delete')">
              Delete project…
            </button>
          </aside>
        </div>

        <p v-if="error" class="confirm-error proj-page-error" role="alert">{{ error }}</p>
      </div>

      <Teleport to="body">
        <div class="scrim" :data-open="confirmKind ? '1' : '0'" @click="closeConfirm"></div>
        <div
          class="modal modal-narrow confirm-modal"
          :data-open="confirmKind ? '1' : '0'"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="proj-confirm-title"
        >
          <header class="mo-head">
            <div>
              <p class="eyebrow">Project</p>
              <h2 id="proj-confirm-title">
                {{ confirmKind === 'delete'
                  ? `Delete ${project.name}?`
                  : confirmKind === 'archive'
                    ? `Archive ${project.name}?`
                    : `Restore ${project.name}?` }}
              </h2>
            </div>
            <button class="x mo-x" type="button" aria-label="Close" :disabled="!!busy" @click="closeConfirm">
              <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
                <path d="M2 2l8 8M10 2l-8 8" />
              </svg>
            </button>
          </header>
          <div class="mo-body">
            <p v-if="confirmKind === 'delete'" class="confirm-lead">
              This removes the project folder, its coordinator, {{ threads.length }} {{ threads.length === 1 ? 'thread' : 'threads' }},
              its runs, memory and context links. Artifacts on the shelf and every file inside linked folders stay on disk.
            </p>
            <p v-else-if="confirmKind === 'archive'" class="confirm-lead">
              Everything is kept on disk and its pages stay reachable; the project is marked archived until restored.
              New threads and runs stop while it is archived.
            </p>
            <p v-else class="confirm-lead">
              {{ project.name }} becomes active again: its threads and runs are reachable and it appears in the index.
            </p>
          </div>
          <footer class="mo-foot">
            <button class="btn" type="button" :disabled="!!busy" @click="closeConfirm">Cancel</button>
            <button
              class="btn"
              :class="confirmKind === 'delete' ? 'btn-danger' : 'btn-primary'"
              type="button"
              :disabled="!!busy"
              @click="confirmAction"
            >{{ busy ? 'Working…' : confirmKind === 'delete' ? 'Delete project' : confirmKind === 'archive' ? 'Archive project' : 'Restore project' }}</button>
          </footer>
        </div>
      </Teleport>

      <NewThreadDialog
        :open="newThreadOpen"
        :project="project"
        :defaults="{ entity: project.coordinator || '' }"
        @close="newThreadOpen = false"
        @created="onThreadCreated"
      />
      <ArtifactDialog />
    </template>

    <div v-else-if="projects.detailLoading" class="ent-band">
      <div class="empty-note"><b>Reading project…</b></div>
    </div>

    <div v-else class="ent-band">
      <div class="empty-note">
        <b>That project is not in this workspace.</b>
        <span>It may have been deleted on disk.</span>
        <button class="empty-link" type="button" @click="goProjects">Back to projects</button>
      </div>
    </div>
  </div>
</template>
