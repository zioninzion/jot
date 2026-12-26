#!/usr/bin/env node
// Deleting, restoring and moving notes, for Vim and the phone alike. A deleted note and its study
// note go to .trash/WHEN/ in the notes folder, under the path they had, and are removed for
// good after 30 days ($JOT_TRASH_DAYS).
//   trash.mjs put NOTE.md | list | restore ID | remove ID... | purge
import { access, mkdir, readdir, readFile, realpath, rename, rm, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NOTES = resolve(process.env.JOT_NOTES || join(homedir(), 'jot-notes'));
const TRASH = join(NOTES, '.trash');
export const DAYS = +process.env.JOT_TRASH_DAYS || 30;
const ID = /^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)(\d\d)(?:-\d+)?$/;
const pad = (n) => String(n).padStart(2, '0');

export const isNote = (p) => typeof p === 'string' && p.length < 400 && p.endsWith('.md') && !/[\\\0-\x1f]/.test(p) && p.split('/').every((s) => s && !s.startsWith('.'));
const there = (f) => access(f).then(() => true, () => false);
/** Follows links, so that none leads out of the notes folder */
export async function inside(p) {
  const file = join(NOTES, p), dir = await realpath(dirname(file)).catch(() => null), top = await realpath(NOTES);
  return !!dir && (dir + sep).startsWith(top + sep) && (await realpath(file).catch(() => join(dir, basename(file)))).startsWith(top + sep);
}
async function check(p) {
  if (!isNote(p)) throw new Error('not a note name: ' + p);
  if (await there(dirname(join(NOTES, p))) && !await inside(p)) throw new Error('outside the notes folder: ' + p);
}
const studyOf = (p) => (p.endsWith('.study.md') ? null : p.replace(/\.md$/, '.study.md'));
export const undoOf = (f) => join(dirname(f), `.${basename(f)}.un~`); // Vim's undo history

async function carry(from, to) {
  await mkdir(dirname(to), { recursive: true });
  await rename(from, to);
  await rename(undoOf(from), undoOf(to)).catch(() => {});
}
/** The note and, with a message note, its study note */
async function both(p) {
  const out = [];
  for (const x of [p, studyOf(p)]) if (x && await there(join(NOTES, x))) out.push(x);
  return out;
}

export async function put(p, now = new Date()) {
  await check(p);
  const all = await both(p);
  if (!all.length) return null;
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  await mkdir(TRASH, { recursive: true });
  let id = stamp;
  for (let i = 2; ; i++) {
    try { await mkdir(join(TRASH, id)); break; } catch (e) { if (e.code !== 'EEXIST') throw e; id = `${stamp}-${i}`; }
  }
  for (const x of all) await carry(join(NOTES, x), join(TRASH, id, x));
  return id;
}

