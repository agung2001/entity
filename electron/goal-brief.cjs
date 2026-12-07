/**
 * The two documents a goal writes — one goal brief, one brief per task.
 *
 * A plan says *what*; a brief says *how*. There are two sizes of that, and the
 * difference is which question is being answered:
 *
 * - **The goal brief** (one per goal) is the document you read to understand the
 *   work before starting it: the current state, what changes, the plan in detail,
 *   the decisions only the person can make, and — when the work is visual — the
 *   actual screens. It is the elaboration of step 2, which is why it is written
 *   once for the whole plan instead of once per row.
 * - **A task brief** (one per task, on demand) is the document the person doing
 *   that one task works from: objective, done-when, steps, risks.
 *
 * Neither is a field on the goal and neither is a paragraph in `goals.json`: both
 * are artifacts on the workspace shelf, and the record keeps a reference
 * (`goal.brief = { id, format, at }`, `task.brief = { id, format, at }`). That is
 * why this module returns text and nothing else — the artifact store owns the
 * file, and `rpc.cjs` composes the turn, the save, the share and the link.
 *
 * Both are **grounded**, not guessed: the prompt carries the same bounded context
 * digest the planner read (`goalDraft.digest` — the `@orca:` project's tree and
 * docs, plus the composer's attachments), the goal's own sentence and summary, and
 * every row of the plan. A model writing blind can only restate the task title,
 * which is exactly the "explains what to be audited" failure this replaced.
 *
 * **The format is not a choice: a brief is an HTML page.** Markdown was offered
 * beside it and nobody read the file — a `.md` brief is a document the shelf can
 * only show as source, and most people take a page in at a glance. So the writer
 * produces one format, and the design rule below is part of the contract rather
 * than a preference: colour, icons and CSS-only motion are what make a page
 * readable to someone who reads by looking.
 */
const { runStreaming, trim } = require('./goal-draft.cjs')
const levels = require('./goal-level.cjs')
const priorities = require('./goal-priority.cjs')

const MAX_CHARS = 200_000
/* Three briefs can run at once; each is a full document, so the turn needs more
   room than a plan's 120s before the pool is blamed for a slow model. It was 300s
   and that was the wrong ceiling: with the readability floor, the priority table
   and the context digest in the prompt, two of three briefs hit exactly 300s and
   were killed — a timeout that fires on healthy turns is a bug, not a guard. */
const BRIEF_TIMEOUT_MS = 600_000

const SHARED = [
  'You are writing a working document for a dated goal.',
  'The person reading it does not have the conversation that produced it, so it has',
  'to stand alone: name the goal, say what becomes true, and say how to know it is',
  'done. They will read it once, on a phone, between other things.',
  '',
  levels.FLOOR,
  '- Every section opens with one sentence that answers its own heading. The detail',
  '  comes after that sentence, not instead of it.',
  '- Say a thing once. A page that repeats the plan in four sections is harder to',
  '  read than the plan.',
  '',
  'Rules:',
  '- Do not use tools, run commands, or read files. Everything you need is below;',
  '  answer in one message.',
  '- Be concrete. A heading followed by a rephrasing of the plan is a wasted page.',
  '- The work may be anything: a screen, a document, a spreadsheet, a nutrition',
  '  plan, a portfolio, a launch. Never assume it is code. A “place” is whatever the',
  '  context actually shows — a file, a sheet, a tracker, a mailbox, a routine — and',
  '  a connector’s read is a place too.',
  '- Use only what you were given: the goal, the plan, and the context. Never invent',
  '  a file, an endpoint, a person, a number or a screen you were not shown. If',
  '  something you would need is missing, it is an open question, and you say so.',
  '- The file list is a **sample cut to fit**, not an inventory: a folder that was',
  '  cut ends with “(+N more in this folder)”. So never write “the only file”, never',
  '  count a kind of file, and never treat the list as complete. Two visible',
  '  stylesheets are two stylesheets you can see.',
  '- **A screen that shows a number shows the number.** The goal’s own metrics are',
  '  given to you (today against when the goal is done), and a connector the goal is',
  '  attached to is a data point too: print its figure when the context carries the',
  '  read, and draw the chart that figure implies. Not a panel captioned “chart goes',
  '  here”, and never a plausible-looking number you were not given — where a read',
  '  was not supplied, an em dash and the sentence naming the read that fills it.',
  '- Every step produces something that exists afterwards. "Audit X" is not a step;',
  '  "the six screens that change, with a before/after for each" is.',
]

