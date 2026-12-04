// The thread of a note from the file: the rules for the session's own notes (an empty one goes
// when focus leaves it, and typing in an empty one fills it) do not reach it.
import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'

import { en } from '../../messages'
import { staticDefaults } from '../../model/annotations/defaults'
import { createAnnotationStore } from '../../model/annotations/store'
import { writable } from '../../model/readable'
import { createFocusReturn } from '../popover-focus'

import { createThreadPopover } from './thread-popover'

import type { Annotation } from '../../model/annotations/types'

let cleanup: (() => void)[] = []
afterEach(() => {
  cleanup.forEach((f) => f())
  cleanup = []
})

const empty: Annotation = {
  id: 'pdf:0:1R',
  type: 'text',
  icon: 'Comment',
  page: 0,
  rect: { x: 10, y: 10, width: 20, height: 20 },
  color: '#FFD400',
  opacity: 1,
  contents: '',
  createdAt: '2026-12-01T10:00:00.000Z',
  modifiedAt: '2026-12-01T10:00:00.000Z',
  source: 'pdf',
}

type Lock = {
  locked: boolean
  reason?: 'host' | 'inline' | 'author' | 'unsupported'
  deletable: boolean
  textLocked: boolean
}
const EDITABLE: Lock = { locked: false, deletable: true, textLocked: false }

/** A thread popover over a store holding `notes` from the file, with an anchor for each. */
function mount(...notes: Annotation[]) {
  return mountLocked(new Map(), ...notes)
}

/** As `mount`, each note taking its lock from `locks`, else editable. */
function mountLocked(locks: ReadonlyMap<string, Lock>, ...notes: Annotation[]) {
  const store = createAnnotationStore({
    mode: { mode: 'uncontrolled' },
    defaults: staticDefaults,
  })
  store._setEmbedded(notes.map((a) => ({ ...a, locked: true })))
  store._setFileLocks(new Map(notes.map((a) => [a.id, locks.get(a.id) ?? EDITABLE])))
  const root = document.createElement('div')
  root.setAttribute('data-ink-root', '')
  for (const a of notes) {
    const anchor = document.createElement('div')
    anchor.setAttribute('data-annotation', a.id)
    anchor.tabIndex = 0
    anchor.style.cssText = 'width: 20px; height: 20px'
    root.append(anchor)
  }
  document.body.append(root)
  const activated = writable<string | null>(null)
  const popover = createThreadPopover({
    root,
    store,
    activated,
    focusReturn: createFocusReturn({
      root: () => root,
      activated: () => activated.get(),
    }),
  })
  cleanup.push(() => {
    popover.destroy()
    root.remove()
  })
  const panel = () => document.querySelector<HTMLElement>('[data-ink-thread-popover]')!
  return { store, activated, panel }
}

describe('the thread of a note from the file', () => {
  it('keeps an empty note when activation moves on from it, and when it closes', () => {
    const other = { ...empty, id: 'pdf:0:2R', contents: 'Another' }
    const { store, activated, panel } = mount(empty, other)
    activated.set(empty.id)
    expect(panel().hidden).toBe(false)
    activated.set(other.id)
    expect(store.get(empty.id)).toBeDefined()
    activated.set(empty.id)
    panel()
      .querySelectorAll('button')
      .forEach((b) => b.textContent === 'Close' && b.click())
    expect(activated.get()).toBe(null)
    expect(store.get(empty.id)).toBeDefined()
    expect(store._fileRemoved.get()).toEqual(new Set())
  })

  it('adds what is typed in an empty note’s thread as a reply, and offers Delete', async () => {
    const { store, activated, panel } = mount(empty)
    activated.set(empty.id)
    const textarea = panel().querySelector<HTMLTextAreaElement>('textarea')!
    expect(textarea.getAttribute('aria-label')).toBe('Reply')
    // Shown, with its author's empty text: a reply is added under it.
    expect(panel().querySelectorAll('[data-ink-thread-item]')).toHaveLength(1)
    await userEvent.type(textarea, 'An answer')
    panel().querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    expect(store.get(empty.id)?.contents).toBe('')
    expect(store.list.get().at(-1)).toMatchObject({
      source: 'session',
      contents: 'An answer',
      inReplyTo: empty.id,
    })
    // Edit is offered on the note and on the reply: the text of both can be changed.
    expect([...panel().querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Edit',
      'Edit',
      'Reply',
      'Delete',
      'Close',
    ])
  })

  it('offers no Delete for a note locked without deletion, nor for one whose reply a save cannot reach', () => {
    const answer = {
      ...empty,
      id: 'pdf:0:3R',
      contents: 'An answer',
      inReplyTo: 'pdf:0:2R',
    }
    const root = { ...empty, id: 'pdf:0:2R', contents: 'A root' }
    const { activated, panel } = mountLocked(
      new Map<string, Lock>([
        [
          empty.id,
          { locked: true, reason: 'author', deletable: false, textLocked: true },
        ],
        [
          answer.id,
          { locked: true, reason: 'inline', deletable: false, textLocked: true },
        ],
      ]),
      empty,
      root,
      answer
    )
    const buttons = () =>
      [...panel().querySelectorAll('button')].map((b) => b.textContent)
    activated.set(empty.id)
    expect(buttons()).toEqual(['Reply', 'Close'])
    activated.set(root.id)
    // The root's own text can be changed; its locked reply's cannot.
    expect(buttons()).toEqual(['Edit', 'Reply', 'Close'])
  })
})

