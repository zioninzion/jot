import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keeper, newName } from './desk.js';

const DESK = fileURLToPath(new URL('../desk.mjs', import.meta.url));

/** The real program on a folder of its own, asked through the page's side of it */
async function desk(fn) {
  const top = mkdtempSync(join(tmpdir(), 'jot-desk-')), dir = join(top, 'notes');
  mkdirSync(dir);
  const p = spawn(process.execPath, [DESK], { env: { ...process.env, JOT_NOTES: dir, JOT_QUOTES: join(top, 'quotes'), JOT_BACKUP: '', JOT_ABBREV: join(top, 'none') }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  let id = 0, rest = '';
  p.stdout.setEncoding('utf8').on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    for (const l of lines) if (l.startsWith('{"desk":')) { const r = JSON.parse(l); waiting.get(r.desk)(r); }
  });
  const ask = async (op, more = {}) => {
    const r = await new Promise((done) => { waiting.set(++id, done); p.stdin.write(JSON.stringify({ id, op, ...more }) + '\n'); });
    if (r.error) throw new Error(r.error);
    return r.value;
  };
  const file = (n) => join(dir, n);
  try { await fn({ ask, page: () => keeper(ask), read: (n) => readFileSync(file(n), 'utf8'), write: (n, t) => writeFileSync(file(n), t), there: (n) => existsSync(file(n)), dir, top }); }
  finally {
    p.stdin.end();
    await new Promise((done) => p.on('exit', done));
    rmSync(top, { recursive: true, force: true, maxRetries: 9, retryDelay: 100 });
  }
}

test('a note is written, read and listed as a file', () => desk(async ({ page, read }) => {
  const a = page();
  assert.deepEqual(await a.put({ id: 'campus/romans.md', text: '# Grace\nI. Faith' }), {});
  assert.equal(read('campus/romans.md'), '# Grace\nI. Faith\n');
  assert.equal((await a.get('campus/romans.md')).text, '# Grace\nI. Faith');
  assert.deepEqual((await a.all()).map((n) => n.id), ['campus/romans.md']);
  assert.deepEqual((await a.find('faith')).map((n) => [n.id, n.title, n.line, n.text]), [['campus/romans.md', 'romans', 'I. Faith', undefined]]);
  assert.deepEqual((await a.find('')).map((n) => n.id), ['campus/romans.md']);
  assert.equal(await a.get('none.md'), undefined);
}));

test('what changed elsewhere is taken in, not written over', () => desk(async ({ page, read, write }) => {
  const a = page();
  write('x.md', 'one\ntwo\nthree\n');
  await a.get('x.md');
  assert.equal(await a.look('x.md'), null);
  write('x.md', 'one\ntwo\nTHREE\n'); // as Vim or the phone would
  const got = await a.put({ id: 'x.md', text: 'ONE\ntwo\nthree' });
  assert.equal(got.theirs, 'ONE\ntwo\nTHREE');
  assert.equal(read('x.md'), 'ONE\ntwo\nTHREE\n');
  // typed on before it was taken in: still nothing of the other one is lost
  const more = await a.put({ id: 'x.md', text: 'ONE\ntwo more\nthree' });
  assert.equal(read('x.md'), 'ONE\ntwo more\nTHREE\n');
  more.accept();
  assert.deepEqual(await a.put({ id: 'x.md', text: 'ONE\ntwo more\nTHREE!' }), {});
  assert.equal(read('x.md'), 'ONE\ntwo more\nTHREE!\n');
}));

test('look finds a change and a note that is gone', () => desk(async ({ page, write, ask }) => {
  const a = page();
  write('x.md', 'one\n');
  await a.get('x.md');
  write('x.md', 'two\n');
  const got = await a.look('x.md');
  assert.deepEqual([got.was, got.theirs], ['one', 'two']);
  got.accept();
  assert.equal(await a.look('x.md'), null);
  await ask('del', { path: 'x.md' });
  assert.deepEqual(await a.look('x.md'), { gone: true });
}));

