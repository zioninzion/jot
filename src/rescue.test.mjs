import test from 'node:test';
import assert from 'node:assert/strict';
import { forget, keep, recover } from './rescue.js';

function setup(limit = Infinity) {
  const m = new Map(), db = new Map();
  return {
    m, db,
    storage: { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, removeItem: (k) => m.delete(k),
      setItem: (k, v) => { if (v.length > limit) throw new Error('quota'); m.set(k, v); } },
    io: { get: async (s, k) => db.get(s + k), put: async (s, v, k) => { db.set(s + (k ?? v.id), v); } },
  };
}
const rec = (id, updated, text) => ({ note: { id, updated, text }, state: { json: text } });

test('a kept note comes back when it is newer than the saved one, and only then', async () => {
  const { m, db, storage, io } = setup();
  db.set('notesold', { id: 'old', updated: 5, text: 'before' });
  db.set('notesnew', { id: 'new', updated: 9, text: 'saved later' });
  m.set('theme', 'dark'); m.set('jot-rescue:bad', '{');
  for (const r of [rec('old', 6, 'last words'), rec('new', 8, 'stale'), rec('first', 1, 'never saved')]) keep(storage, r);
  await recover(storage, io);
  assert.deepEqual(['old', 'new', 'first'].map((id) => db.get('notes' + id).text), ['last words', 'saved later', 'never saved']);
  assert.deepEqual(db.get('kvstate:old'), { json: 'last words' });
  assert.equal(db.has('kvstate:new'), false);
  assert.deepEqual([...m.keys()], ['theme']);
});

test('saving forgets the kept copy, but not a newer one; a full storage keeps the text', () => {
  const { m, storage } = setup(60);
  keep(storage, { ...rec('a', 5, 'text'), state: 'x'.repeat(99) });
  assert.deepEqual(JSON.parse(m.get('jot-rescue:a')), { note: { id: 'a', updated: 5, text: 'text' } });
  forget(storage, { id: 'a', updated: 4 });
  assert.equal(m.size, 1);
  forget(storage, { id: 'a', updated: 5 });
  assert.equal(m.size, 0);
});
