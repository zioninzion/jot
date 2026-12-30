import { icon } from './glass.js';
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction } from '@codemirror/state';
import { EditorView, ViewPlugin, Decoration, WidgetType, drawSelection, keymap, hoverTooltip } from '@codemirror/view';
import { history, historyField, redo, selectAll, undo, defaultKeymap, historyKeymap } from '@codemirror/commands';
import { codeFolding, foldKeymap, indentUnit, foldedRanges, foldEffect, foldCode, unfoldCode, toggleFold, unfoldAll } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { vim, Vim, getCM } from '@replit/codemirror-vim';
import { get, put, del, all, uid, count } from './db.js';
import { forget, keep, recover } from './rescue.js';
import SAMPLE from '../sample-outline.md?raw';
import { installCmdline } from './cmdline.js';
import { BOOK_NAMES } from './bible.js';
import { abbrevExtension, byKey, rawPanel, loadAbbrevText, runVimLines, abbrevs } from './abbrev.js';
import { showState } from './vimstate.js';
import { change, plain, plainKeys, putBelow } from './plain.js';
import * as desk from './desk.js';
import { embeds, pdfBox } from './pdf.js';
import { linkAt, target } from './links.js';
import { counter } from './typing.js';
import { hidden as isHidden } from './lock.js';
import { merge, movedTo } from './merge.js';
import { parseOutline, locate, outlineFold, foldPoints, foldNotes } from './outline.js';
import { findRefs, refAt, parseQuery, fetchVerses, setWeb } from './bible.js';
import { placeCard, versesHtml } from './verses.js';
import { bestLine, prepare, rank } from './rank.js';
import { orders, sorted, sortIn } from './sort.js';
import { size, storageHtml } from './storage.js';
import { loadQuotes, searchQuotes, saveQuote, deleteQuote, authorOf, formatQuote, sourceSuggestions, searchMinistryBooks, importQuotes, bookToQuotes } from './quotes.js';

const $ = (s) => document.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const k in attrs) k.startsWith('on') ? e.addEventListener(k.slice(2), attrs[k]) : k === 'html' ? (e.innerHTML = attrs[k]) : e.setAttribute(k, attrs[k]);
  for (const c of kids) if (c != null) e.append(c);
  return e;
};
const escHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ───────────────────────── settings ───────────────────────── */
export const FONTS = {
  'Iowan Old Style': "'Iowan Old Style','Palatino Linotype',Palatino,serif",
  Charter: "Charter,'Bitstream Charter',Georgia,serif",
  'New York': "ui-serif,'New York',Georgia,serif",
  Palatino: "Palatino,'Palatino Linotype',serif",
  Baskerville: "Baskerville,'Baskerville Old Face',Georgia,serif",
  Georgia: 'Georgia,serif',
  'Hoefler Text': "'Hoefler Text',Georgia,serif",
  'SF Pro': "system-ui,-apple-system,'Segoe UI',sans-serif",
  'SF Rounded': "ui-rounded,'SF Pro Rounded',system-ui,sans-serif",
  'Avenir Next': "'Avenir Next',Avenir,system-ui,sans-serif",
  'Helvetica Neue': "'Helvetica Neue',Helvetica,Arial,sans-serif",
  'Gill Sans': "'Gill Sans','Gill Sans MT',system-ui,sans-serif",
  'SF Mono': "ui-monospace,'SF Mono',Menlo,monospace",
  Menlo: 'Menlo,Monaco,monospace',
  'Courier': "'Courier New',Courier,monospace",
};
const DEFAULTS = { vim: true, font: 'Iowan Old Style', customFont: '', size: 20, lh: 1.6, width: 70, theme: 'dark', status: true, lsmId: '', lsmToken: '', translation: 'kjv', verseFmt: 'block' };
const S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('lw.settings') || '{}'));
if (desk.mac) {
  S.vim = false; // there, Vim is a window of its own
  setWeb(desk.verses);
  // the login was kept in this page before; now all of jot on this Mac uses one
  if (S.lsmId && S.lsmToken) desk.login().then((had) => (had.id ? null : desk.setLogin(S.lsmId, S.lsmToken)))
    .then(() => { S.lsmId = S.lsmToken = ''; applySettings(); }).catch((e) => console.error(e));
}
const deviceTheme = matchMedia('(prefers-color-scheme: dark)');
deviceTheme.addEventListener('change', () => { if (S.theme === 'system') applySettings(); });
function applySettings() {
  const r = document.documentElement.style;
  S.fontCss = S.customFont || FONTS[S.font] || S.font;
  r.setProperty('--font', S.fontCss);
  r.setProperty('--size', S.size + 'px');
  r.setProperty('--lh', S.lh);
  r.setProperty('--w', S.width + 'ch');
  document.documentElement.dataset.theme = S.theme === 'system' ? (deviceTheme.matches ? 'dark' : 'light') : S.theme;
  $('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.body.classList.toggle('nostatus', !S.status);
  if (!S.vim) document.body.dataset.mode = 'plain';
  else if (document.body.dataset.mode === 'plain') document.body.dataset.mode = 'normal';
  localStorage.setItem('lw.settings', JSON.stringify(S));
  desk.tell({ page: getComputedStyle(document.body).backgroundColor });
  view && view.requestMeasure();
}

/* ───────────────────────── messages ───────────────────────── */
let msgTimer;
function msg(text, ms = 2200) {
  const m = $('#msg');
  m.textContent = text;
  m.hidden = false;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => (m.hidden = true), ms);
}

