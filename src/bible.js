// Bible reference recognition + verse fetching.
// Recovery Version comes from the local rcv.txt that the build copies in (rcv.mjs).
// Without that file: api.lsm.org (needs a free app id + token), else bible-api.com.
import { plain, prepare, rank } from './rank.js';

// [full name, RV abbreviation, chapters, ...extra aliases]
const BOOKS = [
  ['Genesis', 'Gen.', 50, 'Gn'], ['Exodus', 'Exo.', 40, 'Ex', 'Exod'], ['Leviticus', 'Lev.', 27, 'Lv'],
  ['Numbers', 'Num.', 36, 'Nm'], ['Deuteronomy', 'Deut.', 34, 'Dt'], ['Joshua', 'Josh.', 24],
  ['Judges', 'Judg.', 21, 'Jdg'], ['Ruth', 'Ruth', 4], ['1 Samuel', '1 Sam.', 31], ['2 Samuel', '2 Sam.', 24],
  ['1 Kings', '1 Kings', 22, '1 Kgs'], ['2 Kings', '2 Kings', 25, '2 Kgs'],
  ['1 Chronicles', '1 Chron.', 29, '1 Chr'], ['2 Chronicles', '2 Chron.', 36, '2 Chr'],
  ['Ezra', 'Ezra', 10], ['Nehemiah', 'Neh.', 13], ['Esther', 'Esth.', 10, 'Est'], ['Job', 'Job', 42],
  ['Psalms', 'Psa.', 150, 'Psalm', 'Ps', 'Pss'], ['Proverbs', 'Prov.', 31, 'Pro', 'Prv'],
  ['Ecclesiastes', 'Eccl.', 12, 'Ecc', 'Eccles'], ['Song of Songs', 'S.S.', 8, 'Song of Solomon', 'SS', 'S. S.', 'Song'],
  ['Isaiah', 'Isa.', 66], ['Jeremiah', 'Jer.', 52], ['Lamentations', 'Lam.', 5], ['Ezekiel', 'Ezek.', 48, 'Eze'],
  ['Daniel', 'Dan.', 12], ['Hosea', 'Hosea', 14, 'Hos'], ['Joel', 'Joel', 3], ['Amos', 'Amos', 9],
  ['Obadiah', 'Oba.', 1, 'Obad', 'Ob'], ['Jonah', 'Jonah', 4], ['Micah', 'Micah', 7, 'Mic'], ['Nahum', 'Nahum', 3, 'Nah'],
  ['Habakkuk', 'Hab.', 3], ['Zephaniah', 'Zeph.', 3], ['Haggai', 'Hag.', 2], ['Zechariah', 'Zech.', 14],
  ['Malachi', 'Mal.', 4],
  ['Matthew', 'Matt.', 28, 'Mt', 'Mat'], ['Mark', 'Mark', 16, 'Mk'], ['Luke', 'Luke', 24, 'Lk'], ['John', 'John', 21, 'Jn'],
  ['Acts', 'Acts', 28], ['Romans', 'Rom.', 16, 'Ro'], ['1 Corinthians', '1 Cor.', 16], ['2 Corinthians', '2 Cor.', 13],
  ['Galatians', 'Gal.', 6], ['Ephesians', 'Eph.', 6], ['Philippians', 'Phil.', 4, 'Php'], ['Colossians', 'Col.', 4],
  ['1 Thessalonians', '1 Thes.', 5, '1 Thess'], ['2 Thessalonians', '2 Thes.', 3, '2 Thess'],
  ['1 Timothy', '1 Tim.', 6], ['2 Timothy', '2 Tim.', 4], ['Titus', 'Titus', 3], ['Philemon', 'Philem.', 1, 'Phlm', 'Phm'],
  ['Hebrews', 'Heb.', 13], ['James', 'James', 5, 'Jas'], ['1 Peter', '1 Pet.', 5], ['2 Peter', '2 Pet.', 3],
  ['1 John', '1 John', 5, '1 Jn'], ['2 John', '2 John', 1, '2 Jn'], ['3 John', '3 John', 1, '3 Jn'], ['Jude', 'Jude', 1],
  ['Revelation', 'Rev.', 22, 'Rv'],
];

