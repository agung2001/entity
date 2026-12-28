/**
 * One entity turn about one connector — its setup and the read its page holds.
 *
 * The rail has no question set and no template: whatever a person types goes to
 * the entity they already have, with the connector row and the payload the open
 * tab is showing as the whole context. One prompt, one answer, no thread — the
 * conversation the rail shows is the `history` passed back on the next turn.
 *
 * The turn **streams**, like a chat turn does: the harness is spawned with its
 * JSONL stream and the parser's steps are emitted as `connector.ask` phases
 * (`start` / `step` / `text` / `end`), so the rail can show what the entity is
 * thinking about and how long it has been at it. A rail that showed only a
 * skeleton for forty seconds read as a broken rail, not a slow answer.
 *
 * The model is told what it may not do: invent a number, invent a setting, or
 * claim it changed something. It can only explain what is in the context.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnTracked, killTree } = require('./child-registry.cjs')
const { createParser } = require('./chat-transcript.cjs')
const harnesses = require('./harness-store.cjs')
const { chatInvocation } = require('./runner-local.cjs')
const { shrinkToBudget } = require('./connector-digest.cjs')

const TIMEOUT_MS = 60_000
const MAX_MESSAGE = 4_000
const MAX_REPLY = 6_000
const MAX_CONNECTOR = 8_000
const MAX_PAYLOAD = 24_000
const MAX_FACTS = 4_000
/* One live row is one line: a thinking block and a tool call are the "what is
   happening", not the transcript. The whole step list stays in the harness's
   own stream; the rail is a status line. */
const MAX_STEP = 240
const STREAM_EVERY_MS = 120

function trim(text, limit) {
  const value = String(text ?? '').trim()
  return value.length <= limit ? value : `${value.slice(0, limit)}…`
}

const INSTRUCTION = [
  'You are an entity answering a person inside the Ask rail on a connector page.',
  'The context below is everything you know: the connector row (how it is set up)',
  'and, when the Dashboard tab is open, the read that tab is holding.',
  '',
  'Rules:',
  '- Answer from that context. Use its numbers and names exactly.',
  '- If the answer is not in the context, say so in one sentence and name what',
  '  would be needed. Never invent a number, a person, a project or a setting.',
  '- Two to five short sentences. Markdown is welcome when it earns its place:',
  '  **bold** for a name or a number, a short bullet list only when you are',
  '  listing separate things. No headings, no code blocks, no tables.',
  '- A greeting gets a short answer and an offer to ask about this connector.',
  '- You can only explain: never say you changed, saved, verified or opened anything.',
  '- If the context carries a failure, name its code and time when they are there.',
  '- When the person asks about “this week” or “the team”, the payload is the read',
  '  on screen; when there is no payload, answer about setup instead.',
].join('\n')

/* A context value is data, never a credential: any key that names one is
   replaced before the value reaches the prompt, and a long string is bounded. */
function safeValue(key, value) {
  if (/token|secret|password|authorization|api[_-]?key/i.test(String(key || ''))) return '[redacted]'
  if (typeof value === 'string' && value.length > 2_000) return `${value.slice(0, 2_000)}…`
  return value
}

function clipJson(value, cap) {
  if (value === null || value === undefined) return ''
  try {
    const text = JSON.stringify(value, safeValue)
    if (!text) return ''
    if (text.length <= cap) return text
    /* Keep the fence parseable: shrink the structure and announce the cut instead
       of slicing the JSON string mid-object (same rule as `connector-digest`). */
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object') {
      const fitted = JSON.stringify(shrinkToBudget(parsed, cap))
      if (fitted && fitted.length <= cap) return fitted
    }
    return JSON.stringify(String(parsed).slice(0, Math.max(0, cap - 100)) + '…')
  } catch {
    return ''
  }
}

