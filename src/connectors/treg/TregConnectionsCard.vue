<script setup>
/**
 * Treg's Connections page, on the Treg connector's own page.
 *
 * The read is `treg.connections` in the main process — the same provider directory
 * and connected accounts/keys https://treg.to/app#connections shows — and the
 * actions are Treg's own endpoints: paste a provider API key, start an OAuth
 * connection, check its status, disconnect. The Treg token and provider keys
 * never reach this component from the stored side; a provider key is typed once
 * and posted to Treg through the call table, never kept or echoed back.
 *
 * A provider/oAuth list is an inventory: searchable, bounded, a table with a
 * sticky head, and every row carries the provider's official Treg logo.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { call } from '@/composables/localBridge'
import { useDialogDismiss } from '@/composables/useDialog'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { hub } from '@/stores/hub'

const props = defineProps({
  /* Whether a Treg key is saved. The list comes from that team's token. */
  configured: { type: Boolean, default: false },
})

const searchKey = shortcutLabel('inventory-search')
const loading = ref(false)
const loaded = ref(false)
const error = ref('')
const notice = ref('')
const providers = ref([])
const connections = ref([])
const readAt = ref('')
const query = ref('')
const kind = ref('all')
const searchEl = ref(null)
const busy = ref('')
const pending = ref(null)
const pollCount = ref(0)
const confirmId = ref('')
const badLogos = reactive(new Set())
const keyDialog = ref(null)
const keyField = ref(null)
let pollTimer = null
let pollSeq = 0
let confirmTimer = null

const isPasted = (provider) =>
  provider?.auth_kind === 'key' || provider?.auth_kind === 'token'
const logoUrl = (service) => `https://treg.to/logos/${encodeURIComponent(String(service || ''))}.svg`
const initialOf = (provider) =>
  String(provider?.display_name || provider?.service || '?').trim().slice(0, 1).toUpperCase()
function markBad(service) {
  badLogos.add(service)
}
const providerMap = computed(() => {
  const map = new Map()
  for (const provider of providers.value) map.set(provider.service, provider)
  return map
})
const sortedProviders = computed(() =>
  [...providers.value].sort((a, b) => {
    const category = String(a.category || '').localeCompare(String(b.category || ''))
    if (category) return category
    return String(a.display_name || a.service).localeCompare(String(b.display_name || b.service))
  }),
)
const counts = computed(() => {
  const key = providers.value.filter(isPasted).length
  return { all: providers.value.length, key, account: providers.value.length - key }
})
const filteredProviders = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return sortedProviders.value.filter((provider) => {
    const pasted = isPasted(provider)
    if (kind.value === 'key' && !pasted) return false
    if (kind.value === 'account' && pasted) return false
    if (!needle) return true
    return [provider.display_name, provider.service, provider.summary, provider.category]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(needle)
  })
})
const connectedCounts = computed(() => {
  const map = new Map()
  for (const entry of connections.value) {
    map.set(entry.provider, (map.get(entry.provider) || 0) + 1)
  }
  return map
})
const actionLabel = (provider) => {
  const count = connectedCounts.value.get(provider.service) || 0
  if (isPasted(provider)) return count ? 'Replace key' : 'Add key'
  return count ? 'Add account' : 'Connect account'
}

function connectionStatus(entry) {
  if (entry.paused) {
    return { word: 'paused', detail: entry.paused_message || 'Paused in Treg' }
  }
  if (entry.expiry_state === 'expired') {
    return { word: 'expired', detail: 'Reconnect in Treg to refresh this credential' }
  }
  if (entry.health === 'ok') {
    return { word: 'working', detail: 'A real call with this credential succeeded' }
  }
  if (entry.needs_extra_credential) {
    return {
      word: 'needs credential',
      detail: entry.extra_credential_note || 'Open Treg to add the second credential',
    }
  }
  if (entry.missing_capabilities?.length) {
    return {
      word: 'needs permission',
      detail: `Missing ${entry.missing_capabilities.join(', ')} — reconnect in Treg`,
    }
  }
  if (entry.supports_discovery && !entry.resource_ref) {
    return {
      word: 'choose account',
      detail: `Nothing to call yet — choose which ${entry.resource_label || 'account'} it uses in Treg`,
    }
  }
  return { word: 'connected', detail: 'Saved. It is checked on its first call.' }
}

