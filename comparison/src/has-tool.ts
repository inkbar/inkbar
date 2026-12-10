import { spawnSync } from 'node:child_process'

/**
 * Whether a command-line tool the tests call is installed. The runners that test pull requests
 * carry no Poppler, so the tests that need `pdffonts` are skipped there and run on a machine
 * that has it.
 */
export function hasTool(name: string): boolean {
  return spawnSync(name, ['-v']).error === undefined
}
