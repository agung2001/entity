<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ArtifactHtmlPreview from '@/components/ArtifactHtmlPreview.vue'
import ArtifactDashboardPreview from '@/components/ArtifactDashboardPreview.vue'
import CodeEditor from '@/components/CodeEditor.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import { call } from '@/composables/localBridge'
import { useDialogDismiss } from '@/composables/useDialog'
import { signatureOf } from '@/lib/artifact-read-cache'
import { groupWorks } from '@/lib/artifact-works'
import { copyText } from '@/lib/clipboard'
import { shareHref } from '@/lib/share-url'
import { shortcutLabel, matchesShortcut, isDesktopApp, isMacPlatform } from '@/lib/shortcuts'
import { hub, toast } from '@/stores/hub'
import {
  artifacts,
  artifactSignature,
  downloadArtifact,
  loadArtifacts,
  readArtifact,
  readDashboard,
  openArtifact,
  ownsArtifact,
  removeArtifact,
  revealArtifact,
  shareArtifact,
  unshareArtifact,
  writeArtifactText,
} from '@/stores/artifacts'

/**
 * One artifact, with its bytes loaded only for this page. The list page behind
 * it is `/w/:workspace/artifacts` — works, not rows — and the rail's second tier
 * stays the file list you arrive from.
 *
 * The page borrows the chat's glass bar: it floats over the file and scrolls
 * beneath it, instead of being a floating card on a page. A Markdown artifact
 * is opened in the editor, not dumped as raw text in a box.
 */
const route = useRoute()
const router = useRouter()

/**
 * The same page, twice: routed (`/ws/artifacts/…`) and as a dialog over the
 * chat. `id` is the dialog's argument; `modal` only changes where "back" points
 * and where the notes are sent.
 */
const props = defineProps({
  id: { type: String, default: '' },
  modal: { type: Boolean, default: false },
})
const emit = defineEmits(['close'])
const preview = ref(null)
const previewData = ref(null)
const dashboardData = ref(null)
const loading = ref(false)
const missing = ref(false)
const busy = ref('')
const confirming = ref('')
const saving = ref(false)
const draftText = ref('')
const savedText = ref('')
const barRef = ref(null)
const barHeight = ref(56)
let barObserver = null
let token = 0

/* ── sharing ───────────────────────────────────────────────────────────
   Three popovers hang off the bar: the share confirm, the shared state's
   menu, and the narrow bar's overflow. One is open at a time, and every one
   of them registers with `useDialogDismiss` so a single Esc closes the top
   surface and leaves the shelf behind it alone. */
const shareControl = ref(null)
const shareOpen = ref(false)
const sharing = ref(false)
const shareError = ref('')
const shareAct = ref(null)
const scopeOpen = ref(false)
const confirmingBack = ref(false)
const moreOpen = ref(false)
/* The details rail: a surface of its own, toggled from the bar and closed by
   Escape. It opens by default for a document — see `loadPreview`. */
const railOpen = ref(false)
/* The roster is read from the workspace record when a popover needs it — the
   confirm says how many people will see the file, and the menu needs the
   caller's role. The server decides both for real; this only labels them. */
const members = ref([])
const desktopApp = isDesktopApp()

/* A media artifact gets a stage, not a thumbnail in a box: the bytes are often
   a screenshot or a screen recording, and reading them is the whole point. */
const stage = ref(null)
const mainRef = ref(null)
const imageRef = ref(null)
/* The drawn scale, in whole percent. Never the transform factor: see
   `measureScale`. */
const drawnScale = ref(100)
let imageObserver = null
const zoom = ref(1)
const pan = ref({ x: 0, y: 0 })
const dragging = ref(false)
let dragFrom = null

const mediaKind = computed(() => {
  const kind = previewData.value?.kind
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : ''
})

const id = computed(() => String(props.id || route.params.id || ''))
const item = computed(() => artifacts.items.find((entry) => entry.id === id.value) || null)
const shared = computed(() => item.value?.scope === 'shared')
const isMine = computed(() => ownsArtifact(item.value))
const workspaceLabel = computed(() => hub.workspaceLabel || hub.workspace || 'this workspace')
const ownerName = computed(() => item.value?.owner?.name || 'someone')
const myEmail = () => String(hub.account?.email || hub.session?.email || '').toLowerCase()
const myRole = computed(() => {
  const email = myEmail()
  const member = members.value.find((entry) => String(entry.email || '').toLowerCase() === email)
  return member?.role || 'member'
})
const canUnshare = computed(
  () => isMine.value || myRole.value === 'owner' || myRole.value === 'admin',
)
const scopeAction = computed(() => (isMine.value ? 'Move back to Personal' : 'Remove from workspace'))
const scopeHint = computed(() => {
  if (isMine.value) return 'It leaves the workspace shelf and goes back to yours. Nothing is deleted.'
  /* Taking a file off the team's shelf puts it on *your* shelf — the file is not
     deleted, but it does leave everyone else's. Say so before the click. */
  if (canUnshare.value) return 'It leaves the shelf for everyone and lands on yours. Nothing is deleted.'
  return "Only the file's owner or a workspace owner/admin can move that file back."
})
const stack = computed(() => {
  const mine = myEmail()
  const rows = [...members.value]
  rows.sort(
    (a, b) =>
      Number(String(b.email || '').toLowerCase() === mine) -
      Number(String(a.email || '').toLowerCase() === mine),
  )
  return rows.slice(0, 3)
})
function initials(person) {
  const parts = String(person?.name || person?.email || '').split(/[\s@._-]+/).filter(Boolean)
  const first = parts[0]?.[0] || ''
  const second = parts[1]?.[0] || parts[0]?.[1] || ''
  return (first + second).toLowerCase() || '?'
}

async function loadMembers() {
  if (members.value.length) return
  try {
    const record = await call('workspace.open', { id: hub.workspace })
    members.value = Array.isArray(record?.members) ? record.members : []
  } catch {
    /* the confirm and the menu fall back to what they can say without a roster */
  }
}

function focusShareControl() {
  nextTick(() => shareControl.value?.querySelector('button')?.focus())
}

