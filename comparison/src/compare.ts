import type { Picture } from './types'

// Whether two drawings of one page agree. Three checks: a blurred comparison that hides
// antialiasing, a check for pixels with no counterpart in the other image's 3 × 3 neighbourhood
// (a missing hairline), and a strict comparison where both images are flat (a missing pale fill).

export interface Comparison {
  /** Share of pixels that differ after blurring, 0 to 1. */
  share: number
  /** The largest share of differing pixels in any 16 × 16 block. */
  worstBlock: number
  /**
   * The longest straight run, across or down, of pixels that lie outside the range of the other
   * image's 3 × 3 neighbourhood by more than `SHIFT_TOLERANCE`. A missing rule makes a long run.
   */
  unmatchedRun: number
  /** Share of pixels, flat in both images, whose colours differ by more than `FLAT_TOLERANCE`. */
  flatShare: number
  /** The largest share of those pixels in any 16 × 16 block. */
  flatBlock: number
  same: boolean
}

// Each limit sits between the highest value measured on a page judged the same and the lowest
// real difference, over every fixture at 2 px per point; README.md has the table and the cases
// the checks cannot see.

/**
 * Box blur, pixels. At 2, text antialiasing reached a worst block of 0.34, as high as a missing
 * glyph; at 4 it falls to 0.03.
 */
export const BLUR_RADIUS = 4
/**
 * Of 255, any channel. Below 40 the noise rises fast; above 48 a missing 1 pt rule (about 57
 * levels after the blur) slips through.
 */
export const CHANNEL_TOLERANCE = 48
/** Same pages reach 0.0037%; real differences start at 0.04%. */
export const MAX_SHARE = 0.001
/**
 * Same pages reach 0.109 (`form-fieldmdp`); the smallest real difference is 0.328. Catches about
 * 92% of missing glyph parts of 40 px or more; dots and smaller parts mostly not.
 */
export const MAX_BLOCK = 0.2
/**
 * Of 255, any channel: how far a pixel may lie outside its neighbourhood in the other image. A
 * hairline paler than about #D0 on white stays inside it and is not seen.
 */
export const SHIFT_TOLERANCE = 48
/**
 * Pixels: the longest straight run of unmatched pixels allowed, 30 pt at 2 px per point. Same
 * pages reach 30 px; different pages reach 456. Runs are counted across and down only, so a
 * diagonal, dashed or dotted rule, a rule shorter than 30 pt, or a line within 1 px of other dark
 * content is not seen.
 */
export const MAX_UNMATCHED_RUN = 60
/**
 * Of 255, any channel, where both images are flat over the blur window. Same pages measure 0 at
 * every tolerance from 6 to 16. A pale shape narrower than 9 px is never flat, so not seen.
 */
export const FLAT_TOLERANCE = 8
/** 0.01%, about 200 px on an A4 page. Real differences reach 21% (`corpus-matte`). */
export const MAX_FLAT_SHARE = 0.0001
export const MAX_FLAT_BLOCK = 0.1
/**
 * Pixels: the widest mark that counts as a thin line. A 0.5 pt rule is drawn one or two pixels
 * wide and a 1 pt rule on a half-pixel edge three, so three covers the weights renderers give
 * them; a wider mark is judged as before.
 */
export const THIN_LINE_WIDTH = 3
/**
 * Pixels: the shortest thin mark that counts as a line, 20 pt at 2 px per point. Glyph strokes of
 * body text are shorter, so letters are judged as before.
 */
export const THIN_LINE_LENGTH = 40
/**
 * Of 255, any channel: how far a pixel must depart from the background on either side of it to
 * count as ink. A line paler than this opposite a stronger one does not match it.
 */
export const INK_TOLERANCE = 48
/**
 * Of 255, any channel: how far a pixel beside a thin mark must depart from the background to
 * count as partly covered by it. A pixel with covered pixels on both sides across a line is fully
 * covered, so it shows the line's full colour. Half of `INK_TOLERANCE`: the faint fringe some
 * renderers leave beside a hairline, 20 or so, stays below it, and a line's edge pixel covered a
 * third or more by a mid grey reaches it.
 */
export const COVER_TOLERANCE = 24

const BLOCK = 16

/**
 * The red, green and blue of `img` box-blurred by `BLUR_RADIUS`, three floats per pixel. A window
 * that runs off the edge averages the pixels it covers.
 */
