/**
 * A team is a thread with a leader, members, a check command and a round cap.
 *
 *   <ws>/teams/<threadId>/team.json      who is on the team
 *                         plan.json      what the leader said it would do
 *                         verdict.json   what the check said
 *                         .token         the leader's own secret on /mcp
 *
 * Beside `chats/` and outside the repo: a plan is a working note nobody should
 * commit, and a token must never sit in a tracked file. Everything that is a
 * rule rather than a file is a pure function, so it is testable without a
 * profile.
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const ROLES = ['worker', 'evaluator', 'both']
const MAX_MEMBERS = 4
const MAX_ROUNDS = 3
/* The chat turn's own deadline. The brief's arithmetic is what makes the cap
   mean something: two dispatches per round have to fit in one turn. */
const TURN_MINUTES = 90

const TEAM_ID = /^[a-z0-9][a-z0-9_-]{0,80}$/i

function dirOf(record, threadId) {
  const id = String(threadId || '')
  if (!TEAM_ID.test(id)) throw new Error('That is not a thread id.')
  return path.join(record.path, 'teams', id)
}

const teamFile = (record, threadId) => path.join(dirOf(record, threadId), 'team.json')
const planFile = (record, threadId) => path.join(dirOf(record, threadId), 'plan.json')
const verdictFile = (record, threadId) => path.join(dirOf(record, threadId), 'verdict.json')
const tokenFile = (record, threadId) => path.join(dirOf(record, threadId), '.token')

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
  return data
}

function clampRounds(value) {
  if (value === undefined || value === null || value === '') return MAX_ROUNDS
  const number = Math.round(Number(value))
  return Number.isFinite(number) ? Math.min(MAX_ROUNDS, Math.max(1, number)) : MAX_ROUNDS
}

/**
 * What a team is allowed to be, in one place: the dialog, the create call and
 * the leader's tools all answer to this.
 *
 * The blinding rule is the one with teeth. An evaluator that runs the same
 * harness and model as every worker is the same opinion twice, so a "pass" from
 * it says nothing about the work — it says the author still agrees with itself.
 */
function normaliseTeam(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const leader = String(source.leader || '').trim()
  if (!leader) throw new Error('A team needs a leader — the entity that runs the turn.')
  const members = (Array.isArray(source.members) ? source.members : []).map((member) => ({
    name: String(member?.name || '').trim(),
    role: String(member?.role || '').trim(),
    harness: String(member?.harness || '').trim(),
    model: String(member?.model || '').trim(),
  }))
  if (!members.length) throw new Error('A team needs at least one member.')
  if (members.length > MAX_MEMBERS) {
    throw new Error(`A team is at most ${MAX_MEMBERS} members; this one has ${members.length}.`)
  }
  if (members.length === 1 && members[0].name === leader) {
    throw new Error('A team of one is a single thread.')
  }
  const seen = new Set()
  for (const member of members) {
    if (!ROLES.includes(member.role)) {
      throw new Error(`“${member.name}” has an unknown role: ${member.role || 'none'}.`)
    }
    if (seen.has(member.name)) throw new Error(`“${member.name}” is on the team twice.`)
    seen.add(member.name)
  }
  const workers = members.filter((member) => member.role === 'worker')
  for (const member of members) {
    if (member.role === 'worker' || !workers.length) continue
    const same = workers.every(
      (worker) => worker.harness === member.harness && worker.model === member.model,
    )
    if (same) {
      throw new Error(
        `“${member.name}” runs the same model as every worker — same model, same opinion.`,
      )
    }
  }
  /* The check is the leader's to name — a test command is one kind of check,
     not the definition — so an empty one is allowed and the plan fills it in. */
  const check = String(source.check || '').trim()
  return {
    leader,
    members,
    check,
    rounds: clampRounds(source.rounds),
    issue: String(source.issue || '').trim(),
  }
}

const writeTeam = (record, threadId, team) => writeJson(teamFile(record, threadId), team)
const readTeam = (record, threadId) => readJson(teamFile(record, threadId))
const writePlan = (record, threadId, plan) => writeJson(planFile(record, threadId), plan)
const readPlan = (record, threadId) => readJson(planFile(record, threadId))
const writeVerdict = (record, threadId, verdict) =>
  writeJson(verdictFile(record, threadId), verdict)
const readVerdict = (record, threadId) => readJson(verdictFile(record, threadId))

