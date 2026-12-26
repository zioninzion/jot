import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bestLine, plain, prepare, rank } from './rank.js';
import { findHymns } from '../hymn-search.mjs';
import { searchLibrary } from '../library.mjs';
import { quoteMatches } from './mobile.js';

const order = (q, docs, inside = true) => rank(Object.keys(docs), q, (k) => prepare(...docs[k]), inside).map((r) => r.item).join(' ');

test('the title comes first, then the exact words, one line, anywhere, inside other words', () => {
  assert.equal(order('grace life', {
    inside: ['', 'disgraceful wildlife'], anywhere: ['', 'life\nand grace'], line: ['', 'life and grace'], phrase: ['', 'the grace life here'],
    titleWords: ['Life by grace', ''], titleHas: ['The grace life', ''], titleStarts: ['Grace life today', ''], title: ['Grace, Life!', ''], none: ['Grace', 'only'],
  }), 'title titleStarts titleHas titleWords phrase line anywhere inside');
});

test('a repeated word: those that have it as many times come first', () => {
  assert.equal(order('holy holy holy', { once: ['', 'a holy day'], twice: ['', 'holy, and holy'], apart: ['', 'holy is holy\nholy'], line: ['', 'holy is holy, is holy'], phrase: ['', 'Holy, holy, holy!'] }), 'phrase line apart twice once');
  // the same title in the file name, the heading and the text is one "holy"
  assert.equal(order('holy holy', { once: [['Holy', 'x/Holy', 'Holy'], '# Holy'], twice: ['', 'holy\nholy'] }), 'twice once');
});

test('whole words before beginnings, more often first, else the order they came in', () => {
  assert.equal(order('grac', { a: ['', 'gracious'], b: ['', 'the grac'] }), 'b a');
  assert.equal(order('grace', { gracefulTitle: ['Graceful', ''], graceTitle: ['Grace now', ''] }), 'graceTitle gracefulTitle');
  assert.equal(order('grace', { one: ['', 'a grace'], two: ['', 'the grace'], many: ['', 'a grace grace grace grace'] }), 'many one two');
  assert.equal(order('race', { grace: ['', 'grace'] }, false), '');
  assert.equal(order('...', { a: ['', 'text'] }, false), '');
});

test('accents, apostrophes and punctuation do not matter; other alphabets are kept', () => {
  assert.equal(plain('Señor’s  “Life”—now'), 'senors life now');
  assert.equal(plain('은혜, Χριστός'), '은혜 χριστος');
  assert.equal(bestLine('grace life', ['grace', 'life of grace', 'the grace life', '']), 2);
  assert.equal(bestLine('zzz', ['grace']), -1);
});

test('hymns: the title, then the words with the line that has them', () => {
  const list = [[1, 'Other', 'Holy\nHoly, holy, holy'], [2, 'Holy, holy, holy', ''], [3, 'Holy one', 'x']];
  assert.deepEqual(findHymns(list, 'holy holy holy').hymns.map((h) => [h[0], h[4]]), [[2, undefined], [1, 'Holy, holy, holy'], [3, '']]);
});

test('quotes: your own, then the footnotes, each best first', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jot-rank-'));
  try {
    mkdirSync(join(dir, 'dist/notes'), { recursive: true });
    writeFileSync(join(dir, 'dist/notes/0.json'), JSON.stringify({ '1:1': [['1', 'God', ['the divine life here']]] }));
    writeFileSync(join(dir, 'q.txt'), 'life that is divine\n— Witness Lee, A\n\nthe divine life too\n— Watchman Nee, B\n');
    const found = await searchLibrary('divine life', dir, join(dir, 'dist'));
    assert.deepEqual(found.map((q) => q.cite), ['Watchman Nee, B', 'Witness Lee, A', 'Witness Lee, Gen. 1:1, note 1']);
    assert.deepEqual((await searchLibrary('nee divine life', dir, join(dir, 'dist'))).map((q) => q.cite), ['Watchman Nee, B']);
  } finally { rmSync(dir, { recursive: true }); }
  const rows = [{ cite: 'A', paras: ['life divine'] }, { cite: 'B', paras: ['divine life'] }];
  assert.deepEqual(quoteMatches(rows, 'divine life').map((m) => m.more), ['B', 'A']);
});

test('notes in Vim: best first with the line, equal ones newest first; a verse finds its lines', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jot-rank-'));
  try {
    for (const [name, text, age] of [['Grace.md', 'nothing', 9], ['old.md', 'x\nby grace', 5], ['new.md', 'by grace', 1], ['none.md', 'Eph. 4:4', 0]]) {
      writeFileSync(join(dir, name), text);
      utimesSync(join(dir, name), 1e9 - age, 1e9 - age);
    }
    const find = (q) => { const r = JSON.parse(execFileSync('node', [new URL('../find-notes.mjs', import.meta.url).pathname, dir, q])); return [r.verse, ...r.notes.map(([p, at]) => [p.slice(dir.length + 1), ...at])]; };
    assert.deepEqual(find('grace'), [false, ['Grace.md'], ['new.md', 1], ['old.md', 2]]);
    assert.deepEqual(find('eph 4'), [true, ['none.md', 1]]);
  } finally { rmSync(dir, { recursive: true }); }
});

test('the notes index: only changed notes are read again; in:FOLDER; Find: lines', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jot-index-')), cache = mkdtempSync(join(tmpdir(), 'jot-cache-'));
  const run = (q) => JSON.parse(execFileSync('node', [new URL('../find-notes.mjs', import.meta.url).pathname, dir, q], { env: { ...process.env, JOT_CACHE: cache } }));
  const names = (q) => run(q).notes.map(([p]) => p.slice(dir.length + 1)).join(' ');
  try {
    mkdirSync(join(dir, 'Classes/Term 1'), { recursive: true });
    const put = (name, text, at) => { writeFileSync(join(dir, name), text); utimesSync(join(dir, name), at, at); };
    put('Classes/Term 1/a.md', 'Speaker: RK\nthe grace of God, Eph. 4:4\n' + 'more words here\n'.repeat(1e5), 1e9); // long enough to be kept
    put('b.md', 'grace\nFind: some grace', 1e9 + 5);
    assert.equal(names('grace'), 'b.md Classes/Term 1/a.md');
    assert.ok(readdirSync(cache).some((f) => f.endsWith('-words.json')));
    assert.deepEqual(run('eph 4').notes, [[join(dir, 'Classes/Term 1/a.md'), [2], 'a · RK']]);
    assert.equal(names(''), 'b.md Classes/Term 1/a.md');
    assert.equal(names('in:term-1 grace'), 'Classes/Term 1/a.md');
    assert.equal(names('-in:classes grace'), 'b.md');
    assert.equal(names('in:classes'), 'Classes/Term 1/a.md');
    assert.deepEqual(run('--finds').notes, [join(dir, 'b.md')]);
    // changed, new and deleted since the index was kept
    put('Classes/Term 1/a.md', 'nothing', 1e9 + 9); put('c.md', 'Grace', 1e9 + 1); rmSync(join(dir, 'b.md'));
    assert.equal(names('grace'), 'c.md');
    assert.equal(names('eph 4'), '');
    // an index that is broken is made again
    for (const f of readdirSync(cache)) writeFileSync(join(cache, f), '{');
    assert.equal(names('grace'), 'c.md');
  } finally { rmSync(dir, { recursive: true }); rmSync(cache, { recursive: true }); }
});
