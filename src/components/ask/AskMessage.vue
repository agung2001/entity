<script setup>
/**
 * One turn in an Ask rail, using the chat entities bubble grammar: the entity
 * mark sits beside its bubble, Markdown answers use `MessageBody`, and live work
 * renders status rows plus the elapsed clock instead of a wordless spinner.
 */
import { computed } from 'vue'
import EntityMark from '@/components/EntityMark.vue'
import MessageBody from '@/components/MessageBody.vue'

const props = defineProps({
  who: { type: String, default: 'agent' },
  name: { type: String, default: '' },
  when: { type: String, default: '' },
  entityName: { type: String, default: '' },
  text: { type: String, default: '' },
  markdown: { type: Boolean, default: true },
  pending: { type: Boolean, default: false },
  steps: { type: Array, default: () => [] },
  waiting: { type: Boolean, default: false },
})

const label = computed(() => {
  if (props.who === 'me') return 'you'
  return props.name || props.entityName || 'entity'
})
const markEntity = computed(() => props.entityName || (props.who === 'agent' ? props.name : ''))
</script>

<template>
  <article class="msg ask-msg" :data-who="props.who" :role="props.pending ? 'status' : undefined">
    <div v-if="props.who === 'me' || props.when || !props.pending" class="msg-head">
      <span class="who">{{ label }}</span>
      <span v-if="props.when" class="when">{{ props.when }}</span>
    </div>
    <ol v-if="props.steps.length" class="ar-live">
      <li v-for="(step, index) in props.steps" :key="`${index}-${step.tool || step.type || 'step'}`" :data-type="step.type">
        <b>{{ step.tool || step.type || 'Working' }}</b><span v-if="step.detail">{{ step.detail }}</span>
      </li>
    </ol>
    <MessageBody v-if="props.who === 'agent' && props.markdown && props.text" :text="props.text" />
    <div v-else-if="props.text" class="msg-body"><p>{{ props.text }}</p></div>
    <slot />
    <div v-if="props.waiting" class="ar-wait" aria-hidden="true">
      <span class="skel"></span>
      <span class="skel"></span>
      <span class="skel"></span>
    </div>
    <EntityMark v-if="props.who === 'agent' && markEntity" mini :entity="markEntity" class="ask-msg-avatar" />
  </article>
</template>
