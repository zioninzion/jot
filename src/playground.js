// "Try it yourself" in the tutorial: a small jot, with real Vim keys, the real numbering and
// the real preview, over made-up notes that are kept only in memory. Lists and prompts follow
// vim/plugin/jot.vim; change them together.
import { EditorState, Prec, Transaction } from '@codemirror/state';
import { EditorView, ViewPlugin, drawSelection, keymap } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
import { codeFolding, foldedRanges, foldCode, unfoldCode, toggleFold, unfoldAll } from '@codemirror/language';
import { vim, Vim, getCM } from '@replit/codemirror-vim';
import { showState } from './vimstate.js';
import { outlineFold, foldPoints, foldNotes, parseOutline } from './outline.js';
import { render, escHtml } from './render.js';
import { versesHtml } from './verses.js';
import { studyInto, looseHtml } from './studyview.js';
import { points, places, blocks, overlay, resolve, linkText, studyOf, messageOf, isStudy, MARKER, SPEAKER, READING } from './study.js';
import { noteRefs, rangesOf, parseQuery, tidyRefs, fetchVerses, searchVerseText } from './bible.js';
import { rank } from './rank.js';
import { noteDoc } from '../note-search.mjs';
import * as edit from './edit.js';
import { VERSES, HYMNS, SPEAKERS, QUOTES, COPIED, NOTES, THEMES, COLORS, SIZES, PLAY } from './practice.js';

const $ = (s) => document.querySelector(s);
const FIND = /^\s*find:/i, HYMN = /^\s*hymns?:/i;
const NAMES = { Escape: 'Esc', ' ': 'Space', ArrowDown: '↓', ArrowUp: '↑' };
const keyName = (e) => (e.ctrlKey ? 'Ctrl-' + (e.key === '6' ? '^' : e.key.toUpperCase()) : e.key === 'Tab' && e.shiftKey ? 'Shift-Tab' : NAMES[e.key] || e.key);

let view, onUse = () => {}, used = () => {};
let files, cur, alt, trash, speakers, themes, theme, trying, copied, ideas;
let opened = new Set(), outlineOnly = false, hints = true, keyBuffer = '', overlayOpen = null, jobs = 0;