function ensureToken(record, threadId) {
  const file = tokenFile(record, threadId)
  try {
    const existing = fs.readFileSync(file, 'utf8').trim()
    if (existing) return existing
  } catch {
    /* not written yet */
  }
  const token = crypto.randomBytes(24).toString('hex')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${token}\n`, { encoding: 'utf8', mode: 0o600 })
  try {
    fs.chmodSync(file, 0o600)
  } catch {
    /* platforms without POSIX modes */
  }
  return token
}

function checkToken(record, threadId, token) {
  let stored = ''
  try {
    stored = fs.readFileSync(tokenFile(record, threadId), 'utf8').trim()
  } catch {
    return false
  }
  return Boolean(stored) && stored === String(token || '').trim()
}

const namesOf = (team) => team.members.map((member) => member.name)

const asNames = (who) => (Array.isArray(who) ? who.map(String) : [String(who || '')])

/**
 * The plan a leader writes before it dispatches anyone, refused while it still
 * cannot fit. A plan is the only place the turn's arithmetic is visible, so the
 * refusal names it: steps over rounds, and the minutes a turn already has.
 */
function validatePlan(raw, team) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const steps = Array.isArray(source.steps) ? source.steps : []
  if (!steps.length) throw new Error('A plan needs at least one step.')
  if (steps.length > team.rounds * 2) {
    throw new Error(
      `${steps.length} steps over ${team.rounds} rounds, and a turn is ${TURN_MINUTES} min — at most two dispatches per round.`,
    )
  }
  const declared =
    source.rounds === undefined || source.rounds === null ? 0 : Number(source.rounds)
  if (declared && (!Number.isInteger(declared) || declared < 1 || declared > team.rounds)) {
    throw new Error(
      `This plan declares ${source.rounds} rounds; the team allows ${team.rounds}.`,
    )
  }
  const names = new Set(namesOf(team))
  const normalised = steps.map((step, index) => {
    const round = Number(step?.round)
    if (!Number.isInteger(round) || round < 1 || round > team.rounds) {
      throw new Error(`Step ${index + 1} is not in round 1..${team.rounds}.`)
    }
    const who = asNames(step?.who)
    if (!who[0] || who.some((name) => !names.has(name))) {
      throw new Error(
        `Step ${index + 1} names someone who is not on the team: ${namesOf(team).join(', ')}.`,
      )
    }
    const job = String(step?.job || '').trim()
    if (!job) throw new Error(`Step ${index + 1} has no job.`)
    return {
      round,
      parallel: Boolean(step?.parallel),
      who: Array.isArray(step?.who) ? who : who[0],
      role: String(step?.role || '').trim(),
      job,
    }
  })
  return {
    issue: String(source.issue || team.issue || '').trim(),
    intent: String(source.intent || '').trim(),
    check: String(source.check || team.check || '').trim(),
    rounds: declared || Math.max(...normalised.map((step) => step.round)),
    steps: normalised,
    escalate: String(source.escalate || '').trim(),
  }
}

/**
 * The end of a turn, and the only claim about whether it worked.
 *
 * A verdict without a check that ran is an opinion, and a "pass" without the
 * pasted output is the self-assessment the brief tells the leader to distrust,
 * so both are refused here rather than read later as if they meant something.
 */
function verdictOf(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const check = source.check && typeof source.check === 'object' ? source.check : null
  if (!check || check.ran !== true || check.cmd === undefined || check.exit === undefined) {
    throw new Error('A verdict needs the check that ran: {cmd, exit, ran: true}.')
  }
  const pass = source.pass === true
  const evidence = String(source.evidence || '').trim()
  const fails = (Array.isArray(source.fails) ? source.fails : []).map((fail) => ({
    where: String(fail?.where || '').trim(),
    why: String(fail?.why || '').trim(),
    fix: String(fail?.fix || '').trim(),
  }))
  if (pass && !evidence) {
    throw new Error('A passing verdict pastes what the check printed as `evidence`.')
  }
  if (!pass && !fails.length) {
    throw new Error('A failing verdict lists at least one {where, why, fix}.')
  }
  return {
    pass,
    check: { cmd: String(check.cmd).trim(), exit: Number(check.exit), ran: true },
    ...(fails.length ? { fails } : {}),
    evidence,
    next: String(source.next || '').trim(),
  }
}

/**
 * The leader's half of the system prompt: the roster, the cap, and what this
 * turn is for.
 *
 * A team turn is one of two shapes. Without an approved plan it is the planning
 * turn: the leader writes the plan and stops, because a person reads and edits
 * it first. With one, it is the execution turn: the steps on disk are the steps
 * to dispatch, and rewriting them would undo the person's approval.
 */
function brief(
  team,
  { threadId = '', planPath = '', verdictPath = '', plan = null, verdict = null } = {},
) {
  const minutes = Math.max(1, Math.floor(TURN_MINUTES / (team.rounds * 2)))
  return [
    '## Your team',
    '',
    `You are **${team.leader}**, the leader of this team on thread ${threadId}. **You do not do`,
    'the work yourself.** Every step belongs to a teammate; yours are the plan, the',
    'dispatch, the judgement and the verdict. A turn where you edited the files or ran',
    'the check yourself was a turn without a team — nobody was asked anything.',
    '',
    ...team.members.map(
      (member) =>
        `- ${member.name} · ${member.role} · ${member.harness || 'inherited'} · ${member.model || 'default'}`,
    ),
    '',
    ...(team.check ? [`Check: \`${team.check}\``] : []),
    `Rounds: at most ${team.rounds}. ${team.rounds} rounds × 2 dispatches in ${TURN_MINUTES} minutes ⇒ ≤${minutes} min per dispatch.`,
    `Plan: \`${planPath}\``,
    `Verdict: \`${verdictPath}\``,
    '',
    /* An approved plan with no verdict is the run. A finished one is history:
       the next request in this thread plans again. */
    ...(plan?.approvedAt && !verdict ? executionRules(plan) : planningRules(team)),
    'No committing, no pushing, no merging: the turn ends with a verdict, not a',
    'publish.',
  ].join('\n')
}

