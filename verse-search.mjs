// Which lines of a note mention a verse or a chapter; used by find-notes.mjs and the phone.
import { findRefs, noteRefs, parseQuery, rangesOf } from './src/bible.js';

export function findVerse(text, want) {
  const ranges = rangesOf(want), out = [];
  noteRefs(text.split('\n')).forEach((refs, i) => {
    for (const r of refs) {
      if (r.book === want.book && rangesOf(r).some(([a, b]) => ranges.some(([c, d]) => a <= d && c <= b))) { out.push(i + 1); break; }
    }
  });
  return out;
}

/** The whole query must be a reference; "eph 4" is the whole chapter */
export function verseQuery(q) {
  q = q.trim().replace(/[a-z]/i, (c) => c.toUpperCase());
  for (const s of [q, q + ':1-999']) {
    const r = parseQuery(s);
    if (r && [...findRefs(s)][0].to === s.length && [...findRefs(s)][0].from === 0) return r;
  }
  return null;
}
