[← Connectors](../connectors.md)

# Inspo

Real production pages, with **what the archive measured on them** — palette, fonts, mode
and macrostructure. Inspo is an archive rather than an account: no key, no sign-in,
nothing to paste, and installing it writes one `npx` line into the workspace's `mcp.json`.

## The mention

`@inspo:[search:]<brief> · @inspo:color:<hex>`

| you write | you get |
| --- | --- |
| `@inspo:calm fintech pricing` | the macrostructure the archive picks, and five real pages for it |
| `@inspo:search:warm editorial homepage` | pages only — no pick, one row per reference |
| `@inspo:color:#f8b956` | the pages whose palette sits nearest that amber |

A bare brief is the orchestrator: the archive answers a **pick** — a macrostructure and
the rationale for it — plus a shortlist of runners-up. That answer carries no pages, so the
mention asks for the pages by the same brief and leads with the pick. One extra read, and
the row you read first is the one the archive chose.

`search:` skips the pick and lists pages. `color:` takes one hex and answers the nearest
palettes in OKLAB — measured, not guessed — and each row starts with the distance band it
came with (`Δ 0.011 from #f8b956`).

| part of a row | where it comes from |
| --- | --- |
| `Brex · Pricing · Feature Stack` | the page's own title, then `macro` with its slug prettified |
| `light · light / grotesk-sans / warm / inter · #fc5c04 #663c2c …` | `mode`, then `axes`, then the palette hexes |

## What the server sends

JSON text, under the archive's own keys — `slug`, `title`, `macro`, `mode`, `axes`,
`palette` (an array of hexes), `fonts`, `tags` — with no `site`, no page URL and no palette
object. `find_by_color` adds `whyThisMatches`, which is the band above. The resolver reads
those names and invents no label the archive did not send.

The archive also serves the same tools over HTTP at `https://inspomcp.dev/api/mcp`. The
shipped row is the `npx` line, so the definition travels with the workspace and a menu
keystroke never costs a request.

## Read-only

Fifteen tools, six of them read-only enough for a mention to call: `search_screens`,
`recommend`, `find_by_color`, `find_reference_components`, `get_reference_jsx`,
`get_collection`. A mention calls the first three. The list is declared on the catalog
entry as `readOnlyTools` and checked on every call.

## Where the credential lives

Nowhere, because there is none: the archive answers any caller. Installing writes
`npx -y inspo-mcp` into `mcp.json` — the whole definition — and the first start downloads
the package, so a cold run gets a 90-second deadline.

→ [Connectors](../connectors.md) — the roster, the three kinds and the tiers
→ [MCP servers](../mcp.md) — the `mcp` kind, and the page an `mcp` row opens
