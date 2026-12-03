// The form details a widget's dictionary and the file's signatures add to the fields, built from
// the engine's form facts: SubmitForm actions, certificate signatures and the fields their locks
// make read-only, DocMDP, page `/Tabs`, GoTo pages, which `/A`s are JavaScript, the actions of
// each `/A`'s `/Next` chain, and each widget's toggle states, `/DA` font, caption, barcode mark
// and tooltip. The engine reports what the file says; what it means is worked out here.
import {
  emptyFormExtras,
  fontFromBaseName,
  type FormExtras,
  type WidgetExtras,
} from '../reader/file-extras'

import { refId } from './file-values'
import { fileText } from './saved'

import type {
  FieldActionShape,
  FieldFactsShape,
  FieldGroupFactsShape,
  FieldLockShape,
  FieldTreeEntryShape,
  FileDestinationShape,
  FormFactsShape,
  PageAnnotationsShape,
  WidgetFactsShape,
} from './types'
import type { TabsOrder, WidgetAction } from '../model/form/types'

/**
 * Deep enough for any real form; it also stops a `/Kids` cycle. 32 is the depth the object reader
 * walked to, so a form names the same fields it named then.
 */
const MAX_DEPTH = 32

const TABS: ReadonlySet<string> = new Set(['R', 'C', 'S', 'W', 'A'])

/** ResetForm `/Flags` bit 1: `/Fields` lists the fields to leave alone. */
const RESET_EXCLUDE = 1
const SUBMIT_EXCLUDE = 1
const SUBMIT_HTML = 4
const SUBMIT_GET = 8
const SUBMIT_XFDF = 32
const SUBMIT_PDF = 256

/**
 * How deep the engine walks the field tree, and how many dictionaries it takes: the engine's own
 * limits, so the replay stops where its walk stopped and `walkIndex` matches.
 */
const ENGINE_WALK_DEPTH = 1000
const ENGINE_WALK_FIELDS = 50_000

/**
 * The group each entry of the field tree that has `/Kids` stands for. An entry written as a
 * reference is found by its object; one written as a direct object has none, so it is found by
 * its place in the engine's walk (`walkIndex`), which this walks again: `/Fields` depth first,
 * each list in the file's order, every dictionary the first time it is reached.
 */
function treeOf(form: FormFactsShape) {
  const byId = new Map<string, FieldGroupFactsShape>()
  const byWalk = new Map<number, FieldGroupFactsShape>()
  for (const g of form.groups) {
    if (g.walkIndex !== undefined && !byWalk.has(g.walkIndex)) byWalk.set(g.walkIndex, g)
    if (g.objectNumber === undefined) continue
    const id = refId({ objectNumber: g.objectNumber, generation: g.generation ?? 0 })
    if (!byId.has(id)) byId.set(id, g)
  }
  const walkIndex = new Map<FieldTreeEntryShape, number>()
  const groupOf = (entry: FieldTreeEntryShape): FieldGroupFactsShape | undefined => {
    if (!entry.dictionary || !entry.hasKids) return undefined
    if (entry.ref) return byId.get(refId(entry.ref))
    const at = walkIndex.get(entry)
    const g = at === undefined ? undefined : byWalk.get(at)
    // A group with an object is some other dictionary: the walks went apart.
    return g?.objectNumber === undefined ? g : undefined
  }
  const seen = new Set<string>()
  const stack = form.fieldsRoot.map((entry) => ({ entry, depth: 1 })).reverse()
  let next = 0
  for (let item = stack.pop(); item; item = stack.pop()) {
    const { entry, depth } = item
    if (!entry.dictionary) continue
    if (entry.ref) {
      const id = refId(entry.ref)
      if (seen.has(id)) continue
      seen.add(id)
    }
    if (next === ENGINE_WALK_FIELDS) break
    walkIndex.set(entry, next++)
    const kids = groupOf(entry)?.kids
    if (kids && depth < ENGINE_WALK_DEPTH)
      for (let i = kids.length - 1; i >= 0; i--)
        stack.push({ entry: kids[i]!, depth: depth + 1 })
  }
  return { groupOf, walkIndex }
}

/**
 * The terminal fields `/AcroForm /Fields` reaches, each with its place in the engine's walk and
 * its reference, and the full name of every field object it reaches, by id. A kid is a field when
 * it has `/T`; one that has none is a widget. A field reached twice, or deeper than `MAX_DEPTH`,
 * is not walked again.
 */
