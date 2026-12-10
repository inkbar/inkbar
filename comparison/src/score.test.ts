import { describe, expect, it } from 'vitest'

import { counts, fit, pageResult, standsAlone } from './score.ts'
import { RENDERERS } from './types.ts'

import type { PageResult, Picture, Renderer } from './types.ts'

function picture(width: number, height: number, grey = 255): Picture {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(grey) }
}

/** A white picture with a dark square, so it is not blank. */
function marked(width = 40, height = 40): Picture {
  const pic = picture(width, height)
  for (let y = 10; y < 30; y++) {
    for (let x = 10; x < 30; x++) {
      const i = (y * width + x) * 4
      pic.data[i] = pic.data[i + 1] = pic.data[i + 2] = 0
    }
  }
  return pic
}

const pairs = RENDERERS.flatMap((a, i) => RENDERERS.slice(i + 1).map((b) => `${a}|${b}`))

function page(
  agreeing: string[],
  over: Partial<PageResult> = {},
  drawn: Renderer[] = [...RENDERERS]
): PageResult {
  const agree: Record<string, boolean> = {}
  for (const key of pairs) {
    const [a, b] = key.split('|') as [Renderer, Renderer]
    if (drawn.includes(a) && drawn.includes(b)) agree[key] = agreeing.includes(key)
  }
  return {
    set: 'fixtures',
    file: 'f',
    page: 1,
    group: 'comparable',
    drawn,
    blank: false,
    agree,
    ...over,
  }
}

describe('fit', () => {
  it('crops two pictures that differ by at most 2 pixels to the common size', () => {
    const a = marked(40, 40)
    const b = marked(42, 38)
    const fitted = fit(a, b)
    expect(fitted).not.toBeNull()
    for (const pic of fitted!) {
      expect(pic.width).toBe(40)
      expect(pic.height).toBe(38)
      expect(pic.data.length).toBe(40 * 38 * 4)
    }
    // From the top-left: the first row of the cropped b is the first 40 pixels of b's row.
    const [, cb] = fitted!
    expect(cb.data[(15 * 40 + 15) * 4]).toBe(0)
    expect(cb.data[(5 * 40 + 5) * 4]).toBe(255)
  })

  it('returns null when a side differs by 3 pixels', () => {
    expect(fit(picture(40, 40), picture(43, 40))).toBeNull()
    expect(fit(picture(40, 40), picture(40, 37))).toBeNull()
  })

  it('records a pair that cannot be fitted as not agreeing', () => {
    const result = pageResult({
      set: 'fixtures',
      file: 'f',
      page: 1,
      group: 'comparable',
      drawings: { inkbar: marked(40, 40), pdfjs: marked(43, 40) },
    })
    expect(result.agree).toEqual({ 'inkbar|pdfjs': false })
  })
})

describe('pageResult', () => {
  const base = { set: 'outside', file: 'f', page: 2, group: 'comparable' } as const

  it('agrees on all ten pairs for five identical pictures', () => {
    const drawings = Object.fromEntries(RENDERERS.map((r) => [r, marked()]))
    const result = pageResult({ ...base, drawings })
    expect(Object.keys(result.agree)).toEqual(pairs)
    expect(Object.values(result.agree).every(Boolean)).toBe(true)
    expect(result.drawn).toEqual([...RENDERERS])
    expect(result.blank).toBe(false)
  })

  it('gives six pairs and four drawn when one renderer is missing', () => {
    const drawings = Object.fromEntries(
      RENDERERS.filter((r) => r !== 'poppler').map((r) => [r, marked()])
    )
    const result = pageResult({ ...base, drawings })
    expect(Object.keys(result.agree)).toHaveLength(6)
    expect(result.drawn).toHaveLength(4)
    expect(result.drawn).not.toContain('poppler')
  })

  it('marks five all-white pictures blank', () => {
    const drawings = Object.fromEntries(RENDERERS.map((r) => [r, picture(40, 40)]))
    expect(pageResult({ ...base, drawings }).blank).toBe(true)
  })

  it('reports each pair that differs and could be fitted', () => {
    const seen: string[] = []
    pageResult({
      ...base,
      drawings: { inkbar: marked(), pdfjs: picture(40, 40) },
      onDifference: (a, b) => seen.push(`${a}|${b}`),
    })
    expect(seen).toEqual(['inkbar|pdfjs'])
  })
})

