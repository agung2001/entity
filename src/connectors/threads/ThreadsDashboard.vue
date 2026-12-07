<script setup>
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import EChart from '@/components/EChart.vue'
import { ago } from '@/stores/hub'
import { chartTheme, formatTokens } from '@/lib/chart-math'
import { themeMode } from '@/lib/theme'
import { readReport, readState, threads, usableAccounts } from '@/connectors/threads/useThreads'
import { openComposer } from '@/connectors/threads/useThreads'
import ThreadsComposeDialog from '@/components/ThreadsComposeDialog.vue'

/**
 * The Threads connector's Dashboard tab: the last 30 days of one account, read from
 * the Graph API by the main process.
 *
 * **One account at a time, and the chips say which.** The tab is a screen, and a
 * screen of two audiences added together answers nothing — the account is chosen here
 * and named in the band, and `all` stays where it belongs, in the mention.
 *
 * Nothing here calls Threads and nothing here posts. The token never reaches this file
 * — `threads.dashboard` mints one in the main process, which is why a page that is
 * screenshotted or opened from disk cannot leak one — and every request behind these
 * numbers is a GET.
 *
 * **Nothing here invents a number.** No account, a refused token and a window with no
 * posts each print a sentence instead of the tiles: `0 views` would be a claim about a
 * month, and "nothing was read" is not one.
 *
 * The pane reads itself on mount, like Clockify's and Fitbit's, which is why the table
 * entry declares `read: null` and why a locked body is absent rather than empty.
 */
const nFmt = new Intl.NumberFormat('en-gb')
const route = useRoute()
const router = useRouter()
const num = (value) => (Number.isFinite(Number(value)) ? nFmt.format(Number(value)) : '—')
/* A rate is a share of the views, printed to one decimal: two would claim a precision
   the API's own counts do not have. */
const pct = (value) => `${(Number(value) * 100 || 0).toFixed(1)}%`

const accounts = computed(() => usableAccounts())
/* A chip for an account whose token was refused says so, and stays pressable: the
   person's way out of a dead account is to read the other one, and a picker that
   disables half of itself hides that. */
const chipOf = (row) => String(threads.problemOf[row.localpart] || '')
const totals = computed(() => threads.totals)
const rates = computed(() => threads.rates)
const posts = computed(() => (Array.isArray(threads.posts) ? threads.posts : []))
const tiles = computed(() => [
  { k: 'Views', v: totals.value.views, q: 'on every post in the window' },
  { k: 'Likes', v: totals.value.likes, q: `${pct(rates.value.likeRate)} of views` },
  { k: 'Replies', v: totals.value.replies, q: `${pct(rates.value.replyRate)} of views` },
  { k: 'Reposts', v: totals.value.reposts, q: `${pct(rates.value.repostRate)} of views` },
])
const dayText = (iso) => {
  const date = new Date(`${String(iso)}T12:00:00`)
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString('en-gb', { day: 'numeric', month: 'short' })
    : String(iso || '—')
}
const windowText = computed(() => {
  const { since, until } = threads.window
  return since && until ? `${dayText(since)} – ${dayText(until)}` : ''
})
/* ── reach by publishing day ────────────────────────────────────────────
   The one picture in this tab: a bar per day of the window, tall when the posts
   published that day reached far. The numbers are the main process's own series —
   zero-filled there, so a quiet day is a zero bar and not a missing column — and the
   card's own line says what a bucket means, because a post's counts are its lifetime
   and not that day's delta. */
const growth = computed(() => (Array.isArray(threads.daily) ? threads.daily : []))
const best = computed(() =>
  growth.value.reduce((top, row) => (row.views > (top?.views || 0) ? row : top), null),
)
const growthLabel = computed(() => {
  const days = growth.value.filter((row) => row.posts > 0).length
  const peak = best.value
  return `Views by publishing day over ${windowText.value || 'the window'}: ${days} day${days === 1 ? '' : 's'} with a post${peak ? `, best ${num(peak.views)} views on ${dayText(peak.date)}` : ''}`
})
const growthOption = computed(() => {
  /* The palette is read from the live CSS variables, and reading it during a theme
     change is what redraws the canvas in the new theme. */
  void themeMode.value
  const t = chartTheme()
  const rows = growth.value
  const step = Math.max(1, Math.ceil(rows.length / 8))
  return {
    backgroundColor: 'transparent',
    animationDuration: 220,
    grid: { left: 42, right: 8, top: 14, bottom: 22 },
    tooltip: {
      trigger: 'axis',
      backgroundColor: t.surface,
      borderColor: t.border,
      textStyle: { color: t.ink, fontSize: 11 },
      formatter: (params) => {
        const row = rows[params[0]?.dataIndex]
        if (!row) return ''
        return `<b>${dayText(row.date)}</b><br>${num(row.views)} views · ${num(row.likes)} likes · ${num(row.replies)} replies<br>${row.posts} post${row.posts === 1 ? '' : 's'} published`
      },
    },
    xAxis: {
      type: 'category',
      data: rows.map((row) => dayText(row.date)),
      axisTick: { show: false },
      axisLine: { lineStyle: { color: t.border } },
      axisLabel: { color: t.muted, fontSize: 9, interval: step - 1, hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: t.border, type: 'dashed' } },
      axisLabel: { color: t.muted, fontSize: 9, formatter: (value) => formatTokens(value) },
    },
    series: [
      {
        name: 'Views',
        type: 'bar',
        data: rows.map((row) => row.views),
        barMaxWidth: 14,
        itemStyle: { color: t.accent, borderRadius: [2, 2, 0, 0] },
      },
    ],
  }
})