const connectionRows = computed(() =>
  connections.value.map((entry) => {
    const provider = providerMap.value.get(entry.provider) || null
    return {
      ...entry,
      providerName:
        provider?.display_name || entry.provider || 'Treg provider',
      status: connectionStatus(entry),
      logo: provider?.service || entry.provider,
    }
  }),
)

function stopConfirm() {
  if (confirmTimer) clearTimeout(confirmTimer)
  confirmTimer = null
  confirmId.value = ''
}

function stopPolling() {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
  pollSeq++
}

function clearPending() {
  stopPolling()
  pending.value = null
  pollCount.value = 0
}

async function load() {
  if (!props.configured) {
    providers.value = []
    connections.value = []
    readAt.value = ''
    loaded.value = true
    return
  }
  loading.value = true
  error.value = ''
  try {
    const answer = await call('treg.connections', { workspace: hub.workspace })
    providers.value = Array.isArray(answer?.providers) ? answer.providers : []
    connections.value = Array.isArray(answer?.connections) ? answer.connections : []
    readAt.value = String(answer?.readAt || '')
    loaded.value = true
  } catch (problem) {
    error.value = String(problem?.message || problem)
    loaded.value = true
  } finally {
    loading.value = false
  }
}

function closeKeyDialog() {
  if (keyDialog.value?.busy) return
  keyDialog.value = null
}

useDialogDismiss({
  active: () => Boolean(keyDialog.value),
  close: closeKeyDialog,
  guard: () => Boolean(keyDialog.value?.busy),
})

function openKeyDialog(provider) {
  stopConfirm()
  notice.value = ''
  error.value = ''
  keyDialog.value = { provider, value: '', error: '', busy: false }
  nextTick(() => keyField.value?.focus())
}

async function submitKey() {
  const dialog = keyDialog.value
  if (!dialog || dialog.busy) return
  const value = String(dialog.value || '').trim()
  if (!value) {
    dialog.error = `Paste the ${dialog.provider.token_label || 'API key'} first.`
    return
  }
  dialog.busy = true
  dialog.error = ''
  try {
    await call('treg.connectToken', {
      workspace: hub.workspace,
      provider: dialog.provider.service,
      token: value,
    })
    const label = dialog.provider.display_name || dialog.provider.service
    keyDialog.value = null
    notice.value = `${label} key saved in Treg.`
    await load()
  } catch (problem) {
    dialog.error = String(problem?.message || problem)
  } finally {
    dialog.busy = false
  }
}

async function startPoll(seq) {
  if (seq !== pollSeq || !pending.value) return
  try {
    const answer = await call('treg.connectStatus', {
      workspace: hub.workspace,
      state: pending.value.state,
    })
    if (seq !== pollSeq || !pending.value) return
    if (answer?.status === 'done') {
      const label = pending.value.label
      clearPending()
      notice.value = `${label} connected in Treg.`
      await load()
      return
    }
    if (answer?.status === 'error') {
      const detail = answer?.detail ? `: ${answer.detail}` : ''
      clearPending()
      error.value = `Connect failed${detail}`
      return
    }
  } catch {
    /* keep waiting: the browser may still be on the consent page */
  }
  if (seq !== pollSeq || !pending.value) return
  pollCount.value += 1
  if (pollCount.value >= 150) {
    clearPending()
    error.value = 'Timed out waiting for authorization. Finish in Treg, then Refresh.'
    return
  }
  pollTimer = setTimeout(() => startPoll(seq), 2000)
}

async function connectAccount(provider) {
  if (busy.value || pending.value) return
  stopConfirm()
  notice.value = ''
  error.value = ''
  busy.value = `connect:${provider.service}`
  try {
    const started = await call('treg.connectStart', {
      workspace: hub.workspace,
      provider: provider.service,
    })
    await call('link.open', { url: started.consent_url })
    pollSeq += 1
    const seq = pollSeq
    pending.value = {
      service: provider.service,
      label: provider.display_name || provider.service,
      state: started.state,
    }
    pollCount.value = 0
    pollTimer = setTimeout(() => startPoll(seq), 2000)
  } catch (problem) {
    error.value = String(problem?.message || problem)
  } finally {
    busy.value = ''
  }
}

