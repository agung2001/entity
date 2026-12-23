<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ArtifactDialog from '@/components/ArtifactDialog.vue'
import ChatHarnessDialog from '@/components/ChatHarnessDialog.vue'
import ChatMcpDialog from '@/components/ChatMcpDialog.vue'
import CloneConsentCard from '@/components/CloneConsentCard.vue'
import DefinitionWriteCard from '@/components/DefinitionWriteCard.vue'
import ThreadsProposalCard from '@/components/ThreadsProposalCard.vue'
import MessageProposalCard from '@/components/MessageProposalCard.vue'
import EntityMark from '@/components/EntityMark.vue'
import HarnessIcon from '@/components/HarnessIcon.vue'
import MessageList from '@/components/MessageList.vue'
import NewThreadDialog from '@/components/NewThreadDialog.vue'
import PickMenu from '@/components/PickMenu.vue'
import PixelBackdrop from '@/components/PixelBackdrop.vue'
import PromptEnhanceDialog from '@/components/PromptEnhanceDialog.vue'
import PromptRetryDialog from '@/components/PromptRetryDialog.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import TeamPlanDialog from '@/components/TeamPlanDialog.vue'
import TeamPanel from '@/components/TeamPanel.vue'
import TeamRun from '@/components/TeamRun.vue'
import TerminalPanel from '@/components/TerminalPanel.vue'
import ThreadMetadataPanel from '@/components/ThreadMetadataPanel.vue'
import ThreadTagsDialog from '@/components/ThreadTagsDialog.vue'
import EntityDeleteDialog from '@/components/EntityDeleteDialog.vue'
import TimelineDialog from '@/components/TimelineDialog.vue'
import VoiceChatDialog from '@/components/VoiceChatDialog.vue'
import { call, onRunEvent } from '@/composables/localBridge'
import { colorById, markFor, playReaction } from '@/composables/entityMark'
import { useDialogDismiss } from '@/composables/useDialog'
import { isDesktopApp, matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { playSfx } from '@/lib/sfx'
import { clearFollowups, ensureFollowups, followupsFor } from '@/lib/followups'
import { deletionTarget } from '@/lib/delete-intent'
import { shareHref } from '@/lib/share-url'
import { refreshArtifacts } from '@/stores/artifacts'
import {
  approveCloneRequest,
  dismissCloneRequest,
  pendingCloneRequest,
  pendingWriteRequest,
} from '@/stores/entities'
import { fleet, loadFleet, machineChoices } from '@/stores/fleet'
import { loadRemote } from '@/stores/remote'
import {
  activeThread,
  agentById,
  cancelChat,
  chatDraft,
  chatSend,
  closeArtifactForThreadChange,
  decideDelegation,
  ensureChats,
  harnessById,
  hub,
  isSending,
  isStopping,
  liveTags,
  loadTeamState,
  runTeamPlan,
  teamTell,
  machineById,
  markSettled,
  parentOf,
  renameThread,
  retrySession,
  retrySessions,
  selectThread,
  setChatDraft,
  setHeldRuns,
  setThreadContext,
  setThreadTags,
  snippet,
  stopSession,
  summaryFor,
  threadContext,
  threadStarted,
  toast,
  waitForTurn,
} from '@/stores/hub'
import { workspaces } from '@/stores/workspaces'
import { projects, readProject } from '@/stores/projects'

/**
 * The chat surface reads its threads from `<workspace>/chats`. History is a
 * collapsible rail: title, pin and delete are per-thread, and search narrows by
 * title/entity/preview. The composer floats over the transcript.
 */
const route = useRoute()
const router = useRouter()
const newOpen = ref(false)
const isProjectThread = computed(() => route.name === 'project-thread')
/* Project context belongs to the project-thread address, never to whatever
   thread happens to be active when the Chat destination opens: inferring it
   from activeThread() made a stale project thread leak the project into the
   loose Chat header and its New thread dialog. */
const projectSlug = computed(() =>
  route.name === 'project-thread' ? String(route.params.slug || '') : '',
)
const projectContext = computed(() => {
  const slug = projectSlug.value
  if (!slug) return null
  if (projects.detail?.project?.slug === slug) return projects.detail.project
  return projects.items.find((item) => item.slug === slug) || null
})
const projectReadOnly = computed(
  () => Boolean(projectContext.value && projectContext.value.status !== 'active'),
)
const routeThreadId = computed(() => {
  if (route.name === 'project-thread') return String(route.params.threadId || '')
  return typeof route.query.thread === 'string' ? route.query.thread : ''
})
function chatRouteFor(id, query = route.query, { clearMsg = false } = {}) {
  const q = { ...query }
  delete q.thread
  if (clearMsg) delete q.msg
  if (route.name === 'project-thread') {
    return {
      name: 'project-thread',
      params: {
        workspace: route.params.workspace,
        slug: route.params.slug,
        threadId: id || route.params.threadId || '',
      },
      query: q,
    }
  }
  if (id) q.thread = id
  return { name: 'chat', params: { workspace: route.params.workspace }, query: q }
}
watch(
  projectSlug,
  (slug) => {
    if (slug && projects.detailSlug !== slug) readProject(slug).catch(() => {})
  },
  { immediate: true },
)
const timelineOpen = ref(false)
const helpOpen = ref(false)
const helpTab = ref('keys')
const voiceOpen = ref(false)
const harnessOpen = ref(false)
const mcpOpen = ref(false)
const metadataOpen = ref(false)
const terminalOpen = ref(false)
const tagOpen = ref(false)
/* A rewrite of the composer's draft: opened by its catalog shortcut, and
   closed when the thread changes. */
const enhanceOpen = ref(false)
const tagBusy = ref(false)
/* A copy a pinned run asked for, waiting in this workspace. */
const pendingClone = ref(null)
const cloneBusy = ref(false)
let pendingCloneToken = 0
/* An instruction rewrite a run proposed, waiting in this workspace. The card
   renders it, so this keeps only the request and a re-fetch of a settled one. */
const pendingWrite = ref(null)
/* Threads drafts a harness proposed in this thread. They live in the main process
   (`threads-proposals.cjs`), keyed by thread, with a deadline — so this is a read on
   turn end, not a queue the window owns. */
const pendingThreads = ref([])
const pendingMessages = ref([])
const messageRooms = ref({})
/* The account that would post, resolved the same way the Dashboard tab resolves it:
   the first usable one, so the card can say whose name the post carries. */
const threadsAccount = ref('')
let pendingThreadsToken = 0
let pendingMessagesToken = 0
let pendingWriteToken = 0
const composer = ref(null)
/* A draft handed over by another page (annotations on an artifact preview).
   It waits here until the composer is on screen, then it is restored once. */
const pendingDraft = ref('')

function applyPendingDraft() {
  if (!pendingDraft.value || !composer.value) return
  composer.value.restore(pendingDraft.value)
  pendingDraft.value = ''
}

function consumeDraft() {
  const text = String(hub.chat.draft || '')
  if (!text) return
  const stamped = String(hub.chat.draftThread || '')
  hub.chat.draft = ''
  hub.chat.draftThread = ''
  /* Notes written on an artifact are only useful in a composer. With no thread
     open there is none, so the words go to the clipboard rather than nowhere. */
  if (!thread.value) {
    navigator.clipboard?.writeText(text).catch(() => {})
    toast('No thread is open — the notes are on your clipboard')
    return
  }
  /* Written for another conversation and the reader has moved on: their place is
     the clipboard, not this box, which is somebody else's turn. */
  if (stamped && stamped !== thread.value.id) {
    navigator.clipboard?.writeText(text).catch(() => {})
    toast('Those notes were for another thread — they are on your clipboard')
    return
  }
  pendingDraft.value = text
  applyPendingDraft()
}

watch(composer, applyPendingDraft)

/* A draft can also arrive while the chat is already open — annotations sent
   from the artifact dialog over it. */
watch(
  () => hub.chat.draft,
  (text) => {
    if (!text) return
    const stamped = String(hub.chat.draftThread || '')
    hub.chat.draft = ''
    hub.chat.draftThread = ''
    if (!thread.value) {
      navigator.clipboard?.writeText(text).catch(() => {})
      toast('No thread is open — the notes are on your clipboard')
      return
    }
    if (stamped && stamped !== thread.value.id) {
      navigator.clipboard?.writeText(text).catch(() => {})
      toast('Those notes were for another thread — they are on your clipboard')
      return
    }
    pendingDraft.value = text
    applyPendingDraft()
  },
)
const dragDepth = ref(0)
const focusMessage = ref(-1)
const titleEditing = ref(false)
const titleDraft = ref('')
const titleInput = ref(null)
const attachments = ref([])
/* The last failed send, as the store worded it. The composer draws the band and
   owns its dismissal; the view only knows whether a send just failed, because
   that is the moment the draft comes back. */
const sendError = ref('')
/* The composer's text is the thread's, not the view's: switching threads swaps
   it, and the one you left keeps what you had typed. */
const draft = computed({
  get: () => chatDraft(),
  set: (value) => setChatDraft(value),
})
const messageList = ref(null)
const headRef = ref(null)
const headSpace = ref(76)
/* A team thread's roster, board, sessions and verdict; null on a single one. */
const teamInfo = computed(() => hub.chat.teams[hub.chat.active] || null)
/* The plan gate: a team's first turn writes a plan and stops, so the plan is
   read, edited and approved here before a single teammate is asked anything.
   `planDismissed` is this window's memory that the person said "not now" — the
   plan file is untouched and the bar's button reopens it. */
const planOpen = ref(false)
const planBusy = ref(false)
const planError = ref('')
const planDismissed = new Set()

function openPlan() {
  planError.value = ''
  planOpen.value = true
}

function closePlan() {
  if (hub.chat.active) planDismissed.add(hub.chat.active)
  planOpen.value = false
}

/** Ask the leader for the plan it owed the turn. */
function askForPlan() {
  chatSend('Write the plan with `team_plan` and stop. Do not dispatch anyone.')
}

/**
 * The draft was Entity's, and the person would rather the leader planned it: the
 * dialog steps aside so the planning turn is visible, and comes back when the
 * plan lands.
 */
function replanTeam() {
  if (hub.chat.active) planDismissed.delete(hub.chat.active)
  planOpen.value = false
  askForPlan()
}

async function submitPlan(plan) {
  planBusy.value = true
  planError.value = ''
  try {
    await runTeamPlan(hub.chat.active, plan)
    planOpen.value = false
  } catch (problem) {
    planError.value = problem?.message || 'The plan could not be run.'
  } finally {
    planBusy.value = false
  }
}

/* The team column and the composer's target. `outbox` is the one thing this
   page owns that a thread does not: who the next message is addressed to. It
   resets on a thread change, because a target from another team means nothing
   here. */
/* The column is closed until someone asks for it: the transcript gets the width
   by default, and the bar's one button opens the run's controls. The choice is
   remembered — a person who opened it once is working with it open. */
const TEAM_COLUMN_KEY = 'entity.team.column'
const teamPanelOpen = ref(false)
try {
  teamPanelOpen.value = localStorage.getItem(TEAM_COLUMN_KEY) === '1'
} catch {
  /* a private window has no storage; closed is the right default anyway */
}
watch(teamPanelOpen, (open) => {
  try {
    localStorage.setItem(TEAM_COLUMN_KEY, open ? '1' : '0')
  } catch {
    /* the preference is a convenience, not a promise */
  }
})
const outbox = ref('')

const teamMembers = computed(() => teamInfo.value?.members || [])
const teamTasks = computed(() => teamInfo.value?.tasks?.tasks || [])
const teamWorking = computed(
  () => teamMembers.value.filter((member) => member.state === 'working').length,
)
const teamDone = computed(() => teamTasks.value.filter((task) => task.state === 'done').length)
/* A team thread with no plan has one of two stories, and they read differently:
   nobody has asked it anything yet (the empty thread the dialog creates), or a
   turn was stopped before the leader could write the plan. The empty surfaces
   say which, so a fresh team never looks like a stalled one. */
const asked = computed(() =>
  Boolean((thread.value?.messages || []).some((entry) => entry.who === 'me')),
)
const teamStateWord = computed(() => {
  const info = teamInfo.value
  if (!info) return ''
  if (info.verdict) return info.verdict.pass ? 'verdict · passed' : 'verdict · failed'
  if (info.state?.closed) return 'stopped'
  /* A planning turn is the leader at work; "no plan yet" read as a dead thread. */
  if (!info.plan) {
    if (sending.value) return 'planning'
    return asked.value ? 'no plan yet' : 'waiting for your ask'
  }
  if (!info.plan.approvedAt) return 'plan · not approved'
  const bits = []
  if (teamWorking.value) bits.push(`${teamWorking.value} working`)
  bits.push(`${teamDone.value}/${teamTasks.value.length} tasks`)
  if (!info.verdict) bits.push('no verdict')
  return bits.join(' · ')
})
/* The one place the plan-first contract can be said at the moment of typing:
   the thread a team opens on is empty, and the leader plans before anyone runs. */
const composerPlaceholder = computed(() => {
  if (projectReadOnly.value) {
    const project = projectContext.value
    const verb = project.status === 'paused' ? 'resume' : 'restore'
    return `${project.name} is ${project.status} — ${verb} it to send another message`
  }
  if (teamInfo.value && !teamInfo.value.plan && !asked.value) {
    return 'What should this team do? The leader writes a plan first — / skills · @ mentions'
  }
  return `Message ${agent.value?.name || 'the entity'} — / skills · @ mentions`
})
const memberState = (name) =>
  teamMembers.value.find((member) => member.name === name)?.state || 'idle'
const targetName = computed(() => outbox.value || 'The team')

function focusTarget(name) {
  outbox.value = String(name || '')
  composer.value?.focus?.()
}

/** A task row in the column: address its owner with the task already quoted. */
function nudgeTask(task) {
  outbox.value = task.who[0] || ''
  composer.value?.restore?.(`Task ${task.id} — ${task.title}\n\n`)
  composer.value?.focus?.()
}

async function stopMember(sessionId) {
  await stopSession(sessionId)
  setTimeout(() => refreshTeam(hub.chat.active).catch(() => {}), 400)
}

/* The run is written by the main process while this window watches, so the
   column asks again on a slow clock — only while a team is on screen. */
let teamTimer = null
function stopTeamPoll() {
  if (teamTimer) clearInterval(teamTimer)
  teamTimer = null
}
function startTeamPoll() {
  stopTeamPoll()
  if (!thread.value?.team) return
  teamTimer = setInterval(() => {
    const id = hub.chat.active
    if (!id || !hub.chat.threads[id]?.team) return
    loadTeamState(id).catch(() => {})
  }, 2500)
  if (typeof teamTimer.unref === 'function') teamTimer.unref()
}

/**
 * Read a team thread's plan and verdict, and offer the plan for approval when
 * nobody has approved it yet. Only for the thread on screen: a plan that lands
 * in a conversation you are not reading must not open a dialog over the one you
 * are.
 */
async function refreshTeam(id) {
  if (!id || !hub.chat.threads[id]?.team) return
  const state = await loadTeamState(id).catch(() => null)
  if (!state?.plan || state.plan.approvedAt) return
  if (hub.chat.active !== id || planDismissed.has(id)) return
  openPlan()
}
let headObserver = null
const dockWrap = ref(null)
/* How much of the transcript the floating dock covers. It is measured rather
   than assumed, because a long draft grows the box. */
const dockSpace = ref(190)
let dockObserver = null
let offEvent = null

watch(
  () => hub.chat.active,
  (id) => {
    outbox.value = ''
    startTeamPoll()
  },
)

/* Every combo comes from the catalog in `src/lib/shortcuts.js`, which also
   renders the guide in the top bar. */
const timelineShortcut = shortcutLabel('timeline')
const metadataShortcut = shortcutLabel('metadata')
const titleShortcut = shortcutLabel('thread-title')
const sendShortcut = shortcutLabel('send')
const focusShortcut = shortcutLabel('focus')
const voiceShortcut = shortcutLabel('voice')
const terminalShortcut = shortcutLabel('terminal')

/* The composer help belongs to this page; the harness, MCP, new-thread and
   timeline dialogs register their own Escape entry. */
useDialogDismiss({ active: () => helpOpen.value, close: () => (helpOpen.value = false) })

const chips = ['Where do you run?', 'What do you carry?', 'Show ENTITY.md']

const contextOptions = {
  machine: () =>
    machineChoices.value.map((machine) => ({
      id: machine.id,
      label: machine.label,
      meta: machine.meta,
    })),
}

const thread = computed(() => activeThread())

/*
 * Opening a conversation that is not in memory yet is the one moment with
 * nothing to paint: the rail row is already picked, but the transcript is the
 * one you left or an empty page. After a beat — a local read finishes faster
 * than that, and a skeleton on every switch would be worse than none — the
 * transcript gives way to the shape of the thread it is opening. The store
 * clears `chat.opening` when the newest read lands, so two quick clicks leave
 * the flag on the thread asked for last.
 */
const OPENING_DELAY = 140
const openingId = computed(() => {
  const id = hub.chat.opening
  if (id) return id === thread.value?.id ? '' : id
  /* The first paint has no thread and no read yet: the history itself is still
     being listed, and "No thread open" is a lie for those milliseconds. */
  return !thread.value && hub.chat.loading ? 'initial' : ''
})
const openingSlow = ref('')
let openingTimer = null
watch(
  openingId,
  (id) => {
    clearTimeout(openingTimer)
    openingTimer = null
    if (!id) {
      openingSlow.value = ''
      return
    }
    openingTimer = setTimeout(() => {
      openingSlow.value = id
      openingTimer = null
    }, OPENING_DELAY)
  },
  { immediate: true },
)

/* The row the rail already shows is all we know before the read lands: the
   entity and the title, so the loading card can name what is coming. */
const openingTitle = computed(() => {
  const row = summaryFor(openingSlow.value)
  if (!row) return 'the conversation'
  return row.title || `thread with ${row.entity || 'the entity'}`
})
/* The sheet's height lives in one place: the panel takes it, the transcript
   reserves it. A CSS length, so the two cannot disagree — and it yields to the
   dock, because a 400px draft plus a 360px shell would leave the conversation no
   room at all. The floor keeps a shell usable when both are at their largest. */
const termSpace = computed(() =>
  terminalOpen.value
    ? 'max(140px, min(42vh, 360px, calc(100vh - var(--dock-space, 190px) - 200px)))'
    : '0px',
)
const ctx = computed(() => threadContext())
/* A turn belongs to its thread: these two are false while another thread works. */
const sending = computed(() => isSending(thread.value?.id))
const stopping = computed(() => isStopping(thread.value?.id))
const live = computed(() => hub.chat.live[hub.chat.active] || null)
const agent = computed(() => agentById(ctx.value.entity) || hub.agents[0])
const agentColor = computed(() => {
  if (!agent.value) return ''
  const mark = markFor(hub.workspace, agent.value.name, agent.value.mark || null)
  return colorById(mark.color, mark.custom).hex
})
const contextLocked = computed(() => threadStarted(thread.value))
const mcpCount = computed(() => Object.keys(workspaces.mcp?.servers || {}).length)
const baseDirName = computed(() => {
  const value = String(ctx.value?.dir || '')
  if (!value) return ''
  const parts = value.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || value
})
const followups = computed(() => followupsFor(hub.chat.active))
/* A child thread says where it came from; the parent card lists what it started. */
const spawnParent = computed(() => parentOf(thread.value))
/* A parent's own header may never have been named: the crumb borrows the same
   fallback every row uses instead of showing an empty `#`. */
const spawnParentTitle = computed(() => {
  const parent = spawnParent.value
  if (!parent) return ''
  if (parent.title) return parent.title
  if (parent.preview) return snippet(parent.preview)
  return `thread with ${parent.entity}`
})

/* The header's middle zone is the thread's own search and its two totals. A
   long conversation is navigated by finding the line that said the thing, not
   by scrolling until it appears — and the browser's own find cannot do it: the
   list is virtualised and the rows it has not mounted are not on the page, so
   the field here reads the thread's own messages instead of the DOM. */
const threadQuery = ref('')
const threadSearchEl = ref(null)
const searchKey = shortcutLabel('thread-search')
const hitAt = ref(0)

const hitIndices = computed(() => {
  const needle = threadQuery.value.trim().toLowerCase()
  if (!needle) return []
  const out = []
  ;(thread.value?.messages || []).forEach((message, index) => {
    if (message.who === 'sys' && !message.error) return
    if (String(message.text || '').toLowerCase().includes(needle)) out.push(index)
  })
  return out
})

const activeHit = computed(() => {
  const list = hitIndices.value
  if (!list.length) return -1
  return list[Math.min(hitAt.value, list.length - 1)]
})

function jumpToHit() {
  const index = activeHit.value
  if (index < 0) return
  messageList.value?.jumpTo(index)
}

function stepHit(delta) {
  const count = hitIndices.value.length
  if (!count) return
  hitAt.value = (hitAt.value + delta + count) % count
  jumpToHit()
}

watch(threadQuery, () => {
  hitAt.value = 0
  jumpToHit()
})

/* A shorter thread, or a different one, cannot keep a hit position that no
   longer exists. */
watch(
  () => hitIndices.value.length,
  (count) => {
    if (hitAt.value >= count) hitAt.value = 0
  },
)

const threadTags = computed(() => thread.value?.tags || [])
const suggestedTags = computed(() => liveTags())

async function saveThreadTags(tags) {
  if (!thread.value || tagBusy.value) return
  tagBusy.value = true
  try {
    await setThreadTags(thread.value.id, tags)
    tagOpen.value = false
    toast(tags.length ? 'Thread tags saved' : 'Thread tags cleared')
  } catch (error) {
    toast(error?.message || 'The tags could not be saved.')
  } finally {
    tagBusy.value = false
  }
}

const lastMessageAt = computed(() => {
  const list = thread.value?.messages || []
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (list[index]?.at) return list[index].at
  }
  return thread.value?.updatedAt || ''
})

