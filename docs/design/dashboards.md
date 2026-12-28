# Connectors and dashboards

A connector is a folder on each side of the bridge, and its dashboard is somebody
else's rate limit. Read it before adding a connector, a tab, a cache or a read.

---

## A dashboard caches for a day, in a file

A dashboard is a handful of requests against somebody else's rate limit, and its
numbers move over days, not seconds. So the default for **any** dashboard in this
app is: **one read a day, stored on disk, refreshed only when someone asks.**
`electron/connectors/_read-cache.cjs` is the implementation, and **every** dashboard
uses it — eight copies of the same store was how the same three faults got into most
of them.

- **The cache is a file, not a variable.** `<ENTITY_HOME>/github-dashboard.json`
  (falling back to `~/.entity/`) holds the payload verbatim, the clock of the read,
  and the key it was read for. A restart must not spend the budget again, and
  `ENTITY_HOME` is honoured so a test or a demo never writes a developer's real
  home. **The file holds a set of answers, keyed, not one answer**: a single slot is
  a slot that thrashes the moment two callers ask differently (see below).
- **The TTL is a day, and it is one constant.** A shorter one buys nothing: a
  number that changed twice in fifteen minutes was never the number somebody asked
  about, and what a dashboard costs is requests, not milliseconds.
- **Only two things read again: the explicit verb and the expiry.** Opening the
  tab, leaving and coming back, reloading the window — all serve the stored
  answer. The Refresh button sends `force: true` and is the only way to read
  sooner than a day. The expiry does not withhold the answer, it *dates* it: it is
  painted and then re-read (see below).
- **The key names the caller's question, never the calendar.** The readable logins,
  the channel and the window *span* — so signing in, signing out or switching the
  active login misses the cache instead of drawing somebody else's numbers. **A key
  that contains a moving value is a cache that never hits**: `window.start` moves
  every day, so a key built on it guaranteed one full read a day, which is exactly
  the visit a person makes. The payload carries its own `window` and `readAt` and
  the page prints *those*, so an older answer cannot wear today's heading.
- **The key also names the caller, and callers differ.** The dashboard pane asks
  with an empty channel before its roster lands (`…|first|…`) and Refresh asks with
  the channel id; a one-slot file answers one of them and turns the other into a
  full read — paid for once, and it looked like "the cache does nothing". Store
  `CACHE_SLOTS` answers and prune the coldest.
- **A failed or rate-limited read is never cached.** Storing a refusal would
  re-serve it for a day. The tab keeps the last good numbers, stamps them with
  their `readAt`, and says what happened in its own banner. **A refusal is not an
  empty answer**: the metrics query *is* the answer, so a payload whose totals were
  refused is neither stored nor painted over good numbers — it keeps the last good
  payload and appends the calls that just failed, and a stored payload with no
  totals (saved by a build that did not know the difference) reads as a miss. Paid
  for once: a burst of concurrent token refreshes made Google answer `401` for a
  grant nobody touched, three refused reads were stored, and the dashboard opened
  instantly and empty.
- **One token refresh per grant at a time.** Two readers asking for the same stale
  token both refresh, and the loser gets a token Google has already moved past —
  which is a `401` storm that looks like a dead account. They share one promise.
- **The page prints the rule it follows.** The main process sends `cacheTtlMs` with
  every payload; the header stamp reads `read 3 h ago · cached until 18 Sep 09:40`
  and the card foot says `served from the 1-day cache` or `cached for 1 day`.
  **Never hardcode the duration in copy** — a `cached 15 min` label that outlives
  the constant is a lie about the app's own behaviour, and it was paid for once.
- **A cache the app cannot write is a miss, never an error.** Reads and writes are
  wrapped; a read-only home means the next visit asks the service again instead of
  failing the page.

### A stored answer is painted before the service is asked

`electron/connectors/_read-cache.cjs` is the one implementation, and
`electron/connectors/youtube-studio/dashboard.cjs` is the example to copy (its
refusal rule is the part that is its own).

- **A cached read is instant, or it is not a cache.** Serving the file in ~2 ms and
  a cold read in ~2.6 s are the two states; there is no third one where the page
  waits on the network for an answer it already has on disk.
- **An expired answer is served, marked `stale: true`.** The renderer adopts it,
  paints, and fires exactly one `force` read in the background; that read's answer is
  never stale, so this cannot loop. The stamp says `read 2 d ago · refreshing…` — a
  stale number that says it is stale is a fact, a blank pane is not.