const PAGE = [
  '- All CSS inline in a `<style>` block. No scripts, no remote fonts, images or',
  '  URLs; the preview is sandboxed and has no network.',
  '- It has to read as a real document, not a wall of text: a header, a short',
  '  summary, then the sections below. Use headings, a real table where the plan is',
  '  a table, and lists where the order matters.',
  '- Readable at 1200 px and at 430 px, in a system font stack. No colour that',
  '  depends on the app theme.',
  '- Print-friendly: the page is also read as a file.',
]

/**
 * The design rule — the difference between a document and a dump.
 *
 * The person this is for reads by looking: a page of grey paragraphs is skimmed
 * for one line and closed. A designer's handover is the model — a palette, a mark
 * on every heading, a page that moves once when it opens — and none of it is
 * decoration: colour groups, an icon finds a section, motion points at the one
 * number that changed. It is CSS only, because the preview runs no scripts, and
 * it is the same rule for both documents and for the screens drawn inside them.
 */
const DESIGN = [
  'Design it like a designer hands over a screen — the page is looked at before it',
  'is read. A wall of grey text has not been designed, it has been typed:',
  '- **Colour.** Open the `<style>` with a `:root` of named tokens — ink, a muted',
  '  grey, a hairline, paper, a tint, one accent and the accent’s quiet pair — and',
  '  take every colour on the page from them. No second palette, no browser',
  '  defaults, no colour that means nothing.',
  '- **An icon on every section heading.** A hand-written inline `<svg>` (16–20 px,',
  '  `stroke="currentColor"`, `stroke-width="1.6"`, `aria-hidden="true"`) beside',
  '  the words. Not emoji, not an icon font, not a remote URL. A fact that repeats',
  '  — the deadline, the metric, the owner — repeats as the same glyph.',
  '- **Motion, in CSS only.** The frame runs no scripts, so movement is',
  '  `@keyframes`: cards rise once on load on a staggered `animation-delay`, a bar',
  '  grows from zero, a line draws itself, the one live number pulses twice. Two or',
  '  three gestures that point at what the section says — never a page where',
  '  everything drifts.',
  '- **Complete by itself under `prefers-reduced-motion: reduce`.** One `@media`',
  '  block switches every animation off; the page is whole and readable with no',
  '  motion at all.',
  '- **Structure, not paragraphs.** Real cards on a real grid, a real table, one',
  '  idea per card, the number large and its label small. A section that is a',
  '  heading plus two paragraphs is the shape to redesign.',
  '- **It still has to read.** 16 px minimum, 1.6 line-height, a measure under 78',
  '  characters, and contrast that survives a phone in daylight. Decoration never',
  '  sits between a sentence and its eye.',
]

const MOCKUP = [
  'The mockup: this work is visual, so the document carries the thing itself, not a',
  'description of it. Draw the screens as HTML and CSS inside the page — real layout,',
  'real labels, real states (empty, loading, and the one that goes wrong). A wireframe',
  'of grey boxes is worth less than a plain page that reads like the product. Label',
  'each screen with what it is and which task it belongs to, and keep every screen in',
  'the page itself — no inner frames, no images.',
  'A screen wears the page’s own palette and its icons, because it is the same',
  'product: the accent means the same thing inside the mockup as outside it, and the',
  'chrome (a top bar, a rail, a row of tabs) is drawn, not described. Motion inside a',
  'screen is the same CSS-only gesture — the new value pulses, the list it replaces',
  'fades out — and it is off under `prefers-reduced-motion`.',
  'Where a screen shows a figure — a metric today against its target, a connector’s',
  'read — draw the number and its chart: a bar pair for a comparison, a line for a',
  'series, a big number with its label where one figure is the point. A grey box',
  'captioned “chart goes here” is the one thing a mockup cannot do, and an invented',
  'figure is worse than an em dash.',
]

