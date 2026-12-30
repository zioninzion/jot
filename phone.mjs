#!/usr/bin/env node
// jot on the phone: serves dist/phone.html and syncs the notes folder. Listens on this Mac
// only; `tailscale serve` puts it on the tailnet with HTTPS and says who is asking, and only
// this Mac's own Tailscale user is answered (or $JOT_PHONE_USER instead). Set up by bin/phone.
import { homedir } from 'node:os';
import { library } from './library.mjs';
import { pdf } from './share.mjs';
import { pdfAnswer } from './pdf-view.mjs';
import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { created } from './created.mjs';
import { erase } from './lock.mjs';
import { change as edit, hash, read, write as put } from './notes.mjs';
import * as trash from './trash.mjs';
import { NOTES, inside, isNote } from './trash.mjs';
import * as typing from './typing.mjs';
import * as opened from './opened.mjs';
import { storage } from './storage.mjs';
import { verses } from './web-verses.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url)), DIST = join(ROOT, 'dist');
const PORT = +process.env.PORT || 4749;
const TEST = process.env.JOT_PHONE_TEST === '1'; // answer localhost without Tailscale
const run = promisify(execFile), zip = promisify(gzip);

/* who may ask */
let me, asked = 0;
async function self() {
  if (!me && Date.now() - asked > 5000) {
    asked = Date.now();
    for (const bin of ['/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']) {
      try {
        const s = JSON.parse((await run(bin, ['status', '--json'], { maxBuffer: 1 << 26 })).stdout);
        // $JOT_PHONE_USER: the one account to answer, when this Mac is signed in to another
        const login = process.env.JOT_PHONE_USER || s.User?.[s.Self.UserID]?.LoginName, host = s.Self.DNSName?.replace(/\.$/, '');
        if (login && host) { me = { login, host }; break; }
      } catch { /* not there, or not running */ }
    }
  }
  return me;
}
async function allowed(req) {
  if (TEST) return /^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host || '');
  const m = await self();
  return !!m && (req.headers.host || '').replace(/:\d+$/, '') === m.host && req.headers['tailscale-user-login'] === m.login;
}

/* the notes folder */
async function write(p, text) { await put(p, text); backUp(); }
let timer;
// A minute after the last change. Only the version history: macOS keeps background jobs out of
// iCloud Drive, so that copy is made when `jot` is next started.
function backUp() {
  clearTimeout(timer);
  timer = setTimeout(() => spawn(join(ROOT, 'bin/backup'), ['history'], { stdio: 'ignore' }).on('error', () => {}), 60000);
}

const seen = new Map(); // path -> {stamp, rev, text, mtime}
async function allNotes() {
  const out = new Map(), when = await created(NOTES);
  for (const p of await readdir(NOTES, { recursive: true })) {
    if (!isNote(p)) continue;
    const s = await stat(join(NOTES, p)).catch(() => null);
    if (!s?.isFile() || s.size > 5e6) continue;
    const stamp = `${s.mtimeMs} ${s.size} ${s.ino}`;
    let n = seen.get(p);
    if (n?.stamp !== stamp) {
      const text = await read(p);
      if (text === null) continue;
      n = { stamp, text, rev: hash(text), mtime: s.mtimeMs };
    }
    n.born = when(p, s.birthtimeMs);
    out.set(p, n);
  }
  seen.clear();
  for (const [p, n] of out) seen.set(p, n);
  return out;
}

/** One edit made on the phone, see notes.mjs */
async function change(c) {
  const { text, ...r } = await edit(c, 'phone');
  backUp();
  return r;
}

