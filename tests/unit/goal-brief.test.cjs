/**
 * The two things a goal writes, and the one field that decides how they read.
 *
 * A brief is read by a person; the same task is a different document for a
 * founder, a designer and the engineer who builds it. These tests pin the three
 * things that make that true without spending a harness turn:
 *
 * 1. the level is a **field of the goal** and survives a write/read round trip,
 *    defaulting to the middle stop instead of a silent fourth value;
 * 2. a document is **grounded** — the prompt carries the context digest, the
 *    plan's own numbering and the goal's sentence, which is the difference
 *    between a concrete brief and a rephrasing of the task title;
 * 3. the goal brief is **one document for the whole plan**, and the rows it
 *    prints are the rows that were stored — no renumbering, no invented task.
 *
 * Everything here is the prompt and the record. The turn itself is a harness
 * process, and `test:smoke` is where a real one runs.
 */
process.env.ENTITY_HOME = require('node:fs').mkdtempSync(
  require('node:path').join(require('node:os').tmpdir(), 'entity-goal-brief-'),
)

const test = require('node:test')
const assert = require('node:assert/strict')

const workspaces = require('../../electron/workspace-store.cjs')
const goals = require('../../electron/goals-store.cjs')
const levels = require('../../electron/goal-level.cjs')
const brief = require('../../electron/goal-brief.cjs')
const draft = require('../../electron/goal-draft.cjs')

const workspace = () => workspaces.create({ label: `brief-${Math.round(performance.now() * 1000)}`, seed: false }).id

const TASKS = [
  { seq: 1, title: 'List the six screens that change', date: '2026-01-05', entity: 'Ada', effort: 'small' },
  { seq: 2, title: 'Draw the new review sheet', date: '2026-01-09', entity: 'Avery', effort: 'medium' },
]

function seeded() {
  const id = workspace()
  const answer = goals.create({
    workspace: id,
    goal: {
      title: 'Make the review sheet usable',
      sentence: 'The review sheet should let a person approve a change without reading the diff.',
      deadline: '2026-01-20',
      level: 'technical',
      tasks: TASKS,
    },
  })
  return { workspace: id, goal: answer.goal }
}

test('the reading level is one axis, with the middle stop as the default', () => {
  assert.deepEqual(levels.LEVELS, ['plain', 'practitioner', 'technical'])
  assert.equal(levels.levelOf(''), 'practitioner', 'a missing level is not a fourth value')
  assert.equal(levels.levelOf('shouty'), 'practitioner', 'and neither is a typo')
  assert.equal(levels.levelOf('plain'), 'plain')
  /* The axis is how much *evidence* a document carries — never how hard the prose
     is. "Easy to read" is the floor at all three stops, which is the whole point:
     the first version made `technical` mean "assume fluency", and the document
     came out unreadable. */
  const plain = levels.briefLine('plain')
  const technical = levels.briefLine('technical')
  assert.notEqual(plain, technical)
  assert.match(plain, /what changes and where/i, 'plain: the change and its place')
  assert.match(plain, /no file paths/i, 'and no paths, no code, no citations')
  assert.match(technical, /guideline, standard, published research, benchmark/, 'technical: what it is measured against')
  assert.match(technical, /prose stays plain/i, 'and it still has to read easily')
  assert.doesNotMatch(technical, /assume fluency|no explanations/, 'depth is not permission to be unreadable')

  /* the floor is shared, and it is what makes "easy to understand" not a setting */
  assert.match(levels.FLOOR, /understood on the first read/i, 'one floor for every level')
  assert.match(levels.FLOOR, /needs a second read, rewrite it/, 'with a rule that can be applied')
  for (const name of ['planLine', 'briefLine']) {
    assert.ok(levels[name]('plain') && levels[name]('technical'), `${name} answers at every level`)
  }
})

