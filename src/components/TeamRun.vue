<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import EntityMark from '@/components/EntityMark.vue'

/**
 * The run, in the transcript: one card per task as its teammate did it, then the
 * verdict.
 *
 * This is the difference between a team and a dispatcher made visible. The card
 * is not the lead's summary of a child run — it is the task's own row on the
 * board, with the session that produced it one click away.
 */
const props = defineProps({
  info: { type: Object, default: null },
  sending: { type: Boolean, default: false },
  /* when the running turn started: the card's clock is the only thing on screen
     that says "this is moving" while the plan is still being written */
  startedAt: { type: String, default: '' },
  /* `asked` separates a thread nobody has spoken to yet — the empty one the New
     thread dialog creates — from a turn that was stopped before the leader could
     plan. The first has no verb to offer its button: there is nothing to plan
     until the person says what the team is for, and that box is the composer. */
  asked: { type: Boolean, default: true },
})
const emit = defineEmits(['open-session', 'tell', 'plan'])

const tasks = computed(() => props.info?.tasks?.tasks || [])
const plan = computed(() => props.info?.plan || null)
const verdict = computed(() => props.info?.verdict || null)
const members = computed(() => props.info?.members || [])

const memberOf = (name) =>
  members.value.find((member) => member.name === name) || { name, harness: '', model: '' }

const cards = computed(() =>
  tasks.value
    .filter(
      (task) =>
        task.state !== 'pending' ||
        task.report ||
        members.value.some(
          (member) => member.state === 'working' && member.taskId === task.id,
        ),
    )
    .map((task) => {
      const owner = memberOf(task.who[0])
      return { task, owner, working: owner.state === 'working' && owner.taskId === task.id }
    }),
)

const report = (card) => {
  const text = String(card.task.report || card.owner.report || '').trim()
  return text.slice(0, 600)
}

const cardState = (card) => {
  if (card.working) return 'working'
  if (card.task.state === 'failed') return 'failed'
  if (card.task.state === 'done') return 'done'
  return 'pending'
}

const duration = (ms) => {
  const total = Math.max(0, Math.round(Number(ms) / 1000))
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`
}

const stamp = (card) => {
  const bits = []
  if (card.owner.ms) bits.push(duration(card.owner.ms))
  if (card.owner.costUsd) bits.push(`$${Number(card.owner.costUsd).toFixed(2)}`)
  if (card.owner.turns) bits.push(`${card.owner.turns} turn${card.owner.turns === 1 ? '' : 's'}`)
  return bits.join(' · ')
}

const doneCount = computed(() => tasks.value.filter((task) => task.state === 'done').length)

/* A planning turn takes a minute; a card that says "nothing has been
   dispatched" for that minute reads as a thread that did nothing at all. While
   the turn runs the card says so, and counts. */
const now = ref(Date.now())
let clock = null
function tick() {
  now.value = Date.now()
}
watch(
  () => props.sending,
  (sending) => {
    if (clock) clearInterval(clock)
    clock = sending ? setInterval(tick, 1000) : null
    tick()
  },
  { immediate: true },
)
onBeforeUnmount(() => clock && clearInterval(clock))

const startedMs = computed(() => {
  const at = Date.parse(String(props.startedAt || ''))
  return Number.isFinite(at) ? at : now.value
})
const elapsed = computed(() => {
  if (!props.sending) return ''
  const total = Math.max(0, Math.round((now.value - startedMs.value) / 1000))
  if (total < 60) return `${total}s`
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`
})
const planning = computed(() => props.sending && !plan.value)

/* What the verdict can honestly claim: an exit code, or a judgement. */
const blind = computed(() => verdict.value?.proof !== 'command')
/* A judge that runs the workers' own harness and model still reads the work
   differently — a role is most of what an entity does — but it is not an
   independent check, and the stamp says which kind of reading this was. */
const sharedModel = computed(() => {
  const members = props.info?.team?.members || []
  const judge = String(verdict.value?.by || '')
  const workers = members.filter((member) => member.role === 'worker')
  const by = members.find((member) => member.name === judge)
  if (!by || !workers.length) return false
  return workers.every(
    (worker) => worker.harness === by.harness && worker.model === by.model,
  )
})
const provenBy = computed(() => {
  if (!blind.value) return 'Entity ran the command'
  const who = verdict.value?.by || props.info?.team?.leader || 'the leader'
  return sharedModel.value
    ? `judged by ${who} · no command · shares the workers' model`
    : `judged by ${who} · no command`
})
</script>

