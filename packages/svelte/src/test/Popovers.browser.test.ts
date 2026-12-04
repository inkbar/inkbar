import { browserAssets, fixtureUrl } from '@inkbar/fixtures/urls'
import { describe, expect, it } from 'vitest'
import { page as browserPage, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-svelte'

import { guardConsole } from './console-guard.js'
import { count, focused, q, qa, sleep } from './dom.js'
import PopoverHarness, {
  type HostWindow,
  type PopoverHarnessProps,
} from './harness/PopoverHarness.svelte'

const assets = browserAssets()
const consoleGuard = guardConsole()

type Stored = { id: string; type: string; contents?: string; inReplyTo?: string }
type DocHandle = {
  annotations: {
    add(input: unknown): { id: string }
    list: { get(): Stored[] }
    selection: { get(): string[] }
  }
}
type RootEl = HTMLElement & { __inkDocument?: DocHandle }

const doc = () => document.querySelector<RootEl>('[data-ink-root]')!.__inkDocument!
const stored = () => doc().annotations.list.get()
/** Adds through the dev hook and returns the new id. */
const addAnnotation = (input: Record<string, unknown>) => doc().annotations.add(input).id
const FIRST = '.ink-page[data-page="0"]'
const SCROLL = '[data-ink-scroll]'
const POPOVER = '[data-ink-thread-popover]'
const NOTES = '[data-annotation][data-type="text"]'
const scroll = () => document.querySelector<HTMLElement>(SCROLL)!
const byRole = (root: Element, role: string, name: string) =>
  browserPage.elementLocator(root).getByRole(role, { name, exact: true })
const activate = async (el: HTMLElement) => {
  el.focus()
  await userEvent.keyboard('{Enter}')
}
/** Annotation elements ignore the pointer; their drawn shape takes the press. */
const hitShape = (annotation: Element) =>
  browserPage.elementLocator(annotation.querySelector('svg rect, svg polygon')!)
const harness = (props: PopoverHarnessProps) => render(PopoverHarness, props)

describe('popovers', () => {
  // React: 'note popover opens on activation, shows the thread, adds a reply and closes'
  it('note popover opens on activation, shows the thread, adds a reply and closes', async () => {
    await harness({ src: fixtureUrl('annotated-notes-threaded'), assets })
    await expect.poll(count('[data-annotation]')).toBe(2)
    const rootNote = stored().find((a) => a.contents === 'Root note')!
    const anchor = await q(`[data-annotation="${rootNote.id}"]`)
    await activate(anchor)
    const popover = await q(POPOVER)
    await expect.element(browserPage.elementLocator(popover)).toBeVisible()
    expect(popover.getAttribute('role')).toBe('dialog')
    await expect
      .element(browserPage.elementLocator(popover))
      .toHaveAccessibleName('Note thread')
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(3)
    expect(qa(`${POPOVER} [data-ink-thread-item]`)[0]!.textContent).toContain('Root note')
    // The file's root note is locked for its colour and may still be deleted, once its lock
    // state has arrived.
    await expect.poll(() => byRole(popover, 'button', 'Delete').elements().length).toBe(1)

    const textarea = browserPage.elementLocator(
      await q(`${POPOVER} textarea[aria-label="Reply"]`)
    )
    await textarea.fill('Looks fine')
    await byRole(popover, 'button', 'Reply').click()
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(4)
    expect(qa(`${POPOVER} [data-ink-thread-item]`).at(-1)!.textContent).toContain(
      'Looks fine'
    )
    const reply = stored().find((a) => a.contents === 'Looks fine')
    expect(reply).toMatchObject({ type: 'text', inReplyTo: rootNote.id })
    await expect.element(textarea).toHaveValue('')

    await byRole(popover, 'button', 'Close').click()
    await expect.poll(count(POPOVER)).toBe(0)
    await expect.poll(focused).toBe(anchor)
  })

  // React: 'note popover keeps focus inside, closes on Escape and can reopen'
  it('note popover keeps focus inside, closes on Escape and can reopen', async () => {
    await harness({ src: fixtureUrl('annotated-notes-threaded'), assets })
    await expect.poll(count('[data-annotation]')).toBe(2)
    const rootNote = stored().find((a) => a.contents === 'Root note')!
    const anchor = await q(`[data-annotation="${rootNote.id}"]`)
    await activate(anchor)
    const popover = await q(POPOVER)
    const textarea = await q<HTMLTextAreaElement>(
      `${POPOVER} textarea[aria-label="Reply"]`
    )
    // The file's root note may be deleted once its lock state has arrived.
    await expect.poll(() => byRole(popover, 'button', 'Delete').elements().length).toBe(1)
    textarea.focus()
    await browserPage.elementLocator(textarea).fill('x')
    // Tab cycles inside the popover: textarea, Reply, Delete, Close, then back round through
    // the Edit button of each comment in the thread above.
    await userEvent.tab()
    await expect.poll(focused).toBe(byRole(popover, 'button', 'Reply').element())
    await userEvent.tab()
    await expect.poll(focused).toBe(byRole(popover, 'button', 'Delete').element())
    await userEvent.tab()
    await expect.poll(focused).toBe(byRole(popover, 'button', 'Close').element())
    const edits = qa(`${POPOVER} [data-ink-thread-edit]`)
    expect(edits).toHaveLength(3)
    for (const edit of edits) {
      await userEvent.tab()
      await expect.poll(focused).toBe(edit)
    }
    await userEvent.tab()
    await expect.poll(focused).toBe(textarea)

    await userEvent.keyboard('{Escape}')
    await expect.poll(count(POPOVER)).toBe(0)
    await expect.poll(focused).toBe(anchor)
    // Escape cleared the activated annotation, so activating it again reopens the popover.
    await userEvent.keyboard('{Enter}')
    await q(POPOVER)
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(3)
  })

  // React: 'after deleting the only note, focus moves to the document'
  it('after deleting the only note, focus moves to the document', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets })
    await q(`${FIRST} canvas`)
    const id = addAnnotation({
      type: 'text',
      page: 0,
      rect: { x: 72, y: 600, width: 24, height: 24 },
      contents: 'Check this',
    })
    await activate(await q(`[data-annotation="${id}"]`))
    await byRole(await q(POPOVER), 'button', 'Delete').click()
    await expect.poll(count(POPOVER)).toBe(0)
    await expect.poll(count('[data-annotation]')).toBe(0)
    await expect.poll(focused).toBe(scroll())
  })

  // React: 'nested replies have no element; the root opens the whole thread in order'
  it('nested replies have no element; the root opens the whole thread in order', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets })
    await q(`${FIRST} canvas`)
    const note = (y: number, contents: string, inReplyTo?: string) =>
      addAnnotation({
        type: 'text',
        page: 0,
        rect: { x: 72, y, width: 24, height: 24 },
        contents,
        ...(inReplyTo ? { inReplyTo } : {}),
      })
    const r = note(600, 'Root')
    const b = note(560, 'Reply B', r)
    const c = note(520, 'Reply C to B', b)
    note(480, 'Reply D', r)
    // Replies show in the thread only: the page draws just the root.
    await expect.poll(count('[data-annotation]')).toBe(1)
    expect(count(`[data-annotation="${c}"]`)()).toBe(0)
    await activate(await q(`[data-annotation="${r}"]`))
    const popover = await q(POPOVER)
    await expect
      .poll(() =>
        qa(`${POPOVER} [data-ink-thread-item] .ink-thread-text`).map((e) => e.textContent)
      )
      .toEqual(['Root', 'Reply B', 'Reply C to B', 'Reply D'])
    await browserPage
      .elementLocator(await q(`${POPOVER} textarea[aria-label="Reply"]`))
      .fill('Done')
    await byRole(popover, 'button', 'Reply').click()
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(5)
    const reply = stored().find((a) => a.contents === 'Done')
    expect(reply?.inReplyTo).toBe(r)
  })

  // React: 'when the host removes the activated note, focus moves to the document'
  it('when the host removes the activated note, focus moves to the document', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets, controlled: true })
    await q(`${FIRST} canvas`)
    const note = (x: number, y: number) =>
      addAnnotation({
        type: 'text',
        page: 0,
        rect: { x, y, width: 24, height: 24 },
        contents: 'Check this',
      })
    const id = note(72, 600)
    note(72, 560)
    await expect.poll(count(NOTES)).toBe(2)
    await activate(await q(`[data-annotation="${id}"]`))
    const remove = byRole(await q(POPOVER), 'button', 'Delete')
    await expect.element(remove).toBeVisible()
    remove.element().focus()
    ;(window as HostWindow).__inkHostRemove!(id)
    await expect.poll(count(POPOVER)).toBe(0)
    await expect.poll(count(NOTES)).toBe(1)
    await expect.poll(focused).toBe(scroll())
  })

  // No React counterpart: the popover library reports a close while it opens, and the focus
  // planner must not answer that one by focusing the annotation.
  it('a popover opened without passing focus through the annotation takes focus', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets })
    await q(`${FIRST} canvas`)
    const note = (x: number, y: number) =>
      addAnnotation({
        type: 'text',
        page: 0,
        rect: { x, y, width: 24, height: 24 },
        contents: 'Check this',
      })
    const id = note(72, 600)
    const anchor = await q(`[data-annotation="${id}"]`)
    // Focus is outside the root, and nothing has been activated.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    expect(focused()).toBe(document.body)

    const seen: EventTarget[] = []
    const record = (e: FocusEvent): void => {
      if (e.target) seen.push(e.target)
    }
    document.addEventListener('focusin', record, true)
    try {
      ;(window as HostWindow).__inkActivate!(id)
      const popover = await q(POPOVER)
      await expect.poll(() => popover.contains(focused())).toBe(true)
    } finally {
      document.removeEventListener('focusin', record, true)
    }
    expect(seen).not.toContain(anchor)
    expect(
      seen.filter((t) => t instanceof Element && t.closest('[data-annotation]'))
    ).toEqual([])
    expect(seen.at(-1)).toBe(focused())
  })

  // React: 'a press on custom slot content dismisses the note popover; it does not activate'
  it('a press on snippet content dismisses the note popover; it does not activate', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets, customAnnotations: true })
    await q(`${FIRST} canvas`)
    const note = (x: number, y: number) =>
      addAnnotation({
        type: 'text',
        page: 0,
        rect: { x, y, width: 24, height: 24 },
        contents: 'Check this',
      })
    // The second note sits clear of the popover, which opens next to the first. Were the press
    // to activate it, the popover would stay open on that one.
    const first = note(72, 600)
    const second = note(300, 400)
    await activate(await q(`[data-annotation="${first}"]`))
    await q(POPOVER)
    await browserPage
      .elementLocator(await q(`[data-annotation="${second}"] [data-testid="pin"]`))
      .click()
    await expect.poll(count(POPOVER)).toBe(0)
    expect(doc().annotations.selection.get()).not.toContain(second)
  })

  // React: 'with a slow controlled host, deleting a note still moves focus past the removed element'
  it('with a slow controlled host, deleting a note still moves focus past the removed element', async () => {
    const screen = await harness({
      src: fixtureUrl('text-simple'),
      assets,
      controlled: true,
    })
    await q(`${FIRST} canvas`)
    const note = (x: number, y: number) =>
      addAnnotation({
        type: 'text',
        page: 0,
        rect: { x, y, width: 24, height: 24 },
        contents: 'Check this',
      })
    const first = note(72, 600)
    const second = note(72, 560)
    await expect.poll(count(NOTES)).toBe(2)
    // From here the host applies each proposal 300ms late, after the close has moved focus.
    await screen.rerender({ applyDelay: 300 })

    await activate(await q(`[data-annotation="${first}"]`))
    await byRole(await q(POPOVER), 'button', 'Delete').click()
    await expect.poll(count(POPOVER)).toBe(0)
    const next = document.querySelector<HTMLElement>(`[data-annotation="${second}"]`)!
    await expect.poll(focused).toBe(next)
    await expect.poll(count(NOTES)).toBe(1)
    expect(focused()).toBe(next)

    await userEvent.keyboard('{Enter}')
    await byRole(await q(POPOVER), 'button', 'Delete').click()
    await expect.poll(count(POPOVER)).toBe(0)
    await expect.poll(focused).toBe(scroll())
    await expect.poll(count(NOTES)).toBe(0)
    expect(focused()).toBe(scroll())
    // The store reports the late host, as it should; that is not what this test is about.
    await expect.poll(() => consoleGuard.problems.length).toBe(2)
    expect(
      consoleGuard.problems.every((m) => m.includes('ControlledMutationIgnored'))
    ).toBe(true)
    consoleGuard.clear()
  })

  // React: 'a note from the file under a controlled host is deleted through the host’s list, and comes back when the host drops the entry'
  it('a note from the file under a controlled host is deleted through the host’s list, and comes back when the host drops the entry', async () => {
    for (const customNote of [false, true]) {
      const screen = await harness({
        src: fixtureUrl('annotated-notes-threaded'),
        assets,
        customNote,
        controlled: true,
      })
      await expect.poll(count('[data-annotation]')).toBe(2)
      const rootNote = stored().find((a) => a.contents === 'Root note')!
      const selector = `[data-annotation="${rootNote.id}"]`
      // It may be deleted once the reads after `ready` settle, as without a host.
      await settledDoc()
      await activate(await q(selector))
      const popover = await q(POPOVER)
      await expect.element(browserPage.elementLocator(popover)).toBeVisible()
      if (!customNote) await byRole(popover, 'button', 'Delete').click()
      else await screen.getByTestId('custom-remove').click()
      await expect.poll(count(selector)).toBe(0)
      // The host's list holds the deletion: dropping its entry brings the note back.
      ;(window as HostWindow).__inkHostRemove!(rootNote.id)
      await expect.poll(count(selector)).toBe(1)
      await screen.unmount()
    }
  })

  /** Waits for the file's lock state, then locks `id` as the host option would. */
  const hostLock = async (id: string) => {
    const d = doc() as unknown as {
      _liftSettled: Promise<void>
      annotations: { _setFileLocks(locks: Map<string, unknown>): void }
    }
    await d._liftSettled
    d.annotations._setFileLocks(
      new Map([
        [id, { locked: true, reason: 'host', deletable: false, textLocked: true }],
      ])
    )
  }
  const settledDoc = async () => {
    await expect
      .poll(() => document.querySelector<RootEl>('[data-ink-root]')?.__inkDocument)
      .toBeDefined()
    await (doc() as unknown as { _liftSettled: Promise<void> })._liftSettled
  }

  // React: 'a note from the file locked without deletion or text has no Delete, and the slot changes nothing'
  it('a note from the file locked without deletion or text has no Delete, and the snippet changes nothing', async () => {
    for (const customNote of [false, true]) {
      const screen = await harness({
        src: fixtureUrl('annotated-notes-threaded'),
        assets,
        customNote,
      })
      await expect.poll(count('[data-annotation]')).toBe(2)
      const rootNote = stored().find((a) => a.contents === 'Root note')!
      await hostLock(rootNote.id)
      const anchor = await q(`[data-annotation="${rootNote.id}"]`)
      await expect.poll(() => anchor.getAttribute('data-locked')).toBe('')
      await activate(anchor)
      const popover = await q(POPOVER)
      await expect.element(browserPage.elementLocator(popover)).toBeVisible()
      if (!customNote) {
        expect(byRole(popover, 'button', 'Delete').elements()).toHaveLength(0)
      } else {
        await screen.getByTestId('custom-remove').click()
        await screen.getByTestId('custom-update').click()
        await expect.element(browserPage.elementLocator(popover)).toBeVisible()
        expect(count('[data-annotation]')()).toBe(2)
        expect(stored().find((a) => a.id === rootNote.id)?.contents).toBe('Root note')
      }
      await screen.unmount()
    }
  })

  // React: 'a note from the file says in its thread why it cannot be changed, as core's popover does'
  it("a note from the file says in its thread why it cannot be changed, as core's popover does", async () => {
    await harness({ src: fixtureUrl('annotated-notes-threaded'), assets })
    await expect.poll(count('[data-annotation]')).toBe(2)
    await settledDoc()
    const rootNote = stored().find((a) => a.contents === 'Root note')!
    await activate(await q(`[data-annotation="${rootNote.id}"]`))
    const popover = await q(POPOVER)
    const sentence = () =>
      popover
        .querySelector('p.ink-thread-locked[data-ink-thread-locked]')
        ?.textContent?.trim()
    // Locked for its colour, its text free and Delete offered.
    await expect
      .poll(sentence)
      .toBe(
        'Made in another program with features Inkbar cannot change. You can still reply to it or delete it.'
      )
    expect(byRole(popover, 'button', 'Delete').elements()).toHaveLength(1)
    // The host's lock: no Delete, and the sentence says so.
    await hostLock(rootNote.id)
    await expect.poll(sentence).toBe('Annotations in this file cannot be changed here.')
    expect(byRole(popover, 'button', 'Delete').elements()).toHaveLength(0)
  })

  // React: 'a note from the file locked for its drawing takes a reply and Delete, as its sentence says'
  it('a note from the file locked for its drawing takes a reply and Delete, as its sentence says', async () => {
    await harness({ src: fixtureUrl('annotated-notes-threaded'), assets })
    await expect.poll(count('[data-annotation]')).toBe(2)
    await settledDoc()
    const rootNote = stored().find((a) => a.contents === 'Root note')!
    await activate(await q(`[data-annotation="${rootNote.id}"]`))
    const popover = await q(POPOVER)
    await expect
      .poll(() => popover.querySelector('[data-ink-thread-locked]')?.textContent ?? '')
      .toContain('You can still reply to it or delete it.')
    const before = stored().length
    const textarea = browserPage.elementLocator(
      await q(`${POPOVER} textarea[aria-label="Reply"]`)
    )
    await textarea.fill('An answer')
    await byRole(popover, 'button', 'Reply').click()
    await expect.poll(() => stored().length).toBe(before + 1)
    expect(stored().find((a) => a.id === rootNote.id)?.contents).toBe('Root note')
    expect(stored().find((a) => a.contents === 'An answer')).toMatchObject({
      inReplyTo: rootNote.id,
    })
    await byRole(popover, 'button', 'Delete').click()
    await expect.poll(() => stored().some((a) => a.id === rootNote.id)).toBe(false)
  })

  // React: 'the thread slot receives the lock sentence'
  it('the thread snippet receives the lock sentence', async () => {
    await harness({
      src: fixtureUrl('annotated-notes-threaded'),
      assets,
      customNote: true,
    })
    await expect.poll(count('[data-annotation]')).toBe(2)
    const rootNote = stored().find((a) => a.contents === 'Root note')!
    await hostLock(rootNote.id)
    await activate(await q(`[data-annotation="${rootNote.id}"]`))
    await expect
      .poll(
        () => document.querySelector('[data-testid="custom-lock"]')?.textContent ?? ''
      )
      .toBe('Annotations in this file cannot be changed here.')
  })

  // React: 'an editable note from the file, and one of the session's, show no lock sentence'
  it("an editable note from the file, and one of the session's, show no lock sentence", async () => {
    await harness({ src: fixtureUrl('other-a'), assets })
    await q('[data-annotation="pdf:0:22R"]')
    await settledDoc()
    await activate(await q('[data-annotation="pdf:0:22R"]'))
    const popover = await q(POPOVER)
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(2)
    expect(byRole(popover, 'button', 'Delete').elements()).toHaveLength(1)
    expect(count(`${POPOVER} [data-ink-thread-locked]`)()).toBe(0)
    await userEvent.keyboard('{Escape}')
    await expect.poll(count(POPOVER)).toBe(0)
    const id = addAnnotation({
      type: 'text',
      page: 0,
      rect: { x: 72, y: 600, width: 24, height: 24 },
      contents: 'Mine',
    })
    await activate(await q(`[data-annotation="${id}"]`))
    await q(POPOVER)
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(1)
    expect(count(`${POPOVER} [data-ink-thread-locked]`)()).toBe(0)
  })

  // React: 'the slot changes the text of a note from the file whose text is not locked'
  it('the snippet changes the text of a note from the file whose text is not locked', async () => {
    const screen = await harness({
      src: fixtureUrl('annotated-notes-threaded'),
      assets,
      customNote: true,
    })
    await expect.poll(count('[data-annotation]')).toBe(2)
    await settledDoc()
    const rootNote = stored().find((a) => a.contents === 'Root note')!
    await activate(await q(`[data-annotation="${rootNote.id}"]`))
    await q(POPOVER)
    await screen.getByTestId('custom-update').click()
    await expect
      .poll(() => stored().find((a) => a.id === rootNote.id)?.contents)
      .toBe('Changed by the slot')
  })

  // React: 'the annotation slot is locked for a locked free text from the file, and not for an editable one'
  it('the annotation snippet is locked for a locked free text from the file, and not for an editable one', async () => {
    await harness({ src: fixtureUrl('other-a'), assets, customAnnotations: true })
    await expect.poll(count('[data-annotation="pdf:0:34R"]')).toBe(1)
    await settledDoc()
    const pin = (id: string) =>
      document.querySelector(`[data-annotation="${id}"] [data-testid="pin"]`)
    await expect
      .poll(() => pin('pdf:0:34R')?.hasAttribute('data-slot-locked'))
      .toBe(false)
    await expect.poll(() => pin('pdf:0:28R')?.hasAttribute('data-slot-locked')).toBe(true)
  })

  // React: 'with a slow controlled host, Delete closes the note popover before the host applies'
  it('with a slow controlled host, Delete closes the note popover before the host applies', async () => {
    const screen = await harness({
      src: fixtureUrl('text-simple'),
      assets,
      controlled: true,
    })
    await q(`${FIRST} canvas`)
    const id = addAnnotation({
      type: 'text',
      page: 0,
      rect: { x: 72, y: 600, width: 24, height: 24 },
      contents: 'Check this',
    })
    const sel = `[data-annotation="${id}"]`
    await q(sel)
    // From here the host applies each proposal a second late.
    await screen.rerender({ applyDelay: 1000 })
    await activate(await q(sel))
    await byRole(await q(POPOVER), 'button', 'Delete').click()
    // Closed while the host still has the note.
    await expect.poll(count(POPOVER)).toBe(0)
    expect(count(sel)()).toBe(1)
    await expect.poll(count(sel)).toBe(0)
    expect(count(POPOVER)()).toBe(0)
    await expect.poll(focused).toBe(scroll())
    await expect.poll(() => consoleGuard.problems.length).toBe(1)
    expect(consoleGuard.problems[0]).toContain('ControlledMutationIgnored')
    consoleGuard.clear()
  })

  // React: 'a new note: the popover writes the note text itself, then replies'
  it('a new note: the popover writes the note text itself, then replies', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets, tool: 'note' })
    await q(`${FIRST} canvas`)
    // Keyboard only: Enter on the document places a note on the current page and opens it.
    scroll().focus()
    await userEvent.keyboard('{Enter}')
    const popover = await q(POPOVER)
    await expect.element(browserPage.elementLocator(popover)).toBeVisible()
    expect(count(`${POPOVER} [data-ink-thread]`)()).toBe(0)
    expect(count(`${POPOVER} textarea[aria-label="Reply"]`)()).toBe(0)
    await byRole(popover, 'textbox', 'Comment').fill('Check the date')
    await byRole(popover, 'button', 'Comment').click()

    await expect.poll(() => stored().filter((a) => a.type === 'text').length).toBe(1)
    const notes = stored().filter((a) => a.type === 'text')
    expect(notes[0]).toMatchObject({ contents: 'Check the date' })
    expect(notes[0]!.inReplyTo).toBeUndefined()
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(1)
    expect(qa(`${POPOVER} [data-ink-thread-item]`)[0]!.textContent).toContain(
      'Check the date'
    )

    // From now on the form replies.
    await byRole(popover, 'textbox', 'Reply').fill('Agreed')
    await byRole(popover, 'button', 'Reply').click()
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(2)
    const after = stored().filter((a) => a.type === 'text')
    expect(after.find((a) => a.contents === 'Agreed')).toMatchObject({
      inReplyTo: notes[0]!.id,
    })
    await byRole(popover, 'button', 'Close').click()
    await expect.poll(count(POPOVER)).toBe(0)
    await expect
      .poll(focused)
      .toBe(document.querySelector(`[data-annotation="${notes[0]!.id}"]`))
  })

  // React: 'closing a new note without writing anything removes it'
  it('closing a new note without writing anything removes it', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets, tool: 'note' })
    await q(`${FIRST} canvas`)
    scroll().focus()
    await userEvent.keyboard('{Enter}')
    await q(POPOVER)
    await expect.poll(count('[data-annotation]')).toBe(1)
    await userEvent.keyboard('{Escape}')
    await expect.poll(count(POPOVER)).toBe(0)
    await expect.poll(count('[data-annotation]')).toBe(0)
    expect(stored()).toEqual([])
    await expect.poll(focused).toBe(scroll())

    // The same through the Close button, for a note added with no text.
    const id = addAnnotation({
      type: 'text',
      page: 0,
      rect: { x: 72, y: 600, width: 24, height: 24 },
    })
    await activate(await q(`[data-annotation="${id}"]`))
    const popover = await q(POPOVER)
    await byRole(popover, 'button', 'Close').click()
    await expect.poll(count(POPOVER)).toBe(0)
    expect(stored()).toEqual([])
  })

  // React: 'with a slow controlled host, a comment submitted just before closing keeps the note'
  it('with a slow controlled host, a comment submitted just before closing keeps the note', async () => {
    const screen = await harness({
      src: fixtureUrl('text-simple'),
      assets,
      controlled: true,
    })
    await q(`${FIRST} canvas`)
    const id = addAnnotation({
      type: 'text',
      page: 0,
      rect: { x: 72, y: 600, width: 24, height: 24 },
    })
    const sel = `[data-annotation="${id}"]`
    await q(sel)
    // From here the host applies each proposal a second late.
    await screen.rerender({ applyDelay: 1000 })
    await activate(await q(sel))
    const popover = await q(POPOVER)
    await byRole(popover, 'textbox', 'Comment').fill('Keep me')
    await byRole(popover, 'button', 'Comment').click()
    // Closed before the host has applied the text: the note is still empty in its list.
    await byRole(popover, 'button', 'Close').click()
    await expect.poll(count(POPOVER)).toBe(0)
    await expect.poll(() => stored().find((a) => a.id === id)?.contents).toBe('Keep me')
    await sleep(1200)
    expect(count(sel)()).toBe(1)
    expect(stored().map((a) => a.id)).toEqual([id])
    expect(
      consoleGuard.problems.every((m) => m.includes('ControlledMutationIgnored'))
    ).toBe(true)
    consoleGuard.clear()
  })

  // React: 'with a slow controlled host, closing an empty note asks for its removal once'
  it('with a slow controlled host, closing an empty note asks for its removal once', async () => {
    const screen = await harness({
      src: fixtureUrl('text-simple'),
      assets,
      controlled: true,
    })
    await q(`${FIRST} canvas`)
    const id = addAnnotation({
      type: 'text',
      page: 0,
      rect: { x: 72, y: 600, width: 24, height: 24 },
    })
    const sel = `[data-annotation="${id}"]`
    await q(sel)
    await expect.element(screen.getByTestId('proposals')).toHaveTextContent('1')
    // From here the host applies each proposal a second late.
    await screen.rerender({ applyDelay: 1000 })
    await activate(await q(sel))
    await q(POPOVER)
    await userEvent.keyboard('{Escape}')
    await expect.poll(count(POPOVER)).toBe(0)
    // The note stays listed until the host applies; it is asked for once, not on every close.
    await sleep(1200)
    await expect.element(screen.getByTestId('proposals')).toHaveTextContent('2')
    await expect.poll(count(sel)).toBe(0)
    expect(consoleGuard.problems).toHaveLength(1)
    expect(consoleGuard.problems[0]).toContain('ControlledMutationIgnored')
    consoleGuard.clear()
  })

  // No React counterpart: pins the drop when activation moves on without a close.
  it('activation moving from one empty note to another removes the first', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets })
    await q(`${FIRST} canvas`)
    const empty = (y: number) =>
      addAnnotation({ type: 'text', page: 0, rect: { x: 72, y, width: 24, height: 24 } })
    const first = empty(600)
    const second = empty(400)
    await activate(await q(`[data-annotation="${first}"]`))
    await q(POPOVER)
    await hitShape(await q(`[data-annotation="${second}"]`)).click()
    await expect.poll(() => stored().map((a) => a.id)).toEqual([second])
    await expect.poll(count(`[data-annotation="${first}"]`)).toBe(0)
    expect(count(`[data-annotation="${second}"]`)()).toBe(1)
    const popover = await q(POPOVER)
    await expect.element(byRole(popover, 'textbox', 'Comment')).toBeVisible()
    expect(count(POPOVER)()).toBe(1)
    await sleep(200)
    expect(stored().map((a) => a.id)).toEqual([second])
  })

  /** A one-line highlight across the top of page 0, added through the dev hook. */
  const addHighlight = (type = 'highlight') =>
    addAnnotation({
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

  // React: 'activating a highlight opens the thread popover rooted at it'
  it('activating a highlight opens the thread popover rooted at it', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets })
    await q(`${FIRST} canvas`)
    const id = addHighlight()
    const mark = await q(`[data-annotation="${id}"]`)
    // A click with no drag under select-text selects and activates markup.
    await hitShape(mark).click()
    const popover = await q(POPOVER)
    await expect
      .element(browserPage.elementLocator(popover))
      .toHaveAccessibleName('Comment thread')
    expect(count(`${POPOVER} [data-ink-thread]`)()).toBe(0)
    await expect.poll(focused).toBe(byRole(popover, 'textbox', 'Comment').element())
    // Delete removes the highlight itself, and says so.
    await expect.element(byRole(popover, 'button', 'Delete highlight')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.poll(count(POPOVER)).toBe(0)
    await activate(mark)
    await expect.poll(count(POPOVER)).toBe(1)
  })

  // React: 'first comment sets the highlight contents; next adds a reply'
  it('first comment sets the highlight contents; next adds a reply', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets })
    await q(`${FIRST} canvas`)
    const id = addHighlight('underline')
    const mark = await q(`[data-annotation="${id}"]`)
    await activate(mark)
    const popover = await q(POPOVER)
    await byRole(popover, 'textbox', 'Comment').fill('Why this?')
    await byRole(popover, 'button', 'Comment').click()
    await expect
      .poll(() => stored().find((a) => a.id === id))
      .toMatchObject({ type: 'underline', contents: 'Why this?' })
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(1)
    await byRole(popover, 'textbox', 'Reply').fill('Because')
    await byRole(popover, 'button', 'Reply').click()
    await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(2)
    expect(stored().find((a) => a.contents === 'Because')).toMatchObject({
      type: 'text',
      inReplyTo: id,
    })
    await expect.poll(count(`[data-annotation="${id}"] .ink-comment-marker`)).toBe(1)
    // The reply lives in the thread only: nothing for it on the page.
    expect(count('[data-annotation][data-type="text"]')()).toBe(0)
  })

  // React: 'closing an empty highlight thread keeps the highlight'
  it('closing an empty highlight thread keeps the highlight', async () => {
    await harness({ src: fixtureUrl('text-simple'), assets })
    await q(`${FIRST} canvas`)
    const id = addHighlight()
    const mark = await q(`[data-annotation="${id}"]`)
    await activate(mark)
    const popover = await q(POPOVER)
    await byRole(popover, 'button', 'Close').click()
    await expect.poll(count(POPOVER)).toBe(0)
    await expect.poll(focused).toBe(mark)
    expect(stored().map((a) => a.id)).toEqual([id])
    expect(count(`[data-annotation="${id}"] .ink-comment-marker`)()).toBe(0)
  })

  describe('editing the text of a comment in a thread', () => {
    const EDIT = `${POPOVER} [data-ink-thread-edit]`
    const BOX = `${POPOVER} [data-ink-thread-edit-form]`
    const TEXT = `${POPOVER} .ink-thread-text`
    const addNote = (contents: string, inReplyTo?: string, y = 600) =>
      addAnnotation({
        type: 'text',
        page: 0,
        rect: { x: 72, y, width: 24, height: 24 },
        contents,
        ...(inReplyTo ? { inReplyTo } : {}),
      })
    const editOf = (id: string) => q<HTMLButtonElement>(`${EDIT}[data-for="${id}"]`)
    const box = () => q<HTMLFormElement>(BOX)
    const boxArea = () => q<HTMLTextAreaElement>(`${BOX} textarea`)
    const named = (form: HTMLElement, name: string) =>
      [...form.querySelectorAll('button')].find((b) => b.textContent === name)!
    const texts = () => qa(TEXT).map((p) => p.textContent)

    it('offers Edit on a comment from the file whose text can be changed, and saves the new text', async () => {
      await harness({ src: fixtureUrl('annotated-notes-threaded'), assets })
      await expect.poll(count('[data-annotation]')).toBe(2)
      await settledDoc()
      const before = stored()
      const rootNote = before.find((a) => a.contents === 'Root note')!
      await activate(await q(`[data-annotation="${rootNote.id}"]`))
      const popover = await q(POPOVER)
      // Opening still puts focus in the form's box, not on the first Edit button.
      await expect
        .poll(focused)
        .toBe(await q(`${POPOVER} [data-ink-thread-reply] textarea`))
      const edit = await editOf(rootNote.id)
      const first = edit.closest('li')!
      expect(first).toBe(popover.querySelector('[data-ink-thread-item]'))
      expect(edit.textContent).toBe('Edit')
      expect(edit.className).toBe('ink-thread-edit')
      expect(edit.type).toBe('button')
      expect(edit.getAttribute('aria-label')).toBe('Edit comment')
      // After the time, before the text.
      expect([...first.children].map((c) => c.className)).toEqual([
        'ink-thread-author',
        'ink-thread-time',
        'ink-thread-edit',
        'ink-thread-text',
      ])
      edit.click()
      const form = await box()
      const textarea = await boxArea()
      expect(form.className).toBe('ink-thread-edit-form')
      expect(first.contains(form)).toBe(true)
      expect(textarea.value).toBe('Root note')
      expect(textarea.getAttribute('aria-label')).toBe('Edit comment')
      expect(textarea.getAttribute('rows')).toBe('2')
      await expect.poll(focused).toBe(textarea)
      // The caret is at the end, with nothing selected.
      expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([9, 9])
      // The text is replaced by the box, which is not inside the reply form.
      expect(first.querySelector('.ink-thread-text')).toBeNull()
      expect(first.querySelector('[data-ink-thread-edit]')).toBeNull()
      expect(form.closest('[data-ink-thread-reply]')).toBeNull()
      expect(
        [...form.querySelectorAll('.ink-thread-actions button')].map((b) => [
          b.textContent,
          b.getAttribute('type'),
        ])
      ).toEqual([
        ['Save', 'submit'],
        ['Cancel', 'button'],
      ])
      // Nothing is offered until the text differs and is not empty.
      const save = named(form, 'Save')
      expect(save.disabled).toBe(true)
      await userEvent.fill(textarea, '  ')
      expect(save.disabled).toBe(true)
      await userEvent.fill(textarea, ' Root note ')
      expect(save.disabled).toBe(true)
      await userEvent.fill(textarea, ' Root note, checked ')
      await expect.poll(() => save.disabled).toBe(false)
      save.click()
      await expect.poll(count(BOX)).toBe(0)
      await expect.poll(() => texts()[0]).toBe('Root note, checked')
      expect(stored().find((a) => a.id === rootNote.id)?.contents).toBe(
        'Root note, checked'
      )
      // No reply was added, the popover stays, and focus is on the comment's Edit button.
      expect(stored()).toHaveLength(before.length)
      expect(count(POPOVER)()).toBe(1)
      await expect.poll(focused).toBe(await editOf(rootNote.id))
    })

    it('leaves the text alone on Cancel and on Escape, and keeps the popover open', async () => {
      await harness({ src: fixtureUrl('text-simple'), assets })
      await q(`${FIRST} canvas`)
      const id = addNote('Chekc the figure')
      await activate(await q(`[data-annotation="${id}"]`))
      ;(await editOf(id)).click()
      await userEvent.type(await boxArea(), ' again')
      expect((await boxArea()).value).toBe('Chekc the figure again')
      named(await box(), 'Cancel').click()
      await expect.poll(count(BOX)).toBe(0)
      await expect.poll(focused).toBe(await editOf(id))
      expect(texts()).toEqual(['Chekc the figure'])

      ;(await editOf(id)).click()
      const textarea = await boxArea()
      expect(textarea.value).toBe('Chekc the figure')
      await expect.poll(focused).toBe(textarea)
      await userEvent.type(textarea, ' once more')
      await userEvent.keyboard('{Escape}')
      await expect.poll(count(BOX)).toBe(0)
      await expect.poll(focused).toBe(await editOf(id))
      // Escape left the edit only: the popover is still open on the same thread.
      await sleep(200)
      expect(count(POPOVER)()).toBe(1)
      expect(texts()).toEqual(['Chekc the figure'])
      expect(stored().map((a) => a.contents)).toEqual(['Chekc the figure'])
      // Escape outside the box closes the popover, as before.
      await userEvent.keyboard('{Escape}')
      await expect.poll(count(POPOVER)).toBe(0)
    })

    it('keeps focus in the edit box when core replaces the annotation’s element', async () => {
      await harness({ src: fixtureUrl('text-simple'), assets })
      await q(`${FIRST} canvas`)
      const id = addNote('Chekc the figure')
      await activate(await q(`[data-annotation="${id}"]`))
      ;(await editOf(id)).click()
      await expect.poll(focused).toBe(await boxArea())
      // Core draws the mark again, as after a page is redrawn: the popover's content closes
      // with the old element and opens again on the new one.
      const mark = await q(`[data-annotation="${id}"]`)
      const parent = mark.parentElement!
      mark.remove()
      await expect.poll(count(POPOVER)).toBe(0)
      parent.append(mark)
      await expect.poll(count(BOX)).toBe(1)
      await expect.poll(async () => focused() === (await boxArea())).toBe(true)
    })

    it('offers no Edit on a comment whose text is locked', async () => {
      await harness({ src: fixtureUrl('annotated-notes-threaded'), assets })
      await expect.poll(count('[data-annotation]')).toBe(2)
      await settledDoc()
      const rootNote = stored().find((a) => a.contents === 'Root note')!
      await activate(await q(`[data-annotation="${rootNote.id}"]`))
      ;(await editOf(rootNote.id)).click()
      await box()
      // The lock arrives while the box is open: the edit ends and Edit is gone.
      await hostLock(rootNote.id)
      await expect.poll(count(BOX)).toBe(0)
      expect(count(`${EDIT}[data-for="${rootNote.id}"]`)()).toBe(0)
      expect(texts()[0]).toBe('Root note')
    })

    it('edits a reply, and one of the session’s own', async () => {
      await harness({ src: fixtureUrl('text-simple'), assets })
      await q(`${FIRST} canvas`)
      const id = addNote('Check the figure')
      const reply = addNote('Agred', id)
      await activate(await q(`[data-annotation="${id}"]`))
      await expect.poll(count(EDIT)).toBe(2)
      ;(await editOf(reply)).click()
      await box()
      // One comment is edited at a time: starting another replaces the first.
      ;(await editOf(id)).click()
      await expect.poll(async () => (await boxArea()).value).toBe('Check the figure')
      expect(count(BOX)()).toBe(1)
      ;(await editOf(reply)).click()
      await expect.poll(async () => (await boxArea()).value).toBe('Agred')
      expect(count(BOX)()).toBe(1)
      const textarea = await boxArea()
      expect(textarea.closest('li')!.hasAttribute('data-reply')).toBe(true)
      await userEvent.fill(textarea, 'Agreed')
      // Enter on Save submits the box, not the reply form below the thread.
      named(await box(), 'Save').focus()
      await userEvent.keyboard('{Enter}')
      await expect.poll(count(BOX)).toBe(0)
      expect(stored()).toHaveLength(2)
      expect(stored().find((a) => a.id === reply)?.contents).toBe('Agreed')
      expect(stored().find((a) => a.id === id)?.contents).toBe('Check the figure')
      await expect.poll(focused).toBe(await editOf(reply))
    })

    it('keeps the box, its draft and its focus when the thread changes', async () => {
      await harness({ src: fixtureUrl('text-simple'), assets })
      await q(`${FIRST} canvas`)
      const id = addNote('Check the figure')
      await activate(await q(`[data-annotation="${id}"]`))
      ;(await editOf(id)).click()
      const textarea = await boxArea()
      await expect.poll(focused).toBe(textarea)
      await userEvent.type(textarea, ' today')
      addNote('Yes', id)
      await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(2)
      // The same element, with its draft and its focus.
      expect(await boxArea()).toBe(textarea)
      expect(textarea.value).toBe('Check the figure today')
      expect(focused()).toBe(textarea)
    })

    it('drops the edit when the popover moves to another thread, or the comment is removed', async () => {
      await harness({ src: fixtureUrl('text-simple'), assets })
      await q(`${FIRST} canvas`)
      const first = addNote('First')
      const second = addNote('Second', undefined, 500)
      const reply = addNote('A reply', first)
      const activateNote = (id: string) => (window as HostWindow).__inkActivate!(id)
      activateNote(first)
      ;(await editOf(first)).click()
      await box()
      activateNote(second)
      await expect.poll(texts).toEqual(['Second'])
      expect(count(BOX)()).toBe(0)
      activateNote(first)
      await expect.poll(texts).toEqual(['First', 'A reply'])
      expect(count(BOX)()).toBe(0)

      // The edited reply leaves the list: its box goes with it.
      ;(await editOf(reply)).click()
      await box()
      ;(
        doc() as unknown as { annotations: { remove(id: string): void } }
      ).annotations.remove(reply)
      await expect.poll(count(`${POPOVER} [data-ink-thread-item]`)).toBe(1)
      expect(count(BOX)()).toBe(0)
    })

    it('a host’s snippet content has no Edit buttons', async () => {
      const screen = await harness({
        src: fixtureUrl('text-simple'),
        assets,
        customNote: true,
      })
      await q(`${FIRST} canvas`)
      const id = addNote('Check the figure')
      await activate(await q(`[data-annotation="${id}"]`))
      await expect.element(screen.getByTestId('custom-remove')).toBeVisible()
      expect(count(EDIT)()).toBe(0)
    })
  })
})