const INSTRUCTION_HTML = [
  ...SHARED,
  '',
  'Write ONE complete, self-contained HTML brief — the document the person doing',
  'the task works from. Start with `<!doctype html>`.',
  '',
  ...PAGE,
  '',
  ...DESIGN,
  '',
  '',
  'The sections, in this order:',
  '- a header naming the task and its number, the goal, and the deadline;',
  /* The row's own plan states the same five headings a task brief does, because
     it IS the same document: one is read on the shelf beside the row it belongs
     to, the other inside the row's dialog. A plan that opens with a heading the
     brief never writes would make two vocabularies for one question. */
  '- **What this is** — what doing this row makes true, in 2–4 sentences, for',
  '  someone opening it cold;',
  '- **Done when** — a real checklist;',
  '- **Steps** — an ordered list, each item naming the artefact it produces;',
  '- **Risks and open questions**;',
  '- **Context** — the goal sentence, the date, and where this came from.',
  '',
  'Those five headings are the page\'s structure: use them verbatim, in that order.',
  'A section of your own invention is a heading nobody asked for, and the person',
  'reading the row gets a page they cannot match against every other row\'s.',
  '',
  'Answer with the document only. No markdown fences, no commentary.',
].join('\n')

/**
 * The task's **artifact**: the work itself, not a document about it.
 *
 * A task brief (above) is a working document — objective, done-when, steps — for
 * the person doing the task. The artifact a row's brief produces is a different
 * question: *make the thing*. A brief that says “create a poem about three
 * islands” produces the poem; one that says “design the settings screen” draws the
 * screen. It keeps SHARED and DESIGN — it is still a page a person looks at, with a
 * palette, an icon on every heading and no invented figure — but the five headings
 * are gone, because a frame around the work is not the work.
 */
const INSTRUCTION_DELIVERABLE = [
  ...SHARED,
  '',
  'This page IS the work the brief asks for. Not a plan for it, not a description of',
  'it: the thing itself. If the brief asks for a poem, the page contains the poem,',
  'finished. If it asks for a screen, the page draws the screen. If it asks for a',
  'plan, the page is that plan, complete.',
  '',
  'Write ONE complete, self-contained HTML page. Start with `<!doctype html>`.',
  '',
  ...PAGE,
  '',
  ...DESIGN,
  '',
  '',
  'The page:',
  '- a header naming the task — the one line that says what this is;',
  '- **the work**, first and largest, with nothing between the reader and it;',
  '- after it, only what a person needs to use or judge it: how it was made, what',
  '  it assumes, what is open. Short. A frame that grows longer than the work has',
  '  replaced it.',
  '',
  'Do not write “here is a poem” and then describe one. Do not write a brief for',
  'writing it. Whatever the brief asks for, print that.',
  '',
  'Answer with the document only. No markdown fences, no commentary.',
].join('\n')

