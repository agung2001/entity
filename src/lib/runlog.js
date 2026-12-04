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
