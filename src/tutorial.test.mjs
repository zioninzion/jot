import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lessons } from './lessons.js';

test('tutorial has stable, distinct progress keys and playable lessons', () => {
  const ids = new Set(['current']);
  for (const {id, title, intro, start, steps, keys} of lessons) {
    assert(!ids.has(id), id);
    ids.add(id);
    assert(title && intro && start && steps.length && keys.length, id);
    for (const [action, hint, result] of steps) assert(action && hint && result, id);
  }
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
