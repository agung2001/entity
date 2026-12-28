/**
 * Google Calendar's sentence read (`routing.read`), against a stubbed Google.
 *
 * ENTITY-153: a sentence read handed the model the full dashboard payload through
 * `connector-digest`, which sliced the JSON string at 7 000 characters — mid-event,
 * invalid JSON, and every event after the cut unreadable — while the 10-minute cache
 * was served stale to a one-shot read that has no background refresh.
 *
 * What this file pins:
 *
 *  1. The sentence read emits a compact, valid event list inside the prompt budget,
 *     and announces `truncated` / `nextPage` only when more events exist.
 *  2. Paging is deterministic and gap-free: every event in the window is reachable,
 *     no event appears on two pages, and a week that fits is never truncated.
 *  3. "today" / "tomorrow" (and `hari ini` / `besok`) narrow to that local day.
 *  4. No account, a refused token, or an empty window are sentences — not empty lists.
 *  5. A stale cached answer is re-read live once; only a failed live read falls back
 *     to the stale answer, still marked stale.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

/* `calendar-dashboard.json` lives under ENTITY_HOME, resolved at load time. */
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-gcal-routing-'))
process.env.ENTITY_HOME = HOME

const oauthAccounts = require('../../electron/oauth-accounts.cjs')
const dashboard = require('../../electron/connectors/google-calendar/dashboard.cjs')
const registry = require('../../electron/connectors/registry.cjs')

const REAL_FETCH = globalThis.fetch
const REAL_CONNECTED = oauthAccounts.connectedAccounts
const REAL_TOKEN = oauthAccounts.accessTokenFor

const CACHE_FILE = path.join(HOME, 'calendar-dashboard.json')
const NOW = new Date('2026-12-07T14:17:46.520Z')
const DAY = 86_400_000

const dayKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

function compactEvent(i, base = NOW) {
  const start = new Date(base.getTime() + (i % 7) * DAY + (i % 9) * 3_600_000 + 30 * 60_000)
  const end = new Date(start.getTime() + 3_600_000)
  return {
    id: `evt-${i}`,
    title: `Planning ${i}`,
    start: start.toISOString(),
    end: end.toISOString(),
    allDay: false,
    calendar: 'avery@example.test',
    where: 'Google Meet',
    whereUrl: 'https://meet.google.com/aaa-bbbb-ccc',
    response: 'needs reply',
    people: 4,
    url: `https://www.google.com/calendar/event?eid=evt${i}`,
    day: dayKey(start),
    /* fields a page needs and a sentence does not — the routing row must drop them */
    attendees: [{ name: 'Avery', email: 'avery@example.test', status: 'needsAction' }],
    minutes: 60,
    kind: 'meeting',
  }
}

function payloadOf(events, { readAt = NOW.toISOString(), cached, stale } = {}) {
  const payload = {
    readAt,
    window: { days: 7, since: NOW.toISOString(), until: new Date(NOW.getTime() + 7 * DAY).toISOString() },
    accounts: { avery: { email: 'avery@example.test', calendars: [], errors: [], refused: null } },
    events,
    errors: [],
  }
  if (cached !== undefined) payload.cached = cached
  if (stale !== undefined) payload.stale = stale
  return payload
}

test.after(() => {
  globalThis.fetch = REAL_FETCH
  oauthAccounts.connectedAccounts = REAL_CONNECTED
  oauthAccounts.accessTokenFor = REAL_TOKEN
  fs.rmSync(HOME, { recursive: true, force: true })
})

