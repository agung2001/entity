<script setup>
import { computed } from 'vue'
import EntityMark from '@/components/EntityMark.vue'

/**
 * The team column: the run's control room.
 *
 * It is not a second transcript. It answers, in order, the three questions a
 * person has while a team works: who is in the room and what are they doing,
 * what is left on the board, and what has been said and concluded. Every row
 * carries the verb that applies to it and nothing else.
 */
const props = defineProps({
  info: { type: Object, default: null },
  open: { type: Boolean, default: true },
})
const emit = defineEmits(['close', 'target', 'open-session', 'stop-member', 'review', 'nudge'])

const team = computed(() => props.info?.team || null)
const members = computed(() => props.info?.members || [])
const lead = computed(() => members.value.find((member) => member.role === 'lead') || null)
const crew = computed(() => members.value.filter((member) => member.role !== 'lead'))
const tasks = computed(() => props.info?.tasks?.tasks || [])
const inbox = computed(() => (props.info?.inbox || []).slice(-6).reverse())
const verdict = computed(() => props.info?.verdict || null)
const plan = computed(() => props.info?.plan || null)

const working = computed(() => members.value.filter((member) => member.state === 'working'))
const done = computed(() => tasks.value.filter((task) => task.state === 'done').length)
const failed = computed(() => tasks.value.filter((task) => task.state === 'failed').length)
const percent = computed(() =>
  tasks.value.length ? Math.round((done.value / tasks.value.length) * 100) : 0,
)
const tone = computed(() => {
  if (verdict.value) return verdict.value.pass ? 'ok' : 'bad'
  if (working.value.length) return 'live'
  if (props.info?.state?.closed) return 'quiet'
  return 'plan'
})
const stateWord = computed(() => {
  const info = props.info || {}
  if (info.verdict) return info.verdict.pass ? 'passed' : 'failed'
  if (info.state?.closed) return 'stopped'
  if (!info.plan) return 'no plan yet'
  if (!info.plan.approvedAt) return 'planning'
  if (working.value.length) return `${working.value.length} working`
  return 'idle'
})

const memberTask = (name) => {
  const entry = props.info?.state?.members?.[name]
  return tasks.value.find((task) => task.id === entry?.taskId) || null
}

const stateOf = (member) => {
  if (member.role === 'lead') return verdict.value ? 'done' : 'idle'
  if (member.state === 'working') return 'working'
  if (member.state === 'failed') return 'failed'
  if (member.closed) return 'closed'
  return 'idle'
}

/** A report is Markdown; a one-line preview is not. */
const plain = (value) =>
  String(value || '')
    .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()

const whatOf = (member) => {
  if (member.role === 'lead') {
    if (verdict.value) return 'Wrote the verdict.'
    if (!plan.value) return 'Waiting for you: no plan yet.'
    if (!plan.value.approvedAt) return 'Plan written, waiting for your approval.'
    return 'Waiting on the board.'
  }
  const state = stateOf(member)
  if (state === 'working') {
    const task = memberTask(member.name)
    return task ? `${task.id} · ${task.title}` : 'Working.'
  }
  if (state === 'failed') return plain(member.error || 'Its last turn failed.').slice(0, 200)
  if (member.report) return plain(member.report).slice(0, 220)
  if (member.turns) return `${member.turns} turn${member.turns === 1 ? '' : 's'}, no report.`
  return ''
}