function blur(img: Picture): Float32Array {
  const { width, height, data } = img
  const r = BLUR_RADIUS
  const across = new Float32Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0
      let count = 0
      for (let x = 0; x < Math.min(r, width); x++) {
        sum += data[(y * width + x) * 4 + c]!
        count++
      }
      for (let x = 0; x < width; x++) {
        const enter = x + r
        if (enter < width) {
          sum += data[(y * width + enter) * 4 + c]!
          count++
        }
        const leave = x - r - 1
        if (leave >= 0) {
          sum -= data[(y * width + leave) * 4 + c]!
          count--
        }
        across[(y * width + x) * 3 + c] = sum / count
      }
    }
  }
  const out = new Float32Array(width * height * 3)
  for (let x = 0; x < width; x++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0
      let count = 0
      for (let y = 0; y < Math.min(r, height); y++) {
        sum += across[(y * width + x) * 3 + c]!
        count++
      }
      for (let y = 0; y < height; y++) {
        const enter = y + r
        if (enter < height) {
          sum += across[(enter * width + x) * 3 + c]!
          count++
        }
        const leave = y - r - 1
        if (leave >= 0) {
          sum -= across[(leave * width + x) * 3 + c]!
          count--
        }
        out[(y * width + x) * 3 + c] = sum / count
      }
    }
  }
  return out
}

function checkSizes(a: Picture, b: Picture): void {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(
      `compare needs images of one size: ${a.width} × ${a.height} against ${b.width} × ${b.height}`
    )
  }
}

/**
 * The work `compare` does on each picture alone: its blur, each channel's 3 × 3 range and its
 * flat areas. A picture compared with several others is prepared once.
 */
export interface Prepared {
  picture: Picture
  blurred: Float32Array
  /** Red, green and blue. */
  ranges: { lo: Uint8Array; hi: Uint8Array }[]
  flat: Uint8Array
  /** The picture's thin marks, dark on light and light on dark, found when first needed. */
  marks: Partial<Record<Tone, ThinMarks>>
}

export function prepare(picture: Picture): Prepared {
  return {
    picture,
    blurred: blur(picture),
    ranges: [0, 1, 2].map((c) => range3(picture, c)),
    flat: flatMask(picture),
    marks: {},
  }
}

/** Dark marks on a lighter background, or light marks on a darker one. */
type Tone = 'dark' | 'light'
const TONES: Tone[] = ['dark', 'light']

/**
 * The thin lines of one picture, in one tone: pixels on a mark at most `THIN_LINE_WIDTH` pixels
 * across and at least `THIN_LINE_LENGTH` long. Values are measured towards the tone: for light
 * marks every channel is turned over, so a mark always lies below its background. Only line
 * pixels are kept, row by row in order across, since nothing else is read: most of a page has
 * none.
 */
export interface ThinMarks {
  /** For each row, the index of its first kept pixel in the lists below; then their count. */
  rowStart: Uint32Array
  /** The column of each kept pixel. */
  column: Uint32Array
  /**
   * Three channels per kept pixel: how far the pixel lies from the background on one side of its
   * mark (above or left) and on the other (below or right), signed, positive the tone's way. On a
   * pixel drawn at a fraction of a line's colour, each channel departs by that fraction, so the
   * three keep the line's proportions at any weight. A channel that moves the other way, as blue
   * does where a blue line crosses yellow, is negative. The two sides differ for a line along the
   * edge of a fill.
   */
  before: Int16Array
  after: Int16Array
  /**
   * Three channels per kept pixel, measured as `before` and `after`: the line's own colour, from
   * the strongest pixel across the line through this one. Where the line has a fully covered
   * pixel across (`exact`), its strongest such pixel shows the colour itself. Otherwise the
   * strongest pixel shows at most the colour, since a pixel cannot be more than fully covered.
   */
  tintBefore: Int16Array
  tintAfter: Int16Array
  exact: Uint8Array
  /** Three channels per kept pixel: the colour either side of the mark, the tone's way up. */
  background: Uint8Array
  /**
   * Bit 1 for a line along a row, bit 2 along a column. 0 for a pixel where two lines cross and
   * neither has ink of its own: it belongs to both, but has no colour to match.
   */
  line: Uint8Array
}

/** The index of the kept pixel at `x`, `y` in `m`, or -1 if that pixel is on no line. */
function lineAt(m: ThinMarks, x: number, y: number): number {
  let lo = m.rowStart[y]!
  let hi = m.rowStart[y + 1]!
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const v = m.column[mid]!
    if (v === x) return mid
    if (v < x) lo = mid + 1
    else hi = mid
  }
  return -1
}

