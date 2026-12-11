<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import PickMenu from '@/components/PickMenu.vue'
import { ROLES, hub, roleById, toast } from '@/stores/hub'
import { activeWorkspace, loadWorkspaces, updateWorkspace, workspaces } from '@/stores/workspaces'
import { gravatarUrl } from '@/lib/gravatar'
import { copyText } from '@/lib/clipboard'
import { matchesQuery } from '@/composables/search'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { useDialogDismiss } from '@/composables/useDialog'

/**
 * Workspace settings → Members.
 *
 * Read by default, edit on intent: a roster row is a person you scan (name,
 * role, email, state), and the two fields behind it appear only for the row you
 * are changing. Four always-live inputs per person made a three-person roster
 * look like a form with twelve answers to a question nobody asked.
 *
 * What this page deliberately does NOT offer, because the backend does not have
 * it: invitations, pending/accepted state, resend or revoke, seats or a licence
 * count, an ownership transfer. `members.json` is one array of
 * `{name, email, role}` and one immutable `owner`; a roster row IS the member.
 * The note under the roster says so instead of drawing a dead button.
 */
const router = useRouter()

const current = computed(() => activeWorkspace.value)
const me = computed(() => String(hub.session?.email || '').toLowerCase())
const myRole = computed(() => roleById(hub.session?.role || 'owner'))

/* ── the draft ─────────────────────────────────────────────────────────────
   One roster, one save. `baseline` is the signature the roster came in as, so
   "dirty" is a comparison and never a second piece of state to keep right. */
/* which row has its two fields open; -1 is the read state */
const editIndex = ref(-1)
const draft = reactive({ members: [] })
const baseline = ref('')
const baselineRows = ref({})
const error = ref('')
const busy = ref(false)
const loading = computed(() => workspaces.loading && !workspaces.loaded)

function seedMembers(record) {
  if (record?.members?.length) {
    const members = record.members.map((member) => ({ ...member }))
    /* Older workspaces were created under the bootstrap admin identity before
       this machine had a real account. Once someone is signed in, show them as
       the owner rather than carrying that placeholder into the members form. */
    const bootstrap =
      members.length === 1 &&
      members[0].name === 'admin' &&
      members[0].email === 'admin@studio-mac'
    if (bootstrap && hub.session?.email && hub.session.email !== members[0].email) {
      return [{ name: hub.session.user, email: hub.session.email, role: 'owner', seeded: true }]
    }
    return members
  }
  /* An empty roster seeds the signed-in account, which is what the record will
     make the owner on save anyway (`bindMembers`). No other row is invented. */
  return [
    {
      name: hub.session?.user || record?.label || 'owner',
      email: hub.session?.email || '',
      role: hub.session?.role || 'owner',
      seeded: true,
    },
  ]
}

function syncDraft(record) {
  draft.members = seedMembers(record)
  editIndex.value = -1
  error.value = ''
  baseline.value = signature()
  seedBaseline()
}

function signatureOf(member) {
  return `${member?.name || ''}\u0000${member?.email || ''}\u0000${member?.role || 'member'}`
}

function signature() {
  return draft.members.map(signatureOf).join('\u0001')
}

/** A row is matched to its baseline by who it is, not by where it sits: removing
    one member must not paint every row below it as edited. */
function rowKey(member, index) {
  const mail = String(member?.email || '').trim().toLowerCase()
  if (mail) return `e:${mail}`
  const name = String(member?.name || '').trim().toLowerCase()
  if (name) return `n:${name}`
  return `i:${index}`
}

function seedBaseline() {
  const map = {}
  draft.members.forEach((member, index) => {
    map[rowKey(member, index)] = signatureOf(member)
  })
  baselineRows.value = map
}

const dirty = computed(() => baseline.value !== '' && signature() !== baseline.value)

function rowDirty(member, index) {
  return baselineRows.value[rowKey(member, index)] !== signatureOf(member)
}

watch(current, syncDraft, { immediate: true })

/* ── the roster's own numbers ─────────────────────────────────────────────── */
const counts = computed(() => {
  const tally = { owner: 0, admin: 0, member: 0 }
  for (const member of draft.members) {
    const role = roleById(member.role).id
    tally[role] = (tally[role] || 0) + 1
  }
  return tally
})

