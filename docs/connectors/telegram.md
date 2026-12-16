[← Connectors](../connectors.md)

# Telegram

**Send a message to a Telegram chat from a run or a turn.** Telegram is a
**send-only** connector: one bot token, a list of chats the bot can post to, and one
send verb. No `@telegram:` form, no router vocabulary and no reading of messages.

## The bot

Paste the token `@BotFather` returns. **Test connection** calls `getMe`, which names
the bot (`@username · can send · reads no messages`). A refused token writes nothing,
keeps the field's text and prints Telegram's own words. The verified token lives in
`~/.entity/connector-tokens.json` at `0600` under `telegram:bot`; the page receives
only `{ configured, hint }`, rendered as `ends •…`.

The chat list stays locked until the token answers. Add a chat by `@username` or
numeric id: `getChat` names it back before it is written to the workspace's
`connectors.json` fields. A chat where the bot was blocked or never pressed Start
renders `cannot reach · 403 · blocked` with **How to fix**; a channel where the bot
is not an admin renders `cannot post · 403 · not admin`. Neither can be picked in the
Send card.

## Sending

Telegram allows **4 096 characters per message** and the connector sends at most five
parts, in order. Long text is split into parts (9 000 characters becomes three parts)
and a part that fails stops the rest: part 2's failure leaves part 3 unsent and is
named on part 2 only. Retry skips any part that already has a message id. A successful
send returns the Telegram message id and a `https://t.me/…` link.

## From a turn or an automation

A turn never sends by itself. The agent proposes the message; the proposal card shows
every word and names the chat, and a person presses **Send**. An automation writes a
draft into its **Outbox**, review first by default; **Send automatically** is the
explicit opt-in, guarded like Threads' automatic posting. The same Outbox holds
Threads and Discord drafts, with the connector and destination on each record.

→ [Connectors](../connectors.md) — the roster, the vaults and the mention rules
