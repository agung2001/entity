/**
 * The words a goal is written in: how much evidence a document carries, and what
 * a priority actually means.
 *
 * Two different axes, and conflating them is what made the first version of this
 * feature hard to read:
 *
 * - **Level is depth of evidence, never difficulty of prose.** A `technical`
 *   document is not a more jargon-y version of a `plain` one — it is the same
 *   easy read, backed by more: the guideline it is measured against, the number
 *   that is wrong, the place it lives in, the check that proves it. The floor
 *   below applies at all three levels, so "easy to understand" is not a setting.
 * - **Priority is consequence, never effort or feeling.** "Critical" does not
 *   mean "big"; it means the thing is broken now. That holds for a screen, a
 *   spreadsheet, a nutrition plan or a portfolio: the plan may be about anything,
 *   so the words have to describe what happens if a row is not done, not what the
 *   row is about.
 */

const LEVELS = ['plain', 'practitioner', 'technical']
const DEFAULT = 'practitioner'

const LABELS = { plain: 'Plain', practitioner: 'Practitioner', technical: 'Technical' }

const HINTS = {
  plain: 'What changes, and where.',
  practitioner: 'What changes, why it is wrong today.',
  technical: 'The same, measured against a rule, a standard or the code.',
}

/** The floor at every level. Readability is not one of the three settings. */
const FLOOR = [
  'Every level is written to be understood on the first read:',
  '- One idea per sentence. The sentence says the thing first, then the reason.',
  '- Short words for short ideas. No marketing, no hedging, no idiom.',
  '- A term that is not everyday English is explained in the same breath, at every',
  '  level — depth belongs in the evidence (a number, a rule, a place, a source),',
  '  never in the vocabulary.',
  '- Name the thing the reader sees or holds ("the Send button", "the grocery',
  '  sheet", not "the CTA affordance", "the asset").',
  '- If a sentence needs a second read, rewrite it. A long document is fine; a',
  '  hard sentence is not.',
].join('\n')

/** What the *rows* of a plan carry at each level. */
const PLANS = {
  plain:
    'Plain — each row names the change and where it goes, in everyday words: "the Send button under the message box, not above it". One line of consequence if it helps. No file paths, no code, no numbers unless the number is the point.',
  practitioner:
    'Practitioner — each row names the change, where it goes, and what is wrong today, specifically: "the rail is 240px on one screen and 236px on the next; it should be one number". The specific value or rule belongs in the row; the reasoning belongs in the brief.',
  technical:
    'Technical — each row names the change, where it goes, and the rule, standard or benchmark it is measured against, so a reader can check it: "the 44px target in <the guideline> is missed by the 29px row menu; the fix is 44px and the check is the pointer test in <the file>". Same plain sentences, more evidence.',
}

/** How a document backs its claims at each level. */
const BRIEFS = {
  plain:
    'Plain: say what changes and where, and stop. The reader is not technical and is new to this work — no file paths, no code, no citations, and no number that is not the point. Every step is something one person can do in one sitting, and it says where to do it.',
  practitioner:
    'Practitioner: the same, plus what is wrong today and why. Give the specific value, the rule or the number that is inconsistent, and the reason it matters to the person using it. Name the place as someone who works there would name it, not as a file path unless the path is the thing being changed.',
  technical:
    'Technical: the same, plus what each claim is measured against — the guideline, standard, published research, benchmark or the project\'s own written rule — cited by name so a reader can check it, and the code, sheet, tracker or document it lives in. Say plainly when a claim is a benchmark the reader must verify. The prose stays plain: a technical reader wants the evidence, not a longer sentence.',
}

const levelOf = (value) => (LEVELS.includes(String(value || '')) ? String(value) : DEFAULT)
const labelOf = (value) => LABELS[levelOf(value)]
const planLine = (value) => PLANS[levelOf(value)]
const briefLine = (value) => BRIEFS[levelOf(value)]

module.exports = { LEVELS, DEFAULT, LABELS, HINTS, FLOOR, levelOf, labelOf, planLine, briefLine }
