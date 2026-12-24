import test from 'node:test';
import assert from 'node:assert/strict';
import { words } from '../hymns.mjs';
import { findHymns, hymnText, hymnUrl, stanzas } from '../hymn-search.mjs';

const RAW = '#Capo 3\n\n1\n[G]First line [C]here\nSecond line\n\n  A chorus\n\n2.\nThird line\n\n### New tune: (Capo 4) C G\n\n10\nLast line';

test('chords and capo markings are left out of the words', () => {
  for (const l of ['# Capo 2', '#(Capo 3)', 'Capo 4-G', '*Capo 2*', '# D capo 2', '#Capo1', '[Capo 2]', '# Guitar can play in C but alt.  (Capo five G/C)']) assert.equal(words(l + '\nGrace'), 'Grace', l);
  assert.equal(words('A capon is a bird'), 'A capon is a bird');
  assert.doesNotMatch(words(RAW), /capo|\[/i);
  assert.match(words(RAW), /New tune/);
});

test('stanza numbers stand beside their lines', () => {
  const text = words(RAW);
  assert.deepEqual(stanzas(text).map((s) => s.label), ['1', '', '2', '', '10']);
  assert.equal(hymnText(text), ' 1  First line here\n    Second line\n\n       A chorus\n\n 2  Third line\n\n    New tune\n\n10  Last line');
  assert.equal(hymnText('No numbers\n  deep'), 'No numbers\n   deep');
  assert.equal(hymnText('3\n\nAfter a gap'), '3  After a gap');
});

test('a hymn opens in atlcs.app by its number, or by its Songbase id', () => {
  assert.equal(hymnUrl([12, 'T', '', 7]), 'https://atlcs.app/#songs/hymnal/english_hymnal/12');
  assert.equal(hymnUrl([0, 'T', '', 7]), 'https://atlcs.app/#songs/7');
  assert.equal(hymnUrl([0, 'T', '']), null);
  const [hit] = findHymns([[0, 'Title', 'one\nhidden words', 7]], 'hidden').hymns;
  assert.deepEqual(hit.slice(3), [7, 'hidden words']);
});
