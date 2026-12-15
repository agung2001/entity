<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ArtifactHtmlPreview from '@/components/ArtifactHtmlPreview.vue'
import EmojiDrawer from '@/components/EmojiDrawer.vue'
import HarnessIcon from '@/components/HarnessIcon.vue'
import MachineIcon from '@/components/MachineIcon.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import NewThreadDialog from '@/components/NewThreadDialog.vue'
import PickMenu from '@/components/PickMenu.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { heroColorFor } from '@/composables/entityMark'
import { ago, ensureChats, harnessById, hub, loadChats, toast } from '@/stores/hub'
import {
  addProjectMemory,
  forgetProjectMemory,
  readProject,
  removeProject,
  saveProject,
  setProjectStatus,
} from '@/stores/projects'
import { automations, loadAutomations } from '@/stores/automations'

const route = useRoute()
const router = useRouter()
const project = ref(null)
const loading = ref(true)
const error = ref('')
const saving = ref(false)
const statusBusy = ref(false)
const deleteOpen = ref(false)
const deleting = ref(false)
const emojiOpen = ref(false)
const threadOpen = ref(false)
const fact = ref('')
const memoryBusy = ref(false)

const form = reactive({ emoji: '📁', entity: '', brief: '', context: '' })

useDialogDismiss({
  active: () => deleteOpen.value,
  close: () => {
    if (!deleting.value) deleteOpen.value = false
  },
  guard: () => deleting.value,
})

const entityOptions = computed(() => [
  { id: '', label: 'No default entity', meta: 'pick one per thread' },
  ...(hub.agents || []).map((agent) => ({ id: agent.id, label: agent.name, meta: agent.harnessLabel })),
])
const name = computed(() => String(route.params.name || ''))
const threads = computed(() =>
  (hub.chat.summaries || [])
    .filter((thread) => thread.project === name.value && !thread.spawnedFrom)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))),
)
const recentThreads = computed(() => threads.value.slice(0, 8))
const runs = computed(() => (automations.items || []).filter((record) => record.project === name.value))
const heroColor = computed(() => heroColorFor(name.value))
const memoryFacts = computed(() => project.value?.memory?.facts || [])
const current = computed(() => project.value?.current || { exists: false })
const dirty = computed(() => {
  if (!project.value) return false
  return (
    form.emoji !== project.value.emoji ||
    form.entity !== (project.value.entity || '') ||
    form.brief !== (project.value.brief || '') ||
    form.context !== (project.value.context || '')
  )
})

function seed() {
  if (!project.value) return
  form.emoji = project.value.emoji || '📁'
  form.entity = project.value.entity || ''
  form.brief = project.value.brief || ''
  form.context = project.value.context || ''
  emojiOpen.value = false
}

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    const found = await readProject(name.value)
    if (!found) {
      project.value = null
      error.value = `No project called "${name.value}" in this workspace.`
      return
    }
    project.value = found
    seed()
  } catch (problem) {
    project.value = null
    error.value = problem?.message || 'The project could not be read.'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  ensureChats().catch(() => {})
  if (!automations.loaded || automations.workspace !== hub.workspace) loadAutomations().catch(() => {})
  refresh()
})

watch(name, () => {
  if (!name.value) return
  refresh()
})

watch(
  () => automations.workspace,
  (workspace) => {
    if (workspace && workspace !== hub.workspace) return
    if (!automations.loaded) loadAutomations().catch(() => {})
  },
)

function pickEmoji(item) {
  form.emoji = item.glyph
  emojiOpen.value = false
}

const goProjects = () => router.push({ name: 'projects', params: { workspace: hub.workspace } })

