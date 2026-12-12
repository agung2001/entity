# Delegation and teams

One mention starts a second conversation; one approval starts a team. Both are the
composer and the transcript, never a second panel — and both were built twice
before they landed.

---

## A delegation is a session, and the session is not a row

Starting a second conversation from this one is not a button in the header and not a
panel above the composer — both were built, shipped and rejected on sight. It is what
the composer already does: mention another entity.

- **A mention is the trigger.** `@entity <job>` runs the job in the turn *and* files a
  session. No second verb, no prefilled dialog, no floating card: the thing you already
  type is the thing that spawns.
- **A read is an answer, not a prompt.** A message that is a connector mention and nothing
  else — no words outside it, nothing under it on its own line — is already answered: the
  rows resolve, and the app writes them into the transcript as the reply. Nothing is
  spawned, no model is called, no MCP tool is reachable. A harness handed that message has
  no instruction to follow, so it invents one — a mention-only YouTube Studio summary
  became a YouTrack search for "a board issue about this video", which is an expensive way
  to ignore the subscriber count that was already resolved. Words, a second line or an
  `@entity` make it an ordinary turn again, and the rows travel in that turn's `sent`, so a
  follow-up can read them (`mention-ref.cjs` `askedOnlyReads`/`answerFor`, `chat-store.cjs`
  `send`).
- **One optional field, on the child**: `spawnedFrom: { workspace, id }`. Both directions
  are derived from the list the window already has; a children array would be a second
  copy that can disagree. A link to a thread that is gone reads as "no link", never as an
  error.
- **The run is continued from where it happened.** The delegation card carries
  **Continue** at its top right, which opens the session that run created — the job, the
  answer, its steps and its timing are already in it. A card with no way out is a dead
  end someone will click twice.
- **A run knows where it came from.** A child session starts with a fresh transcript, so a job
  that says "implement A" has nothing to resolve it against. Every delegated run is handed the
  last exchange of the conversation that asked for it — the ask before this turn, and the answer
  to it — plus the real path of any `artifact://…` that exchange names, because the run has no
  mention layer to turn that notation into a file. It is a hand-off, not a transcript: bounded
  (400 + 2 000 chars, cut with `…`), never the current message repeated back, and labelled
  *background, not your task* so the run does not redo the work. It rides **after** the job and
  the share note, so the first line is still the instruction and the card still shows the job
  alone. A block that travels again is cut at its own marker first — a grandchild gets one
  block, never a block inside a block. The held card shows the block too (clamped, with
  **Read more**), because a prompt approved with half of itself hidden is approved
  blind.
- **A session is not a rail row.** The rail lists the conversations the person started;
  a busy thread can own a dozen sessions, and rows for them drown the list. The parent
  row carries `spawned N chats`, the count opens a tree (sessions of sessions included),
  and opening one marks the parent row active so the rail still says where you are.
- **A message is classified, not pattern-matched, into one of two answers.** Every message a
  person sends is one of two things — several parallel sessions, or one direct reply — and no
  regex can tell them apart. `intent-ref` asks the harness that is about to answer the turn and
  gets back **a list of runs** — `{spawn: true, runs: [{entity, job}, …]}`: one entry per run,
  each naming its agent and, in its own words, what that run must do. Two entries may name two
  agents and two different jobs. `rows`/`list` remains for one shared instruction over a list of
  *items* (one run per item), and `{spawn: false}` is a verdict: the message runs exactly as
  written. A plan is never re-read as mention syntax: its entries become the runs directly, so
  a job containing an `@`, a colon or a newline is prose (see `plannedSegments`).
- **A delegation is always classified; the grammar only decides whether there is one.** The
  grammar can split `@entity` from its job and nothing more: it cannot see that two lines order
  two different jobs, so `let's spawn 2 @coder:` over two bullets handed both runs the same
  paragraph — run 1 and run 2 each opened with the other's work. The one thing still decided
  without a call is a message that names no entity with a job: it has nothing to delegate.
  Everything else that delegates pays one call, including a message that writes its own `spawn
  N` and one that addresses two agents. Two guards keep a plan from lying about what was
  asked, and both fall back to the grammar, which read those mentions exactly: it may not name
  an agent the message never addressed, and it may not collapse two job-bearing mentions into
  fewer runs. This is not intent parsing — it is the difference between a job the grammar
  *split* and a job it *read*.
