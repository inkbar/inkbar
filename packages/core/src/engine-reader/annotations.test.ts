import { describe, expect, it } from 'vitest'

import { fileLock } from '../model/annotations/file-lock'
import { normaliseQuad, type Quad } from '../model/geometry'

import { fileAnnotationsFromEngine } from './annotations'
import { borderOf, parseDefaultAppearance, textOf } from './file-values'

import type { AnnotationFactsShape, PageAnnotationsShape } from './types'

/**
 * An annotation's facts: a printable Square over 10 10 50 50, object 10 + index, unless told
 * otherwise.
 */
const annot = (
  index: number,
  over: Omit<Partial<AnnotationFactsShape>, 'objectNumber'> & {
    objectNumber?: number | undefined
  } = {}
): AnnotationFactsShape => {
  const { objectNumber = 'objectNumber' in over ? undefined : 10 + index, ...rest } = over
  return {
    index,
    subtype: 'Square',
    rect: [10, 10, 50, 50],
    rectOk: true,
    flags: 4,
    hasAppearance: true,
    appearanceStates: [],
    ...rest,
    ...(objectNumber === undefined ? {} : { objectNumber, generation: 0 }),
  }
}

const page = (annotations: AnnotationFactsShape[]): PageAnnotationsShape => ({
  annotations,
  truncated: false,
})

const read = (annotations: AnnotationFactsShape[], pageIndex = 0) =>
  fileAnnotationsFromEngine(pageIndex, page(annotations))

