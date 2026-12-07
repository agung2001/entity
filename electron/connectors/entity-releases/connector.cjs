/**
 * Entity's own release notes, as GitHub publishes them.
 *
 * A repository's releases are a feed by one suffix: `…/releases.atom` answers with
 * Atom, which is why this row is a URL and nothing else. `agung2001/entity` is where
 * this ships, not what it is — any repository's releases are the same document at
 * another address, so this preset is a starting address and a person who wants
 * another project's releases edits it on the source's page in Settings → News.
 *
 * This source fills **General**: `github.com` is not `trends.google.com`, so
 * `news-store`'s `isTrends()` sends its rows to the news tab. Nothing about it is
 * special-cased in the fetcher — it goes through the same 15 s / 512 kB /
 * HTML-refused path as a feed somebody pasted.
 */
module.exports = {
  id: 'entity-releases',

  entry: {
    label: 'Entity releases',
    kind: 'rss',
    url: 'https://github.com/agung2001/entity/releases.atom',
    website: 'https://github.com/agung2001/entity/releases',
    verify: null,
    summary:
      'The app’s own release notes, newest first. The `/releases.atom` in its address is what makes any repository’s releases a feed.',
  },
}
