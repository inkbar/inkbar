import { describe, expect, test } from 'vitest'

import { oneOfEveryType } from '../../../test-support/annotations'
import { staticDefaults } from '../defaults'
import { createAnnotationStore } from '../store'

import {
  asDrawn,
  asRedrawn,
  describeAnnotation,
  asShown,
  describeDrawing,
  paintedByCanvas,
} from './describe'
import { standardMeasure } from './text/measure'

import type { Annotation } from '../types'
import type { DrawContext } from './types'

const context: DrawContext = {
  page: { box: { x: 0, y: 0, width: 612, height: 792 }, rotate: 0, userUnit: 1 },
  measure: standardMeasure,
}

/** One annotation of every type that is drawn. */
const drawn = oneOfEveryType()

const store = () =>
  createAnnotationStore({ mode: { mode: 'uncontrolled' }, defaults: staticDefaults })

describe('describeAnnotation', () => {
  for (const input of drawn) {
    test(`a ${input.type} has a drawing`, () => {
      const a = store().add(input)
      const d = describeAnnotation(a, context)
      expect(d).toBeDefined()
      expect(d!.items.length).toBeGreaterThan(0)
    })
  }

  test('a mask belongs to the page and every other type to the annotation', () => {
    const layers = drawn.map((input) => [
      input.type,
      describeAnnotation(store().add(input), context)!.layer,
    ])
    expect(layers.filter(([, layer]) => layer === 'page')).toEqual([['mask', 'page']])
  })

  test('an annotation embedded in the file has none: the page canvas paints it', () => {
    const a: Annotation = { ...store().add(drawn[0]!), source: 'pdf' }
    expect(describeAnnotation(a, context)).toBeUndefined()
    expect(paintedByCanvas(a, new Set())).toBe(true)
    expect(paintedByCanvas(a, new Set([a.id]))).toBe(false)
    expect(describeAnnotation(a, context, new Set([a.id]))).toBeDefined()
    // A draft or copy of it is still drawn.
    expect(describeDrawing(a, context)).toBeDefined()
  })

  test('an embedded note with no appearance is drawn, as the canvas paints none', () => {
    const note = store().add(drawn.find((i) => i.type === 'text')!)
    if (note.type !== 'text') throw new Error('not a note')
    const embedded: Annotation = { ...note, source: 'pdf', hasAppearance: false }
    expect(paintedByCanvas(embedded, new Set())).toBe(false)
    expect(describeAnnotation(embedded, context)).toBeDefined()
    expect(
      describeAnnotation({ ...embedded, hasAppearance: true }, context)
    ).toBeUndefined()
  })

  describe("a file's note with no appearance of its own", () => {
    const fileNote = (over: Partial<Annotation> = {}): Annotation => {
      const note = store().add(drawn.find((i) => i.type === 'text')!)
      return {
        ...note,
        source: 'pdf',
        hasAppearance: false,
        rect: { x: 10, y: 10, width: 30, height: 40 },
        opacity: 0.2,
        ...over,
      } as Annotation
    }

    test('is drawn in a 22-point box at the top-left of its rect, opaque', () => {
      const a = fileNote()
      const d = describeAnnotation(a, context)!
      expect(d.bounds).toEqual({ x: 10, y: 28, width: 22, height: 22 })
      expect(d.items).toMatchObject([{ kind: 'group', opacity: 1 }])
      expect(asDrawn(a)).toMatchObject({
        rect: { x: 10, y: 28, width: 22, height: 22 },
        opacity: 1,
      })
      // The model keeps the file's rect.
      expect(a.rect).toEqual({ x: 10, y: 10, width: 30, height: 40 })
    })

    test('is drawn the same whatever its /CA, so one at 0 still shows', () => {
      const d = describeAnnotation(fileNote({ opacity: 0 }), context)!
      expect(d.items).toMatchObject([{ kind: 'group', opacity: 1 }])
    })

    test("leaves Inkbar's own notes, and a file note with an appearance, as they are", () => {
      const own = fileNote({ source: 'session' })
      expect(asDrawn(own)).toBe(own)
      expect(describeAnnotation(own, context)!.bounds).toEqual(own.rect)
      const drawnByFile = fileNote({ hasAppearance: true })
      expect(asDrawn(drawnByFile)).toBe(drawnByFile)
    })

    test('gives the same drawn copy each time, so drawings cached by object are reused', () => {
      const a = fileNote()
      expect(asDrawn(a)).toBe(asDrawn(a))
    })

    test('is drawn opaque until it is redrawn, and then at its own opacity', () => {
      const a = fileNote({ opacity: 0.4 })
      expect(asShown(a, new Set())).toBe(asDrawn(a))
      expect(describeAnnotation(a, context)!.items).toMatchObject([
        { kind: 'group', opacity: 1 },
      ])
      // Redrawn for any reason (a move, a recolour), it follows the model's opacity.
      const redrawn = new Set([a.id])
      expect(asShown(a, redrawn)).toBe(asRedrawn(a))
      expect(asRedrawn(a)).toMatchObject({
        rect: { x: 10, y: 28, width: 22, height: 22 },
        opacity: 0.4,
      })
      const d = describeAnnotation(a, context, redrawn)!
      expect(d.bounds).toEqual({ x: 10, y: 28, width: 22, height: 22 })
      expect(d.items).toMatchObject([{ kind: 'group', opacity: 0.4 }])
      // Each copy is drawn the same when it is described again.
      expect(describeDrawing(asRedrawn(a), context)!.items).toMatchObject([
        { kind: 'group', opacity: 0.4 },
      ])
      expect(describeDrawing(asDrawn(a), context)!.items).toMatchObject([
        { kind: 'group', opacity: 1 },
      ])
    })
  })

  describe("a file's note Inkbar draws in place of the file's copy", () => {
    const note = (): Annotation => {
      const a = store().add(drawn.find((i) => i.type === 'text')!)
      return {
        ...a,
        source: 'pdf',
        hasAppearance: true,
        rect: { x: 10, y: 10, width: 60, height: 80 },
        opacity: 0.5,
      }
    }

    test('is its icon in the 22-point box at the top-left of its rect, at its own opacity', () => {
      const a = note()
      const drawnAs = asRedrawn(a)
      expect(drawnAs).toMatchObject({
        rect: { x: 10, y: 68, width: 22, height: 22 },
        opacity: 0.5,
      })
      expect(asRedrawn(a)).toBe(drawnAs)
      const d = describeAnnotation(a, context, new Set([a.id]))!
      expect(d.bounds).toEqual({ x: 10, y: 68, width: 22, height: 22 })
      expect(d.items).toMatchObject([{ kind: 'group', opacity: 0.5 }])
      // The model keeps the file's rect.
      expect(a.rect).toEqual({ x: 10, y: 10, width: 60, height: 80 })
    })

    test('one with no appearance is drawn in the same box, at its own opacity', () => {
      const a = { ...note(), hasAppearance: false } as Annotation
      expect(asRedrawn(a)).toMatchObject({
        rect: { x: 10, y: 68, width: 22, height: 22 },
        opacity: 0.5,
      })
      expect(asRedrawn(a).rect).toEqual(asDrawn(a).rect)
      // One it holds while a gesture works on it, before it is redrawn, is drawn opaque.
      expect(asShown(a, new Set())).toBe(asDrawn(a))
      // One with an appearance is drawn in its box whether or not it is redrawn.
      const own = note()
      expect(asShown(own, new Set())).toBe(asRedrawn(own))
    })

    test("leaves Inkbar's own notes and every other type as they are", () => {
      const own = { ...note(), source: 'session' } as Annotation
      expect(asRedrawn(own)).toBe(own)
      const square = {
        ...store().add(drawn.find((i) => i.type === 'square')!),
        source: 'pdf',
      } as Annotation
      expect(asRedrawn(square)).toBe(square)
    })
  })
})
