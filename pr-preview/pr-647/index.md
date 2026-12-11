# Inkbar sandbox

Inkbar is an open-source PDF viewer and editor for the browser, free under the MIT licence, with bindings for React, Vue and Svelte and a TypeScript API. The Inkbar sandbox runs it on sample documents in thirteen scenarios, from form filling to a plugin that suggests redactions, and shows the source of each in React, Vue, Svelte and TypeScript.

The viewers on this page need JavaScript to run.

## Scenarios

### Annotation tour

Every creation tool, on a document that already has one of each annotation.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/tour)
- Guide: [Annotations](https://inkbar.dev/docs/guides/annotations/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tour/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tour/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tour/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tour/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/tour.md)

### Pick your tools

Only the tools you import end up in your bundle. This one registers highlight and note.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/tools)
- Guide: [Toolbars](https://inkbar.dev/docs/guides/toolbars/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tools/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tools/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tools/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/tools/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/tools.md)

### Fill a form

Text fields, checkboxes, radios, a choice list and a signature field. No creation tools needed.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/forms)
- Guide: [Forms](https://inkbar.dev/docs/guides/forms/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/forms/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/forms/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/forms/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/forms/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/forms.md)

### Save and reopen

Download writes your annotations into the PDF. Open the file you saved and they come back, ready to edit.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/save)
- Guide: [Saving](https://inkbar.dev/docs/guides/saving/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/save/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/save/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/save/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/save/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/save.md)

### Custom plugins

A plugin adds its own command, records, marks and cards, and runs in every framework. This one suggests redactions.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/redactions)
- Guide: [Writing a plugin](https://inkbar.dev/docs/guides/writing-a-plugin/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/redactions/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/redactions.md)

### Controlled annotations

Your app owns the annotation list and hears every change.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/controlled)
- Guide: [Controlled mode](https://inkbar.dev/docs/guides/controlled-mode/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/controlled/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/controlled/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/controlled/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/controlled/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/controlled.md)

### Edit another program's annotations

This PDF was marked up in another program. Move its annotations, recolour them or delete them. Download writes the changes into the file.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/edit-annotations)
- Guide: [Annotations](https://inkbar.dev/docs/guides/annotations/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/edit-annotations/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/edit-annotations/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/edit-annotations/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/edit-annotations/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/edit-annotations.md)

### Search a long document

Two hundred pages. Only the pages near the viewport render, and search runs across all of them.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/search)
- Guide: [Search](https://inkbar.dev/docs/guides/search/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/search/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/search.md)

### Sidebars

Thumbnails, search and a panel of your own in a rail, tabs or a stack, on either side.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/sidebars)
- Guide: [Sidebars](https://inkbar.dev/docs/guides/sidebars/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/sidebars/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/sidebars/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/sidebars/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/sidebars/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/sidebars.md)

### Outline and links

Jump around a long document from its outline, its table of contents, its index and its cross-references.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/outline)
- Guide: [Outline and links](https://inkbar.dev/docs/guides/outline-and-links/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/outline/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/outline/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/outline/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/outline/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/outline.md)

### Open a locked file

A password-protected PDF. Inkbar asks for the password before it opens. The password is “inkbar”.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/locked)
- Guide: [Locked files](https://inkbar.dev/docs/guides/locked-files/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/locked/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/locked/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/locked/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/locked/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/locked.md)

### Select text and mark it

Select text with the Select text tool. A menu with your own buttons appears next to the selection. Highlight and Redact mark it in one undo step.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/text-selection)
- Guide: [Text selection](https://inkbar.dev/docs/guides/text-selection/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/text-selection/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/text-selection/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/text-selection/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/text-selection/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/text-selection.md)

### Press and long press

A plugin hears presses and long presses on the page. On a phone or tablet, pinch to zoom the document.

- [Open it in the sandbox](https://sandbox.inkbar.dev/pr-preview/pr-647/#/react/events)
- Guide: [Writing a plugin](https://inkbar.dev/docs/guides/writing-a-plugin/)
- Code on GitHub: [React](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/events/react.tsx), [Vue](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/events/vue.vue), [Svelte](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/events/svelte.svelte), [TypeScript](https://github.com/inkbar/inkbar/blob/main/apps/sandbox/src/scenarios/events/vanilla.ts)
- [All the code as Markdown](https://sandbox.inkbar.dev/pr-preview/pr-647/scenarios/events.md)

## Use Inkbar in your app

Install the package for your framework:

- React: `pnpm add @inkbar/react @inkbar/core @inkbar/theme`
- Vue: `pnpm add @inkbar/vue @inkbar/core @inkbar/theme`
- Svelte: `pnpm add @inkbar/svelte @inkbar/core @inkbar/theme`
- TypeScript: `pnpm add @inkbar/core @inkbar/theme`

- [Quickstart](https://inkbar.dev/docs/quickstart/)
- [Documentation](https://inkbar.dev/docs/)
- [Source on GitHub](https://github.com/inkbar/inkbar)
- [Inkbar's documentation for agents (llms.txt)](https://inkbar.dev/llms.txt)
- [This sandbox for agents (llms.txt)](https://sandbox.inkbar.dev/pr-preview/pr-647/llms.txt)
