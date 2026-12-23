/**
 * Running an entity on this machine.
 *
 * One harness process per run, spawned with an argv array (never a shell), the
 * prompt on **stdin**, and `cwd` set to the entity's `dir`. Output is coalesced
 * per 50 ms and appended to `<ws>/runs/<runId>.jsonl`, so the run survives a
 * reload of the window and dies with the app — which is stated, not hidden.
 */
const fs = require('node:fs')
const path = require('node:path')
const { spawnTracked, killTree } = require('./child-registry.cjs')
const { createParser } = require('./chat-transcript.cjs')
const { artifactRefsIn } = require('./artifact-refs.mjs')
const entities = require('./entity-store.cjs')
const workspaces = require('./workspace-store.cjs')
const memoryStore = require('./memory-store.cjs')
const projectStore = require('./project-store.cjs')
const skillRef = require('./skill-ref.cjs')
const mentionRef = require('./mention-ref.cjs')
const mcpRuntime = require('./mcp-runtime.cjs')
const artifacts = require('./artifact-store.cjs')
const harnesses = require('./harness-store.cjs')
const platform = require('./platform-brief.cjs')
const { expandHome } = require('./frontmatter.cjs')

const COALESCE_MS = 50
const KILL_AFTER_MS = 3000

/**
 * The exit codes a signalled CLI reports, because it traps the signal itself.
 *
 * `128 + n` is exit-by-signal as a *code*: Node hands over a number with
 * `signal === null` instead of a signal — `pi -p` exits 143 on SIGTERM, and so
 * does every shell that wraps a harness. Reading only the signal therefore filed
 * a stopped run as a failure: a Morning brief killed mid-turn read `failed ·
 * exit 143` with `Request was aborted` on it, which blames the model for a kill.
 */
const INTERRUPTED = new Set([
  129, // SIGHUP
  130, // SIGINT
  143, // SIGTERM
])

/* The harness is told to name what it saved as `artifact://<relative-path>`.
   Those references are the run's own evidence of authorship, so the journal
   reader keeps them beside the summary and the runner stamps the origin once
   the process ends. Two overlapping runs must not take each other's file just
   because both mtimes fall inside the same clock window. */
function noteArtifactRefs(run, value) {
  if (!run.artifactRefs) run.artifactRefs = new Set()
  const combined = `${run.refTail || ''}${String(value || '')}`
  for (const id of artifactRefsIn(combined)) run.artifactRefs.add(id)
  /* a token may be split across two stdout chunks: keep enough tail to finish it */
  run.refTail = combined.slice(-400)
}

function stampRunArtifacts(run) {
  const refs = [...(run.artifactRefs || [])]
  if (!refs.length) return []
  let items = []
  try {
    items = artifacts.list({ workspace: run.workspace }).items
  } catch {
    return []
  }
  const ids = new Set()
  for (const ref of refs) {
    const exact = items.filter((item) => item.id === ref)
    if (exact.length === 1) {
      ids.add(exact[0].id)
      continue
    }
    const byName = items.filter((item) => item.name === ref)
    if (byName.length === 1) ids.add(byName[0].id)
  }
  if (!ids.size) return []
  try {
    return artifacts.stampOrigins({ workspace: run.workspace, threadId: run.runId, ids: [...ids] })
  } catch {
    /* authorship is best-effort: the journal's own references still answer */
    return []
  }
}

/** Did this exit happen because something signalled the process? */
function endedAs({ code = null, signal = null, run = null } = {}) {
  const killed = signal === 'SIGTERM' || INTERRUPTED.has(code)
  const canceled = Boolean(run?.canceled) || killed
  return {
    canceled,
    /* `quit` / `reload` / `shutdown` / `stop` when this app did it; `signal` when
       it came from somewhere else and the journal cannot say more than that. */
    stoppedBy: canceled ? String(run?.stoppedBy || 'signal') : '',
  }
}
/* How many run files the list reads before giving up on the tail of history. */
const MAX_RUNS_SCANNED = 400

/* Each harness takes instructions differently. Only claude and pi have a real
   system prompt; the rest get the file prepended to the prompt text.
 *
 * `ollama` is the odd one on two counts: it has no `--json` stream (its output is
 * the answer and nothing else), and it cannot be told a system prompt — so the
 * instructions go in front of the prompt like `codex` and `gemini`, and the
 * transcript reader is the plain-text one.

   `mcp` is what `mcp-runtime.materialise()` returned: argv to add and the
   files/dirs to clean up later. Placement matters — codex reads its `-c`
   overrides before the positional `-` prompt, so those go right after the
   subcommand instead of at the end. */
