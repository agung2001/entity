/**
 * Telegram: a write-only connector. One bot token (0600, last-four hint) plus a
 * list of chats added through getChat. No `@telegram:` form and no routing
 * vocabulary — sending is a button or a proposal card, never a mention.
 */
module.exports = {
  id: 'telegram',
  account: false,
  entry: {
    label: 'Telegram',
    kind: 'rest',
    credential: 'token',
    website: 'https://telegram.org',
    summary: 'Send a message to a Telegram chat through one bot token.',
    verify: null,
    hero: '#229ed9',
    work: {
      resolves: 'posts a message — splitting a long text into at most five ordered parts — to a Telegram chat',
      returns: 'a receipt with each part\'s message id, and an entry in the workspace Outbox naming the destination',
      needs: 'one bot token stored 0600 on this machine, and chats added through getChat; 4096 characters per part',
      page: 'connectors.json',
      how: [
        'The bot token is verified with getMe before it is saved, and only its last four characters are ever shown on this page.',
        'Chats are added by id or @username through getChat. A chat that never started the bot answers cannot reach · 403 · blocked and cannot be selected.',
        'A text over 4096 characters is split into ordered parts of at most 4096 characters — a 9000-character message becomes three parts. At most five parts are sent; no part is cut mid-message.',
        'Sending is reached from this page, an automation Output "Send a message", or a chat proposal card. Every door proposes first and sends on a person\'s press.',
      ],
      samples: [],
    },
  },
}
