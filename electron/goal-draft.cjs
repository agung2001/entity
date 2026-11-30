/**
 * Drafting a goal's tasks — one harness turn, one JSON list.
 *
 * The sentence is the brief; the context is read, not guessed. An `@orca:<name>`
 * mention is resolved to the project Orca lists, and the model is handed that
 * project's file tree plus its README/package.json/docs, bounded, because a
 * one-shot runs in a scratch directory and cannot open a repository itself. A
 * sentence that names two projects gets both, which is what a gap analysis
 * ("what does One have that Entity does not") needs to be an analysis instead of
 * a line-by-line restatement.
 *
 * Numbers are not this module's business: it returns tasks, never a figure. The
 * answer is cleaned field by field, so a model that sends `"P1"`, a date outside
 * the window, or the same title twice cannot put any of it on the page.
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnTracked, killTree } = require('./child-registry.cjs')
const { createParser } = require('./chat-transcript.cjs')
const goalSources = require('./sentence-sources.cjs')
const harnesses = require('./harness-store.cjs')
const mention = require('./mention-ref.cjs')
const { lastJson } = require('./oneshot.cjs')
const { chatInvocation } = require('./runner-local.cjs')
const levels = require('./goal-level.cjs')
const priorities = require('./goal-priority.cjs')
const workspaces = require('./workspace-store.cjs')

const TIMEOUT_MS = 120_000
const MAX_TASKS = 24
const MAX_TREE = 420
const MAX_DOC = 6_000
const MAX_DOCS = 8
const MAX_DIGEST = 48_000
const PRIORITIES = new Set(['critical', 'major', 'normal', 'minor'])
const EFFORTS = new Set(['small', 'medium', 'large'])

/** A number, or null — "45%", "1,200", and an em dash is not a zero. */
const numOf = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const cleaned = String(value ?? '').replace(/[^\d.-]/g, '')
  if (!cleaned || !/[\d]/.test(cleaned)) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

const trim = (value, limit) => {
  const text = String(value ?? '').trim()
  return text.length <= limit ? text : text.slice(0, limit)
}

