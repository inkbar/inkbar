import { describe, expect, it } from 'vitest'

import { compare, differenceImage, MAX_BLOCK, MAX_SHARE, prepare } from './compare'

import type { Picture } from './types'

/** A plain picture: `compare` reads only width, height and data. */
function image(
  width: number,
  height: number,
  rgb: [number, number, number] = [255, 255, 255]
) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0]
    data[i + 1] = rgb[1]
    data[i + 2] = rgb[2]
    data[i + 3] = 255
  }
  return { width, height, data }
}

function fill(
  img: Picture,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: [number, number, number]
) {
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) {
      const i = (row * img.width + col) * 4
      img.data[i] = rgb[0]
      img.data[i + 1] = rgb[1]
      img.data[i + 2] = rgb[2]
    }
  }
}

const copy = (img: Picture) => ({ ...img, data: new Uint8ClampedArray(img.data) })

const BLACK: [number, number, number] = [0, 0, 0]

/** Lines of glyph-like strokes: 2 px wide, 24 px tall, on a white 600 × 400 page. */
function textPage(): Picture {
  const img = image(600, 400)
  for (let line = 0; line < 8; line++) {
    for (let glyph = 0; glyph < 60; glyph++) {
      fill(img, 40 + glyph * 9, 30 + line * 44, 2, 24, BLACK)
      fill(img, 40 + glyph * 9, 30 + line * 44, 6, 2, BLACK)
    }
  }
  return img
}

/**
 * `img` with every stroke's edge drawn as antialiasing half a pixel over would: the white pixel
 * left of each stroke and the black pixel at its right edge each move 40 grey levels.
 */
function shiftedHalfPixel(img: Picture): Picture {
  const out = copy(img)
  const at = (x: number, y: number) => img.data[(y * img.width + x) * 4]!
  for (let y = 0; y < img.height; y++) {
    for (let x = 1; x < img.width - 1; x++) {
      const i = (y * img.width + x) * 4
      let v: number | undefined
      if (at(x, y) === 255 && at(x + 1, y) === 0) v = 255 - 40
      else if (at(x, y) === 0 && at(x + 1, y) === 255) v = 40
      if (v !== undefined) out.data[i] = out.data[i + 1] = out.data[i + 2] = v
    }
  }
  return out
}

