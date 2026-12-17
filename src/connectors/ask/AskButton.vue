<script setup>
import { shortcutLabel } from '@/lib/shortcuts'
import { ask, toggleAsk } from '@/connectors/ask/useAsk'

/**
 * The connector page's one new control: **Ask**, in the right slot of the nav
 * bar, at the back button's own 30 px height.
 *
 * It is a button and nothing else — no strip, no tab, no disabled state. On a
 * connector whose key stopped verifying it still opens, because the rail is
 * where that failure is explained. The key hint is read from the shortcut
 * catalog, never typed here.
 */
const props = defineProps({
  subject: { type: String, default: 'this connector' },
})

const askKey = shortcutLabel('ask-rail')
</script>

<template>
  <button
    class="askbtn"
    type="button"
    :aria-expanded="ask.open ? 'true' : 'false'"
    aria-controls="ask-rail"
    :title="`Ask about ${props.subject} (${askKey})`"
    @click="toggleAsk"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path
        d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"
      />
    </svg>
    <span class="lb">Ask</span>
    <kbd aria-hidden="true">{{ askKey }}</kbd>
  </button>
</template>
