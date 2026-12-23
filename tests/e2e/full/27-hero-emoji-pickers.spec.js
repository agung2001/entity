import { test, expect, readProfile } from '../fixtures.js'
import { callRpc } from '../helpers/rpc.js'

/**
 * ENTITY-150 / ENTITY-151: the project and automation hero faces open the
 * shared emoji drawer, save immediately through the page's own write path, and
 * the saved glyph follows the project/automation everywhere it is drawn.
 */
const CANDIDATES = [
  { glyph: '🦄', name: 'Unicorn' },
  { glyph: '👑', name: 'Crown' },
  { glyph: '🪐', name: 'Ringed planet' },
  { glyph: '🦊', name: 'Fox' },
  { glyph: '🐙', name: 'Octopus' },
  { glyph: '🌵', name: 'Cactus' },
  { glyph: '🍄', name: 'Mushroom' },
  { glyph: '🛸', name: 'Flying saucer' },
]

async function resetAutomations(p) {
  const { automations } = await callRpc(p, 'automations.read', { workspace: p.workspace })
  for (const row of automations) {
    await callRpc(p, 'automations.delete', { workspace: p.workspace, id: row.id })
  }
}

async function freeEmoji(p, count = 3) {
  const existing = await callRpc(p, 'project.list', { workspace: p.workspace })
  const used = new Set((existing || []).map((row) => row.emoji))
  const free = CANDIDATES.filter((entry) => !used.has(entry.glyph))
  if (free.length < count) throw new Error('Not enough free test emoji in the seeded profile')
  return free.slice(0, count)
}

async function createProject(p, name, emoji) {
  const answer = await callRpc(p, 'project.create', {
    workspace: p.workspace,
    name,
    emoji,
    brief: 'Hero emoji test project.',
    coordinator: 'chief-of-staff',
  })
  return answer.project.slug
}

test('a project hero emoji opens the shared drawer, saves immediately and updates every surface', async ({ page }) => {
  const p = readProfile()
  const [initial, target, other] = await freeEmoji(p, 3)
  const stamp = Date.now()
  const name = `Hero project ${stamp}`
  const slug = await createProject(p, name, initial.glyph)
  const otherName = `Hero other ${stamp}`
  await createProject(p, otherName, other.glyph)

  await page.goto(`/${p.workspace}/projects/${slug}`)
  await expect(page.locator('.proj-page')).toBeVisible({ timeout: 20_000 })

  const face = page.locator('.proj-hero-emoji')
  await expect(face).toHaveJSProperty('tagName', 'BUTTON')
  await expect(face.locator('.proj-emoji')).toHaveText(initial.glyph)
  await expect(face).toHaveAttribute('aria-expanded', 'false')
  await face.click()

  const drawer = page.locator('#project-emoji-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('.mk-finder')).toBeVisible()
  await expect(drawer.locator('.mk-find input')).toBeFocused()
  await expect(drawer.locator('.mk-cats').first()).toBeVisible()

  /* Group tabs narrow the library. */
  await drawer.locator('.mk-cat', { hasText: 'Faces' }).click()
  await expect(drawer.locator('.mk-cat', { hasText: 'Faces' })).toHaveAttribute('aria-pressed', 'true')

  /* Arrow keys move between tiles. */
  const tabs = drawer.locator('.mk-emoji')
  await tabs.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabs.nth(1)).toBeFocused()

  /* Search finds a glyph outside the old shortlist, and picking saves + closes. */
  await drawer.locator('.mk-find input').fill(target.name.toLowerCase())
  const tile = drawer.locator(`.mk-emoji[aria-label="${target.name}"]`)
  await expect(tile).toBeVisible()
  await tile.click()
  await expect(drawer).toHaveCount(0)
  await expect(face).toHaveAttribute('aria-expanded', 'false')
  await expect(face.locator('.proj-emoji')).toHaveText(target.glyph)

  const saved = await callRpc(p, 'project.read', { workspace: p.workspace, slug })
  expect(saved.project.emoji).toBe(target.glyph)
  await expect(page.locator('.rail-t2-head .proj-emoji')).toHaveText(target.glyph)

  /* The index row and New thread preview follow the same store read. */
  await page.goto(`/${p.workspace}/projects`)
  const row = page.locator('.proj-table .row', { hasText: name })
  await expect(row.locator('.proj-emoji')).toHaveText(target.glyph)

  await page.goto(`/${p.workspace}/projects/${slug}`)
  await expect(page.locator('.proj-page')).toBeVisible()
  await page.getByRole('button', { name: 'New thread' }).first().click()
  const newThread = page.locator('.newthread-modal[data-open="1"]')
  await expect(newThread).toBeVisible()
  await expect(newThread.locator('.proj-nt-context')).toContainText(target.glyph)
  await page.keyboard.press('Escape')

  /* Escape closes the drawer and hands focus back to the hero control. */
  await face.click()
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(face).toBeFocused()

  /* A click outside dismisses the popover without saving. */
  await face.click()
  await expect(drawer).toBeVisible()
  await page.locator('.proj-page h1').click()
  await expect(drawer).toHaveCount(0)

  /* A glyph another project already wears is refused with the store's message. */
  await face.click()
  await drawer.locator('.mk-find input').fill(other.name.toLowerCase())
  await drawer.locator(`.mk-emoji[aria-label="${other.name}"]`).click()
  await expect(drawer).toHaveCount(0)
  await expect(page.locator('.proj-page-error')).toContainText('already uses')
  await expect(face.locator('.proj-emoji')).toHaveText(target.glyph)
  const unchanged = await callRpc(p, 'project.read', { workspace: p.workspace, slug })
  expect(unchanged.project.emoji).toBe(target.glyph)
})

