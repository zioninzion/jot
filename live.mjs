#!/usr/bin/env node
// Live preview server, started by vim/plugin/jot.vim. Reads one JSON message per
// line on stdin and pushes it to the browser over SSE. Exits when Vim closes the pipe.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { noteRefs, tidyRefs, fetchVerses, searchVerseText } from './src/bible.js';
import { verses as versesFor } from './web-verses.mjs';
import { searchLibrary } from './library.mjs';
import { findHymns, hymnOnLine, hymnText, hymnUrl } from './hymn-search.mjs';
import { share, html, pdf } from './share.mjs';
import { findVolumes, readFind, searchFields } from './volumes.mjs';
import { add, files } from './embed.mjs';
import { follow } from './links.mjs';
import { pdfAnswer } from './pdf-view.mjs';
import { storage } from './storage.mjs';
import { escHtml } from './src/render.js';

const DIST = join(fileURLToPath(new URL('.', import.meta.url)), 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' };
const state = {}; // everything a newly opened tab needs
const clients = new Set();
const send = (res, msg) => res.write(`data: ${JSON.stringify(msg)}\n\n`);

const server = createServer(async (req, res) => {
  // Only answer to a loopback name, so other sites can't reach the note via DNS rebinding.
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '')) { res.writeHead(403); return res.end(); }
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.write('retry: 300\n\n');
    send(res, state);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  // the outline beside the note: a click moves Vim's cursor, as one in the note does in the Mac app. The extra header keeps other web pages from asking
  if (path === '/goto' || path === '/toc') {
    if (req.method !== 'POST' || req.headers['x-jot'] !== '1') { res.writeHead(405); return res.end(); }
    const p = new URL(req.url, 'http://x').searchParams, line = Number(p.get('line')), column = Number(p.get('column') ?? NaN);
    if (path === '/toc') console.log('{"toc":1}'); else if (Number.isInteger(line) && line > 0) 
      console.log(JSON.stringify({ goto: line, ...(Number.isInteger(column) && column >= 0 && { column, insert: +(p.get('insert') === '1') }) }));
    res.writeHead(204); return res.end();
  }
  if (path === '/link') { // to another note, Apple Notes, a file or a hymn
    if (req.method !== 'POST' || req.headers['x-jot'] !== '1') { res.writeHead(405); return res.end(); }
    const to = new URL(req.url, 'http://x').searchParams.get('to') || '', title = to.startsWith('/hymn?') && new URL(to, 'http://x').searchParams.get('t');
    const h = title && await loadHymns().then((list) => hymnOnLine(list, title)).catch(() => null);
    const r = title && !(h && hymnUrl(h)) ? { error: 'jot does not know this hymn' } : await follow(title ? hymnUrl(h) : to);
    if (r.error) console.log(JSON.stringify({ error: r.error })); else if (r.note) console.log(JSON.stringify({ edit: r.note }));
    res.writeHead(204); return res.end();
  }
  if (path === '/embed') { // files dropped on the Mac app: lines for Vim, below the one they were dropped on
    if (req.method !== 'POST' || req.headers['x-jot'] !== '1') { res.writeHead(405); return res.end(); }
    let body = '';
    for await (const c of req.setEncoding('utf8')) if ((body += c).length > 1e5) { res.writeHead(413); return res.end(); }
    try {
      const { files: dropped, line } = JSON.parse(body), { lines, copied } = await add(dropped);
      console.log(JSON.stringify({ embed: lines, at: Number.isInteger(line) ? line : 0, copied }));
    } catch (e) { console.log(JSON.stringify({ error: e.message })); }
    res.writeHead(204); return res.end();
  }
  if (path === '/pdf') { // a PDF or a picture that the note shows
    const { code, type, body, cache } = await pdfAnswer(req);
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' }); return res.end(body);
  }
  if (path === '/verses') { // those the page has no text of
    if (req.method !== 'POST' || req.headers['x-jot'] !== '1') { res.writeHead(405); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(await versesFor(new URL(req.url, 'http://x').searchParams.get('ref'))));
  }
  if (path === '/storage') { res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(await storage())); }
  if (path === '/hymn') { // the link on a Hymn: line
    const h = await loadHymns().then((list) => hymnOnLine(list, new URL(req.url, 'http://x').searchParams.get('t') || '')).catch(() => null);
    const to = h && hymnUrl(h);
    res.writeHead(to ? 302 : 404, to ? { Location: to } : { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(to ? '' : 'jot does not know this hymn');
  }
  if (path === '/ministry') { // ministrybooks.org only takes searches as a form post
    const p = new URL(req.url, 'http://x').searchParams, list = await loadVolumes().catch(() => []);
    const picked = (p.get('v') || '').split(',').filter(Boolean).map((i) => list[i]).filter(Boolean);
    const fields = searchFields(p.get('q') || '', p.get('who') || '', picked)
      .map(([k, v]) => `<input type="hidden" name="${escHtml(k)}" value="${escHtml(v)}">`).join('');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>Searching…</title><form method="post" accept-charset="utf-8" action="https://www.ministrybooks.org/search/">${fields}</form><script>document.forms[0].submit()</script>`);
  }
  const file = path === '/' ? 'live.html' : path === '/icon.svg' || path === '/rcv.txt' || /^\/notes\/\d+\.json$/.test(path) ? path.slice(1) : path.startsWith('/assets/') ? join('assets', basename(path)) : null;
  try {
    if (!file) throw 0;
    const body = await readFile(join(DIST, file));
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end(file === 'live.html' ? 'Run `npm run build` in the jot folder first.' : 'not found');
  }
});

/** Answer Vim's verse picker: the reference at, else before, else after the cursor. */
async function look({ text, at, above = [], search = false, open = false }) {
  const refs = noteRefs([...above, text]).at(-1);
  const ref = refs.find((r) => at >= r.from && at <= r.to) || refs.filter((r) => r.to < at).pop() || refs[0];
  if (!ref && search) return { search: true, ...await searchVerseText(text) };
  // for a Bible program, which may not know the half of a verse
  if (ref && open) return { bvim: ref.display.replace(/(\d)[a-c]\b/g, '$1') };
  if (!ref) return { error: 'no verse reference here (try Eph 1:7)' };
  try {
    const { verses } = await fetchVerses(ref, { translation: 'kjv' });
    return { ref: ref.display, only: text.trim() === text.slice(ref.from, ref.to).trim(), verses };
  } catch (e) { return { error: `${ref.display}: ${e.message}` }; }
}

let hymns;
const loadHymns = () => (hymns ||= readFile(join(DIST, 'hymns.json'), 'utf8').then(JSON.parse)
  .catch(() => { hymns = null; throw new Error('no hymn list; run `npm run build` in the jot folder'); }));

let volumes;
const loadVolumes = () => (volumes ||= readFile(new URL('data/volumes.json', import.meta.url), 'utf8').then(JSON.parse)
  .catch(() => { volumes = null; throw new Error('no volume list; run `npm run volumes` in the jot folder'); }));

const announce = () => console.log(`http://127.0.0.1:${server.address().port}/`);
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') return server.listen(0, '127.0.0.1'); // e.g. a second Vim
  console.error(e.message); process.exit(1);
});
server.on('listening', () => {
  // A tab left over from the last session reconnects by itself; only open one if none does.
  setTimeout(() => { if (!clients.size) announce(); }, 900);
});
server.listen(+process.argv[2] || 4748, '127.0.0.1');

createInterface({ input: process.stdin }).on('line', (l) => {
  let msg;
  try { msg = JSON.parse(l); } catch { return; }
  if (msg.open) { if (!clients.size && server.listening) announce(); return; }
  if (msg.look) { look(msg.look).then((r) => console.log(JSON.stringify(r))); return; }
  if (msg.quote) {
    searchLibrary(msg.quote.q, msg.quote.dir, DIST)
      .then((quotes) => ({ query: msg.quote.q, quotes }), (e) => ({ error: e.message }))
      .then((r) => console.log(JSON.stringify(r)));
    return;
  }
  if (msg.reading) { console.log(JSON.stringify({ reading: tidyRefs(msg.reading) })); return; }
  if (msg.hymn) {
    // on a line that is already complete, show the words instead
    loadHymns().then((list) => {
      const h = msg.words && hymnOnLine(list, msg.hymn);
      if (h) return { words: { title: `${h[0] || ''} ${h[1]}`.trim(), lines: h[2] ? hymnText(h[2]).split('\n') : [], url: hymnUrl(h) } };
      const { exact, hymns } = findHymns(list, msg.hymn);
      return { exact, hymns: hymns.map(([n, title, words, , line = '']) => ({ n, title, line, words: words ? hymnText(words).split('\n') : [] })) };
    }).catch((e) => ({ error: e.message })).then((r) => console.log(JSON.stringify(r)));
    return;
  }
  if (msg.share) {
    share(msg.share.kind, msg.share.lines).catch((e) => ({ error: e.message })).then((r) => console.log(JSON.stringify(r)));
    return;
  }
  if (msg.pdf) {
    const { lines, title, name, verses, notes, by } = msg.pdf;
    pdf([{ lines, title }], name, { verses: !!verses, notes: !!notes, by }).catch((e) => ({ error: e.message })).then((r) => console.log(JSON.stringify(r)));
    return;
  }
  if (msg.html) {
    const { lines, title, name } = msg.html;
    html([{ lines, title }], name).catch((e) => ({ error: e.message })).then((r) => console.log(JSON.stringify(r)));
    return;
  }
  if (msg.files !== undefined) { // gP
    files(msg.files).then((list) => ({ files: list.map((f) => ({ ...f, time: Math.floor(f.time / 1000) })) }), (e) => ({ error: e.message })).then((r) => console.log(JSON.stringify(r)));
    return;
  }
  if (msg.volumes !== undefined) {
    loadVolumes().then((list) => ({ volumes: findVolumes(list, msg.volumes) })).catch((e) => ({ error: e.message })).then((r) => console.log(JSON.stringify(r)));
    return;
  }
  if (msg.web) {
    const open = ({ q, who, picked }) => {
      const p = new URLSearchParams({ q, who: who || '', v: (picked || []).join(',') });
      console.log(JSON.stringify({ open: `http://127.0.0.1:${server.address().port}/ministry?${p}` }));
    };
    if (msg.web.find === undefined) open(msg.web);
    else loadVolumes().then((list) => { const f = readFind(list, msg.web.find); open({ ...f, picked: f.picked.map((v) => list.indexOf(v)) }); })
      .catch((e) => console.log(JSON.stringify({ error: e.message })));
    return;
  }
  // gb and gB, the abbreviation of a word, and gz: a one-time order to the page, not something for a page that opens later
  if (msg.bible || msg.hint || msg.adjust) { for (const c of clients) send(c, msg); return; }
  Object.assign(state, msg);
  for (const c of clients) send(c, msg);
}).on('close', () => process.exit(0));