const INSTRUCTION_GOAL = [
  ...SHARED,
  '',
  'This is the GOAL brief: the document that turns a plan of rows into work someone',
  'can understand and start. It is read instead of the plan, so it has to carry the',
  'whole thing — the problem, the approach, every task, and what done looks like.',
  '',
  'Write ONE complete, self-contained HTML page. Start with `<!doctype html>`.',
  '',
  ...PAGE,
  '',
  ...DESIGN,
  '',
  '',
  'The sections, in this order:',
  '- a header: the goal, its sentence, the deadline, and the span in words;',
  '- **What this is** — the outcome, in 3–5 sentences, for someone opening this cold;',
  '- **The impact** — the numbers first, and they lead the section, because that is',
  '  what a person takes in at a glance: a table with one row per metric — **today**',
  '  (the number, not a sentence), **when the goal is complete**, **the difference in',
  '  words** (“three places → one: two fewer where the width can drift”), and the',
  '  source. Under the table, one line saying what the change is worth. Only then,',
  '  under a small heading, the signals — what you would notice on the way — each',
  '  with how you would notice it and which rows move it. If there is no number yet,',
  '  “no number yet” is the *headline* of the section, followed by the decision that',
  '  would create one: never invent a number, and never dress a task count up as the',
  '  goal’s measure;',
  '- **Where it starts** — the current state and the problem, in detail. Name the',
  '  real things you were shown (screens, files, documents, numbers) and what is',
  '  wrong or missing about them. This section is the one that makes the document',
  '  worth reading, so it gets the most care: no restating the goal sentence.',
  '- **What changes** — the approach, numbered. Each item says what exists',
  '  afterwards. Keep it to the changes the plan actually makes.',
  '- **The plan** — a table of the tasks as numbered rows (#1, #2 …), with the due',
  '  date, who it is for, and beside each row two short things: what exists when it',
  '  is finished, and what is lost if it is skipped.',
  '  Take the last line from the row’s priority, using the meanings you are given —',
  '  do not invent a consequence and do not re-judge the priority. Where a row moves',
  '  a signal, say which. Use the rows you were given: do not add a row, drop a row,',
  '  renumber one, or invent a date.',
  '- **Start here** — the first three moves, in order, small enough to do today;',
  '- **Open decisions** — what the person has to decide for this to be unblocked,',
  '  each with the real options and your recommendation;',
  '- **Done means** — the checks that make the goal met, not a mood.',
  '',
  'When the plan is visual, add a **mockup** section, after "What changes" and',
  'before "The plan", built to these rules:',
  ...MOCKUP,
  '',
  'Answer with the document only. No markdown fences, no commentary.',
].join('\n')

/**
 * The document, and nothing around it.
 *
 * A model that opens with "This is a complete, self-contained HTML document…"
 * and *then* fences the page is the common case, not the edge case — and the
 * first version only stripped a fence at position 0, so that preamble was kept,
 * the shell was wrapped around it, and the preview printed the model's apology
 * above the document it apologised for. So: cut to the first document tag and to
 * the last closing tag, then strip whatever fence is left.
 */
function clean(text) {
  let body = String(text || '').trim()
  if (!body) return ''
  const start = body.search(/<!doctype\s+html|<html[\s>]/i)
  if (start > 0) body = body.slice(start)
  const close = body.toLowerCase().lastIndexOf('</html>')
  if (close >= 0) body = body.slice(0, close + '</html>'.length)
  body = body.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim()
  if (!body) return ''
  if (!/^<!doctype html/i.test(body) && !/^<html[\s>]/i.test(body)) {
    body = [
      '<!doctype html>',
      '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>Task brief</title></head><body>',
      body,
      '</body></html>',
    ].join('\n')
  }
  return body.slice(0, MAX_CHARS)
}

/** The plan as the document should print it: the numbers, and nothing else. */
function rowsOf(tasks, limit = 40) {
  return (Array.isArray(tasks) ? tasks : [])
    .filter((task) => String(task?.title || '').trim())
    .slice(0, limit)
    .map((task) => {
      const n = Number(task.seq) > 0 ? `#${task.seq}` : '(no number)'
      return [
        `${n} ${trim(task.title, 300)}`,
        `   due: ${trim(task.date, 10) || 'no date'} · for: ${trim(task.entity, 200) || 'unassigned'} · effort: ${trim(task.effort, 20) || 'not set'} · ${task.done ? 'done' : 'open'}`,
      ].join('\n')
    })
    .join('\n')
}