// "First Corinthians 2:10", as a sentence begins
for (const b of BOOKS) { const m = /^([123]) (.*)$/.exec(b[0]); if (m) b.push(['First', 'Second', 'Third'][m[1] - 1] + ' ' + m[2]); }

const alias = new Map(); // normalized alias -> book index
const norm = (s) => s.toLowerCase().replace(/[.\s]/g, '');
BOOKS.forEach((b, i) => {
  const names = [b[0], b[1], ...b.slice(3)];
  for (const n of names) {
    alias.set(norm(n), i);
    // allow "1st", "I", "II" style? keep "1Cor" (handled by norm) — roman numerals for 1/2/3:
    const m = n.match(/^([123]) (.*)$/);
    if (m) alias.set(norm(['I', 'II', 'III'][m[1] - 1] + ' ' + m[2]), i);
  }
});

// Build a regex of all alias spellings (with flexible dots/spaces), longest first.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const spellings = new Set();
BOOKS.forEach((b) => {
  for (const n of [b[0], b[1], ...b.slice(3)]) {
    const base = n.replace(/\.$/, '');
    spellings.add(base);
    const m = base.match(/^([123]) (.*)$/);
    if (m) spellings.add(['I', 'II', 'III'][m[1] - 1] + ' ' + m[2]);
  }
});
const bookAlt = [...spellings]
  .sort((a, b) => b.length - a.length)
  .map((s) => esc(s).replace(/ /g, '\\s?').replace(/\\\./g, '\\.?'))
  .join('|');

const V = '\\d+[a-c]?(?:\\s?[-–]\\s?\\d+[a-c]?(?!\\d*:\\d))?'; // verse or verse range
const CV = `\\d+:${V}(?:,\\s?${V})*(?:\\s?[-–]\\s?\\d+:\\d+)?`; // chapter:verses
// Book + chapter:verse(s) [; chapter:verse(s)]*   — or single-chapter book + verse
export const REF_RE = new RegExp(
  `(?<![\\w])(${bookAlt})\\.?\\s?(${CV}(?:;\\s?${CV})*|\\d+(?:[-–]\\d+)?(?!\\w|:\\d))`,
  'gi'
);

export function parseRef(bookStr, rest) {
  const i = alias.get(norm(bookStr));
  if (i == null) return null;
  const b = BOOKS[i];
  // bare numbers only valid for single-chapter books, and only when capitalised
  if (!rest.includes(':') && (b[2] !== 1 || !/[A-Z]/.test(bookStr))) return null;
  rest = rest.replace(/–/g, '-').replace(/\s+/g, ' ').trim();
  return { book: i, name: b[0], abbr: b[1], rest, display: `${b[1]} ${rest}` };
}

/** "eph 1:3-6; rom 8" -> "Eph. 1:3-6; Rom. 8"; other words stay as they are */
export function tidyRefs(text) {
  let out = '', at = 0;
  for (const r of findRefs(text)) { out += text.slice(at, r.from) + r.display; at = r.to; }
  const chapter = new RegExp(`^(\\s*)(${bookAlt})\\.?\\s?(\\d+(?:\\s?[-–,]\\s?\\d+)*)(\\s*)$`, 'i');
  return (out + text.slice(at)).split(';').map((p) => {
    const m = chapter.exec(p), i = m && alias.get(norm(m[2]));
    return i == null ? p : `${m[1]}${BOOKS[i][1]} ${m[3]}${m[4]}`;
  }).join(';').trim();
}

export function* findRefs(text) {
  REF_RE.lastIndex = 0;
  let m;
  while ((m = REF_RE.exec(text))) {
    const r = parseRef(m[1], m[2]);
    if (r) yield { from: m.index, to: m.index + m[0].length, ...r };
  }
}