function withMcp(harness, argv, mcp) {
  if (!mcp?.argv?.length) return argv
  if (harness === 'codex') return [argv[0], ...mcp.argv, ...argv.slice(1)]
  return [...argv, ...mcp.argv]
}

function invocation(harness, instructions, prompt, model = '', mcp = null) {
  const spec = baseInvocation(harness, instructions, prompt, model)
  spec.argv = withMcp(harness, spec.argv, mcp)
  return spec
}

function baseInvocation(harness, instructions, prompt, model = '') {
  const preface = `${instructions.trim()}\n\n---\n\n${prompt}`
  const chosen = String(model || '').trim()
  switch (harness) {
    case 'claude': {
      const argv = ['-p', '--append-system-prompt', instructions]
      if (chosen) argv.push('--model', chosen)
      return { cmd: 'claude', argv, stdin: prompt, system: true }
    }
    case 'pi': {
      const argv = ['-p', '--append-system-prompt', instructions]
      if (chosen) argv.push('--model', chosen)
      return { cmd: 'pi', argv, stdin: prompt, system: true }
    }
    case 'opencode': {
      /* `opencode run` takes the message as a positional argument */
      const argv = ['run']
      if (chosen) argv.push('-m', chosen)
      argv.push(preface)
      return { cmd: 'opencode', argv, stdin: '', system: false }
    }
    case 'codex': {
      const argv = ['exec', '-', '--skip-git-repo-check']
      if (chosen) argv.push('-m', chosen)
      return { cmd: 'codex', argv, stdin: preface, system: false }
    }
    case 'gemini': {
      /* `-p/--prompt` is the prompt value; stdin would duplicate it */
      const argv = ['-p', preface]
      if (chosen) argv.push('-m', chosen)
      return { cmd: 'gemini', argv, stdin: '', system: false }
    }
    case 'ollama': {
      /* `ollama run <model> <prompt>`; the model is positional and required, so a
         thread with none falls back to the label the picker prefilled. Nothing
         streams JSON, so this is the one harness whose output is read as text. */
      const argv = ['run', chosen || 'llama3.2', preface]
      return { cmd: 'ollama', argv, stdin: '', system: false }
    }
    default:
      throw new Error(`The harness "${harness}" has no known invocation.`)
  }
}

/**
 * Chat invocations use each CLI's JSONL stream. The plain `invocation` above is
 * kept for entity runs, which only need the final text and whose logs are
 * already append-only run files.
 */
function chatInvocation(harness, instructions, prompt, model = '', mcp = null, options = {}) {
  const spec = baseChatInvocation(harness, instructions, prompt, model, options)
  spec.argv = withMcp(harness, spec.argv, mcp)
  return spec
}

function baseChatInvocation(harness, instructions, prompt, model = '', options = {}) {
  /* An empty brief is not an empty paragraph: on a resumed session `pi` already
     holds the system prompt it was started with, so the caller sends nothing and
     the flag is left out entirely. */
  const brief = String(instructions || '')
  const preface = brief.trim() ? `${brief.trim()}\n\n---\n\n${prompt}` : String(prompt || '')
  const chosen = String(model || '').trim()
  /* `{ id, dir }` — the harness's own session to resume. Only `pi` is given one:
     it is the one CLI here whose print mode takes a stable id and directory. */
  const session = options.session || null
  switch (harness) {
    case 'claude': {
      const argv = ['-p']
      if (brief.trim()) argv.push('--append-system-prompt', brief)
      argv.push('--output-format', 'stream-json', '--verbose')
      if (chosen) argv.push('--model', chosen)
      /* A team turn's whole job is a file: a teammate that has to stop and ask
         for permission cannot do it, and print mode has nobody to ask. Edits are
         auto-accepted for a team turn only — a person's own chat keeps its
         permissions exactly as they were. */
      if (options.teamTurn) argv.push('--permission-mode', 'acceptEdits')
      return { cmd: 'claude', argv, stdin: prompt, system: true }
    }
    case 'pi': {
      const argv = ['-p']
      /* pi keeps the session's system prompt and appends only what changed, so a
         resumed turn with an unchanged brief sends none of it. */
      if (brief.trim()) argv.push('--append-system-prompt', brief)
      argv.push('--mode', 'json')
      /* A brief and a plan are writing turns, not editing turns: with tools on,
         pi spends the turn reading the repository and never lands the document. */
      if (options.noTools) argv.push('--no-tools')
      if (chosen) argv.push('--model', chosen)
      if (session?.id) argv.push('--session-id', String(session.id))
      if (session?.dir) argv.push('--session-dir', String(session.dir))
      return { cmd: 'pi', argv, stdin: prompt, system: true }
    }
    case 'opencode': {
      const argv = ['run', '--format', 'json', '--thinking']
      if (chosen) argv.push('-m', chosen)
      argv.push(preface)
      return { cmd: 'opencode', argv, stdin: '', system: false }
    }
    case 'codex': {
      const argv = ['exec', '-', '--skip-git-repo-check', '--json']
      /* Same reason as claude's acceptEdits: a teammate writes files. */
      if (options.teamTurn) argv.push('--full-auto')
      if (chosen) argv.push('-m', chosen)
      return { cmd: 'codex', argv, stdin: preface, system: false }
    }
    case 'gemini': {
      const argv = ['-p', preface, '--output-format', 'stream-json']
      if (chosen) argv.push('-m', chosen)
      return { cmd: 'gemini', argv, stdin: '', system: false }
    }
    case 'ollama': {
      /* No stream format exists, so the chat path is the one-shot path: the
         reader collects the answer as it arrives and the turn still streams. */
      const argv = ['run', chosen || 'llama3.2', preface]
      return { cmd: 'ollama', argv, stdin: '', system: false }
    }
    default:
      throw new Error(`The harness "${harness}" has no known invocation.`)
  }
}

