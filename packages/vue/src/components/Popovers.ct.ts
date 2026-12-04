import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { expect, test } from '@playwright/experimental-ct-vue'

import { guardConsole } from '../../playwright/console-guard'
import Harness from '../../playwright/harness/PopoverHarness.vue'

import type { Locator, Page } from '@playwright/test'

const assets = browserAssets()
const consoleGuard = guardConsole(test)

type Stored = { id: string; type: string; contents?: string; inReplyTo?: string }
type DocHandle = {
  annotations: {
    add(input: unknown): { id: string }
    list: { get(): Stored[] }
  }
}
type RootEl = HTMLElement & { __inkDocument?: DocHandle }

const stored = (root: Locator) =>
  root.evaluate((el) => (el as RootEl).__inkDocument!.annotations.list.get())

type HostWindow = Window & { __inkHostRemove?: (id: string) => void }

const docOf = (page: Page) => page.locator('[data-ink-root]')

/** Adds through the dev hook and returns the new id. */
const addAnnotation = (page: Page, input: Record<string, unknown>) =>
  docOf(page).evaluate(
    (el, i) => (el as RootEl).__inkDocument!.annotations.add(i).id,
    input
  )

/** Annotation elements ignore the pointer; their drawn shape takes the press. */
const hitShape = (annotation: Locator) =>
  annotation.locator('svg rect, svg polygon').first()

test('note popover opens on activation, shows the thread, adds a reply and closes', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('annotated-notes-threaded'), assets },
  })
  const root = page.locator('[data-ink-root]')
  await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
  const rootNote = (await stored(root)).find((a) => a.contents === 'Root note')!
  const anchor = cmp.locator(`[data-annotation="${rootNote.id}"]`)
  await anchor.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover).toBeVisible()
  await expect(popover).toHaveAttribute('role', 'dialog')
  await expect(popover).toHaveAccessibleName('Note thread')
  const items = popover.locator('[data-ink-thread-item]')
  await expect(items).toHaveCount(3)
  await expect(items.first()).toContainText('Root note')
  // The file's root note is locked for its colour and may still be deleted, once its lock
  // state has arrived.
  await expect(popover.getByRole('button', { name: 'Delete' })).toHaveCount(1)

  await popover.locator('textarea[aria-label="Reply"]').fill('Looks fine')
  await popover.getByRole('button', { name: 'Reply' }).click()
  await expect(items).toHaveCount(4)
  await expect(items.last()).toContainText('Looks fine')
  const reply = (await stored(root)).find((a) => a.contents === 'Looks fine')
  expect(reply).toMatchObject({ type: 'text', inReplyTo: rootNote.id })
  await expect(popover.locator('textarea[aria-label="Reply"]')).toHaveValue('')

  await popover.getByRole('button', { name: 'Close' }).click()
  await expect(popover).toHaveCount(0)
  await expect(anchor).toBeFocused()
})

test('note popover keeps focus inside, closes on Escape and can reopen', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('annotated-notes-threaded'), assets },
  })
  const root = page.locator('[data-ink-root]')
  await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
  const rootNote = (await stored(root)).find((a) => a.contents === 'Root note')!
  const anchor = cmp.locator(`[data-annotation="${rootNote.id}"]`)
  await anchor.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover).toBeVisible()
  const textarea = popover.locator('textarea[aria-label="Reply"]')
  // The file's root note may be deleted once its lock state has arrived.
  await expect(popover.getByRole('button', { name: 'Delete' })).toHaveCount(1)
  await textarea.focus()
  await textarea.fill('x')
  // Tab cycles inside the popover: textarea, Reply, Delete, Close, then back round through
  // the Edit button of each comment in the thread above.
  await page.keyboard.press('Tab')
  await expect(popover.getByRole('button', { name: 'Reply' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(popover.getByRole('button', { name: 'Delete' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(popover.getByRole('button', { name: 'Close' })).toBeFocused()
  const edits = popover.locator('[data-ink-thread-edit]')
  await expect(edits).toHaveCount(3)
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab')
    await expect(edits.nth(i)).toBeFocused()
  }
  await page.keyboard.press('Tab')
  await expect(textarea).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)
  await expect(anchor).toBeFocused()
  // Escape cleared the activated annotation, so activating it again reopens the popover.
  await page.keyboard.press('Enter')
  await expect(popover).toBeVisible()
  await expect(popover.locator('[data-ink-thread-item]')).toHaveCount(3)
})

test('after deleting the only note, focus moves to the document', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('text-simple'), assets } })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const id = await page.locator('[data-ink-root]').evaluate(
    (el) =>
      (el as RootEl).__inkDocument!.annotations.add({
        type: 'text',
        page: 0,
        rect: { x: 72, y: 600, width: 24, height: 24 },
        contents: 'Check this',
      }).id
  )
  const note = cmp.locator(`[data-annotation="${id}"]`)
  await note.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await popover.getByRole('button', { name: 'Delete' }).click()
  await expect(popover).toHaveCount(0)
  await expect(cmp.locator('[data-annotation]')).toHaveCount(0)
  await expect(page.locator('[data-ink-scroll]')).toBeFocused()
})

