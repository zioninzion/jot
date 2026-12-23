// Which volumes to search on ministrybooks.org.
const ALL = [['CWWN', 'The Collected Works of Watchman Nee', 'nee wn'], ['CWWL', 'The Collected Works of Witness Lee', 'lee wl'],
  ['LS', 'Life-study of the Bible', 'lifestudy life-studies'], ['CNT', 'The Conclusion of the New Testament', ''], ['HP', 'High Peak Books', '']];

const year = (yy) => 1900 + +yy;

/** The site's flat list of books -> [{name, kind, pub, books: [form value], inside: [title], also}] */
export function groupVolumes(books, highPeak = []) {
  const out = ALL.map(([pub, name, also]) => ({ name: `${name} (all)`, kind: 'all', pub, books: [], inside: [], also: `${pub} ${also}` }));
  const volumes = new Map(), single = [];
  for (const { title, sec_name, source_root } of books) {
    const t = title.replace(/\s*\((Witness Lee|Watchman Nee)\)\s*$/, '').trim().replace(/^("?)(.*), (The|A|An)("?)$/, '$1$3 $2$4');
    // WL58-01-02... = CWWL, 1958, vol. 1; WL9192-03-... = 1991-1992, vol. 3; WN02-22-... = CWWN, vol. 22
    const l = /^WL(\d\d)(\d\d)?-(\d\d)-/.exec(source_root), n = /^WN\d\d-(\d\d)-/.exec(source_root);
    let vol = '', also = '', sort = '';
    if (l) {
      const years = l[2] ? [year(l[1]), year(l[2])] : [year(l[1])];
      vol = `CWWL, ${l[1] === '99' ? 'LG' : years.join('–')}, vol. ${+l[3]}`; // 99 = the undated "LG" volumes
      if (l[1] !== '99') for (let y = years[0]; y <= years.at(-1); y++) also += ` ${y}`;
      sort = `b${years[0]}${l[2] || '00'}${l[3]}`;
    } else if (n) { vol = `CWWN, vol. ${+n[1]}`; sort = `a${n[1]}`; }
    const pub = l ? 'CWWL' : n ? 'CWWN' : source_root.startsWith('LS') ? 'LS' : source_root.startsWith('CN') ? 'CNT' : 'all';
    single.push({ name: vol ? `${t} (${vol})` : t, kind: 'book', pub, books: [sec_name], inside: [], also });
    if (!vol) continue;
    if (!volumes.has(vol)) volumes.set(vol, { name: vol, kind: 'volume', pub, books: [], inside: [], also: also + (n ? ' nee wn' : ' lee wl'), sort });
    const v = volumes.get(vol);
    if (!v.books.includes(sec_name)) { v.books.push(sec_name); v.inside.push(t); }
  }
  for (const all of out) all.books = all.pub === 'HP' ? highPeak.map((b) => b.sec_name) : single.filter((b) => b.pub === all.pub).flatMap((b) => b.books);
  out.push(...[...volumes.values()].sort((a, b) => (a.sort < b.sort ? -1 : 1)).map(({ sort, ...v }) => v));
  return out.concat(single.sort((a, b) => a.name.replace(/^\W+|^(The|An?) /g, '').localeCompare(b.name.replace(/^\W+|^(The|An?) /g, ''))));
}

const plain = (s) => ' ' + s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';

/** Every word must match; numbers match whole ("38" is not 1938). Volumes come before books. */
export function findVolumes(list, q, limit = 300) {
  const words = plain(q.replace(/\bvol(ume|s)?\b\.?/gi, ' ')).trim().split(' ').filter(Boolean);
  const out = [], phrase = plain(q);
  list.forEach((v, id) => {
    const t = plain(`${v.name} ${v.also}`);
    if (words.every((w) => t.includes(/^\d+$/.test(w) ? ` ${w} ` : ` ${w}`))) {
      const name = plain(v.name), first = [phrase, ' the' + phrase, ' life study of' + phrase].some((p) => name.startsWith(p));
      out.push({ id, name: v.name, inside: v.inside, rank: v.kind === 'book' ? (first ? 1 : 2) : 0 });
    }
  });
  return out.sort((a, b) => a.rank - b.rank).slice(0, limit);
}

/** "righteous judgment / lee; cwwl 1958" -> {q, who, picked}; Vim writes these as Find: lines */
export function readFind(list, text) {
  const [, q, rest = ''] = /^(.*?)(?:\s\/\s(.*))?$/.exec(text.trim());
  let who = '';
  const picked = [];
  for (let part of rest.split(';')) {
    part = part.trim().replace(/^(nee|lee|ls|life-study)(?:\s*,\s*|$)/i, (_, w) => { who = w.toLowerCase(); return ''; });
    if (!part) continue;
    const exact = list.filter((v) => v.name === part), found = findVolumes(list, part), best = found.filter((v) => v.rank === found[0].rank);
    if (!found.length && !exact.length) throw new Error(`no volume or book like "${part}"`);
    picked.push(...(exact.length ? exact : best.map((v) => list[v.id])));
  }
  if (!q.trim()) throw new Error('write what to look for after Find:');
  return { q: q.trim(), who, picked };
}

const WHO = { nee: 'CWWN', wn: 'CWWN', cwwn: 'CWWN', lee: 'CWWL', wl: 'CWWL', cwwl: 'CWWL', ls: 'LS', 'life-study': 'LS', lifestudy: 'LS' };

/** The fields of the site's own advanced search form */
export function searchFields(term, who, picked) {
  const pubs = new Set(picked.map((v) => v.pub));
  // one whole collection is a setting of its own; anything else is a list of books
  const whole = picked.length === 1 && picked[0].kind === 'all';
  const pub = whole || (pubs.size === 1 && !pubs.has('HP')) ? [...pubs][0] : picked.length ? 'all' : WHO[who.toLowerCase()] || 'all';
  const books = whole ? [] : [...new Set(picked.flatMap((v) => v.books))];
  return [['adv_search_scope', 'both'], ['adv_search_text', term], ['adv_search_bk', '0'], ['adv_search_ch', '0'], ['adv_search_vs', '0'],
    ['adv_search_pub', pub], ['adv_search_year_start', '1922'], ['adv_search_year_end', '1997'],
    ...books.map((b) => ['adv_search_titles[]', b]),
    ['adv_search_display', '30'], ['adv_search_sort', 'hits'], ['adv_search_submit', 'Search']];
}
