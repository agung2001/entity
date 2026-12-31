/**
 * Entity's own review loop (ENTITY-111) — the laptop half of the Orca loop.
 *
 * The server's orca-board clusters, implements and revises; every pull request it
 * opens waits in `orca:needs-review` for a reviewer on a laptop. This module is that
 * reviewer, standing alone: no local board, no Orca app, no Python. Per workspace,
 * off until a person turns it on, every minute (±10%, never overlapping):
 *
 *   1  candidates   open PRs labelled `orca:needs-review`, plus `orca:reviewing` whose
 *                   claim is older than 120 minutes, in the repositories this
 *                   workspace dispatches code to — oldest change first, at most
 *                   `maxParallel` rounds at once (1 on a laptop)
 *   2  claim        `orca:reviewing` + the claim comment, exactly as orca-review writes them
 *   3  worktree     a detached checkout of the PR head (`review-worktree.cjs`)
 *   4  run          one ordinary run of the automation's reviewer entity, in that
 *                   worktree, with the review rule on its instructions — it tests and
 *                   reviews, and writes `.entity-review/result.json`
 *   5  verdict      on the run's exit Entity reads the result, CI and mergeability,
 *                   and decides by rule (`orca-contract.cjs`); the comment and the
 *                   label are Entity's, never the model's
 *
 * The server's revise loop picks the verdict up from the label and the marker; the
 * two sides never call each other. A round that cannot be trusted posts nothing and
 * re-queues the PR: no result, a result for another commit, a head that moved, a
 * run that failed or was stopped. A reviewer that changed tracked files gets
 * `needs-human`, and nothing is pushed — the worktree is detached.
 *
 * **Two loops would claim the same PR.** If orca-board's own laptop loop answers on
 * `127.0.0.1:17767` with its loop on, this one does not tick and says why.
 *
 * `<ws>/review-loop.json` is this machine's: the switch, the limit, and one line per
 * PR it has touched (round, run, note). The truth about a PR's stage is its label
 * on GitHub; the file only remembers what this machine did.
 */
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const automations = require('./automations-store.cjs')
const contract = require('./orca-contract.cjs')
const { createGithub } = require('./review-github.cjs')
const { createWorktrees, SCRATCH } = require('./review-worktree.cjs')

const FILE = 'review-loop.json'
const TICK_MS = 60_000
const LOCAL_BOARD = 'http://127.0.0.1:17767'
const MAX_PARALLEL = 5
/* A merged or closed PR's review worktree is removed this long after it closed, as
   the Orca board does — time to open it once more — and the PR is asked at most this
   often while it waits (ENTITY-112). */
const CLEANUP_AFTER_MS = 60 * 60_000
const CLEANUP_CHECK_MS = 5 * 60_000
const PANEL_ROWS = 15
const { STATES, MAX_ROUNDS, STALE_MINUTES } = contract

/* ── the review rule: what the reviewer run is told, on its instructions ── */

function reviewRule({ repo, number, round, sha, base, prepared = null }) {
  return [
    `You are the reviewer of pull request #${number} in ${repo}, round ${round} of ${MAX_ROUNDS}, in a detached checkout of its head ${sha}.`,
    `The round's context is ${SCRATCH}/context.json: the title, the Test Plan, the issue ids, the changed files, and on round 2+ the previous review (its items and failed tests) and the last revision's answer to each item.`,
    '',
    'Rules:',
    `- Read-only on the pull request: never edit tracked files, commit, push, comment, label, approve or merge. Installing dependencies and building are fine. Keep every scratch file under ${SCRATCH}/.`,
    '- Verify before reporting: every failed test and every finding must be reproduced or confirmed against the real code. Drop what you cannot confirm.',
    '- Never print secrets; redact tokens, keys and passwords from notes and evidence.',
    '',
    ...preparedLines(prepared),
    'Do this:',
    '1. Set up the app. `.orca/profile.json` in the repository wins; otherwise read package.json / Cargo.toml / pyproject.toml and run the install and build. If setup fails and cannot be fixed without touching tracked files, record setup.status "fail" with the error and go to step 5.',
    '2. Run every lint / typecheck / test command the project has. Record each as pass or fail with the first relevant error lines.',
    '3. Manual tests. Round 1: every Test Plan row, the issues\' acceptance criteria, and one or two risky edge cases. Round 2+: re-run the previous failed_tests, every scenario touched since the previous review\'s sha, and new Test Plan rows; carry the other passes over as pass with the note "carried from round N". Drive web and Electron apps with Playwright. Save screenshots and logs to ' + `${SCRATCH}/evidence/` + '. Status: pass, fail, manual (a human must test it — say how), skip (say why).',
    `4. Review the diff against origin/${base}. Report verified findings with severity P0–P3, file, line, title and fix. For every issue id, say whether it is done, partial or missing. On round 2+, check each previous item against the revision's answer: a "fixed" item that is not fixed is reported again; a "disputed" one is dropped or kept with a one-line counter-argument in its fix.`,
    `5. Write ${SCRATCH}/result.json, exactly this shape, and nothing else is needed:`,
    `{"sha":"${sha}","profile":"web","setup":{"status":"pass","detail":""},"checks":[{"name":"lint","status":"pass","detail":""}],"tests":[{"id":"T1","scenario":"…","status":"pass","notes":"","evidence":"t1.png"}],"coverage":[{"issue":"ACME-1","status":"done","notes":""}],"findings":[{"severity":"P1","file":"src/a.ts","line":42,"title":"…","fix":"…"}],"summary":"One paragraph for the human."}`,
    `"sha" must be ${sha}. Entity reads this file after the run, decides the verdict by rule, posts the comment and moves the label — you do not.`,
  ].join('\n')
}