test('the new project dialog shares the drawer, nests Esc, and creates with a picked glyph', async ({ page }) => {
  const p = readProfile()
  const [pick] = await freeEmoji(p, 1)
  await page.goto(`/${p.workspace}/projects`)
  await page.getByRole('button', { name: 'New project' }).first().click()
  const dialog = page.locator('.proj-create[data-open="1"]')
  await expect(dialog).toBeVisible()

  const choose = dialog.locator('.proj-emoji-choose')
  await choose.click()
  const drawer = dialog.locator('.proj-emoji-drawer')
  await expect(drawer.locator('.mk-finder')).toBeVisible()
  const search = drawer.locator('.mk-find input')
  await expect(search).toBeFocused()
  const inputStyle = await search.evaluate((el) => {
    const style = getComputedStyle(el)
    return { border: style.borderTopWidth, shadow: style.boxShadow }
  })
  expect(inputStyle.border, 'the drawer search is not a second modal field').toBe('0px')
  expect(inputStyle.shadow).toBe('none')

  /* The first Escape closes only the drawer; the second closes the dialog. */
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(choose).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await page.getByRole('button', { name: 'New project' }).first().click()
  const again = page.locator('.proj-create[data-open="1"]')
  await again.locator('.proj-emoji-choose').click()
  await again.locator('.proj-emoji-drawer .mk-find input').fill(pick.name.toLowerCase())
  await again
    .locator(`.proj-emoji-drawer .mk-emoji[aria-label="${pick.name}"]`)
    .click()
  await expect(again.locator('.proj-emoji-drawer')).toHaveCount(0)
  await expect(again.locator('.proj-emoji-choose .proj-emoji')).toHaveText(pick.glyph)

  const name = `Dialog project ${Date.now()}`
  await again.locator('.proj-create-body input[type="text"]').first().fill(name)
  await again.getByRole('button', { name: 'Create project' }).click()
  await expect(again).toHaveCount(0)
  const saved = (await callRpc(p, 'project.list', { workspace: p.workspace })).find((row) => row.name === name)
  expect(saved?.emoji).toBe(pick.glyph)
})

