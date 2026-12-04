// Editing and removing the file's own annotations (`source: 'pdf'`) in the list, as their lock
// state allows, field by field; undo and redo of both; and the file's copy each is measured by.
import { describe, expect, it, vi } from 'vitest'

import { staticDefaults } from './defaults'
import { createHistory } from './history'
import { createAnnotationStore, type AnnotationChange } from './store'

import type { FileLock } from './file-lock'
import type { Annotation } from './types'

const at = '2026-12-01T10:00:00.000Z'
const base = {
  page: 0,
  rect: { x: 10, y: 10, width: 20, height: 20 },
  color: '#FFD400',
  opacity: 1,
  contents: 'from the file',
  author: 'Reviewer',
  createdAt: at,
  modifiedAt: at,
  source: 'pdf',
} as const

const note: Annotation = { ...base, id: 'pdf:0:1R', type: 'text', icon: 'Comment' }
const square: Annotation = {
  ...base,
  id: 'pdf:0:2R',
  type: 'square',
  rect: { x: 100, y: 100, width: 50, height: 50 },
  width: 1,
}
/** Another program's reply to `note`, and one its author made read-only. */
const answer: Annotation = {
  ...note,
  id: 'pdf:0:3R',
  contents: 'an answer',
  inReplyTo: note.id,
}
const readOnlyAnswer: Annotation = {
  ...note,
  id: 'pdf:0:4R',
  contents: 'a read-only answer',
  inReplyTo: note.id,
}
/** A free text that replies: its text is its drawing, so it is judged as any free text. */
const freeTextAnswer: Annotation = {
  ...base,
  id: 'pdf:0:5R',
  type: 'freetext',
  width: 0,
  inReplyTo: note.id,
  defaultStyle: {
    fontSize: 12,
    fontFamily: 'Helvetica',
    color: '#000000',
    textAlign: 'left',
  },
}
/** Ink whose author locked it: no move or delete, its text may change. */
const authorLocked: Annotation = {
  ...base,
  id: 'pdf:0:6R',
  type: 'ink',
  width: 2,
  inklist: [
    [
      { x: 10, y: 10 },
      { x: 30, y: 30 },
    ],
  ],
}
/** A square the host locked: nothing changes, nothing is deleted. */
const hostLocked: Annotation = { ...square, id: 'pdf:0:7R' }
/** A square locked for what a redraw would lose: deletable, its text may change. */
const unsupported: Annotation = { ...square, id: 'pdf:0:8R' }
/** A note whose author locked only its text. */
const lockedContents: Annotation = { ...note, id: 'pdf:0:9R' }

const FILE = [
  note,
  square,
  answer,
  readOnlyAnswer,
  freeTextAnswer,
  authorLocked,
  hostLocked,
  unsupported,
  lockedContents,
]

const LOCKS = new Map([
  [note.id, { locked: false, deletable: true, textLocked: false }],
  [square.id, { locked: false, deletable: true, textLocked: false }],
  [answer.id, { locked: false, deletable: true, textLocked: false }],
  [
    readOnlyAnswer.id,
    { locked: true, reason: 'author' as const, deletable: false, textLocked: true },
  ],
  [freeTextAnswer.id, { locked: false, deletable: true, textLocked: false }],
  [
    authorLocked.id,
    { locked: true, reason: 'author' as const, deletable: false, textLocked: false },
  ],
  [
    hostLocked.id,
    { locked: true, reason: 'host' as const, deletable: false, textLocked: true },
  ],
  [
    unsupported.id,
    { locked: true, reason: 'unsupported' as const, deletable: true, textLocked: false },
  ],
  [
    lockedContents.id,
    { locked: false, reason: 'author' as const, deletable: true, textLocked: true },
  ],
])

/** `LOCKS`, the read-only answer's author having locked only its text (LockedContents). */
const textLockedAnswer: ReadonlyMap<string, FileLock> = new Map([
  ...LOCKS,
  [
    readOnlyAnswer.id,
    { locked: false, reason: 'author' as const, deletable: true, textLocked: true },
  ],
])

