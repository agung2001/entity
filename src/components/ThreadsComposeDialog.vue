<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { TEXT_MAX, backToDraft, closeComposer, composer, resetComposer, sendPost } from '@/connectors/threads/useThreads'

/**
 * **Post to Threads** — the connector's one write, in three steps.
 *
 * A mention is context an agent reads. A post is a message to an audience in the
 * account holder's name, so it is a surface a person opens rather than a verb a model
 * can reach: nothing here posts on mount, on a keystroke or from an answer.
 *
 * **The steps are separate because a form is not a confirmation.** DESIGN.md is blunt
 * about this — "a form in a dialog is not a confirmation, it is the same form twice" —
 * and the first version of this dialog made exactly that mistake: `Post` in the field
 * sent the post, so the field was asked to be both the editor and the consent. So:
 *
 *   · **drafting** — the field, the counter, `Next`.
 *   · **confirming** — the post read back as **facts**, no editable field: who it posts
 *     as, whether it is a post or a reply and to what, how many characters, and the
 *     words themselves in full. `Post` here is the only thing that sends.
 *   · **posted** — the id and the permalink, because "posted" with nothing to click is
 *     indistinguishable from a lie.
 *
 * Focus starts on the first control, never on the confirm verb. A refusal lands in the
 * step that asked, and a refusal while confirming goes **back to the draft** rather than
 * stranding the person in a receipt for something that did not happen.
 *
 * Built on the app's own surfaces — `scrim-dialog` + `modal` + `mo-head`/`mo-body`/
 * `mo-foot`, the `confirm-lead` / `confirm-list` / `confirm-note` vocabulary, and
 * `useDialogDismiss` for Escape — so it dismisses and reads like every other dialog.
 */
const field = ref(null)
const draftButton = ref(null)
const confirmButton = ref(null)

const step = computed(() => composer.step)
const isReply = computed(() => Boolean(composer.replyTo))
const posted = computed(() => Boolean(composer.result))
/* Counted in code points, like `publish.cjs` counts them: `.length` counts an emoji
   as two, so a post full of them looked over the limit at half the real length. */
const length = computed(() => [...String(composer.text || '')].length)
const over = computed(() => length.value > TEXT_MAX)
const remaining = computed(() => TEXT_MAX - length.value)
const canDraft = computed(() => composer.text.trim().length > 0 && !over.value)

useDialogDismiss({
  active: () => composer.open,
  close: closeComposer,
  /* Escape must not dismiss a post that is already in flight. */
  guard: () => composer.sending,
})

/* One focus rule per step, and the confirm verb is never the entry point — the
   person reads the facts first, and the safe control is the one under the cursor. */
function focusStep() {
  nextTick(() => {
    if (step.value === 'confirm') draftButton.value?.focus()
    else field.value?.focus()
  })
}
onMounted(focusStep)
watch(() => [composer.open, step.value], () => composer.open && focusStep())

function next() {
  if (!canDraft.value) return
  composer.step = 'confirm'
  composer.problem = ''
}

async function confirm() {
  if (composer.sending) return
  const ok = await sendPost()
  /* A refusal puts the person back where they can fix it: the draft, not a receipt. */
  if (!ok) composer.step = 'draft'
}
</script>

