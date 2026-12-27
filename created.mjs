// When a note was created. The date a Mac keeps for a file is not enough: a file that is written anew, as syncing,
// merging and moving in do, counts as created then. So it is the earliest of that date, the one in the name jot
// gave the note, and when the note first was in the version history, there also under a name it had before.
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { nameDate } from './src/sort.js';

const run = promisify(execFile);
let kept = { dir: '', head: '', first: new Map() };

async function history(dir) {
  const git = async (...args) => (await run('git', args, { cwd: dir, maxBuffer: 1 << 28 })).stdout;
  if (!await access(join(dir, '.git')).then(() => true, () => false)) return new Map();
  const head = await git('rev-parse', 'HEAD');
  if (kept.dir === dir && kept.head === head) return kept.first;
  const first = new Map(), parts = (await git('log', '--reverse', '-M', '--diff-filter=ARD', '--name-status', '-z', '--format=%x01%ct')).split('\0');
  let time = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim();
    if (p[0] === '\x01') time = p.slice(1) * 1000;
    else if (p === 'A') { const f = parts[++i]; if (!first.has(f)) first.set(f, time); }
    else if (p === 'D') first.delete(parts[++i]); // another note by that name is a new one
    else if (/^R\d+$/.test(p)) { const from = parts[++i], to = parts[++i]; first.set(to, first.get(from) ?? time); first.delete(from); }
  }
  kept = { dir, head, first };
  return first;
}

/** (path in the folder, the file's own date) => epoch milliseconds */
export async function created(dir) {
  const first = await history(dir).catch(() => new Map());
  return (path, own) => Math.round(Math.min(...[own, nameDate(path), first.get(path)].filter((t) => t > 0)));
}
