import './glass.js';
// Browser side of the Vim live preview.
import { render, escHtml } from './render.js';
import { studyInto, looseHtml } from './studyview.js';
import { placeCard, versesHtml } from './verses.js';
import { align, endSpaces, selected, unalign } from './cursor.js';
import { parseQuery, fetchVerses, setWeb } from './bible.js';
import { hymnUrl } from '../hymn-search.mjs';
import { showPdfs } from './pdf.js';
import { storageHtml } from './storage.js';

const $ = (s) => document.querySelector(s);
const doc = $('#doc');
let shown = []; // signature of each rendered line
let current = null, source = [], column = 0;

/** A Hymn: line opens the hymn in atlcs.app: links.mjs in its installed app; the address is for copying it */
function hymnLink(line, html) {
  const m = /^\s*hymns?:\s*(\S.*?)\s*$/i.exec(line), number = m && /^\d+(?=\s+\D|$)/.exec(m[1])?.[0];
  if (!m || (!number && /^\d/.test(m[1]))) return html;
  const to = number ? hymnUrl([+number]) : '/hymn?t=' + encodeURIComponent(m[1]);
  return html.replace(/^(\w+:\s*)(.*)$/, (_, label, name) => `${label}<a class="hymn" href="${to}" data-to="${to}" target="_blank" rel="noreferrer" title="Open in atlcs.app">${name}</a>`);
}

function draw(lines) {
  source = lines;
  const next = render(lines);
  next.forEach((b, i) => { b.html = hymnLink(lines[i], b.html); });
  const sigs = next.map((b) => b.cls + '|' + b.indent + '|' + b.html);
  // only touch the lines between the unchanged top and the unchanged bottom
  let a = 0, z = 0;
  while (a < sigs.length && a < shown.length && sigs[a] === shown[a]) a++;
  while (z < sigs.length - a && z < shown.length - a && sigs[sigs.length - 1 - z] === shown[shown.length - 1 - z]) z++;
  const range = document.createRange();
  range.setStart(doc, a);
  range.setEnd(doc, shown.length - z);
  const open = [...doc.children].slice(a, shown.length - z).map((el) => !!el.querySelector('.vs'));
  range.deleteContents();
  const frag = document.createDocumentFragment();
  for (const b of next.slice(a, next.length - z)) {
    const el = document.createElement('div');
    el.className = 'ln ' + b.cls;
    el.style.setProperty('--in', b.indent);
    el.innerHTML = b.html;
    frag.append(el);
  }
  const added = [...frag.children];
  doc.insertBefore(frag, doc.childNodes[a] || null);
  shown = sigs;
  showPdfs(added);
  // a line that was edited keeps its verses open
  added.forEach((el, i) => { if (open[i]) openVerses(el); });
}

/* a study session on top of the message: each question under the point that answers it */
let study = null;
function drawStudy() {
  const box = $('#study'), { items = [], open = [], lost = [] } = study || {};
  box.hidden = !(items.length || open.length || lost.length);
  box.innerHTML = `<button type="button">${document.body.classList.contains('nostudy') ? 'Show' : 'Hide'} study</button><div class="lists">${looseHtml(study || {})}</div>`;
  studyInto(doc, study || {});
}
$('#study').addEventListener('click', (e) => { if (e.target.matches('button')) { document.body.classList.toggle('nostudy'); drawStudy(); } });

function fold(ranges) {
  const count = new Map(), hidden = new Set();
  for (const [a, b] of ranges) { count.set(a, b - a); for (let n = a + 1; n <= b; n++) hidden.add(n); }
  [...doc.children].forEach((el, i) => {
    el.hidden = hidden.has(i + 1);
    const n = count.get(i + 1);
    if (n) el.dataset.fold = `⋯ ${n} line${n === 1 ? '' : 's'}`; else delete el.dataset.fold;
  });
}

