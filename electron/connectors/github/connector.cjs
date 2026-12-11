/**
 * The GitHub connector: who `gh` has signed in, and what moved in the last 90 days.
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
module.exports = {
  id: 'github',
  resolver: 'github',
  mention: 'github',
  suffix: 'Github',
  account: false,

  mentionModule: () => require('./mention.cjs'),

  dashboard: { call: 'github.dashboard', mode: 'cli', kind: 'github' },

  /* Who `gh` has signed in, what moved in the last 90 days, the one switch that
     makes another login active, the login Entity works as, and the binary its page
     names. Read-only apart from those, and no token is stored: Entity's login is
     asked of `gh auth token` per spawn (`account.cjs`). */
  calls: {
    'github.logins': () => require('./dashboard.cjs').logins(),
    'github.dashboard': (args) => require('./dashboard.cjs').dashboard(args),
    'github.useActive': (args) => require('./dashboard.cjs').useActive(args),
    /* the login Entity's own work uses (ENTITY-112) — the machine's active login stays */
    'github.useForEntity': (args) => require('./dashboard.cjs').useForEntity(args),
    'github.path': () => require('./path.cjs').resolve(),
    'github.setPath': (args) => require('./dashboard.cjs').setPath(args),
  },

  /* "what merged this week" is a read. `review` is deliberately absent: "review the
     pricing page" is not a GitHub question, and a word that opens the wrong connector is
     worse than a word nobody wrote. */
  routing: {
    words: ['github', 'pull request', 'commit', 'merged', 'merge', 'prs'],
    why: 'the sentence asks about repositories or pull requests',
    samples: [
      "what merged this week",
      "open pull requests on entity",
      "commit activity this month",
    ],
  },

  entry: {
      label: 'GitHub CLI',
      kind: 'cli',
      binary: 'gh',
      summary: 'Repositories and searches through the gh CLI already signed in here.',
      verify: { argv: ['auth', 'status'], okExit: 0, then: ['--version'] },
      work: {
        mention: '@github:',
        resolves: 'a repository, or a search across your repositories',
        syntax: '@github:<owner/repo> | <query>',
        examples: ['@github:artistudio/entity', '@github:connector'],
        returns: 'the repository itself — full name, URL, default branch, last push',
        resolver: 'github',
        needs: 'gh on this machine — found automatically, or named on this page — and signed in',
        page: '',
        how: [
          'A full name (`owner/repo`) is one repository; anything without a slash is a search across the repositories your token can see.',
          'The repository comes back with its URL, default branch and last push, so the entity knows what it is looking at before it runs anything.',
          'A search returns the matching repositories, capped so a broad word cannot flood the prompt.',
          'Entity does not wrap `gh` — the entity calls it itself when it needs one of its verbs.',
          'A `gh` the app cannot find — a Homebrew prefix it never inherited, a portable install — is named on this page instead of being exported into the app\'s environment.',
        ],
        samples: [
          { code: '@github:artistudio/entity', then: 'one repository, with its URL and default branch' },
          { code: '@github:connectors', then: 'every repository matching that word' },
        ],
  },
  },
}
