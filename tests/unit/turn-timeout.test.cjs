/**
 * The turn deadline is a setting now (Account → Chats), not a constant.
 *
 * These pin the four things the page depends on: the file round-trips in
 * milliseconds, a value outside the range is refused instead of silently clamped,
 * `ENTITY_TURN_TIMEOUT_MS` outranks the file (the E2E suite pins it that way),
 * and nothing can produce an unbounded turn.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-turn-'))
process.env.ENTITY_HOME = home
delete process.env.ENTITY_TURN_TIMEOUT_MS
const turn = require('../../electron/turn-timeout-store.cjs')

const read = () => JSON.parse(fs.readFileSync(turn.CONFIG, 'utf8'))

test('a machine that never chose reads the shipped default', () => {
  const status = turn.status()
  assert.equal(status.turnTimeoutMs, 180 * 60_000)
  assert.equal(status.source, 'default')
  assert.equal(status.editable, true)
  assert.equal(turn.turnTimeoutMs(), 180 * 60_000)
  /* the two silence clocks ship their own defaults, and they are not the same
     number: a model thinking and a tool running are different waits */
  assert.equal(status.idle.ms, 15 * 60_000)
  assert.equal(status.idle.source, 'default')
  assert.equal(status.toolIdle.ms, 45 * 60_000)
  assert.equal(status.toolIdle.source, 'default')
  assert.deepEqual(turn.silence(), { idleMs: 15 * 60_000, toolIdleMs: 45 * 60_000 })
})

test('a chosen value round-trips in milliseconds and comes back as the file', () => {
  turn.set({ turnTimeoutMs: 45 * 60_000 })
  assert.equal(read().turnTimeoutMs, 45 * 60_000)
  assert.equal(read().schema, 1)
  const status = turn.status()
  assert.equal(status.turnTimeoutMs, 45 * 60_000)
  assert.equal(status.source, 'file')
  assert.equal(turn.turnTimeoutMs(), 45 * 60_000)
})

test('a value outside the range is refused, not clamped to something nobody chose', () => {
  turn.set({ turnTimeoutMs: 30 * 60_000 })
  const before = read().turnTimeoutMs
  assert.throws(() => turn.set({ turnTimeoutMs: 1000 }), /between 10 and 360 minutes/)
  assert.throws(() => turn.set({ turnTimeoutMs: 99 * 60 * 60_000 }), /between 10 and 360 minutes/)
  assert.throws(() => turn.set({ turnTimeoutMs: 'soon' }), /positive number/)
  assert.equal(read().turnTimeoutMs, before, 'a refused write changes nothing')
})

test('zero is not "no limit": it falls back to the default', () => {
  fs.writeFileSync(turn.CONFIG, JSON.stringify({ schema: 1, turnTimeoutMs: 0 }))
  assert.equal(turn.turnTimeoutMs(), 180 * 60_000)
  fs.writeFileSync(turn.CONFIG, JSON.stringify({ schema: 1, turnTimeoutMs: -5 }))
  assert.equal(turn.read(), 180 * 60_000)
})

test('the environment outranks the file, and the page is told so', () => {
  turn.set({ turnTimeoutMs: 45 * 60_000 })
  process.env.ENTITY_TURN_TIMEOUT_MS = String(20 * 60_000)
  try {
    const status = turn.status()
    assert.equal(status.turnTimeoutMs, 20 * 60_000)
    assert.equal(status.source, 'environment')
    assert.equal(status.editable, false, 'the field must be read-only, not a lie')
    assert.equal(turn.turnTimeoutMs(), 20 * 60_000)
    assert.throws(() => turn.set({ turnTimeoutMs: 30 * 60_000 }), /ENTITY_TURN_TIMEOUT_MS/)
    /* the file is untouched, so removing the variable brings the choice back */
    assert.equal(read().turnTimeoutMs, 45 * 60_000)
  } finally {
    delete process.env.ENTITY_TURN_TIMEOUT_MS
  }
  assert.equal(turn.turnTimeoutMs(), 45 * 60_000)
})

