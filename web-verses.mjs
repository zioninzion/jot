// Verses for the programs on this Mac: the preview, PDFs, the Mac app without Vim and the phone, which asks
// phone.mjs. From the build's own text, else from the web, with one login for api.lsm.org for all of them.
// The login is in a file that only this user can read, outside the jot folder and the notes.
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchVerses, fromWeb, parseQuery, setLoader, setWeb } from './src/bible.js';

const DIST = join(fileURLToPath(new URL('.', import.meta.url)), 'dist');
const FILE = () => process.env.JOT_LSM || join(homedir(), 'Library/Application Support/jot/lsm.json');

/** {id, token}, both '' when there is none */
export async function login() {
  try {
    const { id, token } = JSON.parse(await readFile(FILE(), 'utf8'));
    return { id: String(id || ''), token: String(token || '') };
  } catch (e) { if (e.code !== 'ENOENT') console.error(`${FILE()}: ${e.message}`); return { id: '', token: '' }; }
}
export async function setLogin({ id = '', token = '' }) {
  const file = FILE();
  id = String(id).trim(); token = String(token).trim();
  if (!id && !token) return rm(file, { force: true });
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file + '.new', JSON.stringify({ id, token }) + '\n', { mode: 0o600 });
  await chmod(file + '.new', 0o600); // one left from before keeps its own mode
  await rename(file + '.new', file);
}

setLoader(async (path) => {
  const body = await readFile(join(DIST, path), 'utf8').catch(() => null);
  return { ok: body !== null, text: async () => body, json: async () => JSON.parse(body) };
});
setWeb(async (ref, settings) => {
  const { id, token } = await login();
  return fromWeb(ref, { ...settings, lsmId: id, lsmToken: token, how: 'add an LSM login on the Mac (jot setup, or Settings in the app) for the Recovery Version' });
});

/** What a page asks for: the verses of a reference as it is written, or {error} */
export async function verses(text, translation = 'kjv') {
  const ref = typeof text === 'string' && text.length < 500 && parseQuery(text);
  if (!ref) return { error: 'No such reference' };
  try { return await fetchVerses(ref, { translation: /^\w{1,12}$/.test(translation) ? translation : 'kjv' }); } catch (e) { return { error: e.message }; }
}