const localDay = (at = new Date()) => {
  const pad = (value) => String(value).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

/** A stored day, or '' — the deadline and every proposed date go through here. */
function dayOf(value) {
  const text = String(value ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return ''
  const [year, month, date] = text.split('-').map(Number)
  const at = new Date(year, month - 1, date)
  const same = at.getFullYear() === year && at.getMonth() === month - 1 && at.getDate() === date
  return same ? text : ''
}

/** A file a tree may list: no dot-directories, no vendored trees, no secrets. */
function listable(rel) {
  const segments = String(rel).split('/')
  if (segments.some((part) => /^(\.|node_modules$|dist$|build$|coverage$)/.test(part) && part !== '.github')) return false
  return !/(^|\/)(auth\.json|auth\.key|secrets?|credentials?|\.env[^/]*)$/i.test(rel)
}

/**
 * The tree, dealt fairly across its top-level directories.
 *
 * One deep directory must not eat the whole budget: a repository with 116 docs and
 * 142 main-process files filled a 320-entry list on its own, so `src/` — the
 * renderer a UX goal is about — was never listed, and the model had to say "no
 * renderer files at all". Every top-level directory now gets at least a few lines,
 * and a directory that was cut says so, so nobody quotes a partial list as a total.
 */
/**
 * The tree, dealt fairly across its top-level directories.
 *
 * One deep directory must not eat the whole budget: a repository with 116 docs and
 * 142 main-process files filled a 320-entry list on its own, so `src/` — the
 * renderer a UX goal is about — was never listed at all, and the brief had to say
 * "no renderer files at all". Every top-level directory gets a share, and one that
 * was cut says so, so nobody quotes a partial list as a total.
 *
 * (Matching the goal's own words against paths was tried and removed: the project
 * is called "entity", so "entity" matched every file, and the list opened with
 * `release/*.zip` and logo PNGs. A fair spread is duller and honest.)
 */
function treeOf(root, limit) {
  /* every file the walk is allowed to see — not a slice: a slice in path order is
     exactly the unfair cut this function exists to undo */
  const files = mention.listProjectFiles(root, Number.POSITIVE_INFINITY, limit * 16).filter(listable)
  const byTop = new Map()
  for (const rel of files) {
    const top = rel.includes('/') ? rel.split('/')[0] : '.'
    if (!byTop.has(top)) byTop.set(top, [])
    byTop.get(top).push(rel)
  }
  const dirs = [...byTop.keys()].sort()
  const share = Math.max(6, Math.floor(limit / Math.max(1, dirs.length)))
  const lines = []
  for (const dir of dirs) {
    const list = byTop.get(dir).sort()
    const kept = spread(list, share)
    lines.push(...kept)
    if (list.length > kept.length) lines.push(`${dir}/… (+${list.length - kept.length} more in this folder)`)
  }
  return { lines, total: files.length }
}

/**
 * One directory's share, taken across its sub-folders in turn.
 *
 * Alphabetical order is the wrong cut inside a folder: `src/` sorted and sliced
 * gives `App.vue` plus the first twenty components, and `src/views/` — where the
 * screens a UX goal is about actually live — falls off the end. Round-robin means
 * every sub-folder is represented before any of them gets a second line.
 */
function spread(list, share) {
  if (list.length <= share) return list
  const buckets = new Map()
  for (const rel of list) {
    /* by the file's own directory, not its top two segments: `src/components/goal/`
       is a different place from `src/components/`, and a two-segment key merged
       them so `AppRail.vue` stood in for the whole goal surface */
    const key = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '.'
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(rel)
  }
  const queues = [...buckets.keys()].sort().map((key) => buckets.get(key))
  const out = []
  for (let round = 0; out.length < share; round += 1) {
    let added = 0
    for (const queue of queues) {
      if (!queue[round]) continue
      out.push(queue[round])
      added += 1
      if (out.length >= share) break
    }
    if (!added) break
  }
  return out.sort()
}

/**
 * The bounded, machine-readable half of "the context this sentence names": the
 * mentioned Orca projects as a tree and their own docs, plus the composer's
 * attachments as labels. Nothing is fetched over the network here.
 *
 * Every named project gets a fair share of the budget, so naming two does not
 * push the second one out of the brief — which is exactly the sentence that asks
 * for a gap between two projects.
 */
async function digest(sentence, context) {
  const blocks = []
  const named = [
    ...new Set([...String(sentence || '').matchAll(/@orca:([A-Za-z0-9._-]+)/g)].map((hit) => hit[1].toLowerCase())),
  ]
  if (named.length) {
    let repos = []
    try {
      repos = await mention.orcaRepos()
    } catch (error) {
      blocks.push(`Orca could not be read: ${String(error?.message || error)}`)
    }
    const budget = Math.max(8_000, Math.floor(MAX_DIGEST / named.length))
    for (const name of named) {
      const repo = repos.find((entry) => {
        const label = String(entry.displayName || path.basename(String(entry.path || ''))).toLowerCase()
        return label === name || path.basename(String(entry.path || '')).toLowerCase() === name
      })
      if (!repo) {
        blocks.push(`@orca:${name} is not a project Orca knows.`)
        continue
      }
      const root = path.resolve(String(repo.path))
      const tree = treeOf(root, MAX_TREE)
      const files = tree.lines.filter((rel) => !rel.startsWith(`${rel.split('/')[0]}/…`))
      const head = [
        `## @orca:${repo.displayName || path.basename(root)} — ${root}`,
        `Files (${tree.total} in this project; listed by folder, cut to fit):`,
        ...tree.lines,
      ]
      const docs = files
        .filter((rel) => /^(README[^/]*|package\.json|pyproject\.toml|Cargo\.toml|docs\/[^/]+\.md)$/i.test(rel))
        .slice(0, MAX_DOCS)
      for (const rel of docs) {
        if (head.join('\n').length > budget - MAX_DOC) break
        try {
          head.push(`\n### ${rel}\n${fs.readFileSync(path.join(root, rel), 'utf8').slice(0, MAX_DOC)}`)
        } catch {
          /* an unreadable doc is not a reason to lose the tree */
        }
      }
      blocks.push(head.join('\n').slice(0, budget))
    }
  }
  if (Array.isArray(context) && context.length) {
    blocks.push(
      [
        '## Attached context',
        ...context
          .slice(0, 20)
          .map((entry) => `- ${entry.kind}: ${entry.label || entry.value}${entry.url ? ` (${entry.url})` : ''}`),
      ].join('\n'),
    )
  }
  return blocks.join('\n\n').slice(0, MAX_DIGEST)
}

/**
 * What the streaming row says about one parser step: the tool and the one thing
 * it is pointed at. Never a file's contents — the card is a progress line, not a
 * transcript.
 */
function stepLabel(event) {
  const step = event?.step || {}
  const input = step.input && typeof step.input === 'object' ? step.input : {}
  const detail = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 140)
  if (step.type === 'tool_use') {
    return {
      type: 'tool',
      tool: detail(step.tool || step.name || 'Tool'),
      detail: detail(
        input.file_path ||
          input.path ||
          input.pattern ||
          input.query ||
          input.command ||
          input.url ||
          input.description ||
          '',
      ),
    }
  }
  if (step.type === 'thinking') return { type: 'thinking', tool: 'Thinking', detail: detail(step.content) }
  if (step.type === 'text') return { type: 'text', tool: 'Writing the plan', detail: detail(step.content) }
  if (step.type === 'error') return { type: 'error', tool: 'Error', detail: detail(step.content) }
  return null
}

/**
 * One harness turn, streamed: the parent gets `goal.draft` phases over `emit`
 * (`start` / `step` / `end`), so the create page can show what is happening and
 * how long it has been happening instead of a bare spinner. The final answer is
 * the parser's own trailing text — the same reader the chat uses per harness.
 */
function runStreaming({
  harness,
  model,
  instruction,
  prompt,
  workspace,
  draftId,
  emit,
  eventKind = 'goal.draft',
  writing = 'Writing the plan',
  /* A brief is a longer document than a plan and can queue behind other turns
     in the same pool, so it gets its own ceiling instead of the plan's. */
  timeoutMs = TIMEOUT_MS,
  /* These one-shots answer in one message. A harness with tools on will read
     the repository instead of writing the document, and the turn never lands. */
  noTools = true,
}) {
  const id = String(harness || '')
  const meta = harnesses.META.find((item) => item.id === id)
  if (!meta) throw new Error('Choose a local harness first.')
  const spec = chatInvocation(id, instruction, prompt, model, null, { noTools })
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-goaldraft-'))
  const started = Date.now()
  const send = (phase, data) => {
    try {
      emit({ kind: eventKind, workspace, draftId, phase, at: new Date().toISOString(), data })
    } catch {
      /* a window that closed mid-plan must not break the plan */
    }
  }
  const late = new Map()
  const parser = createParser(id, {
    onStep: (event) => {
      if (event?.action === 'add') {
        const label = stepLabel(event)
        /* a brief's step says "brief", a plan's says "plan": the same reader
           serves both turns */
        if (label) send('step', label.type === 'text' ? { ...label, tool: writing } : label)
        return
      }
      /* text arrives block by block; keep one "Writing" row and refresh it,
         at most a few times a second */
      if (event?.action === 'update' && event.step?.type === 'text') {
        const now = Date.now()
        if (now - (late.get('text') || 0) < 350) return
        late.set('text', now)
        send('step', { type: 'text', tool: writing, detail: String(event.step.content || '').replace(/\s+/g, ' ').slice(-140) })
      }
    },
  })

  return new Promise((resolve, reject) => {
    let child = null
    let timedOut = false
    let timer = null
    let stderr = ''
    const settle = (fn) => {
      if (timer) clearTimeout(timer)
      fs.rmSync(cwd, { recursive: true, force: true })
      fn()
    }
    try {
      child = spawnTracked(spec.cmd, spec.argv, {
        cwd,
        env: process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        kind: 'oneshot',
        label: `goal draft (${id})`,
      })
    } catch (error) {
      settle(() => {
        send('end', { ok: false, ms: Date.now() - started })
        reject(new Error(`The ${meta.label} CLI could not start: ${error?.message || error}`))
      })
      return
    }
    timer = setTimeout(() => {
      timedOut = true
      try {
        killTree(child, 'SIGKILL')
      } catch {
        /* the close handler reports the failure */
      }
    }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()

    let firstChunk = true
    child.stdout?.on('data', (chunk) => {
      if (firstChunk) {
        firstChunk = false
        send('step', { type: 'status', tool: 'Writing the plan', detail: '' })
      }
      parser.push(String(chunk))
    })
    child.stderr?.on('data', (chunk) => {
      stderr = `${stderr}${String(chunk)}`.slice(-4_000)
    })
    child.on('error', (error) => {
      settle(() => {
        send('end', { ok: false, ms: Date.now() - started })
        reject(
          new Error(
            error?.code === 'ENOENT'
              ? `${meta.label} is not installed on this machine, or not on PATH.`
              : String(error?.message || error),
          ),
        )
      })
    })
    child.on('close', (code) => {
      const result = parser.finish()
      const ms = Date.now() - started
      if (timedOut) {
        settle(() => {
          send('end', { ok: false, ms })
          reject(new Error(`The ${meta.label} CLI did not answer within ${Math.round(timeoutMs / 1000)}s.`))
        })
        return
      }
      if (code !== 0) {
        const detail = stderr.trim().split('\n').slice(-3).join(' ').slice(0, 400)
        settle(() => {
          send('end', { ok: false, ms })
          reject(
            new Error(
              `The ${meta.label} CLI exited with code ${code}${detail ? `: ${detail}` : '.'}`,
            ),
          )
        })
        return
      }
      settle(() => {
        send('end', { ok: true, ms })
        resolve({ text: result.answer || '', harness: id, model: String(model || ''), steps: result.steps })
      })
    })
    try {
      if (spec.stdin) child.stdin.write(spec.stdin)
      child.stdin.end()
    } catch {
      /* close/error reports a dead child */
    }
  })
}

const INSTRUCTION = [
  'You plan a dated goal. Turn the person’s sentence into the shortest list of',
  'tasks that would make it true by its deadline.',
  '',
  'Who reads the plan: the person who will do the work, in a hurry. Nothing here is',
  'allowed to need a second read.',
  levels.FLOOR,
  '',
  'A row is a change, not an activity:',
  '- It names what is true when the row is done, and the place it applies to. The',
  '  place can be a screen, a document, a sheet, a tracker, a mailbox, a routine, a',
  '  conversation — whatever the context actually shows. Never assume the work is',
  '  code.',
  '- Everyday words, and short: the title is the change in about a dozen words. “Send',
  '  button under the message box, not above it” is a row. “Audit the composer',
  '  affordances” is not. What is wrong today, and why, belongs in the brief — put a',
  '  number or a rule in the title only when that number is the point (“the rail is',
  '  240px on one screen and 236px on the next”).',
  '- If the work is to find something out first, the row still names what exists',
  '  afterwards — the list, the ruling, the decision — and by when. A task whose',
  '  only verb is audit, review, explore, define, investigate or look into is not a',
  '  task: say what it produces (“the six screens that change, with before and',
  '  after”), not what it inspects.',
  '- One row is one job a person can finish and tick. Never a heading, a restatement',
  '  of the sentence, or a section of a plan.',
  '',
  'Priority is consequence, not size. Answer “what happens if this row is never',
  'done?” — the same answer for a screen, a budget, a launch or a meal plan:',
  priorities.promptLine,
  '',
  'Before the rows, name what would tell us the goal is moving. This is Goals /',
  'Signals / Metrics, and the goal itself is already the Goals half:',
  '- "signals" is 1 to 3 things a person could *notice* changing, in words, before',
  '  any number moves — “people stop asking which of the two buttons asks again”.',
  '  A signal is not a task and not a number. Each one carries "notice": how you',
  '  would observe it, in one line.',
  '- "metrics" is 0 to 2 **comparisons**, each with: "label"; "from" (where the',
  '  number comes from — a file, a report, a connector, or “manual, weekly”);',
  '  "baseline", the number today; "target", the number when the goal is complete;',
  '  "unit"; and "note", one plain sentence saying what that change means (“two',
  '  fewer places where the width can drift without the others noticing”). The pair',
  '  is the point: “4 width values → 1” says what finishing this goal is worth,',
  '  “better spacing” does not, and the note is the sentence a person repeats. Use',
  '  null when a number is not known yet — never a guess dressed as a measurement —',
  '  and return an empty list when the context holds no number worth watching.',
  '- Every row says which signal it moves: "moves" is the 1-based position in',
  '  "signals", or null. A row that moves no signal is allowed; if most of them are',
  '  null, the plan is not about the goal, and "summary" has to say so.',
  '- Every row also states "impact": the share of the gap to the metric it closes,',
  '  as a number 0–100. Be honest and be steep: about four rows in five are the',
  '  vital few that carry roughly 80% of the total impact, and at most one in five',
  '  is consistency or polish. A plan that spreads impact evenly has no vital few,',
  '  and that is a worse plan than a short one.',
  '- The priority column has to show the same shape: most rows are Critical or',
  '  Major — the outcome does not happen without them — and at most one in five is',
  '  Normal or Minor. "Critical" is not only a defect: an ambitious change that',
  '  closes most of the gap belongs there too. Everything Critical is no ranking',
  '  and everything Normal is no 20%; name the two rows that matter most in',
  '  "summary" either way.',
  '',
  'Aim at the vital few, not a flat list. The work that changes the outcome is a',
  'small share of the work; the rest is upkeep. A row earns its place by closing',
  'part of the gap to the number, or by fixing something broken — an idea that is',
  'ambitious and not yet built belongs here exactly as much as a defect does. Do not',
  'pad the plan with polish to look thorough.',
  '',
  'Rules:',
  '- Do not use tools, run commands, or read files. Everything you need is below;',
  '  answer in one message.',
  '- Read the context. If the sentence asks to compare or migrate between two',
  '  things, name the actual parts that have to move, taken from the context. Do',
  '  not invent what you cannot see; leave it out instead — and never state a count,',
  '  a price or a date that is not in the context.',
  '- The file list in the context is a **sample cut to fit**: a folder that was cut',
  '  ends with “(+N more in this folder)”. Name a file you can see; never write “the',
  '  only…”, and never count a kind of file from it.',
  '- Order the rows in the order the work has to happen. A row that needs another',
  '  row’s result comes after it, and the last row still lands on or before the',
  '  deadline.',
  '- "priority" is exactly one of: Critical, Major, Normal, Minor. If nothing you',
  '  can see is broken today, leave Critical empty rather than promoting a row to',
  '  look thorough.',
  '- "date" is YYYY-MM-DD, between today and the deadline, in that order.',
  '- "entity" is exactly one of the entity names provided, the one best suited to',
  '  the job. Do not invent an entity. Omit it only when no entity fits.',
  '- "effort" is Small, Medium or Large — the size of the job, not its priority.',
  '- "token" is where the row came from, short: a file, a doc, a sheet, or the name',
  '  of a connector’s read.',
  '- 3 to 20 rows. If the sentence only supports one job, return one.',
  '- "summary" is 2–4 plain sentences for the person deciding whether to pursue the',
  '  goal: the first says what this goal actually is — the outcome, not the work —',
  '  in words a stranger would understand; then the signal that would move; then the',
  '  number that proves it, or “no number yet”; then the one thing most likely to',
  '  make it miss. No marketing, no restating the rows one by one.',
  '',
  'Answer with JSON only, no prose and no code fences:',
  '{"summary":"…","signals":[{"text":"…","notice":"…"}],"metrics":[{"label":"…","from":"…","baseline":4,"target":1,"unit":"…","note":"…"}],"tasks":[{"title":"…","priority":"Critical","date":"YYYY-MM-DD","entity":"…","effort":"Medium","token":"…","moves":1,"impact":45}]}',
].join('\n')

const REVISE_INSTRUCTION = [
  'You are revising an existing dated goal plan. The person changed something: a',
  'task to add, a task that was removed, or an adjustment to the plan.',
  '',
  'Rules:',
  '- Return the WHOLE plan after the change, not a diff and not a commentary.',
  '- Keep every task that still fits, with its own wording of its title. Do not',
  '  rewrite titles or re-prioritise rows the change does not touch.',
  '- A removed task must not come back under another name.',
  '- Re-date only the tasks whose date no longer holds, so the work still finishes by',
  '  the deadline. A new task gets a real date inside the window.',
  '- Keep the same shape as the plan you are given, and the same field rules:',
  '  "priority" Critical|Major|Normal|Minor by consequence (broken today / biggest',
  '  difference / consistency / optional), "date" YYYY-MM-DD inside the window,',
  '  "entity" exactly one of the provided names, "effort" Small|Medium|Large.',
  '- Keep every row readable on the first read: a change and its place, in everyday',
  '  words, about 20 words. A row you are asked to change is rewritten in that shape.',
  '- Keep "signals" and "metrics" unless the change makes one untrue; return them',
  '  whole, in the same shape. A row you add states "moves" — the 1-based position',
  '  of the signal it moves, or null.',
  '- "summary" is 2–4 sentences about the plan as it now stands: the outcome first,',
  '  then the signal, then the number or “no number yet”.',
  '',
  'Answer with JSON only, no prose and no code fences:',
  '{"summary":"…","tasks":[{"title":"…","priority":"Major","date":"YYYY-MM-DD","entity":"…","effort":"Medium","token":"…"}]}',
].join('\n')

/**
 * Who may be given a task, as one line in the brief. A scope of one is also a
 * fallback: the model omitting the entity still lands on the only allowed one.
 */
function scopeLine(entities, scope) {
  if (!entities.length) return 'Work goes to: (any entity)'
  if (scope === 'only') return `Work goes to: only ${entities.join(', ')}`
  return `Work goes to: any entity that fits — ${entities.join(', ')}`
}

/** The signals a plan proposes: words you would notice, and how you would. */
function cleanSignals(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const item of list.slice(0, 20)) {
    const body = trim(typeof item === 'string' ? item : item?.text, 240)
    if (!body || seen.has(body.toLowerCase())) continue
    seen.add(body.toLowerCase())
    out.push({ id: crypto.randomUUID(), text: body, notice: trim(item?.notice, 300) })
    if (out.length >= 3) break
  }
  return out
}

/** The numbers a plan proposes, and where each one comes from. */
function cleanMetrics(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const item of list.slice(0, 20)) {
    const label = trim(item?.label, 120)
    if (!label || seen.has(label.toLowerCase())) continue
    seen.add(label.toLowerCase())
    out.push({
      id: crypto.randomUUID(),
      label,
      from: trim(item?.from, 300),
      baseline: numOf(item?.baseline),
      target: numOf(item?.target),
      unit: trim(item?.unit, 24),
      note: trim(item?.note, 240),
    })
    if (out.length >= 3) break
  }
  return out
}

