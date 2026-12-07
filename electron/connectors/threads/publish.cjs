/**
 * Publishing one Thread.
 *
 * **This file is the write the connector was built without.** Every read in this
 * folder is a GET on purpose, and that is still true; posting lives here so the
 * decision is one file with one exported verb rather than a scatter of `method:`
 * strings inside the readers. Adding a second write means editing this file, which
 * is exactly the friction a reversal should have.
 *
 * Meta's flow is two calls, and the first one is not the post:
 *
 *   POST /{user_id}/threads          a **container** — media type, text, an image
 *                                    URL. Returns an id and publishes nothing.
 *   POST /{user_id}/threads_publish  the container id. This is the post.
 *
 * So a container is a draft that lives on Meta's side until the second call, and the
 * gap between them is real: a container can be rejected at publish time (a bad image,
 * a text over the limit). Both are attempted here in one action, because a person who
 * pressed **Post** has not asked for a draft they cannot see — but the id is carried
 * back on the answer either way, so a publish that failed leaves something to retry
 * instead of a shadow draft nobody can reach.
 *
 * **The token is the account's, never a second credential.** `withFreshToken` wraps
 * both calls, so a token re-pasted mid-flow is picked up the same way a read does.
 */
const { withFreshToken } = require('../_shared.cjs')
const { GRAPH, text, coded, saidOf, get, FETCH_TIMEOUT_MS } = require('./api.cjs')

/* Threads' own limit. A text over it is refused by Meta with a 400 that names the
   length, so it is refused here first with a sentence about the draft. */
const TEXT_MAX = 500
/* A container id is a long decimal, like a post id. */
const ID = /^\d{6,}$/

const LINK = /^https?:\/\/\S+$/i

/**
 * The post body, **with its line breaks**.
 *
 * `api.cjs`'s `text()` collapses runs of whitespace to one space, which is right for a
 * row label and wrong for a post: it flattened every blank line and every newline, so
 * a deliberately formatted Thread went out as one paragraph. A label is a summary; a
 * post is the person's typography, and Meta keeps it — the only normalising done here
 * is `\r\n` → `\n`, trailing spaces off each line, and outer whitespace, which no
 * reader can see and every editor leaves behind.
 *
 * **Nothing is truncated.** An over-long body is refused with a count, never sliced:
 * a post cut at 500 characters mid-emoji is a different post that nobody approved.
 */
function bodyOf(draft) {
  return String(draft?.text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

/** Whether a draft is something Meta could accept, checked before any request. */
function check(draft) {
  const body = bodyOf(draft)
  if (!body) {
    throw coded('threads-empty', 'A Thread cannot be empty. Write the post first.')
  }
  /* Counted in code points, not UTF-16 units: an emoji is one character to a reader
     and two to `.length`, and a post full of them hit the limit at half the length
     the counter showed. */
  const length = [...body].length
  if (length > TEXT_MAX) {
    throw coded(
      'threads-too-long',
      `That post is ${length} characters and Threads allows ${TEXT_MAX}. Cut ${length - TEXT_MAX} and it will send.`,
    )
  }
  return body
}

/**
 * One Graph POST.
 *
 * Meta takes these as form-encoded rather than JSON, and the text is arbitrary user
 * input — an emoji, an ampersand, a newline — so it is encoded by `URLSearchParams`
 * and never pasted into a URL. `_shared`'s `get()` cannot be reused: it puts the token
 * in the query string, which is right for a GET and wrong for a body.
 */
async function post(path, token, fields) {
  const url = new URL(`${GRAPH}${path}`)
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null && value !== '') body.set(key, String(value))
  }
  body.set('access_token', String(token || ''))
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  } catch {
    throw coded('threads-upstream', 'Threads did not answer within 20 seconds.')
  }
  const raw = await response.text().catch(() => '')
  if (!response.ok) {
    let code = 'threads-upstream'
    try {
      if (JSON.parse(raw)?.error?.code === 190) code = 'threads-token'
    } catch {
      /* a non-JSON page is not a token verdict */
    }
    throw coded(code, saidOf(raw, response.status))
  }
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw coded('threads-upstream', 'Threads returned an unreadable payload.')
  }
}

/**
 * Publish `text` as the account, or as a reply when `replyTo` names a post.
 *
 * The two-step flow is the whole body of this function, and the second step is the
 * only one that changes anybody's feed. `replyTo` is a post id — the same long decimal
 * the readers use — and Meta spells the field `reply_to_id` on the container.
 */