- **A plan is one entry per run, and every entry says what that run does.** The same words
  repeated N times is still N entries (collapsed to `repeat` here, because the card says "one
  instruction, N sessions" better); a different job per run is N entries with different words;
  two agents is N entries with different `entity`. The failure this shape exists to stop is one
  paragraph handed to every run — four agents then redesign one page, and two agents each open
  with the other's half of the work. A message that enumerates *items* (pages, files, URLs,
  issues) under one instruction is the `rows` reading instead: the item travels with the run.
- **A written count over bullets that are orders is read without a model.** When the number
  after `spawn` equals the bullet count and the bullets are prose orders (no URL, path or `@`
  reference — the thing that makes a bullet an item), `repairWithRuns()` turns them into one
  run per bullet. This is the narrow, provable half, and it exists for the turns with no
  classifier (the CLI, a spawned session): a plan the model did return is a reading of the
  message and is left alone, and concrete references stay rows.
- **A list on screen is read from the screen.** `intent-ref.listedItems()` takes the **last**
  run of bullets in the message — the work, not the material quoted at the top ("By following
  the design of:" … then "I want to improve these pages:") — and `repairWithList()` promotes a
  `repeat` plan over 2+ concrete bullets into one run per row. That is not a second guess at
  intent: it is reading what is literally written, and it removes the variance where a model
  read the count and ignored the list. A plan that already named its rows is left alone.
- **A row owns a line, never a comma.** `SPAWN_ROWS` splits on newlines when the list spans
  lines, and on commas only for the inline `[a, b, c]` form. A typed plan is therefore rendered
  one row per line, so a page whose title contains a comma ("use the avatar, not an animation")
  is one run, not two runs on half a sentence each.
- **The classifier copies words; it does not write them.** `job` is the person's own sentence
  with the count, the items and the whole-message context removed, because every run is told
  its own row separately. A rewritten job produced things like "work the issue relating to",
  which is worse than a leftover clause. Every instruction sentence must survive — dropping one
  silently changes the work. The prompt says so, and asks for `{"spawn": false}` whenever
  unsure: a missed fan-out costs one retype, a wrong one starts agents on work nobody asked for.
- **A fan-out may take its count from a list, and then the row is the run.**
  `spawn per @<list> @entity <job>` resolves the list first, copies the entity once per
  row, and titles each session with its row — seven issues read as seven sessions, not
  seven copies of one instruction. The cap is the reply's own row budget (eight): one run
  per row, one row per answer, no answer silently dropped. When no mention can enumerate the
  list, the rows are typed: `spawn per [a, b, c] @entity <job>` — one run per bracketed row, the
  same cap, and the row is still the session title. A list that resolves nothing
  runs nothing — a delegatee holding the instruction but no row would pick one.
- **A `/workspace:` at the front is carried onto every run.** That is what the person meant by
  it, and refusing it only taught them to retype a message the app could already read. A
  classified fan-out moves the composer's prologue onto each job (one skill per run, one
  worktree per run); a job with its own `/workspace:` keeps that one instead of two.
- **Silence is not a guess.** An explicit `{"spawn": false}` is respected. A pasted issue URL
  is authoritative for the **list** even when the model answered: `…/issue/ENTITY-25/…` →
  `relates to: ENTITY-25`, while the model's `entity` and `job` stay. A reader that says
  nothing — no JSON, a non-zero exit, a timeout — or returns a plan the app cannot resolve
  (not an explicit no) falls through to `derivePlan`, so a lost or prose answer costs a blunter
  job, never the fan-out.
- **A long turn shows its work, in the shape the answer will have.** A fan-out paints one
  delegation card per run inside the live bubble — queued, `Working…`, then that run's answer —
  and the foot carries `N of M done · elapsed`. No second panel, no spinner-only wait: the
  cards appear where the results will be, so nothing changes shape when the turn lands.
- **Stop must reach whatever the turn actually is.** During a fan-out there is no parent
  harness yet; the delegated runs are the turn, so `chat.cancel` kills them, keeps the runs
  that already answered, and the queued ones never start. A stop that leaves seven agents
  running is worse than no stop button.
- **The child says where it came from.** A `↳ from #<parent>` line above its title, and
  the whole parent title in `title` — the header's meta line is too narrow for a crumb.
- **The count and the rows must agree.** `activeSummaryCount`, the rail's rows, its
  status counts and its filters all exclude sessions; a count that includes an invisible
  row lies in the one number people compare against the list.
