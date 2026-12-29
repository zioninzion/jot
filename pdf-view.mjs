// The pages of a PDF that a note shows, "![Outline](~/Documents/outline.pdf)", as pictures: for the preview,
// the phone and the Mac app's own editor (src/pdf.js). Only what a link in a note may open is read (links.mjs).
import { readFile, stat } from 'node:fs/promises';
import { pdfAt } from './links.mjs';

const kept = new Map(); // path -> {stamp, doc}, the last few that were asked for
async function read(to) {
  const { at, error } = await pdfAt(to);
  if (error) throw new Error(error);
  const s = await stat(at), stamp = `${Math.round(s.mtimeMs)}-${s.size}`;
  if (s.size > 3e8) throw new Error('this PDF is too large to show here');
  let d = kept.get(at);
  kept.delete(at);
  if (d?.stamp !== stamp) d = { stamp, doc: Promise.all([import('mupdf'), readFile(at)]).then(([mupdf, bytes]) => {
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

/** {stamp, pages: [[width, height]]}; the stamp changes with the file */
export async function pdfInfo(to) {
  const { stamp, doc } = await read(to);
  return { stamp, pages: Array.from({ length: doc.countPages() }, (_, i) => withPage(doc, i, (_, w, h) => [Math.round(w), Math.round(h)])) };
}

/** Page n, from 0, as a JPEG about so many pixels wide */
export async function pdfPage(to, n, width) {
  const { mupdf, doc } = await read(to);
  if (!Number.isInteger(n) || n < 0 || n >= doc.countPages()) throw new Error('no such page');
  return withPage(doc, n, (page, w, h) => {
    // a page may be very long
    const scale = Math.min(Math.min(2400, Math.max(200, width || 0)) / w, 6000 / h);
    const picture = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false);
    try { return Buffer.from(picture.asJPEG(88, false)); } finally { picture.destroy(); }
  });
}

/** GET /pdf?to=LINK, and with &n=PAGE&w=WIDTH a page of it: {code, type, body, cache}. Not for other web pages */
export async function pdfAnswer(req) {
  const from = req.headers['sec-fetch-site'], p = new URL(req.url, 'http://x').searchParams, to = p.get('to') || '';
  if (req.method !== 'GET' || (from && from !== 'same-origin')) return { code: 405, type: 'text/plain; charset=utf-8', body: 'no', cache: 'no-store' };
  try {
    // the address of a page has the stamp of the file in it
    if (p.has('n')) return { code: 200, type: 'image/jpeg', body: await pdfPage(to, +p.get('n'), +p.get('w')), cache: 'private, max-age=604800' };
    return { code: 200, type: 'application/json', body: JSON.stringify(await pdfInfo(to)), cache: 'no-store' };
  } catch (e) { return { code: 404, type: 'application/json', body: JSON.stringify({ error: e.message }), cache: 'no-store' }; }
}
