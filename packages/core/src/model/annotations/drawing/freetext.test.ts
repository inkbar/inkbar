import { describe, expect, test } from 'vitest'

import { describeAnnotation } from './describe'
import { describeFreeText, freeTextFrame, freeTextTextHeight } from './freetext'
import { layoutText } from './text/layout'
import { resolveFont, standardMeasure } from './text/measure'

import type { FreeTextAnnotation } from '../types'
import type { DrawContext, DrawItem, Drawing } from './types'

const base = {
  id: 'a',
  page: 0,
  opacity: 1,
  createdAt: '2026-10-19T12:00:00.000Z',
  modifiedAt: '2026-10-19T12:00:00.000Z',
  source: 'session',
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
} as const

const box: FreeTextAnnotation = { ...base }

const context = (
  rotate: 0 | 90 | 180 | 270 = 0,
  pageBox = { x: 0, y: 0, width: 612, height: 792 }
): DrawContext => ({
  page: { box: pageBox, rotate, userUnit: 1 },
  measure: standardMeasure,
})

/** The items of the one group a text box is drawn in. */
function inner(d: Drawing): readonly DrawItem[] {
  const [group] = d.items
  if (group?.kind !== 'group') throw new Error('expected one group')
  return group.items
}

const roles = (d: Drawing): (string | undefined)[] => inner(d).map((i) => i.role)

function text(d: Drawing): Extract<DrawItem, { kind: 'text' }> {
  const item = inner(d).find((i) => i.kind === 'text')
  if (item?.kind !== 'text') throw new Error('expected a text item')
  return item
}

