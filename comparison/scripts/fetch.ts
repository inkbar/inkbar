/**
 * Puts every file `corpus.json` lists into `.corpus/<name>.pdf`. GovDocs1 serves
 * its files inside numbered ZIP archives, so each file is read out of its
 * archive with range requests, one at a time. A file already present with the
 * right SHA-256 is skipped; a download with the wrong one stops the run.
 *
 *   node scripts/fetch.ts
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

import { CORPUS_DIR, CORPUS_JSON, type Corpus } from '../src/corpus.ts'
import { httpRange, listZip, readZipEntry, type ZipEntry } from '../src/zip.ts'

const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

async function main(): Promise<void> {
  const corpus = JSON.parse(readFileSync(CORPUS_JSON, 'utf8')) as Corpus
  mkdirSync(CORPUS_DIR, { recursive: true })
  const archives = new Map<
    string,
    { range: ReturnType<typeof httpRange>; entries: ZipEntry[] }
  >()
  let fetched = 0
  let present = 0
  for (const file of corpus.files) {
    const path = `${CORPUS_DIR}/${file.name}.pdf`
    if (existsSync(path) && sha256(readFileSync(path)) === file.sha256) {
      present++
      continue
    }
    let archive = archives.get(file.url)
    if (!archive) {
      const range = httpRange(file.url)
      archive = { range, entries: await listZip(range.read, await range.length()) }
      archives.set(file.url, archive)
    }
    const entry = archive.entries.find(
      (candidate) => candidate.name.split('/').at(-1) === `${file.name}.pdf`
    )
    if (!entry) throw new Error(`${file.name}.pdf is not in ${file.url}`)
    const bytes = await readZipEntry(archive.range.read, entry)
    const actual = sha256(bytes)
    if (actual !== file.sha256) {
      throw new Error(
        `${file.name}.pdf from ${file.url}: SHA-256 ${actual}, corpus.json says ${file.sha256}`
      )
    }
    writeFileSync(`${path}.part`, bytes)
    renameSync(`${path}.part`, path)
    fetched++
  }
  console.log(
    `${corpus.files.length} files: ${fetched} downloaded, ${present} already present`
  )
}

await main()
