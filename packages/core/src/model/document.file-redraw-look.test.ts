// What a file's own annotation looks like once Inkbar has redrawn it and saved the file: the saved
// appearance as the real engine draws it, compared with the page beneath and the file's geometry.
import { createEngine } from '@inkbar/engine'
import { fixtureBytes, manifest, type FixtureName } from '@inkbar/fixtures'
import { afterEach, describe, expect, it } from 'vitest'

import { nodeAssets } from '../test-support/node-assets'

import { openDocument, type InkDocument } from './document'
import { rectFromQuad, unionRects, type Rect } from './geometry'

import type { Annotation } from './annotations/types'

const opened: InkDocument[] = []
afterEach(() => {
  opened.splice(0).forEach((d) => d.destroy())
})

async function openBytes(bytes: Uint8Array, password?: string): Promise<InkDocument> {
  const doc = await openDocument(bytes.slice(), {
    assets: nodeAssets(),
    ...(password ? { password } : {}),
  })
  opened.push(doc)
  await doc.ready
  await doc._liftSettled
  return doc
}

const passwordOf = (name: FixtureName) =>
  (manifest[name] as { password?: string }).password

/** Pixels per point the regions are drawn at. */
const SCALE = 4

/** `region` of page 0 as the engine draws it, with the annotations or without. */
async function render(
  bytes: Uint8Array,
  region: Rect,
  options: { annotations: boolean; password?: string | undefined }
): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const engine = await createEngine({ worker: false })
  try {
    const doc = await engine.open(
      bytes.slice(),
      options.password ? { password: options.password } : {}
    )
    const page = await doc.renderPage(0, {
      region,
      scale: SCALE,
      annotations: options.annotations,
    })
    await doc.close()
    return page
  } finally {
    await engine.destroy()
  }
}

/** The luminance of pixel `i` (its first byte's index / 4), from 0 (black) to 1 (white). */
const luminance = (data: Uint8ClampedArray, i: number) =>
  (0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!) / 255

const mean = (list: readonly number[]) => list.reduce((s, n) => s + n, 0) / list.length

/**
 * How much darker the page's text is than the paper around it in `after`, inside `boxes`, from 0
 * (the text cannot be told from the paper) to 1: the text's pixels and the paper's are those of
 * `page`, the same `region` drawn with no annotations, darker than 0.3 and lighter than 0.9.
 */