/**
 * A grey closing of each channel along rows (`down` false) or columns (`down` true) with a window
 * one pixel wider than `THIN_LINE_WIDTH`: a darker mark that narrow along that direction is
 * filled from either side of it, and anything wider is left as it is.
 */
function closing(g: Uint8Array, w: number, h: number, down: boolean): Uint8Array {
  const out = new Uint8Array(g.length)
  const size = THIN_LINE_WIDTH + 1
  const before = Math.floor((size - 1) / 2)
  const after = size - 1 - before
  const len = down ? h : w
  const lines = down ? w : h
  const stride = (down ? w : 1) * 3
  const line = new Uint8Array(len)
  const grown = new Uint8Array(len)
  for (let l = 0; l < lines; l++) {
    for (let c = 0; c < 3; c++) {
      const start = (down ? l : l * w) * 3 + c
      for (let k = 0; k < len; k++) line[k] = g[start + k * stride]!
      for (let k = 0; k < len; k++) {
        let v = 0
        for (let j = Math.max(0, k - before); j <= Math.min(len - 1, k + after); j++) {
          if (line[j]! > v) v = line[j]!
        }
        grown[k] = v
      }
      for (let k = 0; k < len; k++) {
        let v = 255
        for (let j = Math.max(0, k - after); j <= Math.min(len - 1, k + before); j++) {
          if (grown[j]! < v) v = grown[j]!
        }
        out[start + k * stride] = v
      }
    }
  }
  return out
}

/** The largest of three channels of `d` at pixel `i`. */
const most = (d: ArrayLike<number>, i: number) =>
  Math.max(d[i * 3]!, d[i * 3 + 1]!, d[i * 3 + 2]!)

/**
 * In `line`, 1 where `ink` holds at a pixel and the run through it is at least `THIN_LINE_LENGTH`
 * long. The run is of pixels with `ink` at most one pixel to either side across it, so a line a
 * little off the horizontal or vertical moves across rows or columns and still makes one run. It
 * carries on through at most `THIN_LINE_WIDTH` pixels where a thin line the other way, `crossing`,
 * passes within that distance across it: a table border is one line from end to end, not one per
 * cell. In `carried`, 1 for the pixels such a run carried on through.
 */
function longRuns(
  ink: Uint8Array,
  crossing: Uint8Array,
  w: number,
  h: number,
  down: boolean
): { line: Uint8Array; carried: Uint8Array } {
  const out = new Uint8Array(w * h)
  const carried = new Uint8Array(w * h)
  const len = down ? h : w
  const lines = down ? w : h
  const at = (l: number, k: number) => (down ? k * w + l : l * w + k)
  const near = (marks: Uint8Array, l: number, k: number, reach: number) => {
    for (let j = Math.max(0, l - reach); j <= Math.min(lines - 1, l + reach); j++) {
      if (marks[at(j, k)]) return true
    }
    return false
  }
  for (let l = 0; l < lines; l++) {
    let k = 0
    while (k < len) {
      if (!near(ink, l, k, 1)) {
        k++
        continue
      }
      let end = k
      for (;;) {
        while (end < len && near(ink, l, end, 1)) end++
        let gap = 0
        while (
          end + gap < len &&
          gap < THIN_LINE_WIDTH &&
          !near(ink, l, end + gap, 1) &&
          near(crossing, l, end + gap, THIN_LINE_WIDTH)
        ) {
          gap++
        }
        if (gap === 0 || end + gap >= len || !near(ink, l, end + gap, 1)) break
        end += gap
      }
      if (end - k >= THIN_LINE_LENGTH) {
        for (let j = k; j < end; j++) {
          if (ink[at(l, j)]) out[at(l, j)] = 1
          else if (!near(ink, l, j, 1)) carried[at(l, j)] = 1
        }
      }
      k = end
    }
  }
  return { line: out, carried }
}