const lastMessageWhen = computed(() => {
  const stamp = lastMessageAt.value
  if (!stamp) return 'No messages yet'
  const when = new Date(stamp)
  if (!Number.isFinite(when.getTime())) return 'No messages yet'
  return when.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: when.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
})

const messages = computed(() => {
  const t = thread.value
  if (!t) return []
  if (!sending.value) return t.messages
  /* While a live turn exists, MessageList owns the loading/streaming bubble. */
  if (hub.chat.live[t.id]) return t.messages
  return [
    ...t.messages,
    { who: 'sys', text: `Waiting for ${agent.value?.name || 'the entity'}…`, pending: true },
  ]
})

const shareUrlFor = (index, message) =>
  shareHref(
    router.resolve(
      chatRouteFor(hub.chat.active, {
        ...route.query,
        msg: message?.id ? String(message.id) : String(index),
      }),
    ).href,
    route.params.workspace,
  )

function readMessageFocus() {
  const raw = typeof route.query.msg === 'string' ? route.query.msg.trim() : ''
  if (!raw) {
    focusMessage.value = -1
    return
  }
  if (/^\d+$/.test(raw)) {
    const index = Number(raw)
    focusMessage.value = Number.isInteger(index) && index >= 0 ? index : -1
    return
  }
  const at = (thread.value?.messages || []).findIndex((message) => message.id === raw)
  focusMessage.value = at
}