function walkFields(form: FormFactsShape) {
  const { groupOf, walkIndex } = treeOf(form)
  const terminals: {
    name: string
    id: string | undefined
    walkIndex: number | undefined
  }[] = []
  const names = new Map<string, string>()
  const seen = new Set<string>()
  const visit = (entry: FieldTreeEntryShape, prefix: string, depth: number) => {
    if (depth > MAX_DEPTH) return
    const id = entry.ref ? refId(entry.ref) : undefined
    if (id !== undefined) {
      if (seen.has(id)) return
      seen.add(id)
    }
    if (!entry.dictionary) return
    const part =
      entry.partialName === undefined || entry.partialName === null
        ? undefined
        : fileText(entry.partialName)
    const name = part === undefined ? prefix : prefix ? `${prefix}.${part}` : part
    if (id !== undefined) names.set(id, name)
    const kids = groupOf(entry)?.kids ?? []
    const fieldKids = kids.filter((k) => k.dictionary && k.partialName !== undefined)
    if (fieldKids.length === 0) {
      if (name) terminals.push({ name, id, walkIndex: walkIndex.get(entry) })
      return
    }
    for (const kid of fieldKids) visit(kid, name, depth + 1)
  }
  for (const entry of form.fieldsRoot) visit(entry, '', 0)
  return { terminals, names }
}

/** Names from a `/Fields` list: those written as strings, and those of the fields referred to. */
function fieldNames(
  list: Pick<FieldLockShape, 'fields' | 'refs'>,
  names: ReadonlyMap<string, string>
): string[] {
  return [
    ...list.fields.map(fileText),
    ...list.refs.flatMap((r) => {
      const name = names.get(refId(r))
      return name === undefined ? [] : [name]
    }),
  ]
}

const covers = (lock: string, name: string) =>
  name === lock || name.startsWith(`${lock}.`)

/** Fields a `/Lock` or FieldMDP `/TransformParams` dictionary makes read-only. */
function lockedBy(
  lock: FieldLockShape,
  all: readonly string[],
  names: ReadonlyMap<string, string>
): string[] {
  if (lock.action === 'All') return [...all]
  const listed = fieldNames(lock, names)
  const hit = (n: string) => listed.some((l) => covers(l, n))
  if (lock.action === 'Include') return all.filter(hit)
  if (lock.action === 'Exclude') return all.filter((n) => !hit(n))
  return []
}

/** A SubmitForm action: its URL (a string, or a file specification's `/UF`, else `/F`). */
function readSubmit(
  action: FieldActionShape,
  names: ReadonlyMap<string, string>
): WidgetAction | undefined {
  const s = action.submit
  if (!s) return undefined
  const text =
    s.fileKind === 'string'
      ? s.file
      : s.fileKind === 'spec'
        ? (s.specUnicodeFile ?? s.specFile)
        : undefined
  if (text === undefined) return undefined
  const url = fileText(text)
  const { flags } = s
  const fields = fieldNames(s, names)
  const include = (flags & SUBMIT_EXCLUDE) === 0
  if (flags & SUBMIT_XFDF) return { kind: 'submit', url, fields, include, format: 'xfdf' }
  if (flags & SUBMIT_PDF) return { kind: 'submit', url, fields, include, format: 'pdf' }
  if (flags & SUBMIT_HTML) {
    const method = flags & SUBMIT_GET ? 'GET' : 'POST'
    return { kind: 'submit', url, fields, include, format: 'html', method }
  }
  return { kind: 'submit', url, fields, include, format: 'fdf' }
}

/** The first font name a `/DA` sets with `Tf`. */
const daFontOf = (da: string | undefined): string | undefined =>
  (da && /\/([^\s/]+)\s+[-+\d.]+\s+Tf/.exec(da)?.[1]) || undefined

function readWidget(
  field: FieldFactsShape,
  w: WidgetFactsShape,
  form: FormFactsShape
): WidgetExtras {
  const extras: WidgetExtras = {}
  if (field.kind === 'checkbox' || field.kind === 'radio') {
    if (w.onState !== undefined) extras.onState = w.onState
    if (w.appearance === 'states' && w.appearanceStates.includes('Off'))
      extras.offAppearance = true
    if (w.valueName !== undefined) extras.state = w.valueName
    if (w.defaultValueName !== undefined) extras.defaultState = w.defaultValueName
  }
  // The widget's `/DA`, even an empty one, else `/AcroForm /DA`.
  const da =
    w.defaultAppearance !== undefined
      ? fileText(w.defaultAppearance)
      : form.defaultAppearance && fileText(form.defaultAppearance)
  const daFont = daFontOf(da)
  const font =
    daFont === undefined
      ? undefined
      : w.defaultAppearanceFont === undefined
        ? fontFromBaseName(daFont, true)
        : fontFromBaseName(w.defaultAppearanceFont)
  if (font) extras.font = font
  const caption = w.caption && fileText(w.caption)
  if (caption) extras.caption = caption
  if (w.paperMetadataInherited) extras.barcode = true
  const tu = w.tooltip ?? field.tooltip
  const tooltip = tu && fileText(tu)
  if (tooltip) extras.tooltip = tooltip
  return extras
}

