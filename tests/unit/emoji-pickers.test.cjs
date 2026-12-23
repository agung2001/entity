/**
 * Hero emoji pickers (ENTITY-150 / ENTITY-151).
 *
 * The project and automation stores accept any glyph from the shared emoji
 * library, not just the old project shortlist, and read it back unchanged.
 * The static half lives in `ui-contract.test.cjs` with the other interface
 * contracts.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-emoji-pickers-'))

const workspaces = require('../../electron/workspace-store.cjs')
const projects = require('../../electron/project-store.cjs')
const automations = require('../../electron/automations-store.cjs')

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `emoji-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

const rename = (workspace, extra = {}) => ({
  workspace,
  name: `Emoji project ${(seq += 1)}`,
  emoji: '🦄',
  ...extra,
})

test('a project saves any glyph from the shared emoji drawer, including long sequences', (t) => {
  const workspace = fresh(t)
  const created = projects.create(rename(workspace))
  const slug = created.project.slug
  assert.equal(created.project.emoji, '🦄', 'a glyph outside the old shortlist is accepted')

  /* The shared library's longest sequences are 15 UTF-16 units; they must
     survive read/list normalisation without being reset to the default. */
  const longest = '🧑🏻‍❤️‍💋‍🧑🏼'
  const updated = projects.update({ workspace, slug, patch: { emoji: longest } })
  assert.equal(updated.project.emoji, longest)
  assert.equal(projects.read({ workspace, slug }).project.emoji, longest)
  assert.equal(projects.list({ workspace }).find((row) => row.slug === slug).emoji, longest)

  const flag = projects.update({ workspace, slug, patch: { emoji: '🇮🇩' } }).project.emoji
  assert.equal(flag, '🇮🇩', 'flags are emoji glyphs too')
  const stored = JSON.parse(fs.readFileSync(path.join(workspaces.workspaceDir(workspace), 'projects', slug, 'project.json'), 'utf8'))
  assert.equal(stored.emoji, '🇮🇩')
})

test('a project refuses text or more than one glyph, and still keeps glyphs unique', (t) => {
  const workspace = fresh(t)
  const one = projects.create(rename(workspace, { emoji: '🦄' }))
  assert.throws(() => projects.create(rename(workspace, { emoji: 'unicorn' })), /Pick an emoji/)
  assert.throws(() => projects.create(rename(workspace, { emoji: '🦄🦄' })), /Pick an emoji/)
  assert.throws(() => projects.update({ workspace, slug: one.project.slug, patch: { emoji: '' } }), /Pick an emoji/)
  assert.throws(() => projects.update({ workspace, slug: one.project.slug, patch: { emoji: 'two words' } }), /Pick an emoji/)

  const two = projects.create(rename(workspace, { emoji: '👑' }))
  assert.throws(
    () => projects.update({ workspace, slug: two.project.slug, patch: { emoji: '🦄' } }),
    /already uses 🦄/,
  )
  assert.equal(projects.read({ workspace, slug: two.project.slug }).project.emoji, '👑')
})

test('creating without an emoji still defaults, and an older unknown glyph reads as the default', (t) => {
  const workspace = fresh(t)
  const first = projects.create({ workspace, name: 'First default' })
  const second = projects.create({ workspace, name: 'Second default' })
  assert.equal(first.project.emoji, '🌱')
  assert.notEqual(second.project.emoji, first.project.emoji, 'a second default is another free glyph')
  assert.ok(second.project.emoji.length > 0)

  const slug = first.project.slug
  const file = path.join(workspaces.workspaceDir(workspace), 'projects', slug, 'project.json')
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  raw.emoji = 'not-an-emoji'
  fs.writeFileSync(file, JSON.stringify(raw))
  assert.equal(projects.read({ workspace, slug }).project.emoji, '🌱')
  assert.equal(projects.EMOJI, undefined, 'there is no second project-only emoji list to keep in sync')
})

test('every glyph in the shared emoji library passes the one validator', async () => {
  const { EMOJI_GROUPS } = await import('../../src/data/emoji.js')
  const { emojiOf } = require('../../electron/emoji-glyph.cjs')
  const items = EMOJI_GROUPS.flatMap((group) => group.items)
  assert.ok(items.length > 3000)
  for (const item of items) {
    assert.equal(emojiOf(item.glyph), item.glyph, `${item.name} (${item.glyph}) must be saved unchanged`)
  }
  for (const bad of ['', 'unicorn', '🦄🦄', 'two words', '🦄!', 'A']) {
    assert.equal(emojiOf(bad), '', `"${bad}" is not one emoji`)
  }
})

test('an automation saves any glyph from the shared emoji drawer through its normal write path', (t) => {
  const workspace = fresh(t)
  const answer = automations.create({
    workspace,
    automation: {
      name: 'Drawer icon',
      entity: 'chief-of-staff',
      prompt: 'Say hello.',
      output: 'run_only',
      icon: '📝',
      trigger: { kind: 'schedule', time: { kind: 'at', times: ['07:00'] }, days: { kind: 'every' }, tz: 'UTC' },
    },
  })
  const id = answer.automations[0].id
  for (const glyph of ['🦄', '🧑🏻‍❤️‍💋‍🧑🏼', '👑', '🇮🇩', '1️⃣']) {
    const saved = automations.update({ workspace, id, patch: { icon: glyph } })
    assert.equal(saved.automations.find((row) => row.id === id).icon, glyph)
    assert.equal(automations.read({ workspace }).automations.find((row) => row.id === id).icon, glyph)
  }
})
