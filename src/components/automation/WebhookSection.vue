<script setup>
/**
 * The webhook branch (§2.6, §F4): one URL, one copy, one rotate, five events.
 *
 * The token is **never in this component**. The list payload carries the endpoint
 * without it, the DOM shows the mask, and `Copy` asks the main process for the full
 * URL at the moment of the click (`automations.token`). That is why there is no
 * hidden input holding a secret and no `data-` attribute to read it out of.
 *
 * Rotating is never a plain button: it opens F4a, a narrow dialog that makes the
 * member type the automation's own name, because invalidating a token breaks every
 * sender at once and there is no undo for a URL somebody else already pasted.
 */
import { computed, ref } from 'vue'
import { copyText } from '@/lib/clipboard'
import { WEBHOOK_EVENTS } from '@/lib/schedule'
import { webhookUrl } from '@/stores/automations'
import { toast } from '@/stores/hub'
import RotateTokenDialog from '@/components/automation/RotateTokenDialog.vue'

const props = defineProps({
  /** null while the automation does not exist yet: the URL is written with it */
  automation: { type: Object, default: null },
  events: { type: Array, default: () => [] },
  workspace: { type: String, default: '' },
  /** the page's read-only row: the URL, Copy and Rotate, without the event editor */
  compact: { type: Boolean, default: false },
})
const emit = defineEmits(['update:events'])

const rotating = ref(false)
const copied = ref(false)

const masked = computed(() => {
  const url = String(props.automation?.trigger?.url || '')
  if (!url) return '••••••••@hooks.example.test/automations/…'
  return url.replace(/^https?:\/\//, '••••••••@')
})

async function copy() {
  if (!props.automation) return
  try {
    const url = await webhookUrl(props.automation.id, props.workspace)
    const route = await copyText(url)
    if (!route) {
      toast('The URL could not be copied.')
      return
    }
    copied.value = true
    window.setTimeout(() => (copied.value = false), 2000)
    toast('Webhook URL copied')
  } catch (problem) {
    toast(problem?.message || 'The URL could not be read.')
  }
}

function toggle(event) {
  const next = props.events.includes(event)
    ? props.events.filter((entry) => entry !== event)
    : [...props.events, event]
  emit('update:events', next)
}
</script>

<template>
  <div class="hookblock webhook-section">
    <div class="hook">
      <code><b>••••••••</b>{{ masked.slice('••••••••'.length) }}</code>
      <button class="btn btn-sm" type="button" :disabled="!automation" @click="copy">
        {{ copied ? 'Copied' : 'Copy' }}
      </button>
    </div>
    <span class="hint">
      The token is written once and never printed again — <b>Copy</b> reads it from the vault, it is not in
      this page.
      <button class="btn btn-sm rotate-open" type="button" :disabled="!automation" @click="rotating = true">
        Rotate token…
      </button>
      Invalidates the URL above within a minute.
    </span>

    <div v-if="!compact" class="fld events-fld">
      <label>Deliver on</label>
      <div class="events" role="group" aria-label="Webhook events">
        <button
          v-for="event in WEBHOOK_EVENTS"
          :key="event"
          class="ev"
          type="button"
          :aria-pressed="events.includes(event) ? 'true' : 'false'"
          @click="toggle(event)"
        >
          <span v-if="events.includes(event)" aria-hidden="true">✓</span>{{ event }}
        </button>
      </div>
      <span class="hint">Any event that is not ticked answers <b>204</b> and starts nothing.</span>
    </div>

    <RotateTokenDialog
      v-if="rotating"
      :automation="automation"
      :workspace="workspace"
      @close="rotating = false"
      @rotated="rotating = false"
    />
  </div>
</template>
