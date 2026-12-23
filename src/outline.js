// Outline detection: markdown headings + ministry-style outline points
// (I. / A. / 1. / a. / 1) / a); (1) and (a) are the same as 1) and a)), with folding of each point's notes.
import { foldService, foldCode, foldAll, foldEffect, unfoldEffect, foldedRanges, unfoldAll } from '@codemirror/language';

const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
function roman(s) {
  s = s.toUpperCase();
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i]], nx = ROMAN[s[i + 1]] || 0;
    if (!v) return 0;
    n += v < nx ? -v : v;
  }
  return n;
}

// rank: lower = higher in the tree
const LINE_RE = /^(\s*)(?:(#{1,6})\s+(.*)|(?:([IVXLCDM]+|[A-Z]|\d+|[a-z]+)([.)])|\((\d+|[a-z])\))\s+(.*))$/;

const cache = new WeakMap();

/** Parse the doc into outline items: {line, from, rank, marker, text, depth, end, parent} */
export function parseOutline(doc) {
  let r = cache.get(doc);
  if (r) return r;
  const items = [];
  const byLine = new Map();
  let lastRoman = 0, lastUpper = 0, lastLower = 0, lastLowerRoman = 0;
  const stack = [];
  for (let ln = 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln);
    if (line.length > 4000) continue; // outline points can be long paragraphs
    const t = line.text;
    const c = t.charCodeAt(t.search(/\S/));
    if (!(c === 35 || c === 40 || (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122))) continue;
    const m = LINE_RE.exec(t);
    if (!m) continue;
    let rank, marker, text;
    if (m[2]) { rank = m[2].length; marker = m[2]; text = m[3]; }
    else if (m[6]) { rank = /\d/.test(m[6]) ? 15 : 16; marker = `(${m[6]})`; text = m[7]; }
    else if (m[5] === ')' && /^(\d+|[a-z])$/.test(m[4])) { rank = /\d/.test(m[4]) ? 15 : 16; marker = m[4] + ')'; text = m[7]; if (!text.trim()) continue; }
    else {
      const k = m[4]; text = m[7]; marker = k + '.';
      if (!text.trim()) continue;
      const isUR = /^(X{0,3})(IX|IV|V?I{0,3})$/.test(k) && k.length > 0;
      const isLR = /^(x{0,3})(ix|iv|v?i{0,3})$/.test(k) && k.length > 0;
      if (/^\d+$/.test(k)) rank = 12;
      else if (/^[A-Z]$/.test(k) && !(isUR && k.charCodeAt(0) !== lastUpper + 1 && (roman(k) === lastRoman + 1 || (k === 'I' && !lastUpper)))) rank = 11;
      else if (isUR) rank = 10;
      else if (/^[a-z]$/.test(k) && !(isLR && k.charCodeAt(0) !== lastLower + 1 && roman(k) === lastLowerRoman + 1 && lastLowerRoman)) rank = 13;
      else if (isLR) rank = 14;
      else continue;
      if (rank === 10) { lastRoman = roman(k); lastUpper = 0; lastLower = 0; lastLowerRoman = 0; }
      else if (rank === 11) { lastUpper = k.charCodeAt(0); lastLower = 0; lastLowerRoman = 0; }
      else if (rank === 12) { lastLower = 0; lastLowerRoman = 0; }
      else if (rank === 13) { lastLower = k.charCodeAt(0); }
      else if (rank === 14) { lastLowerRoman = roman(k); }
    }
    while (stack.length && stack[stack.length - 1].rank >= rank) stack.pop();
    const item = { line: ln, from: line.from, rank, marker, text: text.trim(), depth: stack.length, parent: stack[stack.length - 1] || null, end: doc.length, idx: items.length, notes: 0 };
    if (item.parent) (item.parent.children ||= []).push(item);
    stack.push(item);
    items.push(item);
    byLine.set(ln, item);
  }
  // section ends + count of note lines that sit directly under each point
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let j = i + 1;
    while (j < items.length && items[j].rank > it.rank) j++;
    it.end = j < items.length ? doc.line(items[j].line - 1).to : doc.length;
    const nextLine = i + 1 < items.length ? items[i + 1].line : doc.lines + 1;
    let n = 0;
    for (let l = it.line + 1; l < nextLine; l++) if (doc.line(l).length && /\S/.test(doc.line(l).text)) n++;
    it.notes = n;
    it.bodyEndLine = nextLine - 1; // last line of its direct notes
  }
  r = { items, byLine };
  cache.set(doc, r);
  return r;
}

