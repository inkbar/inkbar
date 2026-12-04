import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import { expect, test, vi } from 'vitest'

import factory from '../../vendor/inkbar-pdfium.mjs'

import { FUNCTIONS } from './functions.ts'
import { loadNative } from './module.ts'

const exported = readFileSync(
  new URL('../../vendor/exports.txt', import.meta.url),
  'utf8'
)
  .trim()
  .split('\n')
const wasmPath = new URL('../../vendor/inkbar-pdfium.wasm', import.meta.url)

test('the binary exports 117 functions', () => {
  expect(exported).toHaveLength(117)
})

test('every function the engine binds is in the binary', () => {
  expect(Object.keys(FUNCTIONS).filter((n) => !exported.includes(n))).toEqual([])
})

test('the binary exports nothing the engine does not bind', () => {
  expect(exported.filter((n) => !(n in FUNCTIONS))).toEqual([])
})

test("the module's own function exports are exactly the functions the engine binds", async () => {
  const module = (await factory({
    wasmBinary: await readFile(wasmPath),
  })) as unknown as Record<string, unknown>
  // Emscripten's runtime helpers start with "__" or "_emscripten_".
  const own = Object.keys(module)
    .filter((key) => key.startsWith('_') && typeof module[key] === 'function')
    .filter((key) => !key.startsWith('__') && !key.startsWith('_emscripten_'))
    .map((key) => key.slice(1))
  expect(own.sort()).toEqual(Object.keys(FUNCTIONS).sort())
})

test('loadNative binds every function', async () => {
  const native = await loadNative({ wasm: await readFile(wasmPath) })
  for (const name of Object.keys(FUNCTIONS))
    expect(typeof native.fn[name as keyof typeof FUNCTIONS]).toBe('function')
})

test('loadNative rejects bytes that are not WebAssembly', async () => {
  // Emscripten reports the failed load itself; the rejection carries the same error.
  using _ = vi.spyOn(console, 'error').mockImplementation(() => {})
  await expect(loadNative({ wasm: new Uint8Array([1, 2, 3]) })).rejects.toMatchObject({
    code: 'engine-failure',
  })
})