describe('compare', () => {
  it('finds identical images the same', () => {
    const a = textPage()
    const result = compare(a, copy(a))
    expect(result).toEqual({
      share: 0,
      worstBlock: 0,
      unmatchedRun: 0,
      flatShare: 0,
      flatBlock: 0,
      same: true,
    })
  })

  it('finds text whose antialiasing moved by half a pixel the same', () => {
    const a = textPage()
    const result = compare(a, shiftedHalfPixel(a))
    expect(result.same).toBe(true)
  })

  it('finds one missing 20 × 20 glyph box', () => {
    const a = image(400, 400)
    fill(a, 100, 100, 20, 20, BLACK)
    const result = compare(a, image(400, 400))
    expect(result.worstBlock).toBeGreaterThan(MAX_BLOCK)
    expect(result.worstBlock).toBeGreaterThan(0.5)
    expect(result.same).toBe(false)
  })

  it('finds one missing letter of 12 pt text at 2 px per point', () => {
    // An H 17 px tall with 2 px stems, as Helvetica's cap height and stem are at that size, set
    // across the corner of four 16 × 16 blocks as a glyph falls anywhere on a page.
    const a = image(600, 400)
    fill(a, 314, 376, 2, 17, BLACK)
    fill(a, 323, 376, 2, 17, BLACK)
    fill(a, 314, 384, 11, 2, BLACK)
    const b = image(600, 400)
    expect(compare(a, b).same).toBe(false)
  })

  it('finds a missing 1 pt rule, 2 px wide at 2 px per point', () => {
    const a = image(400, 400)
    fill(a, 20, 200, 360, 2, BLACK)
    expect(compare(a, image(400, 400)).same).toBe(false)
  })

  it('finds a missing 200 × 100 image area', () => {
    const a = textPage()
    const b = copy(a)
    for (let y = 150; y < 250; y++) {
      for (let x = 200; x < 400; x++) {
        const v = (x * 7 + y * 3) % 256
        fill(a, x, y, 1, 1, [v, 255 - v, (v * 2) % 256])
      }
    }
    const result = compare(a, b)
    expect(result.share).toBeGreaterThan(MAX_SHARE)
    expect(result.same).toBe(false)
  })

  it('finds a fill colour changed over a tenth of the page', () => {
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 0, 0, 400, 40, [0x33, 0x66, 0x99])
    fill(b, 0, 0, 400, 40, [0x99, 0x66, 0x33])
    const result = compare(a, b)
    expect(result.share).toBeGreaterThan(0.09)
    expect(result.same).toBe(false)
  })

  it('finds a page filled with one flat colour against a white page', () => {
    // As a shading painted over the whole page would be: no edge anywhere, every pixel apart.
    for (const rgb of [
      [128, 128, 128],
      [0x33, 0x66, 0x99],
      [255, 255, 200],
    ] as [number, number, number][]) {
      const result = compare(image(300, 400, rgb), image(300, 400))
      expect(result.share).toBe(1)
      expect(result.same).toBe(false)
    }
  })

  it('finds a missing 1 px rule, a 0.5 pt hairline at 2 px per point', () => {
    const a = image(400, 400)
    fill(a, 20, 200, 360, 1, BLACK)
    const result = compare(a, image(400, 400))
    expect(result.unmatchedRun).toBeGreaterThanOrEqual(360)
    expect(result.same).toBe(false)
  })

  it('finds a missing hairline drawn across two rows at half strength', () => {
    // A 1 px line on a half-pixel boundary, as PDF.js antialiases it.
    const a = image(400, 400)
    fill(a, 20, 200, 360, 2, [128, 128, 128])
    expect(compare(a, image(400, 400)).same).toBe(false)
  })

  it('finds a missing pale grey #E6E6E6 rectangle over a tenth of the page', () => {
    const a = image(400, 400)
    fill(a, 40, 100, 320, 50, [0xe6, 0xe6, 0xe6])
    const result = compare(a, image(400, 400))
    expect(result.flatShare).toBeGreaterThan(0.05)
    expect(result.same).toBe(false)
  })

  it('finds a missing pale tint (255, 255, 210)', () => {
    const a = image(400, 400)
    fill(a, 40, 100, 320, 50, [255, 255, 210])
    expect(compare(a, image(400, 400)).same).toBe(false)
  })

  it('finds strokes the same when one reader snaps them to whole pixels', () => {
    // Measured on corpus-embedpdf-tiling-patterns: PDF.js draws a 2 pt stroke on a half-pixel
    // edge as 112 0 0 0 144, PDFium as 0 0 0 0 255. A one-pixel shift of weight, not a loss.
    const a = image(400, 400)
    const b = image(400, 400)
    for (let x = 13; x < 380; x += 20) {
      fill(a, x, 0, 1, 400, [112, 112, 112])
      fill(a, x + 1, 0, 3, 400, BLACK)
      fill(a, x + 4, 0, 1, 400, [144, 144, 144])
      fill(b, x, 0, 4, 400, BLACK)
    }
    const result = compare(a, b)
    expect(result.unmatchedRun).toBe(0)
    expect(result.same).toBe(true)
  })

  it('finds a 1 px black line the same as a 2 px line at half strength in its place', () => {
    // Poppler draws a hairline one pixel wide and black; PDF.js spreads it over two columns.
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 200, 20, 1, 360, BLACK)
    fill(b, 199, 20, 2, 360, [128, 128, 128])
    expect(compare(a, b).same).toBe(true)
    expect(compare(b, a).same).toBe(true)
  })

  it('finds a hairline the same as the line half a pixel lower, across two rows', () => {
    const a = textPage()
    const b = copy(a)
    fill(a, 20, 380, 560, 1, BLACK)
    fill(b, 20, 380, 560, 2, [128, 128, 128])
    expect(compare(a, b).same).toBe(true)
  })

  it('finds thin table borders the same at another weight', () => {
    // A grid of 1 px black borders against the same grid spread over two rows and columns.
    const a = image(400, 400)
    const b = image(400, 400)
    for (let at = 40; at <= 360; at += 80) {
      fill(a, 40, at, 321, 1, BLACK)
      fill(a, at, 40, 1, 321, BLACK)
      fill(b, 40, at, 322, 2, [128, 128, 128])
      fill(b, at, 40, 2, 322, [128, 128, 128])
    }
    expect(compare(a, b).same).toBe(true)
  })

  it('finds the borders of a table with small cells the same at another weight', () => {
    // Cells 30 px tall: each border runs on through the borders crossing it.
    const a = image(400, 400)
    const b = image(400, 400)
    for (let at = 40; at <= 340; at += 30) {
      fill(a, 40, at, 301, 1, BLACK)
      fill(b, 40, at, 302, 2, [128, 128, 128])
    }
    for (let at = 40; at <= 340; at += 100) {
      fill(a, at, 40, 1, 301, BLACK)
      fill(b, at, 40, 2, 302, [128, 128, 128])
    }
    expect(compare(a, b).same).toBe(true)
  })

  it('finds a rule along the edge of a fill the same at another weight', () => {
    // White on one side of the rule and a lilac fill on the other, as table borders often are.
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 201, 20, 180, 360, [204, 154, 255])
    fill(b, 201, 20, 180, 360, [204, 154, 255])
    fill(a, 200, 20, 1, 360, BLACK)
    fill(b, 199, 20, 1, 360, [132, 132, 132])
    fill(b, 200, 20, 1, 360, [126, 119, 133])
    expect(compare(a, b).same).toBe(true)
  })

  it('finds a white hairline on a dark fill the same at another weight', () => {
    const a = image(400, 400, [0x33, 0x33, 0x33])
    const b = image(400, 400, [0x33, 0x33, 0x33])
    fill(a, 20, 200, 360, 1, [255, 255, 255])
    fill(b, 20, 200, 360, 2, [0x99, 0x99, 0x99])
    expect(compare(a, b).same).toBe(true)
  })

  it('finds a missing white hairline on a dark fill', () => {
    const a = image(400, 400, [0x33, 0x33, 0x33])
    fill(a, 20, 200, 360, 2, [0x99, 0x99, 0x99])
    expect(compare(a, image(400, 400, [0x33, 0x33, 0x33])).same).toBe(false)
  })

  it('finds a rule at another weight the same on the blurred check too', () => {
    // Three black rows against two at half strength differ by more than `CHANNEL_TOLERANCE` once
    // blurred, over more than `MAX_SHARE` of this small page.
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 20, 200, 360, 3, BLACK)
    fill(b, 20, 200, 360, 2, [128, 128, 128])
    const result = compare(a, b)
    expect(result.share).toBe(0)
    expect(result.same).toBe(true)
  })

  it('finds a black hairline against a red one', () => {
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 20, 200, 360, 1, BLACK)
    fill(b, 20, 200, 360, 1, [255, 0, 0])
    expect(compare(a, b).same).toBe(false)
    expect(compare(b, a).same).toBe(false)
  })

  it('finds a black hairline against a red one at half strength across two rows', () => {
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 20, 200, 360, 1, BLACK)
    fill(b, 20, 200, 360, 2, [255, 128, 128])
    expect(compare(a, b).same).toBe(false)
  })

  it('finds a black hairline against a dark red one at half strength', () => {
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 20, 200, 360, 1, BLACK)
    fill(b, 20, 200, 360, 2, [180, 64, 64])
    expect(compare(a, b).same).toBe(false)
  })

  it('finds a hairline moved by more than a pixel', () => {
    for (const by of [2, 3]) {
      const a = image(400, 400)
      const b = image(400, 400)
      fill(a, 20, 200, 360, 1, BLACK)
      fill(b, 20, 200 + by, 360, 2, [128, 128, 128])
      expect(compare(a, b).same, `${by} px`).toBe(false)
    }
  })

  it('finds a dashed hairline against a solid one', () => {
    // Dashes of 3 pt with gaps of 3 pt at 2 px per point, at half strength over two rows, against
    // a solid black hairline.
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 20, 200, 360, 1, BLACK)
    for (let x = 20; x < 380; x += 12) fill(b, x, 200, 6, 2, [128, 128, 128])
    expect(compare(a, b).same).toBe(false)
    expect(compare(b, a).same).toBe(false)
  })

  it('finds a missing hairline at half strength beside a black one', () => {
    // Two rules 8 px apart, one of them left out: the one still there must not cover for it.
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 20, 200, 360, 1, BLACK)
    fill(a, 20, 208, 360, 1, BLACK)
    fill(b, 20, 200, 360, 2, [128, 128, 128])
    expect(compare(a, b).same).toBe(false)
  })

  it('finds a missing glyph box beside a hairline drawn at another weight', () => {
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 20, 200, 360, 1, BLACK)
    fill(b, 20, 200, 360, 2, [128, 128, 128])
    fill(a, 100, 210, 20, 20, BLACK)
    expect(compare(a, b).same).toBe(false)
  })

  it('finds a thin line on a coloured fill drawn in another hue', () => {
    // On yellow, black and blue both darken red and green; blue also brightens blue.
    const cases: [
      string,
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ][] = [
      ['black against blue on yellow', [255, 255, 0], BLACK, [0, 0, 255]],
      ['black against red on cyan', [0, 255, 255], BLACK, [255, 0, 0]],
      ['green against blue on red', [255, 0, 0], [0, 255, 0], [0, 0, 255]],
    ]
    for (const [name, ground, inA, inB] of cases) {
      const a = image(800, 800)
      const b = image(800, 800)
      fill(a, 100, 300, 600, 200, ground)
      fill(b, 100, 300, 600, 200, ground)
      fill(a, 100, 400, 600, 1, inA)
      fill(b, 100, 400, 600, 1, inB)
      expect(compare(a, b).same, name).toBe(false)
      expect(compare(b, a).same, name).toBe(false)
    }
  })

  it('finds a 3 px rule drawn in a tint of its colour', () => {
    // The middle row of a 3 px rule is fully covered, so a paler one is a paler colour, not a
    // thinner line: wrong opacity, transfer or tint.
    const cases: [string, [number, number, number], [number, number, number]][] = [
      ['black against pale grey', BLACK, [200, 200, 200]],
      ['black against mid grey', BLACK, [128, 128, 128]],
      ['red against pink', [255, 0, 0], [255, 128, 128]],
      ['blue against pale blue', [0, 0, 255], [150, 150, 255]],
    ]
    for (const [name, inA, inB] of cases) {
      const a = image(800, 800)
      const b = image(800, 800)
      fill(a, 100, 400, 600, 3, inA)
      fill(b, 100, 400, 600, 3, inB)
      expect(compare(a, b).same, name).toBe(false)
      expect(compare(b, a).same, name).toBe(false)
    }
  })

  it('finds a solid hairline against a dotted one at another weight', () => {
    // Dots and gaps of 1 or 2 px at half strength over two rows: the dots must not stand in for
    // the line across the gaps.
    for (const [on, off] of [
      [2, 2],
      [1, 1],
      [2, 1],
      [1, 2],
    ] as const) {
      const a = image(800, 800)
      const b = image(800, 800)
      fill(a, 100, 400, 600, 1, BLACK)
      for (let x = 100; x < 700; x += on + off) fill(b, x, 400, on, 2, [128, 128, 128])
      expect(compare(a, b).same, `${on}/${off}`).toBe(false)
      expect(compare(b, a).same, `${on}/${off}`).toBe(false)
    }
  })

  it('finds a hairline against a heavier rule that reaches past it', () => {
    const a = image(800, 800)
    const b = image(800, 800)
    fill(a, 100, 400, 600, 1, BLACK)
    fill(b, 100, 400, 600, 3, BLACK)
    expect(compare(a, b).same).toBe(false)
  })

  it('cannot tell a grey hairline from a black one', () => {
    // A 0.5 pt line in 0.5 G against one in 0 G, one pixel wide: a pixel at half strength may
    // be a black line covering half of it. This is a blind spot, pinned so a change shows.
    const a = image(800, 800)
    const b = image(800, 800)
    fill(a, 100, 400, 600, 1, BLACK)
    fill(b, 100, 400, 600, 1, [128, 128, 128])
    expect(compare(a, b).same).toBe(true)
    const c = image(800, 800)
    fill(c, 100, 400, 600, 2, [255, 128, 128])
    const d = image(800, 800)
    fill(d, 100, 400, 600, 2, [255, 0, 0])
    expect(compare(c, d).same).toBe(true)
  })

  it('cannot tell a double hairline from a single line between its two', () => {
    // A blind spot, pinned so a change shows.
    const a = image(800, 800)
    const b = image(800, 800)
    fill(a, 100, 400, 600, 1, BLACK)
    fill(a, 100, 403, 600, 1, BLACK)
    fill(b, 100, 401, 600, 2, [128, 128, 128])
    expect(compare(a, b).same).toBe(true)
  })

  it('cannot see a missing rule a pixel from a paler stripe', () => {
    // Grey stripes every 3 rows, and a black rule between two of them in one picture only. The
    // stripe a pixel away counts as the rule at another weight. A blind spot, pinned.
    const a = image(800, 800)
    const b = image(800, 800)
    for (let y = 350; y < 450; y += 3) {
      fill(a, 100, y, 600, 1, [60, 60, 60])
      fill(b, 100, y, 600, 1, [60, 60, 60])
    }
    fill(a, 100, 400, 600, 1, BLACK)
    expect(compare(a, b).same).toBe(true)
  })

  it('throws on images of different sizes', () => {
    expect(() => compare(image(10, 10), image(10, 11))).toThrow(/size/)
  })

  it('measures each 16 × 16 block, a part block at the edge by its own size', () => {
    // A 20 × 20 image: the block at x 16 to 20 is 4 px wide. Changing it all fills that block.
    const a = image(20, 20)
    const b = image(20, 20)
    fill(b, 16, 0, 4, 16, BLACK)
    const result = compare(a, b)
    expect(result.worstBlock).toBeGreaterThanOrEqual(0.99)
  })
})