/** The answer, field by field. Anything outside the window is dropped, not clamped. */
function cleanTasks(list, { today, deadline, entities = [], scope = 'auto', signals = [] }) {
  if (!Array.isArray(list)) return []
  const allowed = entities.filter(Boolean)
  /* one allowed entity is a closed set, not a suggestion */
  const fallback = scope === 'only' && allowed.length === 1 ? allowed[0] : ''
  const seen = new Set()
  const tasks = []
  for (const item of list) {
    const title = trim(typeof item === 'string' ? item : item?.title, 200)
    if (!title) continue
    const key = title.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const priority = String(item?.priority || '').toLowerCase()
    let date = dayOf(item?.date)
    if (date && ((today && date < today) || (deadline && date > deadline))) date = ''
    /* the model may answer with a name this workspace does not have; only one
       the caller listed is stored, so a row can never point at nobody */
    const wanted = String(item?.entity || '').trim().toLowerCase()
    const entity = allowed.find((entry) => String(entry).toLowerCase() === wanted) || fallback
    const effort = String(item?.effort || '').toLowerCase()
    /* the gate: "moves" is a position in the plan's own signals */
    const movesAt = Number(item?.moves)
    const signal = Number.isInteger(movesAt) && movesAt >= 1 ? signals[movesAt - 1]?.id || '' : ''
    /* Pareto, by the row's own claim: a share of the gap, clamped to 0–100 */
    const impactAt = numOf(item?.impact)
    const impact = impactAt === null ? null : Math.max(0, Math.min(100, Math.round(impactAt)))
    tasks.push({
      id: crypto.randomUUID(),
      priority: PRIORITIES.has(priority) ? priority : 'normal',
      title,
      token: { kind: 'draft', label: trim(item?.token, 120) || 'from the plan', value: '' },
      date,
      done: false,
      entity,
      effort: EFFORTS.has(effort) ? effort : '',
      signal,
      impact,
    })
    if (tasks.length >= MAX_TASKS) break
  }
  return tasks
}