function textContrast(
  region: Rect,
  boxes: readonly Rect[],
  page: { width: number; data: Uint8ClampedArray },
  after: { data: Uint8ClampedArray }
): number {
  const text: number[] = []
  const paper: number[] = []
  for (let i = 0; i < page.data.length / 4; i++) {
    const x = region.x + ((i % page.width) + 0.5) / SCALE
    const y = region.y + region.height - (Math.floor(i / page.width) + 0.5) / SCALE
    const inside = boxes.some(
      (b) => x > b.x && x < b.x + b.width && y > b.y && y < b.y + b.height
    )
    if (!inside) continue
    const l = luminance(page.data, i)
    if (l < 0.3) text.push(luminance(after.data, i))
    else if (l > 0.9) paper.push(luminance(after.data, i))
  }
  if (text.length === 0 || paper.length === 0) throw new Error('no text under it')
  return mean(paper) - mean(text)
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

/**
 * A page of black text with a yellow highlight over its words, or text markup of another
 * `subtype`, drawn with Multiply and with `/CA` `opacity`, as another program writes one.
 */
function multipliedHighlight(opacity: number, subtype = 'Highlight'): Uint8Array {
  const [l, b, r, t] = [70, 692, 262, 722]
  const page = 'BT /F1 24 Tf 72 700 Td (Readable words) Tj ET'
  const look = `/GS0 gs 1 1 0 rg ${l} ${b} ${r - l} ${t - b} re f`
  // Its appearance sets the opacity `/CA` states, as programs write one.
  const faint = opacity < 1 ? ` /ca ${opacity} /CA ${opacity}` : ''
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [6 0 R] >>',
    stream('', page),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Type /Annot /Subtype /${subtype} /Rect [${l} ${b} ${r} ${t}] /F 4 /C [1 1 0] /CA ${opacity} /QuadPoints [${l} ${t} ${r} ${t} ${l} ${b} ${r} ${b}] /AP << /N 7 0 R >> >>`,
    stream(
      `/Type /XObject /Subtype /Form /BBox [${l} ${b} ${r} ${t}] /Resources << /ExtGState << /GS0 << /Type /ExtGState /BM /Multiply${faint} >> >> >>`,
      look
    ),
  ])
}

/**
 * A page of black text with a yellow highlight over its words, or text markup of another
 * `subtype`, with `/CA` `opacity`. With `nested`, its appearance paints a form that sets Multiply
 * inside it; without, the appearance sets `/ca` and `/CA` to `opacity` itself and draws in the
 * normal blend.
 */
function formHighlight(
  opacity: number,
  nested: boolean,
  subtype = 'Highlight'
): Uint8Array {
  const [l, b, r, t] = [70, 692, 262, 722]
  const page = 'BT /F1 24 Tf 72 700 Td (Readable words) Tj ET'
  const box = `1 1 0 rg ${l} ${b} ${r - l} ${t - b} re f`
  const outer = nested ? '/Fm0 Do' : `/GS0 gs ${box}`
  const outerGs = nested
    ? ''
    : `/ExtGState << /GS0 << /Type /ExtGState /ca ${opacity} /CA ${opacity} >> >>`
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [6 0 R] >>',
    stream('', page),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Type /Annot /Subtype /${subtype} /Rect [${l} ${b} ${r} ${t}] /F 4 /C [1 1 0] /CA ${opacity} /QuadPoints [${l} ${t} ${r} ${t} ${l} ${b} ${r} ${b}] /AP << /N 7 0 R >> >>`,
    stream(
      `/Type /XObject /Subtype /Form /BBox [${l} ${b} ${r} ${t}] /Resources << /XObject << /Fm0 8 0 R >> ${outerGs} >>`,
      outer
    ),
    stream(
      `/Type /XObject /Subtype /Form /BBox [${l} ${b} ${r} ${t}] /Resources << /ExtGState << /GS1 << /Type /ExtGState /BM /Multiply >> >> >>`,
      `/GS1 gs ${box}`
    ),
  ])
}

/** The boxes of a text markup's quads. */
const quadBoxes = (a: Annotation): Rect[] =>
  'quads' in a && a.quads ? a.quads.map(rectFromQuad) : [a.rect]

/** Each file's highlights, by name, with the bytes and password to open it with. */
const HIGHLIGHT_FILES: readonly (readonly [
  string,
  () => Promise<Uint8Array>,
  (string | undefined)?,
])[] = [
  ...(
    [
      'other-a',
      'other-a-encrypted',
      'other-b',
      'other-c',
      'other-d',
      'corpus-annots',
    ] as const
  ).map((name) => [name, () => fixtureBytes(name), passwordOf(name)] as const),
  [
    'an opaque highlight drawn with Multiply',
    () => Promise.resolve(multipliedHighlight(1)),
  ],
  [
    'a faint highlight drawn with Multiply',
    () => Promise.resolve(multipliedHighlight(0.4)),
  ],
]