test('nested replies have no element; the root opens the whole thread in order', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('text-simple'), assets } })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const note = (y: number, contents: string, inReplyTo?: string) =>
    addAnnotation(page, {
      type: 'text',
      page: 0,
      rect: { x: 72, y, width: 24, height: 24 },
      contents,
      ...(inReplyTo ? { inReplyTo } : {}),
    })
  const r = await note(600, 'Root')
  const b = await note(560, 'Reply B', r)
  const c = await note(520, 'Reply C to B', b)
  await note(480, 'Reply D', r)
  // Replies show in the thread only: the page draws just the root.
  await expect(cmp.locator('[data-annotation]')).toHaveCount(1)
  await expect(cmp.locator(`[data-annotation="${c}"]`)).toHaveCount(0)
  await cmp.locator(`[data-annotation="${r}"]`).focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover.locator('[data-ink-thread-item] .ink-thread-text')).toHaveText([
    'Root',
    'Reply B',
    'Reply C to B',
    'Reply D',
  ])
  await popover.locator('textarea[aria-label="Reply"]').fill('Done')
  await popover.getByRole('button', { name: 'Reply' }).click()
  await expect(popover.locator('[data-ink-thread-item]')).toHaveCount(5)
  const reply = (await stored(docOf(page))).find((a) => a.contents === 'Done')
  expect(reply?.inReplyTo).toBe(r)
})

test('when the host removes the activated note, focus moves to the document', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('text-simple'), assets, controlled: true },
  })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const note = (y: number) =>
    addAnnotation(page, {
      type: 'text',
      page: 0,
      rect: { x: 72, y, width: 24, height: 24 },
      contents: 'Check this',
    })
  const id = await note(600)
  await note(560)
  const notes = cmp.locator('[data-annotation][data-type="text"]')
  await expect(notes).toHaveCount(2)
  await cmp.locator(`[data-annotation="${id}"]`).focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover.getByRole('button', { name: 'Delete' })).toBeVisible()
  await popover.getByRole('button', { name: 'Delete' }).focus()
  await page.evaluate((a) => (window as HostWindow).__inkHostRemove!(a), id)
  await expect(popover).toHaveCount(0)
  await expect(notes).toHaveCount(1)
  await expect(page.locator('[data-ink-scroll]')).toBeFocused()
})

test('a press on custom slot content dismisses the note popover; it does not activate', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('text-simple'), assets, customAnnotations: true },
  })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const note = (y: number) =>
    addAnnotation(page, {
      type: 'text',
      page: 0,
      rect: { x: 72, y, width: 24, height: 24 },
      contents: 'Check this',
    })
  const first = await note(600)
  const second = await note(560)
  await cmp.locator(`[data-annotation="${first}"]`).focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover).toBeVisible()
  await cmp.locator(`[data-annotation="${second}"]`).getByTestId('pin').click()
  await expect(popover).toHaveCount(0)
})

test('with a slow controlled host, deleting a note still moves focus past the removed element', async ({
  mount,
  page,
}) => {
  const props = { src: fixtureUrl('text-simple'), assets, controlled: true }
  const cmp = await mount(Harness, { props })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const note = (y: number) =>
    addAnnotation(page, {
      type: 'text',
      page: 0,
      rect: { x: 72, y, width: 24, height: 24 },
      contents: 'Check this',
    })
  const first = await note(600)
  const second = await note(560)
  const notes = cmp.locator('[data-annotation][data-type="text"]')
  await expect(notes).toHaveCount(2)
  // From here the host applies each proposal 300ms late, after the close has moved focus.
  await cmp.update({ props: { ...props, applyDelay: 300 } })
  const popover = page.locator('[data-ink-thread-popover]')

  await cmp.locator(`[data-annotation="${first}"]`).focus()
  await page.keyboard.press('Enter')
  await popover.getByRole('button', { name: 'Delete' }).click()
  await expect(popover).toHaveCount(0)
  const next = cmp.locator(`[data-annotation="${second}"]`)
  await expect(next).toBeFocused()
  await expect(notes).toHaveCount(1)
  await expect(next).toBeFocused()

  await page.keyboard.press('Enter')
  await popover.getByRole('button', { name: 'Delete' }).click()
  await expect(popover).toHaveCount(0)
  await expect(page.locator('[data-ink-scroll]')).toBeFocused()
  await expect(notes).toHaveCount(0)
  await expect(page.locator('[data-ink-scroll]')).toBeFocused()
  // The store reports the late host, as it should; that is not what this test is about.
  expect(consoleGuard.problems).toHaveLength(2)
  expect(
    consoleGuard.problems.every((m) => m.includes('ControlledMutationIgnored'))
  ).toBe(true)
  consoleGuard.clear()
})