/** The goal block both prompts start from. */
function goalBlock(goal, level) {
  /* the composer's connector picks: a name, an account, and what it answers with.
     A page that describes a table the connector already returns is a page
     pretending to be a mockup, so these travel with the brief. */
  const connectors = (Array.isArray(goal?.context) ? goal.context : [])
    .filter((entry) => entry && String(entry.kind).toLowerCase() === 'connector')
    .map((entry) => {
      const parts = [trim(entry.label, 200) || trim(entry.value, 200)]
      if (trim(entry.account, 120)) parts.push(`account ${trim(entry.account, 120)}`)
      if (trim(entry.detail, 300)) parts.push(trim(entry.detail, 300))
      if (trim(entry.url, 800)) parts.push(trim(entry.url, 800))
      return `- ${parts.join(' · ')}`
    })
  const signals = (Array.isArray(goal?.signals) ? goal.signals : []).map(
    (signal) => `- ${trim(signal.text, 240)}${trim(signal.notice, 300) ? ` — you would notice: ${trim(signal.notice, 300)}` : ''}`,
  )
  const metrics = (Array.isArray(goal?.metrics) ? goal.metrics : []).map((metric) => {
    const unit = trim(metric.unit, 24) ? ` ${trim(metric.unit, 24)}` : ''
    const from = metric.baseline === null || metric.baseline === undefined ? '(not numbered yet)' : `${metric.baseline}${unit}`
    const to = metric.target === null || metric.target === undefined ? '(no target)' : `${metric.target}${unit}`
    const note = trim(metric.note, 240) ? ` · means: ${trim(metric.note, 240)}` : ''
    return `- ${trim(metric.label, 120)}: today ${from} → ${to} by ${trim(goal?.deadline, 10) || 'the deadline'} · from ${trim(metric.from, 300) || '(no source named)'}${note}`
  })
  return [
    `Reading level: ${levels.labelOf(level)} — ${levels.briefLine(level)}`,
    `Today: ${new Date().toISOString().slice(0, 10)}`,
    `Goal deadline: ${trim(goal?.deadline, 10) || '(none)'}`,
    `Goal title: ${trim(goal?.title, 500)}`,
    `Goal sentence: ${trim(goal?.sentence, 4_000)}`,
    ...(trim(goal?.summary, 1_400) ? [`Plan summary the person accepted: ${trim(goal.summary, 1_400)}`] : []),
    `Work goes to: ${trim((goal?.entities || []).join(', '), 400) || 'any entity that fits'}`,
    '',
    'Metrics (the comparison the section leads with — today → when the goal is done):',
    ...(metrics.length ? metrics : ['- (no number yet — that is a decision, not a gap to fill with an invention)']),
    'Signals (what a person would notice on the way):',
    ...(signals.length ? signals : ['- (none named — say so, and say what is missing)']),
    ...(connectors.length
      ? ['', 'Connectors attached to this goal — their reads are data, not description:', ...connectors]
      : []),
  ].join('\n')
}

/**
 * One turn. `goal` and `task` are the stored shapes, so the brief names the same
 * numbers the goal page prints.
 */
