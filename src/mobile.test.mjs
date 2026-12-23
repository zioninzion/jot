import test from 'node:test';
import assert from 'node:assert/strict';
import { lineEnd, quoteMatches } from './mobile.js';
import { page, plain } from './formatted.js';

test('phone paragraph positions use textarea offsets and include empty lines', () => {
  const value = 'One\n\n🌱 Two\nThree';
  assert.equal(value.slice(0, lineEnd(value,3)), 'One\n\n🌱 Two');
  assert.equal(lineEnd(value,2), 4);
});

test('offline quote filters preserve paragraphs and source', () => {
  const rows = [
    { cite: 'Witness Lee, Life-study', paras: ['One passage', 'Second line'] },
    { cite: 'Watchman Nee', paras: ['A passage'] },
  ];
  assert.equal(quoteMatches(rows,'NEE passage').length,1);
  assert.deepEqual(quoteMatches(rows,'ls passage line')[0].value, [...rows[0].paras, '— ' + rows[0].cite]);
  assert.equal(quoteMatches(rows,'passage',1).length,1);
});

test('formatted and plain sharing agree on highlight text', () => {
  const lines = ['# Heading', 'I. One', '< ==Important== text'];
  assert.match(page(lines), /<mark>Important<\/mark> text/);
  assert.equal(plain(lines), 'Heading\nI. One\nImportant text\n');
});
