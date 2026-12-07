# AGENTS.md

Working notes for anyone — human or agent — changing this repository.

## Read `DESIGN.md` first

[`DESIGN.md`](DESIGN.md) is the interface contract: how dialogs are dismissed,
where keyboard shortcuts live, the loading budget, and the checklist for adding a
surface or a key. **Read it before any UI change**, and update it when you find a
new class of bug.

The law for one surface lives in [`docs/design/`](docs/design/) — `rosters.md`,
`composer.md`, `goals.md`, `threads.md`, `delegation.md`, `artifacts.md`,
`dashboards.md` — and `common-mistakes.md` is the register of mistakes already
paid for, by symptom. `DESIGN.md` opens with the map: read this file, then the one
topic file your change touches. Do not read the whole tree to change one page, and
do not leave a rule in two files.

The two rules that come up most often:

1. **`Esc` closes every dismissible surface.** Use
   `useDialogDismiss()` from `src/composables/useDialog.js`; never
   `@keydown.esc`, never a per-component window listener.
2. **Shortcuts live in `src/lib/shortcuts.js`.** Render hints with
   `shortcutLabel()`, match with `matchesShortcut()`, and the top-bar guide
   updates itself. No literal `⌘…` / `Ctrl…` in a component.

`npm test` runs those two rules as a static contract
(`tests/unit/ui-contract.test.cjs`) in addition to the unit tests.

## Then read `design/` for shape

[`design/index.html`](design/index.html) is the human map: a decision tree from
"I need a control" to a class name, plus one page per family (buttons, forms,
dialogs, popovers, tabs, rails, rows and tables, states, toasts, marks, motion,
backgrounds, top bar and header, the composer, foundations). An agent writing a
component reads `design/contract.json` for shape — 30 primitives, each with `when`,
`classes`, `skeleton`, `tokens`, `states`, `dont` — and `DESIGN.md` for law. Do
not open the browser for shape.

Never invent a class: if the primitive you need is absent from `contract.json`,
stop and say so. `npm test` runs `tests/unit/design-gallery.test.cjs` and fails
on a class the contract does not define.

In `contract.json`, `classes` is a class the app already defines and `proposed`
is a shape this gallery recommends but the app does not have yet: argue with a
proposal, never write it into a component.

`design/` is documentation, not shipped code: it sits outside the Vite entry and
outside the electron-builder `files` allow-list. `design/entity-mark.js` is the
app's own mark renderer copied for the gallery's live logo; `npm test` fails when
it drifts from `src/composables/entityMark.js`.

## The app in one paragraph

Entity is a Vue 3 + Vite renderer inside an Electron shell. An **entity** is a
Markdown file in a workspace; a **workspace** is a directory under
`~/.entity/workspaces/<id>/`; a turn is a real harness process (`claude`,
`codex`, `gemini`, `opencode`, `pi`) started by the main process. The renderer
never touches `fs`: every local read and write goes through the one call table
in `electron/rpc.cjs` (IPC in Electron, `POST /__entity/call` in the dev
server). Keep it that way when adding a feature.

## Sample data is fictional — this repository is public

Every fixture, doc snippet, comment and commit message here is read by strangers
and indexed by search engines. **A real colleague's name in a test is a leak even
when the test passes.** Write examples nobody can mistake for a real profile.

- **Reserved domains only.** `example.test` and `example.com` (RFC 2606: they can
  never be registered), or anything under `.example`. Never a company or product
  domain and never a plausible mailbox: `avery@example.test`, not
  `avery@<company>.test`.
- **Placeholder people and workspaces.** `Ada` / `Avery` / `Blake` / `Casey` for
  members, `acme` / `demo-workspace` / `scope-shelf` for labels. A role-shaped
  account reads better than a plausible one anyway.
- **Nothing copied out of a real profile.** A value taken from `~/.entity/…`,
  `auth.json`, a workspace record, a screenshot path or a live issue gets
  rewritten before it reaches a file: strip the username, the host, the
  workspace id and anything token-shaped.
- **The rule covers prose too.** PR bodies, issue text, comments and `docs/`
  examples are published, and a branch that never merges still sits on the
  remote.
- **What is not a leak.** The project's own GitHub URL, the ghcr image path and
  the copyright line name the maintainer on purpose. Leave those alone.

Check before you commit — a hit means a real identity reached a file:

