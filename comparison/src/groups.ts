import { spawnSync } from 'node:child_process'

import type { Group } from './types'

/** What a file leaves to the renderer. */
export interface FileFacts {
  fonts: { name: string; embedded: boolean }[]
  annotationsWithoutAppearance: number
}

/** The fourteen fonts every reader is expected to supply. */
const STANDARD_NAMES = [
  'Courier',
  'Courier-Bold',
  'Courier-Oblique',
  'Courier-BoldOblique',
  'Helvetica',
  'Helvetica-Bold',
  'Helvetica-Oblique',
  'Helvetica-BoldOblique',
  'Times-Roman',
  'Times-Bold',
  'Times-Italic',
  'Times-BoldItalic',
  'Symbol',
  'ZapfDingbats',
]

export const STANDARD_14: ReadonlySet<string> = new Set(STANDARD_NAMES)

/** Common names for the standard fonts: Arial for Helvetica, Times New Roman for Times, Courier New. */
const ALIASES = new Set(
  ['Arial', 'TimesNewRoman', 'CourierNew'].flatMap((family) => [
    family,
    `${family}PS`,
    `${family}MT`,
    `${family}PSMT`,
    ...['Bold', 'Italic', 'BoldItalic'].flatMap((style) => [
      `${family},${style}`,
      `${family}-${style}`,
      `${family}-${style}MT`,
      `${family}PS-${style}MT`,
      `${family}PS-${style}`,
      `${family}${style}`,
    ]),
  ])
)

/** The name without a subset prefix such as `ABCDEF+`. */
function baseName(name: string): string {
  return name.replace(/^[A-Z]{6}\+/, '')
}

function isStandard(name: string): boolean {
  const base = baseName(name)
  return STANDARD_14.has(base) || ALIASES.has(base)
}

/**
 * The group a file falls in. An annotation without an appearance ranks first, then a font
 * outside the standard set that is not embedded, then a standard font that is not embedded.
 */
export function groupOf(facts: FileFacts): Group {
  if (facts.annotationsWithoutAppearance > 0) return 'no-appearance'
  const missing = facts.fonts.filter((font) => !font.embedded)
  if (missing.some((font) => !isStandard(font.name))) return 'other-fonts'
  if (missing.length > 0) return 'standard-fonts'
  return 'comparable'
}

/** Run a tool and return its output; throw when its exit status is not in `ok`, with its stderr. */
function run(command: string, args: string[], ok: number[] = [0]): string {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status === null || !ok.includes(result.status)) {
    throw new Error(
      `${command} exited with ${result.status ?? result.signal}: ${result.stderr.trim()}`
    )
  }
  return result.stdout
}

/** Fonts from `pdffonts`. */
function readFonts(path: string, password?: string): FileFacts['fonts'] {
  const args =
    password === undefined ? [path] : ['-upw', password, '-opw', password, path]
  return parseFonts(run('pdffonts', args))
}

/**
 * The fonts in `pdffonts` output, cutting each row at the column widths its dashed line gives.
 * Empty output gives none. Throws on other output without the dashed line and an `emb` column,
 * which would otherwise read as no fonts and make the file comparable.
 */
export function parseFonts(output: string): FileFacts['fonts'] {
  if (output.trim() === '') return []
  const lines = output.split('\n')
  const rule = lines[1]
  const unknown = () =>
    new Error(`pdffonts output not recognised: ${JSON.stringify(lines.slice(0, 2))}`)
  if (rule === undefined || !rule.startsWith('-')) throw unknown()
  const columns = [...rule.matchAll(/-+/g)].map((m) => ({
    from: m.index,
    to: m.index + m[0].length,
  }))
  const cell = (line: string, column: number): string => {
    const span = columns[column]
    return span === undefined ? '' : line.slice(span.from, span.to).trim()
  }
  const header = lines[0] ?? ''
  const embColumn = columns.findIndex(
    (span) => header.slice(span.from, span.to).trim() === 'emb'
  )
  if (embColumn === -1) throw unknown()
  return lines
    .slice(2)
    .filter((line) => line.trim() !== '')
    .map((line) => ({ name: cell(line, 0), embedded: cell(line, embColumn) === 'yes' }))
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Dict = { [key: string]: Json }

/** Annotations on the file's pages that carry no `/AP`, leaving out links and popups. */
function countWithoutAppearance(path: string, password?: string): number {
  const args = [
    '--json=2',
    ...(password === undefined ? [] : [`--password=${password}`]),
    path,
  ]
  // Exit 3 means warnings, and the JSON is still complete.
  const stdout = run('qpdf', args, [0, 3])
  const json = JSON.parse(stdout) as {
    pages: { object: string }[]
    qpdf: [unknown, Dict]
  }
  const objects = json.qpdf[1]
  const resolve = (value: Json | undefined): Json | undefined => {
    if (typeof value === 'string' && /^\d+ \d+ R$/.test(value)) {
      const target = objects[`obj:${value}`] as { value?: Json } | undefined
      return target?.value
    }
    return value
  }
  const seen = new Set<string>()
  let count = 0
  for (const page of json.pages) {
    const pageDict = resolve(page.object) as Dict | undefined
    const annots = resolve(pageDict?.['/Annots'])
    if (!Array.isArray(annots)) continue
    for (const entry of annots) {
      if (typeof entry === 'string') {
        if (seen.has(entry)) continue
        seen.add(entry)
      }
      const annot = resolve(entry)
      if (annot === null || typeof annot !== 'object' || Array.isArray(annot)) continue
      const subtype = annot['/Subtype']
      if (subtype === '/Link' || subtype === '/Popup') continue
      if (resolve(annot['/AP']) === undefined) count += 1
    }
  }
  return count
}

/** Read what a file leaves to the renderer with `pdffonts` and `qpdf`. */
export function readFacts(path: string, password?: string): FileFacts {
  return {
    fonts: readFonts(path, password),
    annotationsWithoutAppearance: countWithoutAppearance(path, password),
  }
}
