/**
 * pi resolves a model across every provider it has authenticated, so a bare
 * `deepseek/deepseek-v4.1-flash` can match three of them and refuse to run.
 * These pin the pure resolution `resolvePiModel` does with an explicit listing:
 * prefix only when the answer is actually known, never twice, never by guess.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const store = require('../../electron/harness-store.cjs')

const MODELS = [
  'commandcode/deepseek/deepseek-v4.1-flash',
  'openrouter/deepseek/deepseek-v4.1-flash',
  'commandcode/only-here',
]

test('a bare id on several providers takes the configured provider', () => {
  assert.deepEqual(
    store.resolvePiModel('deepseek/deepseek-v4.1-flash', {
      models: MODELS,
      provider: 'commandcode',
    }),
    {
      model: 'commandcode/deepseek/deepseek-v4.1-flash',
      providers: ['commandcode', 'openrouter'],
      status: 'resolved',
    },
  )
})

test('a bare id only one provider lists is resolved without a provider hint', () => {
  const result = store.resolvePiModel('only-here', { models: MODELS })
  assert.equal(result.status, 'resolved')
  assert.equal(result.model, 'commandcode/only-here')
})

test('a bare id on several providers with no hint is ambiguous and names them', () => {
  const result = store.resolvePiModel('deepseek/deepseek-v4.1-flash', { models: MODELS })
  assert.deepEqual(result, {
    model: 'deepseek/deepseek-v4.1-flash',
    providers: ['commandcode', 'openrouter'],
    status: 'ambiguous',
  })
})

test('an already provider-qualified name is left exactly as typed', () => {
  assert.deepEqual(
    store.resolvePiModel('commandcode/deepseek/deepseek-v4.1-flash', {
      models: MODELS,
      provider: 'openrouter',
    }),
    {
      model: 'commandcode/deepseek/deepseek-v4.1-flash',
      providers: ['commandcode'],
      status: 'qualified',
    },
  )
})

test('a provider the listing omits is kept, not re-prefixed', () => {
  assert.deepEqual(
    store.resolvePiModel('vercel-ai-gateway/deepseek/deepseek-v4.1-flash', {
      models: MODELS,
      provider: 'commandcode',
    }),
    {
      model: 'vercel-ai-gateway/deepseek/deepseek-v4.1-flash',
      providers: [],
      status: 'unknown',
    },
  )
})

test('an empty model is empty, not resolved', () => {
  assert.deepEqual(store.resolvePiModel('  ', { models: MODELS, provider: 'commandcode' }), {
    model: '',
    providers: [],
    status: 'empty',
  })
})

/* ── the window a model holds ───────────────────────────────────────────────
 *
 * A model name is a choice with a size, and the size is what decides whether a
 * long turn finishes or spends its clock summarizing itself: on `CODING` (128K)
 * one design turn compacted 13 times in 58 minutes, while the same work on a 1M
 * model never compacted. pi reads these numbers from `models.json`; this reads
 * the same two files, because `pi --list-models` costs a second and this must not
 * be a second added to every turn.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function catalog(dir) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'models.json'),
    JSON.stringify({
      providers: {
        router: {
          models: [
            { id: 'CODING', contextWindow: 128_000, maxTokens: 64_000, input: ['text'] },
            { id: 'shared/model', contextWindow: 200_000, input: ['text'] },
          ],
        },
        wide: {
          models: [
            { id: 'deepseek/flash', contextWindow: 1_048_576, input: ['text', 'image'] },
            { id: 'shared/model', contextWindow: 400_000, input: ['text'] },
          ],
        },
      },
    }),
    'utf8',
  )
  /* the store pi writes is provider-first, not nested — both shapes are real */
  fs.writeFileSync(
    path.join(dir, 'models-store.json'),
    JSON.stringify({
      fetched: { models: [{ id: 'big', contextWindow: 2_097_152 }] },
    }),
    'utf8',
  )
  return dir
}

test('a qualified model answers the window it holds', () => {
  const dir = catalog(fs.mkdtempSync(path.join(os.tmpdir(), 'entity-models-')))
  assert.equal(store.contextWindow('pi', 'router/CODING', dir), 128_000)
  assert.equal(store.contextWindow('pi', 'wide/deepseek/flash', dir), 1_048_576)
  /* the store's own shape is read too, not only the hand-written file */
  assert.equal(store.contextWindow('pi', 'fetched/big', dir), 2_097_152)
})

test('a bare model a single provider offers is that one', () => {
  const dir = catalog(fs.mkdtempSync(path.join(os.tmpdir(), 'entity-models-')))
  assert.equal(store.contextWindow('pi', 'CODING', dir), 128_000)
})

test('an ambiguous name is "not known", never a guess', () => {
  const dir = catalog(fs.mkdtempSync(path.join(os.tmpdir(), 'entity-models-')))
  assert.equal(store.contextWindow('pi', 'shared/model', dir), 0)
  assert.equal(store.contextWindow('pi', 'nobody/knows', dir), 0)
  assert.equal(store.contextWindow('pi', '', dir), 0)
})

test('a window is a pi fact: another harness is never given one', () => {
  const dir = catalog(fs.mkdtempSync(path.join(os.tmpdir(), 'entity-models-')))
  assert.equal(store.contextWindow('claude', 'router/CODING', dir), 0)
})
