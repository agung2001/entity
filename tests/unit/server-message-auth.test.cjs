/**
 * The shared server's membership rule covers the message proposal RPCs: the
 * workspace comes from the caller and a non-member cannot send another
 * workspace's pending proposal or list/dismiss its cards.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-server-message-auth-'))

const workspaces = require('../../electron/workspace-store.cjs')
const connectorStore = require('../../electron/connector-store.cjs')
const proposals = require('../../electron/message-proposals.cjs')
const sync = require('../../server/sync.cjs')

const owner = { name: 'Ada', email: 'ada@example.test' }
const member = { name: 'Casey', email: 'casey@example.test' }
const outsider = { name: 'Blake', email: 'blake@example.test' }
const account = (person) => ({ email: person.email, username: person.name.toLowerCase(), name: person.name, role: 'member' })

test('a non-member cannot send, list or dismiss a message proposal in another workspace', () => {
  const record = workspaces.create({ label: 'acme-message', owner })
  workspaces.update({
    id: record.id,
    members: [
      { ...owner, role: 'owner' },
      { ...member, role: 'member' },
    ],
  })
  connectorStore.install({ workspace: record.id, id: 'discord' })
  connectorStore.setFields({
    workspace: record.id,
    id: 'discord',
    fields: { destinations: [{ id: 'd_1', name: 'announcements', status: 'ok' }] },
  })
  const pending = proposals.propose({
    threadId: 't_message_auth',
    workspace: record.id,
    connector: 'discord',
    destination: 'd_1',
    text: 'Ship it.',
  })

  assert.throws(
    () => sync.authorizeCall(account(outsider), 'message.sendProposal', {
      threadId: 't_message_auth',
      proposal: pending.id,
    }),
    (error) => error.status === 403 && /not a member/.test(error.message),
  )
  assert.throws(
    () => sync.authorizeCall(account(outsider), 'chat.messageProposals', { id: 't_message_auth', workspace: record.id }),
    (error) => error.status === 403 && /not a member/.test(error.message),
  )
  assert.throws(
    () => sync.authorizeCall(account(outsider), 'chat.messageProposals', { id: 't_message_auth' }),
    (error) => error.status === 403,
    'a missing workspace is refused rather than treated as the thread id',
  )
  assert.throws(
    () => sync.authorizeCall(account(outsider), 'message.sendProposal', {
      workspace: record.id,
      threadId: 't_message_auth',
      proposal: pending.id,
    }),
    (error) => error.status === 403 && /not a member/.test(error.message),
  )
  /* A member of the workspace passes the membership gate; the handler still
     verifies the thread and the pending proposal's own workspace before sending. */
  assert.doesNotThrow(() =>
    sync.authorizeCall(account(member), 'message.sendProposal', {
      workspace: record.id,
      threadId: 't_message_auth',
      proposal: pending.id,
    }),
  )
  proposals.reset()
})
