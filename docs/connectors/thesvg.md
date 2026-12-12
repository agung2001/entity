[← Connectors](../connectors.md)

# theSVG

Brand and interface marks, as **SVG files a turn can read**. theSVG is a public library
rather than a service: no account, no key, nothing to paste — installing it writes one
`npx` line into the workspace's `mcp.json` and the mention does the rest.

## The mention

`@thesvg:[ui[:<look>:]|url:]<query>`

| you write | you get |
| --- | --- |
| `@thesvg:git` | the matching brand marks — slug, name and the variants each one ships |
| `@thesvg:ui:duotone:search` | duotone interface icons for “search” |
| `@thesvg:url:github` | the GitHub mark's own `.svg` file, ready to paste |

Bare words search the brand library, which is what a row's mark comes from. `ui:` asks the
interface set instead, and a look word in front of the query narrows it — `outline`,
`glass`, `duotone`, `offset`, `fill`, `depth`. A word that is not one of the six is part
of the query, so `@thesvg:ui:neon:search` searches `neon:search` rather than refusing.

`url:` takes one slug and answers the file on jsDelivr, pinned to the release the server
reports. An agent handed a page link guesses at the markup; one handed the `.svg` reads
it. That is the whole reason the reader exists.

| row | what it says |
| --- | --- |
| brand | `Git · default, mono` — the mark and the variants it ships, over `brand · DevTool, Software` |
| `ui:` | `Search` over `ui · duotone` — the interface answer carries a category and tags, not variants |
| `url:` | one row, whose `url` is the `.svg` file itself |

Zero rows is an answer, not an error: the library answered and has nothing, and the turn
is told exactly that. A bare `@thesvg:` is refused before the request, because a search
for nothing is a request nobody asked for.

## What the server sends

Markdown, not JSON — worth knowing when reading the resolver. A real answer to
`search_icons({ query: 'git', kind: 'brand' })` is a heading and one line per mark:

```
Found 2 icons for "git":

- **Git** (slug: `git`) | variants: default, mono | categories: DevTool, Software
- **Githubcodespaces** (slug: `githubcodespaces`) | variants: default, mono | …
```

`get_icon` is a `# Name` heading followed by `**CDN URL**: https://….svg`, and the
resolver takes the label from the heading and the address from the first `.svg` URL in
the text. A release that starts shipping `structuredContent` is read the same way.

## Read-only, and why that matters here

Five read tools and no write tool: `search_icons`, `get_icon`, `get_icon_url`,
`list_variants`, `list_categories`. A mention calls the first three and nothing else — the
list is declared on the catalog entry as `readOnlyTools`, and the resolver checks every
call against it, so a typo cannot reach a tool the page does not also name.

## Where the credential lives

Nowhere, because there is none: the library answers any caller. The definition the row
writes into `mcp.json` is the entire install — `npx -y @thesvg/mcp-server@latest` — and
the first start downloads the package, which is why a cold run gets a 90-second deadline.

→ [Connectors](../connectors.md) — the roster, the three kinds and the tiers
→ [MCP servers](../mcp.md) — the `mcp` kind, and the page an `mcp` row opens
