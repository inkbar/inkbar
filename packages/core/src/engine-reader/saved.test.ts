import { describe, expect, it } from 'vitest'

import {
  freeTextFieldsOf,
  freeTextFontNameOf,
  savedAnnotationsOf,
  savedText,
  textIconOf,
} from './saved'

import type { AnnotationFactsShape, PageAnnotationsShape } from './types'

/** An annotation at `/Annots` index `index`, object 10 + index, unless told otherwise. */
const annot = (
  index: number,
  over: Partial<AnnotationFactsShape> = {}
): AnnotationFactsShape => ({
  index,
  subtype: 'Square',
  objectNumber: 10 + index,
  generation: 0,
  rect: [100, 200, 50, 150],
  rectOk: true,
  flags: 4,
  hasAppearance: true,
  appearanceStates: [],
  ...over,
})

const page = (...annotations: AnnotationFactsShape[]): PageAnnotationsShape => ({
  annotations,
  truncated: false,
})

const ref = (num: number, gen = 0) => ({ kind: 'ref' as const, num, gen })

describe('savedAnnotationsOf', () => {
  it('lists the annotations flagged with saved data, in page and then /Annots order', () => {
    const got = savedAnnotationsOf([
      page(annot(0, { savedData: true, modified: 'D:20261117095000Z' }), annot(1)),
      page(annot(0, { objectNumber: 30, savedData: true, rectOk: false, rect: null })),
    ])
    expect(got.places).toEqual([
      {
        page: 0,
        ref: ref(10),
        rect: [50, 150, 100, 200],
        modified: 'D:20261117095000Z',
        popup: false,
      },
      { page: 1, ref: ref(30), rect: undefined, modified: undefined, popup: false },
    ])
    expect(got.marks).toEqual([])
  })

  it('says a place has a pop-up when it has the key, whatever it holds', () => {
    const got = savedAnnotationsOf([
      page(
        annot(0, { savedData: true, popup: true }),
        annot(1, {
          savedData: true,
          popup: true,
          popupRef: { objectNumber: 40, generation: 0 },
        })
      ),
    ])
    expect(got.places.map((p) => p.popup)).toEqual([true, true])
  })

  it('leaves out an annotation written as a direct object', () => {
    const { objectNumber: _n, generation: _g, ...direct } = annot(0, { savedData: true })
    const got = savedAnnotationsOf([page(direct, annot(1, { subtype: 'Redact' }))])
    expect(got.places).toEqual([])
    expect(got.marks.map((m) => m.ref)).toEqual([ref(11)])
  })

  it('reads a text string given as bytes as PDFDocEncoding', () => {
    const got = savedAnnotationsOf([
      page(
        annot(0, { savedData: true, modified: { bytes: new Uint8Array([0x44, 0xa0]) } })
      ),
    ])
    expect(got.places[0]!.modified).toBe('D€')
  })

  it('lists every /IRT, whoever wrote the reply', () => {
    const got = savedAnnotationsOf([
      page(
        annot(0, { subtype: 'Text' }),
        annot(1, { subtype: 'Text', inReplyTo: { objectNumber: 10, generation: 0 } }),
        annot(2, { savedData: true, inReplyTo: { objectNumber: 99, generation: 2 } })
      ),
    ])
    expect(got.replies).toEqual([
      { from: ref(11), to: ref(10) },
      { from: ref(12), to: ref(99, 2) },
    ])
  })

  it('takes no place and no mark from a cut page report, but keeps its replies', () => {
    const cut: PageAnnotationsShape = {
      annotations: [
        annot(0, { savedData: true }),
        annot(1, { subtype: 'Redact' }),
        annot(2, { subtype: 'Text', inReplyTo: { objectNumber: 10, generation: 0 } }),
      ],
      truncated: true,
    }
    const got = savedAnnotationsOf([
      cut,
      page(
        annot(0, { objectNumber: 30, savedData: true }),
        annot(1, { objectNumber: 31, subtype: 'Redact' }),
        annot(2, {
          objectNumber: 32,
          subtype: 'Text',
          inReplyTo: { objectNumber: 30, generation: 0 },
        })
      ),
    ])
    expect(got.places.map((p) => [p.page, p.ref])).toEqual([[1, ref(30)]])
    expect(got.marks.map((m) => [m.page, m.ref])).toEqual([[1, ref(31)]])
    expect(got.replies).toEqual([
      { from: ref(12), to: ref(10) },
      { from: ref(32), to: ref(30) },
    ])
  })

  describe('marks', () => {
    const mark = (over: Partial<AnnotationFactsShape> = {}) =>
      annot(0, { subtype: 'Redact', ...over })

    it('takes a Redact without saved data, with its quads, fill and overlay text', () => {
      const got = savedAnnotationsOf([
        page(
          mark({
            quads: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
            interiorColor: [0, 0.5, 1],
            overlayText: 'Withheld',
          }),
          annot(1, { subtype: 'Redact', savedData: true })
        ),
      ])
      expect(got.marks).toEqual([
        {
          page: 0,
          ref: ref(10),
          quadPoints: [
            [1, 2, 3, 4, 5, 6, 7, 8],
            [9, 10, 11, 12, 13, 14, 15, 16],
          ],
          fill: [0, 0.5, 1],
          popup: undefined,
          popupListed: false,
          overlayText: 'Withheld',
        },
      ])
      expect(got.places.map((p) => p.ref)).toEqual([ref(11)])
    })

    it('takes a Redact flagged with saved data for a place, not a mark, whatever its data', () => {
      const got = savedAnnotationsOf([page(mark({ savedData: true }))])
      expect(got.places.map((p) => p.ref)).toEqual([ref(10)])
      expect(got.marks).toEqual([])
    })

    it.each([
      ['empty', []],
      ['not in eights', [1, 2, 3, 4, 5, 6, 7]],
      ['holding something not a number', [1, 2, 3, 4, 5, 6, 7, null]],
    ])('has no quads when /QuadPoints is %s', (_, quads) => {
      expect(
        savedAnnotationsOf([page(mark({ quads }))]).marks[0]!.quadPoints
      ).toBeUndefined()
    })

    it.each([[[0.5]], [[0, 0, 0]], [[0, 0, 0, 1]]])('takes /IC %j', (ic) => {
      expect(
        savedAnnotationsOf([page(mark({ interiorColor: ic }))]).marks[0]!.fill
      ).toEqual(ic)
    })

    it.each([[[]], [[0, 0]], [[0, 0, 0, 0, 0]], [[0, null, 0]]])(
      'has no fill for /IC %j',
      (ic) => {
        expect(
          savedAnnotationsOf([page(mark({ interiorColor: ic }))]).marks[0]!.fill
        ).toBeUndefined()
      }
    )

    it('has no overlay text when it is empty', () => {
      expect(
        savedAnnotationsOf([page(mark({ overlayText: '' }))]).marks[0]!.overlayText
      ).toBeUndefined()
    })

    describe('pop-ups', () => {
      const popupRef = { objectNumber: 20, generation: 0 }
      const popup = (over: Partial<AnnotationFactsShape> = {}) =>
        annot(1, {
          subtype: 'Popup',
          objectNumber: 20,
          parent: { objectNumber: 10, generation: 0 },
          ...over,
        })
      const listedOf = (pages: PageAnnotationsShape[]) => {
        const m = savedAnnotationsOf(pages).marks[0]!
        return { popup: m.popup, popupListed: m.popupListed }
      }

      it('is listed when the same page lists a Popup of this mark under that reference', () => {
        expect(listedOf([page(mark({ popup: true, popupRef }), popup())])).toEqual({
          popup: ref(20),
          popupListed: true,
        })
      })

      it('is not listed when only another page lists it', () => {
        expect(listedOf([page(mark({ popup: true, popupRef })), page(popup())])).toEqual({
          popup: ref(20),
          popupListed: false,
        })
      })

      it('is not listed when the entry under that reference is no Popup', () => {
        expect(
          listedOf([page(mark({ popup: true, popupRef }), popup({ subtype: 'Text' }))])
            .popupListed
        ).toBe(false)
      })

      it('is not listed when the Popup belongs to another annotation, or to none', () => {
        const other = popup({ parent: { objectNumber: 77, generation: 0 } })
        const { parent: _p, ...orphan } = popup()
        expect(listedOf([page(mark({ popup: true, popupRef }), other)]).popupListed).toBe(
          false
        )
        expect(
          listedOf([page(mark({ popup: true, popupRef }), orphan)]).popupListed
        ).toBe(false)
      })

      it('is not listed when the generations differ', () => {
        expect(
          listedOf([page(mark({ popup: true, popupRef }), popup({ generation: 1 }))])
            .popupListed
        ).toBe(false)
      })

      it('has no pop-up when /Popup is no reference', () => {
        expect(listedOf([page(mark({ popup: true }), popup())])).toEqual({
          popup: undefined,
          popupListed: false,
        })
      })
    })
  })
})

