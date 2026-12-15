[← README](../README.md)

# Connectors

A connector is one row in one roster: something this workspace can reach. **Workspace
settings → Connectors** is that roster. Before it there were three answers to "can this
workspace reach that service" — `~/.entity/integrations.json` for the machine-wide
switch, the workspace's `mcp.json` for the binding, and each harness's own config on
this machine. One question, three places, and the *scope* was never stated — which is how
a definition people believe they shared turns out to be one laptop's. Connectors adds no
fourth store: it merges the three into rows that carry a scope, and writes back through
the store that owns each field.

## One roster

<picture><source srcset="assets/readme-features/connectors.webp" type="image/webp" /><img src="assets/readme-features/connectors.poster.jpg" alt="The Connectors roster with nine rows, each stating its kind, scope and status — a rejected YouTrack token, a GitHub CLI not signed in, a mailbox with one of two accounts signed in, three MCP servers and one parked server" width="820" /></picture>

The bulk MCP list is gone. `:workspace/mcp` and `:workspace/mcp/:name` are permanent
redirects into the roster — `:workspace/connectors/:id` is the page one connector opens,
whatever its kind. An MCP server is one *kind* of connector row, not a page beside the
others.

| pane | what it holds | the verbs |
| --- | --- | --- |
| **Installed** | what this workspace has | test, remove, uninstall |
| **Built-in** | catalog entries this workspace has *not* installed | install |
| **Machine** | what another app declares on this computer, one row per server name | copy here |

A server in the pool with no connector row is **unmanaged**: shown, not hidden, because
that is where a token lives. A definition that only works on the machine that wrote it —
a loopback URL, a command inside a home directory — arrives from a teammate *parked*, with
the reason.

## Three kinds

| kind | what it is | its credential lives in |
| --- | --- | --- |
| `mcp` | a server definition, bound to this workspace's `mcp.json` | `mcp.json`, `0600` |
| `cli` | a binary on this machine with a declared self-report | the CLI's own store |
| `rest` | a service reached over HTTP | a `mcp.json` header, an OAuth account, or a pasted API key |

`kind` is what the runtime needs, not a label: an `mcp` row writes a binding, a `cli` row
stores the `argv` and exit code that mean "usable" (`gh auth status`, nothing guessed for
it), and a `rest` row is a URL plus whatever its binding names. A `rest` row with
`oauth: true` is **account-bearing** — it holds several accounts, and it is the only kind
that does.

The three kinds are what the *runtime* needs. A row can still behave unlike its kind:
`tailscale` is a `cli` row with no credential at all, and it is described with its own
page below.

## Built-in versus added

The catalog is the one list of what the app ships, and every surface reads it: the
Built-in pane, the add sheet's cards and the composer's mention menu are three doors on
one table. Entity ships twenty-four — `discord`, `telegram`, `gmail`, `google-drive`, `google-calendar`, `youtube`,
`youtube-studio`, `x`, `habitify`, `threads`, `fitbit` and `lynk` account-bearing, `discord` and `telegram` write-only with a destination credential on this machine
(`habitify` reads through its provider's remote MCP server, and signs in with a client it
registers itself; `threads’` token is pasted rather than consented); `orca`, `youtrack` and
`github` the three the composer offered before connectors existed (`youtrack` is an `mcp`
row, the other two are `cli` rows); `maka` and `open-design`, the MCP-backed ones —
`open-design` launches from the workspace's own `skills/` directory, so its definition
travels; `thesvg` and `inspo`, two public MCP servers with **nothing to paste** — each
carries the service's own published `npx` command as its `server`, so installing writes a
definition and asks for no credential at all; `clockify` and `pexels`, whose credentials are one API key pasted once instead of
an OAuth account (`clockify` also keeps its workspace id and timezone as workspace state
beside it); `arxiv`, a `rest` row whose binding is an address and no key; and
`tailscale`, a `cli` row that behaves like none of the others — it authenticates
nothing, stores no token, and reads one machine-local daemon, so it carries no `@` form
and gates one web server instead; and `chrome-devtools`, an `mcp` row that drives the
Chrome this machine already has open, which carries no `@` form either. A custom row is
whatever a person adds: real, working, and
shipping no resolver — so it offers no `@` form either.

