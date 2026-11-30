/**
 * What a chat turn is allowed to touch, and what it has to show for it.
 *
 * Two failures paid for this file, both from the same machine:
 *
 *  1. a turn that could not reach a connector went looking for the numbers itself —
 *     `~/Documents/<another app>/reports`, then that app's Electron userData cache,
 *     then its token file. The base directory was the person's home, with a shell. It
 *     is now a scratch directory per thread: nothing to find.
 *  2. the timeline could not answer "connector or filesystem?" without someone reading
 *     the transcript. The turn now records the receipt: which connectors answered, and
 *     which absolute paths outside its directory it touched.
 *
 * The stand-in is a POSIX shell script, so this is POSIX-only.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-turn-scope-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const harnesses = require('../../electron/harness-store.cjs')

const POSIX = process.platform !== 'win32'

/** A harness that answers, and writes down where it ran, what it was told and what it got. */
function standIn(root) {
  const fake = path.join(root, 'recording-pi')
  fs.writeFileSync(
    fake,
    `#!/bin/sh
pwd > "${root}/pwd.txt"
printf '%s\\n' "$@" > "${root}/argv.txt"
cat > "${root}/prompt.txt"
printf '%s\\n' '${JSON.stringify({
  type: 'message_update',
  assistantMessageEvent: { type: 'text_delta', delta: 'ok' },
 })}'
exit 0
`,
    { mode: 0o755 },
  )
  return fake
}

test('a turn with no base directory works in an empty scratch one', { skip: !POSIX }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-turn-'))
  const record = workspaces.create({ label: 'turn-scope' })
  const workspace = record.id
  entities.scaffold({ workspace, name: 'designer', harness: 'pi' })
  harnesses.setPath({ id: 'pi', path: standIn(root) })

  const thread = await chats.create({ workspace, entity: 'designer', harness: 'pi' })
  t.after(() => chats.closeAll())

  const updated = await chats.send({
    workspace,
    id: thread.id,
    text: 'what do u know about my youtube channel SCOPE?',
  })

  /* 1. The directory is the thread's own, under the workspace — not `$HOME`. */
  const where = fs.realpathSync(fs.readFileSync(path.join(root, 'pwd.txt'), 'utf8').trim())
  /* macOS answers `/private/var/...` for a `/var/...` path, so both sides are resolved */
  const expected = fs.realpathSync(path.join(PROFILE, 'workspaces', workspace, '.work', thread.id))
  assert.equal(where, expected)
  assert.equal(fs.existsSync(expected), true)

  /* 2. It was told so, once, in the instructions — not only in the prompt. */
  const argv = fs.readFileSync(path.join(root, 'argv.txt'), 'utf8')
  assert.match(argv, /empty scratch directory/)
  assert.match(argv, /never go looking on disk/)

  /* 3. The read the words asked for reached the prompt, with its failure named. */
  const prompt = fs.readFileSync(path.join(root, 'prompt.txt'), 'utf8')
  assert.match(prompt, /^- YouTube Studio: not read/m)
  assert.match(prompt, /which one is missing and stop there|never go looking/i)

  /* 4. And the turn says so on the record, so the timeline need not be read. */
  const answer = updated.messages[updated.messages.length - 1]
  assert.equal(answer.execution.connectors[0].id, 'youtube-studio')
  assert.equal(answer.execution.connectors[0].rows, 0)
  assert.match(answer.execution.connectors[0].note, /account/i)
  /* nothing outside the scratch directory was touched, so no receipt for it */
  assert.equal(answer.execution.explored, undefined)
})