/* ── what is on the screen ── */
let msgTimer;
function say(text) {
  $('#say').textContent = text;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { $('#say').textContent = ''; }, 6000);
}
const cm = () => getCM(view);
const inserting = () => !!cm()?.state.vim?.insertMode;
const typing = (keys) => { for (const k of keys) Vim.handleKey(cm(), k, 'user'); };
const now = (d = new Date()) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${clock(d)}`;
const clock = (d = new Date()) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
const textOf = (path) => (path === cur ? view.state : files.get(path)?.state)?.doc.toString() ?? '';
const linesOf = (path = cur) => textOf(path).split('\n');
const lineNo = () => view.state.doc.lineAt(view.state.selection.main.head).number;
const title = (path) => edit.titleOf(path, textOf(path)).title;
const isTheme = () => cur.endsWith('.theme');

function draw() {
  if (!view || !cur) return;
  if (isTheme()) readTheme();
  const at = isTheme() ? alt : messageOf(cur), path = files.has(at) ? at : cur;
  const lines = linesOf(path), doc = $('#doc'), refs = noteRefs(lines);
  doc.replaceChildren(...render(lines).map((b, i) => {
    const el = document.createElement('div');
    el.className = 'ln ' + b.cls + (path === cur && i + 1 === lineNo() ? ' cur' : '');
    el.style.setProperty('--in', b.indent);
    el.innerHTML = b.html;
    if (opened.has(lines[i].trim())) for (const ref of refs[i]) showVerses(el, ref);
    return el;
  }));
  const study = overlay(lines, files.has(studyOf(path)) && path !== studyOf(path) ? linesOf(studyOf(path)) : null);
  studyInto(doc, study);
  const loose = study.items.length || study.open.length || study.lost.length, box = $('#study');
  box.hidden = !loose;
  if (loose) {
    box.innerHTML = `<button type="button">${$('#page').classList.contains('nostudy') ? 'Show' : 'Hide'} study</button><div class="lists">${looseHtml(study)}</div>`;
  }
  if (path === cur) {
    const folds = [], hidden = new Set();
    foldedRanges(view.state).between(0, view.state.doc.length, (a, z) => { folds.push([view.state.doc.lineAt(a).number, view.state.doc.lineAt(z).number]); });
    for (const [a, z] of folds) {
      if (!hidden.has(a) && doc.children[a - 1]) doc.children[a - 1].dataset.fold = `⋯ ${z - a} line${z - a === 1 ? '' : 's'}`;
      for (let n = a + 1; n <= z; n++) { hidden.add(n); if (doc.children[n - 1]) doc.children[n - 1].hidden = true; }
    }
  }
  $('#page').classList.toggle('outline-only', outlineOnly);
  const here = doc.querySelector('.cur'), page = $('#page');
  if (here && !here.hidden) {
    const a = here.getBoundingClientRect(), b = page.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) page.scrollTop += a.top - b.top - b.height / 3;
  }
  status();
}

async function showVerses(el, ref) {
  const box = document.createElement('div');
  box.className = 'vs';
  el.append(box);
  try { box.innerHTML = (await verses(ref)).verses.map((v) => `<p><b>${escHtml(v.ref)}</b>${escHtml(v.text)}</p>`).join(''); }
  catch (e) { box.textContent = e.message; }
}

function status() {
  if (!cur) return;
  $('#file').textContent = (isTheme() ? 'theme: ' : '') + cur.replace(/\.(md|theme)$/, '').replace('.themes/', '');
  $('#hintline').hidden = !hints;
  $('#hintline').textContent = isTheme() ? 'type a new value · Enter choose one · u undo · :theme all themes · :q done'
    : isStudy(cur) ? (inserting() ? '^J next question  ^A answered at…  ^L verse  Esc done' : 'g? keys  go to the outline  ga answered at…  gA study note  ^J question  gy share')
    : inserting() ? 'Enter next point  Tab deeper  ^L verse  ^F note  ^T time  ^Q quote  Esc done'
    : 'g? keys  gd date  gs speaker  gh hymn  gn note  K verse  Q quote  gl notes';
}

/* ── notes, in memory ── */
let insert = false, fresh = false, lastChange = 0;
const vimWatch = ViewPlugin.fromClass(class {
  constructor(v) {
    queueMicrotask(() => {
      const c = getCM(v);
      if (!c || c.jotWatched) return;
      c.jotWatched = true;
      c.on('vim-mode-change', (e) => {
        const on = e.mode === 'insert' || e.mode === 'replace';
        if (on && !insert) fresh = Date.now() - lastChange > 30;
        insert = on;
        status();
      });
      // a finished command, such as gd, 2dd or ciw, ticks its row in the guide
      c.on('inputEvent', ({ type, key: k }) => { if (type === 'handleKey' && k && !c.state.vim?.insertMode) keyBuffer += k.replace(/^<C-(.)>$/, (_, x) => ` Ctrl-${x.toUpperCase()}`).replace(/^<Esc>$/, ' Esc').replace(/^<CR>$/, ' Enter'); });
      c.on('vim-command-done', () => {
        const keys = keyBuffer.trim();
        keyBuffer = '';
        if (!keys) return;
        used(keys);
        if (/^\d+G$/.test(keys)) used('5G');
        used(keys.replace(/^(?:"\w)?[1-9]\d*/, ''));
      });
    });
  }
});

/** The keys that jot adds while typing, and those Vim would not hand on */
function onKey(e, v) {
  if (e.metaKey || e.altKey || e.isComposing) return false;
  const key = keyName(e), typed = inserting();
  if (['Shift', 'Control', 'CapsLock'].includes(key)) return false;
  const take = () => { used(key); e.preventDefault(); return true; };
  if (key === 'Ctrl-^') { take(); if (alt && files.has(alt)) open(alt); else say('no other note yet'); return true; }
  if (key === 'Ctrl-L') { take(); lookHere(); return true; }
  if (key === 'Ctrl-J') {
    take();
    if (!typed) typing('A');
    isStudy(cur) ? nextQuestion() : apply(edit.next(here())) || put('\n');
    return true;
  }
  if (!typed) {
    if (key === 'Enter' && isTheme()) { take(); themeValue(); return true; }
    if (/^(Arrow(Left|Right)|[↑↓]|Tab|Shift-Tab)$/.test(key)) used(key);
    return false;
  }
  if (key === 'Esc') used(key);
  if (isTheme()) return false;
  if (key === 'Enter') {
    take();
    const s = here(), row = v.state.doc.lineAt(s.at);
    if (isStudy(cur)) {
      const under = /^\s*Q\d+[:.]/.test(row.text) && /^\s*→/.test(row.text.slice(s.at - row.from));
      if (under) v.dispatch({ selection: { anchor: row.to } });
      return put('\n');
    }
    if (new RegExp(MARKER.source + '\\s*$').test(row.text)) used('Enter twice');
    return apply(edit.enter(s));
  }
  if (key === 'Tab') { take(); return apply(edit.shift(here(), true)) || (onEmptyPoint() ? true : put('    ')); }
  if (key === 'Shift-Tab') { take(); apply(edit.shift(here(), false)); return true; }
  if (key === 'Ctrl-D') {
    take();
    const under = points(linesOf()).some((p) => p.line < lineNo());
    if ((under || /^\s*< /.test(row().text)) && apply(edit.margin(here()))) return true;
    const r = row(), n = Math.min(4, /^ */.exec(r.text)[0].length);
    if (n) v.dispatch({ changes: { from: r.from, to: r.from + n } });
    return true;
  }
  if (key === 'Ctrl-F') { take(); note(); return true; }
  if (key === 'Ctrl-T') { take(); return put(now()); }
  if (key === 'Ctrl-Q') { take(); quote(''); return true; }
  if (key === 'Ctrl-A') { take(); ask(); return true; }
  return false;
}

const extensions = [
  Prec.highest(EditorView.domEventHandlers({ keydown: onKey })),
  vim({ status: true }),
  // one insert session is one step of undo, as in Vim
  history({ minDepth: 500, newGroupDelay: 1e9, joinToEvent: () => { if (fresh) { fresh = false; return false; } return insert; } }),
  EditorState.transactionExtender.of((tr) => (!tr.docChanged && (insert || Date.now() - lastChange < 30) ? { annotations: Transaction.addToHistory.of(false) } : null)),
  vimWatch,
  drawSelection({ cursorBlinkRate: 0 }),
  EditorView.lineWrapping,
  codeFolding(),
  outlineFold,
  keymap.of([...historyKeymap, ...defaultKeymap]),
  EditorView.contentAttributes.of({ 'aria-label': 'Practice note', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false' }),
  EditorView.updateListener.of((u) => {
    if (u.docChanged) {
      fresh = false; lastChange = Date.now();
      files.get(cur).time = lastChange;
      if (/\S\^\d/.test(row().text)) used('^1');
    }
    if (u.docChanged || u.selectionSet || u.transactions.length) queueMicrotask(draw);
  }),
];
const fileOf = (text, at = 0) => ({ time: Date.now(), versions: [], state: EditorState.create({ doc: text, extensions, selection: { anchor: Math.min(at, text.length) } }) });

function open(path, line) {
  if (inserting()) typing(['<Esc>']);
  if (cur && files.has(cur)) { files.get(cur).state = view.state; if (path !== cur) alt = cur; }
  cur = path;
  opened = new Set();
  showState(view, files.get(path).state);
  insert = false; keyBuffer = '';
  if (line) goLine(line);
  draw();
  focus();
}
const goLine = (n) => { const l = view.state.doc.line(Math.min(n, view.state.doc.lines)); view.dispatch({ selection: { anchor: l.from }, scrollIntoView: true }); };
function create(path, text) { files.set(path, fileOf(text, text.length)); }
/** An earlier version for h in the notes list, whenever a note is left or saved */
function version(path = cur) {
  const f = files.get(path), text = textOf(path);
  if (f && !isTheme() && f.versions[0]?.text !== text) f.versions.unshift({ text, when: now() });
}

/* ── editing ── */
const here = () => ({ text: view.state.doc.toString(), at: view.state.selection.main.head });
const row = () => view.state.doc.lineAt(view.state.selection.main.head);
const onEmptyPoint = () => new RegExp(MARKER.source + '\\s*$').test(row().text);
function apply(r) {
  if (!r) return false;
  const old = view.state.doc.toString();
  let a = 0, z = 0;
  while (a < old.length && a < r.text.length && old[a] === r.text[a]) a++;
  while (z < old.length - a && z < r.text.length - a && old.at(-1 - z) === r.text.at(-1 - z)) z++;
  view.dispatch({ changes: { from: a, to: old.length - z, insert: r.text.slice(a, r.text.length - z) }, selection: { anchor: r.at }, scrollIntoView: true });
  return true;
}
const put = (text) => { view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true }); return true; };
const setLine = (n, text) => { const l = view.state.doc.line(n); view.dispatch({ changes: { from: l.from, to: l.to, insert: text } }); };
const toEnd = (n) => view.dispatch({ selection: { anchor: view.state.doc.line(n).to } });

function insertQuote(lines, only) {
  const indent = /^\s*/.exec(row().text)[0], out = lines.map((l) => `${indent}> ${l}`);
  if (out.length) apply(edit.insertBelow(here(), out, only ? row().text.trim() : undefined));
}

function note() {
  const s = here(), r = edit.note(s);
  if (!r) return say('put the cursor on a word first');
  apply(r);
  if (r.text !== s.text && !inserting()) typing('A');
}

/* ── lists, prompts and pages that cover the note ── */
function cover(name, el, onkey) {
  closeCover();
  const box = $('#over');
  box.replaceChildren(el);
  box.hidden = false;
  box.setAttribute('aria-label', name);
  overlayOpen = onkey;
  (el.querySelector('input') || box).focus({ preventScroll: true });
}
function closeCover() { overlayOpen = null; $('#over').hidden = true; $('#over').replaceChildren(); }
const back = () => { closeCover(); focus(); };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** items: {label, text: [first line, more…], on, mark, ref, note}. keys: extra keys -> fn(item, items) */
function pick(name, items, { done, keys = {}, at = 0, move, cancel, tick, multi = true, leader }) {
  const box = el('div', 'pick'), head = el('div', 'pick-head', name), list = el('div', 'pick-list'), detail = el('div', 'pick-detail');
  box.append(head, list, detail);
  const show = () => {
    list.replaceChildren(...items.map((it, i) => {
      const r = el('div', i === at ? 'sel' : '', (multi || it.on ? (it.on ? '[x] ' : '[ ] ') : '') + it.label + it.text[0]);
      r.onclick = () => { if (at === i) press('Enter'); else { at = i; show(); move?.(items[at]); } };
      return r;
    }));
    detail.replaceChildren(...items[at].text.map((t) => el('div', '', t || ' ')));
    list.children[at].scrollIntoView({ block: 'nearest' });
  };
  function press(key) {
    used(key);
    if (leader) used(`${leader} then ${key}`);
    if (key === 'Esc' || key === 'q' || key === 'Ctrl-C') { back(); cancel?.(); }
    else if (key === 'Enter') {
      if (multi && !items.some((i) => i.on && i.note !== false) && items[at].note !== false) items[at].on = true;
      const chosen = multi ? items.filter((i) => i.on) : items[at];
      back(); done(chosen);
    } else if (['j', '↓', 'Ctrl-N'].includes(key)) { at = Math.min(at + 1, items.length - 1); show(); move?.(items[at]); }
    else if (['k', '↑', 'Ctrl-P'].includes(key)) { at = Math.max(at - 1, 0); show(); move?.(items[at]); }
    else if (key === 'Ctrl-D' || key === 'Ctrl-U') detail.scrollTop += key === 'Ctrl-D' ? 60 : -60;
    else if (key === 'Space' && (multi || tick)) { items[at].on = !items[at].on; if (tick) at = Math.min(at + 1, items.length - 1); show(); }
    else if (/^[1-9]$/.test(key) && multi) {
      used('1');
      const i = items.findIndex((x) => x.mark === key && x.ref === items[at].ref);
      if (i >= 0) { items[i].on = !items[i].on; at = i; show(); }
    } else if (keys[key]) { back(); keys[key](items[at], items.filter((i) => i.on)); }
    else say(`${key} does nothing in this list`);
  }
  cover(name, box, press);
  show();
  move?.(items[at]);
}

function prompt(label, done, { value = '', complete = [], cancel } = {}) {
  const box = el('label', 'ask', label), input = el('input');
  input.value = value; input.autocomplete = 'off'; input.spellcheck = false;
  box.append(input);
  cover(label, box, (key, e) => {
    if (key === 'Enter') { const v = input.value.trim(); used(key); back(); done(v); }
    else if (key === 'Esc' || key === 'Ctrl-C') { used('Esc'); back(); cancel?.(); }
    else if (key === 'Tab') { used(key); const hit = complete.find((c) => c.toLowerCase().includes(input.value.toLowerCase())); if (hit) input.value = hit; }
    else return false;
    e.preventDefault();
    return true;
  });
}
const sure = (question, yes, no) => prompt(question + ' (y/n)', (v) => (/^y/i.test(v) ? yes() : no()), { cancel: no });

function page(name, html, again) {
  const box = el('div', 'sheet'), body = el('div', 'live');
  body.innerHTML = html;
  box.append(el('div', 'pick-head', `${name} · j k scroll · Esc close`), body);
  cover(name, box, (key) => {
    used(key);
    const by = { j: 24, '↓': 24, k: -24, '↑': -24, 'Ctrl-D': 160, Space: 160, 'Ctrl-U': -160 }[key];
    if (by) body.scrollTop += by; else { back(); again?.(); }
  });
}

/* ── verses ── */
const known = 'The practice Bible holds only ' + VERSES.join(', ');
async function verses(ref) {
  // look here first: a book that is missing would otherwise be looked up on the web
  const have = VERSES.some((v) => v.startsWith(ref.abbr + ' ') && rangesOf(ref).some(([a, z]) => { const [c, n] = v.slice(ref.abbr.length + 1).split(':'); return c * 1000 + +n >= a && c * 1000 + +n <= z; }));
  if (!have) throw new Error(known);
  return { ...await fetchVerses(ref, {}), version: 'KJV, practice', copyright: '' };
}
function refHere() {
  const l = row(), at = view.state.selection.main.head - l.from, refs = noteRefs(linesOf())[l.number - 1];
  const far = (r) => (at < r.from ? r.from - at : at > r.to ? at - r.to : 0);
  return refs.sort((a, b) => far(a) - far(b))[0];
}
async function look(ref, only) {
  let r;
  const job = ++jobs, from = cur;
  try { r = await verses(ref); } catch (e) { return say(e.message); }
  if (job !== jobs || from !== cur || overlayOpen) return;
  const items = r.verses.flatMap((v) => [
    { on: true, note: false, ref: v.ref, label: v.ref.replace(/^.* /, '') + ' ', text: [v.text], out: [`${v.ref} ${v.text}`] },
    ...(v.notes || []).map(([mark, word, paras]) => ({ on: false, ref: v.ref, mark, label: `    ${mark} ${word}: `, text: paras, out: [`${v.ref}, note ${mark} (${word}): ${paras[0]}`, ...paras.slice(1)] })),
  ]);
  pick(`${ref.display} · Space or 1-9 pick · Enter insert · Esc cancel`, items, { done: (on) => insertQuote(on.flatMap((i) => i.out), only) });
}
function lookHere() {
  const l = row().text;
  if (SPEAKER.test(l)) return speaker('');
  if (HYMN.test(l)) return hymnHere();
  if (READING.test(l) && !l.replace(READING, '').trim()) return reading('');
  if (FIND.test(l)) return say('jot would now search ministrybooks.org for this. Copy the paragraph there, then press gQ here.');
  const ref = refHere();
  if (!ref) return say('no verse reference on this line (try writing Eph 1:7)');
  const bare = l.trim();
  look(ref, bare.length === ref.to - ref.from);
}
async function verseCommand(q) {
  const ref = parseQuery(q);
  if (ref) return look(ref, false);
  const r = await searchVerseText(q);
  if (!r.verses) return say(`${r.error}. ${known}`);
  pick('Verses · Space picks several · Enter inserts · Esc cancels', r.verses.map((v) => ({ label: v.ref + ' ', text: [v.text], out: [`${v.ref} ${v.text}`] })),
    { done: (on) => insertQuote(on.flatMap((i) => i.out)) });
}
function toggleVerses(all) {
  if (isStudy(cur)) return say('gb works in the message note (go)');
  const lines = linesOf(), refs = noteRefs(lines);
  if (all) {
    opened = opened.size ? new Set() : new Set(lines.filter((_, i) => refs[i].length).map((l) => l.trim()));
    if (!refs.some((r) => r.length)) say('no verse references in this note');
  } else {
    let n = lineNo() - 1;
    const starts = points(lines).map((p) => p.line - 1);
    while (n > 0 && !refs[n].length && !starts.includes(n)) n--;
    const l = lines[n].trim();
    if (!refs[n].length) return say('no verse reference in this point');
    opened.has(l) ? opened.delete(l) : opened.add(l);
  }
  draw();
}
function notesHere() {
  const ref = refHere();
  if (!ref) return say('no verse reference here (try Eph 1:7)');
  notesList(ref.display, ref);
}

/* ── quotes ── */
const whoOf = (q) => /^(nee|lee|ls)\b\s*/i.exec(q);
function quote(q) {
  if (!q && FIND.test(row().text)) {
    const [, words, who = ''] = /^(.*?)(?:\s\/\s*(\w+)?.*)?$/.exec(row().text.replace(FIND, '').trim());
    q = `${who} ${words}`.trim();
  }
  if (!q) return prompt('Quote (start with nee, lee or ls to narrow):', (v) => v && quote(v));
  const who = whoOf(q)?.[1].toLowerCase(), words = q.replace(whoOf(q)?.[0] ?? '', '').trim();
  const found = QUOTES.filter((x) => (!who || x.who === who) && words.toLowerCase().split(/\s+/).every((w) => x.text.toLowerCase().includes(w)));
  const items = found.map((x) => ({ label: x.cite + ': ', text: [x.text, `— ${x.cite}`], out: [x.text, `— ${x.cite}`] }));
  const later = (volumes = []) => {
    const where = [...(who ? [who] : []), ...volumes], line = `${/^\s*/.exec(row().text)[0]}Find: ${words}${where.length ? ' / ' + where.join('; ') : ''}`;
    apply(edit.insertBelow(here(), [line], FIND.test(row().text) ? row().text.trim() : undefined));
    say('saved to find later; gf lists them');
  };
  const online = () => say(`jot would now search ministrybooks.org for “${words}”.`);
  const volumes = () => prompt('Volumes (cwwl 1958, cwwn 38, romans):', (v) => pick('Volumes · Space pick · Enter search · l later · Esc', [`Practice volume: ${v || 'all'}`, 'Practice volume two'].map((t) => ({ label: '', text: [t] })), {
    done: online, keys: { l: (it, on) => later((on.length ? on : [it]).map((i) => i.text[0])) },
  }));
  const keys = { o: online, v: volumes, l: () => later() };
  if (!items.length) return pick('0 found · o ministrybooks.org · v by volume · l later · Esc', [{ label: '', note: false, text: ['Nothing found. The practice quotes are about grace, the body and faith.'] }], { done() {}, multi: false, keys });
  pick(`${items.length} found · Space pick · Enter insert · o ministrybooks.org · v by volume · l later · Esc`, items, { keys, done: (on) => insertQuote(on.flatMap((i) => i.out), FIND.test(row().text)) });
}
function quoteAdd(source) {
  const add = (from) => {
    if (!from) return;
    insertQuote([copied, `— ${from}`], FIND.test(row().text));
    if (!QUOTES.some((x) => x.text === copied)) QUOTES.push({ who: '', text: copied, cite: from });
    say('inserted, and kept in the practice quotes');
  };
  source ? add(source) : prompt(`“${copied.slice(0, 40)}…” Source (Tab completes):`, add, { complete: ['Practice book one, chapter 2'] });
}
function finds() {
  const all = notePaths().flatMap((path) => linesOf(path).flatMap((l, i) => (FIND.test(l) ? [{ path, line: i + 1, label: '', text: [l.replace(FIND, '').trim(), '', title(path)] }] : [])));
  if (!all.length) return say('no quotes left to find. Press Q, search, then l to add one.');
  pick(`${all.length} to find · Enter search ministrybooks.org · g only go to the note · Esc`, all, {
    multi: false, done: (f) => { open(f.path, f.line); say('jot would now search ministrybooks.org for this. Then gQ puts the quote here.'); }, keys: { g: (f) => open(f.path, f.line) },
  });
}

/* ── date, speaker, hymns ── */
function date() {
  if (isStudy(cur)) { session(true); nextQuestion(); return; }
  apply(edit.addDate(here(), now())) || say('this note already has its date');
}
function fullName(part) {
  const p = part.toLowerCase();
  return speakers.find((s) => s.toLowerCase() === p) || speakers.find((s) => s.split(' ').map((w) => w[0]).join('').toLowerCase() === p)
    || speakers.find((s) => p.length > 1 && s.toLowerCase().split(' ').some((w) => w.startsWith(p)));
}
function speaker(name, timed) {
  const lines = linesOf(), top = lines.findIndex((l) => SPEAKER.test(l)) + 1;
  let at = 0;
  if (!timed) { for (let n = lineNo(); n > 0 && !at; n--) if (SPEAKER.test(lines[n - 1])) at = n; at ||= top; }
  const old = at ? lines[at - 1].replace(SPEAKER, '').trim() : '', time = /\s*\(\d{1,2}:\d\d[^()]*\)\s*$/.exec(old)?.[0] ?? '';
  const who = old.slice(0, old.length - time.length);
  const finish = (parts, got = []) => {
    if (!parts.length) {
      const full = got.join(', ');
      for (const g of got) speakers = [g, ...speakers.filter((s) => s !== g)];
      if (timed) apply(edit.insertBelow(here(), [`Speaker: ${full} (${clock()})`]));
      else if (at) setLine(at, `Speaker: ${full}${time}`);
      else apply(edit.speaker(here(), full, clock()));
      return;
    }
    const [p, ...rest] = parts, hit = fullName(p);
    if (hit || /\s/.test(p)) return finish(rest, [...got, hit || p]);
    prompt(`Full name for “${p}”:`, (v) => v && finish(rest, [...got, v]));
  };
  const go = (v) => { if (v.startsWith('+')) v = `${who}, ${v.slice(1)}`; finish(v.split(',').map((s) => s.trim()).filter(Boolean)); };
  if (name) return go(name);
  prompt(timed ? 'New speaker from here:' : who ? `Speaker (now ${who}; + adds one):` : `Speaker (name or initials; the practice list has ${speakers.join(', ')}):`, go, { complete: speakers });
}
const hymnTitle = ([n, t]) => `${n} ${t}`;
function hymn(q, fill) {
  if (!q) return prompt(`Hymn number(s) or words (the practice hymns are ${HYMNS.map((h) => h[0]).join(', ')}):`, (v) => v && hymn(v, fill));
  const add = (list) => (fill ? apply(edit.insertBelow(here(), list.map((h) => 'Hymn: ' + h), row().text.trim())) : apply(edit.hymns(here(), list)));
  if (/^[\d\s,]+$/.test(q)) return add(q.split(/[\s,]+/).filter(Boolean).map((n) => hymnTitle(HYMNS.find((h) => h[0] === +n) || [n, 'Practice hymn'])));
  const found = HYMNS.filter((h) => q.toLowerCase().split(/\s+/).every((w) => (h[1] + ' ' + h[2]).toLowerCase().includes(w)));
  if (!found.length) return say('no practice hymn has those words (try grace)');
  pick(`${found.length} found · Space pick · Enter insert · Esc cancel`, found.map((h) => ({ label: h[0] + '  ', text: [h[1], '', ...h[2].split('\n')], hymn: hymnTitle(h) })), { done: (on) => add(on.map((h) => h.hymn)) });
}
function reading(text) {
  if (isStudy(cur)) return say('the scripture reading goes in the message note');
  const old = linesOf().find((l) => READING.test(l))?.replace(READING, '').trim() || '';
  if (!text) return prompt('Scripture reading:', (v) => v && reading(v), { value: old });
  apply(edit.reading(here(), tidyRefs(text)));
}
function hymnHere() {
  const q = row().text.replace(HYMN, '').trim(), h = HYMNS.find((x) => q === hymnTitle(x));
  if (h) return page(q, h[2].split('\n').map((l) => `<div>${escHtml(l)}</div>`).join(''));
  if (/^\d+ \D/.test(q)) return say('no words for this practice hymn; try 313');
  hymn(q, true);
}

/* ── study ── */
const BLOCK = /^\s*(?:Q\d+[:.]|@\s|#)/;
const message = () => linesOf(messageOf(cur));
function blockHere() {
  const lines = linesOf();
  let n = lineNo();
  while (n > 0 && !BLOCK.test(lines[n - 1])) n--;
  return blocks(lines).find((b) => b.line === n);
}
function pointHere() {
  if (!isStudy(cur)) return points(message()).filter((p) => p.line <= lineNo()).at(-1);
  const pts = places(message());
  for (const l of blockHere()?.links || []) { const p = resolve(l, pts); if (p) return p; }
}
/** For a study note on the message: also above its first point, or on an empty line at its end */
function placeHere() {
  const all = places(linesOf()), n = lineNo();
  if (all.length === 2 || n < all[1].line) return all[0];
  return n > all.at(-1).line ? all.at(-1) : pointHere();
}
function openStudy() {
  const path = studyOf(cur);
  if (!files.has(path)) create(path, `# Study: ${title(cur)}`);
  open(path);
}
function append(at, add) { // below line `at`, set off by a blank line
  const lines = linesOf();
  while (at > 1 && !lines[at - 1].trim()) at--;
  const l = view.state.doc.line(at), gap = /^##\s/.test(l.text) ? '\n' : '\n\n';
  const tail = lines[at]?.trim() ? '\n' : '';
  view.dispatch({ changes: { from: l.to, insert: gap + add + tail }, selection: { anchor: l.to + gap.length + add.length } });
}
function session(again) {
  const last = linesOf().filter((l) => /^##\s/.test(l)).at(-1);
  if (again || !last?.includes(now().split(' ')[0])) append(view.state.doc.lines, `## ${now()}`);
  else toEnd(view.state.doc.lines);
}
function newBlock(text) {
  const lines = linesOf();
  let n = lineNo() + 1;
  while (n <= lines.length && !BLOCK.test(lines[n - 1])) n++;
  if (n > lines.length) { session(false); n = view.state.doc.lines + 1; }
  append(n - 1, text);
}
function nextQuestion(link) {
  const b = blockHere();
  if (b?.kind === 'q' && !b.text && !b.body.length && !(link && b.links.length)) toEnd(b.line);
  else newBlock(`Q${Math.max(0, ...linesOf().map((l) => +(/^\s*Q(\d+)[:.]/.exec(l)?.[1] || 0))) + 1}: `);
  const l = row(), at = l.from + /^\s*Q\d+[:.]\s?/.exec(l.text)[0].length;
  if (!inserting()) typing('A');
  if (link) view.dispatch({ changes: { from: at, to: l.to, insert: ` → ${linkText(link)}` } });
  view.dispatch({ selection: { anchor: at } });
}
function setLinks(b, links) {
  const l = view.state.doc.line(b.line), head = b.kind === 's' ? '@ ' + links.join(' · ') : `${b.label}: ${b.text}${links.length ? ' → ' + links.join(' · ') : ''}`;
  view.dispatch({ changes: { from: l.from, to: l.to, insert: head }, selection: { anchor: l.from + (b.kind === 's' ? head.length : `${b.label}: ${b.text}`.length) } });
}
function pickPoints(name, done) {
  const lines = message(), pts = places(lines);
  pick(`${name} · Space picks several · Enter · Esc`, pts.map((p) => ({ label: '  '.repeat(p.depth - 1), text: p.place ? [`${p.path}: ${p.place}`] : [lines[p.line - 1].trim(), ...lines.slice(p.line, p.last).map((l) => l.trim())], point: p })), { at: pts.length > 2 ? 1 : 0, done: (on) => done(on.map((i) => i.point)) }); // on the first point; Intro is above it
}
function ask() {
  if (isStudy(cur)) {
    const b = blockHere();
    if (b?.kind !== 'q') return say('put the cursor on a question');
    return pickPoints('Answered at', (pts) => setLinks(b, [...new Set([...b.links, ...pts.map(linkText)])]));
  }
  const p = pointHere();
  openStudy();
  goLine(view.state.doc.lines);
  nextQuestion(p);
}
function studyNote() {
  const add = (pts) => { newBlock('@ ' + pts.map(linkText).join(' · ')); typing('A'); put('\n'); };
  if (isStudy(cur)) return pickPoints('Study note on', add);
  const p = placeHere();
  openStudy();
  goLine(view.state.doc.lines);
  add([p]);
}
function goStudy() {
  const p = pointHere(), place = isStudy(cur) ? null : placeHere();
  if (isStudy(cur)) return files.has(messageOf(cur)) ? open(messageOf(cur), p?.line) : say('its message note is gone');
  const pts = places(linesOf());
  openStudy();
  const all = blocks(linesOf());
  if (!all.length) return nextQuestion();
  const at = (q) => q && all.find((x) => x.links.some((l) => { const to = resolve(l, pts); return to?.path === q.path && to.line === q.line; }));
  const b = at(place) || at(p);
  if (b) goLine(b.line);
}

/** The next or previous heading or point, or question in a study note, that no closed fold hides */
function jump(way, times) {
  const { byLine } = parseOutline(view.state.doc), lines = linesOf(), hidden = new Set();
  foldedRanges(view.state).between(0, view.state.doc.length, (a, z) => { for (let n = view.state.doc.lineAt(a).number + 1; n <= view.state.doc.lineAt(z).number; n++) hidden.add(n); });
  let to = lineNo();
  for (let n = to + way; times && n >= 1 && n <= lines.length; n += way) {
    if (!hidden.has(n) && (byLine.has(n) || (isStudy(cur) && BLOCK.test(lines[n - 1])))) { to = n; times--; }
  }
  if (to === lineNo()) return;
  const l = view.state.doc.line(to);
  view.dispatch({ selection: { anchor: l.from + /^\s*/.exec(l.text)[0].length }, scrollIntoView: true });
}

/* ── the notes list and the trash ── */
const notePaths = () => [...files.keys()].filter((p) => p.endsWith('.md')).sort((a, b) => files.get(b).time - files.get(a).time);
const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);
const clean = (name) => name.trim().replace(/\.md$/i, '').replace(/[/:]/g, '-');
function overlaps(path, ref) {
  const want = rangesOf(ref);
  return noteRefs(linesOf(path)).some((rs) => rs.some((r) => r.book === ref.book && rangesOf(r).some(([a, z]) => want.some(([b, y]) => a <= y && b <= z))));
}
const notesWith = (words) => (words.trim() ? rank(notePaths(), words, (p) => noteDoc(p, textOf(p)), true).map((r) => r.item) : notePaths());
function notesList(words = '', ref) {
  version();
  ref ||= /[a-z].*\d/i.test(words) ? parseQuery(words) : null;
  const found = ref ? notePaths().filter((p) => overlaps(p, ref)) : notesWith(words);
  if (!found.length) { say(`no note has “${words}”`); return words ? notesList() : undefined; }
  const again = () => notesList(words);
  const main = (it) => (files.has(messageOf(it.path)) ? messageOf(it.path) : it.path);
  const items = found.map((path) => ({ path, label: folderOf(path), text: [title(path), '', ...linesOf(path)] }));
  pick(`${words ? `“${words}” · ` : ''}Enter open · / find · n new · r rename · m move · h history · d delete · Space tick · t trash`, items, {
    multi: false, tick: true, leader: 'gl',
    done: (it) => open(it.path),
    keys: {
      '/': () => prompt('Find notes with:', (v) => notesList(v)),
      n: () => prompt('Name for the new note, or folder/name:', (v) => {
        const path = folderOf(v).replace(/^[./]+/, '') + (clean(v.slice(v.lastIndexOf('/') + 1)) || now().replace(/[/: ]/g, '-')) + '.md';
        if (!files.has(path)) create(path, '');
        open(path);
      }),
      r: (it) => prompt(`New name for “${it.text[0]}”:`, (v) => { if (clean(v)) move(main(it), folderOf(main(it)) + clean(v) + '.md'); again(); }),
      m: (it) => prompt('Move to folder (Tab lists them, new is fine, . for the top):', (v) => {
        const to = v.replace(/^[./]+|\/+$/g, '');
        if (v.includes('..')) say('only folders inside your notes'); else if (v) move(main(it), (to ? to + '/' : '') + main(it).slice(folderOf(main(it)).length));
        again();
      }, { complete: [...new Set(notePaths().map((p) => folderOf(p).slice(0, -1)).filter(Boolean))] }),
      h: (it) => versions(it.path),
      d: (it, on) => {
        const gone = on.length ? on : [it];
        sure(gone.length === 1 ? `Delete “${gone[0].text[0]}”? It stays in the trash for a while.` : `Delete ${gone.length} notes? They stay in the trash for a while.`, () => { gone.forEach((g) => remove(g.path)); again(); }, again);
      },
      t: trashList,
    },
  });
}
function move(from, to) {
  if (from === to) return;
  if (files.has(to)) return say('there is already a note with that name there');
  if (from === cur) files.get(from).state = view.state;
  for (const [a, z] of [[from, to], ...(isStudy(from) ? [] : [[studyOf(from), studyOf(to)]])]) {
    if (!files.has(a)) continue;
    if (a === cur) files.get(a).state = view.state;
    files.set(z, files.get(a)); files.delete(a);
    if (cur === a) cur = z;
    if (alt === a) alt = z;
  }
  draw();
}
function remove(path) {
  if (!files.has(path)) return;
  const study = isStudy(path) ? null : studyOf(path), gone = [path, study].filter((p) => p && files.has(p));
  trash.unshift({ path, files: gone.map((p) => { if (p === cur) files.get(p).state = view.state; return [p, files.get(p)]; }) });
  const text = gone.includes(cur);
  gone.forEach((p) => files.delete(p));
  if (gone.includes(alt)) alt = null;
  if (text) { cur = null; if (!notePaths().length) create('new-note.md', ''); open(notePaths()[0]); }
}
function versions(path) {
  version(path);
  const all = files.get(path).versions;
  pick('Earlier versions · Enter brings one back (u undoes) · Esc', all.map((v) => ({ label: v.when + '  ', text: [`${v.text.split('\n').length} lines`, '', ...v.text.split('\n')], v })), {
    multi: false, done: ({ v }) => { if (path !== cur) open(path); view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v.text } }); say('brought back; u undoes it'); },
  });
}
function trashList() {
  if (!trash.length) return say('the trash is empty. In gl, d deletes a note.');
  const drop = (list, question) => sure(question + ' This cannot be undone.', () => { trash = trash.filter((t) => !list.includes(t)); trashList(); }, trashList);
  pick('Trash · Enter bring back · D delete for good now · E empty the trash · Esc', trash.map((t) => {
    const text = t.files[0][1].state.doc.toString();
    return { t, label: '30 days left  ', text: [edit.titleOf(t.path, text).title + (t.files.length > 1 ? '  + study' : ''), '', ...text.split('\n')] };
  }), {
    multi: false,
    done: ({ t }) => {
      if (t.files.some(([p]) => files.has(p))) return say('there is a note with that name again; rename it first');
      t.files.forEach(([p, f]) => files.set(p, f)); trash = trash.filter((x) => x !== t); open(t.path); say('brought back ' + t.path);
    },
    keys: { D: ({ t, text }) => drop([t], `Delete “${text[0]}” for good?`), E: () => drop([...trash], `Delete all ${trash.length} for good?`) },
  });
}