/**
 * The form details the engine's facts give. `widgetIds` are the widgets to read (`12R`);
 * `pages` each page's annotation facts, for its `/Tabs`. A destination is on a page when its
 * first entry refers to a page of the file; a named one is looked up with `destinationPage`,
 * which gives undefined for a name the file lacks.
 *
 * The `/Next` chain is the engine's: depth first, each dictionary once, at most 1,000 actions.
 */
export function formExtrasOf(
  form: FormFactsShape,
  pages: readonly PageAnnotationsShape[],
  widgetIds: readonly string[],
  destinationPage: (d: FileDestinationShape) => number | undefined
): FormExtras {
  const extras = emptyFormExtras()
  const { terminals, names } = walkFields(form)
  const all = terminals.map((t) => t.name)

  const fieldsById = new Map<string, FieldFactsShape>()
  const fieldsByWalk = new Map<number, FieldFactsShape>()
  const widgets = new Map<string, { field: FieldFactsShape; widget: WidgetFactsShape }>()
  for (const field of form.fields) {
    if (field.walkIndex !== undefined && !fieldsByWalk.has(field.walkIndex))
      fieldsByWalk.set(field.walkIndex, field)
    if (field.objectNumber !== undefined) {
      const id = refId({
        objectNumber: field.objectNumber,
        generation: field.generation ?? 0,
      })
      if (!fieldsById.has(id)) fieldsById.set(id, field)
    }
    for (const widget of field.widgets) {
      if (widget.objectNumber === undefined) continue
      const id = refId({
        objectNumber: widget.objectNumber,
        generation: widget.generation ?? 0,
      })
      if (!widgets.has(id)) widgets.set(id, { field, widget })
    }
  }

  for (const t of terminals) {
    // The field whose own dictionary the terminal is: by its object, else, for one written as a
    // direct object, by its place in the walk.
    const byWalk = t.walkIndex === undefined ? undefined : fieldsByWalk.get(t.walkIndex)
    const field =
      t.id !== undefined
        ? fieldsById.get(t.id)
        : byWalk?.objectNumber === undefined
          ? byWalk
          : undefined
    const { name } = t
    if (!field?.signature) continue
    extras.signed.add(name)
    const locks: FieldLockShape[] = field.signature.references.filter(
      (r) => r.method === 'FieldMDP'
    )
    if (field.lock) locks.push(field.lock)
    for (const lock of locks)
      for (const n of lockedBy(lock, all, names)) extras.lockedFields.add(n)
  }

  extras.lockAll =
    form.docMdp?.references.some((r) => r.method === 'DocMDP' && r.p === 1) ?? false

  pages.forEach((p, i) => {
    if (p.tabs !== undefined && TABS.has(p.tabs)) extras.tabs.set(i, p.tabs as TabsOrder)
  })

  const pageOf = (d: FileDestinationShape | undefined): number | undefined => {
    if (!d) return undefined
    if ('name' in d) return destinationPage(d)
    return d.pageRef && d.page >= 0 ? d.page : undefined
  }

  for (const id of widgetIds) {
    const found = widgets.get(id)
    if (!found) continue
    const { field, widget } = found
    extras.widgets.set(id, readWidget(field, widget, form))
    const action = widget.action
    if (action?.kind === 'SubmitForm') {
      const submit = readSubmit(action, names)
      if (submit) extras.submits.set(id, submit)
    }
    // Its `/A` when that is a GoTo, else `/Dest` when it has no `/A`.
    const page = pageOf(
      action
        ? action.kind === 'GoTo'
          ? action.destination
          : undefined
        : widget.destination
    )
    if (page !== undefined) extras.destPages.set(id, page)
    if (!action) continue
    if (action.kind === 'JavaScript') extras.scriptActions.add(id)
    const next: WidgetAction[] = []
    for (const a of action.next ?? []) {
      if (a.kind === 'GoTo') {
        const p = pageOf(a.destination)
        if (p !== undefined) next.push({ kind: 'goto', page: p })
      } else if (a.kind === 'URI') {
        const url = a.uri && fileText({ bytes: a.uri })
        if (url) next.push({ kind: 'uri', url })
      } else if (a.kind === 'Named') {
        if (a.name) next.push({ kind: 'named', name: a.name })
      } else if (a.kind === 'ResetForm') {
        const reset = a.reset ?? { fields: [], refs: [], flags: 0 }
        next.push({
          kind: 'reset',
          fields: fieldNames(reset, names),
          include: (reset.flags & RESET_EXCLUDE) === 0,
        })
      } else if (a.kind === 'SubmitForm') {
        const submit = readSubmit(a, names)
        if (submit) next.push(submit)
      }
      // JavaScript in the chain runs with the widget's Action scripts; other kinds are not
      // supported.
    }
    if (next.length > 0) extras.next.set(id, next)
  }
  return extras
}
