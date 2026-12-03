// Writes an encrypted twin of a fixture with qpdf. Node only; used by the generators.
import { execFileSync } from 'node:child_process'
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs'

/** The user password of every encrypted fixture. */
export const FIXTURE_PASSWORD = 'inkbar'

/** The owner password of the twins made here. */
export const FIXTURE_OWNER_PASSWORD = 'owner-secret'

/** qpdf's options for AES-256 with user password "inkbar". */
export const AES_256 = [
  '--encrypt',
  FIXTURE_PASSWORD,
  FIXTURE_OWNER_PASSWORD,
  '256',
] as const

/** qpdf's options for 128-bit RC4 with user password "inkbar". */
export const RC4_128 = [
  '--allow-weak-crypto',
  '--encrypt',
  FIXTURE_PASSWORD,
  FIXTURE_OWNER_PASSWORD,
  '128',
  '--use-aes=n',
] as const

/**
 * What qpdf reads from `file` with the user password: its content decrypted, uncompressed and
 * without the trailer /ID (whose first half qpdf takes from a random value), with the encryption
 * settings, so equal files give equal strings.
 */
function readEncrypted(file: string): string {
  const content = execFileSync(
    'qpdf',
    [
      `--password=${FIXTURE_PASSWORD}`,
      '--decrypt',
      '--stream-data=uncompress',
      file,
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }
  )
    .toString('latin1')
    .replace(/\/ID \[<[0-9a-f]*><[0-9a-f]*>\]/, '')
  const settings = execFileSync(
    'qpdf',
    [`--password=${FIXTURE_OWNER_PASSWORD}`, '--show-encryption', file],
    { encoding: 'latin1' }
  )
  return `${settings}\n${content}`
}

/**
 * Encrypts `plain` into `target` with qpdf, using `options` (one of `AES_256` or `RC4_128`).
 * qpdf writes a random /ID and random salts on every run, so an existing `target` that holds the
 * same content under the same settings is kept and a regenerate leaves it untouched.
 */
export function writeEncryptedTwin(
  target: string,
  plain: Uint8Array,
  options: readonly string[]
): void {
  const plainFile = `${target}.plain.pdf`
  const fresh = `${target}.new.pdf`
  try {
    writeFileSync(plainFile, plain)
    execFileSync('qpdf', [...options, '--', plainFile, fresh])
    let same = false
    if (existsSync(target)) {
      try {
        same = readEncrypted(target) === readEncrypted(fresh)
      } catch {
        // A changed password, or a damaged file: replace it.
      }
    }
    if (!same) renameSync(fresh, target)
  } finally {
    rmSync(plainFile, { force: true })
    rmSync(fresh, { force: true })
  }
}