- **The card is a glance; the session is the report.** The whole answer is stored per run
  and painted whole in the session **Continue** opens, so the card clamps its own copy at
  six lines — height removed, access untouched. A "Show more" on the card would be a
  second answer view competing with the one way out.
- **The reply above keeps both ends of a row.** A row's verdict (`still running: …`,
  `unverified: …`) is the last line it wrote, so the digest is head 240 + tail 160: a
  head-only cut showed seven setups and none of the seven endings.
- **A card may say where the worktree is, never guess.** One `mention.worktree` call on
  mount reads the run's **own** record first — every `…/orca/workspaces/<repo>/<name>` path
  it names, kept only where that exact path appears in `orca worktree list` — and matches the
  row's ticket key only as the fallback, because a fan-out shares one cwd and one key and the
  key alone paints N cards the same word. `git status` runs on a path Orca itself returned
  and nothing else; a cwd outside every checkout narrows nothing rather than hiding the chip.
  `gone` is the record naming a workspace Orca no longer lists, because Orca forgets a removed
  worktree and absence alone cannot tell "merged and removed" from "never created". The chip
  paints the workspace's own name (state dot in `data-state`), so three cards are three names.
- **The card is three bands, and the identity is the first one.** Kicker, name and the
  workspace chip share a single non-wrapping line whose name and chip shrink with an ellipsis
  rather than pushing a second row; the meta (`harness · model · duration`) and the one action
  take their own band, where the meta may wrap and the action keeps the right edge; the job is
  a full-width block whose row and text are blocks in every card, so the instruction is never
  clipped, wrapped into, or read as part of the head.
- **`run N/M` is a per-run label of its own.** It sits in the identity head as a quiet token
  beside the name — never a fragment of the meta string — because it says which of N this card
  is, and a reader who cannot find it treats the card as the whole fan-out.
- **Send is not the confirmation; the runs wait.** A message that plans a run is sent as
  always — its reads resolve, and only the runs hold — so `@coder <job>` goes from keystroke
  to running with one extra keystroke, and a seven-row fan-out is reviewed (count, target,
  folder) before anything starts. **Run** is the one action; the block is the live bubble,
  and it becomes the fan-out's own cards on Run. Never a modal, a second composer or a
  pre-send dialog.
- **The plan is a form, and Run sends what is on screen.** One **delegation instruction**
  band above the cards, one **child instruction** per card, a `−`/`+` stepper for the count,
  `⌥⇧R` to run it. The band is the message the person actually sent (`ctx.opening`), not the
  first child's job: the children are derived from it. A card's child instruction is what the
  classifier made of that message **plus the conversation block**, so the card shows what runs;
  it is clamped at four lines, and **Read more** opens `PromptDialog`: two fields, `Delegation
  instruction` and `Context from this conversation`, each on its own lines — a 2 000-character
  block is not one long paragraph to be scrolled. Editing there makes that card's prompt the
  whole prompt, and the engine does not append a second block.
- **Update re-derives the children; nothing else rewrites them.** Editing the band and pressing
  **Update** calls `chat.replan`: the same classifier reads the edited message and the cards are
  rebuilt from its runs, with the conversation block the plan already had. A read — the hold
  stays open, nothing is written to the thread, and Run still starts the cards as they are.
  Editing the band does **not** string-substitute into the cards, and there is no `Use the
  task`: a child instruction is independent once it stops following the band. "Follows the
  band" is explicit ownership (`own`), not `child !== band` — a child always differs because it
  carries the block, so a string comparison badged every card `edited`. The
  revision rides on the answer (`chat.delegate` gets `count`, `instruction`, `rows`) and is
  applied once, before the first harness exists — so there is no write in flight to debounce,
  no read-only state and no second round trip. A card the person did not touch follows the
  band; one they edited keeps its words and says `edited`. `Run all` refuses while a card is
  empty, and so does the key, because an empty run starts a session with no question. A plan
  whose runs have their own instructions is the case the band must not misdescribe: it names
  how many cards still read it, because "sent to both runs" is false when only one does.
- **A row that has a source is the way to it.** The row line on a card — the issue a fan-out
  resolved to — links to the URL the read recorded for that row (`rowUrl`, carried on the plan
  row and kept on the mention, so the card still links after the run lands). Only `http(s)`
  becomes a link: the shell opens the browser and nothing else, so any other scheme would be a
  link that does nothing. A row with no source stays text — the card names the issue either way.
