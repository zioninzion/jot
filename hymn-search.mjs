// Finding hymns in the list that hymns.mjs builds; used by Vim's server and the phone.
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f‘’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** "499" or "499, 1159" gives those hymns (exact); anything else searches
 *  the titles, then the words. A hit in the words has the matching line as a 5th item. */
export function findHymns(list, q, limit = 60) {
  if (/^[\s,;&#\d]*\d[\s,;&#\d]*$/.test(q)) {
    const hymns = q.match(/\d+/g).map((n) => {
      const hit = list.find((h) => h[0] === +n);
      if (!hit) throw new Error(`no hymn ${n}`);
      return hit;
    });
    return { exact: true, hymns };
  }
  const phrase = plain(q), wanted = phrase.split(' ').filter(Boolean);
  if (!wanted.length) return { exact: false, hymns: [] };
  const all = (t) => wanted.every((w) => t.includes(' ' + w));
  const hits = [];
  for (const h of list) {
    const t = ` ${plain(h[1])}`;
    if (all(t)) { hits.push([t.startsWith(' ' + phrase) ? 5 : t.includes(' ' + phrase) ? 4 : 3, h]); continue; }
    const body = (h.plain ||= ` ${plain(h[2] || '')}`);
    if (!all(body)) continue;
    const line = h[2].split('\n').find((l) => all(` ${plain(l)}`));
    hits.push([body.includes(' ' + phrase) ? 2 : line ? 1 : 0, [h[0], h[1], h[2], h[3], (line || '').trim()]]);
  }
  return { exact: false, hymns: hits.sort((a, b) => b[0] - a[0]).slice(0, limit).map((h) => h[1]) };
}

/** The hymn on a finished "Hymn:" line, "499 Oh, what a life!..." or just a title; else null */
export function hymnOnLine(list, text) {
  const m = /^(\d+)\s+\D/.exec(text);
  return (m ? list.find((h) => h[0] === +m[1]) : list.find((h) => plain(h[1]) === plain(text))) || null;
}

/** Words -> [{label: stanza number or '', lines: [{text, deep: indented, as a chorus is}]}] */
export function stanzas(text) {
  const out = [];
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l.trim()), label = /^\s*(\d+)\W*$/.exec(lines[0] || '')?.[1] || '';
    const words = lines.slice(label ? 1 : 0).map((l) => ({ text: l.trim(), deep: /^\s{2}/.test(l) }));
    if (!label && out.at(-1)?.label && !out.at(-1).lines.length) out.at(-1).lines = words; // a blank line after the number
    else if (label || words.length) out.push({ label, lines: words });
  }
  return out;
}

/** The same as lines of text: the numbers in a column of their own, every line beside them */
export function hymnText(text) {
  const all = stanzas(text), wide = Math.max(...all.map((s) => s.label.length));
  const left = (s, i) => (wide > 0 ? (i ? '' : s.label).padStart(wide) + '  ' : '');
  return all.map((s) => (s.lines.length ? s.lines : [{ text: '' }]).map((l, i) => left(s, i) + (l.deep ? '   ' : '') + l.text).join('\n')).join('\n\n');
}

/** Where a hymn opens in atlcs.app: by its hymnal number, else by its Songbase id; or null */
export const hymnUrl = ([n, , , id]) => (n ? `https://atlcs.app/#songs/hymnal/english_hymnal/${n}` : id ? `https://atlcs.app/#songs/${id}` : null);