**A feed is not a connector, and the three that used to sit here are gone.** A URL has no
credential, no account and no binding, so `google-trends`, `reddit` and `entity-releases`
are presets inside Workspace settings → News — see [News](news.md) — and their old `rss` rows
migrate there on the first open.

**Installing records a definition, never a credential.** An `mcp` entry writes a
placeholder binding only when the workspace has none, because installing must not invent
a URL; a `cli` entry is done once installed, since the binary and its sign-in are this
machine's; an account-bearing entry lands with **zero accounts** and the page's empty
state, because installing a connector is not connecting a mailbox. `connectors.json` is
the index and syncs; `mcp.json` stays the binding, never renamed or moved, because it is a
runtime contract rather than a settings file.

## The connector page

**The page is readable before the connector is installed.** Reaching it from the Built-in
pane shows the same address with the pitch filled in — what the service gives you, the
mention it answers, where its credential would live — and the configuration cards held
back, because an uninstalled connector has no binding for an accounts card or a token box
to write to. One **Install** button turns it into the installed page in place.

`:workspace/connectors/:id` picks its shape from the row's `kind` — never from which route
object matched. Each fact is stated once, in the rail: **kind**, **scope**, **binding**,
**mention**, **origin** (`built in` or `added in this workspace`) and **status**. An MCP
row adds what the server actually reported — transport, the tool list with its search and
its `read`/`write` split — and the `every entity` chip that puts the no-per-entity rule
where somebody would look for the exception. An account-bearing row adds the accounts card
instead. A `cli` row has no credential field, deliberately: that credential is the CLI's,
and a box that pretended to hold it would lie about where it lives. **Test connection**
runs the service and prints what came back — projects, an identity, the scopes it holds —
and a refusal leaves the row unchanged, saying nothing was saved.

## Accounts, and the consent round-trip

<picture><source srcset="assets/readme-features/connector-accounts.webp" type="image/webp" /><img src="assets/readme-features/connector-accounts.poster.jpg" alt="A Gmail connector page: the binding shows an OAuth loopback redirect, three tier cards with Read and label chosen, and two accounts — one connected, one missing a scope and marked needs sign-in with a Sign In button" width="820" /></picture>

An account is a credential, so it is not a definition and does not travel. Connecting one
is the OAuth 2.0 loopback flow: a server starts on `127.0.0.1` for the redirect (an
OS-chosen port where the provider allows one, a fixed port where it validates the callback
by exact match); the **system browser** opens the consent screen, never a webview, because
a webview would defeat the provider's own "this app wants access" screen; the provider
redirects back with `code` and `state`, or with `error=access_denied`; and the code is
exchanged over HTTPS with **PKCE S256**, the profile read once to name the account. One
app-wide OAuth client per machine, not one per workspace — a client per workspace would
put the same secret in a synced folder N times. It is asked for once, in the card, stored
`0600`, and only a hint is read back.

Google's console hands out a `credentials.json`, so the card also takes one — dropped or
picked. The file is a courier, not a store: the renderer reads its text through the File
API and the **main process** parses it and refuses what cannot work (a service-account key,
a Web-application client, a missing field), then writes the same entry the typed form
writes. No copy of the file is kept and nothing about it is rendered but the client id and
a mask.

The accounts live in `~/.entity/oauth-accounts.json`, beside `integrations.json` — not in
the workspace — because a credential is not a definition and must not sync. **Every read
is reduced to eight fields**, so a page cannot render what it was not given, and the
refresh token sits in a file no call-table entry returns. `connector-tokens.json` is the
second vault, also `0600` and atomic, for the one credential kind that never refreshes: a
pasted API key, one per connector, of which a page learns only `{ configured, hint }` and
the hint is the last four characters. In the account file, `email` and `localpart` name the
row and the scope segment a mention takes; `scopes` and `missing` are what this account
holds and what a tier asked for and the provider refused; `status` is `connected`, `needs
sign-in`, `signing in` or `parked`; `addedAt` and `refreshedAt` are when the consent
landed and the last successful refresh. An account whose sign-in expired is **skipped,
not failed**: a mention spanning several mailboxes names the one that did not answer.

