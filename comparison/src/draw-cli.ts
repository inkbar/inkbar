// Draws pages with Poppler's pdftoppm and with Ghostscript, one process per page, into the
// folders the browser drawing wrote. Each page is drawn at the size `pages.json` gives it.
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

import {
  pagesFor,
  pictureOf,
  pngSize,
  readPageSizes,
  replaceFailures,
  sizeReason,
  writeWhole,
  type Failure,
  type SetFile,
  type Size,
} from './out-files.ts'

export type CliRenderer = 'poppler' | 'ghostscript'
export const CLI_RENDERERS: readonly CliRenderer[] = ['poppler', 'ghostscript']

/** 2 pixels per point. */
export const PIXELS_PER_INCH = 144
/** How long one page may take before it is given up. */
export const LIMIT_MS = 120_000

const TOOL: Record<CliRenderer, string> = { poppler: 'pdftoppm', ghostscript: 'gs' }

/** The program, its arguments, and the file it writes, to draw page `page` of `pdf`. */
function commandFor(
  renderer: CliRenderer,
  pdf: string,
  page: number,
  part: string,
  password: string | undefined
): { args: string[]; writes: string } {
  if (renderer === 'poppler') {
    // -singlefile names the picture `<prefix>.png` rather than numbering it.
    const args = ['-png', '-r', String(PIXELS_PER_INCH), '-cropbox', '-singlefile']
    args.push('-f', String(page), '-l', String(page))
    if (password !== undefined) args.push('-upw', password)
    return { args: [...args, pdf, part], writes: `${part}.png` }
  }
  const args = ['-q', '-dNOPAUSE', '-dBATCH', '-dSAFER', '-sDEVICE=png16m']
  args.push(
    `-r${PIXELS_PER_INCH}`,
    '-dUseCropBox',
    '-dTextAlphaBits=4',
    '-dGraphicsAlphaBits=4'
  )
  args.push(`-dFirstPage=${page}`, `-dLastPage=${page}`)
  if (password !== undefined) args.push(`-sPDFPassword=${password}`)
  // Ghostscript reads `%` in an output name as a page number format.
  if (part.includes('%')) throw new Error(`cannot write to ${part}`)
  // Ubuntu confines gs with AppArmor to files whose names end in a type it knows, such as .png.
  const writes = `${part}.png`
  return { args: [...args, `-sOutputFile=${writes}`, pdf], writes }
}

/** The first line of a tool's stderr that reports an error, or its last line, shortened. */
function errorLine(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const line = lines.find((l) => /error|^\*{4}/i.test(l)) ?? lines.at(-1) ?? ''
  return line.slice(0, 200)
}

/**
 * Draws page `page` of `pdf` into the PNG `out`, through a file beside it renamed over it.
 * Resolves with why it could not, or undefined once the picture is written.
 */
export function drawPage(
  renderer: CliRenderer,
  pdf: string,
  page: number,
  out: string,
  password?: string,
  limitMs = LIMIT_MS
): Promise<string | undefined> {
  mkdirSync(dirname(out), { recursive: true })
  const { args, writes } = commandFor(renderer, pdf, page, `${out}.part`, password)
  rmSync(writes, { force: true })
  const tool = TOOL[renderer]
  return new Promise((resolve) => {
    execFile(
      tool,
      args,
      { timeout: limitMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        // Ghostscript writes some of its errors to stdout.
        const said = `${stdout}\n${stderr}`
        let reason: string | undefined
        if (err && (err as { killed?: boolean }).killed) {
          reason = `gave up after ${limitMs / 1000} s`
        } else if (err) {
          const why = errorLine(said) || err.message
          reason = `${tool} exited ${String(err.code ?? err.signal)}: ${why}`
        } else if (!existsSync(writes)) {
          reason = `${tool} wrote no picture: ${errorLine(said)}`
        }
        if (reason === undefined) renameSync(writes, out)
        else rmSync(writes, { force: true })
        resolve(reason)
      }
    )
  })
}

/**
 * Draws the pages `pages.json` in `dir` sizes with each of `renderers`, skipping a renderer an
 * earlier run drew the file with. A page a renderer cannot draw is recorded in `failed.json`; a
 * picture whose size is not the one `pages.json` gives is kept and recorded, with both sizes.
 * Entries of the other renderers stay. Resolves with the renderers that drew.
 */
