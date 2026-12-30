// What a note shows, "![Outline](~/Documents/outline.pdf)": the pages of a PDF as pictures, or a picture, for the
// preview, the phone and the Mac app's own editor (src/pdf.js). Only what a link in a note may open is read (links.mjs).
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { shownAt } from './links.mjs';

const run = promisify(execFile), isPdf = (path) => /\.pdf$/i.test(path);
async function find(to) {
  const { at, error } = await shownAt(to);
  if (error) throw new Error(error);
  const s = await stat(at);
  return { at, size: s.size, stamp: `${Math.round(s.mtimeMs)}-${s.size}` };
}

/* a picture: as it is, if every browser knows its kind and it is not large; else macOS makes a smaller JPEG or PNG */
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
const MOST = 2400, made = new Map(); // path -> {stamp, picture}
async function picture({ at, size, stamp }) {
  const ext = extname(at).toLowerCase(), type = TYPES[ext];
  if (size > 1e8) throw new Error('this picture is too large to show here');
  if (type && (size < 1.5e6 || /gif|webp/.test(type))) return { type, body: await readFile(at) };
  let m = made.get(at);
  made.delete(at);
  if (m?.stamp !== stamp) m = { stamp, picture: smaller(at, ext === '.png' ? 'png' : 'jpeg') };
  made.set(at, m);
  while (made.size > 8) made.delete(made.keys().next().value);
  try { return await m.picture; } catch {
    if (made.get(at) === m) made.delete(at);
    if (type) return { type, body: await readFile(at) };
    throw new Error('this picture could not be read');
  }
}
async function smaller(at, format) {
  const dir = await mkdtemp(join(tmpdir(), 'jot-picture-')), out = join(dir, 'picture');
  try {
    const { stdout } = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', at]);
    const most = Math.max(...[...stdout.matchAll(/pixel\w+: (\d+)/g)].map((m) => +m[1]));
    await run('/usr/bin/sips', ['-s', 'format', format, ...(format === 'jpeg' ? ['-s', 'formatOptions', '85'] : []), ...(most > MOST ? ['-Z', String(MOST)] : []), at, '--out', out]);
    return { type: 'image/' + format, body: await readFile(out) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

// it says something about every PDF that is not quite in order, and Vim would show that as an error
const library = () => { globalThis.$libmupdf_wasm_Module ||= { print() {}, printErr() {} }; return import('mupdf'); };
const kept = new Map(); // path -> {stamp, doc}, the last few that were asked for
async function read({ at, size, stamp }) {
  if (size > 3e8) throw new Error('this PDF is too large to show here');
  let d = kept.get(at);
  kept.delete(at);
  if (d?.stamp !== stamp) d = { stamp, doc: Promise.all([library(), readFile(at)]).then(([mupdf, bytes]) => {
    const doc = mupdf.Document.openDocument(bytes, 'application/pdf');
    if (doc.needsPassword()) throw new Error('this PDF needs a password');
    return { mupdf, doc };
  }) };
  kept.set(at, d); // the newest is last
  while (kept.size > 3) kept.delete(kept.keys().next().value);
  try { return { stamp, ...await d.doc }; } catch (e) { if (kept.get(at) === d) kept.delete(at); throw e; }
}
function withPage(doc, n, fn) {
  const page = doc.loadPage(n);
  try { const [x, y, x1, y1] = page.getBounds(); return fn(page, x1 - x, y1 - y); } finally { page.destroy(); }
}

/** {stamp, pages: [[width, height]]}, or {stamp, picture: true}; the stamp changes with the file */
export async function pdfInfo(to) {
  const file = await find(to);
  if (!isPdf(file.at)) return { stamp: file.stamp, picture: true };
  const { stamp, doc } = await read(file);
  return { stamp, pages: Array.from({ length: doc.countPages() }, (_, i) => withPage(doc, i, (_, w, h) => [Math.round(w), Math.round(h)])) };
}

/** {type, body}: page n, from 0, as a JPEG about so many pixels wide; or the picture */
export async function pdfPage(to, n, width) {
  const file = await find(to);
  if (!isPdf(file.at)) return picture(file);
  const { mupdf, doc } = await read(file);
  if (!Number.isInteger(n) || n < 0 || n >= doc.countPages()) throw new Error('no such page');
  return withPage(doc, n, (page, w, h) => {
    // a page may be very long
    const scale = Math.min(Math.min(2400, Math.max(200, width || 0)) / w, 6000 / h);
    const drawn = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false);
    try { return { type: 'image/jpeg', body: Buffer.from(drawn.asJPEG(88, false)) }; } finally { drawn.destroy(); }
  });
}

/** GET /pdf?to=LINK, and with &n=PAGE&w=WIDTH a page of it: {code, type, body, cache}. Not for other web pages */
export async function pdfAnswer(req) {
  const from = req.headers['sec-fetch-site'], p = new URL(req.url, 'http://x').searchParams, to = p.get('to') || '';
  if (req.method !== 'GET' || (from && from !== 'same-origin')) return { code: 405, type: 'text/plain; charset=utf-8', body: 'no', cache: 'no-store' };
  try {
    // the address of a page has the stamp of the file in it
    if (p.has('n')) return { code: 200, ...await pdfPage(to, +p.get('n'), +p.get('w')), cache: 'private, max-age=604800' };
    return { code: 200, type: 'application/json', body: JSON.stringify(await pdfInfo(to)), cache: 'no-store' };
  } catch (e) { return { code: 404, type: 'application/json', body: JSON.stringify({ error: e.message }), cache: 'no-store' }; }
}