describe('a text offset from the file', () => {
  const offset = { x: 2, y: 4.5, textAlign: 'left' } as const
  // A box 144 by 40 with a 2-point border: its area is 140 by 36, from (102, 638).
  const fromFile: FreeTextAnnotation = {
    ...base,
    source: 'pdf',
    width: 2,
    textOffset: offset,
  }
  const { textOffset: _offset, ...plain } = fromFile
  const aligned = (
    textAlign: 'left' | 'center' | 'right' | 'justify',
    textOffset: FreeTextAnnotation['textOffset']
  ): FreeTextAnnotation => ({
    ...plain,
    defaultStyle: { ...base.defaultStyle, textAlign },
    ...(textOffset ? { textOffset } : {}),
  })

  test('is padding inside the text area: it starts lower and further along, and ends where it did', () => {
    const still = freeTextFrame(plain, 0)
    expect(still.area).toEqual({ topLeft: { x: 102, y: 638 }, width: 140, height: 36 })
    const moved = freeTextFrame(fromFile, 0)
    expect(moved.area).toEqual({
      topLeft: { x: 104, y: 633.5 },
      width: 138,
      height: 31.5,
    })
    // The box, its border and its corner are as they were.
    expect({ ...moved, area: still.area }).toEqual(still)
  })

  test('across, the edge on the side the text is aligned to moves by x, and the other stays', () => {
    const area = (a: FreeTextAnnotation) => {
      const { topLeft, width } = freeTextFrame(a, 0).area
      return [topLeft.x, topLeft.x + width]
    }
    // Left and justified: the left edge.
    expect(area(aligned('left', { x: 3, y: 0, textAlign: 'left' }))).toEqual([105, 242])
    expect(area(aligned('justify', { x: 3, y: 0, textAlign: 'justify' }))).toEqual([
      105, 242,
    ])
    // Right: the right edge, by a negative x.
    expect(area(aligned('right', { x: -3, y: 0, textAlign: 'right' }))).toEqual([
      102, 239,
    ])
    // Centred: its centre moves by 1.5, so it gives up 3 on the side it moves away from.
    expect(area(aligned('center', { x: 1.5, y: 0, textAlign: 'center' }))).toEqual([
      105, 242,
    ])
    expect(area(aligned('center', { x: -1.5, y: 0, textAlign: 'center' }))).toEqual([
      102, 239,
    ])
  })

  test('moves every line and its underline, and leaves the box, the clip and the bounds', () => {
    const style = { ...base.defaultStyle, textDecoration: 'underline' } as const
    const a = { ...fromFile, contents: 'One\nTwo', defaultStyle: style }
    const b = { ...plain, contents: 'One\nTwo', defaultStyle: style }
    const moved = describeFreeText(a, context())
    const still = describeFreeText(b, context())
    expect(moved.bounds).toEqual(still.bounds)
    expect(text(moved).clip).toEqual(text(still).clip)
    expect(inner(moved).filter((i) => i.kind !== 'text')).toEqual(
      inner(still).filter((i) => i.kind !== 'text')
    )
    const by = (p: { x: number; y: number }) => ({ x: p.x + 2, y: p.y - 4.5 })
    expect(text(moved).lines).toHaveLength(2)
    text(moved).lines.forEach((line, i) => {
      const was = text(still).lines[i]!
      expect(line.origin).toEqual(by(was.origin))
      expect(line.underline!.from).toEqual(by(was.underline!.from))
      expect(line.underline!.to).toEqual(by(was.underline!.to))
      expect(line.text).toBe(was.text)
    })
  })

  test('lines wrap in the narrower area, and the text is as tall as those lines', () => {
    const contents = 'alpha beta gamma delta epsilon zeta eta theta'
    const wide = { ...plain, contents }
    const narrow = {
      ...wide,
      textOffset: { x: 30, y: 4.5, textAlign: 'left' } as const,
    }
    const lines = (a: FreeTextAnnotation) => text(describeFreeText(a, context())).lines
    // What the same text breaks to in a box 30 narrower with no offset.
    const twin = { ...wide, rect: { ...wide.rect, width: wide.rect.width - 30 } }
    expect(lines(narrow).map((l) => l.text)).toEqual(lines(twin).map((l) => l.text))
    expect(lines(narrow).length).toBeGreaterThan(lines(wide).length)
    expect(freeTextTextHeight(narrow, context())).toBe(
      freeTextTextHeight(twin, context())
    )
    expect(freeTextTextHeight(narrow, context())).toBeCloseTo(
      lines(narrow).length * 14.4,
      9
    )
    // Every line ends inside the area the box had.
    for (const line of lines(narrow))
      expect(line.origin.x + line.width).toBeLessThanOrEqual(242 + 1 / 64 + 1e-6)
  })

  describe('aligned otherwise than it was measured with', () => {
    const measured = { x: 3, y: 4.5, textAlign: 'left' } as const
    const down = { x: 0, y: 4.5, textAlign: 'left' } as const

    test.each(['center', 'right'] as const)(
      'left to %s: the part across is not applied, and the part down still is',
      (textAlign) => {
        const style = { ...base.defaultStyle, textAlign }
        const changed = { ...plain, defaultStyle: style, textOffset: measured }
        const twin = { ...plain, defaultStyle: style, textOffset: { ...down, textAlign } }
        expect(freeTextFrame(changed, 0)).toEqual(freeTextFrame(twin, 0))
        expect(freeTextFrame(changed, 0).area).toEqual({
          topLeft: { x: 102, y: 633.5 },
          width: 140,
          height: 31.5,
        })
        expect(text(describeFreeText(changed, context())).lines).toEqual(
          text(describeFreeText(twin, context())).lines
        )
      }
    )

    test.each([
      ['left', 'justify'],
      ['justify', 'left'],
    ] as const)(
      '%s to %s: both start their lines at the left edge, so the offset is applied whole',
      (from, to) => {
        const was = { x: 3, y: 4.5, textAlign: from } as const
        expect(freeTextFrame(aligned(to, was), 0)).toEqual(
          freeTextFrame(aligned(from, was), 0)
        )
        expect(freeTextFrame(aligned(to, was), 0).area).toEqual({
          topLeft: { x: 105, y: 633.5 },
          width: 137,
          height: 31.5,
        })
      }
    )

    test.each([
      ['right', 'left'],
      ['right', 'center'],
      ['center', 'left'],
      ['center', 'right'],
    ] as const)('%s to %s', (from, to) => {
      const was = { x: -3, y: 2, textAlign: from } as const
      expect(freeTextFrame(aligned(to, was), 0).area).toEqual({
        topLeft: { x: 102, y: 636 },
        width: 140,
        height: 34,
      })
      // Put back, it applies again: centred text gives up twice what right-aligned text does.
      expect(freeTextFrame(aligned(from, was), 0).area.width).toBe(
        from === 'center' ? 134 : 137
      )
    })
  })

  describe('in a box made smaller than it', () => {
    // A box 144 by 100 whose text starts 80 along and 38.642 down, with no border.
    const far = { x: 80, y: 38.642, textAlign: 'left' } as const
    const roomy: FreeTextAnnotation = {
      ...plain,
      width: 0,
      rect: { x: 100, y: 540, width: 144, height: 100 },
      textOffset: far,
    }

    test('at the size it was measured in, it is applied whole', () => {
      expect(freeTextFrame(roomy, 0).area).toEqual({
        topLeft: { x: 180, y: 640 - 38.642 },
        width: 64,
        height: 100 - 38.642,
      })
    })

    test('narrowed, the text keeps an em of width, inside the box', () => {
      const narrow = { ...roomy, rect: { ...roomy.rect, width: 60 } }
      const { area } = freeTextFrame(narrow, 0)
      // 12-point text: the area is its last 12 points, not a width of nothing 20 past the box.
      expect(area.topLeft.x).toBe(148)
      expect(area.width).toBe(12)
      const item = text(describeFreeText(narrow, context()))
      expect(item.lines.length).toBeGreaterThan(0)
      for (const line of item.lines) {
        expect(line.origin.x).toBeGreaterThanOrEqual(item.clip!.rect.x)
        expect(line.origin.x).toBeLessThan(item.clip!.rect.x + item.clip!.rect.width)
      }
    })

    test('made shorter, the text keeps a line of height, inside the box', () => {
      const short = { ...roomy, rect: { ...roomy.rect, y: 610, height: 30 } }
      const { area } = freeTextFrame(short, 0)
      expect(area.topLeft.y).toBeCloseTo(640 - 15.6, 9)
      expect(area.height).toBeCloseTo(14.4, 9)
      const item = text(describeFreeText(short, context()))
      const [first] = item.lines
      expect(first!.origin.y).toBeGreaterThan(item.clip!.rect.y)
      // Smaller than a line: the text starts at the top of the box.
      const tiny = { ...roomy, rect: { ...roomy.rect, y: 630, height: 10 } }
      expect(freeTextFrame(tiny, 0).area.topLeft.y).toBe(640)
    })

    test.each(['center', 'right'] as const)(
      '%s-aligned, it gives way the same',
      (textAlign) => {
        const x = textAlign === 'right' ? -80 : 40
        const a = aligned(textAlign, { x, y: 0, textAlign })
        const narrow = { ...a, width: 0, rect: { ...a.rect, width: 60 } }
        const { area } = freeTextFrame(narrow, 0)
        expect(area.width).toBeCloseTo(12, 9)
        expect(area.topLeft.x).toBeGreaterThanOrEqual(100)
        expect(area.topLeft.x + area.width).toBeLessThanOrEqual(160 + 1e-9)
      }
    )
  })

  test('means nothing on an annotation that is not from the file', () => {
    const session = { ...fromFile, source: 'session' } as const
    expect(freeTextFrame(session, 0)).toEqual(
      freeTextFrame({ ...plain, source: 'session' }, 0)
    )
  })
})