/* ───────────────────────── editor decorations ───────────────────────── */
const lineDeco = {};
const refMark = Decoration.mark({ class: 'cm-ref' });
const quoteLine = Decoration.line({ class: 'cm-quote' });
const decoPlugin = ViewPlugin.fromClass(
  class {
    constructor(v) { this.decorations = this.build(v); }
    update(u) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
    build(v) {
      const b = new RangeSetBuilder();
      const { byLine } = parseOutline(v.state.doc);
      for (const { from, to } of v.visibleRanges) {
        for (let pos = from; pos <= to; ) {
          const line = v.state.doc.lineAt(pos);
          const it = byLine.get(line.number);
          if (it) b.add(line.from, line.from, (lineDeco[it.rank] ||= Decoration.line({ class: `cm-ol cm-ol${it.rank}` })));
          else if (line.text.startsWith('> ')) b.add(line.from, line.from, quoteLine);
          if (line.length < 2000) for (const r of findRefs(line.text)) b.add(line.from + r.from, line.from + r.to, refMark);
          pos = line.to + 1;
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations }
);

/* ![name](~/file.pdf): its pages, or the picture, under the line, in the Mac app. A browser has no files */
class PdfWidget extends WidgetType {
  constructor(to) { super(); this.to = to; }
  eq(other) { return other.to === this.to; }
  toDOM(v) {
    const dom = h('div', { class: 'pdfline' }, pdfBox(this.to, desk.pdf));
    new ResizeObserver(() => v.requestMeasure()).observe(dom);
    return dom;
  }
  get estimatedHeight() { return 500; }
  ignoreEvent() { return true; }
}
function pdfsIn(state) {
  const out = [];
  let n = 0;
  for (const text of state.doc.iterLines()) {
    n++;
    const all = embeds(text);
    if (!all.length) continue;
    const { from, to } = state.doc.line(n);
    let folded = false;
    foldedRanges(state).between(from, to, (a, b) => { if (a < from && b >= to) folded = true; });
    if (!folded) for (const link of all) out.push(Decoration.widget({ widget: new PdfWidget(link), block: true, side: 1 }).range(to));
  }
  return Decoration.set(out);
}
const pdfField = StateField.define({
  create: pdfsIn,
  update: (now, tr) => (tr.docChanged || tr.effects.length ? pdfsIn(tr.state) : now),
  provide: (f) => EditorView.decorations.from(f),
});

const verseHover = hoverTooltip(
  (view, pos) => {
    const line = view.state.doc.lineAt(pos);
    const r = refAt(line.text, pos - line.from);
    if (!r) return null;
    return {
      pos: line.from + r.from, end: line.from + r.to, above: true,
      create() { const dom = h('div', { class: 'vtip' }); renderVerses(dom, r); return { dom }; },
    };
  },
  { hoverTime: 450 }
);

/* ───────────────────────── state / notes ───────────────────────── */
let view, cur = { id: null, created: 0, saved: false }, saveTimer, dirty = false;

// Vim-like undo: everything typed in one insert session (incl. abbreviations, newlines,
// and the change that opened it — o, cw, s…) is a single undo step.
let vimInsert = false, newSession = false, lastDocChange = 0;
const vimModeWatch = ViewPlugin.fromClass(class {
  constructor(v) {
    queueMicrotask(() => {
      const cm = getCM(v);
      if (!cm || cm._lw) return;
      cm._lw = true;
      cm.on('vim-mode-change', (e) => {
        const ins = e.mode === 'insert' || e.mode === 'replace';
        if (ins && !vimInsert) newSession = Date.now() - lastDocChange > 30; // o / cw / s changed the doc in this same keystroke
        vimInsert = ins;
        document.body.dataset.mode = e.mode;
      });
    });
  }
});

// The two ways to edit, S.vim: with Vim, or click and type. Both have history(), so undo
// goes on when you switch.
const keysNow = new Compartment();
const keysFor = (withVim) => withVim ? [
  vim({ status: true }),
  rawPanel, // after vim()
  history({
    minDepth: 2000,
    newGroupDelay: 1e9,
    joinToEvent: () => { if (newSession) { newSession = false; return false; } return vimInsert; },
  }),
  vimModeWatch,
  // cursor-only updates inside an insert session shouldn't split its undo step
  EditorState.transactionExtender.of((tr) =>
    !tr.docChanged && (vimInsert || Date.now() - lastDocChange < 30) ? { annotations: Transaction.addToHistory.of(false) } : null),
] : [
  plain.of(true),
  history({ minDepth: 2000 }),
  indentUnit.of('    '),
  search(),
  keymap.of([...plainKeys, ...searchKeymap, ...foldKeymap]),
];
function setVim(on) {
  S.vim = on;
  vimInsert = newSession = false;
  applySettings();
  view.dispatch({ effects: keysNow.reconfigure(keysFor(on)) });
  if (on) loadAbbrevsFromCache(); // its map and set lines need Vim
}
/** Whether what is typed now goes into the note */
const typing = () => !S.vim || getCM(view).state.vim.insertMode;

// Typing in the Mac app is counted with what is typed in Vim (:typing there); in a browser it is not
let sending = Promise.resolve();
const count1 = desk.mac && counter((run) => { sending = desk.typed([run]).catch((e) => console.error(e)); },
  (note) => (note === cur.id ? view.state.doc.toString().split('\n') : null));
function counted(tr) {
  if (!tr.docChanged || !tr.isUserEvent('input.type')) return;
  const { doc } = tr.startState, all = [];
  tr.changes.iterChanges((from, to, _, __, text) => all.push({ from, to, text: text.toString() }));
  const [{ from, to, text }] = all, line = doc.lineAt(from);
  if (all.length > 1 || !text || text.includes('\n')) return;
  count1.typed({ note: cur.id, line: line.number - 1, before: line.text.slice(0, from - line.from), rest: line.text.slice(to - line.from), text, hand: tr.annotation(byKey) });
}

const extensions = () => [
  abbrevExtension,
  keysNow.of(keysFor(S.vim)),
  drawSelection({ cursorBlinkRate: 0 }),
  EditorView.lineWrapping,
  codeFolding({
    preparePlaceholder: (state, range) => state.doc.lineAt(range.to).number - state.doc.lineAt(range.from).number,
    placeholderDOM: (view, onclick, n) => { const e = h('span', { class: 'cm-foldph', title: S.vim ? 'unfold (zo)' : 'show' }, ` ⋯ ${n} line${n === 1 ? '' : 's'}`); e.onclick = onclick; return e; },
  }),
  outlineFold,
  ...(desk.mac ? [pdfField] : []),
  decoPlugin,
  verseHover,
  keymap.of([...historyKeymap, ...defaultKeymap]),
  EditorView.updateListener.of((u) => {
    if (count1) u.transactions.forEach(counted);
    if (u.docChanged) { newSession = false; lastDocChange = Date.now(); dirty = true; scheduleSave(450); markDirty(); }
    else if (u.selectionSet || u.transactions.some((t) => t.effects.length)) scheduleSave(2000);
    if (u.docChanged || u.selectionSet) scheduleOutline();
  }),
  EditorView.domEventHandlers({
    mousedown(e, v) {
      if (!(e.metaKey || e.ctrlKey)) return false;
      const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null) return false;
      const line = v.state.doc.lineAt(pos);
      const to = linkAt(line.text, pos - line.from);
      if (to) { e.preventDefault(); followLink(to); return true; }
      const r = refAt(line.text, pos - line.from);
      if (!r) return false;
      e.preventDefault();
      e.stopPropagation(); // a click outside the popup closes it
      showVersePopup(r, line.from + r.from);
      return true;
    },
  }),
  EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off' }),
];

const blank = () => ({ id: desk.mac ? desk.newName() : uid(), created: Date.now(), saved: false });
const makeState = (doc = '') => EditorState.create({ doc, extensions: extensions() });

function titleOf(text) {
  for (const l of text.split('\n', 50)) {
    const t = l.replace(/^\s*(#+|[IVXLCDM]+\.|[A-Z]\.|\d+\.|>|[-*])\s*/, '').trim();
    if (t) return t.slice(0, 90);
  }
  return 'Untitled';
}

let saveDue = 0;
function scheduleSave(ms) {
  const due = Date.now() + ms;
  if (saveTimer && saveDue <= due) return; // a sooner save is already pending
  clearTimeout(saveTimer);
  saveDue = due;
  saveTimer = setTimeout(saveNow, ms);
}
function markDirty() { $('#dot').classList.toggle('on', dirty); }

const saving = new Map(); // note id -> what is being written now

function snapshot() {
  const state = view.state, text = state.doc.toString(), now = Date.now(), folds = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => { folds.push({ from, to }); });
  return { note: { id: cur.id, title: titleOf(text), text, created: cur.created, updated: now }, state: { json: state.toJSON({ history: historyField }), folds, at: now } };
}

async function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!view || !cur.id || cur.deleted) return;
  if (!view.state.doc.toString().trim() && !cur.saved) { dirty = false; markDirty(); return; } // never persist untouched blanks
  const mine = cur, rec = snapshot(), { note } = rec; // another note may be open when it is done
  const changed = dirty || !mine.saved;
  dirty = false;
  if (changed) saving.set(note.id, rec);
  try {
    const got = changed && await put('notes', note);
    if (got?.locked) mine.locked = true;
    if (desk.mac && got) takeIn(mine, got);
    // the text of a locked note is kept nowhere but in its file
    if (mine.locked) await del('kv', 'state:' + mine.id); else await put('kv', rec.state, 'state:' + mine.id);
    mine.saved = true;
    forget(localStorage, note);
  } catch (e) {
    if (cur === mine) dirty = true; else if (!mine.locked) keep(localStorage, rec);
    if (desk.mac && cur === mine && /is locked/.test(e.message)) {
      // locked on another device while it was being changed here
      mine.locked = true;
      if ($('#overlay').hidden && await askPassword(mine.id, 'This note was locked on another device. Unlock it to save what you wrote.')) scheduleSave(0);
      else msg('not saved: this note is locked now', 8000);
    } else msg('save failed: ' + e.message, 5000);
  }
  if (saving.get(note.id) === rec) saving.delete(note.id);
  markDirty();
}

/** In the Mac app, a note can also change in Vim, on the phone or on another Mac. What desk.js says of that
 *  goes into the editor, with what was typed meanwhile */
function takeIn(mine, got) {
  if (got.copy) {
    del('kv', 'state:' + mine.id);
    mine.id = got.copy;
    return msg(`this note also changed elsewhere; what you wrote is now in “${got.copy.replace(/\.md$/, '')}”`, 8000);
  }
  if (got.theirs === undefined || cur !== mine) return;
  const ours = view.state.doc.toString(), next = merge(got.was, ours, got.theirs);
  if (next === null) return; // the same words: the next save puts this version beside it
  if (next !== ours) {
    const { anchor, head } = view.state.selection.main;
    view.dispatch({ changes: change(ours, next), selection: { anchor: movedTo(ours, next, anchor), head: movedTo(ours, next, head) }, annotations: Transaction.addToHistory.of(false) });
  }
  got.accept();
  dirty = next !== got.theirs;
  markDirty();
}
let missing = 0;
async function lookAgain() {
  const mine = cur, id = cur.id;
  if (!mine.saved || dirty || saving.size) return;
  const got = await desk.notes.look(id).catch(() => null);
  if (cur !== mine || mine.id !== id || !got) { missing = 0; return; }
  if (got.shut) { cur.deleted = true; newNote(); return msg('that note was locked elsewhere; open it again to unlock it', 8000); }
  if (!got.gone) { missing = 0; return takeIn(mine, got); }
  if (++missing < 2) return; // it may only be changing places
  missing = 0;
  mine.saved = false;
  desk.notes.forget(id);
  msg('this note was moved or deleted elsewhere; typing here saves it again', 8000);
}

/** When the page goes away: saves, and keeps a copy of what may not be saved in time */
function leave() {
  if (cur.deleted) return;
  if (!cur.locked) for (const rec of saving.values()) keep(localStorage, rec);
  if (dirty && !cur.locked && (cur.saved || view.state.doc.toString().trim())) keep(localStorage, snapshot());
  if (dirty || cur.saved) saveNow();
}

function openSample() {
  saveNow();
  cur = blank(); // only saved if you edit it
  showState(view, makeState(SAMPLE));
  afterLoad();
  if (!outlineOpen()) toggleOutline(false);
  msg(S.vim ? 'sample outline — gO focuses the outline · o adds a note at a point · zM / zR fold' : 'sample outline — click anywhere and type · click a point at the left to go there', 6000);
}

function newNote() {
  saveNow();
  cur = blank();
  showState(view, makeState(''));
  afterLoad();
}

/** Cmd-click on a link: the web opens in the browser, the rest only where there is a notes folder */
function followLink(to) {
  if (target(to).web) return void window.open(to, '_blank', 'noreferrer');
  if (!desk.mac) return msg('this link opens in jot on the Mac');
  desk.link(to).then((r) => { if (r.path) return openNote(r.path); }).catch((e) => msg(e.message));
}
async function openNote(id) {
  if (id === cur.id) return;
  await saveNow();
  await maybeDropEmpty();
  await showNote(id);
}
async function showNote(id) {
  let [n, st] = await Promise.all([get('notes', id), get('kv', 'state:' + id)]);
  if (n?.shut) {
    if (!await askPassword(id)) { if (!cur.saved) newNote(); return; }
    n = await get('notes', id);
  }
  if (!n) { if (!cur.saved) newNote(); return msg('note not found'); }
  let state;
  try {
    state = st && st.json && st.json.doc === n.text ? EditorState.fromJSON(st.json, { extensions: extensions() }, { history: historyField }) : makeState(n.text);
  } catch { state = makeState(n.text); }
  cur = { id, created: n.created, saved: true, locked: n.locked, hidden: n.hidden };
  showState(view, state);
  if (st && st.folds && st.folds.length) view.dispatch({ effects: st.folds.filter((f) => f.to <= state.doc.length).map((f) => foldEffect.of(f)) });
  afterLoad();
  view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) });
  // for sort:opened; in the Mac app together with Vim and the phone (opened.mjs)
  (desk.mac ? desk.opened(id) : get('kv', 'opened').then((t) => put('kv', { ...t, [id]: Date.now() }, 'opened'))).catch((e) => console.error(e));
}