let tick = 0
/** A store holding the file's annotations, as the document leaves it once the reads settle. */
function settled(
  mode: 'uncontrolled' | 'controlled' = 'uncontrolled',
  locks: ReadonlyMap<string, FileLock> = LOCKS
) {
  const onChange = vi.fn<(next: Annotation[], change: AnnotationChange) => void>()
  const s = createAnnotationStore({
    mode:
      mode === 'controlled'
        ? { mode: 'controlled', initial: [], onChange }
        : { mode: 'uncontrolled' },
    defaults: staticDefaults,
    now: () => `2026-12-03T09:00:${String(tick++ % 60).padStart(2, '0')}.000Z`,
  })
  // Each is locked until the reads after `ready` settle.
  s._setEmbedded(FILE.map((a) => ({ ...a, locked: true })))
  s._setFileLocks(locks)
  return { s, onChange, get: (id: string) => s.get(id)! }
}

describe('an editable file annotation', () => {
  it('takes an update like a session one, and the change is emitted', () => {
    const { s } = settled()
    const changes: AnnotationChange[] = []
    s.on('change', (c) => changes.push(c))
    const rect = { x: 120, y: 90, width: 60, height: 40 }
    const after = s.update(square.id, { rect, color: '#0000FF', contents: 'moved' })
    expect(after).toMatchObject({
      rect,
      color: '#0000FF',
      contents: 'moved',
      source: 'pdf',
    })
    expect(s.get(square.id)).toBe(after)
    expect(changes).toMatchObject([{ kind: 'update', id: square.id, after }])
  })

  it('never takes a new page, reply link, source or lock state', () => {
    const { s, get } = settled()
    expect(s.update(square.id, { page: 1 })).toBeUndefined()
    expect(s.update(note.id, { inReplyTo: square.id })).toBeUndefined()
    const after = s.update(square.id, {
      source: 'session',
      locked: true,
      deletable: true,
      lockReason: 'host',
      id: 'other',
      color: '#000000',
    } as never)
    expect(after).toMatchObject({ id: square.id, source: 'pdf', color: '#000000' })
    expect(get(square.id).locked).toBeUndefined()
    expect(get(square.id).lockReason).toBeUndefined()
  })
})