/** What Entity already did to the worktree before the run: the files it copied and the setup it ran. */
function preparedLines(prepared) {
  if (!prepared) return []
  const lines = []
  if (prepared.copied?.length) lines.push(`Entity copied these untracked files from the local checkout: ${prepared.copied.join(', ')}. Use them; never print their values.`)
  if (prepared.setup?.status === 'pass') lines.push(`Entity already ran the setup command (${prepared.setup.detail}); its log is ${SCRATCH}/setup.log. Do not reinstall unless a check needs it.`)
  if (prepared.setup?.status === 'fail') lines.push(`Entity ran the setup command and it failed (${prepared.setup.detail}); the log is ${SCRATCH}/setup.log. Try to fix it without touching tracked files; if you cannot, record setup.status "fail" with that error.`)
  return lines.length ? [...lines, ''] : []
}

const promptOf = ({ repo, number, round, title }) =>
  `Review pull request #${number} in ${repo} (round ${round}): ${String(title || '').slice(0, 200)}\n\nWrite ${SCRATCH}/result.json when you are done.`

/* ── the file ─────────────────────────────────────────────────────────── */

const blank = () => ({ schema: 1, enabled: false, maxParallel: 1, blocked: '', lastTick: '', lastError: '', prs: {} })
const fileOf = (workspace) => path.join(workspaces.open(workspace).path, FILE)

function readState(workspace) {
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(workspace), 'utf8'))
    return { ...blank(), ...raw, prs: raw && typeof raw.prs === 'object' && raw.prs ? raw.prs : {} }
  } catch {
    return blank()
  }
}
const saveState = (workspace, state) => workspaces.writeJson(fileOf(workspace), state)
const prId = (repo, number) => `${repo}#${number}`

function refusal(message, code = 'review') {
  const error = new Error(message)
  error.code = code
  return error
}

