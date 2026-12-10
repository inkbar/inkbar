import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { decode, encode } from 'fast-png'

import type { Picture } from './types'

/** The picture in the PNG at `path`, as RGBA. Grey and RGB files are expanded; alpha is 255 where the file has none. */
export function readPng(path: string): Picture {
  const png = decode(readFileSync(path))
  if (png.depth !== 8) throw new Error(`unsupported PNG: ${png.depth}-bit`)
  const { width, height, channels } = png
  const src = png.data as Uint8Array
  if (png.palette) throw new Error('unsupported PNG: palette')
  const data = new Uint8ClampedArray(width * height * 4)
  for (let p = 0; p < width * height; p++) {
    const s = p * channels
    const d = p * 4
    if (channels === 1 || channels === 2) {
      data[d] = data[d + 1] = data[d + 2] = src[s]!
      data[d + 3] = channels === 2 ? src[s + 1]! : 255
    } else {
      data[d] = src[s]!
      data[d + 1] = src[s + 1]!
      data[d + 2] = src[s + 2]!
      data[d + 3] = channels === 4 ? src[s + 3]! : 255
    }
  }
  return { width, height, data }
}

/** Writes `picture` to `path` as an 8-bit RGBA PNG, making the folders on the way. */
export function writePng(path: string, picture: Picture): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(
    path,
    encode({
      width: picture.width,
      height: picture.height,
      data: new Uint8Array(
        picture.data.buffer,
        picture.data.byteOffset,
        picture.data.length
      ),
      channels: 4,
      depth: 8,
    })
  )
}