/* Windows caps a child's command line at 32767 characters. A long entity
   brief used to travel inline in `--append-system-prompt`, so a large entity
   (or a workspace context) failed at `spawn` with ENAMETOOLONG before the
   harness ever started. `pi` resolves that flag as a file path when the value
   names an existing file (`resolvePromptInput`), so on Windows a brief that
   would not fit is written beside the run's other temporary files and handed
   over by path. The budget leaves room for the interpreter, script path and the
   other flags `planSpawn` adds to the real command line. */
const WINDOWS_COMMAND_BUDGET = 24_000

function externaliseBrief(spec, { harness = '', dir = '', platform = process.platform } = {}) {
  if (platform !== 'win32' || harness !== 'pi' || !spec?.argv) return ''
  const at = spec.argv.indexOf('--append-system-prompt')
  if (at < 0 || at + 1 >= spec.argv.length) return ''
  const brief = String(spec.argv[at + 1] || '')
  if (!brief.trim()) return ''
  const total = spec.argv.reduce(
    (sum, arg) => sum + String(arg).length + 1,
    String(spec.cmd || '').length,
  )
  if (total <= WINDOWS_COMMAND_BUDGET) return ''
  try {
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(
      dir,
      `.prompt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.md`,
    )
    fs.writeFileSync(file, brief, { encoding: 'utf8', mode: 0o600 })
    spec.argv[at + 1] = file
    return file
  } catch {
    /* Keep the inline argument if the scratch file cannot be written; a short
       brief still spawns, and a long one fails the same way it did before. */
    return ''
  }
}

function removeTemporaryFile(file) {
  if (!file) return
  try {
    fs.rmSync(file, { force: true })
  } catch {
    /* it is already gone, or a cleanup failure must not fail the turn */
  }
}

