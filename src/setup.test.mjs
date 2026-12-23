import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { addBooks, bibleProblem, cleanPath, notesProblem, tidy } from '../setup.mjs';

test('paths typed, quoted or dragged into Terminal', () => {
  assert.equal(cleanPath(' /a/My\\ Books/x\\ \\(1\\).txt '), '/a/My Books/x (1).txt');
  assert.equal(cleanPath("'/a/My Books'"), '/a/My Books');
  assert.equal(cleanPath('~/b'), join(homedir(), 'b'));
  assert.equal(cleanPath('  '), '');
  assert.equal(tidy(join(homedir(), 'b')), '~/b');
  assert.equal(tidy('/a/b'), '/a/b');
});

test('Bible files are checked, and books are copied flat without replacing any', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'jot-setup-'));
  t.after(() => rm(dir, { recursive: true }));
  const books = join(dir, 'books'), quotes = join(dir, 'quotes');
  await mkdir(join(books, 'Vol 1'), { recursive: true });
  await mkdir(join(books, '.hidden'));
  for (const [f, s] of [['a.txt', 'new'], ['Vol 1/a.md', 'one'], ['b.pdf', ''], ['.hidden/c.txt', '']]) await writeFile(join(books, f), s);
  await mkdir(quotes);
  await writeFile(join(quotes, 'a.txt'), 'mine');
  assert.deepEqual(await addBooks(books, quotes), { added: 1, kept: 1 });
  assert.deepEqual((await readdir(quotes)).sort(), ['Vol 1, a.md', 'a.txt']);
  assert.equal(await readFile(join(quotes, 'a.txt'), 'utf8'), 'mine');
  await writeFile(join(dir, 'one.txt'), 'x');
  assert.deepEqual(await addBooks(join(dir, 'one.txt'), quotes), { added: 1, kept: 0 });

  await writeFile(join(dir, 'bible.txt'), 'Gen. 1:1 In the beginning\n1 John 1:1 That which was\n');
  assert.equal(await bibleProblem(join(dir, 'bible.txt')), '');
  assert.match(await bibleProblem(join(books, 'a.txt')), /one verse on each line/);
  assert.match(await bibleProblem(join(dir, 'none')), /cannot be read/);
  assert.match(await notesProblem(books), /GenN/);
  await writeFile(join(books, '1CoN.htm'), '');
  assert.equal(await notesProblem(books), '');
});