const summary = computed(() => {
  const total = draft.members.length
  const parts = [`${total} ${total === 1 ? 'member' : 'members'}`]
  for (const entry of ROLES) {
    const n = counts.value[entry.id] || 0
    if (n) parts.push(`${n} ${entry.label.toLowerCase()}${n === 1 ? '' : 's'}`)
  }
  return parts.join(' · ')
})

/** The record's owner is a fact about the workspace, not a role in the array:
    `bindMembers` rewrites the matching row, so the two can disagree in a draft. */
function isRecordOwner(member) {
  const owner = current.value?.owner
  if (!owner) return false
  const mail = String(owner.email || '').toLowerCase()
  if (mail) return String(member.email || '').toLowerCase() === mail
  return String(member.name || '').toLowerCase() === String(owner.name || '').toLowerCase()
}

const isMe = (member) => Boolean(me.value) && String(member.email || '').toLowerCase() === me.value

function memberLabel(member) {
  return String(member?.name || member?.email || 'this member')
}

function displayName(member) {
  return memberLabel(member).trim() || 'Unnamed member'
}

/* ── avatars: a Gravatar keyed by email, initials when there is none ──────── */
const failedAvatars = ref([])
const avatarKey = (member) => String(member?.email || '').trim().toLowerCase()

function avatarFor(member) {
  const key = avatarKey(member)
  if (!key || failedAvatars.value.includes(key)) return ''
  return gravatarUrl(key, 72)
}

/** Offline or a blocked Gravatar must fall back to initials, not a broken icon. */
function onAvatarError(member) {
  const key = avatarKey(member)
  if (key && !failedAvatars.value.includes(key)) {
    failedAvatars.value = [...failedAvatars.value, key]
  }
}