export async function drawFile(
  file: SetFile,
  dir: string,
  renderers: readonly CliRenderer[] = CLI_RENDERERS,
  limitMs = LIMIT_MS
): Promise<CliRenderer[]> {
  const drawn: CliRenderer[] = []
  for (const renderer of renderers) {
    const { pages, done } = pagesFor(dir, renderer)
    if (done) continue
    drawn.push(renderer)
    const failures: Failure[] = []
    for (const { page, width, height } of pages) {
      const out = pictureOf(dir, page, renderer)
      rmSync(out, { force: true })
      const reason = await drawPage(
        renderer,
        file.path,
        page,
        out,
        file.password,
        limitMs
      )
      if (reason !== undefined) {
        failures.push({ renderer, reason: `page ${page}: ${reason}` })
        continue
      }
      const wrong = sizeReason(page, pngSize(out), { width, height })
      if (wrong !== undefined) failures.push({ renderer, reason: wrong })
    }
    replaceFailures(dir, renderer, failures)
  }
  return drawn
}

/** Pages drawn per file: the first three, as the browser drawing draws. */
const FIRST_PAGES = 3

/**
 * Draws the first pages of a file with Poppler alone, for a file whose pages are to be read
 * before any other renderer draws it. With no browser drawing to size the pages, each page takes
 * the size Poppler draws it at, and `pages.json` is written from those sizes, last, so each
 * picture is where a full run puts it. A page Poppler cannot draw is recorded in `failed.json`
 * and sized 0 x 0. A file Poppler cannot open is recorded there and gets no `pages.json`. The
 * browser drawing later writes `pages.json` anew, and a picture of another size is then drawn
 * again by `drawFile`. Resolves with whether it drew; a file drawn before is left as it is.
 */
export async function drawWithPopplerOnly(
  file: SetFile,
  dir: string,
  limitMs = LIMIT_MS
): Promise<boolean> {
  if (readPageSizes(dir) !== undefined && pagesFor(dir, 'poppler').done) return false
  rmSync(`${dir}/pages.json`, { force: true })
  const args = file.password === undefined ? [] : ['-upw', file.password]
  const info = spawnSync('pdfinfo', [...args, file.path], { encoding: 'utf8' })
  const count = /^Pages:\s+(\d+)/m.exec(info.stdout ?? '')
  if (info.status !== 0 || count === null) {
    const why = errorLine(`${info.stderr ?? ''}`) || String(info.error ?? '')
    replaceFailures(dir, 'poppler', [
      { renderer: 'poppler', reason: `pdfinfo exited ${String(info.status)}: ${why}` },
    ])
    return true
  }
  const failures: Failure[] = []
  const sizes: Size[] = []
  for (let page = 1; page <= Math.min(FIRST_PAGES, Number(count[1])); page++) {
    const out = pictureOf(dir, page, 'poppler')
    rmSync(out, { force: true })
    const reason = await drawPage('poppler', file.path, page, out, file.password, limitMs)
    if (reason === undefined) sizes.push(pngSize(out))
    else {
      failures.push({ renderer: 'poppler', reason: `page ${page}: ${reason}` })
      sizes.push({ width: 0, height: 0 })
    }
  }
  replaceFailures(dir, 'poppler', failures)
  if (sizes.length > 0) {
    writeWhole(`${dir}/pages.json`, `${JSON.stringify({ pages: sizes }, null, 1)}\n`)
  }
  return true
}

/** Whether the program `renderer` draws with is on this machine. */
export function installed(renderer: CliRenderer): boolean {
  return spawnSync(TOOL[renderer], ['--version']).error === undefined
}

/** The version of one program, as it reports it. */
export function versionOf(renderer: CliRenderer): string {
  if (renderer === 'poppler') {
    // pdftoppm writes `pdftoppm version 26.08.0` to stderr.
    const poppler = spawnSync('pdftoppm', ['-v'], { encoding: 'utf8' })
    const found = /version (\S+)/.exec(`${poppler.stderr}${poppler.stdout}`)
    if (!found) throw new Error('pdftoppm did not report a version')
    return found[1]!
  }
  // gs writes its bare version.
  const gs = spawnSync('gs', ['--version'], { encoding: 'utf8' })
  if (gs.status !== 0) throw new Error('gs did not report a version')
  return gs.stdout.trim()
}

/** The version of each program, as it reports it. */
export function versions(): Record<CliRenderer, string> {
  return { poppler: versionOf('poppler'), ghostscript: versionOf('ghostscript') }
}