describe('a file annotation’s lock state, field by field', () => {
  it('a text-locked one refuses its text and author, and takes the rest', () => {
    const { s, get } = settled()
    expect(s.update(lockedContents.id, { contents: 'new' })).toBeUndefined()
    expect(s.update(lockedContents.id, { author: 'Someone' })).toBeUndefined()
    expect(s.update(lockedContents.id, { contents: 'new', color: '#000000' })).toBe(
      undefined
    )
    expect(get(lockedContents.id).contents).toBe(lockedContents.contents)
    expect(s.update(lockedContents.id, { color: '#000000' })?.color).toBe('#000000')
  })

  it('a locked one refuses a move, a resize and a restyle, and takes its text when not text-locked', () => {
    const { s, get } = settled()
    for (const id of [authorLocked.id, unsupported.id, hostLocked.id]) {
      const before = get(id)
      expect(s.update(id, { rect: { x: 0, y: 0, width: 5, height: 5 } }), id).toBe(
        undefined
      )
      expect(s.update(id, { color: '#000000' }), id).toBeUndefined()
      expect(s.update(id, { opacity: 0.5 }), id).toBeUndefined()
      expect(s.update(id, { custom: { mine: 1 } }), id).toBeUndefined()
      expect(get(id), id).toBe(before)
    }
    expect(s.update(authorLocked.id, { contents: 'new', author: 'Me' })).toMatchObject({
      contents: 'new',
      author: 'Me',
    })
    expect(s.update(unsupported.id, { contents: 'new' })?.contents).toBe('new')
    expect(s.update(hostLocked.id, { contents: 'new' })).toBeUndefined()
  })

  it('a reply from the file takes only its text and author, whatever its lock state', () => {
    const { s, get } = settled()
    expect(s.update(answer.id, { rect: { x: 0, y: 0, width: 5, height: 5 } })).toBe(
      undefined
    )
    expect(s.update(answer.id, { color: '#000000' })).toBeUndefined()
    expect(s.update(answer.id, { icon: 'Key' })).toBeUndefined()
    expect(get(answer.id)).toMatchObject({ rect: answer.rect, color: answer.color })
    expect(s.update(answer.id, { contents: 'changed', author: 'Me' })).toMatchObject({
      contents: 'changed',
      author: 'Me',
    })
    // Its author locked it: not even its text.
    expect(s.update(readOnlyAnswer.id, { contents: 'changed' })).toBeUndefined()
    // A free text that replies is drawn, its text its drawing: judged by its lock state.
    const rect = { x: 0, y: 0, width: 50, height: 20 }
    expect(s.update(freeTextAnswer.id, { rect, contents: 'changed' })).toMatchObject({
      rect,
      contents: 'changed',
    })
  })

  it('refuses every edit before the lock state arrives, the text included', () => {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    s._setEmbedded([{ ...square, locked: true }])
    expect(s.update(square.id, { contents: 'new' })).toBeUndefined()
    expect(s.update(square.id, { color: '#000000' })).toBeUndefined()
    expect(s.remove(square.id)).toBe(false)
    expect(s._fileOriginal(square.id)).toBeUndefined()
  })
})

describe('removing a file annotation', () => {
  it('works for an unlocked or deletable one, and not for one locked without deletion', () => {
    const { s } = settled()
    expect(s.remove(unsupported.id)).toBe(true)
    expect(s.remove(square.id)).toBe(true)
    expect(s.remove(lockedContents.id)).toBe(true)
    expect(s.remove(hostLocked.id)).toBe(false)
    expect(s.remove(authorLocked.id)).toBe(false)
    expect(s.get(hostLocked.id)).toBeDefined()
    expect(s._fileRemoved.get()).toEqual(
      new Set([unsupported.id, square.id, lockedContents.id])
    )
  })

  it('takes its replies with it, one whose author locked its text too, and one undo puts all back as they were', () => {
    // The second answer's author locked its text only: it may still be deleted.
    const { s } = settled('uncontrolled', textLockedAnswer)
    const h = createHistory(s)
    const mine = s.add({
      type: 'text',
      page: 0,
      rect: note.rect,
      contents: 'my reply',
      inReplyTo: note.id,
    })
    const ofMine = s.add({
      type: 'text',
      page: 0,
      rect: note.rect,
      contents: 'a reply to mine',
      inReplyTo: mine.id,
    })
    const before = s.list.get()
    const changes: AnnotationChange[] = []
    s.on('change', (c) => changes.push(c))
    expect(s.remove(note.id)).toBe(true)
    const gone = [note, answer, readOnlyAnswer, freeTextAnswer].map((a) => a.id)
    expect(s.list.get().map((a) => a.id)).toEqual(
      before.map((a) => a.id).filter((id) => ![...gone, mine.id, ofMine.id].includes(id))
    )
    expect(changes).toMatchObject([
      {
        kind: 'remove',
        annotation: { id: note.id },
        removed: [note, answer, readOnlyAnswer, freeTextAnswer, mine, ofMine].map(
          (a) => ({ id: a.id })
        ),
      },
    ])
    expect(s._fileRemoved.get()).toEqual(new Set(gone))

    h.undo()
    expect(s.list.get()).toEqual(before)
    expect(s._fileRemoved.get()).toEqual(new Set())
    h.redo()
    expect(s._fileRemoved.get()).toEqual(new Set(gone))
    expect(s.get(note.id)).toBeUndefined()
    expect(s.get(mine.id)).toBeUndefined()
    h.undo()
    expect(s.list.get()).toEqual(before)
  })

  it('a reply alone can be removed, and comes back on undo in its place', () => {
    const { s } = settled()
    const h = createHistory(s)
    const before = s.list.get()
    expect(s.remove(answer.id)).toBe(true)
    expect(s._fileRemoved.get()).toEqual(new Set([answer.id]))
    expect(s.remove(readOnlyAnswer.id)).toBe(false)
    h.undo()
    expect(s.list.get()).toEqual(before)
  })

  it('a removed one comes back through replaceAll, guarded as an edit is', () => {
    const { s, get } = settled()
    const before = get(hostLocked.id)
    const removed = get(unsupported.id)
    s.remove(unsupported.id)
    s.replaceAll(
      [...s.list.get(), { ...removed, color: '#000000', locked: false }],
      'sync'
    )
    // Back, as it was removed: it is locked, so its colour is not taken from the list.
    expect(s.get(unsupported.id)).toEqual(removed)
    expect(s._fileRemoved.get()).toEqual(new Set())
    // Only a history list drops one the list leaves out.
    s.replaceAll(
      s.list.get().filter((a) => a.id !== square.id),
      'import'
    )
    expect(s.get(square.id)).toBeDefined()
    expect(get(hostLocked.id)).toBe(before)
  })
})

