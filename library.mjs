// Quote search for the Vim picker: your quote folder first, then the Recovery Version footnotes.
import { readFile, readdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { BOOK_ABBR } from './src/bible.js';
import { authorOf } from './src/quotes.js';
import { prepare, rank } from './src/rank.js';

/** Blocks are separated by blank lines. A block ending in "— source" is a saved quote, one
 *  paragraph per line. Any other block is a paragraph of the book the file is named after. */
export function parseLibrary(text, name) {
  const out = [];
  let chapter = '';
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const m = lines.length > 1 && /^—\s*(.+)$/.exec(lines.at(-1));
    if (m) { out.push({ paras: lines.slice(0, -1), cite: m[1] }); continue; }
    const p = lines.join(' ').replace(/\s+/g, ' ');
    if (p.length < 80 && !/[.!?"”’]$/.test(p)) { chapter = p; continue; } // a heading
    const author = authorOf(name);
    out.push({ paras: [p], cite: [name.startsWith(author) ? '' : author, name, chapter].filter(Boolean).join(', ') });
  }
  return out;
}

const files = new Map(); // path -> {mtime, quotes}
export async function library(dir) {
  const out = [];
  for (const f of (await readdir(dir).catch(() => [])).sort()) {
    if (!/\.(txt|md)$/i.test(f)) continue;
    const path = join(dir, f), info = await lstat(path);
    if (!info.isFile()) continue;
    const { mtimeMs } = info;
    if (files.get(path)?.mtimeMs !== mtimeMs) {
      const quotes = parseLibrary(await readFile(path, 'utf8'), f.replace(/\.\w+$/, ''));
      files.set(path, { mtimeMs, quotes });
    }
    out.push(...files.get(path).quotes);
  }
  return out;
}

let footnotes;
const loadFootnotes = (dist) => (footnotes ||= Promise.all(BOOK_ABBR.map(async (abbr, i) => {
  const book = JSON.parse(await readFile(join(dist, `notes/${i}.json`), 'utf8').catch(() => '{}'));
  return Object.entries(book).flatMap(([cv, notes]) => notes.map(([mark, word, paras]) => ({
    paras, word, cite: `Witness Lee, ${abbr} ${cv.replace(/:0$/, ' title')}, note ${mark}`,
  })));
})).then((all) => all.flat()));

const WHO = [[/^(wn|nee|cwwn)$/, (q) => /watchman nee|cwwn/i.test(q.cite)], [/^(wl|lee|cwwl)$/, (q) => /witness lee|cwwl|life-?study/i.test(q.cite)], [/^(ls|life-?study)$/, (q) => /life-?study/i.test(q.cite)]];

/** All words must appear (at the start of a word). Your own quotes, then the footnotes, each best first as
 *  src/rank.js has it. The title of a quote is where it is from, and that of a footnote the word it is on. */
export async function searchLibrary(query, dir, dist, limit = 60) {
  const [first, ...rest] = query.trim().split(/\s+/), who = rest.length && WHO.find(([re]) => re.test(first.toLowerCase()));
  const doc = (q) => (q.doc ||= q.word === undefined ? prepare(q.cite, q.paras.join('\n')) : prepare(q.word, [...q.paras, q.cite].join('\n')));
  const find = (list) => rank(who ? list.filter(who[1]) : list, who ? rest.join(' ') : query, doc);
  return [...find(await library(dir)), ...find(await loadFootnotes(dist))].slice(0, limit).map(({ item: q }) => ({ paras: q.paras, cite: q.cite }));
}
