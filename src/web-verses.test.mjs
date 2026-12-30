// Verses from the web, for those without the Bible text, and the one login for them on the Mac
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fetchVerses, parseQuery, setLoader } from './bible.js';

const dir = mkdtempSync(join(tmpdir(), 'jot-lsm-'));
process.env.JOT_LSM = join(dir, 'in/lsm.json');
const { login, setLogin, verses } = await import('../web-verses.mjs');
setLoader(async () => ({ ok: false })); // no Bible text here
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('verses from the web: King James without a login, the Recovery Version with one, for everything', async (t) => {
  const asked = [];
  let status = 200;
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    asked.push([new URL(url).host, options.headers?.Authorization]);
    if (url.includes('lsm.org')) return status === 200 ? Response.json({ verses: [{ ref: 'Eph. 1:7', text: 'from LSM' }], copyright: '©' }) : new Response('no', { status });
    return Response.json({ verses: [{ chapter: 1, verse: 7, text: 'from\nKing James ' }] });
  });
  assert.deepEqual(await login(), { id: '', token: '' });
  let r = await verses('Eph. 1:7');
  assert.deepEqual([r.version, r.verses], ['KJV', [{ ref: 'Eph. 1:7', text: 'from King James' }]]);
  assert.match(r.copyright, /on the Mac/);

  await setLogin({ id: ' me ', token: 'secret' });
  assert.deepEqual(await login(), { id: 'me', token: 'secret' });
  assert.equal(statSync(process.env.JOT_LSM).mode & 0o777, 0o600);
  status = 401;
  assert.match((await verses('Eph. 1:7')).error, /did not accept/);
  status = 200;
  r = await verses('Eph. 1:7');
  assert.deepEqual([r.version, r.verses[0].text], ['RcV', 'from LSM']);
  assert.deepEqual(asked.at(-1), ['api.lsm.org', 'Basic ' + btoa('me:secret')]);
  assert.equal((await fetchVerses(parseQuery('Eph 1:7'), { translation: 'kjv' })).version, 'RcV'); // as PDFs and Vim ask

  assert.ok((await verses('hello')).error);
  assert.ok((await verses(undefined)).error);
  await setLogin({ id: '', token: '' });
  assert.equal(existsSync(process.env.JOT_LSM), false);
  assert.equal((await verses('Eph. 1:7')).version, 'KJV');
});
