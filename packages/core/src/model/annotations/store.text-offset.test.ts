// A free text's `textOffset` is the file's: the store keeps it through every edit, takes it from
// nobody but the document, and leaves it out of all it hands to a host or a file.
import { describe, expect, test, vi } from 'vitest'

import { staticDefaults } from './defaults'
import { freeTextFrame } from './drawing/freetext'
import { createHistory } from './history'
import { exportAnnotations, toGloss } from './json'
import { createAnnotationStore } from './store'

import type { Annotation, FreeTextAnnotation } from './types'

const text: FreeTextAnnotation = {
  id: 'pdf:0:9R',
  page: 0,
  opacity: 1,
  createdAt: '2026-10-19T12:00:00.000Z',
  modifiedAt: '2026-10-19T12:00:00.000Z',
  source: 'pdf',
  type: 'freetext',
  rect: { x: 100, y: 600, width: 144, height: 40 },
  width: 0,
  contents: 'Hello',
  defaultStyle: {
    fontFamily: 'Helvetica',
    fontSize: 12,
    textAlign: 'left',
    color: '#151820',
  },
}
const OFFSET = { x: 2, y: 4.642, textAlign: 'left' } as const
/** Another offset, as a host or a file's data might claim. */
const OTHER = { x: 9, y: 9, textAlign: 'left' } as const
const LOCKS = new Map([[text.id, { locked: false, deletable: true, textLocked: false }]])
const OFFSETS = new Map([[text.id, OFFSET]])

function uncontrolled() {
  const s = createAnnotationStore({
    mode: { mode: 'uncontrolled' },
    defaults: staticDefaults,
  })
  s._setEmbedded([{ ...text, locked: true }])
  const history = createHistory(s, {})
  s._setFileLocks(LOCKS, undefined, OFFSETS)
  return { s, history }
}

function controlled() {
  let value: Annotation[] = []
  const proposals: Annotation[][] = []
  const s = createAnnotationStore({
    mode: {
      mode: 'controlled',
      initial: [],
      onChange: (next) => {
        proposals.push(next)
        value = next
        s.setControlledValue(next)
      },
    },
    defaults: staticDefaults,
  })
  s._setEmbedded([{ ...text, locked: true }])
  s._setFileLocks(LOCKS, undefined, OFFSETS)
  return { s, proposals, value: () => value }
}

