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
 * A page of black text with a yellow highlight over its words, drawn with Multiply and with
 * `/CA` `opacity`, as another program writes one.
 */
function multipliedHighlight(opacity: number): Uint8Array {
  const [l, b, r, t] = [70, 692, 262, 722]
  const page = 'BT /F1 24 Tf 72 700 Td (Readable words) Tj ET'
  const look = `/GS0 gs 1 1 0 rg ${l} ${b} ${r - l} ${t - b} re f`
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [6 0 R] >>',
    stream('', page),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Type /Annot /Subtype /Highlight /Rect [${l} ${b} ${r} ${t}] /F 4 /C [1 1 0] /CA ${opacity} /QuadPoints [${l} ${t} ${r} ${t} ${l} ${b} ${r} ${b}] /AP << /N 7 0 R >> >>`,
    stream(
      `/Type /XObject /Subtype /Form /BBox [${l} ${b} ${r} ${t}] /Resources << /ExtGState << /GS0 << /Type /ExtGState /BM /Multiply >> >> >>`,
      look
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
    expect(redrawn).toContain('a faint highlight drawn with Multiply pdf:0:6R')
  })

  it('drawn with Multiply and faint, comes back from the saved file editable, drawn in the normal blend', async () => {
    const doc = await openBytes(multipliedHighlight(0.4))
    const id = 'pdf:0:6R'
    expect(doc.annotations.get(id)!.locked).toBeUndefined()
    doc.annotations.update(id, { color: '#1F5FD6' })
    const back = await openBytes(await doc.save())
    expect(back.annotations.get(id)).toMatchObject({
      source: 'pdf',
      color: '#1F5FD6',
      opacity: 0.4,
    })
    expect(back.annotations.get(id)!.locked).toBeUndefined()
    // What the lock rules read of Inkbar's own appearance: no blend, and the one opacity.
    const [raw] = await back._reader.annotations(0)
    expect(raw!.written?.appearanceBlend).toBeUndefined()
    expect(raw!.written?.appearanceAlpha?.fill).toEqual([0.4])
  })

  it('keeps one another program drew with Multiply at full opacity locked, deletable, its text open', async () => {
    // other-b's is locked by its program's private keys as well, and its text with them.
    for (const name of ['other-a', 'other-a-encrypted', 'other-c', 'other-d'] as const) {
      const doc = await openBytes(await fixtureBytes(name), passwordOf(name))
      const highlights = doc.annotations.list
        .get()
        .filter((a) => a.source === 'pdf' && a.type === 'highlight')
      expect(highlights.length, name).toBeGreaterThan(0)
      for (const a of highlights) {
        expect(a, `${name} ${a.id}`).toMatchObject({
          locked: true,
          lockReason: 'unsupported',
          deletable: true,
        })
        expect(a.textLocked, `${name} ${a.id}`).toBeUndefined()
      }
    }
  })
})