const stamp = computed(() => {
  if (threads.reading) return 'Reading…'
  if (!threads.readAt) return 'not read yet'
  /* Past its ten minutes the stored window is painted first and re-read at once. */
  const read = `read ${ago(threads.readAt)}`
  return threads.stale ? `${read} · refreshing…` : read
})

onMounted(async () => {
  await readState()
  if (threads.account) await readReport()
})

/* The one verb on the page. A read already in flight turns it into a no-op rather
   than a disabled button: a disabled button leaves the tab order, and the person who
   tabbed to it would hear nothing about why pressing it did nothing. */
function refresh() {
  if (!threads.reading) readReport({ force: true })
}

/** A chip is a read, not a filter: the numbers on screen belong to one account. */
function pick(account) {
  if (threads.reading || account === threads.account) return
  /* A chip that already said `refused` is not a second read: the answer would be the
     same sentence, and the `Read @other` button beside the error is the way through. */
  if (threads.problemOf[account]) return
  readReport({ account, force: true })
}

/* Another account that has not already refused, so the error state can offer the one
   move that still works. `''` when there is no such account — then the fix is the card
   on Overview, and a `Read @x` button that would answer the same refusal is not drawn. */
const alternative = computed(
  () =>
    accounts.value
      .map((row) => row.localpart)
      .find((name) => name !== threads.account && !threads.problemOf[name]) || '',
)

/** The accounts card lives on the connector page's Overview tab. */
function goOverview() {
  const query = { ...route.query }
  delete query.tab
  router.replace({ query }).catch(() => null)
}
</script>

