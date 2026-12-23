// Turns a printed outline (PDF, Word, text) into notes, one for each message.
//   readOutline(rows) -> { messages: [{label, title, reading, copyright, items, warnings}], ... }
// rows come from pdf-rows.mjs, or from textRows() below. bin/import does the rest.
import { existsSync, readFileSync } from 'node:fs';
import { findRefs } from './src/bible.js';
import { parseOutline } from './src/outline.js';
import { Text } from '@codemirror/state';

/** Plain text as rows; a tab or blank line counts as it would on paper */
export const textRows = (text) => text.replace(/\r\n?/g, '\n').split('\n').flatMap((l, i) => {
  // Word's own numbering can come out as "I<tab>First"
  const t = l.replace(/^(\s*)([IVX]+|[A-Z]|\d{1,2}|[a-z])\t(?=\S)/, '$1$2.\t').replace(/\t/g, '    ');
  return t.trim() ? [{ page: 1, height: Infinity, width: 0, x: t.search(/\S/) * 5, y: i * 12, size: 10, color: '', bold: false, text: t.trim(), spans: [{ text: t.trim() }] }] : [];
});

/* ── small things ── */
const tidy = (s) => s.replace(/[\u200b\u2060\ufeff]/g, '').replace(/…/g, '\0').normalize('NFKC').replace(/\0/g, '…')
  // some fonts give ff as !
  .replace(/(?<=[a-z])!(?=[a-z])|(?<=\b(?:o|O|sto|stu|sta|sti|cli))!(?=$|[\s,;.?!:—)])/g, 'ff').replace(/\s+/g, ' ');

function rich(row) { // with *italics*
  return row.spans.map((s) => {
    const t = tidy(s.text);
    if (!s.italic || !/[^\W_]/.test(t)) return t;
    const [, a, b, c] = /^(\s*(?:(?:[IVX]+|\d+|[A-Za-z])[.)]\s+)?)(.*?)([\s,:]*)$/.exec(t);
    return b ? `${a}*${b}*${c}` : t;
  }).join('').trim();
}

