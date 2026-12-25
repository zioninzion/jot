// Click and type: the editor of the web app without Vim. The outline keys are the phone's
// (edit.js); each is one change that touches only the lines it has to.
import { indentLess, indentMore } from '@codemirror/commands';
import { Facet } from '@codemirror/state';
import { enter, insertBelow, shift, shiftPoint } from './edit.js';
import { parseOutline } from './outline.js';

/** On while the editor has no Vim, so everything typed is text */
export const plain = Facet.define({ combine: (v) => v.some(Boolean) });

/** The change that makes a text into another */
export function change(a, b) {
  let from = 0, end = 0;
  const most = Math.min(a.length, b.length);
  while (from < most && a[from] === b[from]) from++;
  while (end < most - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { from, to: a.length - end, insert: b.slice(from, b.length - end) };
}

/** Run a function of edit.js on the note, in place of what is selected */
function run({ state, dispatch }, fn, userEvent) {
  const old = state.doc.toString(), { from, to } = state.selection.main;
  const next = fn({ text: old.slice(0, from) + old.slice(to), at: from });
  if (!next) return false;
  dispatch(state.update({ changes: change(old, next.text), selection: { anchor: next.at }, scrollIntoView: true, userEvent }));
  return true;
}

export const newLine = (view) => run(view, enter, 'input');

/** Tab: a point goes a level down or up with its words, other lines are indented */
const level = (deeper) => (view) => {
  const { state } = view, { main } = state.selection, line = state.doc.lineAt(main.head);
  const other = () => (deeper ? indentMore : indentLess)(view) || true; // Tab stays in the note
  if (state.doc.lineAt(main.anchor).number !== line.number) return other();
  // the cursor alone counts here: Tab does not replace a selected word
  const at = { state: state.update({ selection: { anchor: main.head } }).state, dispatch: (tr) => view.dispatch({ changes: tr.changes, selection: tr.selection, scrollIntoView: true, userEvent: 'input.indent' }) };
  if (run(at, (s) => shift(s, deeper) || shiftPoint(s, deeper))) return true;
  return (parseOutline(state.doc).byLine.get(line.number)?.rank || 0) >= 10 || other();
};

export const plainKeys = [
  { key: 'Enter', run: newLine },
  { key: 'Tab', run: level(true), shift: level(false) },
];

/** Whole lines (verses, a quote) below the line at pos; an empty line gives way */
export function putBelow(view, pos, text) {
  const { state } = view, old = state.doc.toString(), next = insertBelow({ text: old, at: pos }, text.split('\n'));
  view.dispatch({ changes: change(old, next.text), selection: { anchor: next.at }, scrollIntoView: true, userEvent: 'input.paste' });
}