## Tiers

`read` → `write` → `full`, cumulative — a write scope with no read scope cannot see what
it is replying to — and chosen **per connector, per workspace**, on the index row in
`connectors.json`. Two rooms may want different access from one mailbox, and a person who
lowers it to `read` sees that in the card before the next consent. Changing it does not
touch a token: the next **Connect** asks for the new set, and an existing account keeps
what it has until it is re-consented. Each tier prints the scopes it will ask for, in the
short form the provider displays.

## Mentions

An installed row offers its `@id:` form **only when a resolver ships for it**; a row with
no resolver is context-only and says so rather than promising an `@` to silence.

| mention | reaches |
| --- | --- |
| `@gmail:<account\|all>:<query>` | messages, one mailbox or every connected one |
| `@drive:<account\|all>:<query>` | files, by name, contents or Drive's own query language |
| `@youtube:<account\|all>:<query>` | videos, searched as that account's grant |
| `@youtube-studio:<account>[:<channel>]:<what> [<days>]` | the channel's own analytics, comments and traffic |
| `@x:<account\|all>:<query>` | recent posts, retweets excluded |
| `@threads:<account\|all>:[posts\|replies\|insights:]<query\|post-id>` | recent posts, the replies under them, and the 30-day numbers |
| `@habitify:[<habit>:]<date\|today\|yesterday>` | the habits a day was scheduled, and whether they were done |
| `@maka:[<vault>:]<query>` | notes, in one vault or across every vault |
| `@opendesign:<artifact\|file\|search>:<query>` | an artifact, one file, or a search across the design workspace |
| `@thesvg:[ui[:<look>:]\|url:]<query>` | brand or interface marks, with their variants — or one `.svg` file |
| `@inspo:[search:]<brief>` · `@inspo:color:<hex>` | the macrostructure an archive picks for a brief, and the pages behind it |
| `@clockify:<project\|login>:<monday\|this week>` | the hours one project or one person logged in a week |
| `@pexels:[videos:\|id:]<query>` | photos, or clips, as files an agent can read |
| `@youtrack:[<PROJECT>:]<query>` | issues, scoped to a project key or searched |
| `@orca:<project>[:<path>]` | a project's real path, or one file inside it |
| `@github:<owner/repo> \| <query>` | one repository by full name, or a search across what the token can see |

The scope segment is **required**, and `all` is explicit: there is no implicit "no scope
means every mailbox", which is what made the first word ambiguous. A word that is not one
of your accounts is an error rather than a search, so a typo cannot quietly read the wrong
mailbox. The query is the rest of the line; the instruction goes on the next line.

A mention **on a line of its own is the whole question**, and the app answers it: the rows
the mention resolved are written into the transcript as the reply, and no agent runs. Asking
for `@youtube-studio:avery:summary` is asking for the numbers, and handing that to a
YouTrack-first agent turned it into a search of the board instead. Put a sentence under it
(`@gmail:all:invoice march` then `summarise what is due`) and the turn runs as usual, with
the rows already in hand.

A **reference** — `@orca:<project>`, `@thread:<id>` — is a name, not a query, so a sentence
after it is an instruction on the same line: `@orca:entity I want to redesign the member
page` names the repository and then says what to do with it, and the turn runs with the
path resolved above your words. Only the name alone is a read that answers itself; a path
inside a project (`@orca:Atlas:src/app.ts`) still does.

## Asking instead of typing

A mention is exact, and it is also syntax to remember: `@youtube-studio:avery:summary 28` is
not what a person says. So every connector that can answer a *sentence* carries its own
vocabulary — `routing` in `electron/connectors/<id>/connector.cjs` — and one router
(`electron/connector-router.cjs`) matches a message against those lists before the turn is
built. The rows are read by the connector itself and handed to the harness exactly as a
mention's would be, with the same rule attached: use these numbers, name the source, and a
source that could not be read is `unknown` — never estimated.

