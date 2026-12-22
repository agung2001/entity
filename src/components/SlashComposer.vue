<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { call } from '@/composables/localBridge'
import { useDialogDismiss } from '@/composables/useDialog'
import IntegrationMark from '@/components/IntegrationMark.vue'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { hub, slashMenu } from '@/stores/hub'
import { loadRemoteSkills, loadSkillNames, workspaces } from '@/stores/workspaces'

/**
 * The composer, with one menu above it for two triggers.
 *
 *   `/`  a skill: `/workspace:<name>`, `/<harness>:<name>`, or a bare `/<name>`
 *   `@`  a mention: an entity (that entity runs the job), an Orca project file,
 *        an artifact, a Maka note, a YouTrack issue, a GitHub repository
 *
 * Picking inserts text and nothing else. Resolution happens in the backend when
 * the message is sent, so typing never starts a process or a network call.
 */
const props = defineProps({
  agent: { type: Object, required: true },
  placeholder: { type: String, default: 'Ask anything — / for a skill, @ to mention' },
  /* the thread's machine: only this machine's skill libraries can be read */
  machine: { type: String, default: 'local' },
  /* optional working directory: project skills and @file paths start here */
  baseDir: { type: String, default: '' },
  /* a thread answers one turn at a time; the composer waits for it */
  disabled: { type: Boolean, default: false },
  sending: { type: Boolean, default: false },
  stopping: { type: Boolean, default: false },
  focusShortcut: { type: String, default: '' },
  terminalShortcut: { type: String, default: '' },
  attachments: { type: Array, default: () => [] },
  /* The text still sitting in this thread's box. The store owns it, because a
     draft belongs to a thread and this component only exists for the one on
     screen — switching threads would otherwise take the words with it. */
  draft: { type: String, default: '' },
  /* Why the last send failed, as the store worded it. The band sits above the
     draft, never in the rail, so it can never be mistaken for something you
     type over. Dismissal belongs to this component (see `onKey`). */
  sendError: { type: String, default: '' },
  /* What the box is, for a screen reader. The chat says "Message"; a page that
     docks the same composer for another job says what that job is. */
  label: { type: String, default: 'Message' },
  /* A page whose real action is its own button does not need a second "send" in
     the rail: the attach and enhance controls stay, the arrow and its hint go.
     Cmd+Enter still emits `send` (the shortcut is the composer's). */
  showSend: { type: Boolean, default: true },
  /* a page that draws its own enhance next to the field turns this off, so the
     same action is not offered twice in one box */
  showEnhance: { type: Boolean, default: true },
  /* A box whose answer surface cannot read a file does not offer to attach one:
     the chip would be a promise nothing keeps. Mentions and skills stay. */
  showAttach: { type: Boolean, default: true },
  /* The element that explains a disabled box, when the host has one. */
  describedBy: { type: String, default: '' },
  /* A host whose backend takes plain guidance (automation Ask) turns off the
     `/` skill and `@` mention menus instead of offering syntax it cannot resolve. */
  references: { type: Boolean, default: true },
})
const emit = defineEmits(['send', 'stop', 'enhance', 'dismiss', 'update:attachments', 'update:draft'])

/* Local while you type (the caret, the menu and the growth all need it now);
   the store is told on every change and answers on every thread switch. */
const draft = ref(String(props.draft || ''))

watch(
  () => props.draft,
  (value) => {
    const next = String(value || '')
    if (next === draft.value) return
    draft.value = next
    /* A different thread's text: the `/` or `@` menu belonged to the box we
       just left, so it must not stay open over the wrong conversation. */
    settle()
    nextTick(grow)
  },
  { immediate: true },
)

watch(draft, (value) => {
  if (String(props.draft || '') === value) return
  emit('update:draft', value)
})
const menu = ref([])
const active = ref(0)
const input = ref(null)
const fileInput = ref(null)
const folderInput = ref(null)
const attachMenu = ref(false)
const scanning = ref(false)
const projectSkills = ref([])
const projectScanned = ref('')
let projectPending = false
const sendShortcut = shortcutLabel('send')
const enhanceShortcut = shortcutLabel('enhance-prompt')
/* a keyboard-only feature is unreachable on touch, so the hint is a button */
const canEnhance = computed(() => Boolean(draft.value.trim()) && !props.sending)
/* one library read per machine per composer mount, even if the scan fails */
const requested = new Set()

const open = computed(() => menu.value.length > 0)
const menuMode = ref('slash')
const root = ref(null)
const menuBox = ref(null)
const menuStyle = ref({})
const mentionSources = ref(null)
let mentionAsked = false

/* The typed mentions. A bare `@name` is an entity, so entities are listed from
   the workspace rather than from this table. A kind whose integration is off in
   Account → Integrations is not offered at all: this list is the `@` menu, which
   is the first place the switch promises to change. An account connector still
   *resolves* when off — a token typed out in full is a read someone asked for.
   Orca is the exception, and it is the CLI app itself: resolving it spawns a
   process, so the connector refuses while off rather than working quietly
   behind a switch that says no. */
const MENTION_KINDS = computed(() => {
  const on = mentionSources.value?.integrations || {}
  const gated = (kind) => on[kind] !== false
  /* The connector catalogue owns the service kinds: it is the same table the
     Connectors page renders, so a mention offered here is a mention that
     resolves. A connector with no shipped resolver contributes no entry — which
     is why a custom connector is not offered as `@id:`. */
  const services = (mentionSources.value?.kinds || [])
    .filter((entry) => gated(entry.id))
    .map((entry) => ({ name: entry.name, desc: entry.desc, kind: 'mention' }))
  return [
    ...(props.showAttach
      ? [
          {
            name: '@file:',
            desc: props.baseDir ? 'A file under the base directory' : 'A local file for this turn only',
            kind: 'attachment-file',
          },
          ...(props.machine === 'local'
            ? [
                { name: '@mcp:', desc: 'A workspace MCP server for this turn', kind: 'attachment-mcp' },
                /* A custom connector has no resolver, so there is no query syntax — but
                   it can still be attached as context, which is the honest form. */
                { name: '@connector:', desc: 'A custom connector, as context for this turn', kind: 'attachment-connector' },
              ]
            : []),
        ]
      : []),
    ...services,
    { name: '@thread:', desc: 'Another conversation in this workspace' },
  ]
})