/* The thread may load after the URL does, so the message list is part of the
   dependency: an id resolves once its row is available. */
watch(
  () => [route.query.msg, thread.value?.messages],
  () => readMessageFocus(),
  { immediate: true },
)

const threadTitle = computed(() => {
  const t = thread.value
  if (!t) return 'New thread'
  if (t.title) return t.title
  const asked = (t.messages || []).find((message) => message.who === 'me')
  return asked ? snippet(asked.text) : `Thread with ${agent.value?.name || 'entity'}`
})

function startTitleEdit() {
  if (!thread.value) return
  titleDraft.value = thread.value.title || threadTitle.value
  titleEditing.value = true
  nextTick(() => {
    titleInput.value?.focus()
    titleInput.value?.select()
  })
}

function cancelTitleEdit() {
  titleEditing.value = false
  titleDraft.value = ''
}

async function saveTitle() {
  if (!titleEditing.value || !thread.value) return
  const id = thread.value.id
  const next = titleDraft.value.trim()
  titleEditing.value = false
  if (next === String(thread.value.title || '').trim()) {
    titleDraft.value = ''
    return
  }
  try {
    await renameThread(id, next)
    toast(next ? 'Thread title saved' : 'Thread title cleared')
  } catch (error) {
    toast(error?.message || 'The title could not be saved.')
  } finally {
    titleDraft.value = ''
  }
}

function onTitleKey(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    cancelTitleEdit()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    saveTitle()
  }
}

function onTitleTitleKey(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  startTitleEdit()
}


const latestTrace = computed(() => {
  const messages = thread.value?.messages || []
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].execution || messages[i].steps?.length) return messages[i]
  }
  return null
})

const canTimeline = computed(() => Boolean(live.value || latestTrace.value))

/* What the metadata drawer watches: new messages, new tool steps, and the
   growing text of the step that is streaming right now. */
const metadataRevision = computed(() => {
  const steps = live.value?.steps || []
  const last = steps[steps.length - 1]
  return `${thread.value?.messages.length || 0}:${steps.length}:${last?.content?.length || 0}`
})

function startThread() {
  if (!hub.agents.length) return
  newOpen.value = true
}

/**
 * A session opened from a delegation card, the rail's tree or a breadcrumb is a
 * thread like any other: the address follows the click.
 */
async function openChild(id) {
  if (!id || !(await pickThread(id))) return
  router.push(chatRouteFor(id, route.query))
}

async function stepThread(delta) {
  const rows = isProjectThread.value
    ? (hub.chat.summaries || []).filter(
        (row) => row.project === route.params.slug && !row.spawnedFrom,
      )
    : (hub.chat.summaries || []).filter((row) => !row.project && !row.spawnedFrom)
  if (!rows.length) return
  const at = rows.findIndex((row) => row.id === hub.chat.active)
  const next = at < 0 ? (delta > 0 ? 0 : rows.length - 1) : (at + delta + rows.length) % rows.length
  const target = rows[next]
  if (target && target.id !== hub.chat.active) await pickThread(target.id)
}

/** Is the key going into a field where the browser's own paste/undo should win? */
function isField(target) {
  return Boolean(
    target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]'),
  )
}

/** Is this key going into the embedded shell? Then it belongs to the shell. */
function isTerminal(target) {
  return Boolean(target?.closest?.('.term-panel'))
}

function onChatKey(event) {
  /* The one combo that always works, and the only one a focused terminal lets
     through: the terminal shortcut toggles the sheet. Everything else — the
     interrupt key, Esc, reverse search — is readline's, and intercepting it here
     would break the shell. */
  if (matchesShortcut('terminal', event) && thread.value) {
    event.preventDefault()
    event.stopPropagation()
    terminalOpen.value = !terminalOpen.value
    if (terminalOpen.value) {
      helpOpen.value = false
      voiceOpen.value = false
      timelineOpen.value = false
      metadataOpen.value = false
      harnessOpen.value = false
      mcpOpen.value = false
    } else {
      composer.value?.focus()
    }
    return
  }
  if (isTerminal(event.target)) return

  /* The voice dialog's shortcut still closes it; every other shortcut stays
     behind the dialog, because a key pressed there belongs to that surface.
     In a browser tab the desktop combo (Ctrl/Cmd+Shift+V) is paste-as-plain, so
     it only opens voice when the keystroke is not going into a field; the
     catalog's browser variant (Option/Alt) always works. */
  if (
    matchesShortcut('voice', event) &&
    (isDesktopApp() || event.altKey || !isField(event.target)) &&
    thread.value
  ) {
    event.preventDefault()
    event.stopPropagation()
    voiceOpen.value = !voiceOpen.value
    /* one dialog at a time: voice takes the surface from composer help */
    if (voiceOpen.value) helpOpen.value = false
    return
  }
  if (
    newOpen.value ||
    timelineOpen.value ||
    helpOpen.value ||
    voiceOpen.value ||
    harnessOpen.value ||
    mcpOpen.value ||
    tagOpen.value ||
    enhanceOpen.value
  ) {
    return
  }
  /* Only a draft with text can be rewritten, and the capsule that announces
     the key is gone on an empty one; the key follows the same rule. */
  if (matchesShortcut('enhance-prompt', event) && draft.value.trim()) {
    event.preventDefault()
    event.stopPropagation()
    enhanceOpen.value = true
    return
  }
  if (matchesShortcut('thread-search', event)) {
    const field = threadSearchEl.value
    /* The header folds the search away on a narrow window: a key that focuses
       an invisible field is worse than one that does nothing. */
    if (field && field.offsetParent) {
      event.preventDefault()
      event.stopPropagation()
      field.focus()
      field.select()
    }
    return
  }
  if (matchesShortcut('prev-chat', event)) {
    event.preventDefault()
    event.stopPropagation()
    stepThread(-1)
    return
  }
  if (matchesShortcut('next-chat', event)) {
    event.preventDefault()
    event.stopPropagation()
    stepThread(1)
    return
  }
  if (matchesShortcut('focus', event)) {
    if (
      newOpen.value ||
      timelineOpen.value ||
      helpOpen.value ||
      voiceOpen.value ||
      harnessOpen.value ||
      mcpOpen.value
    ) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    composer.value?.focus()
    return
  }

  if (matchesShortcut('timeline', event) && canTimeline.value) {
    event.preventDefault()
    event.stopPropagation()
    timelineOpen.value = true
    return
  }

  /* The title is the only way to rename a thread from the header, so it gets a
     key of its own; the caret lands in the field with the old name selected. */
  if (matchesShortcut('thread-title', event) && thread.value) {
    event.preventDefault()
    event.stopPropagation()
    startTitleEdit()
    return
  }

  if (matchesShortcut('metadata', event) && thread.value) {
    event.preventDefault()
    event.stopPropagation()
    metadataOpen.value = !metadataOpen.value
  }
}

function openHarness() {
  helpOpen.value = false
  voiceOpen.value = false
  mcpOpen.value = false
  harnessOpen.value = true
}

function openMcp() {
  helpOpen.value = false
  voiceOpen.value = false
  harnessOpen.value = false
  mcpOpen.value = true
}

async function pickThread(id) {
  try {
    await selectThread(id)
    return true
  } catch {
    await ensureChats()
    return false
  }
}

/** The newest loose conversation by activity, not a project thread or pin row. */
function newestThreadId() {
  const rows = [...(hub.chat.summaries || [])]
    .filter((row) => !row.project && !row.spawnedFrom)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  return rows[0]?.id || ''
}

/** Refresh the history and open its newest thread when the URL has none. */
async function openInitialThread(wanted = '') {
  await ensureChats()
  if (wanted && (await pickThread(wanted))) return
  if (isProjectThread.value) {
    const rows = (hub.chat.summaries || []).filter(
      (row) => row.project === route.params.slug && !row.spawnedFrom,
    )
    const preferred = rows.find((row) => row.coordinator) || rows[0]
    if (preferred) await pickThread(preferred.id)
    return
  }
  const activeRow = summaryFor(hub.chat.active) || hub.chat.threads[hub.chat.active]
  if (activeRow && !activeRow.project) return
  /* Switching to loose Chat from a project thread must not keep the project
     thread under the Chat URL; clear it and adopt a loose conversation. */
  if (activeRow?.project) hub.chat.active = ''
  const latest = newestThreadId()
  if (latest) await pickThread(latest)
}

/* ── retrying a prompt ────────────────────────────────────────────────
   Two buttons can ask again — the failure row under the question, and the
   prompt's own row in the message foot — and they are the same action, so both
   emit `retry` and land here. Nothing is sent on the click: a retry is a real
   harness turn, so it is confirmed first (PromptRetryDialog).

   What the retry *does* is read from the transcript, not remembered: while the
   only rows after a question are its failed turn, the retry replaces that
   failure in place; once an answer (or a newer question) sits below it, the
   retry is another turn and the earlier answer stays. */
const retryOpen = ref(false)
const retryTarget = ref(null)

function replacesFailedTurn(question) {
  const list = thread.value?.messages || []
  const at = list.findIndex(
    (entry) => entry === question || (question.id && entry.id === question.id),
  )
  if (at < 0) return false
  const after = list.slice(at + 1)
  return after.length > 0 && after.every((entry) => entry.who === 'sys' && entry.error)
}

const retryMode = computed(() =>
  retryTarget.value && replacesFailedTurn(retryTarget.value) ? 'replace' : 'new',
)

function retryFailed(message) {
  const list = thread.value?.messages || []
  const at = list.findIndex((entry) => entry === message || (message.id && entry.id === message.id))
  /* A failure row stands for the question above it; a prompt row is itself. */
  const question =
    message?.who === 'me'
      ? message
      : [...list.slice(0, at >= 0 ? at : list.length)].reverse().find((entry) => entry.who === 'me')
  if (!question) {
    toast('No question to retry.')
    return
  }
  retryTarget.value = question
  retryOpen.value = true
}

function closeRetry() {
  retryOpen.value = false
  retryTarget.value = null
}