describe('a file highlight Inkbar redraws', () => {
  it('never hides the text under it in the saved file', async () => {
    const redrawn: string[] = []
    const hidden: string[] = []
    for (const [name, bytes, password] of HIGHLIGHT_FILES) {
      const original = await bytes()
      const ids = (await openBytes(original, password)).annotations.list
        .get()
        .filter((a) => a.source === 'pdf' && a.type === 'highlight' && !a.inReplyTo)
        .map((a) => a.id)
      for (const id of ids) {
        const doc = await openBytes(original, password)
        const a = doc.annotations.get(id)!
        // One Inkbar would not redraw faithfully keeps the file's own drawing.
        if (a.locked) continue
        const boxes = quadBoxes(a)
        const region = unionRects(boxes)
        doc.annotations.update(id, { color: '#1F5FD6' })
        const saved = await doc.save()
        const page = await render(original, region, { annotations: false, password })
        const after = await render(saved, region, { annotations: true, password })
        redrawn.push(`${name} ${id}`)
        const contrast = textContrast(region, boxes, page, after)
        if (contrast < 0.3) hidden.push(`${name} ${id}: ${contrast.toFixed(2)}`)
      }
    }
    expect(hidden).toEqual([])
    for (const name of ['other-a', 'other-c', 'other-d'])
      expect(
        redrawn.some((r) => r.startsWith(`${name} `)),
        name
      ).toBe(true)
    expect(redrawn).toContain('an opaque highlight drawn with Multiply pdf:0:6R')
  })

  it('keeps the text as dark as it was under an opaque one drawn with Multiply', async () => {
    const original = multipliedHighlight(1)
    const doc = await openBytes(original)
    const id = 'pdf:0:6R'
    const a = doc.annotations.get(id)!
    const boxes = quadBoxes(a)
    const region = unionRects(boxes)
    doc.annotations.update(id, { color: '#1F5FD6' })
    const saved = await doc.save()
    const page = await render(original, region, { annotations: false })
    const before = await render(original, region, { annotations: true })
    const after = await render(saved, region, { annotations: true })
    // The blue darkens the paper as the yellow did not, and the text stays black.
    const contrast = textContrast(region, boxes, page, after)
    expect(contrast).toBeGreaterThan(0.3)
    let darkest = 1
    for (let i = 0; i < page.data.length / 4; i++)
      if (luminance(page.data, i) < 0.3)
        darkest = Math.min(darkest, luminance(after.data, i))
    expect(darkest).toBeLessThan(0.1)
    expect(textContrast(region, boxes, page, before)).toBeGreaterThan(0.5)
  })

  it.each([1, 0.4])(
    'drawn with Multiply at opacity %s, comes back from the saved file editable and drawn with Multiply again',
    async (opacity) => {
      const doc = await openBytes(multipliedHighlight(opacity))
      const id = 'pdf:0:6R'
      expect(doc.annotations.get(id)!.locked).toBeUndefined()
      expect(doc._multiplied.get().has(id)).toBe(true)
      doc.annotations.update(id, { color: '#1F5FD6', custom: { acme: { ticket: 7 } } })
      const back = await openBytes(await doc.save())
      // Read back from Inkbar's data, which agrees with the file: `custom` is held only there.
      expect(back.annotations.get(id)).toMatchObject({
        source: 'pdf',
        color: '#1F5FD6',
        opacity,
        custom: { acme: { ticket: 7 } },
      })
      expect(back.annotations.get(id)!.locked).toBeUndefined()
      expect(back._multiplied.get().has(id)).toBe(true)
      // What the lock rules read of Inkbar's own appearance: Multiply, and the one opacity.
      const [raw] = await back._reader.annotations(0)
      expect(raw!.written?.appearanceBlend).toEqual(['Multiply'])
      const alpha = raw!.written?.appearanceAlpha
      if (opacity < 1) expect(alpha?.fill).toEqual([opacity])
      else expect(alpha?.fill ?? []).toEqual([])
      // A second redraw keeps it too.
      back.annotations.update(id, { color: '#D61F1F' })
      const again = await openBytes(await back.save())
      const [twice] = await again._reader.annotations(0)
      expect(twice!.written?.appearanceBlend).toEqual(['Multiply'])
      expect(again.annotations.get(id)).toMatchObject({ color: '#D61F1F' })
      expect(again.annotations.get(id)!.locked).toBeUndefined()
    }
  )

  it.each([
    ['Underline', 'underline'],
    ['StrikeOut', 'strikeout'],
    ['Squiggly', 'squiggly'],
  ] as const)(
    'redraws %s drawn with Multiply with it, and it comes back editable from the saved file',
    async (subtype, type) => {
      const doc = await openBytes(multipliedHighlight(1, subtype))
      const id = 'pdf:0:6R'
      expect(doc.annotations.get(id)).toMatchObject({ type, source: 'pdf' })
      expect(doc.annotations.get(id)!.locked).toBeUndefined()
      expect(doc._multiplied.get().has(id)).toBe(true)
      // `custom` is held only in Inkbar's data: it comes back only when that data agrees.
      doc.annotations.update(id, { color: '#1F5FD6', custom: { acme: { ticket: 7 } } })
      const saved = await doc.save()
      const back = await openBytes(saved)
      // Read back from Inkbar's data, which agrees with the file, and editable.
      expect(back.annotations.get(id)).toMatchObject({
        type,
        source: 'pdf',
        color: '#1F5FD6',
        custom: { acme: { ticket: 7 } },
      })
      expect(back.annotations.get(id)!.locked).toBeUndefined()
      expect(back._multiplied.get().has(id)).toBe(true)
      const [raw] = await back._reader.annotations(0)
      expect(raw!.subtype).toBe(subtype)
      expect(raw!.written?.appearanceBlend).toEqual(['Multiply'])
      expect(raw!.written?.savedData).toBe(true)
    }
  )

  it('is editable, and multiplied, when its appearance sets Multiply inside a form it paints', async () => {
    const doc = await openBytes(formHighlight(1, true))
    const id = 'pdf:0:6R'
    const [raw] = await doc._reader.annotations(0)
    // The engine reads the graphics states of the forms an appearance paints.
    expect(raw!.written?.appearanceForms).toBe(true)
    expect(raw!.written?.appearanceBlend).toEqual(['Multiply'])
    expect(doc.annotations.get(id)!.locked).toBeUndefined()
    expect(doc._multiplied.get().has(id)).toBe(true)
    doc.annotations.update(id, { color: '#1F5FD6' })
    const back = await openBytes(await doc.save())
    expect(back.annotations.get(id)).toMatchObject({ source: 'pdf', color: '#1F5FD6' })
    expect(back.annotations.get(id)!.locked).toBeUndefined()
    expect(back._multiplied.get().has(id)).toBe(true)
  })

  it.each([
    ['Highlight', false],
    ['Underline', true],
    ['StrikeOut', true],
    ['Squiggly', true],
  ] as const)(
    '%s redrawn translucent in the normal blend comes back from the saved file editable',
    async (subtype, paintsForm) => {
      const doc = await openBytes(formHighlight(0.4, false, subtype))
      const id = 'pdf:0:6R'
      const [first] = await doc._reader.annotations(0)
      expect(first!.written?.appearanceForms).toBeUndefined()
      expect(doc.annotations.get(id)!.locked).toBeUndefined()
      doc.annotations.update(id, { color: '#1F5FD6' })
      const back = await openBytes(await doc.save())
      // Inkbar draws translucent underline, strikeout and squiggly strokes as a group, painted
      // as a form, in the normal blend; a highlight's fills carry the opacity themselves.
      const [raw] = await back._reader.annotations(0)
      expect(raw!.written?.appearanceForms === true).toBe(paintsForm)
      expect(raw!.written?.appearanceBlend ?? []).not.toContain('Multiply')
      expect(back.annotations.get(id)).toMatchObject({
        source: 'pdf',
        color: '#1F5FD6',
        opacity: 0.4,
      })
      expect(back.annotations.get(id)!.locked).toBeUndefined()
      // And again, after a second redraw.
      back.annotations.update(id, { color: '#D61F1F' })
      const again = await openBytes(await back.save())
      expect(again.annotations.get(id)).toMatchObject({ color: '#D61F1F' })
      expect(again.annotations.get(id)!.locked).toBeUndefined()
    }
  )

  it("leaves Inkbar's own highlight in the normal blend", async () => {
    const doc = await openBytes(multipliedHighlight(1))
    const [file] = doc.annotations.list.get()
    if (file?.type !== 'highlight') throw new Error('not a highlight')
    const own = doc.annotations.add({
      type: 'highlight',
      page: 0,
      quads: file.quads,
      rect: file.rect,
    })
    expect(doc._multiplied.get().has(own.id)).toBe(false)
    const back = await openBytes(await doc.save())
    const raws = await back._reader.annotations(0)
    const blends = raws.map((r) => r.written?.appearanceBlend)
    expect(blends).toHaveLength(2)
    expect(blends.filter((b) => b?.includes('Multiply'))).toHaveLength(1)
  })
})

