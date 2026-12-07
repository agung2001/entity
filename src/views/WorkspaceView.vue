<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ActivityView from '@/views/ActivityView.vue'
import WorkspaceChatsView from '@/views/WorkspaceChatsView.vue'
import WorkspaceArtifactsView from '@/views/WorkspaceArtifactsView.vue'
import WorkspaceMembersView from '@/views/workspace/WorkspaceMembersView.vue'
import SkillsView from '@/views/SkillsView.vue'
import ConnectorsView from '@/views/ConnectorsView.vue'
import NewsSettingsView from '@/views/NewsSettingsView.vue'
import MachinesView from '@/views/MachinesView.vue'
import WorkspaceTransferView from '@/views/WorkspaceTransferView.vue'
import { hub, roleById, toast } from '@/stores/hub'
import { activeWorkspace, updateWorkspace } from '@/stores/workspaces'

/**
 * Workspace settings are a page, not a modal. General and Members are separate
 * tabs because they are different jobs: one changes the record, the other
 * manages who belongs to it. General is this file's form; Members is
 * `WorkspaceMembersView`, because a roster and a two-field record do not share
 * a card (an empty `members` array in a save is not the same thing as "leave the
 * roster alone").
 */
const router = useRouter()
const route = useRoute()
const current = computed(() => activeWorkspace.value)
const TABS = ['general', 'members', 'skills', 'connectors', 'news', 'machines', 'chats', 'artifacts', 'transfer', 'activity']
const tab = ref(TABS.includes(String(route.query.tab)) ? String(route.query.tab) : 'general')

/* The tab is part of the URL, so a link can land on Activity and Back works. */
function setTab(next) {
  tab.value = next
  error.value = ''
  const query = { ...route.query }
  if (next === 'general') delete query.tab
  else query.tab = next
  router.replace({ name: 'workspace', params: { workspace: route.params.workspace }, query })
}

watch(
  () => route.query.tab,
  (value) => {
    const next = TABS.includes(String(value)) ? String(value) : 'general'
    if (next !== tab.value) tab.value = next
  },
)

const form = reactive({ label: '', id: '' })
const error = ref('')
const busy = ref('')

const owner = computed(() => roleById(hub.session?.role || 'owner'))

const idChanged = computed(() => Boolean(current.value) && form.id !== current.value.id)
const createdLabel = computed(() =>
  current.value?.createdAt
    ? new Date(current.value.createdAt).toLocaleDateString()
    : '—',
)

function syncForm(record) {
  form.label = record?.label || ''
  form.id = record?.id || ''
  error.value = ''
}

watch(current, syncForm, { immediate: true })

/* A member save must not send `members`. The handler is
   `members !== undefined ? normaliseMembers(members) : current.members`, so an
   omitted key leaves the roster untouched while `undefined` would arrive as
   JSON `null`. The General tab owns two fields; the roster is
   `WorkspaceMembersView`'s job. */
async function save(members) {
  if (busy.value) return
  error.value = ''
  const label = form.label.trim()
  const id = form.id.trim()
  if (!label) {
    error.value = 'A workspace needs a name.'
    return
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(id)) {
    error.value = 'The id must be lowercase letters, digits and dashes.'
    return
  }

  busy.value = 'general'
  try {
    const record = await updateWorkspace({ label, id, members })
    syncForm(record)
    toast(`${record.label} updated`)
  } catch (problem) {
    error.value = problem?.message || 'The workspace could not be updated.'
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <!-- Machines, Connectors and News are lists that open a detail pane, so they are
     drawn with the detail measure rather than the narrow settings column: a
     five-column roster beside a reading rail would have ~178px for its identity.
     All three carry `.detail-view` and pay no gutter of their own — the bar and the
     sections inside them pad themselves. Every other settings tab keeps the narrow
     `.view` measure. -->
  <div :class="tab === 'machines' || tab === 'connectors' || tab === 'news' ? 'view detail-view' : 'view'">
    <div v-if="tab === 'general'" class="acct-page ws-page">
      <form class="acct-card" @submit.prevent="save()">
        <div class="acct-card-head">
          <h2>General</h2>
          <span class="role-badge">{{ current?.kind || 'local' }}</span>
        </div>

        <div class="fld">
          <label class="lbl" for="ws-label">Name</label>
          <input
            id="ws-label"
            v-model="form.label"
            class="acct-input"
            type="text"
            spellcheck="false"
            :disabled="busy === 'general'"
          />
          <p class="mnote">The label shown in the rail and page headings.</p>
        </div>

        <div class="fld">
          <label class="lbl" for="ws-id">Workspace ID</label>
          <input
            id="ws-id"
            v-model="form.id"
            class="acct-input mono"
            type="text"
            spellcheck="false"
            :disabled="busy === 'general'"
          />
          <p class="mnote">
            The folder name under <code class="mono">~/.entity/workspaces/</code>.
            <template v-if="idChanged">
              Saving moves the directory and updates this window's scope.
            </template>
            <template v-else>Changing it moves the whole workspace directory.</template>
          </p>
        </div>

        <p v-if="error" class="acct-error" role="alert">{{ error }}</p>

        <div class="acct-actions">
          <button class="btn" type="button" :disabled="busy" @click="router.push({ name: 'overview', params: { workspace: route.params.workspace } })">
            Cancel
          </button>
          <button class="btn btn-ink" type="submit" :disabled="busy">
            {{ busy ? 'Saving…' : 'Save general' }}
          </button>
        </div>
      </form>

      <aside class="role-card">
        <h2>Workspace record</h2>
        <dl class="ws-meta">
          <dt>Path</dt>
          <dd class="mono">{{ current?.displayPath || '—' }}</dd>
          <dt>Kind</dt>
          <dd>{{ current?.kind || 'local' }}</dd>
          <dt>Created</dt>
          <dd>{{ createdLabel }}</dd>
          <dt>Your role</dt>
          <dd>{{ owner.label }}</dd>
        </dl>
      </aside>
    </div>

    <WorkspaceMembersView v-else-if="tab === 'members'" />

    <SkillsView v-else-if="tab === 'skills'" embedded />
    <ConnectorsView v-else-if="tab === 'connectors'" embedded />
    <NewsSettingsView v-else-if="tab === 'news'" />
    <MachinesView v-else-if="tab === 'machines'" embedded />
    <WorkspaceChatsView v-else-if="tab === 'chats'" />
    <WorkspaceArtifactsView v-else-if="tab === 'artifacts'" />
    <WorkspaceTransferView v-else-if="tab === 'transfer'" />
    <ActivityView v-else embedded />
  </div>
</template>
