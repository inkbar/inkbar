import { describe, expect, test } from 'vitest'

import { freeTextFrame, freeTextText, freeTextTextHeight } from './drawing/freetext'
import { EPSILON, layoutText } from './drawing/text/layout'
import { resolveFont, standardMeasure } from './drawing/text/measure'
import { fileTextOffset } from './text-offset'

import type { TextMeasure } from './drawing/types'
import type { FreeTextAnnotation } from './types'

const page = {
  box: { x: 0, y: 0, width: 612, height: 792 },
  rotate: 0,
  userUnit: 1,
} as const

/** A box from a file: x 100 to 244, y 600 to 640, no border. */
const box: FreeTextAnnotation = {
  id: 'pdf:0:9R',
  page: 0,
  opacity: 1,
  createdAt: '2026-10-19T12:00:00.000Z',
  modifiedAt: '2026-10-19T12:00:00.000Z',
  source: 'pdf',
  type: 'freetext',
  rect: { x: 100, y: 600, width: 144, height: 40 },
  width: 0,
  contents: 'Hello',
  defaultStyle: {
    fontFamily: 'Helvetica',
    fontSize: 12,
    textAlign: 'left',
    color: '#151820',
  },
}
const aligned = (
  textAlign: 'left' | 'center' | 'right' | 'justify',
  over: Partial<FreeTextAnnotation> = {}
): FreeTextAnnotation => ({
  ...box,
  ...over,
  defaultStyle: { ...box.defaultStyle, textAlign },
})

const text = (a: FreeTextAnnotation, measure: TextMeasure = standardMeasure) =>
  freeTextText(a, { page, measure })
/** Where Inkbar starts the first line of `a`: its first run with text, on a line with tabs. */
const start = (a: FreeTextAnnotation, measure?: TextMeasure) => {
  const line = text(a, measure).lines[0]!
  return (line.segments?.find((s) => s.text !== '') ?? line).origin
}
const offsetOf = (
  a: FreeTextAnnotation,
  origin: readonly [number, number] | undefined,
  measure: TextMeasure = standardMeasure,
  own = false
) => fileTextOffset(a, origin, page, measure, own)

/** The first baseline of 12-point Helvetica below the top of its area, as the layout has it. */
const BASELINE = layoutText(
  {
    text: 'Hello',
    font: resolveFont('Helvetica', false, false),
    size: 12,
    width: 144,
    align: 'left',
  },
  standardMeasure
).lines[0]!.baseline
/** The width of `Hello` in 12-point Helvetica. */
const HELLO = text(box).lines[0]!.width

/** Every character a tenth wider than the tables have it. */
const wide: TextMeasure = {
  width: (t, font, size) => {
    const m = standardMeasure.width(t, font, size)
    return { ...m, width: m.width * 1.1 }
  },
  vertical: (font) => standardMeasure.vertical(font),
}

const UNPLACED = { unplaced: true }
const LONG = 'alpha beta gamma delta epsilon zeta eta theta'