describe("a file annotation Inkbar redraws on a page with Inkbar's mask", () => {
  /** A page with one filled square of another program's over 300 300 400 400. */
  const squarePage = () =>
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [300 300 400 400] /F 4 /C [1 0 0] /IC [1 0 0] /BS << /W 1 >> /AP << /N 5 0 R >> >>',
      stream(
        '/Type /XObject /Subtype /Form /BBox [300 300 400 400]',
        '1 0 0 rg 1 0 0 RG 300.5 300.5 99 99 re B'
      ),
    ])

  it('is saved above the mask, its colour undimmed as on screen', async () => {
    const doc = await openBytes(squarePage())
    const id = 'pdf:0:4R'
    expect(doc.annotations.get(id)!.locked).toBeUndefined()
    // A mask over another part of the page: the square lies in what it dims.
    doc.annotations.add({
      type: 'mask',
      page: 0,
      rect: { x: 50, y: 50, width: 100, height: 100 },
      shape: 'rect',
      dim: 0.5,
    })
    doc.annotations.update(id, { color: '#1F5FD6', interiorColor: '#1F5FD6' })
    const saved = await doc.save()
    const region = { x: 340, y: 340, width: 20, height: 20 }
    const page = await render(saved, region, { annotations: true })
    // The square's fill, as Inkbar drew it, not darkened by the mask over it.
    const centre = (page.width * (page.height / 2) + page.width / 2) * 4
    const [r, g, b] = [page.data[centre]!, page.data[centre + 1]!, page.data[centre + 2]!]
    expect(Math.abs(r - 0x1f)).toBeLessThanOrEqual(3)
    expect(Math.abs(g - 0x5f)).toBeLessThanOrEqual(3)
    expect(Math.abs(b - 0xd6)).toBeLessThanOrEqual(3)
    // While the paper beside it is dimmed.
    const paper = await render(
      saved,
      { x: 500, y: 600, width: 10, height: 10 },
      {
        annotations: true,
      }
    )
    expect(luminance(paper.data, 0)).toBeLessThan(0.9)
  })
})