const IDEAS = '# Ideas\n\n## Inbox\n\n## Doing now\n\n## Vibe coding\n\n## Other projects\n\n## Parked\n';
async function idea({ text, date }) { // as `jot idea` does it
  const line = `- ${String(text).replace(/\s+/g, ' ').trim()} (${/^\d{4}-\d\d-\d\d( \d\d:\d\d:\d\d)?$/.test(date) ? date : new Date().toLocaleString('sv')})`;
  const lines = ((await read('ideas.md')) || IDEAS).split('\n');
  if (lines.includes(line)) return; // sent twice
  const at = lines.findIndex((l) => /^## Inbox[ \t]*$/.test(l));
  if (at < 0) lines.push('## Inbox', line, ''); else lines.splice(at + 1, 0, line);
  await write('ideas.md', lines.join('\n'));
}

/* themes made with :theme in Vim; see s:colors there */
const COLORS = { background: '--bg', text: '--fg', title: '--title', 'main points': '--main', points: '--point', notes: '--note', speaker: '--speaker', verses: '--ref', quotes: '--quote', study: '--study', 'study text': '--study-fg', marks: '--accent', faded: '--dim', lines: '--faint', boxes: '--panel' };
const THEME_LINE = new RegExp(`^\\s*(${[...Object.keys(COLORS), 'based on', 'font'].sort().reverse().join('|')})(?:\\s*[:=]\\s*|\\s+)(\\S.*?)(?:\\s{2,}.*)?\\s*$`);
async function themes() {
  const all = Object.fromEntries(['dark', 'black', 'light', 'sepia'].map((t) => [t, { theme: t }])), dir = join(NOTES, '.themes');
  for (const f of await readdir(dir).catch(() => [])) {
    if (!f.endsWith('.theme') || f.startsWith('.')) continue;
    const t = { theme: 'dark', colors: {} };
    for (const l of (await readFile(join(dir, f), 'utf8')).split('\n')) {
      const m = THEME_LINE.exec(l);
      if (!m) continue;
      if (COLORS[m[1]]) t.colors[COLORS[m[1]]] = m[2];
      else if (m[1] === 'font') t.font = m[2];
      else if (['dark', 'black', 'light', 'sepia'].includes(m[2])) t.theme = m[2];
    }
    all[f.slice(0, -6)] = t;
  }
  const now = (await readFile(join(NOTES, '.theme'), 'utf8').catch(() => '')).split('\n')[0];
  return { all, now: all[now] ? now : 'dark' };
}

/** Deletes, moves and what is done in the trash, in the order they were made on the phone */
const study = (p) => p.replace(/(\.study)?\.md$/, '.study.md');
// the note did move, whatever happens to its data
const dataMoved = async (to) => { for (const x of [opened, typing]) await x.moved(to).catch((e) => console.error(e)); };
const did = new Map(); // key -> error, in case an answer got lost and they are sent again
async function act({ op, path, to, files = [], id, ids = [] }) {
  if (op === 'delete') {
    // files: the note and its study note as the phone had them
    const now = await Promise.all(files.map((f) => (isNote(f.path) ? read(f.path) : null)));
    if (files.some((f, i) => now[i] !== null && now[i] !== f.text && hash(now[i]) !== f.base)) throw new Error('it also changed on the Mac, so it was not deleted');
    for (const [i, f] of files.entries()) if (typeof f.text === 'string' && now[i] !== f.text) await write(f.path, f.text); // edits not sent before
    await trash.put(path);
  } else if (op === 'move') { if (await trash.move(path, to)) await dataMoved((p) => (p === path ? to : p === study(path) ? study(to) : p)); }
  else if (op === 'mkdir') await trash.makeDir(path);
  else if (op === 'movedir') { if (await trash.moveDir(path, to)) await dataMoved((p) => (p.startsWith(path + '/') ? to + p.slice(path.length) : p)); }
  else if (op === 'restore') await trash.restore(id);
  else if (op === 'rmdir') await trash.removeDir(path);
  else if (op === 'erase') await erase(path, { copy: false });
  else if (op === 'remove') for (const x of ids) await trash.remove(x);
  backUp();
}
const purge = () => oneAtATime(() => trash.purge()).catch((e) => console.error(e));
setInterval(purge, 6 * 3600e3);

/** The note to open, from `gy` then `a` in Vim during the last ten minutes, or null */
async function sent() {
  try {
    const { path, at } = JSON.parse(await readFile(join(NOTES, '.on-phone'), 'utf8'));
    return isNote(path) && Math.abs(Date.now() / 1000 - at) < 600 ? { path, at } : null;
  } catch { return null; }
}

let last = Promise.resolve();
const oneAtATime = (fn) => (last = last.catch(() => {}).then(fn));

// Only return revisions from this note's own history, including earlier names.
async function versions(path) {
  if (!isNote(path) || !await inside(path)) return [];
  const git = async (...args) => (await run('git', ['--literal-pathspecs', '-c', 'core.quotePath=false', ...args],
    { cwd: NOTES, maxBuffer: 6e6, timeout: 10000 })).stdout;
  if ((await git('rev-parse', '--show-prefix')).trim()) return [];
  const log = await git('log', '--follow', '-n', '25', '--format=%x01%H %ct', '--name-only', '--', path);
  const out = [];
  let size = 0;
  for (const [, commit, date, name] of log.matchAll(/^\x01([a-f0-9]+) (\d+)\n\n([^\n]+)/gm)) {
    if (!isNote(name)) continue;
    const text = await git('show', commit + ':' + name).catch(() => null);
    if (text === null) continue;
    if ((size += text.length) > 6e6) break;
    out.push({ time: Number(date) * 1000, text });
  }
  return out;
}

// The private quote folder is fetched only when its contents change.
const quoteDir = process.env.JOT_QUOTES || join(homedir(), 'jot-quotes');
async function quoteStamp() {
  const files = (await readdir(quoteDir, { withFileTypes: true }).catch(() => []))
    .filter(f => f.isFile() && /\.(md|txt)$/i.test(f.name)).map(f => f.name).sort();
  return hash(JSON.stringify(await Promise.all(files.map(async f => [f, (await stat(join(quoteDir, f))).mtimeMs]))));
}

const SEND = 3e6; // characters of notes in one answer; the phone gives up on one that takes too long
async function sync({ have = {}, mark = '', changes = [], ideas = [], ops = [], typed = [], opened: seen, openedMark }) {
  const results = [], doneIdeas = [], doneOps = [];
  // a note is locked by a change, and then its old versions are erased
  for (const o of ops.filter((x) => x.op !== 'erase')) {
    if (!did.has(o.key)) did.set(o.key, await act(o).then(() => undefined, (e) => e.message));
    doneOps.push({ key: o.key, error: did.get(o.key) });
    // the folder stayed where it was, and so do the notes changed in it
    if (o.op === 'movedir' && did.get(o.key)) for (const c of changes) if (String(c.path).startsWith(o.to + '/')) c.path = o.path + c.path.slice(o.to.length);
  }
  for (const c of changes) results.push(await change(c).catch((e) => ({ path: c.path, error: e.message })));
  for (const o of ops.filter((x) => x.op === 'erase')) {
    if (!did.has(o.key)) did.set(o.key, await act(o).then(() => undefined, (e) => e.message));
    doneOps.push({ key: o.key, error: did.get(o.key) });
  }
  for (const i of ideas) { await idea(i); doneIdeas.push(i.id); }
  const counted = await typing.record(typed, 'phone').then(() => true, (e) => { console.error(e); return false; });
  if (seen) await opened.record(seen).catch((e) => console.error(e));
  const all = await allNotes(), notes = [];
  const times = await opened.opened().catch(() => ({})), openedIs = hash(JSON.stringify(Object.entries(times).sort()));
  // what the notes are now, in a few letters: when the phone has just that, neither has to list them all
  const is = createHash('sha1').update(JSON.stringify([...all].map(([p, n]) => [p, n.rev, n.mtime, n.born]).sort((a, b) => (a[0] < b[0] ? -1 : 1)))).digest('hex');
  const same = !!mark && mark === is;
  for (const r of results) if (r.rev) have[r.path] = r.copy || r.sent ? null : r.rev;
  let size = 0, more = false;
  if (!mark) for (const [path, n] of [...all].sort((a, b) => b[1].mtime - a[1].mtime)) {
    if (have[path] === n.rev) continue;
    if (notes.length && size + n.text.length > SEND) { more = true; break; }
    size += n.text.length;
    notes.push({ path, rev: n.rev, text: n.text });
  }
  const speakers = (await readFile(join(NOTES, '.speakers'), 'utf8').catch(() => '')).split('\n').filter((l) => l.trim());
  return { quoteStamp: await quoteStamp().catch(() => null), results, typed: counted, ideas: doneIdeas, ops: doneOps, dirs: await trash.dirs(), trash: (await trash.list()).map(({ text, ...t }) => ({ ...t, text: text.slice(0, 3000) })), notes, more, mark: more || mark && !same ? '' : is, list: !!mark && !same, gone: Object.keys(have).filter((p) => !all.has(p)), times: mark ? {} : Object.fromEntries([...all].map(([p, n]) => [p, n.mtime])), born: mark ? {} : Object.fromEntries([...all].map(([p, n]) => [p, n.born])), openedMark: openedIs, ...(openedMark !== undefined && openedMark !== openedIs && { opened: times }), speakers, themes: await themes(), open: await sent() };
}

/* the app's own files */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
const zipped = new Map();
async function file(name) {
  const path = join(DIST, name), s = await stat(path), stamp = `${s.mtimeMs} ${s.size}`;
  let f = zipped.get(name);
  if (f?.stamp !== stamp) zipped.set(name, f = { stamp, body: extname(name) === '.png' ? await readFile(path) : await zip(await readFile(path)) });
  return f;
}
/** phone.html and every file it leads to */
async function shell() {
  const found = new Set(['phone.html']);
  for (const f of found) {
    if (!/\.(html|js)$/.test(f)) continue;
    for (const m of (await readFile(join(DIST, f), 'utf8')).matchAll(/["'`](?:\.?\/)?((?:assets\/)?[\w-]+-[\w-]{8}\.(?:js|css))["'`]/g)) {
      const name = m[1].startsWith('assets/') ? m[1] : 'assets/' + m[1];
      if (await stat(join(DIST, name)).catch(() => null)) found.add(name);
    }
  }
  return [...found, 'phone-theme.js', 'phone.webmanifest', 'phone-icon.png'];
}
async function worker() {
  const app = await shell(), data = ['rcv.txt', 'hymns.json', ...Array.from({ length: 66 }, (_, i) => `notes/${i}.json`)];
  const mark = async (list) => hash((await Promise.all(list.map((f) => stat(join(DIST, f)).then((s) => `${f} ${s.size} ${f.endsWith('.html') ? s.mtimeMs : ''}`, () => '')))).join());
  const url = (f) => '/' + (f === 'phone.html' ? '' : f);
  return (await readFile(join(DIST, 'phone-sw.js'), 'utf8'))
    .replace('/*APP*/', JSON.stringify({ name: 'app-' + await mark(app), files: app.map(url) }))
    .replace('/*DATA*/', JSON.stringify({ name: 'data-' + await mark(data), files: data.map(url) }));
}

const server = createServer(async (req, res) => {
  const answer = (code, body, type = 'text/plain; charset=utf-8', more = {}) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...more });
    res.end(body);
  };
  try {
    if (!await allowed(req)) return answer(403, 'This jot only answers its owner\'s own devices.');
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (['/api/sync', '/api/history', '/api/quotes', '/api/pdf', '/api/storage', '/api/verses'].includes(path)) {
      // the extra header keeps other web pages from posting here
      if (req.method !== 'POST' || req.headers['x-jot'] !== '1') return answer(405, 'no');
      const parts = [];
      let size = 0;
      for await (const c of req) { if ((size += c.length) > 3e7) return answer(413, 'too much at once'); parts.push(c); }
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (path === '/api/pdf') {
        if (typeof body.text !== 'string' || body.text.length > 5e6) return answer(400, 'Invalid note');
        const data = await oneAtATime(() => pdf([{ lines: body.text.split('\n'), title: String(body.title || '') }], 'note', { notes: true }, true));
        return answer(200, data, 'application/pdf', { 'Cache-Control': 'no-store' });
      }
      if (path === '/api/history') return answer(200, await zip(JSON.stringify(await versions(body.path))), 'application/json', { 'Content-Encoding': 'gzip' });
      if (path === '/api/verses') return answer(200, await zip(JSON.stringify(await verses(body.ref))), 'application/json', { 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' });
      if (path === '/api/storage') return answer(200, await zip(JSON.stringify(await storage())), 'application/json', { 'Content-Encoding': 'gzip' });
      if (path === '/api/quotes') {
        const rows = (await library(quoteDir)).map(({ paras, cite }) => ({ paras, cite }));
        return answer(200, await zip(JSON.stringify(rows)), 'application/json', { 'Content-Encoding': 'gzip' });
      }
      return answer(200, await zip(JSON.stringify(await oneAtATime(() => sync(body)))), 'application/json', { 'Content-Encoding': 'gzip' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return answer(405, 'no');
    if (path === '/pdf') { // a PDF or a picture that the note shows
      const { code, type, body, cache } = await pdfAnswer(req);
      return answer(code, body, type, { 'Cache-Control': cache });
    }
    if (path === '/sw.js') return answer(200, await worker(), TYPES['.js']);
    const name = path === '/' ? 'phone.html' : path.slice(1);
    if (!/^(phone\.html|phone-theme\.js|phone\.webmanifest|phone-icon\.png|rcv\.txt|hymns\.json|notes\/\d+\.json|assets\/[\w-]+\.(js|css))$/.test(name)) return answer(404, 'not found');
    const f = await file(name);
    answer(200, f.body, TYPES[extname(name)], {
      ...(extname(name) === '.png' ? {} : { 'Content-Encoding': 'gzip' }),
      ...(name === 'phone.html' ? { 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" } : {}),
    });
  } catch (e) {
    if (e.code === 'ENOENT') return answer(404, 'not found');
    console.error(e);
    if (!res.headersSent) answer(500, e.message);
  }
});

/* The page is read from dist/ each time, but this program is only read once. When its files change
   (a sync, a git pull) it stops, once they have been still for a while, and launchd starts the new one */
const code = async () => {
  const names = [];
  for (const dir of ['', 'src/']) for (const f of await readdir(join(ROOT, dir))) if (/\.m?js$/.test(f) && !f.includes('sync-conflict')) names.push(dir + f);
  return hash((await Promise.all(names.sort().map(async (f) => f + (await readFile(join(ROOT, f), 'utf8'))))).join('\0'));
};
if (/^com\.jot\.phone/.test(process.env.XPC_SERVICE_NAME || '')) {
  const every = +process.env.JOT_PHONE_LOOK || 60000, began = await code().catch(() => '');
  let last = began;
  setInterval(async () => {
    const now = await code().catch(() => last);
    if (began && now !== began && now === last) {
      console.log('jot phone: new version, starting again');
      setTimeout(() => process.exit(0), 5000).unref();
      server.close(() => process.exit(0));
      server.closeIdleConnections();
    }
    last = now;
  }, every).unref();
}

await mkdir(NOTES, { recursive: true });
purge();
server.listen(PORT, '127.0.0.1', () => console.log(`jot phone → http://127.0.0.1:${PORT}`));
