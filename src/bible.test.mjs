import test from 'node:test';
import assert from 'node:assert/strict';
import { noteRefs, tidyRefs } from './bible.js';
import { render } from './render.js';
import { findVerse, verseQuery } from '../verse-search.mjs';

const refs = (t) => noteRefs(t.split('\n')).map((l) => l.map((r) => r.display).join(' | '));

test('short references take the book named last, in outline order', () => {
  assert.deepEqual(refs(`I. Romans reveals God in creation:
A. Seen by the things created—1:19-20.
B. Holds the universe—Col. 1:16-17; Heb. 1:3; 11:3; Psa. 19:1-6.
II. Romans reveals God in condemnation:
B. The wrath of God—1:18; 2:2-3, 16; 1:32.
C. Whatever the law says—3:19.
D. None righteous—vv. 10-12; cf. v. 23:`), ['', 'Rom. 1:19-20', 'Col. 1:16-17 | Heb. 1:3; 11:3 | Psa. 19:1-6', '', 'Rom. 1:18; 2:2-3, 16; 1:32', 'Rom. 3:19', 'Rom. 3:10-12 | Rom. 3:23']);
  assert.deepEqual(refs('I. First Peter 1:20 says\nA. More—v. 2\nB. Chapter 3 of 1 John:\n1. So—v. 8b; 4:10:\nII. John 6 is about bread—v. 35.'), ['1 Pet. 1:20', '1 Pet. 1:2', '', '1 John 3:8b | 1 John 4:10', 'John 6:35']);
});

test('notes and quotes do not change what the next point means; times and people are not verses', () => {
  assert.deepEqual(refs('I. Grace—Eph. 2:8.\nmy note: John 3:16, v. 17\n> Rom. 8:2 For the law\nA. Gift—v. 9.'), ['Eph. 2:8', 'John 3:16 | John 3:17', 'Rom. 8:2', 'Eph. 2:9']);
  assert.deepEqual(refs('12/21/2026 1:05 PM\nSpeaker: Ed 1:10 PM\nI. Eph. 1:3\nmeet at 2:30, or 3:15 pm, room 9:99\nA. John and Mark went—1:4'), ['', '', 'Eph. 1:3', '', 'Eph. 1:4']);
  assert.deepEqual(refs('see 3:16 and v. 4'), ['']);
});

test('they are links in the preview and are found', () => {
  assert.match(render(['I. Romans:', 'A. *All* sinned—3:23.'])[1].html, /data-ref="Rom\. 3:23">3:23</);
  assert.deepEqual(findVerse('I. Romans:\nA. All sinned—3:23.', verseQuery('rom 3:23')), [2]);
});

test('a scripture reading gets the usual book names', () => {
  assert.equal(tidyRefs('eph 1:3-6; 1 pet 1:2, 15; 2:19;rom 8:29'), 'Eph. 1:3-6; 1 Pet. 1:2, 15; 2:19;Rom. 8:29');
  assert.equal(tidyRefs('psalm 22; john 14-16'), 'Psa. 22; John 14-16');
  assert.equal(tidyRefs('Eph. 1:3-6; see handout'), 'Eph. 1:3-6; see handout');
});
