import assert from 'node:assert/strict'
import { test } from 'node:test'

import { describePinch, summarise } from './pinch-stats.ts'

void test('no frames amount to zeros', () => {
  assert.deepEqual(summarise([]), { frames: 0, mean: 0, p95: 0, worst: 0, slow: 0 })
})

void test('frame times give their mean, 95th percentile, worst and the slow ones', () => {
  const intervals = [...Array.from({ length: 18 }, () => 16), 40, 120]
  assert.deepEqual(summarise(intervals), {
    frames: 20,
    mean: (18 * 16 + 40 + 120) / 20,
    p95: 40,
    worst: 120,
    slow: 2,
  })
})

void test('one frame is its own mean, percentile and worst', () => {
  assert.deepEqual(summarise([16]), { frames: 1, mean: 16, p95: 16, worst: 16, slow: 0 })
})

void test('a pinch reads as two lines', () => {
  assert.equal(
    describePinch({
      seconds: 1.5,
      during: { frames: 60, mean: 25, p95: 48.2, worst: 130.6, slow: 9 },
      moves: 70,
      mounted: 2,
      drawn: 3,
      after: { worst: 210, slow: 4, mounted: 3, drawn: 5 },
    }),
    '1.50 s, 60 frames: mean 25 ms, p95 48 ms, worst 131 ms, 9 over 33 ms; 70 moves, ' +
      '2 pages mounted, 3 canvases drawn\n' +
      '  after lift (1 s): worst 210 ms, 4 over 33 ms, 3 pages mounted, 5 canvases drawn'
  )
})
