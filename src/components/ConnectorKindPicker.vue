<script setup>
/**
 * The one "+" behind the kinds a person can add.
 *
 * The row anatomy is identical for every kind (label · what it is · where its
 * credential lives), so there is one add flow with a first step rather than a verb
 * per kind. The step is two blocks, because two different questions live in it:
 *
 *   - **Sign in to an account** — the three accounts people add first, and
 *     `More connectors` as the fourth card. Four, not the whole catalog: a grid that
 *     grew with it would be the roster's Built-in pane again, and that pane is one
 *     card below and is still derived from it. The ids are pinned for exactly that
 *     reason, while the label, the summary and the mark still come from the catalog
 *     — so a renamed connector renames here too. Both blocks are the same card: one
 *     anatomy, one grid, and a person reads the whole step the same way.
 *   - **Bring your own** — MCP server (the pool's own dialog writes `mcp.json`),
 *     a CLI already on `PATH` (it holds its own credential), and a REST token.
 *     Each names where its credential actually lives, because that is the only
 *     thing that differs and the only thing a person cannot guess. There is no
 *     feed card: a feed has no credential, so it is a source in Settings → News.
 */
import { computed } from 'vue'
import IntegrationMark from '@/components/IntegrationMark.vue'
import { connectors } from '@/stores/connectors'

defineProps({
  busy: { type: Boolean, default: false },
})

const emit = defineEmits(['pick', 'cancel'])

/* The three, in the order a person meets them. A fourth provider is a fifth card
   here only if somebody decides it is one of the first things a person adds;
   everything else is behind `More connectors` by design. */
const ACCOUNT_IDS = ['gmail', 'google-drive', 'youtube-studio']
const FALLBACK = {
  gmail: { label: 'Gmail', summary: 'Mail an agent may read.' },
  'google-drive': { label: 'Google Drive', summary: 'Files an agent may open.' },
  'youtube-studio': {
    label: 'YouTube Studio',
    summary: 'Views, watch time, subscribers and revenue from your own channel.',
  },
}
const ACCOUNTS = computed(() =>
  ACCOUNT_IDS.map((id) => {
    const shipped = (connectors.catalog || []).find((row) => row.id === id)
    return {
      id,
      label: shipped?.label || FALLBACK[id].label,
      summary: shipped?.summary || FALLBACK[id].summary,
    }
  }),
)
</script>

<template>
  <div class="kind-groups">
    <div class="kind-group">
      <span class="kind-group-label">Sign in to an account <span class="n">{{ ACCOUNTS.length }}</span></span>
      <!-- The same card as the block below, and the fourth one is the way out of
           this grid rather than a fourth connector: dashed, muted, announcing where
           it goes. -->
      <div class="kinds">
        <button
          v-for="account in ACCOUNTS"
          :key="account.id"
          class="kind"
          type="button"
          :disabled="busy"
          @click="emit('pick', account.id)"
        >
          <span class="kn">
            <span class="ki">
              <IntegrationMark :name="account.id" :size="22" />
            </span>
            {{ account.label }}
          </span>
          <p>{{ account.summary }}</p>
          <span class="where">credential → <b>refresh token, this machine</b></span>
        </button>

        <button class="kind kind-more" type="button" :disabled="busy" @click="emit('pick', 'builtin')">
          <span class="kn">
            <span class="ki">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M8 3.4v9.2M3.4 8h9.2" />
              </svg>
            </span>
            More connectors
          </span>
          <p>Every connector Entity ships.</p>
          <span class="where">opens <b>Built-in</b></span>
        </button>
      </div>
    </div>

    <div class="kind-group">
      <span class="kind-group-label">Bring your own <span class="n">4</span></span>
      <div class="kinds">
        <button class="kind" type="button" :disabled="busy" @click="emit('pick', 'mcp')">
          <span class="kn">
            <span class="ki">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M6 3v10M10 3v10M2 6h12M2 10h12" />
              </svg>
            </span>
            MCP server
          </span>
          <p>Command and args, or a URL and headers. The pool's own add dialog.</p>
          <span class="where">credential → <b>mcp.json</b> on this machine</span>
        </button>

        <button class="kind" type="button" :disabled="busy" @click="emit('pick', 'cli')">
          <span class="kn">
            <span class="ki">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <rect x="2" y="3" width="12" height="9" rx="1.2" />
                <path d="M5 7l2 2-2 2M9 11h3" />
              </svg>
            </span>
            CLI on this machine
          </span>
          <p>A binary already on <span class="mono">PATH</span>, verified by its own self-report.</p>
          <span class="where">credential → <b>the CLI's own store</b></span>
        </button>

        <button class="kind" type="button" :disabled="busy" @click="emit('pick', 'rest')">
          <span class="kn">
            <span class="ki">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M8 2v8M5 7l3 3 3-3M3 13h10" />
              </svg>
            </span>
            REST token
          </span>
          <p>Base URL and one token. No per-service code in Entity, ever.</p>
          <span class="where">credential → <b>never synced</b></span>
        </button>

      </div>
    </div>
  </div>
</template>
