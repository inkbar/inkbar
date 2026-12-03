import { describe, expect, it } from 'vitest'

import { oneOfEveryType } from '../../test-support/annotations'

import { staticDefaults } from './defaults'
import { liftable, restorable, savedDataFor, type SavedData } from './saved-data'
import { createAnnotationStore } from './store'

import type { Annotation, AnnotationInput } from './types'
import type { Rect } from '../geometry'

const NOW = '2026-11-17T10:45:15.250Z'

function complete(input: AnnotationInput): Annotation {
  let n = 0
  const store = createAnnotationStore({
    mode: { mode: 'uncontrolled' },
    defaults: staticDefaults,
    now: () => NOW,
    id: () => `id-${++n}`,
  })
  return store.add(input)
}

/** The /M the engine writes for `iso`: the same wall time and offset, seconds kept, fraction dropped. */
function pdfDate(iso: string): string {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(
      iso
    )!
  const zone = m[7] === 'Z' ? 'Z' : `${m[7]!.slice(0, 3)}'${m[7]!.slice(4)}'`
  return `D:${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}${m[6]}${zone}`
}

const corners = (r: Rect): [number, number, number, number] => [
  r.x,
  r.y,
  r.x + r.width,
  r.y + r.height,
]

/** An appearance's bounds a little larger than the annotation, as a stroke pads it. */
const boundsOf = (a: Annotation): Rect => ({
  x: a.rect.x - 1.5,
  y: a.rect.y - 1.5,
  width: a.rect.width + 3,
  height: a.rect.height + 3,
})

/** The file's view of an annotation written with `bounds`. */
const fileFor = (a: Annotation, bounds: Rect = boundsOf(a)) => ({
  rect: corners(bounds),
  modified: pdfDate(a.modifiedAt),
  page: a.page,
})

const samples: Annotation[] = [
  ...oneOfEveryType().map(complete),
  complete({
    type: 'ink',
    page: 0,
    inklist: [
      [
        { x: 10, y: 10 },
        { x: 20, y: 30 },
      ],
    ],
    pressure: [[0.25, 0.75]],
  }),
  complete({
    type: 'freetext',
    page: 0,
    rect: { x: 10, y: 10, width: 100, height: 20 },
    contents: 'Bordered',
    borderColor: '#336699',
    width: 1,
  }),
  complete({
    type: 'loupe',
    page: 1,
    rect: { x: 50, y: 50, width: 80, height: 80 },
    magnification: 3,
  }),
  complete({
    type: 'mask',
    page: 2,
    rect: { x: 50, y: 50, width: 80, height: 40 },
    shape: 'ellipse',
    dim: 0.7,
  }),
]

