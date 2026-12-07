/**
 * A chat turn continues the harness's own session.
 *
 * Every turn used to be a cold `pi -p`: the conversation was replayed as text and
 * the harness rebuilt its context from nothing, so a follow-up re-read the files
 * the turn before had just written. Measured on one follow-up: 24 of 62 tool calls
 * were re-reads of that turn's own output.
 *
 * `pi` keeps that context itself — a stable `--session-id` and its own
 * `--session-dir` resume the same session, and the second turn sends the new
 * message with no system prompt at all when the brief has not changed. These pin
 * the four rules that keep it honest, through the real turn path: the stub below
 * is what the app spawns, and it records exactly what it was given.
 *
 * The harness is a stub because this is about what the app *sends*: an assertion
 * on a model's answer would pin the model, not the contract.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-session-continuity-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const harnesses = require('../../electron/harness-store.cjs')

const LOG = path.join(PROFILE, 'spawns.log')
/* Two files, because the app hands a harness `--extension <file>` once a workspace
   has an MCP server to offer (it does now, on every turn). A `#!/usr/bin/env node`
   script would have that flag parsed by *node* and die before the stub ran, so the
   executable is a shell wrapper and the body is a separate module. */
const STUB = path.join(PROFILE, 'pi-stub')
const STUB_JS = path.join(PROFILE, 'pi-stub.mjs')
fs.writeFileSync(
  STUB,
  `#!/bin/sh
# The MCP version probe is not a turn.
if [ "$1" = "--version" ]; then echo "0.99.0"; exit 0; fi
exec ${JSON.stringify(process.execPath)} ${JSON.stringify(STUB_JS)} "$@"
`,
  { mode: 0o755 },
)

/* A stand-in for `pi -p --mode json`: it records the argv and stdin it was
   handed, files a session in `--session-dir` the way pi does, and streams one
   answer. `STUB_FAIL=1` makes it exit non-zero after filing one, which is the
   case where a resumed context must be dropped. */
fs.writeFileSync(
  STUB_JS,
  `import fs from 'node:fs'
const argv = process.argv.slice(2)
const flag = (name) => {
  const at = argv.indexOf(name)
  return at >= 0 ? String(argv[at + 1] || '') : ''
}
let stdin = ''
process.stdin.on('data', (chunk) => { stdin += chunk })
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ argv, stdin }) + '\\n')
  const dir = flag('--session-dir')
  const id = flag('--session-id')
  if (dir && id) {
    /* pi resumes an existing session instead of filing a second one — the whole
       point of the id — so the stub must do the same or it tests nothing */
    fs.mkdirSync(dir, { recursive: true })
    const already = fs.readdirSync(dir).some((name) => name.endsWith('_' + id + '.jsonl'))
    if (!already) {
      fs.writeFileSync(dir + '/' + new Date().toISOString() + '_' + id + '.jsonl', '{"type":"session"}\\n')
    }
  }
  const out = (value) => process.stdout.write(JSON.stringify(value) + '\\n')
  if (process.env.STUB_FAIL === '1') {
    process.stderr.write('the model fell over\\n')
    process.exit(1)
  }
  out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'done.' } })
  out({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'done.' }],
      usage: { input: 1, output: 1, totalTokens: 2 },
    },
  })
  out({ type: 'agent_end', messages: [] })
})
`,
  { mode: 0o755 },
)

let seq = 0
function profile(instructions = 'You are a designer.') {
  const workspace = workspaces.create({ label: `continuity-${++seq}` })
  entities.write({ workspace: workspace.id, name: 'designer', harness: 'pi', instructions })
  harnesses.setPath({ id: 'pi', path: STUB })
  const thread = chats.create({ workspace: workspace.id, entity: 'designer', harness: 'pi' })
  return { workspace, thread, record: workspaces.open(workspace.id) }
}