test('a large week is a valid compact payload, paged without gaps or overlap', () => {
  const events = Array.from({ length: 60 }, (_, index) => compactEvent(index))
  const payload = payloadOf(events)
  const pages = []
  for (let page = 1; page <= 3; page += 1) {
    const sentence = page === 1 ? "what's on my calendar this week" : `calendar page ${page}`
    const answer = dashboard.routingRows(payload, { sentence, now: NOW })
    assert.equal(answer.rows.length, 1)
    const body = answer.rows[0]
    assert.equal(body.page, page)
    assert.equal(body.total, 60)
    assert.equal(body.shown, body.events.length)
    assert.ok(body.events.length > 0)
    /* parseable JSON, within the modelled 7 600-char budget, never 'by size' */
    const text = JSON.stringify(answer.rows)
    assert.ok(text.length <= dashboard.ROUTING_MAX_CHARS, `page ${page} is ${text.length} chars`)
    assert.equal(JSON.parse(text)[0].page, page)
    assert.equal(text.includes('by size'), false)
    assert.equal(text.includes('"status"'), false)
    if (page < 3) {
      assert.equal(body.nextPage, page + 1)
      assert.match(body.truncated[0], /events \d+–\d+ of 60/)
      assert.match(body.truncated[0], new RegExp(`calendar page ${page + 1}`))
      assert.match(body.hint, new RegExp(`"calendar page ${page + 1}"`))
    } else {
      assert.equal(body.nextPage, undefined)
      assert.equal(body.truncated, undefined)
    }
    pages.push(body.events.map((event) => event.title))
  }
  const flattened = pages.flat()
  assert.equal(flattened.length, 60)
  assert.equal(new Set(flattened).size, 60, 'an event appeared on two pages')
  assert.deepEqual(flattened, events.map((event) => event.title), 'pages skipped or reordered an event')
})

test('a week that fits is returned whole and not marked truncated', () => {
  const events = Array.from({ length: 6 }, (_, index) => compactEvent(index))
  const answer = dashboard.routingRows(payloadOf(events, { cached: true, stale: false }), {
    sentence: "what's on my calendar next week",
    now: NOW,
  })
  const body = answer.rows[0]
  assert.equal(body.total, 6)
  assert.equal(body.shown, 6)
  assert.equal(body.events.length, 6)
  assert.equal(body.truncated, undefined)
  assert.equal(body.nextPage, undefined)
  assert.deepEqual(body.window.from, NOW.toISOString())
  assert.equal(answer.cached, true)
  assert.equal(answer.stale, false)
  /* compact rows keep what a sentence needs, and drop the page-only fields */
  assert.deepEqual(Object.keys(body.events[0]), [
    'title',
    'start',
    'end',
    'calendar',
    'kind',
    'where',
    'whereUrl',
    'response',
    'people',
    'attendees',
    'url',
  ])
})

test('compact rows keep attendee names and the dashboard summary; a day scope omits the week summary', () => {
  const event = {
    ...compactEvent(0),
    kind: 'meeting',
    organiser: 'Avery',
    attendees: [
      { name: 'Avery', email: 'avery@example.test', status: 'accepted', self: true, organiser: true },
      { name: 'Blake', email: 'blake@example.test', status: 'needsAction' },
    ],
  }
  const payload = {
    ...payloadOf([event]),
    tiles: {
      today: 1,
      week: 1,
      hours: 1,
      nextIn: { minutes: 5, title: 'Planning 0', start: event.start },
      needsReply: 1,
      overlaps: 0,
    },
    totals: {
      events: 1,
      busyMinutes: 60,
      meetingMinutes: 60,
      meetingShare: 1,
      longestFocusMinutes: 0,
      longestFocusAt: null,
      longestFocusTitle: '',
      backToBack: 0,
      overlapPairs: 0,
      outOfHoursEvents: 0,
      weekendMinutes: 0,
      busiestDay: null,
      emptyDays: 6,
    },
    kinds: [{ id: 'meeting', label: 'Meetings', minutes: 60, share: 1 }],
  }
  const row = dashboard.routingRows(payload, {
    sentence: "what's on my calendar this week",
    now: NOW,
  }).rows[0]
  assert.equal(row.events[0].organiser, 'Avery')
  assert.deepEqual(row.events[0].attendees, [
    { name: 'Avery' },
    { name: 'Blake', reply: 'needs reply' },
  ])
  assert.equal(row.summary.tiles.week, 1)
  assert.equal(row.summary.tiles.nextIn.title, 'Planning 0')
  assert.equal(row.summary.totals.busyMinutes, 60)
  assert.equal(row.summary.kinds[0].label, 'Meetings')

  const day = dashboard.routingRows(payload, {
    sentence: "what's on my calendar today",
    now: NOW,
  }).rows[0]
  assert.equal(day.summary, undefined, 'a day scope must not quote the whole week summary')
})