// Source columns count Unicode characters. Use the rendered length to account
// for hidden markup, then measure the wrapped row, excluding attached material.
function textOf(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [];
  for (let node; (node = walker.nextNode());) {
    if (node.parentElement.closest('.vs, .st, .pdf')) break;
    nodes.push(node);
  }
  return { nodes, text: nodes.map((n) => n.data).join('') };
}
/** The characters from..to of the text a line shows */
function rangeIn(nodes, from, to) {
  const range = document.createRange();
  let at = 0, begun = false;
  for (const node of nodes) {
    if (!begun && from < at + node.length) { range.setStart(node, from - at); begun = true; }
    if (begun && to <= at + node.length) { range.setEnd(node, to - at); return range; }
    at += node.length;
  }
  return null;
}
const columnIn = (line, map) => map[[...line].slice(0, column).join('').length] ?? map.at(-1);
function cursorRow(el, line) {
  const { nodes, text } = textOf(el);
  if (!text) return;
  const at = Math.min(text.length - 1, columnIn(line, align(line, text)));
  return rangeIn(nodes, at, at + 1)?.getBoundingClientRect();
}

/* :cursor and :selection: Vim's own, over the text */
let marks = {}, insert = false, selection = null, cursorLine = 0;
const caret = $('#caret');
const pen = document.createElement('canvas').getContext('2d');
/** How wide n spaces are in the font of a text node: the page leaves out those at the end of a line */
function spaces(node, n) {
  if (!n) return 0;
  const s = getComputedStyle(node.parentElement);
  pen.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
  return n * pen.measureText(' ').width;
}
function drawCaret() {
  const el = doc.children[cursorLine - 1];
  caret.hidden = !(marks.cursor && el && el.offsetParent);
  if (caret.hidden) return;
  const { nodes, text } = textOf(el), line = source[cursorLine - 1] || '', at = text ? columnIn(line, align(line, text)) : 0;
  const box = el.getBoundingClientRect(), style = getComputedStyle(el), size = parseFloat(style.fontSize);
  let left = box.left + parseFloat(style.paddingLeft), top = box.top, height = Math.min(box.height, size * 1.6), width = size * .5;
  if (text) {
    // past the last character, the place right after it
    const end = at >= text.length, r = rangeIn(nodes, end ? text.length - 1 : at, end ? text.length : at + 1)?.getBoundingClientRect();
    if (r) { left = end ? Math.min(r.right + spaces(nodes.at(-1), endSpaces([...line].slice(0, column).join(''), text)), Math.max(r.right, box.right)) : r.left; top = r.top; height = r.height; if (!end && r.width > 1) width = r.width; }
  }
  caret.classList.toggle('insert', insert);
  Object.assign(caret.style, { left: left + scrollX + 'px', top: top + scrollY + 'px', height: height + 'px', width: (insert ? 2 : width) + 'px' });
}
/* the abbreviation of a word that was just typed out, under it for a moment, or above it at the bottom */
const hint = $('#hint');
hint.addEventListener('animationend', () => { hint.hidden = true; });
function showHint({ short, line, column: at }) {
  const el = doc.children[line - 1], src = source[line - 1];
  hint.hidden = true;
  if (!el?.offsetParent || !src) return;
  const { nodes, text } = textOf(el), from = align(src, text)[[...src].slice(0, at).join('').length];
  const r = from < text.length && rangeIn(nodes, from, from + 1)?.getBoundingClientRect();
  if (!r) return;
  hint.textContent = short;
  hint.hidden = false; // hidden before: the animation begins again
  const under = r.bottom + hint.offsetHeight + 4 <= innerHeight;
  Object.assign(hint.style, { left: Math.min(r.left, document.documentElement.clientWidth - hint.offsetWidth - 8) + scrollX + 'px', top: (under ? r.bottom : r.top - hint.offsetHeight) + scrollY + 'px' });
}
function drawSelection() {
  if (!window.Highlight || !CSS.highlights) return;
  const ranges = [];
  if (marks.selection && selection) for (const [n, a, z] of selected(selection, source)) {
    const el = doc.children[n - 1];
    if (!el) continue;
    const { nodes, text } = textOf(el), map = align(source[n - 1], text), from = map[a], to = Math.max(map[z], Math.min(from + 1, text.length));
    const range = to > from && rangeIn(nodes, from, to);
    if (range) ranges.push(range);
  }
  if (ranges.length) CSS.highlights.set('jot-selection', new Highlight(...ranges)); else CSS.highlights.delete('jot-selection');
}
new ResizeObserver(drawCaret).observe(doc); // verses opened, the text size changed

