import type { FrameworkId } from '../shell/frameworks.ts'

/** The scenario's file name for each framework, inside `src/scenarios/<id>/`. */
export const SCENARIO_FILE: Record<FrameworkId, string> = {
  react: 'react.tsx',
  vue: 'vue.vue',
  svelte: 'svelte.svelte',
  vanilla: 'vanilla.ts',
}
