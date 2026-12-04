/**
 * Deleting an automation, and the one edit that used to have no door: the prompt.
 *
 * The two refusals this pins are the ones a person can actually hit: a delete
 * that names a record the workspace does not have, and an edit that would leave
 * an automation with nothing to run. It also checks that the webhook token goes
 * with the record — a sender still holding the old URL must not start a turn that
 * no longer exists.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-delete-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')

const seed = () => {
  const workspace = workspaces.create({ label: `automation-${Math.random().toString(36).slice(2, 8)}` })
  const answer = automations.create({
    workspace: workspace.id,
    automation: {
      name: 'Morning brief',
      entity: 'chief-of-staff',
      prompt: 'Summarise what moved since yesterday.',
      trigger: { kind: 'webhook', events: ['push'] },
    },
  })
  const record = answer.automations[0]
  const tokenFile = path.join(workspaces.workspaceDir(workspace.id), automations.TOKEN_FILE)
  return { workspace, record, tokenFile }
}

const tokensOf = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).tokens

test('deleting an automation removes the record and its webhook token', () => {
  const { workspace, record, tokenFile } = seed()
  assert.ok(tokensOf(tokenFile)[record.id], 'the seed wrote a token')

  const answer = automations.remove({ workspace: workspace.id, id: record.id })

  assert.deepEqual(answer.automations, [])
  const tokens = tokensOf(tokenFile)
  assert.equal(tokens[record.id], undefined, 'a sender holding the old URL has nothing to reach')
})

test('deleting a record that is not there names the refusal', () => {
  const { workspace } = seed()
  assert.throws(
    () => automations.remove({ workspace: workspace.id, id: 'aut_missing' }),
    (error) => error.code === 'not_found' && /Nothing was changed/.test(error.message),
  )
})

test('the prompt is editable after the fact, and an empty one is refused', () => {
  const { workspace, record } = seed()

  const updated = automations.update({
    workspace: workspace.id,
    id: record.id,
    patch: { prompt: 'Write the two-minute brief.' },
  })
  assert.equal(updated.automations[0].prompt, 'Write the two-minute brief.')

  assert.throws(
    () => automations.update({ workspace: workspace.id, id: record.id, patch: { prompt: '   ' } }),
    (error) => error.code === 'invalid' && /needs a prompt/.test(error.message),
  )
})
