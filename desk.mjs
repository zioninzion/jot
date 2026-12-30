#!/usr/bin/env node
// The notes folder for the Mac app's own editor (click and type, without Vim). app/jot.swift
// starts it and passes on what the page asks (src/desk.js): one JSON message per line on stdin,
// {id, op, ...}, and one answer per line, {desk: id, value} or {desk: id, error}. It listens on
// nothing. The shell that starts it may print things of its own, so an answer begins a line.
import { spawn } from 'node:child_process';
import { appendFile, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ABBREV } from './abbrev-path.mjs';
import { searchLibrary } from './library.mjs';
import { find } from './note-index.mjs';
import { storage } from './storage.mjs';
import { login, setLogin, verses } from './web-verses.mjs';
import { record as sawOpen } from './opened.mjs';
import { codec, ops as lock, ring } from './lock.mjs';
import { change, hash, read } from './notes.mjs';
import { hidden, locked, shown } from './src/lock.js';
import { record } from './typing.mjs';
import { titleOf } from './src/edit.js';
import { add } from './embed.mjs';
import { follow } from './links.mjs';
import { pdfInfo, pdfPage } from './pdf-view.mjs';
import { escHtml } from './src/render.js';
import { NOTES, inside, isNote, purge, put as toTrash } from './trash.mjs';
import { searchFields } from './volumes.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url)), QUOTES = process.env.JOT_QUOTES || join(homedir(), 'jot-quotes');

/* version history and iCloud, as often as Vim does it */
let timer = null, changed = false;
const run = (cmd, args) => spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
function backUp() { clearTimeout(timer); timer = null; changed = false; run(join(ROOT, 'bin/backup'), []); }
function wrote() { changed = true; timer ||= setTimeout(backUp, 300e3).unref(); } // stdin keeps it running

const files = async () => (await readdir(NOTES, { recursive: true })).filter(isNote);
const about = async (path) => {
  const s = await stat(join(NOTES, path)).catch(() => null);
  if (!s?.isFile() || s.size > 5e6 || !await inside(path)) return null;
  const text = await read(path);
  if (text === null) return null;
  const { title, who } = titleOf(path, text), is = locked(text), plain = is ? await ring.open(text) : text;
  // shut: locked, and the password was not given yet
  return { path, title: title + (who ? ` · ${who}` : ''), text: plain ?? '', ...(is && { locked: true, shut: plain === null }), hidden: hidden(text), rev: hash(text), updated: s.mtimeMs, created: s.birthtimeMs };
};
const everything = async () => (await Promise.all((await files()).map(about))).filter(Boolean);

/** What the words after `jot app` ask for: {path}, {list: words}, {} for a new note, or {vim} for what only Vim has */
async function open(args) {
  const [a, ...more] = args;
  if (!a) return {};
  if (a === 'ls') return { list: more.join(' ') };
  if (more.length) return { vim: true };
  if (a === 'last') { const n = (await everything()).filter((x) => !x.hidden).sort((x, y) => y.updated - x.updated)[0]; return n ? { path: n.path } : {}; }
  if (a === 'ideas') return await read('ideas.md') === null ? { vim: true } : { path: 'ideas.md' };
  if (/^(idea|trash|erase|find|import|pdf|html|folder|backup|setup|phone|app|help)$/.test(a)) return { vim: true };
  let path = a + '.md';
  if (isAbsolute(a)) {
    const dir = await realpath(dirname(a)).catch(() => null);
    path = dir && relative(await realpath(NOTES), join(dir, basename(a)));
  } else if (/^-|\./.test(a)) return { vim: true };
  return path && isNote(path) ? { path } : { vim: true };
}

