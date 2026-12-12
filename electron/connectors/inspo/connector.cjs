/**
 * Inspo: real production pages, read through the archive's own MCP server.
 *
 * **This file is the connector's descriptor**: the row id, the resolver kind, the
 * mention head and the catalog entry the roster and the composer read, in one place.
 * The registry (`../registry.cjs`) derives its maps from here and the catalog
 * assembles itself from the registry, so this connector is added by creating this
 * folder — not by editing a table somewhere else.
 *
 * There is no credential and no account: the archive answers any caller, so the row
 * carries `server` (the service's published `npx` line, which
 * `connector-store.install()` writes into the workspace's `mcp.json` verbatim) and
 * `readOnlyTools` (what a mention may call) rather than an `oauth` grant or a paste
 * sheet. `@inspo:` is the only reason the row exists.
 *
 * `entry` is the catalog entry verbatim.
 */
module.exports = {
  id: 'inspo',
  resolver: 'inspo',
  mention: 'inspo',
  suffix: 'Inspo',
  account: false,

  mentionModule: () => require('./mention.cjs'),

  entry: {
    label: 'Inspo',
    kind: 'mcp',
    verify: null,
    website: 'https://inspomcp.dev',
    summary: 'real websites, with their palettes, fonts and page structure',
    /* A first start downloads the package before it answers, so a cold run gets a
       long deadline — the same budget Chrome DevTools' `npx` line carries. */
    timeoutMs: 90_000,
    server: {
      command: 'npx',
      args: ['-y', 'inspo-mcp'],
    },
    readOnlyTools: [
      'search_screens',
      'recommend',
      'find_by_color',
      'find_reference_components',
      'get_reference_jsx',
      'get_collection',
    ],
    work: {
      mention: '@inspo:',
      resolves: 'real production pages for a brief or a colour, with what the archive measured on them',
      syntax: '@inspo:[search:]<brief> · @inspo:color:<hex>',
      examples: ['@inspo:warm editorial commerce homepage', '@inspo:color:#f8b956'],
      returns:
        'for a brief, the macrostructure the archive picks and five real pages for it — each with its palette, its fonts, its mode and a one-line reading of its visual language; for `color:`, the pages whose palette sits nearest that hex',
      needs: 'nothing to paste — the archive answers any caller',
      resolver: 'inspo',
      page: 'mcp.json',
      how: [
        'A bare brief is the orchestrator: one answer holding a macrostructure, five exemplars, a suggested palette and the evidence behind the pick — the packet a designer gathers by opening five tabs.',
        '`search:` skips the pick and lists pages, each with its palette hexes, its fonts and its macrostructure, so comparing five references is five rows tall.',
        '`color:` takes one hex and answers the pages whose palette sits nearest it in OKLAB — “the same colour family” measured, not guessed.',
        'Every row links the page it came from, and each capture is a real 1280×800 frame, so a reference can be checked before it is believed.',
        'Fifteen tools, six of them read-only enough for a mention to call: `search_screens`, `recommend`, `find_by_color`, `find_reference_components`, `get_reference_jsx`, `get_collection`.',
      ],
      samples: [
        { code: '@inspo:warm editorial commerce homepage', then: 'a macrostructure, five pages, one palette' },
        { code: '@inspo:color:#f8b956', then: 'the pages whose palette sits nearest this amber' },
      ],
    },
  },
}
