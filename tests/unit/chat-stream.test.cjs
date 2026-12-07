const test = require('node:test')
const assert = require('node:assert/strict')

const { createParser, stoppedNote } = require('../../electron/chat-transcript.cjs')

test('text updates carry a delta instead of the whole accumulated answer', () => {
  const events = []
  const parser = createParser('pi', {
    onStep: (event) =>
      events.push({
        action: event.action,
        delta: event.delta,
        step: event.step ? { ...event.step } : null,
      }),
  })

  parser.push(
    `${JSON.stringify({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: 'Hello ' },
    })}\n`,
  )
  parser.push(
    `${JSON.stringify({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: 'world' },
    })}\n`,
  )

  assert.equal(events.length, 2)
  assert.equal(events[0].action, 'add')
  assert.equal(events[0].step.content, 'Hello ')
  assert.equal(events[1].action, 'update')
  assert.equal(events[1].delta, 'world')
  assert.equal(events[1].step.content, 'Hello world')
  assert.equal(parser.finish().answer, 'Hello world')
})

test('a cumulative codex message also reports the new suffix', () => {
  const events = []
  const parser = createParser('codex', {
    onStep: (event) =>
      events.push({
        action: event.action,
        delta: event.delta,
        step: event.step ? { ...event.step } : null,
      }),
  })

  for (const text of ['One', 'One two']) {
    parser.push(
      `${JSON.stringify({
        type: 'item.updated',
        item: { id: 'i1', type: 'agent_message', text },
      })}\n`,
    )
  }

  const update = events.find((event) => event.delta === ' two')
  assert.ok(update)
  assert.equal(update.step.content, 'One two')
})

test('an unstamped event is stamped when it happens, not when the first one was', () => {
  /* pi stamps `session` and nests a stamp on the message, and leaves
     `agent_start`, `turn_start` and every `message_update` bare. Falling back to
     the previous stamp collapsed a 400-step, 5.8-hour turn onto a single
     instant, so the timeline could not say where the hours went — every bar
     measured 0ms. An unstamped event therefore means *now*, not *last time*. */
  const parser = createParser('pi')
  parser.push(`${JSON.stringify({ type: 'session', timestamp: '2020-01-01T00:00:00.000Z' })}\n`)
  parser.push(
    `${JSON.stringify({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'hi' } })}\n`,
  )

  const step = parser.finish().steps.find((entry) => entry.type === 'text')
  assert.ok(step, 'the delta became a step')
  /* not the session's stamp (2020), and not an empty string */
  assert.notEqual(step.at, '2020-01-01T00:00:00.000Z')
  assert.ok(Date.parse(step.at) > Date.parse('2025-01-01T00:00:00.000Z'))
})

test('a stamp nested on the message is read, not ignored', () => {
  /* claude puts no stamp on the envelope: the turn's time is inside the
     message, and it arrives in milliseconds. */
  const parser = createParser('claude')
  parser.push(
    `${JSON.stringify({
      type: 'assistant',
      message: {
        model: 'claude-x',
        content: [{ type: 'text', text: 'hi' }],
        timestamp: 1795044723181,
      },
    })}\n`,
  )
  const text = parser.finish().steps.find((step) => step.type === 'text')
  assert.equal(text.at, new Date(1795044723181).toISOString())
})

/* ── what staying inside the window cost ────────────────────────────────────
 *
 * A harness that runs out of context stops, summarizes its own transcript and
 * starts again with less than it had. One measured design turn paid that 13
 * times in 58 minutes and 16 of those minutes were the summaries — the same work
 * on a model with a larger window never compacted. The app ignored the events
 * entirely, so the turn's own card could not say where the hour went, and the
 * window showed nothing for the two minutes a summary takes: a working turn that
 * looked hung.
 */
