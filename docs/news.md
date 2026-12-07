[← README](../README.md)

# News

News reads the RSS and Atom feeds a workspace subscribes to, and shows what they last
said. It is a **reader**: one page reads, one settings tab writes, and there is no route
from the reader to a write of any kind. A source is an http(s) feed URL — or a route on
the workspace's one RSSHub instance — and nothing that needs a credential: no token, no
account, no OAuth round-trip. That is exactly why feeds are not connector rows.

The workspace reads its feeds **once**, in the main process, and every member sees the
same read. A snapshot is replaced only by a better answer, so a bad hour at one feed
never blanks the page.

<img src="assets/readme-features/news.webp" alt="The News reader in list mode: a lead headline over feed rows, each with its feed's mark and age, above the answered-feeds meter and the General / Trends tabs" width="820" />

| address | what it is |
| --- | --- |
| `/:workspace/news` | the reader — General and Trends |
| `/:workspace/news/:feedId/:rank` | one trend, at reading size |
| `/:workspace/settings?tab=news` | Workspace settings → News: the sources, the hub, the read window |
| `/:workspace/settings?tab=news&source=<id>` | one source's own page, where it is edited or removed |
| `/:workspace/settings?tab=news&pane=hub` | the Hub pane — what the workspace reads *through* |
| `/:workspace/settings?tab=news&hub=rsshub` | one hub's page: the instance address and its check |

## A source is one of three things

| kind | what it is | what the file holds |
| --- | --- | --- |
| `preset` | one of the three feeds the app ships | `url`, `limit` |
| `feed` | any RSS or Atom URL a person pastes | `url`, `limit` |
| `rsshub` | a route on the workspace's one RSSHub instance | `route`, `params`, `limit` |

Every source also carries `id`, `label` and `addedAt`. An `id` is an address — it appears
in `?source=<id>`, in `?feed=<id>` and in the trend page's own path — so it is slugged
once, and a duplicate id is refused rather than suffixed.

**Presets** exist so the first source costs no typing. They are choices inside **Add
source**, not connector rows, and not special rows afterwards: adding one writes an
ordinary source with `kind: 'preset'`.

- **Google trends** · `https://trends.google.com/trending/rss?geo=ID` — the one feed the
  **Trends** tab reads. A different country is the same source pointed elsewhere, which
  the Feed URL field is for.
- **r/indonesia** · `https://www.reddit.com/r/indonesia/hot.rss`
- **entity releases** · `https://github.com/agung2001/entity/releases.atom`

## The read

A read fetches every installed source, keeps what answered, and writes the result to one
snapshot per workspace. It runs in the main process, **credentialless**, and the policy
is applied where the request actually happens — not in the renderer.

| what | value | why |
| --- | --- | --- |
| read window | `1`, `6` or `24` hours, per workspace, default `6` | a feed is not a live socket; moving the window changes when the *next* read is allowed, never what a source has already read |
| per-source ceiling | `1`–`500` items, default `100` | one aggregator returning 300 items cannot flood the list; the source's own count stays available to the probe |
| timeout | 30 s | above the worst **cold** RSSHub answer (21–23 s), not above the worst answer ever |
| body cap | 512 kB | a stuck or hostile feed cannot stream forever |
| scheme | `http`/`https` only | re-checked on the URL that answered, so a redirect cannot leave http(s) |
| credentials | none | a URL *is* the whole feed, so there is no token to leak into a window |

Four behaviours are worth knowing, because each one is a state the page shows:

- **A source added since the snapshot is read at once.** Adding a feed in Workspace
  settings → News is visible on the next open without a second click.
- **One source failing is one row's failure.** The others answer, the snapshot is written,
  and the failing row keeps its own sentence (`bbc returned 429 Too Many Requests`,
  `timed out after 30s`, `answered HTML, not a feed`).
- **Every source failing keeps the last good snapshot.** It is returned marked *stale* with
  the time it was read, and it is never overwritten with an empty one.
