import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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

test('sort: in a search: created, edited, title, either way round', async () => {
  const { nameDate, sortIn, sorted } = await import('./sort.js');
  assert.deepEqual(sortIn('sort:created grace'), { words: 'grace', by: 'created', back: false });
  assert.deepEqual(sortIn('in:x -sort:mod a b'), { words: 'in:x  a b', by: 'edited', back: true });
  assert.deepEqual(sortIn('grace sort:'), { words: 'grace', by: null, back: false });
  assert.equal(sortIn('resort:created').words, 'resort:created');
  assert.equal(nameDate('a/2026-12-26-084750.study.md'), +new Date(2026, 11, 26, 8, 47, 50));
  assert.equal(nameDate('Grace.md'), null);
  assert.deepEqual(sorted(['b 10', 'Study: b 2', 'A'], { by: 'title', back: false }, { title: (t) => t }), ['A', 'Study: b 2', 'b 10']);
  const dir = mkdtempSync(join(tmpdir(), 'jot-sort-')), git = (at, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: `${at} +0000`, GIT_AUTHOR_DATE: `${at} +0000` } });
  const run = (q) => JSON.parse(execFileSync('node', [new URL('../find-notes.mjs', import.meta.url).pathname, dir, q], { env: { ...process.env, JOT_CACHE: join(dir, '.cache') } })).notes;
  const names = (q) => run(q).map(([p]) => p.slice(dir.length + 1, -3)).join(' ');
  try {
    // created: begun as another name in the history, by its name, and only now
    writeFileSync(join(dir, 'x.md'), 'grace, and more of it\n'); git(1e9, 'init', '-q'); git(1e9, 'add', 'x.md'); git(1e9, 'commit', '-qm', 'x', '--no-gpg-sign');
    git(1.1e9, 'mv', 'x.md', 'Moved.md'); git(1.1e9, 'commit', '-qm', 'y', '--no-gpg-sign');
    writeFileSync(join(dir, '2015-01-01-080000.md'), 'About\ngrace'); writeFileSync(join(dir, 'Grace.md'), 'z');
    const now = Date.now() / 1000;
    [['Moved', 1], ['2015-01-01-080000', 3], ['Grace', 2]].forEach(([n, ago]) => utimesSync(join(dir, n + '.md'), now + 100 - ago, now + 100 - ago));
    assert.equal(names('sort:created'), 'Grace 2015-01-01-080000 Moved');
    assert.equal(run('sort:created')[2][3], 1e9);
    assert.equal(names('-sort:created grace'), 'Moved 2015-01-01-080000 Grace');
    assert.equal(names('sort:edited grace'), 'Moved Grace 2015-01-01-080000');
    assert.equal(names('sort:title'), '2015-01-01-080000 Grace Moved');
    assert.equal(names('grace').split(' ')[0], 'Grace');
  } finally { rmSync(dir, { recursive: true }); }
});

test('sort:opened: from every Mac, moved notes and typing; what was never opened comes last', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jot-opened-'));
  const names = (q) => JSON.parse(execFileSync('node', [new URL('../find-notes.mjs', import.meta.url).pathname, dir, q], { env: { ...process.env, JOT_CACHE: join(dir, '.cache') } })).notes.map(([p, , , t]) => `${p.slice(dir.length + 1, -3)} ${t}`).join(', ');
  try {
    for (const n of ['a', 'b', 'c', 'never', 'typed']) writeFileSync(join(dir, n + '.md'), 'grace');
    writeFileSync(join(dir, '.opened-One'), '100\ta.md\n300\told.md\n150\ta.md\nbroken\n');
    writeFileSync(join(dir, '.opened-Two'), '200\tb.md\n400\tc.md\told.md\n');
    writeFileSync(join(dir, '.typing'), '240\t250\t5.0\t9\t\ttyped.md\t9\t0\n');
    assert.equal(names('sort:opened grace'), 'c 300, typed 250, b 200, a 150, never 0');
    assert.equal(names('-sort:opened'), 'a 150, b 200, typed 250, c 300, never 0');
    // the program's own list: opened, moved, and made shorter without a change to what it says
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      const o = await import(${JSON.stringify(new URL('../opened.mjs', import.meta.url).href)}), assert = (await import('node:assert/strict')).default;
      await o.record({ 'never.md': 500000, '../x.md': 1000 }); await o.moved((p) => (p === 'never.md' ? 'b.md' : p));
      const now = await o.opened(); assert.equal(now['b.md'], 500000); assert(!('never.md' in now) && !('../x.md' in now));
      for (let i = 0; i < 60; i++) await o.record(Object.fromEntries(Array.from({ length: 100 }, (_, n) => ['n' + n + '.md', (1000 + i) * 1000])));
      const full = await o.opened(); assert.deepEqual(await o.opened(), full); assert.equal(full['n5.md'], 1059000); assert.equal(full['b.md'], 500000);`], { env: { ...process.env, JOT_NOTES: dir } });
    const mine = readdirSync(dir).find((f) => f.startsWith('.opened-') && !/One|Two/.test(f));
    assert(readFileSync(join(dir, mine), 'utf8').split('\n').length < 110);
  } finally { rmSync(dir, { recursive: true }); }
});