async function write({
  workspace,
  harness,
  model,
  goal,
  task,
  note = '',
  mockup = false,
  /* true for a row's artifact: the page is the work itself, not a brief about it */
  deliverable = false,
  context = '',
  level = '',
  emit = () => {},
} = {}) {
  const id = String(harness || '').trim()
  if (!id) throw new Error('That task has no entity harness to write with. Nothing was written.')
  const taskNumber = Number(task?.seq) > 0 ? `#${task.seq}` : 'this task'
  const base = deliverable ? INSTRUCTION_DELIVERABLE : INSTRUCTION_HTML
  const instruction = mockup ? [base, '', ...MOCKUP].join('\n') : base
  const prompt = [
    goalBlock(goal, level),
    '',
    'The task:',
    `Number: ${taskNumber}`,
    `Title: ${trim(task?.title, 500)}`,
    `Priority: ${trim(task?.priority, 20)}`,
    `Entity: ${trim(task?.entity, 200) || '(unassigned)'}`,
    `Effort: ${trim(task?.effort, 20) || '(not set)'}`,
    `Date: ${trim(task?.date, 10) || '(no date)'}`,
    `Source: ${trim(task?.token?.label, 200) || '(none)'}`,
    ...(trim(task?.token?.value, 500) ? [`Source location: ${trim(task.token.value, 500)}`] : []),
    '',
    'The plan it belongs to:',
    rowsOf(goal?.tasks) || '(no rows)',
    '',
    'What the workspace shows:',
    trim(context, 30_000) || '(nothing was read for this goal)',
    ...(trim(note, 2_000) ? ['', 'What the person asked for:', trim(note, 2_000)] : []),
  ].join('\n')

  const answer = await turn({
    harness: id,
    model,
    instruction,
    prompt,
    workspace,
    draftId: `brief-${task?.id || ''}`,
    writing: 'Writing the brief',
    emit,
    nothing: 'Nothing was linked.',
  })

  const text = clean(answer.text)
  return { text, format: 'html', harness: answer.harness, model: answer.model }
}

/**
 * The goal brief: one turn for the whole plan, instead of one per row.
 *
 * It is the document that elaborates step 2 — the problem in detail, the changes,
 * the plan as a table, the decisions, and the mockup when the work is visual. The
 * tasks are handed over *numbered*, because the page numbers them and a document
 * that renumbers its own rows cannot be cross-read with the table beside it.
 */
async function writeGoal({
  workspace,
  harness,
  model,
  goal,
  note = '',
  context = '',
  level = '',
  emit = () => {},
} = {}) {
  const id = String(harness || '').trim()
  if (!id) throw new Error('This goal has no entity harness to write with. Nothing was written.')
  const rows = rowsOf(goal?.tasks)
  if (!rows) throw new Error('This goal has no tasks, so there is no plan to write up. Nothing was written.')
  const prompt = [
    goalBlock(goal, level),
    '',
    'The plan, as stored (write about these rows, in this order):',
    rows,
    '',
    'What a priority means in this plan (use it for “what is lost if skipped”):',
    priorities.promptLine,
    '',
    'What the workspace shows:',
    trim(context, 40_000) || '(nothing was read for this goal)',
    ...(trim(note, 2_000) ? ['', 'What the person asked for:', trim(note, 2_000)] : []),
  ].join('\n')

  const answer = await turn({
    harness: id,
    model,
    instruction: INSTRUCTION_GOAL,
    prompt,
    workspace,
    draftId: 'goal-brief',
    writing: 'Writing the goal brief',
    emit,
    nothing: 'The goal was not linked to anything new.',
  })

  const text = clean(answer.text)
  return { text, format: 'html', harness: answer.harness, model: answer.model }
}

/** One harness turn, and the one shape of failure both documents share. */
async function turn({ harness, model, instruction, prompt, workspace, draftId, writing, emit, nothing }) {
  let answer
  try {
    answer = await runStreaming({
      harness,
      model: String(model || ''),
      instruction,
      prompt,
      workspace,
      draftId,
      emit,
      eventKind: 'goal.brief',
      writing,
      timeoutMs: BRIEF_TIMEOUT_MS,
    })
  } catch (error) {
    throw new Error(`${String(error?.message || error)} ${nothing}`)
  }
  const text = String(answer.text || '').trim()
  if (!text || text.length < 40) {
    throw new Error(`${answer.harness || harness} answered nothing usable. ${nothing}`)
  }
  return { ...answer, text }
}

module.exports = {
  write,
  writeGoal,
  clean,
  rowsOf,
  goalBlock,
  DESIGN,
  INSTRUCTION_HTML,
  INSTRUCTION_DELIVERABLE,
  INSTRUCTION_GOAL,
  MAX_CHARS,
}