/** `@` right before the caret, with the partial word typed after it. */
function mentionTrigger() {
  const before = draft.value.slice(0, typeof input.value?.selectionStart === 'number' ? input.value.selectionStart : draft.value.length)
  const match = before.match(/(^|[\s(\[])@([A-Za-z0-9._-]*)$/)
  return match ? { start: before.length - match[2].length - 1, query: match[2] } : null
}

function mentionMenu(query) {
  const q = String(query || '').toLowerCase()
  const items = []
  for (const kind of MENTION_KINDS.value) {
    if (kind.name.slice(1).toLowerCase().includes(q)) items.push({ ...kind, kind: 'mention' })
  }
  for (const agent of hub.agents || []) {
    if (!String(agent.name || '').toLowerCase().includes(q)) continue
    items.push({
      name: `@${agent.name}`,
      desc: `Entity · ${agent.harnessLabel || agent.harness || 'harness'}`,
      kind: 'entity',
    })
  }
  /* An Orca project row is an `@orca:` token, so it follows the same switch as
     the row above. `mention.sources` itself is untouched: a project name is a
     read, and the list it answers is the one the Harnesses-style pages show. */
  const projects = mentionSources.value?.integrations?.orca === false ? [] : mentionSources.value?.orca || []
  for (const project of projects) {
    if (!String(project.name || '').toLowerCase().includes(q)) continue
    items.push({ name: `@orca:${project.name}`, desc: `Orca · ${project.path}`, kind: 'orca' })
  }
  return items.slice(0, 8)
}

/** One RPC per composer mount, only once an `@` is actually typed. It is also
    what tells the menu which integrations are on: until it lands nothing gated
    is offered, which is the safe direction — a token must never flash into the
    menu and then vanish. */
async function loadMentionSources() {
  if (mentionAsked) return
  mentionAsked = true
  try {
    mentionSources.value = await call('mention.sources', { workspace: hub.workspace })
  } catch {
    mentionSources.value = { orca: [], integrations: {} }
  }
  /* The first `@` paints before this lands, so the menu is rebuilt once with the
     switches known: a gated kind must not stay offered just because the answer
     was one keystroke late. */
  const at = mentionTrigger()
  if (at && menuMode.value === 'mention') {
    menu.value = mentionMenu(at.query)
    if (active.value > menu.value.length - 1) active.value = 0
  }
}

/* ── live results while a typed mention is being written ──────────── */

const KIND_NAMES = computed(() => new Set(MENTION_KINDS.value.map((kind) => kind.name.slice(1, -1))))
const PAGE = 10
const searching = ref(false)
const loadingMore = ref(false)
const searchState = ref({ key: '', more: false, error: '' })
/* how many rows the menu paints; "Show more" either appends a fetched page or
   raises this, depending on whether the source has more to give */
const visible = ref(PAGE)
/* How many colon-separated fields a kind reads as separate values, with the rest
   of the colon run belonging to the last one. `@gmail:all:from:stripe` is two:
   the scope (`all`) and the query (`from:stripe`). Absent = every field separate,
   which is right for `@file:` and `@thread:`. */
const FIELD_GROUPS = { gmail: 2, drive: 2, gcal: 2, youtube: 2, 'youtube-studio': 2, x: 2, threads: 2 }
let searchTimer = null
let searchSeq = 0
let searchKind = ''
let searchFields = []

/** `@kind:fields` under the caret, still on one word — the live-search trigger. */
function typedMention() {
  const caret =
    typeof input.value?.selectionStart === 'number'
      ? input.value.selectionStart
      : draft.value.length
  const before = draft.value.slice(0, caret)
  const match = before.match(/(^|[\s(\[])@([A-Za-z0-9._-]+):([^\s]*)$/)
  if (!match) return null
  const kind = match[2].toLowerCase()
  if (!KIND_NAMES.value.has(kind)) return null
  /* The fields are colon-separated, but a mention kind may treat a *run* of them
     as one value: `@gmail:work:from:stripe` is a scope and a Gmail query that
     itself holds a colon. `fieldGroups` says how many leading fields are single
     (`2` = scope, then the rest is one query), so the menu searches
     `from:stripe` instead of `from` and `stripe` separately. */
  const parts = match[3] === '' ? [''] : match[3].split(':')
  const groups = FIELD_GROUPS[kind]
  const fields =
    !groups || parts.length <= groups ? parts : [...parts.slice(0, groups - 1), parts.slice(groups - 1).join(':')]
  return { kind, fields }
}

function toMenuItems(items, kind = '') {
  return (items || []).map((item) => ({
    name: item.insert,
    desc: item.label,
    title: item.detail || '',
    kind: 'result',
    /* Only a **result row** becomes a chip, and only when it names a real object.
       The scope-completion rows (`@drive:avery:`) carry no id: they are a
       step on the way to one, so they insert text like every other prefix. Without
       this check, Tab on a completion row created an empty chip. */
    accountKind: ACCOUNT_KINDS[kind] && item.id ? kind : '',
    id: item.id || '',
    url: item.url || '',
    account: item.account || '',
    detail: item.detail || '',
    /* The row's readable label — a filename, a subject, a video title. `name` is
       the *insert token*, so a chip built from it showed `@drive:…:id:…` instead of
       the file. The label is already in hand from the very query that produced this
       row, so it is cached with the chip and no extra request is made. */
    label: item.label || '',
  }))
}

function stopSearch() {
  clearTimeout(searchTimer)
  searchTimer = null
  searching.value = false
  loadingMore.value = false
  searchSeq += 1
  searchState.value = { key: '', more: false, error: '' }
}

/* Debounced, and stale answers are dropped: typing fast must never paint the
   results of a query two keystrokes ago. */
function scheduleSearch(kind, fields) {
  const key = `${kind}:${fields.join(':')}`
  searchKind = kind
  searchFields = fields
  if (searchState.value.key === key) return

  /* Without a base directory there is nothing to list; the note asks for a
     path. With one, the menu is a real file picker for that folder. */
  if (kind === 'file' && !props.baseDir) {
    menu.value = []
    searchState.value = { key, more: false, error: '' }
    searching.value = false
    return
  }
  if (kind === 'mcp') {
    const needle = fields.join(':').toLowerCase()
    const names = (workspaces.mcp?.names || []).filter((name) =>
      String(name).toLowerCase().includes(needle),
    )
    menu.value = names.map((name) => ({
      name: `@mcp:${name} `,
      desc: 'Workspace MCP server · this turn only',
      kind: 'result',
    }))
    searchState.value = { key, more: false, error: '' }
    searching.value = false
    return
  }

  clearTimeout(searchTimer)
  const seq = ++searchSeq
  searching.value = true
  visible.value = PAGE
  searchTimer = setTimeout(async () => {
    try {
      const data = await call('mention.search', {
        workspace: hub.workspace,
        kind,
        fields,
        limit: PAGE,
        offset: 0,
        dir: props.baseDir || '',
      })
      if (seq !== searchSeq) return
      searchState.value = { key, more: Boolean(data?.more), error: '' }
      menu.value = toMenuItems(data?.items, kind)
    } catch (error) {
      if (seq !== searchSeq) return
      searchState.value = { key, more: false, error: String(error?.message || error) }
      menu.value = []
    } finally {
      if (seq === searchSeq) searching.value = false
    }
  }, 180)
}

/** Fetch the next page from the source, or reveal rows already in hand. */
async function loadMore() {
  if (loadingMore.value || searching.value) return
  if (menuMode.value === 'mention-search' && searchState.value.more) {
    loadingMore.value = true
    const seq = searchSeq
    try {
      const data = await call('mention.search', {
        workspace: hub.workspace,
        kind: searchKind,
        fields: searchFields,
        limit: PAGE,
        offset: menu.value.length,
        dir: props.baseDir || '',
      })
      if (seq !== searchSeq) return
      menu.value = [...menu.value, ...toMenuItems(data?.items, searchKind)]
      searchState.value = { ...searchState.value, more: Boolean(data?.more) }
      visible.value = menu.value.length
    } catch (error) {
      if (seq === searchSeq) searchState.value = { ...searchState.value, error: String(error?.message || error), more: false }
    } finally {
      if (seq === searchSeq) loadingMore.value = false
    }
    return
  }
  visible.value += PAGE
}
const shown = computed(() => menu.value.slice(0, visible.value))
const hasMore = computed(
  () =>
    menu.value.length > visible.value ||
    (menuMode.value === 'mention-search' && searchState.value.more),
)
/* A single slash follows the thread's machine; a double slash asks for the
   local library explicitly. */
const machineInfo = computed(() => workspaces.skillNamesByMachine.local || null)
const remoteInfo = computed(() => workspaces.remoteSkills[props.machine] || null)

/* The menu is the only feedback the composer has, so an empty list still needs
   one line: a machine whose libraries cannot be read, a failed scan, or a
   machine that simply has no skills. */
const note = computed(() => {
  if (props.disabled) return ''
  if (menu.value.length || searching.value) return ''
  if (menuMode.value === 'mention-search') {
    if (searchKind === 'file') {
      if (!props.baseDir) return 'Type a path after @file: — a space finishes it.'
      return `No match under ${props.baseDir} — keep typing or pick one below.`
    }
    if (searchKind === 'mcp') return 'No MCP server by that name in this workspace.'
    return searchState.value.error || 'No match yet — keep typing, or Esc and send it as written.'
  }
  if (!draft.value.startsWith('/')) return ''
  const localPrefix = draft.value.startsWith('//')
  if (props.machine !== 'local' && !localPrefix) {
    const remote = remoteInfo.value
    if (!remote) return scanning.value ? `Reading skills on ${props.machine}…` : ''
    if (remote.error) return remote.error
    if (!remote.items?.length) return `No skills installed on ${props.machine}.`
    return ''
  }
  const info = machineInfo.value
  if (!info) return ''
  if (info.note) return info.note
  if (info.error) return info.error
  if (!info.items?.length) {
    return 'No skills on this machine yet — attach one in Workspace → Skills.'
  }
  return ''
})
const boxOpen = computed(() => open.value || Boolean(note.value) || scanning.value || searching.value)

function addAttachment(entry) {
  const key = `${entry.kind}:${entry.value || entry.name || ''}`
  if (props.attachments.some((item) => `${item.kind}:${item.value || item.name || ''}` === key)) return
  emit('update:attachments', [...props.attachments, entry])
}

function removeAttachment(index) {
  emit('update:attachments', props.attachments.filter((_, at) => at !== index))
}

/* The account-bearing connectors: a picked message/file/post is an attachment
   whose `value` is the provider's own id, so the resolver does a direct read and
   the chip can show — and link to — the real thing. */
const ACCOUNT_KINDS = {
  gmail: 'Gmail',
  drive: 'Drive',
  gcal: 'Calendar',
  youtube: 'YouTube',
  'youtube-studio': 'YouTube Studio',
  x: 'X',
}
/* The chip's `kind` is the mention head (`drive`), but the brand mark's slug is the
   connector id (`google-drive`). One map, so a Drive chip wears the Drive mark
   instead of falling through to the generic terminal glyph. */
const ACCOUNT_MARKS = {
  gmail: 'gmail',
  drive: 'google-drive',
  gcal: 'google-calendar',
  youtube: 'youtube',
  'youtube-studio': 'youtube-studio',
  x: 'x',
  /* the mention head and the catalog id differ here, so the mark is named once */
  opendesign: 'open-design',
}
const markOf = (entry) => ACCOUNT_MARKS[String(entry?.kind || '')] || String(entry?.kind || '')

function attachmentLabel(entry) {
  if (AccountKinds(entry)) return `${ACCOUNT_KINDS[entry.kind]} · ${accountName(entry)}`
  if (entry.kind === 'mcp') return `MCP · ${entry.name || entry.value}`
  if (entry.kind === 'connector') return `Connector · ${entry.name || entry.value}`
  const value = String(entry.value || entry.path || entry.name || '')
  return `File · ${value.split(/[\\/]/).pop() || 'file'}`
}

/** Is this chip a picked connector object (message, file, video, post)? */
const AccountKinds = (entry) => Boolean(ACCOUNT_KINDS[String(entry?.kind || '')])

/** What a person calls this object — a filename, a subject, a title. The id is the
 *  identity, never the name; it is shown in the dialog where it belongs. */
const accountName = (entry) =>
  String(entry?.label || entry?.name || entry?.value || '').split(' — ')[0].trim() || String(entry?.value || '')

/* What the dialog shows about a picked object. Everything here was already in hand
   when the row was picked — the label, the account, the detail line and the link
   all came back from the same query — so opening the dialog costs no request. */
const attachmentFacts = computed(() => {
  const entry = attachmentOpen.value
  if (!entry) return []
  const facts = []
  /* The detail line is `<account> · <type> · <date>` from the resolver; the account
     is already in the subtitle, so it is dropped here rather than repeated. */
  const parts = String(entry.detail || '')
    .split(' · ')
    .map((part) => part.trim())
    .filter((part) => part && part !== entry.account)
  if (parts.length === 1) facts.push({ k: 'detail', v: parts[0] })
  else if (parts.length > 1) {
    facts.push({ k: 'type', v: parts[0] })
    facts.push({ k: 'modified', v: parts.slice(1).join(' · ') })
  }
  return facts
})

/* The detail dialog for a picked object. `Esc` is registered with the app's one
   handler, never a local keydown (`DESIGN.md`). */
const attachmentOpen = ref(null)
const openAttachment = (entry) => {
  attachmentOpen.value = entry
}
const closeAttachment = () => {
  attachmentOpen.value = null
}
useDialogDismiss({ active: () => Boolean(attachmentOpen.value), close: closeAttachment })

/* The `/` and `@` menu is a surface too: Escape closes it before it reaches the
   dialog the composer sits in. Without this the composer's own keydown never
   fires — the stack listens in capture phase and takes the key first. */
useDialogDismiss({ active: () => boxOpen.value, close: settle })

watch(
  [boxOpen, () => menu.value.length, scanning, searching, note],
  () => {
    if (boxOpen.value) nextTick(placeMenu)
  },
)

/* The `/` and `@` menu is teleported to <body>: inside a dialog whose body
   scrolls, a menu that opens upward was clipped by the body's top edge. Same
   rule as `PickMenu` — a popover is never a child of the box it belongs to. */
function placeMenu() {
  const trigger = root.value
  const el = menuBox.value
  if (!trigger || !el) return
  const rect = trigger.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(rect.width, vw - 16)
  const left = Math.min(Math.max(8, rect.left), vw - width - 8)
  menuStyle.value = { left: `${left}px`, top: '0px', width: `${width}px`, maxHeight: '320px' }
  const height = el.offsetHeight
  const below = vh - rect.bottom - 12
  const above = rect.top - 12
  const down = below >= Math.min(height, 220) || below >= above
  const maxHeight = Math.max(120, Math.min(320, down ? below : above))
  const shown = Math.min(height, maxHeight)
  menuStyle.value = {
    left: `${left}px`,
    top: `${down ? Math.min(rect.bottom + 6, vh - shown - 8) : Math.max(8, rect.top - shown - 6)}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`,
  }
}

function onMenuViewportChange() {
  if (boxOpen.value) placeMenu()
}

/** Move complete `@file:` / `@mcp:` / `@connector:` tokens below the prompt. */
function harvestAttachments(final = false) {
  const pattern = final
    ? /(^|[\s([])@(file|mcp|connector):(?:"([^"]+)"|([^\s]+))(?=\s|$)/g
    : /(^|[\s([])@(file|mcp|connector):(?:"([^"]+)"|([^\s]+))(?=\s)/g
  const matches = [...String(draft.value || '').matchAll(pattern)]
  if (!matches.length) return false
  let text = draft.value
  const next = [...props.attachments]
  const seen = new Set(next.map((entry) => `${entry.kind}:${entry.value || entry.name || ''}`))
  for (const match of [...matches].reverse()) {
    const value = String(match[3] || match[4] || '').trim()
    if (!value) continue
    if ((match[2] === 'mcp' || match[2] === 'connector') && props.machine !== 'local') continue
    const start = match.index + match[1].length
    const end = match.index + match[0].length
    text = `${text.slice(0, start)}${text.slice(end)}`
    const key = `${match[2]}:${value}`
    if (!seen.has(key)) {
      seen.add(key)
      next.push({ kind: match[2], value, name: value })
    }
  }
  draft.value = text.replace(/[ \t]{2,}/g, ' ').trim()
  if (next.length !== props.attachments.length) emit('update:attachments', next)
  return true
}

async function scanNames() {
  const cached = workspaces.skillNamesByMachine.local
  if (cached && !cached.error) return
  scanning.value = true
  try {
    await loadSkillNames({ machine: 'local', force: Boolean(cached?.error) })
  } finally {
    scanning.value = false
  }
}

/* Project skills live in the base directory, not in this machine's libraries:
   `.claude/skills`, `.agents/skills` and the rest. One scan per directory. */
async function scanProject() {
  if (!props.baseDir || props.machine !== 'local') {
    projectSkills.value = []
    projectScanned.value = ''
    return
  }
  if (projectScanned.value === props.baseDir || projectPending) return
  projectPending = true
  try {
    const data = await call('skills.scanDir', { dir: props.baseDir })
    if (data?.dir === props.baseDir) {
      projectSkills.value = data.items || []
      projectScanned.value = data.dir
    }
  } catch {
    projectSkills.value = []
  } finally {
    projectPending = false
  }
}

watch(
  () => props.baseDir,
  () => {
    projectSkills.value = []
    projectScanned.value = ''
    if (draft.value.startsWith('/')) refresh()
  },
)

function refresh() {
  if (props.disabled) return
  if (!props.references) {
    settle()
    return
  }
  harvestAttachments(false)

  const typed = typedMention()
  if (typed) {
    menuMode.value = 'mention-search'
    scheduleSearch(typed.kind, typed.fields)
    if (active.value > menu.value.length - 1) active.value = 0
    return
  }
  stopSearch()

  const at = mentionTrigger()
  if (at) {
    menuMode.value = 'mention'
    menu.value = mentionMenu(at.query)
    if (active.value > menu.value.length - 1) active.value = 0
    loadMentionSources()
    return
  }

  menuMode.value = 'slash'
  visible.value = PAGE
  const localPrefix = draft.value.startsWith('//')
  const remote = props.machine !== 'local' && !localPrefix
  menu.value = slashMenu(
    draft.value,
    props.agent,
    props.machine,
    workspaces.remoteSkills[props.machine]?.items || [],
    localPrefix,
    projectSkills.value,
  )
  if (active.value > menu.value.length - 1) active.value = 0
  if (draft.value.startsWith('/') && props.baseDir && props.machine === 'local') {
    if (projectScanned.value !== props.baseDir) {
      scanProject().then(() => {
        if (draft.value.startsWith('/')) refresh()
      })
    }
  }
  if (remote) {
    if (!workspaces.remoteSkills[props.machine]) loadRemoteSkills(props.machine).catch(() => {})
    return
  }
  /* The names-only scan is the expensive half of the menu; it starts the first
     time a `/` is typed for a machine, never on mount, and never repeats per
     keystroke. The full library is only read when the Skills page asks for it. */
  if (draft.value.startsWith('/') && !requested.has('local')) {
    requested.add('local')
    const cached = workspaces.skillNamesByMachine.local
    if (cached && !cached.error) return
    scanNames()
  }
}

/* A skill created in another surface (or by the agent during a turn) replaces
   `hub.skills`; an open `/` menu should pick it up without a reload. */
watch(
  () => hub.skills,
  () => {
    if (draft.value.startsWith('/')) refresh()
  },
)

/* the scan is async: when it lands, fill in the draft on screen */
watch(
  () => [workspaces.skillNamesByMachine.local, workspaces.remoteSkills[props.machine], props.machine],
  () => {
    if (draft.value.startsWith('/')) refresh()
  },
)

function closeMenu() {
  menu.value = []
}

/* A pick, a token insert or a send ends the menu outright: the rows, the
   spinner and any note left over from the query that produced them all go, so
   no "No match yet" line can outlive the search it belonged to. */
function settle() {
  closeMenu()
  stopSearch()
  menuMode.value = 'slash'
  searchKind = ''
}

/* A textarea that grows with the draft, then scrolls at a sane ceiling. The
   border belongs to the dock, not to this field, so there is only one box.
   The ceiling is read from CSS (`.slash-input { max-height }`) instead of being
   repeated here: a number written twice drifts, and a draft that stops growing
   at five lines is the bug that produced this comment. */
function grow() {
  const el = input.value
  if (!el) return
  el.style.height = 'auto'
  const ceiling = Number.parseFloat(getComputedStyle(el).maxHeight) || 108
  const next = Math.min(el.scrollHeight, ceiling)
  el.style.height = `${next}px`
  el.style.overflowY = el.scrollHeight > ceiling ? 'auto' : 'hidden'
}

watch(draft, () => nextTick(grow))
/* The ceiling is viewport-relative, so a resized window changes how much room a
   long draft gets. Without this the box keeps the height it had at mount. */
function regrow() {
  nextTick(grow)
}
onMounted(() => {
  window.addEventListener('resize', onMenuViewportChange)
  window.addEventListener('scroll', onMenuViewportChange, true)
  nextTick(grow)
  window.addEventListener('resize', regrow)
})
onBeforeUnmount(() => window.removeEventListener('resize', regrow))

function submit() {
  if (props.disabled) return
  harvestAttachments(true)
  const text = draft.value.trim()
  if (!text && !props.attachments.length) return
  emit('send', text || 'Use the attached resources.')
  draft.value = ''
  settle()
  nextTick(() => {
    grow()
    input.value?.focus()
  })
}

function pick(cmd) {
  /* An informational row ("no channel matches …") carries no insert: accepting it
     would write a broken mention or an empty chip. */
  if (!cmd || !cmd.name) return
  /* An account-bearing result is a *thing*, not a search: it becomes a chip whose
     value is the provider id. That keeps the prompt clean, makes the mention one
     direct read instead of a search, and gives the chip a real link to open. */
  if (cmd.accountKind && cmd.id) {
    addAttachment({
      kind: cmd.accountKind,
      /* `value` is the identity the turn reads; `label` is what a person sees. */
      value: cmd.id,
      label: cmd.label || cmd.id,
      detail: cmd.detail || '',
      url: cmd.url || '',
      account: cmd.account || '',
    })
    /* The partial token the person typed is no longer needed: the chip carries it. */
    const el2 = input.value
    const textNow = draft.value
    const caretNow = typeof el2?.selectionStart === 'number' ? el2.selectionStart : textNow.length
    const beforeNow = textNow.slice(0, caretNow)
    const partialNow = beforeNow.match(/(^|\s)[/@][^\s]*$/)
    if (partialNow) {
      const startNow = beforeNow.length - partialNow[0].trimStart().length
      draft.value = `${textNow.slice(0, startNow)}${textNow.slice(caretNow)}`.trim()
    }
    settle()
    nextTick(() => {
      el2?.focus()
      grow()
    })
    return
  }
  const el = input.value
  const text = draft.value
  const caret = typeof el?.selectionStart === 'number' ? el.selectionStart : text.length
  /* replace the partial token under the caret instead of appending, so a
     reference picked mid-draft lands where it was being typed */
  const before = text.slice(0, caret)
  const partial = before.match(/(^|\s)[/@][^\s]*$/) || before.match(/(^|\s)@$/)
  const start = partial ? before.length - partial[0].trimStart().length : caret
  /* A row that ends in `:` is a *prefix* being completed (`@gmail:avery:`),
     so the caret goes right after the colon with no space — otherwise the space
     closes the menu and the person has to retype the token they just picked. */
  const insert = cmd.name.endsWith(':') ? cmd.name : `${cmd.name} `
  const next = `${text.slice(0, start)}${insert}${text.slice(caret)}`
  draft.value = next
  harvestAttachments(false)
  settle()
  nextTick(() => {
    const at = start + insert.length
    el?.focus()
    try {
      el?.setSelectionRange(at, at)
    } catch {
      /* a detached input; the draft is still correct */
    }
    grow()
  })
}

function onKey(e) {
  if (matchesShortcut('send', e)) {
    e.preventDefault()
    submit()
    return
  }
  /* Shift+Enter is always a newline, including while the command menu is up. */
  if (e.key === 'Enter' && e.shiftKey) return
  /* Escape closes the box whatever it holds — rows, the spinner, or only the
     note — so it has to be handled before the rows guard below. */
  if (e.key === 'Escape' && boxOpen.value) {
    e.preventDefault()
    settle()
    return
  }
  /* A failed send is the innermost thing on screen and the one Escape clears
     first, through the same function as its ×, so the band and the button can
     never disagree. THE ATTACH MENU'S OWN Escape is registered with
     `useDialogDismiss` and lands first, because that listener is capture-phase. */
  if (e.key === 'Escape' && props.sendError) {
    e.preventDefault()
    emit('dismiss')
    return
  }
  if (!open.value) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    active.value =
      e.key === 'ArrowDown'
        ? Math.min(shown.value.length - 1, active.value + 1)
        : Math.max(0, active.value - 1)
  } else if (e.key === 'Tab') {
    e.preventDefault()
    pick(shown.value[active.value])
  } else if (e.key === 'Enter') {
    const item = shown.value[active.value]
    if (item && draft.value.trim() !== item.name) {
      e.preventDefault()
      pick(item)
    }
  }
}

/* a short delay so a click on a menu row lands before the menu closes */
function onBlur() {
  setTimeout(closeMenu, 120)
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let at = 0; at < bytes.length; at += chunk) {
    binary += String.fromCharCode(...bytes.subarray(at, at + chunk))
  }
  return btoa(binary)
}

async function addFiles(fileList) {
  const files = [...(fileList || [])]
  if (!files.length) return
  for (const file of files) {
    if (file.size > 25 * 1024 * 1024) continue
    let data = ''
    try {
      data = toBase64(await file.arrayBuffer())
    } catch {
      continue
    }
    const name = file.webkitRelativePath || file.name || 'file'
    addAttachment({ kind: 'file', name, data })
  }
}

function entryFile(entry, prefix) {
  return new Promise((resolve) => {
    entry.file(
      (file) => {
        resolve({
          name: prefix ? `${prefix}/${file.name}` : file.name,
          size: file.size,
          arrayBuffer: () => file.arrayBuffer(),
        })
      },
      () => resolve(null),
    )
  })
}

async function readDirectory(entry, prefix, out) {
  const reader = entry.createReader()
  while (out.length < 1000) {
    const batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])))
    if (!batch.length) break
    for (const child of batch) {
      if (out.length >= 1000) break
      if (child.isFile) {
        const file = await entryFile(child, prefix)
        if (file) out.push(file)
      } else if (child.isDirectory) {
        await readDirectory(child, prefix ? `${prefix}/${child.name}` : child.name, out)
      }
    }
  }
}

