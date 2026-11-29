/**
 * Talking about a plan — one harness turn, a reply plus a proposal.
 *
 * This is not the chat: a goal conversation belongs to the plan it is about, not
 * to the rail, and its answer has to be more than prose. The person asks
 * "make the review somebody else's job"; the answer says why, and the plan only
 * moves when the card is applied. So one turn returns both halves, in the same
 * JSON shape `draft` uses — the reply, and the operations the card offers.
 *
 * Operations name rows by their number (`#3`), not by an opaque id: the number is
 * what the person types and what the plan prints, so the model and the person
 * point at the same row. A number that is not on the plan is dropped, and a
 * locked row is never edited or removed, whatever the model says.
 */
const { cleanTasks, runStreaming, dayOf, localDay, trim } = require('./goal-draft.cjs')
const workspaces = require('./workspace-store.cjs')

const INSTRUCTION = [
  'You are an entity helping a person shape a dated goal, before it is created.',
  'You are talking about the plan on screen. Be a colleague: think with them,',
  'name the trade-off, and say when you would do it differently.',
  '',
  'Rules:',
  '- Reply in 1–4 sentences of plain prose. No headings, no bullet lists, no JSON',
  '  inside the reply.',
  '- Propose plan changes only when the person asks for a change, or when a change',
  '  is the obvious next step of what they just said. Do not propose anything when',
  '  they are only thinking out loud.',
  '- A proposal is operations, never a rewritten plan: "add", "edit" one row, or',
  '  "remove" one row. Refer to a row by its number `n` from the plan.',
  '- Never touch a row marked "locked": the person pinned it. It is not yours to',
  '  edit, remove or duplicate. If it is in the way, say so in the reply instead.',
  '- An added or edited task obeys the same field rules as the plan: priority',
  '  Critical|Major|Normal|Minor, date YYYY-MM-DD inside the window, entity exactly',
  '  one of the provided names, effort Small|Medium|Large.',
  '- If the person asks to change the goal itself ("make it shorter", "it is not',
  '  about X"), return a replacement "sentence" instead of touching tasks.',
  '- "summary" is one line for the card: what applying this does to the plan.',
  '',
  'Answer with JSON only, no prose and no code fences:',
  '{"reply":"…","sentence":"","ops":[{"op":"add","task":{"title":"…","priority":"Major","date":"YYYY-MM-DD","entity":"…","effort":"Medium"}},{"op":"edit","n":3,"task":{"entity":"…"}},{"op":"remove","n":5}],"summary":"…"}',
].join('\n')

/** The plan as the conversation sees it: numbers, and which rows are pinned. */
function planForChat(tasks) {
  return (Array.isArray(tasks) ? tasks : [])
    .filter((task) => String(task?.title || '').trim())
    .slice(0, 60)
    .map((task) => ({
      n: Number(task.seq) > 0 ? Number(task.seq) : 0,
      title: trim(task.title, 200),
      priority: trim(task.priority, 20),
      date: dayOf(task.date),
      entity: trim(task.entity, 200),
      effort: trim(task.effort, 20),
      locked: task.locked === true,
    }))
}

/** Entity names, as a set: the model may only pick one it was given. */
function cleanedEntity(value, entities, scope) {
  const wanted = String(value || '').trim().toLowerCase()
  const allowed = (Array.isArray(entities) ? entities : []).map((entry) => trim(entry, 200)).filter(Boolean)
  const hit = allowed.find((entry) => entry.toLowerCase() === wanted)
  if (hit) return hit
  /* a scope of one is a closed set, exactly as it is in the planner */
  return scope === 'only' && allowed.length === 1 ? allowed[0] : ''
}

/**
 * The answer, field by field. An operation that names a row which is not on the
 * plan, or one that is locked, is dropped rather than guessed at — the reply can
 * still say what it wanted to do.
 */