test('today and tomorrow narrow to that local day, in English and Indonesian', () => {
  const events = [
    compactEvent(0, new Date(NOW.getTime() - DAY)),
    { ...compactEvent(0), title: 'Today planning', day: dayKey(NOW) },
    { ...compactEvent(0), title: 'Besok planning', day: dayKey(new Date(NOW.getTime() + DAY)) },
  ]
  const payload = payloadOf(events)
  const tomorrow = dashboard.routingRows(payload, { sentence: "what's on my calendar tomorrow", now: NOW })
  assert.equal(tomorrow.rows[0].scope, 'tomorrow')
  assert.equal(tomorrow.rows[0].day, dayKey(new Date(NOW.getTime() + DAY)))
  assert.deepEqual(tomorrow.rows[0].events.map((event) => event.title), ['Besok planning'])
  assert.equal(tomorrow.rows[0].total, 1)

  const besok = dashboard.routingRows(payload, { sentence: 'jadwal besok', now: NOW })
  assert.equal(besok.rows[0].day, dayKey(new Date(NOW.getTime() + DAY)))

  const today = dashboard.routingRows(payload, { sentence: 'agenda hari ini', now: NOW })
  assert.equal(today.rows[0].scope, 'today')
  assert.deepEqual(today.rows[0].events.map((event) => event.title), ['Today planning'])
})

test('paging a narrowed day keeps the day scope in the suggested sentence', () => {
  const tomorrow = new Date(NOW.getTime() + DAY)
  const day = dayKey(tomorrow)
  const events = Array.from({ length: 45 }, (_, index) => ({
    ...compactEvent(index, tomorrow),
    title: `Tomorrow planning ${index}`,
    day,
  }))
  const first = dashboard.routingRows(payloadOf(events), {
    sentence: "what's on my calendar tomorrow",
    now: NOW,
  }).rows[0]
  assert.equal(first.scope, 'tomorrow')
  assert.equal(first.total, 45)
  assert.equal(first.nextPage, 2)
  assert.match(first.truncated[0], /"calendar page 2 tomorrow"/)
  assert.match(first.hint, /"calendar page 2 tomorrow"/)

  const seen = new Set(first.events.map((event) => event.title))
  let body = first
  while (body.nextPage) {
    const suggestion = body.hint.match(/"([^"]+)"/)?.[1]
    assert.ok(suggestion, 'no next-page sentence in the hint')
    body = dashboard.routingRows(payloadOf(events), { sentence: suggestion, now: NOW }).rows[0]
    assert.equal(body.scope, 'tomorrow', 'the suggested sentence lost the day scope')
    assert.equal(body.day, day)
    for (const event of body.events) seen.add(event.title)
  }
  assert.equal(seen.size, 45, 'paging a narrowed day skipped or duplicated an event')

  const past = dashboard.routingRows(payloadOf(events), {
    sentence: 'calendar page 99 tomorrow',
    now: NOW,
  }).rows[0]
  assert.equal(past.scope, 'tomorrow')
  assert.match(past.hint, /"calendar page 1 tomorrow"/)
})