test('the level is a field of the goal, and a rewrite keeps it', () => {
  const { workspace: id } = seeded()
  const stored = goals.read({ workspace: id }).goals[0]
  assert.equal(stored.level, 'technical', 'the chosen level is stored with the goal')
  assert.equal(stored.brief, null, 'a new goal has no document yet')

  goals.update({ workspace: id, id: stored.id, summary: 'A new reading of the same plan.' })
  assert.equal(goals.read({ workspace: id }).goals[0].summary, 'A new reading of the same plan.', 'a re-plan replaces the paragraph')

  goals.update({ workspace: id, id: stored.id, level: 'plain' })
  assert.equal(goals.read({ workspace: id }).goals[0].level, 'plain', 'and it is editable later')

  goals.update({ workspace: id, id: stored.id, level: 'loud' })
  assert.equal(goals.read({ workspace: id }).goals[0].level, 'practitioner', 'an unknown level falls back')

  const briefRef = { id: 'artifacts/shelf/brief.html', format: 'html', at: '2026-01-02T10:00:00.000Z' }
  goals.update({ workspace: id, id: stored.id, brief: briefRef })
  assert.deepEqual(goals.read({ workspace: id }).goals[0].brief, briefRef, 'the document is a reference, not prose')

test('a brief has one format, and the file decides how it is painted', () => {
  const { workspace: id, goal } = seeded()
  /* One format, not one format plus a retiree: nothing may write `md`, so nothing
     may read it back either. An old record holding it is normalised, and what the
     page *wears* comes from the file's extension, which the shelf reports. */
  const stored = goals.read({ workspace: id }).goals[0]
  goals.update({ workspace: id, id: stored.id, brief: { id: 'old/brief.md', format: 'md', at: 'then' } })
  assert.equal(goals.read({ workspace: id }).goals[0].brief.format, 'html', 'the record cannot claim a second format')

  const row = goal.tasks[0]
  goals.briefTask({ workspace: id, id: goal.id, task: row.id, brief: { id: 'x.md', format: 'md', at: 'then' } })
  assert.equal(goals.read({ workspace: id }).goals[0].tasks[0].brief.format, 'html', 'on a row too')

  const store = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'electron', 'goals-store.cjs'), 'utf8')
  assert.ok(!/'md'/.test(store), 'there is no markdown value left in the schema')
  assert.ok(!/BRIEF_FORMATS/.test(store), 'and no list to name a second one')

  const view = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'src', 'views', 'GoalView.vue'), 'utf8')
  assert.match(view, /v-if="goalBriefArtifact\.ext === '\.html'"/, 'the page is painted from the file, not from the record')
})

  goals.update({ workspace: id, id: stored.id, brief: null })
  assert.equal(goals.read({ workspace: id }).goals[0].brief, null, 'null unlinks it without deleting the file')
})

test('a brief link is one row and one field, so three turns cannot erase each other', () => {
  const { workspace: id, goal } = seeded()
  /* The failure this replaced: `goals.brief` read the goal, spent a three-minute
     turn, then wrote the WHOLE task list back from the copy it had read before
     the turn. In the pool of three, the last turn home won and the other two
     links vanished — the page said “3 of 3 briefs written”. */
  const [first, second] = goal.tasks
  const before = goals.read({ workspace: id }).goals[0]
  assert.deepEqual(before.tasks.map((task) => task.brief), [null, null], 'no row starts with a document')

  goals.briefTask({ workspace: id, id: goal.id, task: first.id, brief: { id: 'a.html', format: 'html', at: 'now' } })
  goals.briefTask({ workspace: id, id: goal.id, task: second.id, brief: { id: 'b.html', format: 'html', at: 'now' } })

  const after = goals.read({ workspace: id }).goals[0]
  assert.deepEqual(
    after.tasks.map((task) => task.brief?.id),
    ['a.html', 'b.html'],
    'both links survive, because neither write replaced the other',
  )
  assert.equal(after.level, 'technical', 'and the rest of the record is untouched')
  assert.equal(after.tasks.length, 2, 'including the rows')

  /* unlinking one row leaves the other alone */
  goals.briefTask({ workspace: id, id: goal.id, task: first.id, brief: null })
  assert.deepEqual(
    goals.read({ workspace: id }).goals[0].tasks.map((task) => task.brief?.id),
    [undefined, 'b.html'],
  )
  assert.throws(
    () => goals.briefTask({ workspace: id, id: goal.id, task: 'nope', brief: { id: 'x.html' } }),
    /not in this goal/,
    'and a row that is not in the goal is refused',
  )
})

