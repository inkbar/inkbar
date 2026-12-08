import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { encode } from 'fast-png'
import { describe, expect, it } from 'vitest'

import { readPng, writePng } from './png'

const dir = join(import.meta.dirname, '..', '.out', 'test')
mkdirSync(dir, { recursive: true })

describe('png', () => {
  it('reads back what it wrote', () => {
    const picture = {
      width: 3,
      height: 2,
      data: new Uint8ClampedArray([
        255, 0, 0, 255, 0, 255, 0, 200, 0, 0, 255, 100, 10, 20, 30, 40, 50, 60, 70, 80,
        90, 100, 110, 120,
      ]),
    }
    const path = join(dir, 'a.png')
    writePng(path, picture)
    expect(readPng(path)).toEqual(picture)
  })

  it('gives alpha 255 on every pixel of a 3-channel PNG', () => {
    const path = join(dir, 'rgb.png')
    const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    writeFileSync(path, encode({ width: 2, height: 2, data, channels: 3, depth: 8 }))
    const picture = readPng(path)
    expect([...picture.data]).toEqual([
      1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255,
    ])
  })

  it('expands greyscale to RGBA', () => {
    const path = join(dir, 'grey.png')
    writeFileSync(
      path,
      encode({ width: 2, height: 1, data: new Uint8Array([7, 9]), channels: 1, depth: 8 })
    )
    expect([...readPng(path).data]).toEqual([7, 7, 7, 255, 9, 9, 9, 255])
  })

  it('refuses a 16-bit PNG', () => {
    const path = join(dir, 'deep.png')
    writeFileSync(
      path,
      encode({
        width: 1,
        height: 1,
        data: new Uint16Array([1, 2, 3]),
        channels: 3,
        depth: 16,
      })
    )
    expect(() => readPng(path)).toThrow('unsupported PNG: 16-bit')
  })
})
