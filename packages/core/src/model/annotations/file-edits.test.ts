import { describe, expect, it } from 'vitest'

import { edited, needsRedraw } from './file-edits'

import type { Annotation, FreeTextAnnotation } from './types'

const base = {
  page: 0,
  rect: { x: 10, y: 10, width: 100, height: 50 },
  color: '#FF0000',
  opacity: 1,
  contents: 'A comment',
  author: 'Reviewer',
  createdAt: '2026-12-01T10:00:00.000Z',
  modifiedAt: '2026-12-01T10:00:00.000Z',
  source: 'pdf',
} as const

const note: Annotation = { ...base, id: 'pdf:0:1R', type: 'text', icon: 'Comment' }
const freeText: FreeTextAnnotation = {
  ...base,
  id: 'pdf:0:2R',
  type: 'freetext',
  width: 0,
  defaultStyle: {
    fontSize: 12,
    fontFamily: 'Helvetica',
    color: '#000000',
    textAlign: 'left',
  },
}
const square: Annotation = { ...base, id: 'pdf:0:3R', type: 'square', width: 1 }
const highlight: Annotation = {
  ...base,
  id: 'pdf:0:4R',
  type: 'highlight',
  quads: [
    {
      p1: { x: 10, y: 60 },
      p2: { x: 110, y: 60 },
      p3: { x: 10, y: 10 },
      p4: { x: 110, y: 10 },
    },
  ],
}
const ink: Annotation = {
  ...base,
  id: 'pdf:0:5R',
  type: 'ink',
  width: 2,
  inklist: [
    [
      { x: 10, y: 10 },
      { x: 50, y: 50 },
    ],
  ],
}
const reply: Annotation = { ...note, id: 'pdf:0:6R', inReplyTo: note.id }

const stamp = '2026-12-03T09:00:00.000Z'
const moved = (a: Annotation): Annotation => ({
  ...a,
  rect: { ...a.rect, x: a.rect.x + 5 },
})

describe('needsRedraw', () => {
  it('is false for a change of text on every type but a free text', () => {
    for (const a of [note, square, highlight, ink])
      expect(needsRedraw(a, { ...a, contents: 'New', modifiedAt: stamp }), a.type).toBe(
        false
      )
    expect(needsRedraw(freeText, { ...freeText, contents: 'New' })).toBe(true)
  })

  it('is false for a change of author or modifiedAt alone, a free text’s included', () => {
    for (const a of [note, freeText, square, highlight, ink]) {
      expect(needsRedraw(a, { ...a, author: 'Someone else' }), a.type).toBe(false)
      expect(needsRedraw(a, { ...a, modifiedAt: stamp }), a.type).toBe(false)
      expect(needsRedraw(a, a), a.type).toBe(false)
    }
  })

  it('is true for a colour, a move or anything else the drawing shows', () => {
    for (const a of [note, freeText, square, highlight, ink]) {
      expect(needsRedraw(a, { ...a, color: '#0000FF' }), a.type).toBe(true)
      expect(needsRedraw(a, moved(a)), a.type).toBe(true)
      expect(needsRedraw(a, { ...a, opacity: 0.5 }), a.type).toBe(true)
    }
    expect(needsRedraw(square, { ...square, width: 3 })).toBe(true)
    expect(needsRedraw(note, { ...note, icon: 'Key' })).toBe(true)
    expect(
      needsRedraw(freeText, {
        ...freeText,
        defaultStyle: { ...freeText.defaultStyle, fontSize: 14 },
      })
    ).toBe(true)
  })

  it('is false for a change of subject or custom data, which the drawing does not show', () => {
    for (const a of [note, freeText, square, highlight, ink]) {
      const subject = { ...a, subject: 'Area', modifiedAt: stamp }
      expect(needsRedraw(a, subject), a.type).toBe(false)
      expect(edited(a, subject), a.type).toBe(true)
      const custom = { ...a, custom: { acme: { ticket: 42 } }, modifiedAt: stamp }
      expect(needsRedraw(a, custom), a.type).toBe(false)
      expect(edited(a, custom), a.type).toBe(true)
    }
    // With anything the drawing shows, it still needs one.
    expect(needsRedraw(square, { ...square, subject: 'Area', color: '#0000FF' })).toBe(
      true
    )
  })

  it('is false for a reply the viewer never draws, whatever changed', () => {
    expect(needsRedraw(reply, { ...reply, contents: 'New' })).toBe(false)
    expect(needsRedraw(reply, moved(reply))).toBe(false)
    expect(needsRedraw(reply, { ...reply, color: '#0000FF' })).toBe(false)
    // A free text that replies is drawn: its text is its drawing.
    const answer: Annotation = { ...freeText, inReplyTo: note.id }
    expect(needsRedraw(answer, { ...answer, contents: 'New' })).toBe(true)
  })

  it('ignores the viewer’s own state', () => {
    expect(needsRedraw(square, { ...square, locked: true, lockReason: 'host' })).toBe(
      false
    )
  })
})

describe('edited', () => {
  it('is true for any change but viewer state and modifiedAt', () => {
    expect(edited(note, note)).toBe(false)
    expect(edited(note, { ...note })).toBe(false)
    expect(edited(note, { ...note, modifiedAt: stamp })).toBe(false)
    expect(
      edited(note, { ...note, locked: true, deletable: true, hasAppearance: false })
    ).toBe(false)
    expect(edited(note, { ...note, contents: 'New' })).toBe(true)
    expect(edited(note, { ...note, author: 'Someone else' })).toBe(true)
    expect(edited(square, moved(square))).toBe(true)
    expect(edited(reply, { ...reply, contents: 'New' })).toBe(true)
  })

  it('is false once an edit is put back by hand, with the date it was put back on', () => {
    const recoloured = { ...square, color: '#0000FF', modifiedAt: stamp }
    expect(edited(square, recoloured)).toBe(true)
    expect(edited(square, { ...recoloured, color: square.color })).toBe(false)
    expect(needsRedraw(square, { ...recoloured, color: square.color })).toBe(false)
  })

  it('counts -0 and 0 as the same number', () => {
    const at0 = { ...square, rect: { ...square.rect, x: 0 } }
    const atMinus0 = { ...square, rect: { ...square.rect, x: -0 } }
    expect(edited(at0, atMinus0)).toBe(false)
    expect(needsRedraw(at0, atMinus0)).toBe(false)
  })

  it('compares values, not objects, and in any key order', () => {
    const { rect, ...rest } = square
    const reordered = { rect: { width: 100, height: 50, x: 10, y: 10 }, ...rest }
    expect(rect).toEqual(reordered.rect)
    expect(edited(square, reordered as Annotation)).toBe(false)
  })
})
