/**
 * Which uploads have stopped earning at their own pace.
 *
 * Pure arithmetic on numbers the dashboard already read: no I/O, no clock. The one
 * date that decides an age is the **window end this read was made for**, never
 * `Date.now()`, so two reads of one cached answer print the same rows and an age
 * cannot disagree with the window printed beside it.
 *
 * **The window is One's report window — 90 whole days, ending two days back.** It is
 * passed in, and it is deliberately *not* the page's period chip: the chip slices the
 * daily series and the KPI tiles, and a 7-day chip would call nearly every upload
 * `dead` because nothing happened in seven days. One keeps the two apart
 * (`reportWindow()` is fixed at 90 days; `?period=` only slices `daily`), and a decay
 * verdict that changes when the chart's range changes is a fact about the chip
 * wearing a video's name.
 *
 * **A video is judged against itself, not against the channel.** "Was" is its lifetime
 * views per day of life; "now" is the window's views per exposed day; the ratio between
 * them is the decay. A channel-wide baseline would call every quiet upload dead and
 * every old hit alive.
 *
 * **Younger than `DECAY_MIN_AGE_DAYS` is never judged.** A three-week-old upload has had
 * no life to decay from — its lifetime pace *is* its launch spike, so it would read as a
 * collapse by construction.
 *
 * **A missing number is `null`, never `0`.** `0` window views is an answer ("dead"); a
 * `null` lifetime count is a grant that could not read it, and a ratio invented from it
 * would put a 100% drop on a video nobody measured.
 *
 * **Every count belongs to one privacy selection.** The card reads
 * `N of M public uploads in decay` with `dead · fading · slipping · hidden` beside it,
 * and a reader checks those against the table in front of them. So all of them are
 * counted over the same selection the table is filtered to: counting `dead` over the
 * whole catalogue while the table shows public rows is how a panel says 110 dead over
 * 50 visible rows. `both` is public + unlisted and never private, exactly like One's
 * `all`.
 */

const DECAY_MIN_AGE_DAYS = 60 /* younger videos have not had a life to decay from */
const DECAY_FADING = 0.1 /* now below a tenth of its own lifetime pace */
const DECAY_SLIPPING = 0.35 /* now below a third of its own lifetime pace */

const DAY_MS = 86_400_000
const BAND_ORDER = { dead: 0, fading: 1, slipping: 2, live: 3 }
/* The three chip values the page offers, as the privacy sets behind them. A row with
   no privacy value (a read that predates `part=status`) is in none of them. */
const SELECTIONS = {
  public: ['public'],
  unlisted: ['unlisted'],
  both: ['public', 'unlisted'],
}

const num = (value) => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Days of life at the window end, or `null` when the publish date is not a date. A
 *  video published after the window end is 0 days old, not negative. */
function ageOf(published, end) {
  const at = Date.parse(String(published || ''))
  if (!Number.isFinite(at) || !Number.isFinite(end)) return null
  return Math.max(0, (end - at) / DAY_MS)
}

/* `dead` is a measurement (nothing in the window), so it outranks a ratio; a null ratio
   is a missing lifetime count and can only say "still at its own pace". */
function bandOf(windowViews, ratio) {
  if (windowViews === 0) return 'dead'
  if (ratio === null) return 'live'
  if (ratio < DECAY_FADING) return 'fading'
  if (ratio < DECAY_SLIPPING) return 'slipping'
  return 'live'
}

/**
 * The decay block for one window:
 * `{ thresholds, window, selections, rows, missing }`.
 *
 * `rows` is every judged upload that is not `live`, worst band first, across all
 * privacy values — the page filters and pages it, so a chip change is a filter on an
 * answer already in hand and never a second read.
 *
 * `selections[id]` is `{ visible, judged, decaying, bands, hidden }` for one chip:
 * `visible` counts every catalogue row in that selection (the M in `N of M`, young
 * uploads included, exactly like One), `judged` the ones old enough to be judged,
 * `bands` is counted over that selection's decaying rows — so
 * `dead + fading + slipping` is always `decaying` and the header cannot out-count the
 * table — and `hidden` is what the selection does not hold.
 *
 * `missing` names what could not be judged at all: no window view count anywhere (an
 * unreadable Analytics query would otherwise read as "nothing is decaying") and no
 * privacy value anywhere (a stale read). The page says so instead of printing a clean
 * empty set.
 */
