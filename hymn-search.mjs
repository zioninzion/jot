// Finding hymns in the list that hymns.mjs builds; used by Vim's server and the phone.
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f‘’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** "499" or "499, 1159" gives those hymns (exact); anything else searches
 *  the titles, then the words. A hit in the words has the matching line as a 4th item. */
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
    hits.push([body.includes(' ' + phrase) ? 2 : line ? 1 : 0, [h[0], h[1], h[2], (line || '').trim()]]);
  }
  return { exact: false, hymns: hits.sort((a, b) => b[0] - a[0]).slice(0, limit).map((h) => h[1]) };
}

/** The hymn on a finished "Hymn:" line, "499 Oh, what a life!..." or just a title; else null */
export function hymnOnLine(list, text) {
  const m = /^(\d+)\s+\D/.exec(text);
  return (m ? list.find((h) => h[0] === +m[1]) : list.find((h) => plain(h[1]) === plain(text))) || null;
}
