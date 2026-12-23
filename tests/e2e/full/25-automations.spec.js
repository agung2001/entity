import fs from 'node:fs'
import path from 'node:path'
import { test, expect, readProfile } from '../fixtures.js'
import { callRpc } from '../helpers/rpc.js'

/**
 * Automations — the use cases `docs/automations.md` documents, driven in a browser.
 *
 * The unit pack (`tests/unit/automation-usecases.test.cjs`) proves the record and
 * the trigger model. This one proves the three things only a browser can: the
 * dialog's generated sentence, the row's own words, and `Run now` starting a real
 * turn — the one path a schedule or a webhook would use when either exists.
 *
 * The profile is disposable and every test starts from an empty list, so a case
 * that leaves a row behind is a failure and not a seed for the next one.
 */
const EMPTY = 'No automations yet'

async function reset(p) {
  const { automations } = await callRpc(p, 'automations.read', { workspace: p.workspace })
  for (const row of automations) {
    await callRpc(p, 'automations.delete', { workspace: p.workspace, id: row.id })
  }
}

async function openList(page, p) {
  await page.goto(`/${p.workspace}/automations`)
  await expect(page.getByRole('heading', { name: 'Automations', level: 1 })).toBeVisible()
  await expect(page.locator('.alist, .blank').first()).toBeVisible({ timeout: 20_000 })
}

const row = (page, name) => page.locator('.arow', { hasText: name })

