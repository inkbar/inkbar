import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

import { DOCUMENT_NAMES } from '../../vite/documents/index.ts'
import { FRAMEWORK_ORDER } from '../shell/frameworks.ts'

import { SCENARIOS } from './registry.ts'

void test('thirteen scenarios in order', () => {
  assert.deepEqual(
    SCENARIOS.map((s) => s.id),
    [
      'tour',
      'tools',
      'forms',
      'save',
      'redactions',
      'controlled',
      'edit-annotations',
      'search',
      'sidebars',
      'outline',
      'locked',
      'text-selection',
      'events',
    ]
  )
})

void test('events is registered for every framework, with its plugin', () => {
  const events = SCENARIOS.find((s) => s.id === 'events')
  assert.ok(events)
  assert.equal(events.title, 'Press and long press')
  assert.equal(
    events.blurb,
    'A plugin hears presses and long presses on the page. On a phone or tablet, pinch to zoom the document.'
  )
  assert.equal(events.document, 'letter')
  assert.deepEqual(events.extraFiles, ['src/plugin/presses.ts', 'src/plugin/presses.css'])
  for (const file of ['react.tsx', 'vue.vue', 'svelte.svelte', 'vanilla.ts'])
    assert.ok(existsSync(new URL(`./events/${file}`, import.meta.url)), file)
})

void test('text-selection is registered for every framework', () => {
  const selection = SCENARIOS.find((s) => s.id === 'text-selection')
  assert.ok(selection)
  assert.equal(selection.document, 'letter')
  assert.deepEqual(selection.panels, ['events'])
  for (const file of ['react.tsx', 'vue.vue', 'svelte.svelte', 'vanilla.ts'])
    assert.ok(existsSync(new URL(`./text-selection/${file}`, import.meta.url)), file)
})

void test('save is registered for every framework', () => {
  const save = SCENARIOS.find((s) => s.id === 'save')
  assert.ok(save)
  assert.equal(save.title, 'Save and reopen')
  assert.equal(save.document, 'letter')
  assert.deepEqual(save.panels, ['events'])
  for (const file of ['react.tsx', 'vue.vue', 'svelte.svelte', 'vanilla.ts'])
    assert.ok(existsSync(new URL(`./save/${file}`, import.meta.url)), file)
})

void test('locked is registered for every framework', () => {
  const locked = SCENARIOS.find((s) => s.id === 'locked')
  assert.ok(locked)
  assert.equal(locked.title, 'Open a locked file')
  assert.equal(
    locked.blurb,
    'A password-protected PDF. Inkbar asks for the password before it opens. The password is “inkbar”.'
  )
  assert.equal(locked.document, 'locked')
  assert.deepEqual(locked.panels, ['events'])
  for (const file of ['react.tsx', 'vue.vue', 'svelte.svelte', 'vanilla.ts'])
    assert.ok(existsSync(new URL(`./locked/${file}`, import.meta.url)), file)
})

void test('edit-annotations is registered for every framework, on the marked-up page', () => {
  const edit = SCENARIOS.find((s) => s.id === 'edit-annotations')
  assert.ok(edit)
  assert.equal(edit.title, "Edit another program's annotations")
  assert.equal(
    edit.blurb,
    'This PDF was marked up in another program. Move its annotations, recolour them or delete them. Download writes the changes into the file.'
  )
  assert.equal(edit.document, 'marked-up')
  assert.deepEqual(edit.panels, ['events'])
  for (const file of ['react.tsx', 'vue.vue', 'svelte.svelte', 'vanilla.ts'])
    assert.ok(existsSync(new URL(`./edit-annotations/${file}`, import.meta.url)), file)
})

void test('sidebars is registered for every framework', () => {
  const sidebars = SCENARIOS.find((s) => s.id === 'sidebars')
  assert.ok(sidebars)
  assert.equal(sidebars.title, 'Sidebars')
  assert.equal(
    sidebars.blurb,
    'Thumbnails, search and a panel of your own in a rail, tabs or a stack, on either side.'
  )
  assert.equal(sidebars.document, 'tour')
  const file = {
    react: 'react.tsx',
    vue: 'vue.vue',
    svelte: 'svelte.svelte',
    vanilla: 'vanilla.ts',
  }
  for (const framework of FRAMEWORK_ORDER)
    assert.ok(
      existsSync(new URL(`./sidebars/${file[framework]}`, import.meta.url)),
      framework
    )
})

void test('every scenario names a document', () => {
  for (const s of SCENARIOS)
    assert.ok((DOCUMENT_NAMES as readonly string[]).includes(s.document), s.id)
})

void test('only forms has a values panel', () => {
  for (const s of SCENARIOS) {
    assert.deepEqual(s.panels, s.id === 'forms' ? ['events', 'values'] : ['events'], s.id)
  }
  assert.deepEqual(SCENARIOS.find((s) => s.id === 'redactions')?.extraFiles, [
    'src/plugin/suggestions.ts',
    'src/plugin/suggestions-text.ts',
    'src/plugin/suggestions.css',
  ])
})

void test('the component files show in their scenarios', () => {
  const files = (id: string) => SCENARIOS.find((s) => s.id === id)?.frameworkFiles
  assert.deepEqual(files('redactions'), {
    vue: ['src/scenarios/redactions/ReviewSidebar.vue'],
    svelte: [
      'src/scenarios/redactions/ReviewSidebar.svelte',
      'src/scenarios/redactions/CommandLog.svelte',
    ],
  })
  assert.deepEqual(files('search'), {
    vue: ['src/scenarios/search/ResultsSidebar.vue'],
    svelte: [
      'src/scenarios/search/ResultsSidebar.svelte',
      'src/scenarios/search/SearchLog.svelte',
    ],
  })
  for (const s of SCENARIOS)
    if (s.id !== 'redactions' && s.id !== 'search')
      assert.equal(s.frameworkFiles, undefined, s.id)
})

void test('no scenario carries a per-framework note', () => {
  for (const s of SCENARIOS) assert.equal(s.notes, undefined, s.id)
})
