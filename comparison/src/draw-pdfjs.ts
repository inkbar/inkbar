// Draws a file's pages with PDF.js, loaded directly from pdfjs-dist with its own worker, fonts and
// character maps, as its viewer draws a page canvas. Scripting stays off: PDF.js runs a file's
// scripts only when a viewer asks it to, and nothing here does. PDF.js 6 has no `isEvalSupported`
// option: it no longer compiles fonts with `eval`.
import { AnnotationMode, getDocument, GlobalWorkerOptions } from 'pdfjs-dist'

import { pixelsOf, PIXELS_PER_POINT, type OpenFile } from './draw-inkbar'

/** Where the test server serves this package's pdfjs-dist. */
export const PDFJS_BASE = '/pdfjs-dist/'

/** The folders of `PDFJS_BASE` PDF.js is pointed at for character maps, fonts, decoders and ICC. */
export const PDFJS_ASSET_FOLDERS = [
  'cmaps/',
  'standard_fonts/',
  'wasm/',
  'iccs/',
] as const

GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}build/pdf.worker.min.mjs`

type AssetKind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'

/**
 * A `BinaryDataFactory` for PDF.js that fetches its character maps, standard fonts and decoders
 * and adds the address of each one it cannot fetch to `missing`. PDF.js draws on with a
 * substitute when one of these is missing and says so only in a warning, so the caller reads
 * `missing` instead.
 */
function recordingFactory(missing: string[]) {
  return class {
    readonly #bases: Record<AssetKind, string | null>
    constructor(bases: Partial<Record<AssetKind, string | null>>) {
      this.#bases = {
        cMapUrl: bases.cMapUrl ?? null,
        standardFontDataUrl: bases.standardFontDataUrl ?? null,
        wasmUrl: bases.wasmUrl ?? null,
      }
    }
    async fetch({ kind, filename }: { kind: AssetKind; filename: string }) {
      const url = `${this.#bases[kind] ?? ''}${filename}`
      try {
        const response = await fetch(url)
        if (!response.ok) throw new Error(`${response.status}`)
        return new Uint8Array(await response.arrayBuffer())
      } catch (err) {
        missing.push(url)
        throw new Error(`Unable to load ${url}`, { cause: err })
      }
    }
  }
}

/**
 * Opens `url` with PDF.js. Rejects if it does not open. `base` is where its assets are served;
 * a page drawn while one of them could not be fetched rejects, naming it.
 */
export async function openPdfjs(
  url: string,
  password: string | undefined,
  base: string = PDFJS_BASE
): Promise<OpenFile> {
  const missing: string[] = []
  const loading = getDocument({
    url,
    ...(password !== undefined && { password }),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
    // The worker asks this thread for those files, through the factory that records failures.
    useWorkerFetch: false,
    BinaryDataFactory: recordingFactory(missing),
    enableXfa: false,
    // Errors only: an asset that fails is caught through `missing`, not the console.
    verbosity: 0,
  })
  let doc
  try {
    doc = await loading.promise
  } catch (err) {
    await loading.destroy()
    throw err
  }
  const viewport = async (page: number) =>
    (await doc.getPage(page)).getViewport({ scale: PIXELS_PER_POINT })
  return {
    pageCount: doc.numPages,
    async size(page) {
      const { width, height } = await viewport(page)
      return { width: Math.round(width), height: Math.round(height) }
    },
    async draw(page) {
      const pdfPage = await doc.getPage(page)
      // The page's own /Rotate, which the viewport takes when no rotation is given.
      const vp = pdfPage.getViewport({ scale: PIXELS_PER_POINT })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(vp.width)
      canvas.height = Math.round(vp.height)
      await pdfPage.render({
        canvas,
        viewport: vp,
        background: '#ffffff',
        annotationMode: AnnotationMode.ENABLE,
      }).promise
      pdfPage.cleanup()
      const picture = pixelsOf(canvas)
      // A failure on an earlier page counts too: PDF.js does not ask again for a file it could
      // not load, and draws every later page with the substitute.
      if (missing.length > 0)
        throw new Error(`PDF.js could not load ${[...new Set(missing)].join(', ')}`)
      return picture
    },
    close: () => loading.destroy(),
  }
}

/** Page `page` (from 1) of the file at `url`, drawn by PDF.js. */
export async function drawPdfjs(
  url: string,
  password: string | undefined,
  page: number
): Promise<ImageData> {
  const file = await openPdfjs(url, password)
  try {
    return await file.draw(page)
  } finally {
    await file.close()
  }
}
