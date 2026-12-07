/**
 * Two clocks decide that a turn has stopped answering, and they are not the same
 * question.
 *
 * A model with nothing to show yet looks exactly like a wedged process, so 15
 * minutes of silence is the thinking budget. A tool call the harness started is a
 * job with its own runtime — `npm test`, a build, a clone — and it prints nothing
 * at all between `tool_execution_start` and `tool_execution_end`. Holding that
 * wait to the thinking budget killed a real turn running its own test suite, and
 * the card blamed the harness for the app's arithmetic.
 *
 * These pin the three things that fix bought:
 *
 *   1. a tool that outlives the thinking budget is **waited on**, not killed;
 *   2. silence while a tool is still running is still bounded — by its own number;
 *   3. the sentence that ends a stopped turn says **what it was doing**, from the
 *      same steps the trace shows.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-chat-silence-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const harnesses = require('../../electron/harness-store.cjs')

/* The stand-ins are POSIX shell scripts, spawned with an argv array (never through
   a shell), so they cannot run on Windows. */
const POSIX = process.platform !== 'win32'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/* A fake harness is a script that prints JSONL; `ENTITY_HOME` keeps the profile
   out of the developer's real one. The env pins are used as given, not clamped,
   which is what makes a 400 ms budget testable. */
function fakeHarness(t, name, body, { idleMs, toolIdleMs }) {
  const file = path.join(PROFILE, name)
  fs.writeFileSync(file, `#!/bin/sh\n${body}`, { mode: 0o755 })
  harnesses.setPath({ id: 'pi', path: file })
  const before = {
    idle: process.env.ENTITY_IDLE_TIMEOUT_MS,
    tool: process.env.ENTITY_TOOL_IDLE_TIMEOUT_MS,
  }
  process.env.ENTITY_IDLE_TIMEOUT_MS = String(idleMs)
  process.env.ENTITY_TOOL_IDLE_TIMEOUT_MS = String(toolIdleMs)
  t.after(() => {
    const restore = (key, value) => {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    restore('ENTITY_IDLE_TIMEOUT_MS', before.idle)
    restore('ENTITY_TOOL_IDLE_TIMEOUT_MS', before.tool)
  })
  return file
}

async function waitForStart() {
  for (let i = 0; i < 100 && chats.activeCount() === 0; i += 1) await sleep(20)
}

test('a tool that outlives the thinking budget is waited on, not killed', { skip: !POSIX }, async (t) => {
  const record = workspaces.create({ label: 'tool-wait' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'tool-agent', harness: 'pi' })

  /* 400 ms of thinking is the budget; the tool takes 1.2 s. Before the tool's own
     budget existed this turn was killed three times over. */
  fakeHarness(
    t,
    'tool-pi',
    [
      `printf '%s\\n' '{"type":"tool_execution_start","toolName":"bash","toolCallId":"c1","args":{"command":"npm test"}}'`,
      'sleep 1.2',
      `printf '%s\\n' '{"type":"tool_execution_end","toolCallId":"c1","toolName":"bash","result":{"content":[{"type":"text","text":"920 pass"}]}}'`,
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"Suite passed."}],"stopReason":"end_turn"}}'`,
      '',
    ].join('\n'),
    { idleMs: 400, toolIdleMs: 20_000 },
  )

  const thread = await chats.create({ workspace, entity: 'tool-agent', harness: 'pi' })
  const turn = chats.send({ workspace, id: thread.id, text: 'Run the suite.', intent: null })
  t.after(() => chats.closeAll())
  await waitForStart()

  const updated = await turn
  const last = updated.messages.at(-1)
  assert.equal(last.who, 'agent', 'the turn answered instead of being stopped')
  assert.equal(last.text, 'Suite passed.')
  assert.equal(last.execution.status, 'ok')
  assert.ok(last.execution.ms >= 1000, 'the wait was real, not skipped')

  /* the trace still shows the call and its result */
  const call = last.steps.find((step) => step.type === 'tool_use')
  assert.ok(call, 'the tool call is on the record')
  assert.ok(call.endedAt, 'and it is closed')
})

test('silence while a tool is running is still bounded, by its own number', { skip: !POSIX }, async (t) => {
  const record = workspaces.create({ label: 'tool-hang' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'hang-agent', harness: 'pi' })

  fakeHarness(
    t,
    'hang-pi',
    [
      `printf '%s\\n' '{"type":"tool_execution_start","toolName":"bash","toolCallId":"c1","args":{"command":"npm test"}}'`,
      'sleep 30',
      '',
    ].join('\n'),
    /* the thinking budget is long on purpose: only the tool clock may fire, so the
       message can only be the tool's */
    { idleMs: 20_000, toolIdleMs: 500 },
  )

  const thread = await chats.create({ workspace, entity: 'hang-agent', harness: 'pi' })
  const turn = chats.send({ workspace, id: thread.id, text: 'Run the suite.', intent: null })
  t.after(() => chats.closeAll())
  await waitForStart()

  const updated = await turn
  const last = updated.messages.at(-1)
  assert.equal(last.who, 'sys')
  assert.equal(last.execution.status, 'error')
  assert.match(last.text, /produced no output for 1 minute/)
  /* the second sentence is the whole point: a mystery became a bug report */
  assert.match(last.text, /Last event: bash/)
  assert.match(last.text, /npm test/)
  assert.match(last.text, /never returned/)
})

test('a silent turn with no tool says so, rather than inventing a tool', { skip: !POSIX }, async (t) => {
  const record = workspaces.create({ label: 'think-hang' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'think-agent', harness: 'pi' })

  fakeHarness(
    t,
    'think-pi',
    [
      `printf '%s\\n' '{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"Let me think about this."}}'`,
      'sleep 30',
      '',
    ].join('\n'),
    { idleMs: 500, toolIdleMs: 20_000 },
  )

  const thread = await chats.create({ workspace, entity: 'think-agent', harness: 'pi' })
  const turn = chats.send({ workspace, id: thread.id, text: 'Think about it.', intent: null })
  t.after(() => chats.closeAll())
  await waitForStart()

  const updated = await turn
  const last = updated.messages.at(-1)
  assert.equal(last.execution.status, 'error')
  assert.match(last.text, /produced no output for 1 minute/)
  assert.match(last.text, /Last event: a thinking step/)
  assert.doesNotMatch(last.text, /never returned/, 'nothing was in flight')
})
