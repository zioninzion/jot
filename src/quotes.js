// Ministry quote library: your collected excerpts from CWWN, CWWL and the Life-studies.
import { all, put, del, putMany, uid } from './db.js';
import { BOOK_NAMES } from './bible.js';
import { prepare, rank } from './rank.js';

export let quotes = null;
export async function loadQuotes() {
  if (!quotes) quotes = await all('quotes');
  return quotes;
}
export async function saveQuote(q) {
  await loadQuotes();
  q.id ||= uid();
  q.added ||= Date.now();
  q._s = null;
  const i = quotes.findIndex((x) => x.id === q.id);
  if (i >= 0) quotes[i] = q; else quotes.unshift(q);
  await put('quotes', strip(q));
  return q;
}
const strip = (q) => { const { _s, ...rest } = q; return rest; };
export async function deleteQuote(id) {
  await loadQuotes();
  quotes = quotes.filter((q) => q.id !== id);
  await del('quotes', id);
}
export async function importQuotes(list) {
  await loadQuotes();
  for (const q of list) { q.id ||= uid(); q.added ||= Date.now(); }
  await putMany('quotes', list);
  quotes = null;
  return loadQuotes();
}

/** Split a plain-text book (e.g. a .txt you own) into paragraph quotes. */
export function bookToQuotes(text, source) {
  const header = /^---\r?\n(?:jot|lifeword): 2\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (header) {
    const meta = {};
    for (const line of header[1].split(/\r?\n/)) {
      const match = /^(title|author|volume|collection): (.*)$/.exec(line);
      if (match) meta[match[1]] = JSON.parse(match[2]);
    }
    const citation = [meta.volume, meta.title].filter(Boolean).join(', ') || source;
    const result = [];
    let chapter = '', page = '';
    for (let para of text.slice(header[0].length).trim().split(/\n\s*\n/)) {
      if (para.startsWith('## ')) { chapter = para.slice(3).trim(); page = ''; continue; }
      if (!chapter) continue;
      para = para.replace(/!\[[^\]]*\]\(images\/[a-f0-9]{16}\.\w+\)/g, '');
      let first = page;
      para = para.replace(/<!-- page ([\w.-]+) -->/g, (_, value, offset, full) => {
        if (!full.slice(0,offset).trim() || !first) first = value;
        page = value;
        return '';
      }).replace(/\s+/g, ' ').trim();
      if (!para || /^#{1,6} /.test(para)) continue;
      const pages = first && first !== page ? 'pp. '+first+'–'+page : page && 'p. '+page;
      result.push({text:para, source:citation, author:meta.author, loc:[chapter,pages].filter(Boolean).join(', '),kind:'book'});
    }
    return result;
  }
  const out = [];
  let chapter = '';
  for (const para of text.split(/\n\s*\n/)) {
    const p = para.replace(/\s+/g, ' ').trim();
    if (!p) continue;
    if (p.length < 80 && !/[.!?"”]$/.test(p)) { chapter = p; continue; }
    out.push({ text: p, source, loc: chapter, kind: 'book' });
  }
  return out;
}

const COLL = [
  [/^(wn|cwwn|nee)$/i, (q) => /cwwn|watchman nee/i.test([q.author, q.source].join(' '))],
  [/^(wl|cwwl|lee)$/i, (q) => /cwwl|witness lee/i.test([q.author, q.source].join(' ')) && !/life-?study/i.test([q.author, q.source].join(' '))],
  [/^(ls|life-?study)$/i, (q) => /life-?study/i.test(q.source)],
];

export function searchQuotes(query, limit = 60) {
  let qs = quotes || [];
  let words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const f = COLL.find(([re]) => re.test(words[0].replace(/:$/, '')));
    if (f) { qs = qs.filter(f[1]); words = words.slice(1); }
  }
  if (!words.length) return qs.slice(0, limit);
  // the title of a quote is where it is from
  const doc = (q) => (q._s ||= prepare([[q.source, q.loc].filter(Boolean).join(' '), q.tags], `${q.text}\n${q.author || ''}`));
  return rank(qs, words.join(' '), doc, true).slice(0, limit).map(({ item }) => item);
}

export function authorOf(source) {
  if (/cwwn|watchman nee/i.test(source)) return 'Watchman Nee';
  if (/cwwl|witness lee|life-?study/i.test(source)) return 'Witness Lee';
  return '';
}

export function formatQuote(q, style = 'block') {
  const cite = q.cite || [q.author || authorOf(q.source), q.source, q.loc].filter(Boolean).join(', ');
  if (style === 'inline') return `"${q.text}" (${cite})`;
  return q.text.split('\n').map((l) => '> ' + l).join('\n') + `\n> — ${cite}`;
}

export function sourceSuggestions() {
  const s = [];
  for (let v = 1; v <= 62; v++) s.push(`CWWN, vol. ${v}`);
  for (let y = 1932; y <= 1997; y++) s.push(`CWWL, ${y}, vol. `);
  for (const b of BOOK_NAMES) s.push(`Life-study of ${b.replace('Psalms', 'the Psalms')}`);
  return s;
}

/** Open ministrybooks.org full-text search in a new tab. */
export function searchMinistryBooks(term) {
  const f = document.createElement('form');
  f.method = 'post'; f.action = 'https://www.ministrybooks.org/search/'; f.target = '_blank';
  for (const [k, v] of [['menu_quick_search', 'true'], ['term', term]]) {
    const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.appendChild(i);
  }
  document.body.appendChild(f); f.submit(); f.remove();
}
