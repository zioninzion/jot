// A note laid out for printing, like the printed message outlines: Letter paper, New Century
// Schoolbook (TeX Gyre Schola here, which has the same widths), centered title, main points in
// bold, markers hanging to the left of a fixed column for each level.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { Text } from '@codemirror/state';
import { parseOutline } from './src/outline.js';
import { PRIVATE, render, escHtml } from './src/render.js';
import { BOOK_ABBR, fetchVerses, noteRefs, rangesOf } from './src/bible.js';

const FONTS = pathToFileURL(join(fileURLToPath(new URL('.', import.meta.url)), 'fonts/')).href;
const face = (file, weight, style) => `@font-face{font-family:Schola;src:url("${FONTS}texgyreschola-${file}.otf");font-weight:${weight};font-style:${style}}`;
const LEFT = [40, 61, 78.3, 96.6, 114, 131]; // where the text of each level starts, in points

const CSS = `${face('regular', 400, 'normal')}${face('bold', 700, 'normal')}${face('italic', 400, 'italic')}${face('bolditalic', 700, 'italic')}
@page{size:612pt 792pt;margin:86pt 83pt 92pt;@bottom-center{content:counter(page);font:8.6pt Schola;vertical-align:top;padding-top:32pt}}
@page:first{@bottom-center{content:none}}
body{margin:0;font:10.48pt/13.3pt Schola,Georgia,serif;color:#000;text-align:justify;orphans:2;widows:2;overflow-wrap:break-word;-webkit-print-color-adjust:exact}
article+article{break-before:page}
p,h1{margin:0;padding-left:var(--in,0)}
header{text-align:center;text-wrap:balance;margin-bottom:9pt}
h1{font-size:inherit;font-weight:700;margin:6.5pt 0 10pt}
header h1:first-child{margin-top:0}
.meta{margin-top:3pt}
.pt{position:relative}
.mk{position:absolute;right:calc(100% - var(--in) + 6.4pt);text-align:right;white-space:nowrap}
.d1{margin-top:4pt}
.main{font-weight:700;margin-top:9pt;break-after:avoid}
.sub{font-weight:700;margin-top:9pt;text-align:left;break-after:avoid}
.gap{margin-top:7pt}
.v{color:#00f;line-height:13.9pt;margin-bottom:7.7pt}
.v sup{font-weight:700}
sup{font-size:.62em;line-height:0;vertical-align:.45em}
.note{margin-left:var(--in);padding-left:7pt;border-left:.6pt solid #999;font-size:9.6pt;line-height:12.4pt}
.note.top{margin-left:0;padding-left:0;border:0;font-size:inherit;line-height:inherit}
.li{padding-left:calc(var(--in) + 12pt)}.li .mk{right:calc(100% - var(--in) - 8pt)}
.code{font-family:Menlo,monospace;font-size:8.5pt;white-space:pre-wrap;text-align:left}
.end{text-align:center;font-style:italic;font-size:9.56pt;margin-top:22pt}
hr{border:0;border-top:.6pt solid #999;margin:9pt 0}
i.r{font-style:normal;white-space:nowrap}
a{color:inherit;text-decoration:none}`;

const LABEL = /^(?:message|week|lesson|chapter|session|meeting|part|day)\s+\S+(?:\s+\S+){0,2}$/i;
const BY = /^(?:notes? by|note ?takers?):/i;
const META = /^(?:speakers?:|notes? by:|note ?takers?:|hymns?:|date:|\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b)/i;
const abbr = (r) => BOOK_ABBR[r.book];
const cv = (n) => `${Math.floor(n / 1000)}:${n % 1000}`;
const span = ([a, b], one) => (one ? a % 1000 + (b > a ? `-${b % 1000}` : '') : cv(a) + (b <= a ? '' : Math.floor(a / 1000) === Math.floor(b / 1000) ? `-${b % 1000}` : `-${cv(b)}`));

/** [{ref, range}] to print under a line, by the rule of the printed outlines: every reference in
 *  it, but not "cf." ones, or those after them, nor the first one of a point that is itself a quotation of the verse */
