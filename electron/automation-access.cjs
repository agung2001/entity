/**
 * Who may do what to an automation (ENTITY-108) — decided in the main process,
 * from the account it already trusts, never from a name or role the window sent.
 *
 * A **personal** record belongs to the machine it lives on: it never leaves it,
 * so whoever can open the app can change it, exactly as before.
 *
 * A **shared** record is the workspace's, and four rights split it:
 *
 *   read        every member — the record, its prompt, its run summaries
 *   run         every member — `Run now`, with their own credentials
 *   edit        the record's owner, and the workspace's owners and admins —
 *               every write: fields, Pause/Resume, Archive, Delete, deleting a
 *               run, the Dispatch settings and the Outbox's buttons
 *   token       the record's owner only — the webhook URL is a credential
 *
 * The same table answers three callers: the call table's verbs (`guard`), the
 * page's controls (`decorate` puts `can` on every row, so a member never sees a
 * button the main process would refuse), and the shared server's sync route
 * (`syncWriteAllowed`), so a file edited by hand on a laptop cannot do what the
 * window may not.
 */

const ROLES = ['owner', 'admin', 'member']

const lower = (value) => String(value || '').trim().toLowerCase()
const hostKey = (value) => lower(value).replace(/\.local$/i, '')

/**
 * The account's role in one workspace: `owner` · `admin` · `member`, or '' for an
 * account the roster does not name. The rule `server/sync.cjs` reads (`roleFor`),
 * plus the desktop's case: a profile with no account is the machine's one person,
 * and a workspace with no roster at all is that person's.
 */
function roleOf(workspace, user, { host = false } = {}) {
  if (!user) return 'owner'
  /* on the shared server, a server-wide administrator may open every workspace —
     that is what one is for. A desktop account's own `role` is its machine's, not
     a workspace's, so it is not read there. */
  if (host && (user.role === 'owner' || user.role === 'admin')) return user.role
  const mail = lower(user.email)
  const owner = workspace?.owner
  const members = Array.isArray(workspace?.members) ? workspace.members : []
  /* a workspace with no roster at all is its one person’s */
  if (!owner && !members.length) return 'owner'
  /* Email is the only identity a roster may match. A display name is
     self-editable, so matching it let an account rename itself into the owner's
     row — the hole `server/sync.cjs` (`roleFor`) was fixed for. */
  if (!mail) return ''
  if (owner?.email && lower(owner.email) === mail) return 'owner'
  for (const member of members) {
    if (member.email && lower(member.email) === mail) {
      return ROLES.includes(member.role) ? member.role : 'member'
    }
  }
  /* signed in on a machine whose roster has not caught up: a member, never an admin */
  return 'member'
}

/** The account as the rules read it: a name, an email, a role in this workspace. */
function actorOf(workspace, user, { host = false } = {}) {
  return {
    name: String(user?.name || user?.username || (user?.email ? String(user.email).split('@')[0] : '') || ''),
    email: String(user?.email || ''),
    role: roleOf(workspace, user, { host }),
  }
}

/**
 * Is this account the record's owner?
 *
 * An email decides. The name is a fallback for a profile with no account of its
 * own (the machine's one person) and for a record stamped before the email was;
 * a signed-in account's name is never enough, because it can rename itself into
 * someone else's record.
 */
function owns(record, actor) {
  const owner = record?.owner
  if (owner?.email) return Boolean(actor?.email) && lower(owner.email) === lower(actor.email)
  if (actor?.email) return false
  const name = lower(owner?.name || record?.createdBy)
  return Boolean(name) && name === lower(actor?.name)
}

const isAdmin = (actor) => actor?.role === 'owner' || actor?.role === 'admin'
const shared = (record) => record?.scope === 'shared'

/** The four rights, for one record and one account. */
function rightsOf(record, actor) {
  if (!shared(record)) return { read: true, run: true, edit: true, token: true }
  const member = Boolean(actor?.role)
  return {
    read: member,
    run: member,
    edit: member && (owns(record, actor) || isAdmin(actor)),
    /* the URL is a credential: only the person who made it holds it */
    token: member && owns(record, actor),
  }
}

