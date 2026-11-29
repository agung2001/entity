/**
 * What a priority means, for any kind of goal.
 *
 * The four words were a scale without a definition: a planner picked `Major`
 * because a row felt important, and the reader had no way to know whether
 * "critical" meant "the biggest job" or "this is on fire". Both are wrong answers
 * to a question nobody asked out loud.
 *
 * The question is: **what happens if this row is not done?** The answer is the
 * same whether the goal is a screen, a content calendar, a product launch, a
 * nutrition plan or a portfolio — which is why this lives beside the level module
 * instead of in the UI. `effort` is how big the work is; priority is what it
 * costs to skip it, and the two are allowed to disagree.
 */
const ORDER = ['critical', 'major', 'normal', 'minor']

const LABELS = { critical: 'Critical', major: 'Major', normal: 'Normal', minor: 'Minor' }

/**
 * `when` is the sentence the interface prints; `skipped` is the consequence, said
 * once. Both stay domain-neutral on purpose: "a person cannot finish the job"
 * covers a broken button, an unbalanced budget and a meal plan with no protein in
 * it.
 */
const MEANING = {
  critical: {
    label: 'Critical',
    /* "Critical" is what the outcome cannot happen without — broken today, or the
       change that closes most of the gap towards the number. Both are the vital
       few; neither is "the biggest job". */
    when: 'The outcome does not happen without it: it is broken today, or it is the change that closes most of the gap towards the number.',
    skipped: 'Nothing else matters until it is done.',
  },
  major: {
    label: 'Major',
    when: 'It works today, but this is the change that makes the biggest difference to the outcome.',
    skipped: 'The goal mostly fails even if everything else lands.',
  },
  normal: {
    label: 'Normal',
    when: 'It works and people get by; this makes it consistent with what the rest already does.',
    skipped: 'It stays slightly off, and nobody is blocked.',
  },
  minor: {
    label: 'Minor',
    when: 'Optional. Good if there is time, harmless if it moves to the next goal.',
    skipped: 'Nothing is lost; it is the first thing to cut.',
  },
}

const priorityOf = (value) => {
  const key = String(value || '').toLowerCase()
  return ORDER.includes(key) ? key : 'normal'
}

const labelOf = (value) => LABELS[priorityOf(value)]
const meaningOf = (value) => MEANING[priorityOf(value)]
const whenOf = (value) => MEANING[priorityOf(value)].when

/** The four words as one block, for a prompt. */
const promptLine = [
  '- "priority" answers one question: what happens if this row is never done?',
  ...ORDER.map((key) => `  · ${LABELS[key]} — ${MEANING[key].when} ${MEANING[key].skipped}`),
  '- Priority is not size, and not the urgency of the work: "effort" is how big the',
  '  job is. A one-line error in a budget is Critical; a week of redesign can be',
  '  Normal. Two rows may share a priority; do not invent a fifth word.',
].join('\n')

module.exports = { ORDER, LABELS, MEANING, priorityOf, labelOf, meaningOf, whenOf, promptLine }
