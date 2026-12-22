<script setup>
import { ref } from 'vue'
import SlashComposer from '@/components/SlashComposer.vue'

/**
 * The foot of a right-hand rail: an optional line of state, the app's own
 * composer, and one quiet note under it.
 *
 * The goal drawer and the connector Ask rail are the same surface — a panel that
 * answers about what is on the page — so they share this foot instead of keeping
 * two copies of a composer that only one of them grows: `/` skills, `@` mentions,
 * the attachment picker and the send shortcut are the composer's own, which is
 * why they work in both.
 *
 * The slot is the one line a host may need above the field (a failure, an inert
 * reason, a stale read). It sits above the composer, never under the caret.
 */
const props = defineProps({
  /** The entity the box is working as, for the skills it starts from. */
  agent: { type: Object, default: () => ({}) },
  machine: { type: String, default: 'local' },
  /** The text still in the box: the host owns the draft. */
  draft: { type: String, default: '' },
  attachments: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
  placeholder: { type: String, default: 'Ask anything — / for a skill, @ to mention' },
  label: { type: String, default: 'Message' },
  /** One micro line under the field; empty renders nothing. */
  note: { type: String, default: '' },
  showAttach: { type: Boolean, default: true },
  /* No host of this foot has an enhance handler, so the control is off unless
     one grows one. */
  showEnhance: { type: Boolean, default: false },
  describedBy: { type: String, default: '' },
  references: { type: Boolean, default: true },
})
const emit = defineEmits(['update:draft', 'update:attachments', 'send'])

const composer = ref(null)

/** The host focuses the box when its panel opens. */
function focus() {
  composer.value?.focus?.()
}

defineExpose({ focus })
</script>

<template>
  <div class="rail-foot">
    <slot />
    <SlashComposer
      ref="composer"
      :agent="agent"
      :machine="machine"
      :draft="draft"
      :attachments="attachments"
      :disabled="disabled"
      :placeholder="placeholder"
      :label="label"
      :show-enhance="showEnhance"
      :show-attach="showAttach"
      :described-by="describedBy"
      :references="references"
      @update:draft="emit('update:draft', $event)"
      @update:attachments="emit('update:attachments', $event)"
      @send="emit('send', $event)"
    />
    <p v-if="note" class="rail-foot-note">{{ note }}</p>
  </div>
</template>

<style scoped>
.rail-foot {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border);
}
.rail-foot-note {
  margin: 0;
  font-size: var(--fs-micro);
  line-height: 1.5;
  color: var(--muted);
}
/* The composer is bare (the chat dock's edge belongs to the chat). A focused
   field still needs one visible edge of its own. */
.rail-foot :deep(.slash-input:focus-visible) {
  outline: 2px solid var(--field-edge);
  outline-offset: 2px;
  border-radius: var(--r-xs);
}
/* An inert box is a shape, and the reason is the slot above it: a dashed edge
   alone would leave a person guessing why the field is dead. */
.rail-foot.inert .slash-compose {
  padding: 6px 8px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--r-sm);
}
</style>
