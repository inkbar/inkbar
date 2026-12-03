import { describe, expect, it } from 'vitest'

import { oneOfEveryType } from '../../test-support/annotations'

import { staticDefaults } from './defaults'
import { agrees, liftable, restorable, savedDataFor, type SavedData } from './saved-data'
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

describe('restorable, of a line', () => {
  const line = {
    ...complete({
      type: 'line',
      page: 0,
      start: { x: 20, y: 20 },
      end: { x: 100, y: 50 },
      head: 'ClosedArrow',
    }),
    id: 'pdf:0:43R',
    source: 'pdf',
  } as Annotation
  const at = (interior?: readonly number[]) => ({
    ...fileFor(line),
    page: 0,
    id: line.id,
    ...(interior ? { interior } : {}),
  })

  it('reads it back only while the file holds the /IC its data recorded', () => {
    const none = savedDataFor(line, boundsOf(line), undefined, null)
    expect(restorable(none, at())).toEqual(line)
    expect(restorable(none, at([0, 0, 1]))).toBeUndefined()
    const blue = savedDataFor(line, boundsOf(line), undefined, [0, 0, 1])
    expect(restorable(blue, at([0, 0, 1]))).toEqual(line)
    expect(restorable(blue, at([0, 0, 0.5]))).toBeUndefined()
    expect(restorable(blue, at())).toBeUndefined()
    // Data that recorded nothing is not a line's own.
    expect(restorable(savedDataFor(line, boundsOf(line)), at())).toBeUndefined()
  })
})

