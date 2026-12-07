import { describe, expect, it } from 'vitest'

import { fontFromBaseName } from '../../reader/file-extras'

import {
  fileLock,
  plainRichText,
  SAFE_KEYS,
  strokedBorderColour,
  unsupportedBy,
} from './file-lock'

import type { Annotation } from './types'
import type { FileAnnotation, FileAnnotationWritten } from '../../reader/file'

const EDITABLE = { cut: false, host: 'editable' } as const

/** Keys every one of these writes. */
const BASE_KEYS = ['Type', 'Subtype', 'Rect', 'F', 'AP', 'C', 'Contents', 'T', 'M']

/** An ordinary annotation of `subtype` as a desktop editor writes it: editable. */
function ordinary(
  subtype: string,
  over: Partial<FileAnnotation> = {},
  written: Partial<FileAnnotationWritten> = {}
): FileAnnotation {
  const extra: Record<string, string[]> = {
    Highlight: ['QuadPoints'],
    Underline: ['QuadPoints'],
    StrikeOut: ['QuadPoints'],
    Squiggly: ['QuadPoints'],
    Text: ['Name'],
    FreeText: ['DA'],
    Square: ['BS'],
    Circle: ['BS'],
    Line: ['L', 'BS'],
    Polygon: ['Vertices', 'BS'],
    PolyLine: ['Vertices', 'BS'],
    Ink: ['InkList', 'BS'],
    Redact: ['QuadPoints'],
  }
  return {
    id: '12R',
    subtype,
    rect: [10, 10, 110, 60],
    hasAppearance: true,
    color: [255, 0, 0],
    opacity: 1,
    contents: 'A comment',
    author: 'Reviewer',
    border: { width: 1, style: 'S' },
    ...(subtype === 'Text' ? { icon: 'NoIcon' } : {}),
    ...(subtype === 'FreeText'
      ? { defaultAppearance: { fontSize: 12, fontName: 'Helv', color: [0, 0, 0] } }
      : {}),
    ...over,
    written: {
      keys: [...BASE_KEYS, ...(extra[subtype] ?? [])],
      flags: 4,
      geometryWhole: true,
      color: [1, 0, 0],
      appearance: 'stream',
      appearanceStates: [],
      ...(subtype === 'Text' ? { name: 'Comment' } : {}),
      ...(subtype === 'FreeText'
        ? {
            defaultAppearanceOperators: ['Tf', 'rg'],
            font: { fontFamily: 'Helvetica' },
            fontName: 'Helvetica',
          }
        : {}),
      ...(['Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Ink', 'FreeText'].includes(
        subtype
      )
        ? { borderWidth: 1 }
        : {}),
      ...written,
    },
  }
}

/** What a free text in each face has written: the `/DA` font's name, and the model's font. */
const BOLD = {
  fontName: 'Helvetica-Bold',
  font: { fontFamily: 'Helvetica', fontWeight: 'bold' },
} as const
const ITALIC = {
  fontName: 'Helvetica-Oblique',
  font: { fontFamily: 'Helvetica', fontStyle: 'italic' },
} as const
const BOLD_ITALIC = {
  fontName: 'Helvetica-BoldOblique',
  font: { fontFamily: 'Helvetica', fontWeight: 'bold', fontStyle: 'italic' },
} as const
const TIMES = { fontName: 'Times-Roman', font: { fontFamily: 'Times' } } as const
const TIMES_BOLD = {
  fontName: 'Times-Bold',
  font: { fontFamily: 'Times', fontWeight: 'bold' },
} as const
const TIMES_ITALIC = {
  fontName: 'Times-Italic',
  font: { fontFamily: 'Times', fontStyle: 'italic' },
} as const
const COURIER = { fontName: 'Courier', font: { fontFamily: 'Courier' } } as const
const COURIER_BOLD = {
  fontName: 'Courier-Bold',
  font: { fontFamily: 'Courier', fontWeight: 'bold' },
} as const

/** `a` with `keys` added to what its dictionary holds. */
function withKeys(a: FileAnnotation, ...keys: string[]): FileAnnotation {
  return { ...a, written: { ...a.written!, keys: [...a.written!.keys, ...keys] } }
}

const TYPES = [
  'Highlight',
  'Underline',
  'StrikeOut',
  'Squiggly',
  'Text',
  'FreeText',
  'Square',
  'Circle',
  'Line',
  'Polygon',
  'PolyLine',
  'Ink',
] as const

const UNLOCKED = { locked: false, deletable: true, textLocked: false }
const UNSUPPORTED = {
  locked: true,
  reason: 'unsupported',
  deletable: true,
  textLocked: true,
}
/** Locked for what a redraw would lose: its text may still change. */
const DRAWING = { ...UNSUPPORTED, textLocked: false }