const ROMAN = { I: 1, V: 5, X: 10, L: 50 };
const roman = (s) => [...s].reduce((n, c, i) => n + (ROMAN[c] < (ROMAN[s[i + 1]] || 0) ? -ROMAN[c] : ROMAN[c]), 0);
const KINDS = ['I.', 'A.', '1.', 'a.', '1)', 'a)'];
const toRoman = (n) => { let s = ''; for (const [v, r] of [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) while (n >= v) { s += r; n -= v; } return s; };
/** What a line's marker could be: [{kind, value, marker, text}] */
function markers(t) {
  const m = /^(?:\((\d{1,2}|[a-z])\)|(X{0,3}(?:IX|IV|V?I{0,3})|[A-Z]|\d{1,2}|[a-z])([.)]))(\s*)(?=\S)(.*)$/.exec(t);
  if (!m) return [];
  const [, inside, plain, end, space, text] = m, k = inside || plain;
  // "III.Chapter" is a marker, "S.S. 1:4" and "3.5" are not
  if (!k || (!space && !inside && !(k.length > 1 && /^[A-Z“"‘]/.test(text)))) return [];
  const out = [], paren = inside || end === ')';
  if (/^\d/.test(k)) out.push({ kind: paren ? 4 : 2, value: +k, marker: k + (paren ? ')' : '.') });
  else if (/^[a-z]$/.test(k)) out.push({ kind: paren ? 5 : 3, value: k.charCodeAt(0) - 96, marker: k + (paren ? ')' : '.') });
  else if (!paren) {
    if (/^[IVX]+$/.test(k)) out.push({ kind: 0, value: roman(k), marker: k + '.' });
    if (k.length === 1) out.push({ kind: 1, value: k.charCodeAt(0) - 64, marker: k + '.' });
  }
  return out.map((o) => ({ ...o, text }));
}

const NUMBERS = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const HEADING = new RegExp(`^((?:Message|Lesson|Week|Chapter|Session|Meeting|Outline)\\s+(${NUMBERS.slice().reverse().join('|')}|twenty[- ](?:${NUMBERS.slice(0, 9).join('|')})|\\d{1,2}))(?:\\s*[—–:.-]\\s*(.+))?$`, 'i');
function headingOf(t) {
  const m = HEADING.exec(t);
  if (!m) return null;
  const w = m[2].toLowerCase(), n = +w || NUMBERS.indexOf(w) + 1 || 20 + NUMBERS.indexOf(w.slice(7)) + 1;
  return { n, label: m[1], title: m[3] || '' };
}
const AGAIN = /\((?:continuation|continued|cont\S*)\)$/i; // "Message One (continuation)" on the next page
const HYMN_PAGE = /^Hymns?,? *#? *(\d{1,4})$/i;
const EXCERPTS = /^(?:Excerpts?\b.*Ministry.*|(?:Ministry )?Excerpts|Further Reading|References?(?: and Further Reading)?|Suggested Reading.*):?$/i;

/** Is this line nothing but verse references? */
function onlyRefs(t) {
  let left = t;
  for (const r of [...findRefs(t)].reverse()) left = left.slice(0, r.from) + left.slice(r.to);
  return !/[A-Za-z]{2}/.test(left.replace(/\b(?:cf|vv?|ch|chs|title|footnotes?|notes?|and|S)\b\.?/gi, '').replace(/\b[1-3]?\s?[A-Z][a-z]+\.?\s*\d[\d:,;–—-]*[a-c]?/g, ''));
}
/** Does a verse with its text start here? "Eph. 1:3-6—Blessed be", "John 4:24 God is" */
function verseStart(t) {
  const r = findRefs(t.replace(/^cf\.\s*/i, '')).next().value;
  return !!r && r.from === 0 && /^(?:\s?[—–-]\s?|\s+)["“‘([*]*[A-Z]/.test(t.replace(/^cf\.\s*/i, '').slice(r.to));
}

let words;
/** Joins a word divided at the end of a line, or keeps its hyphen */
function hyphen(a, b, seen) {
  if (a.endsWith('\xad')) return a.slice(0, -1) + b;
  const left = /([^\s—(“]+)-$/.exec(a)?.[1] || '', right = /^[A-Za-z’]*/.exec(b)[0];
  if (!/[A-Za-z]$/.test(left) || !right || /^[A-Z]/.test(right)) return a + b;
  if (!words) {
    words = new Set();
    for (const f of [new URL('dist/rcv.txt', import.meta.url), '/usr/share/dict/words']) if (existsSync(f)) for (const w of readFileSync(f, 'utf8').toLowerCase().match(/[a-z]+(?:-[a-z]+)*/g)) words.add(w);
  }
  const has = (w) => words.has(w) || seen.has(w), l = left.toLowerCase(), r = right.toLowerCase(), one = l + r;
  if (has(`${l}-${r}`)) return a + b;
  const stem = [one, one.replace(/(?:s|es|ed|d|ing|ly)$/, ''), one.replace(/(?:ed|ing)$/, 'e'), one.replace(/ies$|ied$/, 'y')];
  return (stem.some(has) || !(has(l) && has(r)) ? a.slice(0, -1) : a) + b;
}

/* ── reading ── */
export function readOutline(all) {
  let copyright = '';
  // page numbers and what is printed on every page
  const pages = new Set(all.map((r) => r.page)).size, often = new Map();
  const edge = (r) => r.y < r.height * 0.1 || r.y > r.height * 0.88;
  const same = (r) => r.text.replace(/\d+/g, '#').trim();
  for (const r of all) if (edge(r)) often.set(same(r), (often.get(same(r)) || 0) + 1);
  const rows = [];
  for (const r of all) {
    const t = tidy(rich(r));
    if (!t || /^\*?Notes:?\*?$/i.test(t)) continue; // a page to write on
    if (/©|^\(c\) \d{4}|copyright \d{4}/i.test(t) && t.length < 120) { copyright ||= t.replace(/\*/g, ''); rows.push({ ...r, t, copy: true }); continue; }
    if (r.height !== Infinity && edge(r) && (/^(?:[-–—\s]*(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?[-–—\s]*|[ivx]+)$/i.test(t) || (pages > 2 && often.get(same(r)) > Math.max(2, pages * 0.4) && !headingOf(t)))) continue;
    rows.push({ ...r, t });
  }
  // colours in which no point is printed: the verses of an "expanded" outline
  const colors = new Map();
  for (const r of rows) { const c = colors.get(r.color) || { n: 0, points: 0 }; c.n++; if (markers(r.t).length) c.points++; colors.set(r.color, c); }
  const extra = new Set([...colors].filter(([, c]) => c.n > rows.length * 0.05 && c.points / c.n < 0.02).map(([c]) => c));
  if (extra.size === colors.size) extra.clear();

  const seen = new Set(rows.flatMap((r) => r.t.toLowerCase().match(/[a-z]+(?:-[a-z]+)+(?!-)/g) || []));
  const gaps = rows.slice(1).map((r, i) => (r.page === rows[i].page ? r.y - rows[i].y : 0)).filter((g) => g > 0).sort((a, b) => a - b);
  const lead = gaps[Math.floor(gaps.length * 0.4)] || 12;
  const split = rows.some((r) => headingOf(r.t));

  // a title printed above its "Message" line, at the top of the page
  const left = Math.min(...rows.map((r) => r.x)), above = new Map(), taken = new Set();
  rows.forEach((r, i) => {
    const again = AGAIN.test(r.t) && headingOf(r.t.replace(AGAIN, '').trim());
    if (again) taken.add(r);
    if (r.height === Infinity || !(again || headingOf(r.t))) return;
    let j = i;
    while (j > 0 && rows[j - 1].page === r.page) j--;
    const top = rows.slice(j, i);
    if (top.length && top.length < 6 && top.every((x) => x.x > left + 15 && !markers(x.t).length && !headingOf(x.t))) { if (!again) above.set(r, top); top.forEach((x) => taken.add(x)); }
  });
  const mains = rows.filter((r) => { const c = markers(r.t)[0]; return c?.kind === 0; });
  const boldMains = mains.length > 1 && mains.filter((r) => r.bold).length > mains.length * 0.8;

  const messages = [], front = [];
  let m = null, cur = -1, last = [], mode = '', prev = null, para = null;
  const homes = KINDS.map(() => []); // where the markers of each kind stand
  const point = (kind, value, marker, r, t) => {
    cur = kind; last = last.slice(0, kind); last[kind] = value;
    m.items.push(para = { kind, marker, t, body: 0, bold: r.bold });
    mode = 'point';
  };
  const start = (h) => { m = { above: [], hymns: [], n: h?.n || 0, label: h?.label || '', head: h?.title ? [{ t: h.title, bold: true }] : [], items: [], warnings: [], copyright: '' }; messages.push(m); cur = -1; last = []; mode = 'head'; };
  const add = (s, more) => (/[-\xad]$/.test(s) ? hyphen(s, more, seen) : s.endsWith('—') || more.startsWith('—') || !s ? s + more : `${s} ${more}`);
  if (!split) start(null);

  for (const r of rows) {
    const gap = !prev || (r.page === prev.page ? r.y - prev.y > lead * 1.5 : null); // null = top of a page
    if (taken.has(r)) continue;
    const before = prev;
    prev = r;
    const h = headingOf(r.t.replace(/\*/g, ''));
    if (h && !(m && m.n === h.n && (m.items.length || !m.head.length))) { start(h); m.above = above.get(r) || []; continue; }
    if (h && !h.title) continue; // printed again on top of a page
    if (!m) { front.push(r); continue; }
    if (r.copy) { m.copyright ||= r.t.replace(/\*/g, ''); continue; }
    if (extra.has(r.color)) {
      if (mode !== 'colour' || gap || verseStart(r.t)) m.items.push(para = { verse: true, t: r.t }); else para.t = add(para.t, r.t);
      mode = 'colour';
      continue;
    }
    const hymn = HYMN_PAGE.exec(r.t.replace(/\*/g, ''));
    if (hymn && (r.bold || gap !== false) && m.items.some((i) => i.marker)) { m.hymns.push(+hymn[1]); mode = 'hymns'; continue; }
    if (mode === 'hymns') continue; // jot has the words
    if (mode === 'excerpts') {
      if (gap || r.x > para.x + 6 || !para.t) m.items.push(para = { excerpt: true, t: r.t, x: gap || !para.t ? r.x : Math.min(para.x, r.x) }); else { para.t = add(para.t, r.t); para.x = Math.min(para.x, r.x); }
      continue;
    }
    if (m.items.some((i) => i.marker) && EXCERPTS.test(r.t.replace(/\*/g, ''))) { m.items.push({ heading: r.t.replace(/\*|:$/g, '') }); para = { x: r.x, t: '' }; mode = 'excerpts'; continue; }

    // is it a point? the next one of a level that is open, or the first of a deeper one
    const could = markers(r.t);
    let is = could.find((c) => c.kind <= cur && c.value === last[c.kind] + 1) || could.find((c) => c.kind > cur && c.value === 1);
    if (!is && !split && could[0]?.kind === 0 && could[0].value === 1 && last[0] > 1) {
      // a new outline without a "Message" line: its title is what was taken for the end of the last one
      const old = m, tail = [];
      while (old.items.at(-1)?.note) tail.unshift(old.items.pop());
      start(null);
      m.head = tail.map((x) => ({ t: x.t, bold: true }));
      is = could[0];
    }
    if (!is) {
      // a number that is out of order, but stands where such numbers do
      is = could.find((c) => c.value && c.marker !== 'v.' && (last[c.kind] === undefined ? r.height !== Infinity && c.value < 21 : c.value >= last[c.kind] - 1 && c.value <= last[c.kind] + 3) && (r.height === Infinity ? c.value !== last[c.kind] - 1 : homes[c.kind].some((x) => Math.abs(x - r.x) < (c.kind ? 3 : 12))));
      if (is) m.warnings.push(last[is.kind] === undefined ? `starts at ${is.marker} “${is.text.slice(0, 40)}”` : `${is.marker} comes after ${KINDS[is.kind].replace(/\w/, KINDS[is.kind] === 'I.' ? toRoman(last[is.kind]) : /\d/.test(KINDS[is.kind]) ? last[is.kind] : String.fromCharCode((is.kind === 1 ? 64 : 96) + last[is.kind]))} “${is.text.slice(0, 40)}”`);
    }
    if (is) {
      point(is.kind, is.value, is.marker, r, is.text);
      homes[cur].push(r.x);
      continue;
    }
    // main points are bold here, and this is bold, but its number is missing in the file itself
    if (boldMains && r.bold && !before?.bold && !(mode === 'head' && !m.head.some((x) => /^Scripture Reading/i.test(x.t))) && !(mode === 'point' && para.bold) && !/^GENERAL SUBJECT/.test(r.t) && (gap !== false || r.y - before.y > lead * 1.15)) {
      const v = (last[0] || 0) + 1;
      m.warnings.push(`the file has no number for “${r.t.slice(0, 40)}”; ${toRoman(v)}. was added`);
      point(0, v, toRoman(v) + '.', r, r.t);
      continue;
    }
    const lost = could.find((c) => c.marker !== 'v.' && /^[“"‘*]*[A-Z]/.test(c.text) && !/^[A-Z]\. [A-Z]\./.test(r.t));
    if (lost && mode !== 'head') m.warnings.push(`“${r.t.slice(0, 45)}” may be a point; it was joined to the one before`);
    if (mode === 'head') { m.head.push({ ...r, gap }); continue; }
    if (mode === 'colour') { m.items.push(para = { note: true, t: r.t }); mode = 'note'; continue; }
    const done = /[.:?!”)]$/.test(before.t) && !/\b(?:cf|vv?)\.$/.test(before.t) && !(/\.$/.test(before.t) && onlyRefs(r.t) && !gap);
    if (mode === 'point' && para.bold && !r.bold && r.height !== Infinity) { m.items.push(para = { note: true, t: r.t }); mode = 'note'; continue; } // text under a heading
    if (done && verseStart(r.t)) { m.items.push(para = { verse: true, t: r.t }); mode = 'verse'; continue; }
    if (mode !== 'verse' && done && (gap || (gap === null && para.body && Math.abs(para.body - r.x) > 12))) { m.items.push(para = { note: true, t: r.t }); mode = 'note'; continue; }
    para.t = add(para.t, r.t);
    para.body ||= r.x;
  }

  const good = messages.filter((x) => x.items.some((i) => i.marker));
  for (const x of good) finish(x, good.length === 1 ? front : []);
  // without numbers, or with the same one twice: in the order they stand
  if (new Set(good.map((x) => x.n)).size < good.length || good.some((x) => !x.n)) good.forEach((x, i) => { x.n = i + 1; });
  return { messages: good, copyright, front: front.map((r) => r.t), left: messages.length - good.length };
}

/** Title, scripture reading and other lines out of what stands above the first point */
function finish(m, front) {
  let head = m.head, title = [], other = [];
  const sized = (r) => { const p = head[head.indexOf(r) - 1]; return r.size && p?.size && Math.abs(r.size / p.size - 1) > 0.15; };
  if (!head.some((r) => !/^Scripture Reading/i.test(r.t))) head = [...m.above.filter((r) => !r.copy), ...head];
  if (!head.some((r) => !/^Scripture Reading/i.test(r.t))) head = [...front.filter((r) => !r.copy), ...head];
  m.reading = '';
  let at = 'title';
  const bold = head[0]?.bold;
  for (const r of head) {
    const t = r.t.replace(/\*/g, '');
    if (/^GENERAL SUBJECT/i.test(t)) { at = 'subject'; continue; }
    if (/^Scripture Reading/i.test(t)) { m.reading = r.t; at = 'reading'; continue; }
    if (at === 'subject') { if (r.gap !== true) continue; at = 'title'; }
    if (at === 'reading' && onlyRefs(t)) { m.reading += (/[-–]$/.test(m.reading) ? '' : ' ') + r.t; continue; }
    if (at === 'reading' || at === 'verse') {
      if (verseStart(t)) { m.items.splice(other.length, 0, { verse: true, t: r.t }); other.push(0); at = 'verse'; } else if (at === 'verse' && !r.gap) m.items[other.length - 1].t += ' ' + r.t; else if ((m.lines ||= []).length && !r.gap) m.lines.push(m.lines.pop() + ' ' + r.t); else m.lines.push(r.t);
      continue;
    }
    if (at === 'title' && title.length && ((bold && !r.bold) || sized(r) || (r.gap && title.join(' ').length > 25 && !/[—,:]$/.test(title.at(-1))))) at = 'more';
    if (at === 'more') { if ((m.lines ||= []).length && !r.gap && !sized(r) && m.lines.at(-1).length > 60) m.lines.push(m.lines.pop() + ' ' + r.t); else m.lines.push(r.t); } else title.push(t);
  }
  m.title = title.join(' ').replace(/\s*—\s*/g, '—').replace(/\s+/g, ' ').trim();
}

/** The note's text */
export function noteOf(m, { verses = false, copyright = '', hymns = [] } = {}) {
  const c = m.copyright || copyright, first = [m.label, c && (m.label ? `(${c})` : c)].filter(Boolean).join(' ');
  const out = [`# ${m.title || m.label || 'Outline'}`, ...(first ? [first] : []), ...m.hymns.map((n) => `Hymn: ${n} ${hymns.find((h) => h[0] === n)?.[1] || ''}`.trim()), ...(m.reading ? [m.reading] : []), ...(m.lines || []).map((l) => l.replace(/\* \*/g, ' ').replace(/^\*([^*]+)\*$/, '$1'))];
  const clean = (t) => t.replace(/\s+—|—\s+/g, '—').replace(/\xad/g, '').replace(/\* \*/g, ' ').trim();
  const used = [...new Set(m.items.filter((i) => i.marker).map((i) => i.kind))].sort();
  let pad = '';
  for (const i of m.items) {
    if (i.verse) { if (verses) out.push(`${pad}> ${clean(i.t)}`); continue; }
    if (i.heading) { out.push('', `## ${i.heading}`); pad = ''; continue; }
    if (i.excerpt) { out.push('', clean(i.t)); continue; }
    if (i.note) { out.push(pad + clean(i.t)); continue; }
    if (i.kind === used[0] && (i.kind === 0 || out.length < 5)) out.push('');
    pad = '    '.repeat(used.indexOf(i.kind));
    out.push(`${pad}${i.marker} ${clean(i.t)}`);
  }
  // does jot see the same points?
  const { byLine } = parseOutline(Text.of(out)), want = m.items.filter((i) => i.marker).length;
  const got = [...byLine.values()].filter((i) => i.rank >= 10).length;
  return { text: out.join('\n') + '\n', off: got - want };
}

export const fileName = (m, many) => {
  const t = (m.title || m.label || 'Outline').replace(/[/\\:]/g, '-').replace(/[\x00-\x1f*]/g, '').replace(/^\.+/, '').trim();
  return (many && (m.title || !/\d/.test(m.label)) ? String(m.n).padStart(2, '0') + ' ' : '') + (t.length > 140 ? t.slice(0, 140).replace(/\s+\S*$/, '…') : t) + '.md';
};
/** A name for the folder, from the file's name or, if that says nothing, the folders it is in */
export function folderName(path) {
  const nice = (s) => s.replace(/_+/g, ' ').replace(/(?<=[a-z])(?=[A-Z])|(?<=\d)(?=[A-Z][a-z])/g, ' ').replace(/\s*\(\d+\)$/, '')
    .replace(/\b(?:expanded|outlines?(?! of)|only|final|copy|web)\b/gi, ' ').replace(/[\s-]+\d$/, '').replace(/[/\\:]/g, '-').replace(/\s+/g, ' ').replace(/^[\s.-]+|[\s.-]+$/g, '');
  const [file, dir = '', up = ''] = path.split('/').reverse(), says = (s) => /[A-Za-z]{3}/.test(s), name = nice(file.replace(/\.[^.]+$/, ''));
  if (says(name)) return name;
  // "Labor Day/2020/Outline.pdf", "2023/Labor Day/Outline.pdf"
  if (/^\d{4}$/.test(dir)) return `${nice(up)} ${dir}`.trim();
  return /^\d{4}$/.test(up) && !/\d{4}/.test(dir) ? `${nice(dir)} ${up}` : nice(dir);
}
