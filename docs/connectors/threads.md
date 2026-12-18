[← Connectors](../connectors.md)

# Threads

The last 30 days of a Threads account — its posts, the counts beside them, and the
replies waiting underneath. **One account per row, several rows per connector**, the
same shape `@x:` and `@fitbit:` take; the credential is **pasted** rather than
consented, and every read is a GET.

## The mention

`@threads:<account|all>:[posts|replies|insights:]<query|post-id>`

| you write | you get |
| --- | --- |
| `@threads:all:posts` | the last 30 days of every account, each post with its views, likes, replies and reposts |
| `@threads:avery:insights` | one account's 30-day totals and the three rates |
| `@threads:all:replies` | the replies under each account's newest few posts |
| `@threads:avery:replies:1789012345678901` | the replies under one post |
| `@threads:all:launch week` | the posts whose text holds both words |

The scope is first and **required**: `all`, or a username. A word that is not an
account here is an error that names the accounts that exist, so a typo cannot quietly
read the wrong audience.

A reader word picks the shape — `posts` (the default), `insights` or `replies` — and a
first word that is not one of the three is a filter over the post text, because the
likeliest thing to type there is a word from a post.

`insights` groups by metric, not by account: `@threads:all:insights` is eight lines
with each account's own figure beside the number, not twenty-four lines that spend the
row ceiling on the first account.

`replies` walks the reply tree to five levels, as the reference implementation does,
and caps its requests per post: the API allows roughly 250 calls an hour, and one busy
thread must not spend the whole hour. Without a post id it reads only the newest few
posts per account, for the same reason.

A post whose counts could not be read is left out of the totals instead of counting as
zero, and a window where no post answered is a refusal with a sentence rather than an
empty table.

