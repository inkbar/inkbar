// Reaches the Mac over SSH, so it runs only when QUARTZ_HOST names it:
//   QUARTZ_HOST=apollo pnpm test --maxWorkers=4 src/quartz.test.ts
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { compare } from './compare.ts'
import { drawPage, installed } from './draw-cli.ts'
import { OUT_DIR, writeWhole } from './out-files.ts'
import { readPng } from './png.ts'
import { drawWithQuartz, shellQuote } from './quartz.ts'

/** A PDF of US Letter pages, each one flat fill of the whole page drawn by `fills`. */
function flatPdf(fills: string[]): string {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>']
  const kids = fills.map((_, i) => `${3 + 2 * i} 0 R`).join(' ')
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${fills.length} >>`)
  for (const [i, fill] of fills.entries()) {
    const content = `${fill}\n0 0 612 792 re f\n`
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + 2 * i} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}endstream`
    )
  }
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return pdf
}

/** The names of the chunks in the PNG at `path`. */
function chunks(path: string): string[] {
  const bytes = readFileSync(path)
  const names: string[] = []
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    names.push(bytes.toString('latin1', at + 4, at + 8))
  }
  return names
}

it('quotes a word for the Mac shell', () => {
  expect(shellQuote("it's")).toBe(`'it'\\''s'`)
})

describe.skipIf(!process.env.QUARTZ_HOST || !installed('poppler'))('Quartz', () => {
  it('draws a flat grey page as Poppler does, with no gamma or profile chunk', async () => {
    const dir = join(OUT_DIR, 'checks', 'flat-grey')
    rmSync(dir, { force: true, recursive: true })
    const pdf = join(dir, 'flat-grey.pdf')
    // Page 1 is grey in DeviceGray, page 2 the same grey in DeviceRGB.
    writeWhole(pdf, flatPdf(['0.5 g', '0.5 0.5 0.5 rg']))
    const { pages, macos } = await drawWithQuartz([{ pdf, pages: [1, 2] }])
    expect(macos).toMatch(/^\d+\.\d+/)
    for (const result of pages[0]!) {
      if (!('picture' in result)) throw new Error(result.reason)
      const poppler = join(dir, `page-${result.page}-poppler.png`)
      expect(await drawPage('poppler', pdf, result.page, poppler)).toBeUndefined()
      const quartz = readPng(result.picture)
      expect(chunks(result.picture)).not.toContain('gAMA')
      expect(chunks(result.picture)).not.toContain('iCCP')
      expect(compare(quartz, readPng(poppler)).same).toBe(true)
    }
    rmSync(join(OUT_DIR, 'quartz-out'), { force: true, recursive: true })
  }, 120_000)
})