async function removeConnection(entry) {
  if (busy.value) return
  if (confirmId.value !== entry.id) {
    stopConfirm()
    confirmId.value = entry.id
    confirmTimer = setTimeout(() => {
      if (confirmId.value === entry.id) confirmId.value = ''
    }, 4000)
    return
  }
  stopConfirm()
  busy.value = `remove:${entry.id}`
  notice.value = ''
  error.value = ''
  try {
    await call('treg.disconnect', { workspace: hub.workspace, id: entry.id })
    notice.value = `${entry.name || entry.providerName} removed from Treg.`
    await load()
  } catch (problem) {
    error.value = String(problem?.message || problem)
  } finally {
    busy.value = ''
  }
}

function focusSearch() {
  searchEl.value?.focus()
  searchEl.value?.select?.()
}

function onKey(event) {
  if (!matchesShortcut('inventory-search', event)) return
  if (!props.configured) return
  event.preventDefault()
  focusSearch()
}

watch(
  () => [props.configured, hub.workspace],
  () => {
    clearPending()
    stopConfirm()
    if (!props.configured) clearKeyDialog()
    load()
  },
  { immediate: true },
)

function clearKeyDialog() {
  if (!keyDialog.value?.busy) keyDialog.value = null
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopPolling()
  if (confirmTimer) clearTimeout(confirmTimer)
})

const updatedText = computed(() => {
  if (!readAt.value) return ''
  const date = new Date(readAt.value)
  return Number.isFinite(date.getTime()) ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
})
</script>