function createReviewLoop({
  runner,
  emit = () => {},
  log = () => {},
  github = createGithub(),
  worktrees = createWorktrees(),
  fetch: send = globalThis.fetch,
  now = () => Date.now(),
  localBoard = process.env.ENTITY_ORCA_LOCAL_BOARD ?? LOCAL_BOARD,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
} = {}) {
  /* runId → { workspace, id } of a round this process started */
  const inflight = new Map()
  /* one writer per workspace file, one tick per workspace */
  const locks = new Map()
  /* workspace → the ms its tick started. A guard that never expires is a latch: a
     tick stuck on one dead HTTP call would hold the workspace until the app restarts. */
  const ticking = new Map()
  const TICK_STUCK_MS = 10 * 60_000
  /* A review that nobody answered: the server's revise loop claims within a minute or
     two, so ten minutes of silence is a stall, and a person must see it as one. */
  const REVISE_GRACE_MS = 10 * 60_000
  /* A round that cannot start (a worktree that will not prepare, a reviewer that will
     not launch) is retried — three times, then a person owns it instead of a loop
     retrying every minute for ever. */
  const MAX_START_ATTEMPTS = 3
  /* the finishes heard and not yet written — `settled()` waits for them */
  const pending = new Set()
  let timer = null

  /**
   * A `orca:reviewing` claim is a lock **this machine wrote**, and the round it names
   * is a run of this workspace. When that run is no longer running — the app was
   * restarted, the hub closed, the process died — the claim can never be discharged,
   * so it is free now instead of after the 120-minute stale window. A claim another
   * loop wrote (the server's board, a laptop) has no `runId` here and is untouched.
   */
  function claimOrphaned(workspace, id) {
    const line = readState(workspace).prs[id] || {}
    if (!line.runId || line.stage !== STATES.reviewing) return false
    try {
      return runner.read({ workspace, runId: line.runId }).status !== 'running'
    } catch {
      return true
    }
  }

  /** Hand a pull request to a person, with the sentence that says why. */
  async function escalate(workspace, id, { repo, number } = {}, why) {
    await github.setState(repo, number, STATES['needs-human']).catch(() => {})
    await note(workspace, id, { stage: 'needs-human', runId: '', note: why })
    log(`review ${id}: ${why}`)
    return { status: 'skipped', note: why }
  }

  const withLock = (workspace, work) => {
    const previous = locks.get(workspace) || Promise.resolve()
    const next = previous.catch(() => {}).then(work)
    locks.set(workspace, next)
    next.finally(() => locks.get(workspace) === next && locks.delete(workspace)).catch(() => {})
    return next
  }
  const changed = (workspace, data = {}) => {
    try {
      emit({ kind: 'automations-changed', workspace, at: new Date(now()).toISOString(), data: { outcome: 'review', ...data } })
    } catch {
      /* a window that is gone reads the file on its next load */
    }
  }
  /** Patch one PR's line under the lock, and say so. */
  const note = (workspace, id, patch) =>
    withLock(workspace, () => {
      const state = readState(workspace)
      state.prs[id] = { ...(state.prs[id] || {}), ...patch, at: new Date(now()).toISOString() }
      saveState(workspace, state)
      changed(workspace, { pr: id })
      return state.prs[id]
    })

  /** repo → { reviewer, automation, parents } for every record on the server executor. */
  function watched(workspace) {
    const out = new Map()
    for (const record of automations.read({ workspace }).automations) {
      const exec = record.dispatch?.executor
      if (record.dispatch?.kind !== 'code' || exec?.type !== 'orca' || !exec.repo || !exec.reviewer) continue
      if (!out.has(exec.repo)) {
        out.set(exec.repo, {
          reviewer: exec.reviewer,
          automation: record.id,
          automations: [],
          /* the person's checkout and how a worktree is made runnable (ENTITY-112) */
          checkout: exec.checkout || '',
          copy: exec.copy || '',
          setup: exec.setup || '',
        })
      }
      out.get(exec.repo).automations.push(record.id)
    }
    return out
  }

  /** Every dispatch row in the workspace, or [] when none was written yet. */
  function dispatchRows(workspace) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(workspaces.open(workspace).path, 'dispatches.json'), 'utf8'))
      return Array.isArray(raw.dispatches) ? raw.dispatches : []
    } catch {
      return []
    }
  }

  /** The parents this automation filed — the panel shows the PRs whose orca-meta names one. */
  function parentsOf(workspace, automation) {
    return new Set(dispatchRows(workspace).filter((row) => row.automation === automation).map((row) => row.parent?.key).filter(Boolean))
  }

  /** Which automation filed the parent issue a PR names, if any. */
  function automationOfParent(workspace, parent) {
    if (!parent) return ''
    return dispatchRows(workspace).find((row) => row.parent?.key === parent)?.automation || ''
  }

  /** orca-board's own laptop loop, if it answers here with its loop on. */
  async function otherLoop() {
    if (!localBoard) return ''
    try {
      const response = await send(`${localBoard}/api/state`, { signal: AbortSignal.timeout(2000) })
      if (!response.ok) return ''
      const body = await response.json()
      return body?.loop?.enabled === true ? `orca-board at ${localBoard.replace(/^https?:\/\//, '')} has its review loop on` : ''
    } catch {
      return ''
    }
  }

  /* ── a round ───────────────────────────────────────────────────────── */

  /**
   * Start one round on a PR: checks, claim, worktree, run. Answers
   * `{ status: 'started' | 'skipped' | 'busy' | 'failed', note }`; never throws for a
   * PR's own reasons, so one PR cannot stop the tick.
   */
  async function startRound(workspace, repo, number, { force = false, manual = false } = {}) {
    const watch = watched(workspace).get(repo)
    if (!watch) return { status: 'skipped', note: `${repo} is not reviewed by any automation in this workspace` }
    const id = prId(repo, number)
    const state = readState(workspace)
    if (state.prs[id]?.paused && !manual) return { status: 'skipped', note: 'paused' }
    if ([...inflight.values()].some((row) => row.workspace === workspace && row.id === id)) return { status: 'skipped', note: 'a round is already running' }
    if (runner.activeFor({ workspace, entity: watch.reviewer })) return { status: 'busy', note: `${watch.reviewer} is busy — the next tick tries again` }

    let pr
    let comments
    try {
      pr = await github.pull(repo, number)
      comments = await github.comments(repo, number)
    } catch (error) {
      return { status: 'failed', note: String(error?.message || error) }
    }
    const key = contract.prKey(pr)
    const owner = automationOfParent(workspace, contract.readMeta(pr.body).parent)
    const automation = owner || watch.automation
    const base = { repo, number, key, title: String(pr.title || ''), url: String(pr.html_url || ''), automation }
    const skip = async (why) => {
      await note(workspace, id, { ...base, note: why })
      return { status: 'skipped', note: why }
    }
    if (pr.state !== 'open') return skip(`the pull request is ${pr.state}`)
    if (pr.draft) return skip('a draft is not reviewed')
    const label = contract.currentState(pr)
    if (contract.readMeta(pr.body).kind === contract.VIDEO_KIND) return skip('a video pull request skips the AI review')
    if (label === STATES.revising && !force) return skip('a revision is still running on the server')
    if (!manual && ![STATES['needs-review'], STATES.reviewing].includes(label)) return skip(`labelled ${label || 'nothing'} — the loop takes needs-review only`)
    const nowSec = Math.floor(now() / 1000)
    if (
      !force &&
      contract.freshClaimAge(comments, 'review', label, STATES.reviewing, STALE_MINUTES, nowSec) !== null &&
      !claimOrphaned(workspace, id)
    ) {
      return skip('another reviewer holds a fresh claim')
    }
    const reviews = contract.markers(comments, 'review')
    const previous = reviews[reviews.length - 1]
    const sha = String(pr.head?.sha || '')
    if (previous?.sha === sha && !force) {
      /* A revision that answered on this same head — including one that *disputed* the
         items and pushed nothing — is new information: the round 2+ rule is to evaluate
         each answer, drop what is disputed or keep it with a counter-argument. Waiting
         for a new commit instead left a disputed PR on `needs-review` with nothing able
         to pick it up. Round 3 is the last, so a disagreement still bounded by the cap. */
      const revisions = contract.markers(comments, 'revise')
      const lastRevision = revisions[revisions.length - 1]
      const answered =
        lastRevision &&
        String(lastRevision.sha || '') === sha &&
        Number(lastRevision.round || 0) >= Number(previous.round || 0)
      if (!answered) {
        /* Nobody revised and nobody will: after the grace window this is a person's
           pull request, not a loop's — otherwise it waited for ever with a label that
           said "needs review" and a reviewer that refused to review. */
        const reviewedAt = Date.parse(previous._created || '') || 0
        const waited = reviewedAt ? now() - reviewedAt : 0
        if (waited > REVISE_GRACE_MS) {
          return escalate(
            workspace,
            id,
            { repo, number },
            `round ${previous.round} reviewed ${sha.slice(0, 7)} and no revision answered in ${Math.round(waited / 60_000)} min — handed to a person`,
          )
        }
        return skip(`round ${previous.round} already reviewed ${sha.slice(0, 7)} — waiting for a revision`)
      }
    }
    const round = reviews.length + 1
    /* a round that failed to start this many times is not going to start by retrying */
    const lineNow = readState(workspace).prs[id] || {}
    if (
      !force &&
      lineNow.stage === 'requeued' &&
      String(lineNow.sha || '') === sha &&
      Number(lineNow.attempts || 0) >= MAX_START_ATTEMPTS
    ) {
      return escalate(
        workspace,
        id,
        { repo, number },
        `round ${round} could not start after ${lineNow.attempts} attempts — ${lineNow.note || 'no reason recorded'}`,
      )
    }
    /* The claim that is already there for this exact round and commit: a round that
       died (the app restarted, the worktree could not be prepared, a reviewer that
       never answered) is retried with the label set again, but the pull request does
       not collect a second "round 1 started" comment for the same commit. */
    const claims = contract.markers(comments, 'claim').filter((claim) => claim.role === 'review')
    const lastClaim = claims[claims.length - 1]
    const claimed = Boolean(lastClaim && Number(lastClaim.round) === round && String(lastClaim.sha || '') === sha)

    /* the claim: the label and the comment are the lock */
    try {
      await github.setState(repo, number, STATES.reviewing)
      if (!claimed) await github.comment(repo, number, contract.claimBody({ round, sha, at: nowSec }))
    } catch (error) {
      return { status: 'failed', note: `the claim failed — ${String(error?.message || error)}` }
    }
    const release = async (why) => {
      const line = readState(workspace).prs[id] || {}
      const attempts = String(line.sha || '') === sha ? Number(line.attempts || 0) + 1 : 1
      await github.setState(repo, number, STATES['needs-review']).catch(() => {})
      await note(workspace, id, { ...base, stage: 'requeued', runId: '', sha, attempts, note: why })
      return { status: 'failed', note: why }
    }

    let tree
    let prepared = { copied: [], setup: { status: 'none', detail: '' } }
    try {
      tree = await worktrees.sync({ repo, number, key, expectSha: sha, checkout: watch.checkout, base: pr.base?.ref || '' })
      await note(workspace, id, { ...base, worktree: tree.path, orca: tree.orca === true, cleanup: null })
      const files = await github.files(repo, number)
      const context = contract.prContext({ repo, pr, comments, files })
      fs.writeFileSync(path.join(tree.path, SCRATCH, 'context.json'), `${JSON.stringify(context, null, 2)}\n`)
    } catch (error) {
      return release(`the worktree could not be prepared — ${String(error?.message || error)}`)
    }
    /* the untracked files and the setup the person's checkout has (ENTITY-112) */
    if (worktrees.prepare && (watch.copy || watch.setup)) {
      await note(workspace, id, { ...base, stage: 'reviewing', note: watch.setup ? `setting up — ${watch.setup}` : 'copying files' })
      try {
        prepared = await worktrees.prepare({ path: tree.path, source: tree.local ? tree.source : watch.checkout, copy: watch.copy, command: watch.setup })
      } catch (error) {
        prepared = { copied: [], setup: { status: 'fail', detail: String(error?.message || error).slice(0, 300) } }
      }
    }

    let answer
    try {
      answer = await runner.start({
        workspace,
        name: watch.reviewer,
        prompt: promptOf({ repo, number, round, title: pr.title }),
        note: reviewRule({ repo, number, round, sha, base: pr.base?.ref || 'main', prepared }),
        automation,
        /* a review round is not the record's saved turn: the page's Runs list draws
           the record's own runs, and the round lives on the Review loop row */
        role: 'review',
        cwd: tree.path,
      })
    } catch (error) {
      return release(`the reviewer run did not start — ${String(error?.message || error)}`)
    }
    inflight.set(answer.runId, { workspace, id })
    await note(workspace, id, { ...base, stage: 'reviewing', round, sha, runId: answer.runId, verdict: '', items: 0, note: `round ${round} on ${watch.reviewer}`, startedAt: new Date(now()).toISOString() })
    log(`review ${id}: round ${round} started on ${watch.reviewer} (${answer.runId})`)
    return { status: 'started', note: `round ${round}`, runId: answer.runId }
  }

  /** A mergeable answer, asked up to three times: GitHub computes it lazily. */
  async function mergeability(repo, number) {
    for (let i = 0; i < 3; i += 1) {
      const pr = await github.pull(repo, number)
      if (pr.mergeable !== null && pr.mergeable !== undefined) return { mergeable: pr.mergeable, state: pr.mergeable_state || 'unknown', pr }
      if (i < 2) await wait(2000)
    }
    return { mergeable: null, state: 'unknown', pr: null }
  }

  function readResult(dir) {
    try {
      const result = JSON.parse(fs.readFileSync(path.join(dir, SCRATCH, 'result.json'), 'utf8'))
      if (!result || typeof result !== 'object' || Array.isArray(result)) return { why: 'result.json is not an object' }
      if (!/^[0-9a-f]{7,40}$/.test(String(result.sha || ''))) return { why: 'result.json has no reviewed commit "sha"' }
      return { result }
    } catch (error) {
      return { why: error?.code === 'ENOENT' ? 'the run ended without writing result.json' : 'result.json is not readable JSON' }
    }
  }

  /** The run exited: read its result and post the verdict — or re-queue without posting. */
  async function finishRound(workspace, id, { ok = true, cause = '' } = {}) {
    const line = readState(workspace).prs[id]
    if (!line?.repo) return
    const { repo, number, key, round } = line
    const requeue = async (why) => {
      await github.setState(repo, number, STATES['needs-review']).catch(() => {})
      await note(workspace, id, { stage: 'requeued', note: `${why} — re-queued, nothing posted` })
      log(`review ${id}: ${why}`)
    }
    if (!ok) return requeue(cause || 'the reviewer run failed')
    const dir = line.worktree || worktrees.pathOf(repo, number, key)
    const { result, why } = readResult(dir)
    if (!result) return requeue(why)
    let head = ''
    try {
      head = await worktrees.head(dir)
    } catch {
      head = ''
    }
    if (head && head !== result.sha) return requeue(`result.json is for ${result.sha.slice(0, 7)} but the worktree is at ${head.slice(0, 7)}`)
    let pr
    let comments
    try {
      pr = await github.pull(repo, number)
      comments = await github.comments(repo, number)
    } catch (error) {
      return note(workspace, id, { stage: 'requeued', note: `GitHub could not be read to post the verdict — ${String(error?.message || error)}` })
    }
    if (pr.head?.sha !== result.sha) {
      return requeue(`the head moved during the review (${result.sha.slice(0, 7)} → ${String(pr.head?.sha || '').slice(0, 7)})`)
    }

    const posted = contract.markers(comments, 'review').length + 1
    const roundNo = posted || round
    let verdict
    let reason
    let items = []
    let ci = { failing: [], pending: [] }
    let mergeState = 'unknown'
    const touched = await worktrees.changed(dir).catch(() => [])
    if (touched.length) {
      verdict = 'needs-human'
      reason = `The reviewer changed ${touched.length} tracked file(s) in the review worktree, so the result is not trusted; nothing was pushed.`
    } else {
      try {
        ci = contract.ciStatusOf(await github.checkRuns(repo, result.sha), await github.statuses(repo, result.sha))
      } catch {
        ci = { failing: [], pending: [] }
      }
      const merge = await mergeability(repo, number).catch(() => ({ mergeable: null, state: 'unknown' }))
      const conflict = merge.mergeable === false && merge.state === 'dirty'
      mergeState = conflict ? 'conflict' : merge.state || 'unknown'
      items = contract.numberItems(contract.buildItems(result, ci.failing, conflict), roundNo)
      ;[verdict, reason] = contract.decide(result, items, roundNo, MAX_ROUNDS)
    }
    const body = contract.renderComment({ round: roundNo, result, verdict, reason, items, ciFailing: ci.failing, ciPending: ci.pending, mergeState })
    try {
      await github.comment(repo, number, body)
    } catch (error) {
      return note(workspace, id, { stage: 'requeued', note: `the verdict could not be posted — ${String(error?.message || error)}` })
    }
    try {
      await github.setState(repo, number, STATES[verdict])
    } catch (error) {
      /* the comment is on the pull request and the label is not: the tick moves it on
         the next pass, instead of the claim window hiding it for two hours */
      return note(workspace, id, {
        stage: 'posting',
        round: roundNo,
        verdict,
        items: items.length,
        note: `${reason} — the label could not be moved: ${String(error?.message || error)}`,
      })
    }
    await note(workspace, id, { stage: 'posted', round: roundNo, verdict, items: items.length, note: reason })
    log(`review ${id}: round ${roundNo} → ${verdict}`)
  }

  /* ── the tick ──────────────────────────────────────────────────────── */

  async function tick(workspace) {
    const since = ticking.get(workspace)
    if (since && now() - since < TICK_STUCK_MS) return
    if (since) log(`review loop ${workspace}: the previous tick has run ${Math.round((now() - since) / 60_000)} min — starting another`)
    ticking.set(workspace, now())
    try {
      const state = readState(workspace)
      if (!state.enabled) return
      const blocked = (await otherLoop()) || (await orcaDown(workspace))
      if (blocked !== state.blocked) {
        await withLock(workspace, () => {
          const fresh = readState(workspace)
          fresh.blocked = blocked
          saveState(workspace, fresh)
        })
        changed(workspace)
      }
      if (blocked) return

      /* a merged or closed PR's review worktree goes, as on the Orca board */
      await cleanup(workspace)

      /* a round whose exit this process never heard (a restart) is read from its log */
      for (const [id, line] of Object.entries(state.prs)) {
        if (line.stage !== 'reviewing' || !line.runId || inflight.has(line.runId)) continue
        let run = null
        try {
          run = runner.read({ workspace, runId: line.runId })
        } catch {
          run = null
        }
        if (run && run.status === 'running') continue
        await finishRound(workspace, id, { ok: run?.status === 'ok', cause: run ? `the reviewer run ended ${run.status}` : 'the reviewer run log is gone' })
      }

      /* a verdict whose comment landed and whose label did not: move it now, not in
         two hours when the claim goes stale */
      for (const [id, line] of Object.entries(readState(workspace).prs)) {
        if (line.stage !== 'posting' || !line.verdict) continue
        try {
          await github.setState(line.repo, line.number, STATES[line.verdict])
          await note(workspace, id, {
            stage: 'posted',
            note: String(line.note || '').replace(/ — the label could not be moved:.*$/, ''),
          })
          log(`review ${id}: the label moved to ${line.verdict}`)
        } catch {
          /* next tick */
        }
      }

      const mine = [...inflight.values()].filter((row) => row.workspace === workspace).length
      let room = Math.max(0, Math.min(MAX_PARALLEL, Number(state.maxParallel) || 1) - mine)
      if (!room) return
      const candidates = []
      const nowSec = Math.floor(now() / 1000)
      for (const repo of watched(workspace).keys()) {
        for (const label of [STATES['needs-review'], STATES.reviewing]) {
          let rows = []
          try {
            rows = await github.withLabel(repo, label)
          } catch (error) {
            await withLock(workspace, () => {
              const fresh = readState(workspace)
              fresh.lastError = String(error?.message || error).slice(0, 300)
              saveState(workspace, fresh)
            })
            continue
          }
          for (const row of rows) {
            if (!row.pull_request) continue
            const id = prId(repo, row.number)
            if (state.prs[id]?.paused || [...inflight.values()].some((entry) => entry.id === id)) continue
            if (label === STATES.reviewing) {
              const comments = await github.comments(repo, row.number).catch(() => [])
              const fresh =
                contract.freshClaimAge(comments, 'review', label, label, STALE_MINUTES, nowSec) !== null &&
                !claimOrphaned(workspace, id)
              if (fresh) continue
            }
            candidates.push({ repo, number: row.number, updated: String(row.updated_at || '') })
          }
        }
      }
      candidates.sort((a, b) => a.updated.localeCompare(b.updated))
      for (const candidate of candidates) {
        if (!room) break
        const answer = await startRound(workspace, candidate.repo, candidate.number)
        if (answer.status === 'started') room -= 1
        if (answer.status === 'busy') break
      }
      await withLock(workspace, () => {
        const fresh = readState(workspace)
        fresh.lastTick = new Date(now()).toISOString()
        saveState(workspace, fresh)
      })
    } catch (error) {
      log(`review loop ${workspace}: ${error?.message || error}`)
    } finally {
      ticking.delete(workspace)
    }
  }

  /** Why the loop must wait for Orca, or '' — only a repository reviewed in Orca needs it. */
  async function orcaDown(workspace) {
    const inOrca = [...watched(workspace).values()].some((watch) => watch.checkout)
    if (!inOrca || !worktrees.orcaReady) return ''
    const up = await (worktrees.orcaStatus ? worktrees.orcaStatus() : Promise.resolve({ running: true }))
    return up.running ? '' : 'Orca is not running — start the Orca app; Entity never starts it'
  }

  /**
   * Remove the review worktree of every PR this loop touched that is now merged or
   * closed, an hour after it closed: never with uncommitted work, through Orca for an
   * Orca worktree, and recorded on the PR's line so the panel can say what happened.
   */
  async function cleanup(workspace) {
    const state = readState(workspace)
    for (const [id, line] of Object.entries(state.prs)) {
      if (!line.worktree || line.paused || line.cleanup?.status === 'done' || line.cleanup?.status === 'gone') continue
      if (line.stage === 'reviewing') continue
      const checked = Date.parse(line.cleanup?.checkedAt || '') || 0
      if (now() - checked < CLEANUP_CHECK_MS) continue
      let pr
      try {
        pr = await github.pull(line.repo, line.number)
      } catch {
        continue
      }
      const stamp = { checkedAt: new Date(now()).toISOString() }
      if (pr.state !== 'closed') {
        await note(workspace, id, { cleanup: { ...(line.cleanup || {}), ...stamp, status: '' } })
        continue
      }
      const closedAt = Date.parse(pr.merged_at || pr.closed_at || '') || now()
      const how = pr.merged_at ? 'merged' : 'closed'
      if (now() - closedAt < CLEANUP_AFTER_MS) {
        await note(workspace, id, { cleanup: { ...stamp, status: 'pending', detail: `${how} — the worktree goes ${Math.ceil((closedAt + CLEANUP_AFTER_MS - now()) / 60_000)} min from now` } })
        continue
      }
      let answer
      try {
        answer = await worktrees.removeAt({ path: line.worktree, orca: line.orca === true })
      } catch (error) {
        answer = { status: 'error', detail: String(error?.message || error).slice(0, 300) }
      }
      const word = answer.status === 'done' || answer.status === 'gone' ? `${how} — worktree removed` : answer.detail || answer.status
      await note(workspace, id, { cleanup: { ...stamp, status: answer.status, detail: word }, note: answer.status === 'done' ? word : line.note })
      log(`review ${id}: cleanup ${answer.status}${answer.detail ? ` — ${answer.detail}` : ''}`)
    }
  }

  function onRunEvent(event) {
    if (event?.kind !== 'exit' || !event.runId) return
    const mine = inflight.get(event.runId)
    if (!mine) return
    inflight.delete(event.runId)
    const code = Number(event.data?.code)
    const ok = code === 0 && event.data?.canceled !== true
    const cause = event.data?.canceled ? 'the reviewer run was stopped' : `the reviewer run exited ${Number.isFinite(code) ? code : 'with an error'}`
    const work = new Promise((resolve) => setImmediate(resolve))
      .then(() => finishRound(mine.workspace, mine.id, { ok, cause }))
      .catch((error) => log(`review ${mine.id}: ${error?.message || error}`))
      .finally(() => pending.delete(work))
    pending.add(work)
  }

  /** Every finish already heard, written. */
  const settled = async () => {
    while (pending.size) await Promise.all([...pending])
  }

  /** The clock: every workspace whose loop is on, every minute ±10%. Idempotent. */
  function start() {
    if (timer || process.env.ENTITY_REVIEW_LOOP === 'off') return
    const schedule = () => {
      timer = setTimeout(async () => {
        /* The next tick is booked **before** this one does any work. A tick awaits
           GitHub, Orca, a worktree prepare and a reviewer that may never answer; when
           the reschedule sat after that await, one hung tick stopped the clock for
           ever — the panel showed a live loop that had not looked at anything since. */
        schedule()
        for (const row of workspaces.list()) {
          try {
            if (readState(row.id).enabled) await tick(row.id)
          } catch (error) {
            log(`review loop ${row.id}: ${error?.message || error}`)
          }
        }
      }, TICK_MS * (0.9 + Math.random() * 0.2))
      timer.unref?.()
    }
    schedule()
  }
  const stop = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }

  /* ── verbs ─────────────────────────────────────────────────────────── */

  /**
   * `automations.reviewLoop { workspace, automation }` — the panel: the switch, why it
   * is blocked, and one row per PR this loop has a line for or whose orca-meta names a
   * parent it filed (all of the repository's orca PRs when it filed none yet).
   */
  async function status({ workspace, automation } = {}) {
    const state = readState(workspace)
    const record = automations.read({ workspace }).automations.find((row) => row.id === String(automation || ''))
    if (!record) throw refusal('That automation is not in this workspace.', 'not_found')
    const exec = record.dispatch?.executor
    const out = {
      enabled: state.enabled,
      maxParallel: state.maxParallel,
      blocked: state.blocked,
      lastTick: state.lastTick,
      lastError: state.lastError,
      repo: exec?.type === 'orca' ? exec.repo : '',
      reviewer: exec?.type === 'orca' ? exec.reviewer : '',
      rows: [],
      rounds: {},
      error: '',
      readAt: '',
    }
    for (const line of Object.values(state.prs)) {
      if (!line.runId) continue
      if (line.automation && line.automation !== record.id) continue
      out.rounds[line.runId] = { repo: line.repo, number: line.number, round: line.round, verdict: line.verdict || '', items: line.items || 0, stage: line.stage || '' }
    }
    if (!out.repo) return out
    const parents = parentsOf(workspace, record.id)
    /* Two automations can dispatch to the same repository (code audit, design
       review, SRI). A PR belongs to the automation that filed its parent issue;
       the panel must not show a sibling automation's PRs. The repo-wide fallback
       ("show all orca PRs when nothing has been filed yet") is only safe when
       this automation is the sole one on the repository. */
    const repoWatch = watched(workspace).get(out.repo)
    const soleAutomation = (repoWatch?.automations.length || 0) <= 1
    try {
      const pulls = (await github.openPulls(out.repo)).filter((pr) => contract.currentState(pr))
      /* Which pull requests this panel draws. A PR the loop already has a line for is
         ours by definition — its body needs no `orca-meta`: a PR the server's spawner
         opened from an issue carries only the review template, and filtering on the
         meta's parent made a round that was plainly running invisible. Otherwise the
         parent the PR names decides, and a repository whose parents this automation
         filed none of yet shows all of its orca PRs. */
      const mine = pulls
        .filter((pr) => {
          const id = prId(out.repo, pr.number)
          const line = state.prs[id]
          const parent = contract.readMeta(pr.body || '').parent
          const owner = automationOfParent(workspace, parent)
          if (owner) return owner === record.id
          if (line?.automation) return line.automation === record.id
          return !parents.size && soleAutomation
        })
        .slice(0, PANEL_ROWS)
      for (const pr of mine) {
        const id = prId(out.repo, pr.number)
        const line = state.prs[id] || {}
        const comments = await github.comments(out.repo, pr.number).catch(() => null)
        const reviews = comments ? contract.markers(comments, 'review').length : null
        const label = contract.currentState(pr)
        out.rows.push({
          repo: out.repo,
          number: pr.number,
          key: contract.prKey(pr),
          title: String(pr.title || ''),
          url: String(pr.html_url || ''),
          label,
          stage: label ? label.replace('orca:', '') : '',
          /* the round under way or next for a PR waiting on Entity, the last one posted otherwise */
          round:
            reviews === null
              ? line.round || null
              : [STATES.reviewing, STATES['needs-review']].includes(label)
                ? reviews + 1
                : Math.max(reviews, 1),
          maxRounds: MAX_ROUNDS,
          note: line.note || '',
          runId: line.runId || '',
          running: [...inflight.values()].some((row) => row.id === id),
          paused: line.paused === true,
          updated: String(pr.updated_at || ''),
          /* the worktree a person can open to test the same head by hand */
          worktree: line.worktree && fs.existsSync(line.worktree) ? line.worktree : worktreeOf(out.repo, pr.number, contract.prKey(pr)),
          orca: line.orca === true,
        })
      }
      out.readAt = new Date(now()).toISOString()
    } catch (error) {
      out.error = String(error?.message || error).slice(0, 300)
    }
    return out
  }

  /** `automations.reviewLoopSet { workspace, enabled?, maxParallel? }` — the switch. */
  async function set({ workspace, enabled, maxParallel } = {}) {
    const next = await withLock(workspace, () => {
      const state = readState(workspace)
      if (enabled !== undefined) state.enabled = enabled === true
      if (maxParallel !== undefined) {
        const n = Math.round(Number(maxParallel))
        if (!Number.isInteger(n) || n < 1 || n > MAX_PARALLEL) throw refusal(`At most ${MAX_PARALLEL} reviews at once, at least 1.`, 'invalid')
        state.maxParallel = n
      }
      if (!state.enabled) state.blocked = ''
      saveState(workspace, state)
      return state
    })
    changed(workspace)
    if (next.enabled) {
      const soon = setTimeout(() => void tick(workspace), 50)
      soon.unref?.()
    }
    return { enabled: next.enabled, maxParallel: next.maxParallel }
  }

  /**
   * `automations.reviewAct { workspace, automation, repo, number, action }` — one PR:
   * `review` (now, ignoring the queue), `rereview` (the same head again, forced),
   * `unlock` (back to needs-review), `pause` / `resume` (the loop skips it).
   */
  async function act({ workspace, repo, number, action } = {}) {
    const n = Number(number)
    if (!Number.isInteger(n) || n <= 0) throw refusal('That is not a pull request number.', 'invalid')
    if (!watched(workspace).has(String(repo || ''))) throw refusal(`${repo} is not reviewed by any automation in this workspace.`, 'invalid')
    const id = prId(repo, n)
    if (action === 'pause' || action === 'resume') {
      await note(workspace, id, { repo, number: n, paused: action === 'pause' })
      return { status: action === 'pause' ? 'paused' : 'resumed' }
    }
    if (action === 'unlock') {
      await github.setState(repo, n, STATES['needs-review'])
      await note(workspace, id, { repo, number: n, stage: 'requeued', note: 'unlocked by hand — back to needs review' })
      return { status: 'unlocked' }
    }
    if (action === 'review' || action === 'rereview') {
      const answer = await startRound(workspace, repo, n, { manual: true, force: action === 'rereview' })
      if (answer.status !== 'started') throw refusal(`Not started — ${answer.note}.`, answer.status)
      return answer
    }
    throw refusal('That is not a review action.', 'invalid')
  }

  /**
   * The review half of Properties → Dispatch's Check: GitHub can be written as the
   * signed-in login, and no other review loop answers on this machine.
   */
  /** A PR's review worktree, when one exists on this machine; '' otherwise. */
  function worktreeOf(repo, number, key) {
    try {
      const dir = worktrees.pathOf(repo, number, key)
      return fs.existsSync(path.join(dir, '.git')) ? dir : ''
    } catch {
      return ''
    }
  }

  /** The worktree of one PR the panel lists, for Open worktree — refused unless it is one of Entity's. */
  function openable({ workspace, repo, number, key } = {}) {
    if (!watched(workspace).has(String(repo || ''))) throw refusal(`${repo} is not reviewed by any automation in this workspace.`, 'invalid')
    const line = readState(workspace).prs[prId(String(repo), Number(number))] || {}
    const dir = line.worktree && fs.existsSync(line.worktree) ? line.worktree : worktreeOf(String(repo), Number(number), String(key || ''))
    const ours = dir && (worktrees.reviewable ? worktrees.reviewable(dir) : worktrees.owns(dir))
    if (!ours) throw refusal('This pull request has no review worktree on this machine yet — it is made on its first round.', 'not_found')
    return dir
  }

  async function readiness({ workspace, automation, repo: given, checkout: givenCheckout } = {}) {
    const record = automations.read({ workspace }).automations.find((row) => row.id === String(automation || ''))
    const repo = String(given ?? record?.dispatch?.executor?.repo ?? '')
    const checkout = String(givenCheckout ?? record?.dispatch?.executor?.checkout ?? '').trim()
    const rows = []
    /* the person's checkout: review worktrees are made from it (ENTITY-112) */
    if (checkout && repo && worktrees.localClone) {
      try {
        const top = await worktrees.localClone(repo, checkout)
        if (worktrees.orcaReady) await worktrees.orcaReady(top)
        rows.push({ id: 'checkout', ok: true, label: 'Local repository', detail: `${top} · in Orca · origin ${repo} — review worktrees are Orca worktrees of it` })
      } catch (error) {
        rows.push({ id: 'checkout', ok: false, label: 'Local repository', detail: String(error?.message || error).slice(0, 200) })
      }
    } else if (repo) {
      rows.push({ id: 'checkout', ok: false, label: 'Local repository', detail: 'none picked — pick the Orca repository of this project, so reviews run in Orca worktrees with your .env' })
    }
    if (!repo) rows.push({ id: 'github', ok: false, label: 'GitHub', detail: 'name the repository first' })
    else {
      try {
        const [user, found] = await Promise.all([github.user(), github.repo(repo)])
        const can = found?.permissions && (found.permissions.push || found.permissions.triage || found.permissions.maintain || found.permissions.admin)
        rows.push({
          id: 'github',
          ok: Boolean(can),
          label: 'GitHub',
          detail: can ? `as ${user?.login || 'the signed-in login'} · can label and comment on ${repo}` : `${user?.login || 'this login'} cannot label ${repo} — it needs triage or write access`,
        })
      } catch (error) {
        /* A private repository answers 404 to a login that cannot see it: name the
           login and the one place to pick another (ENTITY-112). */
        const login = error?.status === 404 ? (await github.user().catch(() => null))?.login : ''
        rows.push({
          id: 'github',
          ok: false,
          label: 'GitHub',
          detail: login
            ? `${login} cannot see ${repo} — pick a login that can in Connectors → GitHub CLI → Use for Entity`
            : String(error?.message || error).slice(0, 200),
        })
      }
    }
    const other = await otherLoop()
    rows.push({
      id: 'loop',
      ok: !other,
      label: other ? 'Another review loop' : 'No other review loop',
      detail: other ? `${other} — pause it there, or two loops claim the same PR` : `nothing answers on ${localBoard.replace(/^https?:\/\//, '') || 'this machine'}`,
    })
    return { rows }
  }

  return { start, stop, tick, status, set, act, readiness, openable, cleanup, onRunEvent, settled, startRound, finishRound }
}

module.exports = { createReviewLoop, reviewRule, FILE, TICK_MS }
