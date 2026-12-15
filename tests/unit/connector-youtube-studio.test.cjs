/**
 * The channel half of the YouTube Studio connector: what a person pasted, and what
 * the tab offers once the bindings are in the picture.
 *
 * Google enumerates **one** channel per login (`channels.list?mine=true`), so the
 * list the tab draws is what the token answers *plus* what was added by name — and
 * that merge is the whole bug this file guards: it shipped with `mine` alone, and a
 * brand account became impossible to open. `managedByMe` is not the answer either;
 * it is the CMS partner's door and answers 403 for everybody else (measured).
 *
 * No token, no listener, no browser: the parsers and the merge are pure on purpose.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const {
  parseChannelRef,
  mergeChannels,
  channelRowOf,
  channelsNamedIn,
} = require('../../electron/connectors/youtube-studio/channels.cjs')

/* ── what a person pasted ────────────────────────────────────────────── */

test('a channel id, in every spelling a person copies', () => {
  const id = 'UCI1uulkvet06Mm3wfpQvpLg'
  assert.deepEqual(parseChannelRef(id), { kind: 'id', value: id })
  assert.deepEqual(parseChannelRef(`  ${id}  `), { kind: 'id', value: id })
  assert.deepEqual(parseChannelRef(`https://www.youtube.com/channel/${id}`), { kind: 'id', value: id })
  /* The Studio address bar, which is where the link comes from when the person is
     already looking at the channel they mean. */
  assert.deepEqual(parseChannelRef(`https://studio.youtube.com/channel/${id}/analytics/tab-overview`), {
    kind: 'id',
    value: id,
  })
  assert.deepEqual(parseChannelRef(`youtube.com/channel/${id}`), { kind: 'id', value: id })
})

test('a handle, with and without its @, and the legacy paths', () => {
  assert.deepEqual(parseChannelRef('@agung2001'), { kind: 'handle', value: '@agung2001' })
  assert.deepEqual(parseChannelRef('agung2001'), { kind: 'handle', value: 'agung2001' })
  assert.deepEqual(parseChannelRef('https://www.youtube.com/@agung2001/videos'), {
    kind: 'handle',
    value: '@agung2001',
  })
  assert.deepEqual(parseChannelRef('https://www.youtube.com/c/ArtisStudio'), {
    kind: 'username',
    value: 'ArtisStudio',
  })
  assert.deepEqual(parseChannelRef('https://www.youtube.com/user/artisstudio'), {
    kind: 'username',
    value: 'artisstudio',
  })
})

test('a video, a playlist and a search name no channel, so nothing is added', () => {
  /* A guess here would bind the **wrong** channel and the person would never learn
     why the numbers are not theirs. */
  for (const wrong of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/playlist?list=PL123',
    'https://www.youtube.com/results?search_query=artis',
    'https://example.com/channel/UCI1uulkvet06Mm3wfpQvpLg',
    'https://vimeo.com/agung2001',
    '',
    '   ',
    'two words',
  ]) {
    assert.equal(parseChannelRef(wrong), null, `${wrong} should name no channel`)
  }
})

test('an id-shaped string wins over the handle reading', () => {
  /* `UC…` is opaque and self-identifying, so it can never be mistaken for a handle
     — which is the bug a bare-word fallback invites. */
  const ref = parseChannelRef('UCabcdefghijklmnopqrstuv')
  assert.equal(ref.kind, 'id')
})

/* ── what Google answered, and what was added ────────────────────────── */

const item = (id, title, extra = {}) => ({
  id,
  snippet: { title, customUrl: `@${title.toLowerCase()}`, ...extra },
  statistics: { subscriberCount: '12', videoCount: '3', viewCount: '400' },
  contentDetails: { relatedPlaylists: { uploads: `UU${id.slice(2)}` } },
})

