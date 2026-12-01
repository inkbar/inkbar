// The options `engineStarter` starts the engine with, from the files the host names in `assets`.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { engineStarter } from './engine-start'

import type { PdfAssets } from './assets'

const createEngine = vi.hoisted(() => vi.fn())

vi.mock(import('@inkbar/engine/bare'), () => ({ createEngine }) as never)

afterEach(() => {
  vi.unstubAllGlobals()
  createEngine.mockReset()
})

const assets = (fonts: PdfAssets['fonts']): PdfAssets => ({
  engine: 'https://cdn.example/inkbar/inkbar-pdfium.wasm',
  worker: 'https://cdn.example/inkbar/worker.mjs',
  fonts,
  sandbox: 'https://cdn.example/inkbar/sandbox/',
})

/** The `fallbackFonts` the engine is started with for `fonts`. */
async function fontsFor(fonts: PdfAssets['fonts']): Promise<unknown> {
  createEngine.mockResolvedValue({})
  await engineStarter(assets(fonts))()
  expect(createEngine).toHaveBeenCalledTimes(1)
  return (createEngine.mock.calls[0]![0] as { fallbackFonts?: unknown }).fallbackFonts
}

const FILES = {
  japanese: 'NotoSansJP-Regular.otf',
  'simplified-chinese': 'NotoSansSC-Regular.otf',
  'traditional-chinese': 'NotoSansTC-Regular.otf',
  korean: 'NotoSansKR-Regular.otf',
  default: 'NotoSans-Regular.ttf',
}
/** Every font file under `directory`, which ends in `/`. */
const under = (directory: string) =>
  Object.fromEntries(Object.entries(FILES).map(([key, file]) => [key, directory + file]))

describe('the fallback fonts the engine is started with', () => {
  it.each([
    ['with its trailing slash', '/inkbar/fonts/'],
    ['without its trailing slash', '/inkbar/fonts'],
  ])('names each font inside a directory given %s', async (_, fonts) => {
    expect(await fontsFor(fonts)).toEqual(under('/inkbar/fonts/'))
  })

  it.each([
    ['from the root, without its trailing slash', '/inkbar/fonts'],
    ['from the root, with its trailing slash', '/inkbar/fonts/'],
    ['in full, without its trailing slash', 'https://app.example/inkbar/fonts'],
  ])('reads a directory given %s against the page', async (_, fonts) => {
    vi.stubGlobal('document', { baseURI: 'https://app.example/docs/view.html' })
    expect(await fontsFor(fonts)).toEqual(under('https://app.example/inkbar/fonts/'))
  })

  it('reads a relative directory without its trailing slash against the page', async () => {
    vi.stubGlobal('document', { baseURI: 'https://app.example/docs/view.html' })
    expect(await fontsFor('inkbar/fonts')).toEqual(
      under('https://app.example/docs/inkbar/fonts/')
    )
  })

  it('passes a map of fonts on with only the keys it names, and none for false', async () => {
    expect(await fontsFor({ korean: '/fonts/kr.otf' })).toEqual({
      korean: '/fonts/kr.otf',
    })
    createEngine.mockReset()
    expect(await fontsFor(false)).toBeUndefined()
  })
})
