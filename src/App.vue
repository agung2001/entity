<script setup>
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { onRunEvent } from '@/composables/localBridge'
import { notify, onNotificationActivate, prepareNotifications } from '@/lib/notifications'
import { loadAutomations } from '@/stores/automations'
import { hub } from '@/stores/hub'

/**
 * Root component. It marks the platform on <body> so the rail can leave room for
 * the macOS traffic lights when the renderer runs inside Electron with
 * `titleBarStyle: hiddenInset`, primes the machine-wide harness list every
 * label and picker reads, and turns finished turns into notifications even
 * when the chat view is not the one currently mounted.
 */
const router = useRouter()
let offRun = null
let offNotice = null
let offAccount = null
let offDeepLink = null
let sweepTimer = 0

function syncViewState() {
  const route = router.currentRoute.value
  globalThis.desktop?.syncViewState?.({
    workspace: String(route.params.workspace || ''),
    thread: typeof route.query.thread === 'string' ? route.query.thread : '',
  })
}

watch(() => router.currentRoute.value.fullPath, syncViewState)

function notificationFor(event) {
  if (!event || event.kind !== 'chat.turn' || event.phase !== 'done') return
  const message = event.data?.message
  if (!message) return
  if (message.who === 'sys' && !message.error) return
  const entity = event.entity || 'Entity'
  const text = String(message.text || message.error || '').replace(/\s+/g, ' ').trim()
  const body = text.length > 160 ? `${text.slice(0, 159)}…` : text
  const route = `/${event.workspace}/chat?thread=${encodeURIComponent(event.threadId)}`
  const current = router.currentRoute.value
  const active =
    current.params.workspace === event.workspace && current.query.thread === event.threadId
  notify({
    title: message.error ? `${entity} needs attention` : `${entity} replied`,
    body: body || (message.error ? 'The turn failed.' : 'A new reply is ready.'),
    route,
    tag: `chat:${event.threadId}`,
    kind: message.error ? 'error' : 'reply',
    active,
  }).catch(() => {})
}

onMounted(async () => {
  document.body.classList.toggle('is-desktop', Boolean(globalThis.desktop?.isElectron))
  if (globalThis.desktop?.isElectron) {
    const info = await globalThis.desktop.getAppInfo()
    document.body.classList.toggle('is-mac', info.platform === 'darwin')
  }
  syncViewState()
  offRun = globalThis.desktop?.isElectron ? null : onRunEvent(notificationFor)
  offNotice = onNotificationActivate((route) => {
    if (route && router.currentRoute.value.fullPath !== route) router.push(route)
  })
  offAccount = globalThis.desktop?.onOpenAccount?.(() => {
    if (!router.currentRoute.value.path.startsWith('/account')) {
      router.push({ name: 'account' })
    }
  })
  offDeepLink = globalThis.desktop?.onDeepLink?.((payload) => {
    const route = String(payload?.route || '')
    if (route && route !== router.currentRoute.value.fullPath) router.push(route)
  })
  /* The only clock: a read every five minutes, which is also the catch-up sweep
     (`loadAutomations` fires it). The sweep runs while the app is open and
     nothing fires while it is closed — the honest limit, so the copy never
     promises 07:00 sharp. */
  sweepTimer = setInterval(() => {
    if (hub.workspace) loadAutomations(hub.workspace).catch(() => {})
  }, 300_000)
  prepareNotifications()
})

onBeforeUnmount(() => {
  clearInterval(sweepTimer)
  offRun?.()
  offNotice?.()
  offAccount?.()
  offDeepLink?.()
})
</script>

<template>
  <router-view />
</template>
