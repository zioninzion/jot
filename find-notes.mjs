// node find-notes.mjs FOLDER "eph 4:4" | "eph 4" | "words"
// Prints {verse: is it a reference, notes: [[path, [line, ...]], ...]}: the notes that mention any of those
// verses, in no order, or those with the words, best first. Notes that are alike: newest first.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { noteDoc } from './note-search.mjs';
import { bestLine, byTitle, rank } from './src/rank.js';
import { findVerse, verseQuery } from './verse-search.mjs';

const [dir, q] = process.argv.slice(2);
if (q !== undefined) {
  const want = /\d/.test(q) ? verseQuery(q) : null, all = [];
  for (const f of await readdir(dir, { recursive: true })) {
    if (!f.endsWith('.md') || /(^|\/)\./.test(f)) continue;
    const path = join(dir, f);
    all.push({ f, path, text: await readFile(path, 'utf8'), time: (await stat(path)).mtimeMs });
  }
  all.sort((a, b) => b.time - a.time);
  const notes = want ? all.map((n) => [n.path, findVerse(n.text, want)]).filter(([, lines]) => lines.length)
    : rank(all, q, (n) => noteDoc(n.f, n.text), true).map(({ item: n, score }) => [n.path, byTitle(score) ? [] : [bestLine(q, n.text.split('\n')) + 1].filter(Boolean)]);
  console.log(JSON.stringify({ verse: !!want, notes }));
}
