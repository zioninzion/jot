#!/usr/bin/env node
// jot import FILE [FOLDER]   notes from an outline: one for each message, in a folder
//   PDF (a scan is read with macOS's text recognition), Word, RTF, HTML or text
// jot import                 the same from the text on the clipboard
//   --verses  keep the text of verses printed under the points, as quotes
//   --dry     only show what it would make        -y  do not ask
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { fileName, folderName, noteOf, readOutline, textRows } from '../import.mjs';
import { isDir } from '../trash.mjs';

const fail = (t) => { console.error('jot: ' + t); process.exit(1); };
const args = process.argv.slice(2), flags = new Set(args.filter((a) => /^-/.test(a))), [file, wanted] = args.filter((a) => !/^-/.test(a));
for (const f of flags) if (!['--verses', '--dry', '-y'].includes(f)) fail(`import does not know ${f}`);
const NOTES = resolve(process.env.JOT_NOTES || join(homedir(), 'jot-notes'));
const root = dirname(dirname(fileURLToPath(import.meta.url)));

let rows, path = '', scanned = false;
if (!file) rows = textRows(execFileSync('pbpaste', { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }));
else {
  path = resolve(file);
  if (!existsSync(path) || statSync(path).isDirectory()) fail(`no file ${file}`);
  path = realpathSync(path);
  const type = extname(path).toLowerCase();
  if (type === '.pdf') {
    const { pdfRows, pdfPages } = await import('../pdf-rows.mjs'), bytes = readFileSync(path);
    try { rows = pdfRows(bytes); } catch (e) { fail(`cannot read that PDF: ${e.message}`); }
    if (rows.map((r) => r.text).join('').length < 200) {
      scanned = true;
      console.log('This PDF is a scan; reading the pages…');
      const dir = mkdtempSync(join(tmpdir(), 'jot-import-'));
      try {
        const pages = pdfPages(bytes, dir);
        const built = join(root, '../../Helpers/ocr'), [cmd, ...args] = existsSync(built) ? [built] : ['swift', join(root, 'bin/ocr.swift')]; // built: in a packed app
        const out = execFileSync(cmd, [...args, ...pages.map((p) => p.file)], { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] });
        rows = out.split('\n').filter(Boolean).map((l) => {
          const [n, x, x1, y, h, text] = JSON.parse(l), { width, height } = pages[n];
          return { page: n + 1, width, height, x: x * width, x1: x1 * width, y: y * height, size: 0, tall: h * height, color: '', bold: false, text, spans: [{ text }] };
        });
      } catch { fail('could not read the scan (this needs Apple\'s command line tools: xcode-select --install)'); } finally { rmSync(dir, { recursive: true, force: true }); }
      // pieces of one line, such as a number and its point, come apart
      rows.sort((a, b) => a.page - b.page || a.y - b.y);
      rows = rows.reduce((all, r) => {
        const p = all.at(-1);
        if (p && p.page === r.page && Math.abs(p.y - r.y) < Math.min(p.tall, r.tall) * 0.5) { const [a, b] = p.x < r.x ? [p, r] : [r, p], text = `${a.text} ${b.text}`; all[all.length - 1] = { ...a, x1: b.x1, text, spans: [{ text }] }; } else all.push(r);
        return all;
      }, []);
    }
  } else if (['.txt', '.md', '.text'].includes(type)) rows = textRows(readFileSync(path, 'utf8'));
  else if (['.doc', '.docx', '.rtf', '.rtfd', '.odt', '.html', '.htm'].includes(type)) rows = textRows(execFileSync('textutil', [...(type.startsWith('.htm') ? ['-inputencoding', 'UTF-8'] : []), '-convert', 'txt', '-stdout', path], { encoding: 'utf8', maxBuffer: 1e8 }));
  else fail(`import reads PDF, Word, RTF, HTML and text, not ${type || 'this file'}`);
}

const { messages, copyright, left } = readOutline(rows);
if (!messages.length) fail(`found no outline points (I., A., 1., a.) in ${file ? basename(file) : 'the text on the clipboard'}`);

let hymns = [];
try { hymns = JSON.parse(readFileSync(join(root, 'dist/hymns.json'), 'utf8')); } catch {}
const many = messages.length > 1, notes = messages.map((m) => ({ m, name: fileName(m, many), ...noteOf(m, { verses: flags.has('--verses'), copyright, hymns }) }));

console.log();
for (const { m, name, off } of notes) {
  const n = m.items.filter((i) => i.marker).length;
  console.log(`  ${String(n).padStart(3)} point${n === 1 ? ' ' : 's'}  ${name.slice(0, -3)}`);
  for (const w of [...m.warnings, ...(off ? [`jot sees ${Math.abs(off)} ${off > 0 ? 'more' : 'fewer'} points than the file has`] : [])]) console.log(`              check: ${w}`);
}
console.log();
const verses = messages.reduce((n, m) => n + m.items.filter((i) => i.verse).length, 0);
if (verses && !flags.has('--verses')) console.log(`The text of ${verses} verses is left out; tap a reference to read it (--verses keeps it).`);
if (left) console.log(`${left} heading${left > 1 ? 's' : ''} without any points left out.`);
if (scanned) console.log('It was read from a scan, so look it over for wrong letters and numbers.');
if (flags.has('--dry')) process.exit(0);

let folder = wanted ?? (many && file ? folderName(path) : '');
if (!flags.has('-y') && process.stdin.isTTY) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  ask.on('SIGINT', () => { console.log('\nNothing was made.'); process.exit(1); });
  const what = many ? `these ${notes.length} notes` : 'this note';
  const said = (await ask.question(wanted === undefined
    ? `Make ${what} ${folder ? `in the folder "${folder}"` : 'without a folder'}? Enter = yes, n = no, or type a folder: `
    : `Make ${what}${folder ? ` in the folder "${folder}"` : ''}? Enter = yes, n = no: `)).trim();
  ask.close();
  if (/^no?$/i.test(said)) { console.log('Nothing was made.'); process.exit(1); }
  if (said && !/^y(es)?$/i.test(said)) { if (wanted !== undefined) { console.log('Nothing was made.'); process.exit(1); } folder = said; }
}
folder = folder.split('/').map((s) => s.replace(/[\\:\x00-\x1f]/g, '-').trim()).filter(Boolean).join('/');
if (folder && !isDir(folder)) fail(`"${folder}" cannot be a folder name`);

const dir = join(NOTES, folder);
mkdirSync(dir, { recursive: true });
let made = 0, kept = 0;
notes.forEach(({ name, text }, i) => {
  try { writeFileSync(join(dir, name), text, { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; kept++; return; }
  const t = Date.now() / 1000 - i * 60; // newest first in the list, so the first message is on top
  utimesSync(join(dir, name), t, t);
  made++;
});
console.log(`jot: made ${made} note${made === 1 ? '' : 's'}${folder ? ` in ${folder}` : ''}${kept ? `; ${kept} already there, left as ${kept > 1 ? 'they were' : 'it was'}` : ''}`);