/* Short references: "1:18", "vv. 10-12" and "verse 10" belong to the book (and chapter) named last */
const names = BOOKS.flatMap((b) => [b[0], ...b.slice(3).filter((n) => /^(?:First|Second|Third) /.test(n))]).sort((a, b) => b.length - a.length).map((n) => esc(n).replace(/ /g, '\\s'));
// "John 6" and "Psalm 22" name a chapter; a book's name alone counts when it is not also a person's or a common word
const PEOPLE = /^(?:Joshua|Judges|Ruth|Samuel|Ezra|Nehemiah|Esther|Job|Proverbs|Isaiah|Jeremiah|Lamentations|Ezekiel|Daniel|Hosea|Joel|Amos|Obadiah|Jonah|Micah|Nahum|Habakkuk|Zephaniah|Haggai|Zechariah|Malachi|Matthew|Mark|Luke|John|Acts|Titus|Philemon|James|Jude|Numbers)$/;
const SHORT_RE = new RegExp(
  `(?<![\\w:.#])(?:(${names.join('|')}|Psalm)(?:\\s(\\d+)(?![\\d:]))?(?!\\w|:\\d)|(?:chapter|ch\\.)\\s(\\d+)(?![\\d:])(?:\\sof\\s(${names.join('|')}|Psalm)(?!\\w|:\\d))?|(?:vv?\\.\\s?|verses?\\s)(${V}(?:,\\s?${V})*)|(${CV}(?:;\\s?${CV})*)(?!\\d|:\\d|\\s?[ap]\\.?m\\b))`, 'gi');

