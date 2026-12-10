// One of the pool `score.ts` starts: scores the file it is sent and replies with its verdicts,
// or with the error that stopped it.
import { parentPort } from 'node:worker_threads'

import { scoreFile } from '../src/score-file.ts'

import type { SetFile } from '../src/out-files.ts'

parentPort!.on('message', (file: SetFile) => {
  try {
    parentPort!.postMessage({ ok: true, pages: scoreFile(file) })
  } catch (error) {
    parentPort!.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
})
