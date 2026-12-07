/**
 * What a run touched on the shelf.
 *
 * A harness writes files wherever its prompt says, and the run log records the
 * *process*, not the files: `runs/<runId>.jsonl` has the output and the exit, never
 * "this run wrote that page". So the honest derivation is the shelf's own clock —
 * an artifact whose `modifiedAt` falls inside the run's window was written (or
 * rewritten) while it was open — and it is labelled that way in the dialog rather
 * than pretending the log said so.
 *
 * ponytail: a time window, not a recorded list. The upgrade path is the run writer
 * stamping the artifact ids it sees under `<ws>/artifacts/` between start and exit,
 * which needs a watcher this feature does not have yet.
 */

/**
 * What an automation that writes is told, once, in the instructions it is given.
 *
 * A page an automation produces is read on the shelf, and the shelf renders Markdown
 * as **source** (the brief rule, `DESIGN.md` → *A brief is HTML*). So a run that
 * writes must write HTML, and this sentence is how the rule reaches the harness: it
 * rides on the turn's own instruction block, not on the member's prompt, which stays
 * theirs to edit. `output: 'run_only'` never carries it — a run that writes nothing is
 * not told how to write.
 */
export const ARTIFACT_RULE =
  'This is an automation run. If it produces a page, write it as **one self-contained HTML file** under the workspace\'s `artifacts/` folder (for example `artifacts/reports/2025-03-12.html`) — the shelf renders Markdown as source, so a `.md` page is unreadable there. One file per run, named so runs sort in order; do not rewrite an older run\'s page.'

/** ±5 s of slack: a turn's last write can land after its exit line. */
const SLACK_MS = 5_000

/**
 * Which runs belong to one automation.
 *
 * A run says whose it is in its own log: the runner writes `automation` on the
 * state line when the `Run now` (or a catch-up) starts the turn. The prompt is
 * **not** identity — it is the one field of an automation a person edits most, and
 * matching on it emptied this history the moment somebody fixed a typo in a prompt
 * they had already run: the runs were still in `<ws>/runs/`, the page just stopped
 * asking for them.
 *
 * A run written before the field existed carries no `automation`, so two links
 * survive for it, both of them evidence rather than a guess:
 *
 * - the **prompt** it was written with — the match the page always made, kept so
 *   nothing that used to be visible becomes invisible;
 * - the record's own **`lastRun.runId`** — the receipt `Run now` stamped on this
 *   record when it started that turn. It names one run outright, so the newest
 *   row comes back even for a prompt that was edited before the id existed.
 *
 * What neither link can answer is which *older* runs belonged to a record whose
 * prompt has already changed: that fact was never written down, and inventing it
 * from the entity name would hand one automation another's history. Those runs
 * stay where they are, in `<ws>/runs/`, unclaimed.
 */
export function runsOfAutomation(history, record) {
  const id = String(record?.id || '')
  const entity = record?.entity
  if (!id || !entity) return []
  const prompt = String(record?.prompt || '')
  /* the one run this record can prove regardless of its prompt */
  const stamped = String(record?.lastRun?.runId || '')
  return (history || []).filter((run) => {
    if (run?.entity !== entity) return false
    if (run?.automation) return run.automation === id
    if (stamped && run?.id === stamped) return true
    return !run?.prompt || run.prompt === prompt
  })
}

export function artifactsInRun(run, items) {
  const start = Date.parse(run?.startedAt || '')
  if (!Number.isFinite(start)) return []
  const end = Date.parse(run?.endedAt || '')
  const finish = Number.isFinite(end) ? end : Number.isFinite(run?.ms) ? start + run.ms : start
  const from = start - 1_000
  const to = finish + SLACK_MS
  return (items || [])
    .filter((item) => {
      const at = Date.parse(item?.modifiedAt || '')
      return Number.isFinite(at) && at >= from && at <= to
    })
    .sort((a, b) => String(a.modifiedAt).localeCompare(String(b.modifiedAt)))
}

/** `12 s`, `41 s`, `1 m 12 s` — the run row's duration, already formatted. */
export const exitWord = (run) => {
  if (run?.canceled) return 'stopped'
  if (run?.status === 'running') return 'running'
  if (run?.status === 'ok') return 'ok'
  const code = run?.exitCode
  return Number.isFinite(code) ? `failed · exit ${code}` : 'failed'
}
