// node find-notes.mjs FOLDER "eph 4:4" | "eph 4"
// Prints {path: [line, ...]} of the notes that mention any of those verses, or null when the
// query is not a reference.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findVerse, verseQuery } from './verse-search.mjs';

const [dir, q] = process.argv.slice(2);
if (q !== undefined) {
  const want = verseQuery(q);
  if (!want) console.log('null');
  else {
    const out = {};
    for (const f of await readdir(dir, { recursive: true })) {
      if (!f.endsWith('.md') || /(^|\/)\./.test(f)) continue;
      const lines = findVerse(await readFile(join(dir, f), 'utf8'), want);
      if (lines.length) out[join(dir, f)] = lines;
    }
    console.log(JSON.stringify(out));
  }
}