test('an empty range and a page past the end explain themselves', () => {
  const empty = dashboard.routingRows(payloadOf([]), { sentence: "what's on my calendar", now: NOW })
  assert.equal(empty.rows.length, 1)
  assert.equal(empty.rows[0].total, 0)
  assert.deepEqual(empty.rows[0].events, [])
  assert.match(empty.rows[0].hint, /No events/i)

  const events = Array.from({ length: 4 }, (_, index) => compactEvent(index))
  const past = dashboard.routingRows(payloadOf(events), { sentence: 'calendar page 9', now: NOW })
  assert.equal(past.rows[0].page, 9)
  assert.deepEqual(past.rows[0].events, [])
  assert.match(past.rows[0].hint, /past the end/i)
  assert.match(past.rows[0].hint, /4 events over 1 page/i)
})

test('no account and a refused read are sentences, not empty lists', () => {
  const none = dashboard.routingRows({ readAt: '', accounts: {}, window: {}, events: [], errors: [] })
  assert.deepEqual(none.rows, [])
  assert.match(none.note, /No Google account is connected/i)

  const refused = dashboard.routingRows({
    ...payloadOf([]),
    errors: [{ account: 'avery', message: 'Invalid Credentials' }],
    refused: ['avery'],
  })
  assert.deepEqual(refused.rows, [])
  assert.match(refused.note, /Invalid Credentials/)
})

/* ── the live read behind the sentence ───────────────────────────── */

function stubGoogle({
  failStatus = 0,
  count = 1,
  selected = true,
  scopes = ['https://www.googleapis.com/auth/calendar.readonly'],
} = {}) {
  const calls = []
  oauthAccounts.connectedAccounts = () => [
    {
      email: 'avery@example.test',
      localpart: 'avery',
      scopes,
      hasToken: true,
    },
  ]
  oauthAccounts.accessTokenFor = async () => ({
    accessToken: 'stub-access-token',
    scopes,
  })
  globalThis.fetch = async (input) => {
    const url = String(input)
    calls.push(url)
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
    if (failStatus) return json({ error: { message: 'Invalid Credentials', errors: [{ reason: 'authError' }] } }, failStatus)
    if (url.includes('/calendarList')) {
      return json({
        items: [{ id: 'primary', summary: 'avery@example.test', accessRole: 'owner', selected }],
      })
    }
    if (url.includes('/freeBusy')) return json({ calendars: { primary: { busy: [] } } })
    if (url.includes('/events')) {
      const items = Array.from({ length: count }, (_, index) => {
        const start = new Date(
          Date.now() + (index % 7) * DAY + 3_600_000 + (index % 5) * 1_800_000,
        )
        const end = new Date(start.getTime() + 3_600_000)
        return {
          id: index === 0 ? 'fresh-evt' : `event-${index}`,
          summary: index === 0 ? 'Fresh planning' : `Planning ${index}`,
          status: 'confirmed',
          start: { dateTime: start.toISOString() },
          end: { dateTime: end.toISOString() },
          htmlLink: `https://www.google.com/calendar/event?eid=${index}`,
          location: index % 3 === 0 ? 'Google Meet' : '',
          organizer: { email: 'avery@example.test' },
          attendees: [
            { email: 'avery@example.test', self: true, responseStatus: 'accepted' },
            { email: 'blake@example.test', responseStatus: 'needsAction' },
          ],
        }
      })
      return json({ items })
    }
    return json({})
  }
  return calls
}

function seedStaleCache() {
  const oldAt = Date.now() - 3 * DAY
  const event = {
    ...compactEvent(0, new Date(oldAt)),
    id: 'stale-evt',
    title: 'Older planning',
    day: dayKey(new Date(oldAt)),
  }
  const value = {
    readAt: new Date(oldAt).toISOString(),
    cached: false,
    window: { days: 7, since: new Date(oldAt).toISOString(), until: new Date(oldAt + 7 * DAY).toISOString() },
    accounts: { avery: { email: 'avery@example.test', calendars: [], errors: [], refused: null } },
    events: [event],
    errors: [],
    limited: null,
    quota: { state: 'unknown' },
    reads: 3,
    scopeMissing: false,
    apiOff: false,
    refused: [],
  }
  fs.writeFileSync(
    CACHE_FILE,
    JSON.stringify({ schema: 5, entries: { avery: { at: oldAt, value } } }),
    'utf8',
  )
}

