import { describe, expect, it } from 'vitest'

import {
  emptyFormExtras,
  fontFromBaseName,
  INKBAR_DATA_MAX_BYTES,
  pdfjsIdOfRef,
  refOfPdfjsId,
  type PdfRef,
} from './file-extras'

describe('refOfPdfjsId', () => {
  it('reads PDF.js object ids', () => {
    expect(refOfPdfjsId('12R')).toEqual({ kind: 'ref', num: 12, gen: 0 })
    expect(refOfPdfjsId('12R3')).toEqual({ kind: 'ref', num: 12, gen: 3 })
    expect(refOfPdfjsId('annot_4')).toBeUndefined()
    expect(refOfPdfjsId('R')).toBeUndefined()
  })
})

describe('fontFromBaseName', () => {
  it.each([
    ['Helvetica', { fontFamily: 'Helvetica' }],
    ['Helv', { fontFamily: 'Helvetica' }],
    [
      'Helvetica-BoldOblique',
      { fontFamily: 'Helvetica', fontWeight: 'bold', fontStyle: 'italic' },
    ],
    ['Times-Roman', { fontFamily: 'Times' }],
    ['TiRo', { fontFamily: 'Times' }],
    ['TimesNewRomanPS-BoldMT', { fontFamily: 'Times', fontWeight: 'bold' }],
    ['Times-Italic', { fontFamily: 'Times', fontStyle: 'italic' }],
    ['Courier', { fontFamily: 'Courier' }],
    ['Cour', { fontFamily: 'Courier' }],
    ['CourierNewPSMT', { fontFamily: 'Courier' }],
    ['ABCDEF+ArialMT', { fontFamily: 'Arial' }],
    ['Arial,Bold', { fontFamily: 'Arial', fontWeight: 'bold' }],
    ['Arial-BoldMT', { fontFamily: 'Arial', fontWeight: 'bold' }],
    ['Symbol', undefined],
    ['ZapfDingbats', undefined],
    ['ZaDb', undefined],
  ])('%s', (name, expected) => {
    expect(fontFromBaseName(name)).toEqual(expected)
  })
})

describe('fontFromBaseName with knownOnly', () => {
  it('gives nothing for a family outside Helvetica, Times and Courier', () => {
    expect(fontFromBaseName('Courgette', true)).toBeUndefined()
    expect(fontFromBaseName('F1', true)).toBeUndefined()
    expect(fontFromBaseName('TiRo', true)).toEqual({ fontFamily: 'Times' })
  })
})

const ref = (num: number): PdfRef => ({ kind: 'ref', num, gen: 0 })

describe('pdfjsIdOfRef', () => {
  it('gives the id PDF.js uses, which refOfPdfjsId reads back', () => {
    expect(pdfjsIdOfRef(ref(12))).toBe('12R')
    expect(pdfjsIdOfRef({ kind: 'ref', num: 12, gen: 3 })).toBe('12R3')
    expect(refOfPdfjsId(pdfjsIdOfRef({ kind: 'ref', num: 7, gen: 2 }))).toEqual({
      kind: 'ref',
      num: 7,
      gen: 2,
    })
  })
})

describe('INKBAR_DATA_MAX_BYTES', () => {
  it('is 8 MB', () => {
    expect(INKBAR_DATA_MAX_BYTES).toBe(8 * 1024 * 1024)
  })
})

describe('emptyFormExtras', () => {
  it('gives a fresh, empty value each time', () => {
    const a = emptyFormExtras()
    expect(a.submits.size).toBe(0)
    expect(a.widgets.size).toBe(0)
    a.submits.set('1R', {} as never)
    expect(emptyFormExtras().submits.size).toBe(0)
  })
})
