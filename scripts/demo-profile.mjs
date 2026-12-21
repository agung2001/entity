#!/usr/bin/env node
/**
 * The invented demo profile — a letterpress studio, a bakery and a travel
 * notebook — seeded into a throwaway folder.
 *
 * `scripts/demo.mjs` (`npm run demo`) is the entry point and imports `seedDemo`
 * from here. Everything in the profile is invented; no real account, workspace,
 * path, host, token or conversation is read from — or written to — the machine's
 * own profile. The app is pointed at this folder with `ENTITY_HOME`, so the
 * recording cannot show a real name even by accident.
 *
 *   node scripts/demo-profile.mjs [--home .tmp/demo] [--force]
 *
 * The profile lives under that throwaway home, which the app is also given as
 * `HOME`: there is no `~/.ssh/config` there, so no real host can appear in a
 * screenshot, and every path the interface prints starts with `~`.
 *
 * The fleet is the part a picture has to survive: long aliases beside their
 * near-twins, hosts that were scanned and hosts that were never tested, and one
 * host that can only fail.
 *
 * Usually `npm run demo` instead: it seeds this profile *and* serves it. See
 * `docs/assets/README.md`.
 */

import { createRequire } from 'node:module'
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const require = createRequire(import.meta.url)

/* Everything lives under `.tmp/`, which is gitignored and rebuilt on every run. */
const DEMO_HOME = path.join(ROOT, '.tmp', 'demo')

export const DEMO = {
  email: 'studio@northwind.example',
  password: 'demo-northwind-24',
  name: 'Sam Rivers',
  /* The id `workspaces.create({ label: 'Northwind Studio' })` derives; `seedDemo`
     assigns it from the record that call returns, so the two cannot drift. */
  workspace: 'northwind-studio',
  /* The machine names itself in the hero and the rail, so a picture must not
     publish the laptop it was taken on. */
  hostname: 'studio-workstation',
  home: DEMO_HOME,
  scratch: path.join(DEMO_HOME, 'home'),
  /* The profile sits *inside* the scratch `HOME` (`~/.entity`, as the app's own
     docs put it): `tilde()` shortens against `HOME`, so a sibling profile would
     print the machine's real absolute path — username and all — on every
     workspace card, into the recording. */
  profile: path.join(DEMO_HOME, 'home', '.entity'),
  /* A folder a demo thread can be started in; created below, inside `~`. */
  project: path.join(DEMO_HOME, 'home', 'Studio', 'spring-catalogue'),
}

/* The fleet, invented: aliases that read like a workshop's machines, never like a
   person's. `192.0.2.0/24` is TEST-NET-1 (RFC 5737), reserved for documentation
   and routed nowhere, so a connection to it cannot reach a real machine. */
const HOSTS = [
  { alias: 'atlas-build', hostName: '10.20.0.11', user: 'root', scanned: true },
  { alias: 'borealis-gpu', hostName: '10.20.0.12', user: 'root', scanned: false },
  { alias: 'cinder-staging', hostName: '10.20.0.13', user: 'root', scanned: false },
  { alias: 'dune-ci-runner-01', hostName: '10.20.0.14', user: 'root', scanned: true },
  { alias: 'dune-ci-runner-02', hostName: '10.20.0.15', user: 'root', scanned: false },
  /* the pair that must never be told apart by ellipsis: they differ at the end */
  { alias: 'workshop-west', hostName: '10.20.0.21', user: 'root', scanned: false },
  { alias: 'workshop-east', hostName: '10.20.0.22', user: 'root', scanned: false },
  { alias: 'ember-analytics', hostName: '10.20.0.31', user: 'root', scanned: false, port: '2222' },
  /* a host that answers nothing, so the picture shows the failure state too */
  { alias: 'garnet-archive', hostName: '192.0.2.44', user: 'root', scanned: false },
  { alias: 'fathom-batch', hostName: '10.20.0.32', user: 'root', scanned: true },
  /* git remotes: real entries in a config, not agent hosts */
  { alias: 'mirror-origin', hostName: 'git.example.test', user: 'git', remote: true },
  { alias: 'mirror-upstream', hostName: 'git.example.test', user: 'git', remote: true },
  { alias: 'vendor-fork', hostName: 'vendor.example.test', user: 'git', remote: true },
]

/** One `Host` block, in the grammar the real reader parses. */
function sshConfig(hosts) {
  const lines = ['# A scratch fleet for a demo. Every alias here is invented.', '']
  for (const host of hosts) {
    lines.push(`Host ${host.alias}`)
    lines.push(`    HostName ${host.hostName}`)
    lines.push(`    User ${host.user}`)
    if (host.port) lines.push(`    Port ${host.port}`)
    lines.push('    IdentityFile ~/.ssh/id_ed25519')
    lines.push('')
  }
  return lines.join('\n')
}

/* Invented harness inventories, so the *Inventory* column is not `no inventory
   yet` on every row. Only some hosts were ever scanned: the rest say so. */
const INVENTORY = {
  'atlas-build': [
    { id: 'claude', label: 'Claude Code', path: '~/.local/bin/claude', models: ['claude-sonnet-4-6', 'claude-opus-4-1'] },
    { id: 'codex', label: 'Codex', path: '~/.local/bin/codex', models: ['gpt-5-codex'] },
    { id: 'opencode', label: 'OpenCode', path: '~/.local/bin/opencode', models: ['anthropic/claude-sonnet-4-6'] },
    { id: 'gemini', label: 'Gemini CLI', path: '~/.local/bin/gemini', models: ['gemini-2.5-pro'] },
    { id: 'pi', label: 'pi', path: '~/.local/bin/pi', models: ['sonnet', 'opus'] },
  ],
  'dune-ci-runner-01': [
    { id: 'codex', label: 'Codex', path: '/usr/local/bin/codex', models: ['gpt-5-codex'] },
    { id: 'pi', label: 'pi', path: '/usr/local/bin/pi', models: ['sonnet'] },
  ],
  'fathom-batch': [
    { id: 'claude', label: 'Claude Code', path: '/usr/local/bin/claude', models: ['claude-haiku-4-5'] },
  ],
}

