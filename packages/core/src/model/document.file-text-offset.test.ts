// Where a file's free text has its words once Inkbar has redrawn it: the first line starts where
// the file's own appearance started it, read back from the saved file through the real engine.
import { createEngine } from '@inkbar/engine'
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { afterEach, describe, expect, it } from 'vitest'

import { nodeAssets } from '../test-support/node-assets'

import { freeTextText } from './annotations/drawing/freetext'
import { standardMeasure } from './annotations/drawing/text/measure'
import { unsupportedBy } from './annotations/file-lock'
import { openDocument, type InkDocument, type OpenOptions } from './document'

import type { TextMeasure } from './annotations/drawing/types'
import type { FreeTextAnnotation } from './annotations/types'

const opened: InkDocument[] = []
afterEach(() => {
  opened.splice(0).forEach((d) => d.destroy())
})

async function openBytes(
  bytes: Uint8Array,
  options: Partial<OpenOptions> = {}
): Promise<InkDocument> {
  const doc = await openDocument(bytes.slice(), { assets: nodeAssets(), ...options })
  opened.push(doc)
  await doc.ready
  await doc._liftSettled
  return doc
}

/** Where the appearance of page 0's annotation `id` (`pdf:0:34R`) starts its first text. */
async function originOf(
  bytes: Uint8Array,
  id: string
): Promise<[number, number] | undefined> {
  const objectNumber = Number(/^pdf:0:(\d+)R$/.exec(id)![1])
  const engine = await createEngine({ worker: false })
  try {
    const doc = await engine.open(bytes.slice())
    const { annotations } = await doc.pageAnnotations(0)
    await doc.close()
    return annotations.find((a) => a.objectNumber === objectNumber)?.appearanceText
      ?.origin
  } finally {
    await engine.destroy()
  }
}