/* the outline beside the note: headings and points. Vim says whether it is shown, and moves when one is clicked */
let entries = [], wpm = {};
// the points closed in it, by their text, since lines move; Vim's folds are not changed
const shut = new Set();
const depthOf = (el) => (el.matches('.h') ? /cm-ol(\d)/.exec(el.className)[1] / 10 : +el.style.getPropertyValue('--in'));
/** Hides what is under a closed point, and says so on the points that have something under them */
function closeToc() {
  let under = Infinity;
  entries.forEach((e, i) => {
    e.li.hidden = e.depth > under;
    if (!e.li.hidden) under = shut.has(e.key) && e.tw ? e.depth : Infinity;
    e.tw?.setAttribute('aria-expanded', !shut.has(e.key));
  });
  const all = $('#tocAll'), some = entries.some((e) => e.tw && shut.has(e.key));
  all.hidden = !entries.some((e) => e.tw);
  all.textContent = some ? '+' : '−';
  all.title = some ? 'Open all points' : 'Close all points';
  all.setAttribute('aria-label', all.title);
}
function drawToc() {
  const nav = $('#toc');
  if (nav.hidden) return;
  entries = [...doc.children].flatMap((el, i) => (el.matches('.h, .pt:not(.li), .q') ? [{ el, line: i + 1, depth: depthOf(el) }] : []));
  const top = Math.min(...entries.map(({ el }) => +el.style.getPropertyValue('--in')), 1);
  $('#toc ol').replaceChildren(...entries.map((entry, i) => {
    const { el, line } = entry;
    const li = document.createElement('li'), b = document.createElement('button'), text = el.cloneNode(true);
    text.querySelectorAll('.vs, .st, .pdf, sup').forEach((x) => x.remove());
    const mk = text.querySelector(':scope > .mk');
    mk?.remove();
    b.type = 'button'; b.dataset.line = line; b.className = el.className.replace(/\b(ln|cur|cm-ref)\b/g, '').trim();
    li.style.setProperty('--in', +el.style.getPropertyValue('--in') - top);
    b.innerHTML = '<i></i><span></span>';
    b.firstChild.textContent = mk?.textContent || ''; b.children[1].textContent = b.title = text.textContent.trim();
    if (wpm[line]) {
      const n = document.createElement('small');
      n.textContent = wpm[line]; n.title = wpm[line] + ' words a minute';
      b.append(n);
    }
    if (entries[i + 1]?.depth > entry.depth) {
      const tw = document.createElement('button');
      tw.type = 'button'; tw.className = 'tw'; tw.setAttribute('aria-label', 'What is under ' + b.title);
      li.append(tw); entry.tw = tw;
    }
    li.append(b);
    Object.assign(entry, { li, b, key: b.children[0].textContent + ' ' + b.title });
    return li;
  }));
  if (!entries.length) $('#toc ol').innerHTML = '<li class="none">No headings or points yet</li>';
  closeToc();
  markToc();
}
function markToc() {
  if ($('#toc').hidden) return;
  const line = [...doc.children].indexOf(current) + 1;
  // in a closed point, that one
  const at = entries.findLastIndex((e) => e.line <= line && !e.li.hidden);
  $('#toc .on')?.classList.remove('on');
  const b = entries[at]?.b;
  if (!b) return;
  b.classList.add('on');
  const box = $('#toc ol'), y = b.parentNode.offsetTop;
  if (y < box.scrollTop + 20 || y + b.offsetHeight > box.scrollTop + box.clientHeight - 20) box.scrollTop = y - box.clientHeight * .4;
}
/* the Mac app: a click in the text moves Vim's cursor there, and a double-click also starts typing.
   The keys go to Vim, which then shows its cursor here until it moves to another line */