describe('fileAnnotationsFromEngine', () => {
  it('lists annotations by the rule links are listed by, widgets and popups after the rest', () => {
    const listed = read([
      annot(0, { flags: 2 }), // hidden: listed
      annot(1, { subtype: 'Widget', flags: 32 }), // a widget: always listed, after the rest
      annot(2, { flags: 32 }), // no view: left out
      annot(3, { subtype: 'Popup' }), // a popup: last
      annot(4, { rectOk: false, rect: null }), // a /Rect that is not four numbers: listed
      annot(5, { subtype: 'Highlight', quads: [1, 2, 3] }), // bad quads: left out
      annot(6, { subtype: 'Redact', flags: 1 }), // invisible, a kind PDF.js does not know: left out
      annot(7, { flags: 1 }), // invisible, a kind PDF.js knows: listed
    ])
    expect(listed.map((a) => a.id)).toEqual(['10R', '14R', '17R', '11R', '13R'])
    // The bad /Rect is read as PDF.js reads it: all 0.
    expect(listed[1]!.rect).toEqual([0, 0, 0, 0])
  })

  it('gives an annotation written as a direct object the id of its page and place in /Annots', () => {
    const listed = read([annot(0), annot(1, { objectNumber: undefined })], 3)
    expect(listed.map((a) => a.id)).toEqual(['10R', 'p3i1'])
  })

  it('gives a generation other than 0 after the R', () => {
    expect(read([{ ...annot(0), generation: 2 }])[0]!.id).toBe('10R2')
  })

  it('converts colours of one, three and four components as PDF.js does, and five to black', () => {
    const colours = read([
      annot(0, { subtype: 'Link', color: [0.5] }),
      annot(1, { color: [1, 0, 0.2] }),
      annot(2, { color: [0, 1, 0, 0] }),
      annot(3, { color: [1, 0, 0, 0, 0] }),
      annot(4),
      annot(5, { color: [] }),
      annot(6, { subtype: 'Link' }),
    ]).map((a) => a.color)
    expect(colours).toEqual([
      [128, 128, 128],
      [255, 0, 51],
      [251, 49, 153],
      // PDF.js gives black for a colour of any other count, as for a Link with none.
      [0, 0, 0],
      // Markup with no /C, or an empty one, has none.
      undefined,
      undefined,
      [0, 0, 0],
    ])
  })

  it('reads the border width from /BS, else /Border, else 0', () => {
    const widths = read([
      annot(0, { borderStyle: { width: 3, style: 'S' } }),
      annot(1, { borderStyle: { width: null, style: null } }),
      annot(2, { border: [0, 0, 2] }),
      annot(3, { border: [] }),
      annot(4),
      // Wider than half the rect: taken as 1.
      annot(5, { borderStyle: { width: 30, style: null } }),
    ]).map((a) => a.border?.width)
    expect(widths).toEqual([3, 1, 2, 0, 0, 1])
  })

  it('reads the border style and dash as written, from /BS, else /Border', () => {
    const borders = read([
      annot(0, { borderStyle: { width: 2, style: 'D', dash: [3, 2] } }),
      // Dashed with no /D: the dash is left to the reader, so none is given.
      annot(1, { borderStyle: { width: 2, style: 'D' } }),
      // A /D under a solid style is kept as written.
      annot(2, { borderStyle: { width: 2, style: 'S', dash: [4] } }),
      annot(3, { borderStyle: { width: 2, style: 'B' } }),
      annot(4, { borderStyle: { width: 2, style: null } }),
      // A dash in /Border makes the border dashed; an empty one leaves it solid.
      annot(5, { border: [0, 0, 1], borderDash: [4, 2] }),
      annot(6, { border: [0, 0, 1], borderDash: [] }),
      annot(7, { border: [0, 0, 1] }),
      // A dash with an entry that is not a number is not given.
      annot(8, { borderStyle: { width: 2, style: 'D', dash: [3, null] } }),
    ]).map((a) => a.border)
    expect(borders).toEqual([
      { width: 2, style: 'D', dash: [3, 2] },
      { width: 2, style: 'D' },
      { width: 2, style: 'S', dash: [4] },
      { width: 2, style: 'B' },
      { width: 2 },
      { width: 1, style: 'D', dash: [4, 2] },
      { width: 1, dash: [] },
      { width: 1 },
      { width: 0, style: 'D' },
    ])
  })

  it('reads /IC as /C is read, on every kind', () => {
    const fills = read([
      annot(0, { interiorColor: [1, 0, 0] }),
      annot(1, { subtype: 'Line', line: [0, 0, 1, 1], interiorColor: [0.5] }),
      annot(2, { subtype: 'Redact', interiorColor: [0, 1, 0, 0] }),
      annot(3, { interiorColor: [] }),
      annot(4, { interiorColor: [1, 0] }),
      annot(5),
    ]).map((a) => a.interiorColor)
    expect(fills).toEqual([
      [255, 0, 0],
      [128, 128, 128],
      read([annot(0, { color: [0, 1, 0, 0] })])[0]!.color,
      undefined,
      undefined,
      undefined,
    ])
  })

  it('reads /CA on every kind as written, 1 when absent or not a number', () => {
    const opacities = read([
      annot(0, { opacity: 0.5 }),
      annot(1, { subtype: 'Text', opacity: 0.25 }),
      annot(2, { subtype: 'Ink', opacity: 0, inkLists: [[1, 2]] }),
      annot(3, { subtype: 'Line', line: [0, 0, 1, 1] }),
      annot(4, { opacity: null }),
      annot(5, { subtype: 'Link' }),
    ]).map((a) => a.opacity)
    expect(opacities).toEqual([0.5, 0.25, 0, 1, 1, 1])
  })

  it('keeps the /Rect of a note without an appearance, and gives it the icon PDF.js gives it', () => {
    const [bare, drawn] = read([
      annot(0, { subtype: 'Text', hasAppearance: false, rect: [10, 10, 40, 50] }),
      annot(1, { subtype: 'Text', icon: 'Comment' }),
    ])
    expect(bare).toMatchObject({ rect: [10, 10, 40, 50], icon: 'Note', author: '' })
    expect(drawn).toMatchObject({ rect: [10, 10, 50, 50], icon: 'NoIcon' })
  })

  describe('/QuadPoints', () => {
    // A run of text 100 by 20 turned 30 degrees about its bottom-left corner at 72 700.
    const turn = (u: number, v: number) => {
      const c = Math.cos(Math.PI / 6)
      const s = Math.sin(Math.PI / 6)
      return { x: 72 + u * c - v * s, y: 700 + u * s + v * c }
    }
    const turned: Quad = {
      p1: turn(0, 20),
      p2: turn(100, 20),
      p3: turn(0, 0),
      p4: turn(100, 0),
    }
    const flat = (...points: { x: number; y: number }[]) =>
      points.flatMap((p) => [p.x, p.y])

    it('keeps a turned quad as written, not its bounding box', () => {
      const { p1, p2, p3, p4 } = turned
      const [highlight] = read([
        annot(0, { subtype: 'Highlight', quads: flat(p1, p2, p3, p4) }),
      ])
      expect(highlight!.quads).toEqual([turned])
    })

    it("puts the corners in Quad's order whichever order the file writes them in", () => {
      const { p1, p2, p3, p4 } = turned
      const [roundTheEdge, bottomFirst] = read([
        annot(0, { subtype: 'Underline', quads: flat(p3, p4, p2, p1) }),
        annot(1, { subtype: 'StrikeOut', quads: flat(p3, p4, p1, p2) }),
      ])
      expect(roundTheEdge!.quads).toEqual([turned])
      expect(bottomFirst!.quads).toEqual([turned])
      expect(normaliseQuad(turned)).toEqual(turned)
    })

    it('keeps each of several quads, in 64-bit numbers', () => {
      const [squiggly] = read([
        annot(0, {
          subtype: 'Squiggly',
          quads: [
            72.1, 715.3, 400.7, 715.3, 72.1, 695.3, 400.7, 695.3, 1, 2, 3, 2, 1, 1, 3, 1,
          ],
        }),
      ])
      expect(squiggly!.quads).toEqual([
        {
          p1: { x: 72.1, y: 715.3 },
          p2: { x: 400.7, y: 715.3 },
          p3: { x: 72.1, y: 695.3 },
          p4: { x: 400.7, y: 695.3 },
        },
        {
          p1: { x: 1, y: 2 },
          p2: { x: 3, y: 2 },
          p3: { x: 1, y: 1 },
          p4: { x: 3, y: 1 },
        },
      ])
    })
  })

  it('reads /LE as written: names Inkbar does not know are kept, an absent one is not given', () => {
    const endings = read([
      annot(0, { subtype: 'Line', line: [0, 0, 9, 9], lineEndings: ['Slash', 'Wavy'] }),
      annot(1, {
        subtype: 'PolyLine',
        vertices: [0, 0, 9, 9],
        lineEndings: ['None', 'Slash'],
      }),
      annot(2, { subtype: 'Line', line: [0, 0, 9, 9] }),
    ]).map((a) => a.lineEndings)
    expect(endings).toEqual([['Slash', 'Wavy'], ['None', 'Slash'], undefined])
  })

  it('gives every annotation its contents, and markup its author, empty when absent', () => {
    const [link, square] = read([annot(0, { subtype: 'Link' }), annot(1)])
    expect(link).toMatchObject({ contents: '' })
    expect(link).not.toHaveProperty('author')
    expect(square).toMatchObject({ contents: '', author: '' })
  })

  it('says when the text the engine gave holds a language code the import drops', () => {
    const [plain, contents, author, bytes] = read([
      annot(0, { contents: 'Plain', author: 'Ann' }),
      annot(1, { contents: '\x1ben\x1bHello' }),
      annot(2, { author: '\x1bfr\x1bAnne' }),
      annot(3, { contents: { bytes: new Uint8Array([0x41]) } }),
    ])
    expect(plain!.written).not.toHaveProperty('textEscape')
    expect(contents).toMatchObject({ contents: 'Hello', written: { textEscape: true } })
    expect(author).toMatchObject({ author: 'Anne', written: { textEscape: true } })
    expect(bytes!.written).not.toHaveProperty('textEscape')
  })

  it('locks the text of one whose /Contents or /T held a language code, as the engine reports', () => {
    const square = (textEscapes?: string[]) =>
      annot(0, {
        contents: 'Hello',
        author: 'Anne',
        color: [1, 0, 0],
        keys: ['C', 'Contents', 'F', 'Rect', 'Subj', 'Subtype', 'T', 'Type'],
        ...(textEscapes ? { textEscapes } : {}),
      })
    const lockOf = (textEscapes?: string[]) =>
      fileLock(read([square(textEscapes)])[0]!, { cut: false, host: 'editable' })
    expect(lockOf()).toEqual({ locked: false, deletable: true, textLocked: false })
    const locked = {
      locked: true,
      reason: 'unsupported',
      deletable: true,
      textLocked: true,
    }
    expect(lockOf(['Contents'])).toEqual(locked)
    expect(lockOf(['T'])).toEqual(locked)
    expect(lockOf(['Contents', 'T', 'RC'])).toEqual(locked)
    // A subject is never written back, nor are rich text and its style without being removed.
    expect(lockOf(['Subj'])).toEqual({
      locked: false,
      deletable: true,
      textLocked: false,
    })
    expect(read([square(['Subj', 'DS'])])[0]!.written).not.toHaveProperty('textEscape')
  })

  it('locks a line whose /L is not four numbers, which it would read at the origin', () => {
    const line = (over: Partial<AnnotationFactsShape>) =>
      annot(0, {
        subtype: 'Line',
        color: [1, 0, 0],
        borderStyle: { width: 1, style: 'S' },
        keys: ['BS', 'C', 'F', 'L', 'Rect', 'Subtype', 'Type'],
        ...over,
      })
    const lockOf = (over: Partial<AnnotationFactsShape>) =>
      fileLock(read([line(over)])[0]!, { cut: false, host: 'editable' })
    expect(lockOf({ line: [12, 12, 48, 48] }).locked).toBe(false)
    for (const l of [[12, 12, 48], [12, 12, 48, 48, 50], [12, 12, null, 48], []])
      expect(lockOf({ line: l }), String(l)).toMatchObject({
        locked: true,
        reason: 'unsupported',
      })
    // No /L at all.
    expect(lockOf({ keys: ['BS', 'C', 'F', 'Rect', 'Subtype', 'Type'] }).locked).toBe(
      true
    )
  })

  it('locks a dashed border whose dash is empty or all 0', () => {
    const square = (dash: (number | null)[] | null) =>
      annot(0, {
        color: [1, 0, 0],
        borderStyle: { width: 1, style: 'D', dash },
        keys: ['BS', 'C', 'F', 'Rect', 'Subtype', 'Type'],
      })
    const lockOf = (dash: (number | null)[] | null) =>
      fileLock(read([square(dash)])[0]!, { cut: false, host: 'editable' })
    expect(lockOf([3]).locked).toBe(false)
    // Empty: read as dashed, with nothing the model can draw.
    expect(lockOf([])).toMatchObject({ locked: true, reason: 'unsupported' })
    // All 0: read as width 0, as other readers take it, where the file writes 1 (the border
    // rule's width test locked this before the dash test).
    expect(lockOf([0, 0])).toMatchObject({ locked: true, reason: 'unsupported' })
  })

  it('carries whether the appearance paints a form into what the lock rules read', () => {
    const [plain, forms] = read([
      annot(0, { appearanceBlend: ['Normal'] }),
      annot(1, { appearanceBlend: ['Normal'], appearanceForms: true }),
    ])
    expect(plain!.written).not.toHaveProperty('appearanceForms')
    expect(forms!.written).toMatchObject({
      appearanceBlend: ['Normal'],
      appearanceForms: true,
    })
  })

  it("carries a free text's stroke colour and appearance font into what the lock rules read", () => {
    const text = (index: number, over: Partial<AnnotationFactsShape>) =>
      annot(index, { subtype: 'FreeText', defaultAppearance: '/Helv 12 Tf', ...over })
    const [plain, stroked, mixed, embedded] = read([
      text(0, { appearanceText: { fontSize: 12, origin: [104, 644] } }),
      text(1, {
        appearanceText: { font: 'Helvetica' },
        appearanceStroke: { color: [0.816, 0, 0], rect: true },
      }),
      text(2, { appearanceStroke: { color: [0], mixed: true } }),
      text(3, { appearanceText: { font: 'ABCDEF+Calibri', fontEmbedded: true } }),
    ])
    for (const key of ['appearanceStroke', 'appearanceFont', 'appearanceFontEmbedded'])
      expect(plain!.written).not.toHaveProperty(key)
    expect(stroked!.written).toMatchObject({
      appearanceStroke: { color: [0.816, 0, 0], rect: true },
      appearanceFont: 'Helvetica',
    })
    // Where the appearance starts its first text, for the model's text offset.
    expect(plain!.written!.appearanceTextOrigin).toEqual([104, 644])
    expect(stroked!.written).not.toHaveProperty('appearanceTextOrigin')
    expect(stroked!.written!.appearanceStroke).not.toHaveProperty('mixed')
    expect(stroked!.written).not.toHaveProperty('appearanceFontEmbedded')
    expect(mixed!.written!.appearanceStroke).toEqual({ color: [0], mixed: true })
    expect(mixed!.written!.appearanceStroke).not.toHaveProperty('rect')
    expect(embedded!.written).toMatchObject({
      appearanceFont: 'ABCDEF+Calibri',
      appearanceFontEmbedded: true,
    })
  })

  it("reads a popup's text, dates and colour from its parent", () => {
    const [square, popup] = read([
      annot(0, {
        contents: 'Hello',
        author: 'Ann',
        created: 'D:2026',
        modified: 'D:2027',
        color: [1, 0, 0],
      }),
      annot(1, { subtype: 'Popup', parent: { objectNumber: 10, generation: 0 } }),
    ])
    expect(popup).toMatchObject({
      contents: 'Hello',
      author: 'Ann',
      created: 'D:2026',
      modified: 'D:2027',
      color: [255, 0, 0],
    })
    expect(square!.id).toBe('10R')
  })

  it("lists a popup its own flags hide when its parent's flags show it, as PDF.js does", () => {
    // Values from PDF.js 6.4.299 over the same dictionaries.
    const parentOf = (objectNumber: number) => ({ objectNumber, generation: 0 })
    const listed = read([
      annot(0, { contents: 'Hello', author: 'Ann', color: [1, 0, 0] }),
      annot(1, { subtype: 'Popup', flags: 32, parent: parentOf(10) }), // parent shown: listed
      annot(2, { subtype: 'Popup', flags: 32, parent: parentOf(30) }), // parent off the page: listed
      annot(3, { flags: 32 }), // no view
      annot(4, { subtype: 'Popup', flags: 32, parent: parentOf(13) }), // parent no view: left out
      annot(5, { flags: 1 }), // invisible: listed itself, as a kind PDF.js knows
      annot(6, { subtype: 'Popup', flags: 32, parent: parentOf(15) }), // parent invisible: left out
      annot(7, { subtype: 'Popup', flags: 32 }), // no parent: left out
    ])
    expect(listed.map((a) => a.id)).toEqual(['10R', '15R', '11R', '12R'])
    expect(listed[2]).toMatchObject({
      contents: 'Hello',
      author: 'Ann',
      color: [255, 0, 0],
    })
    // A parent off the page gives no text: the engine reports only the page's annotations.
    expect(listed[3]).toMatchObject({ contents: '', color: [0, 0, 0] })
  })

  it("takes a FreeText's /DA from the form when its own is empty", () => {
    const [freeText] = fileAnnotationsFromEngine(
      0,
      page([annot(0, { subtype: 'FreeText', defaultAppearance: '' })]),
      { defaultAppearance: '/Helv 9 Tf 0 0 1 rg', widgets: new Map() }
    )
    expect(freeText!.defaultAppearance).toEqual({
      fontName: 'Helv',
      fontSize: 9,
      color: [0, 0, 255],
    })
  })

  describe("a FreeText's size and colour", () => {
    const style = (over: Partial<AnnotationFactsShape>) =>
      read([
        annot(0, {
          subtype: 'FreeText',
          defaultAppearance: '/Helv 10 Tf 1 0 0 rg',
          ...over,
        }),
      ])[0]!.defaultAppearance

    it('takes the size and colour its appearance draws with over /DA', () => {
      expect(style({ appearanceText: { fontSize: 12, color: [0, 0, 1] } })).toEqual({
        fontName: 'Helv',
        fontSize: 12,
        color: [0, 0, 255],
      })
    })

    it('keeps /DA where the appearance gives no text style', () => {
      const expected = { fontName: 'Helv', fontSize: 10, color: [255, 0, 0] }
      expect(style({})).toEqual(expected)
      expect(style({ appearanceText: {} })).toEqual(expected)
    })

    it("keeps /DA's size when the appearance gives none, or one that is not above 0", () => {
      for (const fontSize of [undefined, 0, -3, Number.NaN, Infinity]) {
        expect(
          style({
            appearanceText: {
              ...(fontSize === undefined ? {} : { fontSize }),
              color: [0],
            },
          })
        ).toEqual({ fontName: 'Helv', fontSize: 10, color: [0, 0, 0] })
      }
    })

    it("keeps /DA's colour when the appearance gives none or an odd count", () => {
      for (const color of [undefined, [], [0, 1], [0, 1, 0, 1, 0], [0, Number.NaN, 0]]) {
        expect(
          style({
            appearanceText: { fontSize: 7, ...(color === undefined ? {} : { color }) },
          })
        ).toEqual({ fontName: 'Helv', fontSize: 7, color: [255, 0, 0] })
      }
    })

    it('reads a colour of 1 component as grey and of 4 as CMYK, as /C colours are', () => {
      const grey = style({ appearanceText: { color: [0.5] } })
      expect(grey!.color).toEqual(read([annot(0, { color: [0.5, 0.5, 0.5] })])[0]!.color)
      const cmyk = style({ appearanceText: { color: [0.2, 0.4, 0.6, 0.1] } })
      expect(cmyk!.color).toEqual(
        read([annot(0, { color: [0.2, 0.4, 0.6, 0.1] })])[0]!.color
      )
      expect(cmyk!.color).not.toEqual([255, 0, 0])
    })

    it('keeps /DA and the default size of 10 for an annotation with no appearance', () => {
      expect(
        style({
          hasAppearance: false,
          defaultAppearance: '/Helv 0 Tf',
          appearanceText: { fontSize: 12, color: [0, 0, 1] },
        })
      ).toEqual({ fontName: 'Helv', fontSize: 10, color: [0, 0, 0] })
    })

    it('leaves a widget as /DA gives it', () => {
      const [widget] = read([
        annot(0, {
          subtype: 'Widget',
          defaultAppearance: '/Helv 9 Tf 1 0 0 rg',
          appearanceText: { fontSize: 12, color: [0, 0, 1] },
        }),
      ])
      expect(widget!.defaultAppearance).toEqual({
        fontName: 'Helv',
        fontSize: 9,
        color: [255, 0, 0],
      })
    })
  })

  it("gives the box PDF.js draws for markup without an appearance: a squiggly's wave", () => {
    const [squiggly] = read([
      annot(0, {
        subtype: 'Squiggly',
        hasAppearance: false,
        rect: [72, 623, 400, 643],
        quads: [72, 643, 400, 643, 72, 623, 400, 623],
      }),
    ])
    expect(squiggly!.rect[1]).toBeCloseTo(616.333, 3)
    expect(squiggly!.rect[3]).toBeCloseTo(629.667, 3)
    expect(squiggly!.quads).toEqual([
      {
        p1: { x: 72, y: 643 },
        p2: { x: 400, y: 643 },
        p3: { x: 72, y: 623 },
        p4: { x: 400, y: 623 },
      },
    ])
  })

  it('gives a line without an appearance its rect grown by its border, as PDF.js draws it', () => {
    const [line] = read([
      annot(0, {
        subtype: 'Line',
        hasAppearance: false,
        rect: [72, 400, 400, 450],
        line: [400, 450, 72, 400],
        borderStyle: { width: 2, style: 'S' },
      }),
    ])
    expect(line).toMatchObject({
      rect: [70, 398, 402, 452],
      line: [72, 400, 400, 450],
    })
    expect(line).not.toHaveProperty('lineEndings')
  })

  it('takes the numbers the engine gives as they are: each the shortest decimal of its float', () => {
    const [ink] = read([
      annot(0, { subtype: 'Ink', opacity: 0.4, inkLists: [[1, 2, 3]] }),
    ])
    expect(ink).toMatchObject({ opacity: 0.4, inkLists: [[1, 2, 0]] })
  })
})

