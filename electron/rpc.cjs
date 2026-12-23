/**
 * One call table for both transports.
 *
 * The Electron main process exposes it over `ipcMain.handle('entity:call')`; the
 * Vite dev server exposes the same table at `POST /__entity/call`. The renderer
 * therefore has exactly one client shape whether it runs in a window or a tab
 * (see src/composables/localBridge.js).
 *
 * Every call and every streamed run event carries `workspace`, so a run from the
 * workspace you just switched away from cannot be painted into the new one.
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const localData = require('./local-data.cjs')
const mentionRef = require('./mention-ref.cjs')
const workspaces = require('./workspace-store.cjs')
const entities = require('./entity-store.cjs')
const chats = require('./chat-store.cjs')
const projectStore = require('./project-store.cjs')
const sessions = require('./session-store.cjs')
const mcpStore = require('./mcp-store.cjs')
const mcpTools = require('./mcp-tools.cjs')
const mcpInterpret = require('./mcp-interpret.cjs')
const mcpServer = require('./mcp-server.cjs')
const auth = require('./auth-store.cjs')
const artifacts = require('./artifact-store.cjs')
const automationDashboard = require('./automation-dashboard.cjs')
const harnesses = require('./harness-store.cjs')
const harnessInstall = require('./harness-install.cjs')
const integrations = require('./integrations-store.cjs')
const connectorStore = require('./connector-store.cjs')
const newsStore = require('./news-store.cjs')
const newsSources = require('./news-sources.cjs')
const rsshub = require('./rsshub.cjs')
const goalsStore = require('./goals-store.cjs')
const automationsStore = require('./automations-store.cjs')
const goalBrief = require('./goal-brief.cjs')
const goalChat = require('./goal-chat.cjs')
const connectorAsk = require('./connector-ask.cjs')
const goalSources = require('./sentence-sources.cjs')
const goalDraft = require('./goal-draft.cjs')
const accountStore = require('./oauth-accounts.cjs')
const oauthSecrets = require('./oauth-secrets.cjs')
const connectorTokens = require('./connector-tokens.cjs')
const connectorRegistry = require('./connectors/registry.cjs')
const turnTimeout = require('./turn-timeout-store.cjs')
const machineScan = require('./machine-scan.cjs')
const remoteRunner = require('./remote-runner.cjs')
const platform = require('./platform-core.cjs')
const pendingClones = require('./pending-clone.cjs')
const pendingWrites = require('./pending-write.cjs')
const { tilde } = require('./frontmatter.cjs')
const audit = require('./platform-audit.cjs')
const remoteSync = require('./remote-sync.cjs')
const threadMetadata = require('./thread-metadata.cjs')
const usage = require('./usage.cjs')
const learning = require('./learn.cjs')
const memoryTidy = require('./memory-tidy.cjs')
const suggestions = require('./suggest.cjs')
const enhancement = require('./enhance.cjs')
const backups = require('./backup-store.cjs')
const transfer = require('./transfer-store.cjs')
const retention = require('./retention-store.cjs')
const artifactRetention = require('./artifact-retention-store.cjs')
const voice = require('./voice.cjs')
const { createUpdateStore } = require('./update-store.cjs')
const { createTerminal } = require('./terminal-store.cjs')
const { createRunner } = require('./runner-local.cjs')
const { createScheduler } = require('./automation-scheduler.cjs')
const { createRunDeleter } = require('./automation-runs.cjs')
const { createDispatcher } = require('./automation-dispatch.cjs')
const { createReviewLoop } = require('./review-loop.cjs')
const { createOutbox } = require('./automation-outbox.cjs')
const { createSharedRuns } = require('./automation-shared.cjs')
const automationAccess = require('./automation-access.cjs')
const { createAutomationRuntime } = require('./automation-runtime.cjs')
const runtimeGrants = require('./runtime-grants.cjs')

/**
 * The skills.sh boards, as URLs. One entry per board the page offers; a name
 * that is not here is refused rather than fetched, so the renderer cannot ask
 * this process to GET an address it chose.
 */
const BOARD_URLS = {
  all: 'https://www.skills.sh/',
  trending: 'https://www.skills.sh/trending',
  hot: 'https://www.skills.sh/hot',
}
const BOARD_TIMEOUT_MS = 20_000

const slug = (value, max = 40) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max) || 'goal'

/** `ui-improvement-3-audit-the-surfaces.html` — a shelf is read as a list, and a
    brief is a page: markdown was offered beside it and nobody opened the file. */
function briefName(goal, task) {
  const n = Number(task?.seq) > 0 ? task.seq : 1
  const title = slug(task?.title, 28) || 'brief'
  return `${slug(goal?.title)}-${n}-${title}.html`
}

/** The goal's own document: no task number, because it is the whole plan. */
function goalBriefName(goal) {
  return `${slug(goal?.title)}-brief.html`
}

/**
 * The context a document is written against — the same bounded digest the
 * planner read: the `@orca:` project's tree and docs, plus the composer's
 * attachments. A brief written without it can only restate the task title, which
 * is why the first version read like a description of an audit.
 *
 * The reads the goal's own words ask for ride along, for the same reason the
 * planner gets them: a document is where a figure is finally quoted, so a brief
 * written without the channel's rows would either invent one or call "unknown"
 * data the plan was built on.
 */