const app = window.webkit?.messageHandlers?.preview;
let still = 0, first = null;
/** {line, column} under the pointer. on: the character there; otherwise the nearest gap between two */
function placeAt(e, on) {
  let el = e.target.closest('.ln');
  if (!el) { // below the note: its end
    el = e.target.closest('#doc, body, html') && [...doc.children].findLast((x) => x.offsetParent);
    if (!el || e.clientY < el.getBoundingClientRect().bottom) return null;
    return { line: [...doc.children].indexOf(el) + 1, column: [...source[[...doc.children].indexOf(el)]].length };
  }
  const line = [...doc.children].indexOf(el) + 1, src = source[line - 1] ?? '', { nodes, text } = textOf(el);
  const hit = document.caretRangeFromPoint(e.clientX, e.clientY), n = nodes.indexOf(hit?.startContainer);
  let at = n < 0 ? text.length : nodes.slice(0, n).reduce((sum, x) => sum + x.length, hit.startOffset);
  const before = on && at && rangeIn(nodes, at - 1, at)?.getBoundingClientRect();
  if (before && e.clientX < before.right && e.clientX >= before.left && e.clientY >= before.top && e.clientY <= before.bottom) at--;
  return { line, column: unalign(src, text, at) };
}
const goTo = ({ line, column: at }, typing) => {
  still = line;
  tell(`/goto?line=${line}&column=${at}${typing ? '&insert=1' : ''}`);
  app.postMessage('focus');
};
if (app) document.addEventListener('click', (e) => {
  if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !e.target.closest('#doc, body, html')) return;
  if (e.target.closest('a, button, input, summary, .cm-ref, .vs, .st, .pdf, #reading, #toc, #study, #pop')) { first = null; return; }
  if (e.detail === 1) {
    first = null;
    if (!getSelection().isCollapsed) return; // text was selected, to copy it
    const to = placeAt(e, !insert);
    if (to) { first = placeAt(e, false); goTo(to, false); }
  } else if (e.detail === 2 && first) {
    getSelection().removeAllRanges(); // the word that a double-click selects
    goTo(first, true);
  }
});
// a page of a PDF was made larger: the keys go on to Vim
doc.addEventListener('click', (e) => { if (e.target.closest('.pdf')) app?.postMessage('focus'); });
const toLink = (e) => {
  const a = e.target.closest?.('a[data-to]');
  if (!a || e.type === 'keydown' && e.key !== 'Enter') return;
  e.preventDefault(); e.stopImmediatePropagation();
  tell('/link?to=' + encodeURIComponent(a.dataset.to));
};
document.addEventListener('click', toLink, true);
document.addEventListener('keydown', toLink, true);
setWeb(async (ref) => {
  const r = await fetch('/verses?ref=' + encodeURIComponent(ref.display), { method: 'POST', headers: { 'x-jot': '1' } }).then((a) => a.json(), () => ({ error: 'jot is not running any more' }));
  if (r.error) throw new Error(r.error);
  return r;
});
/** The line of the note at a place in the window, for a file that is dropped there (app/jot.swift); 0: none */
window.lineAt = (x, y) => [...doc.children].indexOf(document.elementFromPoint(x, y)?.closest('.ln')) + 1;
const tell = (path) => fetch(path, { method: 'POST', headers: { 'x-jot': '1' } }).catch(() => {});
window.toggleOutline = () => tell('/toc'); // the Mac app's button and menu
$('#toc').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.matches('.tw, #tocAll')) {
    if (b.id) {
      if (shut.size && entries.some((x) => x.tw && shut.has(x.key))) shut.clear(); else entries.forEach((x) => { if (x.tw && x.depth >= 1) shut.add(x.key); });
    } else {
      const { key } = entries.find((x) => x.tw === b);
      if (!shut.delete(key)) shut.add(key);
    }
    closeToc(); markToc();
  } else if (b.dataset.line) tell('/goto?line=' + b.dataset.line); else toggleOutline();
  window.webkit?.messageHandlers?.preview?.postMessage('focus'); // the keys go on to Vim
});

function follow(line) {
  let el = doc.children[line - 1];
  if (document.body.classList.contains('outline-only')) {
    while (el && !el.matches('.h, .pt, .sr')) el = el.previousElementSibling;
    el ||= doc.querySelector('.h, .pt, .sr');
    if (el !== doc.children[line - 1]) {
      line = [...doc.children].indexOf(el) + 1;
      column = 0;
    }
  }
  if (!el) return;
  // a click is on a line in view: the page stays as it is until the cursor leaves it or something is typed
  if (line !== still) still = 0;
  if (el !== current) { current?.classList.remove('cur'); el.classList.add('cur'); current = el; }
  markToc();
  if (still) return;
  const r = el.getBoundingClientRect(), h = innerHeight;
  const bottom = el.querySelector('.vs, .st, .pdf')?.getBoundingClientRect().top ?? r.bottom;
  if (bottom - r.top > h * 0.6) {
    const row = cursorRow(el, source[line - 1]);
    if (row) {
      if (row.top < h * 0.12 || row.bottom > h * 0.85)
        scrollBy({ top: row.top - h * 0.45, behavior: 'instant' });
      return;
    }
  }
  if (r.top >= h * 0.15 && bottom <= h * 0.8 && line > 1) return;
  const top = line === 1 ? 0 : Math.max(0, scrollY + r.top - h * 0.4);
  // glide along while moving line by line, but go straight there with gg, G or a search
  scrollTo({ top, behavior: Math.abs(top - scrollY) > h * 0.6 ? 'instant' : 'smooth' });
}