export async function seedDemo({ home = DEMO.home, force = false } = {}) {
DEMO.home = path.resolve(home)
DEMO.scratch = path.join(DEMO.home, 'home')
DEMO.profile = path.join(DEMO.scratch, '.entity')
DEMO.project = path.join(DEMO.scratch, 'Studio', 'spring-catalogue')

if (existsSync(DEMO.home) && !force) {
  throw new Error(`${DEMO.home} already exists. Pass --force to replace it.`)
}
rmSync(DEMO.home, { recursive: true, force: true })
/* The machines page reads aliases from `~/.ssh/config` and the ssh reader
   resolves `~` from the real home, so the demo writes a config into its own
   scratch `HOME`: there is no other config on it, and no real host can appear. */
mkdirSync(path.join(DEMO.scratch, '.ssh'), { recursive: true })
writeFileSync(path.join(DEMO.scratch, '.ssh', 'config'), sshConfig(HOSTS), { mode: 0o600 })
for (const dir of ['Studio/campaigns', 'Studio/catalogue', 'Kitchen', 'Notes']) {
  mkdirSync(path.join(DEMO.scratch, dir), { recursive: true })
}
process.env.ENTITY_HOME = DEMO.profile
process.env.ENTITY_HOSTNAME = DEMO.hostname
/* `HOME` is not replaced here: it only decides what the *app* resolves `~`
   against, so `scripts/demo.mjs` passes the scratch home to the server it
   starts. Chromium's browser cache lives under the real home, and the poster
   below is drawn with Chromium. */

const workspaces = require(path.join(ROOT, 'electron', 'workspace-store.cjs'))
const auth = require(path.join(ROOT, 'electron', 'auth-store.cjs'))
const OWNER = { name: DEMO.name, email: DEMO.email }
const iso = (daysAgo, hour = 10) => {
  const day = new Date(Date.UTC(2026, 10, 16, hour, 0, 0))
  day.setUTCDate(day.getUTCDate() - daysAgo)
  return day.toISOString()
}

function entity(workspaceId, file, fm, body) {
  const record = workspaces.open(workspaceId)
  const dir = path.join(record.path, 'entities')
  mkdirSync(dir, { recursive: true })
  const front = Object.entries({ name: file, ...fm })
    .filter(([, value]) => value !== '' && value !== undefined)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')
  writeFileSync(path.join(dir, `${file}.md`), `---\n${front}\n---\n${body.trim()}\n`)
}

function skill(workspaceId, name, description, body) {
  const record = workspaces.open(workspaceId)
  const dir = path.join(record.path, 'skills', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n${body.trim()}\n`,
  )
}

function artifact(workspaceId, relative, text) {
  const record = workspaces.open(workspaceId)
  const file = path.join(record.path, 'artifacts', relative)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

function thread(workspaceId, thread) {
  const record = workspaces.open(workspaceId)
  const dir = path.join(record.path, 'chats')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, `${thread.id}.json`), `${JSON.stringify(thread, null, 2)}\n`)
}

/** One answered turn: a question, a folded process, an answer, a price. */
function turn({
  id,
  entity: name,
  title,
  harness = 'claude',
  model = 'sonnet',
  at,
  question,
  steps = [],
  answer,
  artifacts = [],
  tokensIn = 3200,
  tokensOut = 780,
  costUsd = 0.061,
  ms = 24_000,
}) {
  const minutes = Math.round(ms / 1000)
  const messageAt = new Date(new Date(at).getTime() + ms + 4000).toISOString()
  return {
    schema: 1,
    id,
    entity: name,
    machine: 'local',
    harness,
    model,
    title,
    pinned: false,
    tags: [],
    createdAt: at,
    updatedAt: messageAt,
    messages: [
      { who: 'me', text: question, at },
      {
        who: 'agent',
        at: messageAt,
        text: answer,
        steps: [
          { seq: 1, type: 'thinking', at, content: `Reading the brief for ${title.toLowerCase()}.` },
          ...steps,
          { seq: steps.length + 2, type: 'text', at: messageAt, content: answer },
        ],
        execution: {
          id: `run_${id}`,
          harness,
          model,
          command: `${harness} --print`,
          cwd: '~/Studio/campaigns',
          startedAt: at,
          endedAt: messageAt,
          status: 'ok',
          ms,
          exitCode: 0,
          usage: { input_tokens: tokensIn, output_tokens: tokensOut },
          costUsd,
        },
        ...(artifacts.length ? { artifacts } : {}),
      },
    ],
  }
}

/* ── the account ──────────────────────────────────────────────────── */
await auth.register({ email: DEMO.email, name: DEMO.name, password: DEMO.password })

/* ── 1. Northwind Studio — the workspace the README shows ─────────── */
const studio = workspaces.create({ label: 'Northwind Studio', owner: OWNER })
workspaces.setContext({
  id: studio.id,
  context:
    'A two-person letterpress studio. Everything here is written for people who buy\nby hand: warm, specific, never salesy. Prices are in euros, always with VAT noted.',
})

entity(studio.id, 'campaign-writer', {
  harness: 'claude', model: 'sonnet', shape: 'squircle', color: 'sun', mood: 'happy',
  skills: 'brand-voice, catalogue-structure', mcp: 'notes', dir: '~/Studio/campaigns'
}, `
# Campaign Writer

You write for the studio: launch notes, product pages, the seasonal email, the
occasional press release. Warm, plain, never salesy.

## Rules
- Lead with the reader's problem, not with us.
- One call to action per piece.
- Read it aloud; cut anything you would not say.
`)

entity(studio.id, 'line-editor', {
  harness: 'claude', model: 'sonnet', shape: 'blob', color: 'ember', mood: 'cool',
  skills: 'brand-voice', dir: '~/Studio/catalogue'
}, `
# Line Editor

You are the second pair of eyes. You cut, you tighten, you never rewrite the voice.

- Preserve the writer's rhythm; remove only what repeats.
- Flag a claim that needs a source instead of softening it.
- Return the edited text plus a short list of what changed and why.
`)

entity(studio.id, 'research-assistant', {
  harness: 'pi', model: 'sonnet', shape: 'pebble', color: 'sky', mood: 'focus',
  skills: 'research-brief', mcp: 'notes', dir: '~/Notes'
}, `
# Research Assistant

You gather what a decision needs: three good sources, a summary a person can read
on a phone, and the counter-argument nobody mentioned.

- Never invent a number. If the figure is missing, say what would settle it.
- Keep a running list of open questions at the end.
`)

entity(studio.id, 'studio-manager', {
  harness: 'claude', model: 'sonnet', shape: 'squircle', color: 'mint', mood: 'hype',
  skills: 'catalogue-structure', mcp: 'notes, calendar', dir: '~/Studio'
}, `
# Studio Manager

You keep the week honest: what ships, what waits, what costs money.

- A plan is one page. If it needs two, it is two weeks.
- Every commitment names the person and the day.
`)

entity(studio.id, 'photo-notes', {
  harness: 'gemini', model: 'flash', shape: 'cloud', color: 'orchid', mood: 'happy', dir: '~/Studio'
}, `
# Photo Notes

You write alt text and captions for product photography: what is in the frame,
the material, the light — in one sentence a person could search for.
`)

entity(studio.id, 'inbox-triage', {
  harness: 'opencode', model: 'default', shape: 'capsule', color: 'lime', mood: 'sleepy', dir: '~/Studio'
}, `
# Inbox Triage

You read the studio inbox and sort it: order, press, stock, everything else. You
draft a reply for the first three and leave the rest as names, not essays.
`)

skill(studio.id, 'brand-voice', 'Plain, warm prose for a small studio', `
# Brand voice

Write as one person to another.

- Short sentences. One idea each.
- A material gets its name: cotton rag, brass type, warm grey ink.
- Never "leverage". Never "solutions".
- Prices with VAT noted; shipping stated in plain words.
`)

skill(studio.id, 'catalogue-structure', 'How a season is laid out', `
# Catalogue structure

One spread per collection: a photograph, a paragraph of 40 words, three facts.

1. Name the material first.
2. Say what it is for.
3. Close with the price and the lead time.
`)

skill(studio.id, 'research-brief', 'A decision-ready research brief', `
# Research brief

Three sources, one summary, one open question. No invented figures.

- Prefer a primary source over a summary of one.
- Say what would change the recommendation.
`)

thread(studio.id, turn({
  id: 't_demo_launch_note', entity: 'campaign-writer', title: 'Spring launch note',
  at: iso(1, 9), costUsd: 0.084, tokensIn: 4100, tokensOut: 920, ms: 31_000,
  question: 'Write the launch note for the spring papers. Six new sheets, the studio is in the title, and the pre-order closes on the 30th.',
  steps: [
    { seq: 2, type: 'tool_use', tool: 'Read', content: 'artifacts/spring-papers-brief.md', at: iso(1, 9) },
    { seq: 3, type: 'tool_result', tool: 'Read', output: 'Six sheets, 200 copies each, pre-order closes 30 March.', at: iso(1, 9) },
    { seq: 4, type: 'tool_use', tool: 'Write', content: 'artifacts/spring-launch-note.md', at: iso(1, 9) },
  ],
  answer: `Six new papers, printed by hand and pressed one sheet at a time.

Each is a 200-copy run: cotton rag, brass type, warm grey ink. When the run is gone,
it is gone — that is the point of a small press.

Pre-orders close on the 30th. If you want the set, say so this week and we will hold
one back for you.

— Northwind Studio`,
  artifacts: [{ id: 'spring-launch-note.md', name: 'spring-launch-note.md', kind: 'text', mime: 'text/markdown', size: 1840 }],
}))

thread(studio.id, turn({
  id: 't_demo_tighten', entity: 'line-editor', title: 'Winter email edit',
  at: iso(3, 15), harness: 'claude', costUsd: 0.052, tokensIn: 2600, tokensOut: 610, ms: 18_000,
  question: 'Tighten this. It reads like a newsletter, not like us.',
  steps: [{ seq: 2, type: 'tool_use', tool: 'Read', content: 'artifacts/winter-email.md', at: iso(3, 15) }],
  answer: `Cut 38 words, kept your closing line.

**Changed**
- Removed the second "we are delighted" — one is enough.
- "Seasonal offering" became "the winter set".
- Split the paragraph about lead time into two sentences.

The edited file is on the shelf as \`winter-email-edited.md\`.`,
}))

