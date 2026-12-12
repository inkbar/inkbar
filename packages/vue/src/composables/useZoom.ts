import { computed } from 'vue'

import { useInkContext } from '../context'
import { useReadable } from '../use-readable'

import type { ZoomValue } from '@inkbar/core/dom'

export function useZoom() {
  const ctx = useInkContext('useZoom()')
  const zoom = useReadable<ZoomValue>(() => ctx.viewport.value?.zoom ?? null, 'fit-width')
  const scale = useReadable<number>(() => ctx.viewport.value?.scale ?? null, 1)
  const canZoomIn = useReadable<boolean>(
    () => ctx.viewport.value?.canZoomIn ?? null,
    false
  )
  const canZoomOut = useReadable<boolean>(
    () => ctx.viewport.value?.canZoomOut ?? null,
    false
  )
  return {
    zoom,
    scale,
    /** False at the largest scale, and before the viewport mounts. */
    canZoomIn,
    /** False at the smallest scale, and before the viewport mounts. */
    canZoomOut,
    /** The smallest and largest scale; undefined before the viewport mounts. */
    min: computed(() => ctx.viewport.value?.minZoom),
    max: computed(() => ctx.viewport.value?.maxZoom),
    setZoom: (z: ZoomValue) => ctx.viewport.value?.setZoom(z),
    zoomIn: () => ctx.viewport.value?.zoomBy(1.25),
    zoomOut: () => ctx.viewport.value?.zoomBy(0.8),
  }
}