describe('savedDataFor and liftable', () => {
  it.each(samples.map((a) => [a.type, a] as const))(
    'a %s comes back as it was saved',
    (_type, a) => {
      const lifted = liftable(savedDataFor(a, boundsOf(a)), fileFor(a))
      expect(lifted).toEqual({ annotation: a })
    }
  )

  it('covers ink with pressure, a loupe, a mask and a text box with a border colour', () => {
    expect(samples.some((a) => a.type === 'ink' && a.pressure)).toBe(true)
    expect(samples.some((a) => a.type === 'loupe')).toBe(true)
    expect(samples.some((a) => a.type === 'mask')).toBe(true)
    expect(samples.some((a) => a.type === 'freetext' && a.borderColor)).toBe(true)
  })

  it('stores the annotation as a Gloss file writes it', () => {
    const loupe = samples.filter((a) => a.type === 'loupe').at(-1)!
    const data = JSON.parse(savedDataFor(loupe, boundsOf(loupe))) as SavedData
    expect(data.v).toBe(1)
    expect(data.annotation.type).toBe('circle')
    expect(data.annotation.custom).toEqual({
      inkbar: { type: 'loupe', magnification: 3 },
    })
    expect(data.annotation).not.toHaveProperty('source')
    expect(data.rect).toEqual(corners(boundsOf(loupe)))
    expect(data).not.toHaveProperty('signs')
  })

  it('carries the signature field an annotation signs', () => {
    const stamp = samples.find((a) => a.type === 'stamp')!
    const json = savedDataFor(stamp, boundsOf(stamp), 'sig')
    expect((JSON.parse(json) as SavedData).signs).toBe('sig')
    expect(liftable(json, fileFor(stamp))).toEqual({ annotation: stamp, signs: 'sig' })
  })

  it("records a reply's own rect, which is what the file gets for it", () => {
    const reply = complete({
      type: 'text',
      page: 0,
      rect: { x: 300, y: 300, width: 20, height: 20 },
      inReplyTo: 'parent',
      contents: 'Agreed',
    })
    const json = savedDataFor(reply, { x: 0, y: 0, width: 1, height: 1 })
    expect((JSON.parse(json) as SavedData).rect).toEqual([300, 300, 320, 320])
    expect(liftable(json, fileFor(reply, reply.rect))).toEqual({ annotation: reply })
    expect(liftable(json, fileFor(reply, { x: 0, y: 0, width: 1, height: 1 }))).toBe(
      undefined
    )
  })

  it('refuses a stored annotation whose own rect is not where the file has it', () => {
    const square = samples.find((a) => a.type === 'square')!
    const data = JSON.parse(savedDataFor(square, boundsOf(square))) as SavedData
    const moved = (dx: number) =>
      JSON.stringify({
        ...data,
        annotation: {
          ...data.annotation,
          rect: { ...data.annotation.rect, x: data.annotation.rect.x + dx },
        },
      })
    // The written box is 1.5 points larger each side, and may be passed by 1 point more.
    expect(liftable(moved(2), fileFor(square))?.annotation.rect.x).toBe(square.rect.x + 2)
    expect(liftable(moved(3), fileFor(square))).toBeUndefined()
    expect(liftable(moved(-400), fileFor(square))).toBeUndefined()
    const grown = JSON.stringify({
      ...data,
      annotation: {
        ...data.annotation,
        rect: { ...data.annotation.rect, width: 4000, height: 4000 },
      },
    })
    expect(liftable(grown, fileFor(square))).toBeUndefined()
  })

  it('does not hold a mask or a reply to that: their written rect is not their drawing', () => {
    // A mask is written as the whole page dimmed, wherever on it the mask is.
    const mask = samples.find((a) => a.type === 'mask')!
    const page: Rect = { x: 0, y: 0, width: 5, height: 5 }
    expect(liftable(savedDataFor(mask, page), fileFor(mask, page))).toEqual({
      annotation: mask,
    })
    const square = samples.find((a) => a.type === 'square')!
    expect(liftable(savedDataFor(square, page), fileFor(square, page))).toBeUndefined()
    // A reply is written with its own rect, which the stored rect already records.
    const reply = complete({
      type: 'text',
      page: 0,
      rect: { x: 300, y: 300, width: 20, height: 20 },
      inReplyTo: 'parent',
    })
    expect(liftable(savedDataFor(reply, reply.rect), fileFor(reply, reply.rect))).toEqual(
      { annotation: reply }
    )
  })

  it('lets the drawing of ink be smaller than the box of its points', () => {
    const ink = samples.filter((a) => a.type === 'ink').at(-1)!
    // A tapered stroke's drawing, well inside the points' box.
    const drawn: Rect = {
      x: ink.rect.x + 0.5,
      y: ink.rect.y + 0.5,
      width: ink.rect.width / 2,
      height: ink.rect.height / 2,
    }
    expect(liftable(savedDataFor(ink, drawn), fileFor(ink, drawn))).toEqual({
      annotation: ink,
    })
    // Written somewhere its points are not.
    const away: Rect = { ...drawn, x: ink.rect.x + ink.rect.width + 50 }
    expect(liftable(savedDataFor(ink, away), fileFor(ink, away))).toBeUndefined()
  })

  it("refuses a stored id shaped like a file annotation's", () => {
    const square = samples.find((a) => a.type === 'square')!
    const data = JSON.parse(savedDataFor(square, boundsOf(square))) as SavedData
    const named = (id: string) =>
      JSON.stringify({ ...data, annotation: { ...data.annotation, id } })
    expect(liftable(named('pdf:0:12R'), fileFor(square))).toBeUndefined()
    expect(liftable(named('pdf:'), fileFor(square))).toBeUndefined()
    expect(liftable(named('pdf-12'), fileFor(square))?.annotation.id).toBe('pdf-12')
  })

  it("takes the file's page", () => {
    const a = samples[0]!
    const lifted = liftable(savedDataFor(a, boundsOf(a)), { ...fileFor(a), page: 4 })
    expect(lifted?.annotation.page).toBe(4)
  })

  it('leaves out viewer state the stored JSON carries', () => {
    const a = samples[0]!
    const data = JSON.parse(savedDataFor(a, boundsOf(a))) as SavedData
    const json = JSON.stringify({
      ...data,
      annotation: {
        ...data.annotation,
        source: 'pdf',
        locked: true,
        hasAppearance: true,
      },
    })
    expect(liftable(json, fileFor(a))).toEqual({ annotation: a })
  })

  describe('gives undefined', () => {
    const a = samples.find((s) => s.type === 'square')!
    const json = savedDataFor(a, boundsOf(a))
    const data = JSON.parse(json) as SavedData

    it('for broken JSON', () => {
      expect(liftable(json.slice(0, -3), fileFor(a))).toBeUndefined()
      expect(liftable('', fileFor(a))).toBeUndefined()
      expect(liftable('null', fileFor(a))).toBeUndefined()
    })

    it('for another version', () => {
      expect(liftable(JSON.stringify({ ...data, v: 2 }), fileFor(a))).toBeUndefined()
    })

    it('for an annotation that fails the schema', () => {
      const bad = { ...data, annotation: { ...data.annotation, color: 'red' } }
      expect(liftable(JSON.stringify(bad), fileFor(a))).toBeUndefined()
      const { modifiedAt: _m, ...undated } = data.annotation
      expect(
        liftable(JSON.stringify({ ...data, annotation: undated }), fileFor(a))
      ).toBeUndefined()
    })

    it('for a stored rect that is not four numbers', () => {
      const short = { ...data, rect: data.rect.slice(0, 3) }
      expect(liftable(JSON.stringify(short), fileFor(a))).toBeUndefined()
      const signs = { ...data, signs: 3 }
      expect(liftable(JSON.stringify(signs), fileFor(a))).toBeUndefined()
    })

    it.each([0, 1, 2, 3])('for a /Rect whose number %i moved by 0.02', (i) => {
      const file = fileFor(a)
      const rect = [...file.rect] as typeof file.rect
      rect[i] = rect[i]! + 0.02
      expect(liftable(json, { ...file, rect })).toBeUndefined()
    })

    it('for a later /M', () => {
      expect(
        liftable(json, { ...fileFor(a), modified: 'D:20261117104516Z' })
      ).toBeUndefined()
    })

    it('for a file annotation with no /M, or one that is not a date', () => {
      expect(liftable(json, { ...fileFor(a), modified: undefined })).toBeUndefined()
      expect(liftable(json, { ...fileFor(a), modified: 'yesterday' })).toBeUndefined()
    })
  })

  describe('lifts', () => {
    const a = samples.find((s) => s.type === 'circle')!
    const json = savedDataFor(a, boundsOf(a))

    it('a /Rect off by 0.005', () => {
      const file = fileFor(a)
      const rect = file.rect.map((n, i) =>
        i % 2 ? n - 0.005 : n + 0.005
      ) as typeof file.rect
      expect(liftable(json, { ...file, rect })?.annotation).toEqual(a)
    })

    it('an /M at the same instant in another offset', () => {
      // 10:45:15Z is 11:45:15 at +01:00.
      expect(
        liftable(json, { ...fileFor(a), modified: "D:20261117114515+01'00'" })?.annotation
      ).toEqual(a)
    })
  })
})