/* ── sharing ── */
async function paper(lines, { verses: withVerses, notes = true }) {
  const refs = noteRefs(lines), out = render(lines);
  const html = await Promise.all(out.map(async (b, i) => {
    if (b.cls === 'find' || (!notes && !/^(?:(h|pt) cm-ol|note sr)/.test(b.cls))) return '';
    let more = '';
    if (withVerses) for (const r of refs[i]) { try { more += (await verses(r)).verses.map((v) => `<p><b>${escHtml(v.ref)}</b>${escHtml(v.text)}</p>`).join(''); } catch { /* not in the practice Bible */ } }
    return `<div class="ln ${b.cls}" data-in="${b.indent}">${b.html}${more && `<div class="vs">${more}</div>`}</div>`;
  }));
  return html.join('');
}
function share() {
  const study = isStudy(cur), options = study ? [['c', 'copy, formatted'], ['p', 'PDF'], ['h', 'handout, questions only']] : [['c', 'copy, formatted'], ['h', 'HTML file'], ['p', 'PDF'], ['v', 'PDF with the verses'], ['o', 'PDF, outline only']];
  options.push(['a', 'open on the phone']);
  const box = el('div', 'pick'), list = el('div', 'pick-list');
  const press = async (key) => {
    const hit = options.find((o) => o[0] === key.toLowerCase());
    used(`gy then ${key}`);
    back();
    if (!hit) return used(key);
    if (key === 'a') return say('In jot, the app on your phone goes to this note when it is next in view.');
    let lines = linesOf();
    if (study && key === 'h') { lines = [`# ${title(cur)}`, ...blocks(lines).filter((b) => b.kind === 'q' && b.text).map((b) => `${/\d+/.exec(b.label)[0]}. ${b.text}`)]; if (lines.length < 2) return say('no questions yet'); }
    const html = await paper(lines, { verses: key === 'v', notes: key !== 'o' });
    page(key === 'c' ? 'Copied (practice only; your clipboard is unchanged)' : !study && key === 'h' ? 'HTML preview (no file is made)' : 'PDF preview (no file is made)', html);
    document.querySelectorAll('#over .ln').forEach((l) => l.style.setProperty('--in', l.dataset.in));
  };
  for (const [k, t] of options) { const r = el('div', '', `${k}   ${t}`); r.onclick = () => press(k); list.append(r); }
  box.append(el('div', 'pick-head', 'Share this note · Esc cancel'), list);
  cover('Share', box, press);
}

