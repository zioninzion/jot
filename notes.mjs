// Writing a note that something else may have changed meanwhile: for the phone server and the
// Mac app's own editor (desk.mjs).
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gather, isIdeas, merge } from './src/merge.js';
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
 *  When both changed the same words, both are kept (in ideas.md, every idea of both): this one goes beside it under a new name, with `who` in it.
 *  codec (lock.mjs): opens and closes locked notes; without it their text is taken as it is.
 *  Returns {path, rev}, with {sent, text} when it was merged, or {copy} for that name. */
export async function change({ path, base, was, text }, who, codec) {
  if (!isNote(path) || typeof text !== 'string') return { path, error: 'not a note' };
  const file = await read(path), shut = !!codec && await codec.needed(path, file);
  const now = shut && file !== null ? await codec.open(file) : file;
  const put = async (p, t) => { const full = shut ? await codec.seal(p, t, file) : t; await write(p, full); return hash(full); };
  const is = shut ? { locked: true } : {};
  if (now === text) return { path, rev: hash(file), ...is };
  if (now === null || hash(file) === base) return { path, rev: await put(path, text), ...is };
  // the version a locked note's editor had is not known by its text
  let merged = typeof was === 'string' && (shut || hash(was) === base) ? merge(was, now, text) : null;
  if (merged === null && isIdeas(path) && !shut) merged = gather(now, text);
  if (merged !== null) return { path, rev: merged === now ? hash(file) : await put(path, merged), sent: shut ? base : hash(text), text: merged, ...is };
  const d = new Date(), stamp = `${who} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
  for (let i = 1; ; i++) {
    const copy = path.replace(/\.md$/, ` (${stamp}${i > 1 ? ` ${i}` : ''}).md`), there = await read(copy);
    if (there === null) await put(copy, text);
    else if (shut || there !== text) continue;
    return { path, rev: hash(file), copy };
  }
}
