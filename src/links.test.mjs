import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { linkAt, target } from './links.js';
import { inline } from './render.js';
import { page } from './formatted.js';

const top = realpathSync(mkdtempSync(join(tmpdir(), 'jot-links-')));
test.after(() => rmSync(top, { recursive: true, force: true }));
mkdirSync(join(top, 'notes/Term 1'), { recursive: true }); mkdirSync(join(top, 'docs'));
process.env.JOT_NOTES = join(top, 'notes'); process.env.JOT_ORIGINALS = join(top, 'docs');
const { follow, webApp } = await import('../links.mjs');

test('links to notes, Apple Notes and files are shown, and only named when shared', () => {
  assert.equal(inline('[Romans 8 "a"](Term%201/Romans%208.md)'), '<a data-to="Term%201/Romans%208.md" role="link" tabindex="0">Romans 8 &quot;a&quot;</a>');
  assert.match(inline('see Rom. 8:2 [x](applenotes:note/AB-1) Rom. 8:3'), /cm-ref.*<a data-to="applenotes:note\/AB-1" href="applenotes:note\/AB-1".*>x<\/a>.*cm-ref/);
  for (const bad of ['javascript:alert(1)//.md', 'file:///etc/x.md', '/etc/x.md', 'applenotes:other', 'x.html']) assert.doesNotMatch(inline(`[x](${bad})`), /<a/);
  const shared = page(['[Talk](~/docs/a.pdf) and [web](https://example.org)']);
  assert.ok(shared.includes('Talk and <a href="https://example.org"') && !shared.includes('docs'));
});

test('the link at a place in the line', () => {
  const line = 'a [b](c.md) [d](https://e.org)';
  assert.deepEqual([0, 3, 13].map((at) => linkAt(line, at)), ['', 'c.md', 'https://e.org']);
  assert.deepEqual([target('~/a%20b.pdf'), target('a%20b.md'), target('%zz.md'), target('javascript:x.md')], [{ file: 'a b.pdf' }, { note: 'a b.md' }, {}, {}]);
});

test('a link opens a note in the notes folder and a document in the originals, nothing else', async () => {
  const opened = [], go = (to) => follow(to, async (args) => { opened.push(...args); }), home = (p) => '~/' + relative(homedir(), join(top, p)).split('/').map((x) => encodeURIComponent(x).replace('(', '%28').replace(')', '%29')).join('/');
  writeFileSync(join(top, 'notes/Term 1/a.md'), 'a'); writeFileSync(join(top, 'out.md'), 'x'); writeFileSync(join(top, 'out.pdf'), 'x');
  for (const f of ['t (1).pdf', 'run.command', 'run.sh']) writeFileSync(join(top, 'docs', f), 'x');
  symlinkSync(join(top, 'out.pdf'), join(top, 'docs/link.pdf'));
  assert.deepEqual(await go('Term%201/a.md'), { note: join(top, 'notes/Term 1/a.md'), path: 'Term 1/a.md' });
  assert.deepEqual(await go(home('docs/t (1).pdf')), {});
  assert.deepEqual(await go('applenotes:note/AB-1'), {});
  assert.deepEqual(opened, [join(top, 'docs/t (1).pdf'), 'applenotes:note/AB-1']);
  for (const bad of ['../out.md', 'none.md', home('out.pdf'), home('docs/link.pdf'), home('docs/none.pdf'), home('docs/run.command'), home('docs/run.sh'), 'javascript:x']) assert.ok((await go(bad)).error, bad);
  assert.equal(opened.length, 2);
});

test('a hymn opens in the installed atlcs.app, else in the browser', { skip: process.platform !== 'darwin' }, async () => {
  const dir = join(top, 'Applications'), hymn = 'https://atlcs.app/#songs/hymnal/english_hymnal/499';
  const make = (name, id, start) => {
    mkdirSync(join(dir, name, 'Contents'), { recursive: true });
    writeFileSync(join(dir, name, 'Contents/Info.plist'), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>Manifest</key><dict><key>start_url</key><string>${start}</string></dict></dict></plist>`);
  };
  make('Other.app', 'com.apple.Safari.WebApp.1', 'https://example.org/'); make('Fake.app', 'com.fake', 'https://atlcs.app/'); mkdirSync(join(dir, 'Empty.app'));
  assert.equal(await webApp(hymn, dir), null);
  make('ACS.app', 'com.apple.Safari.WebApp.2', 'https://atlcs.app/#home');
  assert.equal(await webApp(hymn, dir), join(dir, 'ACS.app'));
  const run = async (to, app, fails) => { const seen = []; await follow(to, async (args) => { seen.push(args); if (fails && args[0] === '-a') throw new Error('no'); }, async () => app); return seen; };
  assert.deepEqual(await run(hymn, '/A.app'), [['-a', '/A.app', hymn]]);
  assert.deepEqual(await run(hymn, null), [[hymn]]);
  assert.deepEqual(await run(hymn, '/A.app', true), [['-a', '/A.app', hymn], [hymn]]);
  for (const other of ['https://atlcs.app.example.org/', 'https://example.org/']) assert.deepEqual(await run(other, '/A.app'), [[other]]);
});