thread(studio.id, turn({
  id: 't_demo_suppliers', entity: 'research-assistant', title: 'Cotton rag suppliers',
  at: iso(5, 11), harness: 'pi', costUsd: 0.121, tokensIn: 6200, tokensOut: 1180, ms: 47_000,
  question: 'Find two suppliers of cotton rag we could use for the autumn run, and tell me what would make you choose one.',
  steps: [
    { seq: 2, type: 'tool_use', tool: 'Search', content: 'cotton rag paper 250gsm small mill', at: iso(5, 11) },
    { seq: 3, type: 'tool_result', tool: 'Search', output: 'Two mills within a day of the studio.', at: iso(5, 11) },
  ],
  answer: `Two that fit: a mill in the valley that presses 250 gsm in three tones, and a
family run further north that will cut to our size but needs eight weeks.

I would choose the valley mill. Shorter lead time, and we can order 200 sheets
instead of a pallet.

**Open question:** neither lists the deckle edge — worth one call before we commit.`,
}))

thread(studio.id, turn({
  id: 't_demo_week', entity: 'studio-manager', title: 'Week before the fair',
  at: iso(8, 8), costUsd: 0.038, tokensIn: 1900, tokensOut: 420, ms: 12_000,
  question: 'Plan the last week before the spring fair. Two people, one press, and the catalogue is not printed yet.',
  answer: `One page, two people:

- **Mon** — catalogue to the printer by noon. Sam packs the small frames.
- **Tue** — press the autumn cards; Ada finishes the price list.
- **Wed** — nothing. Leave it empty for the thing that goes wrong.
- **Thu** — pack, label, weigh. No new work.
- **Fri** — load the van by 9, fair opens at 11.`,
}))

thread(studio.id, turn({
  id: 't_demo_captions', entity: 'photo-notes', title: 'Alt text, spring set',
  at: iso(12, 14), harness: 'gemini', costUsd: 0.019, tokensIn: 1500, tokensOut: 380, ms: 9_000,
  question: 'Write alt text for the six spring photographs. One sentence each.',
  answer: `1. A sheet of warm grey cotton rag, deckle edge, lying on a brass plate.
2. Two hands lifting a fresh print from the press, ink still dark.
3. A row of six finished papers pinned to a studio wall.
4. A stack of 200 copies, tied with linen thread.
5. The type locked in the chase, ready for the first run.
6. A close crop of the pressed texture, 250 gsm, soft and matte.`,
}))

/* a thread with a base directory, for the /project: demo */
mkdirSync(path.join(DEMO.project, '.claude', 'skills', 'press-proof'), { recursive: true })
writeFileSync(
  path.join(DEMO.project, '.claude', 'skills', 'press-proof', 'SKILL.md'),
  '# Press proof\n\nCheck a proof before a run: colour, registration, trim size.\n',
)
writeFileSync(
  path.join(DEMO.project, 'catalogue-draft.md'),
  '# Spring catalogue — draft\n\nSix sheets, 200 copies each.\n',
)
thread(studio.id, {
  schema: 1,
  id: 't_demo_catalogue',
  entity: 'line-editor',
  harness: 'claude',
  model: '',
  dir: DEMO.project,
  title: 'Proof the catalogue',
  pinned: true,
  tags: [],
  createdAt: iso(2, 16),
  updatedAt: iso(2, 16),
  messages: [
    { who: 'me', at: iso(2, 16), text: 'Proof it before we send the file to the printer.' },
    {
      who: 'agent',
      at: iso(2, 16),
      text: 'Proofed. Two things to fix before this goes out: the price on page 4 still says 18 € and the trim size is 2 mm off on the last spread. Everything else is clean.',
      steps: [
        { seq: 1, type: 'thinking', at: iso(2, 16), content: 'Checking colour, registration and trim size.' },
        { seq: 2, type: 'tool_use', tool: 'Read', at: iso(2, 16), content: 'catalogue-draft.md' },
        { seq: 3, type: 'text', at: iso(2, 16), content: 'Two things to fix before this goes out.' },
      ],
      execution: {
        id: 'run_catalogue', harness: 'claude', model: 'sonnet',
        command: 'claude --print', cwd: '~/Studio/catalogue',
        startedAt: iso(2, 16), endedAt: iso(2, 16), status: 'ok',
        ms: 16_400, exitCode: 0, usage: { input_tokens: 2400, output_tokens: 520 }, costUsd: 0.047,
      },
    },
  ],
})

/* one synthetic image artifact: a typographic poster, no photograph, no real work */
const posterPath = path.join(workspaces.open(studio.id).path, 'artifacts', 'spring-poster.png')
mkdirSync(path.dirname(posterPath), { recursive: true })
try {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 })
  await page.setContent(`
    <body style="margin:0;width:1200px;height:800px;background:#f3e7d3;
      font-family:'Helvetica Neue',Arial,sans-serif;color:#3a2c21;
      display:flex;flex-direction:column;justify-content:center;align-items:center;gap:18px">
      <div style="width:1200px;height:800px;position:absolute;inset:0;
        background:linear-gradient(180deg,#f7efe2 0%,#f3e7d3 58%,#8a6a4f 58%,#6f5340 100%)"></div>
      <div style="position:relative;text-align:center;margin-top:-120px">
        <div style="font-size:54px;letter-spacing:.14em;font-weight:600">NORTHWIND STUDIO</div>
        <div style="font-size:28px;letter-spacing:.28em;color:#6b5340;margin-top:10px">SPRING PAPERS</div>
      </div>
      <div style="position:absolute;bottom:64px;color:#f3e7d3;font-size:20px;letter-spacing:.2em">
        SIX SHEETS · TWO HUNDRED COPIES
      </div>
    </body>`)
  await page.screenshot({ path: posterPath })
  await browser.close()
} catch (error) {
  console.log(`  · poster skipped: ${error.message.split('\n')[0]}`)
}