test('a note from the file under a controlled host is deleted through the host’s list, and comes back when the host drops the entry', async ({
  mount,
  page,
}) => {
  for (const customNote of [false, true]) {
    const cmp = await mount(Harness, {
      props: {
        src: fixtureUrl('annotated-notes-threaded'),
        assets,
        customNote,
        controlled: true,
      },
    })
    await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
    const rootNote = (await stored(docOf(page))).find((a) => a.contents === 'Root note')!
    const anchor = cmp.locator(`[data-annotation="${rootNote.id}"]`)
    // It may be deleted once the reads after `ready` settle, as without a host.
    await docOf(page).evaluate(
      (el) =>
        (el as HTMLElement & { __inkDocument?: { _liftSettled: Promise<void> } })
          .__inkDocument!._liftSettled
    )
    await anchor.focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    await expect(popover).toBeVisible()
    if (!customNote) await popover.getByRole('button', { name: 'Delete' }).click()
    else await popover.getByTestId('custom-remove').click()
    await expect(anchor).toHaveCount(0)
    // The host's list holds the deletion: dropping its entry brings the note back.
    await page.evaluate((id) => (window as HostWindow).__inkHostRemove!(id), rootNote.id)
    await expect(anchor).toHaveCount(1)
    await cmp.unmount()
  }
})

/** Waits for the file's lock state, then locks `id` as the host option would: no Delete, no text. */
const hostLock = (page: Page, id: string) =>
  docOf(page).evaluate(async (el, target) => {
    const store = (
      el as HTMLElement & {
        __inkDocument?: {
          _liftSettled: Promise<void>
          annotations: { _setFileLocks(locks: Map<string, unknown>): void }
        }
      }
    ).__inkDocument!
    await store._liftSettled
    store.annotations._setFileLocks(
      new Map([
        [target, { locked: true, reason: 'host', deletable: false, textLocked: true }],
      ])
    )
  }, id)

test('a note from the file locked without deletion or text has no Delete, and the slot changes nothing', async ({
  mount,
  page,
}) => {
  for (const customNote of [false, true]) {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('annotated-notes-threaded'), assets, customNote },
    })
    await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
    const rootNote = (await stored(docOf(page))).find((a) => a.contents === 'Root note')!
    await hostLock(page, rootNote.id)
    const anchor = cmp.locator(`[data-annotation="${rootNote.id}"]`)
    await expect(anchor).toHaveAttribute('data-locked', '')
    await anchor.focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    await expect(popover).toBeVisible()
    if (!customNote) {
      await expect(popover.getByRole('button', { name: 'Delete' })).toHaveCount(0)
    } else {
      await popover.getByTestId('custom-remove').click()
      await popover.getByTestId('custom-update').click()
      await expect(popover).toBeVisible()
      await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
      const now = (await stored(docOf(page))).find((a) => a.id === rootNote.id)
      expect(now?.contents).toBe('Root note')
    }
    await cmp.unmount()
  }
})

test("a note from the file says in its thread why it cannot be changed, as core's popover does", async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('annotated-notes-threaded'), assets },
  })
  await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
  const rootNote = (await stored(docOf(page))).find((a) => a.contents === 'Root note')!
  await docOf(page).evaluate(
    (el) =>
      (el as HTMLElement & { __inkDocument?: { _liftSettled: Promise<void> } })
        .__inkDocument!._liftSettled
  )
  const anchor = cmp.locator(`[data-annotation="${rootNote.id}"]`)
  await anchor.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  const sentence = popover.locator('p.ink-thread-locked[data-ink-thread-locked]')
  // Locked for its colour, its text free and Delete offered.
  await expect(sentence).toHaveText(
    'Made in another program with features Inkbar cannot change. You can still reply to it or delete it.'
  )
  await expect(popover.getByRole('button', { name: 'Delete' })).toHaveCount(1)
  // The host's lock: no Delete, and the sentence says so.
  await hostLock(page, rootNote.id)
  await expect(sentence).toHaveText('Annotations in this file cannot be changed here.')
  await expect(popover.getByRole('button', { name: 'Delete' })).toHaveCount(0)
})

test('a note from the file locked for its drawing takes a reply and Delete, as its sentence says', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('annotated-notes-threaded'), assets },
  })
  await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
  const rootNote = (await stored(docOf(page))).find((a) => a.contents === 'Root note')!
  await docOf(page).evaluate(
    (el) =>
      (el as HTMLElement & { __inkDocument?: { _liftSettled: Promise<void> } })
        .__inkDocument!._liftSettled
  )
  await cmp.locator(`[data-annotation="${rootNote.id}"]`).focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover.locator('[data-ink-thread-locked]')).toContainText(
    'You can still reply to it or delete it.'
  )
  const before = (await stored(docOf(page))).length
  await popover.getByRole('textbox', { name: 'Reply' }).fill('An answer')
  await popover.getByRole('button', { name: 'Reply' }).click()
  await expect.poll(async () => (await stored(docOf(page))).length).toBe(before + 1)
  const after = await stored(docOf(page))
  expect(after.find((a) => a.id === rootNote.id)?.contents).toBe('Root note')
  expect(after.find((a) => a.contents === 'An answer')).toMatchObject({
    inReplyTo: rootNote.id,
  })
  await popover.getByRole('button', { name: 'Delete' }).click()
  await expect
    .poll(async () => (await stored(docOf(page))).some((a) => a.id === rootNote.id))
    .toBe(false)
})

