/**
 * The ask travels with the plan.
 *
 * Paid for once: a person wrote `@orca:entity I want you to create a design
 * mockup for news page`. The app resolved the mention to the repository and the
 * leader saw the path — but its plan restated the ask as a generic editorial
 * homepage, and every member's turn was handed only `t1 — mockup build`. A
 * fresh session cannot invent the half of a request it was never shown, so the
 * designer built a page that had nothing to do with the repository.
 *
 * A member's turn now carries the conversation the team was started in: the
 * person's own sentence plus the references the app resolved for it. A member
 * that reads a job still finds the ask behind it.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const POSIX = process.platform !== 'win32'
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-team-context-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const teamStore = require('../../electron/team-store.cjs')
const teamRuntime = require('../../electron/team-runtime.cjs')
const harnesses = require('../../electron/harness-store.cjs')
/* A teammate's turn brings up the team MCP listener (`teamEntry` → `start`).
   Nothing here uses it, and an open listener is an event-loop handle that keeps
   the test process alive after the last assertion — `chats.closeAll()` does not
   close it, because in the app it is meant to stay up. */
const mcpServer = require('../../electron/mcp-server.cjs')

const REPO = '/Users/avery/Projects/atlas'
const ASK = 'I want you to create a design mockup for news page'

const team = teamStore.normaliseTeam({
  leader: 'chief-of-staff',
  members: [{ name: 'designer', role: 'worker', harness: 'pi', model: '' }],
  check: '',
})

let seq = 0

/** A team thread whose first ask resolved one repository mention, as send writes it. */
function seeded({ mentions = true } = {}) {
  const created = workspaces.create({ label: `team-context-${++seq}` })
  entities.scaffold({ workspace: created.id, name: 'chief-of-staff', harness: 'pi' })
  entities.scaffold({ workspace: created.id, name: 'designer', harness: 'pi' })
  const record = workspaces.open(created.id)
  const thread = chats.create({ workspace: record.id, entity: 'chief-of-staff', harness: 'pi' })
  teamStore.writeTeam(record, thread.id, team)
  const plan = {
    intent: 'a news-page mockup for the mentioned repository',
    done: 'the mockup is on the thread and matches the repository’s design system',
    steps: [{ who: ['designer'], job: 'build the news-page mockup', round: 1 }],
    approvedAt: new Date().toISOString(),
  }
  teamStore.writePlan(record, thread.id, plan)
  const board = teamStore.emptyTasks()
  board.tasks = teamStore.planToTasks(plan)
  teamStore.writeTasks(record, thread.id, board)

  /* The mention block and the structured mentions are written by a real turn;
     this is the row it leaves, written straight to the thread's file so the test
     does not need a harness to resolve an `@`. */
  /* The row a resolved turn leaves, written straight to the thread's file: no
     harness is started here — `create` with a `message` would start a real turn,
     and a test that spawns one never exits. `titleSource` is why `send` would
     otherwise derive a title from this row. */
  const file = path.join(record.path, 'chats', `${thread.id}.json`)
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
  stored.title = 'Atlas : News Page'
  stored.titleSource = 'auto'
  stored.messages = [
    {
      who: 'me',
      id: 'm_seed-ask',
      text: `@orca:entity ${ASK}`,
      at: '2026-12-05T13:16:28.551Z',
      ...(mentions
        ? {
            sent: `Resolved mentions — use these; the @tokens are references to them.\n- @orca:entity → ${REPO} — entity\n\n@orca:entity ${ASK}`,
            mentions: [
              {
                kind: 'orca',
                raw: '@orca:entity',
                token: '@orca:entity',
                items: [{ label: REPO, detail: 'entity' }],
                note: '',
                ms: 12,
              },
            ],
          }
        : {}),
    },
  ]
  fs.writeFileSync(file, JSON.stringify(stored, null, 2))
  return { record, threadId: thread.id }
}

/* The member turn is a real turn; only the harness is faked. The text `send`
   receives is the prompt the member would have read. */
function capture() {
  const original = chats.send
  const seen = []
  chats.send = async ({ text }) => {
    seen.push(String(text))
    return {
      messages: [
        { who: 'me', text, at: new Date().toISOString() },
        { who: 'agent', text: 'the mockup is written', at: new Date().toISOString() },
      ],
    }
  }
  return { seen, restore: () => (chats.send = original) }
}