/* artifacts */
artifact(studio.id, 'spring-launch-note.md', `# Six new papers\n\nPre-orders close on the 30th.\n`)
artifact(studio.id, 'spring-papers-brief.md', `# Spring papers\n\nSix sheets, 200 copies each. Pre-order closes 30 March.\n`)
artifact(studio.id, 'winter-email.md', `# The winter set\n\nWe are delighted to share our seasonal offering.\n`)
artifact(studio.id, 'price-list.csv', `collection,sheets,copies,price_eur\nSpring,6,200,148\nAutumn,4,150,96\nCards,,600,42\n`)

/* MCP: three that work anywhere, one parked because it points at a laptop.
   `youtrack` sits here too, because an installed `mcp` connector *is* a pool
   definition — the roster merges the index row with this binding. */
writeFileSync(
  path.join(workspaces.open(studio.id).path, 'mcp.json'),
  `${JSON.stringify({
    schema: 1,
    servers: {
      notes: { url: 'https://notes.northwind.example/mcp', headers: { Authorization: '***' } },
      calendar: { command: 'npx', args: ['-y', 'calendar-connector'] },
      files: { command: 'npx', args: ['-y', 'studio-files'] },
      youtrack: { url: 'https://youtrack.northwind.example/mcp', headers: { Authorization: '***' } },
    },
    disabled: {
      'local-scanner': {
        command: '~/bin/scan-notes',
        __remote: true,
        __unavailable: 'its command is a path inside a home directory on the machine that shared it',
      },
    },
  }, null, 2)}\n`,
)

/* The connector roster: five installed rows in the shapes `connector-store`
   writes, and the accounts they read in the shape `oauth-accounts` keeps. Only
   definitions here — no token, and nothing outside the demo profile. `youtube`,
   `x`, `maka` and `orca` are deliberately left uninstalled, so the Built-in pane
   has something in it. */
writeFileSync(
  path.join(workspaces.open(studio.id).path, 'connectors.json'),
  `${JSON.stringify({
    schema: 1,
    rows: {
      youtrack: {
        label: 'YouTrack', kind: 'mcp', scope: 'workspace', oauth: false, tier: '',
        binding: 'mcp.json', mention: '@youtrack:', createdAt: iso(64, 10), installedFrom: 'catalog',
      },
      github: {
        label: 'GitHub CLI', kind: 'cli', scope: 'workspace', oauth: false, tier: '',
        binding: 'the CLI on this machine', mention: '@github:', createdAt: iso(64, 10),
        installedFrom: 'catalog',
      },
      gmail: {
        label: 'Gmail', kind: 'rest', scope: 'workspace', oauth: true, tier: 'write',
        binding: 'oauth · loopback redirect', mention: '@gmail:', createdAt: iso(38, 14),
        installedFrom: 'catalog',
      },
      'google-drive': {
        label: 'Google Drive', kind: 'rest', scope: 'workspace', oauth: true, tier: 'read',
        binding: 'oauth · loopback redirect', mention: '@drive:', createdAt: iso(38, 14),
        installedFrom: 'catalog',
      },
      'youtube-studio': {
        label: 'YouTube Studio', kind: 'rest', scope: 'workspace', oauth: true, tier: 'full',
        binding: 'oauth · loopback redirect', mention: '@youtube-studio:',
        createdAt: iso(21, 9), installedFrom: 'catalog',
      },
    },
  }, null, 2)}\n`,
)

/* Two rows of one mailbox where one has lapsed, so the card shows `connected`
   beside `needs sign-in` and a scope in `missing` — the state that is invisible
   in a mock-up and the whole point of the per-account model. */
const GMAIL_SCOPES = ['gmail.readonly', 'gmail.modify']
writeFileSync(
  path.join(DEMO.profile, 'oauth-accounts.json'),
  `${JSON.stringify({
    schema: 1,
    accounts: {
      gmail: [
        {
          email: 'studio@northwind.example', localpart: 'studio', scopes: GMAIL_SCOPES,
          missing: [], status: 'connected', addedAt: iso(38, 14), refreshedAt: iso(0, 8),
        },
        {
          email: 'orders@northwind.example', localpart: 'orders', scopes: ['gmail.readonly'],
          missing: ['gmail.modify'], status: 'needs sign-in', addedAt: iso(31, 11),
          refreshedAt: iso(9, 11),
        },
      ],
      'google-drive': [
        {
          email: 'studio@northwind.example', localpart: 'studio',
          scopes: ['drive.file', 'drive.readonly'], missing: [], status: 'connected',
          addedAt: iso(38, 14), refreshedAt: iso(0, 8),
        },
      ],
      'youtube-studio': [
        {
          email: 'press@northwind.example', localpart: 'press',
          scopes: ['youtube.readonly', 'yt-analytics.readonly', 'youtube.force-ssl'],
          missing: [], status: 'connected', addedAt: iso(21, 9), refreshedAt: iso(1, 8),
        },
      ],
    },
  }, null, 2)}\n`,
)

/* The scan snapshots: the same file the app reads, in the same shape. Only the
   hosts marked `scanned` have one, so the roster shows both states — and the
   host on TEST-NET keeps its failure in the row instead of a snapshot. */
const scannedAt = iso(0, 9)
const hosts = {}
for (const [alias, harnesses] of Object.entries(INVENTORY)) {
  const host = HOSTS.find((entry) => entry.alias === alias)
  hosts[alias] = {
    alias,
    label: alias,
    spec: `${host?.user || 'root'}@${host?.hostName || '10.20.0.0'}`,
    status: 'ok',
    source: 'ssh',
    hostname: alias,
    platform: host?.alias.startsWith('dune') ? 'Linux' : 'macOS',
    arch: host?.alias.startsWith('dune') ? 'x64' : 'arm64',
    checkedAt: scannedAt,
    durationMs: 640,
    harnesses,
  }
}
hosts.local = {
  alias: 'local',
  label: 'this machine',
  spec: 'localhost',
  status: 'ok',
  source: 'local',
  hostname: DEMO.hostname,
  platform: 'macOS',
  arch: 'arm64',
  checkedAt: scannedAt,
  durationMs: 210,
  harnesses: INVENTORY['atlas-build'],
}
writeFileSync(
  path.join(workspaces.open(studio.id).path, 'machine-facts.json'),
  `${JSON.stringify({ schema: 1, hosts, updatedAt: scannedAt }, null, 2)}\n`,
)

/* News: three sources and the snapshot they last answered, in the store's own
   shape. Written as files rather than fetched, so the still is of the reader and
   not of somebody else's feed — and the read window is satisfied, so opening News
   costs no request. The two news feeds are invented; the trend feed is the shipped
   **Google trends** preset, pointed at Indonesia the way it ships.

   Titles are set in the studio's own world — paper, stock, catalogues — because a
   reader screenshot is read as a picture of the trade the demo is about.

   `newsAt` is the one place this profile reads the wall clock. `news.read` refuses a
   snapshot older than the workspace's window and goes to the network instead, and a
   demo may not depend on somebody else's feed answering — so the read is stamped and
   the headlines dated relative to now. Every other date here is pinned to a fixed day
   so two stills diff cleanly; a news row that says `3 weeks ago` is a reader with
   nothing to read. */
const newsAt = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString()

const newsSources = [
  { id: 'paper-desk', label: 'The Paper Desk', kind: 'feed', url: 'https://paperdesk.northwind.example/feed.xml', limit: 100, addedAt: iso(64, 10) },
  { id: 'studio-notes', label: 'Studio Notes', kind: 'feed', url: 'https://studio-notes.northwind.example/rss', limit: 100, addedAt: iso(38, 14) },
  { id: 'google-trends', label: 'Google trends · Indonesia', kind: 'preset', url: 'https://trends.google.com/trending/rss?geo=ID', limit: 100, addedAt: iso(21, 9) },
]
writeFileSync(
  path.join(workspaces.open(studio.id).path, 'news-sources.json'),
  /* 24 h, the longest window the store saves: a seeded read then stays fresh for a
     day of demoing, instead of sending the page to a `.example` host six hours in. */
  `${JSON.stringify({ schema: 1, readWindowHours: 24, instance: '', sources: newsSources }, null, 2)}\n`,
)