test('with the same words changed, both versions stay and the page goes on in its own', () => desk(async ({ page, read, write, dir }) => {
  const a = page();
  write('x.md', 'a\n');
  await a.get('x.md');
  write('x.md', 'a\nthe church is new now\n');
  const { copy } = await a.put({ id: 'x.md', text: 'a\nthe church is old now' });
  assert.match(copy, /^x \(other \d{4}-\d\d-\d\d \d{4}\)\.md$/);
  assert.deepEqual([read('x.md'), read(copy)], ['a\nthe church is new now\n', 'a\nthe church is old now\n']);
  await a.put({ id: copy, text: 'a\nthe church is old' });
  assert.equal(read(copy), 'a\nthe church is old\n');
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.md')).length, 2);
}));

test('saves made one right after the other do not disagree with each other', () => desk(async ({ page, read, dir }) => {
  const a = page();
  await Promise.all(['a', 'ab', 'abc'].map((text) => a.put({ id: 'x.md', text })));
  assert.equal(read('x.md'), 'abc\n');
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.md')), ['x.md']);
}));

test('deleting goes to the trash; nothing outside the folder is touched', () => desk(async ({ page, there, ask, top, dir }) => {
  const a = page();
  await a.put({ id: 'x.md', text: 'one' });
  await a.del('x.md');
  assert.equal(there('x.md'), false);
  assert.equal(readdirSync(join(dir, '.trash')).length, 1);
  await assert.rejects(ask('put', { path: '../out.md', base: null, text: 'no' }));
  assert.equal(await ask('get', { path: '../out.md' }), null);
  await assert.rejects(ask('constructor'));
  assert.equal(existsSync(join(top, 'out.md')), false);
}));

test('the words after `jot app`', () => desk(async ({ ask, write, dir }) => {
  const open = async (...args) => { const { root, ...r } = await ask('open', { args }); return r; };
  write('x.md', 'one\n');
  assert.deepEqual(await open(), {});
  assert.deepEqual(await open('ls', 'eph', '4'), { list: 'eph 4' });
  assert.deepEqual(await open('campus/romans'), { path: 'campus/romans.md' });
  assert.deepEqual(await open('last'), { path: 'x.md' });
  assert.deepEqual(await open(join(dir, 'x.md')), { path: 'x.md' });
  for (const a of ['/etc/hosts', '/tmp/x.md', 'trash', 'find', '-c', '../x']) assert.deepEqual(await open(a), { vim: true }, a);
}));

test('a quote is kept once, as gQ does it, and found', () => desk(async ({ ask, top }) => {
  for (let i = 0; i < 2; i++) await ask('addQuote', { paras: ['Grace is Christ.'], cite: 'Witness Lee, CWWL, 1965' });
  assert.equal(readFileSync(join(top, 'quotes/saved.md'), 'utf8'), 'Grace is Christ.\n— Witness Lee, CWWL, 1965\n\n');
  assert.deepEqual((await ask('quotes', { q: 'grace christ' }))[0], { paras: ['Grace is Christ.'], cite: 'Witness Lee, CWWL, 1965' });
}));

test('a new note is named as jot names it', () => assert.equal(newName(new Date(2026, 11, 5, 9, 3, 7)), '2026-12-05-090307.md'));

test('storage counts notes, history, trash and the rest, and says it shortly', async () => {
  const { storage } = await import('../storage.mjs'), { size, storageRows } = await import('./storage.js');
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'jot-storage-'));
  try {
    for (const d of ['notes/A', 'notes/.git/x', 'notes/.trash', 'copy']) mkdirSync(join(dir, d), { recursive: true });
    for (const f of ['notes/a.md', 'notes/A/b.md', 'notes/.git/x/c', 'notes/.trash/d.md', 'notes/.typing', 'copy/a.md']) writeFileSync(join(dir, f), 'x'.repeat(5000));
    const s = await storage(join(dir, 'notes'), join(dir, 'copy'));
    assert.equal(s.count, 2);
    for (const k of ['history', 'trash', 'other', 'copy']) assert.ok(s[k] >= 5000, k);
    assert.equal(s.total, s.notes + s.history + s.trash + s.other);
    assert.equal((await storage(join(dir, 'notes'), '')).copy, null);
    assert.equal(storageRows({ ...s, copy: null }).length, 5);
  } finally { rmSync(dir, { recursive: true }); }
  assert.deepEqual([0, 999, 8192, 999600, 40886272, 123456789, 2.5e9].map(size), ['0 bytes', '999 bytes', '8 KB', '1 MB', '40.9 MB', '123 MB', '2.5 GB']);
});
