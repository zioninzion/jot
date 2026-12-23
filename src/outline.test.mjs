import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { codeFolding, foldedRanges, foldEffect } from '@codemirror/language';
import { foldNotes, ownNotes } from './outline.js';

const text = '# Title\nintro\nI. One\n    note\n\n    more\n\n    A. Sub\n        sub note\n    B. Bare\nII. Two\nSpeaker: A\nafter\nIII. Three\n    last\n';
function editor(line) {
  const view = { state: EditorState.create({ doc: text, extensions: codeFolding() }), dispatch(t) { this.state = this.state.update(t).state; } };
  view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });
  return view;
}
const folds = ({ state }) => { const out = []; foldedRanges(state).between(0, state.doc.length, (a, z) => { out.push([state.doc.lineAt(a).number, state.doc.lineAt(z).number]); }); return out; };

test('zN folds every point\'s own notes and leaves the points', () => {
  const v = editor(6);
  assert(foldNotes(v, true));
  assert.deepEqual(folds(v), [[3, 6], [8, 9], [14, 15]]);
  assert.equal(v.state.doc.lineAt(v.state.selection.main.head).number, 3);
  assert(foldNotes(v, true));
  assert.deepEqual(folds(v), []);
});

test('zn folds one point\'s notes, also from a note line or a folded branch', () => {
  const v = editor(9), d = v.state.doc;
  v.dispatch({ effects: foldEffect.of({ from: d.line(3).to, to: d.line(10).to }) });
  assert(foldNotes(v, false));
  assert.deepEqual(folds(v), [[8, 9]]);
  assert(foldNotes(v, false));
  assert.deepEqual(folds(v), []);
  for (const line of [2, 10, 11, 13]) assert.equal(foldNotes(editor(line), false), false, 'line ' + line);
});

test('zN opens folded branches, also one without notes of its own', () => {
  const v = editor(1), d = v.state.doc;
  v.dispatch({ effects: [foldEffect.of({ from: d.line(3).to, to: d.line(10).to }), foldEffect.of({ from: d.line(11).to, to: d.line(13).to })] });
  assert(foldNotes(v, true));
  assert.deepEqual(folds(v), [[3, 6], [8, 9], [14, 15]]);
});

test('in a study note the answers fold, not the questions', () => {
  const doc = EditorState.create({ doc: '# Study\n## 1/2/2027\nQ1: Why?\nthis\n1. that\n\n@ Intro\nb' }).doc;
  assert.deepEqual(ownNotes(doc, /^\s*(?:Q\d+[:.]|@\s|#)/).map((r) => [r.line, doc.lineAt(r.to).number]), [[3, 5], [7, 8]]);
});