- **No source and no snapshot is an empty workspace, not a failure.** It answers empty, so
  the page draws its empty state instead of announcing `0 feeds failed`.

**Refresh** on the reader and **Read now** in the settings tab both skip the window — the
verb means what it says.

## Two tabs, disjoint source sets

The tab is a **source boundary**, not a sort. General reads every news feed; Trends reads
only the feeds whose URL is `trends.google.*`. That is why the tab strip is the filter and
why the source rows inside it are only the sources that tab actually reads.

### General

- Ordered by when the feed published the item, newest first. There is no sort control: a
  toggle that changed nothing would be a control that lies.
- The search runs over the **title and the provenance line**, never the article body,
  which is never fetched. A match is therefore always a match on something on screen.
- One select narrows to a single source, with each option carrying its own count, and
  `leaving` for a source that was removed elsewhere.
- 25 items per page; `Previous` / `Next` and their label are the pager.
- Each row is a link to the story. A feed that ships a picture gets it in the mark's slot —
  and a picture that fails to load falls back to the feed's mark rather than a broken
  glyph.

### Trends

- One feed, every row carries a figure, and `Rising` is the default: Google's volume
  figure leads and a tie falls back to the feed's own order, so a re-render never
  reshuffles equal rows. `Newest` sorts by publish time.
- A trend's own `<link>` is the feed's XML, not a story, so a Trends row opens a **page in
  this app** rather than sending a reader to a page of angle brackets.

### One trend

`/:workspace/news/:feedId/:rank` draws the four facts the store returns — volume, position,
when the feed carried it, which feed — plus the one thing a trend cannot say about itself:
**What happened**, the up to three stories Google attaches to it. The only way out is
Google's own page for the same query, `Explore on Google Trends`.

Volume is printed exactly as the feed prints it, `10000+` included. The bar is scaled
against the biggest figure on the page it is drawn beside — the trend page measures it
against this feed's own read — because `10000+` appears as often as `100` and an absolute
scale would read as a score. Rank is the feed's own position and is never renumbered by a
filter — a renumbered rank would claim the filtered set is the whole set.

## A hub is not a source

RSSHub turns a route into a feed. One **instance** of it serves many routes, which is what
makes it a hub and not a source. So the instance is **one URL per workspace**, never one
per source:

- Every `rsshub` row holds a route and its parameters, and the address is built at the edge
  (`<instance><route>`), so moving the instance is one field and every source follows.
- The address is **saved before it is proven**: a self-host that is down is a fact about
  the host, not a typo. **Check instance** is what proves it, and its verdict is printed
  back in one sentence.
- The picker offers a snapshot of the public instances listed in RSSHub's own docs, with
  where that list came from printed beside it, plus a custom address for a self-host.
- `rsshub.app` is refused **by name**, before any request: it answers behind Cloudflare
  with an HTML challenge. It is also absent from the offered list, so nobody is offered a
  choice the save would reject.

### Adding a route

**Add source → RSSHub route** exists only once the instance can answer — an instance that
cannot list a namespace cannot offer a route, and a greyed tab with no line beside it is a
question with no answer. The route pane:

- opens with a curated shortlist of 15 namespaces, then the routes of the one you pick;
- keeps a route this instance cannot serve **in the list, with the reason**
  (`requireConfig` / `requirePuppeteer`), so a person learns why instead of wondering where
  it went;
- fetches the whole registry (3.1 MB, 1,589 namespaces) only on an explicit **Load all
  namespaces**, and caches it for a day as a compact name-and-count list (~60 kB);
- previews the real address before it is saved — the same fetch policy as a read, including
  a sentence for a cold route that timed out on its first upstream fetch.

A route with a required parameter still empty is refused at save time, and a route with an
optional one (`:name?`) drops that segment instead of leaving a `/undefined` on somebody's
server.

## What it refuses, and where