describe('the thread of a locked annotation from the file', () => {
  const sentence = () =>
    document.querySelector('[data-ink-thread-popover] [data-ink-thread-locked]')
      ?.textContent

  it('says in one sentence why it cannot be changed', () => {
    const other = { ...empty, id: 'pdf:0:2R', contents: 'Another' }
    const third = { ...empty, id: 'pdf:0:3R', contents: 'A third' }
    const { activated } = mountLocked(
      new Map<string, Lock>([
        [
          empty.id,
          { locked: true, reason: 'author', deletable: false, textLocked: true },
        ],
        [other.id, { locked: true, reason: 'host', deletable: false, textLocked: true }],
      ]),
      empty,
      other,
      third
    )
    activated.set(empty.id)
    expect(sentence()).toBe(en.fileAnnotationLocked.author)
    activated.set(other.id)
    expect(sentence()).toBe(en.fileAnnotationLocked.host)
    // An editable one says nothing.
    activated.set(third.id)
    expect(sentence()).toBeUndefined()
  })

  it('does not promise Delete for a note whose reply its author locked, nor offer it', () => {
    const root = { ...empty, contents: 'From the file' }
    const answer = {
      ...empty,
      id: 'pdf:0:3R',
      contents: 'An answer',
      inReplyTo: root.id,
    }
    const { activated, store } = mountLocked(
      new Map<string, Lock>([
        [
          root.id,
          { locked: true, reason: 'unsupported', deletable: true, textLocked: false },
        ],
        [
          answer.id,
          { locked: true, reason: 'author', deletable: false, textLocked: true },
        ],
      ]),
      root,
      answer
    )
    activated.set(root.id)
    expect(store.canRemove(root.id)).toBe(false)
    expect(sentence()).toBe(en.fileAnnotationLocked.unsupportedReply)
    expect(
      [...document.querySelectorAll('[data-ink-thread-popover] button')].map(
        (b) => b.textContent
      )
    ).not.toContain('Delete')
  })

  it('locked for a redraw only, a note offers what its sentence says: a reply and Delete', () => {
    const root = { ...empty, contents: 'From the file' }
    const { activated, store } = mountLocked(
      new Map<string, Lock>([
        [
          root.id,
          { locked: true, reason: 'unsupported', deletable: true, textLocked: false },
        ],
      ]),
      root
    )
    activated.set(root.id)
    expect(sentence()).toBe(en.fileAnnotationLocked.unsupportedComment)
    expect(sentence()).toContain('reply to it or delete it')
    const form = document.querySelector<HTMLFormElement>('[data-ink-thread-reply]')!
    const textarea = form.querySelector('textarea')!
    expect(textarea.getAttribute('aria-label')).toBe(en.notes.reply)
    textarea.value = 'An answer'
    textarea.dispatchEvent(new Event('input'))
    form.requestSubmit()
    // A reply; the root keeps its text.
    expect(store.get(root.id)?.contents).toBe('From the file')
    expect(store.list.get()).toMatchObject([
      { id: root.id },
      { contents: 'An answer', inReplyTo: root.id },
    ])
    const remove = [...form.querySelectorAll('button')].find(
      (b) => b.textContent === en.notes.delete
    )!
    remove.click()
    expect(store.list.get()).toEqual([])
  })
})

