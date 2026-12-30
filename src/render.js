// Turns note lines into one HTML block per line, so the preview maps 1:1 to Vim lines.
import { HERE, SHOWN } from './links.js';
import { Text } from '@codemirror/state';
import { parseOutline } from './outline.js';
import { findAllRefs, findRefs, refContext } from './bible.js';

export const escHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function markRefs(text, ctx) {
  let out = '', at = 0;
  for (const r of ctx ? findAllRefs(text, ctx) : findRefs(text)) {
    out += text.slice(at, r.from) + `<span class="cm-ref" data-ref="${r.display}">${text.slice(r.from, r.to)}</span>`;
    at = r.to;
  }
  return out + text.slice(at);
}

// a link to another note, Apple Notes or a file: what shows the page opens it. With ! before it, a PDF or a picture is shown (pdf.js)
const TO = new RegExp(String.raw`(!?)\[([^\]]+)\]\((${HERE})\)`, 'gi');

/** ctx: the book and chapter that short references belong to, see refContext */
export function inline(src, ctx) {
  let previous = '';
  function prose(t) {
    const result = t.replace(/&quot;/g, '"').replace(/--/g, '—').replace(/["']/g, (quote, i, s) => {
      const before = s[i - 1];
      const opening = /[\s([{“‘—]/.test(!before || before === '"' || before === "'" ? previous || ' ' : before);
      if (quote === '"') return previous = opening ? '“' : '”';
      return previous = opening && !/^(?:\d{2}\b|tis\b|twas\b|em\b)/i.test(s.slice(i + 1)) ? '‘' : '’';
    });
    if (result) previous = result.at(-1);
    return result.split(/(==[^=]+==)/g).map((s, i) => i % 2
      ? '<mark>' + markRefs(s.slice(2,-2), ctx) + '</mark>' : markRefs(s, ctx)).join('');
  }
  return src.split(/(`[^`]+`)/).map((part, i) => {
    if (i % 2) { previous = "`"; return `<code>${escHtml(part.slice(1, -1))}</code>`; }
    const html = escHtml(part)
      .replace(/\[([^\]]+)\]\(((?:https?:|mailto:)[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
      .replace(TO, (_, mark, name, to) => { const show = mark && to[0] === '~' && SHOWN.test(to); return `${show ? '' : mark}<a data-to="${to}"${show ? ' data-show' : ''}${/^applenotes:/i.test(to) ? ` href="${to}"` : ''} role="link" tabindex="0">${name}</a>`; })
      // marks for a note on that word: ¹, or ^1 as typed by hand
      .replace(/(?<=\S)[⁰¹²³⁴-⁹]+/g, (s) => `<sup>${s.normalize('NFKC')}</sup>`)
      .replace(/(?<=[^\s^])\^(\d{1,2})(?!\d)/g, '<sup>$1</sup>')
      .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<strong>$1</strong>')
      .replace(/(?<![\w*])\*(\S(?:[^*]*\S)?)\*(?![\w*])/g, '<em>$1</em>')
      // part of a word: overcom*ing*. Only letters, so that 2*3*4 stays; not inside a tag
      .replace(/<[^>]+>|(?<!\*)\*(\p{L}[\p{L}-]*)\*(?!\*)/gu, (all, part) => (part ? `<em>${part}</em>` : all))
      .replace(/(?<!\w)_(\S(?:[^_]*\S)?)_(?!\w)/g, '<em>$1</em>');
    // mark references in text only, never inside a tag's attributes
    let to = false; // the name of a note or a file stays as it is
    return html.split(/(<[^>]+>)/).map((t, j) => { if (j % 2) { to = t.startsWith('<a data-to') || to && t !== '</a>'; return t; } return to ? t : prose(t); }).join('');
  }).join('');
}

/** A quote still to be looked up: "Find: words / lee; volume" */
export const FIND = /^\s*find:/i;
/** Lines that are only for whoever has the note: left out of what is printed and shared */
export const PRIVATE = /^\s*(?:find:|hidden:\s*yes\s*$)/i;

const BARE = /^\s*(?:(?:[IVXLCDM]+|[A-Z]|\d+|[a-z]+)[.)]|\((?:\d+|[a-z])\))\s*$/;

/** lines -> [{cls, indent, html}] */
export function render(lines) {
  // a marker with nothing after it yet is already a point here (U+2060 is invisible)
  const src = lines.map((l) => (BARE.test(l) ? l.trimEnd() + ' \u2060' : l));
  const { byLine } = parseOutline(Text.of(src.length ? src : ['']));
  const levels = new Map(); // outline item -> indent (headings don't indent what's under them)
  let base = 0, fence = false;
  const next = refContext();
  return lines.map((line, i) => {
    const ctx = next(line), text = (s) => inline(s, ctx);
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return { cls: 'fence', indent: base, html: '' }; }
    if (fence) return { cls: 'code', indent: base, html: escHtml(line) || '&nbsp;' };
    if (!line.trim()) return { cls: 'blank', indent: base, html: '' };
    const it = byLine.get(i + 1);
    if (it && it.rank <= 6) {
      base = 0;
      levels.set(it, 0);
      return { cls: `h cm-ol${it.rank}`, indent: 0, html: text(it.text) };
    }
    if (it) {
      base = (it.parent ? levels.get(it.parent) : 0) + 1;
      levels.set(it, base);
      return { cls: `pt cm-ol${it.rank}`, indent: base, html: `<span class="mk">${escHtml(it.marker)}</span>${text(it.text)}` };
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return { cls: 'rule', indent: base, html: '' };
    let m;
    if ((m = /^\s*< (.*)$/.exec(line))) return { cls: 'note', indent: 0, html: text(m[1].trim()), flush: true };
    if ((m = /^\s*>\s?(.*)$/.exec(line))) return { cls: 'quote', indent: base, html: text(m[1].trimEnd()) || '&nbsp;' };
    if ((m = /^(\s*)[-*+]\s+(.*)$/.exec(line))) {
      const deep = Math.floor(m[1].replace(/\t/g, '  ').length / 2);
      return { cls: 'pt li', indent: base + 1 + deep, html: `<span class="mk">•</span>${text(m[2].trimEnd())}` };
    }
    if ((m = /^\s*note\s*(\d+)\s*:\s*(.*)$/i.exec(line))) return { cls: 'note fn', indent: base, html: `<span class="mk"><sup>${m[1]}</sup></span>${text(m[2].trimEnd())}` }; // begins where any other note does
    if (/^\s*(Q\d+[:.]|@)\s/.test(line)) return { cls: 'q', indent: base, html: text(line.trim()) }; // study note
    if (FIND.test(line)) return { cls: 'find', indent: base, html: `<span class="mk">⌕</span>${escHtml(line.replace(FIND, '').trim()) || '…'}` };
    // someone else takes over: back to the margin
    if (/^\s*speakers?:/i.test(line)) { base = 0; return { cls: 'speaker', indent: 0, html: text(line.trim()) }; }
    // stays in view when the notes are hidden
    if (/^\s*scripture readings?:/i.test(line)) return { cls: 'note sr', indent: base, html: text(line.trim()) };
    return { cls: 'note', indent: base, html: text(line.trim()) };
  });
}
