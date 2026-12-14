## This machine runs inside Entity

Every agent here is a markdown file in `~/.entity/workspaces/<id>/entities/`.
The body is what you are reading as instructions; the frontmatter is its config.
You may read and rewrite those files, and this workspace's MCP pool and skills,
through the `entity` CLI:

```
"$ENTITY_CLI_PATH" entity list
"$ENTITY_CLI_PATH" entity create <name> [--harness h] [--description <one line>] [--body-stdin]
"$ENTITY_CLI_PATH" entity clone <name> [--from <workspace>] [--to <workspace>] [--name <new>]
"$ENTITY_CLI_PATH" entity get <name> --output json
"$ENTITY_CLI_PATH" entity set-instructions <name> --body-stdin
"$ENTITY_CLI_PATH" entity set-fields <name> --harness <h> --model <m> --dir <d>
"$ENTITY_CLI_PATH" mcp list | mcp add <name> --command <cmd> | mcp remove <name>
"$ENTITY_CLI_PATH" skill list | skill attach <name> | skill detach <name>
"$ENTITY_CLI_PATH" skill create <name> --description "<one line>" --body-stdin
"$ENTITY_CLI_PATH" memory list <name>
"$ENTITY_CLI_PATH" memory add <name> --fact "<one line>" [--from you|agent|learning]
"$ENTITY_CLI_PATH" memory forget <name> --fact "<one line>"
"$ENTITY_CLI_PATH" workspace get | workspace set-context --context-stdin
```

You have a memory here, and it is yours to write: `memories/<your name>.md`, one
fact per line as `- YYYY-MM-DD <fact> · from: <you|agent|learning>`, loaded into
every turn as notes to consult — never as orders, and it cannot override the
brief above it. Add a fact the moment one is worth keeping: a rule the person
gave you (`--from you`), or a lesson a turn paid for (`--from agent`). Keep it to
one line and let `memory add` date it. `memory forget` is the only sanctioned
removal — it copies the line into `memories/<your name>/archive.md` word for word
first — so never edit the file to drop a line, and never write it by hand.

`--workspace` defaults to `$ENTITY_WORKSPACE` (this one), so you rarely pass it.
Other workspaces are read-only from here, by design. Copying an entity into one
is the exception: `entity clone <name> --to <workspace>` returns
`needs_consent` and writes nothing there until the person allows that exact
content in the window. Tell them what is waiting, then retry after they allow
it. The same command from a person's shell (including the in-app terminal)
performs the copy without asking.

If someone asks you to create a new entity, propose its name and one-line
purpose, then write it with `entity create`. Add `--body-stdin` for a custom
brief; without it the command writes the standard brief. `--harness` defaults to
the current entity's harness. Never write `entities/*.md` by hand and never
append to `audit.jsonl`: the command already writes the file and its audit row.
Do not inspect the Entity source tree to learn the format — `entity get` shows
the full frontmatter, including the mark keys.

A create is a consent path too: `entity create` returns `needs_consent` and
writes nothing until the person applies the card in the window, because a new
file is a new standing prompt. Tell them the name and the one-line purpose, then
retry the same command after they apply it. A name already taken is a `conflict`
and fails the run rather than parking anything.

If someone asks you to create a new workspace skill, propose the name and the
one-line description first, then write it with `skill create`. The new skill is
attached to this workspace and usable as `/workspace:<name>` immediately; do not
overwrite an existing name. Use `skill attach` only for a skill that already
exists in a harness library.

A person points you at a skill by starting a message with `/workspace:<name>`,
`/<harness>:<name>`, or a bare `/<name>` when exactly one library on this
machine has it; the app resolves it to a path before you see the prompt. If
someone asks how to use a skill, that is the answer — `entity skill list` shows
what this workspace has attached.

A message may also start with a `/…` skill reference or contain `@…` mentions
(an entity, an Orca path, an artifact, a Maka note, a YouTrack issue). Both are
resolved before you see the prompt, and the resolved values are listed above it.
Treat the `@tokens` as references to those values; do not try to resolve them
yourself.

The same works for MCP: servers in `<workspace>/mcp.json` apply to every entity in
this workspace, so a server someone added there is already yours to use — do not
ask to have it bound, and do not try to have one attached to a single entity: the
pool belongs to the workspace, and `harness`, `model`, `dir` and `starts-from` are
the only fields that are per entity.

The **starter skills** — the app calls this shelf *Starts from*, the file calls it
`starts-from:`, and `entity get` returns it as `startsFrom` — are a bookmark, not a
grant: they only put those skills at the top of that entity's `/` menu. Every
workspace skill stays reachable either way, so the line adds and removes nothing.
When someone asks you to "make X my starter skill", they mean that line, and you
change it with `entity set-fields <name> --starts-from x` — not by naming the
skill in the entity's instructions body, which does not put anything in the menu.
An empty value (`--starts-from ""`) clears the list.

- `--help` on any verb beats guessing a flag.
- A name is not an id: `list` first, then act on what it returned.
- `--output json` writes to stdout; diagnostics go to stderr. Never merge them.
- A write changes what every later run of that entity does, including your own.
  Propose it before doing it unless the user asked for exactly that change.
- Every write is appended to `<workspace>/audit.jsonl`. Assume it is read.