describe('fileLock', () => {
  it.each(TYPES)('leaves an ordinary %s editable', (subtype) => {
    expect(fileLock(ordinary(subtype), EDITABLE)).toEqual(UNLOCKED)
  })

  it('keeps a Redact annotation that was not adopted as a mark locked, and deletable', () => {
    expect(fileLock(ordinary('Redact'), EDITABLE)).toEqual({
      locked: true,
      reason: 'mark',
      deletable: true,
      textLocked: true,
    })
  })

  describe('the rows of the table of reasons', () => {
    it('locks every annotation when the host says so, none deletable', () => {
      expect(fileLock(ordinary('Square'), { cut: false, host: 'locked' })).toEqual({
        locked: true,
        reason: 'host',
        deletable: false,
        textLocked: true,
      })
    })

    it('locks one whose page report was cut short, not deletable', () => {
      expect(fileLock(ordinary('Square'), { cut: true, host: 'editable' })).toEqual({
        locked: true,
        reason: 'cut',
        deletable: false,
        textLocked: true,
      })
    })

    it('locks one written inline in /Annots, not deletable', () => {
      expect(fileLock(ordinary('Square', {}, { direct: true }), EDITABLE)).toEqual({
        locked: true,
        reason: 'inline',
        deletable: false,
        textLocked: true,
      })
    })

    it('locks one with something Inkbar would lose, deletable, its text free to change', () => {
      expect(fileLock(withKeys(ordinary('Square'), 'BE'), EDITABLE)).toEqual(DRAWING)
    })

    it('locks a ReadOnly annotation fully: not deletable, text locked', () => {
      expect(fileLock(ordinary('Circle', {}, { flags: 68 }), EDITABLE)).toEqual({
        locked: true,
        reason: 'author',
        deletable: false,
        textLocked: true,
      })
    })

    it('lets a Locked annotation keep its place, but its text may change', () => {
      expect(fileLock(ordinary('Square', {}, { flags: 132 }), EDITABLE)).toEqual({
        locked: true,
        reason: 'author',
        deletable: false,
        textLocked: false,
      })
    })

    it('locks only the text of a LockedContents annotation', () => {
      expect(fileLock(ordinary('FreeText', {}, { flags: 516 }), EDITABLE)).toEqual({
        locked: false,
        reason: 'author',
        deletable: true,
        textLocked: true,
      })
      // The flags read unsigned: a high bit set does not hide them.
      expect(
        fileLock(ordinary('Square', {}, { flags: -2147483072 }), EDITABLE)
      ).toMatchObject({
        textLocked: true,
      })
    })

    it('takes the strictest answer when several reasons hold', () => {
      // Inline and LockedContents: the inline row forbids deleting it.
      expect(
        fileLock(ordinary('Square', {}, { direct: true, flags: 512 }), EDITABLE)
      ).toEqual({ locked: true, reason: 'inline', deletable: false, textLocked: true })
      // LockedContents, and a feature a redraw would lose: locked, its text too.
      expect(
        fileLock(withKeys(ordinary('Square', {}, { flags: 516 }), 'BE'), EDITABLE)
      ).toEqual({
        locked: true,
        reason: 'unsupported',
        deletable: true,
        textLocked: true,
      })
      // Locked, with formatted rich text: the text cannot change either.
      const rich = withKeys(
        ordinary('Square', {}, { flags: 128, richText: twoSpans }),
        'RC'
      )
      expect(fileLock(rich, EDITABLE)).toEqual({
        locked: true,
        reason: 'author',
        deletable: false,
        textLocked: true,
      })
    })

    it('locks an annotation the reader gave no dictionary facts for', () => {
      const { written: _, ...bare } = ordinary('Square')
      expect(fileLock(bare, EDITABLE)).toEqual(UNSUPPORTED)
    })
  })

  describe('keys', () => {
    it('locks a key no type lists, and vendor-prefixed private keys', () => {
      for (const key of ['InventedKey', 'XVWR_Order', 'XVWR:Name'])
        expect(unsupportedBy(withKeys(ordinary('Ink'), key)), key).toBe('key')
    })

    it('leaves /Rotate 0, and locks any other rotation or one that is not a number', () => {
      const rotated = (rotate?: number) =>
        withKeys(ordinary('Ink', {}, rotate === undefined ? {} : { rotate }), 'Rotate')
      expect(unsupportedBy(rotated(0))).toBe(undefined)
      for (const rotate of [90, 180, 270, 360, -90, 0.5])
        expect(unsupportedBy(rotated(rotate)), String(rotate)).toBe('rotate')
      expect(unsupportedBy(rotated())).toBe('rotate')
    })

    it('leaves /RT R, and locks a group or a reply type that is not a name', () => {
      const replying = (replyType?: string) =>
        withKeys(
          ordinary(
            'Text',
            { inReplyTo: '7R' },
            replyType === undefined ? {} : { replyType }
          ),
          'IRT',
          'RT'
        )
      expect(unsupportedBy(replying('R'))).toBe(undefined)
      expect(unsupportedBy(replying('Group'))).toBe('reply-type')
      expect(unsupportedBy(replying())).toBe('reply-type')
      expect(unsupportedBy(ordinary('Text', { inReplyTo: '7R' }))).toBe(undefined)
    })

    it.each([
      ['Line', 'Cap'],
      ['Square', 'Lang'],
      ['Square', 'AA'],
      ['Square', 'A'],
      ['Highlight', 'ExData'],
      ['Highlight', 'BS'],
      ['Text', 'BS'],
      ['Square', 'LE'],
      ['Highlight', 'IC'],
    ])('locks a %s with /%s, its text too', (subtype, key) => {
      const a = withKeys(ordinary(subtype), key)
      expect(unsupportedBy(a)).toBe('key')
      expect(fileLock(a, EDITABLE)).toEqual(UNSUPPORTED)
    })

    it.each([
      ['Square', 'BE'],
      ['Circle', 'BE'],
      ['Polygon', 'BE'],
      ['Line', 'Measure'],
      ['PolyLine', 'Measure'],
      ['Polygon', 'Measure'],
      ['Line', 'LL'],
      ['Line', 'LLE'],
      ['Line', 'LLO'],
      ['Line', 'CP'],
      ['Line', 'CO'],
      ['Square', 'OC'],
      ['Square', 'AF'],
      ['Square', 'ca'],
      ['Square', 'BM'],
      ['Square', 'PMD'],
      ['Ink', 'Path'],
      ['Polygon', 'Path'],
    ])('locks a %s with /%s, a feature its text leaves true', (subtype, key) => {
      const a = withKeys(ordinary(subtype), key)
      expect(unsupportedBy(a)).toBe('feature')
      expect(fileLock(a, EDITABLE)).toEqual(DRAWING)
    })

    it('locks the text of a free text with a feature, its text being its drawing', () => {
      expect(fileLock(withKeys(ordinary('FreeText'), 'BE'), EDITABLE)).toEqual(
        UNSUPPORTED
      )
    })

    it('leaves keys that are read in full or never written', () => {
      const common = [
        'NM',
        'P',
        'CreationDate',
        'Popup',
        'IRT',
        'Subj',
        'StructParent',
        'Border',
        'INKB_Gloss',
        'CA',
        'AS',
      ]
      for (const subtype of TYPES)
        expect(
          unsupportedBy(
            withKeys(ordinary(subtype, {}, { opacity: 1, border: [0, 0, 1] }), ...common)
          ),
          subtype
        ).toBe(undefined)
      expect(
        unsupportedBy(withKeys(ordinary('Text'), 'Open', 'State', 'StateModel'))
      ).toBe(undefined)
      expect(
        unsupportedBy(
          withKeys(ordinary('Square', {}, { interiorColor: [1, 1, 0.8] }), 'IC')
        )
      ).toBe(undefined)
    })

    it('lists every subtype it reads, each with the common keys', () => {
      expect(Object.keys(SAFE_KEYS).sort()).toEqual([...TYPES, 'Redact'].sort())
      for (const keys of Object.values(SAFE_KEYS))
        for (const key of ['Type', 'Subtype', 'Rect', 'AP', 'F', 'INKB_Gloss'])
          expect(keys.has(key)).toBe(true)
    })

    it('keeps the update’s own keys apart from the ones it never writes', () => {
      // A redaction mark’s /DA and /Q are not read: they lock.
      expect(SAFE_KEYS.Redact!.has('DA')).toBe(false)
      expect(SAFE_KEYS.Redact!.has('Q')).toBe(false)
      expect(SAFE_KEYS.Redact!.has('RO')).toBe(false)
    })

    it('locks one with more than 256 keys, whose facts came back cut', () => {
      expect(unsupportedBy(ordinary('Square', {}, { truncated: true }))).toBe('cut')
    })
  })

  describe('values', () => {
    it('locks a line ending Inkbar cannot draw, and /LE that is not two names', () => {
      const line = (lineEndings: (string | null)[] | undefined, lineEnding?: string) =>
        withKeys(
          ordinary(
            'Line',
            {},
            {
              ...(lineEndings ? { lineEndings } : {}),
              ...(lineEnding ? { lineEnding } : {}),
            }
          ),
          'LE'
        )
      expect(unsupportedBy(line(['None', 'OpenArrow']))).toBe(undefined)
      expect(unsupportedBy(line(['Wavy', 'None']))).toBe('line-endings')
      expect(unsupportedBy(line([null, 'None']))).toBe('line-endings')
      expect(unsupportedBy(line(['None']))).toBe('line-endings')
      expect(unsupportedBy(line(undefined, 'OpenArrow'))).toBe('line-endings')
      expect(unsupportedBy(line(undefined))).toBe('line-endings')
      const polyline = withKeys(
        ordinary('PolyLine', {}, { lineEndings: ['Butt', 'Bogus'] }),
        'LE'
      )
      expect(unsupportedBy(polyline)).toBe('line-endings')
      const callout = (lineEnding: string | undefined) =>
        withKeys(
          ordinary(
            'FreeText',
            { intent: 'FreeTextCallout' },
            {
              callout: [1, 2, 3, 4],
              ...(lineEnding ? { lineEnding } : { lineEndings: ['OpenArrow'] }),
            }
          ),
          'LE',
          'CL',
          'IT'
        )
      expect(unsupportedBy(callout('OpenArrow'))).toBe(undefined)
      expect(unsupportedBy(callout('Wavy'))).toBe('line-endings')
      expect(unsupportedBy(callout(undefined))).toBe('line-endings')
    })

    it('locks a border style other than solid or dashed', () => {
      for (const style of ['B', 'I', 'U'])
        expect(unsupportedBy(ordinary('Square', { border: { width: 1, style } }))).toBe(
          'border'
        )
      expect(
        unsupportedBy(ordinary('Square', { border: { width: 1, style: 'D', dash: [3] } }))
      ).toBe(undefined)
    })

    it('locks a border the import read as other than written: too wide, or a refused dash', () => {
      // Wider than half the rect: read as 1.
      expect(unsupportedBy(ordinary('Square', {}, { borderWidth: 24 }))).toBe('border')
      // A dash refused: read as 0.
      expect(
        unsupportedBy(
          ordinary('Square', { border: { width: 0, style: 'D' } }, { borderWidth: 2 })
        )
      ).toBe('border')
      // A /W that is not a number reads as the default, as other readers take it.
      expect(unsupportedBy(ordinary('Square', {}, { borderWidth: null }))).toBe(undefined)
      // A dash refused where /W is not written: read as 0, drawn as 1.
      expect(
        unsupportedBy(
          ordinary('Square', { border: { width: 0, style: 'D' } }, { borderWidth: null })
        )
      ).toBe('border')
    })

    it('locks a dashed border whose dash the model cannot hold: empty, all 0 or negative', () => {
      const dashed = (dash: number[]) =>
        ordinary('Square', { border: { width: 1, style: 'D', dash } })
      for (const dash of [[], [0], [0, 0], [3, -1]])
        expect(unsupportedBy(dashed(dash)), String(dash)).toBe('border')
      expect(unsupportedBy(dashed([3]))).toBe(undefined)
      expect(unsupportedBy(dashed([3, 0]))).toBe(undefined)
      // No dash given: ISO 32000's default, which the model takes.
      expect(
        unsupportedBy(ordinary('Square', { border: { width: 1, style: 'D' } }))
      ).toBe(undefined)
      // Of no width, it draws no dashes.
      expect(
        unsupportedBy(
          ordinary(
            'Square',
            { border: { width: 0, style: 'D', dash: [] } },
            { borderWidth: 0 }
          )
        )
      ).toBe(undefined)
    })

    it('leaves a shape with neither /BS nor /Border, which the import gives the default width', () => {
      const bare = (subtype: string) => {
        const a = ordinary(subtype, { border: { width: 0 } })
        const { borderWidth: _, ...written } = a.written!
        return {
          ...a,
          written: { ...written, keys: written.keys.filter((k) => k !== 'BS') },
        }
      }
      for (const subtype of ['Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Ink'])
        expect(unsupportedBy(bare(subtype)), subtype).toBe(undefined)
      // A free text with no border is one: the model holds it.
      expect(unsupportedBy(bare('FreeText'))).toBe(undefined)
      // Text markup draws no border.
      expect(unsupportedBy(ordinary('Highlight', { border: { width: 0 } }))).toBe(
        undefined
      )
    })

    it('locks corner radii in /Border, and a /Border shorter than three entries', () => {
      const bordered = (border: (number | null)[]) =>
        withKeys(ordinary('Square', {}, { border }), 'Border')
      expect(unsupportedBy(bordered([0, 0, 1]))).toBe(undefined)
      expect(unsupportedBy(bordered([4, 4, 1]))).toBe('border')
      expect(unsupportedBy(bordered([null, 0, 1]))).toBe('border')
      expect(unsupportedBy(bordered([0, 0]))).toBe('border')
    })

    it('locks opacity outside 0..1, or not a number', () => {
      // Its appearance set to that opacity, as a program writes it (see the alpha rule).
      const withOpacity = (opacity: number | null) =>
        withKeys(
          ordinary(
            'Square',
            {},
            {
              opacity,
              ...(opacity !== null ? { appearanceAlpha: { fill: [opacity] } } : {}),
            }
          ),
          'CA'
        )
      expect(unsupportedBy(withOpacity(0.5))).toBe(undefined)
      expect(unsupportedBy(withOpacity(1.5))).toBe('opacity')
      expect(unsupportedBy(withOpacity(-0.1))).toBe('opacity')
      expect(unsupportedBy(withOpacity(null))).toBe('opacity')
    })

    it('locks /C or /IC in CMYK, or of a count a reader refuses, and leaves grey', () => {
      expect(unsupportedBy(ordinary('Square', {}, { color: [0.5] }))).toBe(undefined)
      expect(
        unsupportedBy(withKeys(ordinary('Square', {}, { interiorColor: [0.5] }), 'IC'))
      ).toBe(undefined)
      for (const color of [[0, 0, 0, 1], [0, 1], [1, 0, null], [2, 0, 0], [1.5]])
        expect(unsupportedBy(ordinary('Square', {}, { color })), String(color)).toBe(
          'colour'
        )
      for (const interiorColor of [
        [0, 0, 0, 1],
        [0, 1],
      ])
        expect(
          unsupportedBy(withKeys(ordinary('Square', {}, { interiorColor }), 'IC')),
          String(interiorColor)
        ).toBe('colour')
      // No fill at all, written as an empty list, is one the model holds.
      expect(
        unsupportedBy(withKeys(ordinary('Square', {}, { interiorColor: [] }), 'IC'))
      ).toBe(undefined)
    })

    it('locks an annotation with no colour but a free text, whose /C is its background', () => {
      const bare = (subtype: string) => {
        const a = ordinary(subtype)
        const { color: _, ...written } = a.written!
        return {
          ...a,
          written: { ...written, keys: written.keys.filter((k) => k !== 'C') },
        }
      }
      expect(unsupportedBy(bare('Square'))).toBe('colour')
      expect(unsupportedBy(bare('Highlight'))).toBe('colour')
      expect(unsupportedBy(bare('FreeText'))).toBe(undefined)
      expect(unsupportedBy(ordinary('FreeText', {}, { color: [] }))).toBe(undefined)
    })

    it('locks a free text whose /DA holds what the model does not: a stroke colour and the rest', () => {
      for (const ops of [
        ['RG', 'rg', 'Tf'],
        ['G', 'rg', 'Tf'],
        ['k', 'Tf'],
        ['Tf', 'rg', 'Tc'],
        ['Tf', 'rg', 'TL'],
        ['q', 'Tf', 'rg', 'Q'],
        [],
      ])
        expect(
          unsupportedBy(ordinary('FreeText', {}, { defaultAppearanceOperators: ops })),
          ops.join(' ')
        ).toBe('default-appearance')
      for (const ops of [['Tf'], ['Tf', 'g'], ['rg', 'Tf']])
        expect(
          unsupportedBy(ordinary('FreeText', {}, { defaultAppearanceOperators: ops })),
          ops.join(' ')
        ).toBe(undefined)
    })

    describe('a bordered free text’s border colour', () => {
      const text = (
        width: number,
        color: [number, number, number] | undefined,
        ops = ['Tf', 'rg'],
        appearanceStroke?: FileAnnotationWritten['appearanceStroke']
      ) =>
        ordinary(
          'FreeText',
          {
            border: { width, style: 'S' },
            defaultAppearance: {
              fontSize: 12,
              fontName: 'Helv',
              ...(color ? { color } : {}),
            },
          },
          {
            borderWidth: width,
            defaultAppearanceOperators: ops,
            ...(appearanceStroke ? { appearanceStroke } : {}),
          }
        )

      it('locks one whose text is coloured and whose border colour nothing gives', () => {
        // A redraw would draw the border in the text's colour, whatever the file drew.
        expect(unsupportedBy(text(1, [255, 0, 0]))).toBe('border-colour')
        expect(fileLock(text(1, [255, 0, 0]), EDITABLE)).toEqual(UNSUPPORTED)
        expect(unsupportedBy(text(2, [0, 0, 128], ['Tf', 'g']))).toBe('border-colour')
        // No colour in /DA: the model's text colour is not black either.
        expect(unsupportedBy(text(1, undefined, ['Tf']))).toBe('border-colour')
        // Black text: the border a reader draws by default.
        expect(unsupportedBy(text(1, [0, 0, 0]))).toBe(undefined)
        // No border.
        expect(unsupportedBy(text(0, [255, 0, 0]))).toBe(undefined)
        // A stroke colour in /DA is the rule before.
        expect(unsupportedBy(text(1, [255, 0, 0], ['Tf', 'rg', 'RG']))).toBe(
          'default-appearance'
        )
        // Inkbar's own redraw writes /DA without a stroke colour, and its data holds the border's.
        expect(
          unsupportedBy(text(1, [255, 0, 0]), {
            restored: { type: 'freetext' } as Annotation,
          })
        ).toBe(undefined)
      })

      it('leaves one whose appearance strokes a rectangle, all in one colour, which is the border’s', () => {
        const red = [255, 0, 0] as [number, number, number]
        for (const color of [[0.816, 0, 0], [0, 0.3, 0.8], [0.5], [0], [1, 1, 1]]) {
          const stroked = text(1, red, ['Tf', 'rg'], { color, rect: true })
          expect(unsupportedBy(stroked), color.join(' ')).toBe(undefined)
          expect(fileLock(stroked, EDITABLE), color.join(' ')).toEqual(UNLOCKED)
          expect(strokedBorderColour(stroked), color.join(' ')).toEqual(color)
        }
        // Black text is let through whatever is stroked, and the colour is still read.
        expect(
          strokedBorderColour(
            text(1, [0, 0, 0], ['Tf', 'rg'], { color: [0.85, 0.1, 0.1], rect: true })
          )
        ).toEqual([0.85, 0.1, 0.1])
      })

      it('locks one whose first stroke is no rectangle: its colour may be an underline’s or a leader’s', () => {
        const red = [255, 0, 0] as [number, number, number]
        // One stroke, in one colour, that is not known to be the border.
        const stroked = text(1, red, ['Tf', 'rg'], { color: [0, 0.6, 0] })
        expect(unsupportedBy(stroked)).toBe('border-colour')
        expect(fileLock(stroked, EDITABLE)).toEqual(UNSUPPORTED)
        expect(strokedBorderColour(stroked)).toBe(undefined)
      })

      it('black text: locks one whose appearance strokes in a colour not taken as the border’s and not black', () => {
        const black = [0, 0, 0] as [number, number, number]
        // A callout whose leader line is stroked first, in the border's red: a redraw would
        // stroke line and border in black.
        const leader = text(1, black, ['Tf', 'rg'], { color: [1, 0, 0] })
        expect(unsupportedBy(leader)).toBe('border-colour')
        expect(fileLock(leader, EDITABLE)).toEqual(UNSUPPORTED)
        expect(strokedBorderColour(leader)).toBe(undefined)
        // Two colours, and one the model cannot hold.
        for (const stroke of [
          { color: [1, 0, 0], rect: true, mixed: true },
          { color: [0, 0, 0], mixed: true },
          { color: [0, 1, 1, 0], rect: true },
          { color: [0, 0, 0, 0.5] },
          { color: [0.01] },
        ] satisfies FileAnnotationWritten['appearanceStroke'][])
          expect(
            unsupportedBy(text(1, black, ['Tf', 'rg'], stroke)),
            JSON.stringify(stroke)
          ).toBe('border-colour')
        // Inkbar's own save, read back from its data, has the border's colour there.
        expect(
          unsupportedBy(leader, { restored: { type: 'freetext' } as Annotation })
        ).toBe(undefined)
      })

      it('black text: leaves one whose appearance strokes nothing, or only in black', () => {
        const black = [0, 0, 0] as [number, number, number]
        expect(unsupportedBy(text(1, black))).toBe(undefined)
        for (const stroke of [
          { color: [0] },
          { color: [0, 0, 0] },
          { color: [0.001, 0, 0.0015] },
          { color: [0, 0, 0], rect: true },
          // CMYK black, as `0 0 0 1 K` strokes: the model cannot hold it, and black draws it.
          { color: [0, 0, 0, 1], rect: true },
          { color: [0, 0, 0, 1] },
          { color: [0.2, 0.2, 0.2, 0.999] },
        ] satisfies FileAnnotationWritten['appearanceStroke'][]) {
          const stroked = text(1, black, ['Tf', 'rg'], stroke)
          expect(unsupportedBy(stroked), JSON.stringify(stroke)).toBe(undefined)
          expect(fileLock(stroked, EDITABLE), JSON.stringify(stroke)).toEqual(UNLOCKED)
        }
        // With no border there is nothing a redraw would stroke otherwise.
        expect(unsupportedBy(text(0, black, ['Tf', 'rg'], { color: [1, 0, 0] }))).toBe(
          undefined
        )
      })

      it('locks one with no border whose appearance strokes a rectangle: a redraw would draw none', () => {
        for (const color of [
          [0, 0, 0],
          [255, 0, 0],
        ] as [number, number, number][]) {
          const drawn = text(0, color, ['Tf', 'rg'], { color: [0, 0, 0], rect: true })
          expect(unsupportedBy(drawn)).toBe('border-colour')
          expect(fileLock(drawn, EDITABLE)).toEqual(UNSUPPORTED)
          expect(strokedBorderColour(drawn)).toBe(undefined)
          // Inkbar's own save, read back from its data, is drawn from that.
          expect(
            unsupportedBy(drawn, { restored: { type: 'freetext' } as Annotation })
          ).toBe(undefined)
        }
        // Nothing stroked, or a first stroke that is no rectangle (a callout's line, an
        // underline): no border is lost.
        expect(unsupportedBy(text(0, [255, 0, 0]))).toBe(undefined)
        expect(
          unsupportedBy(text(0, [255, 0, 0], ['Tf', 'rg'], { color: [0, 0, 1] }))
        ).toBe(undefined)
        expect(
          unsupportedBy(
            text(0, [255, 0, 0], ['Tf', 'rg'], { color: [0, 0, 1], mixed: true })
          )
        ).toBe(undefined)
      })

      it('locks one whose appearance strokes in two colours, or in one the model cannot hold', () => {
        const red = [255, 0, 0] as [number, number, number]
        const refused: FileAnnotationWritten['appearanceStroke'][] = [
          // A later stroke in another colour: which is the border's cannot be told.
          { color: [0.816, 0, 0], rect: true, mixed: true },
          // CMYK, and counts and values that are no grey or RGB colour.
          { color: [0, 1, 1, 0], rect: true },
          { color: [], rect: true },
          { color: [0.5, 0.5], rect: true },
          { color: [1.5, 0, 0], rect: true },
          { color: [-0.1], rect: true },
        ]
        for (const stroke of refused) {
          const stroked = text(1, red, ['Tf', 'rg'], stroke)
          expect(unsupportedBy(stroked), JSON.stringify(stroke)).toBe('border-colour')
          expect(fileLock(stroked, EDITABLE), JSON.stringify(stroke)).toEqual(UNSUPPORTED)
          expect(strokedBorderColour(stroked), JSON.stringify(stroke)).toBe(undefined)
        }
      })

      it('reads no border colour for a free text with no border, or any other type', () => {
        // A callout's line may be stroked where the box has no border.
        expect(
          strokedBorderColour(
            text(0, [255, 0, 0], ['Tf', 'rg'], { color: [0, 0, 1], rect: true })
          )
        ).toBe(undefined)
        expect(
          strokedBorderColour(
            ordinary('Square', {}, { appearanceStroke: { color: [0, 0, 1], rect: true } })
          )
        ).toBe(undefined)
        const { written: _, ...bare } = text(1, [255, 0, 0])
        expect(strokedBorderColour(bare)).toBe(undefined)
      })
    })

    describe('a free text’s /DA font', () => {
      /** A free text whose `/DA` names `fontName`, with the font the import gives the model. */
      const named = (fontName: string, known = false) => {
        const { font: _, fontName: __, ...written } = ordinary('FreeText').written!
        const font = fontFromBaseName(fontName, known)
        return {
          ...ordinary('FreeText'),
          written: { ...written, fontName, ...(font ? { font } : {}) },
        }
      }
      it('leaves one of the standard faces, by its exact name', () => {
        for (const name of [
          'Helv',
          'Helvetica',
          'Helvetica-Bold',
          'Helvetica-Oblique',
          'Helvetica-BoldOblique',
          'Times-Roman',
          'Times-Bold',
          'Times-Italic',
          'Times-BoldItalic',
          'TiRo',
          'Courier',
          'Courier-Bold',
          'Courier-Oblique',
          'Courier-BoldOblique',
          'Cour',
        ])
          expect(unsupportedBy(named(name)), name).toBe(undefined)
        // A resource name with no /BaseFont found is mapped the same way.
        expect(unsupportedBy(named('Helv', true))).toBe(undefined)
      })
      it('locks any other font, and a name that only starts as a standard one does', () => {
        for (const name of [
          'ABCDEF+Calibri',
          'Calibri',
          'HelveticaNeue-Light',
          'HelveticaNeue',
          'HelveticaRounded',
          'Helvetica-Light',
          'Helvetica-Narrow',
          'TimesTen-Roman',
          'Times-Phonetic',
          'CourierStd-Light',
          'ArialNarrow',
          'ArialMT',
          'TimesNewRomanPSMT',
          'ABCDEF+Helvetica',
          'F1',
        ]) {
          expect(unsupportedBy(named(name)), name).toBe('font')
          expect(fileLock(named(name), EDITABLE), name).toEqual(UNSUPPORTED)
        }
      })
      it('matches the name with its case', () => {
        for (const name of ['HELVETICA', 'helvetica', 'Times-roman', 'COURIER', 'helv'])
          expect(unsupportedBy(named(name)), name).toBe('font')
      })
      it('locks a free text with no base font, or a model that holds another face', () => {
        const { font: _, fontName: __, ...written } = ordinary('FreeText').written!
        const custom = { ...ordinary('FreeText'), written }
        expect(unsupportedBy(custom)).toBe('font')
        expect(fileLock(custom, EDITABLE)).toEqual(UNSUPPORTED)
        // The model's font without the name it came from.
        expect(
          unsupportedBy({
            ...custom,
            written: { ...written, font: { fontFamily: 'Helvetica' } },
          })
        ).toBe('font')
        // The name is bold and the model is not, or holds another family.
        expect(
          unsupportedBy(ordinary('FreeText', {}, { fontName: 'Helvetica-Bold' }))
        ).toBe('font')
        expect(unsupportedBy(ordinary('FreeText', {}, { font: TIMES.font }))).toBe('font')
        // Not a free text: the model's font is not drawn.
        expect(unsupportedBy(ordinary('Square'))).toBe(undefined)
      })
    })

    describe('the font a free text’s appearance shows its text in', () => {
      /** A free text in `face`, its appearance set in `appearanceFont`. */
      const drawn = (
        face: Pick<FileAnnotationWritten, 'font' | 'fontName'>,
        appearanceFont?: string,
        embedded = false
      ) =>
        ordinary(
          'FreeText',
          {},
          {
            ...face,
            ...(appearanceFont !== undefined ? { appearanceFont } : {}),
            ...(embedded ? { appearanceFontEmbedded: true as const } : {}),
          }
        )
      const HELVETICA = { fontName: 'Helvetica', font: { fontFamily: 'Helvetica' } }

      it('leaves one set in the face /DA names, by its exact /BaseFont', () => {
        for (const [face, name] of [
          [HELVETICA, 'Helvetica'],
          [{ fontName: 'Helv', font: { fontFamily: 'Helvetica' } }, 'Helvetica'],
          [BOLD, 'Helvetica-Bold'],
          [ITALIC, 'Helvetica-Oblique'],
          [BOLD_ITALIC, 'Helvetica-BoldOblique'],
          [TIMES, 'Times-Roman'],
          [TIMES_BOLD, 'Times-Bold'],
          [TIMES_ITALIC, 'Times-Italic'],
          [COURIER, 'Courier'],
          [COURIER_BOLD, 'Courier-Bold'],
        ] as const) {
          expect(unsupportedBy(drawn(face, name)), name).toBe(undefined)
          expect(fileLock(drawn(face, name), EDITABLE), name).toEqual(UNLOCKED)
        }
      })

      it('judges one whose appearance font is not named by /DA alone', () => {
        expect(unsupportedBy(drawn(HELVETICA))).toBe(undefined)
        expect(unsupportedBy(drawn(TIMES_BOLD))).toBe(undefined)
        expect(unsupportedBy(drawn({ fontName: 'Calibri' }))).toBe('font')
      })

      it('locks one set in another face than /DA names', () => {
        for (const [face, name] of [
          [HELVETICA, 'Helvetica-Bold'],
          [HELVETICA, 'Helvetica-Oblique'],
          [HELVETICA, 'Times-Roman'],
          [HELVETICA, 'Courier'],
          [BOLD, 'Helvetica'],
          [BOLD, 'Helvetica-BoldOblique'],
          [TIMES, 'Helvetica'],
          [TIMES_ITALIC, 'Times-Roman'],
          [COURIER_BOLD, 'Courier'],
        ] as const) {
          expect(unsupportedBy(drawn(face, name)), name).toBe('font')
          expect(fileLock(drawn(face, name), EDITABLE), name).toEqual(UNSUPPORTED)
        }
      })

      it('locks one set in a subset, a font that is not a standard face, or a resource name', () => {
        for (const name of [
          'ABCDEF+Helvetica',
          'HelveticaNeue',
          'Helvetica-Light',
          'ArialMT',
          'Arial',
          'Calibri',
          'helvetica',
          'HELVETICA',
          // A name programs give the font in /DR, not a /BaseFont.
          'Helv',
          'F1',
          '',
        ])
          expect(unsupportedBy(drawn(HELVETICA, name)), name).toBe('font')
        // The same when /DA names the font that way too: `Helv` there is a standard face, and
        // as a /BaseFont it is not.
        const helv = { fontName: 'Helv', font: { fontFamily: 'Helvetica' } }
        expect(unsupportedBy(drawn(helv))).toBe(undefined)
        expect(unsupportedBy(drawn(helv, 'Helvetica'))).toBe(undefined)
        expect(unsupportedBy(drawn(helv, 'Helv'))).toBe('font')
        expect(unsupportedBy(drawn(HELVETICA, 'Helv'))).toBe('font')
      })

      it('locks one whose appearance font is embedded, whatever its name', () => {
        expect(unsupportedBy(drawn(HELVETICA, 'Helvetica', true))).toBe('font')
        expect(unsupportedBy(drawn(HELVETICA, undefined, true))).toBe('font')
        expect(unsupportedBy(drawn(HELVETICA, 'ABCDEF+Helvetica', true))).toBe('font')
        expect(fileLock(drawn(HELVETICA, 'Helvetica', true), EDITABLE)).toEqual(
          UNSUPPORTED
        )
      })

      it('reads neither on any other type', () => {
        expect(
          unsupportedBy(
            ordinary(
              'Square',
              {},
              { appearanceFont: 'Calibri', appearanceFontEmbedded: true }
            )
          )
        ).toBe(undefined)
      })
    })

    it('locks a callout whose filled ending /IC would draw otherwise', () => {
      const callout = (lineEnding: string, ...keys: string[]) =>
        withKeys(
          ordinary(
            'FreeText',
            { intent: 'FreeTextCallout' },
            { callout: [1, 2, 3, 4], lineEnding, interiorColor: [0, 0, 0] }
          ),
          'LE',
          'CL',
          'IT',
          ...keys
        )
      expect(unsupportedBy(callout('OpenArrow'))).toBe(undefined)
      for (const ending of ['ClosedArrow', 'RClosedArrow', 'Circle', 'Square', 'Diamond'])
        expect(unsupportedBy(callout(ending)), ending).toBe('line-fill')
      // With /IC, the key ISO 32000 does not give a free text locks first.
      expect(unsupportedBy(callout('ClosedArrow', 'IC'))).toBe('key')
    })

    it('leaves a free text aligned as the import reads /Q, and locks any other /Q', () => {
      const aligned = (alignment: number | null) =>
        withKeys(ordinary('FreeText', {}, { alignment }), 'Q')
      for (const q of [0, 1, 2])
        expect(unsupportedBy(aligned(q)), String(q)).toBe(undefined)
      expect(unsupportedBy(aligned(3))).toBe('alignment')
      expect(unsupportedBy(aligned(-1))).toBe('alignment')
      expect(unsupportedBy(aligned(1.5))).toBe('alignment')
      expect(unsupportedBy(aligned(null))).toBe('alignment')
    })

    it('locks a callout line that is not four or six numbers, or without the callout intent', () => {
      const callout = (cl: (number | null)[], intent = 'FreeTextCallout') =>
        withKeys(ordinary('FreeText', { intent }, { callout: cl }), 'CL', 'IT')
      expect(unsupportedBy(callout([1, 2, 3, 4]))).toBe(undefined)
      expect(unsupportedBy(callout([1, 2, 3, 4, 5, 6]))).toBe(undefined)
      expect(unsupportedBy(callout([1, 2, 3]))).toBe('callout')
      expect(unsupportedBy(callout([1, 2, null, 4]))).toBe('callout')
      expect(unsupportedBy(callout([1, 2, 3, 4], 'FreeText'))).toBe('callout')
    })

    it('locks a free text’s /RD the import does not take', () => {
      const fringe = (rd: (number | null)[]) =>
        withKeys(ordinary('FreeText', {}, { fringe: rd }), 'RD')
      expect(unsupportedBy(fringe([0, 0, 0, 0]))).toBe(undefined)
      expect(unsupportedBy(fringe([10, 5, 10, 5]))).toBe(undefined)
      expect(unsupportedBy(fringe([-1, 0, 0, 0]))).toBe('fringe')
      expect(unsupportedBy(fringe([60, 0, 60, 0]))).toBe('fringe')
      expect(unsupportedBy(fringe([1, 1, 1]))).toBe('fringe')
    })

    it('leaves a square’s /RD of up to half its border, and locks a wider one', () => {
      const fringe = (rd: (number | null)[], width = 2) =>
        withKeys(
          ordinary(
            'Square',
            { border: { width, style: 'S' } },
            { fringe: rd, borderWidth: width }
          ),
          'RD'
        )
      expect(unsupportedBy(fringe([1, 1, 1, 1]))).toBe(undefined)
      expect(unsupportedBy(fringe([0, 0, 0, 0]))).toBe(undefined)
      expect(unsupportedBy(fringe([5, 5, 5, 5]))).toBe('fringe')
      expect(unsupportedBy(fringe([1, 1, 1, null]))).toBe('fringe')
      expect(unsupportedBy(fringe([1, 1, 1, 1], 0))).toBe('fringe')
    })

    it('locks an intent the model does not draw', () => {
      const intent = (subtype: string, it?: string) =>
        withKeys(ordinary(subtype, it === undefined ? {} : { intent: it }), 'IT')
      expect(unsupportedBy(intent('Line', 'LineArrow'))).toBe(undefined)
      expect(unsupportedBy(intent('FreeText', 'FreeTextTypeWriter'))).toBe(undefined)
      expect(unsupportedBy(intent('FreeText', 'FreeText'))).toBe(undefined)
      expect(unsupportedBy(intent('Line', 'LineDimension'))).toBe('intent')
      expect(unsupportedBy(intent('Polygon', 'PolygonCloud'))).toBe('intent')
      expect(unsupportedBy(intent('Polygon', 'PolygonDimension'))).toBe('intent')
      expect(unsupportedBy(intent('PolyLine', 'PolyLineDimension'))).toBe('intent')
      expect(unsupportedBy(intent('Highlight', 'Highlight'))).toBe('intent')
      // /IT that is not a name.
      expect(unsupportedBy(intent('Line'))).toBe('intent')
    })

    it('locks a line or polyline whose fill (/IC) differs from /C where an ending is filled', () => {
      const line = (
        subtype: string,
        interiorColor: [number, number, number],
        endings: string[]
      ) =>
        withKeys(
          ordinary(
            subtype,
            {
              interiorColor: interiorColor.map((n) => n * 255) as [
                number,
                number,
                number,
              ],
            },
            { interiorColor, lineEndings: endings }
          ),
          'IC',
          'LE'
        )
      expect(unsupportedBy(line('Line', [0, 0, 1], ['None', 'ClosedArrow']))).toBe(
        'line-fill'
      )
      expect(unsupportedBy(line('PolyLine', [0, 0, 1], ['Circle', 'None']))).toBe(
        'line-fill'
      )
      // The same colour as /C: nothing changes.
      expect(unsupportedBy(line('Line', [1, 0, 0], ['None', 'ClosedArrow']))).toBe(
        undefined
      )
      // No /IC, or an empty one, where an ending is filled: the author's drew it hollow.
      const hollow = withKeys(
        ordinary('Line', {}, { lineEndings: ['None', 'ClosedArrow'] }),
        'LE'
      )
      expect(unsupportedBy(hollow)).toBe('line-fill')
      expect(
        unsupportedBy(
          withKeys(
            ordinary('Line', {}, { lineEndings: ['Diamond', 'None'], interiorColor: [] }),
            'LE',
            'IC'
          )
        )
      ).toBe('line-fill')
      // No /IC and no filled ending: nothing to fill.
      expect(
        unsupportedBy(
          withKeys(ordinary('Line', {}, { lineEndings: ['OpenArrow', 'None'] }), 'LE')
        )
      ).toBe(undefined)
      // No ending is filled: /IC draws nothing.
      expect(unsupportedBy(line('Line', [0, 0, 1], ['OpenArrow', 'Butt']))).toBe(
        undefined
      )
      // Inkbar's data alone is no exemption: it must be shown to match first.
      const saved = line('Line', [0, 0, 1], ['None', 'ClosedArrow'])
      expect(
        unsupportedBy({ ...saved, written: { ...saved.written!, savedData: true } })
      ).toBe('line-fill')
    })

    it('locks contents or author the reader could only give as bytes', () => {
      expect(unsupportedBy(ordinary('Square', {}, { contentsBytes: true }))).toBe('text')
      expect(unsupportedBy(ordinary('Square', {}, { authorBytes: true }))).toBe('text')
    })

    it('locks contents or author holding a language code, text and all', () => {
      const escaped = ordinary('Square', {}, { textEscape: true })
      expect(unsupportedBy(escaped)).toBe('text')
      expect(fileLock(escaped, EDITABLE)).toEqual({
        locked: true,
        reason: 'unsupported',
        deletable: true,
        textLocked: true,
      })
    })

    it('locks an appearance written as a set of states, a set of one included, and none', () => {
      const states = (names: string[], selected?: string) =>
        ordinary(
          'Square',
          {},
          {
            appearance: 'states',
            appearanceStates: names,
            ...(selected === undefined ? {} : { appearanceState: selected }),
          }
        )
      expect(unsupportedBy(states(['Off', 'On'], 'On'))).toBe('appearance')
      // One state that /AS selects: the engine reports no opacities or blend modes for it.
      expect(unsupportedBy(states(['On'], 'On'))).toBe('appearance')
      expect(unsupportedBy(states(['On']))).toBe('appearance')
      expect(unsupportedBy(states(['On'], 'Off'))).toBe('appearance')
      const { appearance: _, ...rest } = ordinary('Square').written!
      expect(unsupportedBy({ ...ordinary('Square'), written: rest })).toBe('appearance')
    })

    it('locks geometry the import could not read whole', () => {
      expect(unsupportedBy(ordinary('Ink', {}, { geometryWhole: false }))).toBe(
        'geometry'
      )
    })

    it('locks a note whose /Name is not an icon Inkbar draws', () => {
      for (const name of [
        'Comment',
        'Note',
        'Help',
        'Insert',
        'Key',
        'NewParagraph',
        'Paragraph',
      ])
        expect(unsupportedBy(ordinary('Text', {}, { name })), name).toBe(undefined)
      expect(unsupportedBy(ordinary('Text', {}, { name: 'Has space' }))).toBe('icon')
      expect(unsupportedBy(ordinary('Text', {}, { name: 'Star' }))).toBe('icon')
      expect(unsupportedBy(ordinary('Text', {}, { name: 'Check' }))).toBe('icon')
      const { name: _, ...rest } = ordinary('Text').written!
      expect(unsupportedBy({ ...ordinary('Text'), written: rest })).toBe('icon')
    })

    describe('rich text', () => {
      const rich = (
        richText: string | undefined,
        subtype = 'Square',
        ...keys: string[]
      ) =>
        withKeys(
          ordinary(
            subtype,
            { contents: 'Box around the figure' },
            richText ? { richText } : {}
          ),
          'RC',
          ...keys
        )
      it('leaves plain rich text, which a redraw removes', () => {
        expect(unsupportedBy(rich(acrobatBody))).toBe(undefined)
        expect(unsupportedBy(rich(acrobatBody, 'FreeText'))).toBe(undefined)
      })
      it('locks formatted rich text, and rich text it could not read', () => {
        expect(unsupportedBy(rich(twoSpans))).toBe('rich-text')
        expect(unsupportedBy(rich(undefined))).toBe('rich-text')
      })
      it('reads a later declaration over an earlier one, in rich text as CSS does', () => {
        const styled = (style: string) =>
          rich(`<body style="${style}"><p>Box around the figure</p></body>`, 'FreeText')
        expect(unsupportedBy(styled('font: 12pt Helvetica; font-size: 14pt'))).toBe(
          'rich-text'
        )
        expect(unsupportedBy(styled('font-size: 14pt; font: 12pt Helvetica'))).toBe(
          undefined
        )
      })

      describe('a free text’s family, weight and slant', () => {
        const styled = (style: string, face: Partial<FileAnnotationWritten> = {}) =>
          withKeys(
            ordinary(
              'FreeText',
              { contents: 'Box around the figure' },
              {
                ...face,
                richText: `<body style="${style}"><p>Box around the figure</p></body>`,
              }
            ),
            'RC'
          )
        const family = (name: string, face?: Partial<FileAnnotationWritten>) =>
          styled(`font-family:${name}`, face)
        it('leaves a family that is exactly a name of the model’s face', () => {
          for (const name of [
            'Helvetica',
            "'Helvetica'",
            'HELVETICA',
            'Arial',
            'ArialMT',
            'Helv',
            'Helvetica, sans-serif',
            "'Helvetica', Arial, sans-serif",
          ])
            expect(unsupportedBy(family(name)), name).toBe(undefined)
          for (const name of ['Times New Roman', "'Times  New Roman', serif", 'Times'])
            expect(unsupportedBy(family(name, TIMES)), name).toBe(undefined)
          for (const name of ['Courier New', 'Courier', 'CourierNewPSMT, monospace'])
            expect(unsupportedBy(family(name, COURIER)), name).toBe(undefined)
        })
        it('locks a family that is not on the list, whatever it starts with', () => {
          for (const name of [
            'Helvetica BoldOblique',
            'Helvetica BoldItalic',
            'Helvetica ExtraBlack',
            'Helvetica Bold-Italic',
            'Helvetica Bold',
            'Helvetica Oblique',
            'Helvetica Light',
            'Helvetica-Light',
            'Helvetica-Narrow',
            'Helvetica Neue',
            'HelveticaNeue',
            'Arial Narrow',
            'sans-serif',
            'serif',
            'monospace',
            'Calibri',
            'Calibri, Helvetica',
            "'Helvetica",
            "&quot;Helvetica'",
          ])
            expect(unsupportedBy(family(name)), name).toBe('rich-text')
          // On the list, and another family than the model’s.
          expect(unsupportedBy(family('Times New Roman'))).toBe('rich-text')
          expect(unsupportedBy(family('Courier New'))).toBe('rich-text')
          expect(unsupportedBy(family('Helvetica', TIMES))).toBe('rich-text')
        })
        it('reads a weight or slant from a face’s exact name', () => {
          expect(unsupportedBy(family('Helvetica-Bold'))).toBe('rich-text')
          expect(unsupportedBy(family('Helvetica-Bold', BOLD))).toBe(undefined)
          expect(unsupportedBy(family('Arial-BoldMT', BOLD))).toBe(undefined)
          expect(unsupportedBy(family('Helvetica-Oblique'))).toBe('rich-text')
          expect(unsupportedBy(family('Helvetica-BoldOblique', BOLD_ITALIC))).toBe(
            undefined
          )
          expect(unsupportedBy(family('Helvetica-BoldOblique', BOLD))).toBe('rich-text')
          expect(unsupportedBy(family('TimesNewRomanPS-ItalicMT', TIMES_ITALIC))).toBe(
            undefined
          )
          expect(unsupportedBy(family('CourierNewPS-BoldMT', COURIER_BOLD))).toBe(
            undefined
          )
          // A regular name does not pass for a bold model.
          expect(unsupportedBy(family('Helvetica', BOLD))).toBe('rich-text')
        })
        it('reads a weight or slant from font-weight and font-style, and no other value', () => {
          expect(unsupportedBy(styled('font-family:Helvetica;font-weight:bold'))).toBe(
            'rich-text'
          )
          for (const weight of ['bold', '700'])
            expect(
              unsupportedBy(styled(`font-family:Helvetica;font-weight:${weight}`, BOLD)),
              weight
            ).toBe(undefined)
          for (const weight of ['normal', '400'])
            expect(
              unsupportedBy(styled(`font-family:Helvetica;font-weight:${weight}`)),
              weight
            ).toBe(undefined)
          for (const weight of ['600', '500', '300', 'bolder', 'lighter', '900', '1000'])
            for (const face of [undefined, BOLD])
              expect(
                unsupportedBy(
                  styled(`font-family:Helvetica;font-weight:${weight}`, face)
                ),
                weight
              ).toBe('rich-text')
          const italic = ITALIC
          for (const slant of ['italic', 'oblique']) {
            expect(
              unsupportedBy(styled(`font-family:Helvetica;font-style:${slant}`, italic)),
              slant
            ).toBe(undefined)
            expect(
              unsupportedBy(styled(`font-family:Helvetica;font-style:${slant}`)),
              slant
            ).toBe('rich-text')
          }
          expect(
            unsupportedBy(
              styled('font-family:Helvetica;font-style:oblique 10deg', italic)
            )
          ).toBe('rich-text')
          // With no family, a weight or slant is still held against the model’s.
          expect(unsupportedBy(styled('font-weight:bold'))).toBe('rich-text')
          expect(unsupportedBy(styled('font-weight:bold', BOLD))).toBe(undefined)
          expect(unsupportedBy(styled('font-weight:normal', BOLD))).toBe('rich-text')
          expect(unsupportedBy(styled('font-style:italic'))).toBe('rich-text')
        })
        it('takes the stricter reading when a face’s name and a declaration disagree', () => {
          const bold = styled('font-family:Helvetica-Bold;font-weight:normal', BOLD)
          expect(unsupportedBy(bold)).toBe(undefined)
          expect(
            unsupportedBy(styled('font-family:Helvetica-Bold;font-weight:normal'))
          ).toBe('rich-text')
          expect(
            unsupportedBy(styled('font-family:Helvetica-Oblique;font-style:normal'))
          ).toBe('rich-text')
        })
        it('reads the font shorthand only as style, weight, size and family, in that order', () => {
          expect(unsupportedBy(styled('font: 12pt Helvetica'))).toBe(undefined)
          expect(unsupportedBy(styled('font: 12pt Helvetica, sans-serif'))).toBe(
            undefined
          )
          expect(unsupportedBy(styled('font: normal 12pt Helvetica'))).toBe(undefined)
          expect(unsupportedBy(styled('font: bold 12pt Helvetica', BOLD))).toBe(undefined)
          expect(unsupportedBy(styled('font: 700 12pt Helvetica', BOLD))).toBe(undefined)
          expect(unsupportedBy(styled('font: bold 12pt Helvetica'))).toBe('rich-text')
          expect(
            unsupportedBy(styled('font: italic bold 12pt Helvetica', BOLD_ITALIC))
          ).toBe(undefined)
          for (const style of [
            'font: Helvetica',
            'font: 12pt',
            'font: small-caps 12pt Helvetica',
            'font: condensed 12pt Helvetica',
            'font: 12pt/14pt Helvetica',
            'font: 12pt / 14pt Helvetica',
            'font: caption',
            'font: 600 12pt Helvetica',
            'font: bolder 12pt Helvetica',
            'font: 12em Helvetica',
            'font: 1.2.3pt Helvetica',
            'font-family: Times; font: Helvetica',
            'font-weight: bold; font: 12pt Helvetica',
            'font-style: italic; font: 12pt Helvetica',
          ])
            for (const face of [undefined, BOLD])
              expect(unsupportedBy(styled(style, face)), style).toBe('rich-text')
        })
        it('locks a size that is not a number', () => {
          expect(unsupportedBy(styled('font-size: 1.2.3pt'))).toBe('rich-text')
          expect(unsupportedBy(styled('font-size: .'))).toBe('rich-text')
          expect(unsupportedBy(styled('font-size: 12.00pt'))).toBe(undefined)
        })
        it('keeps bold and italic rich text locked on any other type', () => {
          const square = (style: string) =>
            rich(`<body style="${style}"><p>Box around the figure</p></body>`)
          expect(unsupportedBy(square('font-weight:bold'))).toBe('rich-text')
          expect(unsupportedBy(square('font-style:italic'))).toBe('rich-text')
          expect(unsupportedBy(square('font: bold 12pt Helvetica'))).toBe('rich-text')
          // Words after the size are not read as a family.
          for (const style of [
            'font: 12pt bold Helvetica',
            'font: 12pt italic Helvetica',
            'font: 12pt small-caps Helvetica',
            'font: 12pt 14pt Helvetica',
            'font: 12pt normal Helvetica',
            'font: 12pt/14pt Helvetica',
            'font: Helvetica',
            'font: caption',
          ])
            expect(unsupportedBy(square(style)), style).toBe('rich-text')
          expect(unsupportedBy(square('font: 12pt Calibri'))).toBe(undefined)
          // A size with no unit, in the shorthand or the longhand.
          for (const style of [
            'font: 100 Helvetica',
            'font-size: 12',
            'font-family: Arial,',
          ])
            expect(unsupportedBy(square(style)), style).toBe('rich-text')
          expect(
            plainRichText('<body style="font-weight:bold"><p>a</p></body>', 'a')
          ).toBe(false)
        })
      })

      it('locks a free text whose plain rich text is in a font or size the model is not', () => {
        const styled = (style: string) =>
          rich(`<body style="${style}"><p>Box around the figure</p></body>`, 'FreeText')
        expect(
          unsupportedBy(styled('font-family:Helvetica,sans-serif;font-size:12pt'))
        ).toBe(undefined)
        expect(unsupportedBy(styled("font-family:'Helvetica'"))).toBe(undefined)
        expect(unsupportedBy(styled('font-family:Times New Roman'))).toBe('rich-text')
        expect(unsupportedBy(styled('font-size:14pt'))).toBe('rich-text')
        expect(unsupportedBy(styled('font-size:12px'))).toBe('rich-text')
        // Not a free text: rich text values are not drawn on the page.
        const note = withKeys(
          ordinary(
            'Square',
            { contents: 'Box around the figure' },
            {
              richText:
                '<body style="font-family:Times;font-size:20pt"><p>Box around the figure</p></body>',
            }
          ),
          'RC'
        )
        expect(unsupportedBy(note)).toBe(undefined)
        // The model's font, from /DA: Times bold, which the style must match.
        const times = withKeys(
          ordinary(
            'FreeText',
            { contents: 'Box around the figure' },
            {
              ...TIMES_BOLD,
              richText:
                '<body style="font-family:Times-Bold"><p>Box around the figure</p></body>',
            }
          ),
          'RC'
        )
        expect(unsupportedBy(times)).toBe(undefined)
      })
    })

    describe('a free text’s /DS', () => {
      const styled = (defaultStyle?: string, face: Partial<FileAnnotationWritten> = {}) =>
        withKeys(
          ordinary(
            'FreeText',
            {},
            { ...(defaultStyle === undefined ? {} : { defaultStyle }), ...face }
          ),
          'DS'
        )
      it('reads a later declaration over an earlier one, in /DS as CSS does', () => {
        expect(unsupportedBy(styled('font: 12pt Helvetica; font-size: 14pt'))).toBe(
          'default-style'
        )
        expect(unsupportedBy(styled('font-size: 14pt; font: 12pt Helvetica'))).toBe(
          undefined
        )
        expect(unsupportedBy(styled('font-family: Helvetica Bold'))).toBe('default-style')
      })
      it('leaves a plain default style in the model’s font and size, the shorthand read', () => {
        expect(
          unsupportedBy(
            styled('font: 12.0pt Helvetica,sans-serif; text-align:left; color:#000000')
          )
        ).toBe(undefined)
        expect(unsupportedBy(styled('font-family: Helvetica; font-size: 12pt'))).toBe(
          undefined
        )
      })
      it('leaves a family that is exactly a name of the model’s face', () => {
        for (const name of ['Helvetica', "'Helvetica'", 'Arial', 'Helvetica, sans-serif'])
          expect(unsupportedBy(styled(`font-family: ${name}`)), name).toBe(undefined)
        expect(unsupportedBy(styled('font-family: Times New Roman', TIMES))).toBe(
          undefined
        )
        expect(unsupportedBy(styled('font-family: Courier New', COURIER))).toBe(undefined)
        expect(unsupportedBy(styled('font-family: Helvetica-Bold', BOLD))).toBe(undefined)
        expect(unsupportedBy(styled('font: bold 12pt Helvetica', BOLD))).toBe(undefined)
        expect(unsupportedBy(styled('font: 12pt Helvetica'))).toBe(undefined)
      })
      it('locks a family that is not on the list, or is another face than the model’s', () => {
        for (const name of [
          'Helvetica BoldOblique',
          'Helvetica BoldItalic',
          'Helvetica ExtraBlack',
          'Helvetica Bold-Italic',
          'Helvetica-Light',
          'Helvetica-Narrow',
          'Helvetica Neue',
          'Arial Narrow',
          'sans-serif',
          'Calibri',
          'Helvetica-Bold',
          'Times New Roman',
        ])
          expect(unsupportedBy(styled(`font-family: ${name}`)), name).toBe(
            'default-style'
          )
        expect(unsupportedBy(styled('font-family: Helvetica; font-weight: 600'))).toBe(
          'default-style'
        )
        expect(
          unsupportedBy(styled('font-family: Helvetica; font-weight: 600', BOLD))
        ).toBe('default-style')
      })
      it('locks bold, italic, centred, another face or size, and one it could not read', () => {
        for (const ds of [
          'font: bold 12pt Helvetica',
          'font: italic 12pt Helvetica',
          'font-weight: bold',
          'font-style: italic',
          'text-align:center',
          'font: 12pt Times',
          'font: 14pt Helvetica',
          'font: Helvetica',
          'font: Times 12pt',
          'font: 12pt/14pt Helvetica',
          'font: small-caps 12pt Helvetica',
          'font: caption',
          'font-family: Times; font: Helvetica',
          'line-height: 14pt',
          'nonsense',
        ])
          expect(unsupportedBy(styled(ds)), ds).toBe('default-style')
        expect(unsupportedBy(styled())).toBe('default-style')
      })
      it('reads a shorthand that gives the family before the size, as a desktop editor writes it', () => {
        const editor = 'font: Helvetica,sans-serif 12.0pt; text-align:left; color:#1A1A80'
        expect(unsupportedBy(styled(editor))).toBe(undefined)
        expect(unsupportedBy(styled('font: Helvetica 12pt'))).toBe(undefined)
        expect(unsupportedBy(styled('font: bold Helvetica 12pt', BOLD))).toBe(undefined)
        expect(unsupportedBy(styled('font: Times New Roman 12pt', TIMES))).toBe(undefined)
        // Against a model in another size or family.
        expect(
          unsupportedBy(
            withKeys(
              ordinary(
                'FreeText',
                {
                  defaultAppearance: { fontSize: 14, fontName: 'Helv', color: [0, 0, 0] },
                },
                { defaultStyle: editor }
              ),
              'DS'
            )
          )
        ).toBe('default-style')
        expect(unsupportedBy(styled(editor, TIMES))).toBe('default-style')
        for (const ds of [
          'font: Helvetica,sans-serif 12.0pt junk',
          'font: Helvetica,sans-serif 12.0pt 12pt',
          'font: Helvetica 12',
          'font: Helvetica bold 12pt',
          'font: Helvetica small-caps 12pt',
          'font: Helvetica condensed 12pt',
          'font: Helvetica 12pt/14pt',
          'font: Helvetica / 12pt',
          'font: Helvetica 1.2.3pt',
          'font: Helvetica 12em',
          'font: Helvetica 12px',
          'font: Helvetica,sans-serif 16px',
          'font: 100 Helvetica',
          'font: 12 Helvetica',
        ])
          expect(unsupportedBy(styled(ds)), ds).toBe('default-style')
      })
      it('locks a size with no unit, and a family list with an empty entry or a stray quote', () => {
        for (const ds of [
          'font-size: 12',
          'font-family: Helvetica,',
          'font-family: Helvetica,,sans-serif',
          'font-family: ,Helvetica',
          "font-family: 'Helvetica, sans-serif",
          'font-family: Helvetica, "sans-serif',
          "font-family: Helvetica, sans'serif",
        ])
          expect(unsupportedBy(styled(ds)), ds).toBe('default-style')
        expect(unsupportedBy(styled('font-size: 12pt'))).toBe(undefined)
        expect(unsupportedBy(styled('font-family: "Helvetica", sans-serif'))).toBe(
          undefined
        )
      })
    })
  })

  describe('what the appearance draws with', () => {
    it('locks a blend mode Inkbar does not draw with, but text markup’s Multiply', () => {
      const blended = (subtype: string, ...appearanceBlend: string[]) =>
        ordinary(subtype, {}, { appearanceBlend })
      expect(unsupportedBy(blended('Square', 'Normal'))).toBe(undefined)
      expect(unsupportedBy(blended('Square', 'Compatible', 'Normal'))).toBe(undefined)
      expect(unsupportedBy(blended('Square', 'Screen'))).toBe('blend')
      // Text markup drawn with Multiply, as most programs draw a highlight: Inkbar redraws it with
      // Multiply, at any opacity.
      const markup = ['Highlight', 'Underline', 'StrikeOut', 'Squiggly']
      for (const subtype of markup) {
        expect(unsupportedBy(blended(subtype, 'Multiply')), subtype).toBe(undefined)
        expect(unsupportedBy(blended(subtype, 'Normal', 'Multiply')), subtype).toBe(
          undefined
        )
        expect(fileLock(blended(subtype, 'Multiply'), EDITABLE), subtype).toEqual(
          UNLOCKED
        )
        expect(unsupportedBy(blended(subtype, 'Screen')), subtype).toBe('blend')
      }
      expect(
        unsupportedBy(
          withKeys(
            ordinary('Highlight', {}, { appearanceBlend: ['Multiply'], opacity: 1 }),
            'CA'
          )
        )
      ).toBe(undefined)
      // Any other type keeps it locked.
      for (const subtype of TYPES.filter((t) => !markup.includes(t)))
        expect(unsupportedBy(blended(subtype, 'Multiply')), subtype).toBe('blend')
    })

    it('judges an appearance that paints a form by the graphics states reported for it', () => {
      const markup = ['Highlight', 'Underline', 'StrikeOut', 'Squiggly']
      const formed = (subtype: string, written: Partial<FileAnnotationWritten> = {}) =>
        ordinary(subtype, {}, { appearanceForms: true, ...written })
      for (const subtype of TYPES) {
        // A form alone locks nothing: what its graphics states set is reported with the rest.
        expect(unsupportedBy(formed(subtype)), subtype).toBe(undefined)
        expect(fileLock(formed(subtype), EDITABLE), subtype).toEqual(UNLOCKED)
        expect(
          unsupportedBy(formed(subtype, { appearanceBlend: ['Normal'] })),
          subtype
        ).toBe(undefined)
        // A blend mode set inside the form, which Inkbar does not draw with.
        expect(
          unsupportedBy(formed(subtype, { appearanceBlend: ['Darken'] })),
          subtype
        ).toBe('blend')
        expect(
          fileLock(formed(subtype, { appearanceBlend: ['Darken'] }), EDITABLE),
          subtype
        ).toEqual(subtype === 'FreeText' ? UNSUPPORTED : DRAWING)
        // Multiply inside the form: text markup is redrawn multiplied, any other type locks.
        expect(
          unsupportedBy(formed(subtype, { appearanceBlend: ['Multiply'] })),
          subtype
        ).toBe(markup.includes(subtype) ? undefined : 'blend')
        // An opacity set inside the form that is not the annotation's /CA.
        expect(
          unsupportedBy(
            formed(subtype, { appearanceAlpha: { fill: [0.5], stroke: [] } })
          ),
          subtype
        ).toBe('alpha')
        expect(
          unsupportedBy(
            formed(subtype, { appearanceAlpha: { fill: [1], stroke: [0.3, 1] } })
          ),
          subtype
        ).toBe('alpha')
      }
    })

    it("leaves Inkbar's own translucent drawing, a form painted at the opacity of /CA", () => {
      /** An appearance that paints a form at `opacity`, its graphics states all set to it. */
      const formed = (subtype: string, opacity: number, stated = opacity) =>
        withKeys(
          ordinary(
            subtype,
            { opacity: stated },
            {
              opacity: stated,
              appearanceForms: true,
              appearanceAlpha: { fill: [opacity], stroke: [opacity] },
            }
          ),
          'CA'
        )
      const restored = (type: string) => ({ restored: { type } as Annotation })
      for (const [subtype, type] of [
        ['Underline', 'underline'],
        ['StrikeOut', 'strikeout'],
        ['Squiggly', 'squiggly'],
        ['Highlight', 'highlight'],
        ['Square', 'square'],
      ] as const) {
        // Read back from Inkbar's data or not, the opacity is the one /CA states.
        expect(unsupportedBy(formed(subtype, 0.4), restored(type)), subtype).toBe(
          undefined
        )
        expect(unsupportedBy(formed(subtype, 0.4)), subtype).toBe(undefined)
        expect(
          fileLock(formed(subtype, 0.4), { ...EDITABLE, ...restored(type) }),
          subtype
        ).toEqual(UNLOCKED)
        // Data that matches does not excuse an opacity /CA does not state.
        expect(unsupportedBy(formed(subtype, 0.4, 1), restored(type)), subtype).toBe(
          'alpha'
        )
      }
    })

    it('locks one whose appearance could not be read to tell whether it paints a form', () => {
      // The engine marks the entry cut when it cannot read the stream's content.
      for (const subtype of ['Highlight', 'Square'])
        expect(unsupportedBy(ordinary(subtype, {}, { truncated: true })), subtype).toBe(
          'cut'
        )
      expect(
        fileLock(ordinary('Highlight', {}, { truncated: true }), {
          ...EDITABLE,
          restored: { type: 'highlight' } as Annotation,
        })
      ).toEqual(UNSUPPORTED)
    })

    it('locks a fill or stroke opacity other than the annotation’s /CA', () => {
      const alpha = (
        opacity: number | undefined,
        fill: number[],
        stroke: number[] = []
      ) =>
        withKeys(
          ordinary(
            'Square',
            {},
            {
              ...(opacity === undefined ? {} : { opacity }),
              appearanceAlpha: { fill, stroke },
            }
          ),
          ...(opacity === undefined ? [] : ['CA'])
        )
      expect(unsupportedBy(alpha(0.7, [0.7], [0.7]))).toBe(undefined)
      expect(unsupportedBy(alpha(0.7, [0.7005]))).toBe(undefined)
      expect(unsupportedBy(alpha(undefined, [1], [1]))).toBe(undefined)
      expect(unsupportedBy(alpha(0.7, [0.5], [0.7]))).toBe('alpha')
      expect(unsupportedBy(alpha(undefined, [], [0.4]))).toBe('alpha')
    })

    it('locks one whose /CA is below 1 when its appearance sets no opacity at all', () => {
      const faded = (opacity: number, written: Partial<FileAnnotationWritten> = {}) =>
        withKeys(ordinary('Square', { opacity }, { opacity, ...written }), 'CA')
      // The file draws it opaque; a redraw would draw it at /CA.
      expect(unsupportedBy(faded(0.5))).toBe('alpha')
      expect(unsupportedBy(faded(0.5, { appearanceAlpha: {} }))).toBe('alpha')
      expect(
        unsupportedBy(faded(0.5, { appearanceAlpha: { fill: [], stroke: [] } }))
      ).toBe('alpha')
      expect(fileLock(faded(0.5), EDITABLE)).toEqual(DRAWING)
      // At /CA 1 an appearance that sets none draws as a redraw would.
      expect(unsupportedBy(faded(1))).toBe(undefined)
      // Set to /CA, as Inkbar's own redraw always sets it.
      expect(unsupportedBy(faded(0.5, { appearanceAlpha: { fill: [0.5] } }))).toBe(
        undefined
      )
      expect(
        unsupportedBy(faded(0.5), { restored: { type: 'square' } as Annotation })
      ).toBe('alpha')
      // A note with no appearance of its own is drawn by the viewer, at /CA.
      const { appearance: _, ...bare } = ordinary('Text', {
        hasAppearance: false,
      }).written!
      const note = withKeys(
        {
          ...ordinary('Text', { hasAppearance: false, opacity: 0.5 }),
          written: { ...bare, opacity: 0.5, keys: bare.keys.filter((k) => k !== 'AP') },
        },
        'CA'
      )
      expect(unsupportedBy(note)).toBe(undefined)
    })
  })

  describe('a read after ready that did not arrive', () => {
    it('locks a free text whose late fields were not read, its text too', () => {
      expect(fileLock(ordinary('FreeText'), { ...EDITABLE, unread: true })).toEqual(
        UNSUPPORTED
      )
      expect(unsupportedBy(ordinary('FreeText'), { unread: true })).toBe('unread')
    })

    it('locks a note whose icon was not read, its text free to change', () => {
      expect(fileLock(ordinary('Text'), { ...EDITABLE, unread: true })).toEqual(DRAWING)
    })
  })

  describe('a free text whose appearance starts its text outside its box', () => {
    it('is locked, its text too: no offset keeps the text there', () => {
      const text = ordinary('FreeText')
      expect(unsupportedBy(text)).toBe(undefined)
      expect(unsupportedBy(text, { textUnplaced: true })).toBe('text-origin')
      expect(fileLock(text, { ...EDITABLE, textUnplaced: true })).toEqual(UNSUPPORTED)
    })

    it('comes after every rule of the import, and after a read that did not arrive', () => {
      expect(
        unsupportedBy(ordinary('FreeText'), { unread: true, textUnplaced: true })
      ).toBe('unread')
    })

    it('is not held against Inkbar’s own save, or anything but a free text', () => {
      expect(
        unsupportedBy(ordinary('FreeText'), {
          textUnplaced: true,
          restored: { type: 'freetext' } as Annotation,
        })
      ).toBe(undefined)
      expect(unsupportedBy(ordinary('Square'), { textUnplaced: true })).toBe(undefined)
      expect(fileLock(ordinary('Square'), { ...EDITABLE, textUnplaced: true })).toEqual(
        UNLOCKED
      )
    })
  })

  describe('the author’s flags and the others', () => {
    it('leaves Print, NoZoom, NoRotate and Invisible', () => {
      for (const flags of [0, 1, 4, 28, 29])
        expect(unsupportedBy(ordinary('Text', {}, { flags })), String(flags)).toBe(
          undefined
        )
    })

    it('locks one with NoRotate on a rotated page, its text free to change', () => {
      const noRotate = (subtype: string) => ordinary(subtype, {}, { flags: 4 | 16 })
      for (const subtype of TYPES.filter((t) => t !== 'FreeText')) {
        for (const pageRotate of [90, 180, 270]) {
          expect(unsupportedBy(noRotate(subtype), { pageRotate }), subtype).toBe(
            'no-rotate'
          )
          expect(
            fileLock(noRotate(subtype), { ...EDITABLE, pageRotate }),
            subtype
          ).toEqual(DRAWING)
        }
        // Upright, a viewer turns nothing back.
        expect(unsupportedBy(noRotate(subtype), { pageRotate: 0 }), subtype).toBe(
          undefined
        )
        expect(unsupportedBy(noRotate(subtype)), subtype).toBe(undefined)
        // Without the flag, on a rotated page: editable.
        expect(unsupportedBy(ordinary(subtype), { pageRotate: 90 }), subtype).toBe(
          undefined
        )
      }
      // A reply is never drawn.
      expect(
        fileLock(ordinary('Text', { inReplyTo: '7R' }, { flags: 4 | 16 }), {
          ...EDITABLE,
          pageRotate: 90,
        })
      ).toEqual(UNLOCKED)
    })

    it('locks a free text on a rotated page, with its text', () => {
      for (const pageRotate of [90, 180, 270]) {
        expect(unsupportedBy(ordinary('FreeText'), { pageRotate })).toBe(
          'rotated-free-text'
        )
        expect(fileLock(ordinary('FreeText'), { ...EDITABLE, pageRotate })).toEqual(
          UNSUPPORTED
        )
      }
      expect(unsupportedBy(ordinary('FreeText'), { pageRotate: 0 })).toBe(undefined)
      // With NoRotate too, the flag's rule names it first.
      expect(
        unsupportedBy(ordinary('FreeText', {}, { flags: 4 | 16 }), { pageRotate: 90 })
      ).toBe('no-rotate')
    })

    it('locks a Hidden annotation, but not a hidden reply', () => {
      expect(unsupportedBy(ordinary('Square', {}, { flags: 6 }))).toBe('flags')
      expect(fileLock(ordinary('Square', {}, { flags: 6 }), EDITABLE)).toEqual(DRAWING)
      expect(unsupportedBy(ordinary('Text', { inReplyTo: '7R' }, { flags: 30 }))).toBe(
        undefined
      )
    })

    it('locks ToggleNoView, NoView and flags ISO 32000 does not define', () => {
      for (const flags of [256 + 4, 32 + 4, 1024 + 4, -1, 4.5])
        expect(unsupportedBy(ordinary('Square', {}, { flags })), String(flags)).toBe(
          'flags'
        )
    })

    it('locks a /F that is not a whole number of 32 bits', () => {
      for (const flags of [
        4294967296,
        4294967296 + 4,
        2 ** 40,
        1.5,
        -4294967292,
        -(2 ** 32),
        Number.NaN,
        Infinity,
      ]) {
        expect(unsupportedBy(ordinary('Square', {}, { flags })), String(flags)).toBe(
          'flags'
        )
        expect(fileLock(ordinary('Square', {}, { flags }), EDITABLE).locked).toBe(true)
      }
      expect(unsupportedBy(ordinary('Square', {}, { flags: 4 }))).toBe(undefined)
      expect(unsupportedBy(ordinary('Square', {}, { flags: 4294967295 }))).toBe('flags')
    })
  })

  describe('replies', () => {
    it('leaves a reply editable: its text may change, and it is never redrawn', () => {
      const reply = ordinary('Text', { inReplyTo: '7R' }, { flags: 28 })
      expect(fileLock(withKeys(reply, 'IRT', 'State', 'StateModel'), EDITABLE)).toEqual(
        UNLOCKED
      )
    })

    it('keeps the author’s flags on a reply', () => {
      const reply = ordinary('Text', { inReplyTo: '7R' }, { flags: 512 + 4 })
      expect(fileLock(reply, EDITABLE)).toEqual({
        locked: false,
        reason: 'author',
        deletable: true,
        textLocked: true,
      })
    })

    it('judges a reply by its text alone, not by how it would be drawn', () => {
      // No /C, an icon Inkbar cannot draw, a blend mode, ToggleNoView: all leave a reply be.
      const { color: _, ...written } = ordinary('Text').written!
      const reply = {
        ...ordinary('Text', { inReplyTo: '7R' }),
        written: {
          ...written,
          keys: written.keys.filter((k) => k !== 'C'),
          name: 'Star',
          appearanceBlend: ['Multiply'],
          flags: 256 + 2,
        },
      }
      expect(fileLock(reply, EDITABLE)).toEqual(UNLOCKED)
      // Its keys and its rich text are still judged.
      expect(unsupportedBy(withKeys(reply, 'XVWR_Order'))).toBe('key')
      expect(
        unsupportedBy(
          withKeys({ ...reply, written: { ...reply.written, richText: twoSpans } }, 'RC')
        )
      ).toBe('rich-text')
      expect(
        unsupportedBy({ ...reply, written: { ...reply.written, contentsBytes: true } })
      ).toBe('text')
    })

    it('judges a free text that replies as any free text', () => {
      const reply = ordinary(
        'FreeText',
        { inReplyTo: '7R' },
        { defaultAppearanceOperators: ['RG', 'rg', 'Tf'] }
      )
      expect(unsupportedBy(reply)).toBe('default-appearance')
      expect(fileLock(reply, EDITABLE)).toEqual(UNSUPPORTED)
      expect(
        fileLock(ordinary('FreeText', { inReplyTo: '7R' }), { ...EDITABLE, unread: true })
      ).toEqual(UNSUPPORTED)
      expect(fileLock(ordinary('FreeText', { inReplyTo: '7R' }), EDITABLE)).toEqual(
        UNLOCKED
      )
    })

    it('locks a reply whose late fields were not read no more than its text says', () => {
      expect(
        fileLock(ordinary('Text', { inReplyTo: '7R' }), { ...EDITABLE, unread: true })
      ).toEqual(UNLOCKED)
    })
  })
})

