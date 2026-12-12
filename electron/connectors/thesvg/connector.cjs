/**
 * theSVG: brand and interface marks, read through the service's own MCP server.
 *
 * **This file is the connector's descriptor**: the row id, the resolver kind, the
 * mention head and the catalog entry the roster and the composer read, in one place.
 * The registry (`../registry.cjs`) derives its maps from here and the catalog
 * assembles itself from the registry, so this connector is added by creating this
 * folder — not by editing a table somewhere else.
 *
 * There is no credential and no account: the library answers any caller, so the row
 * carries `server` (the service's published `npx` line, which
 * `connector-store.install()` writes into the workspace's `mcp.json` verbatim) and
 * `readOnlyTools` (what a mention may call) rather than an `oauth` grant or a paste
 * sheet. `@thesvg:` is the only reason the row exists.
 *
 * `entry` is the catalog entry verbatim.
 */
module.exports = {
  id: 'thesvg',
  resolver: 'thesvg',
  mention: 'thesvg',
  suffix: 'Thesvg',
  account: false,

  mentionModule: () => require('./mention.cjs'),

  entry: {
    label: 'theSVG',
    kind: 'mcp',
    verify: null,
    website: 'https://thesvg.org',
    summary: 'brand and UI marks as SVG files, with their variants',
    /* A first start downloads the package before it answers, so a cold run gets a
       long deadline — the same budget Chrome DevTools' `npx` line carries. */
    timeoutMs: 90_000,
    server: {
      command: 'npx',
      args: ['-y', '@thesvg/mcp-server@latest'],
    },
    readOnlyTools: ['search_icons', 'get_icon', 'get_icon_url', 'list_variants', 'list_categories'],
    work: {
      mention: '@thesvg:',
      resolves: 'brand and interface marks, as SVG files the turn can read',
      syntax: '@thesvg:[ui[:<look>:]|url:]<query>',
      examples: ['@thesvg:git', '@thesvg:ui:duotone:search', '@thesvg:url:github'],
      returns:
        'the matching icons — slug, name, the variants each one ships — and, for `url:`, the jsDelivr link to the file itself',
      needs: 'nothing to paste — the library answers any caller',
      resolver: 'thesvg',
      page: 'mcp.json',
      how: [
        'Bare words search the brand library: 6 500 marks, the same ones this app already inlines by hand beside its rows.',
        '`ui:` searches the interface set instead, and a look in front of the query narrows it — `outline`, `glass`, `duotone`, `offset`, `fill`, `depth`. A word that is not a look is part of the query, so a typo searches instead of refusing.',
        '`url:` takes one slug and answers the file on jsDelivr, pinned to the release the server reports. An agent handed a page link guesses at the markup; one handed the `.svg` reads it.',
        'Five read tools and no write tool, so the row is safe in every turn: `search_icons`, `get_icon`, `get_icon_url`, `list_variants`, `list_categories`.',
        'Installing is one `npx` line and there is nothing to paste afterwards. The first start downloads the package, so a cold run gets 90 seconds.',
      ],
      samples: [
        { code: '@thesvg:git', then: 'the Git, GitBook and Gitea marks, with the variants each ships' },
        { code: '@thesvg:ui:duotone:search', then: 'duotone interface icons for “search”' },
        { code: '@thesvg:url:github', then: 'the GitHub mark’s own file, ready to paste' },
      ],
    },
  },
}