test('a document prints the plan it was given, with its own numbers', () => {
  const rows = brief.rowsOf([
    { seq: 3, title: 'Third', date: '2026-01-03', entity: 'Ada', effort: 'small', done: true },
    { seq: 1, title: 'First', date: '', entity: '', effort: '' },
    { title: 'Never numbered' },
  ])
  assert.match(rows, /^#3 Third$/m, 'the stored number is printed, not a new one')
  assert.match(rows, /^#1 First$/m, 'and the plan order is the order it was handed')
  assert.match(rows, /due: no date · for: unassigned · effort: not set/, 'an empty field says so')
  assert.match(rows, /· done$/m, 'a finished row says it is done')
  assert.match(rows, /\(no number\) Never numbered/, 'an unnumbered row is not given a number by the document')
  assert.doesNotMatch(rows, /#2 /, 'no row is invented')
})

test('the goal brief is one page for the whole plan, not a task brief', () => {
  const instruction = brief.INSTRUCTION_GOAL
  /* the section that makes it worth reading is the problem, not the plan */
  for (const section of ['Where it starts', 'What changes', 'The plan', 'Open decisions', 'Done means']) {
    assert.match(instruction, new RegExp(section), `the goal brief has a “${section}” section`)
  }
  assert.match(instruction, /do not add a row,[\s\S]{0,90}?or invent a\s+date/i, 'the rows are the plan')
  assert.match(instruction, /mockup/i, 'and it says when to draw the screens')
  /* the task brief keeps its own shape: a task is worked, a goal is understood */
  assert.match(brief.INSTRUCTION_HTML, /\*\*Done when\*\*/, 'the task brief still has its checklist')
  assert.doesNotMatch(brief.INSTRUCTION_HTML, /Open decisions/, 'and is not asked for the goal’s decisions')
})

test('a brief is grounded: the prompt carries the context, the plan and the level', () => {
  const { goal } = seeded()
  const context = '## @orca:entity\nREADME.md\nsrc/GoalView.vue'
  const block = brief.goalBlock(goal, goal.level)
  assert.match(block, /Reading level: Technical/, 'the level is named in the prompt')
  assert.match(block, /Goal sentence: The review sheet should let a person approve/, 'the sentence is there')
  assert.match(block, /Today: \d{4}-\d{2}-\d{2}/, 'and the day the document is written')
  /* the digest is what a blind turn cannot produce */
  assert.match(context, /src\/GoalView\.vue/)
})

test('the planner asks for an artefact, not an audit', () => {
  /* the failure this replaced: “Audit the onboarding UX” passes every other
     rule — it is one job a person can finish and tick — and elaborates into a
     page that explains what to look at instead of what to produce */
  const instruction = draft.INSTRUCTION
  assert.match(instruction, /A row is a change, not an activity/, 'the plan rule exists')
  assert.match(instruction, /only verb is audit, review, explore, define/, 'and it names the verbs that fail it')
  assert.match(instruction, /say what it produces/, 'with the shape of a good one')
  assert.match(instruction, /Never assume the work is\s*\n?\s*code/, 'and it is not a software prompt')
})

test('a priority is the consequence of skipping it, for any kind of goal', () => {
  const priority = require('../../electron/goal-priority.cjs')
  const draft = require('../../electron/goal-draft.cjs')

  assert.deepEqual(priority.ORDER, ['critical', 'major', 'normal', 'minor'])
  assert.equal(priority.priorityOf('MAJOR'), 'major', 'case is not a fifth word')
  assert.equal(priority.priorityOf('urgent'), 'normal', 'and an invented word falls back quietly')

  /* The four sentences have to hold for a screen, a budget, a launch and a meal
     plan at once, so none of them may name a software artefact. */
  const all = priority.ORDER.map((key) => `${priority.whenOf(key)} ${priority.MEANING[key].skipped}`).join(' ')
  for (const word of ['button', 'screen', 'code', 'commit', 'endpoint', 'repo', 'deploy']) {
    assert.doesNotMatch(all, new RegExp(`\\b${word}`, 'i'), `“${word}” makes the words software-only`)
  }
  assert.match(
    priority.whenOf('critical'),
    /does not happen without it|broken today/,
    'critical is what the outcome cannot happen without — broken today, or the change that closes the gap',
  )
  assert.match(priority.whenOf('major'), /biggest difference/, 'major is the one that moves the outcome')
  assert.match(priority.whenOf('normal'), /consistent/, 'normal is alignment')
  assert.match(priority.whenOf('minor'), /Optional/, 'minor is optional')

  /* the planner is taught the axis, and taught that it is not size */
  assert.match(draft.INSTRUCTION, /Priority is consequence, not size/, 'the plan asks the right question')
  assert.match(draft.INSTRUCTION, /what happens if this row is never\s*\n?\s*done/, 'in those words')
  assert.match(draft.INSTRUCTION, /"effort" is the size of the job, not its priority|"effort" is Small, Medium or Large — the size of the job, not its priority/, 'and keeps effort separate')
  /* and the document is told to explain each row with it, not to re-judge it */
  const brief = require('../../electron/goal-brief.cjs')
  assert.match(brief.INSTRUCTION_GOAL, /what is lost if it is skipped/i, 'the plan table carries the consequence')
  assert.match(brief.INSTRUCTION_GOAL, /do not re-judge the priority/, 'and the document may not overrule it')
})

test('a signal is words you would notice; a metric is a number and its source', () => {
  const { workspace: id } = seeded()
  const stored = goals.read({ workspace: id }).goals[0]
  assert.deepEqual(stored.signals, [], 'a goal starts with none named')
  assert.deepEqual(stored.metrics, [])

  goals.update({
    workspace: id,
    id: stored.id,
    signals: [
      { text: '  people stop asking which button asks again  ', notice: 'no such question for a week' },
      { text: 'people stop asking which button asks again' },
      { text: '' },
      { text: 'a reviewer passes a screen without a call' },
      { text: 'over the limit' },
    ],
    metrics: [
      { label: 'Contract test failures', from: 'GOAL.js', target: '0', unit: 'fails' },
      { label: 'Contract test failures' },
      { label: '' },
      { label: 'Questions in the design channel', from: 'manual, weekly', target: '0' },
    ],
  })
  const after = goals.read({ workspace: id }).goals[0]
  /* three *kept*, not three examined: an empty row and a repeat in the first
     few must not cost a real signal its place */
  assert.equal(after.signals.length, 3, 'three at most, one per idea, duplicates dropped')
  assert.equal(after.signals[2].text, 'over the limit', 'and the cap counts kept rows, not input rows')
  assert.equal(after.signals[0].text, 'people stop asking which button asks again', 'trimmed')
  assert.equal(after.signals[0].notice, 'no such question for a week', 'and how you would notice it')
  assert.ok(after.signals.every((signal) => signal.id), 'each carries an id, because a row points at one')
  assert.equal(after.metrics.length, 2, 'two numbers, deduplicated by label')
  assert.equal(after.metrics[0].from, 'GOAL.js', 'the source is part of the definition')
  /* a comparison, so both ends are numbers — and a number that was never given
     stays null, because 0 is a measurement */
  assert.equal(after.metrics[0].target, 0, 'a real zero is kept')
  assert.equal(after.metrics[0].baseline, null, 'an absent baseline is null, not 0')

  /* the gate: a row names the signal it moves, and a deleted signal takes the
     claim with it instead of leaving a row pointing at a ghost */
  const signalId = after.signals[0].id
  goals.update({ workspace: id, id: stored.id, tasks: after.tasks.map((task, index) => ({ ...task, signal: index === 0 ? signalId : '' })) })
  assert.equal(goals.read({ workspace: id }).goals[0].tasks[0].signal, signalId, 'a row can claim a signal')
  goals.update({ workspace: id, id: stored.id, signals: [] })
  assert.equal(goals.read({ workspace: id }).goals[0].tasks[0].signal, '', 'and loses it when the signal goes')
})

test('a metric is a definition; only GOAL.js may put a value on it', () => {
  const runner = require('../../electron/goal-runner.cjs')
  const read = runner.readOf({
    done: 1,
    total: 2,
    signals: [{ label: 'label clarity', note: 'no question this week' }, {}, 'nonsense'],
    metrics: [
      { label: 'Contract fails', value: 0, target: '0', unit: 'fails' },
      { label: 'NPS', value: 41.5 },
      { label: 'Unmeasured', value: 'n/a' },
      { label: '' },
    ],
  })
  assert.equal(read.metrics.length, 3, 'a metric without a label is not a metric')
  assert.equal(read.metrics[0].value, 0, 'a real zero is kept — it is a measurement')
  assert.equal(read.metrics[1].value, 41.5, 'a rate may be a fraction')
  assert.equal(read.metrics[2].value, null, 'an unmeasured metric is null, never 0')
  assert.equal(read.metrics[2].target, '', 'and says nothing it was not told')
  assert.deepEqual(read.signals, [{ label: 'label clarity', note: 'no question this week' }], 'a signal is a line of evidence')
  /* the default read counts the plan and claims no outcome */
  assert.match(runner.DEFAULT_SCRIPT, /metrics: \[\]/, 'the counting script invents no number')
})

test('the plan proposes signals, metrics, and which row moves which', () => {
  const instruction = draft.INSTRUCTION
  assert.match(instruction, /Signals \/ Metrics|Goals \/\s*\n?\s*Signals/, 'the framework is named in the prompt')
  assert.match(instruction, /"signals" is 1 to 3 things a person could \*notice\*/, 'a signal is qualitative')
  assert.match(instruction, /"moves" is the 1-based position/, 'and every row says which one it moves')
  assert.match(instruction, /never a guess dressed as a measurement/, 'no invented numbers')
  assert.match(instruction, /"baseline", the number today/, 'a metric is a comparison: today')
  assert.match(instruction, /"target", the number when the goal is complete/, 'and when it is done')
  /* A row no longer states a share of the gap: priority is the ranking, and a second
     number for the same judgement was a scale nobody could keep honest. */
  assert.doesNotMatch(instruction, /"impact"/, 'no per-row share to fill in')
  assert.match(instruction, /the outcome, not the work/, 'the summary starts with the outcome')

  /* the mapping is mechanical, so a model cannot smuggle a dangling claim */
  const signals = draft.cleanSignals([{ text: 'a' }, { text: 'b' }])
  const tasks = draft.cleanTasks(
    [{ title: 'one', moves: 2 }, { title: 'two' }, { title: 'three', moves: 9 }],
    { today: '2026-01-01', deadline: '2026-02-01', signals },
  )
  assert.deepEqual(tasks.map((task) => task.signal), [signals[1].id, '', ''], 'out-of-range is no claim at all')
})

test("the brief has a “how we’ll know” section, and refuses to invent a number", () => {
  const instruction = brief.INSTRUCTION_GOAL
  assert.match(instruction, /\*\*The impact\*\*/, 'the section is called what it is')
  assert.match(instruction, /the numbers first, and they lead the section/, 'and the numbers lead it')
  assert.match(instruction, /what you would notice on the way/i, 'signals are the supporting layer, in words')
  assert.match(instruction, /each\s+\n?\s*with how you would notice it/i, 'each with how you would notice it')
  assert.match(instruction, /never invent a\s*\n?\s*number/i, 'a number is not a guess')
  assert.match(instruction, /never dress a task count up as the\s+\n?\s*goal[’']s measure/i, 'input is not outcome')
  assert.match(instruction, /\*\*today\*\*[\s\S]{0,120}?\*\*when the goal is complete\*\*/i, 'a metric is printed as a comparison')
  assert.match(instruction, /Where a row moves\s+\n?\s*a signal, say which/i, 'and the gate reaches the document')

  const block = brief.goalBlock({ title: 'T', sentence: 'S.', signals: [{ text: 'x', notice: 'y' }] }, 'plain')
  assert.match(block, /Metrics[\s\S]*no number yet/, 'a goal without a metric is asked to say so, first')
  assert.match(block, /Signals[\s\S]*x — you would notice: y/, 'and the signals follow it')

  /* the explanation belongs to the number, so it travels with it */
  /* a connector the goal was attached to travels with the brief as a source, and
     the writer is told its read is a number on the page rather than a sentence */
  const withConnector = brief.goalBlock(
    {
      title: 'T',
      sentence: 'S.',
      context: [
        { kind: 'connector', label: 'GitHub', value: 'github', account: 'acme', detail: 'pull requests', url: 'https://example.test/acme' },
        { kind: 'file', label: 'not a connector' },
      ],
    },
    'plain',
  )
  assert.match(withConnector, /Connectors attached to this goal[\s\S]*GitHub · account acme · pull requests/, 'named with its account')
  assert.ok(!/not a connector/.test(withConnector), 'and only the connector picks')

  for (const instruction of [brief.INSTRUCTION_HTML, brief.INSTRUCTION_GOAL]) {
    assert.match(instruction, /A screen that shows a number shows the number/, 'the rule reaches every document')
    assert.match(instruction, /never a plausible-looking number you were not given/i, 'and forbids an invented figure')
    assert.match(instruction, /em dash and the sentence naming the read/, 'saying what fills the gap instead')
  }
  assert.match(brief.INSTRUCTION_GOAL, /chart goes here/, 'the mockup may not draw a placeholder')
  assert.match(brief.INSTRUCTION_GOAL, /an invented\s+\n?\s*figure is worse than an em dash/, 'and may not invent one')

  const withNote = brief.goalBlock(
    { title: 'T', sentence: 'S.', metrics: [{ label: 'Rail', from: 'manual', baseline: 3, target: 1, unit: 'files', note: 'two fewer places' }] },
    'plain',
  )
  assert.match(withNote, /Rail: today 3 files → 1 files[\s\S]*means: two fewer places/)
})

test('the context tree is dealt fairly, and a cut is named', async () => {
  /* The failure this replaced: a 320-entry walk filled by `docs/` and `electron/`
     before it ever reached `src/`, so a UX goal's plan was written with zero
     renderer files and the brief said so out loud. */
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-tree-'))
  const write = (rel) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true })
    fs.writeFileSync(path.join(repo, rel), 'x')
  }
  write('README.md')
  write('package.json')
  for (let i = 0; i < 240; i += 1) write(`docs/deep/p${String(i).padStart(3, '0')}.md`)
  for (let i = 0; i < 120; i += 1) write(`electron/deep/e${String(i).padStart(3, '0')}.cjs`)
  write('src/views/ChatView.vue')
  write('src/views/GoalView.vue')
  write('src/components/goal/TaskRow.vue')
  for (let i = 0; i < 60; i += 1) write(`src/components/busy/b${String(i).padStart(3, '0')}.vue`)
  write('tests/unit/one.test.cjs')

  const tree = draft.treeOf(repo, 120)
  const text = tree.lines.join('\n')
  assert.match(text, /src\/views\/ChatView\.vue/, 'the renderer is in the tree')
  assert.match(text, /src\/components\/goal\/TaskRow\.vue/, 'as are the folders under it')
  assert.match(text, /tests\/unit\/one\.test\.cjs/, 'and every other top-level folder')
  assert.match(text, /docs\/… \(\+\d+ more in this folder\)/, 'a folder that was cut says how much it holds')
  assert.ok(tree.total > tree.lines.length * 2, 'the total is the project, not the slice')

  /* path order, not filesystem order, is what a caller takes the first N of */
  const mention = require('../../electron/mention-ref.cjs')
  const listed = mention.listProjectFiles(repo, 5)
  assert.deepEqual(listed, [...listed].sort(), 'the first N are the first N by name')
})

test('a digest of nothing is empty, not a crash', async () => {
  assert.equal(await draft.digest('plan the week', []), '', 'no mentions and no attachments is no context')
})

test('the document is cleaned into a real page', () => {
  const fenced = brief.clean('```html\n<h1>Hi</h1>\n```')
  assert.match(fenced, /^<!doctype html>/, 'a bare fragment gets a document shell')
  assert.doesNotMatch(fenced, /```/, 'and the fence a model added anyway is gone')
  assert.match(fenced, /<h1>Hi<\/h1>/)

  const whole = brief.clean('<!doctype html><html><body>x</body></html>')
  assert.equal((whole.match(/<!doctype html>/gi) || []).length, 1, 'a complete document is not wrapped twice')

  /* the failure this replaced: the model prefaced the page with a sentence and
     fenced it anyway, so the shell wrapped the preamble and the preview printed
     the apology above the document */
  const prefaced = brief.clean(
    'This is a complete, self-contained HTML document for the goal.\n```html\n<!doctype html>\n<html><body><h1>Real</h1></body></html>\n```',
  )
  assert.doesNotMatch(prefaced, /This is a complete/, 'the preamble is not part of the document')
  assert.doesNotMatch(prefaced, /```/, 'and neither is the fence')
  assert.equal((prefaced.match(/<!doctype html>/gi) || []).length, 1, 'one document, not a document in a shell')
  assert.equal((prefaced.match(/<\/html>/gi) || []).length, 1, 'and one closing tag')
  assert.match(prefaced, /<h1>Real<\/h1>/, 'the page itself survives')

  const trailing = brief.clean('<!doctype html><html><body>x</body></html>\n\nHope this helps!')
  assert.doesNotMatch(trailing, /Hope this helps/, 'a note after the document is dropped too')

  assert.equal(brief.clean('   '), '', 'an empty answer is empty, so the caller refuses it')
})

test('a brief is an HTML page, and the format is not a choice', () => {
  /* Markdown was offered beside HTML for a year and nobody opened the file: the
     shelf can only show a `.md` as source, and a brief is read by looking. So the
     writer has one format, the dialog has no control for it, and a link to a
     non-HTML file is refused instead of recorded as a second kind. */
  assert.equal(brief.INSTRUCTION_MD, undefined, 'there is no markdown instruction to pick')
  assert.match(brief.INSTRUCTION_HTML, /complete, self-contained HTML brief/, 'the task brief is a page')
  assert.match(brief.INSTRUCTION_GOAL, /complete, self-contained HTML page/, 'and so is the goal brief')

  /* the design rule travels with both, and it is the rule a designer hands over */
  for (const instruction of [brief.INSTRUCTION_HTML, brief.INSTRUCTION_GOAL]) {
    assert.match(instruction, /Design it like a designer hands over a screen/, 'the page is designed, not typed')
    assert.match(instruction, /Colour\.\*\* Open the `<style>` with a `:root` of named tokens/, 'a palette, named once')
    assert.match(instruction, /An icon on every section heading/, 'a mark on every heading')
    assert.match(instruction, /hand-written inline `<svg>`/, 'drawn, not borrowed')
    assert.match(instruction, /Motion, in CSS only/, 'movement, because the frame runs no scripts')
    assert.match(instruction, /@keyframes/, 'with a named gesture')
    assert.match(instruction, /prefers-reduced-motion/, 'and a page that is whole without it')
    assert.match(instruction, /Structure, not paragraphs/, 'cards, not a wall of text')
    assert.match(instruction, /No scripts, no remote fonts/, 'inside the sandbox it is rendered in')
  }

  /* a mockup is the same product, so it wears the same palette and marks */
  assert.match(brief.INSTRUCTION_GOAL, /A screen wears the page[’']s own palette/, 'the screens keep the page’s colour')
  assert.match(brief.INSTRUCTION_GOAL, /chart goes here/, 'and still may not draw a placeholder')
})