async function addDrop(dataTransfer) {
  const items = [...(dataTransfer?.items || [])]
  const files = []
  for (const item of items) {
    if (files.length >= 1000) break
    const entry = item.webkitGetAsEntry?.()
    if (entry?.isFile) {
      const file = await entryFile(entry, '')
      if (file) files.push(file)
    } else if (entry?.isDirectory) {
      await readDirectory(entry, entry.name, files)
    }
  }
  if (files.length) await addFiles(files)
  else await addFiles(dataTransfer?.files)
}

function onFileInput(event) {
  const files = event.target?.files
  addFiles(files)
  if (event.target) event.target.value = ''
}

function openFiles() {
  attachMenu.value = false
  fileInput.value?.click()
}

function openFolder() {
  attachMenu.value = false
  folderInput.value?.click()
}

function onDocumentClick(event) {
  if (!attachMenu.value) return
  if (!event.target?.closest?.('.attach-picker')) attachMenu.value = false
}

useDialogDismiss({
  active: () => attachMenu.value,
  close: () => (attachMenu.value = false),
})

/* The `/` and `@` menu is a surface of its own: Escape closes the menu, not the
   dialog that is hosting the composer. Registered here because the composer is
   the thing that opened it, and the stack closes what opened last first. */
useDialogDismiss({
  active: () => open.value,
  close: () => settle(),
})

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))