export const ops = {
  open: async ({ args = [] }) => ({ root: NOTES, ...await open(args) }),
  all: everything,
  opened: ({ path }) => sawOpen({ [path]: Date.now() }),
  /** For the list: the first of what is found, without the text; line: the one that shows why */
  find: async ({ q = '', most = 200 }) => Promise.all((await find(NOTES, q)).found.slice(0, most).map(async ({ path, title, time, created, opened, lines: [at] }) =>
    ({ path, title, updated: time, created, opened, line: at ? shown(await read(path) || '').split('\n')[at - 1]?.trim() || '' : '' }))),
  count: async () => (await files()).length,
  storage: () => storage(),
  /* verses from the web, and the login for them */
  verses: ({ ref, translation }) => verses(ref, translation),
  login, setLogin,
  get: ({ path }) => (isNote(path) ? about(path) : null),
  /** null: as it was; {gone}; or the note as it is now */
  look: async ({ path, rev }) => { const n = isNote(path) && await about(path); return !n ? { gone: true } : n.rev === rev ? null : n; },
  put: async (m) => { const r = await change(m, 'other', codec); if (r.error) throw new Error(r.error); wrote(); return r; },
  /* locking and hiding: lock.mjs */
  state: lock.state, unlock: lock.unlock, close: lock.close,
  lock: async (m) => { const r = await lock.lock(m); wrote(); return r; },
  free: async (m) => { const r = await lock.free(m); wrote(); return r; },
  hide: async (m) => { const r = await lock.hide(m); wrote(); return r; },
  erase: async (m) => (await lock.erase(m)).said,
  del: async ({ path }) => { await toTrash(path); wrote(); },
  abbrev: () => readFile(ABBREV, 'utf8').catch(() => ''),
  quotes: ({ q }) => searchLibrary(q, QUOTES, join(ROOT, 'dist')),
  /** Kept as gQ in Vim does it */
  addQuote: async ({ paras, cite }) => {
    const block = [...paras, '— ' + cite].join('\n'), file = join(QUOTES, 'saved.md');
    await mkdir(QUOTES, { recursive: true });
    const have = await readFile(file, 'utf8').catch(() => '');
    if (!`\n${have}\n`.includes(`\n${block}\n`)) await appendFile(file, block + '\n\n');
  },
  /** ministrybooks.org only takes a search as a form post, so a page that posts it is opened */
  ministry: async ({ q }) => {
    const file = join(tmpdir(), 'jot-search.html'), fields = searchFields(q, '', []).map(([k, v]) => `<input type="hidden" name="${escHtml(k)}" value="${escHtml(v)}">`).join('');
    await writeFile(file, `<!doctype html><meta charset="utf-8"><title>Searching…</title><form method="post" accept-charset="utf-8" action="https://www.ministrybooks.org/search/">${fields}</form><script>document.forms[0].submit()</script>`);
    run('/usr/bin/open', [file]);
  },
  link: async ({ to }) => { const { error, path } = await follow(to); if (error) throw new Error(error); return { path }; },
  /* a PDF or a picture that the note shows, and one that was dropped on it */
  pdf: ({ to }) => pdfInfo(to),
  pdfPage: async ({ to, n, w }) => { const { type, body } = await pdfPage(to, n, w); return `data:${type};base64,${body.toString('base64')}`; },
  embed: ({ files }) => add(files),
  typed: ({ runs }) => record(runs, 'click'),
  reveal: async ({ path }) => { run('/usr/bin/open', path && await read(path) !== null ? ['-R', join(NOTES, path)] : [NOTES]); },
};

if (process.argv[1] && await realpath(process.argv[1]).catch(() => '') === fileURLToPath(import.meta.url)) {
  await mkdir(NOTES, { recursive: true });
  run(join(ROOT, 'bin/backup'), []); // what the phone changed since the last time goes to iCloud too
  purge().catch(() => {});
  let last = Promise.resolve();
  createInterface({ input: process.stdin }).on('line', (l) => {
    let m;
    try { m = JSON.parse(l); } catch { return; }
    const answer = async () => {
      let r;
      try { if (!Object.hasOwn(ops, m.op)) throw new Error('no such thing: ' + m.op); r = { value: await ops[m.op](m) ?? null }; } catch (e) { r = { error: e.message }; }
      process.stdout.write('\n' + JSON.stringify({ desk: m.id, ...r }) + '\n');
    };
    // one at a time, so that a note is not written twice at once; the web may be slow, and saving does not wait for it
    if (m.op === 'verses') answer(); else last = last.then(answer);
  }).on('close', () => last.then(() => { if (changed) backUp(); process.exit(0); }));
}