test('an automation hero icon opens the shared drawer, saves, and updates list, calendar and agenda', async ({ page }) => {
  const p = readProfile()
  await resetAutomations(p)
  const name = `Hero automation ${Date.now()}`
  const created = await callRpc(p, 'automations.create', {
    workspace: p.workspace,
    automation: {
      name,
      entity: 'chief-of-staff',
      prompt: 'Say hello.',
      output: 'run_only',
      icon: '📝',
      trigger: {
        kind: 'schedule',
        time: { kind: 'at', times: ['07:00'] },
        days: { kind: 'every' },
        tz: 'Asia/Jakarta',
      },
    },
  })
  const id = created.automations.find((row) => row.name === name).id

  await page.goto(`/${p.workspace}/automations/${id}`)
  await expect(page.locator('.automations-page')).toBeVisible({ timeout: 20_000 })
  const face = page.locator('.automation-face')
  await expect(face).toHaveJSProperty('tagName', 'BUTTON')
  await expect(face.locator('.ico-em')).toHaveText('📝')
  await expect(face).toHaveAttribute('aria-expanded', 'false')
  await face.click()

  const drawer = page.locator('#automation-hero-icon-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('.mk-finder')).toBeVisible()
  await expect(drawer.locator('.mk-find input')).toBeFocused()
  await expect(drawer.locator('.mk-cats').first()).toBeVisible()
  const tabs = drawer.locator('.mk-emoji')
  await tabs.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabs.nth(1)).toBeFocused()

  const target = { glyph: '🦄', name: 'Unicorn' }
  await drawer.locator('.mk-find input').fill('unicorn')
  await drawer.locator('.mk-emoji[aria-label="Unicorn"]').click()
  await expect(drawer).toHaveCount(0)
  await expect(face.locator('.ico-em')).toHaveText(target.glyph)

  const stored = (await callRpc(p, 'automations.read', { workspace: p.workspace })).automations.find(
    (row) => row.id === id,
  )
  expect(stored.icon).toBe(target.glyph)

  await page.goto(`/${p.workspace}/automations`)
  const listRow = page.locator('.arow', { hasText: name })
  await expect(listRow.locator('.ico-em')).toHaveText(target.glyph)

  await page.goto(`/${p.workspace}/automations/calendar`)
  await expect(page.locator('.calbox')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.agenda .aev', { hasText: name }).first().locator('.ico-em')).toHaveText(target.glyph)
  await page.getByRole('button', { name: 'Month', exact: true }).click()
  await expect(page.locator('.mfire', { hasText: name }).first().locator('.ico-em')).toHaveText(target.glyph)

  /* The modal's picker keeps its inline drawer, and Esc closes drawer then dialog. */
  await page.goto(`/${p.workspace}/automations/${id}`)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.locator('.automation-dialog')
  await expect(dialog).toBeVisible()
  await dialog.locator('.iconpick-b').click()
  await expect(dialog.locator('.iconpick-panel .mk-finder')).toBeVisible()
  const modalSearch = dialog.locator('.iconpick-panel .mk-find input')
  await expect(modalSearch).toBeFocused()
  await modalSearch.fill('rocket')
  await dialog.locator('.iconpick-panel .mk-emoji[aria-label="Rocket"]').click()
  await expect(dialog.locator('.iconpick-panel')).toHaveCount(0)
  await expect(dialog.locator('.iconpick-b .ico-em')).toHaveText('🚀')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('an archived automation keeps its hero face decorative instead of offering the picker', async ({ page }) => {
  const p = readProfile()
  await resetAutomations(p)
  const name = `Read-only hero ${Date.now()}`
  const created = await callRpc(p, 'automations.create', {
    workspace: p.workspace,
    automation: {
      name,
      entity: 'chief-of-staff',
      prompt: 'Say hello.',
      output: 'run_only',
      icon: '📝',
      trigger: {
        kind: 'schedule',
        time: { kind: 'at', times: ['08:00'] },
        days: { kind: 'every' },
        tz: 'Asia/Jakarta',
      },
    },
  })
  const id = created.automations.find((row) => row.name === name).id
  await callRpc(p, 'automations.status', {
    workspace: p.workspace,
    id,
    status: 'archived',
  })
  await page.goto(`/${p.workspace}/automations/${id}`)
  await expect(page.locator('.automations-page')).toBeVisible({ timeout: 20_000 })
  const face = page.locator('.automation-face')
  await expect(face).toHaveJSProperty('tagName', 'SPAN')
  await expect(page.locator('#automation-hero-icon-drawer')).toHaveCount(0)
  await expect(page.locator('.automation-face[aria-expanded]')).toHaveCount(0)
})