const spawned = () => {
  let text = ''
  try {
    text = fs.readFileSync(LOG, 'utf8')
  } catch {
    return []
  }
  return text
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

const countOf = () => spawned().length

const lastSpawn = () => spawned().at(-1)

const turn = (workspace, thread, text) =>
  chats.send({ workspace: workspace.id, id: thread.id, text })

const sessionFiles = (record, id) => {
  try {
    return fs.readdirSync(path.join(record.path, 'runs', 'sessions', id))
  } catch {
    return []
  }
}

test('the second turn resumes the session and sends only the new question', async () => {
  const { workspace, thread, record } = profile()
  const before = countOf()

  await turn(workspace, thread, 'first question about the dashboard')
  const first = lastSpawn()
  assert.ok(first.argv.includes('--session-id'), 'the first turn names the session it starts')
  assert.ok(first.argv.includes('--session-dir'), 'and the directory it lives in')
  assert.ok(first.argv.includes('--append-system-prompt'), 'a new session is told the brief')
  assert.match(first.stdin, /first question about the dashboard/)

  await turn(workspace, thread, 'second question')
  const second = lastSpawn()
  assert.equal(countOf(), before + 2)
  assert.ok(second.argv.includes('--session-id'))
  assert.equal(
    second.argv[second.argv.indexOf('--session-id') + 1],
    thread.id,
    'the same id, so it is the same session',
  )
  assert.match(second.stdin, /second question/)
  assert.doesNotMatch(second.stdin, /first question/, 'the conversation is not replayed')
  assert.ok(
    !second.argv.includes('--append-system-prompt'),
    'an unchanged brief is not sent again: the session already holds it',
  )

  const saved = chats.read({ workspace: workspace.id, id: thread.id })
  const executions = saved.messages.filter((m) => m.execution?.harness === 'pi')
  assert.equal(executions[0].execution.session, 'new')
  assert.equal(executions[1].execution.session, 'resumed')
  assert.deepEqual(
    sessionFiles(record, thread.id).filter((file) => file.endsWith('.jsonl')).length,
    1,
    'one session, not one per turn',
  )
})

test('an edited brief is sent as the delta the session appends', async () => {
  const { workspace, thread, record } = profile('You are a designer.')
  await turn(workspace, thread, 'first')

  entities.write({
    workspace: workspace.id,
    name: 'designer',
    harness: 'pi',
    instructions: 'You are a designer who writes in French.',
  })
  await turn(workspace, thread, 'second')

  const second = lastSpawn()
  assert.ok(second.argv.includes('--append-system-prompt'), 'the new brief reaches the session')
  assert.match(second.argv[second.argv.indexOf('--append-system-prompt') + 1], /in French/)
  assert.match(second.stdin, /^second$|second/, 'and the turn is still not a replay')
  assert.doesNotMatch(second.stdin, /first/, 'the conversation stays in the session')

  /* the third turn is back to sending no brief: it has not moved again */
  await turn(workspace, thread, 'third')
  assert.ok(!lastSpawn().argv.includes('--append-system-prompt'))
  assert.ok(sessionFiles(record, thread.id).length > 0)
})

test('a turn that fails while resuming drops the session, so the next one replays', async () => {
  const { workspace, thread, record } = profile()
  await turn(workspace, thread, 'the question that worked')
  assert.ok(sessionFiles(record, thread.id).length, 'a session exists to fail against')

  process.env.STUB_FAIL = '1'
  try {
    await turn(workspace, thread, 'the turn that dies')
  } finally {
    delete process.env.STUB_FAIL
  }
  assert.deepEqual(sessionFiles(record, thread.id), [], 'the half-written context is gone')

  await turn(workspace, thread, 'after the failure')
  const after = lastSpawn()
  assert.match(after.stdin, /the question that worked/, 'the replay carries the history')
  assert.match(after.stdin, /after the failure/)
  assert.ok(after.argv.includes('--append-system-prompt'), 'and a new session is told the brief')
})

test('deleting a thread deletes the session it left on the disk', async () => {
  const { workspace, thread, record } = profile()
  await turn(workspace, thread, 'hello')
  assert.ok(sessionFiles(record, thread.id).length)

  chats.remove({ workspace: workspace.id, id: thread.id })
  assert.deepEqual(sessionFiles(record, thread.id), [])
})

test('erase-all takes every session with the transcripts', async () => {
  const { workspace, record } = profile()
  const one = chats.create({ workspace: workspace.id, entity: 'designer', harness: 'pi' })
  const two = chats.create({ workspace: workspace.id, entity: 'designer', harness: 'pi' })
  await turn(workspace, one, 'one')
  await turn(workspace, two, 'two')
  assert.ok(sessionFiles(record, one.id).length)
  assert.ok(sessionFiles(record, two.id).length)

  chats.eraseAll({ workspace: workspace.id })
  const root = path.join(record.path, 'runs', 'sessions')
  assert.equal(fs.existsSync(root) ? fs.readdirSync(root).length : 0, 0)
})

test('a harness with no session support is given none, and still gets its conversation', async () => {
  const workspace = workspaces.create({ label: `continuity-${++seq}` })
  entities.write({ workspace: workspace.id, name: 'coder', harness: 'claude' })
  harnesses.setPath({ id: 'claude', path: STUB })
  const thread = chats.create({ workspace: workspace.id, entity: 'coder', harness: 'claude' })

  await turn(workspace, thread, 'first')
  await turn(workspace, thread, 'second')
  const second = lastSpawn()
  assert.ok(!second.argv.includes('--session-id'))
  assert.ok(!second.argv.includes('--session-dir'))
  assert.match(second.stdin, /first/, 'a harness without sessions keeps the replay')
  assert.match(second.stdin, /second/)
})

test('a replayed conversation drops whole messages, keeps the first ask, and says so', async () => {
  /* The cap was applied with `text.slice(-48_000)` on the joined string, which
     cut whichever message straddled the boundary — mid-sentence, sometimes
     mid-`@mention` — and dropped the original instruction without a word. A
     harness with no session support replays this every turn, so it is the
     conversation, not a comment about one, that has to be honest. */
  const workspace = workspaces.create({ label: `continuity-${++seq}` })
  entities.write({ workspace: workspace.id, name: 'writer', harness: 'claude' })
  harnesses.setPath({ id: 'claude', path: STUB })
  const thread = chats.create({ workspace: workspace.id, entity: 'writer', harness: 'claude' })

  /* a long conversation, written straight to the file: nine exchanges of 6k */
  const file = path.join(workspace.path, 'chats', `${thread.id}.json`)
  const document = JSON.parse(fs.readFileSync(file, 'utf8'))
  const body = 'x'.repeat(3000)
  const at = new Date().toISOString()
  document.messages = []
  for (let i = 0; i < 9; i += 1) {
    document.messages.push({ who: 'me', id: `m_q${i}`, text: `question ${i} ${body}`, at })
    document.messages.push({ who: 'agent', id: `m_a${i}`, text: `answer ${i} ${body}`, at })
  }
  fs.writeFileSync(file, JSON.stringify(document))

  const updated = await chats.send({ workspace: workspace.id, id: thread.id, text: 'the tenth question' })
  const sent = lastSpawn().stdin

  assert.match(sent, /question 0/, 'the first ask survives: it is what the work is for')
  assert.match(sent, /the tenth question/, 'and so does the newest')
  assert.match(sent, /question 8/, 'the newest history is what the next answer stands on')
  assert.doesNotMatch(sent, /question 1 /, 'the oldest middle rows are what go')
  assert.doesNotMatch(sent, /answer 0 /)
  const notice = sent.match(/\((\d+) messages were left out here\.\)/)
  assert.ok(notice, 'the harness is told the history is not whole')
  assert.equal(
    Number(notice[1]),
    updated.messages.at(-1).execution.promptTrimmed.messages,
    'the turn records the same number it told the harness',
  )
  /* whole messages, never half of one: every chunk that carries a body still
     carries the name of the message it belongs to */
  for (const chunk of sent.split('\n\n')) {
    if (!chunk.includes('x')) continue
    assert.match(chunk, /^(User: question \d+|Assistant: answer \d+|the tenth question)\b/, `a message was cut: ${chunk.slice(0, 50)}`)
  }
  assert.ok(sent.length <= 48_000 + 400, `the replay stayed near its cap (${sent.length})`)
})
