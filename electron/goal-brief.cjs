/**
 * A task's brief — one harness turn, one document.
 *
 * The plan says *what*; a brief says *how*. It is not a field on the task and not
 * a paragraph in `goals.json`: it is an artifact on the workspace shelf, and the
 * task keeps a reference to it (`task.brief = { id, format, at }`). That is why
 * this module returns text and nothing else — the artifact store owns the file,
 * and `rpc.cjs` composes the turn, the save, the share and the link.
 *
 * The format is explicit (`md` or `html`), never guessed: a wrong guess is a
 * spent turn and a shelf full of half-pages. Markdown is the default; HTML is a
 * self-contained mockup with inline CSS, because the shelf preview renders it in
 * a sandbox and cannot fetch anything.
 */
const { runStreaming, trim } = require('./goal-draft.cjs')

const MAX_CHARS = 200_000
/* Three briefs can run at once; each is a full document, so the turn needs more
   room than a plan's 120s before the pool is blamed for a slow model. */
const BRIEF_TIMEOUT_MS = 300_000

const SHARED = [
  'You are writing the working brief for ONE task in a dated goal.',
  'The person doing the task reads it without the conversation that produced it,',
  'so it has to stand alone: name the goal, say what becomes true, and say how to',
  'know it is done.',
  '',
  'Rules:',
  '- Do not use tools, run commands, or read files. Everything you need is below;',
  '  answer in one message.',
  '- Do not restate the plan. This is the task, not the goal.',
  '- Be concrete: real steps, real surfaces, real acceptance checks. Never a heading',
  '  followed by the same sentence as the plan.',
  '- Never invent files, endpoints or people you were not given. If something is',
  '  unknown, say it is an open question.',
  '- The task belongs to the entity named below; write for that entity.',
]

const INSTRUCTION_MD = [
  ...SHARED,
  '',
  'Write Markdown. Start with `# <task title>`, then these sections in order:',
  '## Objective  (2–3 sentences: what becomes true)',
  '## Done when  (3–5 checkbox items, each something a person can check)',
  '## Steps  (an ordered list, one action per item)',
  '## Risks and open questions  (the things that would make it late)',
  '## Context  (the goal sentence, the due date, and anything the task names)',
  '',
  'Answer with the document only. No preamble, no code fences, no closing note.',
].join('\n')

const INSTRUCTION_HTML = [
  ...SHARED,
  '',
  'Write ONE complete, self-contained HTML brief — the document the person doing',
  'the task works from. Start with `<!doctype html>`.',
  '',
  'Rules:',
  '- All CSS inline in a `<style>` block. No scripts, no remote fonts, images or',
  '  URLs; the preview is sandboxed and has no network.',
  '- It has to read as a real document, not a wall of text: a header naming the',
  '  task, the goal and the number; a short summary; then these sections in order:',
  '  **Done when** (a real checklist), **Steps** (an ordered list), **Risks and',
  '  open questions**, **Context** (the goal sentence, the date, the source).',
  '- If the task is visual (a screen, a flow, a mockup), include the actual',
  '  mockup as HTML/CSS inside the brief — the thing itself, not a description.',
  '- Typography and spacing matter: a calm page, readable at 1200 px and at 430 px.',
  '  Use a system font stack, generous line-height, and no colour that depends on',
  '  the app theme.',
  '- Print-friendly: the page is also read as a file.',
  '',
  'Answer with the document only. No markdown fences, no commentary.',
].join('\n')

/** Strip a fence a model added anyway, and give HTML a document shell. */
function clean(text, format) {
  let body = String(text || '').trim()
  body = body.replace(/^```(?:md|markdown|html)?\s*/i, '').replace(/```\s*$/, '').trim()
  if (!body) return ''
  if (format === 'html' && !/^<!doctype html/i.test(body) && !/^<html[\s>]/i.test(body)) {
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
  format = 'md',
  note = '',
  emit = () => {},
} = {}) {
  const id = String(harness || '').trim()
  if (!id) throw new Error('That task has no entity harness to write with. Nothing was written.')
  const kind = format === 'html' ? 'html' : 'md'
  const taskNumber = Number(task?.seq) > 0 ? `#${task.seq}` : 'this task'
  const prompt = [
    `Entity writing it: ${trim(task?.entity, 200) || trim(goal?.plannedBy, 200) || '(none)'}`,
    `Today: ${new Date().toISOString().slice(0, 10)}`,
    `Goal deadline: ${trim(goal?.deadline, 10) || '(none)'}`,
    '',
    'The goal:',
    `Title: ${trim(goal?.title, 500)}`,
    `Sentence: ${trim(goal?.sentence, 4_000)}`,
    '',
    'The task:',
    `Number: ${taskNumber}`,
    `Title: ${trim(task?.title, 500)}`,
    `Priority: ${trim(task?.priority, 20)}`,
    `Entity: ${trim(task?.entity, 200) || '(unassigned)'}`,
    `Effort: ${trim(task?.effort, 20) || '(not set)'}`,
    `Date: ${trim(task?.date, 10) || '(no date)'}`,
    `Source: ${trim(task?.token?.label, 200) || '(none)'}`,
    ...(trim(note, 2_000) ? ['', 'What the person asked for:', trim(note, 2_000)] : []),
  ].join('\n')

  let answer
  try {
    answer = await runStreaming({
      harness: id,
      model: String(model || ''),
      instruction: kind === 'html' ? INSTRUCTION_HTML : INSTRUCTION_MD,
      prompt,
      workspace,
      draftId: `brief-${task?.id || ''}`,
      emit,
      eventKind: 'goal.brief',
      writing: 'Writing the brief',
      timeoutMs: BRIEF_TIMEOUT_MS,
    })
  } catch (error) {
    throw new Error(`${String(error?.message || error)} Nothing was linked.`)
  }

  const text = clean(answer.text, kind)
  if (!text || text.length < 40) {
    throw new Error(`${answer.harness || id} answered nothing usable. Nothing was linked.`)
  }
  return { text, format: kind, harness: answer.harness, model: answer.model }
}

module.exports = { write, clean, INSTRUCTION_MD, INSTRUCTION_HTML, MAX_CHARS }