const acrobatBody =
  '<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:APIVersion="Acrobat:23.6.0" xfa:spec="2.0.2" style="font-size:12.0pt;text-align:left;color:#000000;font-weight:normal;font-style:normal;font-family:Helvetica,sans-serif;font-stretch:normal"><p dir="ltr">Box around the figure</p></body>'

const twoSpans =
  '<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:spec="2.0.2" style="font-size:12.0pt;color:#000000"><p dir="ltr"><span style="font-weight:bold">Box around</span><span style="font-weight:normal"> the figure</span></p></body>'

describe('plainRichText', () => {
  const contents = 'Box around the figure'

  it('takes one-style rich text with its text in the paragraph', () => {
    expect(plainRichText(acrobatBody, contents)).toBe(true)
  })

  it('takes one-style rich text in a single span, with xfa attributes on the body', () => {
    const span =
      '<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:APIVersion="Acrobat:23.6.0" xfa:spec="2.0.2"><p dir="ltr"><span style="font-size:12.0pt;text-align:left;color:#000000;font-weight:normal;font-style:normal;font-family:Helvetica,sans-serif;font-stretch:normal">Box around the figure</span></p></body>'
    expect(plainRichText(span, contents)).toBe(true)
  })

  it('takes rich text with no style, and whitespace the markup implies', () => {
    expect(plainRichText('<body><p>Box  around\n the figure </p></body>', contents)).toBe(
      true
    )
    expect(
      plainRichText('<body><p>Tom &amp; Jerry &#x263A;</p></body>', 'Tom & Jerry ☺')
    ).toBe(true)
  })

  it('refuses two spans with different weights', () => {
    expect(plainRichText(twoSpans, contents)).toBe(false)
  })

  it('refuses a character reference to a code point XML does not allow', () => {
    for (const reference of [
      '&#0;',
      '&#x1;',
      '&#xB;',
      '&#xD800;',
      '&#xFFFE;',
      '&#x110000;',
    ])
      expect(plainRichText(`<body><p>Box${reference}</p></body>`, 'Box'), reference).toBe(
        false
      )
    expect(
      plainRichText('<body><p>Box&#x9;&#x10FFFF;</p></body>', 'Box \u{10FFFF}')
    ).toBe(true)
  })

  it('refuses a body with a text-decoration', () => {
    const underlined =
      '<body xmlns="http://www.w3.org/1999/xhtml" style="font-size:12pt;text-decoration:underline"><p>Box around the figure</p></body>'
    expect(plainRichText(underlined, contents)).toBe(false)
  })

  it('refuses rich text whose one style changes the look of all of it', () => {
    for (const style of [
      'font-weight:bold',
      'font-style:italic',
      'text-align:center',
      'vertical-align:super',
      'line-height:20pt',
      'xfa-spacerun:yes',
    ])
      expect(
        plainRichText(
          `<body style="${style}"><p>Box around the figure</p></body>`,
          contents
        ),
        style
      ).toBe(false)
  })

  it('takes paragraphs in one style, their text the contents line by line', () => {
    const body = (style: string, ...paragraphs: string[]) =>
      `<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" style="${style}">${paragraphs
        .map((p) => `<p dir="ltr">${p}</p>`)
        .join('')}</body>`
    const style = 'font-size:12.0pt;color:#000000;font-weight:normal'
    expect(
      plainRichText(body(style, 'Box around', 'the figure'), 'Box around\nthe figure')
    ).toBe(true)
    expect(
      plainRichText(body(style, 'One', 'Two  words', 'Three'), 'One\r\nTwo words\rThree')
    ).toBe(true)
    // The same style on each paragraph, written in another order.
    expect(
      plainRichText(
        '<body><p style="color:#000;font-size:12pt">One</p><p style="font-size:12pt; color:#000">Two</p></body>',
        'One\nTwo'
      )
    ).toBe(true)
  })

  it('refuses paragraphs in different styles, or with formatting inside', () => {
    expect(
      plainRichText(
        '<body><p style="font-weight:normal">One</p><p style="font-weight:bold">Two</p></body>',
        'One\nTwo'
      )
    ).toBe(false)
    expect(
      plainRichText(
        '<body><p style="font-size:12pt">One</p><p>Two</p></body>',
        'One\nTwo'
      )
    ).toBe(false)
    expect(
      plainRichText(
        '<body><p>One</p><p><span style="font-weight:bold">Two</span></p></body>',
        'One\nTwo'
      )
    ).toBe(false)
  })

  it('refuses rich text that is not the contents', () => {
    expect(plainRichText('<body><p>Something else</p></body>', contents)).toBe(false)
    expect(
      plainRichText(
        '<body><p>Box around</p><p>the figure</p></body>',
        'Box around the figure'
      )
    ).toBe(false)
    expect(
      plainRichText(
        '<body><p>Box around</p><p>the figure</p></body>',
        'Box around\nthe fig'
      )
    ).toBe(false)
    expect(
      plainRichText('<body><p>Box around the figure</p></body>', 'Box around\nthe figure')
    ).toBe(false)
  })

  it('refuses lists, links, line breaks, styles on two elements and unknown markup', () => {
    for (const rt of [
      '<body><ul><li>Box around the figure</li></ul></body>',
      '<body><p><a href="https://example.com">Box around the figure</a></p></body>',
      '<body><p><b>Box around the figure</b></p></body>',
      '<body><p>Box around<br/> the figure</p></body>',
      '<body style="color:#000"><p style="font-size:12pt">Box around the figure</p></body>',
      '<body><p>Box around <span>the figure</span></p></body>',
      '<body><p dir="rtl">Box around the figure</p></body>',
      '<body><p>Box around the figure</p><!-- note --></body>',
      '<body><p><![CDATA[Box around the figure]]></p></body>',
      '<body><p>Box around the figure &nbsp;</p></body>',
      '<p>Box around the figure</p>',
      '<body><p>Box around the figure</p>',
      'Box around the figure',
    ])
      expect(plainRichText(rt, contents), rt).toBe(false)
  })
})

