// A file's own annotation once the user edits it: the overlay draws it as it draws the session's
// own, and every render of its page leaves the file's copy out; undo hands it back to the page.
// An untouched one is never redrawn, and a change re-renders only the page it is on.
import { browserAssets } from '@inkbar/fixtures/urls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page as browserPage } from 'vitest/browser'

import { en } from '../messages'
import { freeTextText } from '../model/annotations/drawing/freetext'
import { openDocument } from '../model/document'
import { rectFromQuad } from '../model/geometry'
import { writable } from '../model/readable'
import { stoppableEngines } from '../test-support/stoppable-engines'

import { hiddenFromIds, pageCanvasSize } from './draw-request'
import { drawContext } from './drawing-context'
import { createPageMount } from './page-mount'
import {
  mountContainer,
  nextFrame,
  openFixtureInBrowser,
  parkPointer,
  until,
} from './test-utils'
import { createThumbnailPainter } from './thumbnails/thumbnail'
import { createPageTransform } from './transform'

import type { Annotation, FreeTextAnnotation } from '../model/annotations/types'
import type { InkDocument, OpenOptions } from '../model/document'
import type { DrawRequest } from '../reader/types'
import type { FixtureName } from '@inkbar/fixtures'

const cleanup: (() => void)[] = []
afterEach(() =>
  cleanup
    .splice(0)
    .reverse()
    .forEach((f) => f())
)

async function open(
  name: FixtureName,
  opts: Partial<OpenOptions> = {}
): Promise<InkDocument> {
  const doc = await openFixtureInBrowser(name, opts)
  cleanup.push(() => doc.destroy())
  await doc._liftSettled
  return doc
}

/** `other-a`'s square, its circle, its first note and a free text, all editable. */
const SQUARE = 'pdf:0:37R'
const CIRCLE = 'pdf:0:40R'
const NOTE = 'pdf:0:22R'
const FREE_TEXT = 'pdf:0:34R'
/** `other-a`'s ink, editable. */
const INK = 'pdf:0:52R'
/** `other-a`'s highlight, which the file draws with Multiply, editable. */
const HIGHLIGHT = 'pdf:0:7R'

/** Page `page` as the viewer mounts it, at zoom 1 and one device pixel per CSS pixel. */
function mount(
  doc: InkDocument,
  page = 0,
  tool?: string,
  isCustom?: (a: Annotation) => boolean,
  decorate?: (a: Annotation) => { title: string }
) {
  const info = doc.pages[page]!
  const host = mountContainer(Math.ceil(info.width), Math.ceil(info.height))
  if (tool) host.setAttribute('data-ink-tool', tool)
  const transform = createPageTransform(info, 1)
  const mounted = createPageMount({
    document: doc,
    page,
    host,
    transform,
    store: doc.annotations,
    devicePixelRatio: 1,
    ...(isCustom ? { isCustom } : {}),
    ...(decorate ? { decorate } : {}),
  })
  cleanup.push(() => {
    mounted.destroy()
    host.remove()
  })
  const canvas = () => host.querySelector<HTMLCanvasElement>('canvas[data-ink-canvas]')!
  const element = (id: string) => mounted.overlay.elementFor(id)
  /** Whether the overlay gives `id` only a hit area: the page canvas paints it. */
  const onCanvas = (id: string) => element(id)?.querySelector('[data-ink-hit]') != null
  return { host, mounted, renderer: mounted.renderer, canvas, element, onCanvas }
}

/**
 * Page `page` as the engine draws it at zoom 1, leaving out the file annotations `hide` and what
 * lifting took (`other-a`'s Redact annotation, adopted as a mark).
 */
async function engineRender(
  doc: InkDocument,
  hide: readonly string[],
  page = 0
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  const transform = createPageTransform(doc.pages[page]!, 1)
  await doc._reader.draw(
    {
      page,
      rotation: transform.totalRotation,
      zoom: 1,
      pixelRatio: 1,
      ...pageCanvasSize(transform, 1),
      hide: hiddenFromIds([...hide, ...doc._lifted.get()], page),
    },
    canvas
  )
  return canvas
}

/** Whether two canvases hold the same pixels. */
function samePixels(a: HTMLCanvasElement, b: HTMLCanvasElement): boolean {
  if (a.width !== b.width || a.height !== b.height) return false
  const pa = a.getContext('2d')!.getImageData(0, 0, a.width, a.height).data
  const pb = b.getContext('2d')!.getImageData(0, 0, b.width, b.height).data
  return pa.every((v, i) => v === pb[i])
}