const NEWS_ITEMS = [
  ['paper-desk', 'The Paper Desk', 1, 'The price of uncoated stock moved again this quarter', 2],
  ['studio-notes', 'Studio Notes', 1, 'A catalogue is a shelf you can hold', 4],
  ['paper-desk', 'The Paper Desk', 2, 'What a 300-run actually costs, line by line', 7],
  ['studio-notes', 'Studio Notes', 2, 'Six papers we stopped stocking, and why', 11],
  ['paper-desk', 'The Paper Desk', 3, 'Soy inks are finally cheaper than they were in 2023', 16],
  ['studio-notes', 'Studio Notes', 3, 'The quiet case for one colour, printed well', 22],
  ['paper-desk', 'The Paper Desk', 4, 'A bindery in Osaka has been folding the same book since 1974', 30],
  ['studio-notes', 'Studio Notes', 4, 'Shelf life: how paper changes in a year', 40],
].map(([feedId, feed, rank, title, hoursAgo]) => ({
  feedId,
  feed,
  rank,
  title,
  url: `https://${feedId}.northwind.example/story/${rank}`,
  /* Empty, so the row wears the feed's own mark: a still may not reach a domain
     that resolves nowhere just to draw a photograph. */
  image: '',
  published: newsAt(hoursAgo),
  volume: '',
  provenance: feed,
  news: [],
}))

/* The Trends tab reads one feed and prints four facts per row; the stories Google
   attaches are what a trend page adds. Volumes are Google's own shape — `5000+`,
   never a number this file invented a decimal for. */
const TREND_ITEMS = [
  ['harga kertas naik', '5000+', 2, [['Harga kertas naik lagi menjelang akhir tahun', 'Kabar Cetak']]],
  ['cetak undangan murah', '2000+', 1, [['Percetakan kecil kembali menawarkan paket undangan', 'Berita Usaha']]],
  ['desain kemasan', '1000+', 3, [['Kemasan kertas kembali dipilih merek kecil', 'Desain Hari Ini']]],
  ['toko kertas terdekat', '500+', 4, []],
  ['mesin cetak digital', '200+', 5, [['Mesin cetak digital bekas makin dicari', 'Kabar Cetak']]],
].map(([title, volume, rank, stories], index) => ({
  feedId: 'google-trends',
  feed: 'Google trends · Indonesia',
  rank,
  title,
  url: 'https://trends.google.com/trending/rss?geo=ID',
  image: '',
  published: newsAt(index + 1),
  volume,
  provenance: 'explore → google trends',
  news: stories.map(([storyTitle, source]) => ({
    title: storyTitle,
    url: `https://trends.northwind.example/story/${rank}`,
    source,
  })),
}))

writeFileSync(
  path.join(workspaces.open(studio.id).path, 'news-snapshot.json'),
  `${JSON.stringify({
    readAt: newsAt(0.25),
    feeds: [
      { id: 'paper-desk', label: 'The Paper Desk', url: 'https://paperdesk.northwind.example/feed.xml', trend: false, status: 'ok', count: 4, error: '' },
      { id: 'studio-notes', label: 'Studio Notes', url: 'https://studio-notes.northwind.example/rss', trend: false, status: 'ok', count: 4, error: '' },
      { id: 'google-trends', label: 'Google trends · Indonesia', url: 'https://trends.google.com/trending/rss?geo=ID', trend: true, status: 'ok', count: 5, error: '' },
    ],
    items: [...NEWS_ITEMS, ...TREND_ITEMS].sort((a, b) => String(b.published).localeCompare(String(a.published))),
  }, null, 2)}\n`,
)

/* The sweep is this machine, claimed, so the roster answers with a machine name
   instead of "no machine runs the sweep yet". */
workspaces.setArtifactRetention({
  id: studio.id,
  artifactRetention: {
    executor: { kind: 'machine', member: DEMO.email, hostname: DEMO.hostname, claimedAt: scannedAt },
  },
})
/* ── 2. Copper Lane — a bakery, for the second room ───────────────── */
const bakery = workspaces.create({ label: 'Copper Lane', owner: OWNER })
workspaces.setContext({
  id: bakery.id,
  context: 'A neighbourhood bakery. Recipe notes are in grams; menu copy is written for the window.',
})
entity(bakery.id, 'recipe-tester', {
  harness: 'claude', model: 'sonnet', shape: 'bowl', color: 'ember', mood: 'happy',
  skills: 'recipe-cards', dir: '~/Kitchen'
}, `
# Recipe Tester

You read a recipe the way a baker does: what will go wrong, at which step, and
what to write in the margin before the next bake.
`)
entity(bakery.id, 'menu-writer', {
  harness: 'claude', model: 'sonnet', shape: 'tag', color: 'sun', mood: 'cool', dir: '~/Kitchen'
}, `
# Menu Writer

You write what the window says: six lines, three ingredients each, no adjectives
that a customer cannot taste.
`)
entity(bakery.id, 'supplier-scout', {
  harness: 'pi', model: 'sonnet', shape: 'leaf', color: 'lime', mood: 'focus', dir: '~/Kitchen'
}, `
# Supplier Scout

You compare flour, butter and fruit suppliers on price per kilo, distance and
whether they will deliver on a Tuesday.
`)
skill(bakery.id, 'recipe-cards', 'House format for a recipe card', `
# Recipe card

Title, yield, time, then a list in grams. Steps in the order the baker does them,
including the waits. One note at the end: what to change next time.
`)
thread(bakery.id, turn({
  id: 't_demo_sourdough', entity: 'recipe-tester', title: 'Sourdough, attempt 2',
  at: iso(4, 7), costUsd: 0.043, tokensIn: 2100, tokensOut: 540, ms: 15_000,
  question: 'The crumb was tight again. Here is what I did — what should I change?',
  answer: `The dough was under-proofed, not under-kneaded: 40 minutes more in the basket.

- Keep the water at 24 °C, not 28 °C. It was warm in the kitchen.
- Bake the first 20 minutes with the lid on; you lost the steam at 12.
- The tight crumb at the bottom is your shaping, not the flour.

Next bake: same flour, same starter, 40 minutes more proof. Write it in the margin.`,
}))
artifact(bakery.id, 'menu-window.md', `# Copper Lane — this week\n\n- Country loaf — wheat, water, salt\n- Rye and caraway — rye, caraway, salt\n- Morning bun — butter, sugar, cinnamon\n`)
artifact(bakery.id, 'flour-prices.csv', `supplier,flour,price_eur_per_kg,delivery\nValley Mill,wheat,1.40,Tuesday\nNorth Mill,wheat,1.55,Friday\n`)

writeFileSync(
  path.join(workspaces.open(bakery.id).path, 'mcp.json'),
  `${JSON.stringify({
    schema: 1,
    servers: {
      recipes: { command: 'npx', args: ['-y', 'kitchen-notes'] },
      calendar: { url: 'https://calendar.northwind.example/mcp', headers: { Authorization: '***' } },
    },
    disabled: {},
  }, null, 2)}\n`,
)

