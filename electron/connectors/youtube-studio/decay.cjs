/**
 * Which uploads have stopped earning at their own pace.
 *
 * Pure arithmetic on numbers the dashboard already read: no I/O, no clock. The one
 * date that decides an age is the **report's own window end**, never `Date.now()`, so
 * two reads of one cached answer print the same rows and an age cannot disagree with
 * the window printed beside it.
 *
 * **A video is judged against itself, not against the channel.** "Was" is its lifetime
 * views per day of life; "now" is the window's views per exposed day; the ratio between
 * them is the decay. A channel-wide baseline would call every quiet upload dead and
 * every old hit alive, which is a fact about the channel wearing a video's name.
 *
 * **Younger than `DECAY_MIN_AGE_DAYS` is never judged.** A three-week-old upload has had
 * no life to decay from — its lifetime pace *is* its launch spike, so it would read as a
 * collapse by construction.
 *
 * **A missing number is `null`, never `0`.** `0` window views is an answer ("dead"); a
 * `null` lifetime count is a grant that could not read it, and a ratio invented from it
 * would put a 100% drop on a video nobody measured.
 */

const DECAY_MIN_AGE_DAYS = 60 /* younger videos have not had a life to decay from */
const DECAY_FADING = 0.1 /* now below a tenth of its own lifetime pace */
const DECAY_SLIPPING = 0.35 /* now below a third of its own lifetime pace */

const DAY_MS = 86_400_000
const BAND_ORDER = { dead: 0, fading: 1, slipping: 2, live: 3 }

const num = (value) => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Days of life at the report's window end, or `null` when the publish date is not a
 *  date. A video published after the window end is 0 days old, not negative. */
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
 * The decay block for one window: `{ thresholds, judged, decaying, bands, rows }`.
 *
 * `judged` is the M in "N of M": every upload old enough to be judged, whether or not it
 * is decaying. `bands` counts those same uploads, so `dead + fading + slipping + live`
 * is `judged` and the `live` band is the one that is not a number to act on.
 */
function decayOf({ videos = [], windowDays, windowEnd } = {}) {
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
  /* The headline reads `N of M public uploads in decay`, so M has to answer for the same
     selection as N — counted here, per privacy value, because only this module knows
     which rows are old enough to be judged at all. */
  const judgedByPrivacy = { public: 0, unlisted: 0, private: 0, unknown: 0 }
  for (const row of judgedRows) judgedByPrivacy[row.privacy || 'unknown'] += 1
  /* Counted the way the card reads them: `dead + fading + slipping` are the rows listed,
     and `live` is the remainder of the judged set rather than a fourth list. */
  const bands = { dead: 0, fading: 0, slipping: 0, live: 0 }
  for (const row of judgedRows) {
    if (row.band === 'live') bands.live += 1
    else bands[row.band] += 1
  }

  /* Worst band first, then the steepest fall: a well-watched video that died is a
     different decision from an upload nobody ever found, and the band leads so the
     first one outranks the second. */
  /* One's order, kept: band first, then the least-watched, then the oldest — the
     least-watched of a dead band is the upload nobody ever found, which is a different
     decision from a well-watched one that just died. */
  const decayingRows = judgedRows
    .filter((row) => row.band !== 'live')
    .sort(
      (a, b) =>
        BAND_ORDER[a.band] - BAND_ORDER[b.band] ||
        (a.lifetimeViews ?? 0) - (b.lifetimeViews ?? 0) ||
        a.published.localeCompare(b.published),
    )

  return {
    thresholds: { minAgeDays: DECAY_MIN_AGE_DAYS, fading: DECAY_FADING, slipping: DECAY_SLIPPING },
    judged: judgedRows.length,
    judgedByPrivacy,
    decaying: decayingRows.length,
    bands,
    rows: decayingRows,
  }
}

module.exports = {
  DECAY_MIN_AGE_DAYS,
  DECAY_FADING,
  DECAY_SLIPPING,
  decayOf,
}