function decayOf({ videos = [], windowDays, windowStart, windowEnd } = {}) {
  const end = Date.parse(String(windowEnd || ''))
  const days = num(windowDays)
  const span = days === null ? null : Math.max(1, days)

  const rows = (Array.isArray(videos) ? videos : []).map((video) => {
    const ageDays = ageOf(video?.published, end)
    const lifetimeViews = num(video?.lifetimeViews)
    const windowViews = num(video?.windowViews)
    const wasPerDay =
      ageDays === null || lifetimeViews === null ? null : lifetimeViews / Math.max(1, ageDays)
    /* Views beyond the window are in the lifetime count already, so a video younger than
       the window is exposed for its own life and an older one for the window. */
    const exposureDays =
      ageDays === null || span === null ? null : Math.min(span, Math.max(1, ageDays))
    const nowPerDay =
      windowViews === null || exposureDays === null ? null : windowViews / exposureDays
    const ratio = wasPerDay !== null && wasPerDay > 0 && nowPerDay !== null ? nowPerDay / wasPerDay : null
    return {
      id: String(video?.id || ''),
      title: String(video?.title || video?.id || ''),
      published: String(video?.published || ''),
      /* The filter is a reading of the row, so the privacy value travels with it and the
         page decides which selection is on screen — never the engine. */
      privacy: video?.privacy ?? null,
      ageDays,
      lifetimeViews,
      windowViews,
      wasPerDay,
      nowPerDay,
      ratio,
      band: bandOf(windowViews, ratio),
    }
  })

  const judgedRows = rows.filter((row) => row.ageDays !== null && row.ageDays >= DECAY_MIN_AGE_DAYS)
  /* Worst band first, then the least-watched, then the oldest — the least-watched of a
     dead band is the upload nobody ever found, which is a different decision from a
     well-watched one that just died. One's order, kept. */
  const decayingRows = judgedRows
    .filter((row) => row.band !== 'live')
    .sort(
      (a, b) =>
        BAND_ORDER[a.band] - BAND_ORDER[b.band] ||
        (a.lifetimeViews ?? 0) - (b.lifetimeViews ?? 0) ||
        a.published.localeCompare(b.published),
    )

  const selections = {}
  for (const [id, values] of Object.entries(SELECTIONS)) {
    const inSelection = (row) => values.includes(row.privacy)
    const visible = rows.filter(inSelection)
    const decaying = decayingRows.filter(inSelection)
    const judged = visible.filter((row) => row.ageDays !== null && row.ageDays >= DECAY_MIN_AGE_DAYS)
    const bands = { dead: 0, fading: 0, slipping: 0, live: 0 }
    for (const row of decaying) bands[row.band] += 1
    /* `live` is the remainder of the judged set rather than a fourth list, so the four
       bands still add up to `judged`. */
    bands.live = judged.length - decaying.length
    selections[id] = {
      visible: visible.length,
      judged: judged.length,
      decaying: decaying.length,
      bands,
      hidden: rows.length - visible.length,
    }
  }

  return {
    thresholds: { minAgeDays: DECAY_MIN_AGE_DAYS, fading: DECAY_FADING, slipping: DECAY_SLIPPING },
    /* The window this block judged, carried with it: the page's own `window` is the
       period chip's, and the two are not the same span any more. */
    window: { days: span, start: String(windowStart || ''), end: String(windowEnd || '') },
    selections,
    rows: decayingRows,
    missing: {
      windowViews: rows.length > 0 && rows.every((row) => row.windowViews === null),
      privacy: rows.length > 0 && rows.every((row) => row.privacy === null),
    },
  }
}

module.exports = {
  DECAY_MIN_AGE_DAYS,
  DECAY_FADING,
  DECAY_SLIPPING,
  decayOf,
}
