/**
 * The YouTube Studio connector: analytics behind `@youtube-studio:`, and the dashboard tab.
 *
 * **This file is the connector's descriptor**: the row id, the resolver kind, the
 * mention head and the catalog entry the roster and composer read, in one place. The
 * registry (`../registry.cjs`) derives its maps from here, and the catalog assembles
 * itself from the registry — so a connector is added by creating this folder, not by
 * editing four tables.
 *
 * `entry` is the catalog entry verbatim. It is nested rather than flattened because
 * two of its keys are already names here: `verify` on a catalog entry is the *command*
 * a page may print, while `verify` on this descriptor is the function a pasted key has
 * to pass.
 */

/**
 * The channel a sentence names, with the account that may read it.
 *
 * "my channel SHELF" and "my channel" are different reads, and answering for whichever
 * channel happens to be first is right about the wrong channel — the worst kind of
 * wrong, because nothing looks broken. A channel title in the sentence picks the
 * *account* that signs in as it, which is the scope the resolver already understands
 * (`@youtube-studio:<account>:`); the title itself cannot be passed, because a title has
 * spaces and the mention grammar reads the first word before a colon as the channel.
 *
 * Titles are matched whole first (so "Avery Studio" is not read as "Avery Studio
 * (SHELF)"), then longest-first as a substring. Takes no API call: the roster is the
 * dashboard's own cached read.
 */
async function channelIn(sentence) {
  const text = String(sentence || '').toLowerCase().trim()
  if (!text) return null
  let accounts = []
  try {
    accounts = (await require('./dashboard.cjs').roster()).accounts || []
  } catch {
    /* a roster that cannot be read names no channel; the read falls back to the
       connector's own default rather than guessing */
    return null
  }
  const rows = []
  for (const account of accounts) {
    for (const channel of account.channels || []) {
      if (channel?.title) rows.push({ title: String(channel.title), localpart: account.localpart })
    }
  }
  const exact = rows.find((row) => row.title.toLowerCase() === text)
  if (exact) return exact
  return (
    rows
      .filter((row) => text.includes(row.title.toLowerCase()))
      .sort((left, right) => right.title.length - left.title.length)[0] || null
  )
}