async function publish({ account, text: draft, replyTo = '' } = {}) {
  const localpart = text(account, 80)
  if (!localpart) throw coded('threads-no-account', 'Threads needs an account to post as.')
  const body = check({ text: draft })
  const parent = text(replyTo, 40)
  if (parent && !ID.test(parent)) {
    throw coded('threads-no-post', `“${parent}” is not a Threads post id, so there is nothing to reply to.`)
  }

  return withFreshToken('threads', localpart, async (token) => {
    /* `me` is the token's own user — one way to name whose post this is, and it is
       the same alias every read in `api.cjs` uses. */
    const container = await post('/me/threads', token, {
      media_type: 'TEXT',
      text: body,
      reply_to_id: parent,
    })
    const creationId = text(container?.id, 60)
    if (!creationId) {
      throw coded('threads-upstream', 'Threads accepted the post but returned no container id, so it cannot be published.')
    }
    /* The container exists on Meta's side now. A publish that fails from here leaves
       it behind, so the id rides on the error — a retry can publish *that* draft
       rather than creating a second one, which is how one press becomes two posts. */
    let published
    try {
      published = await post('/me/threads_publish', token, { creation_id: creationId })
    } catch (problem) {
      problem.creationId = creationId
      throw problem
    }
    const id = text(published?.id, 60)
    if (!id) {
      const problem = coded(
        'threads-upstream',
        'Threads published the post but returned no id, so it cannot be linked.',
      )
      problem.creationId = creationId
      throw problem
    }
    return {
      id,
      account: localpart,
      url: await permalinkOf(token, id, localpart),
      replyTo: parent,
      /* What was sent, so the tab can quote it back instead of making the person
         trust that the right draft left. */
      text: body,
    }
  })
}

/**
 * The post's own permalink.
 *
 * **Publish returns an id, and the web URL is not built from it.** Meta answered
 * `id: 18139842853655754` for a post whose address is `/post/DgoFNsvEoi8` — the id is
 * internal and the shortcode is what the site uses, so a URL assembled from the id is
 * a 404. The permalink only exists on a read, so this costs one GET after a successful
 * publish.
 *
 * A failed read is not a failed post: the post is live either way, so the answer falls
 * back to the account's own profile rather than throwing and telling someone their
 * send failed when it did not.
 */
async function permalinkOf(token, id, localpart) {
  const profile = `https://www.threads.net/@${encodeURIComponent(localpart)}`
  try {
    const body = await get(`/${encodeURIComponent(id)}`, token, { fields: 'permalink' })
    const url = text(body?.permalink, 300)
    return url || profile
  } catch {
    return profile
  }
}

/** Publish a container that a previous attempt already created. */
async function publishContainer({ account, creationId } = {}) {
  const localpart = text(account, 80)
  const id = text(creationId, 60)
  if (!localpart) throw coded('threads-no-account', 'Threads needs an account to post as.')
  if (!ID.test(id)) throw coded('threads-no-post', 'That is not a container id.')
  return withFreshToken('threads', localpart, async (token) => {
    const published = await post('/me/threads_publish', token, { creation_id: id })
    const postId = text(published?.id, 60)
    if (!postId) throw coded('threads-upstream', 'Threads returned no id for that post.')
    return {
      id: postId,
      account: localpart,
      url: await permalinkOf(token, postId, localpart),
      replyTo: '',
      text: '',
    }
  })
}

/**
 * Publish a draft that a harness **proposed**, then forget the proposal.
 *
 * The proposal store is the app's, not the connector's, so the ordering lives here:
 * take the draft, publish it, drop it only after Meta answered. A refusal keeps the
 * proposal, because the words are still in the card and retrying is the person's call.
 *
 * It lives in this folder rather than in `rpc.cjs` for the reason
 * `connector-registry.test.cjs` enforces: a connector's own modules belong to its
 * folder, and the call table reaches them through the registry.
 */
async function publishProposal({ threadId, proposal, account } = {}) {
  const held = require('../../threads-proposals.cjs')
  const pending = held.take(String(threadId || ''), String(proposal || ''))
  if (!pending) {
    throw coded('threads-no-proposal', 'That draft is no longer waiting — propose it again.')
  }
  const posted = await publish({ account, text: pending.text, replyTo: pending.replyTo })
  held.drop(String(threadId || ''), String(proposal || ''))
  return posted
}

module.exports = { TEXT_MAX, bodyOf, check, post, publish, publishContainer, publishProposal, LINK }