let theme = {}, size, margin;
function refresh() {
  options(theme);
  const style = getComputedStyle(doc);
  $('#size').value = parseFloat(style.fontSize);
  $('#margin').value = margin ?? Math.round(100 * (doc.getBoundingClientRect().left - parseFloat(getComputedStyle(document.body).paddingLeft) + parseFloat(style.paddingLeft)) / innerWidth);
  $('output[for=size]').value = $('#size').value + ' px';
  $('output[for=margin]').value = $('#margin').value + '%';
  if (current) follow([...doc.children].indexOf(current) + 1);
  drawCaret();
}
$('#size').oninput = (e) => { size = e.target.valueAsNumber; refresh(); };
$('#margin').oninput = (e) => { margin = e.target.valueAsNumber; refresh(); };
$('#reading button').onclick = () => { size = margin = undefined; refresh(); };
/** gz in Vim: the same settings from the keyboard */
function adjust(o) {
  if (o.open !== undefined) $('#reading').open = !!o.open;
  for (const id of ['size', 'margin']) if (o[id]) { $('#' + id).value = $('#' + id).valueAsNumber + o[id]; $('#' + id).oninput({ target: $('#' + id) }); }
  if (o.reset) $('#reading button').onclick();
}
window.addEventListener('resize', refresh);

function options(o) {
  const root = document.documentElement;
  root.removeAttribute('style'); // whatever the theme before this one set
  root.dataset.theme = o.theme || 'dark';
  for (const [k, v] of Object.entries(o.colors || {})) if (CSS.supports('color', v)) root.style.setProperty(k, v);
  if (o.font) root.style.setProperty('--font', `${JSON.stringify(String(o.font))}, serif`);
  if (size || o.size) root.style.setProperty('--size', parseFloat(size || o.size) + 'px');
  if (o.margin) root.style.setProperty('--margin', parseFloat(o.margin) + 'px');
  if (o.width) root.style.setProperty('--w', parseFloat(o.width) + 'ch');
  if (margin !== undefined) {
    root.style.setProperty('--margin', margin + 'vw');
    root.style.setProperty('--w', '100vw');
  }
  if (o.spacing) root.style.setProperty('--lh', parseFloat(o.spacing));
  // the Mac app gives its title bar the color of the page
  const swatch = document.createElement('i');
  swatch.style.color = 'var(--bg)';
  document.body.append(swatch);
  window.webkit?.messageHandlers?.preview?.postMessage({ page: getComputedStyle(swatch).color });
  swatch.remove();
}

const es = new EventSource('/events');
es.onopen = () => { $('#off').hidden = true; };
es.onerror = () => { $('#off').hidden = false; };
es.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.opts) { theme = m.opts; refresh(); }
  if (m.title !== undefined) document.title = m.title || 'jot';
  if (m.lines) { if (m.insert) rest(); still = 0; draw(m.lines); }
  if (m.study) study = m.study;
  if (m.toc !== undefined) { $('#toc').hidden = !m.toc; document.body.classList.toggle('toc', !!m.toc); refresh(); }
  if (m.lines || m.study) drawStudy();
  if (m.wpm) wpm = m.wpm;
  if (m.lines || m.toc || m.wpm) drawToc();
  if (m.outlineOnly !== undefined) document.body.classList.toggle('outline-only', !!m.outlineOnly);
  if (m.folds) fold(m.folds);
  if (m.line) { column = m.column ?? 0; follow(m.line); column = m.column ?? 0; }
  if (m.marks) marks = m.marks;
  if (m.insert !== undefined) insert = !!m.insert;
  if (m.sel !== undefined) selection = m.sel || null;
  if (m.line) cursorLine = m.away ? 0 : m.line; // away: in the study note, which is not shown itself
  drawCaret(); drawSelection();
  if (m.hint) showHint(m.hint);
  if (m.adjust) adjust(m.adjust);
  if (m.bible) toggleVerses(m.bible);
};

