/**
 * Google Trends, as the feed Google publishes.
 *
 * The feed the News page's **Trends** tab reads, and the only source in this
 * product that prints a volume. Two facts make that true:
 *
 *   - the host is `trends.google.com`, which is what `news-store`'s `isTrends()`
 *     matches to split the Trends tab from General — so a workspace that installs
 *     this row gets a Trends tab, and one that does not gets the tab's empty state
 *     instead of somebody else's feed;
 *   - the country is the `geo=` in the address. `ID` is where this ships, not what
 *     it is: `?geo=US`, `?geo=GB`, `?geo=BR` are the same feed for another country,
 *     edited on the connector page's Feed card. Trends is not an Indonesian service,
 *     and a shipped row is a starting address rather than the only one.
 *
 * No resolver, no mention, no call, no account: a feed is a URL, and `news-store`
 * fetches it credentialless in the main process. The row is here so a workspace has
 * something to read on its first visit instead of an empty page that says where a
 * feed comes from.
 */
module.exports = {
  id: 'google-trends',

  entry: {
    label: 'Google Trends',
    kind: 'rss',
    url: 'https://trends.google.com/trending/rss?geo=ID',
    website: 'https://trends.google.com/trending?geo=ID',
    verify: null,
    summary: 'What one country is searching right now. Starts on Indonesia; the `geo=` in its address is the country.',
  },

  /*
   * The words a person uses instead of a head — this connector has no mention, which
   * is exactly why it needs them: without this block, "check the trend" had no way to
   * reach a feed that only the News page knew about.
   *
   * The read is the workspace's own feed through the news store, so the model sees
   * precisely the rows a person sees on the Trends tab. `readAt` and `stale` travel
   * with them: a snapshot presented as "right now" is the failure this whole surface
   * exists to avoid.
   */
  routing: {
    words: ['trend', 'trending', 'trendjacking', 'tren', 'viral', 'ramai'],
    why: 'the sentence asks what is trending',
    samples: [
      "what's trending right now",
      "cek tren hari ini",
      "trendjacking ideas for this week",
    ],
    read: async ({ workspace } = {}) => {
      const newsStore = require('../../news-store.cjs')
      const answer = await newsStore.read({ workspace })
      const feeds = Array.isArray(answer?.feeds) ? answer.feeds : []
      const feed = feeds.find((candidate) => candidate && candidate.trend)
      if (!feed) return { rows: [], note: 'no Google Trends feed is installed in Connectors' }
      if (feed.status === 'failed') {
        return { rows: [], note: `the Google Trends feed ${feed.error || 'did not answer'}` }
      }
      const volumeOf = (item) => Number(String(item?.volume || '').replace(/[^\d]/g, '')) || 0
      const rows = (Array.isArray(answer?.items) ? answer.items : [])
        .filter((item) => item && item.feedId === feed.id)
        .sort((left, right) => volumeOf(right) - volumeOf(left))
        .slice(0, 20)
        .map((item) => ({
          term: item.title,
          volume: item.volume || null,
          published: item.published || '',
          link: item.url || '',
        }))
      if (!rows.length) return { rows: [], note: 'the Google Trends feed answered with no rows' }
      return { rows, note: '', readAt: answer?.readAt || '', stale: answer?.stale === true }
    },
  },
}
