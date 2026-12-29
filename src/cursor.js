// Where a character of a note's source line stands in the rendered line, so the preview can show
// Vim's cursor and selection. The markup in the source (** == # [](…)) has no place of its own there.
const HIDDEN = [/^\s*#{1,6}\s+/, /^\s*[<>]\s?/, /^\s*note\s*(?=\d)/i, /(?<=^\s*note\s*\d+)\s*:\s*/i, /^\s*find:\s*/i, /\]\((?:https?:|mailto:)[^\s)]+\)/g, /!(?=\[[^\]]+\]\(~\/[^\s)]+\.pdf\))/gi];
const SAME = [`"“”`, `'‘’`, '-—•', '*•', '+•'];
const same = (a, b) => a === b || SAME.some((s) => s[0] === a && s.includes(b)) || a.normalize('NFKC') === b;

/** For each index of src (and its end), the index in out, the text the reader sees */
export function align(src, out) {
  const hidden = new Set(), map = [];
  for (const re of HIDDEN) for (const m of re.global ? src.matchAll(re) : [re.exec(src)]) if (m) for (let i = 0; i < m[0].length; i++) hidden.add(m.index + i);
  let j = 0;
  for (let i = 0; i < src.length; i++) {
    map.push(j);
    if (hidden.has(i)) continue;
    if (j < out.length && same(src[i], out[j])) j++;
    else if (!/[\s*_`=^#[\]()-]/.test(src[i])) {
      // something was put in front of it, such as the sign of a Find: line
      const k = [j + 1, j + 2].find((n) => n < out.length && same(src[i], out[n]));
      if (k) { map[i] = k; j = k + 1; }
    }
  }
  map.push(j);
  return map;
}

/** The other way: the column in src, in characters, for an index in out. In front of hidden markup and the
 *  text after it, the text; at the end of out, the end of src */
export function unalign(src, out, at) {
  const map = align(src, out);
  let i = at >= out.length ? src.length : map.lastIndexOf(at);
  if (i < 0) i = map.findIndex((j) => j > at);
  return [...src.slice(0, i < 0 ? src.length : i)].length;
}

/** How many spaces typed at the end of `before`, the source up to the cursor, are missing at the end of out */
export const endSpaces = (before, out) => Math.max(0, /\s*$/.exec(before)[0].length - /\s*$/.exec(out)[0].length);

/** [[line, from, to]] of a selection {from: [line, column], to: [line, column], kind: v, V or b}; columns
 *  count characters, `to` is past the last one. The result has indexes into each line */
export function selected({ from, to, kind }, lines) {
  const out = [], index = (l, c) => [...l].slice(0, c).join('').length;
  for (let n = from[0]; n <= Math.min(to[0], lines.length); n++) {
    const l = lines[n - 1];
    const a = kind === 'V' || (kind === 'v' && n > from[0]) ? 0 : index(l, from[1]);
    const z = kind === 'V' || (kind === 'v' && n < to[0]) ? l.length : index(l, to[1]);
    if (z > a) out.push([n, a, z]);
  }
  return out;
}