describe('freeTextFieldsOf', () => {
  const RECT = [0, 0, 100, 50]
  const freeText = (over: Partial<AnnotationFactsShape> = {}) =>
    annot(0, { subtype: 'FreeText', ...over })

  it('reads the callout, fringe, head and font', () => {
    expect(
      freeTextFieldsOf(
        freeText({
          callout: [1, 2, 3, 4, 5, 6],
          fringe: [1, 2, 3, 4],
          lineEnding: 'OpenArrow',
          defaultAppearance: '/F1 12 Tf 0 g',
          defaultAppearanceFont: 'Helvetica-BoldOblique',
        }),
        RECT
      )
    ).toEqual({
      callout: [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
        { x: 5, y: 6 },
      ],
      fringe: { left: 1, top: 2, right: 3, bottom: 4 },
      head: 'OpenArrow',
      font: { fontFamily: 'Helvetica', fontWeight: 'bold', fontStyle: 'italic' },
    })
  })

  it('takes a callout of two points', () => {
    expect(freeTextFieldsOf(freeText({ callout: [1, 2, 3, 4] }), RECT).callout).toEqual([
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ])
  })

  it('reads /AcroForm /DA when the free text has no /DA of its own, as the import does', () => {
    const form = '/Helv 9 Tf'
    // The engine finds the base font through the form's /DA too.
    expect(
      freeTextFieldsOf(freeText({ defaultAppearanceFont: 'Times-Italic' }), RECT, form)
        .font
    ).toEqual({ fontFamily: 'Times', fontStyle: 'italic' })
    expect(freeTextFieldsOf(freeText(), RECT, form).font).toEqual({
      fontFamily: 'Helvetica',
    })
    expect(
      freeTextFieldsOf(freeText({ defaultAppearance: '/F1 9 Tf' }), RECT, form).font
    ).toBeUndefined()
    expect(freeTextFieldsOf(freeText(), RECT).font).toBeUndefined()
  })

  it.each([[[1, 2]], [[1, 2, 3, 4, 5]], [[1, 2, null, 4]]])(
    'has no callout for /CL %j',
    (cl) => {
      expect(freeTextFieldsOf(freeText({ callout: cl }), RECT).callout).toBeUndefined()
    }
  )

  it.each([
    ['that leaves no width', [50, 0, 50, 0]],
    ['that leaves no height', [0, 25, 0, 25]],
    ['with a negative side', [-1, 0, 0, 0]],
    ['of three numbers', [1, 1, 1]],
    ['holding something not a number', [1, null, 1, 1]],
  ])('drops a fringe %s', (_, rd) => {
    expect(freeTextFieldsOf(freeText({ fringe: rd }), RECT).fringe).toBeUndefined()
  })

  it('drops a fringe when the rect is not four numbers', () => {
    expect(
      freeTextFieldsOf(freeText({ fringe: [1, 1, 1, 1] }), []).fringe
    ).toBeUndefined()
  })

  it('keeps a fringe that leaves a box, measured on the rect either way round', () => {
    expect(
      freeTextFieldsOf(freeText({ fringe: [49, 0, 50, 24] }), [100, 50, 0, 0]).fringe
    ).toEqual({ left: 49, top: 0, right: 50, bottom: 24 })
  })

  it('takes the head from the first of /LE when it is a list', () => {
    expect(
      freeTextFieldsOf(freeText({ lineEndings: ['Circle', 'None'] }), RECT).head
    ).toBe('Circle')
    expect(
      freeTextFieldsOf(freeText({ lineEndings: [null, 'Circle'] }), RECT).head
    ).toBeUndefined()
    expect(freeTextFieldsOf(freeText({ lineEndings: [] }), RECT).head).toBeUndefined()
  })

  it('has no head for a name that is not a PDF name Inkbar keeps', () => {
    expect(freeTextFieldsOf(freeText({ lineEnding: 'a b' }), RECT).head).toBeUndefined()
  })

  it('names the font from the /DA name when no /DR gives a base font, standard families only', () => {
    expect(
      freeTextFieldsOf(freeText({ defaultAppearance: '/Helv 9 Tf' }), RECT).font
    ).toEqual({
      fontFamily: 'Helvetica',
    })
    expect(
      freeTextFieldsOf(freeText({ defaultAppearance: '/F1 9 Tf' }), RECT).font
    ).toBeUndefined()
    expect(freeTextFieldsOf(freeText(), RECT).font).toBeUndefined()
  })

  it('has no font for a symbol base font', () => {
    expect(
      freeTextFieldsOf(
        freeText({
          defaultAppearance: '/Helv 9 Tf',
          defaultAppearanceFont: 'ZapfDingbats',
        }),
        RECT
      ).font
    ).toBeUndefined()
  })
})