describe('differenceImage', () => {
  it('draws the same after compare on prepared pictures as on the pictures alone', () => {
    const a = image(400, 400)
    const b = image(400, 400)
    fill(a, 20, 200, 360, 1, BLACK)
    fill(b, 20, 200, 360, 2, [128, 128, 128])
    fill(a, 100, 210, 20, 20, BLACK)
    const [pa, pb] = [prepare(a), prepare(b)]
    expect(compare(pa, pb).same).toBe(false)
    expect(differenceImage(pa, pb)).toEqual(differenceImage(a, b))
    // Asked again, or the other way round, it works it out afresh.
    expect(differenceImage(pa, pb)).toEqual(differenceImage(a, b))
    expect(differenceImage(pb, pa)).toEqual(differenceImage(b, a))
  })

  it('marks differing pixels red over a grey copy of the first image', () => {
    const a = image(40, 40)
    const b = copy(a)
    fill(b, 10, 10, 10, 10, BLACK)
    const diff = differenceImage(a, b)
    expect([diff.width, diff.height]).toEqual([40, 40])
    const px = (x: number, y: number) => [
      ...diff.data.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 4),
    ]
    expect(px(15, 15)).toEqual([255, 0, 0, 255])
    const [r, g, bl] = px(35, 35)
    expect(r).toBe(g)
    expect(g).toBe(bl)
  })
})

