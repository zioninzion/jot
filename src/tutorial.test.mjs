import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lessons, screenAt } from './lessons.js';
import { keyOf, PLAY } from './practice.js';

test('tutorial has stable, distinct progress keys and playable lessons', () => {
  const ids = new Set(['current']);
  for (const {id, title, intro, start, steps, keys} of lessons) {
    assert(!ids.has(id), id);
    ids.add(id);
    assert(title && intro && start && steps.length && keys.length, id);
    for (const [action, hint, result] of steps) assert(action && hint && result, id);
  }
});

test('guided text appears letter by letter, and commands wait for their last key', () => {
  const [start, edit] = lessons;
  assert.equal(screenAt(start, 3), '# Grace\n│');
  assert.equal(screenAt(start, 3, 3), '# Grace\nI. │');
  assert.equal(screenAt(start, 1, 1), 'INSERT   #│');
  assert.equal(screenAt(edit, 1, 1), screenAt(edit, 1));
  // every step that is typed out, not a shortcut of two letters
  for (const l of lessons) l.steps.forEach(([action], i) => {
    if (action.length < 3 || /^(@|Ctrl-|Shift-|Enter$|Esc$|Tab$)/.test(action)) return;
    assert(screenAt(l, i, 2).includes(action.slice(0, 2) + '│'), action);
  });
});

test('shortcut guide covers Jot Vim mappings and commands', () => {
  const plugin = readFileSync(new URL('../vim/plugin/jot.vim', import.meta.url), 'utf8');
  const guide = lessons.flatMap(l => l.keys.flat()).join(' ');
  const labels = lessons.flatMap(l => l.keys.flatMap(([label]) => label.split(' · ')));
  for (const [, key] of plugin.matchAll(/^\s*[in](?:nore)?map <buffer> <silent> (?:<expr> )?(\S+)/gm)) {
    const name = ({'<CR>':'Enter', '<Tab>':'Tab', '<S-Tab>':'Shift-Tab'})[key] || key.replace(/^<C-(.)>$/, 'Ctrl-$1');
    assert(labels.includes(name), name);
  }
  for (const [, command] of plugin.matchAll(/^command! (?:-\S+ )*(\w+)/gm)) {
    assert(guide.includes(':' + command), command);
  }
});

test('every lesson has a practice note, and its shortcuts can be ticked', () => {
  for (const { id, keys } of lessons) {
    assert.equal(PLAY[id]?.length, 2, id);
    const labels = keys.flatMap(([label]) => label.split(' · ')).flatMap(l => (/^(?:\S )+\S$/.test(l) ? l.split(' ') : [l]));
    assert(labels.some(l => keyOf(l)), id);
  }
  for (const [label, key] of Object.entries({ gd: 'gd', ':Speaker Alex Lee': ':Speaker', '/word': '/', '1–9': '1', 'jot import FILE': 'jot import', 'gy then c': 'gy then c', ciw: 'ciw', Autosave: '', size: '', '1:18': '' })) assert.equal(keyOf(label), key, label);
});