**Every read is a `GET`.** Nothing in this file posts, replies or deletes, and that is
still true: the one write lives in `publish.cjs` and is reached by a button, never by a
mention (see below) — or, for an automation, by the record's own explicit *Publish
automatically* setting (see [From an automation](#from-an-automation)). The browser-cookie path a separate cron uses to comment as an
account stays deliberately absent — a write made with somebody's stolen session is a
message in their name.

## Posting

`**Post to Threads**` on the Dashboard tab is the connector's only write, and it is a
dialog rather than an `@threads:` verb on purpose. A mention is context an agent reads;
a post is a message to an audience in the account holder's name. Making it reachable
from a sentence an agent was given is how a model gets to speak for someone, so it is a
button a person presses.

**Three steps, and the middle one is the point:**

1. **drafting** — the field, a counter, `Next`. Nothing here sends.
2. **confirming** — the post read back as **facts**: the account, whether it is a post
   or a reply, how many characters, and the words themselves in full. There is no
   editable field, and focus starts on **Back to draft**, not on `Post`.
3. **posted** — the permalink and the post id, because "posted" with nothing to click is
   indistinguishable from a lie.

The first version of this shipped with two steps and the field doubling as the consent.
That is the mistake DESIGN.md names — *a form in a dialog is not a confirmation, it is
the same form twice* — and it is why the confirmation carries no fields: the draft is
where the words are edited, and this step is only where they are agreed to. A refusal
lands back on the draft, where the text it is about still is, and a `Back to draft` never
loses a character. `npm test` pins the gate structurally: `sendPost` has exactly one
call site, inside the confirm step.

Meta's flow is **two calls**, and the first is not the post:

| call | what it does |
| --- | --- |
| `POST /{user_id}/threads` | creates a **container** — media type, text, `reply_to_id`. Publishes nothing. |
| `POST /{user_id}/threads_publish` | the container id. This is the post. |

So a container is a draft on Meta's side, and a publish that fails after the container
exists carries that id back on the error: retrying creates a second draft, and a second
draft is a second post. A reply is the same two calls with `reply_to_id` on the
container.

**The URL is not built from the id.** Meta answers `id: 1813984…` for a post living at
`/post/DgoFNsvEoi8` — the id is internal, the shortcode is what the site uses, and a URL
assembled from the id is a 404. The permalink only exists on a read, so a successful
post costs one extra `GET`; a failed read falls back to the account's profile rather
than reporting a send that actually happened as a failure.

The 500-character limit is checked before the request, and the dialog's counter warns
*before* a round trip. Publishing needs `threads_content_publish`: an account added with
just `threads_basic` reads fine and is refused by the button, which is what the scope
tier on the accounts card is for.

## From an automation

An automation whose Output is **Post to Threads** (ENTITY-107) is the second door to
`publish.cjs`, and it keeps the rule above: the run **writes** the post — an
`entity-post` block in the page it produces — and never calls the API. Entity reads the
block by rule, runs every part through `check()`, and the draft waits in the record's
**Outbox**, where Publish is a button. The only way a post goes out without a click is
the record's own `post.mode: 'auto'`, chosen in the automation's dialog with one
sentence naming the account, and even then a duplicate, an automatic post past the
workspace's daily cap (default 3 per destination), an account that cannot publish or a
failed run sends the draft back to the Outbox with its reason. A chain posts part 2 as a reply to part 1. A publish that
failed after its container exists keeps the container id, and Retry finishes that
container (`publishContainer`) instead of creating a second post. No mention, prompt or
read reaches this path; `tests/unit/automation-outbox.test.cjs` pins the callers. The
whole contract is in [Automations → Post to Threads](../automations.md#post-to-threads).

Which accounts can post is read, not stored: a row that is `connected`, holds a token
here, and a workspace whose tier is *Read and post* (`threads_content_publish`). An
account that cannot is listed in the dialog with the reason and cannot be picked.

### Testing without Meta

`ENTITY_THREADS_ORIGIN` (unset: `https://graph.threads.net`) points every call in this
folder, and the token's identity read, exchange and refresh in `oauth-providers.cjs`,
at another host. It exists for `tests/support/fake-threads-server.cjs` — a fake Graph
API that accepts any pasted token as the account it was started with
(`node tests/support/fake-threads-server.cjs 18766 avery`). Never set it on a profile
that holds a real token: the token would be sent to that host.

## The token

Threads is the one provider whose account is added by **pasting a token**, not by a
consent screen: Meta's Threads API has no per-install loopback redirect this app can
register, and the token a person already holds — the one their own cron keeps
refreshed — is a long-lived one. So the accounts card asks for it directly.

It is proved against `GET /me?fields=id,username` before anything is written. The
username that comes back names the row (`<username>@threads`), so a mistyped name
cannot point two rows at one account, and no page ever reads the token back.

There are two ways in:

- **A long-lived token** (about 60 days) — paste it and nothing else. This is what an
  existing cron setup holds.
- **A short-lived token** plus the **app secret** — the secret upgrades it to 60 days
  with `?grant_type=th_exchange_token`. The secret is used once and **not stored**:
  a long-lived token renews itself with the token alone, so a second secret on this
  machine would be one more thing to leak for no gain.

Refreshing is a GET with the token alone (`?grant_type=th_refresh_token`) and needs no
app id, no app secret and no browser. The app does it before a read when the stored
deadline has passed, which both extends the grant and keeps the token from lapsing.
An **app id is not used anywhere**: the short→long exchange takes the app secret only,
and the refresh takes neither.

**A refused token is not a zero.** Meta answers `code 190` with a sentence for a token
it no longer honours, and that code is kept as `threads-token` so a reader can tell it
from any other 400. The read then asks the store whether a **newer token has been
pasted** since; when one has, it is used at once. The read path caches tokens for fifty
minutes, so without that check a paste looked ignored for up to an hour — the bug that
made a fixed account keep answering `OAuthException`.

When the store still holds the same token there is nothing new to try, and the account
is **marked `needs sign-in`** rather than left `connected`; a read that answers puts it
back to `connected`, so a re-paste heals the row without pressing `Test all accounts`.
The mark is written only on a transition: `refreshedAt` is printed as `refreshed X ago`
on the card, and a dashboard refresh is not a paste.

Each account keeps its own token, so refreshing one account never touches another —
and a token refreshed here is independent of the one a cron keeps in its own env file.
Re-paste if Threads refuses a token.

## Where the credential lives

`~/.entity/oauth-accounts.json` for the rows a page reads (name, username, status,
when it last answered), and `oauth-secrets.json` beside it, `0600`, for the token.
Neither is synced: a teammate who opens the same workspace sees the connector row, no
accounts, and pastes their own. Only a hint is ever read back.

→ [Connectors](../connectors.md) — the roster, the tiers and the consent round-trip