test.describe('automations', () => {
  test.beforeEach(async () => {
    await reset(readProfile())
  })

  test('a starting point becomes a row, and the row says the sentence the dialog promised', async ({ page }) => {
    const p = readProfile()
    await openList(page, p)

    /* Use case 01 — the empty state is the first lesson, and it offers every sample. */
    await expect(page.locator('.blank h3')).toHaveText(EMPTY)
    await expect(page.locator('.cxns .cxn')).toHaveCount(10)

    await page.locator('.cxn', { hasText: 'Morning brief' }).click()

    const dialog = page.locator('.automation-dialog')
    await expect(dialog).toBeVisible()
    /* The dialog's one generated sentence — there is no cron field, so this line
       *is* the trigger a person is saving. */
    await expect(dialog.locator('.preview')).toContainText('Runs every weekday at 07:00.')
    await expect(dialog.locator('.preview .next')).toContainText('Next two ·')

    /* A sample names a job, never who runs it: the entity is the one field it
       leaves alone, so the record cannot exist until a person picks one. */
    const entityPick = dialog.locator('.pickbtn[title="Entity"]')
    await entityPick.click()
    await page.locator('.pickmenu .pickopt', { hasText: 'chief-of-staff' }).click()
    await expect(entityPick).toContainText('chief-of-staff')

    await dialog.getByRole('button', { name: /^Create/ }).click()
    await expect(dialog).toBeHidden({ timeout: 20_000 })
    await expect(page.locator('.arow')).toHaveCount(1)

    /* The row's facts, in the row's own words: rule · output on the second line,
       the next firing in its own cell, and no status tag column. */
    await expect(row(page, 'Morning brief').locator('.c-agent')).toContainText('chief-of-staff')
    await expect(row(page, 'Morning brief').locator('.nm > span')).toContainText('Weekdays 07:00')
    await expect(row(page, 'Morning brief').locator('.nm > span')).toContainText('writes an artifact')
    await expect(row(page, 'Morning brief').locator('.c-next')).toContainText('07:00')
    await expect(row(page, 'Morning brief').locator('.c-st')).toHaveCount(0)

    /* And the record on disk is the one the screen drew — not a second idea of it. */
    const { automations } = await callRpc(p, 'automations.read', { workspace: p.workspace })
    expect(automations).toHaveLength(1)
    expect(automations[0]).toMatchObject({
      name: 'Morning brief',
      entity: 'chief-of-staff',
      output: 'artifact',
      status: 'active',
      trigger: {
        kind: 'schedule',
        time: { kind: 'at', times: ['07:00'] },
        days: { kind: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] },
      },
    })

    /* Use case 03's shape — the calendar is the list transposed, not a second store. */
    await page.getByRole('link', { name: 'Calendar' }).click()
    /* At 1440 the week is the time grid (`.wcard`); `.aev` is the agenda it
       collapses into below 720, which is not on this screen. */
    const chip = page.locator('.wcard', { hasText: 'Morning brief' }).first()
    await expect(chip).toBeVisible({ timeout: 20_000 })
    await expect(chip).toContainText('07:00')
  })

  test('the record page derives the next firings, and Run now starts a real turn', async ({ page }) => {
    const p = readProfile()
    await callRpc(p, 'automations.create', {
      workspace: p.workspace,
      automation: {
        name: 'Stale entity sweep',
        entity: 'chief-of-staff',
        prompt: 'List the entities nobody has opened in 30 days.',
        output: 'run_only',
        trigger: { kind: 'schedule', time: { kind: 'at', time: '18:00' }, days: { kind: 'every' } },
      },
    })

    await openList(page, p)
    await expect(row(page, 'Stale entity sweep').locator('.c-last')).toContainText('never ran')
    await row(page, 'Stale entity sweep').click()

    /* The record page's hero countdown and its toggled Ask rail. */
    await expect(page.locator('.automation-xp')).toContainText('IN', { timeout: 20_000 })
    await expect(page.locator('.automation-xp')).toContainText('18:00')
    await expect(page.locator('#ask-rail')).toBeHidden()
    await page.locator('.entp-bar .askbtn').click()
    await expect(page.locator('#ask-rail')).toBeVisible()
    await expect(page.locator('#ask-rail')).toContainText('Reads this record, nothing else.')
    await expect(page.locator('#ask-rail')).not.toContainText('Configure')
    await page.keyboard.press('Escape')
    await expect(page.locator('#ask-rail')).toBeHidden()

    /* The one turn path a schedule would use. The stub harness answers, so this is
       a real spawn and a real run file — not a mocked click. */
    await page.getByRole('button', { name: 'Run now' }).click()
    /* The receipt is the row in Runs below the button — the run is a real turn, so
       this waits on the log rather than on a message that comes and goes. */
    await expect(page.locator('.runs .run-r').first()).toBeVisible({ timeout: 90_000 })

    await expect
      .poll(
        async () => (await callRpc(p, 'automations.read', { workspace: p.workspace })).automations[0]?.lastRun?.at,
        { timeout: 30_000 },
      )
      .toBeTruthy()

    const runs = path.join(p.workspacePath, 'runs')
    const files = fs.existsSync(runs) ? fs.readdirSync(runs).filter((name) => name.endsWith('.jsonl')) : []
    expect(files.length, 'the run landed in the entity’s own history').toBeGreaterThan(0)

    await openList(page, p)
    await expect(row(page, 'Stale entity sweep').locator('.c-last')).not.toContainText('never ran')
  })

  test('a webhook says so in its row, pauses without losing its trigger, and loses its token with the record', async ({
    page,
  }) => {
    const p = readProfile()
    const answer = await callRpc(p, 'automations.create', {
      workspace: p.workspace,
      automation: {
        name: 'Pull request triage',
        entity: 'chief-of-staff',
        prompt: 'Read the diff, label it, name the reviewer.',
        output: 'run_only',
        trigger: { kind: 'webhook', events: ['pull_request.opened'] },
      },
    })
    const id = answer.automations[0].id
    const tokenFile = path.join(p.workspacePath, 'automations.tokens.json')
    const tokens = () => JSON.parse(fs.readFileSync(tokenFile, 'utf8')).tokens

    await openList(page, p)
    await expect(row(page, 'Pull request triage').locator('.nm > span')).toContainText('Webhook')
    await expect(row(page, 'Pull request triage').locator('.nm > span')).toContainText('pull_request.opened')
    expect(tokens()[id], 'a webhook is saved with its token').toMatch(/^whk_/)

    /* Pause is one word on the record; the reason to run is untouched. */
    const menu = (name) => page.getByRole('button', { name: `Actions for ${name}` })
    await menu('Pull request triage').click()
    await page.getByRole('menuitem', { name: 'Pause' }).click()
    await expect(row(page, 'Pull request triage').locator('.c-next')).toContainText('paused')
    const paused = (await callRpc(p, 'automations.read', { workspace: p.workspace })).automations[0]
    expect(paused.trigger.kind).toBe('webhook')
    expect(paused.trigger.events).toEqual(['pull_request.opened'])

    await menu('Pull request triage').click()
    await page.getByRole('menuitem', { name: 'Resume' }).click()
    await expect(row(page, 'Pull request triage').locator('.c-next')).toContainText('On an event')

    /* Delete asks on the record's own words, then removes the record and the token
       a sender still holds. */
    await menu('Pull request triage').click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    const confirm = page.getByRole('button', { name: 'Delete automation' })
    await expect(confirm).toBeVisible()
    await confirm.click()

    await expect(page.locator('.arow')).toHaveCount(0)
    await expect(page.locator('.blank h3')).toHaveText(EMPTY, { timeout: 20_000 })
    expect((await callRpc(p, 'automations.read', { workspace: p.workspace })).automations).toHaveLength(0)
    expect(tokens()[id], 'the old URL has nothing to reach').toBeUndefined()
  })
})