describe('an annotation read back from the data Inkbar stored with it', () => {
  /** What the data says Inkbar saved: only `type` and `cornerRadius` are read by the rules. */
  const restored = (type: Annotation['type'], extra: Partial<Annotation> = {}) =>
    ({ type, ...extra }) as Annotation

  it("passes the line-fill rule, which Inkbar's own recolour fails", () => {
    for (const subtype of ['Line', 'PolyLine'] as const) {
      const ended = withKeys(
        ordinary(
          subtype,
          { interiorColor: [0, 0, 255] },
          {
            lineEndings: ['ClosedArrow', 'None'],
            interiorColor: [0, 0, 1],
          }
        ),
        'LE',
        'IC'
      )
      expect(unsupportedBy(ended)).toBe('line-fill')
      const type = subtype === 'Line' ? 'line' : 'polyline'
      expect(unsupportedBy(ended, { restored: restored(type) })).toBeUndefined()
      expect(fileLock(ended, { ...EDITABLE, restored: restored(type) })).toEqual({
        locked: false,
        deletable: true,
        textLocked: false,
      })
      // With no /IC at all.
      const bare = ordinary(subtype, {}, { lineEndings: ['None', 'Circle'] })
      const noFill = withKeys(bare, 'LE')
      expect(unsupportedBy(noFill)).toBe('line-fill')
      expect(unsupportedBy(noFill, { restored: restored(type) })).toBeUndefined()
    }
    const callout = ordinary(
      'FreeText',
      { intent: 'FreeTextCallout' },
      { lineEnding: 'ClosedArrow', callout: [10, 10, 30, 30] }
    )
    const ended = withKeys(callout, 'LE', 'CL', 'IT')
    expect(unsupportedBy(ended)).toBe('line-fill')
    expect(unsupportedBy(ended, { restored: restored('freetext') })).toBeUndefined()
  })

  it('passes a corner radius in /Border only when it is the one the data holds', () => {
    for (const [subtype, type] of [
      ['Square', 'square'],
      ['FreeText', 'freetext'],
    ] as const) {
      const rounded = withKeys(ordinary(subtype, {}, { border: [6, 6, 1] }), 'Border')
      expect(unsupportedBy(rounded)).toBe('border')
      expect(
        unsupportedBy(rounded, { restored: restored(type, { cornerRadius: 6 }) })
      ).toBeUndefined()
      expect(
        unsupportedBy(rounded, { restored: restored(type, { cornerRadius: 4 }) })
      ).toBe('border')
      expect(unsupportedBy(rounded, { restored: restored(type) })).toBe('border')
      // Square corners, with a radius in the data the file does not have.
      const square = withKeys(ordinary(subtype, {}, { border: [0, 0, 1] }), 'Border')
      expect(
        unsupportedBy(square, { restored: restored(type, { cornerRadius: 6 }) })
      ).toBe('border')
    }
    // Not read back from data: a corner must be exactly 0, however near.
    const near = withKeys(ordinary('Square', {}, { border: [0.005, 0.005, 1] }), 'Border')
    expect(unsupportedBy(near)).toBe('border')
    expect(
      unsupportedBy(withKeys(ordinary('Square', {}, { border: [0, 0, 1] }), 'Border'))
    ).toBe(undefined)
    // A circle holds no radius: one in /Border still locks it.
    const circle = withKeys(ordinary('Circle', {}, { border: [6, 6, 1] }), 'Border')
    expect(unsupportedBy(circle, { restored: restored('circle') })).toBe('border')
  })

  it('is locked for fields the read after ready did not give, data or not', () => {
    // The document does not read back data that has nothing to be compared with.
    const freeText = ordinary('FreeText')
    expect(unsupportedBy(freeText, { unread: true })).toBe('unread')
    expect(
      unsupportedBy(freeText, { unread: true, restored: restored('freetext') })
    ).toBe('unread')
  })

  it("is judged by every other rule, by its keys, and by its author's flags", () => {
    const opts = { ...EDITABLE, restored: restored('square') }
    expect(unsupportedBy(withKeys(ordinary('Square'), 'XVWR_Order'), opts)).toBe('key')
    expect(unsupportedBy(withKeys(ordinary('Square'), 'BE'), opts)).toBe('feature')
    expect(
      unsupportedBy(
        ordinary('Square', {}, { opacity: 0.5, appearanceAlpha: { fill: [1] } }),
        opts
      )
    ).toBe('alpha')
    expect(fileLock(ordinary('Square', {}, { flags: 4 | 64 }), opts)).toMatchObject({
      locked: true,
      reason: 'author',
    })
    expect(fileLock(ordinary('Square', {}, { flags: 4 | 128 }), opts)).toMatchObject({
      locked: true,
      reason: 'author',
    })
  })
})
