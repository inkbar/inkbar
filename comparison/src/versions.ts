// The version of each renderer, recorded before it draws, so that the results name the versions
// the drawings were made with. A drawing run refuses to draw with another version than the one
// recorded while that renderer's drawings are kept, and scoring refuses to run when a renderer
// installed now is not the one that drew.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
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

/** Whether any file of either set under `outDir` has a page picture drawn by `renderer`. */
export function hasDrawings(renderer: Renderer, outDir = OUT_DIR): boolean {
  const own = new RegExp(`^page-\\d+-${renderer}\\.png$`)
  return ['fixtures', 'outside'].some((set) => {
    const setDir = join(outDir, set)
    if (!existsSync(setDir)) return false
    return readdirSync(setDir).some((name) => {
      const dir = join(setDir, name)
      return existsSync(dir) && readdirSync(dir).some((picture) => own.test(picture))
    })
  })
}

/**
 * Called by every drawing run before it draws: records the versions `installed` gives, keeping
 * those of the other renderers. Throws, recording nothing, when a renderer has another version
 * recorded and drawings of its own are kept, since they were made with that version: delete
 * them to draw again with the one installed. `outDir` holds the drawings.
 */
export function claimVersions(
  installed: Versions,
  { file = VERSIONS_JSON, outDir = OUT_DIR }: { file?: string; outDir?: string } = {}
): void {
  const recorded = readVersions(file)
  const problems = RENDERERS.flatMap((renderer) => {
    const drew = recorded[renderer]
    const now = installed[renderer]
    if (now === undefined || drew === undefined || drew === now) return []
    if (!hasDrawings(renderer, outDir)) return []
    return [
      `${renderer} drew the drawings kept with ${drew}, but ${now} is installed: delete its drawings (.out/<set>/<file>/page-<n>-${renderer}.png) to draw again`,
    ]
  })
  if (problems.length > 0) throw new Error(problems.join('; '))
  writeWhole(file, `${JSON.stringify({ ...recorded, ...installed }, null, 2)}\n`)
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