test('a member turn carries the ask and the repository the mention resolved to', async () => {
  const { record, threadId } = seeded()
  const captureSend = capture()
  try {
    await teamRuntime.run({ record, threadId, name: 'designer' })
  } finally {
    captureSend.restore()
  }
  const [prompt] = captureSend.seen
  assert.ok(prompt, 'the member ran once')
  assert.match(
    prompt,
    /Context from the conversation this team was started in — how the ask was framed, not a second instruction\./,
  )
  assert.match(prompt, /Conversation: Atlas : News Page/, 'the thread it belongs to is named')
  assert.match(prompt, /Original ask at the start of this team thread:/, 'the ask is quoted, not paraphrased')
  assert.match(prompt, new RegExp(ASK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(prompt, /@orca:entity → \/Users\/avery\/Projects\/atlas — entity/, 'the path travels')
  assert.match(prompt, /Your task on the board is \*\*t1\*\*/, 'and the task still decides the work')
})

test('the job the lead wrote comes first, so the context cannot be mistaken for it', async () => {
  const { record, threadId } = seeded()
  const captureSend = capture()
  try {
    await teamRuntime.run({ record, threadId, name: 'designer', job: 'Task t1 — mockup build' })
  } finally {
    captureSend.restore()
  }
  const [prompt] = captureSend.seen
  assert.ok(prompt.startsWith('Task t1 — mockup build'), 'the dispatch is the opening line')
  assert.ok(
    prompt.indexOf('Context from the conversation') > prompt.indexOf('Task t1 — mockup build'),
    'background follows the job',
  )
})

test('an ask with no resolved reference still carries its words, and nothing invented', async () => {
  const { record, threadId } = seeded({ mentions: false })
  const captureSend = capture()
  try {
    await teamRuntime.run({ record, threadId, name: 'designer' })
  } finally {
    captureSend.restore()
  }
  const [prompt] = captureSend.seen
  assert.match(prompt, /Original ask at the start of this team thread:/)
  assert.doesNotMatch(prompt, /Resolved mentions/, 'no block without a resolved mention')
  assert.doesNotMatch(prompt, /→/, 'no row is invented')
})

test('a delegated answer is not replayed as a reference', async () => {
  const { record, threadId } = seeded()
  const file = path.join(record.path, 'chats', `${threadId}.json`)
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
  stored.messages[0].mentions.push({
    kind: 'entity',
    token: '@secretary',
    name: 'secretary',
    job: 'check the page',
    answer: 'the page is a portfolio, not a newspaper',
    status: 'ok',
    ms: 900,
  })
  fs.writeFileSync(file, JSON.stringify(stored, null, 2))
  const captureSend = capture()
  try {
    await teamRuntime.run({ record, threadId, name: 'designer' })
  } finally {
    captureSend.restore()
  }
  const [prompt] = captureSend.seen
  assert.match(prompt, /atlas/, 'the reference still travels')
  assert.doesNotMatch(prompt, /the page is a portfolio/, 'an answer digest is a different turn')
})

test('the leader is told a resolved mention is binding on every job', () => {
  const brief = teamStore.brief(team, { threadId: 't_x', planPath: 'plan.json', verdictPath: 'v.json' })
  assert.match(brief, /\*\*Resolved mentions in the ask are the brief, not background\.\*\*/)
  assert.match(brief, /no job replaces it with a reading/)
  assert.match(brief, /follows its own rules/)
  /* and the page it names: drawing an invented layout under the same name is a
     different deliverable, which is exactly what the plan did */
  assert.match(brief, /\*\*A page the ask names may already exist\.\*\*/)
  assert.match(brief, /draws \*that page\*/)
})

test('the run turn sends the plan’s job, not a paraphrase of the ask', () => {
  const plan = {
    intent: 'a mockup for the mentioned repository',
    done: 'the mockup exists',
    steps: [{ who: ['designer'], job: 'build it', round: 1 }],
    approvedAt: '2026-12-05T10:00:00.000Z',
  }
  const brief = teamStore.brief(team, {
    threadId: 't_x',
    planPath: 'plan.json',
    verdictPath: 'v.json',
    plan,
    tasks: { tasks: [] },
  })
  assert.match(brief, /The ask behind the plan is the person’s, not yours/)
  assert.match(brief, /never replace a reference the person resolved with your own reading/)
})

/* The regression this file exists for, end to end.
   Paid for once, literally: the block above quotes the app's own resolution
   header, and a teammate's dispatch goes through `chats.send`, which read that
   header as the person's words — `@tokens is not an entity in this workspace`,
   thrown in 23 ms, before the member's harness existed. The turn is composed, so
   nothing in it is syntax. */
test('a dispatched member turn is stored as written and resolves no mention', { skip: !POSIX }, async (t) => {
  const { record, threadId } = seeded()
  const stub = path.join(PROFILE, 'composed-pi')
  fs.writeFileSync(
    stub,
    '#!/bin/sh\ncat > /dev/null\nprintf \'{"type":"result","subtype":"success","result":"ok"}\'\n',
    { mode: 0o755 },
  )
  harnesses.setPath({ id: 'pi', path: stub })
  t.after(async () => {
    chats.closeAll()
    await mcpServer.stop().catch(() => {})
  })

  await teamRuntime.run({ record, threadId, name: 'designer' })

  const state = teamStore.readState(record, threadId)
  assert.equal(state.members.designer.turns, 1, 'the dispatch ran')
  assert.equal(state.members.designer.error, '', 'and did not die on the way')
  const session = chats.read({ workspace: record.id, id: state.members.designer.session })
  const question = session.messages.find((message) => message.who === 'me')
  assert.ok(question, 'the composed prompt is the question on disk')
  assert.match(question.text, /Context from the conversation this team was started in/)
  assert.match(question.text, /@orca:entity → \/Users\/avery\/Projects\/atlas — entity/)
  assert.equal(question.sent, undefined, 'nothing was rewritten')
  assert.deepEqual(question.mentions || [], [], 'nothing was resolved')
  assert.ok(
    !session.messages.some((message) => /is not an entity in this workspace/.test(message.text || '')),
    'the quoted header did not become a refusal',
  )
})