function cleanOps(list, { today, deadline, entities = [], scope = 'auto', plan = [] }) {
  if (!Array.isArray(list)) return []
  const byNumber = new Map(plan.map((task) => [task.n, task]))
  const out = []
  for (const raw of list.slice(0, 20)) {
    const op = String(raw?.op || '').toLowerCase()
    if (op === 'add') {
      const task = cleanTasks([raw?.task], { today, deadline, entities, scope })[0]
      if (task) out.push({ op: 'add', task })
      continue
    }
    const n = Number(raw?.n)
    const row = byNumber.get(n)
    if (!row || row.locked) continue
    if (op === 'remove') {
      out.push({ op: 'remove', n })
      continue
    }
    if (op === 'edit') {
      const patch = {}
      const wants = raw?.task && typeof raw.task === 'object' ? raw.task : {}
      const title = trim(wants.title, 500)
      if (title) patch.title = title
      const priority = String(wants.priority || '').toLowerCase()
      if (['critical', 'major', 'normal', 'minor'].includes(priority)) patch.priority = priority
      const effort = String(wants.effort || '').toLowerCase()
      if (['small', 'medium', 'large'].includes(effort)) patch.effort = effort
      if (wants.entity !== undefined) {
        const entity = cleanedEntity(wants.entity, entities, scope)
        if (entity) patch.entity = entity
      }
      if (wants.date !== undefined) {
        const date = dayOf(wants.date)
        if (date && (!today || date >= today) && (!deadline || date <= deadline)) patch.date = date
      }
      if (Object.keys(patch).length) out.push({ op: 'edit', n, task: patch })
    }
  }
  return out
}

/**
 * One turn. `history` is the conversation so far, oldest first, capped by the
 * caller; the plan is attached fresh on every turn, because it moves between
 * messages and an entity reasoning from a stale list proposes the wrong row.
 */
async function chat({
  workspace,
  entity,
  harness,
  model,
  message,
  history = [],
  sentence,
  deadline,
  tasks = [],
  entities = [],
  scope = 'auto',
  context = [],
  chatId = '',
  emit = () => {},
} = {}) {
  workspaces.open(workspace)
  const who = trim(entity, 200)
  const text = trim(message, 4_000)
  if (!text) throw new Error('Write a message first. Nothing was sent.')
  const id = String(harness || '').trim()
  if (!id) throw new Error(`${who || 'That entity'} has no harness to answer with.`)
  const due = dayOf(deadline)
  const today = localDay()
  const plan = planForChat(tasks)
  const available = (Array.isArray(entities) ? entities : [])
    .map((entry) => trim(entry, 200))
    .filter(Boolean)
    .slice(0, 40)

  const turns = (Array.isArray(history) ? history : [])
    .slice(-12)
    .map((turn) => `${turn?.role === 'goal' ? who || 'Entity' : 'Person'}: ${trim(turn?.text, 2_000)}`)

  const prompt = [
    `You are: ${who || '(unnamed entity)'}`,
    `Today: ${today}`,
    `Deadline: ${due || '(none)'}`,
    scope === 'only' && available.length
      ? `Work goes to: only ${available.join(', ')}`
      : `Work goes to: any entity that fits — ${available.join(', ') || '(any)'}`,
    '',
    'The goal as it stands:',
    '"""',
    trim(sentence, 4_000) || '(no sentence yet)',
    '"""',
    '',
    'The plan as it stands:',
    '```json',
    JSON.stringify({ tasks: plan }, null, 1),
    '```',
    ...(Array.isArray(context) && context.length
      ? [
          '',
          'Attached context:',
          ...context
            .slice(0, 20)
            .map((entry) => `- ${entry.kind}: ${entry.label || entry.value}${entry.url ? ` (${entry.url})` : ''}`),
        ]
      : []),
    ...(turns.length ? ['', 'The conversation so far:', ...turns] : []),
    '',
    'The person just said:',
    '"""',
    text,
    '"""',
  ].join('\n')

  let answer
  try {
    answer = await runStreaming({
      harness: id,
      model: String(model || ''),
      instruction: INSTRUCTION,
      prompt,
      workspace,
      draftId: chatId,
      emit,
      eventKind: 'goal.chat',
      writing: 'Replying',
    })
  } catch (error) {
    throw new Error(`${String(error?.message || error)} Nothing was sent to the plan.`)
  }

  const parsed = parseAnswer(answer.text)
  const reply = trim(parsed?.reply, 2_000)
  const summary = trim(parsed?.summary, 300)
  const nextSentence = trim(parsed?.sentence, 4_000)
  const ops = cleanOps(parsed?.ops, { today, deadline: due, entities: available, scope, plan })
  if (!reply && !ops.length && !nextSentence) {
    throw new Error(`${answer.harness || id} answered nothing. The plan was not changed.`)
  }
  return {
    reply: reply || 'Nothing to add.',
    proposal: {
      summary,
      /* a sentence is only a proposal when it actually says something else */
      sentence: nextSentence && nextSentence !== String(sentence || '').trim() ? nextSentence : '',
      ops,
    },
    harness: answer.harness,
    model: answer.model,
  }
}

/** The parser's trailing answer is JSON, usually after a few words of prose. */
function parseAnswer(text) {
  const body = String(text || '').trim()
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(body.slice(start, end + 1))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

module.exports = { chat, cleanOps, planForChat, INSTRUCTION }
