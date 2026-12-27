// The typing log, .typing in the notes folder, for what is typed outside Vim: on the phone and in
// the Mac app without Vim (src/typing.js counts). Vim writes the same lines and shows them (s:EndRun
// and :typing in vim/plugin/jot.vim). `:typing off` there stops it here too.
import { access, appendFile, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { NOTES, isNote } from './trash.mjs';

const FILE = join(NOTES, '.typing');
const mac = hostname().replace(/\..*|[^A-Za-z0-9-]/g, ''); // as s:Mac()
const log = async () => (await readFile(FILE, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; })).split('\n').filter(Boolean);
const key = (l) => { const f = l.split('\t'); return [f[0], f[1], f[2], f[3], f[8]].join(); };

function line(r, app) {
  const n = [r?.began, r?.last, r?.active, r?.chars, r?.hand, r?.fixes];
  if (!n.every((x) => Number.isFinite(x) && x >= 0 && x < 1e11) || !r.chars || !isNote(r.note)) return null;
  const [began, last, , chars, hand, fixes] = n.map(Math.floor);
  return [began, last, r.active.toFixed(1), chars, String(r.speaker ?? '').replace(/[\0-\x1f]+/g, ' ').slice(0, 200), r.note, hand, fixes, app, mac].join('\t');
}

/** Adds runs of typing. One that is there already was sent twice */
export async function record(runs, app) {
  if (!Array.isArray(runs) || !runs.length) return;
  if (await access(join(NOTES, '.typing-off')).then(() => true, () => false)) return;
  const have = new Set((await log()).map(key)), add = [];
  for (const l of runs.map((r) => line(r, app))) if (l && !have.has(key(l))) { have.add(key(l)); add.push(l + '\n'); }
  if (add.length) await appendFile(FILE, add.join(''));
}

/** Notes that were renamed or moved keep their data. to: a note's path -> the one it has now */
export async function moved(to) {
  const old = await log(), now = old.map((l) => { const f = l.split('\t'); if (f.length > 5) f[5] = to(f[5]); return f.join('\t'); });
  if (now.join('\n') === old.join('\n')) return;
  await writeFile(FILE + '~', now.join('\n') + '\n');
  await rename(FILE + '~', FILE);
}

/** The copies Syncthing makes when two Macs typed before they synced: every run that only one side has goes into
 *  the log, and the copy is removed. Of a note that was renamed on one of them, the name it has now */
export async function gatherRuns() {
  const there = (l) => access(join(NOTES, l.split('\t')[5] || '')).then(() => true, () => false);
  for (const f of await readdir(NOTES)) {
    if (!/^\.sync-conflict-\d{8}-\d{6}(-[A-Z0-9]+)?\.typing$/.test(f)) continue;
    const old = await log(), all = new Map(old.map((l) => [key(l), l]));
    for (const l of (await readFile(join(NOTES, f), 'utf8')).split('\n').filter(Boolean)) {
      const mine = all.get(key(l));
      if (!mine || mine !== l && !await there(mine) && await there(l)) all.set(key(l), l);
    }
    // in one order, so that both Macs end up with the same file
    const now = [...all.values()].sort((a, b) => parseInt(a) - parseInt(b) || (a < b ? -1 : 1));
    if (now.join('\n') !== old.join('\n')) {
      await writeFile(FILE + '~', now.join('\n') + '\n');
      if ((await log()).join('\n') !== old.join('\n')) { await rm(FILE + '~'); continue; } // written to just now: next time
      await rename(FILE + '~', FILE);
    }
    await rm(join(NOTES, f));
  }
}
