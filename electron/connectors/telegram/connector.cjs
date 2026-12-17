/**
 * The Telegram connector: one bot token, a list of chats it can post to, and one
 * send verb. A bot cannot open a private conversation — somebody has to press
 * Start or make it an admin first — and the connector never reads messages, so
 * there is no mention and no router vocabulary.
 */
module.exports = {
  id: 'telegram',
  suffix: 'Telegram',
  account: false,
  sendOnly: true,

  calls: {
    'telegram.read': (args = {}) => require('./dashboard.cjs').read(args),
    'telegram.testToken': (args = {}) => require('./dashboard.cjs').testToken(args),
    'telegram.saveToken': (args = {}) => require('./dashboard.cjs').saveToken(args),
    'telegram.addChat': (args = {}) => require('./dashboard.cjs').addChat(args),
    'telegram.removeChat': (args = {}) => require('./dashboard.cjs').removeChat(args),
    'telegram.checkChats': (args = {}) => require('./dashboard.cjs').checkChats(args),
    'telegram.send': (args = {}) => require('./dashboard.cjs').send(args),
    'telegram.sendProposal': (args = {}) => require('./dashboard.cjs').sendProposal(args),
  },

  entry: {
    label: 'Telegram',
    kind: 'rest',
    sendOnly: true,
    website: 'https://telegram.org',
    hero: '#26a5e4',
    summary: 'Send a message to a Telegram chat from a run or a turn — one bot token, writes only.',
    verify: null,
  },
}