module.exports = {
  id: 'youtube-studio',
  resolver: 'youtube-studio',
  mention: 'youtube-studio',
  suffix: 'YoutubeStudio',
  account: true,

  /* which tab this connector draws, and what its lock is made of */
  dashboard: { call: 'youtube.dashboard', mode: 'oauth', kind: 'studio' },

  /*
   * The words a person uses instead of the head, and the read those words get.
   *
   * This is the product's only vocabulary: a thread or a plan asks the router, the
   * router reads these lists, so a word added or removed here reaches every surface at
   * once and nothing has to be kept in two places. `channel` and `video` are also what
   * `@youtube:` searches; Studio answers them because it is the one that has the
   * numbers, and the search head stays reachable by its mention.
   *
   * `read` answers in the shape every routing card shares — `{ rows, note, readAt,
   * stale }` — and a failure is a sentence, never an empty list: "no channel is signed
   * in" and "0 views" must not look alike to a model.
   */
  routing: {
    words: [
      'youtube',
      'channel',
      'kanal',
      'video',
      'views',
      'penonton',
      'subscriber',
      'decay',
      'turun',
      'mati',
      'performance',
    ],
    why: 'the sentence asks about the channel',
    samples: [
      "what do you know about my channel",
      "how is the SHELF channel doing",
      "which uploads are decaying",
    ],
    read: async ({ sentence = '' } = {}) => {
      const mod = require('./mention.cjs')
      /* "my channel SHELF" is a different read from "my channel": the roster knows
         the channels this machine may read, so a title in the sentence picks the one
         the summary is about. Without this the connector answers for whichever
         channel happens to be first, and the answer is right about the wrong
         channel — the worst kind of wrong. */
      const named = await channelIn(sentence)
      try {
        const rows = await mod.resolveYoutubeStudio(
          {},
          { kind: 'youtube-studio', account: named?.localpart || 'all', query: 'summary' },
          /* a summary is the tiles plus a video list; more rows is noise in a prompt */
          { limit: Math.min(12, mod.YT_STUDIO_ROWS || 12) },
        )
        const list = Array.isArray(rows) ? rows : []
        return list.length ? { rows: list, note: '' } : { rows: [], note: 'no channel is signed in' }
      } catch (error) {
        /* the connector's own sentence (a missing grant, a refused token) is the note */
        return { rows: [], note: String(error?.message || error) }
      }
    },
  },

  /* Read-only Google calls, no write scope used, and the analytics/revenue/comment
     grants are separate — a refusal is a `null` field with the missing scope named,
     never a `0`. */
  calls: {
    'youtube.roster': () => require('./dashboard.cjs').roster(),
    'youtube.dashboard': (args) => require('./dashboard.cjs').dashboard(args),
    /* One login, several channels. A second channel is normally a second sign-in (see
       `grantChannel` below); these two cover a channel Google does not enumerate at
       all, which is named once on the tab and remembered. Both change the roster, so
       both live beside it. */
    'youtube.channelAdd': (args) => require('./dashboard.cjs').addChannel(args),
    'youtube.channelRemove': (args) => require('./dashboard.cjs').removeChannel(args),
    /* The three panels a model writes (`reading.cjs`). The trend half is read from
       this workspace's own news feeds — the same store the News page shows — so a
       trendjacking panel can only ride a trend somebody here is already reading. */
    'youtube.reading': (args) => require('./reading.cjs').readingOf(args),
    'youtube.analyse': async (args) => {
      const trends =
        args?.kind === 'trendjacking'
          ? (await require('../../news-store.cjs').read({ workspace: args?.workspace })).items
          : []
      return require('./reading.cjs').analyse({ ...args, trends })
    },
  },

  mentionModule: () => require('./mention.cjs'),

  /*
   * A YouTube consent signs in **as a channel**: the token `channels.list?mine=true`
   * answers is the only channel it can read numbers for. So the store asks this hook
   * which channel a fresh consent landed on, and files the grant under that channel —
   * one login that manages three channels ends up with three grants, not one replaced
   * token. A probe that fails files the consent as a plain account, exactly as every
   * other connector does.
   *
   * The dashboard's add-by-name path is the other half: a channel Google did not
   * enumerate can be named once (a brand account, a client's) and is read with the
   * grant that holds it.
   */
  grantChannel: (token) => require('./channels.cjs').grantChannel(token),

  entry: {
      label: 'YouTube Studio',
      kind: 'rest',
      oauth: true,
      verify: null,
      summary: 'Views, watch time, subscribers, revenue and comments from your own channel.',
      work: {
        mention: '@youtube-studio:',
        resolves: "the channel's own analytics, catalogue or comment threads",
        syntax: '@youtube-studio:<account>[:<channel>]:<what> [<days>]',
        examples: [
          '@youtube-studio:avery:summary 30',
          '@youtube-studio:avery:main-channel:traffic 90',
          '@youtube-studio:avery:unreplied',
        ],
        returns:
          'the numbers Studio shows — views, watch time, subscribers, revenue — or the videos, comments and traffic sources behind them',
        resolver: 'youtube-studio',
        needs: 'a signed-in channel owner account with the analytics scope',
        page: '',
        how: [
          'The account segment comes first, as every account-bearing connector does — it is the Google login.',
          '**The channel comes next and is optional**, because one Google login can manage several channels (a brand account, a network, a client\'s). Leave it out when the account has only one.',
          'The channel is recognised by not being a keyword, so `summary` is a thing to read and `main-channel` is a channel. A title, a slug of it, an @handle or the raw `UC…` id all work.',
          'A Google sign-in covers **one channel**: a second channel of the same login is a second sign-in, and its grant sits beside the first on the connector\'s page. A channel Google does not enumerate can also be added by name on the Dashboard tab.',
          'Then *what*: `summary`, `videos`, `video`, `traffic`, `subscribers`, `comments`, `unreplied`, `playlists`, `revenue` or `search`.',
          'An optional trailing number is the window in days, defaulting to 28 — Studio\'s own default.',
          '`summary` is the Studio overview: the four KPI tiles, their change against the previous equally long window, and the top videos.',
          '`traffic` is the traffic-source breakdown; `subscribers` is net growth by day.',
          '`unreplied` is the newest comments with no reply — the one thing Studio buries two clicks deep.',
          'Revenue needs the monetary analytics scope; without it the row says so instead of printing zero.',
          'Every window is computed against the report\'s own end date, never the clock, so an old answer cannot look fresh.',
        ],
        samples: [
          { code: '@youtube-studio:avery:summary 28', then: 'the four Studio KPIs, their change, and the top videos' },
          { code: '@youtube-studio:avery:main-channel:traffic 90', then: 'where those 90 days of views came from' },
          { code: '@youtube-studio:avery:unreplied', then: 'the comments with no reply yet' },
        ],
  },
  },
}
