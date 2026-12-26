// Opens what a link in a note leads to (src/links.js); used by Vim, the preview and the Mac app.
//   node links.mjs TARGET    prints {note: its path} for a note, {} when it was opened here, or {error}
// A note may have come from somewhere else, so only documents inside the folder that `originals`
// in local.json names are opened, and never a program.
import { spawn } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { local } from './local.mjs';
import { target } from './src/links.js';

const NOTES = (process.env.JOT_NOTES || join(homedir(), 'jot-notes')).replace(/\/+$/, '');
const DOCUMENT = /\.(pages|numbers|key|pdf|docx?|hwp|txt|rtf|jpe?g|png|heic|gif|tiff?|m4a|mp3|wav|aiff?|mov|mp4)$/i;
const start = (args) => new Promise((ok, no) => spawn('/usr/bin/open', args, { stdio: 'ignore' }).on('error', no).on('exit', (code) => (code ? no(new Error('macOS could not open that')) : ok())));

/** The real path of something that is inside a folder, or null */
async function within(dir, path) {
  const [top, at] = await Promise.all([dir, path].map((p) => realpath(p).catch(() => null)));
  return top && at?.startsWith(top + sep) ? at : null;
}

export async function follow(to, open = start) {
  const { web, apple, file, note } = target(to);
  try {
    if (note) return await within(NOTES, join(NOTES, note)) ? { note: join(NOTES, note), path: note } : { error: `no note ${note}` };
    if (web || apple) { await open([web || apple]); return {}; }
    if (!file) return { error: 'jot does not know this kind of link' };
    const dir = local('originals', 'JOT_ORIGINALS');
    if (!dir) return { error: 'set "originals" in local.json to the folder whose files links may open' };
    const at = await within(dir, join(homedir(), file));
    if (!at) return { error: await stat(join(homedir(), file)).catch(() => null) ? `only files in ${dir} are opened` : `not on this Mac: ~/${file}` };
    if (!DOCUMENT.test(at)) return { error: 'only documents, pictures and recordings are opened' };
    await open([at]);
    return {};
  } catch (e) { return { error: e.message }; }
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => '') === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await follow(process.argv[2] || '')));
