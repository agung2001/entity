/**
 * The Discord connector: send a message to a Discord channel from a run or a
 * turn. A webhook is write-only, cannot read history, and belongs to one channel,
 * so the connector is a destination list plus one send verb — no mention and no
 * router vocabulary.
 */
module.exports = {
  id: 'discord',
  suffix: 'Discord',
  account: false,
  sendOnly: true,

  calls: {
    'discord.read': (args = {}) => require('./dashboard.cjs').read(args),
    'discord.testWebhook': (args = {}) => require('./dashboard.cjs').testWebhook(args),
    'discord.saveDestination': (args = {}) => require('./dashboard.cjs').saveDestination(args),
    'discord.removeDestination': (args = {}) => require('./dashboard.cjs').removeDestination(args),
    'discord.send': (args = {}) => require('./dashboard.cjs').send(args),
    'discord.sendProposal': (args = {}) => require('./dashboard.cjs').sendProposal(args),
  },

  entry: {
    label: 'Discord',
    kind: 'rest',
    sendOnly: true,
    website: 'https://discord.com',
    hero: '#5865f2',
    summary: 'Send a message to a Discord channel from a run or a turn — one webhook per channel, writes only.',
    verify: null,
  },
}