Nothing in the chat path holds a second vocabulary. A word a connector does not claim is not
answered by it; teaching the app a new word is one line in that connector's folder.

| connector | answers to | samples it documents |
| --- | --- | --- |
| **Orca** | `orca`, `repo`, `worktree`, `repository`, `codebase` | “what repos do I have here”<br>“show me the codebases on this machine” |
| **Google Calendar** | `calendar`, `kalender`, `schedule`, `jadwal`, `meeting`, `rapat`, `agenda`, `event` | “what's on my calendar tomorrow”<br>“jadwal rapat minggu ini” |
| **YouTube Studio** | `youtube`, `channel`, `kanal`, `video`, `views`, `penonton`, `subscriber`, `decay`, `turun`, `mati`, `performance` | “what do you know about my channel”<br>“how is the SHELF channel doing” |
| **Clockify** | `clockify`, `timesheet`, `hours`, `jam`, `tracked`, `billable` | “how many hours did we track this week”<br>“jam kerja minggu ini” |
| **Habitify** | `habitify`, `habit`, `kebiasaan`, `streak`, `routine`, `rutinitas` | “how are my habits today”<br>“streak gue masih jalan” |
| **Fitbit** | `fitbit`, `steps`, `langkah`, `sleep`, `tidur`, `workout`, `olahraga`, `calories`, `heart rate` | “how did I sleep last night”<br>“berapa langkah hari ini” |
| **Tailscale** | `tailscale`, `vpn`, `tailnet`, `mesin`, `tunnel` | “which machines are on the vpn”<br>“mesin mana yang online” |
| **GitHub CLI** | `github`, `pull request`, `commit`, `merged`, `merge`, `prs` | “what merged this week”<br>“open pull requests on entity” |
| **YouTrack** | `youtrack`, `issue`, `ticket`, `tiket`, `sprint`, `backlog`, `bug`, `isu` | “what's blocked in the sprint”<br>“tiket yang masih open” |
| **Lynk.id** | `lynk`, `sales`, `sold`, `penjualan`, `terjual`, `order`, `pesanan`, `revenue`, `omzet`, `product`, `products`, `produk`, `katalog`, `catalog`, `catalogue` | “what sold this week”<br>“omzet bulan ini” |
| **Google Trends** | `trend`, `trending`, `trendjacking`, `tren`, `viral`, `ramai` | “what's trending right now”<br>“cek tren hari ini” |

**Three rules hold this together.**

- **A claim, not a guess.** An unmatched sentence reads nothing — a pricing page does not open
  the YouTube connector. Titles are matched whole first, so "Avery Studio" is not read as
  "Avery Studio (SHELF)".
- **A shared word needs a winner.** `channel`, `video` and `views` belong to more than one
  connector, so a card may list `defers: ['youtube-studio']` and yields when both match. A unit
  test fails the build if two cards claim a word and neither defers.
- **A documented sample has to work.** Every sample in the table above is run through the router
  by `tests/unit/connector-router.test.cjs`; a sentence the matcher drops fails the build, because
  a page that documents an example nobody can use is worse than an empty page.

Two things this deliberately does **not** do. It does not route MCP servers — their tools are
already in the harness's own list, and a second router for them would be a second answer. And it
does not give a turn a way out: a chat turn with no base directory of its own works in an empty
scratch one, and the instructions say that a read which is missing is named, not hunted for on
disk. A receipt on every turn (`execution.connectors`, `execution.explored`) says which
connectors answered and whether anything outside the turn's directory was touched.

## Write-only message connectors: Discord and Telegram

Two connectors send a message and read nothing. Neither has an `@` form or a
routing vocabulary: a message speaks to a room, so every door **proposes first**
and sends only on a press.