describe('fileTextOffset', () => {
  test("Inkbar's own start is the layout's: the area's corner, the first baseline down", () => {
    expect(start(box)).toEqual({ x: 100, y: 640 - BASELINE })
    expect(BASELINE).toBeCloseTo(11.358, 3)
  })

  test('is how far along the text and down the page the file starts from there', () => {
    // 2 to the right and 4.642 lower on the page, whose y runs up.
    expect(offsetOf(box, [102, 640 - BASELINE - 4.642])).toEqual({
      offset: { x: 2, y: 4.642, textAlign: 'left' },
    })
  })

  test('is measured from the box the fringe leaves, inside its border', () => {
    const fringed: FreeTextAnnotation = {
      ...box,
      width: 1,
      fringe: { left: 20, top: 5, right: 0, bottom: 0 },
    }
    expect(offsetOf(fringed, [124, 634 - BASELINE - 3])).toEqual({
      offset: { x: 3, y: 3, textAlign: 'left' },
    })
  })

  test('is rounded to a thousandth of a point', () => {
    expect(offsetOf(box, [102.00004, 640 - BASELINE - 4.64204])).toEqual({
      offset: { x: 2, y: 4.642, textAlign: 'left' },
    })
  })

  test('takes no account of an offset the annotation already has', () => {
    const moved: FreeTextAnnotation = {
      ...box,
      textOffset: { x: 9, y: 9, textAlign: 'left' },
    }
    expect(offsetOf(moved, [102, 640 - BASELINE - 4]).offset).toEqual({
      x: 2,
      y: 4,
      textAlign: 'left',
    })
  })

  describe('drawn with it, the first line starts where the file started it', () => {
    const cases = [
      ['left, pushed right', aligned('left'), 3, 2],
      ['right, pushed left', aligned('right'), -3, 2],
      ['centred, pushed right', aligned('center'), 1.5, 2],
      ['centred, pushed left', aligned('center'), -1.5, 3],
      ['left, wrapped', aligned('left', { contents: LONG }), 4, 2],
      ['justified, wrapped', aligned('justify', { contents: LONG }), 4, 2],
      // A first line that starts after a tab.
      ['tabbed', aligned('left', { contents: '\tHello' }), 2, 3],
      ['tabbed, right', aligned('right', { contents: 'a\tb' }), -2, 3],
    ] as const
    test.each(cases)('%s', (_name, a, dx, dy) => {
      const at = start(a)
      const origin = [at.x + dx, at.y - dy] as const
      const { offset, unplaced } = offsetOf(a, origin)
      expect(unplaced).toBeUndefined()
      expect(offset).toEqual({ x: dx, y: dy, textAlign: a.defaultStyle.textAlign })
      const drawn = start({ ...a, textOffset: offset! })
      expect(drawn.x).toBeCloseTo(origin[0], 3)
      expect(drawn.y).toBeCloseTo(origin[1], 3)
      // And what that drawing starts at gives the same offset again.
      expect(offsetOf(a, [drawn.x, drawn.y]).offset).toEqual(offset)
    })

    test('a tabbed first line starts at its first run with text', () => {
      const tabbed = aligned('left', { contents: '\tHello' })
      const [line] = text(tabbed).lines
      expect(line!.segments!.map((s) => s.text)).toEqual(['Hello'])
      const run = line!.segments![0]!.origin
      // The line starts at the area's edge, and its words at the first tab stop.
      expect(line!.origin.x).toBe(100)
      expect(run.x).toBeGreaterThan(120)
      expect(offsetOf(tabbed, [run.x + 2, run.y - 3]).offset).toMatchObject({
        x: 2,
        y: 3,
      })
    })
  })

  describe('is measured with the measure the document lays text out with', () => {
    test.each(['left', 'center', 'right'] as const)('%s', (textAlign) => {
      const a = aligned(textAlign)
      // A file that drew the line where the wider measure puts it, 2 lower: no offset across.
      const at = start(a, wide)
      expect(offsetOf(a, [at.x, at.y - 2], wide).offset).toEqual({
        x: 0,
        y: 2,
        textAlign,
      })
      // Read with the tables' own widths, the same start is an offset across, but for
      // left-aligned text, which starts at the edge whatever its width.
      const narrow = offsetOf(a, [at.x, at.y - 2]).offset!
      if (textAlign === 'left') expect(narrow.x).toBe(0)
      else expect(narrow.x).toBeLessThan(0)
    })
  })

  describe('there is none, and nothing is held against the annotation', () => {
    test('with no start from the file', () => {
      expect(offsetOf(box, undefined)).toEqual({})
    })

    test('with a start that is not two finite numbers', () => {
      expect(offsetOf(box, [Number.NaN, 620])).toEqual({})
      expect(offsetOf(box, [110, Number.POSITIVE_INFINITY])).toEqual({})
      expect(offsetOf(box, [110] as unknown as [number, number])).toEqual({})
    })

    test('when the file starts the line where Inkbar does', () => {
      expect(offsetOf(box, [100, 640 - BASELINE])).toEqual({})
      // Nearer than the rounding tells apart, on either side of the box's edge.
      expect(offsetOf(box, [100.0004, 640 - BASELINE - 0.0004])).toEqual({})
      expect(offsetOf(box, [99.9996, 640 - BASELINE + 0.0004])).toEqual({})
    })

    test('for a box with no text to start', () => {
      expect(offsetOf({ ...box, contents: '' }, [102, 626])).toEqual({})
    })

    test('on a turned page, where a free text stays locked', () => {
      for (const rotate of [90, 180, 270] as const)
        expect(
          fileTextOffset(box, [102, 626], { ...page, rotate }, standardMeasure)
        ).toEqual({})
    })

    test('for anything but a free text', () => {
      const { defaultStyle: _style, ...rest } = box
      expect(
        fileTextOffset(
          { ...rest, type: 'square', color: '#FF0000' },
          [102, 626],
          page,
          standardMeasure
        )
      ).toEqual({})
    })
  })

  describe('a start outside the text box cannot be placed', () => {
    test('the edges are inside, to a thousandth of a point', () => {
      // The box is x 100 to 244 and y 600 to 640.
      const y = 640 - BASELINE
      expect(offsetOf(box, [99.998, y - 1])).toEqual(UNPLACED)
      expect(offsetOf(box, [99.9996, y - 1]).offset).toMatchObject({ x: 0, y: 1 })
      expect(offsetOf(box, [244.0009, y - 1]).offset).toBeUndefined()
      expect(offsetOf(box, [244.002, y - 1])).toEqual(UNPLACED)
      expect(offsetOf(box, [101, 599.998])).toEqual(UNPLACED)
      // A start at the foot is inside the box, and leaves no room for a line: not placed.
      expect(offsetOf(box, [101, 600])).toEqual(UNPLACED)
      expect(offsetOf(box, [101, 599.998])).toEqual(UNPLACED)
      expect(offsetOf(box, [101, 640.002])).toEqual(UNPLACED)
      // Far off the page altogether.
      expect(offsetOf(box, [1e9, -1e9])).toEqual(UNPLACED)
    })

    test('the box is the one the fringe leaves, not the rect with its callout', () => {
      const fringed: FreeTextAnnotation = {
        ...box,
        fringe: { left: 20, top: 0, right: 0, bottom: 0 },
      }
      const y = 640 - BASELINE - 1
      expect(offsetOf(fringed, [119.998, y])).toEqual(UNPLACED)
      expect(offsetOf(fringed, [121, y]).offset).toMatchObject({ x: 1, y: 1 })
    })

    test('whatever the text, an empty one included', () => {
      expect(offsetOf({ ...box, contents: '' }, [50, 620])).toEqual(UNPLACED)
    })
  })

  describe('an offset that does not redraw the file’s text inside the box is not kept', () => {
    const y = 640 - BASELINE - 2

    test('text that would be laid out under the border', () => {
      const bordered: FreeTextAnnotation = { ...box, width: 3 }
      expect(start(bordered)).toEqual({ x: 103, y: 637 - BASELINE })
      // Left of the area, and above it.
      expect(offsetOf(bordered, [101.5, 637 - BASELINE - 2])).toEqual(UNPLACED)
      expect(offsetOf(bordered, [105, 638 - BASELINE])).toEqual(UNPLACED)
      expect(offsetOf(bordered, [105, 637 - BASELINE - 2]).offset).toBeDefined()
    })

    test('left-aligned text pulled left and right-aligned text pushed right: the area would pass the box', () => {
      expect(offsetOf(aligned('left', { width: 4 }), [102, 636 - BASELINE - 1])).toEqual(
        UNPLACED
      )
      const right = aligned('right')
      const at = start(right)
      expect(offsetOf(right, [at.x + 2, at.y - 1])).toEqual(UNPLACED)
      expect(offsetOf(right, [at.x - 2, at.y - 1]).offset).toMatchObject({ x: -2 })
    })

    test('right-aligned lines a file broke earlier than Inkbar does', () => {
      // The file padded its text 2 a side, so its first line is shorter and starts further in
      // than any padding on the right can start Inkbar's.
      const a = aligned('right', {
        contents: 'The quick brown fox jumps over the lazy dog',
      })
      const file = start({
        ...a,
        rect: { x: 102, y: 602, width: 140, height: 36 },
      })
      const first = (b: FreeTextAnnotation) => text(b).lines[0]!.text
      expect(first({ ...a, rect: { x: 102, y: 602, width: 140, height: 36 } })).not.toBe(
        first(a)
      )
      const result = offsetOf(a, [file.x, file.y])
      if (result.offset) {
        const drawn = text({ ...a, textOffset: result.offset })
        expect(start({ ...a, textOffset: result.offset }).x).toBeCloseTo(file.x, 2)
        for (const line of drawn.lines)
          expect(line.origin.x + line.width).toBeLessThanOrEqual(244 + EPSILON)
      } else expect(result).toEqual(UNPLACED)
    })

    test('centred lines whose first break moves with the padding, so no offset settles', () => {
      const a = aligned('center', {
        contents: 'The quick brown fox jumps over the lazy dog',
      })
      const result = offsetOf(a, [118.312, y])
      if (result.offset)
        expect(start({ ...a, textOffset: result.offset }).x).toBeCloseTo(118.312, 2)
      else expect(result).toEqual(UNPLACED)
    })

    test('a text of one line that the padding would break in two', () => {
      // `Hello` in a box 2 points wider than it, pushed 3 to the right.
      const tight: FreeTextAnnotation = {
        ...box,
        rect: { ...box.rect, width: HELLO + 2 },
      }
      expect(offsetOf(tight, [103, 640 - BASELINE - 1])).toEqual(UNPLACED)
      expect(offsetOf(tight, [101.5, 640 - BASELINE - 1]).offset).toMatchObject({
        x: 1.5,
      })
    })

    test('a text that fitted the height of its box and would not with the padding', () => {
      // A box 15 high holds one line of 14.4: started 2 lower, the line would pass its foot,
      // and the editor would grow a box nobody touched.
      const low: FreeTextAnnotation = {
        ...box,
        rect: { ...box.rect, y: 625, height: 15 },
      }
      expect(offsetOf(low, [102, 640 - BASELINE - 2])).toEqual(UNPLACED)
      expect(offsetOf(low, [102, 640 - BASELINE - 0.5]).offset).toMatchObject({ y: 0.5 })
      // One whose text already passed the foot is no worse off.
      const over: FreeTextAnnotation = {
        ...box,
        rect: { ...box.rect, y: 610, height: 30 },
        contents: 'One\nTwo\nThree',
      }
      expect(offsetOf(over, [102, 640 - BASELINE - 2]).offset).toMatchObject({ y: 2 })
    })

    test('a start that leaves the text less than a line of the box, to a hundredth of a point', () => {
      // The box is 40 high and a line 14.4: the text can start 25.6 down and no lower. A
      // start further down is one the layout does not give, however near.
      const down = (y: number) => offsetOf(box, [102, 640 - BASELINE - y])
      expect(down(25.6).offset).toEqual({ x: 2, y: 25.6, textAlign: 'left' })
      expect(down(25.609).offset).toEqual({ x: 2, y: 25.609, textAlign: 'left' })
      expect(start({ ...box, textOffset: down(25.609).offset! }).y).toBeCloseTo(
        640 - BASELINE - 25.6,
        9
      )
      expect(down(25.62)).toEqual(UNPLACED)
      expect(down(25.9)).toEqual(UNPLACED)
    })

    test('centred text the file padded on both sides, its baseline where Inkbar puts it', () => {
      // The padding breaks the file's first line earlier than Inkbar's, so it starts further
      // in. Corrections for it cancel out and end on no offset: that is not "already there".
      const a = aligned('center', {
        contents: 'The quick brown fox jumps over the lazy dog',
      })
      const file = start({ ...a, rect: { ...a.rect, x: 110, width: 124 } })
      const ours = start(a)
      expect(file.y).toBe(ours.y)
      expect(Math.abs(file.x - ours.x)).toBeGreaterThan(1)
      const result = offsetOf(a, [file.x, file.y])
      expect(result).not.toEqual({})
      if (result.offset)
        expect(start({ ...a, textOffset: result.offset }).x).toBeCloseTo(file.x, 2)
      else expect(result).toEqual(UNPLACED)
    })

    test('centred text padded on one side takes a second pass: the padding moves its first break', () => {
      // The file keeps 30 clear on the left: its lines are centred 15 to the right, in a
      // width 30 less, which is where an offset of 15 puts Inkbar's.
      const a = aligned('center', {
        rect: { x: 100, y: 540, width: 144, height: 100 },
        contents: 'The quick brown fox jumps over the lazy dog',
      })
      const padded = { ...a, rect: { ...a.rect, x: 130, width: 114 } }
      const first = (b: FreeTextAnnotation) => text(b).lines[0]!.text
      expect(first(padded)).not.toBe(first(a))
      const file = start(padded)
      // One correction, from the unpadded line, is not the offset.
      expect(Math.abs(file.x - start(a).x - 15)).toBeGreaterThan(1)
      expect(offsetOf(a, [file.x, file.y - 2])).toEqual({
        offset: { x: 15, y: 2, textAlign: 'center' },
      })
    })

    test('a first line a save draws as a picture, with a start a line or more below it', () => {
      // A file saved before such a text's start was marked shows the start of its second line.
      const a: FreeTextAnnotation = {
        ...box,
        rect: { ...box.rect, y: 560, height: 80 },
        contents: '你好\nHello there',
      }
      const second = text(a).lines[1]!.origin
      expect(second.y).toBeCloseTo(640 - BASELINE - 14.4, 6)
      expect(offsetOf(a, [second.x, second.y])).toEqual(UNPLACED)
      // Inkbar's own save, read back from its data, has the mark: its start is its first line's.
      expect(offsetOf(a, [second.x, second.y], standardMeasure, true).offset).toEqual({
        x: 0,
        y: 14.4,
        textAlign: 'left',
      })
      // Less than a line down, or a first line set in a font: an offset like any other.
      expect(offsetOf(a, [second.x + 2, second.y + 10]).offset).toMatchObject({
        x: 2,
        y: 4.4,
      })
      expect(
        offsetOf({ ...a, contents: 'Hi\nHello there' }, [second.x, second.y]).offset
      ).toMatchObject({ y: 14.4 })
    })

    test.each([
      ['a letter with a combining accent Windows ANSI has no code for', 'x\u0301y'],
      ['a zero-width space', '\u200BHi'],
      ['nothing but a soft hyphen', '\u00AD'],
    ])(
      'a first line of %s is one a save shows no text for, as the painter tells',
      (_n, line) => {
        const a: FreeTextAnnotation = {
          ...box,
          rect: { ...box.rect, y: 560, height: 80 },
          contents: `${line}\nHello there`,
        }
        const item = text(a)
        const second = item.lines[1]!.origin
        expect(offsetOf(a, [second.x, second.y])).toEqual(UNPLACED)
        expect(
          offsetOf(a, [second.x, second.y], standardMeasure, true).offset
        ).toMatchObject({
          y: 14.4,
        })
      }
    )
  })

  describe('Inkbar’s own save, read back from its data', () => {
    const y = 640 - BASELINE - 2

    test('keeps the offset its appearance was drawn with, whatever room the box has now', () => {
      // Two lines in a box they fit only without the padding, and a line the padding breaks.
      const two: FreeTextAnnotation = {
        ...box,
        rect: { ...box.rect, y: 610, height: 30 },
        contents: 'One\nTwo',
      }
      expect(offsetOf(two, [102, y])).toEqual(UNPLACED)
      expect(offsetOf(two, [102, y], standardMeasure, true)).toEqual({
        offset: { x: 2, y: 2, textAlign: 'left' },
      })
      const tight: FreeTextAnnotation = {
        ...box,
        rect: { ...box.rect, width: HELLO + 2 },
      }
      expect(offsetOf(tight, [103, y])).toEqual(UNPLACED)
      expect(offsetOf(tight, [103, y], standardMeasure, true)).toEqual({
        offset: { x: 3, y: 2, textAlign: 'left' },
      })
    })

    test('has none when the start is outside the box, under its border, or not one the layout gives', () => {
      expect(offsetOf(box, [50, 620], standardMeasure, true)).toEqual(UNPLACED)
      const bordered: FreeTextAnnotation = { ...box, width: 3 }
      expect(
        offsetOf(bordered, [101.5, 637 - BASELINE - 2], standardMeasure, true)
      ).toEqual(UNPLACED)
      expect(offsetOf(box, [102, 640 - BASELINE - 25.9], standardMeasure, true)).toEqual(
        UNPLACED
      )
    })
  })
})