function closeOthers() {
  shareOpen.value = false
  shareError.value = ''
  scopeOpen.value = false
  confirmingBack.value = false
  moreOpen.value = false
}

function openShare() {
  if (sharing.value) return
  if (shareOpen.value) {
    closeShare()
    return
  }
  closeOthers()
  loadMembers()
  shareOpen.value = true
  nextTick(() => shareAct.value?.focus())
}

/* Cancel, Esc and a click outside are one path: the confirm leaves and focus
   goes back to whatever now sits in the share slot. */
function closeShare() {
  if (sharing.value) return
  shareOpen.value = false
  shareError.value = ''
  focusShareControl()
}

async function confirmShare() {
  const current = item.value
  if (!current || sharing.value || shared.value) return
  sharing.value = true
  shareError.value = ''
  try {
    await shareArtifact(current.id)
    shareOpen.value = false
    focusShareControl()
  } catch (error) {
    /* nothing was written, so the file is still on the Personal shelf */
    shareError.value = error?.message || ''
  } finally {
    sharing.value = false
  }
}

function toggleScope() {
  if (scopeOpen.value) {
    scopeOpen.value = false
    confirmingBack.value = false
    return
  }
  closeOthers()
  loadMembers()
  scopeOpen.value = true
}

function closeScope() {
  scopeOpen.value = false
  confirmingBack.value = false
}

async function unshare() {
  const current = item.value
  if (!current || busy.value || !canUnshare.value) return
  /* Two clicks, like the shipped Delete: taking a file off the team's shelf is
     not a hover action. */
  if (!confirmingBack.value) {
    confirmingBack.value = true
    return
  }
  busy.value = 'unshare'
  try {
    await unshareArtifact(current.id)
    closeScope()
    focusShareControl()
  } catch (error) {
    toast(error?.message || 'The file could not be moved back.')
  } finally {
    busy.value = ''
  }
}

async function copyLink() {
  const current = item.value
  closeScope()
  if (!current) return
  const href = router.resolve({
    name: 'artifact',
    params: { workspace: hub.workspace, id: current.id },
  }).href
  const url = desktopApp ? '' : shareHref(href, hub.workspace)
  const copied = await copyText(url || current.id)
  toast(
    copied
      ? url
        ? 'Artifact link copied'
        : 'Artifact id copied'
      : 'The artifact could not be copied.',
  )
}

function toggleMore() {
  if (moreOpen.value) {
    moreOpen.value = false
    return
  }
  closeOthers()
  moreOpen.value = true
}

function onDocumentClick(event) {
  const target = event.target
  if (!(target instanceof Element)) return
  if (!target.closest('.share-anchor')) {
    if (shareOpen.value) closeShare()
    if (scopeOpen.value) closeScope()
  }
  if (moreOpen.value && !target.closest('.more-wrap')) moreOpen.value = false
}

/* The rail is the bottom of the stack: a popover or a menu opened over it goes
   on top, so Escape peels one layer at a time and the page stays where it is. */
useDialogDismiss({
  active: () => railOpen.value,
  close: () => {
    railOpen.value = false
  },
})
useDialogDismiss({
  active: () => shareOpen.value,
  close: () => closeShare(),
  guard: () => sharing.value,
})
useDialogDismiss({ active: () => scopeOpen.value, close: () => closeScope() })
useDialogDismiss({
  active: () => moreOpen.value,
  close: () => {
    moreOpen.value = false
  },
})
const isMarkdown = computed(() => {
  const name = item.value?.name || previewData.value?.name || ''
  const mime = item.value?.mime || previewData.value?.mime || ''
  return /\.md$/i.test(name) || /markdown/i.test(mime)
})
/* An HTML artifact opens as the page it is, with a Source switch. Everything
   else that is text goes straight to its editor. */
const isHtml = computed(() => {
  const name = item.value?.name || previewData.value?.name || ''
  return /\.[xX]?[hH][tT][mM][lL]$/.test(name)
})
/* A `.dashboard` artifact is drawn by Entity from the JSON the run wrote, with
   a Source switch like an HTML page. Everything else that is text goes straight
   to its editor. */
const isDashboard = computed(() => {
  const name = item.value?.name || previewData.value?.name || ''
  return /\.dashboard$/i.test(name)
})
/* One mode per artifact: reopening a page should show the page. */
const mode = ref('preview')
/* The document's own switch, in this page's bar rather than in a second row. */
const mdMode = ref('editor')
/* Whether the rendered surface is the one on screen right now. */
const htmlPreview = computed(
  () => isHtml.value && mode.value === 'preview' && previewData.value?.kind === 'text',
)
const dashboardPreview = computed(
  () => isDashboard.value && mode.value === 'preview' && previewData.value?.kind === 'text' && Boolean(dashboardData.value),
)
watch(
  () => item.value?.id,
  () => {
    mode.value = 'preview'
    mdMode.value = 'editor'
  },
)

/* Every text artifact is editable: Markdown gets the prose editor, anything
   else gets CodeMirror. A truncated read stays read-only, because saving it
   would delete the half that was never loaded. */
const canEditText = computed(
  () => previewData.value?.kind === 'text' && !previewData.value?.truncated,
)

/**
 * A note written on the preview belongs in the chat, where the agent is. The
 * message is a draft, not a send: the person reads it and presses send.
 */
function sendAnnotations(prompt) {
  if (!prompt) return
  hub.chat.draft = prompt
  /* The notes were written while one conversation was on screen, and they belong
     to it. Stamping the id lets the composer refuse them if the reader has moved
     on by the time it is mounted — a note about one turn's page appearing in the
     next turn's box is the same leak as the card. */
  hub.chat.draftThread = props.modal ? String(hub.chat.active || '') : ''
  toast('Notes added to the chat draft')
  /* Over the conversation already: the notes land in this thread's composer. */
  if (props.modal) emit('close')
  else router.push({ name: 'chat', params: { workspace: hub.workspace } })
}
const codeLanguage = computed(() => (/\.[Pp][Yy]$/.test(item.value?.name || '') ? 'python' : 'plain'))
const dirty = computed(() => canEditText.value && draftText.value !== savedText.value)
const saveShortcut = shortcutLabel('save')