/** A one-page PDF of `bodies`, object n at bodies[n - 1] and object 1 the catalog. */
function pdf(bodies: string[]): Uint8Array {
  let text = '%PDF-1.7\n'
  const offsets: number[] = []
  bodies.forEach((body, i) => {
    offsets.push(text.length)
    text += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = text.length
  text += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`
  text += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(text, 'latin1'))
}

/** A stream object's body. */
const stream = (dict: string, content: string) =>
  `<< ${dict} /Length ${content.length} >>\nstream\n${content}\nendstream`

/** The id of the one annotation of a file `boxed` builds. */
const BOXED = 'pdf:0:4R'
/** Its box: x 300 to 450, y 600 to 640, with a black border 1 wide. */
const BOX = [300, 600, 450, 640] as const

/**
 * A one-page file with one bordered free text, `words` in black, aligned by `q` (`/Q`: 0 left, 1
 * centred, 2 right), whose appearance starts them at `at`.
 */
function boxed(words: string, q: 0 | 1 | 2, at: readonly [number, number]): Uint8Array {
  const [l, b, r, t] = BOX
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>',
    `<< /Type /Annot /Subtype /FreeText /Rect [${BOX.join(' ')}] /F 4 /BS << /W 1 >> /Q ${q} /DA (/Helv 12 Tf 0 g) /Contents (${words}) /AP << /N 5 0 R >> >>`,
    stream(
      `/Type /XObject /Subtype /Form /BBox [${BOX.join(' ')}] /Resources << /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>`,
      `0 G ${l + 0.5} ${b + 0.5} ${r - l - 1} ${t - b - 1} re S BT /Helv 12 Tf 0 g ${at[0]} ${at[1]} Td (${words}) Tj ET`
    ),
  ])
}

const near = (a: readonly number[] | undefined, b: readonly number[]) => {
  expect(a).toBeDefined()
  expect(Math.abs(a![0]! - b[0]!)).toBeLessThan(0.01)
  expect(Math.abs(a![1]! - b[1]!)).toBeLessThan(0.01)
}

describe.each<{
  fixture: FixtureName
  id: string
  origin: [number, number]
  offset: FreeTextAnnotation['textOffset']
}>([
  {
    fixture: 'other-a',
    id: 'pdf:0:34R',
    origin: [322, 446],
    offset: { x: 2, y: 4.642, textAlign: 'left' },
  },
  {
    fixture: 'standard-callout',
    id: 'pdf:0:8R',
    origin: [104, 644],
    offset: { x: 3, y: 3.642, textAlign: 'left' },
  },
])('the free text $id of $fixture', ({ fixture, id, origin, offset }) => {
  it('is redrawn with its first line where the file had it', async () => {
    const bytes = await fixtureBytes(fixture)
    expect(await originOf(bytes, id)).toEqual(origin)
    const doc = await openBytes(bytes)
    const a = doc.annotations.get(id)!
    expect(a).toMatchObject({ type: 'freetext', source: 'pdf' })
    expect(a.locked).toBeUndefined()
    expect(a.textOffset).toEqual(offset)

    // A change of text is a redraw: the saved appearance is Inkbar's.
    doc.annotations.update(id, { contents: `${a.contents} and more` })
    expect(doc.annotations.get(id)!.textOffset).toEqual(offset)
    const saved = await doc.save()
    near(await originOf(saved, id), origin)

    // Read back from Inkbar's data, it has the same offset again, worked out from the file.
    const back = await openBytes(saved)
    const restored = back.annotations.get(id)!
    expect(restored.locked).toBeUndefined()
    expect(restored.contents).toBe(`${a.contents} and more`)
    expect(restored.textOffset).toEqual(offset)

    // And a second redraw, of the restored one, leaves the first line where it was.
    back.annotations.update(id, { contents: 'Other words' })
    const again = await back.save()
    near(await originOf(again, id), origin)
    const last = await openBytes(again)
    expect(last.annotations.get(id)!.textOffset).toEqual(offset)
  })
})

describe('the text offsets of the fixtures', () => {
  it('each free text from a file has the offset its appearance gives, and no other has one', async () => {
    const offsets: Record<string, Record<string, unknown>> = {}
    for (const name of Object.keys(manifest) as FixtureName[]) {
      if (!manifest[name].opens) continue
      const password = (manifest[name] as { password?: string }).password
      const doc = await openBytes(await fixtureBytes(name), password ? { password } : {})
      for (const a of doc.annotations.list.get()) {
        if (a.type !== 'freetext') {
          expect(a, `${name} ${a.id}`).not.toHaveProperty('textOffset')
          continue
        }
        // One Inkbar saved comes back as the session's own, laid out as it was made.
        if (a.source !== 'pdf')
          expect(a, `${name} ${a.id}`).not.toHaveProperty('textOffset')
        else (offsets[name] ??= {})[a.id] = a.textOffset ?? 'none'
      }
    }
    // Boxes with a 1-point border start 3 along; the typewriter text, with none, 2.
    const bordered = { x: 3, y: 3.642, textAlign: 'left' }
    const callout = { 'pdf:0:8R': bordered }
    expect(offsets).toEqual({
      // Written with no appearance of its own.
      'annotated-shapes': { 'pdf:0:12R': 'none' },
      'standard-callout': callout,
      'callout-xref-stream': callout,
      'callout-incremental': callout,
      'callout-encrypted': { 'pdf:0:5R': bordered },
      'callout-bad-xref': callout,
      'freetext-fonts': {
        'pdf:0:7R': 'none',
        'pdf:0:8R': 'none',
        'pdf:0:9R': 'none',
        'pdf:0:10R': 'none',
      },
      'other-a': {
        'pdf:0:28R': bordered,
        'pdf:0:31R': bordered,
        'pdf:0:34R': { x: 2, y: 4.642, textAlign: 'left' },
      },
      'other-a-encrypted': {
        'pdf:0:19R': bordered,
        'pdf:0:21R': bordered,
        'pdf:0:23R': { x: 2, y: 4.642, textAlign: 'left' },
      },
      'other-b': { 'pdf:0:18R': { x: 3, y: 3.588, textAlign: 'left' } },
      'other-c': { 'pdf:0:15R': { x: 2, y: 7.749, textAlign: 'left' } },
      'other-locked': { 'pdf:0:10R': bordered, 'pdf:0:29R': bordered },
      'other-locked-encrypted': { 'pdf:0:7R': bordered, 'pdf:0:16R': bordered },
      'other-d': { 'pdf:0:11R': { x: 2, y: 3.642, textAlign: 'left' } },
    })
  }, 120_000)

  it('none is locked for where its appearance starts its text', async () => {
    for (const name of Object.keys(manifest) as FixtureName[]) {
      if (!manifest[name].opens) continue
      const password = (manifest[name] as { password?: string }).password
      const doc = await openBytes(await fixtureBytes(name), password ? { password } : {})
      for (let page = 0; page < doc.pages.length; page++) {
        const raw = await doc._reader.annotations(page).catch(() => [])
        for (const d of raw) {
          const a = doc.annotations.get(`pdf:${page}:${d.id}`)
          if (a?.type !== 'freetext' || a.source !== 'pdf') continue
          // Whatever locks it is a rule of the import: the start of its text adds none.
          const rule = unsupportedBy(d, { pageRotate: doc.pages[page]!.rotate })
          expect(a.lockReason === 'unsupported', `${name} ${a.id}`).toBe(
            rule !== undefined
          )
        }
      }
    }
  }, 120_000)
})

/** Every character a tenth wider than the tables have it. */
const wide: TextMeasure = {
  width: (text, font, size) => {
    const m = standardMeasure.width(text, font, size)
    return { ...m, width: m.width * 1.1 }
  },
  vertical: (font) => standardMeasure.vertical(font),
}

describe('a text box redrawn and saved again and again', () => {
  const cases = [
    ['left', 0, [304, 624]],
    ['center', 1, [352.5, 623]],
    ['right', 2, [371.25, 625.5]],
  ] as const
  const measures = [
    ['the tables’ widths', undefined],
    ['a measure a tenth wider', wide],
  ] as const

  for (const [named, measure] of measures)
    it.each(cases)(
      `%s-aligned, laid out with ${named}: its first line stays where the file drew it`,
      async (textAlign, q, origin) => {
        const options = measure ? { pictures: { measure } } : {}
        let doc = await openBytes(boxed('Kept in place', q, origin), options)
        const first = doc.annotations.get(BOXED) as FreeTextAnnotation
        expect(first.locked).toBeUndefined()
        expect(first.defaultStyle.textAlign).toBe(textAlign)
        const offset = first.textOffset!
        expect(offset).toMatchObject({ textAlign })
        // Drawn with it, by the measure the document saves with, the line starts at the file's.
        const drawn = freeTextText(first, {
          page: { box: doc.pages[0]!.box, rotate: 0, userUnit: 1 },
          measure: measure ?? standardMeasure,
        }).lines[0]!.origin
        near([drawn.x, drawn.y], origin)

        // Three times: a change that redraws it and leaves its words, a save and a reopen.
        for (const color of ['#FFFF00', '#00FFFF', '#FF00FF']) {
          doc.annotations.update(BOXED, { color })
          const saved = await doc.save()
          near(await originOf(saved, BOXED), origin)
          doc = await openBytes(saved, options)
          const back = doc.annotations.get(BOXED) as FreeTextAnnotation
          expect(back, color).toMatchObject({ color, source: 'pdf', textOffset: offset })
          expect(back.locked).toBeUndefined()
        }
      }
    )

  it('a right-aligned line saved with one measure and opened with another stays where it is, save after save', async () => {
    // Saved by the tables' widths, then opened with wider ones: the line is as much longer
    // as the new measure says, and the offset worked out at this open takes that up.
    const origin = [371.25, 625.5] as const
    const narrow = await openBytes(boxed('Kept in place', 2, origin))
    narrow.annotations.update(BOXED, { color: '#FFFF00' })
    const saved = await narrow.save()
    let doc = await openBytes(saved, { pictures: { measure: wide } })
    const offset = (doc.annotations.get(BOXED) as FreeTextAnnotation).textOffset
    for (const color of ['#00FFFF', '#FF00FF']) {
      doc.annotations.update(BOXED, { color })
      const again = await doc.save()
      near(await originOf(again, BOXED), origin)
      doc = await openBytes(again, { pictures: { measure: wide } })
      expect((doc.annotations.get(BOXED) as FreeTextAnnotation).textOffset).toEqual(
        offset
      )
    }
  })
})

describe('a text box whose appearance starts its text outside the box', () => {
  const whole = {
    locked: true,
    lockReason: 'unsupported',
    deletable: true,
    textLocked: true,
  }

  it.each([
    ['above', [304, 644]],
    ['below', [304, 596]],
    ['to the left', [296, 624]],
    ['to the right', [454, 624]],
  ] as const)('%s it: stays locked, with no offset', async (_where, origin) => {
    const doc = await openBytes(boxed('Out of the box', 0, origin))
    const a = doc.annotations.get(BOXED)!
    expect(a).toMatchObject(whole)
    expect(a).not.toHaveProperty('textOffset')
    // Nothing the import reads locks it: the rule is the start of its text.
    const [raw] = await doc._reader.annotations(0)
    expect(unsupportedBy(raw!)).toBe(undefined)
    expect(unsupportedBy(raw!, { textUnplaced: true })).toBe('text-origin')
    expect(doc.annotations.update(BOXED, { contents: 'Changed' })).toBeUndefined()
  })

  it('inside the border it can be placed: editable, with an offset', async () => {
    // The border is 1 wide: the text area is x 301 to 449, and its first baseline 627.642.
    for (const origin of [
      [301, 624],
      [304, 627.642],
      [380, 610],
    ] as const) {
      const doc = await openBytes(boxed('Inside', 0, origin))
      const a = doc.annotations.get(BOXED)!
      expect(a.locked, origin.join()).toBeUndefined()
      expect(a.textOffset, origin.join()).toEqual({
        x: origin[0] - 301,
        y: Math.round((627.642 - origin[1]) * 1000) / 1000,
        textAlign: 'left',
      })
    }
  })

  it.each([
    ['under the border, on the edge of the box', 0, 'Under', [300, 624]],
    ['above where Inkbar starts a first line', 0, 'Above', [304, 632]],
    // Right-aligned text the file starts further right than Inkbar ends it.
    ['right-aligned, past the right of the text area', 2, 'Kept in place', [391.25, 624]],
    // One line that needs the whole width, started 30 in: it would break in two.
    ['on a line the padding would break', 0, 'A line as wide as its box is', [331, 624]],
    // 24 lower in a box 40 high: the line would pass the foot of the box.
    ['so low the text no longer fits', 0, 'Low', [304, 603]],
  ] as const)(
    'inside the box, %s: no offset redraws it there, so it stays locked',
    async (_where, q, words, origin) => {
      const doc = await openBytes(boxed(words, q, origin))
      const a = doc.annotations.get(BOXED)!
      expect(a).toMatchObject(whole)
      expect(a).not.toHaveProperty('textOffset')
      const [raw] = await doc._reader.annotations(0)
      expect(unsupportedBy(raw!)).toBe(undefined)
    }
  )

  it('a box whose appearance shows no text is not locked for it', async () => {
    const [l, b, r, t] = BOX
    const doc = await openBytes(
      pdf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>',
        `<< /Type /Annot /Subtype /FreeText /Rect [${BOX.join(' ')}] /F 4 /BS << /W 1 >> /DA (/Helv 12 Tf 0 g) /Contents () /AP << /N 5 0 R >> >>`,
        stream(
          `/Type /XObject /Subtype /Form /BBox [${BOX.join(' ')}]`,
          `0 G ${l + 0.5} ${b + 0.5} ${r - l - 1} ${t - b - 1} re S`
        ),
      ])
    )
    const a = doc.annotations.get(BOXED)!
    expect(a.locked).toBeUndefined()
    expect(a).not.toHaveProperty('textOffset')
  })

  it('Inkbar’s own save keeps its offset in a box its text no longer fits with the padding', async () => {
    // Two lines in a box 30 high: they fit it, and not the 25.358 the padding leaves.
    const id = 'pdf:0:34R'
    const offset = { x: 2, y: 4.642, textAlign: 'left' }
    const doc = await openBytes(await fixtureBytes('other-a'))
    const a = doc.annotations.get(id)!
    doc.annotations.update(id, {
      contents: 'One\nTwo',
      rect: { ...a.rect, y: a.rect.y + a.rect.height - 30, height: 30 },
    })
    const saved = await doc.save()
    near(await originOf(saved, id), [322, 446])
    const back = await openBytes(saved)
    const restored = back.annotations.get(id)!
    expect(restored.locked).toBeUndefined()
    expect(restored.textOffset).toEqual(offset)
    // The next edit leaves the text where it is.
    back.annotations.update(id, { contents: 'One\nThree' })
    near(await originOf(await back.save(), id), [322, 446])
  })

  it('Inkbar’s own save is not locked for it, and has no offset', async () => {
    // The typewriter text starts 4.642 lower than Inkbar would start it. In a box made 10
    // high, its first baseline is under the box: Inkbar's save draws it there, clipped.
    const id = 'pdf:0:34R'
    const doc = await openBytes(await fixtureBytes('other-a'))
    const a = doc.annotations.get(id)!
    doc.annotations.update(id, {
      rect: { ...a.rect, y: a.rect.y + a.rect.height - 10, height: 10 },
    })
    const saved = await doc.save()
    const origin = (await originOf(saved, id))!
    expect(origin[1]).toBeLessThan(a.rect.y + a.rect.height - 10)
    const back = await openBytes(saved)
    const restored = back.annotations.get(id)!
    expect(restored.rect.height).toBe(10)
    expect(restored.locked).toBeUndefined()
    expect(restored).not.toHaveProperty('textOffset')
  })
})

describe('what a save leaves for the next open to read', () => {
  const PNG = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    ),
    (c) => c.charCodeAt(0)
  )
  const pictures = {
    textPicture: () => Promise.resolve({ png: PNG, width: 60, ascent: 9, descent: 3 }),
  }
  const id = 'pdf:0:34R'
  const origin = [322, 446] as const
  const offset = { x: 2, y: 4.642, textAlign: 'left' }

  it.each([
    ['all of it', '你好，世界'],
    ['its first line', '你好\nHello'],
  ] as const)(
    'a text with %s outside the standard fonts, saved as pictures, still starts where it did',
    async (_what, contents) => {
      const doc = await openBytes(await fixtureBytes('other-a'), { pictures })
      doc.annotations.update(id, { contents })
      const saved = await doc.save()
      // The first text the saved appearance shows is a space at the first line's start.
      near(await originOf(saved, id), origin)
      const back = await openBytes(saved, { pictures })
      expect(back.annotations.get(id)).toMatchObject({ contents, textOffset: offset })
      expect(back.annotations.get(id)!.locked).toBeUndefined()
      back.annotations.update(id, { contents: `${contents}!` })
      near(await originOf(await back.save(), id), origin)
    }
  )

  /**
   * `bytes` with the year of its free text's `/M` changed, the length kept: as if another program
   * had changed the annotation since, so Inkbar's data with it is not used and the file's own
   * entries and appearance are read.
   */
  function changedSince(bytes: Uint8Array): Uint8Array {
    const text = Buffer.from(bytes).toString('latin1')
    const object = text.split('endobj').find((o) => /\/Subtype\s*\/FreeText/.test(o))!
    const found = /\/M\s*\(D:/.exec(object)!
    const at = text.indexOf(object) + found.index + found[0].length
    const out = new Uint8Array(bytes)
    out[at] = 0x30 + ((Number(text[at]) + 1) % 10)
    return out
  }

  /** A document with one text box of the session's, saved, and read back as the file's own. */
  async function readBackRaw(
    input: Parameters<InkDocument['annotations']['add']>[0]
  ): Promise<{ a: FreeTextAnnotation; doc: InkDocument; id: string }> {
    const doc = await openBytes(await fixtureBytes('text-simple'), { pictures })
    doc.annotations.add(input)
    const back = await openBytes(changedSince(await doc.save()), { pictures })
    const [a] = back.annotations.list.get()
    expect(a).toMatchObject({ type: 'freetext', source: 'pdf' })
    return { a: a as FreeTextAnnotation, doc: back, id: a!.id }
  }

  it('a text box of the session’s whose first line is a picture is read back starting at that line', async () => {
    const rect = { x: 100, y: 100, width: 200, height: 60 }
    const { a, doc, id } = await readBackRaw({
      type: 'freetext',
      page: 0,
      rect,
      contents: '你好\nHello there',
    })
    // The first text its appearance shows is the mark at the first line, not `Hello there`.
    const origin = (await originOf(await doc.save(), id))!
    near(origin, [100, 160 - 11.358])
    expect(a.locked).toBeUndefined()
    expect(a).not.toHaveProperty('textOffset')
    doc.annotations.update(id, { contents: '你好\nHello again' })
    near(await originOf(await doc.save(), id), origin)
  })

  it('a file whose appearance shows no start for a first line of pictures stays locked', async () => {
    // As a save wrote it before the start was marked: the first text shown is the second line.
    // A box 80 high, with room for both lines below a start a line down.
    const tall = [300, 560, 450, 640] as const
    const [l, b, r, t] = tall
    const contents = `<FEFF${[...'你好\nHello there']
      .map((c) => c.charCodeAt(0).toString(16).padStart(4, '0'))
      .join('')}>`
    const doc = await openBytes(
      pdf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>',
        `<< /Type /Annot /Subtype /FreeText /Rect [${tall.join(' ')}] /F 4 /BS << /W 1 >> /DA (/Helv 12 Tf 0 g) /Contents ${contents} /AP << /N 5 0 R >> >>`,
        stream(
          `/Type /XObject /Subtype /Form /BBox [${tall.join(' ')}] /Resources << /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>`,
          `0 G ${l + 0.5} ${b + 0.5} ${r - l - 1} ${t - b - 1} re S BT /Helv 12 Tf 0 g ${l + 1} ${t - 1 - 11.358 - 14.4} Td (Hello there) Tj ET`
        ),
      ]),
      { pictures }
    )
    const a = doc.annotations.get(BOXED)!
    expect(a).toMatchObject({
      contents: '你好\nHello there',
      locked: true,
      lockReason: 'unsupported',
    })
    expect(a).not.toHaveProperty('textOffset')
    // Nothing the import reads locks it: the rule is the start of its text.
    const [raw] = await doc._reader.annotations(0)
    expect(unsupportedBy(raw!)).toBe(undefined)
  })

  it('a callout of the session’s is read back with its text box, by the /RD the save wrote', async () => {
    // The rect holds the line; the box is its right-hand part, 80 in and 20 up.
    const fringe = { left: 80, top: 0, right: 0, bottom: 20 }
    const { a, doc, id } = await readBackRaw({
      type: 'freetext',
      page: 0,
      rect: { x: 120, y: 380, width: 230, height: 60 },
      fringe,
      width: 1,
      contents: 'Callout text',
      callout: [
        { x: 120, y: 380 },
        { x: 180, y: 420 },
        { x: 200, y: 420 },
      ],
    })
    expect(a.fringe).toEqual(fringe)
    expect(a.rect).toEqual({ x: 120, y: 380, width: 230, height: 60 })
    // Its text starts where Inkbar starts it in that box: no offset to carry.
    expect(a).not.toHaveProperty('textOffset')
    near(await originOf(await doc.save(), id), [201, 439 - 11.358])
  })

  it('an emptied text shows none, so it comes back with no offset: new words start where Inkbar starts them', async () => {
    const doc = await openBytes(await fixtureBytes('other-a'))
    doc.annotations.update(id, { contents: '' })
    const saved = await doc.save()
    expect(await originOf(saved, id)).toBeUndefined()
    const back = await openBytes(saved)
    const emptied = back.annotations.get(id)!
    expect(emptied).toMatchObject({ contents: '', source: 'pdf' })
    expect(emptied.locked).toBeUndefined()
    expect(emptied).not.toHaveProperty('textOffset')
    back.annotations.update(id, { contents: 'New words' })
    // The box is x 320 and its top 462: Inkbar's own start, 2 left of and 4.642 above the file's.
    near(await originOf(await back.save(), id), [320, 450.642])
  })
})
