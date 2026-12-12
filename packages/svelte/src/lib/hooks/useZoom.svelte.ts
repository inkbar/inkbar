import { useInkContext } from '../context.js'
import { useReadable } from '../use-readable.svelte.js'

import type { ZoomValue } from '@inkbar/core/dom'

export function useZoom() {
  const ctx = useInkContext('useZoom()')
  const zoom = useReadable<ZoomValue>(() => ctx.viewport?.zoom, 'fit-width')
  const scale = useReadable<number>(() => ctx.viewport?.scale, 1)
  const canZoomIn = useReadable<boolean>(() => ctx.viewport?.canZoomIn, false)
  const canZoomOut = useReadable<boolean>(() => ctx.viewport?.canZoomOut, false)
  return {
    get zoom() {
      return zoom.current
    },
    get scale() {
      return scale.current
    },
    /** False at the largest scale, and before the viewport mounts. */
    get canZoomIn() {
      return canZoomIn.current
    },
    /** False at the smallest scale, and before the viewport mounts. */
    get canZoomOut() {
      return canZoomOut.current
    },
    /** The smallest and largest scale; undefined before the viewport mounts. */
    get min() {
      return ctx.viewport?.minZoom
    },
    get max() {
      return ctx.viewport?.maxZoom
    },
    setZoom: (z: ZoomValue) => ctx.viewport?.setZoom(z),
    zoomIn: () => ctx.viewport?.zoomBy(1.25),
    zoomOut: () => ctx.viewport?.zoomBy(0.8),
  }
}