function clampZoom(value) {
  return Math.min(8, Math.max(0.25, value))
}

function resetView() {
  zoom.value = 1
  pan.value = { x: 0, y: 0 }
  dragging.value = false
}

/* `zoom` is the transform factor, and the factor is not the picture: a 1200 px
   poster is drawn at 932 px with `zoom` at 1, so a label that prints the
   transform claims 100% for a 78% drawing. Measure what is on screen — the
   client rect includes the transform — and measure it again when the stage,
   the window or the rail changes the fit. */
function measureScale() {
  const image = imageRef.value
  const natural = image?.naturalWidth || 0
  if (!image || !natural) return
  const width = image.getBoundingClientRect().width
  if (width > 0) drawnScale.value = Math.round((width / natural) * 100)
}
/* The label is right on the first frame the picture exists: `@load` on the
   image is the moment `naturalWidth` answers, and the observer covers every
   later resize. A transform change is not a layout change, so `zoom` is
   watched separately. */
watch(zoom, () => nextTick(measureScale))
watch(imageRef, (image) => {
  imageObserver?.disconnect()
  imageObserver = null
  if (!image || typeof ResizeObserver !== 'function') return
  imageObserver = new ResizeObserver(() => measureScale())
  imageObserver.observe(image)
})

function zoomBy(factor, clientX = null, clientY = null) {
  if (mediaKind.value !== 'image') return
  const next = clampZoom(zoom.value * factor)
  if (next === zoom.value) return
  const rect = stage.value?.getBoundingClientRect()
  if (rect && clientX != null) {
    const cx = clientX - rect.left
    const cy = clientY - rect.top
    pan.value = {
      x: cx - (cx - pan.value.x) * (next / zoom.value),
      y: cy - (cy - pan.value.y) * (next / zoom.value),
    }
  }
  if (next <= 1) pan.value = { x: 0, y: 0 }
  zoom.value = next
}

function onWheel(event) {
  if (mediaKind.value !== 'image') return
  event.preventDefault()
  zoomBy(event.deltaY < 0 ? 1.15 : 0.87, event.clientX, event.clientY)
}

function startDrag(event) {
  if (mediaKind.value !== 'image' || event.button !== 0) return
  dragging.value = true
  dragFrom = { x: event.clientX - pan.value.x, y: event.clientY - pan.value.y }
  stage.value?.setPointerCapture?.(event.pointerId)
}

function drag(event) {
  if (!dragging.value || !dragFrom) return
  pan.value = { x: event.clientX - dragFrom.x, y: event.clientY - dragFrom.y }
}

function endDrag(event) {
  if (!dragging.value) return
  dragging.value = false
  dragFrom = null
  stage.value?.releasePointerCapture?.(event.pointerId)
}

function onKey(event) {
  /* Saving a draft works even while the editor has focus; the browser's own
     Save Page dialog must not open over the app. */
  if (matchesShortcut('save', event) && canEditText.value) {
    event.preventDefault()
    save()
    return
  }
  if (!mediaKind.value || event.metaKey || event.ctrlKey || event.altKey) return
  const tag = String(event.target?.tagName || '').toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return
  if (event.key === '+' || event.key === '=') {
    event.preventDefault()
    zoomBy(1.2)
  } else if (event.key === '-' || event.key === '_') {
    event.preventDefault()
    zoomBy(0.8)
  } else if (event.key === '0') {
    event.preventDefault()
    resetView()
  }
}

