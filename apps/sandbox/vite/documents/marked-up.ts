/*
 * A page another program marked up, with one annotation of each type Inkbar edits: the
 * fixtures' `other-a`, read from the fixtures package as it is. It is never copied into the
 * source tree.
 */
import { readFile } from 'node:fs/promises'

const FILE = new URL(
  'pdf/other-a.pdf',
  import.meta.resolve('@inkbar/fixtures/manifest.json')
)

export async function makeMarkedUp(): Promise<Uint8Array> {
  return new Uint8Array(await readFile(FILE))
}