function insertToken(token) {
  const space = draft.value && !/\s$/.test(draft.value) ? ' ' : ''
  draft.value = `${draft.value}${space}${token}`
  settle()
  nextTick(() => {
    input.value?.focus()
    grow()
  })
}

function focus() {
  nextTick(() => input.value?.focus())
}

function restore(text) {
  draft.value = String(text || '')
  nextTick(() => {
    grow()
    input.value?.focus()
    const end = draft.value.length
    input.value?.setSelectionRange(end, end)
  })
}

defineExpose({ focus, addFiles, addDrop, restore })
</script>

<template>
  <div ref="root" class="slash-compose">
    <Teleport to="body">
      <div
        v-if="boxOpen"
        ref="menuBox"
        class="ask-cmdbox"
        data-open="1"
        :style="menuStyle"
        :role="open ? 'listbox' : null"
        :aria-label="menuMode.startsWith('mention') ? 'Mentions' : 'Skills'"
      >
      <div v-if="scanning || searching" class="ask-cmd-loading" role="status">
        <span class="model-spin" aria-hidden="true"></span>
        {{ searching ? 'Searching…' : 'Scanning skill libraries…' }}
      </div>
      <p v-if="note" class="ask-cmd-note" role="status">{{ note }}</p>
      <button
        v-for="(c, i) in shown"
        :key="c.name"
        class="ask-cmd"
        type="button"
        role="option"
        :title="c.title || undefined"
        :aria-selected="i === active ? 'true' : 'false'"
        :data-on="i === active ? '1' : '0'"
        @mousedown.prevent
        @click="pick(c)"
      >
        <span class="name">{{ c.name }}</span>
        <!-- The badge is what marks a bookmark: the description says the same
             thing for every workspace skill, so the indicator cannot be text. -->
        <span v-if="c.startsFrom" class="starter" title="This skill is in the entity's Starts from list">Starts here</span>
        <span class="desc">{{ c.desc }}</span>
        <span class="k">{{ c.kind }}</span>
      </button>
      <button
        v-if="hasMore"
        class="ask-cmd-more"
        type="button"
        :disabled="loadingMore"
        @mousedown.prevent
        @click="loadMore"
      >
        {{ loadingMore ? 'Loading…' : `Show ${PAGE} more` }}
      </button>
      </div>
    </Teleport>

    <form class="slash-form" @submit.prevent="submit">
      <!-- The failure band is the first line of the message band, above the
           textarea: it can never sit under the caret. The draft is preserved
           behind it, and neither action here clears it. -->
      <div v-if="sendError" class="cp-alert" role="alert">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
          <path d="M8 2.6l5.6 10.2H2.4z" stroke-linejoin="round" />
          <path d="M8 6.4v3" />
          <circle cx="8" cy="11.4" r="0.7" fill="currentColor" stroke="none" />
        </svg>
        <span class="grow">{{ sendError }}</span>
        <button class="retry" type="button" @click="submit">Try again</button>
        <button class="dismiss" type="button" aria-label="Dismiss error" @click="emit('dismiss')">×</button>
      </div>
      <textarea
        ref="input"
        v-model="draft"
        class="slash-input"
        rows="1"
        :placeholder="placeholder"
        autocomplete="off"
        spellcheck="false"
        :aria-label="label"
        :aria-describedby="describedBy || undefined"
        :title="focusShortcut ? `Message (${focusShortcut} to focus)` : 'Message'"
        :disabled="disabled"
        @input="refresh"
        @keydown="onKey"
        @blur="onBlur"
      ></textarea>
      <div class="slash-actions">
        <span v-if="showAttach" class="attach-picker">
          <button
            class="attach-btn"
            type="button"
            title="Attach file or folder"
            aria-label="Attach file or folder"
            aria-haspopup="menu"
            :aria-expanded="attachMenu ? 'true' : 'false'"
            :disabled="disabled"
            @click.stop="attachMenu = !attachMenu"
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M6.2 8.8l4.6-4.6a2.1 2.1 0 013 3l-5.6 5.6a3.4 3.4 0 01-4.8-4.8l5.2-5.2" />
            </svg>
          </button>
          <span v-if="attachMenu" class="attach-menu" role="menu">
            <button type="button" role="menuitem" @click="openFiles">Attach files…</button>
            <button type="button" role="menuitem" @click="openFolder">Attach folder…</button>
          </span>
        </span>
        <!-- The legend is focus-only and hands its slot to the enhance button:
             a hint needs an empty draft, enhance needs text. Both are visible
             whenever they are the only thing in the rail (and so is the
             `Working…` status, which nobody should have to focus to read). -->
        <span class="slash-hint" :data-working="sending ? '1' : '0'" :data-enh="canEnhance ? '1' : '0'">
          <template v-if="stopping">Stopping…</template>
          <template v-else-if="sending">Working…</template>
          <template v-else-if="!canEnhance">
            <template v-if="showSend">
              <kbd>{{ sendShortcut }}</kbd> to send
              <template v-if="terminalShortcut">
                <span class="slash-hint-sep" aria-hidden="true">·</span>
                <span class="slash-hint-term"><kbd>{{ terminalShortcut }}</kbd> terminal</span>
              </template>
            </template>
          </template>
          <button
            v-if="canEnhance && showEnhance"
            class="slash-enh"
            type="button"
            :title="`Enhance this prompt (${enhanceShortcut})`"
            aria-label="Enhance this prompt"
            aria-haspopup="dialog"
            @click="emit('enhance')"
          >
            <svg class="enh-spark" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
              <path d="M8 1.8l1.5 4.7L14.2 8l-4.7 1.5L8 14.2l-1.5-4.7L1.8 8l4.7-1.5z" />
              <path d="M12.6 2.2l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5z" opacity=".55" />
            </svg>
            Enhance
          </button>
        </span>
        <span class="slash-grow"></span>
        <button
          v-if="sending"
          class="go go-stop"
          type="button"
          data-sfx="off"
          :disabled="stopping"
          :title="stopping ? 'Stopping…' : 'Stop agent'"
          :aria-label="stopping ? 'Stopping agent' : 'Stop agent'"
          @click="emit('stop')"
        >
          <span v-if="stopping" class="model-spin" aria-hidden="true"></span>
          <svg v-else viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <rect x="4.4" y="4.4" width="7.2" height="7.2" rx="1.2" />
          </svg>
        </button>
        <button
          v-else-if="showSend"
          class="go"
          type="submit"
          data-sfx="off"
          :disabled="disabled || (!draft.trim() && !attachments.length)"
          :title="`Send message (${sendShortcut})`"
          aria-label="Send message"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M8 13V3M4 7l4-4 4 4" />
          </svg>
        </button>
      </div>
    </form>

    <!-- The chips hang under the rail, inside the message band, so a long
         attachment list grows the card and never the field. Their box is
         `.cp-chip` in `chat.css`. -->
    <div v-if="attachments.length" class="attach-chips attach-chips--dock">
      <span
        v-for="(entry, index) in attachments"
        :key="`${entry.kind}:${entry.value || entry.name}`"
        class="attach-chip cp-chip"
        :data-account="AccountKinds(entry) ? '1' : '0'"
      >
        <!-- A picked message/file/post is a link to a detail dialog: the value is
             the provider's id, so the dialog is the only way to see what it is.
             Everything else keeps main's plain chip. -->
        <button
          v-if="AccountKinds(entry)"
          class="nm cp-chip-open"
          type="button"
          :title="`${attachmentLabel(entry)} — view details`"
          :aria-label="`What is ${attachmentLabel(entry)}`"
          @click="openAttachment(entry)"
        >
          <span class="attach-chip-mark" aria-hidden="true">
            <IntegrationMark :name="markOf(entry)" :size="14" />
          </span>
          <span class="attach-chip-name">{{ accountName(entry) }}</span>
        </button>
        <span v-else class="nm">{{ attachmentLabel(entry) }}</span>
        <button class="x" type="button" :aria-label="`Remove ${attachmentLabel(entry)}`" @click="removeAttachment(index)">×</button>
      </span>
    </div>

    <Teleport to="body">
      <div v-if="attachmentOpen" class="cxn-scrim" @click.self="closeAttachment">
        <div class="cxn-dialog" role="dialog" aria-labelledby="attach-dialog-h">
          <!-- The object first, in the shape a person knows: its mark, its name, and
               what kind of thing it is. The id is the last row, not the headline. -->
          <div class="attach-detail-head">
            <span class="attach-detail-mark" aria-hidden="true">
              <IntegrationMark :name="markOf(attachmentOpen)" :size="22" />
            </span>
            <div class="attach-detail-id">
              <h2 id="attach-dialog-h">{{ accountName(attachmentOpen) }}</h2>
              <p class="sub">
                {{ ACCOUNT_KINDS[attachmentOpen.kind] }}
                <template v-if="attachmentOpen.account">
                  · {{ attachmentOpen.account }}
                </template>
              </p>
            </div>
          </div>

          <dl v-if="attachmentFacts.length" class="cxn-facts">
            <template v-for="fact in attachmentFacts" :key="fact.k">
              <dt>{{ fact.k }}</dt>
              <dd :title="fact.v">{{ fact.v }}</dd>
            </template>
          </dl>

          <details class="attach-detail-technical">
            <summary>Identifier</summary>
            <p>
              <code class="mono">{{ attachmentOpen.value }}</code>
            </p>
            <p class="acct-note">
              The mention names this one exact object, so the turn reads it directly
              instead of searching for words.
            </p>
          </details>

          <div class="cxn-acts">
            <a
              v-if="attachmentOpen.url"
              class="btn btn-sm btn-primary"
              :href="attachmentOpen.url"
              target="_blank"
              rel="noreferrer noopener"
            >
              Open in {{ ACCOUNT_KINDS[attachmentOpen.kind] }}
            </a>
            <span class="spacer"></span>
            <button class="btn btn-sm" type="button" @click="closeAttachment">Close</button>
          </div>
        </div>
      </div>
    </Teleport>

    <input
      ref="fileInput"
      class="attach-file-input"
      type="file"
      multiple
      @change="onFileInput"
    />
    <input
      ref="folderInput"
      class="attach-file-input"
      type="file"
      webkitdirectory
      directory
      multiple
      @change="onFileInput"
    />
  </div>
