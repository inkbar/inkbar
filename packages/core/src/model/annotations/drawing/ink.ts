import { getStroke } from 'perfect-freehand'

import type { Point, Rect } from '../../geometry'
import type { InkAnnotation } from '../types'
import type { DrawItem, Drawing, PathCommand } from './types'

/**
 * `perfect-freehand` has two absolute lengths of its own: a one-point stroke gets a second
 * point at +(1, 1), and the last 3 units of a stroke lose their sample points. Counted in
 * points they would reshape a stroke with the zoom it was drawn at, and a stroke here is
 * described once, for every zoom. The input is scaled up by this factor and the outline
 * scaled back down, which leaves both lengths a fraction of a point (a dot stays round) and
 * every other option, all relative to the width.
 */
const SCALE = 64

/**
 * The polygon around a stroke in points: `width` is in points; without `pressure` the line
 * keeps an even width. Used for Inkbar's own described ink and the live preview, and nothing
 * else: a file's ink is drawn through its points (`describeInk`), and the signature pad uses
 * `strokeOutline` in `dom/ink-stroke`.
 */
export function inkOutline(
  points: readonly Point[],
  pressure: readonly number[] | undefined,
  width: number
): Point[] {
  const withPressure = pressure !== undefined
  const input = points.map(
    (p, i) => [p.x * SCALE, p.y * SCALE, pressure?.[i] ?? 0.5] as [number, number, number]
  )
  return getStroke(input, {
    size: width * SCALE,
    thinning: withPressure ? 0.5 : 0,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: false,
  }).map(([x, y]) => ({ x: x / SCALE, y: y / SCALE }))
}

/**
 * An ink annotation, in a group that carries the opacity. Inkbar's own ink (`source: 'session'`)
 * is drawn as its pen drew it: every stroke a smoothed, filled outline (`inkOutline`), thinned by
 * pressure when there is some. Dashes do not apply to a filled outline.
 *
 * One of the file's (`source: 'pdf'`) is drawn as other programs draw an `/InkList`: every stroke
 * a line of the ink's width through exactly its points, round at its ends and corners, so a
 * redraw keeps its shape. The pen's smoothing is made for the many points a pointer gives: on a
 * file's few points it cuts the corners, stops short of the last point and varies the width.
 */
export function describeInk(a: InkAnnotation): Drawing {
  return a.source === 'pdf' ? describeFileInk(a) : describePenInk(a)
}

function describePenInk(a: InkAnnotation): Drawing {
  const items: DrawItem[] = []
  const all: Point[] = []
  a.inklist.forEach((stroke, i) => {
    // A stroke with nothing to outline is an item with no commands, so the overlay draws an empty
    // path for it and the strokes keep their places in the list.
    const outline =
      stroke.length === 0 ? [] : inkOutline(stroke, a.pressure?.[i], a.width)
    all.push(...outline)
    const commands: PathCommand[] =
      outline.length === 0
        ? []
        : [
            ...outline.map((to, j): PathCommand => ({ op: j === 0 ? 'M' : 'L', to })),
            { op: 'Z' },
          ]
    items.push({
      kind: 'path',
      role: 'stroke',
      commands,
      paint: { fill: { color: a.color } },
    })
  })
  return {
    layer: 'annotation',
    bounds:
      all.length > 0
        ? pointBounds(all)
        : { x: a.rect.x, y: a.rect.y, width: 0, height: 0 },
    items: [{ kind: 'group', opacity: a.opacity, items }],
  }
}

/**
 * A file's ink: each stroke a path through its points, stroked at the ink's width with round
 * joins. A solid one has round caps; a dashed one (`dashes`, the file's `/BS /D`) is dashed with
 * butt caps, as Inkbar dashes a line, so its gaps are as long as the file says. A stroke of one
 * point is a filled circle the ink's width across, dashed or not: a dash pattern draws nothing
 * along a stroke of no length. Its bounds are the points grown by half the width, all a stroke
 * with round joins adds.
 */
function describeFileInk(a: InkAnnotation): Drawing {
  const dashed = (a.dashes?.length ?? 0) > 0
  const half = a.width / 2
  const items = a.inklist.map((stroke): DrawItem => {
    if (stroke.length === 1) {
      const p = stroke[0]!
      return {
        kind: 'ellipse',
        role: 'stroke',
        rect: { x: p.x - half, y: p.y - half, width: a.width, height: a.width },
        paint: { fill: { color: a.color } },
      }
    }
    return {
      kind: 'path',
      role: 'stroke',
      commands: stroke.map((to, j): PathCommand => ({ op: j === 0 ? 'M' : 'L', to })),
      paint: {
        stroke: {
          color: a.color,
          width: a.width,
          join: 'round',
          ...(dashed
            ? { dashes: a.dashes!, cap: 'butt' as const }
            : { cap: 'round' as const }),
        },
      },
    }
  })
  const all = a.inklist.flat()
  const box = all.length > 0 ? pointBounds(all) : undefined
  return {
    layer: 'annotation',
    bounds: box
      ? {
          x: box.x - half,
          y: box.y - half,
          width: box.width + a.width,
          height: box.height + a.width,
        }
      : { x: a.rect.x, y: a.rect.y, width: 0, height: 0 },
    items: [{ kind: 'group', opacity: a.opacity, items }],
  }
}

function pointBounds(points: readonly Point[]): Rect {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const p of points) {
    if (p.x < x0) x0 = p.x
    if (p.x > x1) x1 = p.x
    if (p.y < y0) y0 = p.y
    if (p.y > y1) y1 = p.y
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}
