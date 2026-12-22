<script setup>
/**
 * The "who answers" band shared by connector and automation Ask rails.
 * One entity is a fact; several entities are a full-width picker row.
 */
import EntityMark from '@/components/EntityMark.vue'
import PickMenu from '@/components/PickMenu.vue'

const props = defineProps({
  caption: { type: String, default: 'Asking' },
  name: { type: String, default: '' },
  harnessLabel: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  modelValue: { type: String, default: '' },
  canPick: { type: Boolean, default: false },
})
defineEmits(['update:modelValue'])
</script>

<template>
  <div class="ar-who">
    <div class="ar-who-l">
      <span>{{ props.caption }}</span>
      <span v-if="props.harnessLabel" class="ar-who-h">{{ props.harnessLabel }}</span>
    </div>
    <PickMenu
      v-if="props.canPick"
      class="ar-who-pick"
      head="Who answers"
      icons="entity"
      :options="props.options"
      :model-value="props.modelValue"
      @update:model-value="$emit('update:modelValue', $event)"
    />
    <span v-else class="ar-who-only">
      <EntityMark v-if="props.name" mini :entity="props.name" />
      <span class="nm">{{ props.name || 'No entity' }}</span>
    </span>
  </div>
</template>
