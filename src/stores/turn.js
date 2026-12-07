/**
 * How long a turn may run, and how long it may stay silent — the machine's clocks.
 *
 * The values live in `~/.entity/turn.json` and are read by the main process when a
 * turn starts, so they are not workspace settings and not per-thread ones: every
 * conversation on this machine shares them.
 *
 * There are three, and they answer three questions a person can tell apart:
 *
 *   - `turnTimeoutMs` — the deadline. Armed once at spawn, whatever the turn is
 *     doing.
 *   - `idle.idleTimeoutMs` — silence while the harness is thinking.
 *   - `toolIdle.toolIdleTimeoutMs` — silence while a tool call it started has not
 *     returned. A `npm test` or a build prints nothing at all while it runs, so
 *     this is the one clock that has to be longer than the first.
 *
 * `source` is the whole reason this store exists rather than three plain numbers:
 * `environment` means the app was started with that variable (the E2E suite does),
 * and then that one field is read-only instead of silently ignoring every edit.
 * It is per clock, not per page: pinning `ENTITY_TURN_TIMEOUT_MS` says nothing
 * about the silence budgets.
 */
import { reactive } from 'vue'
import { call } from '@/composables/localBridge'

export const turn = reactive({
  loading: false,
  loaded: false,
  saving: false,
  error: '',
  writeError: '',
  /* the deadline, flat: it is the row the page has always drawn */
  turnTimeoutMs: 0,
  defaultMs: 0,
  source: 'default',
  choices: [],
  range: { min: 10 * 60_000, max: 6 * 60 * 60_000 },
  editable: true,
  file: 'turn.json',
  /* the two silence budgets, each with its own provenance */
  idle: {
    ms: 0,
    defaultMs: 0,
    source: 'default',
    choices: [],
    range: { min: 5 * 60_000, max: 2 * 60 * 60_000 },
    editable: true,
  },
  toolIdle: {
    ms: 0,
    defaultMs: 0,
    source: 'default',
    choices: [],
    range: { min: 10 * 60_000, max: 3 * 60 * 60_000 },
    editable: true,
  },
  at: 0,
})

export const turnMinutes = () => Math.round((turn.turnTimeoutMs || 0) / 60_000)
export const defaultMinutes = () => Math.round((turn.defaultMs || 0) / 60_000)
export const minMinutes = () => Math.round((turn.range?.min || 0) / 60_000)
export const maxMinutes = () => Math.round((turn.range?.max || 0) / 60_000)

export const idleMinutes = () => Math.round((turn.idle?.ms || 0) / 60_000)
export const idleMinMinutes = () => Math.round((turn.idle?.range?.min || 0) / 60_000)
export const idleMaxMinutes = () => Math.round((turn.idle?.range?.max || 0) / 60_000)

export const toolIdleMinutes = () => Math.round((turn.toolIdle?.ms || 0) / 60_000)
export const toolIdleMinMinutes = () => Math.round((turn.toolIdle?.range?.min || 0) / 60_000)
export const toolIdleMaxMinutes = () => Math.round((turn.toolIdle?.range?.max || 0) / 60_000)

function adopt(data) {
  if (!data) return
  for (const key of [
    'turnTimeoutMs',
    'defaultMs',
    'source',
    'choices',
    'range',
    'editable',
    'file',
  ]) {
    if (data[key] !== undefined) turn[key] = data[key]
  }
  for (const key of ['idle', 'toolIdle']) {
    if (data[key]) turn[key] = { ...turn[key], ...data[key] }
  }
  turn.loaded = true
  turn.at = Date.now()
}

export async function loadTurn({ force = false } = {}) {
  if (!force && turn.loaded) return turn
  turn.loading = true
  turn.error = ''
  try {
    adopt(await call('turn.status'))
    return turn
  } catch (problem) {
    turn.error = problem?.message || 'Could not read the turn limit.'
    turn.loaded = false
    return turn
  } finally {
    turn.loading = false
  }
}

/** Minutes go on the wire and milliseconds on disk; the store owns the one
    conversion so the view never multiplies by 60_000. */
async function write(field, minutes, message) {
  turn.saving = true
  turn.writeError = ''
  try {
    adopt(await call('turn.set', { [field]: Math.round(Number(minutes) * 60_000) }))
    return turn
  } catch (problem) {
    turn.writeError = problem?.message || message
    throw problem
  } finally {
    turn.saving = false
  }
}

export async function setTurnMinutes(minutes) {
  return write('turnTimeoutMs', minutes, 'The turn limit could not be saved.')
}

export async function setIdleMinutes(minutes) {
  return write('idleTimeoutMs', minutes, 'The silence limit could not be saved.')
}

export async function setToolIdleMinutes(minutes) {
  return write('toolIdleTimeoutMs', minutes, 'The tool silence limit could not be saved.')
}

/** Back to whatever this build ships with — the one action that answers "I
    changed something and cannot remember the number it started at". */
export async function resetTurn() {
  return setTurnMinutes(defaultMinutes())
}

export async function resetIdle() {
  return setIdleMinutes(Math.round((turn.idle?.defaultMs || 0) / 60_000))
}

export async function resetToolIdle() {
  return setToolIdleMinutes(Math.round((turn.toolIdle?.defaultMs || 0) / 60_000))
}

/** The label the card prints: a clock, in the unit people think in. */
export function turnLabel(ms = turn.turnTimeoutMs) {
  const minutes = Math.round((Number(ms) || 0) / 60_000)
  if (minutes < 60) return `${minutes} min`
  const hours = minutes / 60
  if (Number.isInteger(hours)) return `${hours} h`
  return `${Math.floor(hours)} h ${minutes % 60} min`
}
