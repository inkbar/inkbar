// Draws pages with Quartz on a Mac reached over SSH. The files and quartz/draw.swift are copied
// to a scratch folder on the Mac with rsync, the Swift file is compiled there once, each page is
// drawn by its own command, one at a time, and the pictures are copied back. The scratch folder
// is deleted at the end.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { OUT_DIR } from './out-files.ts'

/** The Mac, as SSH names it. */
export const QUARTZ_HOST = process.env.QUARTZ_HOST ?? 'apollo'
/** The scratch folder on the Mac, under its home folder, and the folder made to hold it. */
const REMOTE_PARENT = '.cache/inkbar-comparison'
export const REMOTE_DIR = `${REMOTE_PARENT}/quartz-in`
/** How long one page may take before it is given up. */
export const LIMIT_MS = 120_000

const SWIFT = fileURLToPath(new URL('../quartz/draw.swift', import.meta.url))

/** One file for Quartz to draw. */
export interface QuartzJob {
  /** The file on this machine. */
  pdf: string
  password?: string
  pages: number[]
}

/** What Quartz made of one page: the picture on this machine, or why there is none. */
export type QuartzPage =
  { page: number; picture: string } | { page: number; reason: string }

/** `text` quoted for the Mac's shell. */
export const shellQuote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

interface Ran {
  status: number | null
  stdout: string
  stderr: string
  gaveUp: boolean
}

/** Runs `command` with `args`, never through a local shell. */
function run(command: string, args: string[], timeoutMs?: number): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let gaveUp = false
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            gaveUp = true
            child.kill('SIGKILL')
          }, timeoutMs)
    child.on('error', reject)
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr, gaveUp })
    })
  })
}

/** `ran`, or an error naming `what` when it did not exit 0. */
function check(what: string, ran: Ran): Ran {
  if (ran.status !== 0)
    throw new Error(`${what} failed (${ran.status}): ${ran.stderr.trim()}`)
  return ran
}

/**
 * Draws the pages of each job with Quartz on `host`. Pictures come back under `.out/quartz-out/`,
 * one folder per job, named `page-<n>-quartz.png`; the caller moves them into place. Resolves with
 * each job's pages and the Mac's macOS version.
 */
export async function drawWithQuartz(
  jobs: QuartzJob[],
  {
    host = QUARTZ_HOST,
    limitMs = LIMIT_MS,
    onPage,
    beforeDrawing,
  }: {
    host?: string
    limitMs?: number
    /** Called with the Mac's macOS version before any page is drawn; may throw to stop. */
    beforeDrawing?: (macos: string) => void
    onPage?: (job: number, result: QuartzPage) => void
  } = {}
): Promise<{ pages: QuartzPage[][]; macos: string }> {
  const staging = join(OUT_DIR, 'quartz-in')
  const back = join(OUT_DIR, 'quartz-out')
  rmSync(staging, { force: true, recursive: true })
  rmSync(back, { force: true, recursive: true })
  mkdirSync(staging, { recursive: true })
  // Each job's file goes as `<job>.pdf`, so no name from a file reaches the Mac's shell.
  jobs.forEach((job, i) => symlinkSync(job.pdf, join(staging, `${i}.pdf`)))
  symlinkSync(SWIFT, join(staging, 'draw.swift'))

  // One connection carries every command, closed at the end.
  const control = [
    '-o',
    'BatchMode=yes',
    '-o',
    'ControlMaster=auto',
    '-o',
    'ControlPersist=60',
  ]
  control.push('-o', `ControlPath=${join(homedir(), '.ssh', 'inkbar-comparison-%C')}`)
  const ssh = (command: string, timeoutMs?: number) =>
    run('ssh', [...control, host, command], timeoutMs)
  const rsyncShell = ['ssh', ...control].join(' ')
  const inScratch = (command: string) => `cd ~/${shellQuote(REMOTE_DIR)} && ${command}`

  try {
    check('making the scratch folder', await ssh(`mkdir -p ~/${shellQuote(REMOTE_DIR)}`))
    // -L copies what each link points at.
    check(
      'copying the files',
      await run('rsync', [
        '-rtL',
        '--delete',
        '-e',
        rsyncShell,
        `${staging}/`,
        `${host}:${REMOTE_DIR}/`,
      ])
    )
    check('compiling draw.swift', await ssh(inScratch('swiftc -O -o draw draw.swift')))
    const macos = check('sw_vers', await ssh('sw_vers -productVersion')).stdout.trim()
    beforeDrawing?.(macos)

    const pages: QuartzPage[][] = []
    for (const [i, job] of jobs.entries()) {
      const results: QuartzPage[] = []
      for (const page of job.pages) {
        const out = `out/${i}/page-${page}-quartz.png`
        const args = [`${i}.pdf`, String(page), out]
        if (job.password !== undefined) args.push(job.password)
        const ran = await ssh(
          inScratch(`mkdir -p out/${i} && ./draw ${args.map(shellQuote).join(' ')}`),
          limitMs
        )
        // SSH exits 255 when it loses the Mac, which says nothing about the page: the run
        // stops rather than record every page after it as not drawn.
        if (ran.status === 255) check('reaching the Mac', await ssh('true'))
        const result: QuartzPage = ran.gaveUp
          ? { page, reason: `gave up after ${limitMs / 1000} s` }
          : ran.status === 0
            ? { page, picture: join(back, String(i), `page-${page}-quartz.png`) }
            : {
                page,
                reason: `draw exited ${ran.status}: ${ran.stderr.trim().slice(0, 200)}`,
              }
        results.push(result)
        onPage?.(i, result)
      }
      pages.push(results)
    }

    if (jobs.length > 0) {
      mkdirSync(back, { recursive: true })
      check(
        'copying the pictures back',
        await run('rsync', [
          '-rt',
          '-e',
          rsyncShell,
          `${host}:${REMOTE_DIR}/out/`,
          `${back}/`,
        ])
      )
    }
    for (const results of pages) {
      for (const [k, result] of results.entries()) {
        if ('picture' in result && !existsSync(result.picture)) {
          results[k] = { page: result.page, reason: 'the picture did not come back' }
        }
      }
    }
    return { pages, macos }
  } finally {
    // The scratch folder and the folder made for it; nothing else on the Mac.
    await ssh(
      `rm -rf ~/${shellQuote(REMOTE_DIR)} && rmdir ~/${shellQuote(REMOTE_PARENT)}`
    )
    await run('ssh', [...control, '-O', 'exit', host])
    rmSync(staging, { force: true, recursive: true })
  }
}