async function draft({
  workspace,
  /* `entity` is the old name for the planner; `plannedBy` says what it is */
  plannedBy,
  entity,
  harness,
  model,
  sentence,
  deadline,
  context,
  entities = [],
  scope = 'auto',
  locked = [],
  /* how the plan should read — the goal's own field, so the rows and the briefs
     that come later speak in one voice */
  level = '',
  draftId = '',
  emit = () => {},
} = {}) {
  workspaces.open(workspace)
  const planner = trim(plannedBy || entity, 200)
  const text = trim(sentence, 8_000)
  if (!text) throw new Error('Write the sentence first. Nothing was planned.')
  const id = String(harness || '').trim()
  if (!id) throw new Error('Choose an entity or a harness to plan with. Nothing was planned.')
  const due = dayOf(deadline)
  const today = localDay()

  const send = (phase, data) => {
    try {
      emit({ kind: 'goal.draft', workspace, draftId, phase, at: new Date().toISOString(), data })
    } catch {
      /* a window that closed mid-plan must not break the plan */
    }
  }
  const named = [
    ...new Set([...text.matchAll(/@orca:([A-Za-z0-9._-]+)/g)].map((hit) => hit[1])),
  ]
  send('start', { harness: id })
  send('step', {
    type: 'status',
    tool: named.length ? 'Reading the context' : 'Reading the goal',
    detail: named.map((name) => `@orca:${name}`).join(', '),
  })
  const contextBlock = await digest(text, context)
  if (named.length) {
    send('step', {
      type: 'status',
      tool: 'Context read',
      detail: `${named.length} ${named.length === 1 ? 'project' : 'projects'} · ${Math.round(contextBlock.length / 1024)} kB`,
    })
  }
  /* The words decide the sources: "check the trend" is a read this app already
     knows how to make, so the planner is handed its rows instead of being asked
     to guess a figure it never saw. */
  const asked = goalSources.intents(text)
  if (asked.length) {
    send('step', { type: 'status', tool: 'Reading the sources', detail: asked.map((one) => one.label).join(', ') })
  }
  const reads = await goalSources.read({ workspace, sentence: text })
  if (reads.sources.length) {
    const got = reads.sources.filter((one) => one.rows)
    send('step', {
      type: 'status',
      tool: 'Sources read',
      detail: `${got.length}/${reads.sources.length} · ${got.reduce((total, one) => total + one.rows, 0)} rows`,
    })
  }
  const available = (Array.isArray(entities) ? entities : [])
    .map((entry) => trim(entry, 200))
    .filter(Boolean)
    .slice(0, 40)
  const pins = planOf(locked)
  const prompt = [
    `Entity planning this goal: ${planner || '(none)'}`,
    scopeLine(available, scope),
    `How the plan should read: ${levels.planLine(level)}`,
    `Today: ${today}`,
    `Deadline: ${due || '(none)'}`,
    '',
    'The goal:',
    '"""',
    text,
    '"""',
    '',
    'The context the goal names:',
    contextBlock || '(none provided)',
    ...(reads.text ? ['', 'The reads the goal asks for:', reads.text] : []),
    ...(pins.length
      ? [
          '',
          'These tasks are locked. Do not rewrite, duplicate, drop or re-date them;',
          'plan the rest around them:',
          '```json',
          JSON.stringify({ tasks: pins }, null, 1),
          '```',
        ]
      : []),
  ].join('\n')

  let answer
  try {
    answer = await runStreaming({
      harness: id,
      model: String(model || ''),
      instruction: INSTRUCTION,
      prompt,
      workspace,
      draftId,
      emit,
    })
  } catch (error) {
    throw new Error(`${String(error?.message || error)} Nothing was created.`)
  }

  const parsed = lastJson(answer.text)
  const summary = trim(parsed?.summary, 1_400)
  const signals = cleanSignals(parsed?.signals)
  const metrics = cleanMetrics(parsed?.metrics)
  const tasks = cleanTasks(parsed?.tasks, { today, deadline: due, entities: available, scope, signals })
  if (!tasks.length) {
    throw new Error(
      `${answer.harness || id} answered with no task list. Nothing was created — retry, or write the tasks yourself.`,
    )
  }
  return {
    summary,
    signals,
    metrics,
    tasks,
    harness: answer.harness,
    model: answer.model,
    /* What the plan was written against, without the rows themselves: the page
       says which sources answered, and a plan that read nothing says that too. */
    sources: reads.sources.map(({ data, ...rest }) => rest),
  }
}


