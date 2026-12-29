import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import * as mupdf from 'mupdf';
import { page } from './formatted.js';
import { embeds } from './pdf.js';
import { inline } from './render.js';

const top = realpathSync(mkdtempSync(join(tmpdir(), 'jot-pdf-')));
test.after(() => rmSync(top, { recursive: true, force: true }));
mkdirSync(join(top, 'docs')); mkdirSync(join(top, 'notes'));
process.env.JOT_ORIGINALS = join(top, 'docs');
const { pdfAnswer, pdfInfo, pdfPage } = await import('../pdf-view.mjs');
const link = (p) => '~/' + relative(homedir(), join(top, p)).split('/').map(encodeURIComponent).join('/');
const make = (path, pages) => {
  const doc = new mupdf.PDFDocument();
  for (let i = 0; i < pages; i++) doc.insertPage(-1, doc.addPage([0, 0, 200, 300], 0, {}, ''));
  writeFileSync(join(top, path), doc.saveToBuffer('').asUint8Array());
};
make('docs/a b.pdf', 2); make('out.pdf', 1);
writeFileSync(join(top, 'docs/bad.pdf'), 'not a pdf'); writeFileSync(join(top, 'docs/a.txt'), 'x');

test('a PDF with ! before its link is shown; only its name is shared', () => {
  assert.equal(inline('![Talk](~/docs/a.pdf)'), '<a data-to="~/docs/a.pdf" data-pdf role="link" tabindex="0">Talk</a>');
  assert.match(inline('![Talk](~/docs/a.txt)'), /^!<a data-to="~\/docs\/a.txt" role/);
  assert.doesNotMatch(inline('[Talk](~/docs/a.pdf)'), /data-pdf/);
  assert.deepEqual(embeds('see ![a](~/a.pdf) `![b](~/b.pdf)` [c](~/c.pdf) ![d](~/D.PDF)'), ['~/a.pdf', '~/D.PDF']);
  const shared = page(['![Talk](~/docs/a.pdf)']);
  assert.ok(shared.includes('>Talk</p>') && !shared.includes('docs'));
});

test('its pages come as pictures, only from the originals, and follow the file', async () => {
  const to = link('docs/a b.pdf'), info = await pdfInfo(to);
  assert.deepEqual(info.pages, [[200, 300], [200, 300]]);
  const jpg = await pdfPage(to, 1, 400), pix = new mupdf.Image(jpg);
  assert.deepEqual([pix.getWidth(), pix.getHeight()], [400, 600]);
  for (const n of [-1, 2, NaN]) await assert.rejects(pdfPage(to, n, 400), /no such page/);
  for (const bad of [link('out.pdf'), link('docs/none.pdf'), link('docs/bad.pdf'), link('docs/a.txt'), 'https://example.org/a.pdf', '']) await assert.rejects(pdfInfo(bad), undefined, bad);
  make('docs/a b.pdf', 3);
  const now = await pdfInfo(to);
  assert.equal(now.pages.length, 3);
  assert.notEqual(now.stamp, info.stamp);
  assert.equal((await pdfAnswer({ method: 'GET', url: '/pdf?to=' + encodeURIComponent(to), headers: { 'sec-fetch-site': 'cross-site' } })).code, 405);
});

test('the phone gets them from its server', async () => {
  const port = 21000 + process.pid % 20000, at = `http://localhost:${port}/pdf?`;
  const server = spawn('node', [new URL('../phone.mjs', import.meta.url).pathname], { env: { ...process.env, JOT_PHONE_TEST: '1', PORT: port, JOT_NOTES: join(top, 'notes'), JOT_BACKUP: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((ok, no) => { server.stdout.once('data', ok); server.once('exit', () => no(new Error('the server stopped'))); });
    const to = link('docs/a b.pdf'), { pages } = await (await fetch(at + new URLSearchParams({ to }))).json();
    assert.equal(pages.length, 3);
    const r = await fetch(at + new URLSearchParams({ to, n: 0, w: 400 }));
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual([...new Uint8Array(await r.arrayBuffer()).slice(0, 2)], [0xff, 0xd8]);
    const no = await fetch(at + new URLSearchParams({ to: link('out.pdf') }));
    assert.equal(no.status, 404);
    assert.match((await no.json()).error, /only files in/);
  } finally { server.kill(); }
});
