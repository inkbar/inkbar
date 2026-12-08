// Draws a file's pages with PDF.js, loaded directly from pdfjs-dist with its own worker, fonts and
// character maps, as its viewer draws a page canvas. Scripting stays off: PDF.js runs a file's
// scripts only when a viewer asks it to, and nothing here does.
import { AnnotationMode, getDocument, GlobalWorkerOptions } from 'pdfjs-dist'

import { pixelsOf, PIXELS_PER_POINT, type OpenFile } from './draw-inkbar'

/** Where the test server serves this package's pdfjs-dist. */
const BASE = '/pdfjs-dist/'

GlobalWorkerOptions.workerSrc = `${BASE}build/pdf.worker.min.mjs`

/** Opens `url` with PDF.js. Rejects if it does not open. */
export async function openPdfjs(
  url: string,
  password: string | undefined
): Promise<OpenFile> {
  const loading = getDocument({
    url,
    ...(password !== undefined && { password }),
    cMapUrl: `${BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${BASE}standard_fonts/`,
    wasmUrl: `${BASE}wasm/`,
    iccUrl: `${BASE}iccs/`,
    enableXfa: false,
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
      return pixelsOf(canvas)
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