test('the thread slot receives the lock sentence', async ({ mount, page }) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('annotated-notes-threaded'), assets, customNote: true },
  })
  await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
  const rootNote = (await stored(docOf(page))).find((a) => a.contents === 'Root note')!
  await hostLock(page, rootNote.id)
  await cmp.locator(`[data-annotation="${rootNote.id}"]`).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('custom-lock')).toHaveText(
    'Annotations in this file cannot be changed here.'
  )
})

test("an editable note from the file, and one of the session's, show no lock sentence", async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('other-a'), assets } })
  await expect(cmp.locator('[data-annotation="pdf:0:22R"]')).toHaveCount(1)
  await docOf(page).evaluate(
    (el) =>
      (el as HTMLElement & { __inkDocument?: { _liftSettled: Promise<void> } })
        .__inkDocument!._liftSettled
  )
  const popover = page.locator('[data-ink-thread-popover]')
  await cmp.locator('[data-annotation="pdf:0:22R"]').focus()
  await page.keyboard.press('Enter')
  await expect(popover.locator('[data-ink-thread-item]')).toHaveCount(2)
  await expect(popover.getByRole('button', { name: 'Delete' })).toHaveCount(1)
  await expect(popover.locator('[data-ink-thread-locked]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const id = await addAnnotation(page, {
    type: 'text',
    page: 0,
    rect: { x: 72, y: 600, width: 24, height: 24 },
    contents: 'Mine',
  })
  await cmp.locator(`[data-annotation="${id}"]`).focus()
  await page.keyboard.press('Enter')
  await expect(popover.locator('[data-ink-thread-item]')).toHaveCount(1)
  await expect(popover.locator('[data-ink-thread-locked]')).toHaveCount(0)
})

test('the slot changes the text of a note from the file whose text is not locked', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('annotated-notes-threaded'), assets, customNote: true },
  })
  await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
  const rootNote = (await stored(docOf(page))).find((a) => a.contents === 'Root note')!
  // Locked for its colour, its text free.
  await docOf(page).evaluate(
    (el) =>
      (el as HTMLElement & { __inkDocument?: { _liftSettled: Promise<void> } })
        .__inkDocument!._liftSettled
  )
  const anchor = cmp.locator(`[data-annotation="${rootNote.id}"]`)
  await anchor.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await popover.getByTestId('custom-update').click()
  await expect
    .poll(
      async () => (await stored(docOf(page))).find((a) => a.id === rootNote.id)?.contents
    )
    .toBe('Changed by the slot')
})

test('the annotation slot is locked for a locked free text from the file, and not for an editable one', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('other-a'), assets, customAnnotations: true },
  })
  await expect(cmp.locator('[data-annotation="pdf:0:34R"]')).toHaveCount(1)
  await docOf(page).evaluate(
    (el) =>
      (el as HTMLElement & { __inkDocument?: { _liftSettled: Promise<void> } })
        .__inkDocument!._liftSettled
  )
  // The typewriter text is editable; the bordered box gives a border colour the model lacks.
  await expect(
    cmp.locator('[data-annotation="pdf:0:34R"] [data-testid="pin"]')
  ).not.toHaveAttribute('data-slot-locked', '')
  await expect(
    cmp.locator('[data-annotation="pdf:0:28R"] [data-testid="pin"]')
  ).toHaveAttribute('data-slot-locked', '')
})

test('with a slow controlled host, Delete closes the note popover before the host applies', async ({
  mount,
  page,
}) => {
  const props = { src: fixtureUrl('text-simple'), assets, controlled: true }
  const cmp = await mount(Harness, { props })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const id = await addAnnotation(page, {
    type: 'text',
    page: 0,
    rect: { x: 72, y: 600, width: 24, height: 24 },
    contents: 'Check this',
  })
  const note = cmp.locator(`[data-annotation="${id}"]`)
  await expect(note).toHaveCount(1)
  // From here the host applies each proposal a second late.
  await cmp.update({ props: { ...props, applyDelay: 1000 } })
  await note.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await popover.getByRole('button', { name: 'Delete' }).click()
  // Closed while the host still has the note.
  await expect(popover).toHaveCount(0)
  expect(await note.count()).toBe(1)
  await expect(note).toHaveCount(0)
  await expect(popover).toHaveCount(0)
  await expect(page.locator('[data-ink-scroll]')).toBeFocused()
  expect(consoleGuard.problems).toHaveLength(1)
  expect(consoleGuard.problems[0]).toContain('ControlledMutationIgnored')
  consoleGuard.clear()
})

