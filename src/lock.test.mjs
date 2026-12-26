import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const top = mkdtempSync(join(tmpdir(), 'jot-lock-')), NOTES = join(top, 'notes'), copy = join(top, 'icloud/jot'), root = fileURLToPath(new URL('..', import.meta.url));
Object.assign(process.env, { JOT_NOTES: NOTES, JOT_CACHE: join(top, 'cache'), JOT_BACKUP: copy, JOT_QUOTES: join(top, 'none') });
mkdirSync(join(NOTES, 'home'), { recursive: true }); mkdirSync(join(top, 'icloud'));
after(() => rmSync(top, { recursive: true, force: true }));

const { byPin, hidden, hide, keyring, locked, shown, tooShort } = await import('./lock.js');
const { merge } = await import('./merge.js');
const { titleOf } = await import('./edit.js');
const { ops, erase } = await import('../lock.mjs');
const { ops: desk } = await import('../desk.mjs');
const { find, notes } = await import('../note-index.mjs');
const file = (p) => join(NOTES, p), get = (p) => readFileSync(file(p), 'utf8'), set = (p, t) => writeFileSync(file(p), t);
const git = (...a) => execFileSync('git', a, { cwd: NOTES, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const backup = () => execFileSync(join(root, 'bin/backup'), ['history']);
const PASS = 'made up for tests', SECRET = 'zebra marmalade 4711';

test('a locked note opens with its password only, whatever is in it', async () => {
  const a = keyring(), text = `Überschrift\n${SECRET} 🎵\nEph 1:7\n` + 'x'.repeat(300000);
  await a.start(PASS);
  const shut = await a.seal('My title', text);
  assert(locked(shut) && !shut.includes(SECRET) && shut.startsWith('🔒 My title\n'));
  assert.notEqual(shut, await a.seal('My title', text), 'never the same twice');
  const b = keyring();
  assert.equal(await b.open(shut), null);
  assert.equal(await b.unlock('something else', shut), false);
  assert.equal(b.ready(shut), false);
  assert.equal(await b.unlock(PASS, shut), true);
  assert.equal(await b.open(shut), text);
  const more = await b.seal('🔒 Next', 'more', shut);
  assert(more.startsWith('🔒 Next\n'));
  assert.equal(await a.open(more), 'more', 'one key for all');
  b.clear();
  assert.equal(await b.open(shut), null);
  await assert.rejects(b.seal('t', 'x', shut), /locked/);
  // changed by hand or on the way
  const at = shut.length - 40, bad = shut.slice(0, at) + (shut[at] === 'A' ? 'B' : 'A') + shut.slice(at + 1);
  await assert.rejects(a.open(bad), /damaged/);
  await assert.rejects(a.unlock(PASS, shut.replace(':600000:', ':1:')), /damaged/, 'no weak keys');
  assert.equal(await a.open('Not locked\n'), 'Not locked\n');
});

test('a PIN: digits only, a slower key, and the note says that it is one', async () => {
  const a = keyring(), b = keyring();
  await a.start('314159');
  const shut = await a.seal('T', SECRET), next = await a.seal('T', 'more', shut);
  assert(byPin(shut) && byPin(next) && shut.includes('with your PIN;') && /^jot-lock:1:3000000:/m.test(next));
  assert.equal(await b.unlock('314158', shut), false);
  assert.equal(await b.unlock('314159', shut), true);
  assert.equal(await b.open(shut), SECRET);
  const k = keyring();
  await k.start(PASS);
  const word = await k.seal('T', SECRET);
  assert(!byPin(word) && !byPin('Not locked') && word.includes('with your password;'));
  assert.match(tooShort('31415'), /PIN needs at least 6 digits/);
  assert.match(tooShort('a3141'), /6 characters/);
  assert.equal(tooShort('314159') + tooShort('abcdef'), '');
});

test('hiding is a line in the note, seen on the locked note too', async () => {
  const on = hide('Title\nI. A point\n', true);
  assert.equal(on, 'Title\nI. A point\n\nHidden: yes\n');
  assert(hidden(on) && hidden('a\n  hidden: YES \nb') && !hidden('Hidden: no') && !hidden('It was hidden: yes and no'));
  assert.equal(hide(on, true), on);
  assert.equal(hide(on, false), 'Title\nI. A point\n');
  assert.equal(hide('a\nHidden: yes\nb\n\n', false), 'a\nb\n\n');
  const k = keyring();
  await k.start(PASS);
  assert(hidden(await k.seal('T', on)) && !hidden(await k.seal('T', 'Title')));
  assert.equal(titleOf('2026-12-26-101010.md', 'Hidden: yes\nThe title').title, 'The title');
});

test('versions of a locked note are never merged as text', async () => {
  const k = keyring();
  await k.start(PASS);
  const [o, a, b] = await Promise.all(['one', 'two', 'three'].map((t) => k.seal('T', t)));
  assert.equal(merge(o, a, b), null);
  assert.equal(merge(o, a, o), a);
  assert.equal(merge('one\ntwo\n', a, 'one\ntwo\nthree\n'), null);
});

const shut = 'home/plan.md';
test('locking: note and study note, with nothing of them in the index', async () => {
  set(shut, `The plan\nSpeaker: Alex Lee\nI. ${SECRET} Eph 1:7\nFind: ${SECRET}\n`);
  set('home/plan.study.md', `# Study: The plan\nQ1: ${SECRET}?\n`);
  set('home/.plan.md.un~', SECRET);
  set('other.md', 'Another note\nEph 1:7\n');
  assert.equal((await find(NOTES, 'marmalade')).found.length, 2);
  assert.deepEqual(await ops.state({ path: shut }), { ready: false, first: true, pin: false });
  await assert.rejects(ops.unlock({ password: 'short' }), /at least/);
  assert.equal(await ops.unlock({ password: PASS }), true);
  await ops.lock({ path: 'home/plan.study.md' });
  for (const p of [shut, 'home/plan.study.md']) assert(locked(get(p)) && !get(p).includes('marmalade'));
  assert(!existsSync(file('home/.plan.md.un~')));
  assert.equal((await find(NOTES, 'marmalade')).found.length, 0);
  assert.deepEqual((await find(NOTES, 'eph 1:7')).found.map((n) => n.path), ['other.md']);
  assert.equal((await find(NOTES, 'plan')).found[0].title, '🔒 plan');
  assert((await notes(NOTES, 'about')).every((n) => n.path === 'other.md' || !n.finds));
  assert(!shown(get(shut)).includes('jot-lock'));
  await assert.rejects(ops.lock({ path: '../out.md' }), /only notes/);
  set('ideas.md', '# Ideas\n');
  await assert.rejects(ops.lock({ path: 'ideas.md' }), /ideas/);
});

test('another program has to give the same password', async () => {
  ops.close();
  assert.deepEqual(await ops.state({ path: 'other.md' }), { ready: false, first: false, pin: false });
  assert.equal(await ops.unlock({ path: 'other.md', password: 'another one' }), false);
  await assert.rejects(ops.free({ path: shut }), /locked/);
  assert.equal(await ops.unlock({ path: 'other.md', password: PASS }), true);
  assert((await ops.open({ text: get(shut) })).text.includes(SECRET));
});

test('the Mac app: edits stay encrypted, and changes of two are merged', async () => {
  ops.close();
  const none = await desk.get({ path: shut });
  assert(none.shut && !none.text.includes('jot-lock'));
  await assert.rejects(desk.put({ path: shut, base: none.rev, was: '', text: 'gone' }), /locked/);
  await desk.unlock({ path: shut, password: PASS });
  const n = await desk.get({ path: shut });
  assert(n.locked && !n.shut && n.text.includes(SECRET));
  const one = await desk.put({ path: shut, base: n.rev, was: n.text, text: n.text + 'more\n' });
  assert(locked(get(shut)));
  assert.equal(await desk.look({ path: shut, rev: one.rev }), null);
  // from the version before that
  const two = await desk.put({ path: shut, base: n.rev, was: n.text, text: 'First\n' + n.text });
  assert.equal(two.text, 'First\n' + n.text + 'more\n');
  assert.equal((await desk.get({ path: shut })).text, two.text);
  const three = await desk.put({ path: shut, base: 'old', was: undefined, text: 'something else' });
  assert(three.copy && locked(get(three.copy)), 'the copy is locked too');
  rmSync(file(three.copy));
  rmSync(file('home/plan.study.md'));
  await desk.put({ path: 'home/plan.study.md', base: null, text: 'Q1: new\n' });
  assert(locked(get('home/plan.study.md')), 'a study note of a locked note');
});

test('hidden notes are only found when asked for', async () => {
  await ops.hide({ path: 'other.md', on: true });
  set('other.study.md', 'Study words\n');
  const paths = async (q) => (await find(NOTES, q)).found.map((n) => n.path).sort();
  assert(!(await paths('')).some((p) => p.startsWith('other')));
  assert.deepEqual(await paths('eph 1:7'), []);
  assert.deepEqual(await paths('is:hidden'), ['other.md', 'other.study.md']);
  assert.deepEqual(await paths('is:hidden another'), ['other.md']);
  await ops.hide({ path: 'other.study.md', on: false });
  assert.deepEqual(await paths('another'), ['other.md']);
  await ops.hide({ path: shut, on: true });
  assert(locked(get(shut)) && hidden(get(shut)) && (await paths('is:hidden plan')).length);
  await ops.hide({ path: shut, on: false });
  assert(!hidden(get(shut)));
});

test('erasing takes the readable versions out of the history, and nothing else', async () => {
  rmSync(join(NOTES, '.git'), { recursive: true, force: true });
  await ops.free({ path: shut });
  assert(get(shut).includes(SECRET));
  rmSync(file('home/plan.study.md'));
  // a note that had the name before, one that is like it, and one with the same text
  set('first.md', 'Something quite different\nthat had another life\n'); set('keep.md', 'v1\n'); backup();
  rmSync(file('first.md')); backup();
  execFileSync('mv', [file(shut), file('first.md')]); backup();
  set('keep.md', 'v2\n'); set('like.md', get('first.md') + 'my own line\n'); backup();
  execFileSync('mv', [file('first.md'), file('two words.md')]); backup();
  set('two words.md', get('two words.md') + 'a later line\n'); backup();
  const before = git('log', '--format=%ad %s %an'), like = git('show', 'HEAD:like.md');
  await assert.rejects(erase('two words.md'), /lock it first/);
  assert.equal((await ops.lock({ path: 'two words.md' })).old, 2);
  assert(git('log', '-p', '--all').includes('a later line'));
  backup(); // the locked one
  const r = await erase('two words.md');
  assert.equal(r.erased, 2); assert.equal(r.left, 0);
  assert.equal(await ops.old({ path: 'two words.md' }), 0);
  const all = git('log', '-p', '--all');
  assert(!all.includes('a later line'));
  assert(all.includes('that had another life') && all.includes('v1') && all.includes('my own line'), 'the others stay');
  assert.equal(git('show', 'HEAD:like.md'), like);
  assert(git('log', '--format=%ad %s %an').includes(before.trim()), 'dates stay');
  assert.equal(git('status', '--porcelain'), ''); git('fsck', '--strict');
  for (const o of git('cat-file', '--batch-all-objects', '--batch-check').split('\n').filter((l) => / blob /.test(l))) assert(!git('cat-file', 'blob', o.split(' ')[0]).includes('a later line'));
  // the copy
  execFileSync('git', ['clone', '-q', join(copy, 'history.bundle'), join(top, 'back')], { stdio: 'ignore' });
  assert(!execFileSync('git', ['log', '-p', '--all'], { cwd: join(top, 'back'), encoding: 'utf8' }).includes('a later line'));
  assert(locked(readFileSync(join(copy, 'notes/two words.md'), 'utf8')));
  assert(!readdirSync(join(NOTES, '.git')).includes('jot-backup'));
});

test('Vim keeps no key: the helper answers line by line', async () => {
  const p = spawn('node', [join(root, 'lock.mjs'), 'serve'], { env: process.env, stdio: ['pipe', 'pipe', 'inherit'] }), wait = new Map();
  createInterface({ input: p.stdout }).on('line', (l) => { const [id, r] = JSON.parse(l); wait.get(id)(r); });
  let n = 0;
  const ask = (m) => new Promise((r) => { wait.set(++n, r); p.stdin.write(JSON.stringify([n, m]) + '\n'); });
  assert.deepEqual((await ask({ op: 'open', text: get('two words.md') })).value, { text: null });
  assert.equal((await ask({ op: 'unlock', password: 'no such' })).value, false);
  assert.equal((await ask({ op: 'unlock', password: PASS })).value, true);
  assert((await ask({ op: 'open', text: get('two words.md') })).value.text.includes('a later line'));
  assert.equal((await ask({ op: 'merge', base: 'a\nb', ours: 'a\nb\nc', theirs: 'x\nb', line: 2 })).value.text, 'x\nb\nc');
  assert.match((await ask({ op: 'toString' })).error, /no such/);
  p.stdin.end();
  await new Promise((r) => p.on('close', r));
});

test('the phone locks a note: its change comes first, then the old versions go', async () => {
  const { keyring } = await import('./lock.js'), { hash } = await import('../notes.mjs'), k = keyring(), port = 20000 + (process.pid + 7919) % 20000;
  set('mine.md', 'first zucchini\n'); backup(); set('mine.md', 'second zucchini\n'); backup();
  const server = spawn('node', [join(root, 'phone.mjs')], { env: { ...process.env, JOT_PHONE_TEST: '1', PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
  const sync = async (body) => (await fetch(`http://localhost:${port}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jot': '1' }, body: JSON.stringify(body) })).json();
  try {
    await new Promise((ok, no) => { server.stdout.once('data', ok); server.once('exit', () => no(new Error('the server stopped'))); });
    assert.equal(await k.unlock(PASS, get('two words.md')), true);
    let r = await sync({ ops: [{ key: 'a', op: 'erase', path: 'mine.md' }] });
    assert.match(r.ops[0].error, /lock it first/);
    const shut = await k.seal('mine', 'third zucchini\n');
    r = await sync({ changes: [{ path: 'mine.md', base: hash('second zucchini\n'), text: shut }], ops: [{ key: 'b', op: 'erase', path: 'mine.md' }] });
    assert.deepEqual([r.ops[0].error, r.results[0].rev, get('mine.md')], [undefined, hash(shut), shut]);
    assert(!git('log', '--all', '-p').includes('zucchini'));
    // an old version of it that was changed elsewhere goes beside it
    r = await sync({ changes: [{ path: 'mine.md', base: hash('second zucchini\n'), was: 'second zucchini\n', text: 'other words\n' }] });
    assert(r.results[0].copy && get('mine.md') === shut && get(r.results[0].copy) === 'other words\n');
  } finally { server.kill(); }
});