/* ── locked and hidden notes, in the Mac app: lock.mjs has the key, this page only the text ── */
/** A question over the page. fields: [placeholder, ...] for passwords; resolves to what was typed, or null */
function askFor(text, fields, button) {
  return new Promise((done) => {
    const inputs = fields.map((placeholder) => h('input', { class: 'pal-in', type: 'password', placeholder, autocomplete: 'off' })), note = h('div', { class: 'pal-foot' }, text);
    const form = h('form', { class: 'pal' }, note, ...inputs, h('div', { class: 'pal-foot' }, h('button', { type: 'submit' }, button)));
    let got = null;
    form.addEventListener('submit', (e) => { e.preventDefault(); got = inputs.map((i) => i.value); closeOverlay(); });
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeOverlay(); } });
    openOverlay(form, () => done(got));
    focusLater(inputs[0]);
  });
}
/** Asks for the password if it is not known yet: for this note, or to lock it. False when it was not given */
async function askPassword(id, why = '') {
  const { ready, first, pin } = await desk.state(id), word = first ? 'password or PIN' : pin ? 'PIN' : 'password';
  if (ready) return true;
  let text = first ? 'Choose a password, or a PIN of 6 digits or more. It opens all locked notes. If you forget it, nobody can open them. A PIN is easier to guess for someone who has the file.' : why || 'This note is locked.';
  for (;;) {
    const got = await askFor(text, first ? ['New password or PIN', 'The same again'] : [pin ? 'PIN' : 'Password'], first ? 'Lock' : 'Unlock');
    if (!got || !got[0]) return false;
    if (first && got[0] !== got[1]) { text = 'They were not the same. Choose a password or PIN.'; continue; }
    try { if (await desk.unlock(id, got[0])) return true; text = `That is not the ${word}.`; } catch (e) { text = e.message[0].toUpperCase() + e.message.slice(1) + '.'; }
  }
}
const lockable = () => {
  if (!desk.mac) msg('notes are locked and hidden in jot on the Mac and on the phone');
  else if (!cur.saved) msg('write something first');
  return desk.mac && cur.saved;
};
/** After its file was changed by lock.mjs: read again, with nothing kept of the text before */
async function openAgain() {
  const { id } = cur;
  desk.notes.forget(id);
  await del('kv', 'state:' + id);
  cur = blank();
  await showNote(id);
}
async function lockNote() {
  await saveNow();
  if (!lockable()) return;
  if (cur.locked) {
    await desk.close();
    cur = blank(); showState(view, makeState('')); afterLoad();
    return msg('locked notes are closed; open one to unlock them');
  }
  const { id } = cur;
  if (!await askPassword(id, 'One password or PIN opens all locked notes.') || cur.id !== id) return;
  try {
    const { old } = await desk.lock(id);
    await openAgain();
    if (old && confirm(`Locked. ${old === 1 ? 'An older version' : `${old} older versions`} of it can still be read in the version history on this Mac and in iCloud. Erase ${old === 1 ? 'it' : 'them'} too? This cannot be undone.`)) { msg('erasing…', 60000); msg('locked; ' + await desk.erase(id), 5000); }
    else msg('locked');
  } catch (e) { msg(e.message, 5000); }
}
async function freeNote() {
  await saveNow();
  if (!lockable()) return;
  if (!cur.locked) return msg('this note is not locked');
  if (!confirm('Take the lock off this note for good? Anyone with the notes folder can read it then.')) return;
  try { await desk.free(cur.id); await openAgain(); msg('this note is not locked any more'); } catch (e) { msg(e.message, 5000); }
}
async function hideNote() {
  await saveNow();
  if (!lockable()) return;
  try {
    const on = await desk.hide(cur.id, !isHidden(view.state.doc.toString()));
    await openAgain();
    msg(on ? 'hidden from the list and searches; type is:hidden in the notes list to see it' : 'this note is in the list again', 5000);
  } catch (e) { msg(e.message, 5000); }
}

async function maybeDropEmpty() {
  if (cur.saved && !view.state.doc.toString().trim()) { await del('notes', cur.id); await del('kv', 'state:' + cur.id); }
}

/** Someone with only a few notes gets a hint on an empty page; see .newcomer in style.css */
const welcomeNew = () => count('notes').then((n) => document.body.classList.toggle('newcomer', n < 3)).catch(() => {});
function afterLoad() {
  dirty = false; markDirty();
  outlineCollapsed = new Set();
  renderOutline();
  view.focus();
  welcomeNew();
}

/* ───────────────────────── outline panel ───────────────────────── */
let outlineCollapsed = new Set(), outlineSel = 0, outlineTimer;
const outlineOpen = () => document.body.classList.contains('outline');
const keyOf = (it) => it.marker + it.text;

function scheduleOutline() { clearTimeout(outlineTimer); outlineTimer = setTimeout(renderOutline, 60); }

function renderOutline() {
  const doc = view.state.doc;
  const loc = locate(doc, view.state.selection.main.head);
  if (desk.mac) desk.tell({ title: doc.length ? titleOf(doc.sliceString(0, 3000)) : 'jot' });
  // breadcrumb + where inside the point you are
  const crumb = loc.chain.map((c) => (/^#/.test(c.marker) ? (c.text.length > 24 ? c.text.slice(0, 22) + '…' : c.text) : c.marker.replace(/\.$/, ''))).join(' › ');
  $('#crumb').textContent = crumb ? `${crumb}${loc.within && loc.within.line ? `  ·  ${loc.within.line}/${loc.within.total}` : ''}` : '';
  if (!outlineOpen()) return;
  const { items } = parseOutline(doc);
  const ol = $('#outline');
  if (!items.length) {
    ol.innerHTML = `<div class="ol-empty">No outline yet.<br><br>Lines starting with <b>#</b>, <b>I.</b>, <b>A.</b>, <b>1.</b>, <b>a.</b>, <b>1)</b> become outline points. Take notes on the lines beneath any point.</div>`;
    return;
  }
  const activeIdx = loc.item ? loc.item.idx : -1;
  const chainSet = new Set(loc.chain.map((c) => c.idx));
  let html = '', vis = [];
  for (const it of items) {
    let hidden = false;
    for (let p = it.parent; p; p = p.parent) if (outlineCollapsed.has(keyOf(p))) { hidden = true; break; }
    if (hidden) continue;
    vis.push(it.idx);
    const hasKids = it.children && it.children.length;
    const col = outlineCollapsed.has(keyOf(it));
    const isActive = it.idx === activeIdx;
    const pct = isActive && loc.within ? Math.round((loc.within.line / loc.within.total) * 100) : 0;
    html += `<div class="ol-row${isActive ? ' active' : ''}${chainSet.has(it.idx) ? ' inchain' : ''}${vis.length - 1 === outlineSel ? ' sel' : ''}" data-i="${it.idx}" style="--d:${it.depth}">`
      + `<span class="ol-tw">${hasKids ? (col ? '▸' : '▾') : ''}</span>`
      + `<span class="ol-mk">${escHtml(/^#/.test(it.marker) ? '' : it.marker)}</span>`
      + `<span class="ol-tx">${escHtml(it.text)}</span>`
      + (it.notes ? `<span class="ol-n" title="${it.notes} note line(s)">${it.notes}</span>` : '')
      + (isActive ? `<span class="ol-here" style="--p:${pct}%"></span>` : '')
      + `</div>`;
  }
  ol.innerHTML = html;
  ol._vis = vis;
  if (outlineSel >= vis.length) outlineSel = vis.length - 1;
  const a = ol.querySelector(document.activeElement === ol ? '.sel' : '.active');
  if (a) a.scrollIntoView({ block: 'nearest' });
}

function toggleOutline(focus = S.vim) {
  const open = !outlineOpen();
  document.body.classList.toggle('outline', open);
  if (open) {
    renderOutline();
    if (focus) focusOutline();
  } else view.focus();
  view.requestMeasure();
}

function focusOutline() {
  const ol = $('#outline');
  const vis = ol._vis || [];
  const a = ol.querySelector('.active');
  outlineSel = a ? vis.indexOf(+a.dataset.i) : 0;
  ol.focus();
  renderOutline();
}

function jumpTo(it, insertNote = false) {
  const doc = view.state.doc;
  let pos = it.from;
  if (insertNote) {
    let ln = it.bodyEndLine;
    while (ln > it.line && !doc.line(ln).text.trim()) ln--;
    pos = doc.line(ln).to;
  }
  // unfold the section so the cursor is visible
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  unfoldCode(view);
  for (let p = it.parent; p; p = p.parent) {
    view.dispatch({ selection: { anchor: p.from } }); unfoldCode(view);
  }
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  view.focus();
  if (!insertNote) return;
  if (S.vim) return Vim.handleKey(getCM(view), 'o', 'user');
  const add = '\n' + /^\s*/.exec(doc.lineAt(pos).text)[0];
  view.dispatch({ changes: { from: pos, insert: add }, selection: { anchor: pos + add.length }, userEvent: 'input' });
}

function outlineKey(e) {
  const ol = $('#outline');
  const vis = ol._vis || [];
  const { items } = parseOutline(view.state.doc);
  const it = items[vis[outlineSel]];
  const k = e.key;
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (!S.vim && k.length === 1 && k !== ' ') { if (!e.metaKey && !e.ctrlKey) view.focus(); return; } // letters go into the note
  if (k === 'j' || k === 'ArrowDown') { outlineSel = Math.min(vis.length - 1, outlineSel + 1); stop(); renderOutline(); }
  else if (k === 'k' || k === 'ArrowUp') { outlineSel = Math.max(0, outlineSel - 1); stop(); renderOutline(); }
  else if (k === 'g') { outlineSel = 0; stop(); renderOutline(); }
  else if (k === 'G') { outlineSel = vis.length - 1; stop(); renderOutline(); }
  else if ((k === 'h' || k === 'ArrowLeft') && it) {
    stop();
    if (it.children && !outlineCollapsed.has(keyOf(it))) outlineCollapsed.add(keyOf(it));
    else if (it.parent) outlineSel = vis.indexOf(it.parent.idx);
    renderOutline();
  } else if ((k === 'l' || k === 'ArrowRight') && it) { stop(); outlineCollapsed.delete(keyOf(it)); renderOutline(); }
  else if ((k === ' ' || k === 'z') && it) { stop(); const key = keyOf(it); outlineCollapsed.has(key) ? outlineCollapsed.delete(key) : outlineCollapsed.add(key); renderOutline(); }
  else if (k === 'M') { stop(); for (const i of items) if (i.children) outlineCollapsed.add(keyOf(i)); outlineSel = 0; renderOutline(); }
  else if (k === 'R') { stop(); outlineCollapsed.clear(); renderOutline(); }
  else if (k === 'Enter' && it) { stop(); jumpTo(it); }
  else if ((k === 'o' || k === 'a') && it) { stop(); jumpTo(it, true); }
  else if (k === 'Escape' || k === 'Tab' || (e.ctrlKey && k === '[')) { stop(); view.focus(); }
  else if (k === 'q') { stop(); toggleOutline(); }
}

/* ───────────────────────── overlays (palettes / forms) ───────────────────────── */
let overlayClose = null;
function openOverlay(node, onClose) {
  closeOverlay();
  const ov = $('#overlay');
  ov.replaceChildren(node);
  ov.hidden = false;
  overlayClose = onClose || null;
}
// vim's ex prompt re-focuses the editor after a command runs, so focus overlays a tick later
const focusLater = (el) => { el.focus(); setTimeout(() => el.isConnected && el.focus(), 0); };
function closeOverlay(refocus = true) {
  const ov = $('#overlay');
  if (ov.hidden) return;
  ov.hidden = true;
  ov.replaceChildren();
  const f = overlayClose; overlayClose = null;
  f && f();
  if (refocus) view.focus();
}

/** Generic fuzzy palette. opts: {placeholder, items(query) => [{label, detail, preview, value}], onPick(value, e), keys: {key: fn(value)}} */
function palette(opts) {
  const input = h('input', { class: 'pal-in', placeholder: opts.placeholder || '', spellcheck: 'false' });
  const list = h('div', { class: 'pal-list' });
  const prev = h('div', { class: 'pal-prev' });
  const foot = h('div', { class: 'pal-foot', html: opts.foot || '' });
  const clear = h('button', { type: 'button', class: 'pal-clear', title: 'Clear', 'aria-label': 'Clear the search', html: icon('clear'), onmousedown: (e) => e.preventDefault(), onclick: () => { input.value = ''; sel = 0; draw(); input.focus(); } });
  // opts.orders(query) => [[value, name], ...], opts.order(query): the one in use, opts.onOrder(value)
  const order = opts.orders && h('select', { class: 'pal-order', title: 'Sort (Ctrl-S)', 'aria-label': 'Sort', onchange: () => { opts.onOrder(order.value); sel = 0; draw(); input.focus(); }, onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); input.focus(); } } });
  const box = h('div', { class: 'pal' + (opts.wide ? ' wide' : '') }, h('div', { class: 'pal-top' }, input, clear, order), h('div', { class: 'pal-body' }, list, opts.preview ? prev : null), foot);
  let sel = 0, rows = [], asked = 0;
  const draw = async () => {
    clear.hidden = !input.value;
    if (order) {
      const all = opts.orders(input.value), at = opts.order(input.value);
      order.replaceChildren(...all.map(([value, name]) => h('option', { value }, name)));
      order.value = all.some(([v]) => v === at) ? at : '';
    }
    const n = ++asked, got = await opts.items(input.value);
    if (n !== asked) return; // something more was typed meanwhile
    rows = got;
    if (sel >= rows.length) sel = Math.max(0, rows.length - 1);
    list.innerHTML = rows.map((r, i) => `<div class="pal-row${i === sel ? ' sel' : ''}" data-i="${i}"><div class="pal-l">${r.label}</div>${r.detail ? `<div class="pal-d">${r.detail}</div>` : ''}</div>`).join('') || `<div class="pal-empty">${opts.empty || 'nothing found'}</div>`;
    const s = list.querySelector('.sel'); s && s.scrollIntoView({ block: 'nearest' });
    if (opts.preview) prev.innerHTML = rows[sel] ? rows[sel].preview || '' : '';
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  list.addEventListener('mousedown', (e) => { const r = e.target.closest('.pal-row'); if (r) { e.preventDefault(); sel = +r.dataset.i; opts.onPick(rows[sel].value, e); } });
  input.addEventListener('keydown', (e) => {
    const k = e.key, c = e.ctrlKey || e.metaKey;
    if (k === 'Escape' || (e.ctrlKey && k === '[')) { e.preventDefault(); closeOverlay(); }
    else if (k === 'ArrowDown' || (e.ctrlKey && (k === 'n' || k === 'j'))) { e.preventDefault(); sel = Math.min(rows.length - 1, sel + 1); draw(); }
    else if (k === 'ArrowUp' || (e.ctrlKey && (k === 'p' || k === 'k'))) { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    else if (k === 'Tab' && !e.shiftKey && opts.orders) { e.preventDefault(); order.focus(); }
    else if (opts.keys && c && opts.keys[k.toLowerCase()]) { e.preventDefault(); opts.keys[k.toLowerCase()](rows[sel] && rows[sel].value, input.value, e); }
    else if (k === 'Enter') { e.preventDefault(); if (opts.onEnter) opts.onEnter(rows[sel] && rows[sel].value, input.value, e); else if (rows[sel]) opts.onPick(rows[sel].value, e); }
  });
  openOverlay(box);
  input.value = opts.initial || '';
  focusLater(input);
  draw();
  return { redraw: draw, input, top: () => { sel = 0; draw(); } };
}

const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 30) return Math.floor(s / 86400) + 'd ago';
  return new Date(t).toLocaleDateString();
};