/* Which right each verb needs. A verb not here is a read. */
const NEEDS = {
  'automations.update': 'edit',
  'automations.status': 'edit',
  'automations.delete': 'edit',
  'automations.rotate': 'token',
  'automations.token': 'token',
  'automations.deleteRun': 'edit',
  'automations.clearFailedRuns': 'edit',
  'automations.dispatch': 'edit',
  'automations.reviewLoopSet': 'edit',
  'automations.reviewAct': 'edit',
  'automations.reviewOpen': 'edit',
  'automations.editDraft': 'edit',
  'automations.publishDraft': 'edit',
  'automations.discardDraft': 'edit',
  'automations.ran': 'run',
}

/** The record a verb's arguments name — `id` for the record verbs, `automation` for the rest. */
const recordIdOf = (args = {}) => String(args.id || args.automation || '')

function refusal(message) {
  const error = new Error(`${message} Nothing was changed.`)
  error.code = 'forbidden'
  return error
}

/**
 * Refuse a verb the account may not use on this record — before anything is
 * written. `records` is the store's read; a record it does not hold is the
 * store's own `not_found` to answer, so this lets it through.
 */
function guard(fn, args, { records = [], actor } = {}) {
  const need = NEEDS[fn]
  if (!need) return
  const record = records.find((entry) => entry.id === recordIdOf(args))
  if (!record || !shared(record)) return
  if (rightsOf(record, actor)[need]) return
  if (need === 'token') throw refusal(`Only ${record.owner?.name || 'the person who made it'} can see or rotate the webhook token of “${record.name}”.`)
  if (need === 'run') throw refusal('Only a member of this workspace can run a shared automation.')
  throw refusal(`“${record.name}” is a workspace automation: only ${record.owner?.name || 'its owner'} or a workspace admin can change it.`)
}

/**
 * The answer a read or a write gives, with what this account may do on each row
 * and where each one fires. `host` is this process being the shared server;
 * `connected` is this workspace having a shared server connection on this machine.
 */
function decorate(answer, { actor, host = false, connected = false, machine = '' } = {}) {
  const firesOn = (record) => {
    if (!shared(record)) return 'here'
    if (host) return 'here'
    if (connected) return 'server'
    /* no shared server: only the machine the owner named fires it */
    const named = hostKey(record.runnerMachine)
    if (!named) return 'nowhere'
    return named === hostKey(machine) ? 'here' : 'named'
  }
  return {
    ...answer,
    actor: { name: actor?.name || '', role: actor?.role || '' },
    sharedServer: { here: Boolean(host), connected: Boolean(host || connected) },
    automations: (answer?.automations || []).map((record) => ({
      ...record,
      can: rightsOf(record, actor),
      firesOn: firesOn(record),
    })),
  }
}

/*
 * The shared server's sync route: what a member's push may change under
 * `automations/`. A push is a file, not a verb, so the same rights are read off
 * the paths — the window's refusal is not the only door.
 *
 *   automations/<id>.json               edit (owner/admin), or a new file owned by the pusher
 *   automations/<id>/firing.json        nobody but the server itself — it is the one runner
 *   automations/<id>/runs/<runId>.json  any member — a summary of a run they ran
 */
function syncWriteAllowed({ rel, role, user, current = null, incoming = null, definition = null, deleting = false } = {}) {
  const parts = String(rel || '').split('/')
  if (parts[0] !== 'automations') return true
  const actor = { name: String(user?.username || user?.name || ''), email: String(user?.email || ''), role }
  if (parts.length === 2) {
    const before = parseDefinition(current)
    if (before) return rightsOf(before, actor).edit
    if (deleting) return isAdmin(actor)
    /* a new shared record: it must name the account that pushed it as its owner */
    const after = parseDefinition(incoming)
    return Boolean(after) && (owns(after, actor) || isAdmin(actor))
  }
  if (parts.length === 3 && parts[2] === 'firing.json') return false
  if (parts.length === 4 && parts[2] === 'runs') {
    if (!role) return false
    /* a summary goes with a deleted run, which is an edit of the record */
    if (deleting) {
      const record = parseDefinition(definition)
      return isAdmin(actor) || (Boolean(record) && owns(record, actor))
    }
    return true
  }
  return isAdmin(actor)
}

function parseDefinition(buffer) {
  if (!buffer) return null
  try {
    const raw = JSON.parse(Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer))
    const record = raw?.automation
    return record && typeof record === 'object' ? { ...record, scope: 'shared' } : null
  } catch {
    return null
  }
}

module.exports = { roleOf, actorOf, owns, rightsOf, guard, decorate, syncWriteAllowed, NEEDS }