test('a compaction is counted, given a row, and timed', () => {
  const events = []
  const parser = createParser('pi', { onStep: (event) => events.push(event) })

  parser.push(`${JSON.stringify({ type: 'compaction_start', reason: 'threshold' })}\n`)
  parser.push(
    `${JSON.stringify({
      type: 'compaction_end',
      result: { tokensBefore: 114_000, summary: 'x' },
      usage: { input: 15_000, output: 11_000, totalTokens: 26_000 },
    })}\n`,
  )

  const added = events.find((event) => event.action === 'add' && event.step.type === 'compaction')
  assert.ok(added, 'a compaction must paint a row of its own')
  assert.equal(added.step.reason, 'threshold')

  const updated = events.find((event) => event.action === 'update' && event.step.tokensBefore)
  assert.ok(updated, 'the row learns how long the summary took')
  assert.equal(updated.step.tokensBefore, 114_000)
  assert.ok(updated.step.endedAt)
  assert.equal(updated.step.isError, undefined)

  const done = parser.finish()
  assert.equal(done.compactions.count, 1)
  assert.equal(done.compactions.tokensBefore, 114_000)
  assert.deepEqual(done.compactions.reasons, ['threshold'])
  assert.ok(done.compactions.ms >= 0)
})

test('an ordinary turn carries no compaction record at all', () => {
  const parser = createParser('pi')
  parser.push(`${JSON.stringify({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'hi' } })}\n`)
  const done = parser.finish()
  assert.equal(done.compactions, undefined, 'a zero is a claim nobody made')
  assert.equal(done.stepsDropped, undefined)
})

/* ── what a silence clock is allowed to act on ───────────────────────
   A tool call with no `endedAt` is the one fact the timers can act on: it is the
   difference between a model that has nothing to say and a job that is running.
   The same steps feed the sentence a stopped turn ends with, so the card and the
   trace cannot disagree about what was in flight. */

test('an unanswered tool call is in flight until its result lands', () => {
  const parser = createParser('pi')
  parser.push(
    `${JSON.stringify({ type: 'tool_execution_start', toolName: 'bash', toolCallId: 'c1', args: { command: 'npm test' } })}\n`,
  )
  assert.equal(parser.pendingTool().tool, 'bash', 'started and not finished is in flight')

  parser.push(
    `${JSON.stringify({ type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash', result: { content: 'ok' } })}\n`,
  )
  assert.equal(parser.pendingTool(), null, 'answered means nothing is in flight')
})

test('two tools in flight are both reported, and closing one leaves the other', () => {
  const parser = createParser('pi')
  for (const id of ['a', 'b']) {
    parser.push(
      `${JSON.stringify({ type: 'tool_execution_start', toolName: 'bash', toolCallId: id, args: { command: `echo ${id}` } })}\n`,
    )
  }
  assert.ok(parser.pendingTool(), 'still waiting on one')
  parser.push(
    `${JSON.stringify({ type: 'tool_execution_end', toolCallId: 'b', toolName: 'bash', result: { content: 'ok' } })}\n`,
  )
  assert.equal(parser.pendingTool().callId, 'a', 'the other one is still in flight')
})

test('the note names the command, not just the tool', () => {
  const note = stoppedNote([
    { seq: 1, type: 'tool_use', tool: 'bash', callId: 'c1', input: { command: 'npm test' }, at: '' },
  ])
  assert.match(note, /Last event: bash/)
  assert.match(note, /npm test/, 'the command is the whole evidence')
  assert.match(note, /never returned/)
})

test('a note with no tool in flight does not invent one', () => {
  assert.match(stoppedNote([]), /never reported a step/)
  assert.match(stoppedNote([{ type: 'thinking', at: '' }]), /thinking step/)
  assert.match(stoppedNote([{ type: 'text', at: '' }]), /assistant text/)
  assert.match(
    stoppedNote([{ type: 'tool_use', tool: 'bash', callId: 'c', endedAt: 'x', at: '' }]),
    /result of bash/,
  )
})

test('a trace past its cap says how many steps it could not keep', () => {
  const parser = createParser('pi')
  for (let i = 0; i < 405; i += 1) {
    parser.push(
      `${JSON.stringify({
        type: 'tool_execution_start',
        toolName: 'bash',
        toolCallId: `c${i}`,
        args: { command: `echo ${i}` },
      })}\n`,
    )
  }
  const done = parser.finish()
  assert.equal(done.steps.length, 400)
  assert.equal(done.stepsDropped, 5, 'the start of a long turn must not vanish silently')
})