test('the live answer comes first and keeps its order — the lead channel is that one', () => {
  const live = [item('UCI1uulkvet06Mm3wfpQvpLg', 'Agung'), item('UCsecondaaaaaaaaaaaaaaaa', 'Second')]
  const rows = mergeChannels(live, [])
  assert.deepEqual(
    rows.map((row) => row.title),
    ['Agung', 'Second'],
  )
  assert.ok(rows.every((row) => row.bound === false))
  /* The channel the login leads with is what `main` decorates; the merge must not
     reorder it to the back. */
  assert.equal(rows[0].id, 'UCI1uulkvet06Mm3wfpQvpLg')
})

test('a bound channel appears, flagged, with no numbers invented for it', () => {
  const rows = mergeChannels([item('UCI1uulkvet06Mm3wfpQvpLg', 'Agung')], [
    { id: 'UCbrandaccountaaaaaaaaaaa', title: 'Artis Studio', handle: '@artisstudio' },
  ])
  assert.equal(rows.length, 2)
  const added = rows[1]
  assert.equal(added.bound, true)
  assert.equal(added.title, 'Artis Studio')
  /* Nothing was read for it: a `0` here would print as a real count. */
  assert.equal(added.subscribers, null)
  assert.equal(added.views, null)
  assert.equal(added.uploads, '')
})

test('a binding the token already answers is that row, not a second one', () => {
  const id = 'UCI1uulkvet06Mm3wfpQvpLg'
  const rows = mergeChannels([item(id, 'Agung')], [{ id, title: 'Stale name from the row' }])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, 'Agung', 'the live name wins over the stored one')
  assert.equal(rows[0].bound, false, 'a live channel cannot be removed, so it is not "bound"')
})

test('a stored binding with an id that is not id-shaped is dropped, not rendered', () => {
  const rows = mergeChannels([], [
    { id: '../../etc/passwd' },
    { id: 'short' },
    { id: '' },
    null,
    { id: 'UCokaaaaaaaaaaaaaaaaaaaa', title: 'Fine' },
  ])
  assert.deepEqual(
    rows.map((row) => row.id),
    ['UCokaaaaaaaaaaaaaaaaaaaa'],
  )
})

/* ── one channel, one shape ──────────────────────────────────────────── */

test('a sentence naming a channel picks that channel, and both when both are named', () => {
  const accounts = [
    {
      localpart: 'avery',
      channels: [
        { id: 'UCaverystudioaaaaaaaaaa', title: 'Avery Studio', handle: '@averystudio' },
        { id: 'UCaveryshelfaaaaaaaaaaa', title: 'Avery Studio (SHELF)', handle: '@averystudio-shelf' },
      ],
    },
  ]
  /* The longer title contains the shorter one, so naming only the longer channel
     must not also read the shorter one. */
  assert.deepEqual(
    channelsNamedIn('cek analytics channel Avery Studio (SHELF)', accounts).map((row) => row.id),
    ['UCaveryshelfaaaaaaaaaaa'],
  )
  assert.deepEqual(
    channelsNamedIn('bandingkan Avery Studio dan Avery Studio (SHELF)', accounts).map((row) => row.id),
    ['UCaveryshelfaaaaaaaaaaa', 'UCaverystudioaaaaaaaaaa'],
  )
  assert.deepEqual(channelsNamedIn('cek analytics youtube channel', accounts), [])
})

test('channelRowOf is the single shape: uploads, counts and a Studio url', () => {
  const row = channelRowOf(item('UCI1uulkvet06Mm3wfpQvpLg', 'Agung'))
  assert.deepEqual(row, {
    id: 'UCI1uulkvet06Mm3wfpQvpLg',
    title: 'Agung',
    handle: '@agung',
    url: 'https://studio.youtube.com/channel/UCI1uulkvet06Mm3wfpQvpLg',
    subscribers: 12,
    videos: 3,
    views: 400,
    uploads: 'UUI1uulkvet06Mm3wfpQvpLg',
  })
  /* A missing statistic is `null` — an unread number, never a zero. */
  const bare = channelRowOf({ id: 'UCokaaaaaaaaaaaaaaaaaaaa' })
  assert.equal(bare.subscribers, null)
  assert.equal(bare.title, 'UCokaaaaaaaaaaaaaaaaaaaa', 'an unnamed channel names itself by id')
  assert.equal(channelRowOf({ id: 'nope' }), null)
})
