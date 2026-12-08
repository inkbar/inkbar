import { describe, expect, it } from 'vitest'

import { notDrawn } from './score-file.ts'

describe('notDrawn', () => {
  it('reads a failure about the page or the whole file as not drawn', () => {
    expect(
      notDrawn({ renderer: 'poppler', reason: 'page 2: timed out' }, 'poppler', 2)
    ).toBe(true)
    expect(
      notDrawn({ renderer: 'inkbar', reason: 'InkError: not a PDF' }, 'inkbar', 3)
    ).toBe(true)
  })

  it('leaves out other pages, other renderers and pictures drawn at another size', () => {
    expect(
      notDrawn({ renderer: 'poppler', reason: 'page 1: timed out' }, 'poppler', 2)
    ).toBe(false)
    expect(
      notDrawn({ renderer: 'pdfjs', reason: 'page 2: timed out' }, 'poppler', 2)
    ).toBe(false)
    const resized = {
      renderer: 'quartz',
      reason: 'page 2: drawn 612 x 792, pages.json has 1224 x 1584',
    }
    expect(notDrawn(resized, 'quartz', 2)).toBe(false)
  })
})
