[← README](../README.md)

# Onboarding

## What a first run is

The trigger is the disk, not a flag. While there is no directory under
`~/.entity/workspaces/`, the app opens `/welcome` — and that card is the only screen
that can make a room, because the picker's own dialog only exists inside a hub. A
profile that already holds a workspace never sees it.

There is no sign-in form on the way in. The account is machine-local and
single-tenant — `auth.register()` refuses a second one with *"An account already
exists on this machine"* — so the wizard registers the owner itself and signs it in.
The first run asks for a folder name and nothing else. Inside the wizard the word
"password" never appears; it shows up once, on the return launch, as the link under
**Continue as owner**.

## The three steps

One route, one card, a three-step rail on top of it. The card is the sign-in screen's
own shell — the same desert stage behind it, the same 404 px column, the same input and
button styles — so a new install's first screen is the product, not a setup form.

### Step 1 · Name your room 🏠

<img src="assets/onboarding/step-1-name.webp" alt="Step 1 of the wizard: a Workspace name field holding spring-catalogue, with the live Folder: ~/.entity/workspaces/spring-catalogue preview under it and Next: pick your agent → at the foot" width="820" />

One field, defaulted to `my-workspace`, with the folder it will become printed
underneath and re-derived on every keystroke. The derivation is the workspace store's
own: NFKD-normalise, lowercase, every run of non-alphanumerics to a single `-`, at most
40 characters, no trailing dash. Type `Spring Catalogue Q3` and the preview says
`~/.entity/workspaces/spring-catalogue-q3` before you commit to it.

The room is written on submit, with the three default sample entities already in
`entities/`: `chief-of-staff`, `writer` and `secretary`. A name whose folder already
exists keeps the message in the card's slot — `~/.entity/workspaces/<slug> already
exists. Pick another name.` — leaves the primary enabled and puts the focus back in the
field, so a clash is one edit away from fixed.

This is the only place the first room comes from. There is no `/setup` screen any more;
the rooms you add later come from the picker's modal.

### Step 2 · Pick the agent that answers 🤖

<img src="assets/onboarding/step-2-agent.webp" alt="Step 2 of the wizard: The groundwork with Node.js marked required and Git optional, each with its own install action, above The agent — Claude Code marked recommended with the rest of the eight behind it and the count under the list" width="820" />

The step has two sections, in this order.

**The groundwork** is what an agent needs underneath it. `Node.js` is required and
`Git` is optional; both rows can be installed from here, and neither asks for a key.
While Node.js is missing the section below stays visible but locked — a heading and a
pill that says why — so the second step is never a surprise.

**The agent** is the eight an entity can drive, read from `META` in
`electron/harness-store.cjs` — `claude`, `codex`, `opencode`, `gemini`, `ollama`, `pi`,
`agy` and `hermes`. Claude Code is the recommendation, marked `recommended: true` in
that same entry. It is advice, not machine order: the first CLI the probe happens to
find never decides which one the card suggests.

entity installs, on the person's behalf, one click per row. The click starts a real
install in the main process — the npm package, the platform's own package manager, or
the maker's own download — and its output streams into the row while it runs, with a
real percentage when the tool prints one and an indeterminate bar when it does not. A
row that fails says what stopped it and what to do about it, in the row. `Cancel` is
the only control while an install is live; the footer's primary is absent, not
disabled.

The screen is OS-aware. It reads `process.platform` (and `/etc/os-release` on Linux)
and shows the OS it found, with the other names beside it in a strip, so the download a
row offers can be corrected on a machine that reports the wrong one.

Installed is not set up. A row whose binary is on `PATH` but whose model is unset shows
`Setup`, which opens the harness maker's own guide in the browser, and
`I've done it — check again`, which re-probes. entity never asks for a key in the
wizard, and the three facts on the row — `claude found ✓`, `account ✗`, `model ✗` — say
which of the three is missing.

- Every row states what it costs and what account it needs before anyone clicks: a
  size, the sign-in it will want, and one sentence about what the agent is.
- The choice of a ready agent is a real radiogroup, so the arrow keys move it; the
  row is the hit target.
- A row with no binary stays in the list carrying its own install action, so the
  option is visible before it is usable.
- The count under the list — `2 of 8 CLIs found` — is the one place the word CLI is
  kept. Every name is the store's own label, verbatim.
- `Open my workspace →` under the card still gets you through: the room already
  exists, and a harness can be wired up afterwards from Account → Harnesses.

### Step 3 · Say hello 🎉

<img src="assets/onboarding/step-3-reply.webp" alt="Step 3 of the wizard: three prompt chips, the question What can you do in this workspace? sent to pi and pi's reply under it describing what it can read, write and run in the spring-catalogue room, with the primary reading Open my workspace →" width="820" />

Three fixed chips, so the same question produces the same kind of answer on every
machine. The one you send is a real one-shot turn of the chosen CLI into a real thread,
so the demo doubles as a readiness check: the reply in the transcript is the agent's own
words.

The copy names the file before you click. The demo writes `welcome.md` to
`~/.entity/workspaces/<slug>/entities/welcome.md` and tells you so in the body text —
it is scaffolded before the turn runs, so it is there even when the turn fails. Delete
it whenever you like; nothing depends on it.

- The turn runs under a typing row; when it settles the reply lands in the transcript
  and the primary flips to `Open my workspace →`.
- A non-zero exit puts the CLI's own stderr in the transcript verbatim, in mono, as its
  own turn, with `Try again` and `Leave for now` under it. The thread and the room are
  yours either way.

## The guard

`router.beforeEach()` reads the disk before it reads the route, so the first screen of
a launch has exactly one answer per combination:

| session | workspace on disk | where you land |
| --- | --- | --- |
| none | none | `/welcome` |
| none | one | `/login` |
| live | none | `/welcome` |
| live | one | `/workspaces` |

The order is session → workspace → route. A live session never sees either public
screen, and `/welcome` stays reachable for a signed-in machine with no room on disk,
because it is the only thing that can create one.

## The return launch

<img src="assets/onboarding/return-launch.webp" alt="The return launch: a Welcome back 👋 card reading Signed in on this machine, an owner row with admin@studio-mac · local profile, a Continue as owner button and a Use an email and password instead link" width="820" />

A machine that finished first run does not ask for a credential again: the profile on
disk is the credential. The next launch shows `Welcome back 👋` with the owner row, one
primary `Continue as owner`, and one text link `Use an email and password instead`. The
primary signs in and opens the room the workspace store last remembered; the link opens
the email form on the same card. That link is the only place the word "password"
appears anywhere in first run.

## After the wizard

The room opens on its Overview with the three sample entities in it and the demo thread
already in **Recent conversations**. Adding another room later happens from the
workspace picker — its **New workspace** button opens the same form as a modal over the
hub — not by leaving it.

## Related

- [Quickstart](quickstart.md) — requirements, every `npm` command, ports, profiles
- [Workspaces and entities](workspaces.md) — the folder tree and the entity file
- [Agent CLI](agent-cli.md) — the verbs an entity can call on its own workspace
- [Conversations](conversations.md) — what the demo thread becomes
- [Artifacts and backups](artifacts.md) — the shelf your room writes to
