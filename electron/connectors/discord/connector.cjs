/**
 * Discord: a write-only connector. One webhook per channel, stored as a 0600
 * credential on this machine; the destination list (label + last reachability
 * fact) is the synced definition. No `@discord:` form and no routing vocabulary —
 * sending is a button or a proposal card, never a mention.
 */
module.exports = {
  id: 'discord',
  account: false,
  entry: {
    label: 'Discord',
    kind: 'rest',
    credential: 'token',
    website: 'https://discord.com',
    summary: 'Send a message to a Discord channel through one webhook per channel.',
    verify: null,
    hero: '#5865f2',
    work: {
      resolves: 'posts a message — or an ordered chain of at most five parts — to a Discord channel',
      returns: 'a receipt with each part\'s message id, and an entry in the workspace Outbox naming the destination',
      needs: 'a webhook URL per channel, stored 0600 on this machine; 2000 characters per part',
      page: 'connectors.json',
      how: [
        'One destination is one channel webhook. The URL is checked to be an https discord.com or discordapp.com /api/webhooks/ address before any request is made.',
        'Testing a destination is GET on the webhook and posts nothing. A webhook Discord deleted answers gone · 404 · deleted and offers Replace, not Remove.',
        'A message part over 2000 characters is refused as over · <count> / 2000 — never cut. A chain is at most five parts.',
        'Sending is reached from this page, an automation Output "Send a message", or a chat proposal card. Every door proposes first and sends on a person\'s press.',
      ],
      samples: [],
    },
  },
}
