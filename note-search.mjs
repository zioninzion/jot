// What a search looks at in a note; used by find-notes.mjs (Vim), desk.mjs and the phone.
import { titleOf } from './src/edit.js';
import { plain, prepare } from './src/rank.js';

/** Its titles are the one in the list, the name of the file, with its folder too, and its first heading */
export function noteDoc(path, text) {
  const file = path.replace(/(\.study)?\.md$/, ''), heading = /^\s*#+\s+(?:Study: )?(.+)$/m.exec(text)?.[1] || '';
  return prepare([titleOf(path, text).title.replace(/^Study: /, ''), file.replace(/^.*\//, ''), file, heading], text);
}

/** "in:classes grace" looks only in folders whose name has a word that begins with classes, "-in:classes grace" in all others;
 *  a dash stands for a space. {words: the rest, here: (path) => is it to be searched} */
export function where(q) {
  const only = [], not = [];
  const words = q.replace(/(^|\s)(-?)in:(\S+)/gi, (_, a, no, name) => { if (plain(name)) (no ? not : only).push(` ${plain(name)}`); return a; }).trim();
  const has = (path) => { const dir = ` ${plain(path.replace(/[^/]*$/, ''))}`; return (n) => dir.includes(n); };
  return { words, here: (path) => !(only.length || not.length) || (only.every(has(path)) && !not.some(has(path))) };
}