const deleted = (id) => { const [, y, m, d, H, M, S] = ID.exec(id).map(Number); return new Date(y, m - 1, d, H, M, S); };
const ids = async () => (await readdir(TRASH, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && ID.test(e.name)).map((e) => e.name).sort().reverse();
const inTrash = async (id) => (await readdir(join(TRASH, id), { recursive: true })).filter(isNote).sort((a, b) => a.endsWith('.study.md') - b.endsWith('.study.md'));

/** Newest first: [{id, path, text, study: true if its study note is there too, left: days}] */
export async function list() {
  const out = [];
  for (const id of await ids()) {
    const [path, ...more] = await inTrash(id);
    if (!path) continue;
    out.push({ id, path, text: await readFile(join(TRASH, id, path), 'utf8'), study: more.length > 0, left: Math.max(0, Math.ceil(DAYS - (Date.now() - deleted(id)) / 864e5)) });
  }
  return out;
}

/** Puts it back where it was, or beside a note that has taken its place. Returns its path. */
export async function restore(id) {
  if (!ID.test(id)) throw new Error('no such note in the trash');
  const all = await inTrash(id).catch(() => []);
  if (!all.length) return null;
  let to;
  for (let i = 0; ; i++) {
    to = (p) => (i ? p.replace(/(\.study)?\.md$/, (m) => ` (restored${i > 1 ? ` ${i}` : ''})${m}`) : p);
    let free = true;
    for (const p of all) if (await there(join(NOTES, to(p)))) free = false;
    if (free) break;
  }
  for (const p of all) { await check(to(p)); await carry(join(TRASH, id, p), join(NOTES, to(p))); }
  await rm(join(TRASH, id), { recursive: true, force: true });
  return to(all[0]);
}

/** For good */
export async function remove(id) {
  if (ID.test(id)) await rm(join(TRASH, id), { recursive: true, force: true });
}
export async function purge() {
  let n = 0;
  for (const id of await ids()) if (Date.now() - deleted(id) > DAYS * 864e5) { await remove(id); n++; }
  await rmdir(TRASH).catch(() => {}); // only when empty
  return n;
}

export const isDir = (d) => isNote(d + '/x.md');
export async function dirs() {
  return (await readdir(NOTES, { recursive: true, withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => relative(NOTES, join(e.parentPath, e.name))).filter(isDir);
}
/** Removes a folder that has nothing in it but Finder's own file */
export async function removeDir(d) {
  if (!isDir(d) || !await inside(d)) throw new Error('not a folder: ' + d);
  const dir = join(NOTES, d), all = await readdir(dir).catch(() => null);
  if (!all) return;
  if (all.some((f) => f !== '.DS_Store')) throw new Error(`${d} is not empty on the Mac`);
  await rm(join(dir, '.DS_Store'), { force: true });
  await rmdir(dir);
}

/** Makes a folder, and the ones it is in */
export async function makeDir(d) {
  if (!isDir(d)) throw new Error('not a folder name: ' + d);
  const parts = d.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const p = parts.slice(0, i).join('/');
    if (!await inside(p)) throw new Error('outside the notes folder: ' + p);
    await mkdir(join(NOTES, p)).catch((e) => { if (e.code !== 'EEXIST') throw e; });
  }
}
/** Moves or renames a folder with all that is in it. Returns false if it is not there. */
export async function moveDir(from, to) {
  if (!isDir(from) || !isDir(to) || (to + '/').startsWith(from + '/') && to !== from) throw new Error('not a folder name: ' + to);
  if (from === to || !await there(join(NOTES, from))) return false;
  if (!await inside(from)) throw new Error('outside the notes folder: ' + from);
  // on a Mac, campus and Campus are the same folder
  if (await there(join(NOTES, to)) && from.toLowerCase() !== to.toLowerCase()) throw new Error(`there is already a folder called ${to}`);
  // Vim would go on writing to the old place
  if ((await readdir(join(NOTES, from), { recursive: true })).some((f) => /^\..+\.sw[a-p]$/.test(basename(f)))) throw new Error(`a note in ${from} is open in Vim on the Mac; close it there first`);
  if (dirname(to) !== '.') await makeDir(dirname(to));
  if (!await inside(to)) throw new Error('outside the notes folder: ' + to);
  await rename(join(NOTES, from), join(NOTES, to));
  return true;
}

/** Moves a note, with its study note. Returns false if it is not there. */
export async function move(from, to) {
  await check(from); await check(to);
  const all = await both(from);
  if (!all.length || from === to) return false;
  const name = (p) => (p === from ? to : studyOf(to));
  for (const p of all) if (await there(join(NOTES, name(p)))) throw new Error(`there is already a note called ${name(p)}`);
  for (const p of all) {
    await mkdir(dirname(join(NOTES, name(p))), { recursive: true });
    await check(name(p));
    await carry(join(NOTES, p), join(NOTES, name(p)));
  }
  return true;
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => '') === fileURLToPath(import.meta.url)) {
  const [what, ...args] = process.argv.slice(2);
  try {
    if (what === 'put') console.log(await put(relative(await realpath(NOTES), join(await realpath(dirname(resolve(args[0]))), basename(args[0])))) || '');
    else if (what === 'list') console.log(JSON.stringify(await list()));
    else if (what === 'restore') console.log(await restore(args[0]) || '');
    else if (what === 'remove') for (const id of args) await remove(id);
    else if (what === 'purge') await purge();
    else throw new Error('put NOTE.md | list | restore ID | remove ID... | purge');
  } catch (e) { console.error(e.message); process.exit(1); }
}
