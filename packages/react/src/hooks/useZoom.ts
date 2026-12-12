import { useMemo } from 'react'

import { useInkContext } from '../context'
import { useReadable } from '../use-readable'

import type { ZoomValue } from '@inkbar/core/dom'

export function useZoom() {
  const ctx = useInkContext('useZoom()')
  const { viewport } = ctx
  const zoom = useReadable<ZoomValue>(viewport?.zoom, 'fit-width')
  const scale = useReadable<number>(viewport?.scale, 1)
  const canZoomIn = useReadable<boolean>(viewport?.canZoomIn, false)
  const canZoomOut = useReadable<boolean>(viewport?.canZoomOut, false)
  return useMemo(
    () => ({
      zoom,
      scale,
      /** False at the largest scale, and before the viewport mounts. */
      canZoomIn,
      /** False at the smallest scale, and before the viewport mounts. */
      canZoomOut,
      /** The smallest and largest scale; undefined before the viewport mounts. */
      min: viewport?.minZoom,
      max: viewport?.maxZoom,
      setZoom: (z: ZoomValue) => viewport?.setZoom(z),
      zoomIn: () => viewport?.zoomBy(1.25),
      zoomOut: () => viewport?.zoomBy(0.8),
    }),
    [viewport, zoom, scale, canZoomIn, canZoomOut]
  )
}