describe('borderOf', () => {
  const rect = [0, 0, 100, 100]
  const style = (
    width: number | null,
    s: string | null,
    dash?: (number | null)[] | null
  ) => ({
    borderStyle: { width, style: s, ...(dash === undefined ? {} : { dash }) },
  })

  it('keeps the width for a /BS /D PDF.js takes: empty, or numbers from 0 with one above 0', () => {
    expect(borderOf(style(2, 'D', [3, 2]), rect)).toEqual({ width: 2, style: 2 })
    expect(borderOf(style(2, 'S', []), rect)).toEqual({ width: 2, style: 1 })
    expect(borderOf(style(2, 'S', [0, 3]), rect)).toEqual({ width: 2, style: 1 })
  })

  it('gives width 0 for a /BS /D PDF.js refuses: negative, all zero, not a number, not a list', () => {
    for (const dash of [[-1, 2], [0, 0], [3, null], null])
      expect(borderOf(style(2, 'D', dash), rect)).toEqual({ width: 0, style: 2 })
  })

  it("reads /Border's dash as /BS /D, and a dash it takes makes the style dashed", () => {
    expect(borderOf({ border: [0, 0, 1], borderDash: [4, 2] }, rect)).toEqual({
      width: 1,
      style: 2,
    })
    expect(borderOf({ border: [0, 0, 1], borderDash: [] }, rect)).toEqual({
      width: 1,
      style: 2,
    })
    expect(borderOf({ border: [0, 0, 1], borderDash: [4, -2] }, rect)).toEqual({
      width: 0,
      style: 1,
    })
    expect(borderOf({ border: [0, 0, 1], borderDash: null }, rect)).toEqual({
      width: 0,
      style: 1,
    })
  })

  it('reads no dash from /Border when /BS is there', () => {
    expect(
      borderOf({ ...style(3, null), border: [0, 0, 1], borderDash: [-1] }, rect)
    ).toEqual({ width: 3, style: 1 })
  })
})