function newRunId() {
  return `r_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * The status one exit line answers.
 *
 * Read through `endedAs`, not through `exit.canceled` alone: journals written
 * before the exit line carried `stoppedBy` recorded a killed run as `code: 143,
 * canceled: false`, and those files are append-only — a page that only trusts the
 * flag keeps showing `failed` for every run the old build stopped.
 */
function exitStatus(exit) {
  if (!exit) return ''
  if (endedAs({ code: exit.code ?? null, run: { canceled: exit.canceled === true } }).canceled) return 'canceled'
  return exit.code === 0 ? 'ok' : 'error'
}

/** Who stopped it, for a journal that may predate the field. */
function stoppedByOf(exit) {
  if (!exit) return ''
  const { canceled, stoppedBy: by } = endedAs({
    code: exit.code ?? null,
    run: { canceled: exit.canceled === true, stoppedBy: exit.stoppedBy },
  })
  return canceled ? by : ''
}

function readRunFile(record, file, isActive) {
  let text = ''
  try {
    text = fs.readFileSync(path.join(record.path, 'runs', file), 'utf8')
  } catch {
    return null
  }
  let meta = {}
  let status = 'queued'
  let exit = null
  let lastAt = null
  let lastError = ''
  let stdout = ''

  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    lastAt = event.at || lastAt
    if (event.kind === 'state' || event.kind === 'exit') {
      if (event.kind === 'state') {
        if (!meta.entity) meta = { ...meta, ...event.data }
        if (event.data?.error) lastError = event.data.error
        status = event.data?.status || status
      } else {
        exit = event.data || {}
        status = exitStatus(exit)
      }
    } else if (event.kind === 'stdout') {
      stdout += String(event.data || '')
    }
  }

  /* A run that still says `running` but has no child in this process died with
     the hub. It is reported as canceled; the log is left untouched. */
  let note = ''
  if (status === 'running' && !isActive) {
    status = 'canceled'
    note = 'hub closed'
  }

  return {
    id: path.basename(file, '.jsonl'),
    workspace: record.id,
    entity: meta.entity || '',
    harness: meta.harness || '',
    dir: meta.dir || '',
    prompt: meta.prompt || '',
    /* which automation started this turn; '' for a turn a person started */
    automation: meta.automation || '',
    /* what that turn was for: 'review' (a pull-request round) or '' (the record's
       own saved turn). The record's Runs list draws only its own turns, so a
       review round cannot make the history look longer than the days it ran. */
    role: meta.role || '',
    skill: meta.skill || null,
    status,
    startedAt: meta.startedAt || null,
    endedAt: exit?.endedAt || lastAt,
    exitCode: exit?.code ?? null,
    ms: exit?.ms ?? null,
    /* who stopped it, when it was not the run's own idea: `quit`, `reload`,
       `shutdown`, `stop`, or `signal` for a kill from outside the app */
    stoppedBy: stoppedByOf(exit),
    error: lastError || meta.error || '',
    note,
    artifactRefs: artifactRefsIn(stdout),
  }
}

/**
 * A review worktree, or a refusal: two levels under `<ENTITY_HOME>/review`, existing,
 * not the clone — or an Orca worktree the review loop marked as a review checkout
 * (`.entity-review/.role`, ENTITY-112). `cwd` only ever comes from the main process.
 */
function reviewDir(value) {
  const root = path.join(workspaces.ROOT, 'review')
  const dir = path.resolve(String(value))
  const rel = path.relative(root, dir)
  const parts = rel.split(path.sep)
  const orcaReview = fs.existsSync(path.join(dir, '.git')) && require('./review-worktree.cjs').isReviewWorktree(dir)
  if (orcaReview) return dir
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || parts.length !== 2 || parts[1] === 'repo' || !fs.existsSync(dir)) {
    throw new Error('A run can start only in its entity’s directory or in one of Entity’s review worktrees.')
  }
  return dir
}

function createRunner({ emit = () => {} } = {}) {
  /** runId → live run */
  const active = new Map()
  /** `${workspace}/${entity}` → runId — one run per entity, on purpose */
  const locks = new Map()

  function runsDir(workspaceId) {
    return path.join(workspaces.open(workspaceId).path, 'runs')
  }

  function publish(run, kind, data) {
    run.seq += 1
    const event = { runId: run.runId, workspace: run.workspace, seq: run.seq, at: new Date().toISOString(), kind, data }
    try {
      fs.appendFileSync(run.file, `${JSON.stringify(event)}\n`, 'utf8')
    } catch {
      /* the stream still reaches the window */
    }
    emit(event)
    return event
  }

  function flushSteps(run) {
    if (!run.dirtySteps?.size) return
    const seqs = [...run.dirtySteps]
    run.dirtySteps.clear()
    for (const seq of seqs) {
      const step = run.parsedSteps.get(seq)
      if (step) publish(run, 'step', { ...step })
    }
  }

  function scheduleSteps(run) {
    if (run.stepTimer) return
    run.stepTimer = setTimeout(() => {
      run.stepTimer = null
      flushSteps(run)
    }, 200)
  }

  function flush(run, kind) {
    const buffer = kind === 'stdout' ? run.outBuf : run.errBuf
    if (!buffer.length) return
    const text = buffer.join('')
    if (kind === 'stdout') {
      noteArtifactRefs(run, text)
      run.outBuf = []
    } else {
      run.errBuf = []
    }
    publish(run, kind, text)
  }

  function schedule(run, kind) {
    if (kind === 'stdout') {
      if (run.outTimer) return
      run.outTimer = setTimeout(() => {
        run.outTimer = null
        flush(run, 'stdout')
      }, COALESCE_MS)
    } else {
      if (run.errTimer) return
      run.errTimer = setTimeout(() => {
        run.errTimer = null
        flush(run, 'stderr')
      }, COALESCE_MS)
    }
  }

  function cleanup(run) {
    clearTimeout(run.outTimer)
    clearTimeout(run.errTimer)
    clearTimeout(run.stepTimer)
    run.outTimer = run.errTimer = run.stepTimer = null
    flush(run, 'stdout')
    flush(run, 'stderr')
    flushSteps(run)
    run.mcp?.cleanup()
    removeTemporaryFile(run.promptFile)
    active.delete(run.runId)
    const key = `${run.workspace}/${run.entity}`
    if (locks.get(key) === run.runId) locks.delete(key)
  }

  function finish(run, { code = null, canceled = false, stoppedBy = '', error = '' } = {}) {
    if (run.finished) return
    run.finished = true
    clearTimeout(run.killTimer)

    if (run.outTimer) {
      clearTimeout(run.outTimer)
      run.outTimer = null
    }
    if (run.errTimer) {
      clearTimeout(run.errTimer)
      run.errTimer = null
    }
    if (run.stepTimer) {
      clearTimeout(run.stepTimer)
      run.stepTimer = null
    }
    let parsed = null
    try {
      parsed = run.parser?.finish() || null
    } catch {
      parsed = null
    }
    if (run.stepTimer) {
      clearTimeout(run.stepTimer)
      run.stepTimer = null
    }
    const answer = parsed?.answer ? String(parsed.answer) : ''
    if (answer) {
      noteArtifactRefs(run, answer)
      publish(run, 'stdout', answer)
    }
    flush(run, 'stdout')
    flush(run, 'stderr')
    flushSteps(run)
    stampRunArtifacts(run)

    const endedAt = new Date().toISOString()
    const ms = run.startedAt ? Date.now() - run.startedMs : 0
    const status = canceled ? 'canceled' : code === 0 ? 'ok' : 'error'
    const failure = error || (parsed?.error && code !== 0 ? String(parsed.error) : '')
    if (failure) publish(run, 'state', { status: 'error', error: failure, endedAt })
    publish(run, 'exit', {
      code,
      ms,
      endedAt,
      canceled,
      stoppedBy,
      ...(parsed?.usage ? { usage: parsed.usage } : {}),
      ...(parsed?.model ? { model: parsed.model } : {}),
      ...(Number.isFinite(parsed?.costUsd) ? { costUsd: parsed.costUsd } : {}),
      ...(parsed?.compactions ? { compactions: parsed.compactions } : {}),
      ...(parsed?.stepsDropped ? { stepsDropped: parsed.stepsDropped } : {}),
    })
    run.mcp?.cleanup()
    removeTemporaryFile(run.promptFile)
    run.status = status
    run.exitCode = code
    run.endedAt = endedAt
    active.delete(run.runId)
    const key = `${run.workspace}/${run.entity}`
    if (locks.get(key) === run.runId) locks.delete(key)
  }

  async function start({
    workspace,
    name,
    prompt,
    model = '',
    note = '',
    automation = '',
    project = '',
    role = '',
    cwd = '',
    trigger = '',
    occurrence = '',
    caughtUpFrom = '',
  }) {
    const entity = entities.read(workspace, name)
    if (!entity) throw new Error(`No entity called "${name}" in this workspace.`)
    if (!prompt || !String(prompt).trim()) throw new Error('Write a prompt first.')
    harnesses.assertEnabled(entity.harness)

    const key = `${workspace}/${entity.name}`
    if (locks.has(key)) throw new Error(`${entity.name} is already running.`)

    /* A review round (ENTITY-111) runs in the pull request's worktree, not the
       entity's own directory — and only there: `cwd` is accepted when it is one of
       Entity's review worktrees (`~/.entity/review/<owner__name>/<key>`), never a
       path of the caller's choosing. The call table strips it from `run.start`. */
    const dir = cwd ? reviewDir(cwd) : entities.resolveDir(entity)
    const record = workspaces.open(workspace)
    let projectPayload = null
    if (project) {
      const found = projectStore.exists({ workspace, slug: project })
      if (!found) throw new Error('That project no longer exists.')
      if (found.status === 'paused') throw new Error(`${found.name} is paused — resume it before running.`)
      if (found.status === 'archived') throw new Error(`${found.name} is archived — restore it before running.`)
      const turn = projectStore.turnContext({ workspace, slug: found.slug, machine: 'local' })
      projectPayload = {
        name: turn.project.name,
        instructions: turn.instructions,
        context: projectStore.contextBlock(turn),
        memory: memoryStore.projectBlock(record, found.slug),
      }
    }
    /* `/workspace:<skill>`, `/<harness>:<skill>` or a bare `/<skill>` is resolved
       to a path on this machine and the prompt becomes `use this skill <path>`;
       a reference that does not resolve throws here, before a run id is spent */
    const applied = skillRef.rewrite(record, String(prompt), { machine: 'local' })
    /* `@…` mentions resolve against this workspace before a run id is spent;
       a name that does not exist throws, a search that finds nothing notes it.
       chat-store requires this file, so its require waits until start(): at load
       time the module would still be half-built. */
    const chats = require('./chat-store.cjs')
    const mentioned = await mentionRef.rewrite(record, applied.text, {
      entity,
      machine: 'local',
      /* an automation run is a report about the real numbers: ask connectors
         for a fresh read instead of serving the dashboard cache */
      freshConnectors: Boolean(automation),
      deps: {
        threads: {
          list: () => chats.list({ workspace }),
          read: (id) => {
            const found = chats.read({ workspace, id })
            /* the same derived-title fill the send path uses; summarise is the
               store's own title rule, not a copy of it */
            return found && !found.title
              ? { ...found, title: chats.summarise(found).title }
              : found
          },
        },
      },
    })
    const runId = newRunId()
    const run = {
      runId,
      workspace,
      entity: entity.name,
      harness: entity.harness,
      dir,
      seq: 0,
      status: 'running',
      outBuf: [],
      errBuf: [],
      parsedSteps: new Map(),
      dirtySteps: new Set(),
      stepTimer: null,
      artifactRefs: new Set(),
      refTail: '',
      outTimer: null,
      errTimer: null,
      killTimer: null,
      finished: false,
      /* The automation whose `Run now` (or catch-up) started this turn. Written to
         the log because the automation's page reads its history back out of it:
         a run has to say *whose* run it is, and `prompt` cannot — the prompt is
         editable, so matching on it erased the log the moment someone fixed a
         typo in it. */
      automation: String(automation || ''),
      /* what this turn is for: 'review' for a pull-request round, '' for the
         record's own saved turn — the Runs list draws only the latter */
      role: String(role || ''),
      mcp: null,
      file: path.join(runsDir(workspace), `${runId}.jsonl`),
      startedMs: Date.now(),
      startedAt: new Date().toISOString(),
    }

    /* The workspace pool, whole. Same resolver the chat composer uses, so a run
       and a chat turn cannot disagree about which servers exist. */
    run.mcp = mcpRuntime.materialise({ record, harness: entity.harness })

    /* Two compositions, one source. `platform.compose` owns the precedence —
       platform brief, workspace context, this entity's memory, then its own
       body — so a chat turn and a run cannot tell the same agent different
       things. The artifact shelf is scope furniture and goes last. */
    const instructions = [
      platform.compose({
        record,
        entity,
        project: projectPayload,
        memory: projectPayload ? '' : memoryStore.block(record, entity),
        extra: artifacts.brief(workspace),
      }),
      /* the caller's own sentence — an automation's output rule rides here, on the
         instructions, never inside the member's prompt */
      String(note || '').trim(),
    ]
      .filter(Boolean)
      .join('\n\n')
    /* The entity's own model is the default; an automation may carry its own, and
       that override is the only field of the turn this feature is allowed to move. */
    const spec = chatInvocation(entity.harness, instructions, mentioned.text, model || entity.model, run.mcp)
    spec.cmd = harnesses.binary(entity.harness) || spec.cmd
    run.parser = createParser(entity.harness, {
      onStep: ({ step }) => {
        if (!step) return
        run.parsedSteps.set(step.seq, { ...step })
        run.dirtySteps.add(step.seq)
        scheduleSteps(run)
      },
    })
    run.promptFile = externaliseBrief(spec, {
      harness: entity.harness,
      dir: path.join(record.path, 'runs'),
    })
    locks.set(key, runId)
    active.set(runId, run)

    publish(run, 'state', {
      status: 'running',
      entity: entity.name,
      harness: entity.harness,
      dir,
      /* `prompt` is what the user typed; `skill` and `mentions` are what it
         resolved to */
      prompt: String(prompt),
      automation: run.automation,
      trigger: String(trigger || (automation ? 'manual' : '')),
      occurrence: String(occurrence || ''),
      caughtUpFrom: String(caughtUpFrom || ''),
      role: run.role || '',
      mentions: mentioned.mentions,
      skill: applied.ref
        ? {
            namespace: applied.ref.namespace,
            label: applied.ref.label,
            name: applied.ref.name,
            path: applied.ref.path,
          }
        : null,
      startedAt: run.startedAt,
      mcp: run.mcp.servers,
      mcpNote: run.mcp.notes.join(' · '),
      systemPrompt: spec.system,
    })

    let child
    try {
      /* Tracked, not merely spawned: a harness brings its own MCP servers and
         helper processes, and all of them have to die with the run. */
      child = spawnTracked(spec.cmd, spec.argv, {
        cwd: dir,
        env: { ...process.env, ...platform.env({ record, entity }), ...run.mcp.env },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        kind: 'run',
        label: `${entity.name} · ${entity.harness}`,
      })
    } catch (error) {
      finish(run, { error: String(error?.message || error) })
      throw error
    }

    run.child = child

    child.on('error', (error) => {
      const missing = error?.code === 'ENOENT'
      finish(run, {
        error: missing
          ? `${spec.cmd} is not installed on this machine, or not on PATH.`
          : String(error?.message || error),
      })
    })

    child.stdout?.on('data', (chunk) => {
      const text = String(chunk)
      if (!text) return
      run.parser.push(text)
      scheduleSteps(run)
    })
    child.stderr?.on('data', (chunk) => {
      run.errBuf.push(String(chunk))
      schedule(run, 'stderr')
    })

    child.on('close', (code, signal) => {
      const numeric = typeof code === 'number' ? code : null
      const end = endedAs({ code: numeric, signal, run })
      finish(run, { code: numeric, canceled: end.canceled, stoppedBy: end.stoppedBy })
    })

    child.stdin?.on('error', () => {
      /* a harness that exits before reading stdin is not a hub error */
    })
    try {
      child.stdin?.write(spec.stdin)
      child.stdin?.end()
    } catch {
      /* the close handler reports the failure */
    }

    return {
      runId,
      entity: entity.name,
      harness: entity.harness,
      dir,
      automation: run.automation,
      systemPrompt: spec.system,
    }
  }

  function cancel({ runId }) {
    const run = active.get(String(runId || ''))
    if (!run || !run.child) return { canceled: false, reason: 'not running' }
    if (run.canceled) return { canceled: true, reason: 'already stopping' }
    run.canceled = true
    run.stoppedBy = 'stop'
    /* The group, not the leader: a harness's MCP servers and browsers are
       children of the harness, and killing only the harness orphans them. */
    killTree(run.child, 'SIGTERM')
    clearTimeout(run.killTimer)
    run.killTimer = setTimeout(() => killTree(run.child, 'SIGKILL'), KILL_AFTER_MS)
    publish(run, 'state', { status: 'canceled', note: 'SIGTERM' })
    return { canceled: true }
  }

  /** Newest first, with the effective status of every run in this workspace. */
  function list({ workspace }) {
    const record = workspaces.open(workspace)
    let files = []
    try {
      files = fs
        .readdirSync(path.join(record.path, 'runs'))
        .filter((file) => file.endsWith('.jsonl') && !file.startsWith('.'))
    } catch {
      return []
    }
    /* A workspace accumulates runs forever; parse the newest ones. The cap is
       generous enough that the journal still looks complete in practice. */
    const newest = files
      .map((file) => {
        try {
          return { file, mtime: fs.statSync(path.join(record.path, 'runs', file)).mtimeMs }
        } catch {
          return { file, mtime: 0 }
        }
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, MAX_RUNS_SCANNED)
      .map((entry) => entry.file)

    return newest
      .map((file) => readRunFile(record, file, active.has(path.basename(file, '.jsonl'))))
      .filter(Boolean)
      .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
  }

  /**
   * One run's journal, replayed for the reader: the state line's facts, every
   * output chunk in order, the exit, and the events with their own stamps. The
   * page's run dialog draws this — it is the same file `readRunFile` summarises,
   * read the other way round (all of it, not just the last line of each kind).
   */
  function read({ workspace, runId }) {
    const id = String(runId || '')
    /* a run id is a filename: refuse anything that could walk out of `runs/` */
    if (!/^[A-Za-z0-9._-]{1,120}$/.test(id)) throw new Error('That is not a run id.')
    const record = workspaces.open(workspace)
    const file = path.join(record.path, 'runs', `${id}.jsonl`)
    let text = ''
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      throw new Error('That run is not in this workspace.')
    }
    let meta = {}
    let status = 'queued'
    let exit = null
    const events = []
    const out = []
    const err = []
    const stepsBySeq = new Map()
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      let event
      try {
        event = JSON.parse(line)
      } catch {
        continue
      }
      if (event.kind === 'state') {
        if (!meta.entity) meta = { ...meta, ...event.data }
        if (event.data?.error) err.push(String(event.data.error))
        status = event.data?.status || status
      } else if (event.kind === 'exit') {
        exit = event.data || {}
        status = exitStatus(exit)
      } else if (event.kind === 'stdout') {
        out.push(String(event.data || ''))
      } else if (event.kind === 'stderr') {
        err.push(String(event.data || ''))
      } else if (event.kind === 'step' && event.data && Number.isFinite(Number(event.data.seq))) {
        const step = { ...event.data, seq: Number(event.data.seq) }
        stepsBySeq.set(step.seq, step)
      }
      if (event.kind && event.kind !== 'step') {
        events.push({
          seq: event.seq || events.length + 1,
          at: event.at || '',
          kind: event.kind,
          text: event.kind === 'state' || event.kind === 'exit' ? '' : String(event.data ?? ''),
          data: event.kind === 'state' || event.kind === 'exit' ? event.data : undefined,
        })
      }
    }
    /* A journal that still says `running` with no child in this process died with the
       hub — the same reading `list` makes. Without it one reader said `running` and
       another said `canceled` for the same file, and the review loop believed a dead
       round was alive: it waited out the whole claim window instead of re-queueing. */
    let note = ''
    if (status === 'running' && !active.has(id)) {
      status = 'canceled'
      note = 'hub closed'
    }

    const stdout = out.join('')
    const artifactRefs = artifactRefsIn(stdout)
    if (artifactRefs.length && status !== 'running') {
      try {
        const origins = artifacts.origins({ workspace: record.id })
        if (artifactRefs.some((ref) => !origins[ref])) {
          stampRunArtifacts({ workspace: record.id, runId: id, artifactRefs: new Set(artifactRefs) })
        }
      } catch {
        /* authorship is best effort */
      }
    }
    return {
      runId: id,
      workspace: record.id,
      entity: meta.entity || '',
      harness: meta.harness || '',
      dir: meta.dir || '',
      prompt: meta.prompt || '',
      /* the automation this turn belongs to, so the page can find it again */
      automation: meta.automation || '',
      trigger: meta.trigger || '',
      occurrence: meta.occurrence || '',
      caughtUpFrom: meta.caughtUpFrom || '',
      remote: meta.remote || null,
      role: meta.role || '',
      skill: meta.skill || null,
      mentions: meta.mentions || [],
      status,
      note,
      startedAt: meta.startedAt || '',
      endedAt: exit?.endedAt || '',
      exitCode: exit?.code ?? null,
      ms: exit?.ms ?? null,
      canceled: exitStatus(exit) === 'canceled',
      stoppedBy: stoppedByOf(exit),
      error: meta.error || exit?.error || '',
      stdout,
      stderr: err.join(''),
      artifactRefs,
      steps: [...stepsBySeq.values()].sort((a, b) => a.seq - b.seq),
      usage: exit?.usage || null,
      model: exit?.model || '',
      costUsd: Number.isFinite(exit?.costUsd) ? exit.costUsd : null,
      ...(exit?.compactions ? { compactions: exit.compactions } : {}),
      ...(exit?.stepsDropped ? { stepsDropped: exit.stepsDropped } : {}),
      events,
    }
  }

  /** entity name → its most recent run, for the table's state column. */
  function latest({ workspace }) {
    const map = {}
    for (const run of list({ workspace })) {
      if (!run.entity || map[run.entity]) continue
      map[run.entity] = run
    }
    return map
  }

  function snapshot({ workspace, runId }) {
    const run = active.get(String(runId || ''))
    if (!run) return null
    return {
      runId: run.runId,
      workspace: run.workspace,
      entity: run.entity,
      harness: run.harness,
      dir: run.dir,
      status: run.status,
    }
  }

  /**
   * Stop every run this process owns — a quit, a dev-server reload, a shutdown.
   *
   * `reason` is written before the kill, on purpose: the exit line has to say who
   * stopped the harness, or the next person reading `failed · exit 143` has to
   * reconstruct it from `ps` timings. Marking the run canceled is the other half
   * — a shutdown is not the run's own failure.
   */
  function closeAll(reason = 'quit') {
    for (const run of active.values()) {
      run.canceled = true
      run.stoppedBy = String(reason || 'quit')
      killTree(run.child, 'SIGTERM')
      cleanup(run)
    }
  }

  /**
   * The run still going for one automation, or for one entity — `''` when there
   * is none. The scheduler asks before it fires: a second run of the same
   * automation while the first is in flight is the duplicate it must never start,
   * and an entity busy with another turn is a firing to try again next tick.
   */
  function activeFor({ workspace, automation = '', entity = '' } = {}) {
    for (const run of active.values()) {
      if (run.workspace !== workspace || run.finished) continue
      if (automation && run.automation === automation) return run.runId
      if (entity && run.entity === entity) return run.runId
    }
    return ''
  }

  return { start, cancel, list, latest, read, snapshot, closeAll, activeFor, activeCount: () => active.size }
}

module.exports = {
  createRunner,
  invocation,
  chatInvocation,
  externaliseBrief,
  /* The one rule about a signalled exit, exported because it is the rule the
     whole page's word `stopped` rests on and it can be pinned without a spawn. */
  endedAs,
  exitStatus,
  INTERRUPTED,
  /* A one-shot prompt with no MCP and no run log; used by the sync evaluator. */
  oneShotInvocation: baseInvocation,
  HARNESSES: entities.HARNESSES,
}
