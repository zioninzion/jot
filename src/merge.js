// Two versions of a note that both came from a third: the changes of each, in one text. Lines are matched
// first, then the words of a line that both changed. What both put in the same place stays, ours first.
import { locked } from './lock.js';

const WORDS = /\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu;
const words = (s) => s.match(WORDS) || [];
const MOST = 4e6; // pairs to compare; beyond that it would take seconds

/** How much two lines have in common, 0 to 1 */
function alike(a, b) {
  const count = (s) => { const m = new Map(); for (const w of words(s)) if (w.trim()) m.set(w, (m.get(w) || 0) + 1); return m; };
  const x = count(a), y = count(b), sum = (m) => [...m.values()].reduce((n, v) => n + v, 0);
  let both = 0;
  for (const [w, n] of x) both += Math.min(n, y.get(w) || 0);
  return 2 * both / (sum(x) + sum(y) || 1);
}

/** For each item of a, the index of its match in b, or -1. near: a line that was changed also matches */
function match(a, b, near) {
  const out = Array(a.length).fill(-1);
  let from = 0, n = a.length, m = b.length;
  while (from < n && from < m && a[from] === b[from]) { out[from] = from; from++; }
  while (n > from && m > from && a[n - 1] === b[m - 1]) out[--n] = --m;
  const h = n - from, w = m - from;
  if (!h || !w) return out;
  if (h * w > MOST) return null;
  const like = (i, j) => {
    const x = a[from + i], y = b[from + j];
    if (x === y) return x.trim() ? 1 : .1; // blank lines and spaces say little
    const r = near && x.trim() && y.trim() ? alike(x, y) : 0;
    return r >= .5 ? r * .9 : 0;
  };
  const got = Array.from({ length: h }, (_, i) => Float32Array.from({ length: w }, (_, j) => like(i, j)));
  const best = Array.from({ length: h + 1 }, () => new Float32Array(w + 1));
  for (let i = h - 1; i >= 0; i--) for (let j = w - 1; j >= 0; j--) {
    best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], got[i][j] ? got[i][j] + best[i + 1][j + 1] : 0);
  }
  for (let i = 0, j = 0; i < h && j < w;) {
    if (got[i][j] && best[i][j] === Math.fround(got[i][j] + best[i + 1][j + 1])) out[from + i++] = from + j++;
    else if (best[i][j] === best[i + 1][j]) i++; else j++;
  }
  return out;
}

/** What one side put after item i - 1 of the base, for each i, as indexes */
function added(map, length) {
  const out = map.map(() => []).concat([[]]);
  let gap = 0;
  const back = new Map(map.map((j, i) => [j, i]));
  for (let j = 0; j < length; j++) if (back.has(j)) gap = back.get(j) + 1; else out[gap].push(j);
  return out;
}

/** The items of the merged text, each as [index in the base, in ours, in theirs], or null. show: the text from
 *  some of the items of one side */
function weave(base, ours, theirs, near, show) {
  const a = match(base, ours, near), b = match(base, theirs, near);
  if (!a || !b) return null;
  const inA = added(a, ours.length), inB = added(b, theirs.length), out = [];
  const keep = (i) => {
    if (a[i] >= 0 && b[i] >= 0) return out.push([i, a[i], b[i]]);
    // taken out here: not if it was changed there
    return !(a[i] >= 0 && ours[a[i]] !== base[i] || b[i] >= 0 && theirs[b[i]] !== base[i]);
  };
  for (let i = 0; i <= base.length; i++) {
    const x = inA[i], y = inB[i];
    // lines that both have by now, such as when the base is older than it could be, count once
    const same = near && x.length && y.length ? match(x.map((j) => ours[j]), y.map((k) => theirs[k]), false) : null;
    const common = same ? x.filter((j, n) => same[n] >= 0 && ours[j].trim()).map((j) => ours[j]) : [];
    if (common.length && common.length < Math.max(x.length, y.length)) {
      const [p, q] = [x.map((j) => ours[j]), y.map((k) => theirs[k])];
      const inner = weave(common, p, q, near, (side, list) => list.map((n) => [p, q][side][n]).join('\n'));
      if (!inner) return null;
      out.push(...inner.map(([, j, k]) => [-1, j < 0 ? -1 : x[j], k < 0 ? -1 : y[k]]));
      if (i === base.length) break;
      if (!keep(i)) return null;
      continue;
    }
    const s = x.length && y.length ? [show(0, x), show(1, y)] : null;
    if (!s || !s[1].startsWith(s[0])) out.push(...x.map((j) => [-1, j, -1]));
    if (!s || !s[0].startsWith(s[1])) out.push(...y.map((j) => [-1, -1, j]));
    // both put something here, and neither goes on from the other: fine for separate lines, not for two versions of one
    if (s && s[0] === s[1]) out.push(...x.map((j) => [-1, j, -1]));
    else if (s && !s[0].startsWith(s[1]) && !s[1].startsWith(s[0]) && (!near || x.some((j) => ours[j].trim() && y.some((k) => alike(ours[j], theirs[k]) >= .5)))) return null;
    if (i === base.length) break;
    if (!keep(i)) return null;
  }
  return out;
}