async function confirmRetry() {
  const question = retryTarget.value
  if (!question) return
  const replace = retryMode.value === 'replace'
  closeRetry()
  playSfx('send')
  playReaction(hub.workspace, thread.value?.entity)
  sendError.value = ''
  try {
    /* `retry` drops the failed row and re-asks the question already on disk;
       anything else goes down the ordinary send path with the same words. The
       attachment refs are inside the text, which is why `send` passes the same
       flag and re-extraction is enough here. */
    const updated = await chatSend(String(question.text || ''), {
      retry: replace,
      attachmentsEnabled: true,
    })
    /* The store swallows its own rejection, so a failed *new* turn shows up as a
       falsy result plus `hub.chat.error` — the composer band owns the sentence,
       exactly as it does for a first send. */
    if (!updated && hub.chat.error) sendError.value = hub.chat.error
  } catch (error) {
    playSfx('error')
    toast(error?.message || 'The prompt could not be retried.')
  }
}

/* A delegated run failed after its turn landed; the retry belongs to the session
   it left behind, not to this transcript. The card and the fan-out's own bar
   both come through here, so the rule lives in one place. */
function retryChildSession(threadId) {
  retrySession(threadId)
}

function retryChildSessions(threadIds) {
  retrySessions(threadIds)
}

function onCreated(created) {
  playSfx('success')
  playReaction(hub.workspace, created?.entity)
  newOpen.value = false
  if (created?.id && routeThreadId.value !== created.id) {
    router.replace(chatRouteFor(created.id, {}, { clearMsg: true }))
  }
  /* The first turn is the store's now (see `chat.create`): the dialog hands the
     message to the create call, so nothing here can lose it. */

}

async function stopTurn() {
  playSfx('stop')
  playReaction(hub.workspace, thread.value?.entity)
  await cancelChat()
}

const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes('Files')

function onDockDragEnter(event) {
  if (!hasFiles(event)) return
  event.preventDefault()
  dragDepth.value += 1
}