| refused | when | the sentence |
| --- | --- | --- |
| a `file:` or other scheme | save, and again at fetch | "A source reads an http or https URL — that is the only scheme News fetches" |
| `rsshub.app` | save, and before any request | answered behind Cloudflare, refused by name |
| an HTML page | fetch, by content type and by the body's own first tag | `answered HTML, not a feed` |
| a body over 512 kB | fetch | `larger than 512 kB` |
| a redirect off http(s) | fetch, on the URL that answered | `redirected away from http or https` |
| a route with a required parameter empty | save | names the missing parameters |
| an `rsshub` source with no instance | save | "Save the RSSHub instance first" |
| a duplicate id | save | names the source already read |
| a window that is not 1, 6 or 24 | save | names all three |
| a ceiling outside 1–500 | update | refused, not rounded |
| an unknown id on update or remove | write | "That source is not in this workspace" |

A stored value outside the range is **clamped on read** and **refused on write**: a page
that cannot read its own ceiling should show the default, not fail to render, while the
moment somebody can still fix the number is the moment to say no.

## Coming from Connectors

Feeds used to be connector rows with `kind: 'rss'`, and twelve branches on the connector
surfaces existed only to say "this is not really a connector". The move is one-way and
happens on the first open of either surface:

- every `rss` row in the workspace's `connectors.json` becomes a source in
  `news-sources.json`, keeping its URL, its label, its ceiling and its added date;
- the three shipped feeds keep `kind: 'preset'`; anything else was a URL somebody pasted;
- `connectors.json` is rewritten without those rows and keeps everything that is really a
  connector;
- the count is stamped in the document as a **pending notice**, and Workspace settings →
  News is the one surface that reports and clears it — "3 sources moved from Connectors. They
  read the same URLs as before, so nothing on News changes." A second open reports zero.

## Files, and the verbs that touch them

| file | lives in | holds | written by |
| --- | --- | --- | --- |
| `news-sources.json` | the workspace | sources, the instance, the read window, a pending notice | the settings tab only |
| `news-snapshot.json` | the workspace | the last read: feeds, items, `readAt` | the main process only, replaced whole |
| `rsshub-cache.json` | the workspace | namespace routes and the compact registry, a day each | the RSSHub catalogue |

A source is workspace state, like `goals.json`: it travels with the workspace and it holds
no secret, because a feed URL *is* the whole source.

| call | what it does |
| --- | --- |
| `news.read` | the snapshot, optionally skipping the window |
| `news.probe` | "does this URL answer, and with what?" — one fetch, nothing written |
| `news.sources.read` | the whole document, the presets, the hubs, the public instances, the notice once |
| `news.sources.add` · `update` · `remove` | one source; every write answers the whole document |
| `news.sources.instance` · `window` | the workspace's instance and its read window |
| `news.sources.migrate` | the one-way move out of `connectors.json`, also run by a read |
| `news.rsshub.check` · `namespaces` · `all` · `routes` | the instance's own catalogue, cached a day |
| `news.rsshub.probe` | a route's address, built here, handed to `news.probe` |

## What News deliberately does not do

- **No write from the reader.** No read/unread state, no starring, no "mark all seen", no
  local sort that would disagree with the file.
- **No article body.** Only the feed's own title, link, date, picture, and — for a trend —
  its volume and attached stories. That is why search never matches a body.
- **No scoring or enrichment.** Volume is Google's figure, printed back; rank is the
  feed's position. Nothing is estimated, and `Rising` orders those two given numbers.
- **No per-member sources.** The feeds are the workspace's, read once and identical for
  everyone in it — a workspace record, not a personal subscription.
- **No notifications.** A read that fails outright is a toast with a retry plus a note on
  the page, and one feed's failure is a row. News pushes nothing anywhere.
- **No credential.** There is nothing to connect, refresh, revoke or leak.

## Where it is checked

`tests/unit/news-feed.test.cjs` covers the read: RSS and Atom parsing, the per-source
ceiling, the HTML refusal, one feed failing without taking the page down, and every feed
failing without blanking the last good snapshot. `tests/unit/news-sources.test.cjs` covers
the document: the one-way migration, a route built into an address from its parameters, and
a `file:` URL and `rsshub.app` refused at the door.