let noteOrder = ''; // the order of the notes list, until the app is closed; a search can say another (sort:created)
async function notesPalette(initial = '') {
  await saveNow();
  // the Mac app may have thousands: there the search is done outside (note-index.mjs)
  let notes = desk.mac ? [] : (await all('notes')).sort((a, b) => b.updated - a.updated);
  const seen = desk.mac ? {} : await get('kv', 'opened') || {}, openedAt = (n) => (desk.mac ? n.opened : seen[n.id]) || 0;
  let armed = null;
  const docs = new Map(), gone = new Set(); // note -> what is searched; deleted here
  const p = palette({
    placeholder: 'Open note…  (Enter open · Ctrl-N new · Ctrl-D delete)',
    initial,
    empty: 'no notes yet — just start typing',
    foot: '<b>Enter</b> open · <b>Ctrl-N</b> new note · <b>Ctrl-D</b> ×2 delete · <b>Ctrl-S</b> sort' + (desk.mac ? ' · <b>is:hidden</b> hidden notes' : ''),
    orders: (q) => orders(!!sortIn(q).words),
    order: (q) => { const s = sortIn(q); return s.by ? (s.by === 'best' ? '' : `${s.back ? '-' : ''}sort:${s.by}`) : noteOrder; },
    onOrder: (o) => { noteOrder = o; },
    items: async (typed) => {
      const said = sortIn(typed), sort = said.by ? said : sortIn(noteOrder), q = said.words;
      const found = desk.mac ? (await desk.notes.find(said.by ? typed : `${typed} ${noteOrder}`)).filter((n) => !gone.has(n.id)).map((item) => ({ item })) : q.trim() ? rank(notes, q, (n) => (docs.get(n) || docs.set(n, prepare(n.title, n.text)).get(n)), true) : notes.map((item) => ({ item }));
      return (desk.mac ? found : sorted(found, sort, { edited: ({ item }) => item.updated, opened: ({ item }) => openedAt(item), created: ({ item }) => item.created, title: ({ item }) => item.title }))
        .slice(0, 200)
        .map(({ item: n }) => {
          let snip = '';
          if (q.trim()) {
            const lines = desk.mac ? [] : n.text.split('\n'), line = desk.mac ? n.line : (lines[bestLine(q, lines)] || '').trim(), i = line.toLowerCase().indexOf(q.trim().toLowerCase().split(/\s+/)[0]);
            snip = escHtml(line.slice(Math.max(0, i - 30), Math.max(0, i) + 60));
          }
          return { label: `${escHtml(n.title)}${n.id === cur.id ? ' <i>(current)</i>' : ''}${armed === n.id ? ' <b class="warn">— Ctrl-D again to delete</b>' : ''}`, detail: `${sort.by === 'created' ? 'created ' + ago(n.created) : sort.by !== 'opened' ? ago(n.updated) : openedAt(n) ? 'opened ' + ago(openedAt(n)) : 'not opened yet'}${snip ? ' · …' + snip + '…' : ''}`, value: n };
        });
    },
    onPick: (n) => { closeOverlay(false); openNote(n.id); },
    keys: {
      // the next order; with Shift, the same one the other way round
      s: (n, q, e) => {
        const all = orders(!!sortIn(q).words).map(([o]) => o), one = noteOrder.replace('-', '');
        const ways = all.filter((o) => o[0] !== '-');
        noteOrder = e.shiftKey ? (noteOrder[0] === '-' ? one : '-' + (one || 'sort:edited')) : ways[(Math.max(0, ways.indexOf(one)) + 1) % ways.length];
        p.top();
      },
      n: () => { closeOverlay(); newNote(); },
      d: async (n) => {
        if (!n) return;
        if (armed !== n.id) { armed = n.id; return p.redraw(); }
        await del('notes', n.id); await del('kv', 'state:' + n.id);
        notes = notes.filter((x) => x.id !== n.id); gone.add(n.id);
        if (n.id === cur.id) { cur.deleted = true; newNote(); }
        armed = null; p.redraw(); msg('deleted “' + n.title + '”');
      },
    },
  });
}

/* ───────────────────────── verses ───────────────────────── */
async function renderVerses(dom, ref) {
  dom.innerHTML = `<div class="v-head">${escHtml(ref.display)}</div><div class="v-load">loading…</div>`;
  try {
    const r = await fetchVerses(ref, S);
    dom._verses = r;
    dom.innerHTML = versesHtml(ref, r);
  } catch (e) {
    dom.innerHTML = `<div class="v-head">${escHtml(ref.display)}</div><div class="v-err">${escHtml(e.message || String(e))}</div>`;
  }
}

const copyText = (text) => (desk.mac ? desk.tell({ copy: text }) : navigator.clipboard.writeText(text));
let popState = null;
function showVersePopup(ref, anchorPos) {
  closePopup();
  const pop = $('#pop');
  const body = h('div', { class: 'v-body' });
  const button = (label, key) => h('button', { type: 'button', onmousedown: (e) => e.preventDefault(), onclick: () => popupDo(key) }, label);
  pop.replaceChildren(body, S.vim
    ? h('div', { class: 'pop-foot', html: '<b>i</b> insert below · <b>a</b> insert inline · <b>y</b> copy · <b>Esc</b> close' })
    : h('div', { class: 'pop-foot buttons' }, button('Insert below', 'i'), button('Insert at cursor', 'a'), button('Copy', 'y'), button('Close', 'q')));
  pop.hidden = false;
  const c = anchorPos != null && view.coordsAtPos(anchorPos);
  const place = () => placeCard(pop, c || { left: window.innerWidth / 2 - 280, top: 40, bottom: 40 });
  const mine = popState = { ref, body, anchorPos };
  place();
  renderVerses(body, ref).then(() => { if (popState === mine) place(); });
}
function closePopup() { $('#pop').hidden = true; popState = null; }