<template>
  <div class="scrim-dialog" :data-open="composer.open ? '1' : '0'" @click="closeComposer()"></div>
  <div
    class="modal modal-narrow threads-compose"
    :data-open="composer.open ? '1' : '0'"
    role="dialog"
    aria-modal="true"
    aria-labelledby="threads-compose-title"
  >
    <header class="mo-head">
      <div>
        <p class="eyebrow">
          <template v-if="posted">Posted</template>
          <template v-else-if="step === 'confirm'">Confirm</template>
          <template v-else-if="isReply">Reply</template>
          <template v-else>Threads</template>
        </p>
        <h2 id="threads-compose-title">
          <template v-if="posted">It is live on Threads</template>
          <template v-else-if="step === 'confirm'">
            {{ isReply ? 'Post this reply?' : 'Post this to Threads?' }}
          </template>
          <template v-else-if="isReply">Reply as <span class="mono">@{{ composer.account }}</span></template>
          <template v-else>Post to Threads as <span class="mono">@{{ composer.account }}</span></template>
        </h2>
      </div>
      <button class="x mo-x" type="button" aria-label="Close" @click="closeComposer()">
        <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
          <path d="M2 2l8 8M10 2l-8 8" />
        </svg>
      </button>
    </header>

    <!-- ── posted: the receipt ───────────────────────────────────────────
         The link is the check — it is the only thing that can be compared against
         Threads itself. The id rides underneath in mono for the same reason. -->
    <div v-if="posted" class="mo-body confirm-modal-body">
      <p class="confirm-lead">
        Sent to <span class="mono">@{{ composer.account }}</span>. Nothing on this page can take it back —
        deleting it is done on Threads.
      </p>
      <p v-if="composer.result.url" class="threads-compose-link">
        <a :href="composer.result.url" target="_blank" rel="noopener noreferrer">{{ composer.result.url }}</a>
      </p>
      <p class="threads-compose-id">
        Post id <code class="mono">{{ composer.result.id }}</code>
      </p>
    </div>

    <!-- ── confirming: the facts, and nothing editable ───────────────────
         No field here on purpose. The one thing this step is for is reading back
         what is about to be said, in whose name, and to whom. -->
    <div v-else-if="step === 'confirm'" class="mo-body confirm-modal-body">
      <p class="confirm-lead">
        This goes out as <b>@{{ composer.account }}</b> the moment you press
        {{ isReply ? 'Post reply' : 'Post' }}. There is no undo in this app.
      </p>

      <!-- The plan read back as facts, DESIGN.md's own shape. -->
      <ul class="confirm-list">
        <li><b>Account</b><span>@{{ composer.account }}</span></li>
        <li>
          <b>Kind</b>
          <span>{{ isReply ? `reply to ${composer.replyTo}` : 'a new post' }}</span>
        </li>
        <li><b>Length</b><span>{{ length }} / {{ TEXT_MAX }} characters</span></li>
      </ul>

      <!-- The words, in full: the person is confirming the text, not just a button.
           `prompt-retry-quote` is the app's existing "quote it back" surface. -->
      <blockquote class="prompt-retry-quote threads-compose-quote">{{ composer.text }}</blockquote>

      <p v-if="composer.problem" class="confirm-error" role="alert">{{ composer.problem }}</p>
    </div>

    <!-- ── drafting ──────────────────────────────────────────────────── -->
    <div v-else class="mo-body">
      <div class="field">
        <label for="threads-compose-text">{{ isReply ? 'Your reply' : 'What to post' }}</label>
        <textarea
          id="threads-compose-text"
          ref="field"
          v-model="composer.text"
          class="input threads-compose-text"
          rows="8"
          :aria-describedby="over ? 'threads-compose-count threads-compose-err' : 'threads-compose-count'"
          placeholder="Write it as the post itself — emoji, links and line breaks all survive."
        ></textarea>
        <p id="threads-compose-count" class="hint threads-compose-count" role="status" aria-live="polite">
          <template v-if="over">
            <b class="threads-compose-over">{{ length }} / {{ TEXT_MAX }}</b> — {{ Math.abs(remaining) }} over,
            and Threads will refuse it.
          </template>
          <template v-else>{{ length }} / {{ TEXT_MAX }}<template v-if="remaining <= 40"> — {{ remaining }} left</template></template>
        </p>
      </div>

      <p v-if="composer.problem" id="threads-compose-err" class="threads-compose-err" role="alert">
        {{ composer.problem }}
      </p>
    </div>

    <footer class="mo-foot">
      <template v-if="posted">
        <button class="btn" type="button" @click="resetComposer()">Post another</button>
        <button class="btn btn-ink" type="button" @click="closeComposer()">Done</button>
      </template>
      <template v-else-if="step === 'confirm'">
        <!-- Back is the safe control, so it takes focus; Post is the deliberate one. -->
        <button ref="draftButton" class="btn" type="button" :disabled="composer.sending" @click="backToDraft()">
          Back to draft
        </button>
        <button ref="confirmButton" class="btn btn-ink" type="button" :disabled="composer.sending" @click="confirm">
          {{ composer.sending ? 'Posting…' : isReply ? 'Post reply' : 'Post' }}
        </button>
      </template>
      <template v-else>
        <button class="btn" type="button" @click="closeComposer()">Cancel</button>
        <button class="btn btn-ink" type="button" :disabled="!canDraft" @click="next">Next</button>
      </template>
    </footer>
  </div>
</template>