- **`stale` is a flag, not a reason to hide.** It is set by expiry *or* by the
  stored payload's window having moved, because the two happen on the same clock.
- **A stale paint never blanks the page.** A background read that fails lands in
  `error`, which the pane prints only where there is no payload to draw; the numbers
  on screen keep their own `readAt`.
- **The numbers on screen belong to the chip that was pressed.** The payload names its
  own channel and window, so a channel chip or a window chip that moves makes what is
  painted somebody else's — it is dropped before the read starts, and the pane shows
  the same skeleton the first visit shows. Painting the previous channel's chart under
  this channel's name is the one way a dashboard can lie with no sentence saying so.
  An answer that arrives for a pick the person already left is discarded and the read
  re-issued, because the newer read was refused while that one was in flight.
- **A reading goes with the report it read.** Audience, Content Gap, Trendjacking and
  the playlist verdict are paragraphs about one channel's month; a new answer makes
  them somebody else's, so they are cleared with the numbers and the pane on screen
  fills again from the new report.
- **Independent reads ride together.** The ranked videos' metadata, the catalogue,
  the unreplied comments and the playlists inside the ranking were four `await`s in
  a row — most of a cold read. One `Promise.all`, and the same page is half the
  wait. `pool` inside each keeps the provider's own concurrency ceiling.

### A read-only dashboard still spends somebody's budget

Fitbit's dashboard (`electron/connectors/fitbit/dashboard.cjs`) is the second implementation,
and it adds the rules a limit *per hour* needs — the file cache above is a day's
worth and does not help a person flipping between yesterday and Tuesday.

- **Count the calls, and refuse before spending.** Every request is charged
  *before* its answer is judged, including a `429` and a `500`: those were calls.
  A day costs five, so an hour with four left is an hour that cannot answer, and
  the app says so without touching the network.
- **The reset time is quoted, never computed.** A `429` carries
  `fitbit-rate-limit-reset`; that number is the one on screen. Deriving a minute
  from our own clock would send someone back to a wall that is still there.
- **The timezone comes from the account, not the machine.** `user.timezone` is read
  with the device list, once an hour, and every day boundary is computed in it. A
  profile with no zone falls back to UTC and the page says so (`noTimezone`) — the
  OS zone is never a stand-in for somebody's account.
- **A `null` is not a zero.** A grant without the heart-rate scope answers `403` on
  two of the five reads; the day is still real, so the numbers are `—` with the
  reason beside them, and no cell prints `0 bpm`.
- **Read-only means no verb at all.** The tab has one control — Re-read — and there
  is no code path in the module that could write to the account. A button that
  implied one would be a promise about somebody else's data.
- **The gate is the account list, not a read.** The second tab is offered only when
  a `connected` account exists on the row; a locked tab keeps its place in the tab
  order, is `aria-disabled`, and states the reason underneath — never `disabled`,
  which would make that reason unreachable by keyboard.
- **A locked pane is absent, not empty.** `lock` is part of the pane's `v-if`, not
  only of the click handler: a mounted dashboard reads on mount, so a locked tab
  that still rendered its pane would spend an account's budget and show a day it has
  no grant for. Locked, the chain falls through to the overview pane, and
  `aria-controls` points at that pane's id because it is the one in the document.
- **The day is in the address.** `?tab=dashboard&day=YYYY-MM-DD` reopens the same
  day tomorrow; `today` is the absence of the parameter, `yesterday` is a word (it
  must still mean yesterday next week), and a value the app did not define is
  dropped on load rather than sent to the service.

### A week's shape is a union of intervals, and a column per local day

Google Calendar's dashboard (`electron/connectors/google-calendar/dashboard.cjs`) is the third, and
it adds the rules a *grid* needs. The reference diagnosis is One's calendar plugin;
the rules here are the ones that were wrong on the first attempt.

- **Busy minutes are a union of intervals, computed once.** Two invitations for the
  same hour are one hour of somebody's day. `unionMinutes()` is the only arithmetic
  for busy, per-kind and the meeting share — a per-event `sum` beside it lets the
  KPI say 23 h while the legend above it adds to 31 h.
- **A seven-day window is not seven columns.** It starts at the current minute, so
  it lands on eight local days and its last column stops mid-day. A grid that hard
  codes seven draws 23 of the 28 events while the totals count all of them; the
  track count comes from the columns (`--dcols`) and the partial column says so.