describe("a file free text's text offset", () => {
  test('comes with the lock state, from the document', () => {
    const { s } = uncontrolled()
    expect(s.get(text.id)).toMatchObject({ source: 'pdf', textOffset: OFFSET })
    expect(s.get(text.id)!.locked).toBeUndefined()
  })

  test('stays through a move, a resize, new text and a new style', () => {
    const { s } = uncontrolled()
    s.update(text.id, { rect: { x: 300, y: 300, width: 200, height: 90 } })
    s.update(text.id, { contents: 'Other words' })
    s.update(text.id, { defaultStyle: { fontSize: 20, textAlign: 'center' } })
    s.update(text.id, { width: 2, color: '#FFFF00' })
    expect(s.get(text.id)).toMatchObject({
      rect: { x: 300, y: 300, width: 200, height: 90 },
      contents: 'Other words',
      width: 2,
      textOffset: OFFSET,
    })
  })

  test('is not a host’s to patch: a patch to it is ignored, alone or with other keys', () => {
    const { s } = uncontrolled()
    const before = s.get(text.id)!
    s.update(text.id, { textOffset: OTHER })
    expect(s.get(text.id)!.textOffset).toEqual(OFFSET)
    s.update(text.id, { textOffset: undefined, contents: 'New' })
    expect(s.get(text.id)).toMatchObject({ contents: 'New', textOffset: OFFSET })
    expect(before.textOffset).toEqual(OFFSET)
  })

  test('is kept by undo and redo', () => {
    const { s, history } = uncontrolled()
    s.update(text.id, { contents: 'Other words' })
    s.update(text.id, { rect: { x: 300, y: 300, width: 200, height: 90 } })
    history.undo()
    expect(s.get(text.id)).toMatchObject({ contents: 'Other words', textOffset: OFFSET })
    history.undo()
    expect(s.get(text.id)).toMatchObject({ contents: 'Hello', textOffset: OFFSET })
    history.redo()
    history.redo()
    expect(s.get(text.id)).toMatchObject({
      rect: { x: 300, y: 300, width: 200, height: 90 },
      textOffset: OFFSET,
    })
  })

  test('a change of alignment leaves it whole: the layout decides what of it applies', () => {
    const { s, history } = uncontrolled()
    s.update(text.id, { defaultStyle: { textAlign: 'right' } })
    expect(s.get(text.id)).toMatchObject({
      defaultStyle: { textAlign: 'right' },
      textOffset: OFFSET,
    })
    // Across it is not applied while the alignment differs; down the page it is.
    const frame = (a: Annotation) => freeTextFrame(a as FreeTextAnnotation, 0).area
    expect(frame(s.get(text.id)!)).toEqual({
      topLeft: { x: 100, y: 640 - 4.642 },
      width: 144,
      height: 40 - 4.642,
    })
    s.update(text.id, { defaultStyle: { textAlign: 'left' } })
    expect(frame(s.get(text.id)!)).toEqual({
      topLeft: { x: 102, y: 640 - 4.642 },
      width: 142,
      height: 40 - 4.642,
    })
    history.undo()
    expect(frame(s.get(text.id)!).width).toBe(144)
  })

  test('a list put in its place cannot change or drop it', () => {
    const { s } = uncontrolled()
    const { textOffset: _offset, ...without } = s.get(text.id)!
    s.replaceAll([{ ...without, contents: 'Synced' }], 'sync')
    expect(s.get(text.id)).toMatchObject({ contents: 'Synced', textOffset: OFFSET })
    s.replaceAll([{ ...without, textOffset: OTHER }], 'sync')
    expect(s.get(text.id)!.textOffset).toEqual(OFFSET)
  })

  test('is not written to a Gloss file, edited or not', () => {
    const { s } = uncontrolled()
    expect(toGloss(s.get(text.id)!)).not.toHaveProperty('textOffset')
    s.update(text.id, { contents: 'Other words' })
    const out = exportAnnotations(s)
    expect(out.annotations).toHaveLength(1)
    expect(JSON.stringify(out)).not.toContain('textOffset')
  })

  test('does not go with a copy added to the session', () => {
    const { s } = uncontrolled()
    const { id: _id, ...copy } = s.get(text.id)!
    const added = s.add(copy)
    expect(added.source).toBe('session')
    expect(added).not.toHaveProperty('textOffset')
  })

  test('a later change of lock state with no offsets leaves it', () => {
    const { s } = uncontrolled()
    s._setFileLocks(
      new Map([
        [
          text.id,
          {
            locked: true,
            reason: 'author' as const,
            deletable: false,
            textLocked: false,
          },
        ],
      ])
    )
    expect(s.get(text.id)).toMatchObject({ locked: true, textOffset: OFFSET })
    // With offsets that hold none for it, it has none.
    s._setFileLocks(LOCKS, undefined, new Map())
    expect(s.get(text.id)).not.toHaveProperty('textOffset')
  })

  test('one read back from Inkbar’s data takes the offset worked out for it, not one it claims', () => {
    for (const mode of ['uncontrolled', 'controlled'] as const) {
      const s = createAnnotationStore({
        mode:
          mode === 'controlled'
            ? { mode: 'controlled', initial: [], onChange: vi.fn() }
            : { mode: 'uncontrolled' },
        defaults: staticDefaults,
      })
      s._setEmbedded([{ ...text, locked: true }])
      const restored = {
        ...text,
        contents: 'As saved',
        textOffset: OTHER,
      } as Annotation
      s._setFileLocks(LOCKS, new Map([[text.id, restored]]), OFFSETS)
      expect(s.get(text.id), mode).toMatchObject({
        contents: 'As saved',
        source: 'pdf',
        textOffset: OFFSET,
      })
      expect(s._fileOriginal(text.id), mode).toMatchObject({ textOffset: OFFSET })
    }
  })

  describe('with a host that holds the list', () => {
    test('the entry proposed for an edit does not carry it, and the edit keeps it', () => {
      const { s, proposals } = controlled()
      s.update(text.id, { contents: 'Other words' })
      const entry = proposals.at(-1)!.find((a) => a.id === text.id)!
      expect(entry.contents).toBe('Other words')
      expect(entry).not.toHaveProperty('textOffset')
      expect(s.get(text.id)).toMatchObject({
        contents: 'Other words',
        textOffset: OFFSET,
      })
    })

    test('an entry that aligns the text otherwise when the file opens is laid out without the part across', () => {
      // The host's list already holds the box, right-aligned, before the file is read.
      let value: Annotation[] = [
        { ...text, defaultStyle: { ...text.defaultStyle, textAlign: 'right' } },
      ]
      const s = createAnnotationStore({
        mode: {
          mode: 'controlled',
          initial: value,
          onChange: (next) => {
            value = next
          },
        },
        defaults: staticDefaults,
      })
      s._setEmbedded([{ ...text, locked: true }])
      // Until the file is read the list shows the file's copy, left-aligned: the one the
      // document measures the offset on.
      expect(s.list.get()).toMatchObject([
        { locked: true, defaultStyle: { textAlign: 'left' } },
      ])
      s._setFileLocks(LOCKS, undefined, OFFSETS)
      const shown = s.get(text.id) as FreeTextAnnotation
      expect(shown).toMatchObject({
        defaultStyle: { textAlign: 'right' },
        textOffset: OFFSET,
      })
      expect(freeTextFrame(shown, 0).area).toEqual({
        topLeft: { x: 100, y: 640 - 4.642 },
        width: 144,
        height: 40 - 4.642,
      })
    })

    test('an entry that states one is shown with the file’s', () => {
      const { s } = controlled()
      const { source: _source, ...entry } = s.get(text.id)!
      s.setControlledValue([
        { ...entry, contents: 'Hosted', textOffset: OTHER } as Annotation,
      ])
      expect(s.get(text.id)).toMatchObject({ contents: 'Hosted', textOffset: OFFSET })
      // One that differs in nothing else is the file's copy.
      s.setControlledValue([{ ...entry, textOffset: OTHER } as Annotation])
      expect(s.get(text.id)).toBe(s._fileOriginal(text.id))
    })
  })
})
