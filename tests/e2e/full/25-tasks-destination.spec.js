import { test, expect } from '../fixtures.js'
import { readProfile } from '../helpers/profile.js'
import { callRpc } from '../helpers/rpc.js'

/**
 * ENTITY-90 — Tasks is a destination of its own: one loose task list beside every
 * goal's rows, a backlog that filters by address, a month that reads the same
 * rows, and a session started from a row.
 *
 * The spec is deliberately about the *task*, not the goal: the goal's own pages
 * have their unit suite, while these checks are the paths a person takes once the
 * plan exists. Every count is read before it is asserted, because the workspace
 * is shared by the whole suite and rows accumulate.
 */
const FUTURE = '2026-12-20'
const PAST = '2026-11-20'

const tasksPage = (page, profile = readProfile()) => page.goto(`/${profile.workspace}/tasks`)
const rows = (page) => page.locator('.bt-list .task')
const row = (page, title) => rows(page).filter({ hasText: title }).first()
const strip = (page) => page.getByLabel('Add a task')
const editDialog = (page) => page.getByRole('dialog', { name: 'Edit task' })

/** The seg's two readings print their counts, so the match has to be a prefix. */
async function openReading(page, word) {
  await page.getByRole('button', { name: new RegExp(`^${word} \\d+`) }).click()
}

async function countOf(page, word) {
  const label = await page.getByRole('button', { name: new RegExp(`^${word} \\d+`) }).innerText()
  return Number(label.replace(/\D+/g, ''))
}

/** Add one task through the strip and wait for its row: the write is a round trip. */
async function addTask(page, title) {
  await strip(page).fill(title)
  await strip(page).press('Enter')
  await expect(row(page, title)).toBeVisible()
  await expect(strip(page)).toHaveValue('')
}

/** A row's own dialog is the one place priority, effort, entity and date live. */
async function editRow(page, title, { priority, date } = {}) {
  await row(page, title).getByRole('button', { name: `Edit “${title}”` }).click()
  const dialog = editDialog(page)
  await expect(dialog).toBeVisible()
  if (priority) {
    await dialog.getByRole('group', { name: 'Priority' }).getByRole('button', { name: priority }).click()
  }
  if (date) await dialog.locator('#taskedit-date').fill(date)
}