- **Columns are local days, never UTC ones.** A UTC day boundary is wrong for seven
  hours of every WIB day, and an event at 08:00 local would file itself under the
  previous column.
- **A chip is a legend, not a filter.** "Meetings · 16 h 30 · 52 %" names what the
  week was made of and has no press state; the calendar chips that *do* filter are
  a separate row, and when one is pressed the page says in one sentence which
  figures are whole-grant and which follow the chip.
- **Every bar, block and row carries the word, not only the colour** — `meeting` /
  `focus` / `personal` plus a tinted edge, so kind survives a colour-blind reader.
- **A kind never divides by a union it does not own.** The kind budget's percentage
  is against the minutes the chips name, so the row adds to 100 %; the meeting
  share is against busy minutes and says so in its own hint.

### A sentence read is compact and live, never a clipped dashboard

Google Calendar's `routing.read` (`electron/connectors/google-calendar/dashboard.cjs`)
reads through `dashboard()` and repacks the same events into compact rows, paged by a
7 600-character budget (ENTITY-153).

- **Never hand a model a payload clipped mid-JSON.** The dashboard shape is ~2 kB an
  event once attendees are attached; passed through `connector-digest` it was sliced
  at 7 000 characters inside an event, so the JSON was invalid and every event after
  the cut could not be listed. The routing read emits a small row per event (with
  organiser and attendee names/replies, but not the five-field attendee objects),
  carries the dashboard's `tiles` / `totals` / `kinds` for a whole-window read, and
  announces `truncated` / `nextPage` only when there is more.
- **Paging is gap-free.** Page N starts at the first event that did not fit on page
  N−1, so every event is reachable and none appears twice. "today" / "tomorrow"
  (`hari ini` / `besok`) narrow to that local day inside the dashboard window.
- **A stale cache is re-read live once.** The tab may paint a stale answer and
  refresh it in the background; a one-shot sentence has no background pass, so the
  routing read forces one live refresh instead of quoting days-old events as fresh.
  Only a real refresh failure falls back to the stored answer, still marked `stale`;
  an unticked calendar or a grant without `calendar.readonly` is reported as the new
  truth, not hidden behind old events.
- **The shared digest and Ask rail keep the same rule.** `connector-digest.rowsOf`
  and `connector-ask`'s `clipJson` no longer slice a JSON string at the budget — they
  shorten lists then keys and announce the cut in `truncated`, so any connector's
  routed or Ask-rail payload stays parseable.

## One page, one connector, one folder

A connector is **a folder on each side of the bridge**, and everything about it lives
in that folder:

```
electron/connectors/<id>/      src/connectors/<id>/
  connector.cjs  descriptor      <Name>Dashboard.vue   the tab's body
  mention.cjs    resolve/preview use<Name>.js          the renderer's read state
  dashboard.cjs  the read        <Name>Card.vue        its Overview card(s)
```

`electron/connectors/registry.cjs` lists those folders and derives the mention map,
the account heads and the call table from them; `connector-catalog.cjs` assembles its
connector half from the same descriptors, so a `work` block is written where the code
is. `src/connectors/dashboards.js` is the renderer's table of the same connectors
(hint, gate, answer, read), and `src/connectors/ConnectorDashboardPane.vue` maps a
kind to its body.

- **Adding a connector is creating a folder, not editing four tables.** The row id,
  the resolver kind and the mention head were three hand-kept maps in three files;
  they are now one descriptor, and a test (`tests/unit/connector-registry.test.cjs`)
  reads it. A descriptor also carries `dashboard { call, mode, kind }`, so the tab, its
  call and the renderer body cannot drift apart.
- **The page asks "may this tab open?"; it does not know the answer.**
  `src/connectors/dashboards.js` holds one entry per shipped dashboard —
  `dashboardKind()`, `dashboardHint()`, `gateFor()`, `answerGate()`, `readPane()`,
  and `paneShown()` for the two whose lock gates their render. Adding a dashboard is
  one entry there plus one pane body, not a seventh `if` in the page. It used to be
  seven: six copies of "which account list locks this tab" and six watchers that each
  re-checked one of them.
