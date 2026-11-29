/**
 * The arXiv connector: five papers off arXiv's public search, with no credential.
 *
 * **This file is the connector's descriptor**: the row id, the resolver kind, the
 * mention head and the catalog entry the roster and composer read, in one place.
 * The registry (`../registry.cjs`) derives its maps from here and the catalog
 * assembles itself from the registry — so a connector is added by creating this
 * folder, not by editing four tables.
 *
 * **`rest` with no credential.** arXiv answers an address
 * (`https://export.arxiv.org/api/query`), so there is no key to paste, no consent
 * screen and no `verify` command: `bindingFor` answers "an address, no key" for this
 * row rather than naming a binary that does not exist. That is also why the connector
 * page reads **liveness** instead of a key card — the only thing that can be wrong
 * here is the service, and only a real query proves it (`arxiv.test` below).
 *
 * **No dashboard.** Papers are read in the turn, not charted, so no `dashboard` is
 * declared and the page draws its Dashboard tab disabled rather than building a
 * body nothing would fill.
 */
module.exports = {
  id: 'arxiv',
  resolver: 'arxiv',
  mention: 'arxiv',
  suffix: 'Arxiv',
  account: false,

  /* Two calls, and neither is a tab: the address the page prints as the thing it
     read, and the one query **Test endpoint** spends (a `max_results=1` search —
     a ping would be a green dot on a broken connector). `dashboard.cjs` is only
     where the registry's contract puts a connector's calls; there is no tab here. */
  calls: {
    'arxiv.endpoint': () => require('./query.cjs').ENDPOINT,
    'arxiv.test': (args) => require('./dashboard.cjs').probe(args),
  },

  mentionModule: () => require('./mention.cjs'),

  entry: {
    label: 'arXiv',
    kind: 'rest',
    /* The service's own two addresses: the site a person reads, and never the API
       endpoint — that one is `query.cjs`'s, so it cannot drift from the request. */
    url: 'https://arxiv.org',
    website: 'https://arxiv.org',
    verify: null,
    /* arXiv's own red, so the page paints this connector with its brand rather than
       the colour a hash of the row id happens to land on. */
    hero: '#b31b1b',
    summary:
      'Preprints, read as a mention: five results with ids, authors and dates, so an entity cites what it read instead of what it remembers.',
    work: {
      mention: '@arxiv:',
      resolves: 'five papers from arXiv’s search, with their authors, dates and abstracts',
      syntax: '@arxiv:[relevance|new|updated:]<query>',
      examples: ['@arxiv:graph neural network', '@arxiv:new:diffusion model'],
      returns:
        'up to five papers — each one’s arXiv id, title, authors, published and updated dates, abstract, and the `abs` page a person reads it on',
      resolver: 'arxiv',
      needs: '',
      page: '',
      how: [
        '**No credential.** arXiv answers any caller at its search endpoint, so nothing is stored, nothing is signed in to, and the connector page has no key to paste — the only thing there is to read is whether the endpoint answers.',
        'Five papers come back, never more: an abstract is long, and a mention is a prompt rather than a reading list.',
        'A word before the colon picks the sort — `relevance` (the default), `new` (submittedDate) or `updated` (lastUpdatedDate). A first word that is not one of those three is part of the query, because arXiv’s own syntax (`au:lecun`, `cat:cs.LG`) puts colons inside queries.',
        'Zero matches is not an error: the note reads **“arXiv answered, and has no preprint matching that query. That is not evidence of absence — nobody posted it there.”**, which is a different sentence from a request that never landed.',
        'Every row carries the arXiv id, so a citation in the turn names a paper that can be looked up rather than a phrase from its title.',
      ],
      samples: [
        { code: '@arxiv:graph neural network', then: 'the five best-matching papers, with authors and abstracts' },
        { code: '@arxiv:new:diffusion model', then: 'the five most recently submitted ones instead' },
      ],
    },
  },
}