test('a new note: the popover writes the note text itself, then replies', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('text-simple'), assets, tool: 'note' },
  })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  // Keyboard only: Enter on the document places a note on the current page and opens it.
  await page.locator('[data-ink-scroll]').focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover).toBeVisible()
  await expect(popover.locator('[data-ink-thread]')).toHaveCount(0)
  await expect(popover.locator('textarea[aria-label="Reply"]')).toHaveCount(0)
  const comment = popover.getByRole('textbox', { name: 'Comment' })
  await comment.fill('Check the date')
  await popover.getByRole('button', { name: 'Comment' }).click()

  const notes = (await stored(docOf(page))).filter((a) => a.type === 'text')
  expect(notes).toHaveLength(1)
  expect(notes[0]).toMatchObject({ contents: 'Check the date' })
  expect(notes[0]!.inReplyTo).toBeUndefined()
  const items = popover.locator('[data-ink-thread-item]')
  await expect(items).toHaveCount(1)
  await expect(items.first()).toContainText('Check the date')

  // From now on the form replies.
  await popover.getByRole('textbox', { name: 'Reply' }).fill('Agreed')
  await popover.getByRole('button', { name: 'Reply' }).click()
  await expect(items).toHaveCount(2)
  const after = (await stored(docOf(page))).filter((a) => a.type === 'text')
  expect(after.find((a) => a.contents === 'Agreed')).toMatchObject({
    inReplyTo: notes[0]!.id,
  })
  await popover.getByRole('button', { name: 'Close' }).click()
  await expect(popover).toHaveCount(0)
  await expect(cmp.locator(`[data-annotation="${notes[0]!.id}"]`)).toBeFocused()
})

test('closing a new note without writing anything removes it', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, {
    props: { src: fixtureUrl('text-simple'), assets, tool: 'note' },
  })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  await page.locator('[data-ink-scroll]').focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover).toBeVisible()
  await expect(cmp.locator('[data-annotation]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)
  await expect(cmp.locator('[data-annotation]')).toHaveCount(0)
  expect(await stored(docOf(page))).toEqual([])
  await expect(page.locator('[data-ink-scroll]')).toBeFocused()

  // The same through the Close button, for a note added with no text.
  const id = await addAnnotation(page, {
    type: 'text',
    page: 0,
    rect: { x: 72, y: 600, width: 24, height: 24 },
  })
  await cmp.locator(`[data-annotation="${id}"]`).focus()
  await page.keyboard.press('Enter')
  await expect(popover).toBeVisible()
  await popover.getByRole('button', { name: 'Close' }).click()
  await expect(popover).toHaveCount(0)
  expect(await stored(docOf(page))).toEqual([])
})

test('with a slow controlled host, a comment submitted just before closing keeps the note', async ({
  mount,
  page,
}) => {
  const props = { src: fixtureUrl('text-simple'), assets, controlled: true }
  const cmp = await mount(Harness, { props })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const id = await addAnnotation(page, {
    type: 'text',
    page: 0,
    rect: { x: 72, y: 600, width: 24, height: 24 },
  })
  const note = cmp.locator(`[data-annotation="${id}"]`)
  await expect(note).toHaveCount(1)
  // From here the host applies each proposal a second late.
  await cmp.update({ props: { ...props, applyDelay: 1000 } })
  await note.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await popover.getByRole('textbox', { name: 'Comment' }).fill('Keep me')
  await popover.getByRole('button', { name: 'Comment' }).click()
  // Closed before the host has applied the text: the note is still empty in its list.
  await popover.getByRole('button', { name: 'Close' }).click()
  await expect(popover).toHaveCount(0)
  await expect
    .poll(async () => (await stored(docOf(page))).find((a) => a.id === id)?.contents)
    .toBe('Keep me')
  await page.waitForTimeout(1200)
  await expect(note).toHaveCount(1)
  expect((await stored(docOf(page))).map((a) => a.id)).toEqual([id])
  expect(
    consoleGuard.problems.every((m) => m.includes('ControlledMutationIgnored'))
  ).toBe(true)
  consoleGuard.clear()
})

test('with a slow controlled host, closing an empty note asks for its removal once', async ({
  mount,
  page,
}) => {
  const props = { src: fixtureUrl('text-simple'), assets, controlled: true }
  const cmp = await mount(Harness, { props })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const id = await addAnnotation(page, {
    type: 'text',
    page: 0,
    rect: { x: 72, y: 600, width: 24, height: 24 },
  })
  const note = cmp.locator(`[data-annotation="${id}"]`)
  await expect(note).toHaveCount(1)
  await expect(cmp.getByTestId('proposals')).toHaveText('1')
  // From here the host applies each proposal a second late.
  await cmp.update({ props: { ...props, applyDelay: 1000 } })
  await note.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)
  // The note stays listed until the host applies; it is asked for once, not on every close.
  await page.waitForTimeout(1200)
  await expect(cmp.getByTestId('proposals')).toHaveText('2')
  await expect(note).toHaveCount(0)
  expect(consoleGuard.problems).toHaveLength(1)
  expect(consoleGuard.problems[0]).toContain('ControlledMutationIgnored')
  consoleGuard.clear()
})

/** A one-line highlight across the top of page 0, added through the dev hook. */
const addHighlight = (page: Page, type = 'highlight') =>
  addAnnotation(page, {
    type,
    page: 0,
    quads: [
      {
        p1: { x: 72, y: 712 },
        p2: { x: 260, y: 712 },
        p3: { x: 72, y: 698 },
        p4: { x: 260, y: 698 },
      },
    ],
  })