describe('the file’s own copy', () => {
  it('is taken with the lock state and never changes, through edits, undo, redo and replaceAll', () => {
    const { s, get } = settled()
    const h = createHistory(s)
    const original = get(square.id)
    expect(original.locked).toBeUndefined()
    expect(s._fileOriginal(square.id)).toBe(original)
    expect(s._fileOriginal(hostLocked.id)).toMatchObject({
      locked: true,
      lockReason: 'host',
    })
    s.update(square.id, { color: '#000000' })
    s.remove(square.id)
    h.undo()
    h.undo()
    h.redo()
    s.replaceAll([...s.list.get()], 'sync')
    expect(s._fileOriginal(square.id)).toBe(original)
    // A second lock pass does not take another copy.
    s._setFileLocks(
      new Map([[square.id, { locked: true, deletable: true, textLocked: false }]])
    )
    expect(s._fileOriginal(square.id)).toBe(original)
    expect(s._fileOriginal('pdf:9:9R')).toBeUndefined()
  })

  it('is not one of a session annotation, nor one lifting took', () => {
    const { s } = settled()
    const mine = s.add({ type: 'text', page: 0, rect: note.rect })
    expect(s._fileOriginal(mine.id)).toBeUndefined()
    const { source: _, locked: __, ...rest } = square
    s._setLifted([{ ...rest, id: 'lifted', source: 'session' }], [square.id])
    // Lifting is not a removal.
    expect(s._fileRemoved.get()).toEqual(new Set())
  })
})

describe('in controlled mode, the file’s annotations', () => {
  it('take an edit and a removal as proposals to the host, as session ones do', () => {
    const { s, onChange, get } = settled('controlled', textLockedAnswer)
    const before = get(square.id)
    const rect = { x: 0, y: 0, width: 5, height: 5 }
    expect(s.update(square.id, { rect, contents: 'new' })).toMatchObject({ rect })
    expect(onChange).toHaveBeenLastCalledWith(
      [expect.objectContaining({ id: square.id, rect, contents: 'new' })],
      expect.objectContaining({ kind: 'update', id: square.id })
    )
    // Not applied until the host passes the list back.
    expect(get(square.id)).toBe(before)
    expect(s.remove(note.id)).toBe(true)
    expect(s._fileRemoved.get()).toEqual(new Set())
  })

  it('refuse to remove a thread holding a reply its author locked, as uncontrolled', () => {
    const { s, onChange, get } = settled('controlled')
    const calls = onChange.mock.calls.length
    expect(s.canRemove(get(note.id))).toBe(false)
    expect(s.remove(note.id)).toBe(false)
    expect(onChange.mock.calls.length).toBe(calls)
    // The reply itself may not be deleted either; its sibling may.
    expect(s.canRemove(get(readOnlyAnswer.id))).toBe(false)
    expect(s.canRemove(get(answer.id))).toBe(true)
  })
})