describe('restorable', () => {
  /** One of the file's own squares, as an update stores it: under its file id. */
  const own = (): Annotation => ({
    ...complete({
      type: 'square',
      page: 0,
      rect: { x: 72, y: 340, width: 120, height: 90 },
      cornerRadius: 6,
      custom: { host: 'kept' },
    }),
    id: 'pdf:0:37R',
    source: 'pdf',
  })
  /** The place it is read back at: `page`, the file's /Rect and /M, and the id the open gives it. */
  const placeOf = (a: Annotation, bounds: Rect = boundsOf(a), id = a.id) => ({
    ...fileFor(a, bounds),
    page: 0,
    id,
  })

  it("gives the annotation as it was saved, still one of the file's, on its page", () => {
    const a = own()
    const back = restorable(savedDataFor(a, boundsOf(a)), placeOf(a))
    expect(back).toEqual(a)
    expect(back).toMatchObject({
      source: 'pdf',
      cornerRadius: 6,
      custom: { host: 'kept' },
    })
  })

  it('takes data only under the id of the annotation it is stored with', () => {
    const a = own()
    const json = savedDataFor(a, boundsOf(a))
    expect(restorable(json, placeOf(a, boundsOf(a), 'pdf:0:38R'))).toBeUndefined()
    expect(restorable(json, placeOf(a, boundsOf(a), 'pdf:1:37R'))).toBeUndefined()
    // A session annotation's data is lifted, never read back in place.
    const mine = complete({ type: 'square', page: 0, rect: own().rect })
    expect(
      restorable(
        savedDataFor(mine, boundsOf(mine)),
        placeOf(mine, boundsOf(mine), 'pdf:0:37R')
      )
    ).toBeUndefined()
  })

  it('ignores data that no longer matches the file, by the tests lifting uses', () => {
    const a = own()
    const json = savedDataFor(a, boundsOf(a))
    const moved = { ...boundsOf(a), x: boundsOf(a).x + 0.02 }
    expect(restorable(json, { ...placeOf(a), rect: corners(moved) })).toBeUndefined()
    const near = { ...boundsOf(a), x: boundsOf(a).x + 0.005 }
    expect(restorable(json, { ...placeOf(a), rect: corners(near) })).toEqual(a)
    expect(restorable(json, { ...placeOf(a), modified: undefined })).toBeUndefined()
    expect(
      restorable(json, { ...placeOf(a), modified: 'D:20261117104516Z' })
    ).toBeUndefined()
    expect(restorable(json.slice(0, -2), placeOf(a))).toBeUndefined()
    expect(restorable('', placeOf(a))).toBeUndefined()
  })

  it("keeps its rect where its drawing's box lies elsewhere, as an update writes it", () => {
    const a = { ...own(), rect: { x: 360, y: 350, width: 190, height: 80 } }
    // A line's drawing inside the /Rect the file first had.
    const drawing = { x: 370, y: 355, width: 100, height: 60 }
    expect(restorable(savedDataFor(a, drawing), placeOf(a, drawing))).toEqual(a)
  })

  it('leaves lifting refusing data under a file id', () => {
    const a = own()
    expect(liftable(savedDataFor(a, boundsOf(a)), fileFor(a))).toBeUndefined()
  })
})