function promptFor({
  workspace,
  entity,
  scope,
  connector,
  facts,
  payload,
  history,
  message,
}) {
  const who = String(entity || '').trim()
  const read = clipJson(payload, MAX_PAYLOAD)
  const lines = [
    `You are: ${who || '(unnamed entity)'}`,
    `Workspace: ${String(workspace || '(unknown)')}`,
    `Scope: ${scope === 'dashboard' ? 'the Dashboard tab' : 'the Overview tab'}`,
    '',
    'The connector row:',
    '```json',
    clipJson(connector, MAX_CONNECTOR) || '{}',
    '```',
    '',
    'The facts the rail is showing:',
    '```json',
    clipJson(facts, MAX_FACTS) || '{}',
    '```',
    '',
    read
      ? 'The read this tab is holding:'
      : 'No dashboard read is in reach right now — answer about setup, or say the read is missing.',
    ...(read ? ['```json', read, '```'] : []),
  ]
  const turns = (Array.isArray(history) ? history : [])
    .slice(-10)
    .map((turn) => `${turn?.role === 'agent' ? who || 'Entity' : 'Person'}: ${trim(turn?.text, 1_500)}`)
  if (turns.length) lines.push('', 'The conversation so far:', ...turns)
  lines.push('', 'The person just said:', '"""', trim(message, MAX_MESSAGE), '"""')
  return lines.join('\n')
}

/** One line of `value`, clipped from the *end* so the newest words survive. */
function oneLine(value, limit = MAX_STEP) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > limit ? `…${text.slice(-limit)}` : text
}

/**
 * The rail's live row for one parser step.
 *
 * `thinking` carries the reasoning itself, because "it is thinking" and "it is
 * thinking about the account list" are different amounts of comfort; `text` is
 * empty here — the answer travels in its own `text` phase, so the rail does not
 * paint it twice.
 */
function stepRow(step) {
  if (!step) return null
  if (step.type === 'thinking') {
    return { type: 'thinking', tool: 'Thinking', detail: oneLine(step.content) }
  }
  if (step.type === 'text') return { type: 'text', tool: 'Writing the answer', detail: '' }
  if (step.type === 'tool_use') {
    const input = step.input && typeof step.input === 'object' ? step.input : {}
    const detail =
      input.file_path ||
      input.path ||
      input.pattern ||
      input.query ||
      input.command ||
      input.url ||
      input.description ||
      ''
    return { type: 'tool', tool: oneLine(step.tool || 'Tool', 60), detail: oneLine(detail) }
  }
  if (step.type === 'error') return { type: 'error', tool: 'Error', detail: oneLine(step.content) }
  return null
}

/**
 * One harness turn, streamed, in a scratch directory — no chat, no workspace
 * writes, no repository in reach (so a turn cannot go exploring instead of
 * answering). The final text is the parser's own trailing answer, the same
 * reader the chat uses per harness.
 */
