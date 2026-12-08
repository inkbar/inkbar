export const RENDERERS = ['inkbar', 'pdfjs', 'poppler', 'ghostscript', 'quartz'] as const
export type Renderer = (typeof RENDERERS)[number]
export type SetName = 'outside' | 'fixtures'
export type Group = 'comparable' | 'standard-fonts' | 'other-fonts' | 'no-appearance'
/** Structurally an ImageData, so `compare` takes it in Node. */
export interface Picture {
  data: Uint8ClampedArray
  width: number
  height: number
}
export interface PageResult {
  set: SetName
  file: string // file name without .pdf
  page: number // from 1
  group: Group
  drawn: Renderer[] // renderers that produced a drawing
  blank: boolean // every drawing is all white
  /** `a|b` with a before b in RENDERERS order; present only when both drew. */
  agree: Record<string, boolean>
}
export interface RendererCount {
  agreesWithMost: number
  standsAlone: number
  agreesWithInkbar: number
  notDrawn: number
}
export interface Counts {
  pages: number // comparable pages drawn by all five
  blank: number // of those, all white
  split: number // of those, no renderer agrees with three others
  byRenderer: Record<Renderer, RendererCount>
  groups: Record<Group, number> // every page of the set, by group
}
export interface Results {
  date: string // ISO date of the run
  inkbar: string // package version, e.g. "0.21.0"
  versions: Record<Renderer, string>
  machines: { linux: string; mac: string }
  constants: Record<string, number>
  counts: Record<SetName, Counts>
  pages: PageResult[]
}