describe('counts', () => {
  it('counts a page every pair of which agrees', () => {
    const c = counts([page(pairs)], 'fixtures')
    expect(c.pages).toBe(1)
    expect(c.split).toBe(0)
    for (const r of RENDERERS) {
      expect(c.byRenderer[r].agreesWithMost).toBe(1)
      expect(c.byRenderer[r].standsAlone).toBe(0)
    }
  })

  it('counts a renderer that agrees with nobody as standing alone', () => {
    const others = pairs.filter((p) => !p.includes('inkbar'))
    const c = counts([page(others)], 'fixtures')
    expect(c.byRenderer.inkbar.standsAlone).toBe(1)
    expect(c.byRenderer.inkbar.agreesWithMost).toBe(0)
    for (const r of RENDERERS.filter((x) => x !== 'inkbar')) {
      expect(c.byRenderer[r].agreesWithMost).toBe(1)
      expect(c.byRenderer[r].standsAlone).toBe(0)
    }
    expect(c.split).toBe(0)
  })

  it('takes each renderer from its own four verdicts when agreement is not transitive', () => {
    const c = counts([page(pairs.filter((p) => p !== 'pdfjs|ghostscript'))], 'fixtures')
    // pdfjs and ghostscript each lose one pair and keep three; poppler keeps four.
    for (const r of RENDERERS) expect(c.byRenderer[r].agreesWithMost).toBe(1)
    expect(c.split).toBe(0)
  })

  it('counts a page where no renderer has three agreeing pairs as split', () => {
    const c = counts([page(['inkbar|pdfjs', 'poppler|ghostscript'])], 'fixtures')
    expect(c.split).toBe(1)
    for (const r of RENDERERS) expect(c.byRenderer[r].agreesWithMost).toBe(0)
  })

  it('leaves a page with four drawn out of pages and adds to notDrawn', () => {
    const drawn = RENDERERS.filter((r) => r !== 'quartz')
    const c = counts([page([], {}, drawn)], 'fixtures')
    expect(c.pages).toBe(0)
    expect(c.byRenderer.quartz.notDrawn).toBe(1)
    expect(c.byRenderer.inkbar.notDrawn).toBe(0)
  })

  it('counts a standard-fonts page only under groups', () => {
    const c = counts([page(pairs, { group: 'standard-fonts' })], 'fixtures')
    expect(c.pages).toBe(0)
    expect(c.groups['standard-fonts']).toBe(1)
    expect(c.groups.comparable).toBe(0)
    for (const r of RENDERERS) {
      expect(c.byRenderer[r]).toEqual({
        agreesWithMost: 0,
        standsAlone: 0,
        agreesWithInkbar: 0,
        notDrawn: 0,
      })
    }
  })

  it('counts blank pages within pages, and only pages of the asked set', () => {
    const c = counts(
      [page(pairs, { blank: true }), page(pairs, { set: 'outside' })],
      'fixtures'
    )
    expect(c.pages).toBe(1)
    expect(c.blank).toBe(1)
  })

  it('has agreesWithInkbar equal to pages for Inkbar and the pair verdict for the rest', () => {
    const c = counts(
      [page(pairs), page(pairs.filter((p) => p !== 'inkbar|pdfjs'))],
      'fixtures'
    )
    expect(c.byRenderer.inkbar.agreesWithInkbar).toBe(c.pages)
    expect(c.byRenderer.pdfjs.agreesWithInkbar).toBe(1)
    expect(c.byRenderer.quartz.agreesWithInkbar).toBe(2)
  })
})

describe('standsAlone', () => {
  it('is false where Inkbar agrees with none but the other four do not all agree', () => {
    const others = pairs.filter(
      (key) => !key.includes('inkbar') && key !== 'pdfjs|quartz'
    )
    expect(standsAlone(page(others), 'inkbar')).toBe(false)
    expect(standsAlone(page([...others, 'pdfjs|quartz']), 'inkbar')).toBe(true)
  })
})