/* ── themes ── */
const themePath = (n) => `.themes/${n}.theme`;
const themeText = (vals) => ['Your own theme. The preview follows as you type.', ''].concat(Object.entries({ ...vals }).map(([k, v]) => k.padEnd(14) + v)).join('\n');
const valuesOf = (n) => (THEMES[n] ? { ...THEMES[n], ...SIZES } : { ...THEMES.dark, ...SIZES, ...parseTheme(textOf(themePath(n))) });
const parseTheme = (text) => Object.fromEntries(text.split('\n').map((l) => /^(\S+(?: \S+)?)\s{2,}(\S.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
function paint(vals) {
  const s = $('#play').style, size = parseFloat(trying.size ?? vals.size), margin = parseFloat(trying.margin ?? vals.margin);
  for (const [k, v] of Object.entries(COLORS)) if (CSS.supports('color', vals[k])) s.setProperty(v, vals[k]);
  s.setProperty('--size', `${size >= 10 && size <= 48 ? size : 17}px`);
  s.setProperty('--margin', `${margin >= 0 && margin <= 200 ? margin : 20}px`);
  s.setProperty('--w', `${+vals.width >= 20 ? vals.width : 70}ch`);
  s.setProperty('--lh', +vals.spacing >= 1 && +vals.spacing <= 4 ? vals.spacing : '1.6');
  s.setProperty('--font', `${JSON.stringify(vals.font)}, Palatino, Georgia, serif`);
  $('#size').value = size; $('#margin').value = margin;
}
const readTheme = () => paint({ ...THEMES.dark, ...SIZES, ...parseTheme(textOf(cur)) });
function useTheme(n) { theme = n; paint(valuesOf(n)); }
function themeList(name) {
  const all = [...Object.keys(THEMES), ...themes];
  if (name) {
    const hit = all.find((t) => t.toLowerCase().startsWith(name.toLowerCase()));
    if (!hit) return say(`no theme “${name}”; there is ${all.join(', ')}`);
    useTheme(hit); return say(`theme ${hit}`);
  }
  if (isTheme()) open(files.has(alt) ? alt : notePaths()[0]);
  const again = () => themeList(), taken = (v) => all.some((t) => t.toLowerCase() === v.toLowerCase()) && (say(`there is already a theme called ${v}`), true);
  const make = (from) => (v) => { v = clean(v); if (!v || taken(v)) return again(); create(themePath(v), themeText(valuesOf(from))); themes.push(v); useTheme(v); open(themePath(v), 3); };
  const own = (fn) => (it) => (THEMES[it.name] ? (say(`${it.name} is built in; press n to copy it`), again()) : fn(it));
  pick('Themes · Enter use · e change colors · n new from this · r rename · d delete · Esc', all.map((n) => ({ name: n, label: n === theme ? '● ' : '  ', text: [n + (THEMES[n] ? '   (built in)' : ''), THEMES[n] ? 'Press n to make your own from this one.' : 'Your own theme'] })), {
    multi: false, at: Math.max(0, all.indexOf(theme)), move: (it) => paint(valuesOf(it.name)), cancel: () => useTheme(theme), done: (it) => themeList(it.name),
    keys: {
      n: (it) => prompt('Name for the new theme:', make(it.name), { cancel: again }),
      e: (it) => (THEMES[it.name] ? prompt(`${it.name} is built in. Name for your own copy:`, make(it.name), { cancel: again }) : (useTheme(it.name), open(themePath(it.name), 3))),
      r: own((it) => prompt(`New name for “${it.name}”:`, (v) => {
        v = clean(v);
        if (v && !taken(v)) { files.set(themePath(v), files.get(themePath(it.name))); files.delete(themePath(it.name)); themes = themes.map((t) => (t === it.name ? v : t)); if (alt === themePath(it.name)) alt = null; if (theme === it.name) theme = v; }
        again();
      }, { cancel: again })),
      d: own((it) => sure(`Move the theme “${it.name}” to the Trash?`, () => { files.delete(themePath(it.name)); themes = themes.filter((t) => t !== it.name); if (theme === it.name) useTheme('dark'); again(); }, again)),
    },
  });
}
function themeValue() {
  const m = /^(\S+(?: \S+)?)\s{2,}(\S.*?)\s*$/.exec(row().text), n = lineNo();
  if (!m) return say('put the cursor on a line with a value');
  prompt(`${m[1]} (in jot, the Mac color wheel or font list opens):`, (v) => v && setLine(n, m[1].padEnd(14) + v), { value: m[2] });
}

/* ── help, and the commands that start with a colon ── */
function help() {
  page(isStudy(cur) ? 'Study keys' : 'jot keys', (isStudy(cur)
    ? [['go', 'to the outline and back'], ['ga', 'where it is answered'], ['gA', 'a study note on a point'], ['gd', 'a new session'], ['Ctrl-J', 'next question'], ['gy', 'share']]
    : [['gd · gs · gh · gR', 'date, speaker, hymns, scripture reading'], ['gn', 'note on this word'], ['K', 'verses and footnotes'], ['gb · gB', 'verses in the preview'], ['Q · gQ · gf', 'quotes'], ['gl · gr', 'your notes; with this verse'], ['go · ga · gA', 'study'], ['gO · za · zM · zR', 'outline only, folds'], ['gC', 'the outline beside the preview'], ['zn · zN', 'fold only the notes'], ['gp', 'to a point by its number'], ['gy', 'share'], ['Enter · Tab · Ctrl-J', 'points, while typing']])
    .map(([k, t]) => `<div><code>${k}</code> ${t}</div>`).join(''));
}
function quit() {
  if (isTheme()) return open(files.has(alt) ? alt : notePaths()[0]);
  version();
  say('In jot this closes the window, and the note is saved. Practice goes on here.');
}
function setup() {
  const ex = (name, prefix, fn, tick = ':' + name) => Vim.defineEx(name, prefix, (_, p) => { const a = (p.argString || '').trim(); used(tick); queueMicrotask(() => fn(a)); }); // once Vim has closed its prompt, but before the next key
  ex('write', 'w', () => { version(); say('saved (jot also saves by itself)'); }, ':w');
  ex('quit', 'q', quit, ':q');
  ex('wq', 'wq', quit, ':q');
  ex('Verse', 'Verse', (a) => (a ? verseCommand(a) : say('add a reference or words: :Verse Eph 1:7')));
  ex('Speaker', 'Speaker', (a) => speaker(a));
  ex('Hymn', 'Hymn', (a) => hymn(a));
  ex('Reading', 'Reading', (a) => reading(a));
  ex('QuoteAdd', 'QuoteAdd', quoteAdd);
  ex('Quote', 'Quote', quote);
  ex('JotNotes', 'JotNotes', (a) => notesList(a));
  ex('JotFinds', 'JotFinds', finds);
  ex('JotTrash', 'JotTrash', trashList);
  ex('JotTheme', 'JotTheme', themeList);
  ex('theme', 'theme', themeList);
  const keys = () => { hints = !hints; status(); };
  ex('JotKeys', 'JotKeys', keys);
  ex('keys', 'keys', keys);
  const sample = () => { if (!files.has('sample.md')) create('sample.md', NOTES['morning-meeting.md']); open('sample.md'); say('sample note, not kept · Ctrl-^ goes back to yours'); };
  ex('JotSample', 'JotSample', sample);
  ex('sample', 'sample', sample);
  const preview = (on) => () => { $('#page').hidden = !on; say(on ? 'preview started' : 'preview stopped; :JotPreview starts it again'); };
  ex('JotStop', 'JotStop', preview(false));
  ex('JotPreview', 'JotPreview', preview(true));
  ex('help', 'h', () => say('In jot, :help opens the full Vim manual. Here, g? shows jot’s keys.'));

  const action = (keys, fn) => { const name = 'jot' + keys; Vim.defineAction(name, () => fn()); for (const k of keys.split(' ')) Vim.mapCommand(k, 'action', name, {}, { context: 'normal' }); };
  action('K', lookHere); action('Q', () => quote('')); action('gQ', () => quoteAdd('')); action('gf', finds);
  action('gd', date); action('gs', () => speaker('')); action('gS', () => speaker('', true)); action('gh', () => hymn('')); action('gR', () => reading(''));
  action('gn', note); action('gb', () => toggleVerses(false)); action('gB', () => toggleVerses(true)); action('gr', notesHere); action('gl', () => notesList());
  action('gO', () => { outlineOnly = !outlineOnly; draw(); }); action('gy', share); action('g?', help);
  action('go', goStudy); action('ga', ask); action('gA', studyNote);
  action('za', () => toggleFold(view)); action('zc', () => foldCode(view)); action('zo', () => unfoldCode(view));
  for (const [keys, way] of [[']]', 1], ['[[', -1]]) {
    Vim.defineAction('jot' + keys, (_, args) => jump(way, args?.repeat || 1));
    Vim.mapCommand(keys, 'action', 'jot' + keys, {}, { context: 'normal' });
  }
  const contents = () => page('Outline', parseOutline(view.state.doc).items.map((i) => `<div style="padding-left:${i.depth * 16}px">${i.rank > 6 ? escHtml(i.marker) + ' ' : ''}${escHtml(i.text)}</div>`).join('') || 'No points yet');
  action('gp', () => prompt('Go to point (II.B.3):', (path) => {
    const want = path.replace(/[()\s]/g, '').replace(/\.$/, '').toLowerCase(), pathOf = (i) => (i.parent?.rank > 6 ? pathOf(i.parent) + '.' : '') + i.marker.replace(/\W/g, '').toLowerCase();
    const hit = parseOutline(view.state.doc).items.find((i) => i.rank > 6 && pathOf(i) === want);
    if (hit) goLine(hit.line); else say('no such point');
  }));
  const only = (name, text) => { ex('Jot' + name, 'Jot' + name, () => say(text)); ex(name.toLowerCase(), name.toLowerCase(), () => say(text)); };
  only('Cursor', 'In jot, this shows Vim’s cursor in the preview, with what is selected, or hides them.');
  only('Selection', 'In jot, this shows or hides only what is selected in Vim.');
  only('Typing', 'In jot, this lists typing speed and time for each speaker. Practice is not counted.');
  only('Abbrevs', 'In jot, this lists the words you typed out that have an abbreviation. Practice is not counted.');
  only('Unused', 'In jot, this lists the shortcuts you have not used yet. Practice is not counted.');
  action('gC', contents); ex('Outline', 'Outline', contents);
  action('zn', () => foldNotes(view, false, isStudy(cur) && BLOCK)); action('zN', () => foldNotes(view, true, isStudy(cur) && BLOCK));
  action('zM', () => foldPoints(view)); action('zR', () => unfoldAll(view));
}

/* ── the Mac window and Terminal, for their own lessons ── */
let strip = 150, font = 14, full = false;
function sizes() { $('#play').style.setProperty('--strip', strip + 'px'); $('#play').style.setProperty('--vim', font + 'px'); $('#try').classList.toggle('full', full); view?.requestMeasure(); }
const MAC = {
  'Drag divider': () => { strip = strip > 250 ? 110 : strip + 60; },
  'Cmd-\\': () => { $('#page').hidden = !$('#page').hidden; },
  'Cmd-Return': () => { full = !full; },
  'Cmd-+': () => { font = Math.min(font + 2, 30); }, 'Cmd--': () => { font = Math.max(font - 2, 9); }, 'Cmd-0': () => { font = 14; },
  'Cmd-N': () => { let n = 1; while (files.has(`new-note-${n}.md`)) n++; create(`new-note-${n}.md`, ''); open(`new-note-${n}.md`); say('a new window, with a new note'); },
  'Cmd-O': () => notesList(),
  'Cmd-C': () => { copied = view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) || row().text; say(`copied “${copied.slice(0, 40)}”, in practice only`); },
  'Cmd-V': () => put(copied),
  'Cmd-M': () => say('minimizes the window to the Dock'), 'Cmd-H': () => say('hides Jot'),
  'Cmd-W': () => { version(); if (alt && files.has(alt)) open(alt); say('saved, and closed that window'); }, 'Cmd-Q': () => { version(); say('saves every note, then quits Jot'); },
};
function shell(line) {
  const [cmd, sub = '', ...rest] = line.trim().split(/\s+/).filter(Boolean), a = rest.join(' ');
  if (!cmd) return '';
  if (!/^(?:bin\/)?jot$/.test(cmd)) return `${cmd}: only jot works in this practice Terminal. Try jot help`;
  used(sub ? `jot ${sub}` : 'jot');
  const names = (list) => list.map((p) => `  ${p.replace(/\.md$/, '')}`).join('\n');
  switch (sub) {
    case '': { const p = now().replace(/[/: ]/g, '-') + '.md'; if (!files.has(p)) create(p, ''); open(p); return 'a new note, open below'; }
    case 'app': return 'opens the Mac app (the first time, it is built)';
    case 'help': return 'jot [name]   jot ls [words]   jot last   jot folder   jot idea TEXT   jot ideas\njot find   jot trash   jot backup   jot import FILE [folder]   jot pdf NAME   jot html NAME   jot phone [off]';
    case 'ls': { const ref = parseQuery(a), hit = ref ? notePaths().filter((p) => overlaps(p, ref)) : notesWith(a); return hit.length ? names(hit) : `no note has "${a}"`; }
    case 'last': open(notePaths().find((p) => p !== cur) || cur); return `opened ${cur}, below`;
    case 'folder': return `Finder shows: ${[...new Set(notePaths().map((p) => folderOf(p) || p))].join('   ')}`;
    case 'idea': if (!a) return 'type the idea after it: jot idea call Sam'; ideas.push(a); return 'added to ideas.md';
    case 'ideas': if (files.has('ideas.md') && cur === 'ideas.md') return 'ideas.md is open below'; create('ideas.md', ['# Ideas', ...ideas.map((i) => `- ${i}`)].join('\n')); open('ideas.md'); return 'ideas.md, open below';
    case 'find': finds(); return 'the searches you saved for later';
    case 'trash': trashList(); return 'deleted notes';
    case 'backup': notePaths().forEach((p) => version(p)); return `backed up ${notePaths().length} practice notes`;
    case 'phone': return a === 'off' ? 'phone access is off' : 'shows a code for your phone, through Tailscale';
    case 'pdf': { const p = notePaths().find((x) => x.toLowerCase().includes((rest[0] || '\0').toLowerCase())); return p ? `would write ${title(p)}.pdf to Downloads${a.includes('--verses') ? ', with the verses' : a.includes('--outline') ? ', outline only' : ''}` : 'which note? try jot pdf romans'; }
    case 'html': { const p = notePaths().find((x) => x.toLowerCase().includes((rest[0] || '\0').toLowerCase())); return p ? `would write ${title(p)}.html to Downloads` : 'which note? try jot html romans'; }
    case 'import': {
      const words = rest.filter((w) => !w.startsWith('-')), [file, folder = ''] = words;
      if (rest.includes('--dry')) return `${file || 'the clipboard'}: 2 messages found, nothing written`;
      const dir = folder ? folder.replace(/\/+$/, '') + '/' : '';
      for (const [n, t] of [['talk-1', '# Talk one\nI. Imported point — Eph. 4:4'], ['talk-2', '# Talk two\nI. Another point']]) if (!files.has(`${dir}${n}.md`)) create(`${dir}${n}.md`, t);
      return `wrote ${dir}talk-1 and ${dir}talk-2. Try jot ls talk`;
    }
    default: {
      const name = [sub, ...rest].join(' '), p = notePaths().find((x) => x === name + '.md' || x.endsWith('/' + name + '.md')) || name.replace(/^[./]+/, '').replace(/\.md$/, '') + '.md';
      used('jot');
      if (!files.has(p)) create(p, '');
      open(p);
      return `${p}, open below`;
    }
  }
}

/* ── for tutorial.js ── */
export function focus() { if (!overlayOpen) view?.focus(); }

export function play(id, tick) {
  used = (key) => tick(key);
  closeCover();
  if (view && inserting()) typing(['<Esc>']);
  const [text, idea] = PLAY[id];
  if (!view) {
    setup();
    view = new EditorView({ parent: $('#vim') });
    $('#over').addEventListener('keydown', (e) => {
      if (!overlayOpen || e.metaKey || e.altKey || e.isComposing) return;
      const key = keyName(e);
      if (['Shift', 'Control', 'CapsLock'].includes(key)) return;
      if (e.target.matches('input')) { overlayOpen(key, e); e.stopPropagation(); return; }
      if (e.key === 'Tab') return;
      e.preventDefault(); e.stopPropagation();
      overlayOpen(key, e);
    });
    $('#page').addEventListener('click', async (e) => {
      if (e.target.closest('#study button')) { $('#page').classList.toggle('nostudy'); used('Show / Hide study'); draw(); return focus(); }
      const ref = e.target.closest('.cm-ref'), line = e.target.closest('#doc > .ln');
      if (ref) { try { page(ref.dataset.ref, versesHtml({ display: ref.dataset.ref }, await verses(parseQuery(ref.dataset.ref)))); } catch (err) { say(err.message); } return; }
      if (line && !isStudy(cur) && !isTheme()) goLine([...$('#doc').children].indexOf(line) + 1);
      focus();
    });
    for (const k of ['size', 'margin']) $('#' + k).oninput = (e) => { trying[k] = e.target.value; used('Aa'); useTheme(theme); };
    $('#defaults').onclick = () => { trying = {}; useTheme(theme); };
    $('#aa').ontoggle = () => { if ($('#aa').open) used('Aa'); };
    for (const [name, fn] of Object.entries(MAC)) { const b = el('button', '', name); b.type = 'button'; b.onclick = () => { used(name); fn(); sizes(); focus(); }; $('#mac').append(b); }
    $('#shell input').onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      const line = e.target.value, out = shell(line);
      $('#shell pre').textContent += `${$('#shell pre').textContent ? '\n' : ''}$ ${line}\n${out}`;
      $('#shell pre').scrollTop = 1e6;
      e.target.value = '';
      if (!overlayOpen) e.target.focus();
    };
  }
  // made-up notes from yesterday, and the one of this lesson
  files = new Map(Object.entries(NOTES).map(([p, t], i) => [p, { ...fileOf(t), time: Date.now() - 864e5 - i * 1000, versions: [{ text: t.split('\n').slice(0, 2).join('\n'), when: 'yesterday' }] }]));
  trash = []; speakers = [...SPEAKERS]; themes = []; trying = {}; copied = COPIED; ideas = ['an idea from yesterday'];
  outlineOnly = false; hints = true; strip = 150; font = 14; full = false; jobs++;
  cur = null; alt = null;
  files.set('practice.md', fileOf(text));
  $('#page').hidden = false; $('#page').classList.remove('nostudy'); $('#aa').open = false; $('#say').textContent = '';
  $('#shell').hidden = id !== 'tools'; $('#shell pre').textContent = ''; $('#mac').hidden = id !== 'mac';
  $('#ideas').replaceChildren(...idea.split(' · ').map((t) => el('li', '', t)));
  useTheme(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  sizes();
  open('practice.md');
  (id === 'tools' ? $('#shell') : $('#play')).scrollIntoView({ block: 'nearest' });
  if (id === 'tools') $('#shell input').focus({ preventScroll: true });
}