function findMarks(picture: Picture, tone: Tone): ThinMarks {
  const { width: w, height: h, data } = picture
  const n = w * h
  const g = new Uint8Array(n * 3)
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const v = data[i * 4 + c]!
      g[i * 3 + c] = tone === 'dark' ? v : 255 - v
    }
  }
  // Lines along a row are thin down a column, and the other way about. The closing only fills
  // in, so neither departure, background less pixel, is negative.
  const rowBg = closing(g, w, h, true)
  const colBg = closing(g, w, h, false)
  const depart = (bg: Uint8Array, i: number) =>
    Math.max(
      bg[i * 3]! - g[i * 3]!,
      bg[i * 3 + 1]! - g[i * 3 + 1]!,
      bg[i * 3 + 2]! - g[i * 3 + 2]!
    )
  const rowInk = new Uint8Array(n)
  const colInk = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (depart(rowBg, i) >= INK_TOLERANCE) rowInk[i] = 1
    if (depart(colBg, i) >= INK_TOLERANCE) colInk[i] = 1
  }
  const rows = longRuns(rowInk, colInk, w, h, false)
  const cols = longRuns(colInk, rowInk, w, h, true)
  const rowLine = rows.line
  const colLine = cols.line
  const reach = THIN_LINE_WIDTH
  // A pixel a run carried on through, with a line the other way within reach: where two lines
  // cross. It belongs to both.
  const lineNear = (lines: Uint8Array, i: number) => {
    const x = i % w
    const y = (i - x) / w
    for (let yy = Math.max(0, y - reach); yy <= Math.min(h - 1, y + reach); yy++) {
      for (let xx = Math.max(0, x - reach); xx <= Math.min(w - 1, x + reach); xx++) {
        if (lines[yy * w + xx]) return true
      }
    }
    return false
  }
  const joint = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (rowLine[i] || colLine[i]) continue
    if (
      (rows.carried[i] && lineNear(colLine, i)) ||
      (cols.carried[i] && lineNear(rowLine, i))
    )
      joint[i] = 1
  }
  const rowStart = new Uint32Array(h + 1)
  let count = 0
  for (let i = 0; i < n; i++) {
    if (i % w === 0) rowStart[i / w] = count
    if (rowLine[i] || colLine[i] || joint[i]) count++
  }
  rowStart[h] = count
  const column = new Uint32Array(count)
  const before = new Int16Array(count * 3)
  const after = new Int16Array(count * 3)
  const tintBefore = new Int16Array(count * 3)
  const tintAfter = new Int16Array(count * 3)
  const exact = new Uint8Array(count)
  const background = new Uint8Array(count * 3)
  const line = new Uint8Array(count)
  const up = [0, 0, 0]
  const on = [0, 0, 0]
  let s = 0
  for (let i = 0; i < n; i++) {
    const bits = rowLine[i]! | (colLine[i]! << 1)
    if (!bits && !joint[i]) continue
    const x = i % w
    const y = (i - x) / w
    column[s] = x
    line[s] = bits
    if (!bits) {
      s++
      continue
    }
    const useRow = bits === 1 || (bits !== 2 && depart(rowBg, i) >= depart(colBg, i))
    const bg = useRow ? rowBg : colBg
    const [k, len, stride] = useRow ? [y, h, w] : [x, w, 1]
    // Each side's background is its lightest value within `THIN_LINE_WIDTH` across the mark,
    // which reaches past a mark that thin from any pixel on it.
    for (let c = 0; c < 3; c++) {
      const v = g[i * 3 + c]!
      up[c] = 0
      for (let j = 1; j <= Math.min(reach, k); j++)
        up[c] = Math.max(up[c]!, g[(i - j * stride) * 3 + c]!)
      on[c] = 0
      for (let j = 1; j <= Math.min(reach, len - 1 - k); j++) {
        on[c] = Math.max(on[c]!, g[(i + j * stride) * 3 + c]!)
      }
      before[s * 3 + c] = up[c]! - v
      after[s * 3 + c] = on[c]! - v
      background[s * 3 + c] = bg[i * 3 + c]!
    }
    // The pixels across the line through this one that it covers at least in part: those
    // departing by more than `COVER_TOLERANCE` from the paler background either side, in an
    // unbroken run, at most `THIN_LINE_WIDTH` either way.
    const covered = (d: number) => {
      const q = k + d
      if (q < 0 || q >= len) return false
      const p = i + d * stride
      for (let c = 0; c < 3; c++) {
        if (Math.min(up[c]!, on[c]!) - g[p * 3 + c]! > COVER_TOLERANCE) return true
      }
      return false
    }
    let first = 0
    while (first > -reach && covered(first - 1)) first--
    let last = 0
    while (last < reach && covered(last + 1)) last++
    if (!covered(0)) first = last = 0
    // Fully covered pixels have covered pixels both sides; the colour is read from the strongest
    // of them, or from the strongest pixel of all when there is none.
    const full = last - first >= 2
    const [from, to] = full ? [first + 1, last - 1] : [first, last]
    for (const [side, tint] of [
      [up, tintBefore],
      [on, tintAfter],
    ] as const) {
      let best = -Infinity
      let at = 0
      for (let d = from; d <= to; d++) {
        const p = i + d * stride
        const m = Math.max(
          side[0]! - g[p * 3]!,
          side[1]! - g[p * 3 + 1]!,
          side[2]! - g[p * 3 + 2]!
        )
        if (m > best) {
          best = m
          at = p
        }
      }
      for (let c = 0; c < 3; c++) tint[s * 3 + c] = side[c]! - g[at * 3 + c]!
    }
    exact[s] = full ? 1 : 0
    s++
  }
  return {
    rowStart,
    column,
    before,
    after,
    tintBefore,
    tintAfter,
    exact,
    background,
    line,
  }
}

