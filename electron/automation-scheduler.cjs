/**
 * The clock that makes a schedule fire (ENTITY-93).
 *
 * One owner of firing, in the process that owns the runner: every ~30 s (and once
 * right after start) it reads every workspace's `automations.json` and starts a
 * run for each **active schedule** whose occurrence is due — through the same
 * `runner.start` the `Run now` button reaches over `run.start`, with the same
 * note (`noteFor`, the artifact rule for `output: 'artifact'`). The renderer
 * fires nothing on its own; it only draws what this wrote.
 *
 * What "due" means is `owedFiring` in `automation-firing.mjs`, the function the
 * page reads too, so a chip that says `missed · too old` and a scheduler that
 * declines to run the same firing are one decision, not two:
 *
 * - **on time** (inside `ON_TIME_MS` of the occurrence) runs, whatever the
 *   catch-up setting says;
 * - **missed** (the app was shut, the machine slept) runs **once**, and only when
 *   the record catches up and the occurrence is inside its window. Three days shut
 *   is one run, never three;
 * - **already answered** — the last run, or the last occurrence this clock acted
 *   on (`lastFiring.occurrence`), is at or after it — runs nothing. That is what
 *   makes a restart, a second tick or a second process harmless.
 *
 * Two refusals are written down rather than retried:
 *
 * - **the previous run of this automation is still going** — the occurrence is
 *   recorded `skipped · running` and not run later; two turns writing one
 *   artifact is the bug, and an hourly job that outlives its hour must not queue;
 * - **the runner refused the start** (a missing entity, a disabled harness) —
 *   recorded `failed` with the runner's own words, so the page can say why.
 *
 * Two waits are not refusals: an entity busy with another turn, and a bound
 * machine that does not answer its probe. Both leave the occurrence owed, so the
 * next tick inside the window runs it — "caught up once when the machine is free",
 * which is what the page already promised.
 *
 * Every timer is `unref()`'d, and `start` replaces any scheduler this process
 * already runs (a dev-server reload re-requires this file), so there is one clock
 * per process.
 */
const workspaces = require('./workspace-store.cjs')
const automations = require('./automations-store.cjs')
const localData = require('./local-data.cjs')
const { MACHINE_NAME } = require('./frontmatter.cjs')

const hostKey = (value) => String(value || '').trim().toLowerCase().replace(/\.local$/i, '')

const INTERVAL_MS = 30_000
/* the immediate check: soon after the call table exists, not inside its constructor */
const BOOT_MS = 1_500
/* one clock per process, across module reloads */
const SLOT = Symbol.for('entity.automations.scheduler')

/* `automation-firing.mjs` is shared with the renderer, so it is ESM; a dynamic
   import is the door every supported Node and Electron keeps open. */
let firingLib = null
const loadFiring = () => (firingLib ||= import('./automation-firing.mjs'))

const disabledByEnv = () => /^(0|off|false|no)$/i.test(String(process.env.ENTITY_SCHEDULER || '').trim())

