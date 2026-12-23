#!/usr/bin/env node
// jot pdf NAME       a note as a PDF for printing, in Downloads (campus/romans too)
// jot pdf FOLDER     every note in that folder, in one PDF
//   --verses   with the verses written out under each point
//   --outline  only the outline, without your notes
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { setLoader } from '../src/bible.js';
import { pdf } from '../share.mjs';

const fail = (t) => { console.error('jot: ' + t); process.exit(1); };
const args = process.argv.slice(2), flags = args.filter((a) => /^--?\w/.test(a)), name = args.filter((a) => !flags.includes(a)).join(' ');
for (const f of flags) if (!['--verses', '--outline'].includes(f)) fail(`pdf does not know ${f}`);
if (!name) fail('which note or folder? For example: jot pdf "Dec Semi 27"');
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
console.log(`jot: making the PDF${files.length > 1 ? ` of ${files.length} notes` : ''}…`);
try {
  const list = files.map((f) => ({ lines: readFileSync(f, 'utf8').trimEnd().split('\n'), title: basename(f, '.md') }));
  const r = await pdf(list, basename(path).replace(/\.md$/, ''), { verses: flags.includes('--verses'), notes: !flags.includes('--outline') });
  console.log('jot: ' + r.said);
  if (!process.env.JOT_PDF) execFile('open', ['-R', r.reveal]);
} catch (e) { fail(e.message); }
