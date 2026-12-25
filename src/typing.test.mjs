import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { counter, speakerAt, typedIn } from './typing.js';

/** A text box: type(char), back(n) and so on, a fifth of a second between keys */
function box(text = '', note = 'x.md') {
  const runs = [], b = { text, at: text.length, note, now: 1000, runs };
  const c = counter((r) => runs.push(r), () => b.text.split('\n'), () => b.now);
  b.put = (s, take = 0, hand) => {
    const old = b.text, from = b.at - take;
    b.text = old.slice(0, from) + s + old.slice(b.at);
    b.at = from + s.length;
    const t = typedIn(old, b.text);
    if (t) c.typed({ note: b.note, ...t, hand });
  };
  b.type = (s) => { for (const ch of s) { b.now += 0.2; if (ch === '\n') { b.text = b.text.slice(0, b.at) + '\n' + b.text.slice(b.at); b.at++; } else b.put(ch); } };
  b.back = (n) => { b.text = b.text.slice(0, b.at - n) + b.text.slice(b.at); b.at -= n; };
  b.end = () => { c.end(); return runs; };
  return b;
}

test('characters that stayed, those typed by hand, and corrections', () => {
  const b = box();
  b.type('Grace adn'); b.back(2); b.type('nd peace');
  const [r] = b.end();
  assert.deepEqual([r.chars, r.hand, r.fixes, r.speaker, r.note], [15, 17, 1, '', 'x.md']);
  assert.equal(r.active, 3.2); // from the first character to the last
});

test('an abbreviation counts as text but not as typed', () => {
  const b = box();
  b.type('x');
  b.now += 0.2;
  b.put('Christ ', 1, 1); // x and a space
  b.type('is');
  const [r] = b.end();
  assert.deepEqual([r.chars, r.hand, r.fixes], [9, 4, 0]);
});

test('a suggestion or a correction of the keyboard is not typed by hand, nor one of yours', () => {
  const b = box();
  b.type('teh');
  b.put('the', 3);
  b.type(' en');
  b.put('d of all', 0);
  const [r] = b.end();
  assert.deepEqual([r.chars, r.hand, r.fixes], ['the end of all'.length, 6, 0]);
});

test('pauses over five seconds are not typing, and five minutes end a run', () => {
  const b = box();
  b.type('ab'); b.now += 60; b.type('cd'); b.now += 301; b.type('ef');
  const [one, two] = b.end();
  assert.deepEqual([one.chars, one.active, two.chars, two.active], [4, 0.4, 2, 0.2]);
  assert(two.began > one.last + 300);
});

test('each speaker has a run, and what comes before the first one is that speaker’s', () => {
  const b = box();
  b.type('Title');
  b.text = 'Speaker: Ron K. (7:30 PM)\nTitle\n'; b.at = b.text.length;
  b.type('more');
  b.text += '\nSpeaker: Ed M. (8:10 PM)\n'; b.at = b.text.length;
  b.type('other');
  assert.deepEqual(b.end().map((r) => [r.speaker, r.chars]), [['Ron K.', 9], ['Ed M.', 5]]);
  const lines = ['# T', 'Speaker: A', 'I. One', 'Speakers: B, C (9:00 AM)', 'x'];
  assert.deepEqual([0, 2, 4].map((n) => speakerAt(lines, n).name), ['A', 'A', 'B, C']);
  assert.equal(speakerAt(['I. One', 'x', 'Speaker: B'], 1).name, '');
});

test('nothing typed is no run', () => {
  const b = box();
  b.type('\n\n');
  assert.deepEqual(b.end(), []);
});

test('the log: one line for each run, once; off; renamed notes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jot-typing-')), file = join(dir, '.typing');
  const run = (code) => execFileSync(process.execPath, ['--input-type=module', '-e', `import { record, moved } from ${JSON.stringify(new URL('../typing.mjs', import.meta.url).href)}; ${code}`], { env: { ...process.env, JOT_NOTES: dir } });
  const lines = () => readFileSync(file, 'utf8').trimEnd().split('\n').map((l) => l.split('\t'));
  const r = { began: 100, last: 160, active: 42.5, chars: 200, speaker: 'Ron\tK.', note: 'a/x.md', hand: 150, fixes: 3 };
  try {
    writeFileSync(file, '50\t60\t9.0\t30\t\ta/x.md\n'); // as Vim wrote it at first
    const bad = [{ ...r, note: '../x.md' }, { ...r, chars: 'many' }, null, { ...r, chars: 0 }];
    run(`const r = ${JSON.stringify([r, r, ...bad])}; await record(r, 'phone'); await record(r, 'phone'); await record(null, 'phone');`);
    assert.equal(lines().length, 2);
    assert.deepEqual(lines()[1].slice(0, 9), ['100', '160', '42.5', '200', 'Ron K.', 'a/x.md', '150', '3', 'phone']);
    run("await moved((p) => (p === 'a/x.md' ? 'b/y.md' : p))");
    assert.deepEqual(lines().map((f) => [f[5], f.length]), [['b/y.md', 6], ['b/y.md', 10]]);
    writeFileSync(join(dir, '.typing-off'), '');
    run(`await record([${JSON.stringify({ ...r, began: 101 })}], 'click')`);
    assert.equal(lines().length, 2);
  } finally { rmSync(dir, { recursive: true }); }
});