</template>

<style scoped>
/* Everything else on this card lives with the dock: `.cp-dock` in `chat.css`
   styles the bands as one card, the field, the rail, the chips and the alert.
   What stays here is the part that belongs to the component alone. */
/* An enhance carries text, so it is always visible once there is a draft. It is
   a quiet action, not a keycap: a sparkle and a word, with the shortcut in the
   tooltip — a key hint inside a bordered button read like a key inside a key.
   It lives here, not in `.cp-dock`: the same composer is docked on the goal page,
   where a dock-scoped rule would leave it looking like a raw `<button>`. */
.slash-enh {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  margin: 0 0 0 2px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: none;
  color: var(--ink-2);
  font-family: var(--font);
  font-size: var(--fs-secondary);
  letter-spacing: 0;
  cursor: pointer;
  transition: background-color 0.14s ease-out, border-color 0.14s ease-out, color 0.14s ease-out;
}
.slash-enh:hover {
  background: var(--surface);
  border-color: var(--border);
  color: var(--ink);
}
.slash-enh .enh-spark {
  flex: none;
  color: var(--muted);
}
.slash-enh:hover .enh-spark {
  color: var(--accent-ink);
}
@media (prefers-reduced-motion: reduce) {
  .slash-enh {
    transition: none;
  }
}
.attach-file-input {
  display: none;
}
.attach-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.attach-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 6px);
  z-index: 40;
  min-width: 154px;
  padding: 3px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  box-shadow: 0 10px 24px -10px rgba(10, 10, 10, 0.28);
}
.attach-menu button {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--ink-2);
  font-family: var(--font-body);
  font-size: var(--fs-secondary);
  text-align: left;
  cursor: pointer;
}
.attach-menu button:hover {
  background: var(--surface);
  color: var(--fg);
}
/* The paperclip is a 26 px ghost, not a 30 px outlined circle: two equal
   circles 8 px apart read as a toggle pair, which made the old rail look like a
   machine with two buttons of equal importance. */