describe('prepare', () => {
  /** Pairs from the cases above: some the same, some different on each of the three checks. */
  function pairs(): [string, Picture, Picture][] {
    const text = textPage()
    const glyph = image(400, 400)
    fill(glyph, 100, 100, 20, 20, BLACK)
    const rule = image(400, 400)
    fill(rule, 20, 200, 360, 1, BLACK)
    const pale = image(400, 400)
    fill(pale, 40, 100, 320, 50, [0xe6, 0xe6, 0xe6])
    const fillA = image(400, 400)
    const fillB = image(400, 400)
    fill(fillA, 0, 0, 400, 40, [0x33, 0x66, 0x99])
    fill(fillB, 0, 0, 400, 40, [0x99, 0x66, 0x33])
    return [
      ['identical text', text, copy(text)],
      ['antialiasing half a pixel over', text, shiftedHalfPixel(text)],
      ['a missing glyph box', glyph, image(400, 400)],
      ['a missing hairline', rule, image(400, 400)],
      ['a missing pale rectangle', pale, image(400, 400)],
      ['a changed fill colour', fillA, fillB],
    ]
  }

  it('gives compare the same result as the pictures themselves, in both orders', () => {
    const verdicts: boolean[] = []
    for (const [name, a, b] of pairs()) {
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        const expected = compare(x, y)
        verdicts.push(expected.same)
        expect(compare(prepare(x), prepare(y)), name).toEqual(expected)
        expect(compare(prepare(x), y), name).toEqual(expected)
      }
    }
    expect(verdicts).toContain(true)
    expect(verdicts).toContain(false)
  })

  it('gives the same result in either order and prepared, for thin lines', () => {
    const black = image(400, 400)
    fill(black, 20, 200, 360, 1, BLACK)
    const half = image(400, 400)
    fill(half, 20, 200, 360, 2, [128, 128, 128])
    const red = image(400, 400)
    fill(red, 20, 200, 360, 1, [255, 0, 0])
    const dashed = image(400, 400)
    for (let x = 20; x < 380; x += 12) fill(dashed, x, 200, 6, 2, [128, 128, 128])
    const moved = image(400, 400)
    fill(moved, 20, 203, 360, 1, BLACK)
    const verdicts: boolean[] = []
    for (const [a, b] of [
      [black, half],
      [black, red],
      [black, dashed],
      [black, moved],
      [half, image(400, 400)],
    ]) {
      const expected = compare(a!, b!)
      verdicts.push(expected.same)
      expect(compare(b!, a!)).toEqual(expected)
      expect(compare(prepare(a!), prepare(b!))).toEqual(expected)
      expect(compare(prepare(b!), a!)).toEqual(expected)
      const image1 = differenceImage(prepare(a!), prepare(b!))
      expect(
        Buffer.from(image1.data).equals(Buffer.from(differenceImage(a!, b!).data))
      ).toBe(true)
    }
    expect(verdicts).toEqual([true, false, false, false, false])
  })

  it('gives differenceImage the same image as the pictures themselves, in both orders', () => {
    for (const [name, a, b] of pairs()) {
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        const expected = differenceImage(x, y)
        const got = differenceImage(prepare(x), prepare(y))
        expect([got.width, got.height], name).toEqual([expected.width, expected.height])
        expect(Buffer.from(got.data).equals(Buffer.from(expected.data)), name).toBe(true)
      }
    }
  })
})
