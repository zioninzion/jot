// Which lines of a note mention a verse or a chapter; used by note-index.mjs and the phone.
import { findRefs, noteRefs, parseQuery, rangesOf } from './src/bible.js';

/** Every reference of a note, as numbers that are quick to keep and to look through: [line, book, from, to, ...] */
export const refsOf = (text) => noteRefs(text.split('\n')).flatMap((l, i) => l.flatMap((r) => rangesOf(r).flatMap(([a, b]) => [i + 1, r.book, a, b])));

/** The lines of those that mention the verses */
export function refLines(refs, want) {
  const ranges = rangesOf(want), out = [];
  for (let i = 0; i < refs.length; i += 4) {
    if (refs[i + 1] === want.book && out.at(-1) !== refs[i] && ranges.some(([c, d]) => refs[i + 2] <= d && c <= refs[i + 3])) out.push(refs[i]);
  }
  return out;
}
export const findVerse = (text, want) => refLines(refsOf(text), want);

/** The whole query must be a reference; "eph 4" is the whole chapter */
export function verseQuery(q) {
  q = q.trim().replace(/[a-z]/i, (c) => c.toUpperCase());
  for (const s of [q, q + ':1-999']) {
    const r = parseQuery(s);
    if (r && [...findRefs(s)][0].to === s.length && [...findRefs(s)][0].from === 0) return r;
  }
  return null;
}
