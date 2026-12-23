// Study notes (NAME.study.md beside NAME.md), for the phone. Same rules as the study part
// of vim/plugin/jot.vim, which describes the format; change them together.
import { Text } from '@codemirror/state';
import { parseOutline } from './outline.js';

export const MARKER = /^\s*(?:(?:[IVXLCDM]+|[A-Z]|\d+|[a-z]+)[.)]|\((?:\d+|[a-z])\))/;
export const SPEAKER = /^\s*speakers?:/i;
export const READING = /^\s*scripture readings?:/i;
const MARK = /(?<=\S)(?:[⁰¹²³⁴-⁹]+|\^\d{1,2}(?!\d))/g;
const BLOCK = /^\s*(?:Q\d+[:.]|@\s|#)/;
const QUESTION = /^\s*(Q\d+)[:.]\s*(.*)$/;

export const studyOf = (path) => messageOf(path).replace(/(\.md)?$/, '.study.md');
export const messageOf = (path) => path.replace(/\.study\.md$/, '.md');
export const isStudy = (path) => /\.study\.md$/.test(path);

/** The points of an outline: [{line, last, path: 'I.B.2', text, marker, depth}], lines from 1 */
export function points(lines) {
  const { byLine } = parseOutline(Text.of(lines.length ? lines : ['']));
  const out = [];
  let stack = [], open = false;
  lines.forEach((l, i) => {
    const it = byLine.get(i + 1);
    if (it && it.rank >= 10) {
      while (stack.length && stack.at(-1)[0] >= it.rank) stack.pop();
      stack.push([it.rank, /\w+/.exec(it.marker)[0]]);
      out.push({ line: i + 1, last: i + 1, path: stack.map((s) => s[1]).join('.'), marker: it.marker, text: it.text.replace(MARK, '').trim(), depth: stack.length });
      open = true;
    } else if (it || SPEAKER.test(l)) {
      if (it) stack = [];
      open = false;
    } else if (open && /\S/.test(l)) out.at(-1).last = i + 1;
  });
  return out;
}

/** The points, with a place before the first (link: Intro) and one after the last (End).
 *  `last` 0 is above the whole note, and -1 below it */
export function places(lines) {
  const pts = points(lines), filled = (n) => { while (n && !/\S/.test(lines[n - 1])) n--; return n; };
  const intro = filled(pts.length ? pts[0].line - 1 : lines.length);
  const place = (path, where, line, last) => ({ path, place: where, line: Math.max(1, line), last, marker: '', text: '', depth: 1 });
  return [place('Intro', 'before the first point', intro, intro), ...pts, place('End', 'after the last point', filled(lines.length), -1)];
}

const bare = (s) => s.toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, ' ').trim();
export const linkText = (p) => `${p.path} ${p.text.replace(/[·→]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6).join(' ')}`.trim();

/** The point a link means now, or null */
export function resolve(link, pts) {
  const path = /^\S+/.exec(link)?.[0] ?? '', words = bare(link.slice(path.length));
  const there = pts.filter((p) => p.path === path || (p.place && p.path.toLowerCase() === path.toLowerCase()));
  if (!words) return there[0] || null;
  for (const p of [...there, ...pts]) if ((bare(p.text) + ' ').startsWith(words + ' ')) return p;
  const want = words.split(' '); // reworded a little
  return there.find((p) => { const have = bare(p.text).split(' '); return want.filter((w) => have.includes(w)).length * 2 >= want.length; }) || null;
}

/** [{line, kind: q or s, label, text, links, body}] */
export function blocks(lines) {
  const out = [];
  let on = false;
  lines.forEach((l, i) => {
    if (BLOCK.test(l)) {
      const q = QUESTION.exec(l);
      on = !!q || /^\s*@/.test(l);
      if (!on) return;
      let text = q ? q[2] : '', links = q ? '' : l.replace(/^\s*@\s*/, '');
      const cut = q ? /\s*→([^→]*)$/.exec(text) : null;
      if (cut) { links = cut[1]; text = text.slice(0, cut.index); }
      out.push({ line: i + 1, kind: q ? 'q' : 's', label: q ? q[1] : 'Study', text, links: links.split('·').map((s) => s.trim()).filter((s) => s && s !== '?'), body: [] });
    } else if (on) out.at(-1).body.push(l);
  });
  for (const b of out) while (b.body.length && !/\S/.test(b.body.at(-1))) b.body.pop();
  return out;
}

/** What is shown on top of the message note. `block` is the line of the block in the study note. */
export function overlay(note, study) {
  const out = { items: [], open: [], lost: [] };
  if (!study) return out;
  const pts = places(note);
  for (const b of blocks(study)) {
    const found = [];
    for (const link of b.links) {
      const p = resolve(link, pts);
      if (!p) out.lost.push({ label: b.label, text: b.kind === 'q' ? b.text : b.body[0] || '', link, block: b.line });
      else if (!found.includes(p)) found.push(p);
    }
    found.forEach((p, i) => out.items.push({ at: p.last, point: p.place ? 0 : p.line, kind: b.kind, label: b.label, text: b.text, body: i ? [] : b.body, block: b.line }));
    if (b.kind === 'q' && !b.links.length && /\S/.test(b.text + b.body.join(''))) out.open.push({ label: b.label, text: b.text, body: b.body, block: b.line });
  }
  return out;
}

const head = (kind, label, text, links) => (kind === 's' ? `@ ${links.join(' · ')}` : `${label}: ${text}${links.length ? ` → ${links.join(' · ')}` : ''}`);

/** Add a block at the end, in today's session, or replace the one at line `at`.
 *  now = '12/28/2026 7:00 PM'. Returns the new lines. */
export function saveBlock(lines, { at, kind, text = '', links, body }, title, now) {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  const under = body.replace(/\s+$/, '').split('\n').filter((l, i, a) => a.length > 1 || l);
  if (at) {
    const b = blocks(lines).find((x) => x.line === at);
    if (!b) throw new Error('that question has moved; try again');
    const n = [head(b.kind, b.label, oneLine, links), ...under];
    return [...lines.slice(0, at - 1), ...n, ...lines.slice(at + b.body.length)];
  }
  const out = lines.some((l) => /\S/.test(l)) ? [...lines] : [`# Study: ${title}`];
  while (out.length && !/\S/.test(out.at(-1))) out.pop();
  const add = (l) => { if (!/^##\s/.test(out.at(-1) || '')) out.push(''); out.push(l); };
  const last = out.filter((l) => /^##\s/.test(l)).at(-1);
  if (!last || !last.replace(/^##\s+/, '').startsWith(now.split(' ')[0])) add(`## ${now}`);
  const max = Math.max(0, ...lines.map((l) => +(/^\s*Q(\d+)[:.]/.exec(l)?.[1] || 0)));
  add(head(kind, `Q${max + 1}`, oneLine, links));
  return [...out, ...under, ''];
}