function marksOf(p: Prepared, tone: Tone): ThinMarks {
  return (p.marks[tone] ??= findMarks(p.picture, tone))
}

/**
 * Whether `a` and `b`, two colours measured from the same background, are one colour within
 * `SHIFT_TOLERANCE` on every channel, signed. `a` may be scaled up by up to `growA`, and `b` by up
 * to `growB`, but neither past the other's strength: a colour read from a pixel part covered by a
 * line is a fraction of the line's colour.
 */
function sameColour(
  a: ArrayLike<number>,
  i: number,
  growA: boolean,
  b: ArrayLike<number>,
  j: number,
  growB: boolean
): boolean {
  const ma = most(a, i)
  const mb = most(b, j)
  if (ma < INK_TOLERANCE || mb < INK_TOLERANCE) return false
  const sa = growA && ma < mb ? mb / ma : 1
  const sb = growB && mb < ma ? ma / mb : 1
  for (let c = 0; c < 3; c++) {
    if (Math.abs(a[i * 3 + c]! * sa - b[j * 3 + c]! * sb) > SHIFT_TOLERANCE) return false
  }
  return true
}

/**
 * Whether the ink at `j` in `y` has the colour of the ink at `i` in `x`, measured from the
 * background on one side of the mark, the same side in both. The two pixels must agree once
 * scaled to the same strength, since a pixel part covered by a line departs by a fraction of its
 * colour. And the two lines' own colours must agree: a line's colour read from a fully covered
 * pixel is exact and is not scaled; read from a part covered one it is at least that strong, so it
 * may be scaled up to the other's.
 */
function sameInk(x: ThinMarks, i: number, y: ThinMarks, j: number): boolean {
  for (const [dx, dy, tx, ty] of [
    [x.before, y.before, x.tintBefore, y.tintBefore],
    [x.after, y.after, x.tintAfter, y.tintAfter],
  ] as const) {
    if (
      sameColour(dx, i, true, dy, j, true) &&
      sameColour(tx, i, !x.exact[i], ty, j, !y.exact[j])
    ) {
      return true
    }
  }
  return false
}

/**
 * One flag per line pixel of `x`: with ink of the same colour on a thin line in `y` within its
 * 3 × 3 neighbourhood, whatever that ink's weight. Such a pixel is the same line drawn at another
 * weight or half a pixel over, not a line the other picture leaves out. The ink in `y` must be on
 * a line too, so that dots or short dashes do not stand in for a line across their gaps.
 */
function matchedLines(x: ThinMarks, y: ThinMarks, w: number, h: number): Uint8Array {
  const out = new Uint8Array(x.column.length)
  for (let py = 0; py < h; py++) {
    for (let i = x.rowStart[py]!; i < x.rowStart[py + 1]!; i++) {
      if (!x.line[i]) continue
      const px = x.column[i]!
      search: for (let yy = Math.max(0, py - 1); yy <= Math.min(h - 1, py + 1); yy++) {
        for (let xx = Math.max(0, px - 1); xx <= Math.min(w - 1, px + 1); xx++) {
          const j = lineAt(y, xx, yy)
          if (j >= 0 && y.line[j] && sameInk(x, i, y, j)) {
            out[i] = 1
            break search
          }
        }
      }
    }
  }
  return out
}

/** For each tone, which line pixels of each picture the other matches, one flag each. */
interface Matches {
  tone: Tone
  a: ThinMarks
  b: ThinMarks
  inA: Uint8Array
  inB: Uint8Array
}

function matches(a: Prepared, b: Prepared): Matches[] {
  const { width: w, height: h } = a.picture
  return TONES.map((tone) => {
    const ma = marksOf(a, tone)
    const mb = marksOf(b, tone)
    return {
      tone,
      a: ma,
      b: mb,
      inA: matchedLines(ma, mb, w, h),
      inB: matchedLines(mb, ma, w, h),
    }
  })
}

const prepared = (x: Picture | Prepared): Prepared => ('blurred' in x ? x : prepare(x))
const pictureOf = (x: Picture | Prepared): Picture => ('blurred' in x ? x.picture : x)