const threadLink = (thread) => ({
  name: 'chat',
  params: { workspace: hub.workspace },
  query: { thread: thread.id },
})
const threadTurns = (thread) => (thread.queries || 0) + (thread.replies || 0)
const machineLabel = (id) => (id && id !== 'local' ? id : 'this machine')
const runSentence = (record) => {
  const status = record.status === 'active' ? 'active' : record.status
  const last = record.lastRun?.at ? `last ran ${ago(record.lastRun.at)}` : 'never ran'
  return `${status} · ${last}`
}

async function save() {
  if (saving.value || !project.value) return
  saving.value = true
  try {
    const saved = await saveProject(name.value, {
      emoji: form.emoji.trim(),
      entity: form.entity,
      brief: form.brief,
      context: form.context,
    })
    project.value = saved
    seed()
    toast(`${saved.name} saved`)
  } catch (problem) {
    toast(problem?.message || 'The project could not be saved.')
  } finally {
    saving.value = false
  }
}

async function setStatus(status) {
  if (statusBusy.value || !project.value) return
  statusBusy.value = true
  try {
    const saved = await setProjectStatus(name.value, status)
    project.value = saved
    toast(`${saved.name} ${status === 'active' ? 'is active' : status}`)
  } catch (problem) {
    toast(problem?.message || 'The project status could not be changed.')
  } finally {
    statusBusy.value = false
  }
}

async function confirmDelete() {
  if (deleting.value || !project.value) return
  deleting.value = true
  try {
    await removeProject(name.value)
    await loadChats().catch(() => {})
    deleteOpen.value = false
    toast(`${name.value} deleted`)
    goProjects()
  } catch (problem) {
    toast(problem?.message || 'The project could not be deleted.')
  } finally {
    deleting.value = false
  }
}

async function remember() {
  const text = fact.value.trim()
  if (!text || memoryBusy.value || !project.value) return
  memoryBusy.value = true
  try {
    await addProjectMemory(name.value, text, 'you')
    fact.value = ''
    const found = await readProject(name.value)
    if (found) project.value = found
  } catch (problem) {
    toast(problem?.message || 'The fact could not be added.')
  } finally {
    memoryBusy.value = false
  }
}

async function forget(factEntry) {
  if (memoryBusy.value || !project.value) return
  memoryBusy.value = true
  try {
    await forgetProjectMemory(name.value, factEntry.text)
    const found = await readProject(name.value)
    if (found) project.value = found
    toast('Fact forgotten — it is archived in the project folder')
  } catch (problem) {
    toast(problem?.message || 'The fact could not be forgotten.')
  } finally {
    memoryBusy.value = false
  }
}

function threadCreated(thread) {
  threadOpen.value = false
  if (thread?.id) {
    router.push({ name: 'chat', params: { workspace: hub.workspace }, query: { thread: thread.id } })
  }
}
</script>