function verseText(r, style) {
  if (style === 'inline') return r.verses.map((v) => v.text).join(' ');
  return r.verses.map((v) => `> ${v.ref} ${v.text}`).join('\n');
}

/** What a key in the verse popup does, or its button; false if the key does nothing there */
function popupDo(k) {
  const r = popState.body._verses;
  if (k === 'q') closePopup();
  else if (k === 'y' && r) { copyText(r.verses.map((v) => `${v.ref} ${v.text}`).join('\n')); msg('copied'); closePopup(); }
  else if ((k === 'i' || k === 'a') && r) {
    if (k === 'i' && !S.vim) putBelow(view, popState.anchorPos ?? view.state.selection.main.head, verseText(r, 'block'));
    else if (k === 'a' || typing()) {
      const pos = view.state.selection.main.head;
      const t = (k === 'a' ? '“' + verseText(r, 'inline') + '”' : '\n' + verseText(r, 'block') + '\n');
      view.dispatch({ changes: { from: pos, insert: t }, selection: { anchor: pos + t.length } });
    } else {
      const line = view.state.doc.lineAt(popState.anchorPos ?? view.state.selection.main.head);
      const t = '\n' + verseText(r, 'block');
      view.dispatch({ changes: { from: line.to, insert: t }, selection: { anchor: line.to + 1 } });
    }
    closePopup();
    view.focus();
  } else return false;
  return true;
}

function popupKey(e) {
  if (!popState) return false;
  const k = e.key;
  // without Vim, letters are text; Enter and Space on a button press it
  if (!S.vim && $('#pop').contains(document.activeElement) && ['Tab', 'Enter', ' '].includes(k)) return true;
  if (k === 'Escape' || (e.ctrlKey && k === '[')) closePopup();
  else if (S.vim && popupDo(k)) { /* done */ }
  else if ((S.vim && k === 'j') || k === 'ArrowDown') $('#pop').scrollBy(0, 60);
  else if ((S.vim && k === 'k') || k === 'ArrowUp') $('#pop').scrollBy(0, -60);
  else if (['Meta', 'Shift', 'Control', 'Alt'].includes(k)) return true;
  else { closePopup(); return false; }
  e.preventDefault(); e.stopPropagation();
  return true;
}

function verseAtCursor() {
  const pos = view.state.selection.main.head;
  const line = view.state.doc.lineAt(pos);
  let r = refAt(line.text, pos - line.from);
  if (!r) { // nearest ref on the line
    const refs = [...findRefs(line.text)];
    r = refs.find((x) => x.from >= pos - line.from) || refs[refs.length - 1];
  }
  if (r) showVersePopup(r, line.from + r.from);
  else verseLookup();
}

function verseLookup(initial = '') {
  palette({
    placeholder: 'Verse reference… e.g. Rom. 8:2; 10:4 or Eph 1:22-23',
    initial,
    empty: 'type a reference',
    items: (q) => { const r = parseQuery(q); return r ? [{ label: escHtml(r.display), detail: 'Enter to view', value: r }] : []; },
    onPick: (r) => { closeOverlay(); showVersePopup(r, view.state.selection.main.head); },
  });
}

/* ───────────────────────── quotes ───────────────────────── */
let lastQuoteQuery = '';
// in the Mac app, quotes are those of the quote folder and the footnotes, as in Vim
const onMinistryBooks = desk.mac ? (q) => desk.ministry(q).catch((e) => msg(e.message)) : searchMinistryBooks;
async function quotePalette() {
  const wasInsert = typing();
  await loadQuotes();
  let armed = null;
  const insert = (q, style) => {
    closeOverlay();
    const text = formatQuote(q, style);
    const pos = view.state.selection.main.head;
    if (!S.vim && style !== 'inline') putBelow(view, pos, text);
    else if (style === 'inline' || wasInsert) {
      view.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length } });
    } else {
      const line = view.state.doc.lineAt(pos);
      const t = '\n' + text;
      view.dispatch({ changes: { from: line.to, insert: t }, selection: { anchor: line.to + t.length } });
    }
  };
  const p = palette({
    placeholder: 'Search your quotes…  (prefix wn / wl / ls to filter CWWN, CWWL, Life-study)',
    initial: lastQuoteQuery,
    wide: true,
    preview: true,
    empty: desk.mac ? 'No matching quotes. Type a few words · <b>Ctrl-N</b> add one · <b>Ctrl-O</b> search ministrybooks.org' : 'No matching quotes. <b>Ctrl-N</b> add one · <b>Ctrl-O</b> search ministrybooks.org · ' + (S.vim ? '<b>:importbook</b> load .txt or .md books you own' : 'add books you own in Settings'),
    foot: desk.mac ? '<b>Enter</b> insert block · <b>Shift-Enter</b> inline · <b>Ctrl-N</b> new · <b>Ctrl-O</b> search ministrybooks.org' : '<b>Enter</b> insert block · <b>Shift-Enter</b> inline · <b>Ctrl-N</b> new · <b>Ctrl-E</b> edit · <b>Ctrl-D</b>×2 delete · <b>Ctrl-O</b> search ministrybooks.org',
    items: async (q) => {
      lastQuoteQuery = q;
      return (desk.mac ? q.trim() ? await desk.quotes(q) : [] : searchQuotes(q)).map((x) => ({
        label: `${escHtml(x.text.slice(0, 140))}${x.text.length > 140 ? '…' : ''}${armed === x.id ? ' <b class="warn">— Ctrl-D again to delete</b>' : ''}`,
        detail: escHtml(x.cite || [x.source, x.loc].filter(Boolean).join(' · ')),
        preview: `<div class="q-text">${escHtml(x.text)}</div><div class="q-src">— ${escHtml(formatQuote(x).split('\n').pop().slice(4))}</div>${x.tags ? `<div class="q-tags">${escHtml(x.tags)}</div>` : ''}`,
        value: x,
      }));
    },
    onPick: (q, e) => insert(q, e && e.shiftKey ? 'inline' : 'block'),
    onEnter: (q, query, e) => { if (q) insert(q, e.shiftKey ? 'inline' : 'block'); else if (query.trim()) onMinistryBooks(query.replace(/^(wn|wl|ls):?\s+/i, '')); },
    keys: {
      n: () => addQuoteForm({ text: '' }),
      ...(desk.mac ? {} : { e: (q) => q && addQuoteForm(q) }),
      o: (_, query) => onMinistryBooks(query.replace(/^(wn|wl|ls):?\s+/i, '') || 'Christ'),
      d: async (q) => {
        if (!q || desk.mac) return;
        if (armed !== q.id) { armed = q.id; return p.redraw(); }
        await deleteQuote(q.id); armed = null; p.redraw(); msg('quote deleted');
      },
    },
  });
}

function addQuoteForm(q = {}) {
  const ta = h('textarea', { class: 'f-text', placeholder: 'Paste the excerpt…', rows: 8 });
  ta.value = q.text || '';
  const dl = h('datalist', { id: 'srcs' });
  dl.innerHTML = sourceSuggestions().map((s) => `<option value="${escHtml(s)}">`).join('');
  const src = h('input', { class: 'f-in', list: 'srcs', placeholder: 'Source — e.g. CWWN, vol. 38  ·  CWWL, 1965, vol. 2  ·  Life-study of Romans' });
  src.value = q.source || localStorage.getItem('lw.lastSource') || '';
  const loc = h('input', { class: 'f-in', placeholder: 'Location — e.g. msg. 12, p. 145, ch. 3' });
  loc.value = q.loc || '';
  const tags = h('input', { class: 'f-in', placeholder: 'Tags (optional)' });
  tags.value = q.tags || '';
  const save = async () => {
    if (!ta.value.trim()) return msg('quote text is empty');
    localStorage.setItem('lw.lastSource', src.value.trim());
    const from = src.value.trim();
    if (desk.mac) {
      if (!from) return msg('say where it is from');
      try { await desk.addQuote(ta.value, [authorOf(from), from, loc.value.trim()].filter(Boolean).join(', ')); } catch (e) { return msg(e.message, 5000); }
    } else await saveQuote({ ...q, text: ta.value.trim(), source: src.value.trim(), loc: loc.value.trim(), tags: tags.value.trim() });
    closeOverlay();
    msg('quote saved to library');
  };
  const box = h('div', { class: 'pal form' },
    h('div', { class: 'f-title' }, q.id ? 'Edit quote' : 'Add quote to library'),
    ta, src, loc, desk.mac ? null : tags, dl,
    h('div', { class: 'pal-foot', html: '<b>Cmd/Ctrl-Enter</b> save · <b>Esc</b> cancel · tip: copy a paragraph on ministrybooks.org, then ' + (S.vim ? '<b>:addquote</b> pastes it' : 'paste it here') }));
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeOverlay(); }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
  });
  openOverlay(box);
  focusLater(ta.value ? src : ta);
}

async function addQuoteFromSelectionOrClipboard() {
  const s = view.state.selection.main;
  let text = view.state.sliceDoc(s.from, s.to);
  if (S.vim && getCM(view).state.vim.visualMode) Vim.exitVisualMode(getCM(view));
  if (!text.trim()) { try { text = await navigator.clipboard.readText(); } catch { text = ''; } }
  addQuoteForm({ text: text.replace(/^> ?/gm, '').trim() });
}

/* ───────────────────────── abbreviations ───────────────────────── */
async function loadAbbrevsFromCache() {
  const t = await get('kv', 'abbrev');
  if (t) applyAbbrev(t.text, true);
}
function applyAbbrev(text, quiet) {
  const { count, other } = loadAbbrevText(text);
  const n = runVimLines(view, other);
  if (!quiet && (count || n)) msg(`${count.toLocaleString()} abbreviations loaded${n ? `, ${n} vim commands` : ''}`);
}
async function syncAbbrevFromServer(quiet = true) {
  try {
    const r = desk.mac ? null : await fetch('abbrev.vim', { cache: 'no-cache' });
    if (r && !r.ok) throw new Error('not served');
    const text = r ? await r.text() : await desk.abbrev();
    const prev = await get('kv', 'abbrev');
    if (!prev || prev.text !== text || !quiet) {
      await put('kv', { text, at: Date.now(), from: 'server' }, 'abbrev');
      applyAbbrev(text, quiet && !!prev);
    }
    return true;
  } catch { return false; }
}
function pickFile(accept, multiple = false) {
  return new Promise((res) => {
    const i = h('input', { type: 'file', accept });
    if (multiple) i.multiple = true;
    i.onchange = () => res([...i.files]);
    i.click();
  });
}
async function sourceAbbrevFile() {
  const [f] = await pickFile('.vim,.txt,text/plain');
  if (!f) return;
  const text = await f.text();
  await put('kv', { text, at: Date.now(), from: f.name }, 'abbrev');
  applyAbbrev(text);
}

