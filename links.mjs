// Opens what a link in a note leads to (src/links.js); used by Vim, the preview and the Mac app.
//   node links.mjs TARGET    prints {note: its path} for a note, {} when it was opened here, or {error}
// A note may have come from somewhere else, so only documents inside the folder that `originals`
// in local.json names are opened, and never a program.
import { execFile, spawn } from 'node:child_process';
import { readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { local } from './local.mjs';
import { SHOWN, target } from './src/links.js';

const NOTES = (process.env.JOT_NOTES || join(homedir(), 'jot-notes')).replace(/\/+$/, '');
const DOCUMENT = /\.(pages|numbers|key|pdf|docx?|hwp|txt|rtf|jpe?g|png|hei[cf]|gif|webp|tiff?|m4a|mp3|wav|aiff?|mov|mp4)$/i;
const start = (args) => new Promise((ok, no) => spawn('/usr/bin/open', args, { stdio: 'ignore' }).on('error', no).on('exit', (code) => (code ? no(new Error('macOS could not open that')) : ok())));

/** The real path of something that is inside a folder, or null */
async function within(dir, path) {
  const [top, at] = await Promise.all([dir, path].map((p) => realpath(p).catch(() => null)));
  return top && at?.startsWith(top + sep) ? at : null;
}

/** The website as it was added to the Dock from Safari, which has a page of that site as its start; or null */
export async function webApp(url, dir = join(homedir(), 'Applications')) {
  const read = (app, key) => new Promise((ok) => execFile('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(dir, app, 'Contents/Info.plist')], (e, out) => ok(e ? '' : out.trim())));
  for (const app of (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.app'))) {
    if (!(await read(app, 'CFBundleIdentifier')).startsWith('com.apple.Safari.WebApp.')) continue;
    if (URL.parse(await read(app, 'Manifest.start_url'))?.origin === new URL(url).origin) return join(dir, app);
  }
  return null;
}

/** atlcs.app opens in its installed app, where one is signed in, not in the browser */
async function openWeb(url, open, find) {
  const app = /^https:\/\/atlcs\.app(?:[/#?]|$)/i.test(url) && await find(url).catch(() => null);
  if (app && await open(['-a', app, url]).then(() => true, () => false)) return;
  await open([url]);
}

/** {at: the real path of a document that may be opened} or {error}. file: from the home folder */
async function document(file) {
  const dir = local('originals', 'JOT_ORIGINALS');
  if (!dir) return { error: 'set "originals" in local.json to the folder whose files links may open' };
  const at = await within(dir, join(homedir(), file));
  if (!at) return { error: await stat(join(homedir(), file)).catch(() => null) ? `only files in ${dir} are opened` : `not on this Mac: ~/${file}` };
  return DOCUMENT.test(at) ? { at } : { error: 'only documents, pictures and recordings are opened' };
}
/** The same for a PDF or a picture that a note shows */
export async function shownAt(to) {
  const { file } = target(to), r = file ? await document(file) : {};
  return r.error || SHOWN.test(r.at || '') ? r : { error: 'only a PDF or a picture on this Mac can be shown' };
}

export async function follow(to, open = start, find = webApp) {
  const { web, apple, file, note } = target(to);
  try {
    if (note) return await within(NOTES, join(NOTES, note)) ? { note: join(NOTES, note), path: note } : { error: `no note ${note}` };
    if (web) { await openWeb(web, open, find); return {}; }
    if (apple) { await open([apple]); return {}; }
    if (!file) return { error: 'jot does not know this kind of link' };
    const { at, error } = await document(file);
    if (error) return { error };
    await open([at]);
    return {};
  } catch (e) { return { error: e.message }; }
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => '') === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await follow(process.argv[2] || '')));