<template>
  <!-- A team that has not planned yet has nothing to read, and an empty stretch
       of paper is not an answer. The card says what is missing and carries the
       one verb that fixes it; it disappears the moment a plan exists. -->
  <div v-if="info && !tasks.length" class="tr-gate" :data-live="planning ? '1' : '0'">
    <div class="tr-gate-body">
      <p class="tr-gate-title">
        <span v-if="planning" class="tr-gate-live"><i aria-hidden="true"></i>planning</span>
        {{
          plan
            ? 'The plan is waiting for you'
            : planning
              ? `${info.team?.leader || 'the leader'} is writing the plan`
              : asked
                ? 'No plan yet'
                : 'Nothing asked yet'
        }}
        <span v-if="planning && elapsed" class="tr-gate-clock">{{ elapsed }}</span>
      </p>
      <p class="tr-gate-text" v-if="planning">
        Nothing runs until you approve it. The plan arrives when this turn finishes — the steps are
        in the transcript above.
      </p>
      <p class="tr-gate-text" v-else-if="!asked">
        Say what this team should do in the box below. {{ info.team?.leader || 'the leader' }}
        writes a plan, you read and approve it, and only then does a teammate run.
      </p>
      <p class="tr-gate-text" v-else-if="!plan">
        Nothing has been dispatched: {{ info.team?.leader || 'the leader' }} has not written a plan
        for this turn, and this thread was stopped before it could. Ask for one, or type what the
        team should do.
      </p>
      <p class="tr-gate-text" v-else>
        {{ info.team?.leader || 'the leader' }} planned {{ plan.steps?.length || 0 }} task{{
          (plan.steps?.length || 0) === 1 ? '' : 's'
        }} and stopped. Nothing runs until you approve them.
      </p>
    </div>
    <button
      v-if="!planning && (plan || asked)"
      class="btn"
      type="button"
      :disabled="sending"
      @click="emit('plan')"
    >
      {{ plan ? 'Review plan' : 'Plan this turn' }}
    </button>
  </div>

  <!-- A plan nobody approved is not a run: the bar already says so and offers
       the one verb. An empty board here would read as a run that did nothing. -->
  <div v-else-if="info && tasks.length" class="tr-run">
    <div class="tr-head">
      <span><b>The run</b></span>
      <span>·</span>
      <span>{{ doneCount }}/{{ tasks.length }} tasks</span>
      <template v-if="plan?.rounds">
        <span>·</span>
        <span>{{ plan.rounds }} round{{ plan.rounds === 1 ? '' : 's' }}</span>
      </template>
      <span class="spacer"></span>
      <span v-if="sending" class="cp-team-live"><i></i>live</span>
      <span v-else-if="!plan?.approvedAt" class="tr-verb">plan not approved</span>
    </div>

    <article
      v-for="card in cards"
      :key="card.task.id"
      class="tr-agent"
      :data-state="cardState(card)"
    >
      <EntityMark mini :badge="false" :entity="card.owner.name" class="tr-agent-mark" />
      <div>
        <div class="tr-agent-head">
          <span class="tr-agent-name">{{ card.owner.name }}</span>
          <span class="tag tag--bare">{{ card.task.role || card.owner.role || 'worker' }}</span>
          <span class="tr-agent-model">
            {{ card.owner.harness || 'inherited' }} · {{ card.owner.model || 'default' }}
          </span>
          <span class="tr-agent-time">{{ stamp(card) }}</span>
        </div>
        <p class="tr-agent-task">
          <b>{{ card.task.id }} · {{ card.task.title }}</b>
        </p>
        <pre v-if="report(card)" class="tr-agent-out" :data-long="report(card).length > 220 ? '1' : '0'">{{ report(card) }}</pre>
        <div v-if="card.working" class="tr-shimmer"></div>
        <div class="tr-agent-foot">
          <span v-if="card.working" class="cp-team-live"><i></i>working</span>
          <span v-else class="tag" :class="card.task.state === 'done' ? 'tag--ok' : card.task.state === 'failed' ? 'tag--bad' : 'tag--quiet'">
            {{ card.task.state }}
          </span>
          <button
            v-if="card.owner.session"
            type="button"
            @click="emit('open-session', card.owner.session)"
          >
            open session
          </button>
          <button v-if="!card.working" type="button" @click="emit('tell', card.owner.name)">
            message {{ card.owner.name }}
          </button>
          <span class="spacer"></span>
          <span v-if="card.task.endedAt">{{ card.task.endedAt.slice(11, 16) }}</span>
        </div>
      </div>
    </article>

    <div v-if="verdict" class="tr-verdict">
      <div class="tr-verdict-head">
        <h3>The verdict</h3>
        <span class="tr-verdict-why">{{ provenBy }}</span>
        <span class="stamp tag" :class="verdict.pass ? 'tag--ok' : 'tag--bad'">
          {{ verdict.pass ? (blind ? 'passed' : 'verified') : 'not done' }}
        </span>
      </div>
      <div class="tr-verdict-body">
        <!-- A command ran: the exit code is the claim. -->
        <template v-if="verdict.proof === 'command'">
          <div class="tr-check">
            <span class="k">command</span>
            <code>{{ verdict.check?.cmd }}</code>
            <span class="tag tag--quiet">exit {{ verdict.check?.exit }}</span>
            <span v-if="verdict.check?.ms !== undefined" class="k">· {{ verdict.check.ms }} ms</span>
          </div>
          <pre v-if="verdict.check?.output" class="tr-out">{{ verdict.check.output }}</pre>
        </template>
        <!-- No command: the criterion was judged, and it says so. -->
        <template v-else>
          <div v-if="verdict.done" class="tr-check">
            <span class="k">done when</span>
            <span class="tr-verdict-done">{{ verdict.done }}</span>
          </div>
          <pre v-if="verdict.evidence" class="tr-out">{{ verdict.evidence }}</pre>
        </template>
        <ul v-if="verdict.fails?.length" class="tr-fails">
          <li v-for="(fail, index) in verdict.fails" :key="index">
            <span class="where">{{ fail.where }}</span>
            <span>{{ fail.why }}<template v-if="fail.fix"> — {{ fail.fix }}</template></span>
          </li>
        </ul>
        <p v-if="verdict.next" class="tp-next">{{ verdict.next }}</p>
      </div>
    </div>
  </div>
</template>
