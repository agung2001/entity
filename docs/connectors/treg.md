[← Connectors](../connectors.md)

# Treg

**One pasted API key for 4,400+ agent tools.** Treg is a catalog and proxy for external
data and generation models — SEO, SERP, backlinks, enrichment, ads, social, scraping,
images, video and voice. Search is free; a tool call is metered against the team's
prepaid balance and reports what it actually cost.

## The mention

`@treg:<query>` searches the catalog for free. `@treg:<tool-id> key=value ...` calls one
explicit tool, with a visible price guard.

| you write | you get |
| --- | --- |
| `@treg:backlinks for a domain` | matching tools, each with its id, price, provider, reliability and call template — no paid call |
| `@treg:keyword search volume` | the catalog's keyword-volume tools, with their prices — no paid call |
| `@treg:seranking.web.backlinks.list target=example.test limit=5` | one explicit metered call, capped and cost-reported |

A search with no match says so plainly:

> no tool in the Treg catalog for “…”

No provider, price or tool is invented for a miss.

### Calling a metered tool

A call happens **only** when the first word after `@treg:` is an explicit catalog tool id
(a dotted id such as `seranking.web.backlinks.list`) followed by `key=value` arguments.
The router and the composer preview only ever run catalog search — neither can spend a
call.

A call is capped at **$0.01** by default. If the catalog lists the tool above that cap,
the mention refuses **before sending anything** and names the listed price and the
`max_cost_usd=<usd>` argument that would allow it. The largest cap a mention accepts is
$1. Every call sends `X-Treg-Route-Max-Cost` as its hard ceiling, and the returned row
reports the actual `X-Treg-Cost-Micro`, the cap, the call id and `X-Treg-Result-State`.
A valid no-match answer carrying `X-Treg-Result-State: empty` is reported as an empty
result with its real charge — never as an error or a guess. Provider answers are bounded
to twelve rows, and media rows prefer file URLs (`image_url`, `video_url`, `audio_url`,
`file_url`) over HTML page links.

## Where the credential lives

One token, pasted once on the connector's page and **checked there** with a free
authenticated read (`GET /calls?limit=1`) before it is saved. A rejected token rolls back
— nothing is written. It lives in `~/.entity/connector-tokens.json`, `0600`, atomic,
never in `connectors.json` or `mcp.json`; a page learns only `{ configured, hint }` and
the hint is the last four characters.

The REST API uses `X-Treg-Token`; the token never appears in a row, note, URL or log line.
A **personal** sign-in token also needs `X-Treg-Org: <team-slug>`. That slug is workspace
state — stored on the connector's index row under `fields.org`, not in the token vault —
and sent as `X-Treg-Org` when present. A **team** token carries its team and needs no slug.
A 401 names the likely causes — invalid or revoked token, a missing `X-Treg-Org`, or no
team — and a 400 asking treg to choose an org points at the team-slug field on the
connector's page.

| refusal | what it means |
| --- | --- |
| `401` | the token is invalid/revoked, or a personal token is missing `X-Treg-Org` / a team |
| `402` | payment or a team balance is required; `route_max_cost` means the cap refused the call before charging |
| `403` | the team cannot use this tool or needs its own key |
| `429` | rate-limited; retry after the interval treg names |

Treg's own refusal headers — `X-Treg-Error`, `X-Treg-Cost-Micro`, `X-Treg-Result-State` and
`X-Treg-Routed-Tool` — are surfaced in the refusal sentence, not hidden.

## Connections

The connector page also carries Treg's **Connections** list — the provider directory
from `https://treg.to/oauth/providers` and the team's connected accounts/keys from
`/connections`. It is searchable, filterable (All / Your account / API key), and
bounded, with each provider's official Treg logo.

- **API key providers** get an **Add key / Replace key** dialog. The pasted provider
  key goes straight to Treg (`POST /connections/token`) and is never stored in Entity
  or returned to the renderer.
- **OAuth providers** get **Connect account**: Entity starts Treg's OAuth flow
  (`POST /oauth/start`), opens the consent URL in the system browser, and polls
  `/oauth/status/<state>` until it completes, then refreshes the list.
- **Connected** accounts/keys can be removed (`DELETE /connections/<id>`) or opened
  in Treg (`https://treg.to/app#connections`) when the provider needs a resource or
  second credential chosen there.

Calls made with a connected provider account or key are never metered by Treg, so
connecting one here makes its tools immediately usable through `@treg:`.

## Natural language examples

Two verified `$0` Treg lookups can be asked for in plain language — no mention
syntax needed:

- “cek apakah example.com domain disposable atau webmail” → calls
  `tomba.web.domain.disposable` and returns the disposable/webmail booleans.
- “apa kode negara indonesia” → calls `companyenrich.geo.countries.search` and
  returns the matching country rows, including the code.

## Ask instead

You do not have to remember the syntax above. Say it in words and Entity matches this
connector before the turn starts, runs a **free catalog search**, and hands the matching
tools and prices to the model. It never calls a paid tool from a sentence.

- “find a tool for backlinks”
- “search volume for this keyword”
- “cari tool untuk scraping”

It answers to `treg`, `backlink`, `search volume`, `scrape`, `scraping`, `cari tool` —
kept in this connector's descriptor, not in the chat. Every sentence above is run against
the router by `tests/unit/connector-router.test.cjs`, so a documented example that stops
working fails the build.

→ [Connectors](../connectors.md) — the roster, the tiers and the two vaults
→ [Security](../security.md) — the trust boundary, and where a credential may sit