<template>
  <div class="view detail-view project-page">
    <template v-if="project">
      <div class="entp-bar">
        <button class="back" type="button" @click="goProjects">
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M7.5 2.5L4 6l3.5 3.5" /></svg>
          Projects
        </button>
        <span class="entp-crumb">{{ project.name }}</span>
        <span class="spacer"></span>
        <div class="entp-actions">
          <button
            v-if="project.status === 'active'"
            class="btn btn-sm"
            type="button"
            :disabled="statusBusy"
            @click="setStatus('paused')"
          >Pause</button>
          <button
            v-else-if="project.status === 'paused'"
            class="btn btn-sm"
            type="button"
            :disabled="statusBusy"
            @click="setStatus('active')"
          >Resume</button>
          <button
            v-else
            class="btn btn-sm"
            type="button"
            :disabled="statusBusy"
            @click="setStatus('active')"
          >Restore</button>
          <button
            v-if="project.status !== 'archived'"
            class="btn btn-sm"
            type="button"
            :disabled="statusBusy"
            @click="setStatus('archived')"
          >Archive</button>
          <button class="btn btn-sm btn-primary" type="button" @click="threadOpen = true">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <path d="M2.2 3.6h11.6v7.2H8l-3.2 2.4v-2.4H2.2z" />
            </svg>
            New thread
          </button>
        </div>
      </div>

      <section class="entp-hero" :style="{ '--hero': heroColor }">
        <div class="entp-hero-inner">
          <header class="entp-idhead">
            <button
              class="project-hero-emoji"
              type="button"
              :aria-expanded="emojiOpen ? 'true' : 'false'"
              aria-label="Change project emoji"
              @click="emojiOpen = !emojiOpen"
            >
              {{ form.emoji }}
            </button>
            <div class="entp-title">
              <p class="eyebrow">Project · {{ hub.workspaceLabel || hub.workspace }}</p>
              <h1>{{ project.name }}</h1>
              <p class="entp-desc">{{ project.summary || 'No brief yet.' }}</p>
              <div class="entp-chips">
                <span class="state" :data-s="project.status === 'active' ? 'live' : project.status === 'paused' ? 'sleep' : 'idle'">
                  <i></i>{{ project.status }}
                </span>
                <span v-if="project.entity" class="entp-chip">entity · {{ project.entity }}</span>
                <span class="entp-chip">{{ threads.length }} {{ threads.length === 1 ? 'thread' : 'threads' }}</span>
                <span class="entp-chip">{{ runs.length }} {{ runs.length === 1 ? 'run' : 'runs' }}</span>
                <span class="entp-chip" :data-on="current.exists ? '1' : '0'">
                  {{ current.exists ? 'current artifact' : 'no artifact yet' }}
                </span>
              </div>
            </div>
          </header>
        </div>
      </section>

      <EmojiDrawer
        v-if="emojiOpen"
        id="project-page-emoji"
        class="project-page-drawer"
        label="Project"
        :model-value="form.emoji"
        @pick="pickEmoji"
      />

      <div class="entp-grid">
        <div class="entp-main">
          <section class="entp-sec">
            <div class="entp-sec-head">
              <h2>Current artifact</h2>
              <span class="n">{{ current.exists ? `updated ${ago(current.modifiedAt)}` : 'none yet' }}</span>
              <span class="entp-path mono" :title="current.path">{{ current.path }}</span>
            </div>
            <div v-if="current.exists && current.html" class="proj-current-frame">
              <ArtifactHtmlPreview :html="current.html" :id="`${project.name}/current.html`" :name="`${project.name} current artifact`" />
            </div>
            <p v-else-if="current.exists" class="entp-thr-empty">
              The current artifact is empty or is not HTML.
            </p>
            <div v-else class="entp-thr-empty">
              <b>No current artifact yet.</b>
              <p>
                A run linked to this project writes one self-contained HTML file at
                <code class="mono">projects/{{ project.name }}/current.html</code>, replacing it on every run
                instead of starting a new file each morning.
              </p>
            </div>
          </section>

          <section class="entp-sec">
            <div class="entp-sec-head">
              <h2>Brief</h2>
              <span class="n">{{ form.brief.split('\n').length }} lines</span>
              <span class="entp-path mono">{{ project.displayPath }}</span>
            </div>
            <div class="project-identity">
              <div class="fld">
                <label>Emoji</label>
                <button class="project-emoji-btn" type="button" @click="emojiOpen = !emojiOpen">
                  <span class="project-emoji-glyph" aria-hidden="true">{{ form.emoji }}</span>
                  <span>Change emoji</span>
                </button>
              </div>
              <div class="fld">
                <label>Default entity</label>
                <PickMenu
                  v-model="form.entity"
                  class="field-select"
                  head="Entity"
                  icons="entity"
                  :options="entityOptions"
                  :disabled="saving"
                />
              </div>
            </div>
            <MarkdownEditor
              v-model="form.brief"
              :rows="12"
              :disabled="saving"
              placeholder="What this project is for, in the words every thread should read…"
            />
          </section>

          <section class="entp-sec">
            <div class="entp-sec-head">
              <h2>Context</h2>
              <span class="n">{{ form.context.split('\n').length }} lines</span>
              <span class="entp-path mono">projects/{{ project.name }}/context.md</span>
            </div>
            <MarkdownEditor
              v-model="form.context"
              :rows="8"
              :disabled="saving"
              placeholder="Standing context every thread under this project reads…"
            />
            <div class="entp-savebar">
              <span v-if="dirty" class="entp-dirty"><i></i> Unsaved changes</span>
              <span v-else class="entp-saved">Brief, context and identity travel with the project folder.</span>
              <span class="r">
                <button class="btn btn-ink btn-sm" type="button" :disabled="saving || !dirty" @click="save">
                  {{ saving ? 'Saving…' : 'Save project' }}
                </button>
              </span>
            </div>
          </section>

          <section class="entp-sec mem">
            <div class="entp-sec-head">
              <h2>Memory</h2>
              <span class="n">{{ memoryFacts.length }}</span>
              <span class="entp-path mono" :title="project.memory?.path">{{ project.memory?.path || `projects/${project.name}/memory.md` }}</span>
            </div>
            <p class="mem-note">Notes to consult, not orders — loaded into every thread under this project.</p>
            <form class="proj-mem-add" @submit.prevent="remember">
              <input
                v-model="fact"
                class="acct-input"
                type="text"
                placeholder="Add a fact every thread should know…"
                aria-label="Add a project memory fact"
                :disabled="memoryBusy"
              />
              <button class="btn btn-sm" type="submit" :disabled="memoryBusy || !fact.trim()">Remember</button>
            </form>
            <div v-for="entry in memoryFacts" :key="entry.line" class="mem-row">
              <span class="mem-date">{{ entry.date }}</span>
              <span class="mem-text">{{ entry.text }}</span>
              <span class="mem-side">
                <span class="mem-source" :data-from="entry.source">{{ entry.source }}</span>
                <button class="mem-forget" type="button" :disabled="memoryBusy" :aria-label="`Forget: ${entry.text}`" @click="forget(entry)">
                  forget
                </button>
              </span>
            </div>
            <div v-if="!memoryFacts.length" class="mem-empty">
              <b>Nothing remembered yet.</b>
              <p>Add a fact, or let a thread write one — it is read by every thread under {{ project.name }}.</p>
            </div>
          </section>

          <section class="entp-sec">
            <div class="entp-sec-head">
              <h2>Conversations</h2>
              <span class="n">{{ threads.length }} {{ threads.length === 1 ? 'thread' : 'threads' }}</span>
              <div class="entp-sec-actions">
                <button class="btn btn-sm" type="button" @click="threadOpen = true">New thread</button>
              </div>
            </div>
            <router-link v-for="t in recentThreads" :key="t.id" class="entp-thr" :to="threadLink(t)">
              <span class="entp-tm">{{ ago(t.updatedAt) }}</span>
              <span class="entp-thrbody">
                <b>{{ t.title || t.preview || 'No question asked yet' }}</b>
                <span>
                  <MachineIcon :size="9" /> {{ machineLabel(t.machine) }}
                  <span aria-hidden="true">·</span>
                  <HarnessIcon :name="t.harness" :size="9" /> {{ harnessById(t.harness).label }}
                  <span aria-hidden="true">·</span>
                  {{ threadTurns(t) }} {{ threadTurns(t) === 1 ? 'turn' : 'turns' }}
                </span>
              </span>
              <svg class="entp-go" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 2l4 4-4 4" /></svg>
            </router-link>
            <div v-if="!recentThreads.length" class="entp-thr-empty">
              <b>No conversations yet.</b>
              <p>Start a thread under this project and it reads the brief, context and memory above.</p>
              <button class="btn btn-sm" type="button" @click="threadOpen = true">Start a thread →</button>
            </div>
          </section>

          <section class="entp-sec">
            <div class="entp-sec-head">
              <h2>Runs</h2>
              <span class="n">{{ runs.length }} {{ runs.length === 1 ? 'automation' : 'automations' }}</span>
              <div class="entp-sec-actions">
                <router-link class="btn btn-sm" :to="{ name: 'automations', params: { workspace: hub.workspace } }">
                  Automations
                </router-link>
              </div>
            </div>
            <router-link
              v-for="record in runs"
              :key="record.id"
              class="entp-thr"
              :to="{ name: 'automation', params: { workspace: hub.workspace, id: record.id } }"
            >
              <span class="proj-run-ico" aria-hidden="true">{{ record.icon }}</span>
              <span class="entp-thrbody">
                <b>{{ record.name }}</b>
                <span>{{ runSentence(record) }} · writes the current artifact</span>
              </span>
              <svg class="entp-go" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 2l4 4-4 4" /></svg>
            </router-link>
            <div v-if="!runs.length" class="entp-thr-empty">
              <b>No runs keep this project current.</b>
              <p>Link an automation to this project — its runs overwrite the project's current artifact instead of creating a new one.</p>
            </div>
          </section>
        </div>

        <aside class="entp-rail">
          <p class="entp-rail-h">This project</p>
          <dl class="entp-facts">
            <div>
              <dt>Identity</dt>
              <dd>{{ form.emoji }} emoji</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{{ project.status }}</dd>
            </div>
            <div>
              <dt>Default entity</dt>
              <dd>{{ project.entity || 'none' }}</dd>
            </div>
            <div>
              <dt>Folder</dt>
              <dd class="mono" :title="project.folder">{{ project.folder }}</dd>
            </div>
            <div>
              <dt>Threads</dt>
              <dd>{{ threads.length }}</dd>
            </div>
            <div>
              <dt>Memory</dt>
              <dd>{{ memoryFacts.length }} {{ memoryFacts.length === 1 ? 'fact' : 'facts' }}</dd>
            </div>
            <div>
              <dt>Current artifact</dt>
              <dd>{{ current.exists ? `updated ${ago(current.modifiedAt)}` : 'none yet' }}</dd>
            </div>
          </dl>
          <div class="entp-rail-actions">
            <button class="btn btn-sm btn-danger" type="button" @click="deleteOpen = true">Delete project</button>
          </div>
        </aside>
      </div>

      <div class="scrim" :data-open="deleteOpen ? '1' : '0'" @click="deleting || (deleteOpen = false)"></div>
      <div
        class="modal modal-narrow confirm-modal"
        :data-open="deleteOpen ? '1' : '0'"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="project-delete-title"
      >
        <header class="mo-head">
          <div>
            <p class="eyebrow">Project</p>
            <h2 id="project-delete-title">Delete {{ project.name }}?</h2>
          </div>
          <button class="x mo-x" type="button" aria-label="Close" :disabled="deleting" @click="deleteOpen = false">
            <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </button>
        </header>
        <div class="mo-body">
          <p class="confirm-lead">
            The project folder — its brief, context, memory and current artifact — is removed.
            Its threads and automations stay in the workspace, without a project link.
          </p>
        </div>
        <footer class="mo-foot">
          <button class="btn" type="button" :disabled="deleting" @click="deleteOpen = false">Keep it</button>
          <button class="btn btn-danger" type="button" :disabled="deleting" @click="confirmDelete">
            {{ deleting ? 'Deleting…' : 'Delete project' }}
          </button>
        </footer>
      </div>

      <NewThreadDialog
        :open="threadOpen"
        :defaults="{ project: project.name, entity: project.entity || '' }"
        @close="threadOpen = false"
        @created="threadCreated"
      />
    </template>

    <div v-else class="empty-note project-missing">
      <b v-if="loading">Reading the project…</b>
      <template v-else>
        <b>{{ error || 'That project is not here.' }}</b>
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="goProjects">Back to projects</button>
        </div>
      </template>
    </div>
  </div>
</template>
