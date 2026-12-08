// Draws a file's pages with Inkbar's engine, through core's internal reader, as the viewer's page
// canvas does: the whole page on white with nothing hidden.
import { openDocument, type InkDocument } from '@inkbar/core'
import { createPageTransform } from '@inkbar/core/dom'
import { browserAssets } from '@inkbar/fixtures/urls'

/** CSS pixels per point, at pixel ratio 1: every drawing is 2 pixels per point. */
export const PIXELS_PER_POINT = 2

/** A file opened by one renderer. */
export interface OpenFile {
  pageCount: number
  /** Page `page` (from 1), its pixel size before it is drawn. */
  size(page: number): Promise<{ width: number; height: number }>
  /** Page `page` (from 1) drawn whole on white at its own /Rotate, 2 pixels per point. */
  draw(page: number): Promise<ImageData>
  close(): Promise<void>
}

/** The pixels of `canvas`, after which its backing store is freed. */
export function pixelsOf(canvas: HTMLCanvasElement): ImageData {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
  canvas.width = canvas.height = 0
  return data
}

/** Opens `url` with Inkbar's engine, the fallback fonts included. Rejects if it does not open. */
export async function openInkbar(
  url: string,
  password: string | undefined
): Promise<OpenFile> {
  const doc: InkDocument = await openDocument(url, {
    assets: browserAssets(),
    ...(password !== undefined && { password }),
  })
  try {
    await doc.ready
  } catch (err) {
    doc.destroy()
    throw err
  }
  const reader = doc._reader
  // The canvas size and turn core gives a whole page: the page transform's CSS size, /UserUnit
  // and /Rotate included, rounded as the page canvas rounds it, and its total rotation.
  const size = async (page: number) => {
    const t = createPageTransform(await reader.pageInfo(page - 1), PIXELS_PER_POINT, 0)
    return {
      rotation: t.totalRotation,
      width: Math.round(t.cssWidth),
      height: Math.round(t.cssHeight),
    }
  }
  return {
    pageCount: reader.pageCount,
    size: async (page) => {
      const { width, height } = await size(page)
      return { width, height }
    },
    async draw(page) {
      const { rotation, width, height } = await size(page)
      const canvas = document.createElement('canvas')
      await reader.draw(
        {
          page: page - 1,
          rotation,
          zoom: PIXELS_PER_POINT,
          pixelRatio: 1,
          width,
          height,
          hide: [],
        },
        canvas
      )
      return pixelsOf(canvas)
    },
    close: () => {
      doc.destroy()
      return Promise.resolve()
    },
  }
}

/** Page `page` (from 1) of the file at `url`, drawn by Inkbar's engine. */
export async function drawInkbar(
  url: string,
  password: string | undefined,
  page: number
): Promise<ImageData> {
  const file = await openInkbar(url, password)
  try {
    return await file.draw(page)
  } finally {
    await file.close()
  }
}