<template>
  <section class="cxn-card treg-conn">
    <div class="cxn-card-head">
      <h2>Treg connections</h2>
      <span class="spacer"></span>
      <span class="n">{{ connections.length ? `${connections.length} connected` : 'none connected' }}</span>
    </div>
    <p class="cxn-note treg-lead">
      Your own accounts and provider keys in Treg — calls with them are never metered.
      Connect one here and Entity can call its tools immediately.
    </p>

    <div v-if="!configured" class="cxn-note">
      Paste and save a Treg key above first — this list comes from that team’s token.
    </div>

    <template v-else>
      <div v-if="error" class="cxn-error treg-alert" role="alert">
        <span>{{ error }}</span>
        <button class="btn btn-sm" type="button" :disabled="loading" @click="load">Retry</button>
      </div>
      <div v-if="notice" class="cxn-ok treg-alert" role="status">{{ notice }}</div>

      <div v-if="pending" class="cxn-ok treg-pending" role="status">
        <span>Waiting for {{ pending.label }} authorization in your browser…</span>
        <button class="btn btn-sm" type="button" @click="clearPending">Stop waiting</button>
      </div>

      <div v-if="loading && !loaded" class="treg-loading">Reading connections from Treg…</div>

      <template v-else>
        <div v-if="connectionRows.length" class="treg-block">
          <div class="treg-subhead">
            <span>Connected</span>
            <em>{{ connectionRows.length }}</em>
          </div>
          <div class="treg-box">
            <div class="treg-table treg-ctable" role="table" aria-label="Connected Treg accounts and keys">
              <div class="treg-head" role="row">
                <span role="columnheader">Connection</span>
                <span role="columnheader">Status</span>
                <span role="columnheader">Action</span>
              </div>
              <div
                v-for="entry in connectionRows"
                :key="entry.id"
                class="treg-row"
                role="row"
              >
                <span class="treg-who" role="cell">
                  <span class="treg-logo" aria-hidden="true">
                    <img
                      v-if="!badLogos.has(entry.logo)"
                      :src="logoUrl(entry.logo)"
                      alt=""
                      @error="markBad(entry.logo)"
                    />
                    <span v-else>{{ String(entry.providerName).slice(0, 1).toUpperCase() }}</span>
                  </span>
                  <span class="treg-copy">
                    <b :title="entry.name || entry.providerName">{{ entry.name || entry.providerName }}</b>
                    <small :title="entry.status.detail">
                      {{ entry.providerName }} · {{ entry.status.detail }}
                    </small>
                  </span>
                </span>
                <span class="treg-state" role="cell">
                  <span class="tag" :data-tone="entry.status.word === 'working' || entry.status.word === 'connected' ? 'ok' : ''">
                    {{ entry.status.word }}
                  </span>
                </span>
                <span class="treg-act" role="cell">
                  <a
                    v-if="entry.status.word === 'choose account' || entry.status.word === 'expired' || entry.status.word === 'needs credential' || entry.status.word === 'paused'"
                    class="treg-link"
                    :href="`https://treg.to/app/marketplace/${encodeURIComponent(entry.provider)}`"
                    target="_blank"
                    rel="noopener"
                  >
                    Manage ↗
                  </a>
                  <button
                    class="btn btn-sm btn-ghost"
                    type="button"
                    :disabled="Boolean(busy) || Boolean(pending)"
                    @click="removeConnection(entry)"
                  >
                    {{ confirmId === entry.id ? 'Click again' : 'Remove' }}
                  </button>
                </span>
              </div>
            </div>
          </div>
        </div>
        <p v-else-if="loaded" class="cxn-note treg-empty">
          No Treg connections yet. Add a provider key or connect an account below.
        </p>

        <div class="conn-bar treg-bar">
          <label class="cxn-search">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.4 10.4L14 14" />
            </svg>
            <input
              ref="searchEl"
              v-model="query"
              type="search"
              placeholder="Filter providers, e.g. Serper, Google Ads, video"
              aria-label="Filter Treg providers"
              autocomplete="off"
            />
            <kbd v-if="!query" class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
          </label>
          <div class="seg" role="radiogroup" aria-label="How you connect">
            <button type="button" role="radio" :aria-checked="kind === 'all' ? 'true' : 'false'" @click="kind = 'all'">
              All <span class="n">{{ counts.all }}</span>
            </button>
            <button type="button" role="radio" :aria-checked="kind === 'account' ? 'true' : 'false'" @click="kind = 'account'">
              Your account <span class="n">{{ counts.account }}</span>
            </button>
            <button type="button" role="radio" :aria-checked="kind === 'key' ? 'true' : 'false'" @click="kind = 'key'">
              API key <span class="n">{{ counts.key }}</span>
            </button>
          </div>
          <button class="btn btn-sm" type="button" :disabled="loading" @click="load">
            {{ loading ? 'Refreshing…' : 'Refresh' }}
          </button>
          <a
            class="btn btn-sm btn-ghost"
            href="https://treg.to/app#connections"
            target="_blank"
            rel="noopener"
          >
            Open in Treg ↗
          </a>
        </div>

        <div class="treg-subhead treg-subhead-list">
          <span>Add a connection</span>
          <em>{{ filteredProviders.length }} of {{ sortedProviders.length }}</em>
          <small v-if="updatedText">read {{ updatedText }}</small>
        </div>

        <div v-if="loading && !loaded" class="treg-loading">Reading providers from Treg…</div>
        <div v-else-if="loaded && !providers.length && !loading" class="treg-loading">
          Treg returned no connectable providers.
        </div>
        <div v-else-if="loaded && !filteredProviders.length" class="treg-loading">
          No provider matches “{{ query.trim() }}”.
          <button class="treg-clear" type="button" @click="query = ''; kind = 'all'">Clear filter</button>
        </div>
        <div v-else class="treg-box treg-pbox">
          <div class="treg-table" role="table" aria-label="Treg providers">
            <div class="treg-head treg-phead" role="row">
              <span role="columnheader">Provider</span>
              <span role="columnheader">Type</span>
              <span role="columnheader">Connected</span>
              <span role="columnheader">Action</span>
            </div>
            <div
              v-for="provider in filteredProviders"
              :key="provider.service"
              class="treg-row treg-prow"
              role="row"
            >
              <span class="treg-who" role="cell">
                <span class="treg-logo" aria-hidden="true">
                  <img
                    v-if="!badLogos.has(provider.service)"
                    :src="logoUrl(provider.service)"
                    alt=""
                    @error="markBad(provider.service)"
                  />
                  <span v-else>{{ initialOf(provider) }}</span>
                </span>
                <span class="treg-copy">
                  <b :title="provider.display_name">{{ provider.display_name }}</b>
                  <small :title="`${provider.category} · ${provider.summary}`">
                    {{ provider.category }}<template v-if="provider.summary"> · {{ provider.summary }}</template>
                  </small>
                </span>
              </span>
              <span class="treg-kind" role="cell">
                <span class="tag">{{ isPasted(provider) ? (provider.token_label || 'API key') : 'Account' }}</span>
              </span>
              <span class="treg-state" role="cell">
                {{ connectedCounts.get(provider.service) ? `${connectedCounts.get(provider.service)} connected` : '—' }}
              </span>
              <span class="treg-act" role="cell">
                <button
                  class="btn btn-sm"
                  type="button"
                  :disabled="Boolean(busy) || Boolean(pending) || loading"
                  :title="
                    isPasted(provider)
                      ? `Paste your own ${provider.display_name} key; treg keeps it server-side`
                      : `Log in to ${provider.display_name} and approve access`
                  "
                  @click="isPasted(provider) ? openKeyDialog(provider) : connectAccount(provider)"
                >
                  {{ busy === `connect:${provider.service}` ? 'Opening…' : actionLabel(provider) }}
                </button>
              </span>
            </div>
          </div>
        </div>
      </template>
    </template>

    <Teleport to="body">
      <template v-if="keyDialog">
        <div
          class="scrim scrim-dialog"
          data-open="1"
          @click="closeKeyDialog"
        />
        <div
          class="modal modal-narrow treg-key-modal"
          data-open="1"
          role="dialog"
          aria-modal="true"
          aria-labelledby="treg-key-title"
        >
          <header class="mo-head">
            <h2 id="treg-key-title">
              {{ actionLabel(keyDialog.provider) }} · {{ keyDialog.provider.display_name }}
            </h2>
            <p>
              {{ keyDialog.provider.summary || 'Treg stores this key server-side and uses it for your team’s calls.' }}
            </p>
            <button
              class="x mo-x"
              type="button"
              aria-label="Close"
              :disabled="keyDialog.busy"
              @click="closeKeyDialog"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M2 2l8 8M10 2l-8 8" />
              </svg>
            </button>
          </header>
          <div class="mo-body">
            <div class="fld">
              <label class="lbl" for="treg-provider-key">
                {{ keyDialog.provider.token_label || 'Provider API key' }}
              </label>
              <input
                id="treg-provider-key"
                ref="keyField"
                v-model="keyDialog.value"
                class="acct-input"
                type="password"
                autocomplete="off"
                spellcheck="false"
                :placeholder="`Paste your ${keyDialog.provider.display_name} key`"
                :disabled="keyDialog.busy"
                @keyup.enter="submitKey"
              />
            </div>
            <ol v-if="keyDialog.provider.setup_steps?.length" class="treg-steps">
              <li v-for="step in keyDialog.provider.setup_steps" :key="step">{{ step }}</li>
            </ol>
            <p v-if="keyDialog.provider.setup_url" class="cxn-note">
              <a :href="keyDialog.provider.setup_url" target="_blank" rel="noopener">
                {{ keyDialog.provider.setup_action_label || 'Open provider setup' }} ↗
              </a>
            </p>
            <p v-if="keyDialog.provider.setup_note" class="cxn-note">{{ keyDialog.provider.setup_note }}</p>
            <p class="cxn-note">
              The key goes straight to Treg and is kept server-side — Entity does not store it.
            </p>
            <div v-if="keyDialog.error" class="cxn-error" role="alert">{{ keyDialog.error }}</div>
          </div>
          <footer class="mo-foot">
            <button class="btn" type="button" :disabled="keyDialog.busy" @click="closeKeyDialog">Cancel</button>
            <button
              class="btn btn-primary"
              type="button"
              :disabled="keyDialog.busy || !String(keyDialog.value || '').trim()"
              @click="submitKey"
            >
              {{ keyDialog.busy ? 'Saving…' : actionLabel(keyDialog.provider) }}
            </button>
          </footer>
        </div>
      </template>
    </Teleport>
  </section>
