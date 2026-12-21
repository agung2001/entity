/**
 * Who may do what to a shared automation (ENTITY-108), and what travels.
 *
 * - **a member editing the team's record.** Owner and workspace admins edit,
 *   pause and delete; any member reads and runs; only the owner holds the webhook
 *   token. Decided from the account the main process trusts, in the call table and
 *   again on the shared server's sync route — a file edited by hand on a laptop is
 *   not a way around the window's refusal.
 * - **a secret on the wire.** The sync carries `automations/` — shared records,
 *   the server's receipts, run summaries — and never `automations.json` (personal
 *   rows), the token file or a run log.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const access = require('../../electron/automation-access.cjs')
const manifest = require('../../electron/remote-manifest.cjs')

const WORKSPACE = {
  owner: { name: 'Ada', email: 'ada@example.test' },
  members: [
    { name: 'Ada', email: 'ada@example.test', role: 'owner' },
    { name: 'Blake', email: 'blake@example.test', role: 'admin' },
    { name: 'Casey', email: 'casey@example.test', role: 'member' },
    { name: 'Avery', email: 'avery@example.test', role: 'member' },
  ],
}
const actor = (email, extra = {}) => access.actorOf(WORKSPACE, { email, username: email.split('@')[0], ...extra })
const OWNER = actor('avery@example.test')
const ADMIN = actor('blake@example.test')
const MEMBER = actor('casey@example.test')

const SHARED = { id: 'aut_team01', name: 'Weekly KPIs', scope: 'shared', owner: { name: 'Avery', email: 'avery@example.test' } }
const PERSONAL = { id: 'aut_mine01', name: 'Mine', scope: 'personal' }

test('roles come from the roster, and a desktop account is never a server admin by its own role', () => {
  assert.equal(access.roleOf(WORKSPACE, { email: 'ada@example.test' }), 'owner')
  assert.equal(access.roleOf(WORKSPACE, { email: 'BLAKE@example.test' }), 'admin')
  assert.equal(access.roleOf(WORKSPACE, { email: 'casey@example.test' }), 'member')
  assert.equal(access.roleOf(WORKSPACE, { email: 'stranger@example.test', role: 'owner' }), 'member')
  assert.equal(access.roleOf(WORKSPACE, { email: 'stranger@example.test', role: 'admin' }, { host: true }), 'admin', 'a server administrator')
  assert.equal(access.roleOf({}, { email: 'solo@example.test' }), 'owner', 'a workspace with no roster is its one person’s')
  assert.equal(access.roleOf(WORKSPACE, null), 'owner', 'a profile with no account is the machine’s person')
})

test('owner and admins edit, every member reads and runs, only the owner holds the token', () => {
  assert.deepEqual(access.rightsOf(SHARED, OWNER), { read: true, run: true, edit: true, token: true })
  assert.deepEqual(access.rightsOf(SHARED, ADMIN), { read: true, run: true, edit: true, token: false })
  assert.deepEqual(access.rightsOf(SHARED, MEMBER), { read: true, run: true, edit: false, token: false })
  assert.deepEqual(access.rightsOf(PERSONAL, MEMBER), { read: true, run: true, edit: true, token: true }, 'a personal record is the machine’s')
})

test('the call table refuses a member’s write before anything is written', () => {
  const records = [SHARED, PERSONAL]
  for (const fn of [
    'automations.update',
    'automations.status',
    'automations.delete',
    'automations.deleteRun',
    'automations.clearFailedRuns',
    'automations.dispatch',
    'automations.publishDraft',
  ]) {
    assert.throws(
      () => access.guard(fn, { id: SHARED.id, automation: SHARED.id }, { records, actor: MEMBER }),
      (error) => error.code === 'forbidden' && /Nothing was changed/.test(error.message),
      fn,
    )
    assert.doesNotThrow(() => access.guard(fn, { id: SHARED.id, automation: SHARED.id }, { records, actor: ADMIN }), fn)
  }
  assert.doesNotThrow(() => access.guard('automations.enableLocal', { id: SHARED.id }, { records, actor: MEMBER }), 'any member enables a local runner')
  assert.throws(() => access.guard('automations.assign', { id: SHARED.id }, { records, actor: MEMBER }), (error) => error.code === 'forbidden')
  assert.doesNotThrow(() => access.guard('automations.assign', { id: SHARED.id }, { records, actor: ADMIN }), 'an admin assigns')
  assert.doesNotThrow(() => access.guard('automations.read', {}, { records, actor: MEMBER }))
  assert.throws(() => access.guard('automations.token', { id: SHARED.id }, { records, actor: ADMIN }), /webhook token/)
  assert.throws(() => access.guard('automations.rotate', { id: SHARED.id }, { records, actor: MEMBER }), /webhook token/)
  assert.doesNotThrow(() => access.guard('automations.token', { id: SHARED.id }, { records, actor: OWNER }))
  assert.doesNotThrow(() => access.guard('automations.update', { id: PERSONAL.id }, { records, actor: MEMBER }))
})

test('a display name is not an identity: it is editable, so it grants nothing', () => {
  const NAME_ONLY = {
    owner: { name: 'Ada' },
    members: [
      { name: 'Ada', role: 'owner' },
      { name: 'Blake', role: 'admin' },
      { name: 'Casey', email: 'casey@example.test', role: 'member' },
    ],
  }
  /* the account renames itself into the owner's row — still not a member */
  assert.equal(access.roleOf(NAME_ONLY, { email: 'stranger@example.test', username: 'Ada', name: 'Ada' }), 'member')
  assert.equal(access.roleOf(NAME_ONLY, { email: 'stranger@example.test', username: 'Blake', name: 'Blake' }), 'member')
  /* an email still decides, and a roster that names nobody grants nobody */
  assert.equal(access.roleOf(NAME_ONLY, { email: 'casey@example.test', username: 'Casey' }), 'member')
  assert.equal(access.roleOf({ owner: { name: 'Ada' }, members: [{ name: 'Ada', role: 'owner' }] }, { email: 'ada@example.test', username: 'Ada' }), 'member')
})