async function goalContextFor(goal, limit = 40_000, workspace = '') {
  let digest = ''
  try {
    digest = String(await goalDraft.digest(goal?.sentence, goal?.context))
  } catch {
    /* a digest that failed is a document written thin, not a spent turn lost */
    digest = ''
  }
  let reads = { text: '' }
  try {
    reads = await goalSources.read({ workspace, sentence: goal?.sentence, limit: 20_000 })
  } catch {
    /* a source that threw read nothing; the brief says nothing about it */
    reads = { text: '' }
  }
  const combined = [
    digest,
    reads.text ? `The reads the goal asks for:\n${reads.text}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  return combined.slice(0, limit)
}

/**
 * The OS Trash only exists in the desktop shell. In the Vite server (plain Node)
 * `require('electron')` is not the Electron API, so the pass falls back to the
 * workspace's own `.trash` folder and the card says which one it used.
 */
function systemTrash() {
  try {
    const electron = require('electron')
    const shell = electron && electron.shell
    if (shell && typeof shell.trashItem === 'function') {
      return (file) => shell.trashItem(file)
    }
  } catch {
    /* no Electron shell in this build */
  }
  return null
}

/** `platform.call` returns an envelope; a handler throws, so the bridge can read
 *  the refusal's `code` (`invalid`, `not_found`, `denied`). */
function platformData(fn, args) {
  const result = platform.call(fn, args)
  if (!result.ok) {
    const failure = new Error(result.error)
    failure.code = result.code
    throw failure
  }
  return result.data
}

function createRpc({
  emit = () => {},
  reveal = null,
  openPath = null,
  openExternal = null,
  openInEditor = null,
  chooseDirectory = null,
  identity = null,
  /* A terminal is a shell on the host that runs this process. That is the point
     in the desktop app and on the dev server, and it is a remote-code-execution
     hole in the shared server, so it is opt-in and off unless asked for. */
  terminal = false,
  /* True only where a LAN server may stand in for the dev server — the desktop
     app, which owns a built renderer *and* this call table. Off in the shared
     server on purpose: a second listener there would answer the whole table with
     no login, which is the one hole the server build exists to close. It only
     hands the table over (`registry.attachAll`); the event stream is `broadcast`'s
     job (`registry.fanoutAll`), because that is where the window's frames already
     go. */
  lan = false,
  /* True when this process *is* the sync host (`server/index.cjs`). The shelf's
     sweep can be assigned to that host, and it is the only executor that never
     waits for a person, so it is the only one whose idle switch means nothing. */
  host = false,
  /* The main process owns the updater because it is the only place a timer and
     `app.isPackaged` mean anything. The dev server and the shared server get the
     inert one, so the page falls back to its `dev` state instead of inventing a
     version to install. */
  update = createUpdateStore(),
} = {}) {
  /* The scheduler hears every runner event so it can settle the runs it started
     from their own exit line; the window hears them exactly as before. */
  let scheduler = null
  let dispatcher = null
  let outbox = null
  let sharedRuns = null
  let reviewLoop = null
  let automationRuntime = null
  const runner = createRunner({
    emit: (event) => {
      emit(event)
      scheduler?.onRunEvent(event)
      /* an executor run settles its dispatch line; an automation run that opted
         in dispatches its report on its own (ENTITY-105) */
      dispatcher?.onRunEvent(event)
      /* a Post to Threads run writes its draft to the Outbox; the record's own
         `post.mode: 'auto'` is the one thing that publishes it unclicked (ENTITY-107) */
      outbox?.onRunEvent(event)
      /* a shared automation's run leaves a summary the team can read, and claims
         the pages it wrote on the shared shelf (ENTITY-108) */
      sharedRuns?.onRunEvent(event)
      /* a review round's exit is read and its verdict posted (ENTITY-111) */
      reviewLoop?.onRunEvent(event)
    },
  })
  /* the shared run's summary and the KPI values, written by the process that ran it */
  sharedRuns = createSharedRuns({ runner, emit, host, log: (line) => console.log(`[entity] ${line}`) })
  /* Deleting a run asks the runner whether it is still going and reads its log
     through the runner, so it is built beside it (ENTITY-106). */
  const runDeleter = createRunDeleter({ runner, runtime: () => automationRuntime })
  /* Dispatch reads a run's report and writes YouTrack issues, then hands them to
     an executor through the same runner — so it is built beside it too. */
  dispatcher = createDispatcher({ runner, emit, log: (line) => console.log(`[entity] ${line}`) })
  /* Remote automation runtime orchestrator. */
  automationRuntime = createAutomationRuntime({ emit })

  /* Automations fire here, in the process that owns the runner — the desktop
     app, the dev server and the shared server all build this table, so all three
     tick. One clock per process: `start` retires the previous table scheduler,
     and every timer is unref'd. `ENTITY_SCHEDULER=off` turns it off. The same
     minute pass answers a `/tmp` permission on a server agent: a temp directory
     is not a secret, and nothing else in Entity looks at a dispatch without a
     click. Every other prompt stays a person's, drawn in the panel. */
  scheduler = createScheduler({
    runner,
    emit,
    host,
    onWorkspace: async (workspace) => {
      try {
        await dispatcher.sweepBoard({ workspace })
      } catch (error) {
        console.log(`[entity] dispatch sweep ${workspace}: ${error?.message || error}`)
      }
      /* Pulling a remote target can wait on ssh; it must never hold the local
         clock that is about to fire a catch-up in this same tick. */
      try {
        void automationRuntime.syncTargets({ workspace }).catch((error) => {
          console.log(`[entity] runtime sync ${workspace}: ${error?.message || error}`)
        })
      } catch (error) {
        console.log(`[entity] runtime sync ${workspace}: ${error?.message || error}`)
      }
    },
    log: (line) => console.log(`[entity] ${line}`),
  })
  scheduler.start()

  /* The Outbox reads a run's post and is the automations' only door to
     the Threads connector's publish — a button, or the record's auto setting. */
  outbox = createOutbox({ runner, emit, log: (line) => console.log(`[entity] ${line}`) })
  /* Entity's own review loop for the server's pull requests (ENTITY-111). It needs
     `gh` and `git` on this machine and starts runs here, so it ticks in the desktop
     app and the dev server, never in the shared server build. */
  reviewLoop = createReviewLoop({ runner, emit, log: (line) => console.log(`[entity] ${line}`) })
  if (!host) reviewLoop.start()
  /* A six-hour poll plus a debounce after the watcher reports a local edit.
     `start` is idempotent, so a dev-server reload does not stack timers. */
  remoteSync.start({ emit })
  /* Smart backups are a timer, not a request. It is unref'd, so it never keeps
     the process alive, and `closeAll` clears it before a reload. */
  backups.start({ log: (line) => console.log(`[entity] ${line}`) })
  /* Chat retention is the same shape of timer: one boot tick that catches a
     deadline missed while the app was shut, then a poll. A workspace with no
     `retention.json` is never touched. */
  retention.start({ log: (line) => console.log(`[entity] ${line}`) })
  /* The desktop app has one account in `~/.entity/auth.json`. The server build
     passes the signed-in server user instead, so the same call table writes the
     right owner without a second implementation. */
  const currentUser = () => (typeof identity === 'function' ? identity() : auth.get())
  /* The artifact shelf is the same rule again, applied to files. Its providers
     are wired here because none of them belongs to the store: `referenced` reads
     the live transcripts (so it lives in the chat store, next to them), `trash`
     is a promise only the desktop build can keep, `busy` is the quiet signal a
     desktop can actually see, and `identity` is the account the owner's machine
     claim is matched against. */
  artifactRetention.configure({
    /* The files a live conversation still names — read by the chat store, which
       owns the transcripts and the cache for this question. */
    referenced: chats.referencedArtifacts,
    trash: systemTrash(),
    busy: () => chats.activeCount() + runner.activeCount(),
    identity: () => currentUser(),
    host,
  })
  artifactRetention.start({ log: (line) => console.log(`[entity] ${line}`) })
  /* One shell per panel, owned by this process. Absent in the server build. */
  const terminals = terminal ? createTerminal({ emit }) : null
  const shellOnly = () => {
    if (!terminals) {
      throw new Error('The terminal runs in the desktop app, not in a shared server.')
    }
    return terminals
  }
  /* Threads are private to their account; the server's per-request identity has
     to reach the chat store, not just the call table. */
  chats.setIdentityResolver(() => currentUser())

  /* ── automations: who is asking, and where a shared record fires (ENTITY-108) ──
     The account is the one this process trusts (`currentUser`), and its role is
     read from the workspace's roster — never a name or a role the window sent. */
  const automationActor = (workspace) => {
    let record = null
    try {
      record = workspaces.open(workspace)
    } catch {
      record = null
    }
    const user = currentUser()
    /* On a clone, the roster and the shared server know this person by the account
       the connection signed in with — the same email a push is checked against —
       so that is the email a shared record's owner is stamped with here. */
    let remoteEmail = ''
    if (!host) {
      try {
        remoteEmail = String(remoteSync.status({ id: workspace }).accountEmail || '')
      } catch {
        remoteEmail = ''
      }
    }
    return automationAccess.actorOf(record, remoteEmail ? { ...(user || {}), email: remoteEmail } : user, { host })
  }
  /* a shared record fires on the shared server: here when this process is it,
     else only when this workspace has a connection to one */
  const sharedServerConnected = (workspace) => {
    if (host) return true
    try {
      return remoteSync.status({ id: workspace }).connected === true
    } catch {
      return false
    }
  }
  /**
   * One automation verb: refuse what this account may not do on a shared record,
   * before anything is written, then answer with the list decorated with what the
   * account may do on each row and where each one fires.
   */
  const automationCall = (fn, run) => async (args = {}) => {
    const actor = automationActor(args.workspace)
    if (automationAccess.NEEDS[fn]) {
      let records = []
      try {
        records = automationsStore.read({ workspace: args.workspace }).automations
      } catch {
        /* an unreadable file is the verb's own refusal to give */
      }
      automationAccess.guard(fn, args, { records, actor })
    }
    const answer = await run(args, actor)
    if (!answer || !Array.isArray(answer.automations)) return answer
    return automationAccess.decorate(answer, { actor, host, connected: sharedServerConnected(args.workspace) })
  }

  /** Deploy a newly created/edited machine-bound record in the background; the record is saved first. */
  const deployIfRemote = (workspace, row) => {
    if (!row?.machine || row.scope === 'shared') return
    void automationRuntime
      .deploy({ workspace, alias: row.machine, record: row })
      .then(() =>
        emit({
          kind: 'automations-changed',
          workspace,
          at: new Date().toISOString(),
          data: { id: row.id, outcome: 'runtime' },
        }),
      )
      .catch((error) => {
        const reason = String(error?.message || error).slice(0, 300)
        emit({
          kind: 'automations-changed',
          workspace,
          at: new Date().toISOString(),
          data: { id: row.id, name: row.name, outcome: 'runtime-failed', reason },
        })
      })
  }

  /**
   * A shared definition is executed by its linked local runners: editing the
   * definition must reach the machine runtime too, or the target keeps firing
   * the old prompt/trigger until someone deploys by hand.
   */
  const deployRowAndLinked = (workspace, row, rows) => {
    if (!row) return
    const linked = rows.filter((entry) => entry.sourceId === row.id)
    if (linked.length) for (const entry of linked) deployIfRemote(workspace, entry)
    else deployIfRemote(workspace, row)
  }

  /** Empty the old target's copy when an automation moves to another machine. */
  const syncOldTarget = (workspace, previous, next) => {
    if (!previous?.machine || previous.machine === next?.machine) return
    void automationRuntime.syncDefinitions({ workspace, alias: previous.machine }).catch(() => {
      /* the old target may be offline; a later sync repairs it */
    })
  }

  const handlers = {
    /* The cards a harness proposed on a thread. Reading and dismissing are the
       window's business; **sending** is not here — it is `threads.postProposal` in
       the connector's own call table, reached through the registry, so no path in
       this file names a connector module. */
    /* Dev-only: stage a draft as a harness would, so the card can be exercised
       without spending a model turn. The e2e/smoke packs and a manual check use
       it; nothing in the app calls it. */
    'chat.threadsStage': ({ id, text, source, replyTo, workspace } = {}) =>
      require('./threads-proposals.cjs').propose({
        threadId: String(id || ''),
        workspace: String(workspace || ''),
        text,
        source,
        replyTo,
      }),
    'chat.threadsProposals': ({ id } = {}) =>
      require('./threads-proposals.cjs').listFor(String(id || '')),
    'chat.threadsDismiss': ({ id, proposal } = {}) => ({
      dismissed: require('./threads-proposals.cjs').drop(String(id || ''), String(proposal || '')),
    }),
    'chat.messageStage': ({ id, connector, destination, text, source, workspace } = {}) =>
      require('./message-proposals.cjs').propose({
        threadId: String(id || ''),
        workspace: String(workspace || ''),
        connector,
        destination,
        text,
        source,
      }),
    'chat.messageProposals': ({ id } = {}) =>
      require('./message-proposals.cjs').listFor(String(id || '')),
    'chat.messageDismiss': ({ id, proposal } = {}) => ({
      dismissed: require('./message-proposals.cjs').drop(String(id || ''), String(proposal || '')),
    }),
    /* Every connector's own calls, from the registry: one entry per call name, so
       this table never learns a connector's module path and a connector cannot be
       registered in one place and forgotten in another. The functions require their
       module at call time, which is also what keeps seven dashboards out of startup.
       A name added there is callable here; a name that collides with one below is a
       bug the contract test catches. */
    ...connectorRegistry.calls(),
    /* workspace */
    'workspace.list': () => workspaces.list(),
    'workspace.needsSetup': () => workspaces.needsSetup(),
    'workspace.open': ({ id }) => workspaces.open(id),
    'workspace.create': (args) => {
      const user = currentUser()
      const owner = user
        ? { name: user.name || user.username, email: user.email }
        : args?.owner || null
      const record = workspaces.create({ ...args, owner })
      /* The one source a workspace is given without asking: the app's own release
         notes are what the News page is for, so a new workspace opens on something to
         read instead of an empty state. A source that cannot be written must never
         fail a workspace creation — Settings → News can add it by hand. */
      try {
        newsSources.add({ workspace: record.id, preset: 'entity-releases' })
      } catch {
        /* a source that cannot be added is not a failed workspace */
      }
      return record
    },
    'workspace.update': (args) => workspaces.update(args),
    'workspace.samples': () => workspaces.samples(),
    'workspace.export': (args) => workspaces.exportWorkspace(args),
    'workspace.import': (args) => workspaces.importWorkspace(args),
    'workspace.remove': (args) => workspaces.remove(args),
    'workspace.machines': () => workspaces.machines(),
    'workspace.machineFacts': ({ id }) => workspaces.machineFacts(id),
    'workspace.scanMachine': (args) => machineScan.scanAndSave(args),
    'workspace.forgetMachineFacts': (args) => workspaces.forgetMachineFacts(args),
    'workspace.skills': ({ id }) => workspaces.skills(id),
    'workspace.attachSkill': (args) => workspaces.attachSkill(args),
    'workspace.replaceSkill': (args) => workspaces.replaceSkill(args),
    'workspace.copySkill': (args) => workspaces.copySkill(args),
    'workspace.detachSkill': (args) => workspaces.detachSkill(args),
    'workspace.skillRead': (args) => workspaces.skillRead(args),
    'workspace.mcp': ({ id }) => workspaces.mcp(id),
    'workspace.writeMcp': (args) => workspaces.writeMcp(args),
    'workspace.setMcpEnabled': (args) => workspaces.setMcpEnabled(args),
    'workspace.context': ({ id }) => workspaces.open(id).context || '',
    'workspace.setContext': (args) => workspaces.setContext(args),
    'workspace.setAutoPostCap': (args) => workspaces.setAutoPostCap(args),
    'workspace.claimOwner': (args) => {
      const user = currentUser()
      const owner = user
        ? { name: user.name || user.username, email: user.email }
        : args?.owner || null
      return workspaces.claimOwner({ ...args, owner })
    },
    /* transfer: one file out, one file in. The renderer hands over the bytes it
       picked and never a path, so the only directory this process writes to is
       the one it chose itself. */
    'transfer.send': (args) => transfer.send(args),
    'transfer.inspect': (args) => transfer.inspect(args),
    'transfer.apply': (args) => transfer.apply(args),
    'transfer.place': (args) => transfer.place(args),
    'transfer.connectorSend': (args) => transfer.connectorSend(args),
    'transfer.connectorInspect': (args) => transfer.connectorInspect(args),
    'transfer.connectorInstall': (args) => transfer.connectorInstall(args),
    /* The one path this feature hands back is the file it just wrote, and it is
       named from the directory the store chose — never a path the renderer sent. */
    'transfer.reveal': ({ filename } = {}) => {
      if (typeof reveal !== 'function') {
        throw new Error('Revealing files is not available in this build.')
      }
      const file = transfer.filePath(filename)
      reveal(file)
      return { file }
    },
    'workspace.library': ({ machine } = {}) => localData.scanSkillLibrary({ machine }),
    'skills.names': ({ machine } = {}) => localData.scanSkillNames({ machine }),
    /* project-level skills for a thread's base directory */
    'skills.scanDir': ({ dir } = {}) => localData.scanProjectSkills({ dir }),
    /* the native folder picker; null in a browser-only build */
    'dialog.chooseDirectory': async ({ title } = {}) => {
      if (typeof chooseDirectory !== 'function') {
        throw new Error('Choosing a folder needs the desktop app. Type the path instead.')
      }
      const directory = await chooseDirectory(String(title || 'Choose a folder') || 'Choose a folder')
      return directory ? { canceled: false, directory } : { canceled: true, directory: '' }
    },
    /* Orca project names for the composer's `@` menu; cached in main for a minute.
       The `gated` map rides along because the menu, not the resolver, is where an
       integration that is off stops being offered (see Account → Integrations). */
    /* The composer's kind list comes from the connector catalog — the same table
       the roster renders — so the menu and the page cannot disagree about what a
       mention does. `integrations` stays for the three machine-wide switches
       (they gate a *scope*, not a syntax); a kind with no shipped resolver is
       never in `kinds`, which is why a custom connector has no `@id:` form. */
    'mention.sources': async ({ workspace } = {}) => ({
      ...(await mentionRef.sources()),
      integrations: await integrations.enabled(),
      /* Gated by the catalog *and* by this workspace's installation — an
         uninstalled connector is a row in the Built-in tab, not a syntax. */
      kinds: connectorStore.mentionKinds({ workspace }),
    }),
    /* the worktree a delegated row works in, *now* — the renderer sends the
       run's own record, its ticket key and its cwd, and only a path Orca itself
       returned is ever stat-ed. Read-only, and cached in main like the repo list.

       Asked only while the Orca connector is switched on: a card must not spawn
       a CLI the person turned off to paint a chip they did not ask for, so an
       off switch answers `none` here and the card draws no chip. */
    'mention.worktree': async ({ cwd, ticket, record } = {}) =>
      (await integrations.enabled()).orca
        ? mentionRef.worktreeState({
            cwd: String(cwd || ''),
            ticket: String(ticket || ''),
            record: record || '',
          })
        : { state: 'none' },
    /* what the composer offers while an `@kind:` is being typed */
    'mention.search': ({ workspace, kind, fields, limit, offset, dir }) =>
      mentionRef.search({
        record: workspaces.open(workspace),
        kind: String(kind || ''),
        fields: Array.isArray(fields) ? fields : [],
        limit: Number.isFinite(limit) ? limit : 10,
        offset: Number.isFinite(offset) ? offset : 0,
        dir: String(dir || ''),
        /* `@thread:` offers this workspace's conversations, through the store
           that already enforces who may read them */
        deps: { threads: { list: () => chats.list({ workspace }) } },
      }),
    'workspace.sources': () => localData.skillSources(),
    'workspace.home': () => ({ root: workspaces.ROOT, workspaces: workspaces.WORKSPACES_DIR }),
    'mcp.globals': () => mcpStore.globals(),
    'mcpServer.status': () => mcpServer.status(),
    'mcpServer.save': (args) => mcpServer.save(args),
    'mcpServer.rotate': () => mcpServer.rotate(),
    'mcpServer.test': () => mcpServer.test(),
    'auth.status': () => auth.status(),
    /* The desktop and the dev server answer false; the shared server build
       intercepts this before the call table and answers true. */
    'server.mode': () => ({ server: false }),
    'auth.verify': (args) => auth.verify(args),
    'auth.register': (args) => auth.register(args),
    'auth.adopt': (args) => auth.adopt(args),
    'auth.importLegacy': (args) => auth.importLegacy(args),
    'auth.update': (args) => auth.update(args),
    'auth.setPassword': (args) => auth.setPassword(args),
    'auth.changePassword': (args) => auth.changePassword(args),
    'mcp.tools': (args) => mcpTools.tools(args),
    /* The fallback reader for a paste the deterministic one could not parse.
       One model call, only on a click, and the answer is whitelisted again. */
    'mcp.interpret': (args) => mcpInterpret.interpret(args),
    'harness.list': () => harnesses.list(),
    'harness.models': (args) => harnesses.models(args),
    'harness.resolvePiModel': (args) =>
      harnesses.resolvePiModel(String(args?.model || ''), {
        binaryPath: harnesses.resolvedPath('pi'),
      }),
    'harness.setPath': (args) => harnesses.setPath(args),
    'harness.setEnabled': (args) => harnesses.setEnabled(args),
    /* The wizard's step 2: what this machine has, and the one route by which it
       can install what is missing. The install streams its log through the same
       `emit` the run stream uses, so the dev server and the window both see it
       without a second transport. */
    /* One read for the whole step: what this machine has, and whether an
       install is already running — a view that re-mounted mid-install catches up
       here instead of needing a second transport. */
    'harness.probe': (args) => ({ ...harnesses.probe(args?.platform), install: harnessInstall.state() }),
    'harness.readiness': (args) => harnesses.readiness(args?.id),
    'harness.install': (args) => harnessInstall.run(args, { emit }),
    'harness.install.cancel': (args) => harnessInstall.cancel(args?.id),
    /* The failure screen's one file: the installer this process downloaded and
       kept, opened by the main process so the renderer never names a path. */
    'harness.install.open': async () => {
      const file = harnessInstall.downloaded()
      if (!file) throw new Error('There is no downloaded installer to open.')
      if (typeof openPath !== 'function') {
        throw new Error('Opening files is not available in this build.')
      }
      await openPath(file)
      return { file: tilde(file) }
    },

    /* how long a turn may run and how long it may stay silent: three
       machine-wide numbers, read when a turn starts */
    'turn.status': () => turnTimeout.status(),
    'turn.set': (args) => turnTimeout.set(args),

    /* account → integrations: the machine-wide switches the composer's `@` menu
       reads, plus the one credential that lives in the workspace pool. `list` is
       the switches alone and `probe` is the status line, so the page paints its
       rows before a binary is spawned. */
    'integrations.list': (args) => integrations.list(args),
    'integrations.probe': (args) => integrations.probe(args),
    'integrations.setEnabled': (args) => integrations.setEnabled(args),
    'integrations.saveCredential': (args) => integrations.saveCredential(args),
    'integrations.test': (args) => integrations.test(args),

    /* connectors: one merged list of the three services, this workspace's pool
       and the harness servers on this machine, with the scope on every row. The
       writes go through the store that already owns each field. */
    'connector.list': (args) => connectorStore.list(args),
    /* One connector's shipped mention contract, for its own page. Read-only and
       cheap: the catalog is a literal in this process. */
    'connector.work': ({ id } = {}) => require('./connector-catalog.cjs').workOf(id),
    /* The installable catalog, as both doors list it: the roster's Built-in pane
       and the add sheet's card groups. One table, so a shipped connector cannot
       be missing from one of the two. */
    'connector.catalog': () => require('./connector-catalog.cjs').entries(),
    'connector.add': (args) => connectorStore.add(args),
    'connector.adopt': (args) => connectorStore.adopt(args),
    /* Install / uninstall a catalog entry. A definition only: a `cli` row is done
       at the index, an `mcp` row keeps its binding in `mcp.json`. */
    'connector.install': (args) => connectorStore.install(args),
    'connector.uninstall': (args) => connectorStore.uninstall(args),
    'connector.copy': (args) => connectorStore.copyFromMachine(args),
    /* News: the reader's two read-only calls, and the settings tab's writes.
       `news.read` is the snapshot; `news.probe` answers "does this URL answer?" before
       a source is saved, and it reads nothing and stores nothing. Sources live in
       `news-sources.json`, which News never writes — this table is the only door, and
       the settings tab is the only surface that knocks. */
    'news.read': (args) => newsStore.read(args),
    'news.probe': (args) => newsStore.probe(args),
    /* The document read answers the whole file — sources, instance, read window, the
       presets Add source offers, and the migration count once. Every write answers the
       same document, so a page never keeps a copy it has to guess about. */
    'news.sources.read': (args) => newsSources.read(args),
    'news.sources.add': (args) => newsSources.add(args),
    'news.sources.update': (args) => newsSources.update(args),
    'news.sources.remove': (args) => newsSources.remove(args),
    'news.sources.instance': (args) => newsSources.setInstance(args),
    'news.sources.window': (args) => newsSources.setWindow(args),
    /* The one-way move out of `connectors.json`, exposed so it can be asked for by
       name; `news.sources.read` already runs it, which is why the tab does not call
       this. */
    'news.sources.migrate': (args) => newsSources.migrate(args),
    /* RSSHub's catalogue: the instance's own answer, cached a day. A failure is a
       sentence and a `degraded` flag, never a throw — the Feed URL field is the way
       through, and the picker must not take the page down with it. */
    'news.rsshub.check': (args) => rsshub.check(args),
    'news.rsshub.namespaces': (args) => rsshub.namespaces(args),
    /* The whole registry — 3.1 MB, so one explicit press from the picker rather than
       the cost of opening the dialog. Cached a day as a compact name+count list. */
    'news.rsshub.all': (args) => rsshub.all(args),
    'news.rsshub.routes': (args) => rsshub.routes(args),
    /* The route's preview: the address is built here, on the workspace's instance, and
       handed to the reader's own probe — so the picker's promise and the read it makes
       later are one fetch policy.

       A cold route is the one failure worth a sentence of its own: RSSHub fetches the
       upstream on the first request (21–23 s measured for `/github/repos/…`), then
       serves it from its own cache in under a second. A timeout therefore says what
       happened and what to do, instead of charging the route with being broken. */
    'news.rsshub.probe': async (args) => {
      const built = rsshub.urlFor(args)
      if (!built.url) return { ok: false, detail: built.detail, samples: [], total: 0, samplesLabel: 'items' }
      const answer = await newsStore.probe({ workspace: args?.workspace, url: built.url })
      if (!answer.ok && /timed out after/.test(String(answer.detail))) {
        return {
          ...answer,
          url: built.url,
          detail: `${answer.detail} — an RSSHub route fetches upstream on its first request, so this one may still be cold. Preview it again in a moment; the instance caches the answer once it lands.`,
        }
      }
      return { ...answer, url: built.url }
    },
    /* Goals: one file in the workspace directory, six workspace-scoped verbs.
       `goals.read` answers every open and archived goal; the five writes all
       answer with the whole list, so a page never keeps a copy it has to guess
       about. `goals.tick` is deliberately one task and one boolean — a tick is
       the action the surface exists for, so it must not cost a goal rewrite. */
    'goals.read': (args) => goalsStore.read(args),
    'goals.create': (args) => goalsStore.create(args),
    'goals.update': (args) => goalsStore.update(args),
    'goals.tick': (args) => goalsStore.tick(args),
    /* A task that belongs to no goal lives in the file's top-level `tasks`, and
       has its own four verbs: add, patch, tick, remove. Each answers with the
       whole `{ goals, tasks }`, so every page agrees without a second read. */
    'goals.taskAdd': (args) => goalsStore.taskAdd(args),
    'goals.taskUpdate': (args) => goalsStore.taskUpdate(args),
    'goals.taskTick': (args) => goalsStore.taskTick(args),
    'goals.taskRemove': (args) => goalsStore.taskRemove(args),
    'goals.remove': (args) => goalsStore.remove(args),
    /* The archive page's one verb: the stamp is cleared, nothing was ever gone. */
    'goals.restore': (args) => goalsStore.restore(args),
    /* Delete for ever, from the archive only. The briefs are files on the shelf
       and are a separate opt-in; a brief another goal still links stays. */
    'goals.delete': (args) => {
      const answer = goalsStore.deleteGoal(args)
      const briefs = Array.isArray(answer.briefs) ? answer.briefs : []
      const purge = args?.purgeArtifacts === true
      if (purge) {
        for (const id of briefs) {
          try {
            artifacts.remove({ workspace: args.workspace, id })
          } catch {
            /* the goal is gone; a file that refused is left for the shelf to show */
          }
        }
      }
      return { ...answer, removedBriefs: purge ? briefs.length : 0 }
    },
    /* Automations: one file in the workspace directory, the same shape as goals.
       `read` is the list; the four writes answer with the whole list, so the list,
       the page and the month cannot disagree after a click. `token` is `Copy`: the
       secret is built here, at click time, and never rides on a read. */
    'automations.read': automationCall('automations.read', (args) => automationsStore.read(args)),
    /* the owner is the account this process trusts, never one the window names */
    'automations.create': automationCall('automations.create', (args, actor) => {
      let before = new Set()
      try {
        before = new Set(automationsStore.read({ workspace: args.workspace }).automations.map((row) => row.id))
      } catch {
        before = new Set()
      }
      const answer = automationsStore.create({ ...args, actor: { name: actor.name, email: actor.email } })
      const created = (answer?.automations || []).find((row) => !before.has(row.id))
      deployIfRemote(args.workspace, created)
      return answer
    }),
    /* The page's own edit: prompt, name, entity, model override, output, machine,
       trigger. The dialog still owns "new"; this owns "already exists". */
    'automations.update': automationCall('automations.update', (args, actor) => {
      let previous = null
      try {
        previous = automationsStore.read({ workspace: args.workspace }).automations.find((entry) => entry.id === String(args.id || '')) || null
      } catch {
        previous = null
      }
      const answer = automationsStore.update({ ...args, actor: { name: actor.name, email: actor.email } })
      const rows = answer?.automations || []
      const row = rows.find((entry) => entry.id === String(args.id || ''))
      syncOldTarget(args.workspace, previous, row)
      deployRowAndLinked(args.workspace, row, rows)
      return answer
    }),
    /* A delete is a delete: the record and its token go. The runs it already
       started stay in the entity's own history. */
    'automations.delete': automationCall('automations.delete', (args) => {
      let previous = null
      try {
        previous = automationsStore.read({ workspace: args.workspace }).automations.find((entry) => entry.id === String(args.id || '')) || null
      } catch {
        previous = null
      }
      const answer = automationsStore.remove(args)
      if (previous?.machine) syncOldTarget(args.workspace, previous, null)
      return answer
    }),
    'automations.status': automationCall('automations.status', (args) => {
      const answer = automationsStore.setStatus(args)
      const row = (answer?.automations || []).find((entry) => entry.id === String(args.id || ''))
      deployIfRemote(args.workspace, row)
      return answer
    }),
    /* Enable a workspace definition as a linked local runner on this machine (ENTITY-139). */
    'automations.enableLocal': automationCall('automations.enableLocal', (args, actor) => {
      let before = new Set()
      try {
        before = new Set(automationsStore.read({ workspace: args.workspace }).automations.map((row) => row.id))
      } catch {
        before = new Set()
      }
      const answer = automationsStore.enableLocal({ ...args, actor: { name: actor.name, email: actor.email } })
      const created = (answer?.automations || []).find((row) => !before.has(row.id))
      deployIfRemote(args.workspace, created)
      return answer
    }),
    /* Assign a workspace automation to workspace members (ENTITY-139). */
    'automations.assign': automationCall('automations.assign', (args, actor) =>
      automationsStore.assign({ ...args, actor: { name: actor.name, email: actor.email } }),
    ),
    /* the webhook token is a credential: on a shared record only its owner holds it */
    'automations.rotate': automationCall('automations.rotate', (args) => automationsStore.rotate(args)),
    'automations.token': automationCall('automations.token', (args) => automationsStore.token(args)),
    /* The row's last-run cell, stamped by `Run now` through the one turn path
       (`run.start`). The scheduler writes the same field when it fires, in the
       same write as its own `lastFiring` (`automations-scheduler.cjs`). */
    'automations.ran': automationCall('automations.ran', (args, actor) =>
      automationsStore.ran({
        ...args,
        /* a shared run's summary names who ran it, and where */
        by: { name: actor.name, email: actor.email },
        where: host ? 'server' : 'member',
      }),
    ),
    /* Whether a clock is ticking in this process, and when it last looked — so
       the page can say "a schedule starts one when it fires" and mean it. */
    'automations.schedulerStatus': () => scheduler.status(),
    /* Remote automation runtime: deploy/sync/run on the selected ssh
       host, plus explicit context grants (names only; secrets stay main-process). */
    'automations.runtimeStatus': (args = {}) => automationRuntime.status({ workspace: args.workspace }),
    'automations.runtimeDeploy': async (args = {}) => {
      let record = null
      if (args.id) {
        record = automationsStore.read({ workspace: args.workspace }).automations.find((row) => row.id === args.id) || null
      }
      return automationRuntime.deploy({ workspace: args.workspace, alias: args.alias, record })
    },
    'automations.runtimeSync': (args = {}) => automationRuntime.sync({ workspace: args.workspace, alias: args.alias }),
    'automations.runtimeRemove': (args = {}) => automationRuntime.remove({ workspace: args.workspace, alias: args.alias }),
    'automations.runtimeContext': (args = {}) => ({
      target: String(args.alias || ''),
      grants: runtimeGrants.readGrants(args.workspace, args.alias),
      available: runtimeGrants.available({ workspace: args.workspace }),
    }),
    'automations.setRuntimeGrants': async (args = {}) => {
      const next = runtimeGrants.setGrants({ workspace: args.workspace, alias: args.alias, grants: args.grants })
      try {
        await automationRuntime.syncDefinitions({ workspace: args.workspace, alias: args.alias })
      } catch {
        /* the target may be offline; the next deploy/sync applies the grants */
      }
      return { target: String(args.alias || ''), grants: next, available: runtimeGrants.available({ workspace: args.workspace }) }
    },
    'automations.saveRuntimeSecret': (args = {}) => runtimeGrants.saveSecret({ name: args.name, value: args.value }),
    /* One run of this automation, out of its Runs panel: refused for a run that
       does not name it or is still going; its artifacts only when asked. Both
       answer with the whole list, plus what was removed. */
    'automations.deleteRun': automationCall('automations.deleteRun', (args) => runDeleter.deleteRun(args)),
    'automations.clearFailedRuns': automationCall('automations.clearFailedRuns', (args) => runDeleter.clearFailedRuns(args)),
    /* Dispatch (ENTITY-105 / ENTITY-140). `items` is what each run's report
       carries — the rule behind `Dispatch N`; `detect` reads the facts behind
       Code or General; `dispatchPreview` searches YouTrack read-only for existing
       open matches; `dispatch` reuses those issues and creates a parent only for
       fresh issues (the receipt, idempotent per run + item); `dispatches` is the
       read-only panel, `refresh` reading the issues' State back. */
    'automations.items': (args) => dispatcher.items(args),
    'automations.detect': (args) => dispatcher.detect(args),
    /* Read-only match preview before the Dispatch click: existing / new /
       ambiguous per item, from a project-scoped YouTrack search. */
    'automations.dispatchPreview': (args) => dispatcher.preview(args),
    /* the server half (ssh, the board), then the review half (GitHub, no second loop) */
    'automations.dispatchReadiness': async (args = {}) => {
      const server = await dispatcher.readiness(args)
      const review = await reviewLoop.readiness(args)
      return { rows: [...server.rows, ...review.rows] }
    },
    'automations.reviewLoop': (args) => reviewLoop.status(args),
    /* Local repository choices: the repositories registered in Orca, and whether it
       runs — review worktrees are Orca worktrees of the one picked (ENTITY-112). */
    'automations.orcaRepos': () => require('./review-orca.cjs').createOrcaCli().projects(),
    /* The tracker's projects, for the *Issues go to* picker: read from YouTrack
       through the dispatcher's own client, never typed (ENTITY-105). */
    'automations.trackerProjects': (args = {}) => dispatcher.projects({ workspace: args.workspace }),
    /* GitHub repository choices for a server agent: Orca's repositories on the
       picked host, read over ssh — the field is a picker, never a typed
       `owner/name` (ENTITY-112). `ask: true` is the dialog's *Ask again*. */
    'automations.serverRepos': (args = {}) =>
      require('./review-orca.cjs').remoteProjects({ server: args.server, ask: args.ask === true }),
    'automations.reviewLoopSet': automationCall('automations.reviewLoopSet', (args) => reviewLoop.set(args)),
    'automations.reviewAct': automationCall('automations.reviewAct', (args) => reviewLoop.act(args)),
    /* Open a PR's review worktree in VS Code, to test the same head by hand
       (ENTITY-112). Only a worktree Entity made; the path never comes from the page. */
    'automations.reviewOpen': automationCall('automations.reviewOpen', async (args = {}) => {
      const dir = reviewLoop.openable(args)
      if (args.action === 'folder') {
        if (!openPath) throw new Error('This build cannot open a folder.')
        await openPath(dir)
        return { path: dir, opened: 'folder' }
      }
      if (!openInEditor) throw new Error('This build cannot open an editor.')
      /* its own window: the worktree is a second checkout of the same repository, and
         replacing the window the person has open would take their project away */
      await openInEditor(dir, { newWindow: true })
      return { path: dir, opened: 'editor' }
    }),
    'automations.dispatch': automationCall('automations.dispatch', (args) => dispatcher.dispatch(args)),
    'automations.dispatches': (args) => dispatcher.dispatches(args),
    /* Answer the input dialog an Orca agent is stopped on — a permission prompt on
       the server has no other way in, and a job that waits for ever says nothing
       about why. The terminal and the option are the ones the board listed. */
    'automations.boardAnswer': automationCall('automations.boardAnswer', (args) => dispatcher.boardAnswer(args)),
    /* Post to Threads (ENTITY-107). `postAccounts` is the dialog's picker (which
       accounts can publish, and why the others cannot); `outbox` is the panel and
       the run rows; the three writes are a person's buttons. Publishing reaches
       `publish.cjs` through `automations.publishDraft` and nothing else here — the
       automatic path is the record's own setting, heard on the run's exit. */
    'automations.postAccounts': (args) => ({
      ...outbox.accounts(args),
      ...outbox.destinations(args),
    }),
    'automations.postDestinations': (args) => outbox.destinations(args),
    'automations.outbox': (args) => outbox.outbox(args),
    'automations.postingPlan': (args) => outbox.postingPlan(args),
    'automations.editDraft': automationCall('automations.editDraft', (args) => outbox.editDraft(args)),
    'automations.publishDraft': automationCall('automations.publishDraft', (args) => outbox.publishDraft(args)),
    'automations.discardDraft': automationCall('automations.discardDraft', (args) => outbox.discardDraft(args)),
    /* The GOAL.js runner arrives with its own task; the verb is here so the
       surface has one address for `Refresh` and nothing else may add one. */
    'goals.refresh': (args) => goalsStore.refresh(args),
    /* The planning step: one harness turn over the sentence and the context it
       names (`@orca:` projects are read into the brief). The renderer keeps the
       local split as the "Write the tasks myself" exit. */
    'goals.draft': (args) => goalDraft.draft({ ...args, emit }),
    'goals.revise': (args) => goalDraft.revise({ ...args, emit }),
    /* Talking about the plan on screen: one turn per message, and the answer is a
       reply plus a proposal the person applies. Stored with the goal, not in the
       rail — a plan's conversation belongs to the plan. */
    'goals.chat': (args) => goalChat.chat({ ...args, emit }),
    'goals.chats': (args) => goalsStore.chats(args),
    'goals.chatSave': (args) => goalsStore.saveChats(args),
    /* The connector page's Ask rail: one entity turn over the connector row and
       the read the open tab holds. No thread and no template — the question is
       answered as asked, from that context. It streams its steps through the
       same `emit` the run stream uses, so the rail shows the thinking and the
       answer as they arrive instead of one long skeleton. */
    'connector.ask': (args) => connectorAsk.ask({ ...args, emit }),
    /* The page's clothes: an icon name and a backdrop, plus the one image a
       custom background may need. Read only when the page draws it. */
    /* A task's brief: one harness turn, saved as a real artifact on the shelf and
       linked from the task. It is never written automatically — the turn is the
       click, and a private goal's brief stays on the personal shelf. */
    'goals.brief': async (args) => {
      const { workspace, goalId, taskId, note = '', harness, model, mockup = false } = args || {}
      const goal = goalsStore.read({ workspace }).goals.find((entry) => entry.id === String(goalId || ''))
      if (!goal) throw new Error('That goal is not in this workspace. Nothing was written.')
      const task = goal.tasks.find((entry) => entry.id === String(taskId || ''))
      if (!task) throw new Error('That task is not in this goal. Nothing was written.')
      const answer = await goalBrief.write({
        workspace,
        harness,
        model,
        goal,
        task,
        note,
        /* the goal's own reading level, not the caller's: one plan, one voice */
        level: goal.level,
        mockup: mockup === true,
        context: await goalContextFor(goal, 30_000, workspace),
        emit,
      })
      let artifact = artifacts.saveText({ workspace, name: briefName(goal, task), text: answer.text })
      /* The shelf follows the goal: a private goal's brief must not land in the
         shared `artifacts/` tree, and a workspace goal's brief is for the team. */
      if (goal.privacy === 'workspace') artifact = artifacts.share({ workspace, id: artifact.id })
      /* one format, written here rather than copied from an answer that can only
         ever say the same thing */
      const brief = { id: artifact.id, format: 'html', at: new Date().toISOString() }
      /* One row, one field — not the whole task list from the copy read before
         the turn. Three briefs run at once, and each of them started from a goal
         that had no links yet; writing the list back whole meant the last turn
         home erased the other two. */
      const next = goalsStore.briefTask({ workspace, id: goal.id, task: task.id, brief })
      return { ...next, artifact, taskId: task.id }
    },
    /* The goal brief: ONE turn for the whole plan, saved as an artifact and linked
       from the goal. It is the document that elaborates step 2 — the problem, the
       changes, the plan, the decisions, and the mockup when the work is visual —
       and it lands before any per-task brief, because it is what makes the plan
       legible. Rewriting it allocates a new file; the old one stays on the shelf. */
    'goals.briefGoal': async (args) => {
      const { workspace, goalId, note = '', harness, model } = args || {}
      const goal = goalsStore.read({ workspace }).goals.find((entry) => entry.id === String(goalId || ''))
      if (!goal) throw new Error('That goal is not in this workspace. Nothing was written.')
      if (!Array.isArray(goal.tasks) || !goal.tasks.length) {
        throw new Error('This goal has no tasks, so there is no plan to write up. Nothing was written.')
      }
      const answer = await goalBrief.writeGoal({
        workspace,
        harness,
        model,
        goal,
        note,
        level: goal.level,
        context: await goalContextFor(goal, 40_000, workspace),
        emit,
      })
      let artifact = artifacts.saveText({ workspace, name: goalBriefName(goal), text: answer.text })
      if (goal.privacy === 'workspace') artifact = artifacts.share({ workspace, id: artifact.id })
      const next = goalsStore.update({
        workspace,
        id: goal.id,
        brief: { id: artifact.id, format: 'html', at: new Date().toISOString() },
      })
      return { ...next, artifact }
    },
    /* Linking one that already exists is free: no turn, just a reference. An
       empty id unlinks; the file itself is never deleted from here. */
    'goals.briefLink': (args) => {
      const { workspace, goalId, taskId, id } = args || {}
      const goal = goalsStore.read({ workspace }).goals.find((entry) => entry.id === String(goalId || ''))
      if (!goal) throw new Error('That goal is not in this workspace. Nothing was changed.')
      const task = goal.tasks.find((entry) => entry.id === String(taskId || ''))
      if (!task) throw new Error('That task is not in this goal. Nothing was changed.')
      let brief = null
      if (id) {
        const meta = artifacts.read({ workspace, id })
        const ext = String(meta.ext || '').toLowerCase()
        /* A brief is a page. A `.md` on the shelf is a document the preview can
           only show as source, so a link to one is refused before it is written
           rather than recorded as a second format. */
        if (ext !== '.html') {
          throw new Error('A brief is an HTML page, and that file is not one. Nothing was linked.')
        }
        brief = { id: meta.id, format: 'html', at: new Date().toISOString() }
      }
      const next = goalsStore.briefTask({ workspace, id: goal.id, task: task.id, brief })
      return { ...next, taskId: task.id }
    },
    /* A task's detail: the same turn as its brief, saved as its own artifact and
       linked from the row. It is never written on create — the turn is the click,
       and a private goal's plan stays on the personal shelf.

       The prompt is the brief's, unchanged. A plan and a brief answer the same
       question in the same five sections; a second instruction string would be two
       documents that drift the first time one is edited. */
    'goals.detail': async (args) => {
      const { workspace, goalId = '', taskId, brief = '', harness, model } = args || {}
      const document = goalsStore.read({ workspace })
      const goal = goalId ? document.goals.find((entry) => entry.id === String(goalId)) : null
      if (goalId && !goal) throw new Error('That goal is not in this workspace. Nothing was written.')
      /* A row can stand alone — every task added from the Tasks strip does — and its
         artifact is still written from the brief and the row. The goal is what the
         page reads, not what it requires. */
      const task = goal
        ? goal.tasks.find((entry) => entry.id === String(taskId || ''))
        : document.tasks.find((entry) => entry.id === String(taskId || ''))
      if (!task) {
        throw new Error(
          goal
            ? 'That task is not in this goal. Nothing was written.'
            : 'That task is not in this workspace. Nothing was written.',
        )
      }
      /* A `@` in the brief is a mention, and a mention is a read: `@orca:project`
         is digested exactly as the planner digests the goal's own sentence, so the
         composer's mention menu is a promise this turn keeps. No mention is no
         context (`digest` answers '' rather than an empty heading). */
      const context = [
        goal ? await goalContextFor(goal, 30_000, workspace) : '',
        await goalDraft.digest(brief, []),
      ]
        .filter(Boolean)
        .join('\n\n')
      const answer = await goalBrief.write({
        workspace,
        harness,
        model,
        goal: goal || null,
        task,
        /* the brief is what the person asked for, in their own words */
        note: brief,
        /* a row's artifact is the work itself, not a brief about the work */
        deliverable: true,
        level: goal?.level || '',
        context,
        emit,
      })
      const name = goal ? briefName(goal, task) : `${slug(task.title)}-detail.html`
      let artifact = artifacts.saveText({ workspace, name, text: answer.text })
      /* The shelf follows the goal, exactly as a brief's does; a row that stands
         alone has no goal to follow, so its plan stays on the personal shelf. */
      if (goal?.privacy === 'workspace') artifact = artifacts.share({ workspace, id: artifact.id })
      const detail = {
        /* the brief this artifact answered, kept as a snapshot: the row's brief can
           be rewritten afterwards without rewriting what this page was made from */
        note: brief,
        /* who planned it: the row's owner, and the planner as the fallback — the
           same two names a task brief attributes itself to */
        by: task.entity || goal?.plannedBy || '',
        harness: answer.harness,
        at: new Date().toISOString(),
        brief: { id: artifact.id, format: 'html' },
      }
      /* One row, one field — not the whole list from the copy read before the turn:
         two plans land at once and the last one home would erase the other. */
      /* the artifact and the brief in one write: a page without its instruction is
         a document nobody can ask a second question about */
      const next = goal
        ? goalsStore.detailTask({ workspace, id: goal.id, task: task.id, detail, briefText: brief })
        : goalsStore.taskUpdate({ workspace, id: task.id, detail, briefText: brief })
      return { ...next, artifact, taskId: task.id, detail }
    },
    'goals.image': (args) => goalsStore.image(args),
    'goals.imageSave': (args) => goalsStore.saveImage(args),
    'connector.remove': async (args) => {
      const answer = connectorStore.remove(args)
      /* An uninstalled connector takes its accounts with it. The removal above
         already threw if the row was not this workspace's, so reaching here means
         the row is gone. */
      const id = args?.id
      if (id) {
        try {
          accountStore.forget(id)
          oauthSecrets.forgetConnector(id)
        } catch {
          /* the row is already gone; a stale account file must not undo that */
        }
      }
      return answer
    },

    /* OAuth accounts: one row per connected mailbox, on this machine only.
       `connect` is the real loopback consent round-trip, and it needs the one
       capability only a local build has — opening the system browser. The shared
       server passes no `openExternal`, so there the flow refuses honestly instead
       of starting a listener nobody can reach. */
    'connector.accounts': () => accountStore.list(),
    'connector.account.remove': (args) => {
      const answer = accountStore.remove(args)
      /* The row and its token leave together; a token with no row is an orphan. */
      try {
        oauthSecrets.forgetToken({ connector: args?.connector, localpart: args?.account })
      } catch {
        /* the row is already gone */
      }
      return answer
    },
    'connector.account.test': (args) => accountStore.test(args),
    'connector.account.connect': (args) => accountStore.connect({ ...args, openExternal }),
    /* The door a paste-once provider opens: a token minted in the service's own
       dashboard, verified against its identity read before anything is written. */
    'connector.account.adopt': (args) => accountStore.adopt(args),
    /* The access tiers a connector offers, and the one this workspace chose. A
       page reads this to draw the selector; changing it writes the connector's
       index row, so the choice travels with the workspace. */
    'connector.account.tiers': (args) => accountStore.tierChoices(args?.connector, args?.workspace),
    'connector.account.setTier': (args) => connectorStore.setTier(args),

    /* The OAuth client itself. `status` is the only read the renderer gets, and it
       reports a hint — never the id or the secret. */
    'connector.oauth.status': (args) => oauthSecrets.status(args),
    /* The provider's own name: the card's button and copy must not say "Google"
       on an X page. */
    'connector.oauth.label': (args) => oauthSecrets.labelOf(args?.provider),
    /* Which provider a connector authenticates against. The table lives in
       `oauth-providers.cjs`; the renderer must not re-derive it from an id. */
    'connector.oauth.provider': (args) =>
      require('./oauth-providers.cjs').providerOf(args?.connector),
    'connector.oauth.setClient': (args) => {
      const answer = oauthSecrets.setClient(args)
      /* A refresh token issued to the previous client id is dead anyway. */
      oauthSecrets.forgetProvider(args?.provider || 'google')
      return answer
    },
    'connector.oauth.clearClient': (args) => oauthSecrets.clearClient(args),
    /* A downloaded `credentials.json` instead of two typed values: read it for the
       confirmation line, then store it through the same `setClient` the form uses.
       Neither entry returns the secret — `previewClientFile` returns a mask. */
    'connector.oauth.clientFile': (args) => oauthSecrets.previewClientFile(args),
    'connector.oauth.setClientFile': (args) => {
      const answer = oauthSecrets.setClientFromFile(args)
      oauthSecrets.forgetProvider(args?.provider || 'google')
      return answer
    },

    /* A paste-once API key (`credential: 'token'`), beside the OAuth client verbs
       and just as closed: `status` answers `{ configured, hint }` with four
       characters and no verb returns the key itself. `test` and `save` both verify
       upstream FIRST — a key that cannot read this workspace is never written. */
    'connector.token.status': (args) => connectorTokens.statusOf(args?.connector),
    'connector.token.test': (args) => connectorTokens.test(args),
    'connector.token.save': (args) => connectorTokens.save(args),
    'connector.token.forget': (args) => connectorTokens.forget(args?.connector),
    /* The workspace state a token connector needs beside its key: not a secret, so
       it is a plain read and a plain write on the connector's index row. */
    'connector.fields': (args) => connectorStore.fieldsOf(args),
    'connector.setFields': (args) => connectorStore.setFields(args),

    /* Tailscale's five verbs (`tailscale.status`, `.start`, `.stop`, `.serve`,
       `.open`) arrive with the registry spread above, like every other connector's:
       they are declared in `connectors/tailscale/connector.cjs`, and this file names
       no connector module path. What they change is a web server this app owns —
       never the daemon, and never a path, an argv or a token from the renderer. */

    /* workspace artifacts: files beside the entities and chats */
    'artifact.list': (args) => artifacts.list(args),
    'artifact.share': (args) => artifacts.share(args),
    /* Take back the files nobody shared. Opening the shelf is the natural moment:
       it is where the person would notice them, and the tree heals without a
       migration pass that has to run before every other read. */
    'artifact.adopt': (args) => artifacts.adoptUnclaimed(workspaces.open(args.workspace)),
    'artifact.unshare': (args) => artifacts.unshare(args),
    'artifact.read': (args) => artifacts.read(args),
    /* a `.dashboard` file, checked and joined to its sibling dashboards (ENTITY-108) */
    'artifact.dashboard': (args) => automationDashboard.dashboardOfArtifact(args),
    'artifact.download': (args) => artifacts.download(args),
    'artifact.upload': (args) => artifacts.upload(args),
    'artifact.saveText': (args) => artifacts.saveText(args),
    'artifact.writeText': (args) => artifacts.writeText(args),
    'artifact.remove': (args) => artifacts.remove(args),
    /* settings → Artifacts → Erase all: one scope per button (`shared`,
       `personal`, `all`), answered with what was actually removed. */
    'artifact.eraseAll': (args) => artifacts.eraseAll(args),
    'artifact.root': (args) => artifacts.rootPath(args),
    'artifact.reveal': (args) => {
      const found = artifacts.locate(args)
      if (typeof reveal !== 'function') throw new Error('Revealing files is not available in this build.')
      reveal(found.file)
      return found
    },
    /**
     * Open an artifact the way its extension allows: the file manager, VS Code,
     * or whatever the OS opens `.html` / `.pdf` with. The renderer names an id
     * and a verb, never a path or a command, and the verb is checked against
     * the server's own capability list rather than trusted.
     */
    'artifact.open': async ({ workspace, id, how = 'reveal' } = {}) => {
      const found = artifacts.locate({ workspace, id })
      const allowed = found.meta.capabilities || []
      if (!allowed.includes(how)) {
        throw new Error(
          how === 'editor'
            ? 'This file is not text, so there is nothing to open in an editor.'
            : how === 'browser'
              ? 'That file has no rendered page to open in a browser.'
              : `This build cannot open an artifact that way (${how}).`,
        )
      }
      if (how === 'reveal') {
        if (typeof reveal !== 'function') {
          throw new Error('Revealing files is not available in this build.')
        }
        reveal(found.file)
        return { ...found.meta, how }
      }
      if (how === 'editor') {
        if (typeof openInEditor !== 'function') {
          throw new Error('Opening an editor is not available in this build.')
        }
        await openInEditor(found.file)
        return { ...found.meta, how }
      }
      /* A browser-open goes through the OS handler, so a multi-file HTML
         artifact keeps resolving its sibling files and assets. */
      if (typeof openPath !== 'function') {
        throw new Error('Opening files is not available in this build.')
      }
      await openPath(found.file)
      return { ...found.meta, how }
    },

    /* workspace backups: snapshots, retention and restore-as-a-copy */
    'backup.status': () => backups.status(),
    'backup.setMode': ({ id, mode } = {}) => backups.setMode({ id, mode }),
    'backup.setDirectory': ({ id, directory } = {}) => backups.setDirectory({ id, directory }),
    'backup.chooseFolder': async ({ id } = {}) => {
      if (typeof chooseDirectory !== 'function') {
        throw new Error(
          'The folder picker is only available in the desktop app. Type the path instead.',
        )
      }
      const directory = await chooseDirectory()
      if (!directory) return { canceled: true }
      return { canceled: false, entry: await backups.setDirectory({ id, directory }) }
    },
    'backup.run': ({ id } = {}) => backups.runNow(id),
    'backup.restore': ({ id, name } = {}) => backups.restore({ id, name }),
    'backup.remove': ({ id, name } = {}) => backups.removeSnapshot({ id, name }),
    'backup.reveal': ({ id, name } = {}) => backups.openFolder({ id, name, openPath }),

    /* auto-update: one updater in the main process, read and written here */
    'update.state': () => update.state(),
    'update.check': (args) => update.check(args),
    'update.download': () => update.download(),
    'update.install': () => update.install(),
    'update.setSettings': (patch) => update.setSettings(patch),

    /* thread metadata: links and paths mentioned in a conversation */
    'thread.metadata': (args) => threadMetadata.inspect(args),
    'thread.pathAction': async ({ workspace, id, path: target, action } = {}) => {
      /* Re-derive first: the renderer may only act on a path this thread
         actually mentions, not on one it made up. */
      const metadata = threadMetadata.inspect({ workspace, id })
      return threadMetadata.performPathAction(metadata, {
        target,
        action,
        handlers: { reveal, openPath, openInEditor },
      })
    },
    'link.open': ({ url } = {}) => threadMetadata.openLink(url, openExternal),

    /* entity files */
    'entity.list': ({ workspace }) => entities.list(workspace),
    'entity.read': ({ workspace, name }) => entities.read(workspace, name),
    'entity.write': ({ entity }) => entities.write(entity),
    'entity.scaffold': (args) => entities.scaffold(args),
    'entity.duplicate': (args) => entities.duplicate(args),
    'entity.clone': (args) => entities.cloneTo(args),
    'entity.remove': (args) => entities.remove(args),
    /* Whether this entity's memory is loaded into its turns. A person's switch in
       the entity page rail, so it is a plain write and never a consent card: it
       changes what the brief quotes, not what the entity is told to do. */
    'entity.setMemory': ({ workspace, name, enabled } = {}) =>
      entities.setMemory({ workspace, name, enabled: Boolean(enabled) }),
    /* A cross-workspace copy proposed by a pinned run waits in the run's own
       workspace. The window is the person's own process, so approval can read
       the source again and compare the hash the run recorded. */
    'clone.pending': ({ workspace }) => pendingClones.read(workspaces.open(workspace)),
    'clone.approve': ({ workspace, id } = {}) => {
      const record = workspaces.open(workspace)
      const request = pendingClones.read(record)
      if (!request) throw new Error('There is no pending copy in this workspace.')
      if (id && request.id !== id) {
        throw new Error('That copy request is no longer current. Ask again.')
      }
      const sourceRecord = workspaces.open(request.from)
      const targetRecord = workspaces.open(request.to)
      const sourceFile = entities.locate({ workspace: request.from, name: request.name })
      platform.within(sourceRecord, sourceFile)
      const sha256 = crypto
        .createHash('sha256')
        .update(fs.readFileSync(sourceFile))
        .digest('hex')
      if (sha256 !== request.sha256) {
        pendingClones.clear(record, request.id)
        throw new Error('The source entity changed since the request. Ask the run to prepare it again.')
      }
      const copy = entities.cloneTo({
        from: request.from,
        to: request.to,
        name: request.name,
        nextName: request.nextName || '',
        shape: request.mark?.shape || '',
        color: request.mark?.color || '',
        mood: request.mark?.mood || '',
      })
      pendingClones.clear(record, request.id)
      audit.append(targetRecord, {
        actor: 'user',
        verb: 'entity.clone',
        target: copy.name,
        from: request.from,
        bytes: Buffer.byteLength(copy.instructions || ''),
      })
      return copy
    },
    'clone.dismiss': ({ workspace, id } = {}) => {
      const record = workspaces.open(workspace)
      return { dismissed: pendingClones.clear(record, id) }
    },

    /* An instruction rewrite or a new entity a run proposed. `pending` carries
       metadata only — the bodies and the brief are read by `proposal`, when a
       card is actually on screen. */
    'write.pending': ({ workspace }) => {
      const request = pendingWrites.read(workspaces.open(workspace))
      if (!request) return null
      const { id, at, kind, name, requestedBy, bytes, previousBytes, stamp } = request
      /* the card names the file it will write, so the row carries the path */
      const file = entities.list(workspace).find((row) => row.name === name)
      const displayPath = file?.displayPath || tilde(entities.locate({ workspace, name }))
      return { id, at, kind, name, requestedBy, bytes, previousBytes, stamp, displayPath }
    },
    'write.proposal': ({ workspace, id } = {}) => {
      const request = pendingWrites.read(workspaces.open(workspace))
      if (!request) throw new Error('There is no pending write in this workspace.')
      if (id && request.id !== id) throw new Error('That write request is no longer current. Ask again.')
      /* The window renders a kind it knows and refuses the rest, rather than
         guessing what a newer producer meant. */
      if (request.kind === 'create') {
        const { harness, model, description, shape, color, mood, dir, body } = request
        return { id: request.id, kind: 'create', name: request.name, harness, model, description, shape, color, mood, dir, body }
      }
      if (request.kind !== 'write') throw new Error('That request is not one this window can show.')
      return {
        id: request.id,
        kind: 'write',
        name: request.name,
        previousBody: request.previousBody,
        body: request.body,
        stamp: request.stamp,
      }
    },
    'write.approve': ({ workspace, id } = {}) => {
      const record = workspaces.open(workspace)
      const request = pendingWrites.read(record)
      if (!request) throw new Error('There is no pending write in this workspace.')
      if (id && request.id !== id) throw new Error('That write request is no longer current. Ask again.')
      /* The window is nobody's run, so this takes the direct path; a create is
         checked again (`the name is taken now` is a conflict, not an overwrite)
         and a rewrite carries the stamp the proposal was read at. */
      const result =
        request.kind === 'create'
          ? platform.call('entity.create', {
              workspace,
              name: request.name,
              spec: {
                harness: request.harness,
                model: request.model,
                description: request.description,
                shape: request.shape,
                color: request.color,
                mood: request.mood,
                dir: request.dir,
                body: request.body,
              },
            })
          : platform.call('entity.setInstructions', {
              workspace,
              name: request.name,
              body: request.body,
              expect: request.stamp,
            })
      if (!result.ok) {
        const failure = new Error(result.error)
        failure.code = result.code
        throw failure
      }
      pendingWrites.clear(record, request.id)
      return result.data
    },
    'write.dismiss': ({ workspace, id } = {}) => {
      const record = workspaces.open(workspace)
      return { dismissed: pendingWrites.clear(record, id) }
    },

    'entity.learn': (args) => learning.review(args),
    'entity.learnApply': (args) => learning.apply(args),
    'entity.reveal': ({ workspace, name }) => {
      const file = entities.locate({ workspace, name })
      if (typeof reveal !== 'function') throw new Error('Revealing files is not available in this build.')
      reveal(file)
      return { file }
    },

    /* The entity's own notes, one fact per line. `add` is not a consent path:
       memory is the entity's own notes, not a standing prompt, so only
       instructions get a card. `forget` is the one exception on the write side of
       memory, and `memory-store` archives the line before removing it. */
    'memory.list': ({ workspace, name }) => platformData('memory.list', { workspace, name }),
    'memory.add': ({ workspace, name, fact, source }) =>
      platformData('memory.add', { workspace, name, fact, source }),
    'memory.forget': ({ workspace, name, fact }) =>
      platformData('memory.forget', { workspace, name, fact }),
    /* The panel's "tidy up now" is a person's click, so it may write without a
       card — but it still runs the one-shot review first and lands the proposal
       through `apply`, which re-reads the index and refuses if it moved. */
    'memory.tidy': async ({ workspace, name, chats } = {}) => {
      const proposal = await memoryTidy.review({ workspace, name, scope: { chats } })
      return memoryTidy.apply({ workspace, name, ...proposal })
    },

    /* The renderer never sends a path: the main process knows where its own ssh
       config is, so a page can only reveal that one file. */
    'fleet.reveal': () => {
      const { configPath } = localData.readSshHosts()
      if (typeof reveal !== 'function') {
        throw new Error('Revealing files is not available in this build.')
      }
      if (!configPath) throw new Error('No ~/.ssh/config to reveal.')
      reveal(configPath)
      return { file: configPath }
    },

    /* conversations */
    /* The first history read of a workspace also starts one background sweep of
       transcripts written before the mention digest (`compactLegacySoon`): the
       rail is the point at which somebody is using this workspace, and those
       files are read again on every launch until they are rewritten. It returns
       before any of that work happens. */
    /* Projects (ENTITY-114): one folder per piece of work. Every read and
       write goes through the store; the renderer never names a filesystem path
       it may delete or overwrite. The coordinator conversation is created on
       first read so the project rail always opens on one. */
    'project.list': (args) => projectStore.list(args),
    'project.read': (args) => {
      const data = projectStore.read(args)
      if (data.project.coordinator && data.project.status === 'active') {
        try {
          chats.ensureCoordinator({ workspace: args.workspace, project: data.project.slug, emit })
        } catch {
          /* a missing/deleted coordinator entity stays a visible problem on the page, not a failed read */
        }
      }
      return data
    },
    'project.create': (args) => {
      const data = projectStore.create(args)
      if (data.project.coordinator) {
        try {
          chats.ensureCoordinator({ workspace: args.workspace, project: data.project.slug, emit })
        } catch {
          /* the project is saved even when a coordinator thread cannot start */
        }
      }
      return data
    },
    'project.update': (args) => {
      const data = projectStore.update(args)
      if (data.project.coordinator && data.project.status === 'active' && args?.patch?.coordinator !== undefined) {
        try {
          chats.ensureCoordinator({ workspace: args.workspace, project: data.project.slug, emit })
        } catch {
          /* readable project remains; the rail says the coordinator is missing */
        }
      }
      return data
    },
    'project.setInstructions': (args) => projectStore.setInstructions(args),
    'project.remove': (args) => {
      /* Remove the threads first: a thread still answering refuses the whole
         delete before any automation or folder has been touched. */
      const threads = chats.removeByProject({ workspace: args.workspace, project: args.slug })
      const owned = automationsStore.read({ workspace: args.workspace }).automations.filter(
        (row) => row.project === args.slug,
      )
      const runs = owned.map((row) => row.lastRun?.runId).filter(Boolean)
      for (const row of owned) {
        try { automationsStore.remove({ workspace: args.workspace, id: row.id }) } catch { /* already gone */ }
      }
      /* Project-owned automations may be executing on a machine runtime too:
         removing the local row without syncing would leave the host firing it. */
      const aliases = new Set(owned.map((row) => row.machine).filter(Boolean))
      for (const alias of aliases) {
        void automationRuntime.syncDefinitions({ workspace: args.workspace, alias }).catch(() => {
          /* the target may be offline; the scheduler reconcile catches up */
        })
      }
      const removed = projectStore.remove({ ...args, removeRuns: runs })
      return { ...removed, threads: threads.removed, automations: owned.length, keptArtifacts: true }
    },
    'project.context.addFile': (args) => projectStore.addFile(args),
    'project.context.linkFolder': (args) => projectStore.linkFolder(args),
    'project.context.unlink': (args) => projectStore.unlinkContext(args),
    'project.memory.add': (args) => projectStore.memoryAdd(args),
    'project.memory.forget': (args) => projectStore.memoryForget(args),
    'project.pinArtifact': (args) => projectStore.update({
      workspace: args.workspace,
      slug: args.slug,
      patch: { pinnedArtifact: args.id !== undefined ? args.id : args.pinnedArtifact || '' },
    }),
    'chat.list': ({ workspace }) => {
      const rows = chats.list({ workspace })
      chats.compactLegacySoon({ workspace })
      return rows
    },
    'chat.read': ({ workspace, id }) => chats.read({ workspace, id }),
    /* a team thread's roster, plan and verdict — read, never cached */
    'chat.team': (args) => chats.teamState(args),
    /* the person's approval: the stamp that makes the next turn the run */
    'chat.teamPlan': (args) => chats.approveTeamPlan(args),
    /* the person talking to the team, not to the thread: a teammate's session
       or the lead's inbox */
    'chat.teamTell': (args) => chats.teamTell(args),
    'chat.create': (args) => chats.create({ ...args, emit }),
    'chat.update': (args) => chats.update(args),
    'chat.rename': (args) => chats.rename(args),
    'chat.pin': (args) => chats.pin(args),
    /* One reversible verb, two spellings: archiving and restoring are the same
       write, and the row menu reads better than `archived: false`. */
    'chat.archive': (args) => chats.archive({ ...args, archived: true }),
    'chat.restore': (args) => chats.archive({ ...args, archived: false }),
    'chat.tags': (args) => chats.tags(args),
    'chat.send': (args) => chats.send({ ...args, emit }),
    'chat.remove': (args) => chats.remove(args),
    /* The one button that empties the whole history, from settings → Chats. It
       is a call of its own so the destructive write stays one verb with one
       answer (`{ removed, bytes }`), not a loop in the renderer. */
    'chat.eraseAll': (args) => chats.eraseAll(args),
    /* retention: one rule per workspace, a forecast, and the pass itself */
    'chat.retention': (args) => retention.analyse(args),
    /* Saves as you change it: the answer is the whole card again, so the
       forecast under the field is always the one the new number produces. */
    'chat.setRetention': (args) => {
      retention.save(args)
      return retention.analyse(args)
    },
    'chat.runRetention': (args) => retention.run(args),
    /* the shelf's own rule: the same three calls, on files instead of threads */
    'artifact.retention': (args) => artifactRetention.analyse(args),
    'artifact.setRetention': (args) => {
      artifactRetention.save(args)
      return artifactRetention.analyse(args)
    },
    'artifact.runRetention': (args) => artifactRetention.run(args),
    'chat.cancel': (args) => chats.cancel(args),
    /* the plan gate's one answer: `run` starts the held runs, `cancel` starts
       nothing. A held turn is in memory, so a stale window gets `none` and the
       card stays as it was. */
    'chat.delegate': (args) => chats.decideHold(args),
    /* The classifier again, for a held plan whose instruction was edited. A
       read: the hold is untouched, nothing is written to the thread. */
    'chat.replan': (args) => chats.replan(args),
    'chat.suggest': (args) => suggestions.suggest(args),
    /* A rewrite, not a turn: no chat write, no counter, nothing sent. */
    'chat.enhance': (args) => enhancement.enhance(args),

    /* spend and activity, folded from the thread files */
    'usage.summary': (args) => usage.summary(args),

    /* voice mode: which local transcriber this machine has, and one take. The
       renderer sends audio only — never a path or a command. */
    'voice.status': () => voice.status(),
    'voice.transcribe': (args) => voice.transcribe(args || {}),

    /* the chat terminal: one shell, on this machine or a fleet host */
    'terminal.available': () =>
      terminals
        ? terminals.available()
        : {
            ok: false,
            local: false,
            reason: 'The terminal runs in the desktop app, not in a shared server.',
          },
    'terminal.open': (args) => shellOnly().open(args),
    'terminal.write': (args) => shellOnly().write(args),
    'terminal.resize': (args) => shellOnly().resize(args),
    'terminal.read': (args) => shellOnly().read(args),
    'terminal.list': (args) => shellOnly().list(args),
    'terminal.close': ({ id } = {}) => shellOnly().close(id),

    /* harness sessions, read from each CLI's own store */
    'sessions.list': (args) => sessions.list(args),

    /* runs */
    /* `cwd` is the review loop's own (ENTITY-111); a window never chooses where a run starts */
    'run.start': (args = {}) => {
      /* A project-owned automation always runs in its project: the record is
         the authority, so a window cannot point the run at another project or
         leave the brief/context/memory behind. */
      let project = String(args.project || '')
      let found = null
      if (args.automation) {
        try {
          found = automationsStore
            .read({ workspace: args.workspace })
            .automations.find((row) => row.id === args.automation) || null
          if (found?.project) project = found.project
        } catch {
          /* an unreadable list leaves the explicit project, if any, in place */
        }
      }
      /* A machine-bound record is executed by that host's runtime, never by the
         local runner. The record is authority for the target. */
      if (found?.machine && found.scope !== 'shared') {
        return automationRuntime.trigger({ workspace: args.workspace, automationId: found.id, runId: String(args.runId || '') })
      }
      return runner.start({ ...args, project, cwd: '' })
    },
    'run.cancel': (args) => runner.cancel(args),
    'run.list': (args) => runner.list(args),
    'run.latest': (args) => runner.latest(args),
    /* One run's journal, replayed: the page's run dialog reads the same file the
       history summarises, with the output and every stamped event. */
    'run.read': (args) => runner.read(args),

    /* the machine as it exists, not as this workspace intends it */
    'ssh.hosts': () => localData.readSshHosts(),
    'ssh.probe': ({ alias }) => localData.probeSshHost(String(alias || '')),
    'skills.scan': ({ machine, hash } = {}) =>
      localData.scanSkillLibrary({ machine, hash: Boolean(hash) }),
    'skills.remote': ({ machine } = {}) => remoteRunner.listSkills(machine),
    /* The skills.sh boards, read here because the site sends no CORS headers and
       the renderer therefore cannot fetch it. The URL is allowlisted, the parse
       stays in the renderer (`src/lib/skillsh.js`), and nothing is cached here. */
    'skills.board': async ({ board = 'all' } = {}) => {
      const url = BOARD_URLS[String(board)]
      if (!url) {
        throw new Error(`There is no skills.sh board called "${board}".`)
      }
      const response = await fetch(url, {
        headers: { accept: 'text/html', 'user-agent': 'entity' },
        signal: AbortSignal.timeout(BOARD_TIMEOUT_MS),
        redirect: 'follow',
      })
      if (!response.ok) {
        throw new Error(`skills.sh answered ${response.status} for ${board}.`)
      }
      return { board, url, html: await response.text() }
    },

    /* remote workspace sync: one connection per workspace, kept in
       <ws>/.remote.json and <ws>/.remote.token (0600). A disconnect keeps the
       record so the same workspace reconnects; forget removes it. */
    'remote.discover': (args) => remoteSync.discover(args),
    'remote.connect': (args) => remoteSync.connect(args, { emit }),
    'remote.reconnect': (args) => remoteSync.reconnect(args, { emit }),
    'remote.sync': (args) => remoteSync.sync({ id: args?.id, reason: args?.reason || 'manual' }, { emit }),
    'remote.status': (args) => remoteSync.status(args),
    'remote.list': () => remoteSync.list(),
    'remote.disconnect': (args) => remoteSync.disconnect(args),
    'remote.forget': (args) => remoteSync.forget(args),
    'remote.approve': (args) => remoteSync.approve(args),
    'remote.setGuard': (args) => remoteSync.setGuard(args),
    'remote.noteLocalChange': ({ id } = {}) => {
      remoteSync.noteLocalChange(id)
      return { noted: true }
    },
    'skills.read': ({ harness, name }) =>
      localData.readSkillEntry(String(harness || ''), String(name || '')),

    /* The agent-facing verbs, reachable from the window too. One vocabulary for
       both: a feature added for an agent is a feature the UI can grow into, not
       a second implementation of the same write. */
    'platform.verbs': () => platform.verbsList(),
    'platform.call': ({ fn, args }) => {
      const result = platform.call(fn, args)
      if (!result.ok) throw new Error(result.error)
      return result.data
    },
  }

  async function call(fn, args) {
    const handler = handlers[String(fn || '')]
    if (!handler) return { ok: false, error: `Unknown call "${fn}".` }
    try {
      return { ok: true, data: await handler(args || {}) }
    } catch (error) {
      /* `code` is the refusal's class (`passphrase`, `transfer`), and the
         renderer reads it to decide between a field and a band. Dropping it here
         makes every refusal look like a bug. */
      return { ok: false, error: String(error?.message || error), code: String(error?.code || 'error') }
    }
  }

  /* A packaged app has `dist/` but no Vite, and the page a phone loads asks this
     very table the same questions the window does. So hand it over once, to whichever
     connector asks for it (`attach` in a connector's descriptor): only the desktop
     process does this, because only it owns both halves. */
  if (lan) connectorRegistry.attachAll(call)

  return {
    call,
    runner,
    /* Both halves: a run and a chat answer each hold a harness process, and a
       quit that only stopped runs would leave the chat answering into a
       window that no longer exists.

       `reason` reaches the run journal (`stoppedBy`), so a run this app stopped
       says who stopped it instead of reading as the model's failure. `quit` is
       the desktop's own reason; the dev server passes `reload` and `shutdown`. */
    closeAll: async (reason = 'quit') => {
      try {
        chats.closeAll()
      } catch {
        /* the runner still has children to stop */
      }
      runner.closeAll(reason)
      try {
        terminals?.closeAll()
      } catch {
        /* a shell that already exited is not a failed shutdown */
      }
      remoteSync.stop()
      scheduler.stop()
      reviewLoop.stop()
      backups.stop()
      update.stop()
      /* A connector that started a server stops it here: quitting the app is a
         stop, and leaving `vite --host 0.0.0.0` (or a listener in this process)
         behind would be a port on the tailnet that nothing on screen admits to. */
      connectorRegistry.shutdownAll()
      await mcpServer.stop()
    },
    activeCount: () => runner.activeCount() + chats.activeCount(),
  }
}

module.exports = { createRpc }