describe('agrees', () => {
  const written = { x: 0, y: 0, width: 200, height: 200 }
  const file = <T extends Annotation>(a: T): T => ({
    ...a,
    id: 'pdf:0:9R',
    source: 'pdf',
  })
  const square = file(
    complete({
      type: 'square',
      page: 0,
      rect: { x: 10, y: 10, width: 50, height: 40 },
      color: '#FF0000',
      interiorColor: '#00FF00',
      opacity: 0.5,
      width: 2,
      dashes: [3, 1],
      contents: 'Boxed',
      author: 'Ann',
      intent: 'Hidden',
      cornerRadius: 4,
      custom: { host: 1 },
    })
  )

  it("agrees with itself, whatever only Inkbar's data holds", () => {
    expect(agrees(square, square, written)).toBe(true)
    const { cornerRadius: _r, custom: _c, ...plain } = square as Record<string, unknown>
    expect(agrees(square, plain as Annotation, written)).toBe(true)
  })

  it.each([
    ['type', { type: 'circle' }],
    ['page', { page: 1 }],
    ['a thread added', { inReplyTo: 'pdf:0:2R' }],
    ['contents', { contents: 'Other' }],
    ['author', { author: 'Bob' }],
    ['colour', { color: '#FF0001' }],
    ['fill', { interiorColor: '#00FF01' }],
    ['fill removed', { interiorColor: undefined }],
    ['opacity', { opacity: 0.502 }],
    ['border width', { width: 2.02 }],
    ['dashes', { dashes: [3, 2] }],
    ['intent', { intent: undefined }],
    ['rect past the /Rect', { rect: { x: 10, y: 10, width: 191, height: 40 } }],
  ] as const)('disagrees on %s', (_, over) => {
    expect(agrees({ ...square, ...over } as Annotation, square, written)).toBe(false)
  })

  it('reads an empty text as none, colours in any case, and numbers within tolerance', () => {
    expect(agrees({ ...square, color: '#ff0000' }, square, written)).toBe(true)
    expect(agrees({ ...square, opacity: 0.5009 }, square, written)).toBe(true)
    expect(agrees({ ...square, width: 2.009 } as Annotation, square, written)).toBe(true)
    const { contents: _c, ...silent } = square
    expect(agrees({ ...silent, contents: '' }, silent as Annotation, written)).toBe(true)
    // Dashes are not read on a border of width 0.
    const bare = { ...square, width: 0 } as Annotation
    expect(agrees(bare, { ...bare, dashes: undefined } as Annotation, written)).toBe(true)
    // The rect within 0.01 of the /Rect.
    expect(
      agrees(
        { ...square, rect: { x: 10, y: 10, width: 190.005, height: 40 } },
        square,
        written
      )
    ).toBe(true)
  })

  it('compares a reply by its thread exactly', () => {
    const reply = { ...square, inReplyTo: 'pdf:0:2R' }
    expect(agrees(reply, reply, written)).toBe(true)
    expect(agrees(square, reply, written)).toBe(false)
    expect(agrees({ ...reply, inReplyTo: 'pdf:0:3R' }, reply, written)).toBe(false)
  })

  it('compares the points of a line, polyline, ink and text markup within 0.01', () => {
    const line = file(
      complete({
        type: 'line',
        page: 0,
        start: { x: 1, y: 2 },
        end: { x: 3, y: 4 },
        tail: 'Circle',
      })
    )
    expect(
      agrees(line, { ...line, start: { x: 1.009, y: 2 } } as Annotation, written)
    ).toBe(true)
    expect(agrees(line, { ...line, end: { x: 3.02, y: 4 } } as Annotation, written)).toBe(
      false
    )
    expect(agrees(line, { ...line, tail: 'Square' } as Annotation, written)).toBe(false)
    expect(agrees(line, { ...line, head: 'None' } as Annotation, written)).toBe(true)
    const vertices = [
      { x: 10, y: 10 },
      { x: 50.123456, y: 20 },
    ]
    const poly = file(complete({ type: 'polyline', page: 0, vertices }))
    const rounded = vertices.map((p) => ({ x: Math.fround(p.x), y: Math.fround(p.y) }))
    expect(agrees(poly, { ...poly, vertices: rounded } as Annotation, written)).toBe(true)
    expect(
      agrees(
        poly,
        { ...poly, vertices: [...rounded, { x: 1, y: 1 }] } as Annotation,
        written
      )
    ).toBe(false)
    const ink = file(complete({ type: 'ink', page: 0, inklist: [vertices] }))
    expect(agrees(ink, { ...ink, inklist: [rounded] } as Annotation, written)).toBe(true)
    expect(
      agrees(ink, { ...ink, inklist: [rounded, rounded] } as Annotation, written)
    ).toBe(false)
    const mark = file(
      complete({
        type: 'highlight',
        page: 0,
        quads: [
          {
            p1: { x: 0, y: 10 },
            p2: { x: 10, y: 10 },
            p3: { x: 0, y: 0 },
            p4: { x: 10, y: 0 },
          },
        ],
      })
    )
    expect(agrees(mark, mark, written)).toBe(true)
    if (mark.type !== 'highlight') throw new Error('not a highlight')
    const moved = { ...mark, quads: [{ ...mark.quads[0]!, p2: { x: 10.5, y: 10 } }] }
    expect(agrees(moved as Annotation, mark, written)).toBe(false)
  })

  it("compares a note's icon, and a free text's text colour, alignment and callout", () => {
    const note = file(
      complete({ type: 'text', page: 0, rect: { x: 10, y: 10, width: 22, height: 22 } })
    )
    expect(agrees(note, { ...note, icon: 'Note' } as Annotation, written)).toBe(true)
    expect(agrees(note, { ...note, icon: 'Key' } as Annotation, written)).toBe(false)
    const text = file(
      complete({
        type: 'freetext',
        page: 0,
        rect: { x: 10, y: 10, width: 100, height: 20 },
        contents: 'Hi',
        defaultStyle: { color: '#000000', textAlign: 'left', fontWeight: 'bold' },
        callout: [
          { x: 0, y: 0 },
          { x: 10, y: 15 },
        ],
      })
    )
    if (text.type !== 'freetext') throw new Error('not a free text')
    const style = (over: object) =>
      ({ ...text, defaultStyle: { ...text.defaultStyle, ...over } }) as Annotation
    // The weight is Inkbar's alone; alignment left is no alignment.
    expect(
      agrees(text, style({ fontWeight: undefined, textAlign: undefined }), written)
    ).toBe(true)
    expect(agrees(text, style({ textAlign: 'right' }), written)).toBe(false)
    expect(agrees(text, style({ color: '#000001' }), written)).toBe(false)
    expect(agrees(text, { ...text, callout: undefined }, written)).toBe(false)
    expect(
      agrees(
        text,
        {
          ...text,
          callout: [
            { x: 0, y: 0 },
            { x: 10, y: 16 },
          ],
        },
        written
      )
    ).toBe(false)
  })
})
