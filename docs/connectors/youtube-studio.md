[← Connectors](../connectors.md)

# YouTube Studio

<img src="../assets/connectors/youtube-studio.webp" alt="The YouTube Studio connector page: connected, with one account's scopes and refresh time in the accounts table, Analytics and comments chosen on the tier cards, and the In the chat card showing the syntax @youtube-studio:&lt;account&gt;[:&lt;channel&gt;]:&lt;what&gt; [&lt;days&gt;]" width="820" />

Views, watch time, subscribers, revenue and comments from your own channel — the numbers
Studio shows, read as the account that owns them. It is the only connector here whose
mention takes **three** segments before the query, because one Google login can manage
several channels.

## The mention

`@youtube-studio:<account>[:<channel>]:<what> [<days>]`

| you write | you get |
| --- | --- |
| `@youtube-studio:avery:summary 28` | the four Studio KPIs, their change, and the top videos |
| `@youtube-studio:avery:main-channel:traffic 90` | where those 90 days of views came from |
| `@youtube-studio:avery:unreplied` | the comments with no reply yet |

The account segment comes first, as every account-bearing connector does. **The channel
comes next and is optional**: leave it out when the login manages one channel. It is
recognised by not being a keyword, so `summary` is a thing to read and `main-channel` is a
channel — a title, a slug of it, an `@handle` or the raw `UC…` id all work.

Then *what*: `summary`, `videos`, `video`, `traffic`, `subscribers`, `comments`,
`unreplied`, `playlists`, `revenue` or `search`. The optional trailing number is the window
in days, defaulting to 28 — Studio's own default.

`unreplied` is the newest comments with no reply, which is the one thing Studio buries two
clicks deep. Revenue needs the monetary scope; without it the row **says so instead of
printing zero**.

Every window is computed against the report's own end date, never the clock, so an old
answer cannot look fresh.

## Adding a second channel

**A Google sign-in is one channel, not one login.** The token a consent returns acts as
the channel Google handed back — `channels.list?mine=true` answers that one and no other
— so a brand account, a network's channel or a client's needs its **own sign-in**: press
Connect on the Accounts card again and choose that channel. The second consent is a
second *grant*, not a replacement, and the tab lists both.

Two things make that work: the refresh token is keyed with the channel on the end
(`youtube-studio:<account>#<channel>`, in `oauth-secrets.json`), and the account row
records which channel each grant signed in as — so the tab reads each channel with the
token that can actually see it. The callback receipt names the channel, so a sign-in that
handed back the channel you already had says so instead of looking like nothing happened.

Google still enumerates one channel per token, so the chip row is every grant **plus**
anything added by name:

- the `+ Add channel` chip takes a Studio link, an `@handle`, a bare handle or a `UC…` id;
- the reference resolves against the channel's **public** data first, so the answer names
  the channel instead of echoing what was pasted;
- the grant is then checked with **one** Analytics query over the shortest settled window.
  A refusal (Google's own `403`) writes nothing and says so; a grant that cannot check
  right now still binds, because a spent quota is not a fact about the channel.

A binding stores an id, a name and when it was added — **never a number**. Subscribers,
views and the uploads playlist are read from Google on every visit, so a chart cannot
show last month's figures under today's heading, and a dead token still names its
channels. A login that manages more than twenty needs a different tool.

Only a hand-added binding can be removed from the tab: a channel a grant covers is
answered on every visit, so removing it there would come straight back. Removing the
account removes all of its grants together.

## Where the credential lives

`~/.entity/oauth-accounts.json` for the row a page reads, and `oauth-secrets.json`
beside it for the refresh token, `0600`, in a file no call-table entry returns. The
analytics scope is asked for at consent time and named on the tier card before you grant
it. A channel sits on that same public row as a **binding** — an id, a name, a timestamp,
and whether a grant signed in as it; the token behind a grant is in the vault, keyed with
the channel, and never reaches a page.

## Ask instead

You do not have to remember the syntax above. Say it in words and Entity matches
this connector before the turn starts, then hands the read to the model:

- “what do you know about my channel”
- “how is the SHELF channel doing”
- “which uploads are decaying”

It answers to `youtube`, `channel`, `kanal`, `video`, `views`, `penonton`, `subscriber`, `decay`, `turun`, `mati`, `performance` — kept in this connector's descriptor, not in the chat.
A word this row does not claim is not answered here; adding one is a line in the same
file. Every sentence above is run against the router by
`tests/unit/connector-router.test.cjs`, so a documented example that stops working
fails the build.

→ [YouTube](youtube.md) — the catalogue, as opposed to the channel's own numbers
→ [Connectors](../connectors.md) — the roster, the tiers and the consent round-trip
