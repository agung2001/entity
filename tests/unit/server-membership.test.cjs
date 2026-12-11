/**
 * Who a roster names — the shared server's membership rule.
 *
 * The roster keys a person by **email**. It cannot key them by the display name
 * on the account: `auth.update` lets any signed-in account rename itself, so a
 * name match would let a member type the owner's name into their profile and be
 * read as the owner of a workspace they were never added to. That was live on a
 * deployed server — a `member` renamed to the owner's name returned `owner` for
 * a workspace whose roster did not mention them — and this file is the register
 * of it.
 *
 * A server-wide owner/admin still reaches every workspace; that is what an
 * administrator is for, and it is a role an administrator sets, not a name a
 * person sets on themselves.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

/* `workspace-store` resolves ROOT at require time; the server reads it for the
   workspace list, so point it at a scratch profile before anything loads. */
process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-server-members-'))

const sync = require('../../server/sync.cjs')

const SCOPE_SHELF = {
  id: 'scope-shelf',
  owner: { name: 'Ada', email: 'ada@example.test' },
  members: [{ name: 'Ada', email: 'ada@example.test', role: 'owner' }],
}

const DEMO = {
  id: 'demo-workspace',
  owner: { name: 'Ada', email: 'ada@example.test' },
  members: [
    { name: 'Ada', email: 'ada@example.test', role: 'owner' },
    { name: 'Blake', email: 'blake@example.test', role: 'admin' },
    { name: 'Casey', email: 'casey@example.test', role: 'member' },
  ],
}

const account = (email, extra = {}) => ({
  email,
  username: email.split('@')[0],
  name: email.split('@')[0],
  role: 'member',
  ...extra,
})

test('the roster names an account by email, case-insensitively', () => {
  assert.equal(sync.roleFor(DEMO, account('ada@example.test')), 'owner')
  assert.equal(sync.roleFor(DEMO, account('BLAKE@example.test')), 'admin')
  assert.equal(sync.roleFor(DEMO, account('casey@example.test')), 'member')
  assert.equal(sync.roleFor(DEMO, account('stranger@example.test')), '')
})

test('renaming the account into the owner’s display name is not a way in', () => {
  const renamed = account('blake@example.test', { username: 'Ada', name: 'Ada' })
  assert.equal(sync.roleFor(SCOPE_SHELF, renamed), '', 'not a member, whatever the name says')
  assert.equal(sync.roleFor(DEMO, renamed), 'admin', 'still exactly the role his email carries')
})

test('a name-only roster row is a note, never a grant', () => {
  const nameOnly = {
    id: 'shelf',
    owner: { name: 'Ada' },
    members: [{ name: 'Blake', role: 'admin' }],
  }
  assert.equal(sync.roleFor(nameOnly, account('blake@example.test', { username: 'Blake', name: 'Blake' })), '')
  assert.equal(sync.roleFor(nameOnly, account('ada@example.test', { username: 'Ada', name: 'Ada' })), '')
})

test('a server administrator reaches every workspace, by the role an administrator set', () => {
  assert.equal(sync.roleFor(SCOPE_SHELF, account('new@example.test', { role: 'admin' })), 'admin')
  assert.equal(sync.roleFor(SCOPE_SHELF, account('new@example.test', { role: 'owner' })), 'owner')
  /* the workspace picker uses the same rule, so a workspace he may not open is
     not even offered */
  const listed = sync.filterList([SCOPE_SHELF, DEMO], account('blake@example.test'))
  assert.deepEqual(listed.map((record) => record.id), ['demo-workspace'])
})