describe('any text a file laid out its own way is placed whole or not at all', () => {
  /** A generator of the same numbers every run. */
  function random(seed: number) {
    let s = seed
    return () => {
      s = (s * 1664525 + 1013904223) % 4294967296
      return s / 4294967296
    }
  }
  const WORDS =
    'a an the quick brown fox jumps over lazy dogs while extraordinarily long words wrap'.split(
      ' '
    )
  const words = (next: () => number, count: number) =>
    Array.from({ length: count }, () => WORDS[Math.floor(next() * WORDS.length)]!).join(
      ' '
    )
  const CASES = 3000

  // How many of the 3,000 cannot be placed and stay locked: what the check costs. A text the
  // file drew on one line is always placed. Left-aligned and justified, the few that are not are
  // one line across the whole box that the file's padding broke in two. Centred and
  // right-aligned, they are texts of several lines that the file, padded on both sides, broke
  // at other words than Inkbar does with the padding on one.
  test.each([
    ['left', 24],
    ['justify', 24],
    ['center', 1328],
    ['right', 1416],
  ] as const)('%s-aligned: %d of 3,000 cannot be placed', (textAlign, unplacedCount) => {
    const next = random(11)
    let unplaced = 0
    let lines = 0
    for (let i = 0; i < CASES; i++) {
      const border = Math.floor(next() * 3)
      const loose = aligned(textAlign, {
        width: border,
        rect: {
          x: 100,
          y: 500,
          width: 60 + Math.floor(next() * 160),
          height: 30 + Math.floor(next() * 170),
        },
        contents: words(next, 1 + Math.floor(next() * 30)),
      })
      // The file lays the same text out with the same widths in the box less a padding of 0 to
      // 18 a side, and starts its first line where that puts it.
      const pad = Math.round(next() * 18 * 100) / 100
      const inside = (b: FreeTextAnnotation): FreeTextAnnotation => ({
        ...b,
        rect: {
          x: b.rect.x + pad,
          y: b.rect.y + pad,
          width: b.rect.width - 2 * pad,
          height: b.rect.height - 2 * pad,
        },
      })
      // The file's box holds its text: it is at least as tall as the padded lines need.
      const needs =
        freeTextTextHeight(inside(loose), { page, measure: standardMeasure }) +
        2 * (pad + border)
      const a = {
        ...loose,
        rect: { ...loose.rect, height: Math.max(loose.rect.height, Math.ceil(needs)) },
      }
      const padded = inside(a)
      const origin = start(padded)
      const result = offsetOf(a, [origin.x, origin.y])
      if (result.unplaced) {
        unplaced++
        expect(result.offset).toBeUndefined()
        continue
      }
      // No offset at all: Inkbar already starts the text there.
      const drawn = result.offset ? { ...a, textOffset: result.offset } : a
      const at = start(drawn)
      expect(Math.abs(at.x - origin.x), a.contents).toBeLessThanOrEqual(0.01)
      expect(Math.abs(at.y - origin.y), a.contents).toBeLessThanOrEqual(0.01)
      const item = text(drawn)
      const clip = item.clip!.rect
      const { area } = freeTextFrame(drawn, 0)
      expect(area.topLeft.x).toBeGreaterThanOrEqual(clip.x - 0.001)
      expect(area.topLeft.x + area.width).toBeLessThanOrEqual(clip.x + clip.width + 0.001)
      expect(area.topLeft.y).toBeLessThanOrEqual(clip.y + clip.height + 0.001)
      for (const line of item.lines) {
        lines++
        expect(line.origin.x, line.text).toBeGreaterThanOrEqual(clip.x - EPSILON)
        expect(line.origin.x + line.width, line.text).toBeLessThanOrEqual(
          clip.x + clip.width + EPSILON
        )
      }
      // Grown to the height its text needs, as the editor grows it, the last line's descent
      // is inside the clip too.
      const grown = Math.max(0, item.lines.length * 14.4 - area.height)
      const tall = {
        ...drawn,
        rect: {
          ...drawn.rect,
          y: drawn.rect.y - grown,
          height: drawn.rect.height + grown,
        },
      }
      const last = text(tall).lines.at(-1)!
      const { descent } = standardMeasure.vertical(item.font)
      expect(last.origin.y - descent * 12).toBeGreaterThanOrEqual(
        text(tall).clip!.rect.y - 1e-6
      )
    }
    expect(lines).toBeGreaterThan(1000)
    expect(unplaced).toBe(unplacedCount)
  })
})