test('a stale cached answer is re-read live instead of being handed to the model as fresh', async () => {
  seedStaleCache()
  const calls = stubGoogle()
  const card = registry.routingById('google-calendar')
  assert.equal(typeof card?.read, 'function', 'the calendar card has no read')
  const answer = await card.read({ sentence: "what's on my calendar this week", force: false })
  assert.ok(calls.some((url) => url.includes('/events')), 'the stale answer was not refreshed')
  assert.equal(answer.stale, false)
  assert.equal(answer.cached, false)
  assert.match(answer.readAt, /^\d{4}-/)
  assert.deepEqual(
    answer.rows[0].events.map((event) => event.title),
    ['Fresh planning'],
  )
})

test('when the live refresh fails, the stale answer survives and says it is stale', async () => {
  seedStaleCache()
  stubGoogle({ failStatus: 401 })
  const answer = await registry.routingById('google-calendar').read({
    sentence: "what's on my calendar this week",
    force: false,
  })
  assert.equal(answer.stale, true)
  assert.equal(answer.rows.length, 1)
  assert.deepEqual(
    answer.rows[0].events.map((event) => event.title),
    ['Older planning'],
  )
  assert.match(JSON.stringify(answer.rows[0].errors), /Live refresh failed/)
})

test('the block handed to a model is valid JSON and names the exact next-page sentence', async () => {
  const sentenceSources = require('../../electron/sentence-sources.cjs')
  stubGoogle({ count: 60 })
  const answer = await sentenceSources.read({
    workspace: 'ws',
    sentence: "what's on my calendar this week",
    fresh: true,
  })
  assert.equal(answer.text.includes('by size'), false)
  assert.equal(answer.text.includes('"status"'), false)
  assert.equal(answer.text.includes('"organiserEmail"'), false)
  const fence = answer.text.match(/```json\n([\s\S]*?)\n```/)
  assert.ok(fence, 'the model block has no JSON fence')
  const parsed = JSON.parse(fence[1])
  assert.equal(parsed[0].total, 60)
  assert.equal(parsed[0].page, 1)
  assert.equal(parsed[0].events.length, parsed[0].shown)
  assert.ok(parsed[0].shown > 0 && parsed[0].shown < 60)
  assert.ok(JSON.stringify(parsed[0]).length <= dashboard.ROUTING_MAX_CHARS)
  assert.ok(parsed[0].summary, 'the dashboard summary figures are missing')
  /* The next-page instruction must be a sentence the router actually routes:
     "calendar page 2" hits the calendar words; a bare "page 2" would not. */
  assert.match(parsed[0].hint, /"calendar page 2"/)
  const routed = sentenceSources.intents('calendar page 2').map((intent) => intent.id)
  assert.ok(routed.includes('google-calendar'))
})

test('an unticked calendar is the new truth, not a reason to revive stale events', async () => {
  seedStaleCache()
  stubGoogle({ selected: false })
  const answer = await registry.routingById('google-calendar').read({
    sentence: "what's on my calendar this week",
    force: false,
  })
  assert.equal(answer.stale, false)
  assert.deepEqual(answer.rows, [])
  assert.match(answer.note, /No calendar is ticked/i)
})

test('a grant without calendar.readonly is reported instead of falling back to stale events', async () => {
  seedStaleCache()
  stubGoogle({ scopes: ['https://www.googleapis.com/auth/calendar.events'] })
  const answer = await registry.routingById('google-calendar').read({
    sentence: "what's on my calendar this week",
    force: false,
  })
  assert.equal(answer.stale, false)
  assert.deepEqual(answer.rows, [])
  assert.match(answer.note, /calendar\.readonly/)
})