describe('a marker of a deletion in uncontrolled mode', () => {
  it('is no annotation: a list leaves the marked one out, and no add or patch sets it', () => {
    const { s, get } = settled()
    s.replaceAll(
      [...s.list.get().filter((a) => a.id !== square.id), { ...square, removed: true }],
      'sync'
    )
    // Left out of a list that is not a history list, it stays, unmarked.
    expect(get(square.id)).toBe(s._fileOriginal(square.id))
    const added = s.add({
      type: 'square',
      page: 0,
      rect: square.rect,
      removed: true,
    } as never)
    expect(added).not.toHaveProperty('removed')
    expect(s.update(added.id, { removed: true } as never)).not.toHaveProperty('removed')
    expect(s.update(square.id, { removed: true } as never)).not.toHaveProperty('removed')
    const marked = createAnnotationStore({
      mode: { mode: 'uncontrolled', initial: [{ ...added, removed: true }] },
      defaults: staticDefaults,
    })
    expect(marked.list.get()).toEqual([])
  })
})

describe('replaceAll with a history list holds to the removal rule', () => {
  it('keeps a file annotation the list leaves out that remove would refuse', () => {
    const { s, get } = settled()
    const before = [get(hostLocked.id), get(authorLocked.id), get(readOnlyAnswer.id)]
    const gone = new Set(before.map((a) => a.id))
    s.replaceAll(
      s.list.get().filter((a) => !gone.has(a.id)),
      'history'
    )
    for (const a of before) expect(s.get(a.id), a.id).toBe(a)
    expect(s._fileRemoved.get()).toEqual(new Set())
  })

  it('drops what remove would take: a deletable one, and its replies, but no thread holding a reply its author locked', () => {
    const left = (locks?: ReadonlyMap<string, FileLock>) => {
      const { s } = settled('uncontrolled', locks)
      const gone = new Set([unsupported.id, note.id, answer.id, readOnlyAnswer.id])
      s.replaceAll(
        s.list.get().filter((a) => !gone.has(a.id)),
        'history'
      )
      return s._fileRemoved.get()
    }
    // The read-only answer keeps its thread's root; the other answer may go on its own.
    expect(left()).toEqual(new Set([unsupported.id, answer.id]))
    // With its text alone locked, the thread goes. The free text reply was left in the list, so
    // it stays.
    expect(left(textLockedAnswer)).toEqual(
      new Set([unsupported.id, note.id, answer.id, readOnlyAnswer.id])
    )
  })
})

