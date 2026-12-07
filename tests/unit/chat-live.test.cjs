/**
 * What a turn in flight leaves on the disk.
 *
 * The thread file only grew when a turn **ended** — steps and the answer were
 * written in the turn's own `finally`. A crash, a force-quit, or a quit that
 * raced that write therefore left the question with nothing under it: an hour of
 * tool work, no trace, no error, `working: false`, and nothing to say about what
 * to retry.
 *
 * A checkpoint is `chats/.live/<threadId>.json`, holding *this* turn's newest
 * steps and nothing else. These pin the four things it owes:
 *
 *   1. it exists while a turn runs, and it is small (O(turn), not O(thread));
 *   2. a fresh one is a **preview**, for a window that reloaded mid-turn;
 *   3. a stale one is folded in as an **interrupted** turn that keeps its steps
 *      and names the tool it was waiting on — and the session under it is dropped;
 *   4. a settled turn leaves **no** checkpoint, so nothing is folded in twice.
 */
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-chat-live-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const harnesses = require('../../electron/harness-store.cjs')

/* The stand-ins are POSIX shell scripts, spawned with an argv array, so they
   cannot run on Windows. */
const POSIX = process.platform !== 'win32'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const liveFile = (record, id) => path.join(record.path, 'chats', '.live', `${id}.json`)
const readLive = (record, id) => JSON.parse(fs.readFileSync(liveFile(record, id), 'utf8'))

/** A harness whose first move is a tool call, then silence for `holdMs`. */
function hangingHarness(t, name, holdMs) {
  const file = path.join(PROFILE, name)
  fs.writeFileSync(
    file,
    [
      '#!/bin/sh',
      `printf '%s\\n' '{"type":"tool_execution_start","toolName":"bash","toolCallId":"c1","args":{"command":"npm test"}}'`,
      `sleep ${holdMs}`,
      '',
    ].join('\n'),
    { mode: 0o755 },
  )
  harnesses.setPath({ id: 'pi', path: file })
  return file
}

async function waitForStart(id) {
  for (let i = 0; i < 100 && chats.activeCount() === 0; i += 1) await sleep(20)
  return id
}

test('a running turn keeps a checkpoint with its steps, and a read serves it', { skip: !POSIX }, async (t) => {
  const record = workspaces.create({ label: 'live-preview' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'live-agent', harness: 'pi' })
  hangingHarness(t, 'live-pi', 30)

  const thread = await chats.create({ workspace, entity: 'live-agent', harness: 'pi' })
  const turn = chats.send({ workspace, id: thread.id, text: 'Run the suite.', intent: null })
  t.after(() => chats.closeAll())
  await waitForStart(thread.id)

  /* the turn is running: the checkpoint is on the disk, before any answer is.
     The harness takes a moment to spawn and start its tool, so poll for the
     step rather than for the file. */
  const hasTool = () => {
    try {
      return readLive(record, thread.id).steps.some((step) => step.type === 'tool_use')
    } catch {
      return false
    }
  }
  for (let i = 0; i < 200 && !hasTool(); i += 1) await sleep(20)
  const checkpoint = readLive(record, thread.id)
  assert.equal(checkpoint.threadId, thread.id)
  assert.equal(checkpoint.execution.status, 'running')
  assert.ok(checkpoint.messageId, 'the row it will become is named')
  const started = checkpoint.steps.find((step) => step.type === 'tool_use')
  assert.ok(started, 'the tool it is inside is on the checkpoint')
  assert.equal(started.endedAt, undefined)

  /* a window that reloads reads the same steps, as a preview — and the transcript
     on disk still has no answer row in it */
  const preview = chats.read({ workspace, id: thread.id })
  assert.ok(preview.live, 'the read offers the running turn')
  assert.equal(preview.live.steps.length, checkpoint.steps.length)
  assert.equal(preview.live.messageId, checkpoint.messageId)
  assert.ok(
    !preview.messages.some((message) => message.id === checkpoint.messageId),
    'the preview is not written into the transcript while the turn runs',
  )

  chats.cancel({ workspace, id: thread.id })
  await turn
  assert.equal(fs.existsSync(liveFile(record, thread.id)), false, 'settling clears it')
})