describe("a file's ink Inkbar redraws", () => {
  /** Whether the pixel at `p` of `page`, drawn of `region`, is the blue the ink was recoloured. */
  const blueAt = (
    page: { width: number; data: Uint8ClampedArray },
    region: Rect,
    p: { x: number; y: number }
  ): boolean => {
    const px = Math.floor((p.x - region.x) * SCALE)
    const py = Math.floor((region.y + region.height - p.y) * SCALE)
    const i = (py * page.width + px) * 4
    const [r, g, b] = [page.data[i]!, page.data[i + 1]!, page.data[i + 2]!]
    return b > 150 && r < 100 && g < 140
  }

  it.each(['other-a', 'other-c', 'other-d'] as const)(
    'is saved as a stroke of its width through every point of the file, on %s',
    async (name) => {
      const inks = (await openBytes(await fixtureBytes(name))).annotations.list
        .get()
        .filter((a) => a.source === 'pdf' && a.type === 'ink')
      expect(inks.length).toBeGreaterThan(0)
      for (const ink of inks) {
        if (ink.type !== 'ink') continue
        const doc = await openBytes(await fixtureBytes(name))
        doc.annotations.update(ink.id, { color: '#1F5FD6' })
        const saved = await doc.save()
        const pad = ink.width + 2
        const box = ink.rect
        const region = {
          x: box.x - pad,
          y: box.y - pad,
          width: box.width + pad * 2,
          height: box.height + pad * 2,
        }
        const after = await render(saved, region, { annotations: true })
        const missed: string[] = []
        const widths: number[] = []
        for (const stroke of ink.inklist) {
          for (const p of stroke)
            if (!blueAt(after, region, p)) missed.push(`${p.x},${p.y}`)
          // Across the middle of each segment, the stroke is as wide as the ink.
          for (const [j, to] of stroke.slice(1).entries()) {
            const from = stroke[j]!
            const length = Math.hypot(to.x - from.x, to.y - from.y)
            const normal = { x: -(to.y - from.y) / length, y: (to.x - from.x) / length }
            const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
            let across = 0
            for (let d = -pad; d <= pad; d += 1 / SCALE)
              if (
                blueAt(after, region, {
                  x: mid.x + normal.x * d,
                  y: mid.y + normal.y * d,
                })
              )
                across += 1 / SCALE
            widths.push(across)
          }
        }
        expect(missed, ink.id).toEqual([])
        for (const w of widths) expect(Math.abs(w - ink.width), ink.id).toBeLessThan(1)
      }
    }
  )

  /**
   * A page with an ink another program drew: a long level stroke from (100, 400) to (400, 400) and
   * a stroke of one point at (500, 400), 4 points wide, dashed with `dash` when given.
   */
  function fileInk(dash?: readonly number[]): Uint8Array {
    const border = dash
      ? `/BS << /W 4 /S /D /D [${dash.join(' ')}] >>`
      : '/BS << /W 4 /S /S >>'
    const look = `0 0 1 RG 4 w 1 J 1 j${dash ? ` [${dash.join(' ')}] 0 d` : ''} 100 400 m 400 400 l S 500 400 m 500 400 l S`
    return pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Annots [5 0 R] >>',
      stream('', ''),
      `<< /Type /Annot /Subtype /Ink /Rect [96 396 504 404] /F 4 /C [0 0 1] ${border} /InkList [[100 400 400 400] [500 400]] /AP << /N 6 0 R >> >>`,
      stream('/Type /XObject /Subtype /Form /BBox [96 396 504 404]', look),
    ])
  }
  const INK_ID = 'pdf:0:5R'
  const REGION = { x: 90, y: 390, width: 420, height: 20 }

  /** Along the stroke's middle, from x 104 to 396: the runs of ink and of paper. */
  function runsAlong(page: { width: number; data: Uint8ClampedArray }): {
    ink: number
    gaps: number
  } {
    let ink = 0
    let gaps = 0
    let last: boolean | undefined
    for (let x = 104; x <= 396; x += 1 / SCALE) {
      const on = blueAt(page, REGION, { x, y: 400 })
      if (on !== last) {
        if (on) ink++
        else gaps++
        last = on
      }
    }
    return { ink, gaps }
  }

  /** How wide the one-point stroke at (500, 400) is drawn, level through its middle, in points. */
  function dotWidth(page: { width: number; data: Uint8ClampedArray }): number {
    let across = 0
    for (let x = 494; x <= 506; x += 1 / SCALE)
      if (blueAt(page, REGION, { x, y: 400 })) across += 1 / SCALE
    return across
  }

  it('keeps the dashes the file gave it, in the saved file and back', async () => {
    const doc = await openBytes(fileInk([6, 4]))
    const ink = doc.annotations.get(INK_ID)!
    expect(ink).toMatchObject({ type: 'ink', dashes: [6, 4], width: 4 })
    expect(ink.locked).toBeUndefined()
    doc.annotations.update(INK_ID, {
      color: '#1F5FD6',
      custom: { acme: { ticket: 7 } },
    })
    const saved = await doc.save()
    const after = await render(saved, REGION, { annotations: true })
    // 300 points of 6 on, 4 off: 30 dashes and the gaps between them.
    const { ink: dashes, gaps } = runsAlong(after)
    expect(dashes).toBeGreaterThanOrEqual(28)
    expect(gaps).toBeGreaterThanOrEqual(28)
    const back = await openBytes(saved)
    // Read back from Inkbar's data, which agrees with the file.
    expect(back.annotations.get(INK_ID)).toMatchObject({
      dashes: [6, 4],
      color: '#1F5FD6',
      custom: { acme: { ticket: 7 } },
    })
    expect(back.annotations.get(INK_ID)!.locked).toBeUndefined()
    const [raw] = await back._reader.annotations(0)
    expect(raw!.border).toMatchObject({ width: 4, style: 'D', dash: [6, 4] })
  })

  it('draws a solid one solid', async () => {
    const doc = await openBytes(fileInk())
    doc.annotations.update(INK_ID, { color: '#1F5FD6' })
    const after = await render(await doc.save(), REGION, { annotations: true })
    expect(runsAlong(after)).toEqual({ ink: 1, gaps: 0 })
  })

  it.each([
    ['solid', undefined],
    ['dashed', [6, 4]],
  ] as const)(
    'draws a stroke of one point as a dot of its width when %s',
    async (_, dash) => {
      const doc = await openBytes(fileInk(dash))
      doc.annotations.update(INK_ID, { color: '#1F5FD6' })
      const after = await render(await doc.save(), REGION, { annotations: true })
      expect(Math.abs(dotWidth(after) - 4)).toBeLessThan(1)
    }
  )
})