/** One flag per pixel: whether any blurred channel differs by more than `CHANNEL_TOLERANCE`. */
function blurredFlags(a: Prepared, b: Prepared): Uint8Array {
  const ba = a.blurred
  const bb = b.blurred
  const flags = new Uint8Array(ba.length / 3)
  for (let p = 0; p < flags.length; p++) {
    const i = p * 3
    if (
      Math.abs(ba[i]! - bb[i]!) > CHANNEL_TOLERANCE ||
      Math.abs(ba[i + 1]! - bb[i + 1]!) > CHANNEL_TOLERANCE ||
      Math.abs(ba[i + 2]! - bb[i + 2]!) > CHANNEL_TOLERANCE
    ) {
      flags[p] = 1
    }
  }
  return flags
}

/** The least and greatest value of channel `c` of `img` over each pixel's 3 × 3 neighbourhood. */
function range3(img: Picture, c: number): { lo: Uint8Array; hi: Uint8Array } {
  const { width: w, height: h, data } = img
  const rowLo = new Uint8Array(w * h)
  const rowHi = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let lo = 255
      let hi = 0
      for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
        const v = data[(y * w + xx) * 4 + c]!
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
      rowLo[y * w + x] = lo
      rowHi[y * w + x] = hi
    }
  }
  const lo = new Uint8Array(w * h)
  const hi = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let l = 255
      let g = 0
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) {
        l = Math.min(l, rowLo[yy * w + x]!)
        g = Math.max(g, rowHi[yy * w + x]!)
      }
      lo[y * w + x] = l
      hi[y * w + x] = g
    }
  }
  return { lo, hi }
}

/**
 * One flag per pixel: whether, on some channel, either image's pixel lies more than
 * `SHIFT_TOLERANCE` below the least or above the greatest value of the other image's 3 × 3
 * neighbourhood. A stroke one reader snaps to whole pixels stays inside the other's range; a line
 * the other does not draw at all does not.
 *
 * A pixel on a thin line the other image matches is not flagged: it is the same line at another
 * weight, whether it lies darker or lighter than the other's neighbourhood. It is marked in
 * `bridge` instead (bit 1 along a row, bit 2 down a column), so that a run of flags along the line
 * carries on across it: a solid line against a dashed one is the gaps, flagged, joined by the
 * dashes.
 */
function unmatchedFlags(
  a: Prepared,
  b: Prepared,
  found: Matches[]
): { flags: Uint8Array; bridge: Uint8Array } {
  const n = a.picture.width * a.picture.height
  const flags = new Uint8Array(n)
  const bridge = new Uint8Array(n)
  for (const [p, q, side] of [
    [a, b, 'a'],
    [b, a, 'b'],
  ] as const) {
    const outside = new Uint8Array(n)
    for (let c = 0; c < 3; c++) {
      const { lo, hi } = q.ranges[c]!
      for (let i = 0; i < n; i++) {
        const v = p.picture.data[i * 4 + c]!
        if (v < lo[i]! - SHIFT_TOLERANCE || v > hi[i]! + SHIFT_TOLERANCE) outside[i] = 1
      }
    }
    const { width: w, height: h } = a.picture
    for (let i = 0; i < n; i++) {
      if (!outside[i]) continue
      let line = 0
      const x = i % w
      const y = (i - x) / w
      for (const m of found) {
        const marks = side === 'a' ? m.a : m.b
        const matched = side === 'a' ? m.inA : m.inB
        const j = lineAt(marks, x, y)
        if (j < 0) continue
        if (marks.line[j]) {
          if (matched[j]) line |= marks.line[j]
          continue
        }
        // Where two lines cross: part of both, so matched when a line beside it is.
        search: for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) {
          for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
            const k = lineAt(marks, xx, yy)
            if (k >= 0 && marks.line[k] && matched[k]) {
              line |= 3
              break search
            }
          }
        }
      }
      if (line) bridge[i]! |= line
      else flags[i] = 1
    }
  }
  return { flags, bridge }
}

/**
 * Each picture with the pixels of its matched thin lines painted over with the background either
 * side, blurred and compared: the blurred check without the weight of lines both pictures draw.
 * Only a pixel flagged both before and after the painting counts, so the painting removes
 * differences and never adds one.
 */
