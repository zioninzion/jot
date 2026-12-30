import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const { add, files } = await import('../embed.mjs');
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
  assert.equal(inline('![Talk](~/docs/a.pdf)'), '<a data-to="~/docs/a.pdf" data-show role="link" tabindex="0">Talk</a>');
  assert.match(inline('![Photo](~/docs/a.HEIC)'), /^<a data-to="~\/docs\/a.HEIC" data-show/);
  assert.match(inline('![Talk](~/docs/a.txt)'), /^!<a data-to="~\/docs\/a.txt" role/);
  assert.doesNotMatch(inline('[Talk](~/docs/a.pdf)'), /data-show/);
  assert.deepEqual(embeds('see ![a](~/a.pdf) `![b](~/b.pdf)` [c](~/c.pdf) ![d](~/D.PDF) ![e](~/e.jpg) ![f](~/f.txt)'), ['~/a.pdf', '~/D.PDF', '~/e.jpg']);
  const shared = page(['![Talk](~/docs/a.pdf)']);
  assert.ok(shared.includes('>Talk</p>') && !shared.includes('docs'));
});

test('its pages come as pictures, only from the originals, and follow the file', async () => {
  const to = link('docs/a b.pdf'), info = await pdfInfo(to);
  assert.deepEqual(info.pages, [[200, 300], [200, 300]]);
  const { body: jpg } = await pdfPage(to, 1, 400), pix = new mupdf.Image(jpg);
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

const png = (w, h) => { const p = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false); p.clear(200); return p.asPNG(); };
test('a picture comes as it is; HEIC and large ones are made into what a browser shows', async () => {
  const small = png(30, 20);
  writeFileSync(join(top, 'docs/small.png'), small);
  assert.equal((await pdfInfo(link('docs/small.png'))).picture, true);
  const got = await pdfPage(link('docs/small.png'), 0, 0);
  assert.deepEqual([got.type, got.body.equals(Buffer.from(small))], ['image/png', true]);
  if (process.platform !== 'darwin') return;
  writeFileSync(join(top, 'wide.png'), png(3000, 1000));
  execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', join(top, 'wide.png'), '--out', join(top, 'docs/wide.heic')], { stdio: 'ignore' });
  const { type, body } = await pdfPage(link('docs/wide.heic'), 0, 0), img = new mupdf.Image(body);
  assert.deepEqual([type, img.getWidth(), img.getHeight()], ['image/jpeg', 2400, 800]);
  writeFileSync(join(top, 'docs/bad.heic'), 'no');
  await assert.rejects(pdfPage(link('docs/bad.heic'), 0, 0), /could not be read/);
});

test('files to pick from, and dropped ones: a line that shows them, copied only from elsewhere', async () => {
  mkdirSync(join(top, 'docs/Week (1)/x.band'), { recursive: true });
  const odd = 'docs/Week (1)/한글 _a_ 50% [b]*.png'.normalize('NFD');
  for (const f of [odd, 'docs/Week (1)/x.band/in.png', 'docs/.hidden.png', 'pic.png']) writeFileSync(join(top, f), png(9, 9));
  const list = await files('week 한글');
  assert.equal(list.length, 1);
  assert.equal(list[0].folder, 'Week (1)');
  // the whole way: the line is drawn as one link, and the link finds the file
  const to = /^<a data-to="([^"]+)" data-show/.exec(inline(list[0].line))?.[1];
  assert.ok(to, list[0].line);
  assert.deepEqual(embeds(list[0].line), [to]);
  assert.equal((await pdfInfo(to)).picture, true);
  assert.ok(!(await files('')).some((f) => /in\.png|hidden|\.txt/.test(f.name)));
  assert.deepEqual(await files('nothing like it'), []);

  assert.deepEqual(await add([join(top, odd)]), { lines: [list[0].line], copied: '' });
  assert.ok(!existsSync(join(top, 'docs/In notes')));
  const one = await add([join(top, 'pic.png')]);
  assert.match(one.copied, /In notes$/);
  assert.equal((await pdfInfo(embeds(one.lines[0])[0])).picture, true);
  assert.deepEqual((await add([join(top, 'pic.png')])).lines, one.lines); // the same again
  writeFileSync(join(top, 'pic.png'), png(8, 8));
  assert.match((await add([join(top, 'pic.png')])).lines[0], /pic%202\.png/);
  assert.deepEqual(readdirSync(join(top, 'docs/In notes')).sort(), ['pic 2.png', 'pic.png']);
  await assert.rejects(add([join(top, 'docs/a.txt')]), /only PDFs and pictures/);
});