/* ───────────────────────── settings UI ───────────────────────── */
function settingsPanel() {
  const row = (label, input) => h('label', { class: 's-row' }, h('span', {}, label), input);
  const sel = (key, opts) => {
    const s = h('select', {});
    s.innerHTML = opts.map(([v, l]) => `<option value="${escHtml(v)}"${String(S[key]) === String(v) ? ' selected' : ''}>${escHtml(l)}</option>`).join('');
    s.onchange = () => { S[key] = s.value; applySettings(); };
    return s;
  };
  const num = (key, min, max, step) => {
    const i = h('input', { type: 'number', min, max, step });
    i.value = S[key];
    i.oninput = () => { S[key] = +i.value; applySettings(); };
    return i;
  };
  const txt = (key, ph, type = 'text') => {
    const i = h('input', { type, placeholder: ph });
    i.value = S[key];
    i.oninput = () => { S[key] = i.value.trim(); applySettings(); };
    return i;
  };
  // on the Mac the login is not this page's own: the preview, PDFs and the phone use it too
  const lsm = desk.mac ? [h('input', { type: 'text', placeholder: 'app id', disabled: true }), h('input', { type: 'password', placeholder: 'token', disabled: true })] : [txt('lsmId', 'app id'), txt('lsmToken', 'token', 'password')];
  if (desk.mac) desk.login().then(({ id, token }) => {
    [id, token].forEach((v, i) => { lsm[i].value = v; lsm[i].disabled = false; lsm[i].oninput = () => desk.setLogin(lsm[0].value, lsm[1].value).catch((e) => msg(e.message)); });
  }, (e) => msg(e.message));
  const fontSel = sel('font', Object.keys(FONTS).map((f) => [f, f]));
  [...fontSel.options].forEach((o) => (o.style.fontFamily = FONTS[o.value]));
  const editing = h('select', {}, h('option', { value: 'plain' }, 'Click and type'), h('option', { value: 'vim' }, 'Vim keys'));
  editing.value = S.vim ? 'vim' : 'plain';
  editing.onchange = () => (desk.mac ? switchToVim() : setVim(editing.value === 'vim'));
  const button = (label, fn) => h('button', { type: 'button', onclick: fn }, label);
  const status = h('input', { type: 'checkbox' }); status.checked = S.status; status.onchange = () => { S.status = status.checked; applySettings(); };
  const room = h('div', {});
  if (desk.mac) desk.storage().then((s) => { room.innerHTML = storageHtml(s); }, (e) => console.error(e));
  else Promise.all([all('notes'), navigator.storage?.estimate?.()]).then(([ns, has]) => {
    const rows = [[`${ns.length.toLocaleString('en-US')} note${ns.length === 1 ? '' : 's'}`, new Blob(ns.map((n) => n.text)).size], ...(has?.usage ? [['All that jot keeps in this browser', has.usage]] : [])];
    room.innerHTML = `<dl class="storage">${rows.map(([k, n]) => `<div><dt>${k}</dt><dd>${size(n)}</dd></div>`).join('')}</dl>`;
  }).catch((e) => console.error(e));
  const box = h('div', { class: 'pal form settings' },
    h('div', { class: 'f-title' }, 'Settings', h('button', { class:'finish-settings', onclick: () => closeOverlay() }, 'Done')),
    row('Editing', editing),
    row('Font', fontSel),
    row('Custom font', txt('customFont', "any installed font, e.g. 'EB Garamond'")),
    row('Size (px)', num('size', 10, 48, 1)),
    row('Line height', num('lh', 1, 2.6, 0.05)),
    row('Text width (ch)', num('width', 30, 200, 2)),
    row('Theme', sel('theme', [['system', 'System'], ['dark', 'Dark'], ['black', 'Pure black'], ['light', 'Light'], ['sepia', 'Sepia']])),
    row('Status line', status),
    h('div', { class: 's-sec' }, `Bible source (only used when the build has no local Recovery Version text)${desk.mac ? '; the preview, PDFs and the phone use the same LSM login' : ''}`),
    row('LSM app id', lsm[0]),
    row('LSM token', lsm[1]),
    row('Fallback Bible', sel('translation', [['kjv', 'KJV'], ['asv', 'ASV'], ['web', 'WEB'], ['darby', 'Darby'], ['ylt', "Young's Literal"]])),
    h('div', { class: 's-sec' }, `Abbreviations: ${abbrevs.size.toLocaleString()} loaded`),
    h('div', { class: 's-btns' },
      h('button', { onclick: () => syncAbbrevFromServer(false).then((ok) => !ok && msg('no server copy — use “Load file…”')) }, 'Reload ~/.abbrev.vim'),
      desk.mac ? null : h('button', { onclick: sourceAbbrevFile }, 'Load file…')),
    h('div', { class: 's-sec' }, desk.mac ? 'Notes are files in the notes folder, with earlier versions; Vim and the phone use the same ones' : 'Notes are kept in this browser: clearing its data deletes them'),
    room,
    h('div', { class: 's-btns' }, ...(desk.mac ? [button('Show in Finder', () => saveNow().then(() => desk.reveal(cur.saved ? cur.id : '')))] : [
      button('Back up everything', exportAll),
      button('Restore or import…', importAll),
      button('Save this note as a file', saveAs),
      button('Import books to quote…', importBooks)]),
      button('Delete this note', () => { if (confirm(`Delete “${titleOf(view.state.doc.toString())}”?`)) { closeOverlay(); deleteNote(); } })),
    h('div', { class: 'pal-foot', html: '<b>Esc</b> close · changes apply instantly' }));
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeOverlay(); } });
  openOverlay(box);
  focusLater(editing);
}