function blurredFlagsWithoutLines(
  a: Prepared,
  b: Prepared,
  found: Matches[]
): Uint8Array {
  const flags = blurredFlags(a, b)
  if (!flags.includes(1)) return flags
  // A pixel matched in both tones is painted with the background of the first, dark marks.
  const painted = (p: Picture, side: 'a' | 'b'): Picture | undefined => {
    let data: Uint8ClampedArray | undefined
    const done = new Uint8Array(p.width * p.height)
    for (const m of found) {
      const matched = side === 'a' ? m.inA : m.inB
      const marks = side === 'a' ? m.a : m.b
      for (let y = 0; y < p.height; y++) {
        for (let j = marks.rowStart[y]!; j < marks.rowStart[y + 1]!; j++) {
          const i = y * p.width + marks.column[j]!
          if (!matched[j] || done[i]) continue
          done[i] = 1
          data ??= new Uint8ClampedArray(p.data)
          for (let c = 0; c < 3; c++) {
            const v = marks.background[j * 3 + c]!
            data[i * 4 + c] = m.tone === 'dark' ? v : 255 - v
          }
        }
      }
    }
    return data && { width: p.width, height: p.height, data }
  }
  const pa = painted(a.picture, 'a')
  const pb = painted(b.picture, 'b')
  if (pa === undefined && pb === undefined) return flags
  const without = blurredFlags(
    pa ? { ...a, blurred: blur(pa) } : a,
    pb ? { ...b, blurred: blur(pb) } : b
  )
  for (let i = 0; i < flags.length; i++) flags[i]! &= without[i]!
  return flags
}

/** One flag per pixel: whether every pixel within `BLUR_RADIUS` across and down has its colour. */
function flatMask(img: Picture): Uint8Array {
  const { width: w, height: h, data } = img
  const r = BLUR_RADIUS
  const n = w * h
  const colour = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    colour[i] = (data[i * 4]! << 16) | (data[i * 4 + 1]! << 8) | data[i * 4 + 2]!
  }
  // Equal neighbours in an unbroken line to the left and right, then rows that are flat and equal
  // in an unbroken line above and below. A window cut by the page edge counts what it covers.
  const left = new Uint16Array(n)
  const right = new Uint16Array(n)
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const i = y * w + x
      if (colour[i] === colour[i - 1]) left[i] = left[i - 1]! + 1
    }
    for (let x = w - 2; x >= 0; x--) {
      const i = y * w + x
      if (colour[i] === colour[i + 1]) right[i] = right[i + 1]! + 1
    }
  }
  const row = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const x = i % w
    if (left[i]! >= Math.min(r, x) && right[i]! >= Math.min(r, w - 1 - x)) row[i] = 1
  }
  const up = new Uint16Array(n)
  const down = new Uint16Array(n)
  for (let y = 1; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (row[i] && row[i - w] && colour[i] === colour[i - w]) up[i] = up[i - w]! + 1
    }
  }
  for (let y = h - 2; y >= 0; y--) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (row[i] && row[i + w] && colour[i] === colour[i + w]) down[i] = down[i + w]! + 1
    }
  }
  const flat = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const y = Math.floor(i / w)
    if (row[i] && up[i]! >= Math.min(r, y) && down[i]! >= Math.min(r, h - 1 - y))
      flat[i] = 1
  }
  return flat
}

/** One flag per pixel: flat in both images, and some channel differs by more than `FLAT_TOLERANCE`. */
function flatFlags(pa: Prepared, pb: Prepared): Uint8Array {
  const fa = pa.flat
  const fb = pb.flat
  const a = pa.picture
  const b = pb.picture
  const flags = new Uint8Array(a.width * a.height)
  for (let p = 0; p < flags.length; p++) {
    if (!fa[p] || !fb[p]) continue
    const i = p * 4
    if (
      Math.abs(a.data[i]! - b.data[i]!) > FLAT_TOLERANCE ||
      Math.abs(a.data[i + 1]! - b.data[i + 1]!) > FLAT_TOLERANCE ||
      Math.abs(a.data[i + 2]! - b.data[i + 2]!) > FLAT_TOLERANCE
    ) {
      flags[p] = 1
    }
  }
  return flags
}

/** Share of flagged pixels, and the largest share in any 16 × 16 block. */
function shares(flags: Uint8Array, width: number, height: number) {
  let total = 0
  let worst = 0
  for (let by = 0; by < height; by += BLOCK) {
    for (let bx = 0; bx < width; bx += BLOCK) {
      const h = Math.min(BLOCK, height - by)
      const w = Math.min(BLOCK, width - bx)
      let n = 0
      for (let y = by; y < by + h; y++) {
        for (let x = bx; x < bx + w; x++) n += flags[y * width + x]!
      }
      total += n
      worst = Math.max(worst, n / (w * h))
    }
  }
  return { share: flags.length === 0 ? 0 : total / flags.length, worst }
}

