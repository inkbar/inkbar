import { describe, expect, it } from 'vitest'

import { fileLock, plainRichText, SAFE_KEYS, unsupportedBy } from './file-lock'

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
      appearanceStates: 0,
      ...(subtype === 'Text' ? { name: 'Comment' } : {}),
      ...(subtype === 'FreeText' ? { defaultAppearanceOperators: ['Tf', 'rg'] } : {}),
      ...(['Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Ink', 'FreeText'].includes(
        subtype
      )
        ? { borderWidth: 1 }
        : {}),
      ...written,
    },
  }
}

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

    it('locks one with something Inkbar would lose, deletable', () => {
      expect(fileLock(withKeys(ordinary('Square'), 'BE'), EDITABLE)).toEqual(UNSUPPORTED)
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

    it('locks the text of a LockedContents annotation, which may still be deleted', () => {
      expect(fileLock(ordinary('FreeText', {}, { flags: 516 }), EDITABLE)).toEqual({
        locked: true,
        reason: 'author',
        deletable: true,
        textLocked: true,
      })
    })

    it('takes the strictest answer when several reasons hold', () => {
      // Inline and LockedContents: the inline row forbids deleting it.
      expect(
        fileLock(ordinary('Square', {}, { direct: true, flags: 512 }), EDITABLE)
      ).toEqual({ locked: true, reason: 'inline', deletable: false, textLocked: true })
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
      ['Square', 'BE'],
      ['Circle', 'BE'],
      ['Polygon', 'BE'],
      ['FreeText', 'BE'],
      ['Line', 'Measure'],
      ['PolyLine', 'Measure'],
      ['Polygon', 'Measure'],
      ['Line', 'LL'],
      ['Line', 'LLE'],
      ['Line', 'LLO'],
      ['Line', 'Cap'],
      ['Line', 'CP'],
      ['Line', 'CO'],
      ['Square', 'OC'],
      ['Square', 'AF'],
      ['Square', 'ca'],
      ['Square', 'BM'],
      ['Square', 'Lang'],
      ['Square', 'AA'],
      ['Square', 'A'],
      ['Square', 'PMD'],
      ['Highlight', 'ExData'],
      ['Ink', 'Path'],
      ['Polygon', 'Path'],
      ['Highlight', 'BS'],
      ['Text', 'BS'],
      ['Square', 'LE'],
      ['Highlight', 'IC'],
    ])('locks a %s with /%s', (subtype, key) => {
      expect(unsupportedBy(withKeys(ordinary(subtype), key))).toBe('key')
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
      expect(unsupportedBy(line(['None', 'ClosedArrow']))).toBe(undefined)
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

    it('locks a shape with neither /BS nor /Border, which the import reads as no border', () => {
      const bare = (subtype: string) => {
        const a = ordinary(subtype, { border: { width: 0 } })
        const { borderWidth: _, ...written } = a.written!
        return {
          ...a,
          written: { ...written, keys: written.keys.filter((k) => k !== 'BS') },
        }
      }
      for (const subtype of ['Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Ink'])
        expect(unsupportedBy(bare(subtype)), subtype).toBe('border')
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
      const withOpacity = (opacity: number | null) =>
        withKeys(ordinary('Square', {}, { opacity }), 'CA')
      expect(unsupportedBy(withOpacity(0.5))).toBe(undefined)
      expect(unsupportedBy(withOpacity(1.5))).toBe('opacity')
      expect(unsupportedBy(withOpacity(-0.1))).toBe('opacity')
      expect(unsupportedBy(withOpacity(null))).toBe('opacity')
    })

    it('locks /C or /IC in grey or CMYK, or of a count a reader refuses', () => {
      for (const color of [[0.5], [0, 0, 0, 1], [0, 1], [1, 0, null], [2, 0, 0]])
        expect(unsupportedBy(ordinary('Square', {}, { color })), String(color)).toBe(
          'colour'
        )
      for (const interiorColor of [[0.5], [0, 0, 0, 1], [0, 1]])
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

    it('locks a free text aligned other than left, since the import does not read /Q', () => {
      const aligned = (alignment: number | null) =>
        withKeys(ordinary('FreeText', {}, { alignment }), 'Q')
      expect(unsupportedBy(aligned(0))).toBe(undefined)
      expect(unsupportedBy(aligned(1))).toBe('alignment')
      expect(unsupportedBy(aligned(2))).toBe('alignment')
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

    it('locks an appearance with more than one state, and one it cannot tell', () => {
      expect(
        unsupportedBy(
          ordinary('Square', {}, { appearance: 'states', appearanceStates: 2 })
        )
      ).toBe('appearance')
      expect(
        unsupportedBy(
          ordinary('Square', {}, { appearance: 'states', appearanceStates: 1 })
        )
      ).toBe(undefined)
      const { appearance: _, ...rest } = ordinary('Square').written!
      expect(unsupportedBy({ ...ordinary('Square'), written: rest })).toBe('appearance')
    })

    it('locks geometry the import could not read whole', () => {
      expect(unsupportedBy(ordinary('Ink', {}, { geometryWhole: false }))).toBe(
        'geometry'
      )
    })

    it('locks a note whose /Name is not a PDF name Inkbar keeps', () => {
      expect(unsupportedBy(ordinary('Text', {}, { name: 'Has space' }))).toBe('icon')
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
      it('leaves plain rich text, and /DS with it, which a redraw removes', () => {
        expect(unsupportedBy(rich(acrobatBody))).toBe(undefined)
        expect(unsupportedBy(rich(acrobatBody, 'FreeText', 'DS'))).toBe(undefined)
      })
      it('locks formatted rich text, rich text it could not read, and /DS without /RC', () => {
        expect(unsupportedBy(rich(twoSpans))).toBe('rich-text')
        expect(unsupportedBy(rich(undefined))).toBe('rich-text')
        expect(unsupportedBy(withKeys(ordinary('FreeText'), 'DS'))).toBe('rich-text')
      })
    })
  })

  describe('the author’s flags and the others', () => {
    it('leaves Print, NoZoom, NoRotate and Invisible', () => {
      for (const flags of [0, 1, 4, 28, 29])
        expect(unsupportedBy(ordinary('Text', {}, { flags })), String(flags)).toBe(
          undefined
        )
    })

    it('locks a Hidden annotation, but not a hidden reply', () => {
      expect(unsupportedBy(ordinary('Square', {}, { flags: 6 }))).toBe('flags')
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
        locked: true,
        reason: 'author',
        deletable: true,
        textLocked: true,
      })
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