describe('editing the text of a comment in a thread', () => {
  const note = { ...empty, id: 'pdf:0:5R', contents: 'Chekc the figure', author: 'Ada' }
  const editButtons = (panel: () => HTMLElement) =>
    panel().querySelectorAll<HTMLButtonElement>('[data-ink-thread-edit]')
  const box = (panel: () => HTMLElement) =>
    panel().querySelector<HTMLFormElement>('[data-ink-thread-edit-form]')
  const named = (form: HTMLElement, name: string) =>
    [...form.querySelectorAll('button')].find((b) => b.textContent === name)!

  it('offers Edit on a comment whose text can be changed, and saves the new text', async () => {
    const { store, activated, panel } = mount(note)
    activated.set(note.id)
    const [edit] = editButtons(panel)
    expect(edit!.textContent).toBe('Edit')
    expect(edit!.getAttribute('aria-label')).toBe('Edit comment')
    edit!.click()
    const form = box(panel)!
    const textarea = form.querySelector('textarea')!
    expect(textarea.value).toBe('Chekc the figure')
    expect(textarea.getAttribute('aria-label')).toBe('Edit comment')
    expect(document.activeElement).toBe(textarea)
    // The text is replaced by the box, and nothing is offered until it differs.
    expect(panel().querySelector('.ink-thread-text')).toBeNull()
    expect(editButtons(panel)).toHaveLength(0)
    expect(named(form, 'Save').disabled).toBe(true)
    await userEvent.clear(textarea)
    expect(named(form, 'Save').disabled).toBe(true)
    await userEvent.type(textarea, 'Check the figure')
    named(form, 'Save').click()
    expect(store.get(note.id)?.contents).toBe('Check the figure')
    expect(store.get(note.id)?.source).toBe('pdf')
    expect(box(panel)).toBeNull()
    expect(panel().querySelector('.ink-thread-text')!.textContent).toBe(
      'Check the figure'
    )
    // No reply was added, and focus is back on the comment's Edit button.
    expect(store.list.get()).toHaveLength(1)
    expect(document.activeElement).toBe(editButtons(panel)[0])
  })

  it('leaves the text alone on Cancel and on Escape, and keeps the popover open', async () => {
    const { store, activated, panel } = mount(note)
    activated.set(note.id)
    editButtons(panel)[0]!.click()
    await userEvent.type(box(panel)!.querySelector('textarea')!, ' again')
    named(box(panel)!, 'Cancel').click()
    expect(box(panel)).toBeNull()
    expect(store.get(note.id)?.contents).toBe('Chekc the figure')
    editButtons(panel)[0]!.click()
    expect(box(panel)!.querySelector('textarea')!.value).toBe('Chekc the figure')
    await userEvent.keyboard('{Escape}')
    expect(box(panel)).toBeNull()
    expect(panel().hidden).toBe(false)
    expect(activated.get()).toBe(note.id)
    expect(document.activeElement).toBe(editButtons(panel)[0])
  })

  it('offers no Edit on a comment whose text is locked', () => {
    const { activated, panel } = mountLocked(
      new Map([
        [
          note.id,
          { locked: true, reason: 'unsupported', deletable: true, textLocked: true },
        ],
      ]),
      note
    )
    activated.set(note.id)
    expect(editButtons(panel)).toHaveLength(0)
  })

  it('edits a reply, and one of the session’s own', async () => {
    const { store, activated, panel } = mount(note)
    activated.set(note.id)
    const reply = store.add({
      type: 'text',
      page: 0,
      rect: note.rect,
      contents: 'Agred',
      inReplyTo: note.id,
    })
    expect(editButtons(panel)).toHaveLength(2)
    editButtons(panel)[1]!.click()
    const textarea = box(panel)!.querySelector('textarea')!
    await userEvent.clear(textarea)
    await userEvent.type(textarea, 'Agreed')
    named(box(panel)!, 'Save').click()
    expect(store.get(reply.id)?.contents).toBe('Agreed')
    expect(store.get(note.id)?.contents).toBe('Chekc the figure')
  })

  it('keeps the box, its draft and its focus when the thread re-renders', async () => {
    const { store, activated, panel } = mount(note)
    activated.set(note.id)
    editButtons(panel)[0]!.click()
    const textarea = box(panel)!.querySelector('textarea')!
    await userEvent.type(textarea, ' today')
    store.add({
      type: 'text',
      page: 0,
      rect: note.rect,
      contents: 'Yes',
      inReplyTo: note.id,
    })
    expect(box(panel)!.querySelector('textarea')).toBe(textarea)
    expect(textarea.value).toBe('Chekc the figure today')
    expect(document.activeElement).toBe(textarea)
  })

  it('drops the edit when its note loses its text and the list is hidden', () => {
    const { store, activated, panel } = mount()
    const own = store.add({ type: 'text', page: 0, rect: note.rect, contents: 'Mine' })
    const anchor = document.createElement('div')
    anchor.setAttribute('data-annotation', own.id)
    document.querySelector('[data-ink-root]')!.append(anchor)
    activated.set(own.id)
    editButtons(panel)[0]!.click()
    expect(box(panel)).not.toBeNull()
    // An empty note of the session's with no reply shows no list: the form writes its text.
    store.update(own.id, { contents: '' })
    expect(panel().querySelector('[data-ink-thread]')).toBeNull()
    store.update(own.id, { contents: 'Mine again' })
    expect(box(panel)).toBeNull()
    expect(editButtons(panel)).toHaveLength(1)
  })

  it('drops the edit when the popover moves to another thread', () => {
    const other = { ...empty, id: 'pdf:0:6R', contents: 'Another' }
    const { activated, panel } = mount(note, other)
    activated.set(note.id)
    editButtons(panel)[0]!.click()
    activated.set(other.id)
    expect(box(panel)).toBeNull()
    activated.set(note.id)
    expect(box(panel)).toBeNull()
  })
})
