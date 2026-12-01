/*
 * The types of what the harnesses put on the page for a test to call: the held engine
 * (`window.__heldEngine`, from core's `test-support/held-write-engine.ts`) and the redaction
 * harness's own hooks (`RedactionHarness.vue`, `ActivateHook.vue`). A test imports this file for
 * its types: a `.ct.ts` file does not read them through a `.vue` harness when it is linted.
 */
import type {} from '../../../core/src/test-support/held-write-engine'

declare global {
  interface Window {
    /** Hands the host's held answer to the proposal back to the root. */
    __releaseAnswer?: () => void
    /** Activates an annotation, opening its thread. */
    __inkActivate?: (id: string | null) => void
    /** Applies the marks from code. */
    __inkApply?: () => Promise<unknown>
  }
}

export {}
