// What a search looks at in a note; used by find-notes.mjs (Vim) and the phone.
import { titleOf } from './src/edit.js';
import { prepare } from './src/rank.js';

/** Its titles are the one in the list, the name of the file, with its folder too, and its first heading */
export function noteDoc(path, text) {
  const file = path.replace(/(\.study)?\.md$/, ''), heading = /^\s*#+\s+(?:Study: )?(.+)$/m.exec(text)?.[1] || '';
  return prepare([titleOf(path, text).title.replace(/^Study: /, ''), file.replace(/^.*\//, ''), file, heading], text);
}