/** One of three: the side that differs from the base */
const pick = (base, x, y) => (x === base ? y : x);

/** The changes of both in one line. Each word goes with the space in front of it */
function mergeLine(base, ours, theirs) {
  const [o, a, b] = [base, ours, theirs].map((s) => {
    const indent = /^\s*/.exec(s)[0], text = [], pre = [];
    for (const [, space, word] of s.slice(indent.length).matchAll(/(\s*)([\p{L}\p{N}]+|[^\s\p{L}\p{N}]|$)/gu)) { pre.push(space); text.push(word); }
    return { indent, text, pre };
  });
  const items = weave(o.text, a.text, b.text, false, (side, list) => list.map((j) => [a, b][side].pre[j] + [a, b][side].text[j]).join(''));
  if (!items) return null;
  let out = '';
  for (const [i, j, k] of items) {
    const word = j >= 0 ? a.text[j] : b.text[k], pre = i >= 0 ? pick(o.pre[i], a.pre[j], b.pre[k]) : j >= 0 ? a.pre[j] : b.pre[k];
    // the word between two others is gone, with a space on either side
    out += (out ? pre || (/[\p{L}\p{N}]$/u.test(out) && /^[\p{L}\p{N}]/u.test(word) ? ' ' : '') : '') + word;
  }
  return pick(o.indent, a.indent, b.indent) + out;
}

/** The text with the changes of both, or null when they changed the same words, each in its own way */
export function merge(base, ours, theirs) {
  if (ours === theirs || theirs === base) return ours;
  if (ours === base) return theirs;
  if ([base, ours, theirs].some(locked)) return null; // encrypted: each save changes all of it
  const [o, a, b] = [base, ours, theirs].map((s) => s.split('\n')), out = [];
  const items = weave(o, a, b, true, (side, list) => list.map((j) => [a, b][side][j]).join('\n'));
  if (!items) return null;
  for (const [i, j, k] of items) {
    const line = i < 0 ? (j >= 0 ? a[j] : b[k]) : a[j] === b[k] || b[k] === o[i] ? a[j] : a[j] === o[i] ? b[k] : mergeLine(o[i], a[j], b[k]);
    if (line === null) return null;
    out.push(line);
  }
  return out.join('\n');
}

/** Is it the list of ideas: lines that stand on their own, added from anywhere */
export const isIdeas = (path) => path === 'ideas.md' || path === 'abbrevs.md';

/** Two lists of ideas in one, when it is not known what both came from or merge() cannot tell: ours, with every line
 *  that only theirs has, in its section and after the line it follows there. Nothing is left out, so what only one
 *  side had taken out comes back */
export function gather(ours, theirs) {
  if (ours === theirs || [ours, theirs].some(locked)) return ours;
  const out = ours.split('\n'), heading = (l) => /^#{1,6}\s/.test(l), find = (l) => out.findIndex((x) => x.trim() === l);
  while (out.length && !out.at(-1).trim()) out.pop();
  let head = -1, at = -1; // the section in ours, and the line in it to go on after
  for (const line of theirs.split('\n')) {
    const l = line.trim();
    if (!l) continue;
    let i = find(l);
    if (heading(l)) {
      if (i < 0) { out.push(...(out.length ? [''] : []), line); i = out.length - 1; }
      head = at = i;
    } else if (i < 0) out.splice(++at, 0, line);
    // it may have been moved to another section here
    else if (i > head && !out.slice(head + 1, i).some(heading)) at = i;
  }
  return out.join('\n') + '\n';
}

/** Where a line of the text (from 0) is in the merged one, or the one it would be nearest to */
export function follow(text, merged, line) {
  const map = match(text.split('\n'), merged.split('\n'), true) || [];
  for (let i = line; i >= 0; i--) if (map[i] >= 0) return map[i] + line - i;
  return line;
}

/** Where a place in the text is in the merged one: in the same line, counted from its end when something
 *  changed in front of it */
export function movedTo(text, merged, at) {
  const head = text.slice(0, at).split('\n'), n = head.length - 1, col = head[n].length, line = text.split('\n')[n];
  const lines = merged.split('\n'), to = Math.min(follow(text, merged, n), lines.length - 1), now = lines[to];
  const place = now.startsWith(head[n]) ? col : Math.max(0, now.length - (line.length - col));
  return lines.slice(0, to).join('\n').length + (to ? 1 : 0) + place;
}