```bash
git grep -nE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' -- tests docs src electron server \
  | grep -vE '(@example\.)|(\.example\b)'
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Renderer only, in a browser at http://localhost:5183 |
| `npm run dev:lan` | The same, bound to `0.0.0.0` so another machine on your network can open it at `http://<your-ip>:5183` |
| `npm run dev:desktop` | Vite + Electron with HMR |
| `npm run design` | Serve `design/` — the static shape gallery — at `http://localhost:5184`, so the pages read in a browser instead of `file://`. A taken port moves to the next free one and says where it landed (`-- --port 5299` to start looking elsewhere, `-- --lan` for another device) |
| `npm test` | Unit tests + the UI contract above (`tests/unit/`) — the whole suite, about 9 s |
| `npm run test:related` | **Only the unit tests your change reaches**, found by walking `require`/`import` from every changed file. `-- --list` prints them without running; `-- <path>…` targets files you name — about 0.6 s |
| `npm run test:file -- <path>` | The same thing, for one file: `npm run test:file -- electron/connectors/threads/publish.cjs` |
| `npm run test:grep -- <pattern>` | Filters by test *name*, so an unrelated word skips its body. About 2.3 s against 9 s, because only module loading runs |
| `npm run test:smoke` | Playwright smoke pack, including real `opencode` and `pi` turns |
| `npm run test:regression` | Playwright regression pack |
| `npm run test:e2e` | Both Playwright packs |
| `npm run test:gate` | Unit + smoke — the release gate |
| `npm run build` | Renderer build into `dist/` |
| `npm run package` | electron-builder distributable |
| `npm run demo` | Seed the invented demo profile, serve it, and print its URL + credentials — for a README recording or a screenshot. `-- --screenshot <name>` takes one still and exits |
| `npm run media:record` | Record the README clips against a running `npm run demo` |

Use `ENTITY_HOME=/tmp/…` for a scratch profile when testing, so real workspaces
are never touched.

### The fast loop, and what is actually slow

`npm test` is about nine seconds for 900-odd tests, and node already runs one file per
worker — so **deleting tests buys nothing and loses coverage**. Reach for
`test:related` while you are editing instead: it runs what your change can break and
nothing else.

The slow surface is Playwright, not the unit suite. `test:smoke` spends its time in real
`opencode` and `pi` turns with a 180 s per-test timeout, which is the price of testing a
real harness process rather than a mock. That is why `test:gate` is minutes and `npm
test` is seconds, and why the gate is a release step and not an edit step.

Two things made the suite look slow once, and both were worth keeping in mind: a
listener or timer that is not `unref`'d holds the event loop open and turns nine seconds
into a hang, and measuring "which file is slow" by running files one at a time with a
`sleep` costs more than every test in the repository.

### The demo is one script — do not add another

The demo profile, the README recording and a screenshot all come from `npm run demo`
(`scripts/demo.mjs`, with the invented content in `scripts/demo-profile.mjs`). It
sets `ENTITY_HOME`, `HOME` and `ENTITY_HOSTNAME` itself, so no caller passes an
environment variable and no `NODE_OPTIONS` stub is needed to keep the hostname out
of a frame.

`tests/support/seed-profile.mjs` is the E2E seed and stays untouched.
`scripts/demo-profile.mjs` is where new demo data goes — not a new script, not a new
npm script, and not a profile in `/tmp`. And never point a demo or a screenshot at
the real profile: `~/.entity`, `~/.ssh/config`, `auth.json` and `os.hostname()` must
not appear in a frame.

`npm run dev:lan` is `npm run dev` with `--host 0.0.0.0`: Vite's dev middleware
in `vite.config.js` has no host or origin check, so the call table answers a LAN
client the same way. Open it by **IP address**, not a hostname — Vite only
auto-allows `localhost` and literal IPs, so `http://my-mac.local:5183` comes back
as a blocked host until that name is added to `server.allowedHosts`.

## Do not commit or push without an explicit go-ahead

An implementation request is **not** permission to publish it.

1. Make the change locally, run the relevant tests/build, and stop.
2. Do **not** `git commit`, `git push`, amend, rebase, tag, or trigger a deploy
   until the user explicitly says to do so **after testing it manually**.
3. Report the changed files, what was tested, and the exact manual-test steps.
4. Wait for the user's approval before any git or deployment action.

If a previous instruction said "commit and push", a later instruction to test
manually first wins.

## This repository and its pull requests are public: no tracker links

Never publish the private issue tracker. That means no tracker URL, no hostname,
no screenshot of it and no webhook — in a PR title or body, a commit message, a
branch name, a code comment, a doc, a test fixture or an error string.

An issue key on its own is fine: `ENTITY-23` names the work without handing
anyone the route to it. **Write the key, never a link** — and do not lean on a
link to get GitHub's auto-linking; `#123` is the only reference that is already
public here.

Paid for once: the `@thread:` PR body opened with a tracker link. Nobody caught
it until the repository owner did. When a body seems to need more context than
the key, write the context — do not link out.