// Where SHORT_RE can match: trying all its names at every letter takes most of the time for a long note.
// (A book in lower case is not a name here, so it needs no try.)
const START = /(?<![\w:.#])[A-Z\dcv]/g;
const SHORT_AT = new RegExp(SHORT_RE.source, 'iy');
function* shortRefs(text) {
  START.lastIndex = 0;
  for (let s; (s = START.exec(text));) {
    SHORT_AT.lastIndex = s.index;
    const m = SHORT_AT.exec(text), next = m ? SHORT_AT.lastIndex : s.index + 1;
    if (m) yield m;
    START.lastIndex = next; // others may have used it meanwhile
  }
}

const chapterOf = (r) => Math.floor((verseRanges(r.rest, BOOKS[r.book][2] === 1).at(-1)?.[1] || 0) / 1000);

/** Like findRefs, with the short ones too; ctx = {book, chap} is what came before, and is kept up to date */
export function* findAllRefs(text, ctx) {
  const full = [...findRefs(text)];
  let at = 0;
  const between = function* (from, to) {
    for (const m of shortRefs(text.slice(from, to))) {
      const [all, name, chap, chapter, of1, vv, cv] = m, start = from + m.index;
      if (name) {
        const book = alias.get(norm(name)), of = /(?:book|Gospel|Epistle|prophecy) of\s$/i.test(text.slice(0, start));
        if (book === undefined || !/^[\dA-Z]/.test(name) || (PEOPLE.test(name) && !chap && !of && !/^\s(?:reveals|records|chapter\s\d+)\b/.test(text.slice(start + all.length)))) continue;
        ctx.chap = chap ? +chap : BOOKS[book][2] === 1 ? 1 : ctx.book === book ? ctx.chap : 0;
        ctx.book = book;
        continue;
      }
      if (of1) { ctx.book = alias.get(norm(of1)); ctx.chap = +chapter; continue; }
      if (ctx.book === undefined) continue;
      // "verse 2" of a hymn is not in the Bible
      if (/^verse/i.test(all) && (/\b(?:hymns?|songs?(?! of songs))\b[^.;]*$/i.test(text.slice(0, start)) || /^\sof\s(?:the\s|this\s|that\s)?(?:hymn|song)\b/i.test(text.slice(start + all.length)))) continue;
      const last = BOOKS[ctx.book][2];
      if (chapter) { if (+chapter <= last) ctx.chap = +chapter; continue; }
      if (vv ? !ctx.chap : /(?:\bat|\buntil|\btill|@)\s$/i.test(text.slice(0, start)) || cv.match(/\d+(?=:)/g).some((c) => +c > last || +c < 1)) continue;
      const r = parseRef(BOOKS[ctx.book][0], vv ? `${ctx.chap}:${vv}` : cv);
      if (!r) continue;
      ctx.chap = chapterOf(r) || ctx.chap;
      yield { from: start, to: start + all.length, ...r };
    }
  };
  for (const r of full) {
    yield* between(at, r.from);
    ctx.book = r.book; ctx.chap = chapterOf(r);
    yield r;
    at = r.to;
  }
  yield* between(at, text.length);
}

const POINT = /^\s*(?:#{1,6}\s|(?:[IVXLC]+|[A-Z]|\d{1,2}|[a-z])[.)]\s|\((?:\d{1,2}|[a-z])\)\s)/;
/** For a note read line by line: the context for the next line. A point carries on from the point
 *  before it; what is written or quoted under a point does not change what the next one means. */
export function refContext() {
  let main = {}, side = null, points = false;
  return (line) => {
    if (/^\s*(?:speakers?|hymns?|date|find)\s*:|^\s*\d{1,2}\/\d{1,2}\/\d{2,4}\b/i.test(line)) return null; // times and numbers
    if (/^\s*>/.test(line)) return { ...(side || main) };
    const point = POINT.test(line);
    if (point) { points = true; side = null; return main; }
    return points ? (side ||= { ...main }) : main;
  };
}
/** All references of a note: for each line, a list */
export function noteRefs(lines) {
  const next = refContext();
  return lines.map((l) => { const c = next(l); return [...(c ? findAllRefs(l, c) : findRefs(l))]; });
}

export function refAt(lineText, ch) {
  for (const r of findRefs(lineText)) if (ch >= r.from && ch <= r.to) return r;
  return null;
}

export function parseQuery(q) {
  for (const r of findRefs(q.trim())) return r;
  return null;
}

/** "1:22-23; 4:4-6, 15a" -> [[from, to]], each end as chapter * 1000 + verse */
export function verseRanges(rest, singleChapter) {
  const out = [];
  let chap = singleChapter ? 1 : 0;
  for (const part of rest.replace(/–/g, '-').replace(/(\d)[a-c]\b/gi, '$1').split(/[;,]/)) {
    const m = /^\s*(?:(\d+):)?(\d+)(?:\s*-\s*(?:(\d+):)?(\d+))?\s*$/.exec(part);
    if (!m) continue;
    if (m[1]) chap = +m[1];
    const from = chap * 1000 + +m[2];
    if (m[3]) chap = +m[3];
    out.push([from, m[4] ? chap * 1000 + +m[4] : from]);
  }
  return out;
}

export const rangesOf = (ref) => verseRanges(ref.rest, BOOKS[ref.book][2] === 1);

// how to read the build's own files; live.mjs swaps in one that reads from disk
let load = (path) => fetch(path);
export const setLoader = (fn) => { load = fn; };

let local; // promise of Map(book abbreviation -> [{n, cv, text}]), or null without the file
function loadLocal() {
  return (local ||= load('rcv.txt').then(async (r) => {
    if (!r.ok) return null;
    const books = new Map();
    for (const line of (await r.text()).split('\n')) {
      const m = /^((?:\d )?[A-Z][A-Za-z.]*) (\d+):(\d+) (.*)$/.exec(line);
      if (!m) continue;
      if (!books.has(m[1])) books.set(m[1], []);
      books.get(m[1]).push({ n: m[2] * 1000 + +m[3], cv: `${m[2]}:${m[3]}`, text: m[4].trim() });
    }
    return books.size ? books : null;
  }).catch(() => { local = null; return null; }));
}

// Search locally so a phrase never goes to a verse API. Best first (see rank.js), then in the order of the Bible
export async function searchVerseText(query, limit = 100) {
  if (!plain(query)) return { error: 'Enter words to search for' };
  const books = await loadLocal();
  if (!books) return { error: 'Verse search requires local rcv.txt' };
  const all = [...books].flatMap(([book, rows]) => rows.map((row) => ({ book, row })));
  const hits = rank(all, query, ({ row }) => (row.doc ||= prepare([], row.text)), true);
  const verses = hits.slice(0, limit).map(({ item: { book, row } }) => ({ ref: book + ' ' + row.cv, text: row.text }));
  return !hits.length ? { error: 'No matching verses' } : hits.length > limit ? { verses, more: true } : { verses };
}

const notes = new Map(); // book index -> promise of its footnotes
function loadNotes(i) {
  if (!notes.has(i)) notes.set(i, load(`notes/${i}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => { notes.delete(i); return {}; }));
  return notes.get(i);
}

async function localVerses(ref) {
  const book = (await loadLocal())?.get(ref.abbr);
  if (!book) return null;
  const fn = await loadNotes(ref.book);
  const verses = verseRanges(ref.rest, BOOKS[ref.book][2] === 1)
    .flatMap(([a, b]) => book.filter((v) => v.n >= a && v.n <= b))
    .map((v) => ({
      ref: `${ref.abbr} ${v.cv}`, text: v.text,
      // a psalm's title notes (verse 0) go with its first verse
      notes: [...((v.n % 1000 === 1 && fn[v.cv.replace(/:1$/, ':0')]) || []), ...(fn[v.cv] || [])],
    }));
  if (!verses.length) throw new Error('No such verse');
  return { verses, copyright: 'Recovery Version © Living Stream Ministry', version: 'RcV' };
}

// how verses come from the web: a page of the Mac's own asks the Mac instead (web-verses.mjs)
let web = fromWeb;
export const setWeb = (fn) => { web = fn; };

const mem = new Map(); // web results, in memory only (LSM's API terms: no offline storage)

export async function fetchVerses(ref, settings) {
  const own = await localVerses(ref);
  return own || web(ref, settings);
}

/** r.json(), or what went wrong in words */
async function answerOf(url, options = {}) {
  let r;
  try { r = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) }); } catch { throw new Error('The verses could not be reached on the web'); }
  if (options.headers && (r.status === 401 || r.status === 403)) throw new Error('api.lsm.org did not accept the app id and token');
  try { return await r.json(); } catch { throw new Error(`No verses came back (${new URL(url).host}, ${r.status})`); }
}

export async function fromWeb(ref, settings) {
  const key = (settings.lsmId && settings.lsmToken ? 'rv:' : settings.translation + ':') + ref.display;
  if (mem.has(key)) return mem.get(key);
  let res;
  if (settings.lsmId && settings.lsmToken) {
    const url = `https://api.lsm.org/recver/txo.php?String=${encodeURIComponent(ref.display.replace(/(\d)[a-c]\b/gi, '$1'))}&Out=json`;
    const j = await answerOf(url, { headers: { Authorization: 'Basic ' + btoa(settings.lsmId + ':' + settings.lsmToken) } });
    if (!j.verses || !j.verses.length) throw new Error(j.message || 'No verses returned');
    res = { verses: j.verses.map((v) => ({ ref: v.ref, text: v.text })), copyright: j.copyright, version: 'RcV' };
  } else {
    const verses = [];
    let chap = null;
    for (const seg of ref.rest.split(';')) {
      let s = seg.trim().replace(/(\d)[a-c]\b/gi, '$1');
      if (!s.includes(':') && chap && BOOKS[ref.book][2] !== 1) s = chap + ':' + s;
      chap = s.split(':')[0];
      const q = BOOKS[ref.book][2] === 1 && !s.includes(':') ? `${ref.name} 1:${s}` : `${ref.name} ${s}`;
      const j = await answerOf(`https://bible-api.com/${encodeURIComponent(q.replace(/\s/g, '+'))}?translation=${settings.translation || 'kjv'}`);
      if (j.error) throw new Error(j.error);
      for (const v of j.verses) verses.push({ ref: `${BOOKS[ref.book][1]} ${v.chapter}:${v.verse}`, text: v.text.replace(/\s+/g, ' ').trim() });
    }
    res = { verses, copyright: `${(settings.translation || 'kjv').toUpperCase()} (public domain) · ${settings.how || 'add an LSM token in settings for the Recovery Version'}`, version: (settings.translation || 'kjv').toUpperCase() };
  }
  mem.set(key, res);
  return res;
}

export const BOOK_NAMES = BOOKS.map((b) => b[0]);
export const BOOK_ABBR = BOOKS.map((b) => b[1]);
