#!/usr/bin/env node
// Locking notes with a password (src/lock.js), for Vim and the Mac app, and erasing what can still be read of a
// locked note in its version history.
//   lock.mjs serve        for Vim: one [number, {op, ...}] per line on stdin, one [number, answer] on stdout.
//                         It holds the key while notes are unlocked, so that Vim and the disk never have it
//   lock.mjs erase NOTE   `jot erase NOTE`
import { execFile, spawn } from 'node:child_process';
import { mkdir, open as openFile, readFile, readdir, realpath, rm, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { byPin, hide, keyring, locked, tooShort } from './src/lock.js';
import { merge } from './src/merge.js';
import { titleOf } from './src/edit.js';
import { NOTES, inside, isNote, list as trashList, remove as trashRemove, undoOf } from './trash.mjs';
import { read, write } from './notes.mjs';

export const ring = keyring();
const messageOf = (p) => p.replace(/\.study\.md$/, '.md');
const studyOf = (p) => messageOf(p).replace(/\.md$/, '.study.md');
/** A note is locked, hidden and erased together with its study note */
const both = async (p) => { const out = []; for (const x of [messageOf(p), studyOf(p)]) if (await read(x) !== null) out.push([x, await read(x)]); return out; };
const check = async (p) => { if (!isNote(p) || !await inside(p)) throw new Error('only notes in the jot folder can be locked'); };

const seal = (path, text, was) => ring.seal(titleOf(path, text).title, text, was);

/** The start of some locked note, whole: the password is tried on it. null when there is none */
async function sample() {
  for (const p of await readdir(NOTES, { recursive: true })) {
    if (!isNote(p)) continue;
    const f = await openFile(join(NOTES, p)).catch(() => null);
    if (!f) continue;
    try {
      const { buffer, bytesRead } = await f.read(Buffer.alloc(2000), 0, 2000, 0);
      if (!locked(buffer.toString('utf8', 0, bytesRead))) continue;
    } catch { continue; } finally { await f.close(); }
    const text = await read(p);
    if (text !== null && locked(text)) return text;
  }
  return null;
}

/** What the text of a note is encrypted and decrypted with, for change() in notes.mjs */
export const codec = {
  /** Must this note be written locked: it is, or it is the study note of one that is */
  async needed(path, now) {
    if (now !== null) return locked(now);
    const message = messageOf(path) !== path && await read(messageOf(path));
    return !!message && locked(message);
  },
  async open(text) {
    const got = await ring.open(text);
    if (got === null) throw new Error('this note is locked; unlock it first');
    return got;
  },
  seal,
};

export const ops = {
  /** ready: no password is needed for this note, or to lock one; first: there is no password yet; pin: it is a PIN */
  async state({ path, text }) {
    const now = text || (path && isNote(path) ? await read(path) : null);
    if (now !== null && locked(now)) return { ready: ring.ready(now), first: false, pin: byPin(now) };
    if (ring.ready()) return { ready: true, first: false };
    const some = await sample();
    return { ready: false, first: some === null, pin: some !== null && byPin(some) };
  },
  /** true, or false when it is not the password */
  async unlock({ path, text, password }) {
    const now = text || (path && isNote(path) ? await read(path) : null), on = now !== null && locked(now) ? now : await sample();
    if (on !== null) return ring.unlock(String(password), on);
    if (tooShort(String(password))) throw new Error(tooShort(String(password)));
    await ring.start(String(password));
    return true;
  },
  close: () => { ring.clear(); return true; },
  open: async ({ text }) => ({ text: await ring.open(text) }),
  seal: async ({ path, text, was }) => ({ text: await seal(path, text, was) }),
  merge: ({ base, ours, theirs, line = 0 }) => mergeText(base, ours, theirs, line),
  /** Locks a note and its study note; {old: how many earlier versions can still be read} */
  async lock({ path }) {
    await check(path);
    if (messageOf(path) === 'ideas.md') throw new Error('ideas.md cannot be locked: jot idea and the phone add to it');
    const all = await both(path);
    if (!all.length) throw new Error('save the note first');
    for (const [p, text] of all) {
      if (!locked(text)) await write(p, await seal(p, text));
      await rm(undoOf(join(NOTES, p)), { force: true }); // Vim's undo history has the text in it
    }
    return { old: await old(path) };
  },
  /** Takes the lock off for good */
  async free({ path }) {
    await check(path);
    const all = await Promise.all((await both(path)).map(async ([p, text]) => [p, text, await codec.open(text)]));
    for (const [p, text, plain] of all) if (plain !== text) await write(p, plain);
    return true;
  },
  /** Hides a note, or shows it again; answers what it is now */
  async hide({ path, on }) {
    await check(path);
    const p = await read(messageOf(path)) === null ? path : messageOf(path), now = await read(p);
    if (now === null) throw new Error('save the note first');
    const text = await codec.open(now), next = hide(text, on);
    if (next !== text) await write(p, locked(now) ? await seal(p, next, now) : next);
    return on;
  },
  old: ({ path }) => old(path),
  erase: async ({ path }) => { const r = await erase(path); return { ...r, said: said(r) }; },
};

async function mergeText(base, ours, theirs, line) {
  const { follow } = await import('./src/merge.js'), text = merge(base, ours, theirs);
  return text === null ? null : { text, line: follow(ours, text, line) };
}

/* ── what can still be read of it ── */
const run = (args, { input, env } = {}) => new Promise((res, rej) => {
  const p = execFile('git', args, { cwd: NOTES, maxBuffer: 1 << 28, encoding: 'buffer', env: { ...process.env, ...env } }, (e, out) => (e ? rej(e) : res(out)));
  p.stdin.on('error', () => {});
  p.stdin.end(input);
});
const git = async (...args) => (await run(args)).toString('utf8').trim();
/** Is there a version history that is jot's own, not that of a folder around the notes */
const hasHistory = async () => !!await stat(join(NOTES, '.git')).catch(() => null) && await git('rev-parse', '--verify', '-q', 'HEAD').then(() => true, () => false);

/** The versions of this note in the history that are not locked: [{name: it had then, blob}]. It is followed through
 *  renames, but not into another note that was only like it, and not into one that had its name before */
async function readable(path) {
  if (!await hasHistory()) return [];
  const log = (await run(['log', '--raw', '-z', '--no-abbrev', '-M90%', '--format=%x01'])).toString('utf8').split('\0');
  const seen = new Map();
  let name = path;
  for (let i = 0; i < log.length; i++) {
    const m = /:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) ([A-Z])\d*$/.exec(log[i]);
    if (!m) continue;
    const [, before, after, what] = m, from = log[++i], to = what === 'R' || what === 'C' ? log[++i] : from;
    if (to !== name) continue;
    for (const blob of what === 'R' ? [after] : [after, before]) if (!/^0+$/.test(blob)) seen.set(`${name}\0${blob}`, { name, blob });
    if (what === 'R') { name = from; seen.set(`${name}\0${before}`, { name, blob: before }); }
    else if (what === 'A') break;
  }
  const out = [];
  for (const v of seen.values()) if (!locked((await run(['cat-file', 'blob', v.blob])).toString('utf8'))) out.push(v);
  return out;
}
/** Copies in jot's trash that are of this note: Syncthing's, which merge.mjs put there */
const COPY = /\.sync-conflict-\d{8}-\d{6}(?:-[A-Z0-9]+)?(?=\.md$)/;
const copies = async (p) => (await trashList()).filter((t) => COPY.test(t.path) && t.path.replace(COPY, '') === p && !locked(t.text));