/** 80 000 → "1m 20s": a turn's length is read, not measured in seconds. */
const duration = (ms) => {
  const total = Math.max(0, Math.round(Number(ms) / 1000))
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`
}

const stampOf = (member) => {
  const bits = []
  if (member.ms) bits.push(duration(member.ms))
  if (member.turns) bits.push(`${member.turns}×`)
  if (member.costUsd) bits.push(`$${Number(member.costUsd).toFixed(2)}`)
  return bits.join(' · ')
}

const verdictKind = computed(() =>
  verdict.value?.proof === 'command' ? 'verified' : 'judged',
)
</script>

<template>
  <aside v-if="info" class="team-panel" :data-open="open ? '1' : '0'" aria-label="Team">
    <header class="tp-top">
      <div class="tp-top-main">
        <span class="tp-eyebrow">The run</span>
        <span class="tp-state" :data-tone="tone">
          <i aria-hidden="true"></i>{{ stateWord }}
        </span>
      </div>
      <button class="tp-hide" type="button" title="Hide the team column" @click="emit('close')">
        Hide
      </button>
    </header>

    <div class="tp-scroll">
      <!-- the lead is not a member: it is who the members answer to -->
      <section v-if="lead" class="tp-sec">
        <header class="tp-sec-h"><span>Lead</span></header>
        <div class="tp-agent tp-agent--lead" :data-state="stateOf(lead)">
          <EntityMark mini :entity="lead.name" class="tp-mark" />
          <div class="tp-main">
            <div class="tp-line">
              <b>{{ lead.name }}</b>
              <span class="tp-model">{{ lead.harness }} · {{ lead.model || 'default' }}</span>
            </div>
            <p class="tp-what">{{ whatOf(lead) }}</p>
          </div>
          <span class="tp-dot" :data-state="stateOf(lead)" :title="stateOf(lead)"></span>
        </div>
      </section>

      <section class="tp-sec">
        <header class="tp-sec-h">
          <span>Members</span>
          <b>{{ crew.length }}</b>
        </header>
        <div v-for="member in crew" :key="member.name" class="tp-agent" :data-state="stateOf(member)">
          <EntityMark mini :entity="member.name" class="tp-mark" />
          <div class="tp-main">
            <div class="tp-line">
              <b>{{ member.name }}</b>
              <span class="tp-role">{{ member.role }}</span>
              <span class="tp-stamp">{{ stampOf(member) }}</span>
            </div>
            <div class="tp-model">{{ member.harness }} · {{ member.model || 'default' }}</div>
            <p v-if="whatOf(member)" class="tp-what">{{ whatOf(member) }}</p>
          </div>
          <div class="tp-actions">
            <button
              v-if="member.session"
              class="tp-act"
              type="button"
              :title="`Open ${member.name}'s session`"
              :aria-label="`Open ${member.name}'s session`"
              @click="emit('open-session', member.session)"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                <path d="M6 3.5h6.5V10M12 4L6.5 9.5M3.5 6v6.5H10" />
              </svg>
            </button>
            <button
              class="tp-act"
              type="button"
              :title="`Message ${member.name}`"
              :aria-label="`Message ${member.name}`"
              @click="emit('target', member.name)"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                <path d="M2.5 3.5h11v7h-6l-3 2.4v-2.4h-2z" />
              </svg>
            </button>
            <button
              v-if="stateOf(member) === 'working' && member.session"
              class="tp-act tp-act--stop"
              type="button"
              :title="`Stop ${member.name}`"
              :aria-label="`Stop ${member.name}`"
              @click="emit('stop-member', member.session)"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <rect x="4.5" y="4.5" width="7" height="7" rx="1" />
              </svg>
            </button>
          </div>
        </div>
      </section>

      <section class="tp-sec">
        <header class="tp-sec-h">
          <span>Tasks</span>
          <b>{{ done }} of {{ tasks.length }}</b>
          <button v-if="plan && !plan.approvedAt" class="tp-sec-act" type="button" @click="emit('review')">
            Review
          </button>
        </header>
        <div v-if="tasks.length" class="tp-progress" :data-tone="failed ? 'bad' : done === tasks.length ? 'ok' : 'live'">
          <i :style="{ width: `${percent}%` }"></i>
        </div>
        <button
          v-for="task in tasks"
          :key="task.id"
          class="tp-task"
          type="button"
          :data-state="task.state"
          :title="task.state === 'done' ? task.report : `Message ${task.who[0]} about ${task.id}`"
          @click="task.state !== 'done' && nudge(task)"
        >
          <span class="tp-task-state">
            <svg v-if="task.state === 'done'" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M1.5 5.4L3.8 7.7 8.5 2.6" />
            </svg>
            <i v-else-if="task.state === 'doing'"></i>
          </span>
          <span class="tp-task-main">
            <span class="tp-task-t">{{ task.title }}</span>
            <span class="tp-task-meta">
              <EntityMark mini :badge="false" :entity="task.who[0]" class="tp-task-mark" />
              <span class="tp-task-who">{{ task.who.join(' + ') }}</span>
              <span class="tp-task-state-word">{{ task.state }}</span>
              <span v-if="task.after.length" class="tp-task-after">after {{ task.after.join(', ') }}</span>
            </span>
          </span>
        </button>
        <p v-if="!tasks.length" class="tp-empty">
          No board yet. Approve the plan and the tasks appear here.
        </p>
      </section>

      <section class="tp-sec">
        <header class="tp-sec-h">
          <span>Messages</span>
          <b>{{ (info.inbox || []).length }}</b>
        </header>
        <div v-if="inbox.length" class="tp-mail">
          <div v-for="message in inbox" :key="message.id" class="tp-mail-item">
            <span class="tp-mail-route">{{ message.from }} → {{ message.to }}</span>
            <span class="tp-mail-text">{{ message.text }}</span>
          </div>
        </div>
        <p v-else class="tp-empty">Nothing said yet.</p>
      </section>

      <section v-if="verdict" class="tp-sec">
        <header class="tp-sec-h">
          <span>Verdict</span>
          <b>{{ verdictKind }}</b>
        </header>
        <div class="tp-verdict" :data-tone="verdict.pass ? 'ok' : 'bad'">
          <div class="tp-verdict-top">
            <span class="tp-verdict-word">{{ verdict.pass ? 'Passed' : 'Not done' }}</span>
            <span class="tp-verdict-how">
              {{ verdict.proof === 'command' ? 'command run by Entity' : `judged by ${team?.leader}` }}
            </span>
          </div>
          <template v-if="verdict.proof === 'command'">
            <div class="tp-check">
              <code>{{ verdict.check?.cmd }}</code>
              <span class="tag tag--quiet">exit {{ verdict.check?.exit }}</span>
            </div>
            <pre v-if="verdict.check?.output" class="tp-out">{{ verdict.check.output }}</pre>
          </template>
          <template v-else>
            <p v-if="verdict.done" class="tp-done"><span>done when</span> {{ verdict.done }}</p>
            <pre v-if="verdict.evidence" class="tp-out">{{ verdict.evidence }}</pre>
          </template>
          <ul v-if="verdict.fails?.length" class="tp-fails">
            <li v-for="(fail, index) in verdict.fails" :key="index">
              <span class="where">{{ fail.where }}</span>
              <span>{{ fail.why }}</span>
            </li>
          </ul>
          <p v-if="verdict.next" class="tp-next">{{ verdict.next }}</p>
        </div>
      </section>
    </div>

    <footer class="tp-foot">
      <span><kbd>↑↓</kbd> agent</span>
      <span><kbd>⏎</kbd> open</span>
      <span><kbd>x</kbd> stop</span>
    </footer>
  </aside>
</template>

<style scoped>
/* ── the column's own shell ─────────────────────────────────────────── */
.tp-top {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--border);
}
.tp-top-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.tp-eyebrow {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--ink-2);
}
.tp-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.03em;
  color: var(--muted);
}
.tp-state i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--border-strong);
}
.tp-state[data-tone='live'] {
  color: var(--accent-ink);
}
.tp-state[data-tone='live'] i {
  background: var(--accent);
  box-shadow: 0 0 0 0 color-mix(in oklab, var(--accent) 55%, transparent);
  animation: tp-pulse 1.6s ease-out infinite;
}
.tp-state[data-tone='ok'] {
  color: var(--ok-ink);
}
.tp-state[data-tone='ok'] i {
  background: var(--ok);
}
.tp-state[data-tone='bad'] {
  color: var(--danger);
}
.tp-state[data-tone='bad'] i {
  background: var(--danger);
}
@keyframes tp-pulse {
  0% {
    box-shadow: 0 0 0 0 color-mix(in oklab, var(--accent) 55%, transparent);
  }
  70% {
    box-shadow: 0 0 0 4px transparent;
  }
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}
.tp-hide {
  margin-left: auto;
  border: 0;
  background: none;
  padding: 0;
  font-family: var(--mono);
  font-size: var(--fs-meta);
  letter-spacing: 0.03em;
  color: var(--muted);
  cursor: pointer;
}
.tp-hide:hover {
  color: var(--ink);
}

