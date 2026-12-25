import test from 'node:test';
import assert from 'node:assert/strict';
import { align, endSpaces, selected, unalign } from './cursor.js';
import { render } from './render.js';

const seen = (line) => render([line])[0].html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
/** The rendered text for the first `word` in the source */
const at = (line, word) => { const out = seen(line), i = line.indexOf(word), m = align(line, out); return out.slice(m[i], m[i + word.length]); };

test('a source column finds its place in the rendered line', () => {
  for (const [line, word] of [
    ['I. Grace -- and **faith** in Eph. 1:7', 'faith'], ['# The title', 'title'], ['    A. ==marked== words', 'words'],
    ['Note 1: text of it', 'text'], ['- an item', 'item'], ['> quoted', 'quoted'], ['< at the margin', 'margin'],
    ['see [the page](https://example.org/page) page two', 'two'], ['Find: grace / lee', 'grace'], ['a `code_x` here', 'here'], ['This¹ word', 'word'], ['a^1 word', 'word'],
  ]) assert.equal(at(line, word), word, line);
  assert.equal(at('"Don\'t" say', "Don't"), 'Don’t');
  assert.deepEqual(align('', ''), [0]);
});

test('a click in the rendered line finds its source column', () => {
  for (const [line, word] of [
    ['I. Grace -- and **faith** in Eph. 1:7', 'faith'], ['I. Grace -- and **faith** in Eph. 1:7', 'Grace'], ['# The title', 'title'], ['    A. ==marked== words', 'marked'],
    ['Note 1: text of it', 'text'], ['- an item', 'item'], ['> quoted', 'quoted'], ['see [the page](https://example.org/page) page two', 'two'], ['Find: grace / lee', 'grace'], ['déf🙂 word', 'word'],
  ]) assert.equal(unalign(line, seen(line), seen(line).indexOf(word)), [...line.slice(0, line.indexOf(word))].length, line);
  assert.equal(unalign('I. **Grace**', seen('I. **Grace**'), seen('I. **Grace**').length), 12);
  assert.equal(unalign('    I. ', seen('    I. '), 99), 7);
  assert.equal(unalign('    ', '', 0), 4);
});

test('spaces typed at the end of a line, which the page leaves out', () => {
  for (const [before, n] of [['I. Grace', 0], ['I. Grace ', 1], ['I. Grace  ', 2], ['I. **Grace** ', 1]]) assert.equal(endSpaces(before, seen(before)), n, before);
  assert.equal(endSpaces('a ', 'a '), 0);
});

test('selections by character, line and block', () => {
  const lines = ['abc', '', 'déf🙂g', 'xyz'];
  assert.deepEqual(selected({ from: [1, 1], to: [3, 2], kind: 'v' }, lines), [[1, 1, 3], [3, 0, 2]]);
  assert.deepEqual(selected({ from: [3, 0], to: [3, 1], kind: 'V' }, lines), [[3, 0, 6]]);
  assert.deepEqual(selected({ from: [1, 1], to: [4, 2], kind: 'b' }, lines), [[1, 1, 2], [3, 1, 2], [4, 1, 2]]);
  assert.deepEqual(selected({ from: [3, 3], to: [3, 5], kind: 'v' }, lines), [[3, 3, 6]]);
});
