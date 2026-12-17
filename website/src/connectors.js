/* The connectors the app ships, generated from electron/connectors/registry.cjs —
   its folder order is the order a person would try them, and each `summary` is
   that connector's own catalog line, verbatim. `mention` is the head you type;
   four rows answer calls without one. The three RSS feeds are news sources
   rather than connectors, so they are not here. The mark each row wears is the
   app's own — src/components/IntegrationMark.vue — so it is not copied here. */
export const CONNECTORS = [
  {
    id: 'orca',
    label: "Orca",
    mention: 'orca',
    summary: "Projects and worktrees Orca already manages on this machine.",
  },
  {
    id: 'gmail',
    label: "Gmail",
    mention: 'gmail',
    summary: "Mail an agent may read.",
  },
  {
    id: 'google-drive',
    label: "Google Drive",
    mention: 'drive',
    summary: "Files an agent may open.",
  },
  {
    id: 'google-calendar',
    label: "Google Calendar",
    mention: 'gcal',
    summary: "The week already on your calendars.",
  },
  {
    id: 'youtube',
    label: "YouTube",
    mention: 'youtube',
    summary: "Channels and captions.",
  },
  {
    id: 'youtube-studio',
    label: "YouTube Studio",
    mention: 'youtube-studio',
    summary: "Views, watch time, subscribers, revenue and comments from your own channel.",
  },
  {
    id: 'x',
    label: "X",
    mention: 'x',
    summary: "Posts and threads an agent may read.",
  },
  {
    id: 'threads',
    label: "Threads",
    mention: 'threads',
    summary: "Recent threads, their reach, and the replies waiting on them.",
  },
  {
    id: 'discord',
    label: "Discord",
    mention: '',
    summary: "Send a message to a Discord channel from a run or a turn — one webhook per channel, writes only.",
  },
  {
    id: 'telegram',
    label: "Telegram",
    mention: '',
    summary: "Send a message to a Telegram chat from a run or a turn — one bot token, writes only.",
  },
  {
    id: 'clockify',
    label: "Clockify",
    mention: 'clockify',
    summary: "Tracked hours per project and per person.",
  },
  {
    id: 'habitify',
    label: "Habitify",
    mention: 'habitify',
    summary: "The habits a day was scheduled, and whether they were done.",
  },
  {
    id: 'fitbit',
    label: "Fitbit",
    mention: 'fitbit',
    summary: "A day’s steps, distance, active minutes, sleep, resting heart rate and devices.",
  },
  {
    id: 'open-design',
    label: "Open Design",
    mention: 'opendesign',
    summary: "Artifacts, files and searches from the design workspace’s own MCP server.",
  },
  {
    id: 'thesvg',
    label: "theSVG",
    mention: 'thesvg',
    summary: "brand and UI marks as SVG files, with their variants",
  },
  {
    id: 'inspo',
    label: "Inspo",
    mention: 'inspo',
    summary: "real websites, with their palettes, fonts and page structure",
  },
  {
    id: 'pexels',
    label: "Pexels",
    mention: 'pexels',
    summary: "Free photos and video clips, as files an agent can use.",
  },
  {
    id: 'treg',
    label: "Treg",
    mention: 'treg',
    summary: "One API key for 4,400+ agent tools — search the catalog free, call a tool metered.",
  },
  {
    id: 'tailscale',
    label: "Tailscale",
    mention: '',
    summary: "Open this app on your phone by its tailnet name.",
  },
  {
    id: 'chrome-devtools',
    label: "Chrome DevTools",
    mention: '',
    summary: "The Chrome this machine already has open, driven through its own DevTools MCP server.",
  },
  {
    id: 'github',
    label: "GitHub CLI",
    mention: 'github',
    summary: "Repositories and searches through the gh CLI already signed in here.",
  },
  {
    id: 'youtrack',
    label: "YouTrack",
    mention: '',
    summary: "Issues, read through this workspace’s MCP pool.",
  },
  {
    id: 'lynk',
    label: "Lynk.id",
    mention: '',
    summary: "What the store sold, read from the Google Sheets in one Drive folder — one spreadsheet per product, one ` - Transactions` tab each.",
  },
  {
    id: 'arxiv',
    label: "arXiv",
    mention: 'arxiv',
    summary: "Preprints, read as a mention: five results with ids, authors and dates, so an entity cites what it read instead of what it remembers.",
  },
]