/* ── sections: one rhythm, one header ───────────────────────────────── */
.tp-sec {
  padding: 4px 0 10px;
  border-bottom: 1px solid var(--border);
}
.tp-sec:last-child {
  border-bottom: 0;
}
.tp-sec-h {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px 5px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--muted);
}
.tp-sec-h b {
  font-weight: 500;
  letter-spacing: 0.02em;
  color: var(--ink-2);
  text-transform: none;
}
.tp-sec-act {
  margin-left: auto;
  border: 0;
  background: none;
  padding: 0;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.03em;
  color: var(--accent-ink);
  cursor: pointer;
  text-transform: none;
}
.tp-sec-act:hover {
  text-decoration: underline;
}

/* ── an agent ───────────────────────────────────────────────────────── */
.tp-agent {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  gap: 9px;
  padding: 7px 14px 8px;
  align-items: start;
}
.tp-agent + .tp-agent {
  border-top: 1px solid color-mix(in oklab, var(--border) 60%, transparent);
}
.tp-agent:hover {
  background: color-mix(in oklab, var(--surface) 70%, var(--bg));
}
.tp-agent .tp-mark {
  width: 28px;
  height: 28px;
  margin-top: 1px;
}
.tp-agent--lead {
  padding-bottom: 4px;
}
.tp-main {
  min-width: 0;
}
.tp-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
.tp-line b {
  font-size: var(--fs-small);
  font-weight: 600;
  letter-spacing: -0.01em;
  white-space: nowrap;
}
.tp-role {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.tp-stamp {
  margin-left: auto;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  color: var(--muted);
  white-space: nowrap;
}
.tp-model {
  margin-top: 1px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.02em;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tp-what {
  margin: 4px 0 0;
  font-size: var(--fs-secondary);
  line-height: 1.45;
  color: var(--ink-2);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.tp-agent[data-state='working'] .tp-what {
  color: var(--ink);
}
.tp-actions {
  display: flex;
  flex-direction: row;
  gap: 2px;
  align-items: center;
  align-self: center;
  opacity: 0.45;
  transition: opacity 0.14s ease;
}
.tp-agent:hover .tp-actions {
  opacity: 1;
}
.tp-act {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--ink-2);
  cursor: pointer;
}
.tp-act:hover {
  border-color: var(--border-strong);
  background: var(--bg);
  color: var(--ink);
}
.tp-act svg {
  width: 12px;
  height: 12px;
}
.tp-act--stop:hover {
  border-color: color-mix(in oklab, var(--danger) 40%, var(--border-strong));
  color: var(--danger);
}
/* one dot for the state, in the only place a row can carry it without a word */
.tp-dot {
  width: 6px;
  height: 6px;
  margin-top: 8px;
  border-radius: 50%;
  justify-self: end;
  background: var(--border-strong);
}
.tp-dot[data-state='working'] {
  background: var(--accent);
}
.tp-dot[data-state='idle'] {
  background: color-mix(in oklab, var(--ok) 60%, var(--border-strong));
}
.tp-dot[data-state='failed'] {
  background: var(--danger);
}
.tp-dot[data-state='done'] {
  background: var(--ok);
}

/* ── the board ──────────────────────────────────────────────────────── */
.tp-progress {
  height: 2px;
  margin: 0 14px 5px;
  border-radius: var(--r-2xs);
  background: var(--border);
  overflow: hidden;
}
.tp-progress i {
  display: block;
  height: 100%;
  background: var(--ok);
  transition: width 0.3s ease;
}
.tp-progress[data-tone='live'] i {
  background: var(--accent);
}
.tp-progress[data-tone='bad'] i {
  background: var(--danger);
}
.tp-task {
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr);
  gap: 8px;
  align-items: start;
  width: 100%;
  padding: 6px 14px 7px;
  border: 0;
  background: none;
  text-align: left;
  cursor: pointer;
}
.tp-task + .tp-task {
  border-top: 1px solid color-mix(in oklab, var(--border) 55%, transparent);
}
.tp-task:hover {
  background: color-mix(in oklab, var(--surface) 70%, var(--bg));
}
.tp-task-state {
  margin-top: 4px;
  display: grid;
  place-items: center;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 1px solid var(--border-strong);
  color: var(--muted);
}
.tp-task-state svg {
  width: 8px;
  height: 8px;
}
.tp-task[data-state='done'] .tp-task-state {
  background: var(--ok);
  border-color: var(--ok);
  color: var(--bg);
}
.tp-task[data-state='doing'] .tp-task-state {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.tp-task[data-state='doing'] .tp-task-state i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent-ink);
}
.tp-task[data-state='failed'] .tp-task-state {
  border-color: var(--danger);
  background: var(--danger-soft);
}
.tp-task-main {
  min-width: 0;
}
.tp-task-t {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: var(--fs-small);
  line-height: 1.4;
  color: var(--ink-2);
}
.tp-task[data-state='done'] .tp-task-t {
  color: var(--muted);
  text-decoration: line-through;
  text-decoration-color: var(--border-strong);
}
.tp-task-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 3px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.02em;
  color: var(--muted);
}
.tp-task .tp-task-mark {
  width: 12px;
  height: 12px;
  flex: none;
}
.tp-task-who {
  color: var(--ink-2);
}
.tp-task-state-word {
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.tp-task-after::before {
  content: '↳ ';
}

/* ── messages ───────────────────────────────────────────────────────── */
.tp-mail {
  display: grid;
  gap: 3px;
  padding: 0 14px 2px;
}
.tp-mail-item {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 7px;
  align-items: baseline;
  font-size: var(--fs-secondary);
}
.tp-mail-route {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.02em;
  color: var(--ink-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tp-mail-text {
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tp-mail-item:hover .tp-mail-text {
  white-space: normal;
}

/* ── the verdict ────────────────────────────────────────────────────── */
.tp-verdict {
  margin: 0 14px;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tp-verdict[data-tone='ok'] {
  border-color: color-mix(in oklab, var(--ok) 34%, var(--border));
  background: color-mix(in oklab, var(--ok) 7%, var(--bg));
}
.tp-verdict[data-tone='bad'] {
  border-color: color-mix(in oklab, var(--danger) 32%, var(--border));
  background: color-mix(in oklab, var(--danger) 6%, var(--bg));
}
.tp-verdict-top {
  display: flex;
  align-items: baseline;
  gap: 7px;
}
.tp-verdict-word {
  font-size: var(--fs-small);
  font-weight: 600;
  letter-spacing: -0.01em;
}
.tp-verdict[data-tone='ok'] .tp-verdict-word {
  color: var(--ok-ink);
}
.tp-verdict[data-tone='bad'] .tp-verdict-word {
  color: var(--danger);
}
.tp-verdict-how {
  margin-left: auto;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  color: var(--muted);
  text-align: right;
}
.tp-check {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  color: var(--ink-2);
}
.tp-check code {
  font-family: var(--mono);
  font-size: var(--fs-meta);
  overflow-wrap: anywhere;
}
.tp-done {
  margin: 0;
  font-size: var(--fs-secondary);
  line-height: 1.5;
  color: var(--ink-2);
}
.tp-done span {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  color: var(--muted);
  margin-right: 4px;
}
.tp-out {
  margin: 0;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-xs);
  background: var(--bg);
  color: var(--ink-2);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  line-height: 1.55;
  white-space: pre-wrap;
  max-height: 110px;
  overflow: auto;
}
.tp-fails {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tp-fails li {
  display: flex;
  gap: 6px;
  font-size: var(--fs-secondary);
  color: var(--ink-2);
}
.tp-fails .where {
  flex: none;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  color: var(--muted);
}
.tp-next {
  margin: 0;
  font-size: var(--fs-secondary);
  color: var(--muted);
}
.tp-empty {
  margin: 0;
  padding: 2px 14px 4px;
  font-size: var(--fs-secondary);
  color: var(--muted);
}

/* ── the footer ─────────────────────────────────────────────────────── */
.tp-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 14px;
  border-top: 1px solid var(--border);
  background: var(--surface);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.03em;
  color: var(--muted);
}
.tp-foot kbd {
  padding: 1px 3px;
  border: 1px solid var(--border);
  border-radius: var(--r-2xs);
  background: var(--bg);
  color: var(--ink-2);
}
</style>
