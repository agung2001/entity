/**
 * Installed harnesses and the models each CLI can report.
 *
 * This store is the renderer's only harness list: ids, labels, install state and
 * models all come from `harness.list` / `harness.models` (electron/harness-store.cjs),
 * so adding a CLI never needs a second edit here. Paths are machine-wide, so they
 * live outside the active workspace.
 */
import { computed, reactive } from 'vue'
import { call } from '@/composables/localBridge'

export const harnesses = reactive({
  loading: false,
  loaded: false,
  error: '',
  items: [],
  models: {},
})

export async function loadHarnesses(force = false) {
  if (harnesses.loading) return harnesses.items
  if (harnesses.loaded && !force) return harnesses.items
  harnesses.loading = true
  harnesses.error = ''
  try {
    harnesses.items = await call('harness.list')
    harnesses.loaded = true
    return harnesses.items
  } catch (error) {
    harnesses.error = error?.message || 'Could not inspect the installed harnesses.'
    harnesses.items = []
    harnesses.loaded = false
    return []
  } finally {
    harnesses.loading = false
  }
}

export async function loadModels(id, force = false) {
  const key = String(id || '')
  if (!key) return null
  const existing = harnesses.models[key]
  if (!force && existing?.loaded) return existing
  if (existing?.loading) return existing
  harnesses.models[key] = {
    ...(existing || {}),
    loading: true,
    loaded: false,
    error: '',
    models: existing?.models || [],
    default: existing?.default || '',
    source: existing?.source || '',
    context: existing?.context || {},
  }
  try {
    const data = await call('harness.models', { id: key })
    harnesses.models[key] = {
      loading: false,
      loaded: true,
      error: '',
      models: data?.models || [],
      default: data?.default || '',
      source: data?.source || '',
      context: data?.context || {},
      detected: Boolean(data?.detected),
    }
    return harnesses.models[key]
  } catch (error) {
    harnesses.models[key] = {
      loading: false,
      loaded: false,
      error: error?.message || `Could not detect ${key} models.`,
      models: existing?.models || [],
      default: existing?.default || '',
      source: existing?.source || '',
      context: existing?.context || {},
      detected: false,
    }
    return harnesses.models[key]
  }
}

/**
 * The context window each model holds, formatted for a picker hint.
 *
 * A name is a choice, and this is the number that decides whether a long turn
 * fits: 128K is where a design turn compacted thirteen times in one session,
 * 1M is the same work with no summary at all. Only what the main process could
 * name appears — a blank hint is "not known", never "small".
 */
export function modelHints(id) {
  const context = harnesses.models[String(id || '')]?.context || {}
  const hints = {}
  for (const [name, tokens] of Object.entries(context)) {
    hints[name] = windowLabel(tokens)
  }
  return hints
}

/**
 * `128000` → `128K`, `1048576` → `1M`: the unit the model card prints, which is
 * also the unit `pi --list-models` prints. Decimal on purpose — a 128K window
 * that renders as `125K` beside a card saying `128K` reads like two models.
 */
export function windowLabel(tokens) {
  const value = Number(tokens) || 0
  if (!value) return ''
  if (value >= 1_000_000) {
    const millions = value / 1_000_000
    return `${millions >= 10 ? Math.round(millions) : Number(millions.toFixed(1))}M`
  }
  return `${Math.round(value / 1000)}K`
}

/** Every picker offers only what this machine has turned on. Off is not
    uninstalled: the row and its path stay, the choice does not. */
export const pickableHarnesses = computed(() => harnesses.items.filter((row) => row.enabled))

export async function setHarnessEnabled(id, enabled) {
  const item = await call('harness.setEnabled', { id, enabled })
  await loadHarnesses(true)
  return item
}

export async function setHarnessPath(id, path) {
  const item = await call('harness.setPath', { id, path })
  await loadHarnesses(true)
  delete harnesses.models[id]
  return item
}

/**
 * pi resolves a name across the providers it has authenticated, so a bare
 * `provider/model` can be ambiguous. Ask the main process before saving.
 */
export async function resolvePiModel(model) {
  return call('harness.resolvePiModel', { model: String(model || '') })
}