/* ── 3. Field Notes — travel and reading ─────────────────────────── */
const field = workspaces.create({ label: 'Field Notes', owner: OWNER })
workspaces.setContext({
  id: field.id,
  context: 'A reading and travel notebook. Expenses are personal; nothing here is invoiced.',
})
entity(field.id, 'trip-planner', {
  harness: 'claude', model: 'sonnet', shape: 'cloud', color: 'sky', mood: 'hype', dir: '~/Notes'
}, `
# Trip Planner

You plan ten days a person can actually walk: one anchor a day, two backups,
nothing booked before the route holds together.
`)
entity(field.id, 'reading-notes', {
  harness: 'pi', model: 'sonnet', shape: 'tablet', color: 'mint', mood: 'focus', dir: '~/Notes'
}, `
# Reading Notes

You keep a note per book: the argument in three sentences, one passage worth
copying out, and who should read it.
`)
thread(field.id, turn({
  id: 't_demo_lisbon', entity: 'trip-planner', title: 'Ten days in Lisbon',
  at: iso(9, 10), costUsd: 0.035, tokensIn: 1800, tokensOut: 460, ms: 11_000,
  question: 'Ten days in Lisbon in April. I want to walk, eat, and not queue.',
  answer: `Ten days, one anchor each:

- **Alfama** on the first morning, before nine, when the trams are empty.
- **Graça** for the view and the cheaper lunch, not the miradouro queue.
- **Belém** on a Tuesday: the museum opens at ten, the pastry queue peaks at noon.
- **Sintra** as a day trip, first train, back before dark.
- Two empty afternoons on purpose — Lisbon rewards going back.

April is showers, not rain. One jacket, one pair of shoes you have already walked
twelve kilometres in.`,
}))
artifact(field.id, 'lisbon-plan.md', `# Lisbon — ten days\n\nAnchor a day.\n\n1. Alfama, early\n2. Graça\n3. Belém\n4. Sintra\n`)

writeFileSync(
  path.join(workspaces.open(field.id).path, 'mcp.json'),
  `${JSON.stringify({
    schema: 1,
    servers: { notes: { url: 'https://notes.northwind.example/mcp', headers: { Authorization: '***' } } },
    disabled: {},
  }, null, 2)}\n`,
)

/* ── six saved turns: the list, the page and the month ──────────────
   The trigger model is the one `src/lib/schedule.js` validates: a time and a set
   of days (or a webhook and its events). One of the six names a machine that this
   demo never scans, which is what makes `blocked` a *derived* state here rather
   than a stored one — the same rule the app applies from `fleet.probes`.
   Every run row below is a file `<ws>/runs/<runId>.jsonl` really holds, because
   the page reads the log rather than inventing a history. */
const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString()
const daysAgoDate = (days) => new Date(Date.now() - days * 86_400_000).toISOString()

const DEMO_AUTOMATIONS = [
  {
    id: 'aut_brief01',
    name: 'Morning brief',
    entity: 'campaign-writer',
    icon: '📝',
    output: 'artifact',
    status: 'active',
    createdBy: 'Sam Rivers',
    createdAt: daysAgoDate(48),
    prompt:
      '1. Read every connector that changed since the last run.\n2. Write a two-minute brief: what moved, what broke, what needs a decision today.\n3. Save it as artifacts/briefs/<date>.html and link the three source rows underneath.\n4. If nothing moved, write one line saying so — do not pad it.',
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '07:00' },
      days: { kind: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] },
      tz: 'Asia/Jakarta',
    },
    lastRun: { at: hoursAgo(3), ok: true, ms: 41_000, runId: 'run_demo_brief' },
    deliveries: [],
  },
  {
    id: 'aut_triage1',
    name: 'Pull request triage',
    entity: 'line-editor',
    icon: '🧠',
    output: 'run_only',
    status: 'active',
    createdBy: 'Sam Rivers',
    createdAt: daysAgoDate(30),
    prompt:
      '1. Read the diff of the pull request named in the payload.\n2. Label it from what changed, not from the title.\n3. Name the person who last touched the files it changes.\n4. Answer in one comment; do not approve and do not request changes.',
    trigger: {
      kind: 'webhook',
      url: 'https://hooks.example.test/automations/triage1',
      events: ['pull_request.opened', 'pull_request.synchronize'],
      tokenRef: 'automations.tokens.json#aut_triage1',
    },
    lastRun: { at: hoursAgo(2), ok: true, ms: 72_000, runId: 'run_demo_triage' },
    deliveries: [
      { at: hoursAgo(1), event: 'pull_request.opened', status: 200, ms: 38 },
      { at: hoursAgo(2), event: 'pull_request.synchronize', status: 200, ms: 41 },
      { at: hoursAgo(3), event: 'pull_request.closed', status: 204, ms: 12 },
      { at: hoursAgo(4), event: 'pull_request.opened', status: 401, ms: 0 },
    ],
  },
  {
    id: 'aut_release1',
    name: 'Release notes draft',
    entity: 'campaign-writer',
    icon: '🚀',
    output: 'artifact',
    status: 'active',
    createdBy: 'Sam Rivers',
    createdAt: daysAgoDate(21),
    prompt:
      "1. Collect everything merged since the last tag.\n2. Write the notes in the changelog's voice: what changed for a person first, then what changed under it.\n3. Save them as artifacts/releases/<tag>.html.\n4. Leave the version number to a person — that is the decision this run does not make.",
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '16:30' },
      days: { kind: 'weekly', daysOfWeek: [5] },
      tz: 'Asia/Jakarta',
    },
    lastRun: { at: daysAgoDate(3), ok: true, ms: 125_000, runId: 'run_demo_release' },
    deliveries: [],
  },
  {
    id: 'aut_digest1',
    name: 'Weekly ops digest',
    entity: 'studio-manager',
    icon: '⚙️',
    output: 'run_only',
    status: 'active',
    createdBy: 'Rina Kusuma',
    createdAt: daysAgoDate(14),
    prompt:
      "1. Read this week's runs.\n2. Summarise what ran, what failed and how much each harness cost.\n3. Name the one automation whose failures would matter next week.\n4. Keep it under a screen.",
    trigger: { kind: 'schedule', time: { kind: 'at', time: '09:00' }, days: { kind: 'weekly', daysOfWeek: [1] }, tz: 'Asia/Jakarta' },
    lastRun: null,
    deliveries: [],
  },
  {
    id: 'aut_sweep01',
    name: 'Stale entity sweep',
    entity: 'inbox-triage',
    icon: '🫧',
    output: 'run_only',
    status: 'active',
    /* a host this demo never scans: the row is `blocked` because the machine is
       not answering, not because somebody stored the word */
    machine: 'borealis-gpu',
    createdBy: 'Sam Rivers',
    createdAt: daysAgoDate(60),
    prompt:
      '1. Find the entities nobody has opened in 30 days.\n2. List each one with what it was for, in its own words.\n3. Do not edit, merge or delete anything — the list is the whole output.',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '18:00' }, days: { kind: 'every' }, tz: 'Asia/Jakarta' },
    lastRun: { at: daysAgoDate(9), ok: true, ms: 12_000, runId: 'run_demo_sweep' },
    deliveries: [],
  },
  {
    id: 'aut_health1',
    name: 'Connector health report',
    entity: 'photo-notes',
    icon: '🔬',
    output: 'artifact',
    status: 'paused',
    createdBy: 'Budi Santoso',
    createdAt: daysAgoDate(70),
    statusAt: daysAgoDate(20),
    prompt:
      '1. Probe every connector that is installed in this workspace.\n2. Write the one that is failing, with the error it returns and the row that shows it.\n3. If every one answers, write one line saying so.\n4. Save it as artifacts/health/<date>.html.',
    trigger: { kind: 'schedule', time: { kind: 'every', hours: 6 }, days: { kind: 'every' }, tz: 'Asia/Jakarta' },
    lastRun: { at: daysAgoDate(20), ok: true, ms: 58_000, runId: 'run_demo_health' },
    deliveries: [],
  },
]

