// The phone's sync with the Mac (phone.mjs) when there are many notes
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('phone sync: many notes come in parts, newest first; nothing is listed when all is the same', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jot-sync-')), port = 20000 + process.pid % 20000;
  const put = (name, text, at) => { writeFileSync(join(dir, name), text); utimesSync(join(dir, name), at, at); };
  mkdirSync(join(dir, 'Classes'));
  for (let i = 0; i < 5; i++) put(`Classes/${i}.md`, `${i}\n` + 'word '.repeat(3e5), 1e9 + i); // 1.5 million characters each
  const server = spawn('node', [new URL('../phone.mjs', import.meta.url).pathname], { env: { ...process.env, JOT_PHONE_TEST: '1', PORT: port, JOT_NOTES: dir, JOT_QUOTES: join(dir, 'none'), JOT_BACKUP: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const sync = async (body) => (await fetch(`http://localhost:${port}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jot': '1' }, body: JSON.stringify(body) })).json();
  try {
    await new Promise((ok, no) => { server.stdout.once('data', ok); server.once('exit', () => no(new Error('the server stopped'))); });
    const have = {}, order = [];
    let r, turns = 0;
    do {
      r = await sync({ have });
      assert.ok(r.notes.length, 'each answer brings something');
      assert.equal(Object.keys(r.times).length, 5);
      if (r.more) assert.equal(r.mark, '');
      for (const n of r.notes) { have[n.path] = n.rev; order.push(n.path); }
    } while (r.more && ++turns < 9);
    assert.deepEqual(order, [4, 3, 2, 1, 0].map((i) => `Classes/${i}.md`));
    assert.ok(turns > 0 && r.mark);
    const mark = r.mark;
    r = await sync({ mark });
    assert.deepEqual([r.notes, r.gone, r.list, r.mark], [[], [], false, mark]);
    // what the phone opened goes to the Mac, and what was opened anywhere comes back, once
    r = await sync({ mark, opened: {}, openedMark: '' });
    assert.deepEqual([r.opened, r.mark], [{}, mark]);
    r = await sync({ mark, opened: { 'Classes/3.md': 5e11 }, openedMark: r.openedMark });
    assert.deepEqual([r.opened, r.mark], [{ 'Classes/3.md': 5e11 }, mark]);
    assert.equal((await sync({ mark, opened: {}, openedMark: r.openedMark })).opened, undefined);
    // something changed and something is gone: the phone is asked for its list, and then gets just that
    put('Classes/0.md', 'new', 1e9 + 9); rmSync(join(dir, 'Classes/1.md'));
    r = await sync({ mark });
    assert.deepEqual([r.notes, r.gone, r.list, r.mark], [[], [], true, '']);
    r = await sync({ have });
    assert.deepEqual([r.notes.map((n) => n.path), r.gone, r.more], [['Classes/0.md'], ['Classes/1.md'], false]);
    assert.ok(r.mark && r.mark !== mark);
  } finally { server.kill(); rmSync(dir, { recursive: true, force: true }); }
});
