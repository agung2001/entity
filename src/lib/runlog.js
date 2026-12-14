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

/* What an automation that writes is told lives beside the scheduler, so the clock
   and `Run now` compose one note (`noteFor`) from one sentence. The run's window
   on the shelf lives there too, because deleting a run asks it in the main
   process (`automations.deleteRun`) and the dialog must list the same files. */
export {
  ARTIFACT_RULE,
  ITEMS_RULE,
  POST_RULE,
  artifactsInRun,
  metricsRule,
  noteFor,
  shelfOf,
} from '../../electron/automation-firing.mjs'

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
 *
 * A run with a **role** is not this record's turn: a review round (ENTITY-111) runs
 * as the record's reviewer in a pull request's worktree, and the Review loop panel
 * draws it. The history here is one row per *firing* — an automation that ran five
 * mornings has five rows, whatever its review loop did in between.
 *
 * Any other entity's run stays out even with the id — a record whose entity was
 * changed keeps the history of the entity it runs as now.
 */
export function runsOfAutomation(history, record) {
  const id = String(record?.id || '')
  const entity = record?.entity
  if (!id || !entity) return []
  const prompt = String(record?.prompt || '')
  /* the one run this record can prove regardless of its prompt */
  const stamped = String(record?.lastRun?.runId || '')
  return (history || []).filter((run) => {
    /* a review round is a run of the reviewer entity, not this record's turn: the
       Review loop panel draws it, and the history stays one row per firing */
    if (run?.role) return false
    if (run?.entity !== entity) return false
    if (run?.automation) return run.automation === id
    if (stamped && run?.id === stamped) return true
    return !run?.prompt || run.prompt === prompt
  })
}

/** `12 s`, `41 s`, `1 m 12 s` — the run row's duration, already formatted. */
export const exitWord = (run) => {
  if (run?.canceled) return 'stopped'
  if (run?.status === 'running') return 'running'
  if (run?.status === 'ok') return 'ok'
  const code = run?.exitCode
  return Number.isFinite(code) ? `failed · exit ${code}` : 'failed'
}
