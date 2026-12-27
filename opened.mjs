// When each note was last opened, on any device. Each Mac has a list of its own in the notes folder, .opened-MAC, so
// that syncing never has two versions of one: a line "epoch seconds, path" each time a note is opened (s:NoteOpened in
// vim/plugin/jot.vim writes the same), and "epoch seconds, new path, old path" when one is moved. What the phone
// opened goes into the list of the Mac it syncs with. Typing in a note counts too (.typing), also from before there
// were these lists.
import { appendFile, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { NOTES, isNote } from './trash.mjs';

const MINE = `.opened-${hostname().replace(/\..*|[^A-Za-z0-9-]/g, '')}`; // as s:Mac()
const MOST = 5000; // lines, before those that no longer matter are taken out
const text = (dir, f) => readFile(join(dir, f), 'utf8').catch(() => '');
const rows = (s) => s.split('\n').map((l) => l.split('\t')).filter((f) => +f[0] > 0 && f[1]);

/** {path: epoch milliseconds} */
export async function opened(dir = NOTES) {
  const lists = (await readdir(dir)).filter((f) => /^\.opened-[A-Za-z0-9-]+$/.test(f)), out = new Map(), all = [];
  for (const f of lists) {
    const got = await text(dir, f), own = rows(got);
    all.push(...own);
    if (f === MINE && own.length > MOST) {
      const last = new Map(own.filter((r) => !r[2]).map((r) => [r[1], r])), less = own.filter((r) => r[2] || last.get(r[1]) === r);
      // not when a note was opened just now; the next time then
      await writeFile(join(dir, f + '~'), less.map((r) => r.join('\t') + '\n').join(''));
      if (await text(dir, f) === got) await rename(join(dir, f + '~'), join(dir, f));
    }
  }
  const seen = (path, t) => { if (!(out.get(path) >= t)) out.set(path, t); };
  for (const [t, path, from] of all.sort((a, b) => a[0] - b[0])) {
    if (!from) seen(path, t * 1000);
    else if (out.has(from)) { seen(path, out.get(from)); out.delete(from); }
  }
  for (const f of (await text(dir, '.typing')).split('\n').map((l) => l.split('\t'))) if (+f[1] > 0 && isNote(f[5])) seen(f[5], f[1] * 1000);
  return Object.fromEntries(out);
}

const add = async (lines) => { if (lines.length) await appendFile(join(NOTES, MINE), lines.map((l) => l.join('\t') + '\n').join('')); };
/** {path: epoch milliseconds} */
export const record = (times) => add(Object.entries(times).filter(([p, t]) => isNote(p) && !p.includes('\t') && t > 0 && t < Date.now() + 864e5).map(([p, t]) => [Math.floor(t / 1000), p]));
/** to: a note's path -> the one it has now */
export async function moved(to) {
  const now = Math.floor(Date.now() / 1000);
  await add(Object.keys(await opened()).filter((p) => to(p) !== p).map((p) => [now, to(p), p]));
}
