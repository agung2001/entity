<script setup>
import { onMounted, ref, watch } from 'vue'
import { readTreg, saveTregOrg, treg } from '@/connectors/treg/useTreg'

const draft = ref(treg.org)
watch(
  () => treg.org,
  (value) => {
    if (!treg.saving) draft.value = value
  },
)
onMounted(() => {
  readTreg().catch(() => {})
})
const save = () => saveTregOrg(draft.value)
</script>

<template>
  <section class="cxn-card">
    <div class="cxn-card-head">
      <h2>Team slug for a personal token</h2>
      <span class="spacer"></span>
      <span class="n">{{ treg.org || 'optional' }}</span>
    </div>
    <p class="cxn-note">
      A team token carries its team already. A personal sign-in token needs
      <code class="mono">X-Treg-Org</code> — the team slug — which is stored as
      workspace state, not as a secret.
    </p>
    <div class="cxn-fields">
      <label>
        team slug
        <input
          v-model="draft"
          type="text"
          placeholder="your-team-slug"
          autocomplete="off"
          spellcheck="false"
          @keydown.enter.prevent="save"
        />
      </label>
    </div>
    <div class="cxn-acts">
      <button class="btn btn-sm" type="button" :disabled="treg.saving" @click="save">
        {{ treg.saving ? 'Saving…' : 'Save team slug' }}
      </button>
    </div>
    <div v-if="treg.error" class="cxn-error" role="alert">{{ treg.error }}</div>
  </section>
</template>