function createScheduler({
  runner,
  emit = () => {},
  log = () => {},
  now = () => new Date(),
  probe = localData.probeSshHost,
  intervalMs = INTERVAL_MS,
  /* True only in the shared server process (`server/index.cjs` builds the call
     table with `host: true`). A shared record fires here and nowhere else. */
  /* One more thing per workspace per pass: whatever else has a clock that is not
     the record's own. Dispatch uses it to answer a `/tmp` permission on the
     server's agents, which would otherwise hold a cluster until someone looked. */
  onWorkspace = () => {},
  host = false,
  /* Does this workspace have a shared server to fire its shared records? In the
     shared server's own process `host` answers it; on a laptop the call table
     checks whether the workspace has a connected remote server. Without one, a
     shared record fires only on the machine its owner named (`runnerMachine`). */
  hasServer = () => false,
  localMachine = () => MACHINE_NAME,
} = {}) {
  let timer = null
  let bootTimer = null
  let ticking = null
  const state = { running: false, startedAt: '', lastTickAt: '', lastError: '', fired: 0 }
  /** runId → the start stamp, until the run's own exit settles it */
  const pending = new Map()

  const changed = (workspace, data) => {
    try {
      emit({ kind: 'automations-changed', workspace, at: new Date().toISOString(), data })
    } catch {
      /* a window that is gone reads the file on its next load */
    }
  }

  /** One occurrence of one record: start it, skip it, or leave it for the next tick. */
  async function fire(lib, workspace, record, owed, at) {
    const occurrence = owed.at.toISOString()
    const base = { id: record.id, name: record.name, occurrence, late: owed.late }

    const live = runner.activeFor({ workspace, automation: record.id })
    if (live) {
      automations.fired({
        workspace,
        id: record.id,
        firing: { occurrence, at: at.toISOString(), outcome: 'skipped', reason: 'running', runId: live },
      })
      log(`automation ${workspace}/${record.id}: ${occurrence} skipped — the previous run is still going`)
      changed(workspace, { ...base, outcome: 'skipped', reason: 'running' })
      return 'skipped'
    }
    /* another turn holds this entity: not a refusal, a wait — the runner allows
       one run per entity, and the next tick inside the window gets its turn */
    if (runner.activeFor({ workspace, entity: record.entity })) return 'waiting'

    let answer
    try {
      answer = await runner.start({
        workspace,
        name: record.entity,
        prompt: record.prompt,
        model: record.model || '',
        note: lib.noteFor(record),
        automation: record.id,
      })
    } catch (error) {
      const reason = String(error?.message || error).slice(0, 300)
      /* lost a race for the entity's lock with a turn that started meanwhile */
      if (/is already running/i.test(reason)) return 'waiting'
      automations.fired({
        workspace,
        id: record.id,
        firing: { occurrence, at: at.toISOString(), outcome: 'failed', reason },
      })
      log(`automation ${workspace}/${record.id}: ${occurrence} could not start — ${reason}`)
      changed(workspace, { ...base, outcome: 'failed', reason })
      return 'failed'
    }

    const startedAt = new Date().toISOString()
    const caughtUpFrom = owed.late ? occurrence : ''
    pending.set(answer.runId, { workspace, id: record.id, at: startedAt, caughtUpFrom })
    automations.fired({
      workspace,
      id: record.id,
      firing: { occurrence, at: startedAt, outcome: 'started', runId: answer.runId },
      /* the same start stamp `Run now` writes, settled by the run's exit below */
      lastRun: { runId: answer.runId, at: startedAt, ok: true, ms: 0, caughtUpFrom },
      where: host ? 'server' : 'member',
    })
    state.fired += 1
    log(`automation ${workspace}/${record.id}: ${occurrence} started ${answer.runId}${owed.late ? ' (caught up)' : ''}`)
    changed(workspace, { ...base, outcome: 'started', runId: answer.runId })
    return 'started'
  }

  /** One pass over every workspace. Never two at once: a slow start is not doubled. */
  function tick() {
    if (ticking) return ticking
    ticking = (async () => {
      const at = now()
      const results = []
      try {
        const lib = await loadFiring()
        for (const item of workspaces.list()) {
          try {
            await onWorkspace(item.id)
          } catch (error) {
            /* a hook that fails is not the clock's failure */
            log(`scheduler hook ${item.id}: ${error?.message || error}`)
          }
          let records
          try {
            records = automations.read({ workspace: item.id }).automations
          } catch {
            /* an unreadable file is the page's to report; the clock skips it */
            continue
          }
          const probes = new Map()
          for (const record of records) {
            /* One runner for a shared record (ENTITY-108): the shared server
               when the workspace has one. A member's laptop reads the same synced
               record and never fires it then — five members must not be five
               runs. When there is no shared server, only the one machine the
               owner named (`runnerMachine`) fires it, never every member's
               laptop; with no machine named it does not fire at all. */
            if (record.scope === 'shared') {
              const serverRuns = host || Boolean(hasServer(item.id))
              if (serverRuns) {
                if (!host) continue
              } else {
                const named = hostKey(record.runnerMachine)
                if (!named || named !== hostKey(localMachine())) continue
              }
            }
            /* `blocked` is the renderer's derivation from its probes; here the
               probe is asked directly, and only for a record that is due */
            const owed = lib.owedFiring({ ...record, blocked: false }, at)
            if (!owed || owed.cause) continue
            if (record.machine) {
              if (!probes.has(record.machine)) {
                probes.set(record.machine, Promise.resolve(probe(record.machine)).catch(() => ({ ok: false })))
              }
              if (!(await probes.get(record.machine))?.ok) continue
            }
            try {
              results.push({ workspace: item.id, id: record.id, outcome: await fire(lib, item.id, record, owed, at) })
            } catch (error) {
              /* the record was deleted between the read and the write */
              log(`automation ${item.id}/${record.id}: ${error?.message || error}`)
            }
          }
        }
        state.lastError = ''
      } catch (error) {
        state.lastError = String(error?.message || error)
        log(`automation scheduler pass failed: ${state.lastError}`)
      } finally {
        state.lastTickAt = at.toISOString()
        ticking = null
      }
      return results
    })()
    return ticking
  }

  /**
   * The run's own `exit` line is the real receipt: write it over the start stamp,
   * the same second write `Run now` gets from the window. Fed every runner event
   * by the call table.
   */
  function onRunEvent(event) {
    if (event?.kind !== 'exit' || !pending.has(event.runId)) return
    const stamp = pending.get(event.runId)
    pending.delete(event.runId)
    const data = event.data || {}
    const code = Number.isFinite(Number(data.code)) && data.code !== null ? Number(data.code) : null
    try {
      automations.ran({
        workspace: stamp.workspace,
        id: stamp.id,
        lastRun: {
          runId: event.runId,
          at: stamp.at,
          ok: code === 0 && data.canceled !== true,
          ms: Math.max(0, Number(data.ms) || 0),
          exit: code ?? 0,
          canceled: data.canceled === true,
          stoppedBy: String(data.stoppedBy || ''),
          caughtUpFrom: stamp.caughtUpFrom,
        },
        where: host ? 'server' : 'member',
      })
      changed(stamp.workspace, { id: stamp.id, outcome: 'settled', runId: event.runId })
    } catch {
      /* the automation was deleted mid-run: the run log is the record */
    }
  }

  function start() {
    if (state.running) return api
    if (disabledByEnv()) {
      log('automation scheduler is off (ENTITY_SCHEDULER)')
      return api
    }
    const previous = globalThis[SLOT]
    if (previous && previous !== api) previous.stop()
    globalThis[SLOT] = api
    state.running = true
    state.startedAt = new Date().toISOString()
    bootTimer = setTimeout(() => void tick(), BOOT_MS)
    bootTimer.unref?.()
    timer = setInterval(() => void tick(), intervalMs)
    timer.unref?.()
    return api
  }

  function stop() {
    if (bootTimer) clearTimeout(bootTimer)
    if (timer) clearInterval(timer)
    bootTimer = null
    timer = null
    state.running = false
    if (globalThis[SLOT] === api) globalThis[SLOT] = null
  }

  /** What the page may say about the clock: is it ticking here, and when it last looked. */
  const status = () => ({
    running: state.running,
    startedAt: state.startedAt,
    lastTickAt: state.lastTickAt,
    intervalMs,
    lastError: state.lastError,
    /* whether this clock is the shared server's — the only one that fires a shared record */
    host,
  })

  const api = { start, stop, tick, status, onRunEvent }
  return api
}

module.exports = { createScheduler, INTERVAL_MS }
