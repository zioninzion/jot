// Writing a note that something else may have changed meanwhile: for the phone server and the
// Mac app's own editor (desk.mjs).
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { merge } from './src/merge.js';
import { NOTES, inside, isNote } from './trash.mjs';

export const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);
const pad = (n) => String(n).padStart(2, '0');

export const read = (p) => readFile(join(NOTES, p), 'utf8').catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
export async function write(p, text) {
  if (!isNote(p)) throw new Error('not a note name: ' + p);
  const file = join(NOTES, p);
  await mkdir(dirname(file), { recursive: true });
  if (!await inside(p)) throw new Error('outside the notes folder: ' + p);
  const temp = join(dirname(file), `.phone-${process.pid}.swx`); // a name the backup skips
  await writeFile(temp, text);
  await rename(temp, file);
}

/** One edit, on top of the version its editor had (base; null = new note).
 *  If the note changed here too, the changes of both go into it (was: the text of the version the editor had).
 *  When both changed the same words, both are kept: this one goes beside it under a new name, with `who` in it.
 *  Returns {path, rev}, with {sent, text} when it was merged, or {copy} for that name. */
export async function change({ path, base, was, text }, who) {
  if (!isNote(path) || typeof text !== 'string') return { path, error: 'not a note' };
  const now = await read(path);
  if (now === text) return { path, rev: hash(text) };
  if (now === null || hash(now) === base) { await write(path, text); return { path, rev: hash(text) }; }
  const merged = typeof was === 'string' && hash(was) === base ? merge(was, now, text) : null;
  if (merged !== null) {
    if (merged !== now) await write(path, merged);
    return { path, rev: hash(merged), sent: hash(text), text: merged };
  }
  const d = new Date(), stamp = `${who} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
  for (let i = 1; ; i++) {
    const copy = path.replace(/\.md$/, ` (${stamp}${i > 1 ? ` ${i}` : ''}).md`), there = await read(copy);
    if (there === null) await write(copy, text);
    else if (there !== text) continue;
    return { path, rev: hash(now), copy };
  }
}
