// The order of the notes list, the same in Vim, in the Mac app, on the web and on the phone. In a search it is
// "sort:created", or "-sort:created" for the other way round; without one the best match is first, and where
// nothing says which is better, the last edited.
const NAMES = { best: 'best', edited: 'edited', modified: 'edited', updated: 'edited', created: 'created', opened: 'opened', recent: 'opened', title: 'title', name: 'title' };

/** {words: the search without it, by: best, edited, opened, created, title or null, back: the other way round} */
export function sortIn(q) {
  let by = null, back = false;
  const words = q.replace(/(^|\s)(-?)sort:(\S*)/gi, (_, a, no, name) => {
    // the beginning of a name will do; one that is none is left out, as it may still be being typed
    const is = name && NAMES[Object.keys(NAMES).find((n) => n.startsWith(name.toLowerCase()))];
    if (is) { by = is; back = !!no && is !== 'best'; }
    return a;
  }).trim();
  return { words, by, back };
}

/** To choose from: [[what goes into the search, how it is called], ...]. searching: for words, not a list of all */
export const orders = (searching) => [
  ...(searching ? [['', 'Best match'], ['sort:edited', 'Last edited']] : [['', 'Last edited']]), ['-sort:edited', 'Edited longest ago'],
  ['sort:opened', 'Last opened'], ['-sort:opened', 'Opened longest ago'],
  ['sort:created', 'Newest first, by date created'], ['-sort:created', 'Oldest first, by date created'], ['sort:title', 'Title, A to Z'], ['-sort:title', 'Title, Z to A']];

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const bare = (t) => t.replace(/^(?:🔒 )?(?:Study: )?/u, ''); // a study note stands beside its message
/** The items in that order; as they are when it is best or none. of: what gives {edited, opened, created, title} of an item. Those without
 *  a date come last, either way */
export function sorted(items, { by, back }, of) {
  if (!by || by === 'best') return items;
  const way = back ? -1 : 1, all = items.map((item) => [item, of[by](item)]);
  return all.sort(by === 'title' ? (a, b) => way * names.compare(bare(a[1]), bare(b[1])) : (a, b) => !a[1] - !b[1] || way * ((b[1] || 0) - (a[1] || 0))).map(([item]) => item);
}

/** When a note was begun, from the name jot gives a new one (2026-12-26-084750.md), or null */
export function nameDate(path) {
  const m = /(?:^|\/)(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)(\d\d)(?:\.study)?\.md$/.exec(path);
  return m ? +new Date(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : null;
}
