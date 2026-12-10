// The version of each renderer, recorded when it draws, so that the results name the versions
// the drawings were made with. Scoring refuses to run when a renderer installed now is not the
// one that drew.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { OUT_DIR, writeWhole } from './out-files.ts'
import { RENDERERS } from './types.ts'

import type { Renderer } from './types.ts'

const MONOREPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Each renderer's version, as its last drawing run recorded it. */
export const VERSIONS_JSON = join(OUT_DIR, 'versions.json')

export type Versions = Partial<Record<Renderer, string>>

export function readVersions(file = VERSIONS_JSON): Versions {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Versions) : {}
}

/** Records the versions a drawing run drew with, keeping those of the other renderers. */
export function recordVersions(found: Versions, file = VERSIONS_JSON): void {
  writeWhole(file, `${JSON.stringify({ ...readVersions(file), ...found }, null, 2)}\n`)
}

/**
 * The version every renderer drew with. Throws when one has none recorded, or when `installed`
 * gives another version for it than it drew with: the drawings would then be scored under a
 * version that did not make them. `installed` names the renderers whose version this machine
 * can read.
 */
export function checkVersions(
  recorded: Versions,
  installed: Versions
): Record<Renderer, string> {
  const problems: string[] = []
  for (const renderer of RENDERERS) {
    const drew = recorded[renderer]
    const now = installed[renderer]
    if (drew === undefined) problems.push(`no version recorded for ${renderer}`)
    else if (now !== undefined && now !== drew) {
      problems.push(`${renderer} drew with ${drew} but ${now} is installed`)
    }
  }
  if (problems.length > 0) {
    throw new Error(`${problems.join('; ')}: draw again with the installed renderers`)
  }
  return recorded as Record<Renderer, string>
}

/** Inkbar's and PDF.js's versions as installed: the engine and its PDFium build, and pdfjs-dist. */
export function browserVersions(): Pick<Record<Renderer, string>, 'inkbar' | 'pdfjs'> {
  const json = (path: string) =>
    JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>
  const engine = json(join(MONOREPO, 'packages/engine/package.json')).version
  const pdfium = json(join(MONOREPO, 'packages/engine/pdfium.lock.json')).version
  return {
    inkbar: `${engine} (PDFium ${pdfium})`,
    pdfjs: json(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
      .version!,
  }
}