/* gb: every verse of a point, written out under it; gB: of all points */
const refsOf = (el) => [...el.querySelectorAll('.cm-ref')].filter((r) => !r.closest('.st')).map((r) => parseQuery(r.dataset.ref || r.textContent)).filter(Boolean);
async function openVerses(el) {
  const refs = refsOf(el);
  if (!refs.length || el.querySelector('.vs')) return;
  const box = document.createElement('div');
  box.className = 'vs';
  el.insertBefore(box, el.querySelector('.st'));
  const seen = new Set();
  const parts = await Promise.all(refs.map((ref) => fetchVerses(ref, { translation: 'kjv' }).catch((e) => ({ error: `${ref.display}: ${e.message || e}`, verses: [] }))));
  box.innerHTML = parts.map((r) => (r.error ? `<p class="v-err">${escHtml(r.error)}</p>` : '') + r.verses.filter((v) => !seen.has(v.ref) && seen.add(v.ref))
    .map((v) => `<p><b>${escHtml(v.ref)}${r.version === 'RcV' ? '' : ' ' + escHtml(r.version)}</b> ${escHtml(v.text).replace(/ \/ /g, '<br>')}</p>`).join('')).join('');
}
async function toggleVerses(line) {
  hide();
  if (line === 'all') {
    const open = doc.querySelectorAll('.vs');
    if (open.length) open.forEach((v) => v.remove()); else await Promise.all([...doc.children].map(openVerses));
    if (current) follow([...doc.children].indexOf(current) + 1);
    return;
  }
  // from a note under a point, the point
  let el = doc.children[line - 1];
  while (el && !refsOf(el).length && !el.querySelector('.vs') && !/cm-ol1\d/.test(el.className + el.innerHTML)) el = el.previousElementSibling;
  if (!el) return;
  const box = el.querySelector('.vs');
  if (box) { box.remove(); return; }
  await openVerses(el);
  const r = el.getBoundingClientRect();
  const room = r.top - innerHeight * 0.17; // not so high that follow() brings it back down
  if (r.bottom > innerHeight - 20 && room > 0) scrollBy({ top: Math.min(r.bottom - innerHeight + 40, room), behavior: 'smooth' });
}

/* verses: hover or click a reference */
const pop = $('#pop');
let want = null, timer;
/* While you type, the text moves under a mouse that lies still, so nothing opens or closes until the mouse is moved */
let mouse = [0, 0], resting = null;
function rest() { clearTimeout(timer); resting ||= mouse; }
document.addEventListener('mousemove', (e) => {
  mouse = [e.screenX, e.screenY]; // the page also gets this event when only the text moved
  if (resting && Math.hypot(mouse[0] - resting[0], mouse[1] - resting[1]) > 3) { resting = null; hover(e); }
});
async function showVerses(el) {
  const ref = parseQuery(el.dataset.ref || el.textContent);
  if (!ref) return;
  want = el;
  const head = `<div class="v-head">${escHtml(ref.display)}</div>`;
  const place = (html) => {
    if (want !== el) return;
    pop.innerHTML = `<div class="v-body">${html}</div>`;
    pop.hidden = false;
    placeCard(pop, el.getBoundingClientRect());
  };
  place(head + '<div class="v-load">loading…</div>');
  try {
    const v = await fetchVerses(ref, { translation: 'kjv' });
    place(versesHtml(ref, v));
  } catch (e) {
    place(head + `<div class="v-err">${escHtml(e.message || String(e))}</div>`);
  }
}
function hide() { want = null; pop.hidden = true; }
function hover(e) {
  if (resting) return;
  clearTimeout(timer);
  const el = e.target.closest?.('.cm-ref');
  if (el) { if (el !== want) timer = setTimeout(showVerses, 200, el); }
  else if (want && !e.target.closest?.('#pop')) timer = setTimeout(hide, 250);
}
document.addEventListener('mouseover', hover);
document.addEventListener('click', (e) => { const el = e.target.closest('.cm-ref'); if (el) showVerses(el); else if (!e.target.closest('#pop')) hide(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });

document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#reading')) $('#reading').open = false;
});
$('#reading').addEventListener('toggle', () => {
  $('#reading summary').textContent = $('#reading').open ? 'Reading settings' : 'Aa';
  if ($('#reading').open) fetch('/storage').then((r) => r.json()).then((s) => { $('#room').innerHTML = storageHtml(s); }, () => {});
});