describe('textOf', () => {
  it('drops escape sequences, as PDF.js does', () => {
    expect(textOf('\x1benBob')).toBe('')
    expect(textOf('\x1ben\x1bBob')).toBe('Bob')
  })

  it('decodes bytes that are not text as PDF.js does: PDFDocEncoding when UTF-16 does not decode', () => {
    expect(textOf({ bytes: new Uint8Array([0xfe, 0xff, 0xd8, 0x00]) })).toBe('þÿØ\0')
    expect(textOf({ bytes: new Uint8Array([0x41, 0x80, 0x9f]) })).toBe('A•\x9f')
  })

  it('drops escape sequences from bytes before PDFDocEncoding, where 0x1b is a character too', () => {
    // PDF.js: "\033en\033Bob" followed by 0x80 is "Bob•".
    const bytes = new Uint8Array([0x1b, 0x65, 0x6e, 0x1b, 0x42, 0x6f, 0x62, 0x80])
    expect(textOf({ bytes })).toBe('Bob•')
  })
})

describe('parseDefaultAppearance', () => {
  it('reads the font, size and fill colour, outside q', () => {
    expect(parseDefaultAppearance('/Helv 12 Tf 0 0 1 rg')).toEqual({
      fontName: 'Helv',
      fontSize: 12,
      color: [0, 0, 255],
    })
    expect(parseDefaultAppearance('q 1 g Q /F#20a 0 Tf .5 g')).toEqual({
      fontName: 'F a',
      fontSize: 0,
      color: [128, 128, 128],
    })
    expect(parseDefaultAppearance('')).toEqual({
      fontName: '',
      fontSize: 0,
      color: [0, 0, 0],
    })
  })

  it('takes the arguments each operator PDF.js knows takes, so none reach the next', () => {
    // `cm` takes six: `g` then has none to borrow and is skipped.
    expect(parseDefaultAppearance('/Helv 12 Tf 1 2 3 4 5 6 cm g').color).toEqual([
      0, 0, 0,
    ])
    // An operator PDF.js does not know leaves its arguments to the next.
    expect(parseDefaultAppearance('/Helv 12 Tf 1 zz g').color).toEqual([255, 255, 255])
  })
})
