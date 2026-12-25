import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import { change, newLine, plainKeys, putBelow } from './plain.js';

// "|" is the cursor, two of them a selection
function editor(marked) {
  const at = [...marked.matchAll(/\|/g)].map((m, i) => m.index - i);
  const view = {
    state: EditorState.create({ doc: marked.replaceAll('|', ''), selection: { anchor: at[0], head: at.at(-1) }, extensions: history() }),
    dispatch(...t) { this.state = t[0].state && t[0].startState ? t[0].state : this.state.update(...t).state; },
  };
  view.dispatch = view.dispatch.bind(view);
  view.show = () => { const { text, head } = { text: view.state.doc.toString(), head: view.state.selection.main.head }; return text.slice(0, head) + '|' + text.slice(head); };
  return view;
}
const after = (marked, ...keys) => { const v = editor(marked); for (const k of keys) k(v); return v.show(); };
const tab = plainKeys[1].run, back = plainKeys[1].shift;

test('a change covers only what differs', () => {
  assert.deepEqual(change('abcd', 'abXd'), { from: 2, to: 3, insert: 'X' });
  assert.deepEqual(change('aa', 'aaa'), { from: 2, to: 2, insert: 'a' });
  assert.deepEqual(change('aaa', 'aa'), { from: 2, to: 3, insert: '' });
});

test('Enter goes on with the outline, and again leaves a line for a note', () => {
  assert.equal(after('I. Faith|', newLine), 'I. Faith\nII. |');
  assert.equal(after('I. Faith|', newLine, newLine), 'I. Faith\n|');
  assert.equal(after('# Grace|', newLine), '# Grace\n|');
  assert.equal(after('one| two| three', newLine), 'one\n| three');
});

test('Tab moves a point with its words, and only indents other lines', () => {
  assert.equal(after('I. Faith\nII. |', tab), 'I. Faith\n    A. |');
  assert.equal(after('I. Faith\nII. Hea|ring', tab), 'I. Faith\n    A. Hea|ring');
  assert.equal(after('I. Faith\n    A. Hea|ring', back), 'I. Faith\nII. Hea|ring');
  assert.equal(after('I. Fa|ith', back), 'I. Fa|ith'); // already at the top
  assert.match(after('a note|', tab), /^\s+a note\|$/);
});

test('Tab keeps a selected word', () => {
  assert.equal(after('I. Faith\nII. |Hearing|', tab), 'I. Faith\n    A. Hearing|');
});

test('one undo takes back one Tab', () => {
  const v = editor('I. Faith\nII. Hea|ring');
  tab(v); undo(v);
  assert.equal(v.state.doc.toString(), 'I. Faith\nII. Hearing');
});

test('verses go below the line, or into an empty one', () => {
  const v = editor('I. Eph. 1:7|\nII. Next');
  putBelow(v, 3, '> one\n> two');
  assert.equal(v.show(), 'I. Eph. 1:7\n> one\n> two|\nII. Next');
  const e = editor('a\n|\nb');
  putBelow(e, 2, '> one');
  assert.equal(e.show(), 'a\n> one|\nb');
});