test('a shared record keeps its owner by email, never by the name it was stamped with', () => {
  const LEGACY = { id: 'aut_old01', name: 'Old', scope: 'shared', owner: { name: 'Avery', email: '' }, createdBy: 'Avery' }
  const renamed = access.actorOf(WORKSPACE, { email: 'casey@example.test', username: 'Avery', name: 'Avery' })
  assert.equal(access.owns(LEGACY, renamed), false, 'a signed-in account cannot rename itself into an ownerless record')
  assert.equal(access.rightsOf(LEGACY, renamed).token, false)
  /* a profile with no email of its own is the machine’s one person, and keeps the fallback */
  const laptop = { name: 'Avery', email: '', role: 'owner' }
  assert.equal(access.owns(LEGACY, laptop), true)
  assert.equal(access.owns(SHARED, laptop), false, 'the record stamped an email, so that is what decides')
})

test('every row says what this account may do, and where it fires', () => {
  const answer = { automations: [SHARED, PERSONAL], unreadable: [] }
  const laptop = access.decorate(answer, { actor: MEMBER, host: false, connected: true })
  assert.equal(laptop.automations[0].firesOn, 'definition', 'a workspace record is a live definition, not a server job')
  assert.equal(laptop.automations[0].can.edit, false)
  assert.equal(laptop.automations[1].firesOn, 'here')
  assert.equal(laptop.actor.email, 'casey@example.test', 'the actor carries the email for assignment/runner state')
  assert.equal(access.decorate(answer, { actor: MEMBER, host: true }).automations[0].firesOn, 'definition')
})

