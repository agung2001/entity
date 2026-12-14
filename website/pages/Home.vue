<script setup>
import EntityMark from '../components/EntityMark.vue'
import { SHAPES } from '../../src/lib/markSvg.js'

/* The crew band walks every silhouette the app ships, twice, so the loop has
   no seam; neighbours take different colours, the same shape keeps its own. */
const CREW_COLORS = ['sun', 'ember', 'lime', 'mint', 'sky', 'orchid']
const row = SHAPES.map((shape, i) => ({
  shape: shape.id,
  color: CREW_COLORS[i % CREW_COLORS.length],
  delay: `${((i % 6) * 0.42).toFixed(2)}s`,
}))
const crew = [...row, ...row]
</script>

<template>
  <!-- ── hero ──────────────────────────────────────────────────────── -->
  <section class="hero" id="top">
    <div class="wrap hero-in">
      <!-- seven of the thirty silhouettes the app ships, one per assistant -->
      <div class="gang" aria-hidden="true">
        <div class="slot" style="--x:-212px;--y:16px;--r:-11deg;--d:0s;--z:1"><EntityMark shape="blob" color="mint" mood="😄" :width="88" /></div>
        <div class="slot" style="--x:-146px;--y:-44px;--r:8deg;--d:.5s;--z:0"><EntityMark shape="crystal" color="sky" :width="70" /></div>
        <div class="slot" style="--x:-74px;--y:26px;--r:-5deg;--d:1.1s;--z:2"><EntityMark shape="hex" color="orchid" mood="😎" :width="96" /></div>
        <div class="slot" style="--x:6px;--y:-30px;--r:4deg;--d:.2s;--z:3"><EntityMark shape="squircle" color="sun" mood="🤩" :width="124" /></div>
        <div class="slot" style="--x:84px;--y:20px;--r:-8deg;--d:.8s;--z:2"><EntityMark shape="cloud" color="lime" :width="82" /></div>
        <div class="slot" style="--x:148px;--y:-46px;--r:11deg;--d:1.4s;--z:0"><EntityMark shape="flower" color="ember" mood="😴" :width="66" /></div>
        <div class="slot" style="--x:214px;--y:14px;--r:-12deg;--d:.35s;--z:1"><EntityMark shape="house" color="orchid" :width="78" /></div>
      </div>

      <p class="eyebrow"><span class="pip"></span>Local-first agent workspace</p>
      <h1>One calm place for everything you ask AI to do.</h1>
      <p class="lede">
        An assistant is a Markdown file. A workspace is a folder. A conversation is a
        real <code>claude</code>, <code>codex</code>, <code>pi</code> or <code>gemini</code>
        process — one of eight agent CLIs — on your own machine.
      </p>
      <div class="cta-row">
        <a class="btn btn-accent btn-lg btn-stack" href="#download">
          <span>Download for macOS</span>
          <span class="btn-sub">Apple silicon · 118 MB</span>
        </a>
        <a class="btn btn-ghost btn-lg" href="#file">See it work</a>
      </div>
      <ul class="hero-facts">
        <li>8 agent CLIs</li>
        <li>macOS · Windows · Linux</li>
        <li>AGPL-3.0</li>
        <li>No account needed</li>
      </ul>
      <figure class="hero-shot">
        <span class="perch" aria-hidden="true"><EntityMark shape="gem" color="ember" mood="😄" :width="54" /></span>
        <div class="frame">
          <div class="frame-bar">
            <span class="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span>
            <span class="frame-path">northwind-studio</span>
            <span class="frame-tag">six assistants · one folder</span>
          </div>
          <img src="/assets/shots/studio.webp" width="1440" height="1000"
               alt="A studio workspace: six assistants with their harness marks, the year's spend chart and a calendar of the days each one worked.">
        </div>
        <figcaption class="shot-note">A studio workspace: six assistants, the year's spend, the days each one worked.</figcaption>
      </figure>
    </div>
  </section>

  <!-- ── the crew: every silhouette the app ships, walking ─────────── -->
  <section class="crew" aria-label="Every silhouette the app ships">
    <div class="crew-track" aria-hidden="true">
      <EntityMark v-for="(c, i) in crew" :key="i" :shape="c.shape" :color="c.color" :width="44" :style="`--d:${c.delay}`" />
    </div>
    <p class="crew-note">Thirty silhouettes · six colours · any mood — one per assistant, stored with the workspace</p>
  </section>

  <!-- ── harness strip ─────────────────────────────────────────────── -->
  <section class="strip">
    <div class="wrap strip-in">
      <p class="strip-lead">
        <b>It does not ship a model.</b>
        It runs the agent CLIs you already have, with the config you already wrote.
      </p>
      <ul class="harness" aria-label="Supported assistant CLIs">
        <li><img src="/assets/harness/claude.svg" alt="" width="15" height="15"><span>Claude Code</span><code>claude</code></li>
        <li><img src="/assets/harness/codex.svg" alt="" width="15" height="15"><span>Codex</span><code>codex</code></li>
        <li><img src="/assets/harness/opencode.svg" alt="" width="15" height="15"><span>opencode</span><code>opencode</code></li>
        <li><img src="/assets/harness/gemini.svg" alt="" width="15" height="15"><span>Gemini CLI</span><code>gemini</code></li>
        <li><img src="/assets/harness/pi.svg" alt="" width="15" height="15"><span>pi</span><code>pi</code></li>
        <li><img src="/assets/harness/ollama.svg" alt="" width="15" height="15"><span>Ollama</span><code>ollama</code></li>
        <li><img src="/assets/harness/hermes.svg" alt="" width="15" height="15"><span>Hermes Agent</span><code>hermes</code></li>
        <li><img src="/assets/harness/antigravity.svg" alt="" width="15" height="15"><span>Antigravity</span><code>agy</code></li>
      </ul>
    </div>
  </section>

  <!-- ── the body, with a doc-style rail ───────────────────────────── -->
  <div class="wrap doc">
    <aside class="rail" aria-label="On this page">
      <p class="rail-h">On this page</p>
      <nav class="rail-nav">
        <a href="#file" data-spy><span>01</span>The instruction is a file</a>
        <a href="#conversations" data-spy><span>02</span>Conversations you can re-read</a>
        <a href="#audit" data-spy><span>03</span>Nothing is simulated</a>
        <a href="#rooms" data-spy><span>04</span>Rooms, not projects</a>
        <a href="#screens" data-spy><span>05</span>One screen per job</a>
        <a href="#files" data-spy><span>06</span>Files, not a server</a>
        <a href="#cost" data-spy><span>07</span>What a run costs</a>
        <a href="#fits" data-spy><span>08</span>Where it fits</a>
      </nav>
      <p class="rail-note">v4.2.1 · AGPL-3.0<br>Runs on your machine</p>
    </aside>

    <div class="doc-body">

      <!-- 01 -->
      <section class="sec" id="file">
        <header class="sec-h reveal">
          <p class="sec-n">01</p>
          <h2>The instruction is a file.</h2>
          <p class="sec-sub">
            A little frontmatter decides the harness, the model and the folder. The body is
            the instruction. Both are plain text, so both are yours.
          </p>
        </header>

        <div class="split reveal">
          <div class="code">
            <div class="code-bar">
              <span class="code-path">northwind-studio / entities / brand-writer.md</span>
              <button class="copy" type="button" data-copy>Copy</button>
            </div>
            <pre><span class="p">---</span>
