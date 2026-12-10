/**
 * Controls in a host-rendered mark that take keys themselves: fields, editors and ARIA widgets.
 * The arrow keys in them don't move between marks, and the viewport keys don't scroll the view.
 *
 * @internal
 */
export const HOST_WIDGETS = [
  'input',
  'textarea',
  'select',
  '[contenteditable]',
  '[data-ink-editor]',
  ...[
    'textbox',
    'listbox',
    'combobox',
    'slider',
    'spinbutton',
    'radiogroup',
    'menu',
    'grid',
    'tree',
    'tablist',
  ].map((role) => `[role="${role}"]`),
].join(', ')
