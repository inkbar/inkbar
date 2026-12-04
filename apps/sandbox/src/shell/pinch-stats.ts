/*
 * The pinch readout, for maintainers: `?pinchstats` shows how smoothly the last pinches ran.
 *
 * While two fingers are down it times every animation frame and counts the touch moves, the
 * pages mounted and the page canvases drawn. When a finger lifts it keeps counting for a second,
 * which is when the pages are drawn again at the new zoom. The last three pinches are listed in
 * a box at the bottom of the window, newest first, and kept on `window.__pinchStats`. It asserts
 * nothing and changes nothing in the viewer.
 */

export interface FrameSummary {
  frames: number
  /** Milliseconds: the mean frame, the frame 95 in 100 are quicker than, and the slowest. */
  mean: number
  p95: number
  worst: number
  /** Frames longer than two frames of a 60 Hz screen: the ones seen as a stutter. */
  slow: number
}

const SLOW_MS = 33.4

/** What a run of frame times amounts to; all zeros for none. */
export function summarise(intervals: readonly number[]): FrameSummary {
  if (intervals.length === 0) return { frames: 0, mean: 0, p95: 0, worst: 0, slow: 0 }
  const sorted = [...intervals].sort((a, b) => a - b)
  const sum = sorted.reduce((total, ms) => total + ms, 0)
  const at95 = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)
  return {
    frames: sorted.length,
    mean: sum / sorted.length,
    p95: sorted[at95]!,
    worst: sorted.at(-1)!,
    slow: sorted.filter((ms) => ms > SLOW_MS).length,
  }
}

export interface PinchStats {
  /** How long two fingers were down, in seconds. */
  seconds: number
  during: FrameSummary
  moves: number
  mounted: number
  drawn: number
  /** The second after a finger lifted. */
  after: { worst: number; slow: number; mounted: number; drawn: number }
}

const ms = (value: number): string => `${value.toFixed(0)} ms`

/** One pinch as two lines of text. */
export function describePinch(p: PinchStats): string {
  const d = p.during
  return (
    `${p.seconds.toFixed(2)} s, ${d.frames} frames: mean ${ms(d.mean)}, p95 ${ms(d.p95)}, ` +
    `worst ${ms(d.worst)}, ${d.slow} over 33 ms; ${p.moves} moves, ` +
    `${p.mounted} pages mounted, ${p.drawn} canvases drawn\n` +
    `  after lift (1 s): worst ${ms(p.after.worst)}, ${p.after.slow} over 33 ms, ` +
    `${p.after.mounted} pages mounted, ${p.after.drawn} canvases drawn`
  )
}

const AFTER_MS = 1000
const KEPT = 3

/** Watches the page's pinches and shows the readout. Returns what stops it. */
export function watchPinches(doc: Document = document): () => void {
  const win = doc.defaultView ?? window
  const box = doc.createElement('pre')
  box.setAttribute('data-pinch-stats', '')
  box.style.cssText =
    'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;margin:0;padding:6px 8px;' +
    'max-height:40vh;overflow:auto;background:rgb(0 0 0 / 0.85);color:#fff;' +
    'font:11px/1.35 ui-monospace,monospace;white-space:pre-wrap;pointer-events:none'
  box.textContent = 'pinch readout: pinch a page'
  doc.body.append(box)

  const kept: PinchStats[] = []
  ;(win as unknown as { __pinchStats: PinchStats[] }).__pinchStats = kept

  let phase: 'idle' | 'during' | 'after' = 'idle'
  let frame = 0
  let last = 0
  let started = 0
  let lifted = 0
  let seconds = 0
  let during: number[] = []
  let after: number[] = []
  let moves = 0
  const counts = { mounted: 0, drawn: 0 }
  let atLift = { mounted: 0, drawn: 0 }

  const pageOf = (node: Node): boolean =>
    node instanceof Element &&
    (node.matches('.ink-page') || node.closest('.ink-page') !== null)
  const seen = new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        if (node.matches('.ink-page')) counts.mounted++
        if (!pageOf(node)) continue
        counts.drawn +=
          (node.matches('canvas') ? 1 : 0) + node.querySelectorAll('canvas').length
      }
  })

  function finish(): void {
    win.cancelAnimationFrame(frame)
    seen.disconnect()
    phase = 'idle'
    const rest = summarise(after)
    kept.unshift({
      seconds,
      during: summarise(during),
      moves,
      mounted: atLift.mounted,
      drawn: atLift.drawn,
      after: {
        worst: rest.worst,
        slow: rest.slow,
        mounted: counts.mounted - atLift.mounted,
        drawn: counts.drawn - atLift.drawn,
      },
    })
    kept.length = Math.min(kept.length, KEPT)
    box.textContent = kept.map((p, i) => `${i + 1}. ${describePinch(p)}`).join('\n')
  }

  const onFrame = (now: number): void => {
    if (phase === 'during') during.push(now - last)
    else if (phase === 'after') after.push(now - last)
    last = now
    if (phase === 'after' && now - lifted >= AFTER_MS) finish()
    else frame = win.requestAnimationFrame(onFrame)
  }

  function start(): void {
    if (phase === 'after') finish()
    phase = 'during'
    during = []
    after = []
    moves = 0
    counts.mounted = 0
    counts.drawn = 0
    started = last = win.performance.now()
    seen.observe(doc.body, { childList: true, subtree: true })
    frame = win.requestAnimationFrame(onFrame)
  }

  const onTouch = (e: TouchEvent): void => {
    if (phase !== 'during' && e.touches.length >= 2) start()
    else if (phase === 'during' && e.touches.length < 2) {
      phase = 'after'
      lifted = win.performance.now()
      seconds = (lifted - started) / 1000
      atLift = { ...counts }
    }
  }
  const onMove = (): void => {
    if (phase === 'during') moves++
  }

  const listen = { capture: true, passive: true }
  doc.addEventListener('touchstart', onTouch, listen)
  doc.addEventListener('touchend', onTouch, listen)
  doc.addEventListener('touchcancel', onTouch, listen)
  doc.addEventListener('touchmove', onMove, listen)

  return () => {
    win.cancelAnimationFrame(frame)
    seen.disconnect()
    doc.removeEventListener('touchstart', onTouch, listen)
    doc.removeEventListener('touchend', onTouch, listen)
    doc.removeEventListener('touchcancel', onTouch, listen)
    doc.removeEventListener('touchmove', onMove, listen)
    box.remove()
  }
}
