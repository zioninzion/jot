// What a search needs of every note, kept between searches, so that only notes that changed are read again.
//   notes(dir, 'about')  {title: with the speaker, refs: [line, book, from, to, ...], finds: has it a Find: line, hidden}
//   notes(dir, 'words')  what rank.js searches (prepare), with its lines
// It is kept outside the notes folder ($JOT_CACHE), which is synced and backed up; deleting it only costs
// the time to make it again.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { titleOf } from './src/edit.js';
import { hidden, shown } from './src/lock.js';
import { bestLine, byTitle, prepared, rank } from './src/rank.js';
import { sorted } from './src/sort.js';
import { created } from './created.mjs';
import { opened } from './opened.mjs';
import { noteDoc, where } from './note-search.mjs';
import { refLines, refsOf, verseQuery } from './verse-search.mjs';

const CACHE = process.env.JOT_CACHE || join(homedir(), process.platform === 'darwin' ? 'Library/Caches/jot' : '.cache/jot');
const SAVE = 1e6; // characters that changed before the index is written again; less is quicker to read each time

const FIND = /^\s*find:/i; // as in src/render.js

const KINDS = {
  about: {
    make: (path, text) => {
      const { title, who } = titleOf(path, text);
      return [title + (who ? ` · ${who}` : ''), refsOf(shown(text)), text.split('\n').some((l) => FIND.test(l)) ? 1 : 0, hidden(text) ? 1 : 0];
    },
    open: ([title, refs, finds, hidden]) => ({ title, refs, finds: !!finds, hidden: !!hidden }),
  },
  words: {
    make: (path, text) => { const d = noteDoc(path, text); return [d.titles, d.lines().join('\n')]; },
    open: ([titles, lines], n) => prepared(titles, lines, () => `${n.path.replace(/(\.study)?\.md$/, '')}\n${shown(readFileSync(n.file, 'utf8'))}`),
  },
};

// made by other code than this: made again
let code;
const version = () => (code ||= Promise.all(['note-index.mjs', 'note-search.mjs', 'verse-search.mjs', 'src/bible.js', 'src/edit.js', 'src/lock.js', 'src/rank.js'].map((f) => readFile(new URL(f, import.meta.url))))
  .then((all) => all.reduce((h, b) => h.update(b), createHash('sha1')).digest('hex')));

const kept = new Map(); // what this program has read already: file of the index -> {notes, unsaved}
async function load(file) {
  if (kept.has(file)) return kept.get(file);
  const got = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
  const k = { notes: new Map(got?.version === await version() ? Object.entries(got.notes) : []), unsaved: 0 };
  kept.set(file, k);
  return k;
}

/** Every note: [{path: in the folder, file, time, born: the file's own date, ...what `kind` gives}], newest first */
export async function notes(dir, kind) {
  const { make, open } = KINDS[kind], top = resolve(dir);
  const at = join(CACHE, `${createHash('sha1').update(top).digest('hex').slice(0, 12)}-${kind}.json`), k = await load(at);
  const paths = (await readdir(top, { recursive: true })).filter((f) => f.endsWith('.md') && !/(^|\/)\./.test(f));
  const all = (await Promise.all(paths.map(async (path) => {
    const file = join(top, path), s = await stat(file).catch(() => null);
    return s?.isFile() ? { path, file, time: s.mtimeMs, born: s.birthtimeMs, stamp: `${s.mtimeMs} ${s.size} ${s.ino}` } : null;
  }))).filter(Boolean);
  const now = new Map();
  for (const n of all) {
    let had = k.notes.get(n.path);
    if (had?.[0] !== n.stamp) {
      const text = await readFile(n.file, 'utf8').catch(() => null);
      if (text === null) continue;
      had = [n.stamp, make(n.path, text)];
      k.unsaved += text.length + 1;
    }
    now.set(n.path, had);
  }
  k.notes = now;
  if (k.unsaved > SAVE) {
    const part = `${at}.${process.pid}`;
    await mkdir(CACHE, { recursive: true, mode: 0o700 })
      .then(async () => writeFile(part, JSON.stringify({ version: await version(), notes: Object.fromEntries(now) }), { mode: 0o600 }))
      .then(() => rename(part, at)).then(() => { k.unsaved = 0; }, () => rm(part, { force: true }).catch(() => {}));
  }
  return all.filter((n) => now.has(n.path)).sort((a, b) => b.time - a.time)
    .map(({ stamp, ...n }) => ({ ...n, ...open(now.get(n.path)[1], n) }));
}

/** Without the hidden notes, or only those. A study note is hidden with its message */
export function visible(all, only = false) {
  const gone = new Set(all.filter((n) => n.hidden).map((n) => n.path));
  return all.filter((n) => (gone.has(n.path) || gone.has(n.path.replace(/\.study\.md$/, '.md'))) === only);
}

/** What is asked for: a verse, words or nothing, with in:FOLDER and sort:ORDER. {verse: is it one, sort: {by, back},
 *  found: [{path, file, time, title, created or opened: when sorted by it, lines: [the numbers of those that show why]}]}, words best
 *  first and else the last edited, if nothing else is asked for */
export async function find(dir, q) {
  const { sort } = where(q), { verse, found } = await matches(dir, q);
  if (sort.by === 'created') { const when = await created(resolve(dir)); for (const n of found) n.created = when(n.path, n.born); }
  if (sort.by === 'opened') { const when = await opened(resolve(dir)); for (const n of found) n.opened = when[n.path] || 0; }
  return { verse, sort, found: sorted(found, sort, { edited: (n) => n.time, opened: (n) => n.opened, created: (n) => n.created, title: (n) => n.title }) };
}
async function matches(dir, q) {
  const { words, here, hidden: only } = where(q), want = /\d/.test(words) ? verseQuery(words) : null;
  const about = visible(await notes(dir, 'about'), only).filter((n) => here(n.path));
  const out = ({ path, file, time, born, title }, lines) => ({ path, file, time, born, title, lines });
  if (want) return { verse: true, found: about.map((n) => out(n, refLines(n.refs, want))).filter((n) => n.lines.length) };
  if (!words) return { verse: false, found: about.map((n) => out(n, [])) };
  const known = new Map(about.map((n) => [n.path, n])), all = (await notes(dir, 'words')).filter((n) => known.has(n.path));
  return { verse: false, found: rank(all, words, (n) => n, true).map(({ item: n, score }) => {
    if (byTitle(score)) return out(known.get(n.path), []);
    const plainLines = n.lines();
    // only inside other words: that needs the text as it was written
    const at = score >= 2e6 ? bestLine(words, plainLines, plainLines) : bestLine(words, readFileSync(n.file, 'utf8').split('\n'));
    return out(known.get(n.path), [at + 1].filter(Boolean));
  }) };
}