test('a checkpoint whose process died becomes an interrupted turn, with its steps', { skip: !POSIX }, async (t) => {
  const record = workspaces.create({ label: 'live-crash' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'crash-agent', harness: 'pi' })
  hangingHarness(t, 'crash-pi', 30)

  const thread = await chats.create({ workspace, entity: 'crash-agent', harness: 'pi' })
  const turn = chats.send({ workspace, id: thread.id, text: 'Run the suite.', intent: null })
  await waitForStart(thread.id)
  chats.cancel({ workspace, id: thread.id })
  await turn
  t.after(() => chats.closeAll())

  /* Stand in for the process that died: a checkpoint on the disk, a transcript
     that never got its row, and an mtime old enough to say nobody is coming. */
  const file = liveFile(record, thread.id)
  const checkpoint = {
    schema: 1,
    threadId: thread.id,
    messageId: 'm_crashed-000001',
    execution: {
      harness: 'pi',
      model: 'test-model',
      status: 'running',
      startedAt: new Date(Date.now() - 600_000).toISOString(),
    },
    steps: [
      {
        seq: 1,
        type: 'tool_use',
        tool: 'bash',
        callId: 'c1',
        input: { command: 'npm test' },
        at: new Date(Date.now() - 600_000).toISOString(),
      },
    ],
    at: new Date(Date.now() - 590_000).toISOString(),
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(checkpoint)}\n`)
  const old = new Date(Date.now() - 120_000)
  fs.utimesSync(file, old, old)

  const recovered = chats.read({ workspace, id: thread.id })
  const row = recovered.messages.find((message) => message.id === 'm_crashed-000001')
  assert.ok(row, 'the turn that died is in the transcript')
  assert.equal(row.who, 'sys')
  assert.equal(row.error, true)
  assert.equal(row.execution.status, 'interrupted')
  assert.match(row.text, /app closed while this turn was running/)
  /* the same sentence the clocks produced: the command is the evidence */
  assert.match(row.text, /bash/)
  assert.match(row.text, /npm test/)
  assert.equal(row.steps.length, 1, 'the steps it did produce are kept')
  assert.ok(Number.isFinite(row.execution.ms), 'and how long it ran')
  assert.equal(fs.existsSync(file), false, 'the checkpoint is spent')

  /* the repair is on the disk: a second read is the same conversation, not a
     second row */
  const again = chats.read({ workspace, id: thread.id })
  assert.equal(
    again.messages.filter((message) => message.id === 'm_crashed-000001').length,
    1,
  )
  assert.equal(again.live, undefined)
})

test('a settled turn leaves no checkpoint to fold in later', { skip: !POSIX }, async (t) => {
  const record = workspaces.create({ label: 'live-clean' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'clean-agent', harness: 'pi' })

  const file = path.join(PROFILE, 'clean-pi')
  fs.writeFileSync(
    file,
    [
      '#!/bin/sh',
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"Done."}],"stopReason":"end_turn"}}'`,
      '',
    ].join('\n'),
    { mode: 0o755 },
  )
  harnesses.setPath({ id: 'pi', path: file })

  const thread = await chats.create({ workspace, entity: 'clean-agent', harness: 'pi' })
  const turn = chats.send({ workspace, id: thread.id, text: 'Say done.', intent: null })
  t.after(() => chats.closeAll())
  await waitForStart(thread.id)

  const updated = await turn
  assert.equal(updated.messages.at(-1).text, 'Done.')
  assert.equal(fs.existsSync(liveFile(record, thread.id)), false)
  const read = chats.read({ workspace, id: thread.id })
  assert.equal(read.live, undefined)
  assert.equal(read.messages.filter((message) => message.error).length, 0)
})

test('erasing the history takes the checkpoints with it', { skip: !POSIX }, async (t) => {
  const record = workspaces.create({ label: 'live-erase' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'erase-agent', harness: 'pi' })
  hangingHarness(t, 'erase-pi', 30)

  const thread = await chats.create({ workspace, entity: 'erase-agent', harness: 'pi' })
  const turn = chats.send({ workspace, id: thread.id, text: 'Run the suite.', intent: null })
  await waitForStart(thread.id)
  chats.cancel({ workspace, id: thread.id })
  await turn
  t.after(() => chats.closeAll())

  /* a leftover checkpoint from a turn nobody is running */
  const file = liveFile(record, thread.id)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '{"threadId":"x"}')
  assert.equal(chats.eraseAll({ workspace }).removed >= 1, true)
  assert.equal(fs.existsSync(file), false, 'an erase that left a trace behind is a half-truth')
})

test('a checkpoint another live process owns is left alone, not repaired', { skip: !POSIX }, async (t) => {
  /* Two app instances on one profile: the second one's `sending` map is empty, so
     it cannot tell "still running" from "died". The pid in the checkpoint can —
     and repairing a live turn would write a second row for work that is still
     going, then drop the session out from under it. */
  const record = workspaces.create({ label: 'live-other' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'other-agent', harness: 'pi' })
  const thread = await chats.create({ workspace, entity: 'other-agent', harness: 'pi' })
  t.after(() => chats.closeAll())

  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' })
  t.after(() => other.kill('SIGKILL'))

  const file = liveFile(record, thread.id)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(
    file,
    `${JSON.stringify({
      schema: 1,
      threadId: thread.id,
      messageId: 'm_other-000001',
      pid: other.pid,
      execution: { harness: 'pi', status: 'running', startedAt: new Date().toISOString() },
      steps: [{ seq: 1, type: 'thinking', content: 'working', at: new Date().toISOString() }],
      at: new Date().toISOString(),
    })}\n`,
  )

  const read = chats.read({ workspace, id: thread.id })
  assert.equal(read.live?.messageId, 'm_other-000001', 'the other instance is still painting it')
  assert.ok(
    !read.messages.some((message) => message.id === 'm_other-000001'),
    'and nothing was written into the transcript',
  )
  assert.equal(fs.existsSync(file), true, 'the checkpoint is still theirs')

  /* once that process is gone, the same file is a receipt */
  other.kill('SIGKILL')
  await sleep(400)
  const after = chats.read({ workspace, id: thread.id })
  const row = after.messages.find((message) => message.id === 'm_other-000001')
  assert.ok(row, 'a dead writer is repaired on the next read')
  assert.equal(row.execution.status, 'interrupted')
  assert.equal(fs.existsSync(file), false)
})