test('the choices the picker offers are inside the range it enforces', () => {
  for (const minutes of turn.CHOICES) {
    assert.ok(minutes * 60_000 >= turn.RANGE_MS.min, `${minutes} is below the minimum`)
    assert.ok(minutes * 60_000 <= turn.RANGE_MS.max, `${minutes} is above the maximum`)
  }
  for (const minutes of turn.IDLE_CHOICES) {
    assert.ok(minutes * 60_000 >= turn.IDLE_RANGE_MS.min, `${minutes} is below the idle minimum`)
    assert.ok(minutes * 60_000 <= turn.IDLE_RANGE_MS.max, `${minutes} is above the idle maximum`)
  }
  for (const minutes of turn.TOOL_IDLE_CHOICES) {
    assert.ok(minutes * 60_000 >= turn.TOOL_IDLE_RANGE_MS.min, `${minutes} is below the tool minimum`)
    assert.ok(minutes * 60_000 <= turn.TOOL_IDLE_RANGE_MS.max, `${minutes} is above the tool maximum`)
  }
})

/* ── the two silence clocks ───────────────────────────────────────────
   A silence limit that cannot be changed is how a three-hour turn died at minute
   sixteen: the deadline was a setting and the clock that actually fired was a
   constant. Each one moves on its own, and none of them is a schedule for the
   others. */

test('each silence clock moves on its own, and leaves the other two alone', () => {
  const before = turn.status()
  turn.set({ idleTimeoutMs: 20 * 60_000 })
  let status = turn.status()
  assert.equal(status.idle.ms, 20 * 60_000)
  assert.equal(status.idle.source, 'file')
  assert.equal(status.turnTimeoutMs, before.turnTimeoutMs, 'the deadline did not move')
  assert.equal(status.toolIdle.ms, before.toolIdle.ms, 'the tool budget did not move')

  turn.set({ toolIdleTimeoutMs: 90 * 60_000 })
  status = turn.status()
  assert.equal(status.toolIdle.ms, 90 * 60_000)
  assert.equal(status.idle.ms, 20 * 60_000, 'the thinking budget did not move')
  assert.equal(read().toolIdleTimeoutMs, 90 * 60_000)
  /* what a turn is armed with reads the same file */
  assert.deepEqual(turn.silence(), { idleMs: 20 * 60_000, toolIdleMs: 90 * 60_000 })
})

test('each silence limit has its own range, refused rather than clamped', () => {
  const before = read()
  assert.throws(() => turn.set({ idleTimeoutMs: 60_000 }), /between 5 and 120 minutes/)
  assert.throws(() => turn.set({ idleTimeoutMs: 5 * 60 * 60_000 }), /between 5 and 120 minutes/)
  assert.throws(() => turn.set({ toolIdleTimeoutMs: 60_000 }), /between 10 and 180 minutes/)
  assert.throws(() => turn.set({ toolIdleTimeoutMs: 'soon' }), /positive number/)
  assert.throws(() => turn.set({}), /Nothing to change/)
  assert.deepEqual(read(), before, 'a refused write changes nothing')
})

test('the tool budget may be shorter than the thinking budget', () => {
  /* Two numbers, two questions. Refusing the pair would mean two fields nobody
     can explain one at a time, and a person who wants a tool killed faster than a
     silent model has said something coherent. */
  turn.set({ idleTimeoutMs: 60 * 60_000, toolIdleTimeoutMs: 10 * 60_000 })
  const status = turn.status()
  assert.equal(status.idle.ms, 60 * 60_000)
  assert.equal(status.toolIdle.ms, 10 * 60_000)
  assert.deepEqual(turn.silence(), { idleMs: 60 * 60_000, toolIdleMs: 10 * 60_000 })
})

test('pinning one clock leaves the other two editable', () => {
  /* Pinning a silence budget is not a statement about the deadline, and a page
     that went read-only across all three would be lying about two of them. */
  process.env.ENTITY_IDLE_TIMEOUT_MS = String(2 * 60_000)
  try {
    const status = turn.status()
    assert.equal(status.idle.ms, 2 * 60_000)
    assert.equal(status.idle.source, 'environment')
    assert.equal(status.idle.editable, false, 'the field must be read-only, not a lie')
    assert.equal(status.turnTimeoutMs, 45 * 60_000, 'the deadline is still the file')
    assert.equal(status.turnTimeoutMs > 0 && status.editable, true)
    assert.equal(turn.silence().idleMs, 2 * 60_000, 'the environment wins over the file')

    assert.throws(() => turn.set({ idleTimeoutMs: 30 * 60_000 }), /ENTITY_IDLE_TIMEOUT_MS/)
    /* the other two still take a write */
    turn.set({ toolIdleTimeoutMs: 30 * 60_000 })
    assert.equal(turn.status().toolIdle.ms, 30 * 60_000)
  } finally {
    delete process.env.ENTITY_IDLE_TIMEOUT_MS
  }
  /* the file was untouched by the environment, so removing it brings the choice back */
  assert.equal(turn.silence().idleMs, 60 * 60_000)
})