- **The body is one component, not a chain in the template.**
  `src/connectors/ConnectorDashboardPane.vue` maps `kind` to its body and wears the
  page's `$attrs` (`id`, `role`, `aria-labelledby`) so a body cannot name itself a
  different pane. A body that swapped its own id would make the strip's
  `aria-controls` per-connector.
- **A shared card names no connector.** `ConnectorAccountsCard` is drawn by every
  account-bearing connector, so its per-connector extras come from a table
  (`src/connectors/accountColumns.js`): today only Google Calendar has a column, and
  the card asks `accountColumn(id)` instead of testing the id itself. A new column is
  one entry there, not an `if` in shared UI.
- **Connector state lives in that connector's composable.** Clockify's key and the
  workspace it reads are `src/connectors/clockify/useClockify.js` and draw in
  `src/connectors/clockify/WorkspaceCard.vue`; Lynk.id's folder and the three verbs
  beside it are `src/connectors/lynk/useReportCard.js` and
  `src/connectors/lynk/ReportCard.vue`; GitHub, calendar, studio, Habitify, Fitbit and
  YouTrack keep theirs the same way. The page imports state, it never owns it — a
  `ref` on the page is one a child can only change by emit, which is the shape that
  produced the bug below.
- **One read envelope, not eight.** `src/connectors/parts/readClock.js` owns
  `ttlWords()`, `cachedUntil()` and `cacheNote()` — and **imports nothing**, so
  `tests/unit/read-clock.test.cjs` pins the rule instead of trusting eight reviewers.
  `parts/readStamp.js` adds the line that also prints *when* something was read, which
  needs `ago()`. The contract test fails a dashboard that types a unit (`'1 day'`) or
  formats a duration by itself.
- **The stylesheet stays one file, and that is a decision.** `styles/connector-page.css`
  is shared material: seven connectors draw the same `.dsh-*` band, KPI row and table,
  and splitting the file per folder would make every shared rule one that four folders
  could change without seeing each other. A connector's *own* rules live in a
  delimited block under its heading comment, which is the compromise the layout makes
  deliberately.
- **A gate made of two lists waits for both.** Lynk.id's lock is the folder *and* the
  accounts, and the accounts live on the connector row. A deep link that arrived before
  the roster did read an empty account list as "needs a Google account" and normalised
  `?tab=dashboard` to Overview — silently, because by the time anyone looked the gate was
  open again. `connectors.loaded` is now part of that gate's answer, exactly as it is for
  Fitbit's.
- **A gate has three states, not two.** Unread answers *not locked*, so a deep link is
  never refused before the read that would allow it lands. A gate that defaults to
  locked flashes a refusal at every reload.
- **A table lookup that can miss is answered before it is dereferenced.** The table's
  entries are `DASHBOARDS[kind]`, and `kind` is empty on every connector page with no
  tab (Tailscale, an MCP row, a custom connector). `DASHBOARDS[kind]?.gate(entry)`
  therefore yields `undefined`, and reading `.why` off it crashed every one of those
  pages. `src/connectors/gate.js` owns the shape (`UNREAD`, `OPEN_GATE`, `toGate()`)
  and is import-free so `tests/unit/connector-gate.test.cjs` can hold all three
  answers plus the `undefined` case. **Optional chaining is not a guard** — it moves
  the crash one line later.
- **A gate is answered again, not once.** The accounts card emits `changed` after a
  sign-in, a reauthorize or a removal, and the page re-asks with `force: true`, then
  re-reads the open pane. Answering it only on mount is a bug that has been paid for
  once: authentication succeeded, and the tab stayed locked until an F5. Nothing in
  this app may require a reload to show a grant that already landed.
- **A lock is made of one state, and the write updates that state.** Lynk.id's lock
  reads `lynkConfig.folderId` in the store; its settings card used to write through
  the read layer instead, so a folder picked on the page left the lock pointing at
  the folder that was there before and the tab stayed shut until a reload. One write
  now updates the state the lock is made of, then mirrors it into the read layer.
  Same failure, second time: *the thing you changed and the thing that is read must
  be the same object.*
- **The transition, not the value, closes a tab.** One watcher on `gate.locked`
  replaced the six per-connector ones: locked closes the open pane, unlocked
  re-reads it. Both directions are the same sentence — "the answer on screen is not
  the one this tab would produce now".
- **A locked tab is not a place.** A deep link into a locked dashboard is normalised
  to Overview, so the address and the pane in the document cannot disagree, and
  `aria-controls` always names a pane that exists.