describe('a text’s start', () => {
  test('every free text’s text is marked for a file writer to show where it starts', () => {
    const fromFile: FreeTextAnnotation = { ...base, source: 'pdf' }
    expect(text(describeFreeText(fromFile, context())).startMark).toBe(true)
    expect(text(describeFreeText(base, context())).startMark).toBe(true)
  })
})

describe('describeFreeText', () => {
  test('the bounds do not depend on how text is measured: text is clipped to its box', () => {
    // A measure that makes every character 40 times wider and taller than the standard tables.
    const wide: DrawContext['measure'] = {
      width: (text, font, size) => {
        const m = standardMeasure.width(text, font, size)
        return { ...m, width: m.width * 40 }
      },
      vertical: (font) => {
        const v = standardMeasure.vertical(font)
        return { ascent: v.ascent * 40, descent: v.descent * 40 }
      },
    }
    const long = {
      ...box,
      contents: 'A line far longer than its box, which wraps and overflows it '.repeat(
        20
      ),
    }
    const callout = {
      ...long,
      intent: 'FreeTextCallout',
      callout: [
        { x: 40, y: 500 },
        { x: 100, y: 610 },
      ],
      head: 'ClosedArrow',
    } as FreeTextAnnotation
    const bubble = { ...callout, cornerRadius: 6, width: 2 } as FreeTextAnnotation
    for (const a of [long, callout, bubble]) {
      const standard = describeFreeText(a, context()).bounds
      expect(describeFreeText(a, { ...context(), measure: wide }).bounds).toEqual(
        standard
      )
      expect(describeFreeText(a, { ...context(90), measure: wide }).bounds).toEqual(
        describeFreeText(a, context(90)).bounds
      )
    }
  })

  test('a plain box is a rect and its text, in one group', () => {
    const d = describeFreeText({ ...box, color: '#FFFF00', opacity: 0.5 }, context())
    expect(d.layer).toBe('annotation')
    expect(d.bounds).toEqual(box.rect)
    expect(d.items).toHaveLength(1)
    expect(d.items[0]).toMatchObject({ kind: 'group', opacity: 0.5 })
    expect(roles(d)).toEqual(['box', 'text'])
    expect(inner(d)[0]).toMatchObject({
      kind: 'rect',
      rect: box.rect,
      paint: { fill: { color: '#FFFF00' } },
    })
    // No border: nothing is stroked.
    expect(JSON.stringify(inner(d)[0])).not.toContain('stroke')
  })

  test('a box with no fill has none', () => {
    expect(JSON.stringify(inner(describeFreeText(box, context()))[0])).not.toContain(
      'fill'
    )
  })

  test('the border is its own rule, drawn inside the box over a fill that covers the whole box', () => {
    const d = describeFreeText(
      { ...box, width: 4, borderColor: '#FF0000', cornerRadius: 6, color: '#FFFF00' },
      context()
    )
    expect(roles(d)).toEqual(['box', 'border', 'text'])
    expect(inner(d)[0]).toEqual({
      kind: 'rect',
      role: 'box',
      rect: box.rect,
      radius: 6,
      paint: { fill: { color: '#FFFF00' } },
    })
    expect(inner(d)[1]).toEqual({
      kind: 'rect',
      role: 'border',
      rect: { x: 102, y: 602, width: 140, height: 36 },
      radius: 4,
      paint: { stroke: { color: '#FF0000', width: 4 } },
    })
  })

  test('a border with no colour of its own takes the text colour', () => {
    const d = describeFreeText({ ...box, width: 1 }, context())
    expect(inner(d)[1]).toMatchObject({
      role: 'border',
      paint: { stroke: { color: '#151820', width: 1 } },
    })
  })

  test('a dashed border carries the annotation dashes and the fill stays whole under it', () => {
    const d = describeFreeText(
      { ...box, width: 2, dashes: [4, 2], color: '#FFFF00' },
      context()
    )
    expect(inner(d)[1]).toMatchObject({ paint: { stroke: { dashes: [4, 2] } } })
    expect(inner(d)[0]).toMatchObject({ rect: box.rect })
    expect(JSON.stringify(inner(d)[0])).not.toContain('dashes')
    expect(JSON.stringify(inner(d)[1])).not.toContain('fill')
  })

  test('the text is clipped to the inside of the border, with the box radius less the border', () => {
    const d = describeFreeText({ ...box, width: 2, cornerRadius: 6 }, context())
    expect(text(d).clip).toEqual({
      rect: { x: 102, y: 602, width: 140, height: 36 },
      radius: 4,
    })
  })

  test('the text starts inside the border and lines run from the first baseline', () => {
    const d = describeFreeText({ ...box, width: 2 }, context())
    const laid = layoutText(
      {
        text: 'Hello',
        font: { family: 'Helvetica', bold: false, italic: false },
        size: 12,
        width: 140,
        align: 'left',
      },
      standardMeasure
    ).lines[0]!
    expect(text(d).lines).toEqual([
      {
        text: 'Hello',
        origin: { x: 102, y: 638 - laid.baseline },
        width: laid.width,
        outside: false,
      },
    ])
  })

  test('Times and Courier boxes use those families', () => {
    for (const family of ['Times', 'Courier'] as const) {
      const d = describeFreeText(
        {
          ...box,
          defaultStyle: { ...box.defaultStyle, fontFamily: family, fontWeight: 'bold' },
        },
        context()
      )
      expect(text(d).font).toEqual({ family, bold: true, italic: false })
    }
  })

  test('an unknown family keeps its name on the annotation and maps in the drawing', () => {
    const a: FreeTextAnnotation = {
      ...box,
      defaultStyle: { ...box.defaultStyle, fontFamily: 'Georgia', fontStyle: 'italic' },
    }
    expect(text(describeFreeText(a, context())).font).toEqual({
      family: 'Times',
      bold: false,
      italic: true,
    })
    expect(a.defaultStyle.fontFamily).toBe('Georgia')
    expect(resolveFont('Consolas', false, false).family).toBe('Courier')
  })

  test('an underline is a rule on each line: 0.1 of the size below the baseline, 0.05 thick, as long as the line', () => {
    const d = describeFreeText(
      {
        ...box,
        contents: 'Hello world',
        defaultStyle: { ...box.defaultStyle, textDecoration: 'underline' },
      },
      context()
    )
    const [line] = text(d).lines
    const { from, to, thickness } = line!.underline!
    expect(thickness).toBeCloseTo(0.6)
    expect(from.x).toBeCloseTo(line!.origin.x)
    expect(to.x - from.x).toBeCloseTo(line!.width)
    expect(from.y).toBeCloseTo(line!.origin.y - 1.2)
    expect(to.y).toBe(from.y)
    expect(text(describeFreeText(box, context())).lines[0]!.underline).toBeUndefined()
  })

  test('an underline on a page turned 90 runs along the text, up the page', () => {
    const d = describeFreeText(
      {
        ...box,
        defaultStyle: { ...box.defaultStyle, textDecoration: 'underline' },
      },
      context(90)
    )
    const { from, to } = text(d).lines[0]!.underline!
    expect(to.x).toBeCloseTo(from.x)
    expect(to.y).toBeGreaterThan(from.y)
    // Below the baseline is further along x on a page turned 90.
    expect(from.x - text(d).lines[0]!.origin.x).toBeCloseTo(1.2)
  })

  test('a line carries whether it has a character outside the standard fonts', () => {
    const d = describeFreeText({ ...box, contents: 'Hello\nمرحبا\nA 你' }, context())
    expect(text(d).lines.map((l) => l.outside)).toEqual([false, true, true])
  })

  test('a line with a tab is not flagged for the tab', () => {
    const d = describeFreeText({ ...box, contents: 'a\tb' }, context())
    expect(text(d).lines[0]!.outside).toBe(false)
  })

  test("text on a page rotated 90 is laid out across the rect's height and turned upright", () => {
    const rect = { x: 100, y: 500, width: 144, height: 60 }
    const a: FreeTextAnnotation = {
      ...box,
      rect,
      contents: 'one two three four five six seven eight nine ten',
    }
    const upright = text(describeFreeText(a, context(0)))
    const turned = text(describeFreeText(a, context(90)))
    expect(turned.angle).toBe(90)
    expect(upright.angle).toBe(0)
    // Narrower, so more lines; each fits the 60 points across the displayed box.
    expect(turned.lines.length).toBeGreaterThan(upright.lines.length)
    for (const line of turned.lines) expect(line.width).toBeLessThanOrEqual(60 + 0.02)
    // The text runs up the page and the next line is further along x; every line starts at
    // the same y, the bottom edge of the rect.
    const [first, second] = turned.lines
    expect(first!.origin.y).toBeCloseTo(rect.y)
    expect(second!.origin.y).toBeCloseTo(rect.y)
    expect(second!.origin.x - first!.origin.x).toBeCloseTo(14.4)
    expect(first!.origin.x).toBeGreaterThan(rect.x)
    expect(first!.origin.x).toBeLessThan(rect.x + 12)
  })

  test('the four page rotations put the text frame on the box', () => {
    const rect = { x: 100, y: 600, width: 144, height: 40 }
    const at = (r: 0 | 90 | 180 | 270) => freeTextFrame({ ...box, rect }, r)
    expect(at(0)).toMatchObject({
      topLeft: { x: 100, y: 640 },
      width: 144,
      height: 40,
    })
    expect(at(90)).toMatchObject({ topLeft: { x: 100, y: 600 }, width: 40, height: 144 })
    expect(at(180)).toMatchObject({ topLeft: { x: 244, y: 600 }, width: 144, height: 40 })
    expect(at(270)).toMatchObject({ topLeft: { x: 244, y: 640 }, width: 40, height: 144 })
  })

  test('a box on a page whose box starts at (20, 30) keeps its user-space position', () => {
    const d = describeFreeText(
      { ...box, rect: { x: 220, y: 630, width: 144, height: 40 } },
      context(0, { x: 20, y: 30, width: 612, height: 792 })
    )
    expect(d.bounds).toEqual({ x: 220, y: 630, width: 144, height: 40 })
    expect(inner(d)[0]).toMatchObject({ rect: { x: 220, y: 630 } })
    expect(text(d).lines[0]!.origin.x).toBe(220)
    expect(text(d).lines[0]!.origin.y).toBeLessThan(670)
    expect(text(d).lines[0]!.origin.y).toBeGreaterThan(630)
  })

  test('the fringe insets the box, and the box is what the text is laid out in', () => {
    const d = describeFreeText(
      {
        ...box,
        rect: { x: 60, y: 560, width: 200, height: 70 },
        fringe: { left: 40, top: 5, right: 10, bottom: 45 },
        color: '#FFFFFF',
      },
      context()
    )
    expect(inner(d)[0]).toMatchObject({
      rect: { x: 100, y: 605, width: 150, height: 20 },
    })
    expect(text(d).lines[0]!.origin.x).toBe(100)
  })

  test('text outside the standard fonts is flagged', () => {
    expect(text(describeFreeText(box, context())).outsideStandardFonts).toBe(false)
    const cjk = describeFreeText({ ...box, contents: 'Hello 你好' }, context())
    expect(text(cjk).outsideStandardFonts).toBe(true)
  })

  test('justify gives each wrapped line its word spacing, the last line none', () => {
    const d = describeFreeText(
      {
        ...box,
        contents: 'one two three four five six seven eight nine ten eleven twelve',
        defaultStyle: { ...box.defaultStyle, textAlign: 'justify' },
      },
      context()
    )
    const lines = text(d).lines
    expect(lines.length).toBeGreaterThan(1)
    expect(lines[0]!.wordSpacing).toBeGreaterThan(0)
    expect(lines[lines.length - 1]!.wordSpacing).toBeUndefined()
  })

  test('a line with a tab carries its pieces at their own points', () => {
    const d = describeFreeText({ ...box, contents: 'a\tb' }, context())
    const [line] = text(d).lines
    expect(line!.segments).toHaveLength(2)
    expect(line!.segments![0]!.origin.x).toBe(100)
    expect(line!.segments![1]!.origin.x).toBeGreaterThan(100 + 12)
    expect(line!.segments![1]!.origin.y).toBe(line!.origin.y)
    expect(line!.segments!.map((s) => s.width)).toEqual([
      expect.closeTo(12 * 0.556, 6),
      expect.closeTo(12 * 0.556, 6),
    ])
    expect(line!.segments!.map((s) => s.outside)).toEqual([false, false])
  })

  test('blank lines have no line of their own but keep their room', () => {
    const lines = text(describeFreeText({ ...box, contents: 'a\n\nb' }, context())).lines
    expect(lines.map((l) => l.text)).toEqual(['a', 'b'])
    expect(lines[0]!.origin.y - lines[1]!.origin.y).toBeCloseTo(28.8)
  })

  test('an empty box draws its rect and no lines', () => {
    const d = describeFreeText({ ...box, contents: '', color: '#FFFFFF' }, context())
    expect(roles(d)).toEqual(['box', 'text'])
    expect(text(d).lines).toEqual([])
  })

  test('describeAnnotation describes free text', () => {
    expect(describeAnnotation(box, context())).toEqual(describeFreeText(box, context()))
  })
})

