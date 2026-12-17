[← Connectors](../connectors.md)

# Discord

**Send a message to a Discord channel from a run or a turn.** Discord is a
**send-only** connector: no `@discord:` form, no router vocabulary, and no read of
channel history. One incoming webhook belongs to one channel, so the connector holds
a destination list and one secret per destination.

## Destinations

Paste a webhook on the connector page (`Server settings → Integrations → Webhooks →
New Webhook`, with **Manage Webhooks**), then **Test connection** asks Discord what
the webhook is attached to. That check is one `GET`: it names the channel and guild
and **posts nothing**. **Save destination** writes the webhook to
`~/.entity/connector-tokens.json` at `0600` under `discord:<destinationId>`; the page
only ever learns `{ configured, hint }` (the last four characters, rendered as
`ends •…`).

A destination row carries the label, guild and channel ids, when it was added and its
last answer. If somebody deletes the webhook in Discord, the next send gets `404` and
the row becomes `gone · 404 · deleted` with **Replace** — the replacement keeps the
destination id and swaps only the vault secret.

## Sending

The connector page has one write card, shown only when a destination can receive.
Discord's limit is **2 000 characters**: a 2 140-character message is refused as
`over · 2 140 / 2 000` — never cut and never sent. `429 retry_after` is honoured and
5xx is retried through the same sender the release broadcast uses
(`scripts/broadcast-release.mjs`). A successful send returns the Discord message id
and a jump link (`https://discord.com/channels/<guild>/<channel>/<id>`).

## From a turn or an automation

A turn never sends by itself. The harness can propose a message; the proposal card
shows every word and names the room, and **nothing is sent until a person presses
Send**. An automation writes a draft into its **Outbox**, review first by default;
**Send automatically** is an explicit per-record choice, with the same duplicate,
daily-cap, failed-run and unreachable-destination guards as Threads. A draft is at
most five parts; Retry skips any part that already has a message id.

The connector's icon is the official Discord mark, and the page's rail states
`send only` instead of an `@` form.

→ [Connectors](../connectors.md) — the roster, the vaults and the mention rules
