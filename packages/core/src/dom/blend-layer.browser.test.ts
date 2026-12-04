// A file's highlight drawn with Multiply, once Inkbar redraws it, as the screen shows it with the
// theme loaded: the theme stacks the overlay above the page (`z-index`), which keeps a blend
// inside it from reaching the page, so the redraw is drawn in the blend layer. What switches the
// blend off, and what does not, is read here from the pixels.
import themeCss from '@inkbar/theme/theme.css?inline'
import { afterEach, describe, expect, it } from 'vitest'
import { page as browserPage } from 'vitest/browser'

import { rectFromQuad } from '../model/geometry'
import { writable } from '../model/readable'

import { hiddenFromIds, pageCanvasSize } from './draw-request'
import { mountContainer, openFixtureInBrowser, parkPointer, until } from './test-utils'
import { createThumbnailPainter } from './thumbnails/thumbnail'
import { createPageTransform, type PageTransform } from './transform'
import { mountViewer } from './viewer-engine'

import type { InkDocument } from '../model/document'

const cleanup: (() => void)[] = []
afterEach(() =>
  cleanup
    .splice(0)
    .reverse()
    .forEach((f) => f())
)

/** `other-a`'s highlight, which the file draws with Multiply, and its object. */
const HIGHLIGHT = 'pdf:0:7R'
const HIGHLIGHT_COPY = '7R'
/** The colour it is given: a mid blue, which hides black text unless it multiplies. */
const BLUE = '#1F5FD6'

function loadTheme(): void {
  const style = document.createElement('style')
  style.textContent = themeCss
  document.head.append(style)
  cleanup.push(() => style.remove())
}

async function open(): Promise<InkDocument> {
  const doc = await openFixtureInBrowser('other-a')
  cleanup.push(() => doc.destroy())
  await doc._liftSettled
  return doc
}

/** Page 0 as the engine draws it at `t`, without the highlight: where the text under it is. */
async function bare(doc: InkDocument, t: PageTransform): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  await doc._reader.draw(
    {
      page: 0,
      rotation: t.totalRotation,
      zoom: t.zoom,
      pixelRatio: 1,
      ...pageCanvasSize(t, 1),
      hide: hiddenFromIds([HIGHLIGHT_COPY, ...doc._lifted.get()], 0),
    },
    canvas
  )
  return canvas
}

/** `el` as the screen shows it, scaled to `width` by `height`. */
async function shot(el: HTMLElement, width: number, height: number) {
  await parkPointer()
  const base64 = await browserPage.screenshot({ element: el, save: false })
  const bitmap = await createImageBitmap(
    new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], {
      type: 'image/png',
    })
  )
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return ctx.getImageData(0, 0, width, height).data
}

const lum = (d: Uint8ClampedArray, i: number) =>
  (0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!) / 255
const mean = (list: readonly number[]) => list.reduce((a, b) => a + b, 0) / list.length

/**
 * Inside `boxes` (CSS px of `page`'s size): the mean luminance on `screen` of the pixels that are
 * the text's on `page` (darker than 0.3), and of those that are the paper's (lighter than 0.9).
 */
function underHighlight(
  page: HTMLCanvasElement,
  screen: Uint8ClampedArray,
  boxes: readonly { left: number; top: number; width: number; height: number }[]
): { text: number; paper: number } {
  const ref = page.getContext('2d')!.getImageData(0, 0, page.width, page.height).data
  const text: number[] = []
  const paper: number[] = []
  for (const r of boxes)
    for (let y = Math.ceil(r.top) + 1; y < r.top + r.height - 1; y++)
      for (let x = Math.ceil(r.left) + 1; x < r.left + r.width - 1; x++) {
        const i = (y * page.width + x) * 4
        const l = lum(ref, i)
        if (l < 0.3) text.push(lum(screen, i))
        else if (l > 0.9) paper.push(lum(screen, i))
      }
  expect(text.length, 'text under the highlight').toBeGreaterThan(20)
  return { text: mean(text), paper: mean(paper) }
}

/** The highlight's quads in CSS px of `t`. */
function quadBoxes(doc: InkDocument, t: PageTransform) {
  const a = doc.annotations.get(HIGHLIGHT)!
  if (a.type !== 'highlight') throw new Error('not a highlight')
  return a.quads.map((q) => t.toCssRect(rectFromQuad(q)))
}

/** The text is as dark as it was, and the paper round it is blue, not white. */
function multiplied(seen: { text: number; paper: number }): boolean {
  return seen.text < 0.15 && seen.paper < 0.6
}

