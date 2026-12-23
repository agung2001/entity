import { test, expect } from '../fixtures.js'
import { readProfile } from '../helpers/profile.js'
import { callRpc } from '../helpers/rpc.js'

/**
 * ENTITY-149 — project chat threads carry the regular thread menu, and moving
 * between a project's chat and the loose Chat destination never leaks the
 * project route or project context into the wrong page.
 */
const EMOJI = ['🌱', '❄️', '📚', '🗂️', '🖼️', '🔎', '🚀', '🎯', '🧪', '🛠️', '📝', '📦', '🎨', '💡', '🧭', '🔭', '🧠', '⚡', '🌊', '🍀', '🏆', '🔔', '🧩', '💫']

let profile
let slug
let main
let navThread
let loose

test.beforeAll(async () => {
  profile = readProfile()
  const existing = await callRpc(profile, 'project.list', { workspace: profile.workspace })
  const used = new Set((existing || []).map((item) => item.emoji))
  const emoji = EMOJI.find((glyph) => !used.has(glyph)) || EMOJI[0]
  const stamp = Date.now()
  const project = await callRpc(profile, 'project.create', {
    workspace: profile.workspace,
    name: `E2E Project ${stamp}`,
    emoji,
    brief: 'E2E project brief.',
    coordinator: 'chief-of-staff',
  })
  slug = project.project.slug
  const create = (args) =>
    callRpc(profile, 'chat.create', {
      workspace: profile.workspace,
      machine: 'local',
      harness: 'claude',
      model: '',
      ...args,
    })
  main = await create({
    entity: 'chief-of-staff',
    project: slug,
    emoji: '💬',
    title: `E2E-PROJECT-MAIN-${stamp}`,
  })
  navThread = await create({
    entity: 'reviewer',
    project: slug,
    emoji: '💬',
    title: `E2E-PROJECT-NAV-${stamp}`,
  })
  loose = await create({
    entity: 'reviewer',
    title: `E2E-LOOSE-${stamp}`,
  })
})

