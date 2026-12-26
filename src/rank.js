// How every search in jot orders what it finds: notes, verses, hymns and quotes; in Vim, on the web and
// on the phone. Best first:
//   9 the title is what was typed         5 the text has it as typed, in one piece
//   8 the title begins with it            4 one line of the text has all the words
//   7 the title has it, in one piece      3 all the words are there somewhere
//   6 the title has all the words         2 they are, but a repeated word not as many times as typed
//                                         1 only inside other words ("race" in "grace")
// Within each, whole words come before beginnings of words, then more of the words in the title, then
// a text that begins with it, then one that has the words clearly more often. What is still equal
// keeps the order it came in: newest first, the order of the Bible, the number of the hymn.

/** Lower case, without accents, apostrophes or other punctuation */
export const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\p{M}‘’']/gu, '').normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** What was typed: "holy holy" -> the phrase, and each word with how many times it is wanted */
export function parse(q) {
  const phrase = plain(q), words = new Map();
  for (const w of phrase.split(' ')) if (w) words.set(w, (words.get(w) || 0) + 1);
  return { phrase, words: [...words], raw: q.toLowerCase().split(/\s+/).filter(Boolean) };
}

/** Keep the result for something that is searched again and again */
export function prepare(titles, body) {
  let lines;
  return {
    titles: [titles].flat().filter(Boolean).map((t) => ` ${plain(t)} `), body: ` ${plain(body)} `,
    raw: () => [titles, body].flat().join('\n').toLowerCase(), lines: () => (lines ||= body.split('\n').map(plain)),
  };
}
/** The same again from its titles and lines, kept by note-index.mjs; raw() gives the text itself */
export const prepared = (titles, lines, raw) => ({ titles, body: ` ${lines.replace(/\n+/g, ' ').trim()} `, raw: () => raw().toLowerCase(), lines: () => lines.split('\n') });

/** How many times a word begins with w, or is w */
function count(text, w, whole) {
  const find = whole ? ` ${w} ` : ` ${w}`;
  let n = 0;
  for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + w.length)) n++;
  return n;
}
const has = (text, words, whole = false) => words.every(([w, n]) => (n > 1 ? count(text, w, whole) >= n : text.includes(whole ? ` ${w} ` : ` ${w}`)));

/** A number, higher is better, or 0. inside: words may also be found inside other words */
export function score(q, doc, inside = false) {
  const { phrase, words } = q, { titles, body } = doc;
  const found = words.length && words.every(([w]) => body.includes(` ${w}`) || titles.some((t) => t.includes(` ${w}`)));
  if (!found) {
    // plain first: most texts do not have it, and need not be gone through as they were written
    const may = (w) => { const p = plain(w); return !p || body.includes(p) || titles.some((t) => t.includes(p)); };
    return inside && q.raw.length && q.raw.every(may) && q.raw.every((w) => doc.raw().includes(w)) ? 1e6 : 0;
  }
  // the title is often the first line too: a word in both is not there twice
  const counted = new Map(); // a long text is gone through once for each word, not each time it is asked
  const times = (w, only = false) => {
    const key = w + (only ? ' ' : '');
    if (!counted.has(key)) counted.set(key, Math.max(...[body, ...titles].map((t) => count(t, w, only))));
    return counted.get(key);
  };
  const whole = ` ${phrase} `, start = ` ${phrase}`;
  const title = (t) => (t === whole ? 9.5 : t.startsWith(start) ? 8 + t.startsWith(whole) / 2 : t.includes(start) ? 7 + t.includes(whole) / 2 : has(t, words) ? 6 + has(t, words, true) / 2 : 0);
  let tier = Math.max(0, ...titles.map(title));
  if (!tier) {
    if (body.includes(start)) tier = 5 + body.includes(whole) / 2;
    else {
      const enough = words.every(([w, n]) => times(w) >= n);
      tier = enough && words.length + words[0][1] > 2 && doc.lines().some((l) => has(` ${l} `, words)) ? 4 : enough ? 3 : 2;
      tier += words.every(([w, n]) => times(w, true) >= (enough ? n : 1)) / 2;
    }
  }
  const inTitle = words.filter(([w]) => titles.some((t) => t.includes(` ${w}`))).length;
  // twice as often counts, once more does not: then the newer note comes first
  const often = Math.floor(Math.log2(Math.min(...words.map(([w, n]) => times(w) / n)) || 1));
  return tier * 1e6 + Math.min(9, inTitle) * 1e4 + body.startsWith(start) * 1e3 + Math.max(0, Math.min(99, often + 20));
}
/** Whether it was found by its title */
export const byTitle = (s) => s >= 6e6;

/** [{item, score}] of the items that match, best first. docOf: what prepare() made of an item */
export function rank(items, query, docOf, inside = false) {
  const q = parse(query), out = [];
  for (const item of items) { const s = score(q, docOf(item), inside); if (s) out.push({ item, score: s }); }
  return out.sort((a, b) => b.score - a.score);
}

/** The line that shows best why a text was found: its index, or -1. known: its lines as plain() has them */
export function bestLine(query, lines, known) {
  const q = parse(query);
  let best = -1, top = 0;
  lines.forEach((l, i) => {
    const t = ` ${known ? known[i] : plain(l)} `;
    let s = q.words.reduce((n, [w, want]) => n + Math.min(want, count(t, w)) * 4 + t.includes(` ${w} `), 0);
    if (s && t.includes(` ${q.phrase}`)) s += 1000;
    if (!s && !top && q.raw.some((w) => l.toLowerCase().includes(w))) s = .5;
    if (s > top) { top = s; best = i; }
  });
  return best;
}
