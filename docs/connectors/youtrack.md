[← Connectors](../connectors.md)

# YouTrack

<img src="../assets/connectors/youtrack.webp" alt="The YouTrack connector page: an mcp row parked with a replaced credential, the tool list showing the last probe failed, and the In the chat card showing the syntax @youtrack:[&lt;PROJECT&gt;:]&lt;query&gt;" width="820" />

Issues, read through this workspace's MCP pool. YouTrack is the `mcp` kind, not a REST
connector of its own: the server is a definition in `mcp.json` with a token in its
header, and the connector row is the face on that binding. Pull the token and the row
stops answering in the same breath.

## The mention

`@youtrack:[<PROJECT>:]<query>`

| you write | you get |
| --- | --- |
| `@youtrack:AC:login bug` | issues in `AC` whose text matches that |
| `@youtrack:flaky test` | that search across every readable project |

A short upper-case word before the colon is a project key; without one, the whole text is
searched. The rows come back as id, summary and state — the same rows a dashboard panel
would draw — so a wide query costs a table, not a page of issue bodies.

Because it goes through the pool, the mention stops working the moment the token does.
That is the trade: no second credential store, no proxy of ours between the entity and
YouTrack.

## Where the credential lives

In this workspace's `mcp.json`, `0600`, as a header on the server's definition. A
definition that syncs from another machine arrives **parked** with the secret replaced by
`***`, so the shape travels and the token does not.

## The one write: Dispatch

Everything above is a read. The connector has exactly one write, and it is not
reached from a chat: an automation's **Dispatch** (see
[Automations → Dispatch](../automations.md#dispatch)) first searches the configured
project for open issues that already track the work; only fresh items become new
issues, a parent is created only when there is at least one fresh item, and reused
existing issues are linked without overwriting their fields. It lives in its own file,
`electron/connectors/youtrack/write.cjs`, and can create an issue, run a `relates to` /
`Priority` command, read State back, and search/read issues in one project
(`searchIssues`, `readIssue`) for the reuse check. Searches are read-only: no comment,
state, assignee or field is written for a reused issue, and a lookup failure writes
nothing for that item.

It uses this connector's own binding — the REST origin of the `url` in `mcp.json` and
its `Authorization` header — so there is no second credential, and pointing the
`url` at another tracker (a fake one on `localhost` for a test) moves the write with
it. The project keys come from the automation's settings; no board, sprint or project
is fixed in the code. No reply or log line carries the token, and nothing it writes
sets `tutorial-video`, a state, a comment or an assignee.

## Ask instead

You do not have to remember the syntax above. Say it in words and Entity matches
this connector before the turn starts, then hands the read to the model:

- “what's blocked in the sprint”
- “tiket yang masih open”
- “bugs assigned to me”

It answers to `youtrack`, `issue`, `ticket`, `tiket`, `sprint`, `backlog`, `bug`, `isu` — kept in this connector's descriptor, not in the chat.
A word this row does not claim is not answered here; adding one is a line in the same
file. Every sentence above is run against the router by
`tests/unit/connector-router.test.cjs`, so a documented example that stops working
fails the build.

→ [MCP servers](../mcp.md) — the `mcp` kind in full
→ [Connectors](../connectors.md) — the roster, the three kinds and the tiers