/**
 * The longest run of flags along a row or a column. A pixel with `bridge` bit 1 (along a row) or
 * 2 (down a column) neither counts nor ends a run in that direction; any other unflagged pixel
 * ends it.
 */
function longestRun(
  flags: Uint8Array,
  bridge: Uint8Array,
  width: number,
  height: number
): number {
  let best = 0
  for (let y = 0; y < height; y++) {
    let run = 0
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (flags[i]) run += 1
      else if (!(bridge[i]! & 1)) run = 0
      if (run > best) best = run
    }
  }
  for (let x = 0; x < width; x++) {
    let run = 0
    for (let y = 0; y < height; y++) {
      const i = y * width + x
      if (flags[i]) run += 1
      else if (!(bridge[i]! & 2)) run = 0
      if (run > best) best = run
    }
  }
  return best
}

/**
 * The flags behind a pair's verdict: bit 1 where the blurred pictures differ, 2 for unmatched
 * pixels and 4 where flat areas differ. `compare` keeps them for the last pair it found different
 * with a prepared picture first, since `differenceImage` is usually asked for that pair next.
 */
const lastFlags = new WeakMap<Prepared, { other: Prepared; flags: Uint8Array }>()

/** Both images must have the same size; throws otherwise. */
export function compare(x: Picture | Prepared, y: Picture | Prepared): Comparison {
  checkSizes(pictureOf(x), pictureOf(y))
  const a = prepared(x)
  const b = prepared(y)
  const { width, height } = a.picture
  const found = matches(a, b)
  const blurredMap = blurredFlagsWithoutLines(a, b, found)
  const blurred = shares(blurredMap, width, height)
  const { flags, bridge } = unmatchedFlags(a, b, found)
  const unmatchedRun = longestRun(flags, bridge, width, height)
  const flatMap = flatFlags(a, b)
  const flat = shares(flatMap, width, height)
  const same =
    blurred.share <= MAX_SHARE &&
    blurred.worst <= MAX_BLOCK &&
    unmatchedRun <= MAX_UNMATCHED_RUN &&
    flat.share <= MAX_FLAT_SHARE &&
    flat.worst <= MAX_FLAT_BLOCK
  lastFlags.delete(a)
  if (!same && 'blurred' in x) {
    const all = blurredMap
    for (let i = 0; i < all.length; i++)
      all[i] = all[i]! | (flags[i]! << 1) | (flatMap[i]! << 2)
    lastFlags.set(a, { other: b, flags: all })
  }
  return {
    share: blurred.share,
    worstBlock: blurred.worst,
    unmatchedRun,
    flatShare: flat.share,
    flatBlock: flat.worst,
    same,
  }
}

/**
 * The differing pixels over a faded copy of the first image, for the report: red where the
 * blurred images differ, blue for unmatched pixels, orange where flat areas differ.
 */
export function differenceImage(x: Picture | Prepared, y: Picture | Prepared): Picture {
  checkSizes(pictureOf(x), pictureOf(y))
  const pa = prepared(x)
  const pb = prepared(y)
  const a = pa.picture
  const kept = lastFlags.get(pa)
  lastFlags.delete(pa)
  let all: Uint8Array
  if (kept !== undefined && kept.other === pb) {
    all = kept.flags
  } else {
    const found = matches(pa, pb)
    all = blurredFlagsWithoutLines(pa, pb, found)
    const unmatched = unmatchedFlags(pa, pb, found).flags
    const flat = flatFlags(pa, pb)
    for (let i = 0; i < all.length; i++) {
      all[i] = all[i]! | (unmatched[i]! << 1) | (flat[i]! << 2)
    }
  }
  const data = new Uint8ClampedArray(a.width * a.height * 4)
  for (let p = 0; p < all.length; p++) {
    const i = p * 4
    if (all[p]! & 1) {
      data[i] = 255
      data[i + 1] = 0
      data[i + 2] = 0
    } else if (all[p]! & 2) {
      data[i] = 0
      data[i + 1] = 64
      data[i + 2] = 255
    } else if (all[p]! & 4) {
      data[i] = 255
      data[i + 1] = 140
      data[i + 2] = 0
    } else {
      // The first image faded towards white, so the page shows faintly under the marks.
      const grey =
        (a.data[i]! * 0.299 + a.data[i + 1]! * 0.587 + a.data[i + 2]! * 0.114) / 4
      data[i] = data[i + 1] = data[i + 2] = 191 + grey
    }
    data[i + 3] = 255
  }
  return { width: a.width, height: a.height, data }
}