function initialsOf(member) {
  const source = String(member?.name || member?.email || '?').trim()
  const parts = source.split(/[\s._@-]+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

/* ── search and the role filter ──────────────────────────────────────────── */
const query = ref('')
const roleFilter = ref('all')
const searchEl = ref(null)
const searchKey = shortcutLabel('inventory-search')

const filterOptions = computed(() => [
  { id: 'all', label: 'All', n: draft.members.length },
  ...ROLES.map((entry) => ({ id: entry.id, label: entry.label, n: counts.value[entry.id] || 0 })),
])

const visibleMembers = computed(() =>
  draft.members
    .map((member, index) => ({ member, index }))
    .filter(({ member }) => {
      if (roleFilter.value !== 'all' && roleById(member.role).id !== roleFilter.value) return false
      return matchesQuery(`${member.name || ''} ${member.email || ''} ${member.role || ''}`, query.value)
    }),
)

const filtered = computed(() => Boolean(query.value.trim()) || roleFilter.value !== 'all')

function focusSearch() {
  searchEl.value?.focus()
}

function clearFilter() {
  query.value = ''
  roleFilter.value = 'all'
}

/* The list-search key carries a modifier, so it never eats a character typed
   into the composer. The id and the handler are the app's one catalog entry. */
function onKey(event) {
  if (!matchesShortcut('inventory-search', event)) return
  event.preventDefault()
  focusSearch()
}

function rowInput(index) {
  nextTick(() => {
    document.querySelector(`.mbr-row[data-row="${index}"] .mbr-name`)?.focus()
  })
}

function editMember(index) {
  closeMenu()
  editIndex.value = index
  rowInput(index)
}

function finishEditing() {
  editIndex.value = -1
}

/* ── the row menu: one overflow, the app's own sk-menu ────────────────────── */
const menuIndex = ref(-1)
const menuPos = ref({})
const menuEl = ref(null)
let menuOpener = null

const menuMember = computed(() =>
  menuIndex.value >= 0 ? draft.members[menuIndex.value] || null : null,
)

async function openRowMenu(event, index) {
  event.stopPropagation()
  if (menuIndex.value === index) {
    closeMenu()
    return
  }
  confirming.value = -1
  const opener = event.currentTarget
  menuOpener = opener
  const rect = opener.getBoundingClientRect()
  const width = 236
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
  menuPos.value = { left: `${Math.round(left)}px`, top: `${Math.round(rect.bottom + 6)}px` }
  menuIndex.value = index
  /* the menu measures itself instead of assuming a height — a two-item menu is
     not the same box as a four-item one (DESIGN.md) */
  await nextTick()
  const height = menuEl.value?.offsetHeight || 0
  const below = window.innerHeight - rect.bottom - 6 - 8
  if (height > below && rect.top - 14 > below) {
    menuPos.value = { left: menuPos.value.left, top: `${Math.round(rect.top - 6 - height)}px` }
  }
}

function closeMenu() {
  if (menuIndex.value < 0) return
  menuIndex.value = -1
  confirming.value = -1
  menuPos.value = {}
  const opener = menuOpener
  menuOpener = null
  if (opener instanceof HTMLElement) opener.focus()
}

useDialogDismiss({
  active: () => menuIndex.value >= 0,
  close: () => closeMenu(),
  guard: () => busy.value,
})

/* Escape leaves the row being edited — the same dismiss stack the menu uses, so
   one Escape closes one layer and the caret does not strand a half-typed row. */
useDialogDismiss({ active: () => editIndex.value >= 0, close: () => finishEditing() })

function onDocumentClick(event) {
  if (menuIndex.value < 0) return
  const target = event.target
  if (target instanceof Element && target.closest('.sk-menu, .mbr-menu')) return
  closeMenu()
}

/* Remove asks twice, in the menu: the first click arms it, the second removes.
   Staged, not saved — `Save members` is still the only write. */
const confirming = ref(-1)

function removeMember(index) {
  if (draft.members.length <= 1) return
  if (confirming.value !== index) {
    confirming.value = index
    return
  }
  draft.members.splice(index, 1)
  if (editIndex.value === index) editIndex.value = -1
  closeMenu()
}

function setRole(index, role) {
  const member = draft.members[index]
  if (!member) return
  member.role = role
  member.seeded = false
  closeMenu()
}

async function copyEmail(member) {
  const ok = await copyText(String(member?.email || ''))
  if (ok) toast(`Copied ${member.email}`)
  else toast('There is no address to copy')
  closeMenu()
}

/* ── add a member: staged, because there is no invite to send ─────────────── */
function addMember() {
  draft.members.push({ name: '', email: '', role: 'member' })
  /* land the caret in the new row rather than leaving the person to hunt */
  query.value = ''
  roleFilter.value = 'all'
  editMember(draft.members.length - 1)
}

/* ── save: the one write, unchanged ──────────────────────────────────────── */
async function save() {
  if (busy.value) return
  error.value = ''
  const members = draft.members
    .map((member) => ({
      name: String(member.name || '').trim(),
      email: String(member.email || '').trim(),
      role: member.role || 'member',
    }))
    .filter((member) => member.name || member.email)

  if (members.some((member) => !member.email)) {
    error.value = 'Every member needs an email address — the roster matches on that, never on a name.'
    return
  }
  if (members.length && !members.some((member) => member.role === 'owner')) {
    error.value = 'Keep at least one owner in the member list.'
    return
  }

  busy.value = true
  try {
    const record = await updateWorkspace({ label: current.value?.label, id: current.value?.id, members })
    syncDraft(record)
    toast(`${record.label} members saved`)
  } catch (problem) {
    error.value = problem?.message || 'The workspace could not be updated.'
  } finally {
    busy.value = false
  }
}

function cancel() {
  if (dirty.value) syncDraft(current.value)
  router.push({ name: 'overview', params: { workspace: router.currentRoute.value.params.workspace } })
}

async function retry() {
  await loadWorkspaces()
}

/* ── the record's own facts, for the rail ───────────────────────────────── */
const recordUpdated = computed(() => {
  const at = current.value?.membersUpdatedAt
  if (!at) return '—'
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
})

onMounted(() => {
  window.addEventListener('keydown', onKey)
  document.addEventListener('click', onDocumentClick)
  window.addEventListener('resize', closeMenu)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.removeEventListener('click', onDocumentClick)
  window.removeEventListener('resize', closeMenu)
})
</script>

<template>
  <div class="acct-page ws-page ws-members">
    <div class="ws-members-main">
      <!-- ── the head: what this is, how big it is, and the two verbs ─────── -->
      <header class="mbr-head">
        <div class="mbr-head-t">
          <h2>Members</h2>
          <p class="mnote" aria-live="polite">
            {{ loading ? 'Reading the roster…' : summary }}
            <template v-if="dirty"> · unsaved changes</template>
          </p>
        </div>
        <div class="mbr-head-actions">
          <button
            class="btn btn-sm"
            type="button"
            :disabled="busy || loading"
            title="Stage a person in the roster below"
            @click="addMember"
          >
            Add member
          </button>
          <button
            class="btn btn-ink btn-sm"
            type="button"
            :disabled="busy || loading || !dirty"
            :title="dirty ? 'Write the roster to this workspace' : 'Nothing has changed yet'"
            @click="save"
          >
            {{ busy ? 'Saving…' : 'Save members' }}
          </button>
        </div>
      </header>

      <!-- the numbers a glance needs. `.people-stats` is the app's existing
           three-up: the value at `--fs-h4`, its label in the mono micro voice. -->
      <div class="people-stats" :aria-busy="loading ? 'true' : 'false'">
        <div>
          <b>{{ loading ? '—' : counts.owner }}</b>
          <span>Owners</span>
        </div>
        <div>
          <b>{{ loading ? '—' : counts.admin }}</b>
          <span>Admins</span>
        </div>
        <div>
          <b>{{ loading ? '—' : counts.member }}</b>
          <span>Members</span>
        </div>
      </div>

      <!-- ── the bar: one search, one role filter, nothing else ─────────────── -->
      <div class="skbar">
        <label class="sksearch">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <circle cx="7" cy="7" r="4.4" />
            <path d="M10.3 10.3L13.6 13.6" />
          </svg>
          <input
            id="inventory-search"
            ref="searchEl"
            v-model="query"
            type="search"
            autocomplete="off"
            spellcheck="false"
            aria-label="Search members by name or email"
            placeholder="Search people…"
          />
          <kbd class="sksearch-key search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
        </label>
        <div class="sk-seg" role="group" aria-label="Which roles to show">
          <button
            v-for="option in filterOptions"
            :key="option.id"
            type="button"
            :aria-pressed="roleFilter === option.id ? 'true' : 'false'"
            @click="roleFilter = option.id"
          >
            {{ option.label }}
            <span>{{ option.n }}</span>
          </button>
        </div>
        <span v-if="filtered" class="skbar-where">
          {{ visibleMembers.length }} of {{ draft.members.length }}
        </span>
      </div>

      <!-- ── loading: skeleton rows in the real grid, so nothing jumps ─────── -->
      <div v-if="loading" class="mbr" role="table" aria-busy="true" aria-label="Reading the member roster">
        <div class="mbr-row head" role="row">
          <span role="columnheader">Person</span>
          <span role="columnheader">Role</span>
          <span role="columnheader">Contact</span>
          <span role="columnheader">State</span>
          <span role="columnheader" class="mbr-acts-head">Actions</span>
        </div>
        <div v-for="n in 3" :key="n" class="mbr-row" role="row" aria-hidden="true">
          <span class="mbr-person"><span class="sk mbr-sk-avatar"></span><span class="sk mbr-sk-name"></span></span>
          <span class="sk mbr-sk-role"></span>
          <span class="sk mbr-sk-mail"></span>
          <span class="sk mbr-sk-chip"></span>
          <span></span>
        </div>
      </div>

      <!-- ── a read that failed says why, and offers the one retry ─────────── -->
      <div v-else-if="workspaces.error" class="empty-note err" role="alert">
        <b>The member roster could not be read.</b>
        <span class="mono">{{ workspaces.error }}</span>
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="retry">Try again</button>
        </div>
      </div>

      <!-- ── an empty roster is a real state, and it says what to do ───────── -->
      <div v-else-if="!draft.members.length" class="empty-note">
        <b>No members yet.</b>
        <span>
          This workspace has no roster on disk. Adding a person writes them to
          <code class="mono">members.json</code>; the account that owns the workspace is
          recorded as its owner.
        </span>
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" :disabled="busy" @click="addMember">Add member</button>
        </div>
      </div>

      <!-- ── a filter that matched nothing echoes the query and clears it ──── -->
      <div v-else-if="!visibleMembers.length" class="empty-note">
        <b>
          No member matches<template v-if="query.trim()"> “{{ query.trim() }}”</template
          ><template v-if="roleFilter !== 'all'"> in {{ roleById(roleFilter).label }}</template>.
        </b>
        <span>The roster holds {{ draft.members.length }}. Search covers name, email and role.</span>
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="clearFilter">Clear the filter</button>
        </div>
      </div>

      <!-- ── the roster. A row is a grid cell set, never a button wrapping one. -->
      <div v-else class="mbr" role="table" aria-label="Members of this workspace">
        <div class="mbr-row head" role="row">
          <span role="columnheader">Person</span>
          <span role="columnheader">Role</span>
          <span role="columnheader">Contact</span>
          <span role="columnheader">State</span>
          <span role="columnheader" class="mbr-acts-head">Actions</span>
        </div>

        <div
          v-for="row in visibleMembers"
          :key="row.index"
          class="mbr-row"
          role="row"
          :data-row="row.index"
          :data-me="isMe(row.member) ? '1' : '0'"
          :data-owner="isRecordOwner(row.member) ? '1' : '0'"
          :data-dirty="rowDirty(row.member, row.index) ? '1' : '0'"
        >
          <div class="mbr-person" role="cell">
            <span
              class="member-avatar"
              :title="row.member.email ? `Gravatar for ${row.member.email}` : 'Add an email to show a Gravatar'"
            >
              <img
                v-if="avatarFor(row.member)"
                :src="avatarFor(row.member)"
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
                @error="onAvatarError(row.member)"
              />
              <span v-else aria-hidden="true">{{ initialsOf(row.member) }}</span>
            </span>
            <span class="mbr-id">
              <input
                v-if="editIndex === row.index"
                v-model="row.member.name"
                class="acct-input mbr-input mbr-name"
                type="text"
                placeholder="Name"
                aria-label="Member name"
                spellcheck="false"
                :disabled="busy"
                @keydown.enter.prevent="finishEditing"
              />
              <button
                v-else
                class="mbr-name-ro"
                type="button"
                :disabled="busy"
                :title="`Edit ${memberLabel(row.member)}`"
                @click="editMember(row.index)"
              >
                {{ displayName(row.member) }}
              </button>
            </span>
          </div>

          <PickMenu
            class="field-select mbr-role"
            head="Role"
            :options="ROLES.map((entry) => ({ id: entry.id, label: entry.label, meta: '' }))"
            :model-value="roleById(row.member.role).id"
            :disabled="busy"
            @update:model-value="setRole(row.index, $event)"
          />

          <div class="mbr-contact" role="cell">
            <input
              v-if="editIndex === row.index"
              v-model="row.member.email"
              class="acct-input mbr-input"
              type="email"
              placeholder="email@example.com"
              aria-label="Member email — the address that signs in to this workspace"
              spellcheck="false"
              :disabled="busy"
              @keydown.enter.prevent="finishEditing"
            />
            <span v-else class="mbr-mail mono">{{ row.member.email || '—' }}</span>
          </div>

          <span class="mbr-state" role="cell">
            <span v-if="isRecordOwner(row.member)" class="role-badge">Owner</span>
            <span v-if="isMe(row.member)" class="mbr-chip">You</span>
            <span v-if="rowDirty(row.member, row.index)" class="mbr-chip mbr-chip--dirty">unsaved</span>
            <span
              v-if="
                !isMe(row.member) &&
                !isRecordOwner(row.member) &&
                !rowDirty(row.member, row.index)
              "
              class="mbr-dash"
              >—</span
            >
          </span>

          <div class="mbr-acts" role="cell">
            <template v-if="editIndex === row.index">
              <button class="btn btn-sm" type="button" @click="finishEditing">Done</button>
            </template>
            <button
              v-else
              class="sk-row-menu mbr-menu"
              type="button"
              :aria-expanded="menuIndex === row.index ? 'true' : 'false'"
              aria-haspopup="menu"
              :aria-label="`More actions for ${memberLabel(row.member)}`"
              :title="`More actions for ${memberLabel(row.member)}`"
              @click="openRowMenu($event, row.index)"
            >
              <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <circle cx="3.4" cy="8" r="1.3" />
                <circle cx="8" cy="8" r="1.3" />
                <circle cx="12.6" cy="8" r="1.3" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <p v-if="error" class="acct-error" role="alert">{{ error }}</p>

      <p class="mnote mbr-foot">
        The email on a row is the identity: it is what signs in to this workspace and what the
        roster matches, so a row cannot be saved without one. Avatars come from
        <b>Gravatar</b>, keyed by that same address. The roster is stored with the workspace
        (<code class="mono">members.json</code>).
      </p>

      <!-- ── what this page cannot do. A control that cannot act is worse than
           a sentence that says why (DESIGN.md → "A control that cannot act is
           not drawn"), and no invite machinery exists in the backend. -->
      <div class="empty-note mbr-invite">
        <b>Invitations are not part of this build.</b>
        <span>
          A member is added by writing a row here and saving — there is no email, no
          acceptance step, no pending state and nothing to resend or revoke. One account signs
          in per machine.
        </span>
      </div>

      <div class="acct-actions">
        <button class="btn" type="button" :disabled="busy" @click="cancel">Cancel</button>
        <button class="btn btn-ink" type="button" :disabled="busy || !dirty" @click="save">
          {{ busy ? 'Saving…' : 'Save members' }}
        </button>
      </div>
    </div>

    <aside class="role-card">
      <h2>Roles</h2>
      <p class="mnote">What each role may change in this workspace.</p>
      <ul class="role-list">
        <li v-for="entry in ROLES" :key="entry.id" :data-on="entry.id === myRole.id ? '1' : '0'">
          <b>{{ entry.label }}</b>
          <span>{{ entry.desc }}</span>
        </li>
      </ul>

      <h2 class="mbr-rail-head">Roster record</h2>
      <dl class="ws-meta">
        <dt>Your role</dt>
        <dd>{{ myRole.label }}</dd>
        <dt>Owner</dt>
        <dd>{{ current?.owner?.name || current?.owner?.email || '—' }}</dd>
        <dt>File</dt>
        <dd class="mono">{{ current?.membersPath || 'workspace.json fallback' }}</dd>
        <dt>Updated</dt>
        <dd>{{ recordUpdated }}</dd>
      </dl>
    </aside>

    <!-- ── the row menu: the app's `.sk-menu`, teleported so a scroller can't clip it -->
    <Teleport to="body">
      <div
        v-if="menuMember"
        ref="menuEl"
        class="sk-menu"
        role="menu"
        :aria-label="`Actions for ${memberLabel(menuMember)}`"
        :style="menuPos"
        @click.stop
      >
        <button role="menuitem" type="button" @click="editMember(menuIndex)">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M10.6 2.6l2.8 2.8M2.6 10.4l7.4-7.4 2.8 2.8-7.4 7.4-3.4.6.6-3.4z" />
          </svg>
          Edit name and email
        </button>
        <button
          role="menuitem"
          type="button"
          :disabled="!menuMember.email"
          :title="menuMember.email ? `Copy ${menuMember.email}` : 'This member has no email'"
          @click="copyEmail(menuMember)"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <rect x="2.2" y="2.2" width="8.4" height="8.4" rx="1.6" />
            <path d="M5.6 13.8h7.1a1 1 0 0 0 1-1V5.6" />
          </svg>
          Copy email
        </button>
        <button
          role="menuitem"
          type="button"
          class="danger"
          :class="{ confirming: confirming === menuIndex }"
          :disabled="busy || draft.members.length <= 1"
          :title="
            draft.members.length <= 1
              ? 'A workspace keeps at least one member'
              : confirming === menuIndex
                ? 'Click again to remove them'
                : `Remove ${memberLabel(menuMember)} from this workspace`
          "
          @click="removeMember(menuIndex)"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M3.2 4.4h9.6M6.1 4.4V2.8h3.8v1.6M4.4 4.4l.6 8.8h6l.6-8.8" />
          </svg>
          {{ confirming === menuIndex ? 'Click again to remove' : 'Remove from workspace' }}
        </button>
      </div>
    </Teleport>
  </div>
</template>