describe('a thread whose replies a save cannot address', () => {
  /** A note whose reply from the file is locked for `reason`, which deletion does not lift. */
  function withReply(reason: 'host' | 'cut' | 'inline' | 'author', textLocked = true) {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    s._setEmbedded([note, answer].map((a) => ({ ...a, locked: true })))
    s._setFileLocks(
      new Map([
        [note.id, { locked: false, deletable: true, textLocked: false }],
        [answer.id, { locked: true, reason, deletable: false, textLocked }],
      ])
    )
    return s
  }

  it.each(['host', 'cut', 'inline'] as const)(
    'refuses to remove a root whose reply is locked for %s',
    (reason) => {
      const s = withReply(reason)
      expect(s.canRemove(s.get(note.id)!)).toBe(false)
      expect(s.remove(note.id)).toBe(false)
      expect(s.get(answer.id)).toBeDefined()
      // Nor through a history list.
      s.replaceAll(
        s.list.get().filter((a) => a.id !== note.id && a.id !== answer.id),
        'history'
      )
      expect(s._fileRemoved.get()).toEqual(new Set())
    }
  )

  it.each([
    ['read-only', true],
    ['locked', false],
  ] as const)(
    'refuses to remove a root whose reply its author made %s',
    (_, textLocked) => {
      const s = withReply('author', textLocked)
      expect(s.canRemove(s.get(note.id)!)).toBe(false)
      expect(s.remove(note.id)).toBe(false)
      expect(s.get(answer.id)).toBeDefined()
      s.replaceAll(
        s.list.get().filter((a) => a.id !== note.id && a.id !== answer.id),
        'history'
      )
      expect(s._fileRemoved.get()).toEqual(new Set())
    }
  )

  it('removes the whole thread when the reply’s author locked only its text', () => {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    s._setEmbedded([note, answer].map((a) => ({ ...a, locked: true })))
    s._setFileLocks(
      new Map([
        [note.id, { locked: false, deletable: true, textLocked: false }],
        [
          answer.id,
          { locked: false, reason: 'author', deletable: true, textLocked: true },
        ],
      ])
    )
    expect(s.canRemove(s.get(note.id)!)).toBe(true)
    expect(s.remove(note.id)).toBe(true)
    expect(s._fileRemoved.get()).toEqual(new Set([note.id, answer.id]))
  })
})

describe('the rules the store gives every interface', () => {
  it('follow the lock state alike in both modes', () => {
    const { s, get } = settled()
    expect(s.canEdit(get(square.id))).toBe(true)
    expect(s.canEdit(get(answer.id))).toBe(false)
    expect(s.canEdit(get(freeTextAnswer.id))).toBe(true)
    expect(s.canEdit(get(unsupported.id))).toBe(false)
    expect(s.canEditText(get(answer.id))).toBe(true)
    expect(s.canEditText(get(lockedContents.id))).toBe(false)
    expect(s.canRemove(get(unsupported.id))).toBe(true)
    expect(s.canRemove(get(hostLocked.id))).toBe(false)
    // The same in controlled mode.
    const c = settled('controlled')
    for (const id of [square.id, freeTextAnswer.id]) {
      expect(c.s.canEdit(c.get(id))).toBe(true)
      expect(c.s.canEditText(c.get(id))).toBe(true)
      expect(c.s.canRemove(c.get(id))).toBe(true)
    }
    expect(c.s.canEdit(c.get(answer.id))).toBe(false)
    expect(c.s.canRemove(c.get(hostLocked.id))).toBe(false)
  })
})