<span class="k">name</span><span class="p">:</span> brand-writer
<span class="k">harness</span><span class="p">:</span> claude
<span class="k">model</span><span class="p">:</span> claude-sonnet-4-5
<span class="k">dir</span><span class="p">:</span> ~/Documents/campaigns
<span class="p">---</span>
<span class="h"># Brand Writer</span>

You write for the studio: email, landing pages,
launch notes, the odd social post. Warm, plain,
never salesy.

<span class="h">## Rules</span>
<span class="b">- Lead with the reader's problem, not us.</span>
<span class="b">- One call to action per piece.</span>
<span class="b">- Read it aloud; cut what you would not say.</span></pre>
          </div>

          <ul class="facts-list">
            <li>
              <h3>Any editor</h3>
              <p>It is Markdown with a frontmatter block — not a form in a database. Open it in the one you already use.</p>
            </li>
            <li>
              <h3>Any version</h3>
              <p>Git sees a real file. Diff a brief, review a change, roll one back to last month.</p>
            </li>
            <li>
              <h3>Any person</h3>
              <p>Hand an assistant over by copying one file. Its skills and MCP servers travel with the workspace, not the file.</p>
            </li>
          </ul>
        </div>
      </section>

      <!-- 02 -->
      <section class="sec" id="conversations">
        <header class="sec-h reveal">
          <p class="sec-n">02</p>
          <h2>Conversations you can re-read.</h2>
          <p class="sec-sub">
            Ask in plain language. Long turns fold into steps you can open: what the
            assistant thought, what it ran, what came back.
          </p>
        </header>

        <figure class="shot wide reveal">
          <div class="frame">
            <div class="frame-bar"><span class="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="frame-path">northwind-studio / chat</span><span class="frame-tag">one turn, folded</span></div>
            <img src="/assets/shots/chat.webp" width="1440" height="1000"
                 alt="A launch-note answer above an expanded process fold listing its reasoning and the Read and Write tools, with the composer dock below showing machine, harness and MCP chips.">
          </div>
          <figcaption class="shot-note">A real turn: the answer, the steps that produced it, and the dock that sent it.</figcaption>
        </figure>

        <div class="pair reveal">
          <div class="fold" role="group" aria-label="A folded turn">
            <div class="fold-h">
              <span class="fold-caret" aria-hidden="true">▾</span>
              <span>4 steps</span>
              <span class="fold-meta">42 s · 12,480 tokens</span>
            </div>
            <ol class="fold-b">
              <li><span class="fold-t">Thought</span><span class="fold-x">The note asks for three claims the memo can back.</span><span class="fold-r">1.2 s</span></li>
              <li><span class="fold-t">Read</span><span class="fold-x"><code>~/Documents/campaigns/launch.md</code></span><span class="fold-r">0.3 s</span></li>
              <li><span class="fold-t">Write</span><span class="fold-x"><code>artifacts/launch-note.md</code></span><span class="fold-r">0.2 s</span></li>
            </ol>
          </div>
          <ul class="bullets">
            <li><b>A mention leaves a session.</b> Not a scrolled-past answer — a thread you can continue tomorrow.</li>
            <li><b><code>spawn 4</code> hands one instruction to four runs.</b> Compare them side by side, keep the best.</li>
            <li><b>Keep the answer.</b> Retry it, copy it, share a link, or save it into the workspace as a file.</li>
          </ul>
        </div>
      </section>

      <!-- 03 -->
      <section class="sec" id="audit">
        <header class="sec-h reveal">
          <p class="sec-n">03</p>
          <h2>Nothing is simulated.</h2>
          <p class="sec-sub">
            A missing binary, a signed-out CLI, a rate limit — each one is reported as a
            failed turn, not dressed up as an answer.
          </p>
        </header>

        <div class="split split-media reveal">
          <figure class="shot shot-narrow">
            <div class="frame">
              <div class="frame-bar"><span class="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="frame-path">northwind-studio / entity / timeline</span></div>
              <img src="/assets/shots/timeline.webp" width="1440" height="1000"
                   alt="A timeline of runs for one assistant, each row showing the day, the harness, the duration and how the turn ended.">
            </div>
          </figure>

          <div class="stack">
            <dl class="receipt">
              <div><dt>Process</dt><dd>A real <code>claude</code>, <code>codex</code>, <code>gemini</code>, <code>pi</code>, <code>opencode</code>, <code>ollama</code>, <code>hermes</code> or <code>agy</code> binary, started on this machine.</dd></div>
              <div><dt>Exit code</dt><dd>Zero or not. A failed turn stays failed; the retry is a decision, not a silent rerun.</dd></div>
              <div><dt>Transcript</dt><dd>Every thought, tool call and tool output, in the order it happened.</dd></div>
              <div><dt>Config</dt><dd>Your CLIs keep their own settings. No wrapper, no proxy, no rewritten config.</dd></div>
            </dl>
            <p class="small-note">When a machine has no binary or no signed-in session, the row says so before you spend a turn on it.</p>
          </div>
        </div>
      </section>

      <!-- 04 -->
      <section class="sec" id="rooms">
        <header class="sec-h reveal">
          <p class="sec-n">04</p>
          <h2>Rooms, not projects.</h2>
          <p class="sec-sub">
            A studio, a marketing desk, your notes. Each workspace owns its assistants,
            skills, files, MCP servers and history — one folder under <code>~/.entity/</code>.
          </p>
        </header>

        <div class="split split-media reveal">
          <div class="stack">
            <ul class="bullets">
              <li><b>Copy the folder</b> to another machine and it still opens. Nothing needs a running database.</li>
              <li><b>Export the workspace</b> as one file, or point the app at a server so a team shares the same one.</li>
              <li><b>Keep one private.</b> Your own shelf is never shared or synced, even in a shared room.</li>
            </ul>
            <div class="tree" aria-label="Workspace folder layout">
              <p class="tree-h">~/.entity/workspaces/northwind-studio/</p>
              <pre><span class="d">entities/brand-writer.md</span>   frontmatter + instructions