test('a project chat row opens the same thread menu and every action persists', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(`/${profile.workspace}/projects/${slug}`)
  await expect(page.locator('.proj-page')).toBeVisible()

  const row = page.locator(`.proj-thread-row[data-thread-id="${main.id}"]`)
  await expect(row).toBeVisible()
  await row.hover()
  await row.locator('.rchat-dots').click()

  const menu = page.locator('.rchat-menu-pop')
  await expect(menu).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Pin thread' })).toBeFocused()
  await expect(page.getByRole('menuitem', { name: 'Rename thread' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Archive thread' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Delete thread' })).toBeVisible()

  /* Escape closes the menu and hands focus back to the row's dots. */
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(row.locator('.rchat-dots')).toBeFocused()

  /* Rename */
  await row.locator('.rchat-dots').click()
  await page.getByRole('menuitem', { name: 'Rename thread' }).click()
  const input = row.locator('input.rchat-rename')
  await expect(input).toBeFocused()
  await input.fill(`E2E-RENAMED-${main.title}`)
  await input.press('Enter')
  await expect(row).toContainText(`E2E-RENAMED-${main.title}`)

  /* Pin and unpin */
  const renamed = row
  await renamed.locator('.rchat-dots').click()
  await page.getByRole('menuitem', { name: 'Pin thread' }).click()
  await expect(renamed).toHaveAttribute('data-pinned', '1')
  await expect(renamed.locator('[aria-label="Pinned"]')).toBeVisible()
  await renamed.locator('.rchat-dots').click()
  await page.getByRole('menuitem', { name: 'Unpin thread' }).click()
  await expect(renamed).toHaveAttribute('data-pinned', '0')

  /* Copy link (browser) resolves to the project thread address */
  await renamed.locator('.rchat-dots').click()
  await page.getByRole('menuitem', { name: 'Copy link' }).click()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain(`/projects/${slug}/threads/${main.id}`)

  /* Archive turns the row into Restore, and restore puts it back */
  await renamed.locator('.rchat-dots').click()
  await page.getByRole('menuitem', { name: 'Archive thread' }).click()
  await expect(renamed).toHaveAttribute('data-archived', '1')
  await expect(renamed.locator('.proj-thread-state')).toHaveText('archived')
  await renamed.locator('.rchat-dots').click()
  await expect(page.getByRole('menuitem', { name: 'Restore thread' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Pin thread' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Archive thread' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Restore thread' }).click()
  await expect(renamed).toHaveAttribute('data-archived', '0')

  /* Click outside dismisses the menu. */
  await renamed.locator('.rchat-dots').click()
  await expect(menu).toBeVisible()
  await page.locator('.entp-bar').click()
  await expect(menu).toHaveCount(0)

  /* Delete asks once, then removes the persistent project thread. */
  await renamed.locator('.rchat-dots').click()
  await page.getByRole('menuitem', { name: 'Delete thread' }).click()
  await page.getByRole('menuitem', { name: 'Click again to delete' }).click()
  await expect(row).toHaveCount(0)
  const list = await callRpc(profile, 'chat.list', { workspace: profile.workspace })
  expect(list.some((thread) => thread.id === main.id)).toBe(false)
})

test('a working project thread disables Archive and Delete with the same explanation', async ({ page }) => {
  const working = await callRpc(profile, 'chat.create', {
    workspace: profile.workspace,
    entity: 'chief-of-staff',
    project: slug,
    emoji: '💬',
    title: `E2E-WORKING-${Date.now()}`,
    machine: 'local',
    harness: 'claude',
    model: '',
    message: 'E2E-SLOW wait',
  })
  try {
    await page.goto(`/${profile.workspace}/projects/${slug}`)
    const row = page.locator(`.proj-thread-row[data-thread-id="${working.id}"]`)
    await expect(row).toBeVisible()
    await expect(row.locator('.proj-thread-state')).toHaveText('running')
    await row.locator('.rchat-dots').click()
    const archive = page.getByRole('menuitem', { name: 'Archive thread' })
    await expect(archive).toBeDisabled()
    await expect(archive).toHaveAttribute('title', 'Stop the turn before archiving this thread')
    const remove = page.getByRole('menuitem', { name: 'Delete thread' })
    await expect(remove).toBeDisabled()
    await expect(remove).toHaveAttribute('title', 'Stop the turn before deleting this thread')
  } finally {
    await callRpc(profile, 'chat.cancel', { workspace: profile.workspace, id: working.id }).catch(() => {})
  }
})

test('Chat destination leaves the project scope, and New chat creates a loose thread', async ({ page }) => {
  await page.goto(`/${profile.workspace}/projects/${slug}`)
  await expect(page.locator('.proj-page')).toBeVisible()
  const row = page.locator(`.proj-thread-row[data-thread-id="${navThread.id}"]`)
  await row.locator('.proj-thread-open').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${slug}/threads/${navThread.id}$`))
  await expect(page.locator('.proj-cp-mark')).toBeVisible()

  /* Chat is a destination, not a redirect back into the project thread. */
  await page.locator('a.rail-ico[aria-label="Chat"]').click()
  await expect(page).toHaveURL(new RegExp(`/${profile.workspace}/chat\\?thread=${loose.id}$`))
  await expect(page.locator('.rail-t2-head h2')).toHaveText('Chats')
  await expect(page.locator('.proj-cp-mark')).toHaveCount(0)
  await expect(page.locator('.cp-title-text')).toContainText(loose.title)

  /* New chat from the loose rail opens the loose dialog, never the project one. */
  await page.locator('.rail-t2-add[aria-label="New chat"]').click()
  const dialog = page.locator('.newthread-modal[data-open="1"]')
  await expect(dialog).toHaveCount(1)
  await expect(page.locator('.proj-nt-context')).toHaveCount(0)
  await page.getByRole('button', { name: /Start thread/ }).click()
  await expect(page.locator('.newthread-modal[data-open="1"]')).toHaveCount(0)
  await expect(page).toHaveURL(/\/chat\?thread=/)
  await expect(page).not.toHaveURL(new RegExp(`/projects/${slug}`))
  await expect(page.locator('.proj-cp-mark')).toHaveCount(0)
  const createdId = new URL(page.url()).searchParams.get('thread')
  expect(createdId).toBeTruthy()
  const list = await callRpc(profile, 'chat.list', { workspace: profile.workspace })
  const created = list.find((thread) => thread.id === createdId)
  expect(created).toBeTruthy()
  expect(created.project).toBeFalsy()

  /* Entity chat from the entity page is also loose, even after a project thread. */
  await page.goto(`/${profile.workspace}/projects/${slug}`)
  await page.locator(`.proj-thread-row[data-thread-id="${navThread.id}"]`).locator('.proj-thread-open').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${slug}/threads/${navThread.id}$`))
  await page.locator('a.rail-ico[aria-label="Entities"]').click()
  await page.locator('a.ent-nm', { hasText: 'reviewer' }).first().click()
  await expect(page.locator('.entp-bar')).toBeVisible()
  await page.locator('.entp-actions button.btn-primary').click()
  await expect(page).toHaveURL(new RegExp(`/${profile.workspace}/chat\\?thread=`))
  await expect(page.locator('.proj-cp-mark')).toHaveCount(0)

  /* The new-thread shortcut from a project thread also opens the loose dialog. */
  await page.goto(`/${profile.workspace}/projects/${slug}`)
  await page.locator(`.proj-thread-row[data-thread-id="${navThread.id}"]`).locator('.proj-thread-open').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${slug}/threads/${navThread.id}$`))
  await page.keyboard.press('Meta+KeyN')
  await expect(page.locator('.newthread-modal[data-open="1"]')).toHaveCount(1)
  await expect(page.locator('.proj-nt-context')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.newthread-modal[data-open="1"]')).toHaveCount(0)

  /* A deep link that explicitly names the project thread still lands on its project address. */
  await page.goto(`/${profile.workspace}/chat?thread=${navThread.id}`)
  await expect(page).toHaveURL(new RegExp(`/projects/${slug}/threads/${navThread.id}$`))
})

test('a dead thread link stays inside the route scope instead of adopting the wrong side', async ({ page }) => {
  const openDead = async (path) => {
    await page.evaluate((target) => {
      history.pushState({}, '', target)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, path)
  }

  /* A stale loose-chat link while a project thread is active must not adopt
     the project thread into the Chats rail. */
  await page.goto('/' + profile.workspace + '/projects/' + slug)
  await page.locator('.proj-thread-row[data-thread-id="' + navThread.id + '"]').locator('.proj-thread-open').click()
  await expect(page).toHaveURL(new RegExp('/projects/' + slug + '/threads/' + navThread.id + '$'))
  await openDead('/' + profile.workspace + '/chat?thread=t_dead_uat_link')
  await expect(page).not.toHaveURL(new RegExp(navThread.id))
  await expect(page.locator('.proj-cp-mark')).toHaveCount(0)
  await expect(page.locator('.rail-t2-head h2')).toHaveText('Chats')
  const chatThreadId = new URL(page.url()).searchParams.get('thread')
  expect(chatThreadId).toBeTruthy()
  const chats = await callRpc(profile, 'chat.list', { workspace: profile.workspace })
  expect(chats.find((thread) => thread.id === chatThreadId)?.project).toBeFalsy()

  /* A stale project-thread link while a loose chat is active must not put the
     loose thread id into a project URL or render it inside project context. */
  await page.goto('/' + profile.workspace + '/chat?thread=' + loose.id)
  await expect(page).toHaveURL(new RegExp('/chat\\?thread=' + loose.id + '$'))
  await openDead('/' + profile.workspace + '/projects/' + slug + '/threads/t_dead_project_link')
  await expect(page).toHaveURL(new RegExp('/projects/' + slug + '/threads/'))
  await expect(page).not.toHaveURL(new RegExp(loose.id))
  await expect(page.locator('.proj-cp-mark')).toBeVisible()
  await expect(page.locator('.cp-title-text')).not.toContainText(loose.title)
})