const distinct = (list) => new Set(list.map((v) => v.blob)).size; // the same text under two names is one version
async function old(path) {
  let n = 0;
  for (const [p] of await both(path)) n += distinct(await readable(p)) + (await copies(p)).length;
  return n;
}

/** Takes the readable versions of a locked note out of the history of this Mac, for good, and makes the copy in iCloud
 *  again. Every commit from the first that had one is written anew without it; the rest of each stays.
 *  copy: false leaves iCloud to the next backup: macOS keeps the phone's server, a background job, out of it.
 *  {erased, left: how many are still there, as text that another note has too} */
export async function erase(path, { copy = true } = {}) {
  await check(path);
  const all = await both(path);
  if (!all.length || all.some(([, text]) => !locked(text))) throw new Error('only the old versions of a locked note can be erased; lock it first');
  await backup('history'); // what git has staged is now the locked note
  const release = await hold();
  let gone = [], left = 0, trashed = 0;
  try {
    for (const [p] of all) {
      gone.push(...await readable(p));
      for (const t of await copies(p)) { await trashRemove(t.id); trashed++; }
    }
    if (gone.length) {
      await rewrite(gone);
      await git('reflog', 'expire', '--expire=now', '--expire-unreachable=now', '--all');
      await git('gc', '-q', '--prune=now');
      for (const blob of new Set(gone.map((g) => g.blob))) left += await git('cat-file', '-e', blob).then(() => 1, () => 0);
    }
  } finally { await release(); }
  if (copy) await backup();
  return { erased: distinct(gone) + trashed, left };
}