describe('canEdit, canEditText and canRemove', () => {
  it('let a session annotation be changed and removed until it is locked', () => {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    const mine = s.add({ type: 'square', page: 0, rect: square.rect })
    expect([s.canEdit(mine), s.canEditText(mine), s.canRemove(mine)]).toEqual([
      true,
      true,
      true,
    ])
    const locked: Annotation = {
      ...square,
      id: 'mine-locked',
      source: 'session',
      locked: true,
    }
    const c = createAnnotationStore({
      mode: { mode: 'controlled', initial: [locked], onChange: vi.fn() },
      defaults: staticDefaults,
    })
    expect([c.canEdit(locked), c.canEditText(locked), c.canRemove(locked)]).toEqual([
      false,
      false,
      false,
    ])
  })

  it("refuse every change to the file's annotations while their lock state is pending", () => {
    const s = createAnnotationStore({
      mode: { mode: 'uncontrolled' },
      defaults: staticDefaults,
    })
    s._setEmbedded(FILE.map((a) => ({ ...a, locked: true })))
    for (const a of s.list.get()) {
      expect(s.canEdit(a), a.id).toBe(false)
      expect(s.canEditText(a), a.id).toBe(false)
      expect(s.canRemove(a), a.id).toBe(false)
    }
  })

  it.each([
    ['editable', square.id, [true, true, true]],
    ['unsupported, deletable', unsupported.id, [false, true, true]],
    ['locked by its author', authorLocked.id, [false, true, false]],
    ['its text locked by its author', lockedContents.id, [true, false, true]],
    ['locked by the host', hostLocked.id, [false, false, false]],
    ['a reply that is never drawn', answer.id, [false, true, true]],
  ] as const)('follow the lock state of one %s', (_kind, id, expected) => {
    for (const mode of ['uncontrolled', 'controlled'] as const) {
      const { s, get } = settled(mode)
      expect(
        [s.canEdit(get(id)), s.canEditText(get(id)), s.canRemove(get(id))],
        mode
      ).toEqual(expected)
      // By id, the same answers; an id the list does not hold is refused.
      expect([s.canEdit(id), s.canEditText(id), s.canRemove(id)], mode).toEqual(expected)
    }
  })

  it.each(['mark', 'inline', 'cut'] as const)(
    'refuse a change to one locked for %s',
    (reason) => {
      const s = createAnnotationStore({
        mode: { mode: 'uncontrolled' },
        defaults: staticDefaults,
      })
      s._setEmbedded([{ ...square, locked: true }])
      s._setFileLocks(
        new Map([
          [
            square.id,
            { locked: true, reason, deletable: reason === 'mark', textLocked: true },
          ],
        ])
      )
      expect(s.canEdit(square.id)).toBe(false)
      expect(s.canEditText(square.id)).toBe(false)
      expect(s.canRemove(square.id)).toBe(reason === 'mark')
    }
  )

  it('refuse an id the list does not hold', () => {
    const { s } = settled()
    expect([s.canEdit('pdf:9:99R'), s.canEditText('nope'), s.canRemove('nope')]).toEqual([
      false,
      false,
      false,
    ])
  })
})

describe('undo and redo of edits and removals of the file’s annotations', () => {
  it('a deletion, then an addition: two undos put the list back', () => {
    const { s } = settled('uncontrolled', textLockedAnswer)
    const h = createHistory(s)
    const before = s.list.get()
    s.remove(note.id)
    s.add({ type: 'text', page: 0, rect: note.rect, contents: 'mine' })
    h.undo()
    expect(s._fileRemoved.get()).toEqual(
      new Set([note.id, answer.id, readOnlyAnswer.id, freeTextAnswer.id])
    )
    h.undo()
    expect(s.list.get()).toEqual(before)
    expect(s._fileRemoved.get()).toEqual(new Set())
    h.redo()
    h.redo()
    expect(s.get(note.id)).toBeUndefined()
    expect(s.list.get().at(-1)).toMatchObject({ contents: 'mine' })
  })

  it('two edits, two undos: back to the file’s copy', () => {
    const { s, get } = settled()
    const h = createHistory(s)
    const original = get(square.id)
    s.update(square.id, { color: '#000000' })
    s.update(square.id, { rect: { x: 0, y: 0, width: 10, height: 10 } })
    h.undo()
    expect(get(square.id)).toMatchObject({
      color: '#000000',
      rect: original.rect,
    })
    h.undo()
    expect(get(square.id)).toEqual(original)
    h.redo()
    h.redo()
    expect(get(square.id)).toMatchObject({
      color: '#000000',
      rect: { x: 0, y: 0, width: 10, height: 10 },
    })
  })

  it('one batch across several file annotations is one step', () => {
    const { s } = settled()
    const h = createHistory(s)
    const before = s.list.get()
    h.batch(() => {
      s.update(square.id, { color: '#000000' })
      s.update(authorLocked.id, { contents: 'new' })
      s.remove(unsupported.id)
    })
    expect(s._fileRemoved.get()).toEqual(new Set([unsupported.id]))
    h.undo()
    expect(s.list.get()).toEqual(before)
    expect(h.canUndo.get()).toBe(false)
    h.redo()
    expect(s.get(square.id)?.color).toBe('#000000')
    expect(s.get(authorLocked.id)?.contents).toBe('new')
    expect(s.get(unsupported.id)).toBeUndefined()
  })
})