function onDockDragOver(event) {
  if (!hasFiles(event)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
}

function onDockDragLeave(event) {
  if (!hasFiles(event)) return
  dragDepth.value = Math.max(0, dragDepth.value - 1)
}

async function onDockDrop(event) {
  if (!hasFiles(event)) return
  event.preventDefault()
  dragDepth.value = 0
  await composer.value?.addDrop(event.dataTransfer)
}

const deleteOpen = ref(false)
const deleteNames = ref([])
const deleteText = ref('')

/** "Delete @secretary" is a file action with a confirmation, not a turn. */
function interceptDeletion(text) {
  const intent = deletionTarget(text, hub.agents)
  if (!intent) return false
  deleteNames.value = intent.names
  deleteText.value = text
  deleteOpen.value = true
  return true
}

function cancelDelete() {
  const text = deleteText.value
  deleteOpen.value = false
  deleteText.value = ''
  if (text) composer.value?.restore(text)
}

function onEntitiesDeleted(names) {
  deleteOpen.value = false
  deleteText.value = ''
  const thread = activeThread()
  if (thread && names.includes(thread.entity)) {
    /* The open conversation cannot run without its entity; leave it. */
    hub.chat.active = ''
    router.replace({ name: 'chat', params: { workspace: route.params.workspace } })
  }
}

async function send(text) {
  if (projectReadOnly.value) {
    const project = projectContext.value
    const verb = project.status === 'paused' ? 'resume' : 'restore'
    sendError.value = `${project.name} is ${project.status} — ${verb} it before sending another message.`
    composer.value?.restore?.(text)
    return
  }
  if (interceptDeletion(text)) return
  /* Addressed to a teammate: this is a message to a session, not a turn in this
     thread. It is delivered now and answered by that session's own turn. */
  if (outbox.value && hub.chat.active) {
    playSfx('send')
    sendError.value = ''
    try {
      const sent = await teamTell(hub.chat.active, outbox.value, text)
      composer.value?.clear?.()
      if (sent?.to) toast(`Sent to ${sent.to}`)
      outbox.value = ''
      setTimeout(() => refreshTeam(hub.chat.active).catch(() => {}), 400)
    } catch (error) {
      sendError.value = String(error?.message || error)
      composer.value?.restore?.(text)
    }
    return
  }
  playSfx('send')
  playReaction(hub.workspace, thread.value?.entity)
  sendError.value = ''
  try {
    const updated = await chatSend(text, {
      attachments: attachments.value,
      attachmentsEnabled: true,
    })
    /* A failed turn keeps the question in the transcript with Retry, so the box
       is not restored: a second copy of the same words would read as a draft. */
    if (updated) attachments.value = []
    /* The store swallows its own rejection, so a failed send is a falsy result
       plus `hub.chat.error` — never a throw. The band says what it said. */
    else if (hub.chat.error) {
      sendError.value = hub.chat.error
      /* ponytail: the composer cleared itself when it emitted `send`, so this
         restores the words only when nothing else has been typed since. A draft
         already in progress wins; the upgrade path is a per-send snapshot the
         composer hands back instead of a shared read. */
      if (!draft.value) composer.value?.restore(text)
    }
  } catch (error) {
    playSfx('error')
    playReaction(hub.workspace, thread.value?.entity)
    throw error
  }
}

/**
 * Apply a rewritten prompt: write the composer and stop there.
 *
 * Apply never sends — the arrow is still the only way out — so this is one
 * draft write plus the 5-second Undo the thread archive already uses. The caret
 * goes to the end because the person's next move is to read it and send.
 */
function applyEnhancement({ text, index }) {
  const id = hub.chat.active
  const previous = String(hub.chat.drafts[id] || '')
  const restore = (value) => composer.value?.restore(value)
  restore(text)
  toast(`Applied variation ${index + 1} · draft replaced`, {
    actionLabel: 'Undo',
    onAction: () => restore(previous),
  })
  enhanceOpen.value = false
}

function sendFollowup(action) {
  if (!action?.prompt || hub.chat.sending) return
  send(action.prompt).catch(() => {})
}

/** The newest completed turn gets three suggestions; older threads can ask. */
function suggestFollowups(force = false) {
  ensureFollowups(hub.chat.active, { force }).catch(() => {})
}

async function saveThreadModel(value) {
  if (await setThreadContext('model', value)) harnessOpen.value = false
}

const pendingCloneTarget = computed(() => {
  const id = pendingClone.value?.to || ''
  return workspaces.items.find((item) => item.id === id)?.label || id
})

async function loadPendingClone() {
  const workspace = hub.workspace
  if (!workspace) {
    pendingClone.value = null
    return
  }
  const token = ++pendingCloneToken
  try {
    const request = await pendingCloneRequest(workspace)
    if (token === pendingCloneToken) pendingClone.value = request || null
  } catch {
    if (token === pendingCloneToken) pendingClone.value = null
  }
}

async function loadPendingWrite() {
  const workspace = hub.workspace
  if (!workspace) {
    pendingWrite.value = null
    return
  }
  const token = ++pendingWriteToken
  try {
    const request = await pendingWriteRequest(workspace)
    if (token === pendingWriteToken) pendingWrite.value = request || null
  } catch {
    if (token === pendingWriteToken) pendingWrite.value = null
  }
}

/**
 * The Threads drafts waiting on this thread.
 *
 * Read when a turn ends and when the thread opens. A proposal has a deadline in the
 * main process, so an old one simply is not returned — the card never needs to know
 * how long it has left.
 */
async function loadThreadsProposals() {
  const id = thread.value?.id || ''
  if (!id) {
    pendingThreads.value = []
    return
  }
  const token = ++pendingThreadsToken
  try {
    const rows = await call('chat.threadsProposals', { id })
    if (token !== pendingThreadsToken) return
    pendingThreads.value = Array.isArray(rows) ? rows : []
    if (pendingThreads.value.length && !threadsAccount.value) {
      /* One read, only when there is something to post: the account list is the
         connector's own store and the card needs nothing else from it. */
      const accounts = await call('connector.accounts')
      const usable = (accounts?.threads || []).filter((entry) => entry.status === 'connected')
      if (token === pendingThreadsToken) threadsAccount.value = usable[0]?.localpart || ''
    }
  } catch {
    if (token === pendingThreadsToken) pendingThreads.value = []
  }
}

/** A posted draft becomes a receipt row instead of a card. */
function postedThreads(answer, proposal) {
  pendingThreads.value = pendingThreads.value.filter((held) => held.id !== proposal.id)
  toast(`Posted to Threads${answer?.url ? ' — open it from the thread' : ''}`)
}

function dismissedThreads(proposalId) {
  pendingThreads.value = pendingThreads.value.filter((held) => held.id !== proposalId)
}

async function loadMessageProposals() {
  const id = thread.value?.id || ''
  if (!id) {
    pendingMessages.value = []
    return
  }
  const token = ++pendingMessagesToken
  try {
    const rows = await call('chat.messageProposals', { id })
    if (token !== pendingMessagesToken) return
    pendingMessages.value = Array.isArray(rows) ? rows : []
    if (!pendingMessages.value.length) return
    const rooms = {}
    for (const connector of ['discord', 'telegram']) {
      try {
        const answer = await call(`${connector}.read`, { workspace: hub.workspace })
        const list = connector === 'discord' ? answer?.destinations || [] : answer?.chats || []
        for (const row of list) rooms[`${connector}:${row.id}`] = row
      } catch {
        /* a missing connector leaves the destination id as the name */
      }
    }
    if (token === pendingMessagesToken) messageRooms.value = rooms
  } catch {
    if (token === pendingMessagesToken) pendingMessages.value = []
  }
}

function postedMessage(answer, proposal) {
  pendingMessages.value = pendingMessages.value.filter((held) => held.id !== proposal.id)
  toast(`Sent to ${answer?.label || proposal.destination}`)
}

function dismissedMessage(proposalId) {
  pendingMessages.value = pendingMessages.value.filter((held) => held.id !== proposalId)
}

async function approvePendingClone() {
  const request = pendingClone.value
  if (!request || cloneBusy.value) return
  cloneBusy.value = true
  try {
    const copy = await approveCloneRequest(request.id)
    toast(`${copy.name}.md copied to ${pendingCloneTarget.value || request.to}`)
    pendingClone.value = null
  } catch (error) {
    toast(error?.message || 'The copy could not be approved.')
    await loadPendingClone()
  } finally {
    cloneBusy.value = false
  }
}

async function dismissPendingClone() {
  const request = pendingClone.value
  if (!request || cloneBusy.value) return
  cloneBusy.value = true
  try {
    await dismissCloneRequest(request.id)
    pendingClone.value = null
  } catch (error) {
    toast(error?.message || 'The copy request could not be dismissed.')
  } finally {
    cloneBusy.value = false
  }
}

async function applyPendingWrite(result) {
  /* The card settles itself; the roster behind it now holds a new body. */
  if (result?.name) toast(`${result.name}.md instructions applied`)
  await loadPendingWrite()
}

async function dismissPendingWrite() {
  pendingWrite.value = null
}

/* Voice mode shares the composer's path for a normal turn, so attachments,
   receipts and the rail all update the same way it does for typed text. The
   composer already toasts a failed send; swallowing it here keeps an emitted
   handler from becoming an unhandled rejection. */
async function voiceSend(text) {
  try {
    await send(text)
  } catch {
    /* the toast and the thread row carry the failure */
  }
}

/**
 * Interrupting is a cancel followed by a send, not a second parallel turn: the
 * harness answers one prompt at a time and the store refuses a send while one
 * is in flight. Wait for the cancel to settle, then give the entity the new
 * words — the thread's history is the context, so nothing typed earlier is
 * lost.
 */
async function voiceInterrupt(text) {
  const id = thread.value?.id
  if (!id) return
  if (isSending(id)) {
    await cancelChat()
    if (!(await waitForTurn(id))) {
      toast('The turn did not stop. Try again in a moment.')
      return
    }
  }
  await voiceSend(text)
}

function onLiveEvent(event) {
  if (!event) return
  if (event.kind === 'workspace-changed') {
    if (event.workspace !== hub.workspace) return
    loadPendingClone()
    /* A proposal lands on disk once; every other artifact write in this
       workspace must not re-fetch it. A plain workspace switch has no paths. */
    const paths = event.paths || []
    if (!paths.length || paths.includes('pending-write.json')) loadPendingWrite()
    return
  }
  if (event.kind !== 'chat.turn') return
  if (event.workspace !== hub.workspace) return
  const id = event.threadId
  if (!id) return

  const current = hub.chat.live[id]
  /* A cancelled turn keeps emitting for a moment after the interrupt started the
     next one. Only the live turn may paint steps, clear the working flag or take
     down the live bubble; an older turn still appends its own transcript row. */
  const stale = Boolean(current && event.messageId && current.messageId !== event.messageId)
  const base =
    current && current.messageId === event.messageId
      ? current
      : { messageId: event.messageId, execution: event.data?.execution || {}, steps: [] }

  if (event.phase === 'start') {
    /* A turn started by another window still marks this thread as working. */
    hub.chat.sending = { ...hub.chat.sending, [id]: true }
    hub.chat.live = {
      ...hub.chat.live,
      [id]: { messageId: event.messageId, execution: event.data?.execution || {}, steps: [] },
    }
    return
  }

  /* A held plan: the runs exist, nothing has started, and the card is the
     question. It replaces the queued rows for as long as it is unanswered. */
  if (event.phase === 'hold') {
    if (stale) return
    const plan = event.data || {}
    hub.chat.live = { ...hub.chat.live, [id]: { ...base, hold: plan } }
    setHeldRuns(id, Array.isArray(plan.rows) ? plan.rows.length : 0)
    return
  }

  /* A fan-out announces its rows before the first harness exists, then each row
     as it starts and settles. They live on the live entry, so the transcript's
     live bubble paints them above the text the parent has not written yet. */
  if (event.phase === 'delegating') {
    if (stale) return
    const rows = Array.isArray(event.data?.rows) ? event.data.rows : []
    /* Rows arriving after a hold mean it was answered (here or in another
       window): the plan block belongs to the held state only. */
    if (base.hold) setHeldRuns(id, 0)
    hub.chat.live = {
      ...hub.chat.live,
      [id]: {
        ...base,
        hold: null,
        delegations: rows,
        execution: {
          ...base.execution,
          startedAt: base.execution?.startedAt || new Date().toISOString(),
        },
      },
    }
    return
  }

  if (event.phase === 'step') {
    if (stale) return
    const step = event.data?.step
    if (!step) return
    const steps = [...base.steps]
    const index = steps.findIndex((entry) => entry.seq === step.seq)
    const delta = typeof event.data?.delta === 'string' ? event.data.delta : ''
    if (index >= 0) {
      steps[index] = delta
        ? { ...steps[index], ...step, content: `${steps[index].content || ''}${delta}` }
        : step
    } else {
      steps.push(delta ? { ...step, content: delta } : step)
    }
    hub.chat.live = { ...hub.chat.live, [id]: { ...base, steps } }
    return
  }

  if (event.phase === 'done') {
    /* This window learned the turn is over first-hand. The summary it holds may
       have been read while the turn was still running, and `isSending` reads
       that summary — so the memory that it settled has to be recorded here, not
       inferred from a list that may not be re-read. */
    markSettled(id)
    const message = event.data?.message
    const open = hub.chat.threads[id]
    if (message && open && !open.messages.some((entry) => entry.id === message.id)) {
      hub.chat.threads = {
        ...hub.chat.threads,
        [id]: { ...open, messages: [...open.messages, message] },
      }
    }
    if (hub.chat.summaries.some((entry) => entry.id === id)) {
      hub.chat.summaries = hub.chat.summaries.map((entry) =>
        entry.id === id
          ? { ...entry, working: false, failed: Boolean(message?.error) }
          : entry,
      )
    }
    if (!stale) {
      const nextLive = { ...hub.chat.live }
      delete nextLive[id]
      hub.chat.live = nextLive
      setHeldRuns(id, 0)
      if (hub.chat.sending[id]) {
        const nextSending = { ...hub.chat.sending }
        delete nextSending[id]
        hub.chat.sending = nextSending
      }
      /* a settled plan is a decision, not a harness failure */
      playSfx(message?.error && !message?.hold ? 'error' : 'receive')
    }
    if (message && !message.error) {
      /* Stale chips under a brand-new reply would be worse than none; clear
         them, then let the turn be written before reading the thread. */
      clearFollowups(id)
      /* A suggestion is a model call, and it only helps the thread on screen: a
         session that settles while you read somewhere else must not spend one.
         Opening it asks for it then. */
      if (hub.chat.active === id) {
        setTimeout(() => ensureFollowups(id, { force: true }).catch(() => {}), 700)
      }
    }
    playReaction(hub.workspace, event.entity || hub.chat.threads[id]?.entity || thread.value?.entity)
    /* an entity may have written a document or screenshot during the turn —
       the bytes may be a file the thread already showed, so the read cache goes
       with the list */
    refreshArtifacts().catch(() => {})
    /* the leader writes its plan and its verdict inside the turn */
    refreshTeam(id).catch(() => {})
    /* and a pinned run may have parked a cross-workspace copy or an
       instruction rewrite for approval */
    loadPendingClone()
    loadPendingWrite()
    /* a harness that proposed a post wrote nothing to Threads: the card is where
       the person's click happens */
    loadThreadsProposals()
    loadMessageProposals()
  }
}

/* The rail's + and the new-thread shortcut send us here with ?new=1. Opening
   the dialog is local state, so consume the flag before the address bar keeps
   showing it. */
function consumeNewQuery() {
  if (route.query.new !== '1') return
  startThread()
  const query = { ...route.query }
  delete query.new
  const current = routeThreadId.value
  const currentRow = current ? summaryFor(current) || hub.chat.threads[current] : null
  const activeRow = summaryFor(hub.chat.active) || hub.chat.threads[hub.chat.active]
  const id = isProjectThread.value
    ? current || (activeRow?.project === route.params.slug ? hub.chat.active : '')
    : (current && !currentRow?.project ? current : '') ||
      (activeRow && !activeRow.project ? hub.chat.active : '')
  router.replace(chatRouteFor(id, query))
}

onBeforeUnmount(stopTeamPoll)

onMounted(async () => {
  offEvent = onRunEvent(onLiveEvent)
  window.addEventListener('keydown', onChatKey, true)
  watchDock()
  if (!fleet.loaded) loadFleet()
  loadRemote().catch(() => {})
  const wanted = routeThreadId.value
  await openInitialThread(wanted)
  consumeDraft()

  /* A remembered thread that was already active never fired the watcher, so
     /chat could stay in the address bar without ?thread. */
  syncThreadUrl()
  consumeNewQuery()
  loadPendingClone()
  loadPendingWrite()
  loadThreadsProposals()
  loadMessageProposals()
})

onBeforeUnmount(() => {
  offEvent?.()
  offEvent = null
  clearTimeout(openingTimer)
  openingTimer = null
  dockObserver?.disconnect()
  dockObserver = null
  headObserver?.disconnect()
  headObserver = null
  window.removeEventListener('keydown', onChatKey, true)
})

/**
 * Measure the dock and reserve exactly that much room under the transcript.
 * A collapsed dock is ~90px; a draft at the new ceiling is three times that, and
 * a fixed 190px would put the last message behind the box.
 */
/**
 * The title may wrap to more than one line, so the floating bar's real height
 * is not a constant. Measure it and reserve exactly that much in the transcript,
 * otherwise a wrapped title sits over the first message.
 */
function watchHead() {
  headObserver?.disconnect()
  headObserver = null
  if (!headRef.value || typeof ResizeObserver !== 'function') return
  headObserver = new ResizeObserver((entries) => {
    const entry = entries[0]
    /* contentRect excludes the bar's own padding, which made the reserve
       shorter than the bar and pulled the first line under the glass. The
       border box is what the transcript must clear. */
    const box = entry?.borderBoxSize?.[0]?.blockSize
    const height = Number.isFinite(box) ? box : entry?.target?.getBoundingClientRect().height
    /* A node that is leaving the document is reported once at 0 x 0. Writing
       that would reserve nothing and put the thread back under the glass. */
    if (height > 0) headSpace.value = Math.round(height)
  })
  headObserver.observe(headRef.value)
}

function watchDock() {
  dockObserver?.disconnect()
  dockObserver = null
  if (!dockWrap.value || typeof ResizeObserver !== 'function') return
  dockObserver = new ResizeObserver((entries) => {
    const height = entries[0]?.contentRect?.height || 0
    /* the wrapper is the full-width strip; the dock inside is the visible box */
    if (height > 0) dockSpace.value = Math.round(height) + 28
  })
  dockObserver.observe(dockWrap.value)
}

/* The bar and the dock belong to the thread's section, which is replaced with
   it — the skeleton while a conversation is read, another section for another
   workspace. Observing the elements rather than `thread` is what keeps the
   reserve honest: a ResizeObserver bound to a removed node goes quiet, so the
   transcript kept a 14px top and a 28px bottom to clear a 56px bar and a 105px
   composer, and the first and last message were unreadable until a reload. */
watch(
  [headRef, dockWrap],
  () => {
    watchHead()
    watchDock()
  },
  { flush: 'post' },
)

watch(
  () => hub.workspace,
  async () => {
    timelineOpen.value = false
    harnessOpen.value = false
    mcpOpen.value = false
    metadataOpen.value = false
    tagOpen.value = false
    pendingClone.value = null
    pendingWrite.value = null
    await openInitialThread()
    loadPendingClone()
    loadPendingWrite()
  },
)

/* /chat is a place, so the address bar names the thread. A shared link opens
   that thread; opening the bare page adopts the newest one and replaces the
   URL so it is shareable without a second click. */
function syncThreadUrl(previous = '') {
  const id = hub.chat.active
  if (!id) return
  const active = activeThread() || summaryFor(id)
  /* A deep link that explicitly names a project's thread on /chat lands on the
     project address, so the rail swaps to that project's work list. A bare
     /chat with a stale project active is not a deep link: the scope watcher
     clears it instead of throwing the person back into the project. */
  if (route.name === 'chat' && active?.project) {
    if (routeThreadId.value !== id) return
    router.replace({
      name: 'project-thread',
      params: { workspace: route.params.workspace, slug: active.project, threadId: id },
      query: (() => {
        const q = { ...route.query }
        delete q.thread
        return q
      })(),
    })
    return
  }
  if (route.name === 'project-thread') {
    const slug = String(route.params.slug || '')
    if (!active?.project || active.project !== slug) return
  }
  if (routeThreadId.value === id) return
  router.replace(chatRouteFor(id, route.query, { clearMsg: Boolean(previous && previous !== id) }))
}

watch(() => hub.chat.active, (id, previous) => {
  attachments.value = []
  syncThreadUrl(previous || '')
  /* A team's plan and verdict are files the leader writes during a turn, so the
     band reads them every time the thread comes back on screen — and the column
     asks again on its own clock while a team is open. */
  refreshTeam(id).catch(() => {})
  startTeamPoll()
})

watch(
  () => route.query.new,
  () => consumeNewQuery(),
)

/* Entering the loose Chat destination from a project thread is a scope change,
   not a new conversation: drop the project active and adopt a loose thread (or
   the empty Chat state). A link that names the project thread still canonicalises
   to its project address below. */
watch(
  () => route.name,
  async (name) => {
    if (name !== 'chat') return
    const wanted = routeThreadId.value
    const active = activeThread() || summaryFor(hub.chat.active)
    if (wanted) {
      if (active?.id === wanted && active?.project) {
        router.replace({
          name: 'project-thread',
          params: { workspace: route.params.workspace, slug: active.project, threadId: active.id },
          query: (() => {
            const q = { ...route.query }
            delete q.thread
            return q
          })(),
        })
      }
      return
    }
    if (active?.project) {
      hub.chat.active = ''
      const latest = newestThreadId()
      if (latest) await pickThread(latest).catch(() => {})
    }
  },
)

watch(
  [() => route.query.thread, () => route.params.threadId, () => route.params.slug],
  async ([queryId, paramId]) => {
    const id = typeof paramId === 'string' && paramId ? paramId : typeof queryId === 'string' ? queryId : ''
    if (!id) return
    /* Clicking a row already opened it; the URL is only catching up. */
    if (id === hub.chat.active) return
    if (await pickThread(id)) return
    /* A dead link falls back to what is open in this route's scope, or the
       newest thread in that scope — never the active thread from the other
       side (a project thread under /chat, or a loose chat inside a project). */
    const active = activeThread() || summaryFor(hub.chat.active)
    const projectRows = isProjectThread.value
      ? (hub.chat.summaries || []).filter((row) => row.project === route.params.slug && !row.spawnedFrom)
      : []
    const inScope = isProjectThread.value
      ? active?.project === route.params.slug
      : Boolean(active && !active.project)
    const fallback = isProjectThread.value
      ? (inScope ? hub.chat.active : '') || projectRows[0]?.id || ''
      : (inScope ? hub.chat.active : '') || newestThreadId()
    if (!fallback) {
      if (hub.chat.active && !inScope) hub.chat.active = ''
      if (isProjectThread.value) {
        router.replace({
          name: 'project',
          params: { workspace: route.params.workspace, slug: route.params.slug },
        })
      } else if (id) {
        router.replace(chatRouteFor('', route.query))
      }
      return
    }
    if (fallback !== id) {
      router.replace(chatRouteFor(fallback, route.query))
    }
  },
)

watch(
  () => hub.chat.active,
  () => {
    /* An artifact preview is a view of one turn — its notes go to that turn's
       composer — so it must not survive into the next conversation. */
    closeArtifactForThreadChange()
    enhanceOpen.value = false
    timelineOpen.value = false
    helpOpen.value = false
    voiceOpen.value = false
    harnessOpen.value = false
    mcpOpen.value = false
    tagOpen.value = false
    threadQuery.value = ''
    titleEditing.value = false
    titleDraft.value = ''
    /* A failure belongs to the turn it happened in: the band must not follow
       the reader into another conversation. */
    sendError.value = ''
  },
)

</script>

<template>
  <div class="view view--chat">
    <div class="cpage">
      <div class="cbody">
        <section v-if="!hub.agents.length" class="cpanel cpanel-empty">
          <div class="empty-note">
            <b>No entity in this workspace yet.</b>
            <span>A thread is a real conversation with one entity's file. Create an entity first.</span>
            <button
              class="empty-link"
              type="button"
              @click="router.push({ name: 'entities', params: { workspace: hub.workspace } })"
            >
              Go to entities
            </button>
          </div>
        </section>

        <section
          v-else-if="openingSlow"
          class="cpanel cpanel-empty cpanel-opening"
          role="status"
          aria-live="polite"
          aria-busy="true"
        >
          <div class="chat-opening">
            <div class="og-lines" aria-hidden="true">
              <span class="og-line og-line--me"></span>
              <span class="og-line"></span>
              <span class="og-line og-line--short"></span>
              <span class="og-line og-line--me og-line--tiny"></span>
            </div>
            <p class="og-note">
              <span class="og-dot" aria-hidden="true"></span>
              <span>Opening <b>{{ openingTitle }}</b></span>
            </p>
          </div>
        </section>

        <section
          v-else-if="thread"
          class="cpanel"
          :style="{
            '--dock-space': `${dockSpace}px`,
            '--term-space': termSpace,
            '--cp-head-h': `${headSpace}px`,
          }"
        >
          <PixelBackdrop
            variant="chat"
            :color="agentColor"
            :active="sending"
            :count="10"
          />
          <header ref="headRef" class="cp-head">
            <div class="cp-left">
              <router-link
                v-if="projectContext"
                class="cp-mark-link proj-cp-mark"
                :to="{ name: 'project', params: { workspace: hub.workspace, slug: projectContext.slug } }"
                :aria-label="`Open ${projectContext.name}`"
                :title="`Open ${projectContext.name}`"
              >
                <EntityMark :entity="agent.name" />
              </router-link>
              <router-link
                v-else
                class="cp-mark-link"
                :to="{ name: 'entity', params: { workspace: hub.workspace, name: agent.name } }"
                :aria-label="`Open ${agent.name}`"
                :title="`Open ${agent.name}`"
              >
                <EntityMark :entity="agent.name" />
              </router-link>
              <div class="cp-id">
                <button
                  v-if="spawnParent"
                  class="cp-from"
                  type="button"
                  :title="`Open #${spawnParentTitle}`"
                  @click="openChild(spawnParent.id)"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                    <path d="M3 4v4.4h10V12" />
                    <path d="M10.6 9.6L13 12l-2.4 2.4" />
                  </svg>
                  <span>from #{{ spawnParentTitle }}</span>
                </button>
                <form v-if="titleEditing" class="cp-title-form" @submit.prevent="saveTitle">
                  <input
                    ref="titleInput"
                    v-model="titleDraft"
                    class="cp-title-input"
                    type="text"
                    maxlength="120"
                    aria-label="Thread title"
                    @keydown="onTitleKey"
                    @blur="saveTitle"
                  />
                </form>
                <h2
                  v-else
                  class="cp-title"
                  role="button"
                  tabindex="0"
                  :title="`Rename thread (${titleShortcut})`"
                  @click="startTitleEdit"
                  @keydown="onTitleTitleKey"
                >
                  <span class="cp-title-text">{{ threadTitle }}</span>
                  <svg class="cp-title-pencil" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                    <path d="M3 11.7l.5-2.6 6.7-6.7 2.4 2.4-6.7 6.7zM9.4 3.2l2.4 2.4" />
                  </svg>
                </h2>
                <p class="cp-id-meta">
                  <span>Last message</span>
                  <time v-if="lastMessageAt" :datetime="lastMessageAt">{{ lastMessageWhen }}</time>
                  <span v-else>{{ lastMessageWhen }}</span>
                  <button
                    class="cp-tags"
                    type="button"
                    :title="threadTags.length ? `Edit tags (${threadTags.join(', ')})` : 'Tag this thread'"
                    @click="tagOpen = true"
                  >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                      <path d="M2.6 7.8V3.4a.8.8 0 01.8-.8h4.4l5.6 5.6-5.2 5.2z" />
                      <circle cx="5.6" cy="5.6" r="0.9" fill="currentColor" stroke="none" />
                    </svg>
                    <span v-for="tag in threadTags" :key="tag" class="cp-tag">{{ tag }}</span>
                    <span v-if="!threadTags.length" class="cp-tag cp-tag--empty">Add tags</span>
                  </button>
                </p>
              </div>
            </div>
            <div class="cp-mid">
              <div class="cp-search">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                  <circle cx="7" cy="7" r="4.4" />
                  <path d="M10.4 10.4L14 14" />
                </svg>
                <input
                  ref="threadSearchEl"
                  v-model="threadQuery"
                  type="search"
                  placeholder="Search this thread"
                  aria-label="Search this thread"
                  autocomplete="off"
                  spellcheck="false"
                  @keydown.enter.prevent="stepHit($event.shiftKey ? -1 : 1)"
                />
                <kbd v-if="!threadQuery" class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
                <!-- The match counter is announced, not printed: the arrows and the
                     highlighted row already say where you are, and a `1/3` chip was
                     one number too many in a bar that carries a title, a date and a
                     tag button. The live region keeps the search from being silent
                     for a screen reader. -->
                <span v-if="threadQuery" class="sr-only" role="status">
                  {{
                    hitIndices.length
                      ? `Match ${Math.min(hitAt + 1, hitIndices.length)} of ${hitIndices.length}`
                      : 'No matches'
                  }}
                </span>
                <span v-if="threadQuery && hitIndices.length" class="cp-search-steps">
                  <button type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" @click="stepHit(-1)">
                    <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 6.2L5 3.2l3 3" /></svg>
                  </button>
                  <button type="button" aria-label="Next match" title="Next match (Enter)" @click="stepHit(1)">
                    <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 3.8L5 6.8l3-3" /></svg>
                  </button>
                </span>
              </div>
            </div>
            <div class="cp-right">
              <button
                class="trace-open"
                type="button"
                :disabled="!canTimeline"
                :aria-expanded="timelineOpen ? 'true' : 'false'"
                :title="`View execution timeline (${timelineShortcut})`"
                :aria-label="`View execution timeline (${timelineShortcut})`"
                @click="timelineOpen = true"
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                  <path d="M3 2.5h10v11H3z" />
                  <path d="M5.2 5.5h5.6M5.2 8h5.6M5.2 10.5h3.4" />
                </svg>
                <span>Timeline</span>
                <kbd class="trace-kbd">{{ timelineShortcut }}</kbd>
              </button>
              <button
                class="trace-open tmeta-toggle"
                type="button"
                :data-on="metadataOpen ? '1' : '0'"
                aria-controls="thread-metadata"
                :aria-expanded="metadataOpen ? 'true' : 'false'"
                :title="`Thread metadata (${metadataShortcut})`"
                :aria-label="`Thread metadata (${metadataShortcut})`"
                @click="metadataOpen = !metadataOpen"
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                  <rect x="2" y="2.6" width="12" height="10.8" rx="1.6" />
                  <path d="M10.2 2.6v10.8" />
                </svg>
                <span>Metadata</span>
                <kbd class="trace-kbd">{{ metadataShortcut }}</kbd>
              </button>
            </div>

            <!-- A team thread says so in the bar: who leads, who is on the
                 roster, and whether the leader has actually written a plan and
                 a verdict. The bar is measured, so this row grows the header and
                 the transcript follows it. -->
            <div v-if="teamInfo" class="cp-team" role="note">
              <span class="cp-team-title">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                  <circle cx="5.4" cy="5.6" r="2.2" />
                  <circle cx="11" cy="7" r="1.7" />
                  <path d="M1.8 13c.5-2.2 1.9-3.4 3.6-3.4s3.1 1.2 3.6 3.4M9.4 12.4c.3-1.5 1.2-2.3 2.4-2.3s2.1.8 2.4 2.3" />
                </svg>
                Team
              </span>
              <span class="cp-team-lead">{{ teamInfo.team.leader }} · leader</span>
              <!-- The roster is the people in the room, so it is drawn with
                   their own marks — animation and mood included. The role is in
                   the tooltip and in the column, not in the row. -->
              <span class="cp-team-roster">
                <button
                  v-for="member in teamInfo.team.members"
                  :key="member.name"
                  class="cp-member"
                  type="button"
                  :data-state="memberState(member.name)"
                  :title="`${member.name} · ${member.role} · ${member.harness || 'inherited'} ${member.model || ''} — message ${member.name}`"
                  @click="focusTarget(member.name)"
                >
                  <EntityMark mini animate :entity="member.name" class="cp-member-mark" />
                  <span class="cp-member-name">{{ member.name }}</span>
                </button>
              </span>
              <span class="cp-team-state" :data-plan="teamInfo.plan ? '1' : '0'">
                <span v-if="teamWorking" class="cp-team-live">
                  <i></i>{{ teamWorking }} working
                </span>
                {{ teamStateWord }}
              </span>
              <button
                v-if="teamInfo.plan && !teamInfo.plan.approvedAt && !sending"
                class="cp-team-review"
                type="button"
                @click="openPlan"
              >
                Review plan
              </button>
              <button
                v-else-if="!teamInfo.plan && !sending && asked"
                class="cp-team-review"
                type="button"
                @click="askForPlan"
              >
                Plan this turn
              </button>
              <button
                class="cp-team-review"
                type="button"
                :aria-expanded="teamPanelOpen ? 'true' : 'false'"
                :title="teamPanelOpen ? 'Hide the team column' : 'Show the team column'"
                @click="teamPanelOpen = !teamPanelOpen"
              >
                {{ teamPanelOpen ? 'Hide team' : 'Show team' }}
              </button>
            </div>
          </header>

          <MessageList
            ref="messageList"
            :messages="messages"
            :chips="chips"
            :live="live"
            :entity-name="agent.name"
            :thread-id="hub.chat.active"
            :focus-index="focusMessage"
            :share-url="shareUrlFor"
            :search-hits="hitIndices"
            :search-active="activeHit"
            list-class="c-thread"
            :followups="followups.actions"
            :followups-busy="followups.busy"
            @chip="send"
            @retry="retryFailed"
            @followup="sendFollowup"
            @suggest="suggestFollowups"
            @open-thread="openChild"
            @retry-session="retryChildSession"
            @retry-sessions="retryChildSessions"
            @delegate="decideDelegation($event)"
          >
            <template #tail>
              <TeamRun
                v-if="teamInfo"
                :info="teamInfo"
                :sending="sending"
                :asked="asked"
                :started-at="live?.execution?.startedAt || ''"
                @open-session="openChild"
                @tell="focusTarget"
                @plan="teamInfo.plan ? openPlan() : askForPlan()"
              />
            </template>
          </MessageList>

          <TerminalPanel
            :open="terminalOpen"
            :machine="ctx.machine || 'local'"
            :dir="ctx.dir || ''"
            :workspace="hub.workspace"
            :thread-id="hub.chat.active"
            @close="terminalOpen = false"
          />

          <div class="cp-dockwrap" ref="dockWrap">
            <div
              class="cp-dock"
              :data-drag="dragDepth > 0 ? '1' : '0'"
              @dragenter.prevent="onDockDragEnter"
              @dragover.prevent="onDockDragOver"
              @dragleave.prevent="onDockDragLeave"
              @drop.prevent="onDockDrop"
            >
              <!-- A proposed post sits above the composer, in the same slot the
                   other proposals use: it is a question about this turn's answer,
                   not a second transcript. -->
              <MessageProposalCard
                v-for="held in pendingMessages"
                :key="held.id"
                class="cp-threads-card"
                :thread-id="thread?.id || ''"
                :proposal="held"
                :room="messageRooms[`${held.connector}:${held.destination}`] || {}"
                @posted="(answer) => postedMessage(answer, held)"
                @dismissed="dismissedMessage"
              />
              <ThreadsProposalCard
                v-for="held in pendingThreads"
                :key="held.id"
                class="cp-threads-card"
                :thread-id="thread?.id || ''"
                :proposal="held"
                :account="threadsAccount"
                @posted="(answer) => postedThreads(answer, held)"
                @dismissed="dismissedThreads"
              />
              <DefinitionWriteCard
                v-if="pendingWrite"
                :workspace="hub.workspace"
                :request="pendingWrite"
                @applied="applyPendingWrite"
                @dismissed="dismissPendingWrite"
                @gone="pendingWrite = null"
              />
              <CloneConsentCard
                v-if="pendingClone"
                :request="pendingClone"
                :target-label="pendingCloneTarget"
                :busy="cloneBusy"
                @allow="approvePendingClone"
                @dismiss="dismissPendingClone"
              />
              <div v-if="dragDepth > 0" class="cp-dropzone">
                <span>Drop files or folders to attach</span>
              </div>
              <div class="cp-picks" role="group" aria-label="Thread context">
                <PickMenu
                  class="cp-pick"
                  head="Machine"
                  icons="machine"
                  :options="contextOptions.machine()"
                  :model-value="ctx.machine"
                  :disabled="contextLocked"
                  @update:model-value="setThreadContext('machine', $event)"
                />
                <span class="cp-sep" aria-hidden="true"></span>
                <button
                  class="pickbtn cp-ctx-btn cp-pick"
                  type="button"
                  aria-haspopup="dialog"
                  :aria-expanded="harnessOpen ? 'true' : 'false'"
                  :title="`${harnessById(ctx.harness).label}${ctx.model ? ` · ${ctx.model}` : ''}`"
                  @click="openHarness"
                >
                  <HarnessIcon :name="ctx.harness" :size="12" />
                  <span class="nm">{{ harnessById(ctx.harness).label }}</span>
                  <svg class="ch" viewBox="0 0 10 10" aria-hidden="true">
                    <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" />
                  </svg>
                </button>
                <button
                  class="pickbtn cp-ctx-btn cp-pick"
                  type="button"
                  aria-haspopup="dialog"
                  :aria-expanded="mcpOpen ? 'true' : 'false'"
                  title="Workspace MCP servers"
                  @click="openMcp"
                >
                  <span class="nm">MCP</span>
                  <span class="ct">{{ mcpCount }}</span>
                  <svg class="ch" viewBox="0 0 10 10" aria-hidden="true">
                    <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" />
                  </svg>
                </button>
                <span class="cp-grow"></span>
                <span v-if="ctx.dir" class="cp-dir" :title="ctx.dir">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                    <path d="M1.8 4.2h4l1.4 1.6h7v6.6H1.8z" />
                    <path d="M1.8 5.8v-2h4" />
                  </svg>
                  <span class="nm">{{ baseDirName }}</span>
                </span>
                <button
                  class="compose-voice cp-icon"
                  type="button"
                  :data-on="voiceOpen ? '1' : '0'"
                  :title="`Voice mode (${voiceShortcut})`"
                  :aria-label="`Voice mode (${voiceShortcut})`"
                  aria-haspopup="dialog"
                  :aria-expanded="voiceOpen ? 'true' : 'false'"
                  @click="voiceOpen = true"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
                    <rect x="6" y="2.4" width="4" height="7.2" rx="2" />
                    <path d="M3.6 8a4.4 4.4 0 008.8 0M8 12.4V14" />
                  </svg>
                </button>
                <button
                  class="compose-help cp-icon"
                  type="button"
                  title="Composer help"
                  aria-label="Composer help"
                  aria-haspopup="dialog"
                  :aria-expanded="helpOpen ? 'true' : 'false'"
                  @click="helpOpen = true"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                    <circle cx="8" cy="8" r="6" />
                    <path d="M6.2 6.1a1.9 1.9 0 113.2 1.4c-.6.5-1.4.8-1.4 1.8" stroke-linecap="round" />
                    <circle cx="8" cy="11.5" r="0.7" fill="currentColor" stroke="none" />
                  </svg>
                </button>
              </div>
              <div v-if="teamInfo" class="cp-outbox">
                <label class="cp-to" :data-member="outbox ? '1' : '0'">
                  <EntityMark v-if="outbox" mini :badge="false" :entity="outbox" class="cp-to-mark" />
                  <svg v-else viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true" class="cp-to-mark">
                    <circle cx="5.4" cy="5.6" r="2.2" />
                    <circle cx="11" cy="7" r="1.7" />
                    <path d="M1.8 13c.5-2.2 1.9-3.4 3.6-3.4s3.1 1.2 3.6 3.4M9.4 12.4c.3-1.5 1.2-2.3 2.4-2.3s2.1.8 2.4 2.3" />
                  </svg>
                  <span class="cp-to-label">To {{ targetName }}</span>
                  <select
                    class="cp-to-select"
                    :value="outbox"
                    aria-label="Who this message is for"
                    @change="outbox = $event.target.value"
                  >
                    <option value="">The team</option>
                    <option v-for="member in teamInfo.team.members" :key="member.name" :value="member.name">
                      {{ member.name }} · {{ member.role }}
                    </option>
                  </select>
                </label>
                <span class="cp-outbox-hint">
                  {{ outbox ? `${outbox} answers in its own session` : 'The lead reads this, or pick a teammate' }}
                </span>
              </div>
              <div class="cp-compose">
                <SlashComposer
                  ref="composer"
                  :agent="agent"
                  :machine="ctx.machine || 'local'"
                  :placeholder="composerPlaceholder"
                  :focus-shortcut="focusShortcut"
                  :terminal-shortcut="terminalShortcut"
                  :base-dir="ctx.dir || ''"
                  :disabled="sending || projectReadOnly"
                  :sending="sending"
                  :stopping="stopping"
                  :send-error="sendError"
                  v-model:attachments="attachments"
                  v-model:draft="draft"
                  @send="send"
                  @stop="stopTurn"
                  @enhance="enhanceOpen = true"
                  @dismiss="sendError = ''"
                />
              </div>
            </div>
          </div>
        </section>

        <section v-else class="cpanel cpanel-empty">
          <div class="empty-note">
            <b>No thread open.</b>
            <span>Start one to talk to an entity on this machine through its harness.</span>
            <router-link
              class="empty-link"
              :to="projectContext
                ? { name: 'project', params: { workspace: route.params.workspace, slug: projectContext.slug } }
                : { name: 'chat', params: { workspace: route.params.workspace }, query: { ...route.query, new: '1' } }"
            >New thread</router-link>
          </div>
        </section>

        <TeamPanel
          v-if="teamInfo"
          :info="teamInfo"
          :open="teamPanelOpen"
          @close="teamPanelOpen = false"
          @target="focusTarget"
          @open-session="openChild"
          @stop-member="stopMember"
          @review="openPlan"
          @nudge="nudgeTask"
        />

        <ThreadMetadataPanel
          v-if="thread"
          :open="metadataOpen"
          :workspace="hub.workspace"
          :thread-id="hub.chat.active"
          :machine="thread.machine || 'local'"
          :revision="metadataRevision"
          @close="metadataOpen = false"
        />
      </div>
    </div>

    <PromptRetryDialog
      :open="retryOpen"
      :text="retryTarget?.text || ''"
      :entity="agent.name"
      :harness="harnessById(ctx.harness).label"
      :mode="retryMode"
      @close="closeRetry"
      @confirm="confirmRetry"
    />

    <PromptEnhanceDialog
      :open="enhanceOpen"
      @close="enhanceOpen = false"
      @apply="applyEnhancement"
    />

    <Teleport to="body">
      <div class="scrim" :data-open="helpOpen ? '1' : '0'" @click="helpOpen = false"></div>
      <div
        class="modal composer-help"
        :data-open="helpOpen ? '1' : '0'"
        role="dialog"
        aria-modal="true"
        aria-label="Composer help"
      >
        <div class="mo-head">
          <h2>Composer help</h2>
          <p>Everything the message box understands: keys, mentions, skills and attachments.</p>
          <button class="x mo-x" aria-label="Close" @click="helpOpen = false">
            <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </button>
        </div>

        <div class="help-tabs" role="tablist" aria-label="Help sections">
          <button
            v-for="tab in [
              { id: 'keys', label: 'Keys' },
              { id: 'mentions', label: 'Mentions' },
              { id: 'skills', label: 'Skills' },
              { id: 'attachments', label: 'Attachments' },
            ]"
            :key="tab.id"
            class="help-tab"
            type="button"
            role="tab"
            :aria-selected="helpTab === tab.id ? 'true' : 'false'"
            :data-on="helpTab === tab.id ? '1' : '0'"
            @click="helpTab = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>

        <div class="mo-body">
          <div v-if="helpTab === 'keys'">
          <dl class="help-list">
            <div>
              <dt><kbd>/</kbd></dt>
              <dd><b>Skills</b><span>Open the menu, then pick a skill from any harness on this machine.</span></dd>
            </div>
            <div>
              <dt><kbd>@</kbd></dt>
              <dd><b>Mentions</b><span>Another entity, an Orca file, an artifact, a Maka note, a YouTrack issue, or a file/MCP attachment.</span></dd>
            </div>
            <div>
              <dt><kbd>↑</kbd><kbd>↓</kbd></dt>
              <dd><b>Move through the menu</b><span>Choose the item you want.</span></dd>
            </div>
            <div>
              <dt><kbd>tab</kbd></dt>
              <dd><b>Complete</b><span>Insert the highlighted item.</span></dd>
            </div>
            <div>
              <dt><kbd>{{ focusShortcut }}</kbd></dt>
              <dd><b>Focus message</b><span>Jump back into the composer from anywhere in chat.</span></dd>
            </div>
            <div>
              <dt><kbd>{{ voiceShortcut }}</kbd></dt>
              <dd><b>Voice mode</b><span>The entity listens, answers out loud, and takes an interruption while it works.</span></dd>
            </div>
            <div>
              <dt><kbd>{{ terminalShortcut }}</kbd></dt>
              <dd><b>Terminal</b><span>A shell beside the conversation — on this machine, or on the thread’s host. Press it again to hide it, and note that Esc inside the shell belongs to the shell.</span></dd>
            </div>
            <div>
              <dt><kbd>{{ sendShortcut }}</kbd></dt>
              <dd><b>Send</b><span>Send the message to the entity.</span></dd>
            </div>
            <div>
              <dt><kbd>enter</kbd></dt>
              <dd><b>New line</b><span>Enter adds a line; Shift+Enter does the same.</span></dd>
            </div>
            <div>
              <dt><kbd>esc</kbd></dt>
              <dd><b>Close the menu</b><span>Stay in the composer without choosing anything.</span></dd>
            </div>
          </dl>
          <p class="help-note">
            The menu shows ten at a time. <b>Show 10 more</b> fetches the next page of a mention
            search, or reveals more of a skill library. App-wide keys — palette, rail, theme,
            new conversation — are in the keyboard guide, behind <kbd>?</kbd> in the top bar.
          </p>
          </div>

          <div v-else-if="helpTab === 'mentions'" class="help-mentions">
            <p class="help-lede">
              A mention owns the text after it, up to the next <code class="mono">@</code>. A name that
              does not exist stops the message; a search that finds nothing only adds a note. On a remote
              thread, <code class="mono">@@</code> resolves locally while a single <code class="mono">@</code>
              belongs to the remote context.
            </p>
            <div v-for="row in [
              { token: '@py-agent fix the build', what: 'That entity runs the job first, and its answer is injected into this turn. At most two per message.' },
              { token: '@orca:One:src/app.ts', what: 'A path inside an Orca project. The project is one word; the file after the second colon is optional — omit it for the project root.' },
              { token: '@artifact:login shot', what: 'A file on this workspace’s artifact shelf, matched by name.' },
              { token: '@maka:one:plan', what: 'A note found through the Maka MCP server — vault, then what to search for.' },
              { token: '@youtrack:AC:login bug', what: 'Issues found through the YouTrack MCP server, scoped to the project key you name. The rows show the project and the issue title.' },
              { token: '@github:owner/repo', what: 'A repository read through the GitHub CLI. Anything without a slash is a repository search instead — owner/repo for one repo, a few words for many.' },
              { token: 'spawn 3 @secretary write a poem', what: 'The same instruction, three times in parallel — three answers, three sessions, three cards, each one continuable. Every run is told which one it is so the results differ. Up to five. You do not have to start the sentence with it: you can just ask for several runs in your own words, and the app reads what you meant before anything starts.' },
              { token: 'spawn per @youtrack:ENTITY:relates to: ENTITY-21 #Unresolved @coder /workspace:orca-worktree fix it', what: 'One run for every row the list resolves: seven issues become seven sessions, and the job’s own /workspace: skill gives each run its own worktree. The row is the session title. Up to twelve rows.' },
              { token: 'spawn per [scene-a, scene-b, scene-c] @designer improve each one', what: 'The same fan-out with the rows typed instead of resolved — for a list that lives in a file no mention can enumerate. One run per bracketed row, and the row is the session title.' },
              { token: '@@<mention>', what: 'Resolve this mention on the local machine instead of the remote context.' },
            ]" :key="row.token" class="help-mention">
              <code class="mono">{{ row.token }}</code>
              <span>{{ row.what }}</span>
            </div>
            <p class="help-note">
              Results appear while you type a mention on one word — <code class="mono">@youtrack:AC:log</code>
              lists issues to pick from, <code class="mono">@maka:</code> lists vaults. A space ends the live
              search, and the rest of the sentence becomes the query. The project or vault right after
              the colon is always one word — <code class="mono">@orca:maka tell me about it</code> is the
              maka project plus a sentence. Resolution happens once, when you send: your text stays as
              typed, the resolved items are added above it for the entity, and listed under the answer
              afterwards.
            </p>
          </div>

          <div v-else-if="helpTab === 'attachments'" class="help-mentions">
            <p class="help-lede">
              Attach files with the paperclip button before send, or by dropping them on the composer.
              The same button works for local and remote runs. Removing a chip removes that attachment.
            </p>
            <div v-for="row in [
              { token: '@file:<path>', what: 'A local file for this turn, resolved from the thread’s base directory when one is set. On a remote machine it is uploaded to a temporary directory and deleted after the answer.' },
              { token: '@mcp:<server>', what: 'One workspace MCP server for this turn. MCP attachments are not saved. Remote MCP is not enabled in this build.' },
              { token: '@artifact:<name>', what: 'A workspace artifact attached for this turn.' },
            ]" :key="row.token" class="help-mention">
              <code class="mono">{{ row.token }}</code>
              <span>{{ row.what }}</span>
            </div>
            <p class="help-note">
              Skills are not @ attachments — use the slash syntax in the Skills tab. Remote files are
              temporary; remote skills installed with <code class="mono">/workspace:</code> are persistent
              on that host.
            </p>
          </div>

          <div v-else class="help-mentions">
            <p class="help-lede">
              A skill is a file the harness opens. Start the message with one of these and the app turns
              it into an absolute path on this machine.
            </p>
            <div v-for="row in [
              { token: '/workspace:<name>', what: 'A skill attached to this workspace.' },
              { token: '/<harness>:<name>', what: 'A skill in that harness’s own library — e.g. /claude:pdf-ocr.' },
              { token: '/<name>', what: 'Any library on this machine, when exactly one has that name.' },
              { token: '//workspace:<name>', what: 'Use a local copy of the skill. On a remote run it is installed there; a single slash expects the skill to already be on that host.' },
            ]" :key="row.token" class="help-mention">
              <code class="mono">{{ row.token }}</code>
              <span>{{ row.what }}</span>
            </div>
            <p class="help-note">
              Type <code class="mono">/</code> to see what is available. A remote thread lists that host's
              skills; type <code class="mono">//</code> to browse this machine's skills instead. A name this
              app owns that does not resolve is an error, so a typo never becomes an answer without the
              skill. On a remote target, a single <code class="mono">/workspace:</code> expects the skill to
              already exist there; <code class="mono">//workspace:</code> sends the local copy and backs up
              the previous one.
            </p>
          </div>
        </div>
        <div class="mo-foot">
          <button class="btn" type="button" @click="helpOpen = false">Got it</button>
        </div>
      </div>
    </Teleport>

    <EntityDeleteDialog
      :open="deleteOpen"
      :names="deleteNames"
      @close="cancelDelete"
      @deleted="onEntitiesDeleted"
    />

    <ChatHarnessDialog
      :open="harnessOpen"
      :harness="ctx.harness"
      :model="ctx.model"
      @save="saveThreadModel"
      @close="harnessOpen = false"
    />
    <ChatMcpDialog :open="mcpOpen" @close="mcpOpen = false" />
    <ThreadTagsDialog
      :open="tagOpen"
      :tags="threadTags"
      :suggestions="suggestedTags"
      :busy="tagBusy"
      @close="tagOpen = false"
      @save="saveThreadTags"
    />
    <VoiceChatDialog
      :open="voiceOpen"
      :entity="agent.name"
      :workspace="hub.workspace"
      :thread="thread"
      :sending="sending"
      :stopping="stopping"
      :live="live"
      @close="voiceOpen = false"
      @send="voiceSend"
      @interrupt="voiceInterrupt"
      @stop="stopTurn"
    />
    <NewThreadDialog
      :open="newOpen"
      :defaults="ctx"
      :project="projectContext"
      @close="newOpen = false"
      @created="onCreated"
    />
    <TeamPlanDialog
      :open="planOpen"
      :plan="teamInfo?.plan || null"
      :team="teamInfo?.team || null"
      :agent="agent"
      :machine="ctx.machine || 'local'"
      :dir="ctx.dir || ''"
      :busy="planBusy"
      :error="planError"
      @close="closePlan"
      @run="submitPlan"
      @replan="replanTeam"
    />
    <TimelineDialog
      :open="timelineOpen"
      :thread="thread"
      :live="live"
      @close="timelineOpen = false"
    />
    <!-- A screenshot or a page opened from the turn: the artifact page itself,
         over the conversation, so a note can go straight into the composer. -->
    <ArtifactDialog />
  </div>
</template>