</template>

<style scoped>
.treg-conn {
  container: tregconn / inline-size;
}
.treg-lead {
  margin-top: 0;
}
.treg-alert,
.treg-pending {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
}
.treg-alert .btn,
.treg-pending .btn {
  flex: none;
}
.treg-loading {
  padding: 16px 4px;
  font-size: var(--fs-secondary);
  color: var(--muted);
}
.treg-block {
  margin-top: 14px;
}
.treg-subhead {
  display: flex;
  align-items: baseline;
  gap: 7px;
  margin: 14px 0 6px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}
.treg-subhead em {
  font-style: normal;
  color: var(--ink-2);
}
.treg-subhead small {
  margin-left: auto;
  font-family: var(--font-body);
  font-size: var(--fs-meta);
  letter-spacing: 0;
  text-transform: none;
}
.treg-subhead-list {
  margin-top: 16px;
}
.treg-bar {
  margin-top: 12px;
  padding-bottom: 10px;
  flex-wrap: wrap;
}
.treg-box {
  max-height: min(42vh, 410px);
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--r);
  background: var(--bg);
}
.treg-table {
  min-width: 0;
}
.treg-head,
.treg-row {
  display: grid;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
}
.treg-head {
  position: sticky;
  top: 0;
  z-index: 2;
  min-height: 30px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--muted);
}
.treg-row {
  min-height: 58px;
  padding-top: 7px;
  padding-bottom: 7px;
  border-top: 1px solid var(--border);
}
.treg-row:first-of-type {
  border-top: 0;
}
.treg-ctable .treg-head,
.treg-ctable .treg-row {
  grid-template-columns: minmax(0, 1fr) 124px 128px;
}
.treg-pbox .treg-head,
.treg-pbox .treg-row {
  grid-template-columns: minmax(0, 1fr) 78px 82px 112px;
}
.treg-who {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.treg-logo {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--surface-2);
  color: var(--ink-2);
  font-family: var(--mono);
  font-size: var(--fs-label);
}
.treg-logo img {
  width: 24px;
  height: 24px;
  object-fit: contain;
}
.treg-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.treg-copy b,
.treg-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.treg-copy b {
  font-size: var(--fs-small);
  font-weight: 500;
  color: var(--ink);
}
.treg-copy small {
  margin-top: 2px;
  font-size: var(--fs-meta);
  color: var(--muted);
}
.treg-kind,
.treg-state {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-meta);
  color: var(--ink-2);
}
.treg-act {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
}
.treg-link {
  font-size: var(--fs-meta);
  color: var(--muted);
  text-decoration-color: var(--border);
  text-underline-offset: 3px;
  white-space: nowrap;
}
.treg-link:hover {
  color: var(--ink);
}
.treg-empty {
  margin-top: 10px;
}
.treg-clear {
  margin-left: 4px;
  border: 0;
  background: none;
  padding: 0;
  color: var(--ink-2);
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
.treg-steps {
  margin: 0 0 10px;
  padding-left: 18px;
  font-size: var(--fs-secondary);
  line-height: 1.5;
  color: var(--ink-2);
}
.treg-key-modal .cxn-note {
  margin-top: 8px;
}
.treg-key-modal .cxn-error {
  margin-top: 10px;
}

@container tregconn (max-width: 560px) {
  .treg-pbox .treg-head,
  .treg-pbox .treg-row {
    grid-template-columns: minmax(0, 1fr) 64px 108px;
  }
  .treg-pbox .treg-head > :nth-child(3),
  .treg-pbox .treg-row > :nth-child(3) {
    display: none;
  }
  .treg-ctable .treg-head,
  .treg-ctable .treg-row {
    grid-template-columns: minmax(0, 1fr) 104px 108px;
  }
  .treg-bar .cxn-search {
    flex-basis: 100%;
  }
}
</style>