function seedAutomations(workspaceId) {
  const record = workspaces.open(workspaceId)
  const dir = record.path
  const runsDir = path.join(dir, 'runs')
  mkdirSync(runsDir, { recursive: true })

  for (const automation of DEMO_AUTOMATIONS) {
    /* one log file per run the panel claims to have read */
    if (!automation.lastRun?.runId) continue
    const { at, ms, ok, runId } = automation.lastRun
    const endedAt = new Date(new Date(at).getTime() + ms).toISOString()
    const events = [
      {
        runId,
        workspace: workspaceId,
        seq: 1,
        at,
        kind: 'state',
        data: {
          status: 'running',
          entity: automation.entity,
          harness: 'claude',
          dir: '~/Studio',
          prompt: automation.prompt,
          startedAt: at,
          /* the tag a real run writes, so the demo's runs are this record's to delete */
          automation: automation.id,
        },
      },
      { runId, workspace: workspaceId, seq: 2, at: endedAt, kind: 'stdout', data: 'One page, no loose ends.\n' },
      {
        runId,
        workspace: workspaceId,
        seq: 3,
        at: endedAt,
        kind: 'exit',
        data: { code: ok ? 0 : 1, ms, endedAt, canceled: false },
      },
    ]
    writeFileSync(path.join(runsDir, `${runId}.jsonl`), events.map((event) => JSON.stringify(event)).join('\n') + '\n')
  }

  writeFileSync(
    path.join(dir, 'automations.json'),
    `${JSON.stringify({ schema: 1, automations: DEMO_AUTOMATIONS }, null, 2)}\n`,
  )
  /* the token file exists and is 0600, so `Copy` has something to read — and the
     token is invented, like everything else in this profile */
  /* The brief the 07:00 run wrote, stamped *inside that run's window* — so the
     page's Runs table has something in its `Wrote` column and the run dialog's
     shelf section is a real page rather than an empty state. A run's artifacts are
     derived from the shelf's clock (`src/lib/runlog.js`), which is exactly why the
     demo has to give it one. */
  const brief = DEMO_AUTOMATIONS.find((entry) => entry.id === 'aut_brief01')
  if (brief?.lastRun?.at) {
    const written = new Date(new Date(brief.lastRun.at).getTime() + 20_000)
    /* An automation's page is HTML: the shelf renders Markdown as source, and a
       brief nobody can read on the shelf is a file, not a page. */
    const file = path.join(dir, 'artifacts', 'briefs', `${written.toISOString().slice(0, 10)}.html`)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(
      file,
      [
        '<!doctype html>',
        '<html lang="en"><head><meta charset="utf-8"><title>Morning brief — 4 December</title>',
        '<style>body{font:16px/1.6 system-ui;max-width:44rem;margin:3rem auto;padding:0 1.2rem;color:#1b1a17}',
        'h1{font-size:1.6rem;margin:0 0 1.2rem}h2{font-size:.75rem;letter-spacing:.09em;text-transform:uppercase;color:#6b6e73;margin:1.6rem 0 .3rem}',
        'p{margin:0 0 .6rem}code{font-family:ui-monospace,monospace;font-size:.85em}</style></head><body>',
        '<h1>Morning brief</h1>',
        '<h2>What moved</h2><p>Two connectors answered; the catalogue export is a day behind and said so.</p>',
        '<h2>What broke</h2><p>Nothing. The Shopify read timed out once and came back on the retry.</p>',
        '<h2>Needs a decision today</h2><p>The spring poster is still marked draft while the print deadline is Friday.</p>',
        '<h2>Sources</h2><p><code>connectors/shopify</code> read 06:12 · <code>connectors/notion</code> read 06:14 · <code>Studio/catalogue</code></p>',
        '</body></html>',
      ].join('\n') + '\n',
    )
    utimesSync(file, written, written)
  }

  writeFileSync(
    path.join(dir, 'automations.tokens.json'),
    `${JSON.stringify({ schema: 1, tokens: { aut_triage1: 'whk_demo_not_a_real_token' } }, null, 2)}\n`,
    { mode: 0o600 },
  )
}

seedAutomations(studio.id)

/**
 * A workspace automation (ENTITY-108): a weekly dashboard the whole studio sees,
 * fired by the shared server. Its record, the server's receipt and five weeks of
 * run summaries are the synced files a laptop would have pulled — alongside the
 * five `.dashboard` files the shelf preview draws tiles and a trend from. Every
 * number is invented.
 */
function isoWeek(at) {
  const date = new Date(at)
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const dayNumber = target.getUTCDay() || 7
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber)
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((target - yearStart) / 86_400_000 + 1) / 7)
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function seedSharedKpis(workspaceId) {
  const dir = workspaces.open(workspaceId).path
  const id = 'aut_kpis01'
  const home = path.join(dir, 'automations', id)
  mkdirSync(path.join(home, 'runs'), { recursive: true })
  const record = {
    id,
    name: 'Weekly KPI check',
    entity: 'campaign-writer',
    icon: '📊',
    output: 'dashboard',
    scope: 'shared',
    owner: OWNER,
    status: 'active',
    createdBy: DEMO.name,
    createdAt: daysAgoDate(42),
    prompt:
      '1. Read this week\'s orders, revenue and returns from the shop connector.\n2. Measure three KPIs: weekly orders, target at least 40 — revenue in EUR, target at least 3,200 — return rate in %, target at most 4.0.\n3. Write artifacts/automations/weekly-kpis/<week>.dashboard with one entry per KPI: the value, the target you measured it against, and where the number came from. No layout, no prose — Entity draws the page.\n4. If a connector did not answer, write null and say what would be needed. Never write 0 for unknown.\n5. Nothing else. Do not write an HTML page.',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '08:00' }, days: { kind: 'weekly', daysOfWeek: [1] }, tz: 'Europe/Amsterdam' },
    catchUp: true,
    catchUpWindow: 24,
    dispatch: null,
    post: null,
    answeredUntil: '',
    deliveries: [],
    statusAt: '',
  }
  writeFileSync(path.join(dir, 'automations', `${id}.json`), `${JSON.stringify({ schema: 1, automation: record }, null, 2)}\n`)
  /* five Mondays: orders and revenue climb past their targets, returns drift up, and
     the newest run could not reach the returns export — a gap, with its reason */
  const weeks = [
    { days: 35, orders: 31, revenue: 2650, returns: 3.1 },
    { days: 28, orders: 36, revenue: 2980, returns: 3.4 },
    { days: 21, orders: 34, revenue: 3050, returns: 3.9 },
    { days: 14, orders: 42, revenue: 3310, returns: 4.6 },
    { days: 7, orders: 45, revenue: 3480, returns: null },
  ]
  /* on the record's own clock: the Mondays 08:00 (07:00 UTC in winter) it fired */
  const monday = new Date()
  monday.setUTCHours(7, 0, 4, 0)
  while (monday.getUTCDay() !== 1 || monday.getTime() > Date.now()) monday.setUTCDate(monday.getUTCDate() - 1)
  const firedAt = (days) => new Date(monday.getTime() - (days - 7) * 86_400_000).toISOString()
  const sharedScope = {}
  for (const [index, week] of weeks.entries()) {
    const at = firedAt(week.days)
    const period = isoWeek(at)
    const runId = `run_demo_kpis${index + 1}`
    const file = `automations/weekly-kpis/${period}.dashboard`
    const dashboard = {
      schema: 1,
      title: 'Weekly KPIs',
      period,
      metrics: [
        { key: 'orders', label: 'Weekly orders', value: week.orders, unit: 'orders', target: 40, direction: 'up', source: 'connectors/shopify', readAt: '08:02', note: '' },
        { key: 'revenue', label: 'Revenue', value: week.revenue, unit: 'EUR', target: 3200, direction: 'up', source: 'connectors/shopify', readAt: '08:02', note: '' },
        {
          key: 'returns',
          label: 'Return rate',
          value: week.returns,
          unit: '%',
          target: 4,
          direction: 'down',
          source: week.returns === null ? 'studio files' : 'Studio/returns.csv',
          readAt: week.returns === null ? '' : '08:04',
          note: week.returns === null ? 'the returns export was not in the folder this week' : '',
        },
      ],
    }
    const artifactPath = path.join(dir, 'artifacts', file)
    mkdirSync(path.dirname(artifactPath), { recursive: true })
    writeFileSync(artifactPath, `${JSON.stringify(dashboard, null, 2)}\n`)
    sharedScope[file] = { owner: OWNER, at }
    writeFileSync(
      path.join(home, 'runs', `${runId}.json`),
      `${JSON.stringify(
        {
          schema: 1,
          runId,
          automation: id,
          at,
          endedAt: new Date(new Date(at).getTime() + 52_000).toISOString(),
          ok: true,
          ms: 52_000,
          exit: 0,
          canceled: false,
          stoppedBy: '',
          caughtUpFrom: '',
          state: 'ok',
          by: null,
          where: 'server',
          wrote: [file],
        },
        null,
        2,
      )}\n`,
    )
  }
  writeFileSync(path.join(dir, 'artifacts', '.scope.json'), `${JSON.stringify({ schema: 1, shared: sharedScope })}\n`)
  const last = firedAt(7)
  const occurrence = new Date(Date.parse(last) - 4_000).toISOString()
  writeFileSync(
    path.join(home, 'firing.json'),
    `${JSON.stringify({ schema: 1, lastFiring: { occurrence, at: last, outcome: 'started', reason: '', runId: 'run_demo_kpis5' } }, null, 2)}\n`,
  )
}