<template>
  <div class="dsh-band">
    <!-- The account switcher, and the one chip row Threads has.

         The same shape as Studio's channel strip — `.dsh-chip` with a `.dot`, the
         pressed one carrying `main`'s role without the word — because two
         account-bearing dashboards that switched accounts differently would be two
         things to learn. Renamed, not reinvented: Studio switches a *channel*, Threads
         switches an *account*, so the dot is the whole of the difference here.

         Two things this row must survive:
           · **It stays outside the error block.** Being able to read the other account
             is the useful move exactly when one account refuses, and when the picker
             lived inside the success branch a dead account was the one state it
             disappeared in.
           · **A refused account keeps its place** and says `refused` in red, the same
             way a refused GitHub login does — removing it would hide which one broke.
             Its chip is `aria-disabled` but still pressable, because the person's way
             out is to pick the account that answers. -->
    <div v-if="accounts.length > 1" class="dsh-bar">
      <div class="dsh-chips" role="group" aria-label="Which account to read">
        <button
          v-for="row in accounts"
          :key="row.localpart"
          type="button"
          class="dsh-chip"
          :aria-pressed="row.localpart === threads.account ? 'true' : 'false'"
          :aria-disabled="chipOf(row) ? 'true' : null"
          :title="chipOf(row) || `Read @${row.localpart}`"
          @click="pick(row.localpart)"
        >
          <i
            class="dot"
            :data-on="chipOf(row) ? '2' : row.localpart === threads.account ? '1' : '0'"
            aria-hidden="true"
          ></i>@{{ row.localpart }}
          <span v-if="chipOf(row)" class="n">refused</span>
        </button>
      </div>
    </div>

    <div v-if="threads.problem" class="dsh-err" role="alert">
      <b>Threads could not be read.</b>
      <p>{{ threads.problem }}</p>
      <div class="dsh-err-act">
        <button class="btn btn-sm" type="button" :disabled="threads.reading" @click="refresh">Try again</button>
        <!-- Only when another account could answer instead: a `Read @x` for the
             account that just failed is a button that would do nothing new. -->
        <button
          v-if="alternative"
          class="btn btn-sm btn-ghost"
          type="button"
          :disabled="threads.reading"
          @click="pick(alternative)"
        >Read @{{ alternative }}</button>
        <button v-if="accounts.length" class="btn btn-sm btn-ghost" type="button" @click="goOverview">
          Fix the account
        </button>
      </div>
    </div>

    <div v-if="!threads.problem" class="dsh-bar">
      <div class="dsh-when">
        <span>Last 30 days<template v-if="windowText"> · {{ windowText }}</template></span>
        <span v-if="threads.account" class="sep" aria-hidden="true">·</span>
        <span v-if="threads.account" class="mono">@{{ threads.account }}</span>
        <span class="sep" aria-hidden="true">·</span>
        <!-- One polite region for the one thing that changes on its own: the stamp. -->
        <span role="status" aria-live="polite">{{ stamp }}</span>
        <!-- The connector's one write. It is a button and not a mention because a
             post speaks in the account holder's name to an audience — the thing a
             model must never be able to do from a sentence it was given. -->
        <button
          v-if="threads.account"
          class="btn btn-sm btn-ink"
          type="button"
          :title="`Post to Threads as @${threads.account}`"
          @click="openComposer({ account: threads.account })"
        >Post</button>
        <button class="btn btn-sm" type="button" :disabled="threads.reading" @click="refresh">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v6h-6" /></svg>
          {{ threads.reading ? 'Reading…' : 'Refresh' }}
        </button>
      </div>
    </div>

    <!-- A window that was read and holds no post is a real zero, and it is said once
         rather than drawn as four tiles of nothing. -->
    <div v-if="!threads.problem && threads.readAt && !posts.length" class="dsh-wait">
      <span class="k">No posts</span>
      <p>
        <b>This account posted nothing in the last 30 days</b><template v-if="windowText"> ({{ windowText }})</template>.
        Nothing is broken here — a post is written in
        <a href="https://www.threads.net" target="_blank" rel="noopener noreferrer">Threads</a>, not on this page.
      </p>
    </div>

    <template v-if="!threads.problem && posts.length">
      <div class="dsh-kpis dsh-wkfigs" role="list" aria-label="The last 30 days" :aria-busy="threads.reading ? 'true' : 'false'">
        <div v-for="tile in tiles" :key="tile.k" class="dsh-kpi" role="listitem">
          <span class="k">{{ tile.k }}</span>
          <b class="v">{{ num(tile.v) }}</b>
          <span class="q">{{ tile.q }}</span>
        </div>
      </div>

      <section class="dsh-card" aria-labelledby="dsh-growth-head">
        <div class="hd">
          <h3 id="dsh-growth-head">Reach by publishing day</h3>
          <span class="spacer"></span>
          <span class="hd-when">views of the posts published that day</span>
        </div>
        <EChart v-if="totals.posts" :option="growthOption" :height="170" :label="growthLabel" />
        <p v-else class="dsh-none">No post in this window, so there is nothing to chart.</p>
        <!-- The picture's own footnote: a bucket is a post's lifetime total, and the
             best day is the one number a person takes away from a bar chart. -->
        <p v-if="best && totals.posts" class="dsh-none">
          Best day <b>{{ dayText(best.date) }}</b> — {{ num(best.views) }} views from
          {{ best.posts }} post{{ best.posts === 1 ? '' : 's' }}. A post's counts are its
          own lifetime, so a bar is every post published that day, not that day's delta.
        </p>
      </section>

      <section class="dsh-card dsh-tblcard" aria-labelledby="dsh-threads-head">
        <div class="hd">
          <h3 id="dsh-threads-head">The posts</h3>
          <span class="n">{{ num(totals.posts) }}</span>
          <span class="spacer"></span>
          <span class="hd-when">Newest first, as read</span>
        </div>
        <div class="dsh-tblscroll" tabindex="0" role="region" aria-labelledby="dsh-threads-head">
          <table class="dsh-tbl">
            <caption class="sr-only">The posts of the last 30 days, with their views, likes, replies and reposts</caption>
            <thead>
              <tr>
                <th scope="col">Post</th>
                <th scope="col">Date</th>
                <th scope="col" class="upd">Views</th>
                <th scope="col" class="upd">Likes</th>
                <th scope="col" class="upd">Replies</th>
                <th scope="col" class="upd">Reposts</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="post in posts" :key="post.id">
                <td>
                  <div class="dsh-pr">
                    <!-- The link is the permalink: a number nobody trusts is one click
                         from the post it came from. `noopener` because the page is a
                         different origin. -->
                    <a :href="post.permalink" target="_blank" rel="noopener noreferrer" :title="post.text">
                      {{ post.text || '(no text)' }}
                    </a>
                    <button
                      class="btn btn-sm btn-ghost threads-reply"
                      type="button"
                      :title="`Reply to this post as @${threads.account}`"
                      @click="openComposer({ account: threads.account, replyTo: post.id })"
                    >Reply</button>
                  </div>
                </td>
                <td class="mono">{{ dayText(post.date) }}</td>
                <td class="upd mono">{{ num(post.views) }}</td>
                <td class="upd mono">{{ num(post.likes) }}</td>
                <td class="upd mono">{{ num(post.replies) }}</td>
                <td class="upd mono">{{ num(post.reposts) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <!-- One dialog for the whole tab: the draft lives in the store so a refused post
         keeps its text and a closed dialog is not a discarded one. -->
    <ThreadsComposeDialog />
  </div>
</template>