<span class="d">skills/&lt;name&gt;/SKILL.md</span>    the workspace library
<span class="d">mcp.json</span>                   servers every assistant sees
<span class="d">chats/&lt;threadId&gt;.json</span>     one conversation per file
<span class="d">artifacts/&lt;path&gt;</span>          the deliverables
<span class="d">runs/&lt;runId&gt;.jsonl</span>        an append-only run log</pre>
            </div>
          </div>

          <figure class="shot">
            <div class="frame">
              <div class="frame-bar"><span class="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="frame-path">workspaces</span></div>
              <img src="/assets/shots/workspaces.webp" width="1440" height="1000"
                   alt="The workspace picker: three workspaces with their assistant, chat and artifact counts, and the form to start a new one.">
            </div>
          </figure>
        </div>
      </section>

      <!-- 05 -->
      <section class="sec" id="screens">
        <header class="sec-h reveal">
          <p class="sec-n">05</p>
          <h2>One screen per job.</h2>
          <p class="sec-sub">
            Not a dashboard of everything. Six small screens, each answering one question
            you actually ask in a week.
          </p>
        </header>

        <div class="cards reveal">
          <article class="card">
            <div class="card-shot"><img src="/assets/shots/skills.webp" width="1440" height="1000" alt="The skills library, each skill a row with the harness it came from."></div>
            <div class="card-b">
              <h3>Skills <code>skills/</code></h3>
              <p>The library each harness already wrote, in one place. Read one, copy one, add your own.</p>
            </div>
          </article>
          <article class="card">
            <div class="card-shot"><img src="/assets/shots/machines.webp" width="1440" height="1000" alt="The machine fleet: each machine with the harnesses it has and whether they answer."></div>
            <div class="card-b">
              <h3>Machines</h3>
              <p>Which machine a run happened on, which harnesses it has, and which of them answer.</p>
            </div>
          </article>
          <article class="card">
            <div class="card-shot"><img src="/assets/shots/artifacts.webp" width="1440" height="1000" alt="The artifact shelf with deliverables, their owners and when each was last opened."></div>
            <div class="card-b">
              <h3>Artifacts</h3>
              <p>What the assistants actually produced — shared, archived, and still on disk.</p>
            </div>
          </article>
          <article class="card">
            <div class="card-shot"><img src="/assets/shots/connectors.webp" width="1440" height="1000" alt="The connectors roster: MCP servers, CLI rows and REST services, each with its scope and health."></div>
            <div class="card-b">
              <h3>Connectors <code>@gmail:</code></h3>
              <p>Twenty services in one roster. Each row states its scope and whether its credential still works.</p>
            </div>
          </article>
          <article class="card">
            <div class="card-shot"><img src="/assets/shots/learning.webp" width="1440" height="1000" alt="The Learning dialog: a conversation count with presets, a date range and a Review button."></div>
            <div class="card-b">
              <h3>Learning</h3>
              <p>Ten threads read, a sharper brief proposed as a diff. Applied only when you click.</p>
            </div>
          </article>
          <article class="card">
            <div class="card-shot"><img src="/assets/shots/activity.webp" width="1440" height="1000" alt="The activity journal: a bar chart of the last fourteen days and every thread the workspace started, grouped by day."></div>
            <div class="card-b">
              <h3>Activity</h3>
              <p>Every conversation the workspace started, and the sessions it can still pick up.</p>
            </div>
          </article>
        </div>
        <p class="cards-note"><kbd>⌘K</kbd> opens everything — every screen, assistant and setting. <kbd>⌘/</kbd> searches the list in front of you.</p>
      </section>

      <!-- 06 -->
      <section class="sec band" id="files">
        <div class="band-in">
          <header class="sec-h reveal">
            <p class="sec-n">06</p>
            <h2>Files, not a server.</h2>
            <p class="sec-sub">
              Nothing here needs a running service. A workspace is a folder you can open in
              Finder, read with <code>grep</code>, and delete when you are done.
            </p>
          </header>

          <div class="band-grid reveal">
            <div class="band-cell">
              <h3>No database</h3>
              <p>Markdown for instructions, JSON for chats, JSONL for runs. Copy the folder and the workspace travels whole.</p>
            </div>
            <div class="band-cell">
              <h3>No lock-in</h3>
              <p>You can read every file without this app. The app is a way to work in them, not a place they are trapped.</p>
            </div>
            <div class="band-cell">
              <h3>No upload</h3>
              <p>The CLIs run on this machine, in the folder you named. What leaves is what the harness itself sends.</p>
            </div>
          </div>
        </div>
      </section>

      <!-- 07 -->
      <section class="sec" id="cost">
        <header class="sec-h reveal">
          <p class="sec-n">07</p>
          <h2>What a run costs.</h2>
          <p class="sec-sub">
            Duration, tokens and price are what the harness reported — not an estimate this
            app invented.
          </p>
        </header>

        <div class="split split-media reveal">
          <figure class="shot">
            <div class="frame">
              <div class="frame-bar"><span class="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="frame-path">northwind-studio / usage</span></div>
              <img src="/assets/shots/usage.webp" width="1440" height="1000"
                   alt="The usage screen: spend by day and by assistant, with the harness each run used and its share of the total.">
            </div>
            <figcaption class="shot-note">Sample workspace. Figures are what each harness reported.</figcaption>
          </figure>

          <div class="stack">
            <div class="ledger" role="table" aria-label="Four sample runs and what each cost">
              <div class="ledger-h" role="row">
                <span role="columnheader">The last four runs</span>
                <span role="columnheader">Reported cost</span>
              </div>
              <div class="ledger-r" role="row">
                <span role="cell"><b>Mon 8 Dec · brief</b><i>claude · 1 m 42 s · 18.4k tokens</i></span>
                <span class="ledger-c" role="cell">$0.21</span>
              </div>
              <div class="ledger-r" role="row">
                <span role="cell"><b>Mon 8 Dec · brief</b><i>codex · 0 m 58 s · 9.1k tokens</i></span>
                <span class="ledger-c" role="cell">$0.08</span>
              </div>
              <div class="ledger-r" role="row">
                <span role="cell"><b>Sun 7 Dec · memo</b><i>pi · 3 m 04 s · 41.2k tokens</i></span>
                <span class="ledger-c" role="cell">$0.34</span>
              </div>
              <div class="ledger-r is-fail" role="row">
                <span role="cell"><b>Sun 7 Dec · memo</b><i>gemini · 0 m 12 s · no tokens</i></span>
                <span class="ledger-c" role="cell">not signed in</span>
              </div>
            </div>
            <ul class="bullets">
              <li><b>Per run, per assistant, per month.</b> The same numbers you would otherwise reconstruct from a bill.</li>
              <li><b>A failed run is a row too.</b> It cost nothing and it says why, instead of disappearing from the total.</li>
            </ul>
          </div>
        </div>
      </section>

      <!-- 08 -->
      <section class="sec" id="fits">
        <header class="sec-h reveal">
          <p class="sec-n">08</p>
          <h2>Where it fits.</h2>
          <p class="sec-sub">
            It is not only for code. The screenshots on this page are one workspace doing
            all of it.
          </p>
        </header>

        <ul class="fits reveal">
          <li>
            <p class="fit-k">Campaigns &amp; budgets</p>
            <p class="fit-t">A brief drafted, a spend checked, a note for the client — the same assistant, three folders.</p>
            <p class="fit-m">claude · codex</p>
          </li>
          <li>
            <p class="fit-k">Research memos</p>
            <p class="fit-t">Papers read with <code>@arxiv:</code>, sources kept, the memo left as an artifact.</p>
            <p class="fit-m">pi · gemini</p>
          </li>
          <li>
            <p class="fit-k">Support inboxes</p>
            <p class="fit-t">Mail read through <code>@gmail:</code>, the reply drafted, nothing sent without you.</p>
            <p class="fit-m">claude · pi</p>
          </li>
          <li>
            <p class="fit-k">Travel &amp; itineraries</p>
            <p class="fit-t">Flights, bookings and a day-by-day plan, kept in the workspace instead of a chat that scrolls away.</p>
            <p class="fit-m">codex · hermes</p>
          </li>
          <li>
            <p class="fit-k">Code &amp; releases</p>
            <p class="fit-t">One assistant per repository, on the machine that holds it, with the CLI you already trust.</p>
            <p class="fit-m">claude · opencode</p>
          </li>
        </ul>
      </section>
    </div>
  </div>

  <!-- ── download ──────────────────────────────────────────────────── -->
  <section class="download" id="download">
    <div class="wrap dl-in">
      <div class="dl-copy reveal">
        <p class="eyebrow on-night"><span class="pip"></span>Download</p>
        <h2>One download.<br>Then it is yours.</h2>
        <p class="dl-lede">
          Free, AGPL-3.0, no account. Install the CLIs you already use once, and never open
          a terminal for this app again.
        </p>
        <p class="dl-req">macOS 14+ · Windows 11 &amp; 10 · Linux x86_64 · 260 MB of disk</p>
      </div>

      <div class="dl-grid reveal">
        <a class="dl-card is-primary" href="https://github.com/agung2001/entity/releases/latest">
          <span class="dl-os">macOS</span>
          <span class="dl-arch">Apple silicon</span>
          <span class="dl-fact">universal · .dmg</span>
          <span class="dl-go">Download <span aria-hidden="true">↓</span></span>
        </a>
        <a class="dl-card" href="https://github.com/agung2001/entity/releases/latest">
          <span class="dl-os">macOS</span>
          <span class="dl-arch">Intel</span>
          <span class="dl-fact">universal · .dmg</span>
          <span class="dl-go">Download <span aria-hidden="true">↓</span></span>
        </a>
        <a class="dl-card" href="https://github.com/agung2001/entity/releases/latest">
          <span class="dl-os">Windows</span>
          <span class="dl-arch">11 &amp; 10</span>
          <span class="dl-fact">.exe</span>
          <span class="dl-go">Download <span aria-hidden="true">↓</span></span>
        </a>
        <a class="dl-card" href="https://github.com/agung2001/entity/releases/latest">
          <span class="dl-os">Linux</span>
          <span class="dl-arch">x86_64</span>
          <span class="dl-fact">AppImage</span>
          <span class="dl-go">Download <span aria-hidden="true">↓</span></span>
        </a>
      </div>

      <p class="dl-foot">
        <span>Version and checksums are on the release itself.</span>
        <a href="https://github.com/agung2001/entity/releases">All releases and checksums →</a>
      </p>
    </div>
  </section>
</template>
