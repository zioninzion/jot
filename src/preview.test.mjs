import test from 'node:test';
import assert from 'node:assert/strict';
import { inline } from './render.js';
import { searchVerseText, setLoader } from './bible.js';

test('prose punctuation crosses emphasis boundaries and preserves code and URLs', () => {
  assert.equal(inline(`"**Don't** say 'no'--yet."`), '“<strong>Don’t</strong> say ‘no’—yet.”');
  assert.equal(inline(`"'Yes,' she said."`), '“‘Yes,’ she said.”');
  assert.equal(inline('`"--"`'), '<code>&quot;--&quot;</code>');
  assert.match(inline('[a--b](https://example.org/a--b)'), /href="https:\/\/example.org\/a--b".*>a—b<\/a>/);
});

test('local phrase search keeps Bible order and indicates truncated results', async () => {
  setLoader(async () => new Response("Gen. 1:1 A man's words, here.\nGen. 1:2 More words here."));
  const result = await searchVerseText('WORDS here', 1);
  assert.equal(result.more, true);
  assert.equal(result.verses[0].ref, 'Gen. 1:1');
  assert.equal((await searchVerseText('man’s words')).verses.length, 1);
  assert.ok((await searchVerseText('missing')).error);
  assert.ok((await searchVerseText('...')).error);
});

test('highlighted verse text retains its reference and code stays literal', () => {
  assert.match(inline('==Gen. 1:1=='), /^<mark><span class="cm-ref".*<\/span><\/mark>$/);
  assert.equal(inline('`==x==`'), '<code>==x==</code>');
});