function when(iso) {
  if (!iso) return 'unknown'
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return 'unknown'
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function back() {
  if (props.modal) {
    emit('close')
    return
  }
  router.push({ name: 'overview', params: { workspace: hub.workspace } })
}

function sizeLabel(bytes) {
  if (!Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10_485_760 ? 1 : 0)} MB`
}

function syncDraft(data) {
  if (data?.kind === 'text') {
    draftText.value = data.text || ''
    savedText.value = draftText.value
  } else {
    draftText.value = ''
    savedText.value = ''
  }
}

async function loadPreview() {
  const current = item.value
  if (!current) {
    missing.value = true
    previewData.value = null
    return
  }
  missing.value = false
  loading.value = true
  preview.value = current
  previewData.value = null
  dashboardData.value = null
  resetView()
  const ask = ++token
  try {
    const data = await readArtifact(current.id)
    if (ask === token) {
      previewData.value = data
      syncDraft(data)
      /* Whether there is room for the rail beside this file is the page's
         answer, not the window's — `settleRail` reads the measured page. */
      railDefaults = data?.kind === 'text'
      settleRail()
    }
    if (/\.dashboard$/i.test(current.name || '') && ask === token) {
      try {
        const read = await readDashboard(current.id)
        if (ask === token) dashboardData.value = read
      } catch (error) {
        if (ask === token) {
          dashboardData.value = {
            state: 'unreadable',
            line: 1,
            entry: 0,
            why: error?.message || 'The dashboard could not be read.',
            path: current.id,
          }
        }
      }
    }
  } catch (error) {
    if (ask === token) toast(error?.message || 'The artifact could not be opened.')
  } finally {
    if (ask === token) {
      loading.value = false
      /* The header only exists once the loading state is gone, so the bar is
         measured after the DOM swap — not from the item watcher, which fires
         while the spinner is still the visible branch. */
      await nextTick()
      watchBar()
      watchMain()
      /* A data URL can be decoded before `load` is bound: measure once the
         media stage exists, and let `load` and the observer keep it true. */
      measureScale()
    }
  }
}

async function boot() {
  /* The share menu's enabled state and the confirm's audience both come from
     the roster. Reading it once here keeps a menu item from flashing disabled
     before it becomes legal; the server still decides. */
  loadMembers()
  if (!artifacts.loaded || !artifacts.items.some((entry) => entry.id === id.value)) {
    await loadArtifacts()
  }
  if (!item.value) {
    missing.value = true
    return
  }
  await loadPreview()
}

async function save() {
  const current = item.value
  if (!current || !canEditText.value || saving.value || !dirty.value) return
  saving.value = true
  try {
    const meta = await writeArtifactText(current.id, draftText.value)
    savedText.value = draftText.value
    previewData.value = {
      ...(previewData.value || {}),
      ...meta,
      text: draftText.value,
      truncated: false,
    }
    if (isDashboard.value) {
      try {
        dashboardData.value = await readDashboard(current.id)
      } catch (error) {
        dashboardData.value = {
          state: 'unreadable',
          line: 1,
          entry: 0,
          why: error?.message || 'The dashboard could not be read.',
          path: current.id,
        }
      }
    }
    toast(`${current.name} saved`)
  } catch (error) {
    toast(error?.message || 'The document could not be saved.')
  } finally {
    saving.value = false
  }
}

async function download() {
  const current = item.value
  if (!current || busy.value) return
  busy.value = 'download'
  try {
    const data = await downloadArtifact(current.id)
    const href = data?.dataUrl || ''
    if (!href) throw new Error('That artifact has no downloadable content.')
    const link = document.createElement('a')
    link.href = href
    link.download = current.name
    document.body.appendChild(link)
    link.click()
    link.remove()
  } catch (error) {
    toast(error?.message || 'The artifact could not be downloaded.')
  } finally {
    busy.value = ''
  }
}

/** What this file allows beyond Download and Reveal, decided by the server. */
const capabilities = computed(() =>
  Array.isArray(item.value?.capabilities) ? item.value.capabilities : ['reveal'],
)
const can = (how) => capabilities.value.includes(how)

async function reveal() {
  const current = item.value
  if (!current || busy.value) return
  busy.value = 'reveal'
  try {
    await revealArtifact(current.id)
  } catch (error) {
    toast(error?.message || 'The artifact could not be revealed.')
  } finally {
    busy.value = ''
  }
}

async function openWith(how) {
  const current = item.value
  if (!current || busy.value) return
  busy.value = how
  try {
    await openArtifact(current.id, how)
  } catch (error) {
    toast(error?.message || 'That file could not be opened.')
  } finally {
    busy.value = ''
  }
}

async function remove() {
  const current = item.value
  if (!current || busy.value) return
  if (confirming.value !== current.id) {
    confirming.value = current.id
    setTimeout(() => {
      if (confirming.value === current.id) confirming.value = ''
    }, 2600)
    return
  }
  confirming.value = ''
  busy.value = 'remove'
  try {
    await removeArtifact(current.id)
    toast(`${current.name} removed`)
    router.push({ name: 'overview', params: { workspace: hub.workspace } })
  } catch (error) {
    toast(error?.message || 'The artifact could not be removed.')
  } finally {
    busy.value = ''
  }
}

watch(id, boot)

/* ── the details rail ──────────────────────────────────────────────────────
   The chat's metadata drawer, reused: the same sheet and rows, one different
   page. Every value is a field the shelf row or the read already carries, so
   there is no second store to disagree with the file. */
const escShortcut = shortcutLabel('escape')
const windowWidth = ref(typeof window === 'undefined' ? 1280 : window.innerWidth)
/* 300 px on a wide page, 268 below it, and nothing when it is closed. The page
   publishes it so a fixed control (the annotate dock) can stay out of its way. */
const railWidth = computed(() => (railOpen.value ? (windowWidth.value >= 1260 ? 300 : 268) : 0))

function onResize() {
  windowWidth.value = window.innerWidth
}

/* The page's own width — the column plus whatever the rail is taking, which is
   the area the app handed this route. The column alone shrinks exactly when the
   rail opens, so a rule stated on the column would close the rail on the first
   paint at a wide window. */
let pageWidth = 0
let mainObserver = null
let railFits = null
let railDefaults = false
let railSettled = ''

/* A document comes with its details beside it, a picture does not. The default
   is applied once per file and from the page's width, so the state the page
   arrives in and the state a resize leaves it in cannot disagree. */
function settleRail() {
  if (!pageWidth || !id.value || railSettled === id.value) return
  railSettled = id.value
  railOpen.value = railDefaults && pageWidth >= 1040
}

function onPageWidth(column) {
  if (!column) return
  pageWidth = Math.round(column) + railWidth.value
  settleRail()
  const fits = pageWidth >= 1040
  /* Only a resize that takes the page under 1040 px closes the rail. One a
     person opened on a narrower page stays open — the toggle is theirs — and
     nothing here reopens it for them. */
  if (railFits === true && !fits) railOpen.value = false
  railFits = fits
}

function watchMain() {
  const main = mainRef.value
  if (!main) return
  if (typeof ResizeObserver !== 'function') {
    onPageWidth(main.clientWidth)
    return
  }
  mainObserver?.disconnect()
  mainObserver = new ResizeObserver((entries) => onPageWidth(entries[0]?.contentRect?.width || 0))
  mainObserver.observe(main)
}

/* The words the rail counts: the draft while the page can edit, the read bytes
   otherwise. The same string the editor writes, never a second copy. */
const railText = computed(() => {
  if (previewData.value?.kind !== 'text') return ''
  return String(canEditText.value ? draftText.value : previewData.value.text || '')
})
const wordCount = computed(() => {
  const text = railText.value.trim()
  return text ? text.split(/\s+/).length : 0
})
const sectionCount = computed(() => (railText.value.match(/^#{1,6}\s+\S/gm) || []).length)
const readMinutes = computed(() => Math.max(1, Math.round(wordCount.value / 200)))

/* The shelf row says which work a file belongs to, derived from the rows the
   store already returned — the same `groupWorks` the shelf page draws. */
const shelfFact = computed(() => {
  const row = item.value
  if (!row) return ''
  const work = groupWorks(artifacts.items).works.find((entry) =>
    entry.files.some((file) => file.id === row.id),
  )
  if (work) return `${work.path} · Work folder · ${work.fileCount} ${work.fileCount === 1 ? 'file' : 'files'}`
  const cut = String(row.id).lastIndexOf('/')
  if (cut < 0) return 'Not in a work · Sits at the shelf root'
  return `${row.id.slice(0, cut)} · Loose file`
})
const ownerFact = computed(() => (isMine.value ? 'You' : ownerName.value))
const kindBadge = computed(() => String(item.value?.ext || '').replace(/^\./, '') || 'file')
/* A path is bounded at its tail — the file's own folder is what a person is
   looking for, and the part that ellipses is the home directory. 30 characters
   is what a 268 px rail holds in mono 9 px, so the value is never truncated a
   second time by `text-overflow`. */
const pathFact = computed(() => {
  const value = String(item.value?.path || '')
  return value.length > 30 ? `…${value.slice(-29)}` : value
})

/**
 * A file can be rewritten while its page is open — a turn in another window, a
 * retry, the sync engine, the person's own editor. The store says so twice: the
 * revision moves when an entry is dropped, and the shelf row carries the version
 * of the file. Both are watched, but the page only re-reads when the version it
 * painted is not the shelf's — a change to a *different* artifact must not reset
 * this one's zoom or throw away a draft, and a draft with unsaved words always
 * wins over a revision that arrived underneath it.
 */
watch(
  () => `${artifacts.revision}@${artifactSignature(id.value)}`,
  () => {
    if (!previewData.value) return
    if (loading.value || saving.value || dirty.value) return
    const signature = artifactSignature(id.value)
    if (!signature || signature === signatureOf(previewData.value)) return
    loadPreview()
  },
)

/**
 * The glass bar is out of the flow, so the scroll owes it its real height. The
 * bar holds three text lines and can be taller than the top bar; measuring the
 * border box (not `contentRect`) keeps the editor flush under it.
 */
function watchBar() {
  if (!barRef.value || typeof ResizeObserver !== 'function') return
  barObserver?.disconnect()
  barObserver = new ResizeObserver((entries) => {
    const entry = entries[0]
    const box = entry?.borderBoxSize?.[0]?.blockSize
    const height = Number.isFinite(box) ? box : entry?.target?.getBoundingClientRect().height
    barHeight.value = Math.round(height || 56)
  })
  barObserver.observe(barRef.value)
}


onMounted(() => {
  boot()
  window.addEventListener('keydown', onKey)
  window.addEventListener('resize', onResize)
  document.addEventListener('click', onDocumentClick)
})
onBeforeUnmount(() => {
  token += 1
  barObserver?.disconnect()
  barObserver = null
  mainObserver?.disconnect()
  mainObserver = null
  imageObserver?.disconnect()
  imageObserver = null
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onResize)
  document.removeEventListener('click', onDocumentClick)
})
</script>

<template>
  <div
    class="view artifact-detail"
    :class="{ 'artifact-detail--media': Boolean(mediaKind) }"
    :style="{ '--abar-h': `${barHeight}px`, '--rail-w': `${railWidth}px` }"
  >
    <div v-if="loading" class="empty-note artifact-state">
      <b>Opening {{ item?.name || 'artifact' }}…</b>
    </div>

    <div v-else-if="missing" class="empty-note artifact-state">
      <b>That artifact is not in this workspace.</b>
      <span>It may have been removed on disk.</span>
      <button class="btn" type="button" @click="back">Back to overview</button>
    </div>

    <template v-else-if="item">
      <div ref="mainRef" class="artifact-main">
        <header ref="barRef" class="artifact-bar">
          <button class="media-back" type="button" aria-label="Back to overview" title="Back" @click="back">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M13 8H3.4M7.4 3.4L3 8l4.4 4.6" />
            </svg>
          </button>
          <div class="artifact-titles">
            <h1 :title="item.id">{{ item.name }}</h1>
            <p class="artifact-meta">
              <span>{{ item.mime || item.ext || 'file' }}</span>
              <span aria-hidden="true">·</span>
              <span>{{ sizeLabel(item.size) }}</span>
              <span aria-hidden="true">·</span>
              <span>Modified {{ when(item.modifiedAt) }}</span>
              <!-- The scope as a word, not a colour: the eyebrow that said it a
                   third time is gone. -->
              <span class="tmeta-badge">{{ shared ? 'shared' : 'personal' }}</span>
              <span v-if="canEditText && dirty" class="artifact-unsaved">Unsaved changes</span>
            </p>
          </div>
          <div class="artifact-actions">
            <div v-if="isHtml || isDashboard" class="artifact-mode" role="group" aria-label="How to show this file">
              <button
                type="button"
                :aria-pressed="mode === 'preview'"
                :class="{ on: mode === 'preview' }"
                @click="mode = 'preview'"
              >
                Preview
              </button>
              <button
                type="button"
                :aria-pressed="mode === 'source'"
                :class="{ on: mode === 'source' }"
                @click="mode = 'source'"
              >
                Source
              </button>
            </div>
            <!-- A document is two surfaces too, and it names them the same way in
                 the same place: one toolbar row for the page. -->
            <div
              v-else-if="canEditText && isMarkdown"
              class="artifact-mode"
              role="group"
              aria-label="How to open this document"
            >
              <button
                type="button"
                :aria-pressed="mdMode === 'editor'"
                :class="{ on: mdMode === 'editor' }"
                @click="mdMode = 'editor'"
              >
                Editor
              </button>
              <button
                type="button"
                :aria-pressed="mdMode === 'source'"
                :class="{ on: mdMode === 'source' }"
                @click="mdMode = 'source'"
              >
                Source
              </button>
            </div>
            <button
              class="btn btn-sm"
              type="button"
              :disabled="Boolean(busy)"
              :title="busy === 'download' ? 'Preparing…' : 'Download'"
              :aria-label="busy === 'download' ? 'Preparing…' : 'Download'"
              @click="download"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M8 2.4v8M4.6 7.2L8 10.6l3.4-3.4M3 13.2h10" />
              </svg>
              {{ busy === 'download' ? 'Preparing…' : 'Download' }}
            </button>
            <!-- Only the two verbs that are not file verbs live here: every
                 hand-off has one home, the rail. -->
            <div class="more-wrap">
              <button
                class="actions-more"
                type="button"
                title="More actions"
                aria-label="More actions"
                aria-haspopup="menu"
                :aria-expanded="moreOpen ? 'true' : 'false'"
                @click="toggleMore"
              >
                <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <circle cx="3.4" cy="8" r="1.2" />
                  <circle cx="8" cy="8" r="1.2" />
                  <circle cx="12.6" cy="8" r="1.2" />
                </svg>
              </button>
              <div v-if="moreOpen" class="scope-menu scope-menu--more" role="menu" aria-label="Artifact actions">
                <button class="rchat-menu-item" type="button" role="menuitem" @click="moreOpen = false; copyLink()">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                    <path d="M6.4 9.6l3.2-3.2M5.2 10.8l-1 .9a2.2 2.2 0 01-3.1-3.1l2-2a2.2 2.2 0 013.1 0" />
                    <path d="M10.8 5.2l1-.9a2.2 2.2 0 013.1 3.1l-2 2a2.2 2.2 0 01-3.1 0" />
                  </svg>
                  Copy link
                </button>
                <button
                  v-if="isMine"
                  class="rchat-menu-item rchat-menu-danger"
                  type="button"
                  role="menuitem"
                  :class="{ confirming: confirming === item.id }"
                  :disabled="Boolean(busy)"
                  @click="remove"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                    <path d="M3 4.6h10M6.4 4.6V3h3.2v1.6M4.4 4.6l.6 8.4h6l.6-8.4M6.8 7v4M9.2 7v4" />
                  </svg>
                  {{ confirming === item.id ? 'Confirm delete' : 'Delete' }}
                </button>
              </div>
            </div>
            <!-- A save appears when there is something to save: a button that is
                 born disabled is furniture. -->
            <button
              v-if="dirty || saving"
              class="btn btn-sm btn-ink"
              type="button"
              title="Save the document"
              @click="save"
            >
              {{ saving ? 'Saving…' : 'Save' }}
              <kbd v-if="!saving" class="btn-kbd">{{ saveShortcut }}</kbd>
            </button>
            <span class="sep-v" aria-hidden="true"></span>
            <div ref="shareControl" class="share-anchor">
              <button
                v-if="!shared"
                class="btn btn-sm btn-primary"
                type="button"
                title="Share with workspace"
                aria-label="Share with workspace"
                aria-haspopup="dialog"
                :aria-expanded="shareOpen ? 'true' : 'false'"
                @click="openShare"
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                  <circle cx="6" cy="5.6" r="2.6" />
                  <path d="M2.2 13.4a3.8 3.8 0 017.6 0" />
                  <path d="M10.4 3.4a2.4 2.4 0 010 4.5M11.6 13.4a3.6 3.6 0 00-1.2-2.6 3.4 3.4 0 013.4 2.6" />
                </svg>
                Share with workspace
              </button>
              <button
                v-else
                class="scope-state"
                type="button"
                :data-mine="isMine ? '1' : '0'"
                aria-haspopup="menu"
                :aria-expanded="scopeOpen ? 'true' : 'false'"
                @click="toggleScope"
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                  <circle cx="6" cy="5.6" r="2.6" />
                  <path d="M2.2 13.4a3.8 3.8 0 017.6 0" />
                  <path d="M10.4 3.4a2.4 2.4 0 010 4.5M11.6 13.4a3.6 3.6 0 00-1.2-2.6 3.4 3.4 0 013.4 2.6" />
                </svg>
                <b>Shared · {{ ownerName }}</b>
                <svg class="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                  <path d="M4 6.4L8 10.4l4-4" />
                </svg>
              </button>

              <!-- Attached to its trigger, not a modal: the shelf beside it is
                   where the counts move, so the page behind stays live. -->
              <div v-if="shareOpen" class="share-pop" role="dialog" aria-labelledby="share-h" @click.stop>
                <h3 id="share-h">Share with workspace?</h3>
                <div class="share-people">
                  <span v-if="stack.length" class="stack" aria-hidden="true">
                    <span
                      v-for="person in stack"
                      :key="person.email || person.name"
                      :data-you="String(person.email || '').toLowerCase() === myEmail() ? '1' : undefined"
                    >{{ initials(person) }}</span>
                  </span>
                  <span>everyone in {{ workspaceLabel }} sees it</span>
                </div>
                <p v-if="!shareError">
                  <code>{{ item.name }}</code> moves from your shelf to the workspace shelf, where
                  everyone in {{ workspaceLabel }} can preview and download it. It is not copied —
                  one file, one place.
                </p>
                <div v-else class="share-err" role="alert">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                    <circle cx="8" cy="8" r="6" />
                    <path d="M8 5v3.6M8 11h.01" />
                  </svg>
                  <span>Could not share <code>{{ item.name }}</code>. Nothing was moved.<em v-if="shareError" class="share-why">{{ shareError }}</em></span>
                </div>
                <p v-if="!shareError" class="share-pop-note">
                  You can move it back to Personal at any time.
                </p>
                <div class="share-pop-foot">
                  <button class="btn btn-sm btn-ghost" type="button" :disabled="sharing" @click="closeShare">
                    Cancel
                  </button>
                  <button
                    ref="shareAct"
                    class="btn btn-sm btn-primary"
                    type="button"
                    :disabled="sharing"
                    @click="confirmShare"
                  >
                    {{ sharing ? 'Sharing…' : shareError ? 'Try again' : 'Share with workspace' }}
                  </button>
                </div>
              </div>

              <div v-if="scopeOpen" class="scope-menu" role="menu" aria-label="Shared file">
                <button class="rchat-menu-item" type="button" role="menuitem" @click="copyLink">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                    <path d="M6.4 9.6l3.2-3.2M5.2 10.8l-1 .9a2.2 2.2 0 01-3.1-3.1l2-2a2.2 2.2 0 013.1 0" />
                    <path d="M10.8 5.2l1-.9a2.2 2.2 0 013.1 3.1l-2 2a2.2 2.2 0 01-3.1 0" />
                  </svg>
                  Copy link
                </button>
                <span class="scope-menu-sep" aria-hidden="true"></span>
                <button
                  class="rchat-menu-item rchat-menu-danger rchat-menu-note"
                  type="button"
                  role="menuitem"
                  :class="{ confirming: confirmingBack }"
                  :disabled="!canUnshare || Boolean(busy)"
                  :title="scopeHint"
                  @click="unshare"
                >
                  <span>{{ confirmingBack ? 'Click again to confirm' : scopeAction }}</span>
                  <span class="scope-menu-hint">{{ scopeHint }}</span>
                </button>
              </div>
            </div>
            <!-- In a dialog the page needs its own way out, and it belongs in the
                 row like every other control: same 28 px seat, same hover, no
                 floating chip with a shadow over the page. -->
            <button
              v-if="modal"
              class="x artifact-close"
              type="button"
              aria-label="Close"
              title="Close (Esc)"
              @click="emit('close')"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" />
              </svg>
            </button>
          </div>
          <!-- Its own row-mate, outside `.artifact-actions` so that row holds the
               four verbs of the file and nothing else. -->
          <button
            class="actions-more artifact-rail-toggle"
            type="button"
            title="File details"
            aria-label="File details"
            :aria-expanded="railOpen"
            aria-controls="artifact-rail"
            @click="railOpen = !railOpen"
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.6" />
              <path d="M9.8 3.2v9.6" />
            </svg>
          </button>
        </header>

        <div
          class="artifact-scroll"
          :class="{ 'artifact-scroll--document': previewData?.kind === 'text' }"
        >
          <div v-if="mediaKind" class="media-view">
            <section
              ref="stage"
              class="media-canvas"
              :data-kind="mediaKind"
              :data-drag="dragging ? '1' : '0'"
              @wheel="onWheel"
              @pointerdown="startDrag"
              @pointermove="drag"
              @pointerup="endDrag"
              @pointercancel="endDrag"
              @dblclick="mediaKind === 'image' && (zoom > 1 ? resetView() : zoomBy(2, $event.clientX, $event.clientY))"
            >
              <aside v-if="mediaKind === 'image'" class="media-rail" @pointerdown.stop @dblclick.stop>
                <button type="button" aria-label="Zoom in" title="Zoom in (+)" @click="zoomBy(1.15)">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                    <path d="M3.5 8h9M8 3.5v9" />
                  </svg>
                </button>
                <button type="button" class="media-zoom" title="Fit to the window" @click="resetView">
                  {{ drawnScale }}%
                </button>
                <button type="button" aria-label="Zoom out" title="Zoom out (−)" @click="zoomBy(0.85)">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                    <path d="M3.5 8h9" />
                  </svg>
                </button>
                <span class="media-sep" aria-hidden="true"></span>
                <button type="button" aria-label="Fit to the window" title="Fit" @click="resetView">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                    <path d="M6 2.8H2.8V6M10 2.8h3.2V6M6 13.2H2.8V10M10 13.2h3.2V10" />
                  </svg>
                </button>
              </aside>

              <img
                v-if="mediaKind === 'image' && previewData?.dataUrl"
                ref="imageRef"
                class="media-img"
                :src="previewData.dataUrl"
                :alt="previewData.name"
                draggable="false"
                @load="measureScale"
                :style="{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }"
              />

              <video
                v-else-if="mediaKind === 'video' && previewData?.dataUrl"
                :src="previewData.dataUrl"
                controls
                playsinline
                preload="metadata"
              ></video>

              <div v-else-if="mediaKind === 'audio' && previewData?.dataUrl" class="media-sound">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                  <path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" />
                </svg>
                <div>
                  <b>{{ previewData.name }}</b>
                  <audio :src="previewData.dataUrl" controls preload="metadata"></audio>
                </div>
              </div>
            </section>
          </div>

          <section v-else class="artifact-doc">
            <ArtifactDashboardPreview
              v-if="dashboardPreview"
              :key="`dashboard:${item.id}:${item.modifiedAt || ''}`"
              :read="dashboardData"
              :id="item.id"
              :name="item.name"
              @source="mode = 'source'"
            />
            <ArtifactHtmlPreview
              v-else-if="htmlPreview"
              :key="`preview:${item.id}:${previewData.text?.length || 0}`"
              :html="previewData.text || ''"
              :id="item.id"
              :name="item.name"
              @send="sendAnnotations"
              @escape="modal && emit('close')"
            />
            <MarkdownEditor
              v-else-if="canEditText && isMarkdown"
              :key="item.id"
              v-model="draftText"
              v-model:mode="mdMode"
              :bar="false"
              :rows="26"
              placeholder="Write Markdown…"
            />
            <CodeEditor
              v-else-if="canEditText"
              :key="item.id"
              v-model="draftText"
              :language="codeLanguage"
            />
            <template v-else-if="previewData?.kind === 'text'">
              <pre class="artifact-text">{{ previewData.text }}</pre>
              <p v-if="previewData.truncated" class="mnote">
                Preview is truncated. Download for the full file.
              </p>
            </template>
            <iframe
              v-else-if="previewData?.kind === 'pdf' && previewData?.dataUrl"
              class="artifact-pdf"
              :src="previewData.dataUrl"
              :title="previewData.name"
            ></iframe>
            <div v-else class="empty-note">
              <b>No inline preview for this file.</b>
              <span>Download it to open with the application this machine already uses.</span>
              <button class="btn btn-sm" type="button" @click="download">Download</button>
            </div>
          </section>
        </div>
      </div>
      <!-- Closed, the rail is not in the tab order: a 0 px drawer that still
           holds the focus is a keyboard trap with nothing on screen. -->
      <aside
        id="artifact-rail"
        class="tmeta"
        :data-open="railOpen ? '1' : '0'"
        :aria-hidden="railOpen ? 'false' : 'true'"
        :inert="railOpen ? undefined : true"
        aria-label="File details"
      >
        <div class="tmeta-inner">
          <header class="tmeta-head">
            <svg class="tmeta-head-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.6" />
              <path d="M9.8 3.2v9.6" />
            </svg>
            <h2>File</h2>
            <span class="tmeta-badge">{{ kindBadge }}</span>
            <button class="tmeta-x" type="button" aria-label="Close file details" title="Close (Esc)" @click="railOpen = false">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </header>
          <div class="tmeta-body">
            <section class="tmeta-group">
              <div class="tmeta-group-head"><h3>Reading</h3></div>
              <template v-if="previewData?.kind === 'text'">
                <div class="tmeta-row">
                  <div class="tmeta-row-main">
                    <span class="tmeta-ic">
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                        <path d="M3 4.2h10M3 8h10M3 11.8h6" />
                      </svg>
                    </span>
                    <span class="tmeta-t">
                      <b>Words</b>
                      <span class="tmeta-m">{{ wordCount }} {{ wordCount === 1 ? 'word' : 'words' }}</span>
                    </span>
                  </div>
                </div>
                <!-- Below forty words a reading time and a section count are
                     two numbers about nothing. -->
                <div v-if="wordCount >= 40" class="tmeta-row">
                  <div class="tmeta-row-main">
                    <span class="tmeta-ic">
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                        <circle cx="8" cy="8" r="5.6" />
                        <path d="M8 5v3.2l2.2 1.4" />
                      </svg>
                    </span>
                    <span class="tmeta-t">
                      <b>Read</b>
                      <span class="tmeta-m">{{ readMinutes }} min read · {{ sectionCount }} {{ sectionCount === 1 ? 'section' : 'sections' }}</span>
                    </span>
                  </div>
                </div>
              </template>
              <div v-else class="tmeta-row">
                <div class="tmeta-row-main">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <path d="M4 2.4h4.8L12 5.6v8H4z" />
                      <path d="M8.6 2.6v3.2h3.2" />
                    </svg>
                  </span>
                  <span class="tmeta-t">
                    <b>Kind</b>
                    <span class="tmeta-m">{{ item.kind || 'file' }}</span>
                  </span>
                </div>
              </div>
            </section>

            <section class="tmeta-group">
              <div class="tmeta-group-head"><h3>Shelf</h3></div>
              <div class="tmeta-row">
                <div class="tmeta-row-main">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <path d="M2 4.4h4.4l1.2 1.6h6.4v6H2z" />
                    </svg>
                  </span>
                  <span class="tmeta-t">
                    <b>Shelf</b>
                    <span class="tmeta-m">{{ shelfFact }}</span>
                  </span>
                </div>
              </div>
              <div class="tmeta-row">
                <div class="tmeta-row-main">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <circle cx="8" cy="5.8" r="2.4" />
                      <path d="M3.4 13.4a4.6 4.6 0 019.2 0" />
                    </svg>
                  </span>
                  <span class="tmeta-t">
                    <b>Owner</b>
                    <span class="tmeta-m">{{ ownerFact }}</span>
                  </span>
                </div>
              </div>
              <div class="tmeta-row">
                <div class="tmeta-row-main">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <rect x="2.2" y="3.4" width="11.6" height="9.2" rx="1.6" />
                      <path d="M2.2 9.6h11.6M5.6 11.8h1.6" />
                    </svg>
                  </span>
                  <span class="tmeta-t">
                    <b>Path</b>
                    <span class="tmeta-m">{{ pathFact }}</span>
                  </span>
                </div>
              </div>
              <!-- The bar gives up its date before it gives up a control, so
                   the rail — the page's own fact list — is where it stays. -->
              <div class="tmeta-row">
                <div class="tmeta-row-main">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <circle cx="8" cy="8" r="5.6" />
                      <path d="M8 5v3.2l2.2 1.4" />
                    </svg>
                  </span>
                  <span class="tmeta-t">
                    <b>Modified</b>
                    <span class="tmeta-m">{{ when(item.modifiedAt) }}</span>
                  </span>
                </div>
              </div>
            </section>

            <section class="tmeta-group">
              <div class="tmeta-group-head"><h3>Open with</h3></div>
              <div v-if="can('reveal')" class="tmeta-row">
                <button class="tmeta-row-main" type="button" :disabled="Boolean(busy)" @click="reveal">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <path d="M6.4 3.4H3.2v9.4h9.4V9.6" />
                      <path d="M9.4 3.4h3.2v3.2" />
                      <path d="M12.6 3.4L7.2 8.8" />
                    </svg>
                  </span>
                  <span class="tmeta-t"><b>{{ isMacPlatform ? 'Reveal in Finder' : 'Show in folder' }}</b></span>
                </button>
              </div>
              <div v-if="can('editor')" class="tmeta-row">
                <button class="tmeta-row-main" type="button" :disabled="Boolean(busy)" @click="openWith('editor')">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <path d="M5.6 4.4L2.6 8l3 3.6M10.4 4.4l3 3.6-3 3.6" />
                    </svg>
                  </span>
                  <span class="tmeta-t"><b>Open in VS Code</b></span>
                </button>
              </div>
              <div v-if="can('browser')" class="tmeta-row">
                <button class="tmeta-row-main" type="button" :disabled="Boolean(busy)" @click="openWith('browser')">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <circle cx="8" cy="8" r="5.6" />
                      <path d="M2.4 8h11.2M8 2.4c1.7 1.6 2.6 3.5 2.6 5.6S9.7 12.4 8 14c-1.7-1.6-2.6-3.5-2.6-5.6S6.3 4 8 2.4z" />
                    </svg>
                  </span>
                  <span class="tmeta-t"><b>Open in browser</b></span>
                </button>
              </div>
              <div class="tmeta-row">
                <button class="tmeta-row-main" type="button" @click="copyLink">
                  <span class="tmeta-ic">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                      <path d="M6.4 9.6l3.2-3.2M5.2 10.8l-1 .9a2.2 2.2 0 01-3.1-3.1l2-2a2.2 2.2 0 013.1 0" />
                      <path d="M10.8 5.2l1-.9a2.2 2.2 0 013.1 3.1l-2 2a2.2 2.2 0 01-3.1 0" />
                    </svg>
                  </span>
                  <span class="tmeta-t"><b>Copy link</b></span>
                </button>
              </div>
            </section>

            <p class="artifact-railnote">{{ escShortcut }} closes the rail</p>
          </div>
        </div>
      </aside>
    </template>
  </div>
</template>
