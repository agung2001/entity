import { test, expect, readProfile } from '../fixtures.js'
import { expectToast, newThread, openChat, sendMessage, waitForAnswer } from '../helpers/app.js'
import { artifactFile, listArtifacts, listPersonalArtifacts } from '../helpers/profile.js'
import fs from 'node:fs'

test.describe('artifacts', () => {
  test('a file written during the turn reaches the chat and its own page', async ({ page }) => {
    const profile = readProfile()
    await openChat(page, profile)
    await newThread(page, { entity: 'chief-of-staff' })

    await sendMessage(page, 'E2E-ARTIFACT save a note for me')
    await waitForAnswer(page, 'E2E-ARTIFACT-DONE')

    await expect(
      page.locator('.msg-artifacts--turn').filter({ hasText: 'e2e-turn-note.md' }).first(),
    ).toBeVisible()
    expect(fs.existsSync(artifactFile(profile, 'e2e-turn-note.md'))).toBe(true)

    await page.goto(`/${profile.workspace}/artifacts/e2e-turn-note.md`)
    await expect(page.getByRole('heading', { name: 'e2e-turn-note.md' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Download/ }).first()).toBeVisible()
    /* A Markdown document opens in the prose editor: what is written is the page. */
    await expect(page.locator('.md-richtext')).toContainText('E2E-ARTIFACT-CANARY')
    /* Source is the same file as its own text, so the heading marker is there. */
    await page.getByRole('tab', { name: 'Source' }).click()
    await expect(page.locator('.md-source')).toContainText('# E2E artifact')
  })

  test('a reply can be saved back to the artifact shelf', async ({ page }) => {
    const profile = readProfile()
    await openChat(page, profile)
    await newThread(page, { entity: 'chief-of-staff' })

    await sendMessage(page, 'E2E-SAVE save this answer')
    await waitForAnswer(page, 'E2E-STUB-OK')

    /* A save lands on the person's own shelf; sharing is what puts a file in the
       workspace tree, and this test never shares. */
    const before = listPersonalArtifacts(profile)
    await page.getByRole('button', { name: 'Save response as an artifact' }).last().click()
    await expectToast(page, 'Saved to artifacts')

    await expect
      .poll(() => listPersonalArtifacts(profile).filter((id) => id.startsWith('chat-')).length)
      .toBeGreaterThan(0)
    expect(listPersonalArtifacts(profile).length).toBeGreaterThan(before.length)
    /* and it was never published by accident */
    expect(listArtifacts(profile).filter((id) => id.startsWith('chat-'))).toEqual([])
  })

  /**
   * The bug this pins, seen in a real thread: a harness revises a file **in
   * place** — same id, same place on the shelf — and the card under the new
   * answer kept showing the screenshot from the turn before, and the page it
   * opened kept showing it too. A read cache keyed on the id cannot tell a
   * revision from a repeat; it has to know the file's version.
   */
  test('a file a later turn rewrites in place is read again, not served from cache', async ({ page }) => {
    const profile = readProfile()
    const bytes = (text) => Buffer.from(text).toString('base64')
    const shotSrc = (card) => card.locator('.msg-attach-img img').first().getAttribute('src')

    await openChat(page, profile)
    await newThread(page, { entity: 'chief-of-staff' })

    await sendMessage(page, 'E2E-REVISE-START draw the shot')
    await waitForAnswer(page, 'Drawn')
    const cards = page.locator('.msg-artifacts--turn').filter({ hasText: 'e2e-revise.png' })
    await expect(cards).toHaveCount(1)
    await expect
      .poll(async () => String((await shotSrc(cards.first())) || ''))
      .toContain(bytes('E2E-REVISION-ONE-BYTES'))

    /* the same file, rewritten: a new turn, the same artifact id */
    await sendMessage(page, 'E2E-REVISE-TWO make it blue')
    await waitForAnswer(page, 'Revisited')
    await expect(cards).toHaveCount(2)
    await expect
      .poll(async () => String((await shotSrc(cards.last())) || ''))
      .toContain(bytes('E2E-REVISION-TWO-BYTES'))
    await expect
      .poll(async () => String((await shotSrc(cards.last())) || ''))
      .not.toContain(bytes('E2E-REVISION-ONE-BYTES'))

    /* and the page the new card opens is the file on disk, not the memory */
    await cards.last().locator('.msg-attach-copy').click()
    await expect(page.locator('.media-img')).toHaveAttribute(
      'src',
      new RegExp(bytes('E2E-REVISION-TWO-BYTES')),
    )
  })
})