## A 1 px label can add 900 px of page

`.sr-only` is `position: absolute; width: 1px`. Put it inside a table — as a
`<caption class="sr-only">` or a hidden cell label — and it has **no positioned
ancestor**, so its containing block is the initial one: it escapes the scroll box
that clips its table and its layout position extends the *document's* scrollable
area. Measured on the Clockify dashboard: three captions put the document at
1822 px in a 900 px window, so the page grew a second (browser) scrollbar and
~900 px of blank space under the content — while every dashboard without a caption
was fine.

- **The scroll box is the containing block.** `.dsh-tblscroll` carries
  `position: relative` for exactly this reason: the caption is then contained by the
  box it belongs to and clipped by the box's own `overflow`. The rule looks like
  decoration and is not; `tests/unit/connector-registry.test.cjs` fails if it is
  removed or if a dashboard gains an `sr-only` element without a positioned box
  around its table.
- **Two scrollbars is a bug, not a preference.** The app has exactly one page
  scroller (`.main-scroll`); anything that makes `document.scrollHeight` exceed the
  window is an element that escaped a clip. Check it by measuring, not by eye.
- **The two columns must end together.** `.dsh` is `align-items: start`, so the
  shorter column simply stops — and a rail that ends 269 px above the main column
  reads as a hole. Content order is the fix, not `stretch`: on the Clockify tab the
  week summary is the lead card of the wide column (it is the paragraph the rest of
  the page repeats) and the individual card is a rail card (one subject, three
  facts). Under 900 px the rail is two up, and its **last card spans both columns**,
  because the last rail card is the footnote and a footnote paired with a two-line
  card leaves a hole as tall as the footnote — 594 px on that tab.

## A folder of spreadsheets is copied, not queried

The Lynk.id dashboard reads a Drive folder of **seventy** spreadsheets. It used to read
them through the Sheets API — two requests each, one for the tabs and one for the values
— against a quota of **60 reads a minute for one person**. 140 reads for one dashboard
means the tab either crawled under a self-imposed pace or answered `429
RESOURCE_EXHAUSTED`, and `Refresh` asked for all of them again. The numbers below are
measured on the real folder, not estimated.

- **One request per file, against a quota that does not run out.** Drive's export
  endpoint hands over the whole workbook (`…/files/<id>/export?mimeType=…sheet`), and
  `electron/connectors/lynk/xlsx.cjs` reads it here. No dependency: an `.xlsx` is a ZIP
  of XML, so `node:zlib` inflates it and three parts are parsed — the workbook, its
  relationships, and one worksheet with the shared-string table.
- **The copy is a file, and it is the cache.** `<ENTITY_HOME>/lynk-sheets/<folder>/<file>.xlsx`
  plus `index.json` of the `modifiedTime` each copy was taken at. A second visit reads
  the folder listing (one request), sees nothing changed and opens the local files:
  measured **485 ms and zero per-file requests**, against 18 s and 140 reads before.
  A file that changed in Drive is the only one downloaded again.
- **`Refresh` is the only path that empties the copies.** `dashboard({ force })` throws
  the folder's copies away and takes them all again (measured: 11 s, 70 exports) — a
  person pressing it is saying "I do not believe what is on disk". `Forget folder` is
  the other question: it deletes the whole tree, because the folder id is the key.
  They are not the same button and must not become one.
- **The export renames tabs.** Excel's rules are applied to sheet names: 31 characters,
  and `:` becomes a space. So `Viral Hook Architect - Transactions` arrives as
  `Viral Hook Architect - Transact`, and `ClipMotive: AI-Powered …` loses the colon *and*
  the suffix. A tab is therefore matched by name **and**, when the name was cut, by its
  header — a date column beside a price column. Name-only matching read 11 of the 18
  tabs; name-then-header read all 18.
- **A serial's integer part is the day.** A `Tanggal` cell holds 46286.95 — the 21st at
  22:53 — so the day is `floor`, never `round`: rounding files the sale on the 22nd and
  the report disagrees with the sheet it came from. With that, the local path produced
  the API path's numbers exactly: 73 orders, Rp 3.038.000, 17 products, 12 months.
- **A file that cannot be copied is a sentence, not a zero.** It is counted apart from
  an unreadable header (`sheets.failed`), named in the payload, and the page says
  "Refresh takes them again". If *every* file fails, the read throws — an empty folder
  and a dead token are not the same answer.

