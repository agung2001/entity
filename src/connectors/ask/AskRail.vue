<script setup>
import { onBeforeUnmount } from 'vue'
import { ask, closeAsk } from '@/connectors/ask/useAsk'
import { useDialogDismiss } from '@/composables/useDialog'

/**
 * The connector page's right rail — mounted once, as a sibling of the page's
 * content, so it survives a tab switch.
 *
 * It is not a tab body and not a drawer of the dashboard: the same rail answers
 * about the connector on Overview and about the read on Dashboard, and only its
 * scope line, its facts and its questions change. `Esc` closes it through the
 * one dismiss stack, so it never competes with a dialog that opened later.
 */
const props = defineProps({
  /** The connector row this page is drawing. */
  row: { type: Object, default: null },
  /** `connector` or `dashboard` — which of the two scopes the open tab asks. */
  scope: { type: String, default: 'connector' },
})

useDialogDismiss({ active: () => ask.open, close: closeAsk })
onBeforeUnmount(closeAsk)
</script>

<template>
  <aside v-if="ask.open" id="ask-rail" class="ask-rail" aria-labelledby="ask-rail-h">
    <div class="ar-head">
      <div class="ar-title">
        <h2 id="ask-rail-h">{{ props.row?.label || 'Connector' }}</h2>
        <span class="ar-scope">{{ props.scope }}</span>
      </div>
      <button class="ar-x" type="button" aria-label="Close this rail" @click="closeAsk">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  </aside>
</template>