- **The gate never opens behind a refusal.** An unknown name, a cap, an empty list or a
  skill in front of a fan-out throws before a plan exists, and a reference mention (`@coder`
  with no job) plans nothing. A confirmation asked after a refusal teaches people to click
  Run on what cannot run.
- **A run that delegates again cannot ask.** A spawned session is headless and told not to
  ask, so it starts immediately and inherits the answer it was given: one gate per turn, at
  the top — a hold inside a run is a hang nobody can see.
- **A failed session is retried where it happened.** The question lives in the session,
  so `Retry` re-runs *that* thread: the card keeps the history it painted, and the answer
  lands where `Continue` already points. Every surface that can show the failure carries
  the action — the card retries its own run, the fan-out's own line (`7 of 10 sessions
  failed`) retries them all, and the tree's footer does the same for every session it
  lists. A bulk retry is the fix, not the reason a dialog exists, so it is not the yellow
  primary.
- **A failure outlives its turn, so the row is the truth.** The mention stored in the
  message records what that turn did; the session row records what is true since. A card
  whose session has answered says `retried` and drops its red border, and the fan-out's
  line goes with the last one — a count that keeps counting a fixed failure teaches
  people to ignore the count. The rail's `spawned N · M failed` is how a person finds out
  about a fan-out they left behind, and it opens the tree where the retry is.
- **A settled plan is still a row.** Cancel, Stop and the ten-minute expiry land in one
  grammar — `Nothing started`, the rows that never ran, the app's own **Retry** — and the
  question stays in the transcript. A hold is in memory, so a reload reads `Interrupted`
  and nothing was ever started.
- **Retrying a prompt is a turn, so it is confirmed at the question.** `Retry` sits in the
  prompt's own actions row, after copy and share, and the failure row keeps its own button;
  both open the same `PromptRetryDialog`, because a second copy of the retry path is how the
  two drift. The dialog says which of the two things will happen, read from the transcript
  rather than remembered: while the only rows under a question are its failed turn, the
  retry replaces that error in place and the question is never duplicated; once an answer
  (or a newer question) sits below it, the retry is another turn and the earlier answer
  stays. Opening the dialog sends nothing — the confirmation is the click.
- **A count of one is still a delegation.** The parent prompt swaps the raw sentence for
  "that run already happened" whenever the message delegated anything — `spawn 1`
  included. Gating that on `count > 1` read one requested run as an ordinary message, so
  the child answered and the parent then did the same work a second time as its own job.
  The sentence that delegated work is never the parent's task, whatever the count.
- **A job the grammar cannot read is a reason to classify, not to run.** The grammar
  always *splits* `@entity` from its job, so it never demoted itself — but a split can
  throw the instruction away: `@designer on @orca:entity <the real ask>` yields the job
  `"on"`, because a delegated job ends at the next `@` and the person's sentence
  continues past it. Every delegation is classified now, so this message is read like
  any other: the model hands back `spawn 1 @entity <the whole instruction>` — including
  the repo named in words — and the ordinary card confirms it.
  `openingProseHasUnreadableJob` survives as the fallback that refuses a preposition when
  no classifier is there (CLI, a spawned session). **A plan of one run is a real plan**:
  `usable()` used to drop `runs: 1` on the ground that "the grammar already delegates
  that", which was only true when the grammar could read the job. The refusal is the
  no-classifier fallback, never the answer itself.
- **A stopped turn still filed its sessions.** `chat.send` writes one per entity mention
  before the harness answers, and Stop does not take them back. The delegation card used
  to render only on an `agent` row, so a turn that ended as `Stopped by you.` showed no
  card and read as "nothing was spawned" — while the session sat in the rail under its
  parent. The card belongs to any row that carries mentions, `sys` included.

## A team turn is two turns: the plan, then the run

A team thread's first turn **plans and dispatches nobody**: the leader is told to
call `team_plan` and stop, so a person reads and edits the plan before a single
teammate is asked anything.

- **AI plans, and the gate never depends on it.** The leader's plan is the good
  one, so it is asked for first. When it answers without calling the tool, Entity
  writes its own draft — one step per member, the sentence as the job — so the
  dialog still has something to show; the draft says it is a draft, and offers
  **Ask {leader} to plan**. A leader's plan is never replaced by the fallback.
- **The plan is a file, and the approval is a stamp on it.** The dialog's Run
  validates the edited plan against the team and writes it back with
  `approvedAt`. The next turn's brief reads that stamp, so it becomes the
  executing turn — the run is the same decision after a reload as before one.
- **A thread is created empty; the dialog asks *who*, the thread asks *what*.**
  The New thread dialog pins the leader, the machine, the harness, the model and
  the roster — the facts that cannot change afterwards — and the team thread it
  files has no first message. What the team is for is typed in the thread's own
  composer, which is the box the leader's plan arrives under: wider than the
  dialog's copy, able to carry an attachment, and one door instead of two. This
  is not a second way to start the planning turn — the same first message is the
  planning turn either way, because what decides that is `plan` on disk, not
  which surface typed it. Paid for once: the dialog's copy of the first message
  was the *only* copy, so a team created and then closed sat with a purpose
  nobody could see again, and a person who wanted to change one word retyped the
  whole sentence in a narrower box.
- **An empty team says which emptiness it is.** A team thread with no plan has
  two stories: nobody has asked it anything yet, or a turn was stopped before
  the leader could write the plan. So the transcript's gate reads
  *Nothing asked yet* and points at the composer (and offers no **Plan this
  turn** button: there is nothing to plan), the bar says *waiting for your ask*,
  and the composer's placeholder states the contract — *The leader writes a plan
  first*. A stopped turn keeps *No plan yet* and the button that asks again.
  The moment a plan exists every one of those surfaces is replaced by the plan.
- **One turn, one shape.** An unapproved plan is a planning turn (at most
  `rounds × 2` steps, then stop); an approved plan with no verdict is the run,
  told the steps on disk are what the person approved, and `team_plan` refuses to
  rewrite them while it runs. A finished plan makes the next request plan again.
- **The failure is visible, not silent.** The thread bar carries the roster and
  the plan's state — "no plan yet · no verdict" is what a leader that did the
  work itself looks like. It offers **Review plan** when a plan is waiting and
  **Plan this turn** when the leader answered without one, because the brief can
  be ignored but the gap must not be invisible.
- **A turn the app started is still a turn on screen.** *Start thread* writes the
  question and starts its turn itself, so the history reports that row as
  `working` from the moment the create returns — before a harness exists. Paid
  for once: without the promise the page painted an idle thread (the question,
  a bar with no answer yet, a button willing to ask the same question again) for
  as long as the mention
  resolution took, and a person could not tell whether anything was running. A
  Stop inside that gap is a Stop, not "not running".
- **The dialog closes on the approval, not on the answer.** The execute turn
  paints itself in the transcript; a modal waiting on it would cover the work it
  asked for.

### A teammate is a session, not a tool call

This is the line the first build crossed and had to come back from. A dispatch
that returns a string and dies is a subagent: nobody can ask it a second
question, it cannot talk to its peers, and its state is the leader's memory. A
team is the other thing:

- **One child thread per member, created at approval.** The roster's harness and
  model are the session's own (`chat-store.createSession`), so the blinding rule
  in `team-store.normaliseTeam` is a fact about the run and not a comment in a
  file. `open session` in the transcript opens that conversation.
- **One shared directory.** A member's session is created with the team's base
  directory (or the team's scratch one), because two teammates that cannot see
  each other's files are two chats.
- **A mailbox, and `send_message` delivers instead of awaiting.** The recipient's
  turn starts in the background; the sender's turn goes on. `wait_for_messages`
  is how a leader collects, and it is deliberately shorter than the harness's
  silence budget (15 minutes by default, never below 5) — a wait that outlives it
  reads as a hung turn.
- **The plan is the approval; the board is the state.** `plan.json` holds what
  the person agreed to. Approving it writes `tasks.json`: one task per step, with
  an owner, a state, dependencies and a report. A task cannot start while
  something it waits for is unfinished, and cannot be `done` without a report —
  a task that ends in silence is one nobody can judge.
- **A member moves only its own rows.** `task_update` refuses another member's
  task and refuses any reassignment from a member: the board is believable only
  if the person and the lead are the ones who can move work around.
- **A failed turn is not a report.** Read the `sys` row, not the absence of an
  answer. A member marked idle with "(no report)" makes the lead re-dispatch into
  the same broken harness.
- **A flag on disk is reconciled with the live process.** `state.json` says what
  the last turn was doing; `team-runtime` says whether it is still doing it. A
  member left `working` by a turn that died with the app reads as idle, never as
  busy forever.
- **Only a message starts a turn.** A `task` notice ("t2 is yours now") is
  bookkeeping and wakes nobody: waking on both it and the job it describes gave
  one dispatch two turns, and the second one had nothing to do — one of them
  died with `EPIPE` and marked a finished teammate `failed`. A turn that fails
  with nothing left owed is `idle` with the error kept, not `failed`.
- **A draft belongs to the person the moment it opens.** The column re-reads the
  run every 2.5 s, so `props.plan` is a new object each poll. A deep watch on it
  re-filled the plan dialog under the person's hands — a job being typed was
  replaced and the check they had just written came back empty, leaving
  **Approve** disabled while they typed. The dialog adopts the plan on open, and
  only on open.
- **The command is optional, and the person owns it.** A leader asked for a check
  writes a sentence ("each poem is 8–16 lines…"), and a sentence executed as a
  program is a verdict that fails for the wrong reason. It is kept as
  `checkIdea`, offered with **Use it**, and only the field the person approves is
  ever executed. **Approve** waits for **Done when**, not for a command.

### Two kinds of proof, and the verdict says which one it is

"Check" was a developer's word for a developer's proof, and most turns here have
nothing to run. So the plan asks for **Done when…** — a sentence a person would
use — and a command is **optional**:

- **A command** (a test, a build, a file that must exist) is run by Entity, in the
  directory the work happened in, and its exit code *is* `pass`. The verdict is
  stamped `proof: 'command'` and the surfaces call it **verified**.
- **No command** is the normal case for a poem, a note, a review. The leader
  judges against **Done when** and must quote what it looked at; the verdict is
  stamped `proof: 'judgement'` and every surface says **passed**, never
  "verified", with `judged by {leader} · no command` beside it.

The wording is the honesty, not the colour: the same green appears for both, and
only one of them claims a machine decided it. A failing verdict in either shape
must list `{where, why, fix}` — a failure with no next step is a shrug with a tag
on it. A model that writes a command as a sentence is never run: its answer is
offered as `checkIdea` under **Use it**, and the field the person approves is the
only thing executed.

The surfaces follow from that, and none of them is decoration:

- **The bar** carries the roster, a live count of who is working, the board's
  progress and the verdict's state. The roster is **faces, not words**: each
  member is their own animated mark with its mood sticker, because a tag reading
  `coder · worker` says nothing about *who* is in the room. The role and the
  model live in the tooltip and the column.
- **The plan is a document someone signs**, so it is laid out as one: an eyebrow,
  the intent as the headline (borderless — it is the title, not a field), the
  leader as the author with its mark, chips for the size of what is being
  approved, the tasks as a numbered spine (the vertical line *is* the order), the
  criterion in its own accented block, and the command folded away because most
  turns have none. A form of eleven equal fields is not a plan.
- **The column is a control room, not a second transcript**: sections for the
  lead, the members, the board, the messages and the verdict, each with a count
  and at most one action; the agent rows carry the three verbs that apply to a
  teammate (open its session, message it, stop it) and nothing else.
- **The run, at the end of the transcript**, is one card per task — owner, model,
  duration, cost, and the report the task ended with — then the verdict with the
  output Entity captured. It belongs **inside** the scroller: a tail rendered
  outside `.c-thread` sits under the floating header and reads as a bug.
- **A team with nothing to run says so.** A stopped-before-planning thread used
  to be an empty page with one bubble on it. The run block's place holds a card
  instead: what is missing, why, and the one verb (**Plan this turn** /
  **Review plan**). An empty surface is not an answer.
- **The rail row of a team is not a thread's row.** Where a single thread shows
  one mark, a team shows a **stack of the people in it** (the lead in front) and
  a chip that counts them; where a single thread says "3 queries · 2h ago", a
  team says what the run is doing — "plan waiting", "2 working", "verdict
  passed". If the number is already in the chip, the word next to it is never the
  same number again.
- **Clicking a task addresses its owner with the task quoted.**
- **The composer can address one teammate.** The chip is the selection, and the
  sentence beside it says what the choice means ("poet answers in its own
  session"). A message to a member is delivered; a message to the lead while it
  runs lands in its inbox instead of being refused.