test('the dialog creates a multi-time schedule and an interval schedule', async ({ page }) => {
  const p = readProfile()
  await openList(page, p)

  async function openSample(name) {
    await page.getByRole('button', { name: /New automation/ }).first().click()
    const dialog = page.locator('.automation-dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Load from a sample' }).click()
    await dialog.locator('.sample', { hasText: name }).click()
    await dialog.locator('.pickbtn[title="Entity"]').click()
    await page.locator('.pickmenu .pickopt', { hasText: 'chief-of-staff' }).click()
    return dialog
  }

  /* Multiple times a day: add a second time to the sample's weekday schedule. */
  let dialog = await openSample('Morning brief')
  await dialog.locator('.sched .time-add').click()
  const second = dialog.locator('.sched .time').nth(1)
  await second.locator('input[aria-label="Hour"]').fill('17')
  await second.locator('input[aria-label="Minute"]').fill('00')
  await second.locator('input[aria-label="Minute"]').blur()
  await expect(dialog.locator('.preview')).toContainText('Runs every weekday at 07:00 and 17:00.')
  await dialog.getByRole('button', { name: /^Create/ }).click()
  await expect(dialog).toBeHidden({ timeout: 20_000 })

  /* An interval in minutes from the same dialog, created as a second record. */
  dialog = await openSample('Stale entity sweep')
  await dialog.locator('.sched .kind', { hasText: 'Interval' }).click()
  await dialog.locator('.sched .every-unit').selectOption('minutes')
  await dialog.locator('.sched .every-val').fill('15')
  await dialog.locator('.sched .every-val').blur()
  await expect(dialog.locator('.preview')).toContainText('Runs every 15 min.')
  await dialog.getByRole('button', { name: /^Create/ }).click()
  await expect(dialog).toBeHidden({ timeout: 20_000 })

  const { automations } = await callRpc(p, 'automations.read', { workspace: p.workspace })
  expect(automations).toHaveLength(2)
  expect(automations.find((entry) => entry.name === 'Morning brief').trigger).toMatchObject({
    time: { kind: 'at', times: ['07:00', '17:00'] },
    days: { kind: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] },
  })
  expect(automations.find((entry) => entry.name === 'Stale entity sweep').trigger).toMatchObject({
    time: { kind: 'every', minutes: 15 },
    days: { kind: 'every' },
  })
})