function runStreaming({
  harness,
  model,
  instruction,
  prompt,
  askId,
  emit = () => {},
  eventKind = 'connector.ask',
  label = 'connector question',
}) {
  const id = String(harness || '')
  const meta = harnesses.META.find((item) => item.id === id)
  if (!meta) throw new Error('Choose a local harness first.')
  harnesses.assertEnabled(id)
  /* Tools off where the CLI can: this turn explains the context it was handed,
     and a harness left free to read a scratch directory spends the budget
     looking for files that are not there. */
  const spec = chatInvocation(id, instruction, prompt, model, null, { noTools: true })
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-ask-'))
  const started = Date.now()
  const send = (phase, data) => {
    try {
      emit({ kind: eventKind, askId, phase, at: new Date().toISOString(), data })
    } catch {
      /* a window that closed mid-answer must not break the answer */
    }
  }
  /* Reasoning and text arrive as deltas; one row is refreshed rather than a row
     per chunk. `text` is compared against the same clock so a fast harness does
     not repaint the rail hundreds of times. */
  const lastAt = new Map()
  const parser = createParser(id, {
    onStep: (event) => {
      const step = event?.step
      if (!step) return
      const now = Date.now()
      if (step.type === 'text') {
        if (now - (lastAt.get('text') || 0) < STREAM_EVERY_MS) return
        lastAt.set('text', now)
        send('text', { text: step.content || '' })
        return
      }
      if (step.type === 'thinking') {
        if (now - (lastAt.get('thinking') || 0) < 250) return
        lastAt.set('thinking', now)
        const row = stepRow(step)
        if (row) send('step', row)
        return
      }
      if (event.action !== 'add') return
      const row = stepRow(step)
      if (row) send('step', row)
    },
  })

  return new Promise((resolve, reject) => {
    let child = null
    let timedOut = false
    let timer = null
    let stderr = ''
    const settle = (fn) => {
      if (timer) clearTimeout(timer)
      fs.rmSync(cwd, { recursive: true, force: true })
      fn()
    }
    try {
      child = spawnTracked(spec.cmd, spec.argv, {
        cwd,
        env: process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        kind: 'oneshot',
        label: `${label} (${id})`,
      })
    } catch (error) {
      settle(() => {
        send('end', { ok: false, ms: Date.now() - started })
        reject(new Error(`The ${meta.label} CLI could not start: ${error?.message || error}`))
      })
      return
    }
    timer = setTimeout(() => {
      timedOut = true
      try {
        killTree(child, 'SIGKILL')
      } catch {
        /* the close handler reports the failure */
      }
    }, TIMEOUT_MS)
    if (typeof timer.unref === 'function') timer.unref()

    send('start', { harness: id, entity: '' })
    child.stdout?.on('data', (chunk) => {
      parser.push(String(chunk))
    })
    child.stderr?.on('data', (chunk) => {
      stderr = `${stderr}${String(chunk)}`.slice(-4_000)
    })
    child.on('error', (error) => {
      settle(() => {
        send('end', { ok: false, ms: Date.now() - started })
        reject(
          new Error(
            error?.code === 'ENOENT'
              ? `${meta.label} is not installed on this machine, or not on PATH.`
              : String(error?.message || error),
          ),
        )
      })
    })
    child.on('close', (code) => {
      const result = parser.finish()
      const ms = Date.now() - started
      if (timedOut) {
        settle(() => {
          send('end', { ok: false, ms })
          reject(new Error(`The ${meta.label} CLI did not answer within ${Math.round(TIMEOUT_MS / 1000)}s.`))
        })
        return
      }
      if (code !== 0) {
        const detail = stderr.trim().split('\n').slice(-3).join(' ').slice(0, 400)
        settle(() => {
          send('end', { ok: false, ms })
          reject(
            new Error(
              `The ${meta.label} CLI exited with code ${code}${detail ? `: ${detail}` : '.'}`,
            ),
          )
        })
        return
      }
      settle(() => {
        send('end', { ok: true, ms })
        resolve({ text: result.answer || '', harness: id, model: String(model || ''), ms })
      })
    })
    try {
      if (spec.stdin) child.stdin.write(spec.stdin)
      child.stdin.end()
    } catch {
      /* close/error reports a dead child */
    }
  })
}

async function ask({
  workspace,
  entity,
  harness,
  model,
  message,
  scope = 'connector',
  connector = {},
  facts = {},
  payload = null,
  history = [],
  /* The rail's own correlation id: every frame of this turn carries it, so two
     rails (or a stale turn after a new question) never paint each other. */
  askId = '',
  emit = () => {},
} = {}) {
  const text = String(message || '').trim()
  if (!text) throw new Error('Write a question first. Nothing was sent.')
  const id = String(harness || '').trim()
  if (!id) throw new Error('No entity in this workspace has a harness to answer with.')

  const answer = await runStreaming({
    harness: id,
    model: String(model || ''),
    instruction: INSTRUCTION,
    prompt: promptFor({ workspace, entity, scope, connector, facts, payload, history, message: text }),
    askId: String(askId || ''),
    emit,
    label: 'connector question',
  })

  const reply = trim(answer.text, MAX_REPLY)
  if (!reply) throw new Error(`${answer.harness || id} answered nothing.`)
  return {
    reply,
    entity: String(entity || ''),
    harness: answer.harness,
    model: answer.model,
    ms: answer.ms,
  }
}

module.exports = { ask, promptFor, INSTRUCTION }
