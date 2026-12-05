/**
 * A thread created with its first message has a turn *promised* before it
 * exists: `create` writes the question, returns the record, and starts the turn
 * on the next tick. For the length of that gap — the mention resolution and the
 * intent call that follow — the window saw an idle thread: the question, a team
 * bar reading "no plan yet", and a composer willing to ask it again. So the
 * promise is reported as `working` from the moment the create returns, and a
 * Stop in the same gap is still an honest Stop.
 *
 * The stand-ins are POSIX shell scripts, so this cannot run on Windows.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-chat-starting-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const harnesses = require('../../electron/harness-store.cjs')

const POSIX = process.platform !== 'win32'

function setup(label) {
  const record = workspaces.create({ label })
  entities.scaffold({ workspace: record.id, name: 'slow-agent', harness: 'pi' })
  const fake = path.join(PROFILE, `${label}-pi`)
  fs.writeFileSync(fake, '#!/bin/sh\nsleep 60\n', { mode: 0o755 })
  harnesses.setPath({ id: 'pi', path: fake })
  return record.id
}

const rowOf = (workspace, id) =>
  chats.list({ workspace }).find((entry) => entry.id === id) || null

test('a thread created with its question is working before the turn starts', { skip: !POSIX }, async (t) => {
  const workspace = setup('starting')
  t.after(() => chats.closeAll())
  const thread = await chats.create({
    workspace,
    entity: 'slow-agent',
    harness: 'pi',
    message: 'Take your time.',
  })
  /* the same tick the create returned: no harness is up yet */
  assert.equal(chats.activeCount(), 0)
  assert.equal(rowOf(workspace, thread.id)?.working, true)

  /* ...and a Stop there is a decision, not "not running" */
  assert.equal(chats.cancel({ workspace, id: thread.id }).canceled, true)
  for (let i = 0; i < 100; i += 1) {
    const last = chats.read({ workspace, id: thread.id })?.messages.at(-1)
    if (last?.who === 'sys') break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const last = chats.read({ workspace, id: thread.id }).messages.at(-1)
  assert.equal(last.text, 'Stopped by you.')
  assert.equal(rowOf(workspace, thread.id)?.working, false, 'a stopped first turn is not live')
})

test('a thread created with no question is not working', { skip: !POSIX }, async (t) => {
  const workspace = setup('quiet')
  t.after(() => chats.closeAll())
  const thread = await chats.create({ workspace, entity: 'slow-agent', harness: 'pi' })
  assert.equal(rowOf(workspace, thread.id)?.working, false)
})
