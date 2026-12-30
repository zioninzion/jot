// Putting a PDF or a picture into a note (src/pdf.js shows it): the list to pick from, for gP in Vim, and the line
// for a file that was dropped on the Mac app. Only what is in the `originals` folder of local.json can be shown,
// so a file from somewhere else is copied into "In notes" there; the file itself stays where it is.
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { local } from './local.mjs';
import { SHOWN } from './src/links.js';

const PACKAGE = /\.(band|pages|key|numbers|app|rtfd|logicx|photoslibrary)$/i; // folders that are one document
export const COPIES = 'In notes';

/** The originals folder, as it is written in a link and as it really is */
async function folder() {
  const dir = local('originals', 'JOT_ORIGINALS').replace(/\/+$/, '');
  if (!dir) throw new Error('set "originals" in local.json to the folder with your PDFs and pictures');
  const real = await realpath(dir).catch(() => { throw new Error(`there is no folder ${dir}`); });
  const [from, home] = dir.startsWith(homedir() + sep) ? [dir, homedir()] : [real, await realpath(homedir())];
  return { real, home: relative(home, from) };
}
// letters of any language stay readable; what means something in a link or in a note does not stay
const encode = (path) => path.normalize('NFC').replace(/[^\p{L}\p{M}\p{Nd}._~/,+@:;$!-]|(?<!\w)_|_(?!\w)/gu, (c) => [...new TextEncoder().encode(c)].map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join(''));
const nameOf = (path) => basename(path, extname(path)).normalize('NFC').replace(/\[/g, '(').replace(/\]/g, ')').replace(/[`*\s]+/g, ' ').trim() || 'File';
const line = (home, path) => `![${nameOf(path)}](~/${encode(join(home, path))})`;

/** [{name, folder, line, time}], the newest first; words: all of them are in the path, and those with them in the name come first */
export async function files(words = '', most = 200) {
  const { real, home } = await folder(), want = words.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean), out = [];
  const look = async (dir) => {
    await Promise.all((await readdir(join(real, dir), { withFileTypes: true }).catch(() => [])).map(async (e) => {
      const path = join(dir, e.name);
      if (e.name.startsWith('.') || PACKAGE.test(e.name)) return;
      if (e.isDirectory()) return look(path);
      if (!e.isFile() || !SHOWN.test(e.name)) return;
      const has = (s) => want.every((w) => s.normalize('NFC').toLowerCase().includes(w));
      if (has(path)) out.push({ path, best: has(e.name), time: (await stat(join(real, path)).catch(() => null))?.mtimeMs || 0 });
    }));
  };
  await look('');
  return out.sort((a, b) => b.best - a.best || b.time - a.time).slice(0, most)
    .map(({ path, time }) => ({ name: basename(path).normalize('NFC'), folder: dirname(path) === '.' ? '' : dirname(path).normalize('NFC'), line: line(home, path), time }));
}

/** The lines for files that were dropped: {lines, copied: the folder that some were copied to, or ''} */
export async function add(paths) {
  const { real, home } = await folder(), lines = [];
  let copied = '';
  for (const path of paths) {
    const at = await realpath(path).catch(() => null);
    if (!at || !(await stat(at)).isFile() || !SHOWN.test(at)) throw new Error(`only PDFs and pictures can be put in a note, not ${basename(path)}`);
    if (at.startsWith(real + sep)) { lines.push(line(home, relative(real, at))); continue; }
    const ext = extname(at), name = basename(at, ext);
    await mkdir(join(real, COPIES), { recursive: true });
    for (let i = 1; ; i++) {
      const to = join(COPIES, i === 1 ? name + ext : `${name} ${i}${ext}`), there = join(real, to);
      try { await copyFile(at, there, constants.COPYFILE_EXCL); copied = join(home, COPIES); } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        // the same file, dropped before
        if ((await stat(there)).size !== (await stat(at)).size || !(await readFile(there)).equals(await readFile(at))) continue;
      }
      lines.push(line(home, to));
      break;
    }
  }
  return { lines, copied: copied && '~/' + copied };
}
