// What Enter, Tab and the note, speaker and hymn keys do in Vim, for the phone's text box.
// Each takes {text, at} (at = cursor) and returns a new one, or null for "nothing to do".
// Same rules as vim/plugin/jot.vim; change them together.
import { Text } from '@codemirror/state';
import { isHiddenLine, locked } from './lock.js';
import { parseOutline } from './outline.js';
import { MARKER, SPEAKER, READING } from './study.js';

const EMPTY = new RegExp(MARKER.source + '\\s*$');
const NOTE_LINE = /^(\s*note\s*)(\d+)(?=\s*:)/i;
const HYMN = /^\s*hymns?:/i;
const CHILD = { 10: 11, 11: 12, 12: 13, 13: 15, 14: 15, 15: 16 };
const FIRST = { 11: 'A.', 12: '1.', 13: 'a.', 15: '1)', 16: 'a)' };

const split = ({ text, at }) => {
  const lines = text.split('\n'), before = text.slice(0, at).split('\n');
  return { lines, n: before.length - 1, col: before.at(-1).length };
};
const join = (lines, n, col = lines[n].length) => ({ text: lines.join('\n'), at: lines.slice(0, n).reduce((s, l) => s + l.length + 1, 0) + col });

/** The change that makes a text into another */
export function change(a, b) {
  let from = 0, end = 0;
  const most = Math.min(a.length, b.length);
  while (from < most && a[from] === b[from]) from++;
  while (end < most - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { from, to: a.length - end, insert: b.slice(from, b.length - end) };
}

/** Rank of each line: 0 none, 1-6 headings, 10+ points. The empty point at line n counts too. */
function ranks(lines, n = -1) {
  const src = lines.map((l, i) => (i === n && EMPTY.test(l) ? l.trimEnd() + ' \u2060' : l));
  const { byLine } = parseOutline(Text.of(src));
  return lines.map((_, i) => byLine.get(i + 1)?.rank || 0);
}

const ROMAN = [[100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
const toRoman = (n) => { let s = ''; for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; } return s; };
const VAL = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
const roman = (s) => [...s.toUpperCase()].reduce((n, c, i, a) => n + (VAL[c] < (VAL[a[i + 1]] || 0) ? -VAL[c] : VAL[c]), 0);

/** Indent and marker that follow those of a line, or '' after Z */
function nextMarker(line, rank) {
  const m = MARKER.exec(line)[0], k = /\w+/.exec(m)[0];
  let next;
  if (rank === 10 || rank === 14) { next = toRoman(roman(k) + 1); if (rank === 14) next = next.toLowerCase(); }
  else if (/^\d+$/.test(k)) next = String(+k + 1);
  else if (/^z$/i.test(k)) return '';
  else next = String.fromCharCode(k.charCodeAt(0) + 1);
  return m.replace(k, next) + ' ';
}

const onEmptyPoint = (line, col) => EMPTY.test(line) && col >= MARKER.exec(line)[0].length;

/** First and last line (from 0) of the point at line n, with what is written under it */
function scope(lines, n) {
  const r = ranks(lines), stop = lines.map((l, i) => r[i] || SPEAKER.test(l));
  let a = n, z = n;
  while (a > 0 && !stop[a]) a--;
  while (z < lines.length - 1 && !stop[z + 1]) z++;
  while (z > n && !lines[z].trim()) z--;
  return [a, z];
}

/** The next outline point, below this one's numbered notes */
export function next(s) {
  const { lines, n, col } = split(s);
  const r = ranks(lines, onEmptyPoint(lines[n], col) ? n : -1);
  let p = n;
  while (p >= 0 && !r[p]) p--;
  const m = p >= 0 && r[p] >= 10 ? nextMarker(lines[p], r[p]) : '';
  if (!m) return null;
  const to = scope(lines, n)[1];
  const at = lines.slice(n + 1, to + 1).some((l) => NOTE_LINE.test(l)) ? to : n;
  lines.splice(at + 1, 0, m);
  return join(lines, at + 1);
}

/** Enter: the next point; on an empty point, a note instead */
export function enter(s) {
  const { lines, n, col } = split(s);
  if (col >= lines[n].length) {
    if (onEmptyPoint(lines[n], col) && ranks(lines, n)[n] >= 10) { lines[n] = /^\s*/.exec(lines[n])[0]; return join(lines, n); }
    if (ranks(lines)[n] >= 10) { const r = next(s); if (r) return r; }
  }
  const indent = /^\s*/.exec(lines[n].slice(0, col))[0];
  return { text: s.text.slice(0, s.at) + '\n' + indent + s.text.slice(s.at), at: s.at + 1 + indent.length };
}

/** Move the empty point at the cursor a level down (deeper) or up */
export function shift(s, deeper) {
  const { lines, n } = split(s);
  if (!EMPTY.test(lines[n])) return null;
  const r = ranks(lines, n), rank = r[n], target = deeper ? CHILD[rank] || 0 : 0;
  if (rank < 10 || (deeper && !target)) return null;
  const put = (m) => { lines[n] = m; return join(lines, n); };
  for (let i = n - 1; i >= 0; i--) {
    if (deeper ? r[i] === target : r[i] && r[i] < rank) {
      const m = r[i] < 10 ? '' : nextMarker(lines[i], r[i]);
      return m ? put(m) : null;
    }
    if (deeper && r[i] && r[i] < target) break;
  }
  return deeper ? put(/^\s*/.exec(lines[n])[0] + '    ' + FIRST[target] + ' ') : null;
}

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const MARK = /(?<=\S)(?:[⁰¹²³⁴⁵⁶⁷⁸⁹]+|\^\d{1,2}(?!\d))/g;
const markNumber = (m) => +[...m].map((c) => (c === '^' ? '' : SUP.includes(c) ? SUP.indexOf(c) : c)).join('');
const markText = (n) => [...String(n)].map((d) => SUP[d]).join('');

/** A numbered note on the word before the cursor; from the note, back to its word */
export function note(s) {
  const { lines, n, col } = split(s);
  const [from, to] = scope(lines, n), marks = [];
  for (let i = from; i <= to; i++) for (const m of lines[i].matchAll(MARK)) marks.push({ line: i, a: m.index, z: m.index + m[0].length, no: markNumber(m[0]) });
  const noteLine = (no) => { for (let i = from; i <= to; i++) if (+(NOTE_LINE.exec(lines[i])?.[2] ?? -1) === no) return i; return -1; };

  const here = NOTE_LINE.exec(lines[n]);
  if (here) {
    const m = marks.find((x) => x.no === +here[2]);
    return m ? join(lines, m.line, lines[m.line].slice(m.z).trim() ? m.z : undefined) : null;
  }
  const rest = /^[\p{L}\p{N}'’]*/u.exec(lines[n].slice(col))[0]; // inside a word: at its end
  let at = lines[n].slice(0, col + (/[\p{L}\p{N}]$/u.test(lines[n].slice(0, col)) ? rest.length : 0)).trimEnd().length;
  const head = Math.max(new RegExp(MARKER.source + '\\s+').exec(lines[n])?.[0].length || 0, /^#+\s+/.exec(lines[n])?.[0].length || 0);
  if (at <= head) at = lines[n].trimEnd().length;
  if (at <= head) return null;

  let no = 1, typed = false;
  for (const m of marks) {
    if (m.line === n && at >= m.a && at <= m.z) {
      const l = noteLine(m.no);
      if (l >= 0) return join(lines, l);
      typed = true; no = m.no;
      break;
    }
    if (m.line < n || (m.line === n && m.z <= at)) no = Math.max(no, m.no + 1);
  }
  let taken = !typed && marks.some((m) => m.no === no), below = -1;
  for (let i = from; i <= to; i++) {
    const k = +(NOTE_LINE.exec(lines[i])?.[2] ?? -1);
    if (below < 0 && k >= no) { below = i; taken ||= !typed && k === no; }
  }
  if (!typed) lines[n] = lines[n].slice(0, at) + '\u0001' + lines[n].slice(at);
  const up = (k) => (taken && k >= no ? k + 1 : k);
  for (let i = from; i <= to; i++) {
    lines[i] = lines[i].replace(MARK, (m) => (m === '\u0001' ? m : markText(up(markNumber(m)))));
    lines[i] = lines[i].replace(NOTE_LINE, (_, a, k) => a + up(+k));
  }
  lines[n] = lines[n].replace('\u0001', markText(no));
  const after = below >= 0 ? below - 1 : to;
  lines.splice(after + 1, 0, `${/^\s*/.exec(lines[from])[0]}Note ${no}: `);
  return join(lines, after + 1);
}

/** Whole lines below the cursor's line; an empty line, or one holding only `instead`, gives way */
export function insertBelow(s, add, instead) {
  const { lines, n } = split(s), t = lines[n].trim();
  const over = !t || t === instead;
  lines.splice(over ? n : n + 1, over ? 1 : 0, ...add);
  return join(lines, (over ? n : n + 1) + add.length - 1);
}

const DATE = /^\s*(date:|\d{1,4}[/.-]\d{1,2}([/.-]\d{1,4})?(\s+\d{1,2}:\d\d.*)?\s*$|(mon|tues|wednes|thurs|fri|satur|sun)day\b|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d)/i;
function headerEnd(lines) {
  let n = /^#\s/.test(lines[0]) ? 1 : 0;
  while (n < lines.length && DATE.test(lines[n])) n++;
  return n;
}
/** Put lines in at the top without moving the cursor's text; the cursor ends up at the end of
 *  a note that was blank */
function addHeader(s, lines, at, add) {
  const below = lines[at] ?? '', blank = !lines.some((l) => l.trim());
  const gap = (below && !/^\s*[A-Z][a-z]*( [A-Z][a-z]*)?:/.test(below)) || (!blank && at >= lines.length) || blank;
  const put = [...add, ...(gap ? [''] : [])], { n, col } = split(s);
  if (blank) return join([...add, '', ''], add.length + 1);
  lines.splice(at, 0, ...put);
  return join(lines, n >= at ? n + put.length : n, col);
}
export const topEnd = (lines) => { const i = ranks(lines).findIndex((r) => r > 1); return i < 0 ? lines.length : i; };

export const addDate = (s, now) => {
  const { lines } = split(s), first = /^#\s/.test(lines[0]) ? 1 : 0;
  return headerEnd(lines) > first ? null : addHeader(s, lines, first, [now]);
};

/** The first speaker goes at the top; later ones take over at the cursor, with the time */
export function speaker(s, name, clock) {
  const { lines, n } = split(s);
  const empty = lines.findIndex((l) => /^\s*speakers?:\s*$/i.test(l));
  if (empty >= 0) { lines[empty] = lines[empty].trimEnd() + ' ' + name; return join(lines, empty); }
  if (!lines.some((l) => SPEAKER.test(l))) return addHeader(s, lines, headerEnd(lines), ['Speaker: ' + name]);
  const line = `Speaker: ${name} (${clock})`;
  if (EMPTY.test(lines[n])) { lines.splice(n, 0, line); return join(lines, n + 1); } // above a point just started
  lines.splice(lines[n].trim() ? n + 1 : n, lines[n].trim() ? 0 : 1, line);
  return join(lines, lines.indexOf(line, n));
}

/** Hymns go below the hymns there are, else below the speaker, else at the top */
export function hymns(s, list) {
  const { lines, n, col } = split(s), add = list.map((h) => 'Hymn: ' + h), top = topEnd(lines);
  const empty = lines.findIndex((l) => /^\s*hymns?:\s*$/i.test(l));
  if (empty >= 0) { lines.splice(empty, 1, ...add); return join(lines, empty + add.length - 1); }
  let last = top - 1;
  while (last >= 0 && !HYMN.test(lines[last])) last--;
  if (last >= 0) { lines.splice(last + 1, 0, ...add); return n > last ? join(lines, n + add.length, col) : join(lines, n, col); }
  const sp = lines.slice(0, top).findIndex((l) => SPEAKER.test(l));
  return addHeader(s, lines, sp >= 0 ? sp + 1 : headerEnd(lines), add);
}

/** One scripture reading: below the hymns, else the speaker, else at the top */
export function reading(s, text) {
  const { lines, n, col } = split(s), line = 'Scripture Reading: ' + text, old = lines.findIndex((l) => READING.test(l));
  if (old >= 0) { lines[old] = line; return n === old ? join(lines, n) : join(lines, n, col); }
  let at = topEnd(lines) - 1;
  while (at >= 0 && !HYMN.test(lines[at])) at--;
  if (at < 0) at = lines.slice(0, topEnd(lines)).findIndex((l) => SPEAKER.test(l));
  return addHeader(s, lines, at >= 0 ? at + 1 : headerEnd(lines), [line]);
}

/** What the notes list shows, as in Vim's gl */
export function titleOf(path, text) {
  const study = /\.study\.md$/.test(path), name = path.replace(/^.*\//, '').replace(/(\.study)?\.md$/, '');
  let title = /^\d{4}-\d\d-\d\d-\d{6}$/.test(name) ? '' : name, who = '';
  if (locked(text)) return { title: title ? `🔒 ${study ? 'Study: ' : ''}${title}` : text.split('\n', 1)[0].trim(), who };
  for (const l of text.split('\n')) {
    if (SPEAKER.test(l)) who ||= l.replace(SPEAKER, '').trim();
    else if (!title && /[a-z]/i.test(l) && !HYMN.test(l) && !READING.test(l) && !/^\s*(?:date|find):|^\s*\d+\/\d+/i.test(l) && !isHiddenLine(l)) title = l.replace(/^\s*#+\s*(Study: )?/, '').trim();
  }
  return { title: (study ? 'Study: ' : '') + (title || '(no title)'), who };
}

/** Reuse Tab's numbering rules while keeping the words and cursor on a filled point. */
export function shiftPoint(s, deeper) {
  const { lines, n, col } = split(s);
  const m = new RegExp(MARKER.source + '\\s+').exec(lines[n]);
  if (!m || ranks(lines, n)[n] < 10) return null;
  const rest = lines[n].slice(m[0].length);
  lines[n] = m[0];
  const changed = shift(join(lines, n), deeper);
  if (!changed) return null;
  const prefix = changed.text.slice(0, changed.at);
  return { text: prefix + rest + changed.text.slice(changed.at), at: changed.at + Math.max(0, col - m[0].length) };
}

export function margin(s) {
  const { lines, n, col } = split(s);
  const start = lines[n].match(/^\s*/)[0].length;
  const body = lines[n].slice(start), remove = body.startsWith('< ');
  if (ranks(lines, n)[n] || /^(?:>|Note\s*\d+:|Speaker:|Hymn:)/i.test(body)) return null;
  lines[n] = lines[n].slice(0, start) + (remove ? body.slice(2) : '< ' + body);
  return join(lines, n, remove ? Math.max(start, col - 2) : Math.max(start, col) + 2);
}

export function highlight({ text, at }, end) {
  if (end <= at || text.slice(at, end).includes('\n')) return null;
  if (text.slice(at, end).startsWith('==') && text.slice(at, end).endsWith('==') && end - at > 4) {
    at += 2; end -= 2;
  }
  const remove = at >= 2 && text.slice(at - 2, at) === '==' && text.slice(end, end + 2) === '==';
  const mark = remove ? '' : '==';
  return { text: text.slice(0, remove ? at - 2 : at) + mark + text.slice(at, end) + mark + text.slice(end + (remove ? 2 : 0)), at: end + (remove ? -2 : 4) };
}
