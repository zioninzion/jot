// node find-notes.mjs FOLDER "eph 4:4" | "eph 4" | "words" | ""
// Prints {verse: is it a reference, notes: [[path, [line, ...], title], ...]}: the notes that mention any of
// those verses, or those with the words, best first; notes that are alike, and all of them for "", newest first.
// "in:campus words" looks only in that folder, "-in:campus words" in all others; "is:hidden" in the hidden notes.
// node find-notes.mjs FOLDER --finds    the notes with a Find: line, as {notes: [path, ...]}
import { find, notes, visible } from './note-index.mjs';

const [dir, q] = process.argv.slice(2);
if (q === '--finds') console.log(JSON.stringify({ notes: visible(await notes(dir, 'about')).filter((n) => n.finds).map((n) => n.file) }));
else if (q !== undefined) {
  const { verse, found } = await find(dir, q);
  console.log(JSON.stringify({ verse, notes: found.map((n) => [n.file, n.lines, n.title]) }));
}
