import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CORPUS_DIR, CORPUS_JSON, outsideFiles, type Corpus } from './corpus.ts'
import { OUT_DIR, pagesFor, pictureOf, setFiles, writeWhole } from './out-files.ts'

/** Where these checks write; no set reads it. */
const CHECKS = join(OUT_DIR, 'checks', 'out-files')

const file = (name: string, extra: object = {}) => ({
  name,
  url: 'https://example.org/000.zip',
  sha256: name,
  source: 'govdocs1',
  origin: `http://www.example.gov/${name}.pdf`,
  licence: 'public domain',
  ...extra,
})

/** A corpus.json with two files read and two pending, written under the checks folder. */
function corpusWithPending(): string {
  const path = join(CHECKS, 'corpus.json')
  writeWhole(
    path,
    JSON.stringify({
      govdocs1: {},
      files: [
        file('000001'),
        file('000003', { pass: 1, pending: true }),
        file('000005', { byHand: 'added for its fonts' }),
        file('000007', { pass: 2, pending: true }),
      ],
    })
  )
  return path
}

describe('outsideFiles', () => {
  it('leaves pending files out unless asked for them', () => {
    const path = corpusWithPending()
    expect(outsideFiles('read', path)).toEqual([
      { name: '000001', path: `${CORPUS_DIR}/000001.pdf` },
      { name: '000005', path: `${CORPUS_DIR}/000005.pdf` },
    ])
    expect(outsideFiles(undefined, path).map((f) => f.name)).toEqual(['000001', '000005'])
    expect(outsideFiles('pending', path).map((f) => f.name)).toEqual(['000003', '000007'])
  })

  it('gives no pending file of the real corpus.json', () => {
    const corpus = JSON.parse(readFileSync(CORPUS_JSON, 'utf8')) as Corpus
    const pending = new Set(corpus.files.filter((f) => f.pending).map((f) => f.name))
    const read = outsideFiles().map((f) => f.name)
    expect(read.filter((name) => pending.has(name))).toEqual([])
    expect(read.length + pending.size).toBe(corpus.files.length)
  })
})

describe('setFiles', () => {
  it('draws, scores and publishes no pending outside file', () => {
    const outside = setFiles(corpusWithPending()).filter((f) => f.set === 'outside')
    expect(outside.map((f) => f.name)).toEqual(['000001', '000005'])
  })

  it('takes the outside files from the real corpus.json without the pending ones', () => {
    const outside = setFiles()
      .filter((f) => f.set === 'outside')
      .map((f) => f.name)
    expect(outside).toEqual(outsideFiles().map((f) => f.name))
  })
})

describe('pagesFor', () => {
  it('counts a picture that is not a PNG as not drawn', () => {
    const dir = join(CHECKS, 'not-a-png')
    rmSync(dir, { force: true, recursive: true })
    writeWhole(
      join(dir, 'pages.json'),
      JSON.stringify({ pages: [{ width: 10, height: 10 }] })
    )
    writeWhole(pictureOf(dir, 1, 'poppler'), 'not a picture')
    expect(pagesFor(dir, 'poppler').done).toBe(false)
  })
})