test.describe('Tasks — the backlog', () => {
  /* The strip sits above the table, so the page needs one row to draw it: seed the
     baseline through the app's own call table instead of the empty state's button. */
  test.beforeAll(async () => {
    const profile = readProfile()
    await callRpc(profile, 'goals.taskAdd', {
      workspace: profile.workspace,
      task: { title: 'E2E-BASELINE — a row the strip needs', priority: 'minor' },
    })
  })

  test.beforeEach(async ({ page }) => {
    await tasksPage(page)
    await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible()
    await expect(strip(page)).toBeVisible()
  })

  test('the quick-add strip writes a task with no goal, and refuses a one-letter title', async ({ page }) => {
    const title = `E2E-STRIP-${Date.now()}`
    await addTask(page, title)

    /* one field, and the facts it does not ask for are the defaults it prints */
    const added = row(page, title)
    await expect(added.locator('.pri')).toHaveText('Normal')
    await expect(added.locator('.gl')).toHaveText('no goal')
    await expect(added.locator('.tdate')).toHaveText('no date')

    /* `Enter` on a single character writes nothing and keeps the caret */
    const before = await countOf(page, 'Open')
    await strip(page).fill('x')
    await strip(page).press('Enter')
    await expect(strip(page)).toHaveValue('x')
    await expect(strip(page)).toBeFocused()
    expect(await countOf(page, 'Open')).toBe(before)
    await strip(page).fill('')
  })

  test('New task writes a title and an entity through the dialog the goal pages share', async ({ page }) => {
    const profile = readProfile()
    const title = `E2E-DIALOG-${Date.now()}`
    await page.getByRole('button', { name: /^New task/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Add a task' })
    await expect(dialog).toBeVisible()

    await dialog.getByRole('textbox').first().fill(title)
    await dialog.getByRole('button', { name: /^Entity:/ }).click()
    await page
      .getByRole('listbox', { name: 'Entity' })
      .getByRole('option')
      .filter({ hasText: 'chief-of-staff' })
      .first()
      .click()
    await dialog.getByRole('button', { name: /^Add task/ }).click()
    await expect(dialog).toHaveCount(0)

    /* the entity column is the one fact this dialog adds over the strip */
    const added = row(page, title)
    await expect(added).toBeVisible()
    await expect(added.locator('.te .l')).toHaveText('chief-of-staff')
    /* and it is the same task the file holds, not a copy of the form */
    const file = await callRpc(profile, 'goals.read', { workspace: profile.workspace })
    const stored = file.tasks.find((task) => task.title === title)
    expect(stored?.entity).toBe('chief-of-staff')
    expect(stored?.goalId).toBe('')
  })

  test('a row is edited in its own dialog: priority and date land, and the row regroups', async ({ page }) => {
    const title = `E2E-EDIT-${Date.now()}`
    await addTask(page, title)
    await expect(row(page, title).locator('.pri')).toHaveText('Normal')

    await editRow(page, title, { priority: 'Critical', date: FUTURE })
    await editDialog(page).getByRole('button', { name: 'Save task' }).click()
    await expect(editDialog(page)).toHaveCount(0)

    /* the same row, in the Critical group, wearing its date */
    const edited = row(page, title)
    await expect(edited.locator('.pri')).toHaveText('Critical')
    await expect(edited.locator('.tdate')).toHaveText('20 Dec 2026')
    const group = page.locator('.bt-group').filter({ hasText: 'Critical' })
    await expect(group).toHaveCount(1)
    await expect(group.locator('xpath=following-sibling::ul[1]')).toContainText(title)
  })

  test('the tick lands in place, Done counts it, and Undo puts the row back', async ({ page }) => {
    const title = `E2E-TICK-${Date.now()}`
    await addTask(page, title)
    const openBefore = await countOf(page, 'Open')
    const doneBefore = await countOf(page, 'Done')

    /* a tick is costed in what it took out of the backlog, so the counts are the
       assertion and the row staying put is the other half of it */
    await row(page, title).getByRole('checkbox').click()
    await expect(row(page, title)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
    await expect.poll(() => countOf(page, 'Open')).toBe(openBefore - 1)
    await expect.poll(() => countOf(page, 'Done')).toBe(doneBefore + 1)

    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => countOf(page, 'Open')).toBe(openBefore)
    await expect.poll(() => countOf(page, 'Done')).toBe(doneBefore)
  })

  test('the Done reading prints the day it was ticked, and its tick re-opens the task', async ({ page }) => {
    const title = `E2E-DONE-${Date.now()}`
    await addTask(page, title)
    const openBefore = await countOf(page, 'Open')

    await row(page, title).getByRole('checkbox').click()
    await expect.poll(() => countOf(page, 'Open')).toBe(openBefore - 1)

    await openReading(page, 'Done')
    await expect(page).toHaveURL(/state=done/)
    const ticked = row(page, title)
    await expect(ticked).toBeVisible()
    /* the date column is the tick's day, never the due date (there is none here) */
    await expect(ticked.locator('.tdate')).not.toHaveText('no date')
    await expect(page.locator('.bt-head')).toContainText('Ticked')

    /* the Done page's tick is the way back: one press, and the task is open again */
    await ticked.getByRole('checkbox').click()
    await expect(ticked).toHaveCount(0)
    await openReading(page, 'Open')
    await expect.poll(() => countOf(page, 'Open')).toBe(openBefore)
    await expect(row(page, title)).toBeVisible()
  })

  test('search, the goal filter and late are the address, not page state', async ({ page }) => {
    const profile = readProfile()
    const stamp = Date.now()
    const goalTitle = `E2E-GOAL-${stamp}`
    const lateTitle = `E2E-LATE-${stamp}`
    await callRpc(profile, 'goals.create', {
      workspace: profile.workspace,
      goal: {
        title: goalTitle,
        sentence: 'E2E: a goal that owns one late row.',
        deadline: FUTURE,
        tasks: [{ title: lateTitle, priority: 'major', date: PAST }],
      },
    })

    await tasksPage(page)
    const late = row(page, lateTitle)
    await expect(late).toBeVisible()
    await expect(late.locator('.gl')).toHaveText(goalTitle)
    await expect(late.locator('.tdate')).toHaveAttribute('data-late', '1')

    /* the late filter narrows to exactly this row, and survives a reload */
    await page.getByRole('button', { name: 'late', exact: true }).click()
    await expect(page).toHaveURL(/late=1/)
    await expect(rows(page)).toHaveCount(1)
    await page.reload()
    await expect(page.locator('.bt-list')).toContainText(lateTitle)

    /* the goal filter is the same fact from the other side */
    await page.getByRole('button', { name: 'late', exact: true }).click()
    await page.getByRole('button', { name: /^Goal:/ }).click()
    await page.getByRole('listbox', { name: 'Goal' }).getByRole('option').filter({ hasText: goalTitle }).click()
    await expect(page).toHaveURL(/goal=/)
    await page.reload()
    await expect(page.locator('.bt-list')).toContainText(lateTitle)
    await expect(rows(page)).toHaveCount(1)

    /* search is the third: a miss says so in words, and one button clears all three */
    await page.getByLabel('Search the tasks').fill('E2E-NO-SUCH-TASK')
    await expect(page).toHaveURL(/q=E2E-NO-SUCH-TASK/)
    await expect(page.getByRole('heading', { name: 'Nothing matches' })).toBeVisible()
    await page.getByRole('button', { name: 'Clear the filters' }).click()
    await expect(page).not.toHaveURL(/goal=|q=|late=/)
    expect(await rows(page).filter({ hasText: 'E2E-' }).count()).toBeGreaterThan(1)
  })

  /**
   * The row dialog offers Impact on a standalone task ("how much of the gap this
   * row closes"), so the field has to survive the Save that the same dialog
   * offers. ENTITY-91 fixed the loose-task verb, which dropped it.
   */
  test('an impact typed on a standalone task survives Save', async ({ page }) => {
    const title = `E2E-IMPACT-${Date.now()}`
    await addTask(page, title)

    await editRow(page, title)
    await editDialog(page).getByLabel('Share of the gap this row closes, in percent').fill('70')
    await editDialog(page).getByRole('button', { name: 'Save task' }).click()
    await expect(editDialog(page)).toHaveCount(0)

    await row(page, title).getByRole('button', { name: `Edit “${title}”` }).click()
    await expect(editDialog(page).getByLabel('Share of the gap this row closes, in percent')).toHaveValue('70')
  })
})

test.describe('Tasks — the month', () => {
  test.beforeAll(async () => {
    const profile = readProfile()
    await callRpc(profile, 'goals.taskAdd', {
      workspace: profile.workspace,
      task: { title: 'E2E-BASELINE — a row the strip needs', priority: 'minor' },
    })
  })

  test('a dated task is a chip on its day, and the chip opens the dialog', async ({ page }) => {
    const profile = readProfile()
    const title = `E2E-CAL-${Date.now()}`
    await tasksPage(page)
    await addTask(page, title)
    await editRow(page, title, { date: FUTURE })
    await editDialog(page).getByRole('button', { name: 'Save task' }).click()

    await page.goto(`/${profile.workspace}/tasks/calendar?month=${FUTURE.slice(0, 7)}`)
    await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible()
    const chip = page.locator('.dcal-chip', { hasText: title })
    await expect(chip).toHaveCount(1)
    await chip.click()
    await expect(editDialog(page)).toBeVisible()
    await expect(editDialog(page).locator('#taskedit-date')).toHaveValue(FUTURE)
    await editDialog(page).getByRole('button', { name: 'Cancel' }).click()
  })

  test.describe('on a phone, where the agenda is the reading', () => {
    /* the shared `context` fixture builds its own context at 1440×900, so
       `test.use({ viewport })` would be ignored here; resize the page instead */
    test('the agenda row opens the task’s own dialog', async ({ page }) => {
      const profile = readProfile()
      await page.setViewportSize({ width: 390, height: 844 })
      const title = `E2E-AGENDA-${Date.now()}`
      await tasksPage(page)
      await addTask(page, title)
      await editRow(page, title, { date: FUTURE })
      await editDialog(page).getByRole('button', { name: 'Save task' }).click()

      await page.goto(`/${profile.workspace}/tasks/calendar?month=${FUTURE.slice(0, 7)}`)
      const agendaRow = page.locator('.agenda .task').filter({ hasText: title })
      await expect(agendaRow).toBeVisible()
      /* the tick is still its own control: it ticks without opening the dialog */
      await agendaRow.getByRole('checkbox').click()
      await expect(editDialog(page)).toHaveCount(0)
      /* and the row itself is the door, by tap (the `<b>` is inside the button)
         and by keyboard (it is a button, so Tab reaches it) */
      await agendaRow.locator('.tx b').click()
      await expect(editDialog(page)).toBeVisible()
      await expect(agendaRow.getByRole('button', { name: `Edit “${title}”` })).toHaveCount(1)
    })
  })
})

test.describe('Tasks — a session from a row', () => {
  test.beforeAll(async () => {
    const profile = readProfile()
    await callRpc(profile, 'goals.taskAdd', {
      workspace: profile.workspace,
      task: { title: 'E2E-BASELINE — a row the strip needs', priority: 'minor' },
    })
  })

  test('Chat about this task says what it will say, and Start files the thread', async ({ page }) => {
    const title = `E2E-CHAT-${Date.now()}`
    await tasksPage(page)
    await addTask(page, title)

    await row(page, title).getByRole('button', { name: 'Task actions' }).click()
    await page.getByRole('menuitem', { name: /^Chat (with|about)/ }).click()

    /* the instruction is visible before anything runs, and it is the row's own */
    const dialog = page.getByRole('dialog', { name: 'New thread' })
    await expect(dialog).toBeVisible()
    const message = dialog.getByRole('textbox', { name: /Message|First message/i })
    await expect(message).toHaveValue(new RegExp(`task: .*${title}`))

    await dialog.getByRole('button', { name: 'Start thread' }).click()
    await expect(page).toHaveURL(/thread=/)
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeEnabled()
    /* the thread really exists: the rail row carries the task's message */
    await expect(page.locator('.rchat-row').filter({ hasText: title })).toHaveCount(1)
  })
})
