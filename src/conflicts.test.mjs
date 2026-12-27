import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let NAME = 'Dec Semi/01 God’s plan.md';
const copyOf = (name) => name.replace('.md', '.sync-conflict-20261225-003129-XQ7LJ73.md');
let COPY = copyOf(NAME);
const BASE = '# Plan\n\nI. One point\nA. need to coem back\n';

/** A Mac's notes folder with a history: [[seconds from the start, text], ...] */
function mac(dir, saves) {
  mkdirSync(join(dir, 'Dec Semi'), { recursive: true });
  execFileSync('git', ['init', '-q', dir]);
  for (const [at, text] of saves) {
    writeFileSync(join(dir, NAME), text);
    const date = `${1790000000 + at} +0000`;
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '-m', 'x', '--no-gpg-sign', '--allow-empty'], { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '-m', 'x', '--no-gpg-sign'], { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  }
}
const put = (dir) => execFileSync(process.execPath, [join(ROOT, 'merge.mjs'), 'notes'], { env: { ...process.env, JOT_NOTES: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
const list = (dir) => readdirSync(dir).find((f) => f.startsWith('.versions-'));

/** This Mac has `here`, the other wrote `there` at 500; versions: what each saved along the way */
function twoMacs(here, there, mineSaves, theirSaves, check) {
  const top = mkdtempSync(join(tmpdir(), 'jot-')), a = join(top, 'a'), b = join(top, 'b');
  try {
    mac(a, mineSaves); mac(b, theirSaves);
    put(b);
    writeFileSync(join(a, '.versions-other'), readFileSync(join(b, list(b))));
    writeFileSync(join(a, NAME), here); writeFileSync(join(a, COPY), there);
    utimesSync(join(a, COPY), 1790000500, 1790000500);
    put(a);
    check(readFileSync(join(a, NAME), 'utf8'), existsSync(join(a, COPY)), a);
  } finally { rmSync(top, { recursive: true, force: true }); }
}

test('a copy from Syncthing goes into the note, and then to the trash', () => {
  const here = BASE.replace('One point', 'One great point') + 'B. More\n', there = BASE.replace('coem', 'come');
  twoMacs(here, there, [[0, BASE], [300, here]], [[10, BASE], [400, there]], (text, left, dir) => {
    assert.equal(text, here.replace('coem', 'come'));
    assert.equal(left, false);
    const [id] = readdirSync(join(dir, '.trash'));
    assert.equal(readFileSync(join(dir, '.trash', id, COPY), 'utf8'), there);
  });
});

test('a version that reached the other Mac only afterwards is not taken for the shared one', () => {
  // the other Mac received `here` at 900, after its own copy was put aside
  const here = BASE + 'B. More\nC. Much more\n', there = BASE.replace('coem', 'come');
  twoMacs(here, there, [[0, BASE], [300, here]], [[10, BASE], [400, there], [900, here]], (text) => assert.equal(text, here.replace('coem', 'come')));
});

test('without a version both had, or with the same words changed, both stay', () => {
  const here = BASE + 'B. More\n', there = BASE.replace('coem', 'come');
  twoMacs(here, there, [[0, BASE], [300, here]], [[400, there]], (text, left) => { assert.equal(text, here); assert(left); });
  const other = BASE.replace('coem', 'go');
  twoMacs(other, there, [[0, BASE], [300, other]], [[10, BASE], [400, there]], (text, left) => { assert.equal(text, other); assert(left); });
});

test('ideas written on two Macs all stay, also when they never had a version in common', () => {
  const [name, copy] = [NAME, COPY];
  NAME = 'ideas.md'; COPY = copyOf(NAME);
  try {
    const here = '# Ideas\n\n## Inbox\n- from here (1)\n- old\n\n## Vibe coding\n- mute\n', there = '# Ideas\n\n## Inbox\n- from there (2)\n- old\n\n## Vibe coding\n\n## Parked\n- later\n';
    twoMacs(here, there, [[0, here]], [[400, there]], (text, left, dir) => {
      assert.equal(text, '# Ideas\n\n## Inbox\n- from there (2)\n- from here (1)\n- old\n\n## Vibe coding\n- mute\n\n## Parked\n- later\n');
      assert.equal(left, false);
      assert.equal(readdirSync(join(dir, '.trash')).length, 1);
    });
    // with a version in common, what one of them deleted stays deleted, however many versions came after it
    const base = '# Ideas\n\n## Inbox\n- done\n- old\n', many = Array.from({ length: 20 }, (_, i) => [20 + i, base.replace('- done', `- new ${i}\n- done`)]);
    twoMacs(base.replace('- done\n', ''), base.replace('- done', '- new\n- done'), [[0, base], [300, base.replace('- done\n', '')]], [[10, base], ...many], (text, left) => {
      assert.equal(text, '# Ideas\n\n## Inbox\n- new\n- old\n');
      assert.equal(left, false);
    });
  } finally { NAME = name; COPY = copy; }
});

test('an idea from the phone or the Mac app is added, whatever version it was written on', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jot-'));
  try {
    writeFileSync(join(dir, 'ideas.md'), '# Ideas\n\n## Inbox\n- here\n');
    const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
      const { change } = await import(${JSON.stringify(join(ROOT, 'notes.mjs'))});
      console.log(JSON.stringify(await change({ path: 'ideas.md', base: 'unknown', text: '# Ideas\\n\\n## Inbox\\n- there\\n' }, 'phone')));`], { env: { ...process.env, JOT_NOTES: dir } }));
    assert.equal(out.text, '# Ideas\n\n## Inbox\n- there\n- here\n');
    assert.equal(readFileSync(join(dir, 'ideas.md'), 'utf8'), out.text);
    assert.deepEqual(readdirSync(dir), ['ideas.md']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('typing data from two Macs is put together, each run once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jot-')), run = (at, note, app = 'app') => [at, at + 9, '5.0', 20, 'Ron Kangas', note, 18, 1, app, 'Mac'].join('\t') + '\n';
  const copies = ['.sync-conflict-20261226-110711-XQ7LJ73.typing', '.sync-conflict-20261227-064150-5LOYVSF.typing'];
  try {
    execFileSync('git', ['init', '-q', dir]);
    writeFileSync(join(dir, 'new.md'), 'x\n');
    writeFileSync(join(dir, '.typing'), run(1000, 'a.md') + run(1500, 'old.md') + run(3000, 'c.md'));
    writeFileSync(join(dir, copies[0]), run(1000, 'a.md') + run(1500, 'new.md') + run(2000, 'b.md', 'phone'));
    writeFileSync(join(dir, copies[1]), run(1000, 'a.md') + run(4000, 'd.md'));
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '-m', 'x', '--no-gpg-sign'], { cwd: dir });
    put(dir);
    const all = run(1000, 'a.md') + run(1500, 'new.md') + run(2000, 'b.md', 'phone') + run(3000, 'c.md') + run(4000, 'd.md');
    assert.equal(readFileSync(join(dir, '.typing'), 'utf8'), all);
    assert(!readdirSync(dir).some((f) => f.includes('sync-conflict') || f.endsWith('~')));
    put(dir);
    assert.equal(readFileSync(join(dir, '.typing'), 'utf8'), all);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