/* ───────────────────────── import / export ───────────────────────── */
function download(name, text, type = 'application/json') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function exportAll() {
  await saveNow();
  const notes = await all('notes');
  const quotes = await loadQuotes();
  download(`jot-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ v: 1, notes, quotes: quotes.filter((q) => q.kind !== 'book').map(({ _s, ...q }) => q) }, null, 1));
}
const saveAs = (name) => download(((typeof name === 'string' && name) || titleOf(view.state.doc.toString())).replace(/[\\/:*?"<>|]/g, '') + '.md', view.state.doc.toString(), 'text/markdown');
async function deleteNote() {
  const { id, saved } = cur;
  cur.deleted = true; // or it would be saved again
  if (saved) { await desk.notes?.idle(); await del('notes', id); await del('kv', 'state:' + id); }
  forget(localStorage, { id, updated: Infinity });
  newNote(); msg(desk.mac ? 'moved to the trash (kept for 30 days)' : 'note deleted');
}
async function importAll() {
  const files = await pickFile('.json,.md,.txt', true);
  let nn = 0, nq = 0;
  for (const f of files) {
    const text = await f.text();
    if (f.name.endsWith('.json')) {
      const j = JSON.parse(text);
      for (const n of j.notes || []) { await put('notes', n); nn++; }
      if (j.quotes) { await importQuotes(j.quotes); nq += j.quotes.length; }
      if (Array.isArray(j) && j[0] && j[0].text) { await importQuotes(j); nq += j.length; }
    } else {
      const t = Date.now();
      await put('notes', { id: uid(), title: titleOf(text), text, created: f.lastModified || t, updated: f.lastModified || t }); nn++;
    }
  }
  msg(`imported ${nn} notes, ${nq} quotes`);
}
async function importBooks() {
  const files = await pickFile('.txt,.md,text/plain', true);
  let n = 0;
  for (const f of files) {
    const qs = bookToQuotes(await f.text(), f.name.replace(/\.(txt|md)$/i, '').replace(/[_]+/g, ' '));
    await importQuotes(qs); n += qs.length;
  }
  if (files.length) msg(`${n.toLocaleString()} paragraphs indexed from ${files.length} book(s) — search with :quote`);
}

/* ───────────────────────── fullscreen ───────────────────────── */
async function toggleFullscreen() {
  if (document.fullscreenElement) return document.exitFullscreen();
  await document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  // keep Esc for vim instead of exiting fullscreen (Chromium; hold Esc to exit)
  try { await navigator.keyboard.lock(['Escape']); } catch {}
}

/* ───────────────────────── help ───────────────────────── */
const HELP = `
<h3>jot</h3>
<table>
<tr><th colspan=2>Notes</th></tr>
<tr><td>Space f · Cmd-P · :e · :ls</td><td>open / search notes</td></tr>
<tr><td>Space n · :enew</td><td>new blank note</td></tr>
<tr><td>:w · :q</td><td>(always autosaved) · close → new note</td></tr>
<tr><td>:rmnote</td><td>delete current note</td></tr>
<tr><td>:tutorial</td><td>guided lessons, in a new tab</td></tr>
<tr><td>:sample</td><td>open a sample outline to play with</td></tr>
<tr><td>u · Ctrl-R</td><td>undo / redo — history survives closing</td></tr>
<tr><th colspan=2>Outline · folding</th></tr>
<tr><td>gO · Space o · Cmd-\\</td><td>outline panel (j/k h/l Enter, o = add note at point, M/R collapse/expand all)</td></tr>
<tr><td>za zc zo zM zR</td><td>fold toggle / close / open / all / none</td></tr>
<tr><td>zn · zN</td><td>fold only this point's notes / all notes; again to open</td></tr>
<tr><td>]] [[ · zj zk</td><td>next / previous outline point</td></tr>
<tr><th colspan=2>Bible · verses</th></tr>
<tr><td>K · Cmd-click · Cmd-K</td><td>show verses for reference under cursor (hover also works)</td></tr>
<tr><td>Space v · :bible Rom 8:2</td><td>look up any reference</td></tr>
<tr><td>in popup</td><td>i insert below · a inline · y copy</td></tr>
<tr><th colspan=2>Ministry quotes</th></tr>
<tr><td>Space q · Cmd-' · :quote</td><td>search & insert a quote (wn / wl / ls prefix filters)</td></tr>
<tr><td>Space a · :addquote</td><td>save selection (or clipboard) as a quote</td></tr>
<tr><td>:importbook</td><td>index .txt or .md books you own for quoting</td></tr>
<tr><th colspan=2>Command line ( : )</th></tr>
<tr><td>type</td><td>faint completion appears, recently used commands first (args too: :font, :theme, :e, :bible)</td></tr>
<tr><td>Tab · Shift-Tab · →</td><td>cycle inline matches · accept</td></tr>
<tr><td>Ctrl-F · Ctrl-B</td><td>cycle through all suggestions</td></tr>
<tr><td>Enter</td><td>run, including the completion (q, w, e, s… keep their vim meaning)</td></tr>
<tr><td>↑ ↓ · Ctrl-P Ctrl-N</td><td>recall the last 100 distinct commands (kept across sessions)</td></tr>
<tr><td>Ctrl-W · Ctrl-U</td><td>delete word · clear line</td></tr>
<tr><th colspan=2>Other</th></tr>
<tr><td>:fs · Space F · F11</td><td>fullscreen</td></tr>
<tr><td>:plain</td><td>click and type, without Vim (Settings → Editing brings it back)</td></tr>
<tr><td>Space , · :settings</td><td>font, size, width, theme, LSM token</td></tr>
<tr><td>:source · :T · :NT</td><td>reload ~/.abbrev.vim · clear abbreviations</td></tr>
<tr><td>:ab lhs rhs</td><td>add an abbreviation (Ctrl-V before a space skips expansion)</td></tr>
<tr><td>:export · :import</td><td>backup / restore everything (JSON) · import .md/.txt</td></tr>
</table>`;
// The same without Vim. Mod is Cmd on a Mac, Ctrl elsewhere.
const MAC = /Mac|iP/.test(navigator.platform), MOD = MAC ? 'Cmd' : 'Ctrl';
const PLAIN_HELP = `
<table>
<tr><th colspan=2>Writing</th></tr>
<tr><td>click</td><td>put the cursor there and type; notes save by themselves</td></tr>
<tr><td># · I. · A. · 1. · a.</td><td>at the start of a line: a title, or a point of the outline</td></tr>
<tr><td>Enter</td><td>after a point, start the next one; again, write a note instead</td></tr>
<tr><td>Tab · Shift-Tab</td><td>move the point a level down / up; indent other lines</td></tr>
<tr><td>${MOD}-Z · ${MAC ? 'Shift-Cmd-Z' : 'Ctrl-Y'}</td><td>undo / redo — history survives closing</td></tr>
<tr><td>${MOD}-F</td><td>find and replace in this note</td></tr>
<tr><th colspan=2>Notes · outline</th></tr>
${desk.mac ? '<tr><td>Cmd-N</td><td>new note, in a window of its own</td></tr>' : ''}
<tr><td>${desk.mac ? 'Cmd-O' : MOD + '-P'}</td><td>open / search notes</td></tr>
<tr><td>${MOD}-\\</td><td>outline panel; click a point to go there, Alt-click to add a note to it</td></tr>
<tr><td>${MAC ? 'Cmd-Alt-[ · Cmd-Alt-]' : 'Ctrl-Shift-[ · Ctrl-Shift-]'}</td><td>hide / show what is under this point</td></tr>
<tr><th colspan=2>Bible · quotes</th></tr>
<tr><td>hover</td><td>over a reference: read the verses</td></tr>
<tr><td>${MOD}-click · ${MOD}-K</td><td>open the verses of a reference, to insert or copy them</td></tr>
<tr><td>${MOD}-'</td><td>search & insert a quote</td></tr>
<tr><th colspan=2>Other</th></tr>
<tr><td>${MOD}-,</td><td>settings: font, theme, ${desk.mac ? 'Vim' : 'backup, Vim keys'}</td></tr>
</table>`;
// Searchable help: type to filter (all words must match a row or its section title).
// ↑/↓ or Ctrl-N/P scroll, Esc closes. `:help fold` opens it pre-filtered.
// In its own tab, so the note stays where it was; in this one if the browser blocks that.
const openTutorial = async () => { if (!window.open('tutorial.html', 'jot-tutorial')) { await saveNow(); location.href = 'tutorial.html'; } };
function showHelp(query = '') {
  const input = h('input', { class: 'pal-in', placeholder: 'Search help…  (e.g. fold, verse, quote, undo)', spellcheck: 'false' });
  const body = h('div', { class: 'help', html: S.vim ? HELP : PLAIN_HELP });
  const empty = h('div', { class: 'pal-empty', hidden: '' }, 'no matching keys or commands');
  const count = h('div', { class: 'pal-foot' });
  const learn = h('button', { class: 'help-learn', type: 'button' }, S.vim ? 'New here? Start the tutorial' : 'New here? Try a sample outline');
  learn.onclick = S.vim ? openTutorial : () => { closeOverlay(); openSample(); };
  const box = h('div', { class: 'pal form helpbox' }, input, learn, body, empty, count);
  const rows = [];
  let section = null;
  for (const tr of body.querySelectorAll('tr')) {
    const th = tr.querySelector('th');
    if (th) { section = { tr, title: th.textContent.toLowerCase(), rows: [] }; continue; }
    const tds = [...tr.querySelectorAll('td')].map((td) => ({ td, text: td.textContent }));
    const r = { tr, tds, hay: tds.map((t) => t.text).join(' ').toLowerCase(), section };
    rows.push(r);
    section && section.rows.push(r);
  }
  const total = rows.length;
  const mark = (text, words) => {
    let out = escHtml(text);
    for (const w of words) out = out.replace(new RegExp('(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![^<]*>)', 'gi'), '<mark>$1</mark>');
    return out;
  };
  const filter = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const r of rows) {
      const ok = !words.length || words.every((w) => r.hay.includes(w) || (r.section && r.section.title.includes(w)));
      r.tr.hidden = !ok;
      for (const t of r.tds) t.td.innerHTML = words.length && ok ? mark(t.text, words) : escHtml(t.text);
      if (ok) shown++;
    }
    for (const tr of body.querySelectorAll('tr')) if (tr.querySelector('th')) {
      let n = tr.nextElementSibling, any = false;
      while (n && !n.querySelector('th')) { if (!n.hidden) any = true; n = n.nextElementSibling; }
      tr.hidden = !any;
    }
    empty.hidden = shown > 0;
    count.innerHTML = words.length ? `<b>${shown}</b> of ${total} · <b>Esc</b> clear / close` : `${total} keys & commands · type to search · <b>Esc</b> close`;
    body.scrollTop = 0;
  };
  input.addEventListener('input', filter);
  input.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'Escape' || (e.ctrlKey && k === '[')) { e.preventDefault(); if (input.value) { input.value = ''; filter(); } else closeOverlay(); }
    else if (k === 'ArrowDown' || (e.ctrlKey && (k === 'n' || k === 'j'))) { e.preventDefault(); body.scrollBy(0, 60); }
    else if (k === 'ArrowUp' || (e.ctrlKey && (k === 'p' || k === 'k'))) { e.preventDefault(); body.scrollBy(0, -60); }
    else if (k === 'PageDown' || (e.ctrlKey && k === 'd')) { e.preventDefault(); body.scrollBy(0, body.clientHeight * 0.8); }
    else if (k === 'PageUp' || (e.ctrlKey && k === 'u')) { e.preventDefault(); body.scrollBy(0, -body.clientHeight * 0.8); }
  });
  openOverlay(box);
  input.value = query;
  filter();
  focusLater(input);
}

/* ───────────────────────── vim integration ───────────────────────── */
function setupVim() {
  // run after vim has closed its prompt (some commands replace the editor state)
  const ex = (name, prefix, fn) => Vim.defineEx(name, prefix, (cm, p) => { const a = p.argString ? p.argString.trim() : ''; setTimeout(() => fn(a, p), 0); });
  ex('write', 'w', () => { saveNow(); msg('saved (autosave is always on)'); });
  ex('wq', 'wq', () => newNote());
  ex('quit', 'q', () => newNote());
  ex('x', 'x', () => newNote());
  ex('enew', 'ene', () => newNote());
  ex('new', 'new', () => newNote());
  ex('edit', 'e', (a) => notesPalette(a));
  ex('ls', 'ls', () => notesPalette());
  ex('buffers', 'buffers', () => notesPalette());
  ex('notes', 'notes', () => notesPalette());
  ex('rmnote', 'rmn', deleteNote);
  ex('Lock', 'Lock', lockNote);
  ex('Unlock', 'Unlock', freeNote);
  ex('Hide', 'Hide', hideNote);
  ex('plain', 'plain', () => { setVim(false); msg('click and type — Settings → Editing brings Vim back', 5000); });
  ex('outline', 'outl', () => toggleOutline());
  ex('fs', 'fs', toggleFullscreen);
  ex('fullscreen', 'full', toggleFullscreen);
  ex('bible', 'bi', (a) => { const r = a && parseQuery(a); r ? showVersePopup(r, view.state.selection.main.head) : verseLookup(a); });
  ex('verse', 'vers', (a) => { const r = a && parseQuery(a); r ? showVersePopup(r, view.state.selection.main.head) : verseLookup(a); });
  ex('quote', 'quo', quotePalette);
  ex('addquote', 'addq', addQuoteFromSelectionOrClipboard);
  ex('importbook', 'importb', importBooks);
  ex('export', 'exp', exportAll);
  ex('import', 'imp', importAll);
  ex('saveas', 'sav', saveAs);
  ex('settings', 'setti', settingsPanel);
  ex('prefs', 'pref', settingsPanel);
  ex('font', 'font', (a) => {
    if (!a) return settingsPanel();
    const k = Object.keys(FONTS).find((f) => f.toLowerCase().startsWith(a.toLowerCase()));
    if (k) { S.font = k; S.customFont = ''; } else S.customFont = a;
    applySettings(); msg('font: ' + (k || a));
  });
  ex('theme', 'them', (a) => { S.theme = a || (S.theme === 'dark' ? 'light' : 'dark'); applySettings(); });
  ex('help', 'h', (a) => showHelp(a));
  ex('sample', 'samp', openSample);
  ex('tutorial', 'tut', openTutorial);
  ex('source', 'so', async () => { if (!(await syncAbbrevFromServer(false))) sourceAbbrevFile(); });
  ex('T', 'T', async () => { if (!(await syncAbbrevFromServer(false))) await loadAbbrevsFromCache(); msg(`${abbrevs.size.toLocaleString()} abbreviations on`); });
  ex('NT', 'NT', () => { abbrevs.clear(); msg('abbreviations off (:T to reload)'); });
  const abCmd = (a) => {
    if (!a) return msg(`${abbrevs.size.toLocaleString()} abbreviations`);
    loadAbbrevText('iab ' + a, { clear: false });
    get('kv', 'abbrev').then((t) => put('kv', { ...(t || { from: 'ex' }), text: ((t && t.text) || '') + '\niabbrev ' + a, at: Date.now() }, 'abbrev'));
    msg('abbreviation added');
  };
  ex('abbreviate', 'ab', abCmd);
  ex('iabbrev', 'iab', abCmd);
  ex('inoreabbrev', 'inorea', abCmd);
  ex('iabclear', 'iabc', () => { abbrevs.clear(); msg('abbreviations cleared (session)'); });
  ex('unabbreviate', 'una', (a) => { abbrevs.delete(a); });
  ex('iunabbrev', 'iuna', (a) => { abbrevs.delete(a); });

  Vim.unmap('<Space>'); // Space is the leader key here (default: same as l)
  const action = (name, fn, keys, ctx = 'normal') => {
    Vim.defineAction(name, (cm, args) => fn(cm, args));
    for (const k of [].concat(keys)) Vim.mapCommand(k, 'action', name, {}, { context: ctx });
  };
  action('lwVerse', () => verseAtCursor(), 'K');
  action('lwOutline', () => toggleOutline(), ['gO', '<Space>o']);
  action('lwNotes', () => notesPalette(), '<Space>f');
  action('lwNew', () => newNote(), '<Space>n');
  action('lwQuote', () => quotePalette(), '<Space>q');
  action('lwAddQuote', () => addQuoteFromSelectionOrClipboard(), '<Space>a');
  action('lwAddQuoteV', () => addQuoteFromSelectionOrClipboard(), '<Space>a', 'visual');
  action('lwLookup', () => verseLookup(), '<Space>v');
  action('lwFull', () => toggleFullscreen(), '<Space>F');
  action('lwSettings', () => settingsPanel(), '<Space>,');
  action('lwHelp', () => showHelp(), '<Space>?');
  action('lwFoldToggle', () => toggleFold(view), ['za', 'zA']);
  action('lwFoldClose', () => foldCode(view), ['zc', 'zC']);
  action('lwFoldOpen', () => unfoldCode(view), ['zo', 'zO', 'zv']);
  // zM: fold the shallowest outline level that has more than one point (so a single
  // "# Title" containing everything doesn't swallow the whole note)
  action('lwFoldAll', () => foldPoints(view), 'zM');
  action('lwUnfoldAll', () => unfoldAll(view), 'zR');
  action('lwFoldNotes', () => { if (!foldNotes(view, false)) msg('no notes under this point'); }, 'zn');
  action('lwFoldAllNotes', () => { if (!foldNotes(view, true)) msg('no notes to fold'); }, 'zN');
  const nextPoint = (dir) => {
    const { items } = parseOutline(view.state.doc);
    const ln = view.state.doc.lineAt(view.state.selection.main.head).number;
    const it = dir > 0 ? items.find((i) => i.line > ln) : [...items].reverse().find((i) => i.line < ln);
    if (it) view.dispatch({ selection: { anchor: it.from }, effects: EditorView.scrollIntoView(it.from, { y: 'center' }) });
  };
  action('lwNextPoint', () => nextPoint(1), [']]', 'zj']);
  action('lwPrevPoint', () => nextPoint(-1), ['[[', 'zk']);
}

/* ───────────────────────── global keys ───────────────────────── */
function globalKeys(e) {
  if (popupKey(e)) return;
  const ov = $('#overlay');
  if (!ov.hidden) {
    if (!ov.contains(document.activeElement)) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') closeOverlay(); else (ov.querySelector('input,textarea,select,[tabindex]') || ov).focus();
    }
    return;
  }
  if (document.activeElement === $('#outline')) return outlineKey(e);
  const mod = e.metaKey || e.ctrlKey;
  if (!mod) return;
  const k = e.key.toLowerCase();
  const go = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
  if (k === 'p' && !e.shiftKey) go(() => notesPalette());
  else if (k === "'") go(quotePalette);
  else if (k === 'k' && (e.metaKey || (!S.vim && !MAC))) go(verseAtCursor);
  else if (k === '\\') go(() => (outlineOpen() && document.activeElement !== $('#outline') ? focusOutline() : toggleOutline()));
  else if (k === 'f' && e.shiftKey && e.metaKey) go(toggleFullscreen);
  else if (k === ',') go(settingsPanel);
  else if (k === 's') go(() => { saveNow(); msg('saved'); });
}

/* ───────────────────────── in the Mac app ───────────────────────── */
/** Saves, and says whether everything is saved. For closing the window */
async function saved() {
  await saveNow();
  await desk.notes.idle();
  if (dirty) await saveNow();
  count1.end();
  await sending;
  return !dirty;
}
let root = '';
async function switchToVim() {
  if (await saved()) desk.tell({ vim: cur.saved ? [root + '/' + cur.id] : [] });
  else msg('this note could not be saved, so it stays open here', 5000);
}
/** Files dropped at a place in the window: each is shown below the line there */
async function drop(files, x, y) {
  const mine = cur, at = view.posAtCoords({ x, y }) ?? view.state.selection.main.head;
  try {
    const { lines, copied } = await desk.embed(files);
    if (cur !== mine) return;
    putBelow(view, Math.min(at, view.state.doc.length), lines.join('\n'));
    view.focus();
    if (copied) msg(`copied to ${copied}`, 5000);
  } catch (e) { msg(e.message, 6000); }
}
/** window.jotArgs: the words after `jot app` */
async function startMac() {
  // what app/jot.swift calls for its menu
  window.jotMac = {
    saved, switchToVim, notes: () => notesPalette(), settings: settingsPanel, help: () => showHelp(), outline: () => toggleOutline(),
    lock: lockNote, free: freeNote, hide: hideNote, drop,
    undo: () => undo(view), redo: () => redo(view), all: () => { view.focus(); selectAll(view); }, find: () => openSearchPanel(view),
    size: (n) => { S.size = n ? Math.min(48, Math.max(10, S.size + n)) : DEFAULTS.size; applySettings(); },
  };
  setInterval(lookAgain, 2000);
  window.addEventListener('focus', lookAgain);
  try {
    const args = window.jotArgs || [], got = await desk.open(args);
    root = got.root;
    if (got.vim) desk.tell({ vim: args, for: 'this' });
    else if (got.list !== undefined) notesPalette(got.list);
    else if (got.path) {
      if (await get('notes', got.path)) await openNote(got.path);
      else cur.id = got.path; // a new note with this name
    }
  } catch (e) { msg('the notes folder could not be opened: ' + e.message, 20000); }
}

/* ───────────────────────── boot ───────────────────────── */
function editorTools() {
  const tools = $('#tools');
  const groups = [
    [['outline','panel','Toggle outline',toggleOutline],['notes','folder','Browse notes',notesPalette],['compose','compose','New note',newNote]],
    [['bible','book','Look up a verse',verseLookup],['quotes','quote','Find a quote',quotePalette],['settings','settings','Settings',settingsPanel],['help','help','Shortcuts',showHelp]],
  ];
  for (const group of groups) {
    const bar = h('div', { class:'glass' });
    for (const [key, symbol, title, action] of group) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = key;
      button.title = title;
      button.setAttribute('aria-label', title);
      button.innerHTML = icon(symbol);
      button.onmousedown = e => e.preventDefault();
      button.onclick = () => action();
      bar.append(button);
    }
    tools.append(bar);
  }
}
function boot() {
  recover(localStorage, { get, put }).catch((e) => console.error(e));
  editorTools();
  applySettings();
  cur = blank();
  view = new EditorView({ state: makeState(''), parent: $('#ed') });
  window.lw = { view, S, Transaction };
  setupVim();
  let noteTitles = [];
  installCmdline({
    onOpen: () => (desk.mac ? desk.notes.find('', 1e5) : all('notes')).then((ns) => { noteTitles = ns.sort((a, b) => b.updated - a.updated).map((n) => n.title); }),
    args: {
      font: () => Object.keys(FONTS),
      theme: () => ['system', 'dark', 'black', 'light', 'sepia'],
      edit: () => noteTitles,
      bible: () => BOOK_NAMES.map((b) => b + ' '),
      verse: () => BOOK_NAMES.map((b) => b + ' '),
      saveas: () => [titleOf(view.state.doc.toString())],
      help: () => ['notes', 'outline', 'fold', 'bible', 'verse', 'quote', 'undo', 'fullscreen', 'font', 'theme', 'abbreviation', 'command', 'export', 'import', 'settings', 'sample'],
    },
  });
  view.focus();
  renderOutline();
  welcomeNew();
  if (desk.mac) startMac();
  if (location.hash === '#sample') { window.history.replaceState(null, '', location.pathname); openSample(); }

  window.addEventListener('keydown', globalKeys, true);
  $('#overlay').addEventListener('mousedown', (e) => { if (e.target.id === 'overlay') closeOverlay(); });
  document.addEventListener('mousedown', (e) => { if (popState && !e.target.closest('#pop')) closePopup(); });
  $('#outline').addEventListener('click', (e) => {
    const r = e.target.closest('.ol-row'); if (!r) return;
    const it = parseOutline(view.state.doc).items[+r.dataset.i];
    if (e.target.classList.contains('ol-tw')) { const k = keyOf(it); outlineCollapsed.has(k) ? outlineCollapsed.delete(k) : outlineCollapsed.add(k); renderOutline(); }
    else jumpTo(it, e.altKey);
  });
  $('#outline').addEventListener('focus', () => document.body.classList.add('olfocus'));
  $('#outline').addEventListener('blur', () => document.body.classList.remove('olfocus'));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && leave());
  window.addEventListener('pagehide', leave);
  window.addEventListener('blur', leave);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) try { navigator.keyboard.unlock(); } catch {} });
  $('#dot').title = 'unsaved changes';

  // deferred, non-blocking work
  setTimeout(async () => {
    await loadAbbrevsFromCache();
    syncAbbrevFromServer(true);
    if (!desk.mac && 'serviceWorker' in navigator && location.protocol !== 'file:' && !import.meta.env.DEV) navigator.serviceWorker.register('sw.js');
  }, 0);
}
boot();
