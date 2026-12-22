[← README](../README.md)

# Ceilings — stated, not hidden

What Entity does not do is part of the interface. If a limit is here, you can
plan around it; if it were hidden, you would find out mid-task.

## Runtime

- **A run dies with the app.** There is no daemon; nothing keeps working while the
  window is closed. The archive sweep is a timer in the main process, so it also stops
  with the window and catches up within a minute of the next launch.
- **Remote chat is one ssh turn at a time.** A thread pinned to a machine stages a
  temporary workspace, runs the installed harness there and streams the answer
  back. The remote directory is deleted after the turn.
- **A remote automation runs on the target, not while the window is open.** A
  record with `machine` set deploys a small headless runtime to that ssh host and
  installs one marked crontab block per workspace. The target ticks once a minute
  and executes due records with its own harness and clock; the desktop syncs
  definitions and pulls runs/artifacts/receipts back when it reconnects. A target
  that is unreachable does not fall back to local execution. Remote context is
  explicit per workspace + target (connectors, OAuth accounts, MCP definitions and
  named runtime secrets); loopback MCP servers and browser cookies/sessions stay
  on the laptop. The server image has no harness binaries, so remote chat is a
  desktop feature.
- **A stdio MCP server does not travel to a remote turn.** An HTTP server is handed
  over (loopback ones through an ssh reverse tunnel on the same port), but a
  `command` is a program on this machine: the far side does not have it, so the turn
  is told it stayed behind instead of being handed a tool that cannot start. A
  loopback port the host already listens on is the same case — the tunnel cannot
  take it over, so that server is named and left out.

## Teams

- **Four members, three rounds, two dispatches per round.** The roster is fixed when the
  thread is created; nothing spawns a member mid-run, and a plan with more steps than the
  rounds allow is refused rather than trimmed.
- **A team turn is 90 minutes, a member's turn 45.** `wait_for_messages` returns after two,
  so a lead cannot hang on a teammate that never writes.
- **This machine only.** A teammate is a local child thread; a thread pinned to an ssh host
  is refused a roster.
- **A failure gets one retry, not a scheduler.** The retry is a message that quotes the error;
  after a second failure the task changes hands, and nothing re-runs a team by itself.
- **A verdict is not a publish.** No commit, push, merge or deploy is part of a run.
- **A teammate is a session you pay for.** Each turn is a harness process with its own cost
  row, so a four-member team is four conversations, not four tool calls.

The whole feature, and the seven use cases, are in [Teams](team.md).

## Sync

- **File-level, not a CRDT.** Simultaneous edits keep both bytes as a conflict copy,
  but they are not merged line by line.
- **The guard is a scan, not a sandbox.** It catches the obvious payloads before they
  reach a harness; it cannot prove a file is benign.
- **Secrets do not travel.** An MCP definition is shared with `***` in place of every
  env and header value. Each machine supplies its own.

## Skills and machines

- **Skills are not sandboxed per workspace at execution time**; a harness loads its
  own user-level library. Only this machine's libraries can be read, so a thread
  pinned to an ssh host offers none rather than a path the far side cannot see.
- **A base directory is local-only.** A thread pinned to another machine cannot read
  this disk, so the field is hidden there and `/project:` is refused rather than
  resolved to a path the far side cannot see.
- **`machine-facts.json` is local to this copy of the workspace.** Host aliases and
  installed CLIs describe this user's machines, not a shared project file.

## Terminal

- **A shell, not a sandbox, and it cannot be resized.** It runs as you, on the host
  that owns the thread, with no approval step — it is your own window, not an
  entity's.
- The pty belongs to the relay (or to ssh's far side), so the shell is told its size
  once at open: widening the panel reflows the text the emulator already has, but a
  full-screen program keeps the columns it started with until a new shell is opened.
- On Windows a local shell needs a POSIX pty this build does not have, so only
  remote machines work there; on a Mac without `python3` the panel says so instead
  of pretending to start.
- **Not in the server build.** A shell is code execution on the host that serves the
  page.

## Numbers

- **A turn is bounded (three hours by default), and a delegated run at 60.** Both are clocks
  from spawn, not silence: a harness that keeps printing is still stopped. The turn's number
  is a setting (Workspace → Chats → *How long a turn may run*, 10 min – 6 h, saved in
  `~/.entity/turn.json`); `ENTITY_TURN_TIMEOUT_MS` still wins when the app is started with
  it, which is how the E2E suite pins it. The delegated run is `ENTITY_MENTION_TIMEOUT_MS`.
  The turn is also **told** the number, because a deadline the harness cannot see only costs
  the work it was about to land.
- **Silence is a second pair of clocks, and they are settings too.** A harness that prints
  nothing for 15 minutes is stopped (`idleTimeoutMs`, 5 – 120 min), and one waiting on a tool
  call it started gets 45 minutes (`toolIdleTimeoutMs`, 10 min – 3 h) — a `npm test`, a build
  or a clone prints nothing at all while it runs, so one number cannot answer both waits.
  Both are saved in the same `turn.json`, both are read once when a turn starts, and
  `ENTITY_IDLE_TIMEOUT_MS` / `ENTITY_TOOL_IDLE_TIMEOUT_MS` pin each one separately.
- **A stopped turn names what it was doing** — `Last event: bash “npm test”, which never
  returned` — read from the same steps the trace draws. Not a per-tool timeout and not a
  promise the work survived; it is the evidence the person needs to look in the right place.
- **Spend is only what the harness reports.** A turn without a price still counts as
  a turn and as tokens, but contributes nothing to the dollar total; the charts never
  estimate a price.
- **`audit.jsonl` has no window yet.** It is written and readable from the CLI.
- **Export** carries entities, chats, **shared** artifacts, copied skills and the MCP
  pool. A personal shelf (`.personal/`), workspace metadata, machine capability facts
  and run logs are deliberately left out. A local ZIP backup is a snapshot of the
  whole folder, so it does carry `.personal/` and `workspace.json`.

## Voice

- **Desktop voice needs a local transcriber.** The desktop shell has no
  speech-recognition service, so voice records with the microphone and runs a whisper
  CLI you installed plus a model you provided. Without one the dialog says so and
  offers typing; the entity still speaks. A Chrome/Edge tab can use the browser's
  recognition service instead.

## Related

- [Architecture](architecture.md)
- [Security](security.md)
- [Status](status.md)
