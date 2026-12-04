<script setup>
/**
 * The answer to `Run now` (§2.9): a toast, because the run it starts is already a
 * row in the log below and the prompt must not leave the screen.
 *
 * `position: fixed` is deliberate and it is the draft's most expensive lesson
 * wearing a different hat: an absolutely positioned box sizes itself to its nearest
 * positioned ancestor, and in the draft that ancestor was `static` — the toast
 * measured the whole window instead of a corner. Here the box we mean is the corner
 * of the window the reader is looking at, and the page under it is a scroller, so
 * `fixed` names that box outright instead of hoping an ancestor agrees.
 *
 * `role="status"`: it is an announcement, not an alarm — the run started.
 *
 * It is **not** `.toast`: that class belongs to the app's notification pill, which
 * is `opacity: 0` until `data-open="1"` — a name borrowed here would have been a
 * toast that exists, holds its text and is invisible. `AutomationToast` is its own
 * surface, and it is teleported to `<body>` so no page layout rule can size it.
 */
defineProps({
  title: { type: String, default: 'Run started' },
  detail: { type: String, default: 'The new row is at the top of Runs. You can close this page; the turn keeps its own process.' },
  runId: { type: String, default: '' },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['stop', 'close'])
</script>

<template>
  <Teleport to="body">
    <div class="automation-toast" role="status">
      <span class="state" data-s="live"><i aria-hidden="true"></i></span>
      <div class="tb">
        <b>{{ title }}</b>
        <p>{{ detail }}</p>
      </div>
      <button v-if="runId" class="btn btn-sm" type="button" :disabled="busy" @click="emit('stop', runId)">
        {{ busy ? 'Stopping…' : 'Stop' }}
      </button>
      <button v-else class="btn btn-sm" type="button" @click="emit('close')">Close</button>
    </div>
  </Teleport>
</template>
