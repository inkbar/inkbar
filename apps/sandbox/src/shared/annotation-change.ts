import type { AnnotationChange } from '@inkbar/core'

/** What the Events log shows for an annotation change: its kind, and the id or the reason. */
export function changeSummary(change: AnnotationChange): Record<string, string> {
  switch (change.kind) {
    case 'add':
    case 'remove':
      return { kind: change.kind, id: change.annotation.id }
    case 'update':
      return { kind: change.kind, id: change.id }
    default:
      return { kind: change.kind, reason: change.reason }
  }
}
