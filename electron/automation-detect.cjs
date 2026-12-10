/**
 * Is this automation's work **code**? (ENTITY-105) — read from facts, suggested,
 * and confirmed once by a person in Properties → Dispatch. A model never guesses
 * it at dispatch time: two audit runs of one commit rated the same repository
 * differently, and "where the items go" cannot depend on which run you asked.
 *
 * Five signals, checked in this order, each answered as a fact the page prints:
 *
 *   1  the report's items block names a `repo`            (written by the run itself)
 *   2  the prompt mentions `@orca:<project>`               → Orca's path → origin
 *   3  the prompt names an absolute path in a git work tree → origin
 *   4  the entity's `dir` is a git work tree               → origin
 *   5  the items carry `path:line` locations               (a count, never decisive)
 *
 * Any of 1–4 resolving to a GitHub origin suggests **Code**, with the repository
 * prefilled; otherwise **General**, and orca-board is not offered at all. The
 * suggestion is never applied: `dispatch.kind` is the person's answer.
 *
 * Every git call has a timeout and a missing `git` or `orca` is a signal that
 * says so, never a crash — this laptop may have neither.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')
const entities = require('./entity-store.cjs')
const { locatedCount } = require('./automation-items.cjs')

const GIT_TIMEOUT_MS = 5_000
/* a prompt names a handful of paths at most; a pasted log is not a list of repos */
const MAX_PATHS = 5

/** `git -C <dir> <args>` → stdout, or a rejection with a short sentence. */
function gitIn(dir, args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', dir, ...args], { timeout: GIT_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      if (error) {
        reject(new Error(error.code === 'ENOENT' ? 'git is not installed on this machine' : 'not a git work tree'))
        return
      }
      resolve(String(stdout || '').trim())
    })
  })
}

/** `owner/name` from a GitHub remote, in any of the shapes git writes it. */
function githubRepoOf(origin) {
  const value = String(origin || '').trim()
  const match =
    /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(value) ||
    /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(value)
  return match ? `${match[1]}/${match[2]}` : ''
}

/** Absolute paths a prompt names: `/home/…`, `~/…`, `C:\…`, `C:/…`. */
function pathsIn(prompt) {
  const found = []
  const re = /(?:^|[\s"'`(])((?:[A-Za-z]:[\\/]|~[\\/]|\/)[^\s"'`()<>,;]+)/g
  let match
  while ((match = re.exec(String(prompt || ''))) && found.length < MAX_PATHS * 4) {
    const raw = match[1].replace(/[.:]+$/, '')
    if (raw.length < 3 || raw.startsWith('//')) continue
    found.push(raw)
  }
  return [...new Set(found)].slice(0, MAX_PATHS)
}

const expand = (value) => (value.startsWith('~') ? path.join(os.homedir(), value.slice(2)) : value)

/** `@orca:<project>` heads in a prompt, by project name. */
const orcaProjectsIn = (prompt) =>
  [...new Set([...String(prompt || '').matchAll(/@@?orca:([A-Za-z0-9_.-]+)/g)].map((m) => m[1].replace(/[.]+$/, '')))].filter(Boolean).slice(0, MAX_PATHS)

function createDetector({ git = gitIn, orca = null, exists = (dir) => fs.existsSync(dir) } = {}) {
  /** The GitHub repository a directory is a work tree of, or the reason it is not. */
  async function originOf(dir) {
    if (!dir || !exists(dir)) return { ok: false, detail: 'does not exist on this machine' }
    try {
      const inside = await git(dir, ['rev-parse', '--is-inside-work-tree'])
      if (inside !== 'true') return { ok: false, detail: 'not a git work tree' }
    } catch (error) {
      return { ok: false, detail: error.message }
    }
    let origin = ''
    try {
      origin = await git(dir, ['remote', 'get-url', 'origin'])
    } catch {
      return { ok: false, detail: 'a git work tree with no origin' }
    }
    const repo = githubRepoOf(origin)
    return repo ? { ok: true, repo, detail: `origin github.com/${repo}` } : { ok: false, detail: 'its origin is not on GitHub' }
  }

  /** The Orca connector's project list, or `null` when it cannot be asked here. */
  async function orcaRepos() {
    const source = orca || (() => {
      const mention = require('./connectors/orca/mention.cjs')
      return mention.repos()
    })
    try {
      return await source()
    } catch (error) {
      return { error: String(error?.message || error).slice(0, 160) }
    }
  }

  /**
   * The signals for one record, plus what they suggest.
   * `items` is the latest run's read (`itemsOfRun`), or `null` when nothing ran.
   */
  async function detect({ workspace, record, items = null } = {}) {
    const signals = []
    let repo = ''
    const take = (found) => {
      if (found?.ok && !repo) repo = found.repo
    }

    /* 1 — the run said it */
    const named = items?.state === 'items' || items?.state === 'empty' ? items.repo : ''
    signals.push({
      n: 1,
      label: 'the report names a repository',
      ok: Boolean(named),
      detail: named ? `entity-items.repo ${named}` : items ? 'the items block names no repo' : 'no report read yet',
    })
    if (named) take({ ok: true, repo: named })

    /* 2 — `@orca:<project>` */
    const projects = orcaProjectsIn(record?.prompt)
    if (!projects.length) {
      signals.push({ n: 2, label: 'the prompt mentions @orca:', ok: false, detail: 'no @orca: mention' })
    } else {
      const list = await orcaRepos()
      if (!Array.isArray(list)) {
        signals.push({ n: 2, label: `@orca:${projects[0]}`, ok: false, detail: list?.error || 'Orca could not be asked' })
      } else {
        for (const project of projects) {
          const wanted = project.toLowerCase()
          const hit =
            list.find((entry) => String(entry.displayName || '').toLowerCase() === wanted) ||
            list.find((entry) => path.basename(String(entry.path || '')).toLowerCase() === wanted)
          const found = hit ? await originOf(String(hit.path)) : { ok: false, detail: 'Orca does not know this project' }
          signals.push({ n: 2, label: `@orca:${project}`, ok: found.ok, detail: found.detail })
          take(found)
        }
      }
    }

    /* 3 — absolute paths in the prompt */
    const paths = pathsIn(record?.prompt)
    if (!paths.length) {
      signals.push({ n: 3, label: 'the prompt names a path', ok: false, detail: 'no absolute path' })
    } else {
      for (const raw of paths) {
        const found = await originOf(expand(raw))
        signals.push({ n: 3, label: raw, ok: found.ok, detail: found.detail })
        take(found)
      }
    }

    /* 4 — the entity's own directory */
    let dir = ''
    try {
      const entity = entities.read(workspace, record?.entity)
      dir = entity ? entities.resolveDir(entity) : ''
    } catch {
      dir = ''
    }
    const own = dir ? await originOf(dir) : { ok: false, detail: 'the entity has no working directory here' }
    signals.push({ n: 4, label: `${record?.entity || 'the entity'}'s dir`, ok: own.ok, detail: own.detail })
    take(own)

    /* 5 — locations: a count beside the others, never the deciding fact */
    const located = locatedCount(items?.items)
    const total = items?.items?.length || 0
    signals.push({
      n: 5,
      label: 'items carry path:line',
      ok: located > 0,
      detail: total ? `${located} of ${total} items` : 'no items read yet',
    })

    return { suggest: repo ? 'code' : 'general', repo, signals }
  }

  return { detect, originOf }
}

module.exports = { createDetector, githubRepoOf, pathsIn, orcaProjectsIn }