## A connector is one row in one registry, not a name in seven maps

A connector has **three names**, and every mistake in this area has been one of them
drifting from another: the **row id** (`google-calendar` — the roster, the address),
the **resolver kind** (`calendar` — `connectorOfKind`, the module basename) and the
**mention head** (`gcal` — what a person actually types).

`electron/connectors/registry.cjs` declares all three once, per connector, and
`index.cjs`, `rpc.cjs` and `mention-ref.cjs` derive from it. Before it, the same
connector was mapped by a 12-case `switch`, a `SUFFIX` table, an `ACCOUNT_KIND` map
and a block of the call table — four hand-kept copies, which is how `@gcal:` came to
be a special case in three of them.

- **A connector's calls live beside the connector.** `calls` is `name → handler` in
  its registry entry, and `rpc.cjs` spreads `connectorRegistry.calls()` into the table
  without naming a module path. A call the renderer asks for is a call the main
  process has, because both come from one declaration.
- **Nothing here loads at startup.** Every `require` sits inside a function, so a
  dashboard a person never opens is never parsed. The seven dashboard modules are
  about five thousand lines; `rpc.cjs` used to require them at boot.
- **The registry is data, so a test can read it.**
  `tests/unit/connector-registry.test.cjs` asserts unique ids, kinds and heads; every
  head resolves to a module; `calls()` equals what the entries declare; `rpc.cjs`
  requires no connector module; every dashboard kind has a pane body and a table
  entry; and a catalog row that advertises a resolver is the row the registry names.
  That test replaces the fifteen-file folklore a person used to hold in their head.
- **A connector that needs the process asks for it, not for `rpc.cjs`.** Three
  optional hooks on a descriptor are the whole surface: `attach(call)` (the call
  table, for something that serves this app over HTTP), `fanout(event)` (the event
  stream, mirrored) and `shutdown()` (stop what it started, on quit). The registry
  aggregates them (`attachAll` / `fanoutAll` / `shutdownAll`), so `rpc.cjs` and
  `main.cjs` call the registry and never a connector's path. Tailscale is the one
  connector that uses all three; it is also the one with a *server* rather than a
  remote service, which is why the hooks exist at all.
- **Main answers facts; the renderer answers words.** The lock's *state* is read in
  the main process (a token exists, a grant holds a scope); the sentence a person
  reads is in the renderer's connector entry, so a wording change is not a
  main-process release. Entity is where the copy lives, because a dashboard is a
  screen and `electron/` has no screens.

## An account is added by a consent screen, or by a pasted token

Multi-account is one path, not one path per provider. An account-bearing connector
(`account: true`) reads its rows from `oauth-accounts.cjs`, its tokens from
`oauth-secrets.cjs`, and its provider from the `oauth`/`provider` fields of its
catalog entry. A mention's first segment is the account, `all` is every usable one,
and the resolver never touches a token itself — `_shared.cjs`'s `accessToken()` and
`accountScope()` are the only two entries.

- **A provider that cannot run a consent screen declares it, and gets a token form.**
  Threads has no per-install loopback redirect to register, so its provider row
  carries `pasteToken: true` and no `authorize`/`token`; the accounts card draws a
token field instead of a Connect button, and `oauth-accounts.adopt()` proves the token
  against the provider's own identity read (`GET /me` for Threads) before it writes a
  row. The username that comes back names the row — never what somebody typed — so a
  mistyped name cannot point two rows at one account.
- **A refresh shape belongs to the provider row, not to an `if` in the store.**
  Google and X refresh with a POSTed `refresh_token` form; Threads renews its own
  long-lived token with a **GET and the token alone** (`tokenRefresh: { url, grant }`).
  `oauth-accounts.cjs` has one branch for that shape, declared by the row, and no
  provider name in it. A second provider with the same shape is one row.
- **A secret that is used once is not stored.** The Threads app secret only upgrades a
  short-lived token to 60 days; the long-lived token renews itself, so keeping the
  secret would be one more thing to leak for no gain. `putToken` gets the token, never
  the secret.
- **One read per account, and the tab says which.** A dashboard is a screen, so it
  reads the account on screen (chips in the band); `all` belongs in the mention, where
  the rows are a list. An insight read across accounts groups by **metric**, not by
  account: eight lines with each account's figure, instead of twenty-four that spend
  the row ceiling on the first account.
