// What a search looks at in a note; used by find-notes.mjs (Vim), desk.mjs and the phone.
import { titleOf } from './src/edit.js';
import { shown } from './src/lock.js';
import { plain, prepare } from './src/rank.js';
import { sortIn } from './src/sort.js';

/** Its titles are the one in the list, the name of the file, with its folder too, and its first heading */
export function noteDoc(path, whole) {
  const text = shown(whole);
  const file = path.replace(/(\.study)?\.md$/, ''), heading = /^\s*#+\s+(?:Study: )?(.+)$/m.exec(text)?.[1] || '';
  return prepare([titleOf(path, whole).title.replace(/^Study: /, ''), file.replace(/^.*\//, ''), file, heading], text);
}

/** "in:classes grace" looks only in folders whose name has a word that begins with classes, "-in:classes grace" in all others;
 *  a dash stands for a space. "is:hidden" looks only in hidden notes, which are left out otherwise.
 *  "sort:created" and the others are in src/sort.js.
 *  {words: the rest, sort: {by, back}, here: (path) => is it to be searched, hidden: are the hidden ones asked for} */
export function where(q) {
  const only = [], not = [];
  let hidden = false;
  const { words: rest, ...sort } = sortIn(q);
  q = rest.replace(/(^|\s)is:hidden(?=\s|$)/gi, (_, a) => { hidden = true; return a; });
  const words = q.replace(/(^|\s)(-?)in:(\S+)/gi, (_, a, no, name) => { if (plain(name)) (no ? not : only).push(` ${plain(name)}`); return a; }).trim();
  const has = (path) => { const dir = ` ${plain(path.replace(/[^/]*$/, ''))}`; return (n) => dir.includes(n); };
  return { words, sort, hidden, here: (path) => !(only.length || not.length) || (only.every(has(path)) && !not.some(has(path))) };
}
