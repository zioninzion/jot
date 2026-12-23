import test from 'node:test';
import assert from 'node:assert/strict';
import { fileName, folderName, noteOf, readOutline, textRows } from '../import.mjs';

const read = (t, o) => { const r = readOutline(textRows(t)); return r.messages.map((m) => ({ m, name: fileName(m, r.messages.length > 1), ...noteOf(m, o) })); };

test('messages, levels, wrapped lines and hyphens', () => {
  const [a, b] = read(`Contents
1. First
2. Second
Message One
The Body of Christ
Scripture Reading: Eph. 1:22-23;
4:4
I. The church is the Body, and it has been re-
deemed by the all-
inclusive Christ—Eph. 1:23:
A. A point that ends with v.
4 and goes on.
1. One
2. Two
a. Small
1) Smaller
B. Next
H. Not next
II.Second point
Message Two
Life
I. Only one`);
  assert.equal(a.text, `# The Body of Christ
Message One
Scripture Reading: Eph. 1:22-23; 4:4

I. The church is the Body, and it has been redeemed by the all-inclusive Christ—Eph. 1:23:
    A. A point that ends with v. 4 and goes on.
        1. One
        2. Two
            a. Small
                1) Smaller
    B. Next H. Not next

II. Second point
`);
  assert.equal(a.off, 0);
  assert.equal(a.m.warnings.length, 1);
  assert.equal(a.name, '01 The Body of Christ.md');
  assert.equal(b.text, '# Life\nMessage Two\n\nI. Only one\n');
});

test('I after H is a letter, and I after a main point is a number', () => {
  const [n] = read('T\nI. a\n' + [...'ABCDEFGHIJ'].map((c) => `${c}. x`).join('\n') + '\nII. b\nA. c\nIII. d\nIV. e\nV. f');
  assert.deepEqual(n.m.items.map((i) => i.kind), [0, ...Array(10).fill(1), 0, 1, 0, 0, 0]);
  assert.equal(n.off, 0);
});

test('printed verses are left out, or kept as quotes', () => {
  const t = 'T\n\nI. God is love—1 John 4:8.\n1 John 4:8—He who does not love has not known\nGod, because God is love.\nII. Next';
  assert.equal(read(t)[0].text, '# T\n\nI. God is love—1 John 4:8.\n\nII. Next\n');
  assert.match(read(t, { verses: true })[0].text, /4:8\.\n> 1 John 4:8—He who does not love has not known God, because God is love\.\n\nII/);
});

test('names', () => {
  assert.equal(folderName('/x/Dec Semi 27 Outline expanded.pdf'), 'Dec Semi 27');
  assert.equal(folderName('/x/2024JulyTrainingOutlines.pdf'), '2024 July Training');
  assert.equal(folderName('/x/2023/Labor Day/Outline.pdf'), 'Labor Day 2023');
  assert.equal(folderName('/x/Labor Day/2020/Outline.pdf'), 'Labor Day 2020');
});