- **Discord** — one webhook per channel. Each destination has its own `0600`
  webhook credential in `connector-tokens.json` on this machine; the page shows
  only its last four characters. Adding or replacing a URL refuses a host outside
  `discord(app).com/api/webhooks/` before any request. Testing is a GET of the
  webhook and posts nothing; a deleted webhook renders `gone · 404 · deleted`
  with Replace and no Remove. A part is at most 2000 characters: 2140 is refused
  as `over · 2140 / 2000`, never cut.
- **Telegram** — one bot token, verified with `getMe` before it is saved (`0600`,
  last-four hint), plus chats added through `getChat`. A chat that never started
  the bot renders `cannot reach · 403 · blocked` and cannot be selected. A text
  over 4096 characters is split into ordered parts of at most 4096 (a
  9000-character message becomes three parts); at most five parts are sent and a
  failed part stops the chain before the next.

Every send uses one verb and writes a receipt in `<ws>/outbox.json` naming the
destination, with each part's own id so Retry never re-sends a part that has one.
The three doors are the **connector page** (destinations + Send), an automation's
**Output → Send a message** (drafts wait in the Outbox; *Send automatically*
defaults off and the Outbox header states the mode), and a **chat proposal card**.
The workspace's own catalogue files are listed in every turn's brief so a question
about e.g. the Katalog Produk can open the real file on the shelf.

## One page per connector

A connector with a page of its own is listed here — what it reaches, where its credential
lives, and the mention it answers. The four rows below the last line have no page yet; they are
documented by their row in the roster and by *Asking instead of typing* above, which is the only
form they answer to.

| connector | connector | connector |
| --- | --- | --- |
| [Orca](connectors/orca.md) · `@orca:` | [GitHub CLI](connectors/github.md) · `@github:` | [YouTrack](connectors/youtrack.md) · `@youtrack:` |
| [Maka](connectors/maka.md) · `@maka:` | [Open Design](connectors/open-design.md) · `@opendesign:` | [Gmail](connectors/gmail.md) · `@gmail:` |
| [Google Drive](connectors/google-drive.md) · `@drive:` | [YouTube](connectors/youtube.md) · `@youtube:` | [YouTube Studio](connectors/youtube-studio.md) · `@youtube-studio:` |
| [Habitify](connectors/habitify.md) · `@habitify:` | [Clockify](connectors/clockify.md) · `@clockify:` | [X](connectors/x.md) · `@x:` |
| [Threads](connectors/threads.md) · `@threads:` | [Pexels](connectors/pexels.md) · `@pexels:` | [theSVG](connectors/thesvg.md) · `@thesvg:` |
| [Inspo](connectors/inspo.md) · `@inspo:` | [Tailscale](connectors/tailscale.md) · no `@` form, one server gated | [Chrome DevTools](connectors/chrome-devtools.md) · no `@` form, the browser you already have open |

No page yet: **Google Calendar**, **Google Trends**, **Fitbit** and **Lynk.id** — each answers to
words (see *Asking instead of typing*); their tabs are drawn from `connectors/<id>/dashboard.cjs`.

## What it deliberately does not do

- **No credential sync.** An account is a refresh token on this machine. A teammate who
  opens the same workspace sees the connector row, no accounts, and connects their own.
- **No per-entity connector.** A connector is the workspace's or it is not, and one agent
  cannot reach a service its siblings are denied. An `mcp:` line left in an older entity
  file is ignored by the reader.
- **No proxy.** Entity resolves a mention, hands over a definition, or files a token;
  between the agent and the provider there is nothing of ours.
- **No webview sign-in.** The consent screen is the system browser, at the provider's
  real address, with the provider's own address bar above it.
- **No guessing at a definition.** Installing an `mcp` entry the workspace has no binding
  for writes a placeholder, not an endpoint — unless the catalog ships the server's own
  command (`chrome-devtools`), and then exactly that command is what lands.

## Related

- [MCP servers](mcp.md) — the `mcp` kind in full, and how each harness receives the set
- [Security](security.md) — the trust boundary, and where a credential may sit
- [Remote workspaces](remote-sync.md) — what a teammate's connector lands as, and why a
  machine-bound one arrives parked