const backup = (...args) => new Promise((res) => {
  spawn(fileURLToPath(new URL('bin/backup', import.meta.url)), args, { stdio: 'ignore', env: { ...process.env, JOT_NOTES: NOTES } }).on('error', res).on('close', res);
});
/** The lock bin/backup takes, so that it adds nothing meanwhile */
async function hold() {
  const dir = join(NOTES, '.git/jot-backup');
  for (let i = 0; ; i++) {
    try { await mkdir(dir); return () => rmdir(dir).catch(() => {}); } catch (e) { if (e.code !== 'EEXIST' || i > 100) throw new Error('a backup is running; try again in a minute'); }
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function rewrite(gone) {
  const refs = (await git('for-each-ref', '--format=%(refname)')).split('\n').filter(Boolean), head = await git('symbolic-ref', '-q', 'HEAD').catch(() => '');
  if (refs.length !== 1 || refs[0] !== head) throw new Error('the history of the notes has more than its one branch, so nothing was erased');
  const bad = new Set(gone.map((g) => `${g.blob} ${g.name}`)), names = [...new Set(gone.map((g) => g.name))];
  const index = join(tmpdir(), `jot-erase-${process.pid}`), env = { GIT_INDEX_FILE: index }, now = new Map(); // commit -> the one in its place
  const tip = await git('rev-parse', 'HEAD');
  try {
    for (const row of (await git('rev-list', '--topo-order', '--reverse', '--parents', 'HEAD')).split('\n')) {
      const [id, ...parents] = row.split(' ');
      const has = (await run(['ls-tree', '-z', '--full-tree', id, '--', ...names.map((n) => n)], { env: { GIT_LITERAL_PATHSPECS: '1' } })).toString('utf8').split('\0')
        .map((l) => /^\d+ blob ([0-9a-f]+)\t([^]+)$/.exec(l)).filter((m) => m && bad.has(`${m[1]} ${m[2]}`)).map((m) => m[2]);
      if (!has.length && parents.every((p) => !now.has(p))) continue;
      let tree = `${id}^{tree}`;
      if (has.length) {
        await run(['read-tree', id], { env });
        await run(['update-index', '-z', '--index-info'], { env, input: has.map((n) => `0 ${'0'.repeat(40)}\t${n}\0`).join('') });
        tree = (await run(['write-tree'], { env })).toString().trim();
      } else tree = await git('rev-parse', tree);
      const [an, ae, ad, cn, ce, cd] = (await git('show', '-s', '--date=raw', '--format=%an%n%ae%n%ad%n%cn%n%ce%n%cd', id)).split('\n');
      const made = await run(['commit-tree', tree, ...parents.flatMap((p) => ['-p', now.get(p) || p])], {
        input: (await git('show', '-s', '--format=%B', id)) + '\n',
        env: { GIT_AUTHOR_NAME: an, GIT_AUTHOR_EMAIL: ae, GIT_AUTHOR_DATE: ad, GIT_COMMITTER_NAME: cn, GIT_COMMITTER_EMAIL: ce, GIT_COMMITTER_DATE: cd },
      });
      now.set(id, made.toString().trim());
    }
    if (now.has(tip)) await git('update-ref', head, now.get(tip), tip);
  } finally { await rm(index, { force: true }); }
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => '') === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'serve') {
    let last = Promise.resolve();
    createInterface({ input: process.stdin }).on('line', (l) => {
      let id, m;
      try { [id, m] = JSON.parse(l); } catch { return; }
      last = last.then(async () => {
        let r;
        try { if (!Object.hasOwn(ops, m.op)) throw new Error('no such thing: ' + m.op); r = { value: await ops[m.op](m) ?? 0 }; } catch (e) { r = { error: e.message }; }
        process.stdout.write(JSON.stringify([id, r]) + '\n');
      });
    }).on('close', () => last.then(() => process.exit(0)));
  } else if (process.argv[2] === 'erase' && process.argv[3]) {
    const path = process.argv[3].replace(/(\.md)?$/, '.md');
    try {
      const n = await old(path);
      if (!n) { console.log(`jot: no readable old versions of ${basename(path, '.md')} on this Mac`); process.exit(0); }
      process.stdout.write(`Erase ${n} readable old version${n === 1 ? '' : 's'} of "${path.slice(0, -3)}" from the history on this Mac and the iCloud copy? This cannot be undone. (y/n) `);
      const answer = await new Promise((r) => { const i = createInterface({ input: process.stdin }); i.once('line', (l) => { r(l); i.close(); }).once('close', () => r('')); });
      if (!/^y/i.test(answer.trim())) { console.log('jot: nothing erased'); process.exit(0); }
      console.log('jot: ' + said(await erase(path)));
    } catch (e) { console.error('jot: ' + e.message); process.exit(1); }
  } else { console.error('lock.mjs serve | erase NOTE'); process.exit(1); }
}
export function said({ erased, left }) {
  return `${erased} old version${erased === 1 ? '' : 's'} erased${left ? `, but the same text is still in ${left === 1 ? 'one version' : `${left} versions`} of another note` : ''}`;
}
