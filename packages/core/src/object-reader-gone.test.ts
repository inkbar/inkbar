import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../..', import.meta.url))

/** Every file under `dir` that is source, test or component code. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(entry.name) ? [path] : []
  })
}

const ofEach = (parent: string) =>
  readdirSync(join(root, parent), { withFileTypes: true }).flatMap((entry) => {
    const src = join(root, parent, entry.name, 'src')
    return entry.isDirectory() && existsSync(src) ? sources(src) : []
  })

const PARSER = /\/pdf\/(?:lexer|objects|xref|stream|pages|annotation-fields|form-fields)/

describe("core's own PDF object reader is gone", () => {
  it('has no directory of its own', () => {
    expect(existsSync(join(root, 'packages/core/src/pdf'))).toBe(false)
  })

  it('is imported by no file in a package or an app', () => {
    const files = [...ofEach('packages'), ...ofEach('apps')]
    expect(files.length).toBeGreaterThan(100)
    const importers = files.filter((file) => {
      if (file.endsWith('object-reader-gone.test.ts')) return false
      return readFileSync(file, 'utf8')
        .split('\n')
        .some((line) => /\b(?:from|import|require)\b/.test(line) && PARSER.test(line))
    })
    expect(importers.map((f) => f.slice(root.length))).toEqual([])
  })
})
