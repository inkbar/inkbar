// The thread of a note from the file: the rules for the session's own notes (an empty one goes
// when focus leaves it, and typing in an empty one fills it) do not reach it.
import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'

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

/** A thread popover over a store holding `notes` from the file, each editable, and an anchor for each. */
function mount(...notes: Annotation[]) {
  const store = createAnnotationStore({
    mode: { mode: 'uncontrolled' },
    defaults: staticDefaults,
  })
  store._setEmbedded(notes.map((a) => ({ ...a, locked: true })))
  store._setFileLocks(
    new Map(
      notes.map((a) => [a.id, { locked: false, deletable: true, textLocked: false }])
    )
  )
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
    expect([...panel().querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Reply',
      'Delete',
      'Close',
    ])
  })
})