/** Draw requests the document's reader is asked for from now on. */
function watchDraws(doc: InkDocument) {
  const draw = vi.spyOn(doc._reader, 'draw')
  cleanup.push(() => draw.mockRestore())
  const requests = () => draw.mock.calls.map(([req]) => req)
  return {
    requests,
    onPage: (page: number) => requests().filter((r) => r.page === page).length,
    hides: (req: DrawRequest, copy: string) => req.hide.some((h) => h.id === copy),
  }
}

/** Two frames: long enough for a render that was going to start to have started. */
async function frames(): Promise<void> {
  await nextFrame()
  await nextFrame()
}

describe('a file annotation the user edits', () => {
  it('an untouched file is drawn as the engine draws it, every annotation on the page', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    expect(samePixels(page.canvas(), await engineRender(doc, []))).toBe(true)
    expect(doc._redrawn.get().size).toBe(0)
    for (const id of [SQUARE, CIRCLE, NOTE, FREE_TEXT])
      expect(page.onCanvas(id), id).toBe(true)
  })

  it('recoloured, is drawn by the overlay at once and leaves the page when the render lands; undo hands it back', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const all = await engineRender(doc, [])
    const withoutSquare = await engineRender(doc, ['37R'])
    expect(samePixels(all, withoutSquare)).toBe(false)

    doc.annotations.update(SQUARE, { color: '#00AA00' })
    // In the same turn: the overlay draws it, the page still paints its copy until the render.
    expect(page.onCanvas(SQUARE)).toBe(false)
    expect(page.element(SQUARE)!.querySelector('svg')).not.toBeNull()
    expect(page.onCanvas(CIRCLE)).toBe(true)
    await page.renderer.rendered
    expect(samePixels(page.canvas(), withoutSquare)).toBe(true)
    expect(page.onCanvas(SQUARE)).toBe(false)

    doc.history.undo()
    // The overlay keeps drawing it until the canvas paints it again: no frame without it.
    expect(page.onCanvas(SQUARE)).toBe(false)
    await page.renderer.rendered
    await until(() => page.onCanvas(SQUARE))
    expect(samePixels(page.canvas(), all)).toBe(true)
  })

  it('recoloured, multiplies a highlight the file drew with Multiply, so the text under it stays dark', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const highlight = doc.annotations.get(HIGHLIGHT)!
    if (highlight.type !== 'highlight') throw new Error('not a highlight')
    expect(highlight.locked).toBeUndefined()
    expect(doc._multiplied.get().has(HIGHLIGHT)).toBe(true)
    // Its page as the engine draws it without the highlight: the text's pixels under it.
    const bare = await engineRender(doc, ['7R'])
    doc.annotations.update(HIGHLIGHT, { color: '#1F5FD6' })
    await page.renderer.rendered
    await frames()
    // The overlay keeps a hit area; the drawing is in the blend layer, under the overlay, where
    // its blend mixes with the page.
    expect(page.onCanvas(HIGHLIGHT)).toBe(true)
    const layer = page.host.querySelector<HTMLElement>('[data-ink-blend-layer]')!
    expect(layer.nextElementSibling).toBe(page.mounted.overlay.element)
    const drawn = layer.querySelector<SVGSVGElement>(
      `svg[data-annotation="${HIGHLIGHT}"]`
    )!
    expect(getComputedStyle(drawn).mixBlendMode).toBe('multiply')
    expect(drawn.querySelector('polygon, path')).not.toBeNull()
    // What the screen shows: the text inside the quads as dark as it was, the paper blue.
    await parkPointer()
    const base64 = await browserPage.screenshot({ element: page.host, save: false })
    const bitmap = await createImageBitmap(
      new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], {
        type: 'image/png',
      })
    )
    const shot = document.createElement('canvas')
    shot.width = bare.width
    shot.height = bare.height
    const ctx = shot.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0, bare.width, bare.height)
    bitmap.close()
    const screen = ctx.getImageData(0, 0, bare.width, bare.height).data
    const page0 = bare.getContext('2d')!.getImageData(0, 0, bare.width, bare.height).data
    const lum = (d: Uint8ClampedArray, i: number) =>
      (0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!) / 255
    const transform = createPageTransform(doc.pages[0]!, 1)
    const text: number[] = []
    const paper: number[] = []
    for (const q of highlight.quads) {
      const r = transform.toCssRect(rectFromQuad(q))
      for (let y = Math.ceil(r.top) + 1; y < r.top + r.height - 1; y++)
        for (let x = Math.ceil(r.left) + 1; x < r.left + r.width - 1; x++) {
          const i = (y * bare.width + x) * 4
          const l = lum(page0, i)
          if (l < 0.3) text.push(lum(screen, i))
          else if (l > 0.9) paper.push(lum(screen, i))
        }
    }
    const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length
    expect(text.length).toBeGreaterThan(20)
    expect(mean(text)).toBeLessThan(0.3)
    expect(mean(paper) - mean(text)).toBeGreaterThan(0.2)
    // Undone, the page paints the file's copy again and the layer goes.
    doc.history.undo()
    await page.renderer.rendered
    await until(() => page.host.querySelector('[data-ink-blend-layer]') === null)
  })

  it('draws a highlight the file drew with Multiply multiplied in a thumbnail too', async () => {
    const doc = await open('other-a')
    const thumb = document.createElement('div')
    document.body.append(thumb)
    const painter = createThumbnailPainter(
      thumb,
      { document: writable<InkDocument | null>(doc) },
      { page: 0, width: 306 }
    )
    cleanup.push(() => {
      painter.destroy()
      thumb.remove()
    })
    doc.annotations.update(HIGHLIGHT, { color: '#1F5FD6' })
    doc.annotations.update(SQUARE, { color: '#00AA00' })
    const drawn = (type: string) =>
      thumb.querySelector<HTMLElement>(
        `.ink-thumbnail-annotation[data-type="${type}"] svg`
      )
    await until(() => drawn('highlight') !== null && drawn('square') !== null)
    expect(getComputedStyle(drawn('highlight')!).mixBlendMode).toBe('multiply')
    // Only the file's markup drawn with Multiply: the square keeps the normal blend.
    expect(getComputedStyle(drawn('square')!).mixBlendMode).toBe('normal')
  })

  it("recoloured, draws a file's dashed ink with its dashes and a one-point stroke as a dot", async () => {
    // Another program's ink, 4 points wide, dashed 6 on 4 off: a level stroke and a single point.
    const bodies = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>',
      '<< /Type /Annot /Subtype /Ink /Rect [96 396 504 404] /F 4 /C [0 0 1] /BS << /W 4 /S /D /D [6 4] >> /InkList [[100 400 400 400] [500 400]] >>',
    ]
    let text = '%PDF-1.7\n'
    const offsets: number[] = []
    bodies.forEach((body, i) => {
      offsets.push(text.length)
      text += `${i + 1} 0 obj\n${body}\nendobj\n`
    })
    const xref = text.length
    text += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`
    for (const o of offsets) text += `${String(o).padStart(10, '0')} 00000 n \n`
    text += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    const doc = await openDocument(new TextEncoder().encode(text), {
      assets: browserAssets(),
    })
    cleanup.push(() => doc.destroy())
    await doc.ready
    await doc._liftSettled
    const id = 'pdf:0:4R'
    expect(doc.annotations.get(id)).toMatchObject({ type: 'ink', dashes: [6, 4] })
    const page = mount(doc)
    await page.renderer.rendered
    doc.annotations.update(id, { color: '#00AA00' })
    const el = page.element(id)!
    const [stroke] = el.querySelectorAll<SVGPathElement>('path.ink-stroke')
    expect(stroke!.getAttribute('stroke-dasharray')).toBe('6 4')
    expect(stroke!.getAttribute('stroke-linecap')).toBe('butt')
    const dot = el.querySelector<SVGEllipseElement>('ellipse.ink-stroke')!
    expect(dot.getAttribute('fill')).toBe('#00AA00')
    expect(Number(dot.getAttribute('rx'))).toBeCloseTo(2, 5)
  })

  it("recoloured, draws a file's ink as a stroke of its width through each of its points", async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const ink = doc.annotations.get(INK)!
    if (ink.type !== 'ink') throw new Error('not ink')
    doc.annotations.update(INK, { color: '#00AA00' })
    const strokes = [
      ...page.element(INK)!.querySelectorAll<SVGPathElement>('path.ink-stroke'),
    ]
    expect(strokes).toHaveLength(ink.inklist.length)
    const transform = createPageTransform(doc.pages[0]!, 1)
    const host = page.host.getBoundingClientRect()
    strokes.forEach((path, i) => {
      expect(path.getAttribute('fill')).toBe('none')
      expect(path.getAttribute('stroke-width')).toBe(String(ink.width))
      expect(path.getAttribute('stroke-linecap')).toBe('round')
      expect(path.getAttribute('stroke-linejoin')).toBe('round')
      const toPath = path.getScreenCTM()!.inverse()
      for (const p of ink.inklist[i]!) {
        const css = transform.toCss(p)
        const at = new DOMPoint(host.left + css.x, host.top + css.y).matrixTransform(
          toPath
        )
        expect(path.isPointInStroke(at), `${p.x},${p.y}`).toBe(true)
      }
    })
  })

  it('deleted, leaves the canvas, the overlay and the thumbnail; undo brings it back', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const draws = watchDraws(doc)
    const thumb = document.createElement('div')
    document.body.prepend(thumb)
    const painter = createThumbnailPainter(
      thumb,
      { document: writable<InkDocument | null>(doc) },
      { page: 0, width: 306 }
    )
    cleanup.push(() => {
      painter.destroy()
      thumb.remove()
    })
    await until(() => draws.requests().some((r) => r.background))

    doc.annotations.remove(SQUARE)
    expect(page.element(SQUARE)).toBeUndefined()
    await page.renderer.rendered
    expect(samePixels(page.canvas(), await engineRender(doc, ['37R']))).toBe(true)
    await until(() => draws.requests().some((r) => r.background && draws.hides(r, '37R')))
    expect(
      thumb.querySelector('.ink-thumbnail-annotation[data-type="square"]')
    ).toBeNull()

    doc.history.undo()
    expect(page.onCanvas(SQUARE)).toBe(false)
    await page.renderer.rendered
    await until(() => page.onCanvas(SQUARE))
    expect(samePixels(page.canvas(), await engineRender(doc, []))).toBe(true)
  })

  it('the thumbnail draws a recoloured one itself, as the page overlay does', async () => {
    const doc = await open('other-a')
    const thumb = document.createElement('div')
    document.body.prepend(thumb)
    const painter = createThumbnailPainter(
      thumb,
      { document: writable<InkDocument | null>(doc) },
      { page: 0, width: 306 }
    )
    cleanup.push(() => {
      painter.destroy()
      thumb.remove()
    })
    const square = () =>
      thumb.querySelector('.ink-thumbnail-annotation[data-type="square"]')
    await until(() => thumb.querySelector('canvas') !== null)
    expect(square()).toBeNull()
    doc.annotations.update(SQUARE, { color: '#00AA00' })
    expect(square()).not.toBeNull()
    doc.history.undo()
    await until(() => square() === null)
  })

  it('a note, once Inkbar draws it, is its icon in a 22-point box at the top-left of its rect', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const note = doc.annotations.get(NOTE)!
    // Given a rect larger than its icon, as other programs may write one.
    const rect = { x: note.rect.x, y: note.rect.y - 40, width: 60, height: 60 }
    doc.annotations.update(NOTE, { rect })
    const box = createPageTransform(doc.pages[0]!, 1).toCssRect({
      x: rect.x,
      y: rect.y + rect.height - 22,
      width: 22,
      height: 22,
    })
    const el = page.element(NOTE)!
    expect(page.onCanvas(NOTE)).toBe(false)
    expect(parseFloat(el.style.left)).toBeCloseTo(box.left, 3)
    expect(parseFloat(el.style.top)).toBeCloseTo(box.top, 3)
    expect(parseFloat(el.style.width)).toBeCloseTo(box.width, 3)
    expect(parseFloat(el.style.height)).toBeCloseTo(box.height, 3)
  })

  it('a change to a note’s text alone redraws nothing and renders nothing', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const draws = watchDraws(doc)
    doc.annotations.update(NOTE, { contents: 'Changed in the thread' })
    expect(doc.changed.get()).toBe(true)
    await frames()
    expect(draws.requests()).toHaveLength(0)
    expect(doc._redrawn.get().size).toBe(0)
    expect(page.onCanvas(NOTE)).toBe(true)
    expect(samePixels(page.canvas(), await engineRender(doc, []))).toBe(true)
  })

  it('a host’s custom data on it redraws nothing', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const draws = watchDraws(doc)
    doc.annotations.update(SQUARE, { custom: { acme: { ticket: 7 } }, subject: 'Area' })
    await frames()
    expect(draws.requests()).toHaveLength(0)
    expect(page.onCanvas(SQUARE)).toBe(true)
  })

  it('re-renders only the page it is on', async () => {
    const doc = await open('corpus-annots')
    const first = mount(doc, 0)
    const second = mount(doc, 1)
    await Promise.all([first.renderer.rendered, second.renderer.rendered])
    const draws = watchDraws(doc)
    doc.annotations.update('pdf:0:19R', { color: '#00AA00' })
    await first.renderer.rendered
    await frames()
    expect(draws.onPage(0)).toBe(1)
    expect(draws.onPage(1)).toBe(0)
    expect(draws.hides(draws.requests()[0]!, '19R')).toBe(true)
    // A second edit of the same annotation leaves the page's set as it is: no render.
    doc.annotations.update('pdf:0:19R', { color: '#0000AA' })
    await frames()
    expect(draws.onPage(0)).toBe(1)
    doc.history.undo()
    doc.history.undo()
    await first.renderer.rendered
    await frames()
    expect(draws.onPage(0)).toBe(2)
    expect(draws.onPage(1)).toBe(0)
  })

  it('a free text that replies to a note is drawn by the overlay once edited', async () => {
    const doc = await open('text-simple')
    const page = mount(doc)
    const note = doc.annotations.completeInput({
      type: 'text',
      page: 0,
      rect: { x: 400, y: 700, width: 20, height: 20 },
      contents: 'A question',
    })
    const answer = doc.annotations.completeInput({
      type: 'freetext',
      page: 0,
      rect: { x: 100, y: 600, width: 200, height: 40 },
      contents: 'An answer',
    })
    const file = [
      { ...note, id: 'pdf:0:90R', source: 'pdf' as const },
      { ...answer, id: 'pdf:0:91R', source: 'pdf' as const, inReplyTo: 'pdf:0:90R' },
    ]
    doc.annotations._setEmbedded(file)
    doc.annotations._setFileLocks(
      new Map(
        file.map((a) => [a.id, { locked: false, deletable: true, textLocked: false }])
      )
    )
    // A reply has no element of its own while the page paints it.
    expect(page.element('pdf:0:91R')).toBeUndefined()
    doc.annotations.update('pdf:0:91R', { color: '#FFEEAA' })
    expect(doc._redrawn.get().has('pdf:0:91R')).toBe(true)
    expect(page.element('pdf:0:91R')).toBeDefined()
    expect(page.onCanvas('pdf:0:91R')).toBe(false)
    doc.history.undo()
    await page.renderer.rendered
    await until(() => page.element('pdf:0:91R') === undefined)
  })
})

describe('the hide set of each page', () => {
  /** `doc` with a hide set per page the test sets by hand. */
  function withHideSets(doc: InkDocument) {
    const sets = writable<ReadonlyMap<number, ReadonlySet<string>>>(new Map())
    const view = Object.create(doc, { _hiddenCopies: { value: sets } }) as InkDocument
    return { view, sets }
  }

  it('a change to one page’s set re-renders that page, its thumbnail and a loupe over it, and nothing else', async () => {
    const doc = await open('corpus-annots')
    const { view, sets } = withHideSets(doc)
    const first = mount(view, 0)
    const second = mount(view, 1)
    const thumbs = [0, 1].map((page) => {
      const el = document.createElement('div')
      document.body.prepend(el)
      const painter = createThumbnailPainter(
        el,
        { document: writable<InkDocument | null>(view) },
        { page, width: 153 }
      )
      cleanup.push(() => {
        painter.destroy()
        el.remove()
      })
      return el
    })
    await Promise.all([first.renderer.rendered, second.renderer.rendered])
    await until(() => thumbs.every((el) => el.querySelector('canvas') !== null))
    // A loupe over page 1: the page's overlay renders its lens.
    const loupe = doc.annotations.add({
      type: 'loupe',
      page: 1,
      rect: { x: 40, y: 90, width: 60, height: 60 },
    })
    const lens = () =>
      second.element(loupe.id)?.querySelector<HTMLCanvasElement>('canvas[data-ink-loupe]')
    await until(() => (lens()?.width ?? 0) > 0)
    const draws = watchDraws(doc)
    /** Each page's renders so far: the page's, its thumbnail's and its lenses'. */
    const counts = (page: number) => {
      const on = draws.requests().filter((r) => r.page === page)
      return {
        page: on.filter((r) => !r.background && !r.region).length,
        thumbnail: on.filter((r) => r.background).length,
        lens: on.filter((r) => r.region).length,
      }
    }

    sets.set(new Map([[0, new Set(['19R'])]]))
    await first.renderer.rendered
    await until(() => counts(0).thumbnail === 1)
    await frames()
    expect(counts(0)).toEqual({ page: 1, thumbnail: 1, lens: 0 })
    expect(counts(1)).toEqual({ page: 0, thumbnail: 0, lens: 0 })

    // Page 0's set as it was, page 1's new: only page 1, its thumbnail and the loupe over it.
    sets.set(new Map([...sets.get(), [1, new Set(['26R'])]]))
    await second.renderer.rendered
    await until(() => counts(1).thumbnail === 1)
    await frames()
    expect(counts(0)).toEqual({ page: 1, thumbnail: 1, lens: 0 })
    expect(counts(1)).toEqual({ page: 1, thumbnail: 1, lens: 1 })
  })
})

describe('a locked file annotation', () => {
  it('keeps its own title when the app decorates it with one', async () => {
    const doc = await open('other-locked')
    const page = mount(doc, 0, 'select', undefined, () => ({ title: 'Marked by Sam' }))
    expect(page.element('pdf:0:27R')!.title).toBe(en.fileAnnotationLocked.author)
  })

  it('can be selected, shows no handles, cannot be moved, and says why', async () => {
    const doc = await open('other-locked')
    const page = mount(doc, 0, 'select')
    const id = 'pdf:0:27R' // the author's Locked flag
    const before = doc.annotations.get(id)!
    doc.annotations.select([id])
    const el = page.element(id)!
    expect(el.dataset.state).toBe('selected')
    expect(el.querySelectorAll('[data-handle]')).toHaveLength(0)
    expect(el.title).toBe(en.fileAnnotationLocked.author)
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    )
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        shiftKey: true,
        ctrlKey: true,
        bubbles: true,
      })
    )
    expect(doc.annotations.get(id)).toEqual(before)
    // Not deletable: Delete leaves it.
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(doc.annotations.get(id)).toBeDefined()
  })

  it('gives the sentence for each reason, and Delete works where the rule allows', async () => {
    const doc = await open('other-locked')
    const page = mount(doc, 0, 'select')
    const title = (id: string) => page.element(id)!.title
    expect(title('pdf:0:8R')).toBe(en.fileAnnotationLocked.unsupportedDeletable)
    expect(title('pdf:0:p0i11')).toBe(en.fileAnnotationLocked.unsupported)
    expect(title('pdf:0:25R')).toBe(en.fileAnnotationLocked.author)
    // Locked for a redraw only, its text may still change, but no form here edits a line's text.
    expect(title('pdf:0:12R')).toBe(en.fileAnnotationLocked.unsupportedDeletable)
    // The author locked its text only: it can still be moved, and says nothing here.
    expect(title('pdf:0:29R')).toBe('')

    page
      .element('pdf:0:8R')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(doc.annotations.get('pdf:0:8R')).toBeUndefined()
    page
      .element('pdf:0:p0i11')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(doc.annotations.get('pdf:0:p0i11')).toBeDefined()
  })

  it('locked in place by its author, a free text says its text can still change, and its editor opens', async () => {
    const doc = await open('other-a')
    const page = mount(doc, 0, 'select')
    doc.annotations._setFileLocks(
      new Map([
        [
          FREE_TEXT,
          { locked: true, reason: 'author', deletable: false, textLocked: false },
        ],
      ])
    )
    await nextFrame()
    const el = page.element(FREE_TEXT)!
    expect(el.title).toBe(en.fileAnnotationLocked.authorText)
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    const field = el.querySelector<HTMLElement>('[data-ink-editor]')
    expect(field).not.toBeNull()
    field!.textContent = 'Changed in place'
    field!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextFrame()
    expect(doc.annotations.get(FREE_TEXT)?.contents).toBe('Changed in place')
    // Its text locked too, it says only that its author locked it.
    doc.annotations._setFileLocks(
      new Map([
        [
          FREE_TEXT,
          { locked: true, reason: 'author', deletable: false, textLocked: true },
        ],
      ])
    )
    await nextFrame()
    expect(page.element(FREE_TEXT)!.title).toBe(en.fileAnnotationLocked.author)
  })

  it('locked in place by its author and rendered by the host, a free text promises no new text', async () => {
    const doc = await open('other-a')
    const page = mount(doc, 0, 'select', (a) => a.id === FREE_TEXT)
    doc.annotations._setFileLocks(
      new Map([
        [
          FREE_TEXT,
          { locked: true, reason: 'author', deletable: false, textLocked: false },
        ],
      ])
    )
    await nextFrame()
    const el = page.element(FREE_TEXT)!
    expect(el.hasAttribute('data-custom')).toBe(true)
    // No editor opens on a host-rendered element, so the sentence does not offer one.
    expect(el.title).toBe(en.fileAnnotationLocked.author)
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(el.querySelector('[data-ink-editor]')).toBeNull()
  })

  it('locked by the host says so', async () => {
    const doc = await open('other-a', { fileAnnotations: 'locked' })
    const page = mount(doc, 0, 'select')
    expect(page.element(SQUARE)!.title).toBe(en.fileAnnotationLocked.host)
  })
})

describe('a free text from the file, edited in place', () => {
  /** Opens the editor on `id` with a double click, sets its text and commits with Escape. */
  async function editTo(page: ReturnType<typeof mount>, id: string, text: string) {
    const el = page.element(id)!
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    const field = el.querySelector<HTMLElement>('[data-ink-editor]')
    expect(field).not.toBeNull()
    field!.textContent = text
    field!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextFrame()
  }

  it('opens on an unlocked one, takes the page’s copy away while it is open, and an emptied one stays', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const el = page.element(FREE_TEXT)!
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(el.querySelector('[data-ink-editor]')).not.toBeNull()
    // The page leaves its copy out while the editor shows the text, so it is not shown twice.
    await page.renderer.rendered
    expect(samePixels(page.canvas(), await engineRender(doc, ['34R']))).toBe(true)
    el.querySelector<HTMLElement>('[data-ink-editor]')!.textContent = ''
    el.querySelector('[data-ink-editor]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
    const now = doc.annotations.get(FREE_TEXT)
    expect(now).toBeDefined()
    expect(now!.contents).toBe('')
    expect(doc._redrawn.get().has(FREE_TEXT)).toBe(true)
  })

  it('closed with its text unchanged, goes back to the page', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    const text = doc.annotations.get(FREE_TEXT)!.contents ?? ''
    await editTo(page, FREE_TEXT, text)
    expect(doc._redrawn.get().size).toBe(0)
    await page.renderer.rendered
    await until(() => page.onCanvas(FREE_TEXT))
    expect(samePixels(page.canvas(), await engineRender(doc, []))).toBe(true)
  })

  it.each<{ fixture: FixtureName; id: string; origin: { x: number; y: number } }>([
    { fixture: 'other-a', id: FREE_TEXT, origin: { x: 322, y: 446 } },
    { fixture: 'standard-callout', id: 'pdf:0:8R', origin: { x: 104, y: 644 } },
  ])(
    '$id of $fixture starts its first line where the file drew it, in the editor and drawn once edited',
    async ({ fixture, id, origin }) => {
      const doc = await open(fixture)
      const page = mount(doc)
      await page.renderer.rendered
      expect(doc.annotations.get(id)!.textOffset).toBeDefined()
      // The file's start, on screen.
      const at = createPageTransform(doc.pages[0]!, 1).toCss(origin)
      const corner = page.host.getBoundingClientRect()
      const want = { x: corner.left + at.x, y: corner.top + at.y }

      const el = page.element(id)!
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      const field = el.querySelector<HTMLElement>('[data-ink-editor]')!
      // The editor's first baseline and left edge: a zero-size inline-block at its start.
      const probe = document.createElement('span')
      probe.style.cssText = 'display:inline-block;width:0;height:0'
      field.prepend(probe)
      const inEditor = probe.getBoundingClientRect()
      probe.remove()
      expect(inEditor.left).toBeCloseTo(want.x, 1)
      // The browser rounds a font's ascent to whole pixels, so within one.
      expect(Math.abs(inEditor.bottom - want.y)).toBeLessThanOrEqual(1)

      field.textContent = 'Other words'
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await nextFrame()
      expect(doc._redrawn.get().has(id)).toBe(true)
      const text = el.querySelector<SVGTextElement>('g[data-ink-part="text"] > text')!
      const drawn = text.getStartPositionOfChar(0).matrixTransform(text.getScreenCTM()!)
      expect(drawn.x).toBeCloseTo(want.x, 2)
      expect(drawn.y).toBeCloseTo(want.y, 2)
    }
  )

  it.each<{ fixture: FixtureName; id: string }>([
    { fixture: 'other-a', id: FREE_TEXT },
    { fixture: 'other-a', id: 'pdf:0:31R' },
    { fixture: 'standard-callout', id: 'pdf:0:8R' },
    { fixture: 'other-c', id: 'pdf:0:15R' },
  ])(
    '$id of $fixture, given more text than it holds, grows until its last line is inside the box, and no line passes its side',
    async ({ fixture, id }) => {
      const doc = await open(fixture)
      const page = mount(doc)
      await page.renderer.rendered
      // Unlocked for the test where the file's own rules lock it: the layout is what is judged.
      doc.annotations._setFileLocks(
        new Map([[id, { locked: false, deletable: true, textLocked: false }]])
      )
      await nextFrame()
      const before = doc.annotations.get(id) as FreeTextAnnotation
      expect(before.textOffset).toBeDefined()
      const long = Array.from(
        { length: 5 },
        () =>
          'The quick brown fox jumps over the lazy dog while a second sentence follows it, and a third one trails along behind to fill the box.\nPack my box with five dozen liquor jugs, gypsy.'
      ).join('\n')
      const el = page.element(id)!
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      const field = el.querySelector<HTMLElement>('[data-ink-editor]')!
      field.textContent = long
      // The editor sizes the box as its text grows.
      await until(() => parseFloat(el.style.height) > before.rect.height + 20)
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await nextFrame()
      const now = doc.annotations.get(id) as FreeTextAnnotation
      expect(now.contents).toBe(long)
      expect(now.rect.height).toBeGreaterThan(before.rect.height + 20)
      expect(now.textOffset).toEqual(before.textOffset)

      // As drawn: every line inside the clip across, and the last line's descent above its foot.
      const transform = createPageTransform(doc.pages[0]!, 1)
      const text = freeTextText(now, drawContext(transform))
      const clip = text.clip!.rect
      const { descent } = drawContext(transform).measure.vertical(text.font)
      expect(text.lines.length).toBeGreaterThan(3)
      for (const line of text.lines) {
        expect(line.origin.x, line.text).toBeGreaterThanOrEqual(clip.x - 1e-6)
        expect(line.origin.x + line.width, line.text).toBeLessThanOrEqual(
          clip.x + clip.width + 1 / 64 + 1e-6
        )
      }
      const last = text.lines.at(-1)!
      expect(last.origin.y - descent * text.size).toBeGreaterThanOrEqual(clip.y - 0.5)
      // And on screen: the last drawn line's box ends inside the element.
      const lines = el.querySelectorAll<SVGTextElement>('g[data-ink-part="text"] > text')
      expect(lines).toHaveLength(text.lines.length)
      const foot = lines[lines.length - 1]!.getBoundingClientRect().bottom
      expect(foot).toBeLessThanOrEqual(el.getBoundingClientRect().bottom + 1)
    }
  )

  it('one its author locked against moving takes new text at the same place and size', async () => {
    const doc = await open('other-a')
    const page = mount(doc)
    const a = doc.annotations.get(FREE_TEXT)!
    doc.annotations._setFileLocks(
      new Map([
        [
          FREE_TEXT,
          { locked: true, reason: 'author', deletable: false, textLocked: false },
        ],
      ])
    )
    const long = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join('\n')
    await editTo(page, FREE_TEXT, long)
    const now = doc.annotations.get(FREE_TEXT)!
    expect(now.contents).toBe(long)
    expect(now.rect).toEqual(a.rect)
  })
})

describe('the engine stops while an annotation is redrawn or removed', () => {
  it('the page leaves the file copies out again once it restarts', async () => {
    const engines = stoppableEngines()
    cleanup.push(() => engines.restore())
    const doc = await open('other-a')
    const page = mount(doc)
    await page.renderer.rendered
    doc.annotations.update(SQUARE, { color: '#00AA00' })
    doc.annotations.remove(CIRCLE)
    await page.renderer.rendered
    await engines.stop(doc)
    engines.allow()
    const draws = watchDraws(doc)
    await doc.restartEngine()
    await page.renderer.rendered
    // The page is drawn again after the restart, and each draw leaves both copies out.
    const after = draws.requests().filter((r) => r.page === 0)
    expect(after.length).toBeGreaterThan(0)
    for (const req of after) {
      expect(draws.hides(req, '37R')).toBe(true)
      expect(draws.hides(req, '40R')).toBe(true)
    }
    expect(doc.annotations.get(SQUARE)!.color).toBe('#00AA00')
    expect(page.onCanvas(SQUARE)).toBe(false)
    expect(samePixels(page.canvas(), await engineRender(doc, ['37R', '40R']))).toBe(true)
  })
})
