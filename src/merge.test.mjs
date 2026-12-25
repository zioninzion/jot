import test from 'node:test';
import assert from 'node:assert/strict';
import { follow, merge, movedTo } from './merge.js';

const base = ['# Title', '', 'I. Grace is the first point', 'A. Some words about faith here', '  a note', '', 'II. The last one is love', ''].join('\n');
const edit = (...pairs) => pairs.reduce((s, [a, b]) => { assert(s.includes(a), a); return s.replace(a, b); }, base);

test('changes in different lines and in different words of one line are all kept', () => {
  assert.equal(merge(base, edit(['Grace', 'Mercy']), edit(['last', 'very last'])), edit(['Grace', 'Mercy'], ['last', 'very last']));
  assert.equal(merge(base, edit(['Some', 'Many']), edit(['faith', 'hope'])), edit(['Some', 'Many'], ['faith', 'hope']));
  assert.equal(merge(base, edit(['  a note\n', '']), edit(['love', 'love, always'])), edit(['  a note\n', ''], ['love', 'love, always']));
  assert.equal(merge(base, edit(['Some', 'Many']), edit(['faith here\n', 'faith here\nB. Another\n'])), edit(['Some', 'Many'], ['faith here\n', 'faith here\nB. Another\n']));
});

test('what both added in one place is kept, ours first', () => {
  const ideas = '# Ideas\n\n## Inbox\n- old one (2026-12-22)\n- backup (2026-12-22)\n\n## Doing now\n';
  assert.equal(merge(ideas, ideas.replace('Inbox\n', 'Inbox\n- track bursts\n- end space\n'), ideas.replace('backup (2026-12-22)\n', 'backup (2026-12-22)\n- pinch zoom\n')),
    '# Ideas\n\n## Inbox\n- track bursts\n- end space\n- old one (2026-12-22)\n- backup (2026-12-22)\n- pinch zoom\n\n## Doing now\n');
  assert.equal(merge('a\n', 'a\nfrom the mac\n', 'a\nwritten on phone\n'), 'a\nfrom the mac\nwritten on phone\n');
  assert.equal(merge('a\n', 'a\none two\n', 'a\none two three\n'), 'a\none two three\n'); // one goes on from the other
});

test('the same change on both sides counts once, and a last line break is no conflict', () => {
  assert.equal(merge(base, edit(['Grace', 'Mercy'], ['last', 'end']), edit(['Grace', 'Mercy'])), edit(['Grace', 'Mercy'], ['last', 'end']));
  assert.equal(merge('a\nb\n', 'a\nb', 'a changed\nb\n'), 'a changed\nb');
  assert.equal(merge('a', 'a\n', 'a'), 'a\n');
});

test('no words are joined or lost around a word that both sides touched', () => {
  assert.equal(merge('one two three four', 'one three four', 'one two new three four'), 'one new three four');
  assert.equal(merge('  one two', '  two', '  one new two'), '  new two');
  assert.equal(merge('need to coem back, all', 'need to come back, all', 'need to coem back, all of us'), 'need to come back, all of us');
  assert.equal(merge('a word here ', 'a word here', 'a good word here '), 'a good word here');
});

test('an older base will do: what both have by now is there once', () => {
  const now = 'a\nadded before\nb\n';
  assert.equal(merge('a\nb\n', now.replace('before\n', 'before\nfrom one side\n'), now.replace('b\n', 'b\nthe other\n').replace('added before\n', 'added before\nsomething else\n')),
    'a\nadded before\nfrom one side\nsomething else\nb\nthe other\n'.replace('added before', 'added before'));
});

test('the cursor stays with its line', () => {
  assert.equal(follow('a\nb here\nc', 'new\na\nb over here\nc', 1), 2);
  assert.equal(follow('a\nb', 'a\nb', 1), 1);
  assert.equal(movedTo('one two', 'new one two', 5), 9);
  assert.equal(movedTo('one two', 'one two more', 3), 3);
  assert.equal(movedTo('a\nb here\nc', 'new\na\nb here\nc\nd', 4), 8);
  assert.equal(movedTo('a\nb', 'a\nb\nc', 3), 3);
});

test('the same words changed in two ways is left to the reader', () => {
  assert.equal(merge(base, edit(['Grace', 'Mercy']), edit(['Grace', 'Peace'])), null);
  assert.equal(merge(base, edit(['A. Some words about faith here\n', '']), edit(['faith', 'hope'])), null);
  assert.equal(merge('a\n', 'a\nthe church is new now\n', 'a\nthe church is old now\n'), null);
});

test('nothing either side wrote is lost, and nothing it took out returns', () => {
  let seed = 7; const rand = (n) => (seed = (seed * 48271) % 2147483647) % n;
  let merged = 0;
  for (let round = 0; round < 3000; round++) {
    let id = 0;
    const src = Array.from({ length: 12 }, () => Array.from({ length: 6 }, () => 'w' + id++));
    const change = (who) => {
      const lines = src.map((l) => [...l]), put = [], gone = [];
      for (let k = 0; k < 3; k++) {
        const l = lines[rand(lines.length)], w = who + round + '_' + k, how = rand(4);
        if (how === 0) { gone.push(l.splice(rand(l.length), 1, w)[0]); put.push(w); }
        else if (how === 1) { l.splice(rand(l.length + 1), 0, w); put.push(w); }
        else if (how === 2) { lines.splice(rand(lines.length + 1), 0, [w, w + 'x']); put.push(w, w + 'x'); }
        else if (l.length > 1) gone.push(l.splice(rand(l.length), 1)[0]);
      }
      const text = lines.map((l) => l.join(' ')).join('\n');
      return { text, put: put.filter((w) => text.split(/\s/).includes(w)), gone };
    };
    const a = change('a'), b = change('b'), text = src.map((l) => l.join(' ')).join('\n'), got = merge(text, a.text, b.text);
    if (got === null) continue;
    merged++;
    const seen = got.split(/\s+/);
    for (const w of [...a.put, ...b.put]) assert.equal(seen.filter((x) => x === w).length, 1, `${w} in round ${round}`);
    for (const w of [...a.gone, ...b.gone]) assert(!seen.includes(w), `${w} came back in round ${round}`);
    for (const w of src.flat()) if (!a.gone.includes(w) && !b.gone.includes(w)) assert(seen.includes(w), `${w} lost in round ${round}`);
  }
  assert(merged > 1500, `only ${merged} merged`);
});