describe('a callout', () => {
  const callout: FreeTextAnnotation = {
    ...box,
    rect: { x: 60, y: 560, width: 200, height: 70 },
    fringe: { left: 40, top: 5, right: 10, bottom: 45 },
    intent: 'FreeTextCallout',
    callout: [
      { x: 70, y: 565 },
      { x: 90, y: 600 },
      { x: 100, y: 612 },
    ],
    head: 'OpenArrow',
    width: 1,
    dashes: [3, 1],
  }

  test('the bounds hold a head that sticks out of the rect', () => {
    const sideways: FreeTextAnnotation = {
      ...callout,
      rect: { x: 100, y: 600, width: 100, height: 40 },
      fringe: undefined,
      // A vertical leader left of the box, pointing up: only the head's wings reach further left.
      callout: [
        { x: 50, y: 610 },
        { x: 50, y: 560 },
      ],
      width: 2,
      dashes: undefined,
    }
    const without = describeFreeText({ ...sideways, head: undefined }, context()).bounds
    const out = describeFreeText({ ...sideways, head: 'OpenArrow' }, context()).bounds
    // The leader's stroke is 2 pt wide on x = 50, so it reaches x = 49. The head's wings are 3
    // either side of the line, and half the stroke (1) beyond that.
    expect(without.x).toBeCloseTo(49, 6)
    expect(out.x).toBeCloseTo(46, 6)
    expect(out.x + out.width).toBeCloseTo(without.x + without.width, 6)
  })

  test('adds its leader and head, below the box', () => {
    const d = describeFreeText(callout, context())
    expect(roles(d)).toEqual(['callout-line', 'ending-head', 'box', 'border', 'text'])
    expect(inner(d)[0]).toEqual({
      kind: 'polyline',
      role: 'callout-line',
      points: callout.callout,
      paint: {
        stroke: {
          color: '#151820',
          width: 1,
          dashes: [3, 1],
          join: 'round',
          cap: 'butt',
        },
      },
    })
    const head = inner(d)[1]!
    expect(head).toMatchObject({ kind: 'path', role: 'ending-head' })
  })

  test('the leader is 1 pt when the box has no border, and has no head when none is set', () => {
    const d = describeFreeText({ ...callout, width: 0, head: undefined }, context())
    expect(roles(d)).toEqual(['callout-line', 'box', 'text'])
    expect(inner(d)[0]).toMatchObject({ paint: { stroke: { width: 1 } } })
  })

  test('a callout with no intent stays a plain box', () => {
    expect(roles(describeFreeText({ ...callout, intent: undefined }, context()))).toEqual(
      ['box', 'border', 'text']
    )
  })
})