describe('freeTextFontNameOf', () => {
  const freeText = (over: Partial<AnnotationFactsShape> = {}) =>
    annot(0, { subtype: 'FreeText', ...over })

  it('gives the base font the /DA names as written, else the name in the /DA', () => {
    expect(
      freeTextFontNameOf(
        freeText({
          defaultAppearance: '/Helv 9 Tf',
          defaultAppearanceFont: 'ABCDEF+Calibri',
        })
      )
    ).toBe('ABCDEF+Calibri')
    expect(
      freeTextFontNameOf(
        freeText({
          defaultAppearance: '/F1 9 Tf',
          defaultAppearanceFont: 'HelveticaNeue-Light',
        })
      )
    ).toBe('HelveticaNeue-Light')
    expect(freeTextFontNameOf(freeText({ defaultAppearance: '/Helv 9 Tf' }))).toBe('Helv')
    expect(freeTextFontNameOf(freeText({ defaultAppearance: '/F1 9 Tf' }))).toBe('F1')
  })

  it('reads /AcroForm /DA when the free text has none, and gives none when no font is named', () => {
    expect(freeTextFontNameOf(freeText(), '/TiRo 9 Tf')).toBe('TiRo')
    expect(
      freeTextFontNameOf(freeText({ defaultAppearance: '/Cour 9 Tf' }), '/TiRo 9 Tf')
    ).toBe('Cour')
    expect(freeTextFontNameOf(freeText())).toBeUndefined()
    expect(freeTextFontNameOf(freeText({ defaultAppearance: '0 g' }))).toBeUndefined()
    expect(
      freeTextFontNameOf(
        freeText({ defaultAppearance: '0 g', defaultAppearanceFont: 'Helvetica' })
      )
    ).toBeUndefined()
  })
})

describe('textIconOf', () => {
  it('gives /Name when it is a PDF name Inkbar keeps', () => {
    expect(textIconOf(annot(0, { subtype: 'Text', icon: 'Comment' }))).toBe('Comment')
    expect(textIconOf(annot(0, { subtype: 'Text', icon: 'a b' }))).toBeUndefined()
    expect(textIconOf(annot(0, { subtype: 'Text' }))).toBeUndefined()
  })
})

describe('savedText', () => {
  it('decodes UTF-8 and refuses bytes that are not', () => {
    expect(savedText(new TextEncoder().encode('{"v":1,"é":"✓"}'))).toBe('{"v":1,"é":"✓"}')
    expect(savedText(new Uint8Array([0x7b, 0xff, 0x7d]))).toBeUndefined()
    expect(savedText(undefined)).toBeUndefined()
  })
})