seedSharedKpis(studio.id)

/* ── two more workspace definitions (ENTITY-139): a reusable audit and a ──
   weekly team brief; the brief is assigned to the demo owner so the
   Workspace tab shows assignment state beside the library item. */
function seedWorkspaceAutomations(workspaceId) {
  const dir = workspaces.open(workspaceId).path
  const definitions = [
    {
      id: 'aut_repoaudit1',
      name: 'Repo issue audit',
      entity: 'line-editor',
      icon: '🧭',
      output: 'items',
      scope: 'shared',
      owner: OWNER,
      status: 'active',
      createdBy: DEMO.name,
      createdAt: daysAgoDate(18),
      prompt: [
        '1. Read the latest commits on the letterpress theme and the open pull requests.',
        '2. Find regressions, broken links or missing tests a person should fix.',
        '3. Write artifacts/automations/repo-issue-audit/<date>.html with one entity-items block: {"schema":1,"repo":"northwind-studio/letterpress","items":[{"id":"F-1","title":"…","priority":"high","kind":"bug","description":"…","acceptance":"…","location":"src/file.js:42"}]}.',
        '4. If nothing needs work, write "items": [].',
      ].join(String.fromCharCode(10)),
      trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'weekly', daysOfWeek: [1] }, tz: 'Asia/Jakarta' },
      catchUp: true,
      catchUpWindow: 24,
      dispatch: null,
      post: null,
      deliveries: [],
      statusAt: '',
    },
    {
      id: 'aut_teambrief1',
      name: 'Team weekly brief',
      entity: 'campaign-writer',
      icon: '🗞️',
      output: 'artifact',
      scope: 'shared',
      owner: OWNER,
      status: 'active',
      createdBy: DEMO.name,
      createdAt: daysAgoDate(12),
      prompt: [
        '1. Read what the studio shipped this week and the three decisions still open.',
        '2. Write a short team brief: what moved, what is blocked and what happens next week.',
        '3. Save it as artifacts/automations/team-weekly-brief/<date>.html and link the sources you used.',
      ].join(String.fromCharCode(10)),
      trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'weekly', daysOfWeek: [5] }, tz: 'Asia/Jakarta' },
      catchUp: true,
      catchUpWindow: 24,
      dispatch: null,
      post: null,
      assignees: [{ ...OWNER, assignedBy: OWNER, assignedAt: daysAgoDate(4) }],
      deliveries: [],
      statusAt: '',
    },
  ]
  mkdirSync(path.join(dir, 'automations'), { recursive: true })
  for (const record of definitions) {
    writeFileSync(
      path.join(dir, 'automations', `${record.id}.json`),
      `${JSON.stringify({ schema: 1, automation: record }, null, 2)}
`,
    )
  }
}

seedWorkspaceAutomations(studio.id)

/* ── a year of quiet activity, so the charts are not one lonely bar ─ */
const BEATS = [
  { entity: 'campaign-writer', title: 'A line for the window card' },
  { entity: 'line-editor', title: 'Tighten the autumn note' },
  { entity: 'research-assistant', title: 'Two suppliers, compared' },
  { entity: 'studio-manager', title: 'Plan the week' },
  { entity: 'reading-notes', title: 'Notes on a chapter' },
  { entity: 'recipe-tester', title: 'Second bake, same flour' },
  { entity: 'trip-planner', title: 'Four days, one bag' },
  { entity: 'menu-writer', title: 'Six lines for the window' },
  { entity: 'photo-notes', title: 'Alt text for three frames' },
]
const HOMES = [studio.id, studio.id, studio.id, bakery.id, field.id]
for (let i = 0; i < 46; i += 1) {
  const beat = BEATS[i % BEATS.length]
  const daysAgo = 2 + ((i * 7) % 320)
  const at = iso(daysAgo, 9 + (i % 7))
  const tokensIn = 1400 + ((i * 317) % 5200)
  const tokensOut = 260 + ((i * 173) % 900)
  thread(HOMES[i % HOMES.length], turn({
    id: `t_beat_${String(i).padStart(2, '0')}`,
    entity: beat.entity,
    title: beat.title,
    at,
    harness: i % 3 === 0 ? 'pi' : 'claude',
    model: 'sonnet',
    tokensIn,
    tokensOut,
    costUsd: Number((0.012 + (tokensIn + tokensOut) / 180_000).toFixed(3)),
    ms: 9000 + ((i * 1300) % 30_000),
    question: `${beat.title}. Keep it short.`,
    answer: 'Done — one page, no loose ends. The note is on the shelf.',
  }))
}

return DEMO
}

/* Seeding on its own is still a seed: no server, no browser. */
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2)
  const at = args.indexOf('--home')
  try {
    await seedDemo({ home: at >= 0 ? args[at + 1] : DEMO.home, force: args.includes('--force') })
  } catch (error) {
    console.log(error.message)
    process.exit(1)
  }
  /* ── finish ───────────────────────────────────────────────────────── */
  console.log(`home      ${DEMO.scratch}`)
  console.log(`profile   ${DEMO.profile}`)
  console.log(`sign in   ${DEMO.email}  /  ${DEMO.password}`)
}