export function toPrint(line, refs) {
  const out = [], seen = new Set(), text = line.replace(/^\s*\S+\s+/, '');
  for (const r of refs) {
    const before = line.slice(0, r.from);
    if (/\bcf\.\s/i.test(before)) break;
    const quoted = /^[“"]/.test(text) && /[”"]\s?—\s?$/.test(before);
    rangesOf(r).forEach((range, i) => {
      const key = [r.book, ...range].join();
      if ((quoted && !i) || seen.has(key)) return;
      seen.add(key); out.push({ ref: r, range });
    });
  }
  return out;
}

// words the translators supplied are in brackets in the text, and in italics in print
const curly = (t) => t.replace(/(^|[\s(\[—])"/g, '$1“').replace(/"/g, '”').replace(/(^|[\s(\[—“])'/g, '$1‘').replace(/'/g, '’');
const verse = (t) => escHtml(curly(t.replace(/ \/ /g, ' ').trim())).replace(/\[([^\]]+)\]/g, '<em>$1</em>');
const whole = (html) => html.replace(/\d+[a-c]?-\d+[a-c]?(?![\d:])/g, '<i class="r">$&</i>');

async function versesHtml(list, left, from) {
  const out = [];
  for (const { ref, range } of list) {
    const label = `${abbr(ref)} ${span(range)}`;
    const found = await fetchVerses({ ...ref, rest: span(range), display: label }, { translation: 'kjv' }).catch(() => null);
    if (!found) continue;
    from.add(found.version);
    const text = found.verses.map((v, i) => (i ? `<sup>${/\d+$/.exec(v.ref)[0]}</sup>` : '') + verse(v.text)).join(' ');
    out.push(`<p class="v" style="--in:${left}pt"><b>${escHtml(found.verses.length > 1 ? label : found.verses[0].ref)}</b>—${text}</p>`);
  }
  return out;
}

/** One note as an <article>. verses: print the verses under each point; notes: false leaves out
 *  everything but the outline itself; by: who took the notes, unless a line at the top says so */
export async function article(lines, title, { verses = false, notes = true, by = '' } = {}) {
  lines = lines.filter((l) => !PRIVATE.test(l));
  const blocks = render(lines), refs = noteRefs(lines), { byLine } = parseOutline(Text.of(lines.length ? lines : ['']));
  const point = (i) => (byLine.get(i + 1)?.rank >= 10 ? byLine.get(i + 1) : null);
  const clean = (html) => html.replace(/<span class="cm-ref"[^>]*>([^<]*)<\/span>/g, (_, t) => whole(t).replace(/^([1-3]) /, '$1\u00a0').replace(/ (?=\d+(?::|$))/, '\u00a0'))
    .replace(/(\bvv?\.) (?=\d)/g, '$1\u00a0');
  const bare = (html) => (notes ? html : html.replace(/<sup>.*?<\/sup>/g, ''));

  // what stands above the outline
  const from = new Set(); // the versions of the verses printed
  let n = 0, name = '', label = '', copyright = '', reading = '', readingAt = -1;
  const meta = [];
  for (; n < lines.length && !point(n); n++) {
    const t = lines[n].trim();
    if (!t) continue;
    if (/^#\s/.test(t) && !name) { name = clean(bare(blocks[n].html)); continue; }
    const c = /\s*\((©[^)]*)\)\s*$/.exec(t), l = c ? t.slice(0, c.index) : t;
    if (!label && LABEL.test(l)) { label = escHtml(l); copyright = c?.[1] || ''; continue; }
    if (!reading && /^scripture reading:/i.test(t)) { reading = clean(blocks[n].html); readingAt = n; continue; }
    if (META.test(t)) { if (!/:\s*$/.test(t)) meta.push(clean(blocks[n].html)); continue; }
    break;
  }
  const same = (l) => l.trim().replace(/^#+\s*/, '') === title;
  if (!name && title && !/^\d{4}-\d\d-\d\d-\d{6}$/.test(title) && !lines.some(same)) name = escHtml(title);
  if (by && notes && !lines.slice(0, n).some((l) => BY.test(l.trim()))) meta.push(`Notes by ${escHtml(by)}`);
  const out = [];
  if (label || name || reading || meta.length) {
    out.push(`<header>${label && `<p>${label}</p>`}${name && `<h1>${name}</h1>`}${reading && `<p>${reading}</p>`}${notes ? meta.map((m) => `<p class="meta">${m}</p>`).join('') : ''}</header>`);
  }
  let printed = readingAt >= 0 && verses ? toPrint(lines[readingAt], refs[readingAt]) : [];
  out.push(...await versesHtml(printed, 0));

  let left = 0, gap = false, under = false;
  for (; n < lines.length; n++) {
    const b = blocks[n], p = point(n);
    if (b.cls === 'blank' || b.cls === 'fence') { gap = true; continue; }
    const more = gap ? ' gap' : '';
    gap = false;
    if (p) {
      let depth = 0;
      for (let q = p.parent; q; q = q.parent) if (q.rank >= 10) depth++;
      left = LEFT[Math.min(depth, LEFT.length - 1)]; under = true;
      const text = b.html.replace(/^<span class="mk">.*?<\/span>/, '');
      const cls = p.rank === 10 ? 'pt main' : `pt${depth === 1 ? ' d1' : ''}${depth ? '' : more}`;
      out.push(`<p class="${cls}" style="--in:${left}pt"><span class="mk">${escHtml(p.marker)}</span>${clean(bare(text))}</p>`);
      printed = verses ? toPrint(lines[n], refs[n]) : [];
      out.push(...await versesHtml(printed, left, from));
      continue;
    }
    if (byLine.get(n + 1)) { left = 0; under = false; out.push(`<p class="sub">${clean(bare(b.html))}</p>`); continue; }
    if (!notes) continue;
    if (b.cls === 'rule') { out.push('<hr>'); continue; }
    if (b.cls === 'speaker') { left = 0; under = false; out.push(`<p class="sub">${clean(b.html)}</p>`); continue; }
    const at = `style="--in:${left}pt"`;
    if (b.cls === 'quote') {
      const r = refs[n][0], own = r?.from === lines[n].search(/[^\s>]/) && !/^,? notes? /.test(lines[n].slice(r.to));
      if (own) {
        const [[a, z]] = rangesOf(r);
        if (printed.some((x) => x.ref.book === r.book && x.range[0] <= a && x.range[1] >= z)) continue; // already there
        out.push(`<p class="v${more}" ${at}><b>${escHtml(lines[n].slice(r.from, r.to))}</b>—${verse(lines[n].slice(r.to))}</p>`);
      } else out.push(`<p class="note${more}" ${at}>${clean(b.html)}</p>`);
      continue;
    }
    if (b.cls === 'pt li') { out.push(`<p class="pt li${more}" ${at}>${clean(b.html)}</p>`); continue; }
    if (b.cls === 'code') { out.push(`<p class="code" ${at}>${b.html}</p>`); continue; }
    const text = clean(b.html).replace(/^<span class="mk">(.*?)<\/span>/, '$1 ');
    out.push(`<p class="note${under && !b.flush ? '' : ' top'}${more}" ${at}>${b.cls === 'q' ? `<b>${text}</b>` : text}</p>`);
  }
  const end = copyright || (from.has('RcV') ? 'Recovery Version verses © Living Stream Ministry' : from.size ? `Verses: ${[...from].join(', ')}` : '');
  if (end) out.push(`<p class="end">${escHtml(end)}</p>`);
  return `<article>${out.join('\n')}</article>`;
}

/** notes: [{lines, title}] -> one page for Chrome to print, each note starting on a new sheet */
export async function printPage(list, options) {
  const all = [];
  for (const { lines, title } of list) all.push(await article(lines, title, options));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escHtml(list[0].title || 'note')}</title><style>${CSS}</style></head><body>\n${all.join('\n')}\n</body></html>`;
}