describe('a speech bubble', () => {
  const bubble: FreeTextAnnotation = {
    ...box,
    rect: { x: 100, y: 300, width: 120, height: 60 },
    intent: 'FreeTextCallout',
    cornerRadius: 8,
    width: 1,
    callout: [
      { x: 106, y: 276 },
      { x: 130, y: 300 },
    ],
  }

  const path = (d: Drawing) => {
    const item = inner(d)[0]
    if (item?.kind !== 'path') throw new Error('expected a path')
    return item
  }

  test('the outline is centred on the box edge, so the bounds hold half of it outside', () => {
    const d = describeFreeText(
      {
        ...bubble,
        width: 4,
        callout: [
          { x: 140, y: 310 },
          { x: 130, y: 300 },
        ],
      },
      context()
    )
    expect(d.bounds).toEqual({ x: 98, y: 298, width: 124, height: 64 })
  })

  test('is one path with rounded corners and a tail to the tip, then the text', () => {
    const d = describeFreeText(bubble, context())
    expect(roles(d)).toEqual(['bubble', 'text'])
    const commands = path(d).commands
    expect(commands.filter((c) => c.op === 'A')).toHaveLength(4)
    expect(commands.some((c) => c.op === 'L' && c.to.x === 106 && c.to.y === 276)).toBe(
      true
    )
    expect(commands[commands.length - 1]).toEqual({ op: 'Z' })
    expect(path(d).paint).toEqual({
      stroke: { color: '#151820', width: 1, join: 'round' },
    })
  })

  test('the wedge leaves the bottom edge at the last point, 8 points either side', () => {
    const d = describeFreeText(bubble, context())
    const lines = path(d).commands.filter((c) => c.op === 'L')
    // The bottom edge is y 300 in user space. The last point is x 130, so the wedge is 122..138.
    const onEdge = lines.filter((c) => c.op === 'L' && c.to.y === 300)
    expect(onEdge.map((c) => c.op === 'L' && c.to.x)).toEqual([138, 122, 108])
  })

  test('the wedge is kept clear of the corner', () => {
    const near = describeFreeText(
      {
        ...bubble,
        callout: [
          { x: 90, y: 276 },
          { x: 101, y: 300 },
        ],
      },
      context()
    )
    const onEdge = path(near).commands.filter((c) => c.op === 'L' && c.to.y === 300)
    // Radius 8 plus half the wedge 8: the wedge's near side starts 16 points in.
    expect(onEdge.map((c) => c.op === 'L' && c.to.x)).toEqual([124, 108, 108])
  })

  test('the tip on a side edge leaves from that edge', () => {
    const left = describeFreeText(
      {
        ...bubble,
        callout: [
          { x: 80, y: 330 },
          { x: 100, y: 330 },
        ],
      },
      context()
    )
    const edge = path(left).commands.filter((c) => c.op === 'L' && c.to.x === 100)
    expect(edge.length).toBeGreaterThanOrEqual(2)
  })

  test('a corner radius of 0 draws no arcs', () => {
    const d = describeFreeText({ ...bubble, cornerRadius: 0 }, context())
    expect(path(d).commands.filter((c) => c.op === 'A')).toHaveLength(0)
  })

  test('fill and a dashed border apply to the path; no border strokes nothing', () => {
    const d = describeFreeText(
      { ...bubble, color: '#FFFF00', borderColor: '#FF0000', width: 2, dashes: [3, 3] },
      context()
    )
    expect(path(d).paint).toEqual({
      fill: { color: '#FFFF00' },
      stroke: { color: '#FF0000', width: 2, dashes: [3, 3], join: 'round' },
    })
    expect(path(describeFreeText({ ...bubble, width: 0 }, context())).paint).toEqual({})
  })

  test('the text has padding of 0.4 by 0.6 of its size and is clipped to the whole box', () => {
    const d = describeFreeText({ ...bubble, contents: 'Hi' }, context())
    const t = text(d)
    expect(t.clip).toEqual({ rect: { x: 100, y: 300, width: 120, height: 60 } })
    // Left padding 0.6 * 12 = 7.2 points.
    expect(t.lines[0]!.origin.x).toBeCloseTo(107.2)
    const laid = layoutText(
      {
        text: 'Hi',
        font: t.font,
        size: 12,
        width: 120 - 14.4,
        align: 'left',
      },
      standardMeasure
    ).lines[0]!
    // Top padding 0.4 * 12 = 4.8 points, then the first baseline.
    expect(t.lines[0]!.origin.y).toBeCloseTo(360 - 4.8 - laid.baseline)
  })

  describe('the edge the tail leaves when two are equally near', () => {
    // The middle of the wedge's base, which is kept clear of the corners, is on the edge it leaves.
    const edgeOf = (a: FreeTextAnnotation, rotate: 0 | 90): string => {
      const { x, y, width, height } = a.rect
      const tip = a.callout![0]!
      const commands = path(describeFreeText(a, context(rotate))).commands
      const at = commands.findIndex(
        (c) => c.op === 'L' && c.to.x === tip.x && c.to.y === tip.y
      )
      const [before, after] = [commands[at - 1], commands[at + 1]]
      if (before?.op !== 'L' || after?.op !== 'L') throw new Error('no wedge')
      const mid = { x: (before.to.x + after.to.x) / 2, y: (before.to.y + after.to.y) / 2 }
      const sides = [
        mid.x === x && 'left',
        mid.x === x + width && 'right',
        mid.y === y && 'bottom',
        mid.y === y + height && 'top',
      ].filter(Boolean)
      expect(sides).toHaveLength(1)
      return sides[0] as string
    }
    const on = (
      rect: FreeTextAnnotation['rect'],
      edge: { x: number; y: number }
    ): FreeTextAnnotation => ({
      ...bubble,
      rect,
      cornerRadius: 0,
      callout: [{ x: 5, y: 5 }, edge],
    })
    const wide = { x: 100, y: 300, width: 200, height: 80 }
    const tall = { x: 100, y: 300, width: 80, height: 200 }
    // [name, annotation, edge it leaves]: ties go left, right, bottom, top.
    const cases: [string, FreeTextAnnotation, string][] = [
      ['left and right, level with the middle', on(tall, { x: 140, y: 400 }), 'left'],
      ['bottom and top, over the middle', on(wide, { x: 200, y: 340 }), 'bottom'],
      ['left and bottom, off the corner', on(wide, { x: 90, y: 290 }), 'left'],
      ['left and top, off the corner', on(wide, { x: 90, y: 390 }), 'left'],
      ['right and bottom, off the corner', on(wide, { x: 310, y: 290 }), 'right'],
      ['right and top, off the corner', on(wide, { x: 310, y: 390 }), 'right'],
    ]
    for (const [name, a, want] of cases)
      for (const rotate of [0, 90] as const)
        test(`${name}: the ${want} edge, on a page turned ${rotate}`, () => {
          expect(edgeOf(a, rotate)).toBe(want)
        })
  })

  test('a bubble on a page turned 90 keeps its outline in user space', () => {
    const upright = path(describeFreeText(bubble, context(0))).commands
    const turned = path(describeFreeText(bubble, context(90))).commands
    expect(turned).toEqual(upright)
  })
})

describe('freeTextTextHeight', () => {
  test("is the stack of the drawing's lines, 1.2 times the size each", () => {
    const long = { ...box, contents: 'one two three four five six seven eight nine ten' }
    const n = text(describeFreeText(long, context())).lines.length
    expect(n).toBeGreaterThan(1)
    expect(freeTextTextHeight(long, context())).toBeCloseTo(n * 1.2 * 12, 9)
  })

  test("takes the contents it is given in place of the annotation's", () => {
    expect(freeTextTextHeight(box, context(), 'a\nb\nc')).toBeCloseTo(3 * 14.4, 9)
  })
})