test('activating a highlight opens the thread popover rooted at it', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('text-simple'), assets } })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const id = await addHighlight(page)
  const mark = cmp.locator(`[data-annotation="${id}"]`)
  // A click with no drag under select-text selects and activates markup.
  await hitShape(mark).click()
  const popover = page.locator('[data-ink-thread-popover]')
  await expect(popover).toBeVisible()
  await expect(popover).toHaveAccessibleName('Comment thread')
  await expect(popover.locator('[data-ink-thread]')).toHaveCount(0)
  await expect(popover.getByRole('textbox', { name: 'Comment' })).toBeFocused()
  // Delete removes the highlight itself, and says so.
  await expect(popover.getByRole('button', { name: 'Delete highlight' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)
  // Enter on the focused markup opens it again.
  await mark.focus()
  await page.keyboard.press('Enter')
  await expect(popover).toBeVisible()
})

test('first comment sets the highlight contents; next adds a reply', async ({
  mount,
  page,
}) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('text-simple'), assets } })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const id = await addHighlight(page, 'underline')
  const mark = cmp.locator(`[data-annotation="${id}"]`)
  await mark.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await popover.getByRole('textbox', { name: 'Comment' }).fill('Why this?')
  await popover.getByRole('button', { name: 'Comment' }).click()
  expect((await stored(docOf(page))).find((a) => a.id === id)).toMatchObject({
    type: 'underline',
    contents: 'Why this?',
  })
  const items = popover.locator('[data-ink-thread-item]')
  await expect(items).toHaveCount(1)
  await popover.getByRole('textbox', { name: 'Reply' }).fill('Because')
  await popover.getByRole('button', { name: 'Reply' }).click()
  await expect(items).toHaveCount(2)
  expect((await stored(docOf(page))).find((a) => a.contents === 'Because')).toMatchObject(
    { type: 'text', inReplyTo: id }
  )
  await expect(mark.locator('.ink-comment-marker')).toHaveCount(1)
  // The reply lives in the thread only: nothing for it on the page.
  await expect(cmp.locator('[data-annotation][data-type="text"]')).toHaveCount(0)
})

test('closing an empty highlight thread keeps the highlight', async ({ mount, page }) => {
  const cmp = await mount(Harness, { props: { src: fixtureUrl('text-simple'), assets } })
  await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
  const id = await addHighlight(page)
  const mark = cmp.locator(`[data-annotation="${id}"]`)
  await mark.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-ink-thread-popover]')
  await popover.getByRole('button', { name: 'Close' }).click()
  await expect(popover).toHaveCount(0)
  await expect(mark).toBeFocused()
  expect((await stored(docOf(page))).map((a) => a.id)).toEqual([id])
  await expect(mark.locator('.ink-comment-marker')).toHaveCount(0)
})

/** Resolves once the file's annotations have their lock state. */
const locksRead = (page: Page) =>
  docOf(page).evaluate(
    (el) =>
      (el as HTMLElement & { __inkDocument?: { _liftSettled: Promise<void> } })
        .__inkDocument!._liftSettled
  )

/** A session note, or a reply to `inReplyTo`, added through the dev hook. */
const addNote = (page: Page, contents: string, inReplyTo?: string, y = 600) =>
  addAnnotation(page, {
    type: 'text',
    page: 0,
    rect: { x: 72, y, width: 24, height: 24 },
    contents,
    ...(inReplyTo ? { inReplyTo } : {}),
  })