/** The viewer with the theme, the highlight recoloured and its page rendered without it. */
async function viewerWithRedrawnHighlight() {
  loadTheme()
  const doc = await open()
  const container = mountContainer(900, 1100)
  const engine = mountViewer({ container, document: doc, zoom: 1 })
  cleanup.push(() => {
    engine.destroy()
    container.remove()
  })
  await until(() => engine.pages.size > 0)
  const mounted = engine.pages.get(0)!
  await mounted.renderer.rendered
  expect(doc._multiplied.get().has(HIGHLIGHT)).toBe(true)
  doc.annotations.update(HIGHLIGHT, { color: BLUE })
  await mounted.renderer.rendered
  const host = engine.viewport.hostFor(0)!
  await until(() => host.querySelector('[data-ink-blend-layer] svg') !== null)
  const t = createPageTransform(doc.pages[0]!, 1)
  const page = await bare(doc, t)
  const read = async () =>
    underHighlight(page, await shot(host, page.width, page.height), quadBoxes(doc, t))
  return { doc, host, mounted, read }
}

describe('a redrawn highlight the file drew with Multiply, with the theme loaded', () => {
  it('keeps the text under it dark on screen', async () => {
    const { host, mounted, read } = await viewerWithRedrawnHighlight()
    // The theme stacks the overlay: a blend inside it would not reach the page.
    expect(getComputedStyle(mounted.overlay.element).zIndex).toBe('1')
    const layer = host.querySelector<HTMLElement>('[data-ink-blend-layer]')!
    expect(layer.nextElementSibling).toBe(mounted.overlay.element)
    expect(multiplied(await read())).toBe(true)
  })

  it('loses the blend when its drawing is moved into the overlay', async () => {
    const { host, mounted, read } = await viewerWithRedrawnHighlight()
    const svg = host.querySelector<SVGSVGElement>('[data-ink-blend-layer] svg')!
    mounted.overlay.element.append(svg)
    expect(getComputedStyle(svg).mixBlendMode).toBe('multiply')
    expect(multiplied(await read())).toBe(false)
  })

  // What a host stylesheet may set: each case as the pixels show it.
  it.each([
    ['the blend layer', 'isolation: isolate', false],
    ['the blend layer', 'z-index: 0', false],
    ['the blend layer', 'opacity: 0.99', false],
    ['the blend layer', 'transform: translateZ(0)', false],
    ['the page host', 'isolation: isolate', true],
    ['the page host', 'z-index: 0', true],
    ['the page host', 'opacity: 0.99', true],
    ['the page host', 'transform: translateZ(0)', true],
  ] as const)('with %s given %s, keeps the blend: %s', async (where, rule, kept) => {
    const { host, read } = await viewerWithRedrawnHighlight()
    const el =
      where === 'the page host'
        ? host
        : host.querySelector<HTMLElement>('[data-ink-blend-layer]')!
    const [name, value] = rule.split(': ') as [string, string]
    el.style.setProperty(name, value)
    expect(multiplied(await read())).toBe(kept)
  })
})

describe('a redrawn highlight the file drew with Multiply, in a thumbnail with the theme loaded', () => {
  it('keeps the text under it dark', async () => {
    loadTheme()
    const doc = await open()
    const thumb = document.createElement('div')
    document.body.append(thumb)
    const painter = createThumbnailPainter(
      thumb,
      { document: writable<InkDocument | null>(doc) },
      { page: 0, width: doc.pages[0]!.width }
    )
    cleanup.push(() => {
      painter.destroy()
      thumb.remove()
    })
    doc.annotations.update(HIGHLIGHT, { color: BLUE })
    const svg = () =>
      thumb.querySelector<SVGSVGElement>(
        '.ink-thumbnail-annotation[data-type="highlight"] svg'
      )
    await until(() => svg() !== null && thumb.querySelector('canvas') !== null)
    // The thumbnail canvas is drawn without the highlight once it is redrawn.
    const t = createPageTransform(doc.pages[0]!, 1)
    const page = await bare(doc, t)
    const canvasLayer = thumb.querySelector<HTMLElement>('.ink-thumbnail-canvas')!
    await until(() => {
      const c = canvasLayer.querySelector('canvas')
      return c !== null && c.width > 0
    })
    const read = async () =>
      underHighlight(page, await shot(thumb, page.width, page.height), quadBoxes(doc, t))
    expect(multiplied(await read())).toBe(true)
    // Proof the reading can fail: an isolated annotations layer loses the blend.
    thumb.querySelector<HTMLElement>('.ink-thumbnail-annotations')!.style.isolation =
      'isolate'
    expect(multiplied(await read())).toBe(false)
  })
})
