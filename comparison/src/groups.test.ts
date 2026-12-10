import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { groupOf, parseFonts, readFacts, STANDARD_14, type FileFacts } from './groups'
import { hasTool } from './has-tool'

const facts = (
  fonts: FileFacts['fonts'],
  annotationsWithoutAppearance = 0
): FileFacts => ({
  fonts,
  annotationsWithoutAppearance,
})
const loose = (name: string) => facts([{ name, embedded: false }])

describe('groupOf', () => {
  it('puts a file with no fonts and no annotations in comparable', () => {
    expect(groupOf(facts([]))).toBe('comparable')
  })

  it('puts a file whose fonts are all embedded in comparable', () => {
    expect(groupOf(facts([{ name: 'ABCDEF+Garamond', embedded: true }]))).toBe(
      'comparable'
    )
  })

  it.each([
    'Helvetica',
    'ABCDEF+Helvetica-Bold',
    'Times-Roman',
    'Courier-Oblique',
    'Symbol',
    'ZapfDingbats',
    'Arial',
    'ArialMT',
    'TimesNewRoman',
    'TimesNewRomanPSMT',
    'CourierNew',
    'Arial-BoldMT',
    'Arial-ItalicMT',
    'Arial-BoldItalicMT',
    'TimesNewRomanPS-BoldMT',
  ])('puts %s, not embedded, in standard-fonts', (name) => {
    expect(groupOf(loose(name))).toBe('standard-fonts')
  })

  it('puts a font outside the standard set, not embedded, in other-fonts', () => {
    expect(groupOf(loose('MSung-Light'))).toBe('other-fonts')
  })

  it('puts other-fonts first when a standard font is missing beside it', () => {
    expect(
      groupOf(
        facts([
          { name: 'Helvetica', embedded: false },
          { name: 'MSung-Light', embedded: false },
        ])
      )
    ).toBe('other-fonts')
  })

  it('puts an annotation without an appearance first, even with fonts missing', () => {
    expect(groupOf(facts([{ name: 'MSung-Light', embedded: false }], 1))).toBe(
      'no-appearance'
    )
  })

  it('lists the fourteen standard names', () => {
    expect(STANDARD_14.size).toBe(14)
  })
})

const fixture = (dir: string, name: string) =>
  fileURLToPath(new URL(`../../fixtures/${dir}/${name}.pdf`, import.meta.url))

describe.skipIf(!hasTool('pdffonts'))('readFacts', () => {
  it('reads text-simple as standard-fonts', () => {
    const read = readFacts(fixture('pdf', 'text-simple'))
    expect(read.fonts).toEqual([{ name: 'Helvetica', embedded: false }])
    expect(groupOf(read)).toBe('standard-fonts')
  })

  it('reads a corpus file with no fonts as comparable', () => {
    expect(groupOf(readFacts(fixture('corpus', 'alpha_composite')))).toBe('comparable')
  })

  it('reads a file with annotations that have no /AP as no-appearance', () => {
    const read = readFacts(fixture('pdf', 'annotated-notes-threaded'))
    expect(read.annotationsWithoutAppearance).toBeGreaterThan(0)
    expect(groupOf(read)).toBe('no-appearance')
  })

  it('does not count a file whose annotations all have an appearance', () => {
    expect(readFacts(fixture('pdf', 'acroform-basic')).annotationsWithoutAppearance).toBe(
      0
    )
  })

  it('reads an encrypted file with its password', () => {
    const read = readFacts(fixture('pdf', 'encrypted-aes'), 'inkbar')
    expect(read.fonts).toEqual([{ name: 'Helvetica', embedded: false }])
  })

  it('throws on an encrypted file read without its password', () => {
    expect(() => readFacts(fixture('pdf', 'encrypted-aes'))).toThrow(/password/i)
  })

  it('throws on a file that is not a PDF', () => {
    const out = fileURLToPath(new URL('../.out/', import.meta.url))
    mkdirSync(out, { recursive: true })
    const junk = `${out}junk.pdf`
    writeFileSync(junk, 'these bytes are not a PDF')
    expect(() => readFacts(junk)).toThrow()
  })
})

describe('parseFonts', () => {
  const table = [
    'name                                 type              encoding         emb sub uni object ID',
    '------------------------------------ ----------------- ---------------- --- --- --- ---------',
    'ABCDEF+Helvetica                     Type 1C           WinAnsi          yes yes no       8  0',
    'Times-Roman                          Type 1            WinAnsi          no  no  no       9  0',
  ].join('\n')

  it('reads each font and whether it is embedded', () => {
    expect(parseFonts(table)).toEqual([
      { name: 'ABCDEF+Helvetica', embedded: true },
      { name: 'Times-Roman', embedded: false },
    ])
  })

  it('reads no fonts from empty output or a table with no rows', () => {
    expect(parseFonts('')).toEqual([])
    expect(parseFonts(table.split('\n').slice(0, 2).join('\n'))).toEqual([])
  })

  it('refuses output whose header it does not recognise, so a file is never comparable by mistake', () => {
    expect(() => parseFonts('Syntax Error: something\nname type\n')).toThrow(/pdffonts/)
    expect(() => parseFonts(table.replace(' emb ', ' xxx '))).toThrow(/pdffonts/)
  })
})