/**
 * The plan Entity writes itself, from the person's sentence and the roster.
 *
 * A team thread's first turn must produce a plan the person can read and edit,
 * and waiting on a model to cooperate is a dialog that sometimes never appears.
 * One step per member is the smallest honest plan: every teammate is asked the
 * same thing, which is exactly what "one job each" means. The person edits the
 * jobs; the leader executes them.
 */
function draftPlan(team, request) {
  const job = String(request || '').trim()
  const steps = team.members.map((member) => ({
    round: 1,
    parallel: true,
    who: member.name,
    role: member.role,
    job:
      member.role === 'evaluator'
        ? `Check the work against this request: ${job}`
        : member.role === 'both'
          ? `Do this, then check your own work: ${job}`
          : job,
  }))
  return {
    issue: team.issue,
    intent: job.slice(0, 200),
    check: team.check,
    /* the cap counts dispatches, and this plan dispatches once per member */
    rounds: Math.max(1, Math.ceil(steps.length / 2)),
    steps,
    escalate: '',
    draftedBy: 'entity',
  }
}

/** The planning turn: write the plan and stop. Nothing is dispatched yet. */
function planningRules(team) {
  return [
    `**This turn writes the plan. It dispatches nobody.** Call \`team_plan\` with the`,
    `rounds, who does which job and the check that will decide it, then say what the`,
    `plan is and stop. A person reads it, edits it if it is wrong, and approves it;`,
    `only the next turn runs it. Do not open a file, run a command or ask a teammate`,
    `on this turn — the plan is the whole deliverable. At most ${team.rounds * 2} steps`,
    'over the rounds the team allows.',
  ]
}

/** The approved turn: run the steps on disk, exactly as the person approved them. */
function executionRules(plan) {
  return [
    '**The person has approved this plan. Execute it as written:**',
    '',
    ...(plan.intent ? [`Intent: ${plan.intent}`, ''] : []),
    ...plan.steps.map(
      (step) =>
        `- round ${step.round}${step.parallel ? ' (parallel)' : ''} · ${asNames(step.who).join(' + ')}: ${step.job}`,
    ),
    '',
    'Do not rewrite the plan — `team_plan` refuses a plan that is already approved.',
    'Dispatch each step with one `ask_teammate` call; calls in one message run in',
    'parallel, and that is the only parallelism switch there is. Judge the work by the',
    'answer it returned and by the check, never by the member\'s own assessment, and',
    'finish with `team_verdict`.',
  ]
}

module.exports = {
  ROLES,
  MAX_MEMBERS,
  MAX_ROUNDS,
  TURN_MINUTES,
  dirOf,
  teamFile,
  planFile,
  verdictFile,
  tokenFile,
  normaliseTeam,
  draftPlan,
  writeTeam,
  readTeam,
  writePlan,
  readPlan,
  writeVerdict,
  readVerdict,
  ensureToken,
  checkToken,
  validatePlan,
  verdictOf,
  brief,
}