test.describe('editing the text of a comment in a thread', () => {
  const EDIT = '[data-ink-thread-edit]'
  const BOX = '[data-ink-thread-edit-form]'

  test('offers Edit on a comment from the file whose text can be changed, and saves the new text', async ({
    mount,
    page,
  }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('annotated-notes-threaded'), assets },
    })
    await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
    const before = await stored(docOf(page))
    const rootNote = before.find((a) => a.contents === 'Root note')!
    await locksRead(page)
    await cmp.locator(`[data-annotation="${rootNote.id}"]`).focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    // Opening still puts focus in the form's box, not on the first Edit button.
    await expect(popover.getByRole('textbox', { name: 'Reply' })).toBeFocused()
    const first = popover.locator('[data-ink-thread-item]').first()
    const edit = first.locator(EDIT)
    await expect(edit).toHaveText('Edit')
    await expect(edit).toHaveClass('ink-thread-edit')
    await expect(edit).toHaveAttribute('type', 'button')
    await expect(edit).toHaveAttribute('aria-label', 'Edit comment')
    await expect(edit).toHaveAttribute('data-for', rootNote.id)
    // After the time, before the text.
    expect(
      await first.evaluate((li) => [...li.children].map((c) => c.className))
    ).toEqual([
      'ink-thread-author',
      'ink-thread-time',
      'ink-thread-edit',
      'ink-thread-text',
    ])
    await edit.click()
    const box = first.locator(`form.ink-thread-edit-form${BOX}`)
    const textarea = box.locator('textarea')
    await expect(textarea).toHaveValue('Root note')
    await expect(textarea).toHaveAttribute('aria-label', 'Edit comment')
    await expect(textarea).toHaveAttribute('rows', '2')
    await expect(textarea).toBeFocused()
    // The caret is at the end, with nothing selected.
    expect(
      await textarea.evaluate((t: HTMLTextAreaElement) => [
        t.selectionStart,
        t.selectionEnd,
      ])
    ).toEqual([9, 9])
    // The text is replaced by the box, which is not inside the reply form.
    await expect(first.locator('.ink-thread-text')).toHaveCount(0)
    await expect(first.locator(EDIT)).toHaveCount(0)
    await expect(popover.locator(`[data-ink-thread-reply] ${BOX}`)).toHaveCount(0)
    await expect(box.locator('.ink-thread-actions button')).toHaveText(['Save', 'Cancel'])
    const save = box.getByRole('button', { name: 'Save' })
    await expect(save).toHaveAttribute('type', 'submit')
    await expect(box.getByRole('button', { name: 'Cancel' })).toHaveAttribute(
      'type',
      'button'
    )
    // Nothing is offered until the text differs and is not empty.
    await expect(save).toBeDisabled()
    await textarea.fill('  ')
    await expect(save).toBeDisabled()
    await textarea.fill(' Root note ')
    await expect(save).toBeDisabled()
    await textarea.fill(' Root note, checked ')
    await save.click()
    await expect(box).toHaveCount(0)
    await expect(first.locator('.ink-thread-text')).toHaveText('Root note, checked')
    const after = await stored(docOf(page))
    expect(after.find((a) => a.id === rootNote.id)?.contents).toBe('Root note, checked')
    // No reply was added, the popover stays, and focus is on the comment's Edit button.
    expect(after).toHaveLength(before.length)
    await expect(popover).toBeVisible()
    await expect(first.locator(EDIT)).toBeFocused()
    await expect(popover.getByRole('textbox', { name: 'Reply' })).toHaveValue('')
  })

  test('keeps focus in the edit box when core replaces the annotation’s element', async ({
    mount,
    page,
  }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('text-simple'), assets },
    })
    await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
    const id = await addNote(page, 'Chekc the figure')
    await cmp.locator(`[data-annotation="${id}"]`).focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    const textarea = popover.locator(`${BOX} textarea`)
    await popover.locator(EDIT).click()
    await expect(textarea).toBeFocused()
    // Core draws the mark again, as after a page is redrawn: the popover's content closes
    // with the old element and opens again on the new one.
    await page.evaluate(async (annotation) => {
      const mark = document.querySelector(`[data-annotation="${annotation}"]`)!
      const parent = mark.parentElement!
      mark.remove()
      await new Promise((resolve) => setTimeout(resolve, 100))
      parent.append(mark)
    }, id)
    await expect(popover.locator(BOX)).toHaveCount(1)
    await expect(textarea).toBeFocused()
  })

  test('leaves the text alone on Cancel and on Escape, and keeps the popover open', async ({
    mount,
    page,
  }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('text-simple'), assets },
    })
    await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
    const id = await addNote(page, 'Chekc the figure')
    const anchor = cmp.locator(`[data-annotation="${id}"]`)
    await anchor.focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    const edit = popover.locator(EDIT)
    const textarea = popover.locator(`${BOX} textarea`)
    await edit.click()
    await textarea.pressSequentially(' again')
    await expect(textarea).toHaveValue('Chekc the figure again')
    await popover.locator(BOX).getByRole('button', { name: 'Cancel' }).click()
    await expect(popover.locator(BOX)).toHaveCount(0)
    await expect(edit).toBeFocused()
    await expect(popover.locator('.ink-thread-text')).toHaveText('Chekc the figure')

    await edit.click()
    await expect(textarea).toHaveValue('Chekc the figure')
    await textarea.pressSequentially(' once more')
    await page.keyboard.press('Escape')
    await expect(popover.locator(BOX)).toHaveCount(0)
    // Escape left the edit only: the popover is open on the same thread.
    await expect(popover).toBeVisible()
    await expect(popover.locator('.ink-thread-text')).toHaveText('Chekc the figure')
    await expect(edit).toBeFocused()
    expect((await stored(docOf(page))).map((a) => a.contents)).toEqual([
      'Chekc the figure',
    ])
    // Escape outside the box closes the popover, as before.
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
  })

  test('offers no Edit on a comment whose text is locked', async ({ mount, page }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('annotated-notes-threaded'), assets },
    })
    await expect(cmp.locator('[data-annotation]')).toHaveCount(2)
    const rootNote = (await stored(docOf(page))).find((a) => a.contents === 'Root note')!
    await locksRead(page)
    await cmp.locator(`[data-annotation="${rootNote.id}"]`).focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    const first = popover.locator('[data-ink-thread-item]').first()
    await first.locator(EDIT).click()
    await expect(first.locator(BOX)).toHaveCount(1)
    // The lock arrives while the box is open: the edit ends and Edit is gone.
    await hostLock(page, rootNote.id)
    await expect(first.locator(BOX)).toHaveCount(0)
    await expect(first.locator(EDIT)).toHaveCount(0)
    await expect(first.locator('.ink-thread-text')).toHaveText('Root note')
  })

  test('edits a reply, and one of the session’s own', async ({ mount, page }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('text-simple'), assets },
    })
    await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
    const id = await addNote(page, 'Check the figure')
    const reply = await addNote(page, 'Agred', id)
    await cmp.locator(`[data-annotation="${id}"]`).focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    await expect(popover.locator(EDIT)).toHaveCount(2)
    await popover.locator(`${EDIT}[data-for="${reply}"]`).click()
    // One comment is edited at a time: starting another replaces the first.
    await popover.locator(`${EDIT}[data-for="${id}"]`).click()
    await expect(popover.locator(BOX)).toHaveCount(1)
    await expect(popover.locator(`${BOX} textarea`)).toHaveValue('Check the figure')
    await popover.locator(`${EDIT}[data-for="${reply}"]`).click()
    await expect(popover.locator(BOX)).toHaveCount(1)
    const textarea = popover.locator(`[data-reply] ${BOX} textarea`)
    await expect(textarea).toHaveValue('Agred')
    await textarea.fill('Agreed')
    // Enter on Save submits the box, not the reply form around the thread.
    await popover.locator(BOX).getByRole('button', { name: 'Save' }).press('Enter')
    await expect(popover.locator(BOX)).toHaveCount(0)
    const after = await stored(docOf(page))
    expect(after).toHaveLength(2)
    expect(after.find((a) => a.id === reply)?.contents).toBe('Agreed')
    expect(after.find((a) => a.id === id)?.contents).toBe('Check the figure')
    await expect(popover.locator(`${EDIT}[data-for="${reply}"]`)).toBeFocused()
  })

  test('keeps the box, its draft and its focus when the thread changes', async ({
    mount,
    page,
  }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('text-simple'), assets },
    })
    await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
    const id = await addNote(page, 'Check the figure')
    await cmp.locator(`[data-annotation="${id}"]`).focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    await popover.locator(EDIT).click()
    const textarea = popover.locator(`${BOX} textarea`)
    await textarea.pressSequentially(' today')
    await textarea.evaluate((t) => ((t as HTMLElement & { kept?: boolean }).kept = true))
    await addNote(page, 'Yes', id)
    await expect(popover.locator('[data-ink-thread-item]')).toHaveCount(2)
    await expect(textarea).toHaveValue('Check the figure today')
    await expect(textarea).toBeFocused()
    // The same element, not a new one given the draft.
    expect(
      await textarea.evaluate((t) => (t as HTMLElement & { kept?: boolean }).kept)
    ).toBe(true)
  })

  test('drops the edit when the popover moves to another thread, or the comment is removed', async ({
    mount,
    page,
  }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('text-simple'), assets },
    })
    await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
    const first = await addNote(page, 'First')
    const second = await addNote(page, 'Second', undefined, 500)
    const reply = await addNote(page, 'A reply', first)
    const open = async (id: string) => {
      await cmp.locator(`[data-annotation="${id}"]`).focus()
      await page.keyboard.press('Enter')
    }
    await open(first)
    const popover = page.locator('[data-ink-thread-popover]')
    await popover.locator(`${EDIT}[data-for="${first}"]`).click()
    await expect(popover.locator(BOX)).toHaveCount(1)
    await open(second)
    await expect(popover.locator('.ink-thread-text')).toHaveText('Second')
    await expect(popover.locator(BOX)).toHaveCount(0)
    await open(first)
    await expect(popover.locator('.ink-thread-text')).toHaveText(['First', 'A reply'])
    await expect(popover.locator(BOX)).toHaveCount(0)

    // The edited reply leaves the list: its box goes with it.
    await popover.locator(`${EDIT}[data-for="${reply}"]`).click()
    await expect(popover.locator(BOX)).toHaveCount(1)
    await docOf(page).evaluate(
      (el, id) =>
        (
          el as HTMLElement & {
            __inkDocument?: { annotations: { remove(id: string): void } }
          }
        ).__inkDocument!.annotations.remove(id),
      reply
    )
    await expect(popover.locator('[data-ink-thread-item]')).toHaveCount(1)
    await expect(popover.locator(BOX)).toHaveCount(0)
  })

  test('a host’s slot content has no Edit buttons', async ({ mount, page }) => {
    const cmp = await mount(Harness, {
      props: { src: fixtureUrl('text-simple'), assets, customNote: true },
    })
    await expect(cmp.locator('.ink-page[data-page="0"] canvas')).toBeVisible()
    const id = await addNote(page, 'Check the figure')
    await cmp.locator(`[data-annotation="${id}"]`).focus()
    await page.keyboard.press('Enter')
    const popover = page.locator('[data-ink-thread-popover]')
    await expect(popover.getByTestId('custom-remove')).toBeVisible()
    await expect(popover.locator(EDIT)).toHaveCount(0)
  })
})
