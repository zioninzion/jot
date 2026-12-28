// How much room the notes take on this Mac: for the reading settings in the preview and on the phone, and the
// settings of the Mac app (src/storage.js shows it). Sizes are what the files take on the disk, in bytes.
import { lstat, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { NOTES } from './trash.mjs';

/** Every file under a folder: found(path from it, what lstat says). A file that goes away meanwhile is left out */
async function walk(dir, found, at = '') {
  await Promise.all((await readdir(join(dir, at), { withFileTypes: true }).catch(() => [])).map(async (e) => {
    const path = at ? at + '/' + e.name : e.name;
    if (e.isDirectory()) return walk(dir, found, path);
    const s = await lstat(join(dir, path)).catch(() => null);
    if (s) found(path, s);
  }));
}

/** {count, notes, history, trash, other, total, copy: the one in iCloud Drive, or null} */
export async function storage(dir = NOTES, copy = process.env.JOT_BACKUP ?? join(homedir(), 'Library/Mobile Documents/com~apple~CloudDocs/jot')) {
  const out = { count: 0, notes: 0, history: 0, trash: 0, other: 0, total: 0, copy: null };
  await walk(dir, (path, s) => {
    const size = s.blocks * 512, top = path.split('/')[0];
    const kind = top === '.git' ? 'history' : top === '.trash' ? 'trash' : path.endsWith('.md') && !/(^|\/)\./.test(path) ? 'notes' : 'other';
    if (kind === 'notes') out.count++;
    out[kind] += size; out.total += size;
  });
  // what iCloud took off this Mac has no blocks, but is still there
  if (copy) await walk(copy, (_, s) => { out.copy = (out.copy || 0) + Math.max(s.size, s.blocks * 512); });
  return out;
}
