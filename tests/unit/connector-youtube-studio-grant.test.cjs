/**
 * One Google login, several channel grants.
 *
 * A YouTube consent signs in **as a channel** — `channels.list?mine=true` answers
 * that one and no other — so a login that manages three channels needs three
 * consents. Before this, the second consent overwrote the first: one email, one
 * `localpart`, one token, and the brand account people actually came for was gone.
 *
 * The fix is a key with a channel on the end (`<connector>:<localpart>#<channel>`)
 * plus the same channel recorded on the account row. Both halves are asserted here,
 * on a scratch `ENTITY_HOME`, with no network and no listener.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

/* Before the stores are required: they resolve their root at load time, and a test
   must never write the developer's real `~/.entity`. */
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-grant-'))
process.env.ENTITY_HOME = ROOT

const secrets = require('../../electron/oauth-secrets.cjs')
const accounts = require('../../electron/oauth-accounts.cjs')

const CONNECTOR = 'youtube-studio'
const LOCAL = 'avery'
const PERSONAL = 'UCI1uulkvet06Mm3wfpQvpLg'
const BRAND = 'UCPhE_HjAgAB6nDN4qT0DXuQ'

const token = (refreshToken, channel = '') => ({
  connector: CONNECTOR,
  localpart: LOCAL,
  channel,
  provider: 'google',
  refreshToken,
  scopes: ['yt-analytics.readonly'],
})

test('two consents, two grants: the second never replaces the first', () => {
  secrets.forgetToken({ connector: CONNECTOR, localpart: LOCAL })
  secrets.putToken(token('refresh-personal', PERSONAL))
  secrets.putToken(token('refresh-brand', BRAND))

  assert.equal(secrets.tokenFor({ connector: CONNECTOR, localpart: LOCAL, channel: PERSONAL }).refreshToken, 'refresh-personal')
  assert.equal(secrets.tokenFor({ connector: CONNECTOR, localpart: LOCAL, channel: BRAND }).refreshToken, 'refresh-brand')
  assert.equal(secrets.tokensFor({ connector: CONNECTOR, localpart: LOCAL }).length, 2)
})

test('a caller that names no channel still gets one of the account’s grants', () => {
  /* Every existing caller — the roster, `Test all accounts`, another connector
     reading the same login — asks for "this account" and must keep working. */
  const held = secrets.tokenFor({ connector: CONNECTOR, localpart: LOCAL })
  assert.ok(held?.refreshToken, 'an account with only channel grants must still answer')
  assert.ok(['refresh-personal', 'refresh-brand'].includes(held.refreshToken))
})

test('a channel with no grant of its own falls back to the account’s current one', () => {
  /* A channel named by hand has never been signed in as. The read uses the account
     token and Google answers 403 there — which is a refusal to report, not a crash. */
  const held = secrets.tokenFor({ connector: CONNECTOR, localpart: LOCAL, channel: 'UCnobodyaaaaaaaaaaaaaaaaa' })
  assert.ok(held?.refreshToken)
})

test('removing the account takes every grant with it', () => {
  secrets.forgetToken({ connector: CONNECTOR, localpart: LOCAL })
  assert.equal(secrets.tokenFor({ connector: CONNECTOR, localpart: LOCAL }), null)
  assert.equal(secrets.tokensFor({ connector: CONNECTOR, localpart: LOCAL }).length, 0)
})

/* ── the row ─────────────────────────────────────────────────────────── */

test('a granted channel is remembered as a grant, a hand-added one is not', () => {
  const file = path.join(ROOT, 'oauth-accounts.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      schema: 1,
      accounts: {
        [CONNECTOR]: [
          {
            email: 'avery@example.test',
            localpart: LOCAL,
            scopes: ['yt-analytics.readonly'],
            status: 'connected',
            addedAt: '2026-01-01T00:00:00.000Z',
            channels: [
              { id: PERSONAL, title: 'Avery', handle: '@avery', addedAt: '2026-01-01T00:00:00.000Z', grant: true },
              { id: BRAND, title: 'Acme Studio', addedAt: '2026-01-02T00:00:00.000Z' },
            ],
          },
        ],
      },
    }),
  )

  const row = accounts.list()[CONNECTOR][0]
  assert.deepEqual(
    row.channels.map((entry) => [entry.id, entry.grant === true]),
    [
      [PERSONAL, true],
      [BRAND, false],
    ],
  )
  /* The file round-trips: `grant` is part of what the store keeps, so reopening the
     app does not silently demote a consent to "added by hand". */
  assert.match(fs.readFileSync(file, 'utf8'), /"grant":true/)
})

test('adding a channel is idempotent and refuses past the cap with a sentence', () => {
  const before = accounts.list()[CONNECTOR][0].channels.length
  const same = accounts.addChannel({
    connector: CONNECTOR,
    account: LOCAL,
    channel: { id: BRAND, title: 'Acme Studio' },
  })
  assert.equal(same.channels.length, before, 'the same id twice is one binding')

  for (let index = 0; index < 18; index += 1) {
    accounts.addChannel({
      connector: CONNECTOR,
      account: LOCAL,
      channel: { id: `UCfiller${String(index).padStart(14, '0')}`.slice(0, 24) },
    })
  }
  assert.equal(accounts.list()[CONNECTOR][0].channels.length, 20)
  assert.throws(
    () => accounts.addChannel({ connector: CONNECTOR, account: LOCAL, channel: { id: 'UConemoreaaaaaaaaaaaaaaaa' } }),
    /already carries 20 channels/,
  )

  /* Removing is a filter, not a truncation: the row and its token stay. */
  const after = accounts.removeChannel({ connector: CONNECTOR, account: LOCAL, channel: BRAND })
  assert.equal(after.channels.length, 19)
  assert.ok(!after.channels.some((entry) => entry.id === BRAND))
})
