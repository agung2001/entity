<script setup>
import { computed, ref } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { addProjectMemory, forgetProjectMemory } from '@/stores/projects'
import { shortDate } from '@/lib/projects'
import { toast } from '@/stores/hub'

/**
 * Project memory: facts with who wrote each one and when, searchable, removed
 * one at a time. Forget archives the line before removing it, through the same
 * memory-store grammar entity memory uses.
 */
const props = defineProps({
  slug: { type: String, required: true },
  memory: { type: Object, default: () => ({ facts: [] }) },
})

const query = ref('')
const draft = ref('')
const source = ref('you')
const busy = ref('')
const error = ref('')
const forgetTarget = ref(null)

const facts = computed(() => props.memory?.facts || [])
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return facts.value
  return facts.value.filter((fact) =>
    `${fact.text} ${fact.date} ${fact.source}`.toLowerCase().includes(q),
  )
})

function sourceLabel(value) {
  if (value === 'you') return 'you'
  if (value === 'learning') return 'learned'
  return 'learned'
}

async function add() {
  if (busy.value === 'add') return
  const fact = draft.value.trim()
  if (!fact) {
    error.value = 'Write a fact to remember.'
    return
  }
  busy.value = 'add'
  error.value = ''
  try {
    await addProjectMemory(props.slug, fact, source.value)
    draft.value = ''
    toast('Fact saved to project memory')
  } catch (problem) {
    error.value = problem?.message || 'The fact could not be saved.'
  } finally {
    busy.value = ''
  }
}

function openForget(fact) {
  forgetTarget.value = fact
}

function closeForget() {
  if (busy.value === 'forget') return
  forgetTarget.value = null
}

useDialogDismiss({
  active: () => Boolean(forgetTarget.value),
  close: closeForget,
  guard: () => busy.value === 'forget',
})

async function forgetFact() {
  const fact = forgetTarget.value
  if (!fact || busy.value === 'forget') return
  busy.value = 'forget'
  error.value = ''
  try {
    await forgetProjectMemory(props.slug, fact.text)
    forgetTarget.value = null
    toast('Fact forgotten — archived word for word')
  } catch (problem) {
    error.value = problem?.message || 'The fact could not be forgotten.'
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <section id="memory" class="entp-sec mem proj-memory-sec">
    <div class="entp-sec-head">
      <h2>Memory</h2>
      <span class="n">{{ facts.length }}</span>
      <span class="entp-path mono">projects/{{ slug }}/memory.md</span>
    </div>
    <p class="mem-note">Facts every thread in this project reads before its first turn — notes to consult, not orders.</p>

    <form class="proj-memory-add" @submit.prevent="add">
      <input
        v-model="draft"
        class="acct-input"
        type="text"
        placeholder="Add a project fact…"
        aria-label="New project memory fact"
        :disabled="busy === 'add'"
      />
      <select v-model="source" class="acct-input proj-memory-source" aria-label="Who wrote this fact" :disabled="busy === 'add'">
        <option value="you">From you</option>
        <option value="learning">Learned</option>
        <option value="agent">Coordinator</option>
      </select>
      <button class="btn btn-sm btn-primary" type="submit" :disabled="busy === 'add'">
        {{ busy === 'add' ? 'Saving…' : 'Add fact' }}
      </button>
    </form>

    <label v-if="facts.length" class="sksearch mem-search">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <circle cx="7" cy="7" r="4.3" />
        <path d="M10.3 10.3L14 14" />
      </svg>
      <input
        v-model="query"
        type="search"
        :placeholder="`Search ${facts.length} ${facts.length === 1 ? 'fact' : 'facts'}`"
        aria-label="Search this project's memory"
        spellcheck="false"
      />
    </label>

    <template v-if="shown.length">
      <div v-for="fact in shown" :key="fact.line" class="mem-row">
        <span class="mem-date">{{ shortDate(fact.date) }}</span>
        <span class="mem-text">{{ fact.text }}</span>
        <span class="mem-side">
          <span class="mem-source" :data-from="fact.source">{{ sourceLabel(fact.source) }}</span>
          <button class="mem-forget" type="button" :aria-label="`Forget: ${fact.text}`" @click="openForget(fact)">forget</button>
        </span>
      </div>
    </template>
    <div v-else-if="query.trim()" class="mem-more">
      No fact matches “{{ query.trim() }}”.
      <button class="mem-link" type="button" @click="query = ''">clear</button>
    </div>
    <div v-else class="mem-empty">
      <b>Nothing remembered yet.</b>
      <p>Add a correction or a rule the coordinator should carry into every thread.</p>
    </div>

    <p v-if="error" class="confirm-error" role="alert">{{ error }}</p>

    <Teleport to="body">
    <div class="scrim" :data-open="forgetTarget ? '1' : '0'" @click="closeForget"></div>
    <div
      class="modal modal-narrow confirm-modal"
      :data-open="forgetTarget ? '1' : '0'"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="proj-memory-forget-title"
    >
      <header class="mo-head">
        <div>
          <p class="eyebrow">Project memory</p>
          <h2 id="proj-memory-forget-title">Forget this fact?</h2>
        </div>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy === 'forget'" @click="closeForget">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>
      <div class="mo-body">
        <p class="confirm-lead">
          Every thread in this project stops loading it from the next turn. The line goes to
          <span class="mono">projects/{{ slug }}/memory/archive.md</span> word for word.
        </p>
        <p v-if="forgetTarget" class="prompt-retry-quote">{{ forgetTarget.text }}</p>
        <p v-if="forgetTarget" class="mem-quote-meta">{{ shortDate(forgetTarget.date) }} · from: {{ sourceLabel(forgetTarget.source) }}</p>
      </div>
      <footer class="mo-foot">
        <button class="btn" type="button" :disabled="busy === 'forget'" @click="closeForget">Keep it</button>
        <button class="btn btn-danger" type="button" :disabled="busy === 'forget'" @click="forgetFact">
          {{ busy === 'forget' ? 'Forgetting…' : 'Forget' }}
        </button>
      </footer>
    </div>
    </Teleport>
  </section>
</template>