/** Innermost outline item containing `pos`, plus breadcrumb chain */
export function locate(doc, pos) {
  const { items } = parseOutline(doc);
  const ln = doc.lineAt(pos).number;
  let cur = null;
  for (const it of items) { if (it.line > ln) break; if (pos <= it.end || it.line === ln) cur = it; }
  // walk up until pos is within the item's section
  while (cur && pos > cur.end) cur = cur.parent;
  const chain = [];
  for (let p = cur; p; p = p.parent) chain.unshift(p);
  let within = null;
  if (cur) {
    const startLn = cur.line, endLn = doc.lineAt(cur.end).number;
    within = { line: ln - startLn, total: Math.max(1, endLn - startLn) };
  }
  return { item: cur, chain, within };
}

export const outlineFold = foldService.of((state, from, to) => {
  const ln = state.doc.lineAt(from).number;
  const it = parseOutline(state.doc).byLine.get(ln);
  if (!it) return null;
  let end = it.end;
  // don't swallow trailing blank lines
  while (end > to && /^\s*$/.test(state.doc.lineAt(end).text)) end = state.doc.lineAt(end).from - 1;
  return end > to ? { from: to, to: end } : null;
});

/** What zn and zN fold: each point with its own notes, without the points under it. The title takes the
 *  date, speaker and hymns; a scripture reading stays in view. In a study note (`block`), each answer */
function sections(doc, block) {
  const { byLine } = parseOutline(doc), out = [];
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n), t = line.text;
    if (block ? block.test(t) : byLine.has(n) || /^\s*scripture readings?:/i.test(t) || (!out.length && /\S/.test(t))) out.push({ line: n, from: line.to, to: line.to, title: !!block && /^\s*#\s/.test(t) });
    else if (out.length && /\S/.test(t)) out.at(-1).to = line.to;
  }
  return out;
}
export const ownNotes = (doc, block) => sections(doc, block).filter((r) => r.to > r.from && !r.title);

/** zn: fold or open the notes of the point at the cursor; zN: of every point. False when there are none */
export function foldNotes(view, all, block) {
  const { doc, selection } = view.state, ln = doc.lineAt(selection.main.head).number;
  let own = ownNotes(doc, block);
  if (!all) {
    const here = sections(doc, block).filter((r) => r.line <= ln).at(-1);
    own = own.filter((r) => r.line === here?.line);
  }
  if (!own.length) return false;
  const shut = [];
  foldedRanges(view.state).between(0, doc.length, (from, to) => { shut.push({ from, to }); });
  const open = own.filter((r) => !shut.some((s) => s.from === r.from && s.to === r.to));
  if (!open.length) {
    if (all) unfoldAll(view); else view.dispatch({ effects: unfoldEffect.of({ from: own[0].from, to: own[0].to }) });
    return true;
  }
  // a whole branch folded over these notes opens first; for all notes, every branch does
  const over = shut.filter((s) => (all ? !own.some((r) => s.from === r.from && s.to === r.to) : open.some((r) => s.from <= r.to && s.to >= r.from)));
  const inside = open.find((r) => selection.main.head > r.from && selection.main.head <= r.to);
  view.dispatch({
    effects: [...over.map((r) => unfoldEffect.of(r)), ...open.map((r) => foldEffect.of({ from: r.from, to: r.to }))],
    ...(inside && { selection: { anchor: doc.line(inside.line).from } }),
  });
  return true;
}

/** zM: fold the shallowest outline level that has more than one point (so a single
 *  "# Title" containing everything doesn't swallow the whole note) */
export function foldPoints(view) {
  const { items } = parseOutline(view.state.doc);
  if (!items.length) return foldAll(view);
  let d = 0;
  while (items.filter((i) => i.depth === d).length === 1 && items.some((i) => i.depth === d + 1)) d++;
  const sel = view.state.selection.main.head;
  for (const it of items) if (it.depth === d) { view.dispatch({ selection: { anchor: it.from } }); foldCode(view); }
  const pos = Math.min(sel, view.state.doc.length);
  const top = items.filter((i) => i.depth === d).reverse().find((i) => i.from <= pos);
  view.dispatch({ selection: { anchor: top && pos > top.from && pos <= top.end ? top.from : pos } });
}