test('the shared server’s sync route applies the same rights to a pushed file', () => {
  const definition = Buffer.from(JSON.stringify({ schema: 1, automation: SHARED }))
  const user = (email) => ({ email, username: email.split('@')[0] })
  const rel = `automations/${SHARED.id}.json`
  assert.equal(access.syncWriteAllowed({ rel, role: 'member', user: user('casey@example.test'), current: definition, incoming: definition }), false)
  assert.equal(access.syncWriteAllowed({ rel, role: 'member', user: user('avery@example.test'), current: definition, incoming: definition }), true)
  assert.equal(access.syncWriteAllowed({ rel, role: 'admin', user: user('blake@example.test'), current: definition, incoming: definition }), true)
  /* a new shared record must name the account that pushed it */
  assert.equal(access.syncWriteAllowed({ rel, role: 'member', user: user('avery@example.test'), incoming: definition }), true)
  assert.equal(access.syncWriteAllowed({ rel, role: 'member', user: user('casey@example.test'), incoming: definition }), false)
  /* only the definition (including assignment metadata) travels under automations/ */
  assert.equal(access.syncWriteAllowed({ rel: `automations/${SHARED.id}/firing.json`, role: 'owner', user: user('ada@example.test') }), false)
  const summary = `automations/${SHARED.id}/runs/run_1.json`
  assert.equal(access.syncWriteAllowed({ rel: summary, role: 'member', user: user('casey@example.test') }), false)
  assert.equal(access.syncWriteAllowed({ rel: summary, role: 'owner', user: user('ada@example.test') }), false)
  assert.equal(access.syncWriteAllowed({ rel: 'entities/ada.md', role: 'member', user: user('casey@example.test') }), true, 'other scopes are not this rule’s')
})

test('shared rows travel with the workspace; personal rows, tokens and run logs never do', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-shared-sync-'))
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), body)
  }
  write('automations.json', JSON.stringify({ schema: 1, automations: [PERSONAL] }))
  write('automations.tokens.json', JSON.stringify({ schema: 1, tokens: { [SHARED.id]: 'whk_secret' } }))
  write('runs/run_1.jsonl', '{}\n')
  write(`automations/${SHARED.id}.json`, JSON.stringify({ schema: 1, automation: SHARED }))
  write(`automations/${SHARED.id}/firing.json`, '{}')
  write(`automations/${SHARED.id}/runs/run_1.json`, '{}')
  write(`automations/.${SHARED.id}.json.123.tmp`, '{}')
  try {
    const built = await manifest.buildManifest(root, {})
    const paths = built.files.map((entry) => entry.path).filter((rel) => !manifest.isVirtual(rel))
    assert.deepEqual(paths.sort(), [`automations/${SHARED.id}.json`], 'only the workspace definition travels; nested runtime files do not')
    assert.ok(built.scopes.includes('automations'), 'the manifest advertises the scope')
    for (const body of built.files.map((entry) => entry.path)) assert.ok(!/tokens|whk_/.test(body))
    assert.equal(manifest.safeRel('automations.json'), null)
    assert.equal(manifest.safeRel('automations.tokens.json'), null)
    assert.equal(manifest.safeRel(`automations/${SHARED.id}.json`), `automations/${SHARED.id}.json`)
    assert.equal(manifest.safeRel('automations/.x.tmp'), null)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a server that does not walk automations/ is never pushed to or pulled from there', () => {
  assert.equal(manifest.unsupportedScope('automations/aut_x.json', ['entities', 'artifacts', 'skills']), 'automations')
  assert.equal(manifest.unsupportedScope('automations/aut_x.json', undefined), 'automations')
  assert.equal(manifest.unsupportedScope('automations/aut_x.json', manifest.SCOPES), '')
  assert.equal(manifest.unsupportedScope('skills/a/SKILL.md', ['entities']), 'skills')
  assert.equal(manifest.unsupportedScope('entities/ada.md', undefined), '')
})
