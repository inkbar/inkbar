import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { OUT_DIR } from './out-files.ts'
import { checkVersions, readVersions, recordVersions } from './versions.ts'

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

describe('recordVersions', () => {
  it('keeps the versions of renderers the run did not draw with', () => {
    const dir = join(OUT_DIR, 'checks', 'versions')
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'versions.json')
    recordVersions({ poppler: '26.08.0', ghostscript: '10.07.1' }, file)
    recordVersions({ quartz: 'PDFKit on macOS 27.2.1' }, file)
    recordVersions({ poppler: '26.09.0' }, file)
    expect(readVersions(file)).toEqual({
      poppler: '26.09.0',
      ghostscript: '10.07.1',
      quartz: 'PDFKit on macOS 27.2.1',
    })
  })
})
