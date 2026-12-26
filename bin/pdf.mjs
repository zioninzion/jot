#!/usr/bin/env node
// jot pdf NAME       a note as a PDF for printing, in Downloads (campus/romans too)
// jot pdf FOLDER     every note in that folder, in one PDF
//   --verses   with the verses written out under each point
//   --outline  only the outline, without your notes
// jot html NAME      the same note or folder as one HTML file (it runs this with --html)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { setLoader } from '../src/bible.js';
import { html, pdf } from '../share.mjs';
import { locked } from '../src/lock.js';

const fail = (t) => { console.error('jot: ' + t); process.exit(1); };
const web = process.argv[2] === '--html', kind = web ? 'html' : 'pdf';
const args = process.argv.slice(web ? 3 : 2), flags = args.filter((a) => /^--?\w/.test(a)), name = args.filter((a) => !flags.includes(a)).join(' ');
for (const f of flags) if (web || !['--verses', '--outline'].includes(f)) fail(`${kind} does not know ${f}`);
if (!name) fail(`which note or folder? For example: jot ${kind} "Dec Semi 27"`);
const NOTES = resolve(process.env.JOT_NOTES || join(homedir(), 'jot-notes'));
const path = [join(NOTES, name + '.md'), join(NOTES, name), resolve(name)].find((p) => existsSync(p));
if (!path) fail(`no note or folder ${name}`);
const files = statSync(path).isDirectory()
  ? readdirSync(path).filter((f) => /\.md$/.test(f) && !/^\.|\.study\.md$/.test(f)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((f) => join(path, f)) : [path];
if (!files.length) fail(`no notes in ${name}`);
const DIST = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dist');
setLoader(async (p) => {
  const body = await readFile(join(DIST, p), 'utf8').catch(() => null);
  return { ok: body !== null, text: async () => body, json: async () => JSON.parse(body) };
});
if (!web) console.log(`jot: making the PDF${files.length > 1 ? ` of ${files.length} notes` : ''}…`);
try {
  const all = files.map((f) => ({ text: readFileSync(f, 'utf8').trimEnd(), title: basename(f, '.md') })), open = all.filter((n) => !locked(n.text));
  if (!open.length) fail(`${files.length > 1 ? 'these notes are' : 'this note is'} locked; open it in jot and share it from there (gy)`);
  if (open.length < all.length) console.log(`jot: left out, locked: ${all.filter((n) => !open.includes(n)).map((n) => n.title).join(', ')}`);
  const list = open.map(({ text, title }) => ({ lines: text.split('\n'), title }));
  const name = basename(path).replace(/\.md$/, '');
  const r = web ? await html(list, name) : await pdf(list, name, { verses: flags.includes('--verses'), notes: !flags.includes('--outline') });
  console.log('jot: ' + r.said);
  if (!process.env.JOT_PDF) execFile('open', ['-R', r.reveal]);
} catch (e) { fail(e.message); }
