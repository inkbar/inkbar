import type { ScenarioId } from './registry.ts'

export interface Guide {
  /** The guide's title in the docs. */
  title: string
  /** The guide's page. Its Markdown is the same path ending in `.md` in place of the slash. */
  url: string
}

const guide = (title: string, path: string): Guide => ({
  title,
  url: `https://inkbar.dev/docs/guides/${path}/`,
})

/**
 * The docs guide each scenario demonstrates. Every scenario needs one. The two that write a
 * plugin of their own point at the guide to writing one.
 */
export const GUIDES: Record<ScenarioId, Guide> = {
  tour: guide('Annotations', 'annotations'),
  tools: guide('Toolbars', 'toolbars'),
  forms: guide('Forms', 'forms'),
  save: guide('Saving', 'saving'),
  redactions: guide('Writing a plugin', 'writing-a-plugin'),
  controlled: guide('Controlled mode', 'controlled-mode'),
  'edit-annotations': guide('Annotations', 'annotations'),
  search: guide('Search', 'search'),
  sidebars: guide('Sidebars', 'sidebars'),
  outline: guide('Outline and links', 'outline-and-links'),
  locked: guide('Locked files', 'locked-files'),
  'text-selection': guide('Text selection', 'text-selection'),
  events: guide('Writing a plugin', 'writing-a-plugin'),
}

/** `https://inkbar.dev/docs/guides/forms/` is `https://inkbar.dev/docs/guides/forms.md`. */
export const markdownTwin = (url: string): string => url.replace(/\/$/, '.md')
