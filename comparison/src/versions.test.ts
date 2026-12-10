import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { OUT_DIR } from './out-files.ts'
import { checkVersions, claimVersions, hasDrawings, readVersions } from './versions.ts'

const all = {
  inkbar: '0.21.0 (PDFium v8165.15)',
  pdfjs: '6.4.299',
  poppler: '26.08.0',
  ghostscript: '10.07.1',
  quartz: 'PDFKit on macOS 27.2.1',
}

describe('checkVersions', () => {
  it('gives the versions the drawings were made with when they match the installed ones', () => {
    expect(checkVersions(all, { inkbar: all.inkbar, pdfjs: all.pdfjs })).toEqual(all)
  })

  it('refuses a renderer whose drawings carry no recorded version', () => {
    const { quartz: _, ...rest } = all
    expect(() => checkVersions(rest, {})).toThrow(/no version recorded for quartz/)
  })

  it('refuses a renderer installed at another version than it drew with', () => {
    expect(() => checkVersions(all, { poppler: '26.09.0' })).toThrow(
      /poppler drew with 26\.08\.0 but 26\.09\.0 is installed/
    )
  })
})

describe('claimVersions', () => {
  const dir = join(OUT_DIR, 'checks', 'versions')
  const file = join(dir, 'versions.json')
  const fresh = () => {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(join(dir, 'outside', '000001'), { recursive: true })
  }
  const drawn = (renderer: string) =>
    writeFileSync(join(dir, 'outside', '000001', `page-1-${renderer}.png`), '')

  it('records a version when none is recorded, keeping the other renderers', () => {
    fresh()
    claimVersions({ poppler: '26.08.0', ghostscript: '10.07.1' }, { file, outDir: dir })
    claimVersions({ quartz: 'PDFKit on macOS 27.2.1' }, { file, outDir: dir })
    expect(readVersions(file)).toEqual({
      poppler: '26.08.0',
      ghostscript: '10.07.1',
      quartz: 'PDFKit on macOS 27.2.1',
    })
  })

  it('accepts the version already recorded', () => {
    fresh()
    drawn('poppler')
    claimVersions({ poppler: '26.08.0' }, { file, outDir: dir })
    expect(() =>
      claimVersions({ poppler: '26.08.0' }, { file, outDir: dir })
    ).not.toThrow()
  })

  it("refuses another version while the renderer's drawings are kept, and records nothing", () => {
    fresh()
    claimVersions({ poppler: '26.08.0', ghostscript: '10.07.1' }, { file, outDir: dir })
    drawn('poppler')
    expect(() =>
      claimVersions({ poppler: '26.09.0', ghostscript: '10.07.2' }, { file, outDir: dir })
    ).toThrow(
      /poppler drew the drawings kept with 26\.08\.0, but 26\.09\.0 is installed: delete its drawings/
    )
    expect(readVersions(file)).toEqual({ poppler: '26.08.0', ghostscript: '10.07.1' })
  })

  it('records another version once the renderer has no drawings', () => {
    fresh()
    claimVersions({ poppler: '26.08.0' }, { file, outDir: dir })
    drawn('ghostscript')
    claimVersions({ poppler: '26.09.0' }, { file, outDir: dir })
    expect(readVersions(file)).toEqual({ poppler: '26.09.0' })
  })
})

describe('hasDrawings', () => {
  it('finds a page picture by the renderer in either set, and only its own', () => {
    const dir = join(OUT_DIR, 'checks', 'versions-drawings')
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(join(dir, 'fixtures', 'a'), { recursive: true })
    writeFileSync(join(dir, 'fixtures', 'a', 'page-2-inkbar.png'), '')
    writeFileSync(join(dir, 'fixtures', 'a', 'page-2-inkbar-pdfjs-diff.png'), '')
    expect(hasDrawings('inkbar', dir)).toBe(true)
    expect(hasDrawings('pdfjs', dir)).toBe(false)
    expect(hasDrawings('quartz', dir)).toBe(false)
  })
})