/** The plan as the model should see it: the fields that decide the shape, and
    nothing of the record's bookkeeping. */
function planOf(tasks, limit = MAX_TASKS) {
  return (Array.isArray(tasks) ? tasks : [])
    .filter((task) => String(task?.title || '').trim())
    .slice(0, limit)
    .map((task) => ({
      title: trim(task.title, 200),
      priority: PRIORITIES.has(String(task.priority)) ? String(task.priority) : 'normal',
      date: dayOf(task.date),
      entity: trim(task.entity, 200),
      effort: EFFORTS.has(String(task.effort)) ? String(task.effort) : '',
      token: trim(task.token?.label, 120),
    }))
}

async function revise({
  workspace,
  plannedBy,
  entity,
  harness,
  model,
  sentence,
  deadline,
  context,
  entities = [],
  tasks = [],
  scope = 'auto',
  level = '',
  instruction,
  draftId = '',
  emit = () => {},
} = {}) {
  workspaces.open(workspace)
  const planner = trim(plannedBy || entity, 200)
  const text = trim(sentence, 8_000)
  if (!text) throw new Error('The goal has no sentence. Nothing was planned.')
  const change = trim(instruction, 2_000)
  if (!change) throw new Error('Say what should change. Nothing was planned.')
  const id = String(harness || '').trim()
  if (!id) throw new Error('Choose an entity or a harness to plan with. Nothing was planned.')
  const due = dayOf(deadline)
  const today = localDay()

  const send = (phase, data) => {
    try {
      emit({ kind: 'goal.draft', workspace, draftId, phase, at: new Date().toISOString(), data })
    } catch {
      /* a window that closed mid-plan must not break the plan */
    }
  }
  send('start', { harness: id })
  send('step', { type: 'status', tool: 'Reading the plan', detail: `${planOf(tasks).length} tasks on it` })
  const contextBlock = await digest(text, context)
  /* A revision keeps the reads the plan was written against: "make it two pieces
     about decay" is a question about the same channel, and re-asking the model to
     recall those rows is how a revision drops a source. */
  const reads = await goalSources.read({ workspace, sentence: text })
  const available = (Array.isArray(entities) ? entities : [])
    .map((entry) => trim(entry, 200))
    .filter(Boolean)
    .slice(0, 40)
  const prompt = [
    `Entity planning this goal: ${planner || '(none)'}`,
    scopeLine(available, scope),
    `How the plan should read: ${levels.planLine(level)}`,
    `Today: ${today}`,
    `Deadline: ${due || '(none)'}`,
    '',
    'The goal:',
    '"""',
    text,
    '"""',
    '',
    'The context the goal names:',
    contextBlock || '(none provided)',
    ...(reads.text ? ['', 'The reads the goal asks for:', reads.text] : []),
    '',
    'The plan as it stands:',,
    '```json',
    JSON.stringify({ tasks: planOf(tasks) }, null, 1),
    '```',
    '',
    'The change to make:',
    change,
  ].join('\n')

  send('step', { type: 'status', tool: 'Re-planning', detail: 'keeps what still holds' })
  let answer
  try {
    answer = await runStreaming({
      harness: id,
      model: String(model || ''),
      instruction: REVISE_INSTRUCTION,
      prompt,
      workspace,
      draftId,
      emit,
    })
  } catch (error) {
    throw new Error(`${String(error?.message || error)} The plan was not changed.`)
  }

  const parsed = lastJson(answer.text)
  const summary = trim(parsed?.summary, 1_400)
  /* a plan edit is about rows: keep the signals and metrics the plan already has
     unless the answer restates them */
  const signals = Array.isArray(parsed?.signals) ? cleanSignals(parsed.signals) : []
  const metrics = Array.isArray(parsed?.metrics) ? cleanMetrics(parsed.metrics) : []
  const next = cleanTasks(parsed?.tasks, { today, deadline: due, entities: available, scope, signals })
  if (!next.length) {
    throw new Error(
      `${answer.harness || id} answered with no task list. The plan was not changed — retry, or add the task yourself.`,
    )
  }
  return {
    summary,
    signals,
    metrics,
    tasks: next,
    harness: answer.harness,
    model: answer.model,
    sources: reads.sources.map(({ data, ...rest }) => rest),
  }
}

module.exports = {
  draft,
  revise,
  planOf,
  cleanSignals,
  cleanMetrics,
  runStreaming,
  cleanTasks,
  digest,
  stepLabel,
  dayOf,
  localDay,
  trim,
  /* the tree's fairness, exported so a test can build a lopsided repository and
     assert that the renderer is not the folder that falls off the end */
  treeOf,
  /* the two prompts, exported so a test can assert the rules without a turn */
  INSTRUCTION,
  REVISE_INSTRUCTION,
}