.attach-btn {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--r-xs);
  background: none;
  color: var(--muted);
  cursor: pointer;
  transition: background 0.12s ease-out, color 0.12s ease-out;
}
.attach-btn:hover:not(:disabled) {
  background: var(--surface-2);
  color: var(--ink);
}
.attach-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.attach-btn svg {
  width: 14px;
  height: 14px;
}
/* The chip's geometry, its `.nm` label and its `.x` remove button are the dock's
   (`chat.css`). What is added here is only the *account-bearing* part: a picked
   message, file, video or post is an object you can inspect.
   Where the row hangs still belongs to the composer: aligned to the field's own
   text edge, and clear of the card's border at the bottom. */
.attach-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.attach-chips--dock {
  /* The field's own text edge (`10px 11px`), so a chip starts where the typed
     line starts. The bottom is a step more than the rail's 4px because this is
     the card's last row: with a chip flush to the border the scroll bar and the
     corner radius both read as clipped. */
  padding: 2px 10px 9px 11px;
}
.cp-chip-open {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  border: 0;
  background: none;
  padding: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.cp-chip-open:hover .attach-chip-name {
  text-decoration: underline;
  text-underline-offset: 2px;
}
/* The mark is the provider, so two chips are told apart at a glance. */
.attach-chip-mark {
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  flex: none;
}
.attach-chip-mark svg {
  display: block;
  width: 14px;
  height: 14px;
}
.attach-chip-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* A picked object wears the body ink rather than the muted file-chip grey: it is
   something you can open, not a path you attached. It also gets more of the row
   than the dock's 240px file cap, because its name is a real title — a YouTube
   video title truncated to 240px is a stub you cannot tell apart from another. */
.cp-chip[data-account='1'] {
  color: var(--ink-2);
  max-width: min(100%, 420px);
}
</style>

onBeforeUnmount(() => {
  window.removeEventListener('resize', onMenuViewportChange)
  window.removeEventListener('scroll', onMenuViewportChange, true)
})
