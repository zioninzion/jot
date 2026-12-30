import { icon, iconButton } from './glass.js';
// jot on the phone. Everything is read from and written to a copy kept on the phone first,
// then synced with the notes folder through phone.mjs whenever the Mac can be reached.
import { size, storageHtml } from './storage.js';
import { gestures, pickedText, pinch, swipeRows, holdRows, holdPage, lineEnd, followCaret, previewAt, quoteMatches, offlineFootnotes, mobileTour } from './mobile.js';
import { byPin, hidden, hide, isHiddenLine, keyring, locked, shown, tooShort } from './lock.js';
import { page as formatted, plain, webPage } from './formatted.js';
import { target } from './links.js';
import { showPdfs } from './pdf.js';
import { PRIVATE, render, escHtml } from './render.js';
import { versesHtml } from './verses.js';
import { parseQuery, fetchVerses, searchVerseText, setWeb, noteRefs, tidyRefs } from './bible.js';
import { studyInto, looseHtml } from './studyview.js';
import { overlay, points, places, blocks, resolve, linkText, saveBlock, studyOf, messageOf, isStudy, SPEAKER, READING } from './study.js';
import { movedTo } from './merge.js';
import { forget, keep as keepCopy, recover } from './rescue.js';
import * as ed from './edit.js';
import { counter, typedIn } from './typing.js';
import { findHymns, hymnOnLine, hymnUrl, stanzas } from '../hymn-search.mjs';
import { verseQuery, refsOf, refLines } from '../verse-search.mjs';
import { bestLine, byTitle, parse, prepare, rank, score } from './rank.js';
import { noteDoc, where } from '../note-search.mjs';
import { nameDate, orders, sorted, sortIn } from './sort.js';

const $ = (s) => document.querySelector(s);
const say = (text) => { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(say.t); say.t = setTimeout(() => { t.hidden = true; }, 3200); };

for (const [name,symbol,label] of [
  ['help','help','Mobile tutorial'], ['idea','idea','New idea'], ['new','compose','New note'],
  ['jump','list','Navigate outline'], ['undo','undo','Undo'], ['redo','redo','Redo'],
  ['previewToggle','eye','Preview'], ['done','check','Done'], ['edit','compose','Edit'],
  ['clear','clear','Clear the search'], ['sort','sort','Sort'],
]) iconButton(name,symbol,label);
$('.back').innerHTML = icon('back');
$('.back').setAttribute('aria-label','Back to notes');
$('.search').insertAdjacentHTML('afterbegin', icon('find'));

/* ── what is kept on the phone ── */
const DB = new Promise((res, rej) => {
  const r = indexedDB.open('jot-phone', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('notes', { keyPath: 'path' }); r.result.createObjectStore('ideas', { keyPath: 'id' }); r.result.createObjectStore('kv'); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(store, mode, fn) {
  const t = (await DB).transaction(store, mode), req = fn(t.objectStore(store));
  return new Promise((res, rej) => { t.oncomplete = () => res(req?.result); t.onerror = t.onabort = () => rej(t.error); });
}
const store1 = (store, v, k) => tx(store, 'readwrite', (s) => (k === undefined ? s.put(v) : s.put(v, k)));
const saving = new Map(); // what is being written now; the page may be closed before it is done
let stamp = 0;
function save(store, v, k) {
  const id = `${store}/${k ?? v.path ?? v.id}`, rec = { note: { id, updated: stamp = Math.max(stamp + 1, Date.now()), store, v, k } };
  saving.set(id, rec);
  return store1(store, v, k).then(() => forget(localStorage, rec.note), (e) => say('Not saved on the phone: ' + e.message))
    .then(() => { if (saving.get(id) === rec) saving.delete(id); });
}
function drop(store, k) {
  saving.delete(`${store}/${k}`); forget(localStorage, { id: `${store}/${k}`, updated: Infinity });
  return tx(store, 'readwrite', (s) => s.delete(k));
}
const leave = () => { for (const rec of saving.values()) keepCopy(localStorage, rec); };

const notes = new Map(); // path -> {path, text, base: the Mac's version it is based on, or null, was: the text of that version once it is dirty, dirty, time}
let opened = { mark: '', told: 0, times: {} }; // when notes were last opened anywhere; told: up to when the Mac knows of look.recent
const openedAt = (path) => Math.max(look.recent[path] || 0, opened.times[path] || 0);
let dirs = []; // the Mac's folders, empty ones too
let ops = [], bin = []; // deletes, moves... still to be done on the Mac; its trash
let ideas = [], speakers = [], themes = { all: { dark: { theme: 'dark' } }, now: 'dark' }, look = { theme: '', size: 18, margin: 16, spacing: 1.55, pins: [], recent: {}, positions: {}, marks: [], byName: [], shut: [], sort: '', toolbar: ['Next', '⇤', '⇥', 'Note ¹', 'Verse'] };

const textOf = (path) => { const t = notes.get(path)?.text ?? ''; return edits.get(path)?.text ?? (locked(t) ? plain1.get(t) ?? '' : t); };
const linesOf = (path) => textOf(path).split('\n');
function setText(path, text) {
  if (isLocked(path)) return setLocked(path, text);
  const n = notes.get(path) || { path, base: null, text: '' };
  if (n.text === text) return;
  if (n.text && (!n.dirty || !versions[path]?.length || Date.now() - versions[path][0].time > 60000)) snapshot(path);
  if (n.base && !n.dirty) n.was = n.text;
  Object.assign(n, { text, dirty: true, time: Date.now() });
  notes.set(path, n);
  save('notes', { ...n });
  syncSoon();
}

/* ── locked notes (lock.js) ──
   What the phone keeps of one, and sends, is the locked text. The key and the text that can be read are only in
   memory: until "Close locked notes", or until the app is closed. */
const ring = keyring();
const plain1 = new Map(); // locked text -> what it says
const edits = new Map(); // path -> {path, text, job}: typed, and being encrypted now
/** Is it locked; a study note is when its message is */
const isLocked = (path) => (notes.has(path) ? locked(notes.get(path).text) : isStudy(path) && locked(notes.get(messageOf(path))?.text ?? ''));
const isShut = (path) => { const t = notes.get(path)?.text ?? ''; return locked(t) && !edits.has(path) && !plain1.has(t); };
const titleAt = (path) => ed.titleOf(path, isShut(path) ? notes.get(path).text : textOf(path)).title;
async function readLocked(texts) {
  for (const t of texts) if (locked(t) && !plain1.has(t)) { const got = await ring.open(t).catch(() => null); if (got !== null) plain1.set(t, got); }
}
function setLocked(path, text) {
  if (textOf(path) === text) return;
  const n = notes.get(path), had = edits.get(path);
  if (n) n.dirty = true; // so that a sync leaves it alone
  if (had) { had.text = text; return; }
  const p = { path, text };
  edits.set(path, p);
  p.job = (async () => {
    for (;;) {
      const now = p.text, was = notes.get(p.path)?.text ?? '', full = await ring.seal(ed.titleOf(p.path, now).title, now, was);
      if (p.text !== now) continue; // typed meanwhile
      plain1.delete(was); plain1.set(full, now);
      edits.delete(p.path);
      const to = notes.get(p.path) || { path: p.path, base: null };
      Object.assign(to, { text: full, was: undefined, dirty: true, time: Date.now() });
      notes.set(p.path, to); save('notes', { ...to }); syncSoon();
      return;
    }
  })().catch((e) => { edits.delete(p.path); say('Not saved: ' + e.message); });
}
/** Runs it at once, or after the password was given */
function unlocked(path, then) {
  if (!isShut(path)) return then();
  askPassword('Unlock', notes.get(path).text, async () => { await readLocked([...notes.values()].map((n) => n.text)); if (isShut(path)) say('This locked note is damaged; look for an earlier version'); else then(); });
}
/** sample: a locked note to try the password on; without one, a new password is made, or a PIN: one of digits only,
 *  typed on the number pad */
function askPassword(title, sample, then, pin = !!sample && byPin(sample)) {
  if (!globalThis.crypto?.subtle) return say('Locking needs the https address of jot');
  const word = pin ? 'PIN' : 'password', other = pin ? 'password' : 'PIN';
  const field = (name, hint) => `<input type="password" name="${name}" placeholder="${hint}" autocomplete="off" autocapitalize="off"${pin ? ' inputmode="numeric"' : ''}>`;
  let busy = false;
  const panel = sheet(title, `<p>${sample ? `One ${word} opens all locked notes.` : `Choose a ${word}${pin ? ' of 6 digits or more' : ''}. It will open all locked notes. If you forget it, nobody can open them.${pin ? ' A PIN is easier to guess than a password for someone who has your files.' : ''}`}</p>${field('p', sample ? (pin ? 'PIN' : 'Password') : `New ${word}`)}${sample ? '' : field('again', `The same ${word} again`)}${sample ? '' : `<button type="button" class="plain" data-other>Use a ${other} instead</button>`}<div class="buttons"><button type="button" data-close>Cancel</button><button class="main">${title}</button></div>`, (f) => {
    if (busy) return false;
    const typed = f.p.value;
    if (!typed) return false;
    if (!sample) {
      const wrong = pin && /\D/.test(typed) ? 'a PIN has digits only' : tooShort(typed) || (typed !== f.again.value ? `the two ${word}s are not the same` : '');
      if (wrong) { say(wrong[0].toUpperCase() + wrong.slice(1)); return false; }
    }
    busy = true;
    const button = f.querySelector('.main');
    button.textContent = 'One moment…'; // the key of a PIN takes a second or more
    (sample ? ring.unlock(typed, sample) : ring.start(typed).then(() => true)).then((ok) => {
      busy = false; button.textContent = title;
      if (f !== form || $('#sheet').hidden) return;
      if (!ok) { f.p.value = ''; return say(`That is not the ${word}`); }
      closeSheet(); return then();
    }).catch((e) => { busy = false; button.textContent = title; say(e.message); });
    return false;
  });
  const swap = panel.querySelector('[data-other]');
  if (swap) swap.onclick = () => { if (!busy) askPassword(title, sample, then, !pin); };
  panel.p.focus({ preventScroll: true });
}
const lockedOne = () => [...notes.values()].find((n) => locked(n.text))?.text;
const pairOf = (path) => (notes.has(messageOf(path)) ? withStudy(messageOf(path)) : [path]);
/** Writes other text for a note and its study note in place of theirs, with no copy of the old on the phone */
function replace(path, texts) {
  for (const [p, text] of texts) {
    const n = notes.get(p);
    Object.assign(n, { text, was: undefined, dirty: true, time: Date.now() });
    delete versions[p];
    save('notes', { ...n });
  }
  save('kv', versions, 'versions'); syncSoon(100);
  if (open === path) drawNote(); else if (!open) drawList();
}
function lockNote(path) {
  if (messageOf(path) === 'ideas.md') return say('Ideas are added to this note, so it cannot be locked');
  const go = async () => {
    const texts = [];
    for (const p of pairOf(path)) if (!isLocked(p)) { const t = textOf(p), full = await ring.seal(titleAt(p), t); plain1.set(full, t); texts.push([p, full]); }
    replace(path, texts);
    say('Locked');
    sheet('Erase older versions too?', '<p>Older versions of this note can still be read in the history on your Mac and in iCloud. Erasing them cannot be undone.</p><div class="buttons"><button type="button" data-close>Keep them</button><button class="danger">Erase</button></div>', () => { queue({ op: 'erase', path }); say('They are erased at the next sync'); });
  };
  if (ring.ready()) go(); else askPassword('Lock', lockedOne(), go);
}
const freeNote = (path) => unlocked(path, () => sheet('Take the lock off?', '<p>This note can then be read without unlocking it, on all your devices.</p><div class="buttons"><button type="button" data-close>Cancel</button><button class="main">Take it off</button></div>', async () => {
  await Promise.all([...edits.values()].map((p) => p.job));
  await readLocked(pairOf(path).map((p) => notes.get(p).text));
  if (pairOf(path).some(isShut)) return say('Its study note could not be opened, so nothing was changed');
  replace(path, pairOf(path).map((p) => [p, textOf(p)]));
  say('Not locked any more');
}));
async function closeLocked() {
  await Promise.all([...edits.values()].map((p) => p.job));
  ring.clear(); plain1.clear();
  past.length = future.length = 0; box.value = '';
  $('#doc').replaceChildren(); $('#mini').replaceChildren();
  if (open && isShut(open)) { if (history.state?.open) history.back(); else show('home'); } else if (!open) drawList();
  say('Locked notes are closed');
}
/* hidden notes: a study note is hidden with its message */
const isHidden = (path) => { const n = notes.get(path), m = notes.get(messageOf(path)); return !!(n && about(n, 'hidden') || m && about(m, 'hidden')); };
const hideNote = (path) => unlocked(path, () => {
  const p = notes.has(messageOf(path)) ? messageOf(path) : path, on = !isHidden(path);
  unlocked(p, () => { setText(p, hide(textOf(p), on)); if (open) drawNote(); else drawList(); say(on ? 'Hidden. The Hidden button above the list shows it' : 'Back in your lists'); });
});

/* ── how much is typed here, for :typing on the Mac ── */
let typed = []; // runs the Mac does not have yet
try { typed = JSON.parse(localStorage.getItem('jot-typed')) || []; } catch {}
const keepTyped = () => { try { localStorage.setItem('jot-typed', JSON.stringify(typed = typed.slice(-1000))); } catch {} };
const typing = counter((run) => { typed.push(run); keepTyped(); syncSoon(); }, (path) => (path === writing ? $('#text').value.split('\n') : null));

/* ── syncing ── */
let flying = new Set(); // keys of the ops being sent
let mark = ''; // the server's word for the notes as they are here, once they are all the same
let busy = false, again = false, soon, reached = 0, failed = false;
function status() {
  const waiting = [...notes.values()].filter((n) => n.dirty).length + ideas.length + ops.length, el = $('#sync');
  el.classList.toggle('off', failed);
  el.classList.toggle('working', busy || again || waiting > 0);
  $('#writeStatus').textContent = failed ? 'Offline' : busy || again ? 'Syncing…' : waiting ? 'Waiting' : reached ? 'Synced' : '';
  $('#where').classList.toggle('offline', failed);
  el.textContent = failed ? `Offline${waiting ? ` · ${waiting} waiting` : ''}` : busy || again || waiting ? 'Syncing…' : reached ? 'Synced' : '';
}
function syncSoon(ms = 1200) { clearTimeout(soon); soon = setTimeout(sync, ms); status(); }

let loaded = false; // before that, the Mac would be told that there are no notes here, and not what is gone
async function sync() {
  if (!loaded) return;
  if (busy) { again = true; return; }
  busy = true; again = false; status();
  try {
    const have = {}, changes = [], sent = new Map(), sentIdeas = [...ideas], sentOps = [...ops], sentTyped = [...typed];
    const seen = Object.entries(look.recent).filter(([, t]) => t > opened.told);
    flying = new Set(sentOps.map((o) => o.key));
    const short = mark && !ops.length && ![...notes.values()].some((n) => n.dirty || !n.base) ? mark : '';
    if (!short) for (const n of notes.values()) {
      if (n.base) have[n.path] = n.base;
      if (n.dirty) { changes.push({ path: n.path, base: n.base, was: n.was, text: n.text }); sent.set(n.path, n.text); }
    }
    const r = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jot': '1' }, body: JSON.stringify({ have, mark: short, changes, ideas: sentIdeas, typed: sentTyped, opened: Object.fromEntries(seen), openedMark: opened.mark, ops: sentOps.map(({ show: _, ...o }) => ({ ...o, files: o.files?.map(({ kept, time, ...f }) => f) })) }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(r.status === 403 ? 'This phone is not signed in to Tailscale as you' : 'The Mac answered ' + r.status);
    const answer = await r.json();
    if (ring.ready()) await readLocked(answer.notes.map((n) => n.text));
    if (answer.typed && sentTyped.length) { typed = typed.filter((t) => !sentTyped.includes(t)); keepTyped(); }
    if (answer.openedMark && (seen.length || answer.opened)) {
      opened = { mark: answer.opened ? answer.openedMark : opened.mark, told: Math.max(opened.told, ...seen.map(([, t]) => t)), times: answer.opened || opened.times };
      save('kv', opened, 'opened');
      if (answer.opened && chosenSort().by === 'opened' && !$('#home').hidden) drawSoon();
    }
    apply(answer, sent);
    mark = answer.mark && !ops.length && ![...notes.values()].some((n) => n.dirty) ? answer.mark : '';
    if (answer.more || answer.list) { again = true; if (answer.more) say(`Getting your notes: ${notes.size} of ${Object.keys(answer.times).length}`); }
    openSent(answer.open);
    failed = false; reached = Date.now();
  } catch (e) {
    if (/signed in/.test(e.message)) say(e.message);
    failed = true;
  }
  busy = false; flying = new Set(); status();
  if (again) syncSoon(300);
}

/** The Mac asked for a note to be open here (gy, then a). Not in the middle of something: the next sync asks again */
function openSent(o) {
  if (!o || o.at === look.sent || !notes.has(o.path) || writing || choosing || touching || !$('#sheet').hidden) return;
  look.sent = o.at; prefs();
  if (open !== o.path) go(o.path);
  say('From your Mac');
}

function apply(r, sent) {
  if (r.quoteStamp && r.quoteStamp !== library.stamp) updateQuotes(r.quoteStamp);
  let redraw = false;
  for (const { key, error } of r.ops || []) {
    const o = ops.find((x) => x.key === key);
    ops = ops.filter((x) => x !== o);
    if (!o || !error) continue;
    say(error[0].toUpperCase() + error.slice(1));
    if (o.op === 'movedir') { relocate(Object.fromEntries(Object.entries(o.names).map(([a, b]) => [b, a]))); if (inDir(folder, o.to)) folder = o.path + folder.slice(o.to.length); }
    // back in the list; what was typed goes the usual way, beside the Mac's version
    for (const f of o.files || []) if (!notes.has(f.path)) { const n = { path: f.path, text: f.text ?? '', base: f.base, dirty: f.text !== undefined, time: Date.now() }; if (n.dirty) { notes.set(f.path, n); save('notes', { ...n }); } }
    redraw = true;
  }
  if (r.ops?.length) save('kv', ops, 'ops');
  if (JSON.stringify(bin) !== JSON.stringify(r.trash || [])) { bin = r.trash || []; save('kv', bin, 'bin'); redraw = true; }
  if (!ops.length && JSON.stringify(dirs) !== JSON.stringify(r.dirs || [])) { dirs = r.dirs || []; save('kv', dirs, 'dirs'); redraw = true; }
  // moved or deleted here since this was sent: the lists below are from before that
  const stale = ops.length > 0;
  for (const { path: was, rev, copy, error, sent: mine } of r.results) {
    let path = was;
    for (const o of ops) {
      if (o.names) path = o.names[path] || path;
      const f = o.files?.find((x) => x.path === path);
      if (f && !error && !copy && !mine) { f.base = rev; save('kv', ops, 'ops'); }
    }
    const n = notes.get(path);
    if (!n) continue;
    if (error) { say(`${path}: ${error}`); continue; }
    const typed = n.text !== sent.get(was); // since it was sent
    if (copy) {
      // the Mac's version comes back below; what was typed on the phone is in the copy
      say('That note also changed on the Mac. Both versions are kept.');
      const c = { path: copy, text: n.text, base: null, dirty: typed, time: Date.now() };
      notes.set(copy, c); save('notes', { ...c });
      Object.assign(n, { dirty: false, base: null, was: undefined });
      if (open === path) { open = copy; if (writing === path) writing = copy; }
      redraw = true;
    } else {
      // mine: it also changed on the Mac, and the text with the changes of both comes below, or, when more was
      // typed, once that is in it too
      n.base = mine || rev; n.dirty = typed; n.was = typed ? sent.get(was) : undefined;
      save('notes', { ...n });
      if (mine && typed) again = true;
    }
  }
  if (stale) again = true;
  for (const { path, rev, text } of stale ? [] : r.notes) {
    const n = notes.get(path);
    if (n?.dirty) { if (n.text === text) { n.dirty = false; n.base = rev; n.was = undefined; save('notes', { ...n }); } continue; } // settled at the next sync
    const now = { path, text, base: rev, dirty: false, time: r.times[path], born: r.born?.[path] };
    notes.set(path, now); save('notes', { ...now });
    // locked on another device: nothing that can be read stays here
    if (locked(text) && versions[path]) { delete versions[path]; save('kv', versions, 'versions'); }
    if (n && n.text !== text) plain1.delete(n.text);
    redraw = true;
  }
  for (const path of stale ? [] : r.gone) if (notes.has(path) && !notes.get(path).dirty) { notes.delete(path); drop('notes', path); redraw = true; }
  for (const [path, time] of stale ? [] : Object.entries(r.times)) { const n = notes.get(path); const born = r.born?.[path] ?? n?.born; if (n && !n.dirty && (n.time !== time || n.born !== born)) { n.time = time; n.born = born; save('notes', { ...n }); redraw = true; } }
  ideas = ideas.filter((i) => !r.ideas.includes(i.id));
  r.ideas.forEach((id) => drop('ideas', id));
  speakers = r.speakers; save('kv', speakers, 'speakers');
  if (JSON.stringify(themes) !== JSON.stringify(r.themes)) { themes = r.themes; save('kv', themes, 'themes'); dress(); }
  if (!redraw) return;
  if (open && isShut(open)) { writing = null; show('home'); say('That note was locked on another device'); }
  if (!$('#home').hidden) drawSoon();
  else if (writing) {
    // take over what came from the Mac unless something was typed meanwhile
    const box = $('#text'), n = notes.get(writing), text = textOf(writing);
    if (n && !n.dirty && text !== box.value) { const at = movedTo(box.value, text, box.selectionStart); box.value = text; box.setSelectionRange(at, at); past.length = future.length = 0; before = state(); refreshEditor(); }
  } else if (notes.has(open)) drawNote(); else show('home');
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { typing.end(); leave(); } else sync(); });
addEventListener('online', () => sync());
addEventListener('offline', () => { failed = true; status(); });
addEventListener('pagehide', () => { if (open) prefs(); typing.end(); leave(); });
setInterval(() => { if (!document.hidden) sync(); }, 15000);
$('#sync').onclick = () => sync();

/* ── theme and text size ── */
const deviceTheme = matchMedia('(prefers-color-scheme: dark)');
deviceTheme.addEventListener('change', () => { if (look.theme === '@device') dress(); });
function dress() {
  const root = document.documentElement;
  const t = look.theme === '@device' ? { theme: deviceTheme.matches ? 'dark' : 'light' } :
    themes.all[look.theme] || themes.all[themes.now] || { theme: 'dark' };
  root.removeAttribute('style');
  root.dataset.theme = t.theme;
  for (const [k, v] of Object.entries(t.colors || {})) if (CSS.supports('color', v)) root.style.setProperty(k, v);
  if (t.font) root.style.setProperty('--font', `${JSON.stringify(t.font)}, 'Iowan Old Style', Palatino, serif`);
  document.body.style.setProperty('--margin', look.margin + 'px');
  document.body.style.setProperty('--lh', look.spacing);
  document.body.style.setProperty('--size', look.size + 'px');
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  try { localStorage.setItem('jot-theme', JSON.stringify({ device: look.theme === '@device', theme: t.theme, bg })); } catch {} // for phone-theme.js
  statusBar(bg);
}
/** iOS takes the status bar's color from the fixed element at the top of the page, not from the
    theme-color tag (only older ones do). While that element fills the screen, as body.phone does,
    iOS keeps the color it first saw; a strip across the top that comes and goes makes it look
    again. Over 10px high, or iOS ignores it. (a timer: frames stop while the app is hidden) */
function statusBar(color) {
  if (color === statusBar.color) return; // text size, margins
  statusBar.color = color;
  document.querySelectorAll('meta[name=theme-color], #strip').forEach((m) => m.remove());
  const strip = document.createElement('div');
  strip.id = 'strip';
  strip.style.cssText = 'position:fixed;top:0;left:0;right:0;height:16px;z-index:2147483647';
  strip.style.background = color;
  document.body.append(strip);
  clearTimeout(statusBar.t);
  statusBar.t = setTimeout(() => {
    strip.remove();
    const m = document.createElement('meta');
    m.name = 'theme-color'; m.content = color;
    document.head.append(m);
  }, 100);
}
/** Back in the app: iOS may have missed a color meanwhile */
const redress = () => { statusBar.color = null; dress(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) redress(); });
addEventListener('pageshow', (e) => { if (e.persisted) redress(); });
$('#readingStyle').onclick = $('#look').onclick = () => {
  const names = ['', '@device', ...Object.keys(themes.all)];
  sheet('Reading settings', `<div class="fields">
    ${[['size','Text size',14,30,1],['margin','Margins',4,48,2],['spacing','Line spacing',1.1,2.2,.05]].map(([key,label,min,max,step]) => `<label>${label} <output>${look[key]}</output><input type="range" data-style="${key}" min="${min}" max="${max}" step="${step}" value="${look[key]}"></label>`).join('')}
    <label><input type="checkbox" data-vibrate ${look.haptics ? 'checked' : ''}> Haptics where supported</label>${names.map((t) => `<div class="pick${t === look.theme ? ' on' : ''}" data-t="${escHtml(t)}">${t === '@device' ? 'Use device appearance' : t ? escHtml(t) : `Same as the Mac <small>${escHtml(themes.now)}</small>`}</div>`).join('')}
    <div id="room"></div></div>
    <div class="buttons"><button type="button" class="main" data-close>Done</button></div>`);
  form.oninput = e => {
    const key = e.target.dataset.style;
    if (key) {
      look[key] = +e.target.value;
      e.target.previousElementSibling.value = look[key];
    } else if (e.target.hasAttribute('data-vibrate')) { look.haptics = e.target.checked; buzz(); }
    dress(); prefs();
  };
  form.onclick = e => {
    const t = e.target.closest('[data-t]');
    if (!t) return;
    look.theme = t.dataset.t;
    form.querySelectorAll('.pick').forEach(p => p.classList.toggle('on', p === t));
    dress(); prefs();
  };
  showRoom($('#room'));
};
/** The room jot takes on the Mac, as it last said, and on this phone */
async function showRoom(el) {
  const own = (await navigator.storage?.estimate?.().catch(() => null))?.usage;
  const draw = (mac, note) => { el.innerHTML = `<h3>Storage</h3><p>On the Mac${note}</p>${mac ? storageHtml(mac) : ''}${own ? `<p>On this phone</p><dl class="storage"><div><dt>Notes, Bible, hymns and the app</dt><dd>${size(own)}</dd></div></dl>` : ''}`; };
  const was = await tx('kv', 'readonly', (s) => s.get('room')).catch(() => null);
  draw(was, was ? '' : ': counting…');
  try { const now = await api('storage'); save('kv', now, 'room'); draw(now, ''); } catch { draw(was, was ? ', when it last answered' : ': shown when the Mac answers'); }
}

/* two fingers: the text size of the note, with the line between them staying where it is */
pinch(document, {
  start: (target) => (target.closest?.('#page, #text, #mini') ? look.size : 0),
  move(size, y) {
    size = Math.max(14, Math.min(30, Math.round(size)));
    if (size === look.size) return;
    const page = $('#page'), el = !page.hidden && [...doc.children].find((x) => x.offsetParent && x.getBoundingClientRect().bottom > y);
    const was = el && el.getBoundingClientRect(), part = el && (y - was.top) / (was.height || 1);
    look.size = size;
    document.body.style.setProperty('--size', size + 'px');
    if (el) { const now = el.getBoundingClientRect(); page.scrollTop += now.top + part * now.height - y; }
  },
  end() { prefs(); refreshEditor(); },
});

/* Phone preferences stay local. */
let collection = '', library = {}, versions = {}, expanded = false, selectedLine = 1;
const single = new Set();
const prefs = () => save('kv', look, 'look');
const buzz = () => { if (look.haptics) navigator.vibrate?.(12); };
function resetReader() {
  document.body.classList.remove('outline-only', 'focus');
  $('#leaveFocus').hidden = true;
  expanded = false; selectedLine = 1;
  folded.clear(); single.clear();
}
/* ── screens ── */
let open = null, writing = null, showStudy = true;
const folded = new Set();
function show(name) {
  for (const s of ['home', 'read', 'write']) $('#' + s).hidden = s !== name;
  if (name === 'home') { resetReader(); open = writing = null; drawList(); }
  if (name === 'read') { writing = null; drawNote(); }
}
function go(path) {
  if (isShut(path)) return unlocked(path, () => go(path));
  resetReader(); open = path;
  look.recent[path] = Date.now(); prefs();
  history.pushState({ open: path }, '');
  show('read'); $('#page').scrollTop = look.positions[path] || 0;
}
addEventListener('popstate', () => { closeSheet(); if (writing) finish(); show('home'); });
document.querySelector('.back').onclick = () => { if (history.state?.open) history.back(); else show('home'); };

/* ── the list ── */
function drawList() { drawRows(); drawChosen(); }
/** After a sync: not under a finger that is swiping or choosing */
function drawSoon() { if (touching) setTimeout(drawSoon, 300); else if (!$('#home').hidden) drawList(); }
const known = new Map(); // path -> {text, and what was worked out from it: head, doc, refs, hidden}
/** Kept for each note, as going through all of them each time the list is drawn takes long when there are many */
function about(n, what) {
  let k = known.get(n.path);
  if (k?.text !== n.text) known.set(n.path, k = { text: n.text });
  return (k[what] ??= {
    head: () => {
      const t = ed.titleOf(n.path, n.text);
      return { ...t, line: locked(n.text) ? '' : n.text.slice(0, 1400).split('\n', 15).map(l => l.replace(/^\s*(?:#+|>|<)\s*/, '').trim()).find(l => l && l !== t.title && !/^speakers?:/i.test(l) && !isHiddenLine(l)) };
    },
    doc: () => noteDoc(n.path, n.text),
    refs: () => refsOf(shown(n.text)),
    hidden: () => hidden(n.text),
  }[what]());
}
/** Before a search is typed, a little at a time, so that its first letters do not wait for all notes */
let readying = false;
function ready() {
  if (readying) return;
  readying = true;
  const all = [...notes.values()];
  (function some() {
    const until = Date.now() + 12;
    while (all.length && Date.now() < until) { const n = all.pop(); if (notes.get(n.path) === n) { about(n, 'doc'); about(n, 'refs'); } }
    if (all.length && !document.hidden) setTimeout(some, 4); else readying = false;
  })();
}
$('#find').addEventListener('focus', ready);
const MOST = 150; // rows drawn at first
let most = MOST, drawnFor = '';
/** The order that is chosen, unless the search says one (sort:created) */
const chosenSort = () => sortIn(folder && look.byName.includes(folder) && !where($('#find').value).words ? 'sort:title' : look.sort);
const canSort = () => folder !== null && collection !== 'Questions' && (collection !== 'Recent' || !!where($('#find').value).words);
$('#sort').onclick = () => {
  const now = chosenSort(), is = (o) => { const s = sortIn(o); return (s.by || '') === (now.by || '') && s.back === now.back; };
  menu('Sort notes', orders(!!where($('#find').value).words).map(([o, name]) => [(is(o) ? '✓ ' : '') + name, () => {
    look.sort = o; look.byName = look.byName.filter((d) => d !== folder); prefs(); drawList(); $('#list').scrollTop = 0;
  }]));
};
$('#clear').onclick = () => { clearTimeout(finding); $('#find').value = ''; drawList(); $('#list').scrollTop = 0; $('#find').focus({ preventScroll: true }); };
function drawRows() {
  const { words: q, here, hidden: asked, sort: said } = where($('#find').value.trim()), sort = said.by ? said : chosenSort(), verse = q && /\d/.test(q) ? verseQuery(q) : null, want = parse(q);
  const view = JSON.stringify([q, folder, loose, collection, veiled, asked, sort]);
  $('#clear').hidden = !$('#find').value;
  $('#sort').hidden = !canSort();
  $('#sort').classList.toggle('on', !!sort.by && sort.by !== 'best');
  if (view !== drawnFor) { drawnFor = view; most = MOST; }
  drawFolders();
  if (folder === null) return drawBin();
  if (collection === 'Questions') return questions(q);
  let rows = [];
  const time = n => collection === 'Recent' ? look.recent[n.path] : n.time;
  const born = (n) => n.born ?? nameDate(n.path) ?? n.time;
  for (const n of [...notes.values()].sort((a,b) => (time(b) || 0) - (time(a) || 0))) {
    if (collection === 'Pinned' && !look.pins.includes(n.path) || collection === 'Recent' && !look.recent[n.path]) continue;
    if (folder && !inDir(n.path, folder) || loose && dirOf(n.path) || !here(n.path) || isHidden(n.path) !== (veiled || asked)) continue;
    let good = 0, at = 0;
    if (verse) { at = refLines(about(n, 'refs'), verse)[0]; if (!at) continue; }
    else if (q) {
      if (!(good = score(want, about(n, 'doc'), true))) continue;
    }
    rows.push({ n, good, at });
  }
  rows.sort((a, b) => b.good - a.good); // found by words: the best first; else as they are
  if (canSort()) rows = sorted(rows, sort, { edited: ({ n }) => n.time, opened: ({ n }) => openedAt(n.path), created: ({ n }) => born(n), title: ({ n }) => about(n, 'head').title });
  const found = rows.length;
  rows = rows.slice(0, most).map(({ n, good, at }) => {
    let hit = '';
    if (at || good && !byTitle(good)) { const lines = shown(n.text).split('\n'); hit = lines[at ? at - 1 : bestLine(q, lines)]?.trim() || ''; }
    const { title, who, line } = about(n, 'head'), subtitle = hit || line;
    const by = canSort() && sort.by, when = by === 'created' ? born(n) : by === 'opened' ? openedAt(n.path) : n.time;
    const date = when ? new Date(when).toLocaleDateString([], { month:'short', day:'numeric', ...(new Date(when).getFullYear() !== new Date().getFullYear() ? {year:'numeric'} : {}) }) : by === 'opened' ? 'Not opened yet' : '';
    const details = [date, folder ? dirOf(n.path).slice(folder.length + 1) : dirOf(n.path), who].filter(Boolean).join('   ·   ');
    const pinned = look.pins.includes(n.path);
    return { html: `<div class="row" data-path="${escHtml(n.path)}" role="button" tabindex="0">
      <div class="doc-symbol${pinned ? ' pinned' : ''}">${icon(pinned ? 'pin' : isStudy(n.path) ? 'book' : 'note')}</div>
      <div class="excerpt"><b>${escHtml(title)}</b>${subtitle ? `<i>${escHtml(subtitle.slice(0,240))}</i>` : ''}<span>${escHtml(details)}</span>${n.dirty ? ' <em>waiting</em>' : ''}</div>
      ${icon('chevron')}</div>` };
  });
  if (found > rows.length) rows.push({ html: `<div class="none"><button type="button" data-more>Show more (${found - rows.length})</button></div>` });
  if (collection && !rows.length && !q) {
    $('#list').innerHTML = '<div class="none">' + (collection === 'Pinned' ? 'Swipe a note to the right and tap Pin to keep it here.' : 'Open a note to see it here.') + '</div>';
    return;
  }
  $('#list').innerHTML = (q || collection || loose || veiled || asked ? '' : tree()) + (rows.map((r) => r.html).join('') || `<div class="none">${q ? 'No note has that.' : veiled ? 'No hidden notes.' : loose ? 'Every note is in a folder.' : folder ? 'Nothing here yet. The pencil starts a note in this folder.' : reached ? 'No notes yet.' : 'Your notes appear here after the first sync with your Mac.'}</div>`);
}
// with many notes, once the typing pauses: each search goes through all of them
let finding;
$('#find').oninput = () => { clearTimeout(finding); if (notes.size > 500) finding = setTimeout(drawList, 180); else drawList(); };
$('#list').onclick = (e) => {
  const fold = e.target.closest('[data-fold]')?.dataset.fold, dir = e.target.closest('[data-dir]')?.dataset.dir;
  if (fold) { look.shut = look.shut.includes(fold) ? look.shut.filter((x) => x !== fold) : [...look.shut, fold]; prefs(); return drawList(); }
  if (dir) return enter(dir);
  if (e.target.closest('[data-loose]')) return enter('', true);
  if (e.target.closest('[data-more]')) { most += MOST; return drawList(); }
  const r = e.target.closest('.row'); if (r && choosing) pickRow(r); else if (r?.dataset.bin) binSheet(r.dataset.bin); else if (r) {
  go(r.dataset.path);
  if (r.dataset.question) ask({ block: +r.dataset.question });
} };

/* ── several notes at once ── */
let choosing = false;
const chosen = new Set(); // paths, or ids in the trash
const keyOf = (row) => row.dataset.path || row.dataset.bin;
const rowsNow = () => [...$('#list').querySelectorAll('.row')];
function choose1(row) {
  choosing = true; chosen.clear();
  if (row) chosen.add(keyOf(row));
  drawChosen();
}
function doneChoosing() { choosing = false; chosen.clear(); drawChosen(); }
function pickRow(row) { const k = keyOf(row); if (!chosen.delete(k)) chosen.add(k); buzz(); drawChosen(); }
/** Ticks, title and buttons. What is no longer in the list is not chosen any more */
function drawChosen() {
  const rows = rowsNow(), all = rows.map(keyOf), can = collection !== 'Questions' || folder === null;
  if (!can) choosing = false;
  for (const k of chosen) if (!choosing || !all.includes(k)) chosen.delete(k);
  const n = chosen.size;
  $('#home').classList.toggle('choosing', choosing);
  for (const row of rows) {
    const on = chosen.has(keyOf(row));
    row.classList.toggle('on', on);
    row.setAttribute('role', choosing ? 'checkbox' : 'button');
    if (choosing) row.setAttribute('aria-checked', on); else row.removeAttribute('aria-checked');
  }
  $('#home h1').textContent = choosing ? (n ? `${n} selected` : 'Select notes') : 'Jot';
  $('#select').textContent = choosing ? 'Done' : 'Select';
  $('#select').hidden = !choosing && (!can || !rows.length);
  $('#views').hidden = $('#new').hidden = choosing;
  $('#acts').hidden = !choosing;
  if (!choosing) return;
  const full = n > 0 && n === rows.length, pinned = n > 0 && [...chosen].every((p) => look.pins.includes(p));
  const acts = [['all', 'check', full ? 'None' : 'All'], ...(folder === null ? [['back', 'undo', 'Restore'], ['gone', 'trash', 'Delete']]
    : [['pin', 'pin', pinned ? 'Unpin' : 'Pin'], ['move', 'folder', 'Move'], ['share', 'share', 'Share'], ['trash', 'trash', 'Trash']])];
  $('#acts').innerHTML = acts.map(([k, i, t]) => `<button type="button" data-act="${k}"${k === 'all' ? (rows.length ? '' : ' disabled') : n ? '' : ' disabled'}${/^(gone|trash)$/.test(k) ? ' class="danger"' : ''}>${icon(i)}${t}</button>`).join('');
}
$('#select').onclick = () => { if (choosing) doneChoosing(); else choose1(); };
const count = (n) => `${n} note${n === 1 ? '' : 's'}`;
$('#acts').onclick = (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act, list = [...chosen];
  if (!act) return;
  buzz();
  if (act === 'all') {
    const all = rowsNow().map(keyOf), full = chosen.size === all.length;
    chosen.clear(); if (!full) all.forEach((k) => chosen.add(k));
    return drawChosen();
  }
  if (act === 'pin') { pin(list, !list.every((p) => look.pins.includes(p))); return doneChoosing(); }
  if (act === 'move') return moveMany(list);
  if (act === 'share') return shareMany(list);
  if (act === 'trash') return sheet(`Move ${count(list.length)} to Trash?`, '<p>You can restore them from Trash for 30 days. A study note goes with its message.</p><div class="buttons"><button type="button" data-close>Cancel</button><button class="danger">Move to Trash</button></div>', () => {
    messagesFirst(list).forEach((p) => { if (notes.has(p)) discard(p); });
    doneChoosing(); drawList(); say(`${count(list.length)} in the trash for 30 days`);
  });
  const items = trashed().filter((t) => chosen.has(String(t.id)));
  if (act === 'gone') return sure(`Delete ${count(items.length)} for good?`, items, doneChoosing);
  const back = items.filter(restore);
  doneChoosing(); drawList();
  say(back.length < items.length ? 'Some are just being deleted; try again in a moment' : restored(back));
};
function pin(paths, on) {
  look.pins = [...look.pins.filter((p) => !paths.includes(p)), ...(on ? paths : [])];
  prefs(); if (!open) drawList();
  say((on ? 'Pinned' : 'Unpinned') + (paths.length > 1 ? ` ${count(paths.length)}` : ''));
}
// a message takes its study note along, so that one may be gone when its turn comes
const messagesFirst = (list) => [...list].sort((a, b) => isStudy(a) - isStudy(b));
function moveMany(list) {
  const files = list.filter((p) => !isStudy(p));
  if (!files.length) return say('A study note moves with its message');
  moveSheet(files, (dir) => {
    const errors = files.map((p) => place(p, dir)).filter(Boolean);
    prefs(); doneChoosing(); drawList();
    const n = files.length - errors.length;
    say(errors.length ? `${n} of ${files.length} moved. ${errors[0]}` : `${count(n)} moved${dir ? ` to ${dir}` : ' out of their folders'}`);
  });
}
function shareMany(list) {
  const order = rowsNow().map(keyOf).filter((p) => list.includes(p)), shut = order.find(isShut);
  if (shut) return unlocked(shut, () => shareMany(list));
  const title = order.length === 1 ? titleAt(order[0]) : folder || 'Notes';
  const items = order.map((p) => ({ lines: linesOf(p), title: p.split('/').pop().replace(/\.md$/, '') }));
  sendFile(new File([webPage(items, title)], title.replace(/[/\\:]/g, '-').slice(0, 80) + '.html', { type: 'text/html' }))
    .then(doneChoosing, (e) => { if (e.name !== 'AbortError') say('Sharing unavailable'); });
}
swipeRows($('#list'), (row) => {
  if (choosing || row.dataset.question || collection === 'Questions' && folder !== null) return null;
  const select = { label: 'Select', icon: icon('check'), run: () => choose1(row) };
  if (row.dataset.bin) {
    const t = trashed().find((x) => String(x.id) === row.dataset.bin);
    return t && { left: [select], right: [
      { label: 'Restore', icon: icon('undo'), cls: 'go', run: () => bringBack(t) },
      { label: 'Delete', icon: icon('trash'), cls: 'danger', run: () => sure('Delete this note for good?', [t]) }] };
  }
  const path = row.dataset.path, pinned = look.pins.includes(path);
  return { left: [{ label: pinned ? 'Unpin' : 'Pin', icon: icon('pin'), cls: 'go', run: () => pin([path], !pinned) }, select], right: [
    { label: 'More', icon: icon('settings'), run: () => noteMenu(path) },
    ...(isStudy(path) ? [] : [{ label: 'Move', icon: icon('folder'), cls: 'move', run: () => moveSheet([path], (d) => moveTo(path, d)) }]),
    { label: 'Trash', icon: icon('trash'), cls: 'danger', run: () => remove(path) }] };
});

const two = (n) => String(n).padStart(2, '0');
const day = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const clock = (d = new Date()) => `${d.getHours() % 12 || 12}:${two(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
const now = (d = new Date()) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${clock(d)}`;

$('#new').onclick = () => {
  doneChoosing();
  const d = new Date();
  if (folder === null) folder = '';
  veiled = false;
  open = `${folder ? folder + '/' : ''}${day(d)}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.md`;
  history.pushState({ open }, '');
  resetReader(); write();
};
$('#idea').onclick = () => {
  sheet('New idea', `<textarea name="t" placeholder="Goes to the inbox in ideas.md"></textarea><div class="buttons"><button type="button" data-close>Cancel</button><button class="main">Add</button></div>`, (f) => {
    const text = f.t.value.replace(/\s+/g, ' ').trim();
    if (!text) return false;
    const d = new Date(), time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(two).join(':');
    const i = { id: day(d) + '-' + Math.random().toString(36).slice(2), text, date: `${day(d)} ${time}` };
    ideas.push(i); save('ideas', i); syncSoon(100);
    say('Added to your ideas');
  });
  form.t.focus({ preventScroll: true });
};

/* ── folders, moving, deleting and the trash ── */
let folder = ''; // the one shown; '' = all notes, null = the trash
let veiled = false; // with folder '': only the hidden notes
let loose = false; // with folder '': only the notes that are in none
const dirOf = (p) => p.split('/').slice(0, -1).join('/');
const leaf = (d) => d.split('/').pop();
const inDir = (p, d) => !!d && !!p && (p === d || p.startsWith(d + '/'));
const folders = () => {
  const out = new Set();
  for (const p of dirs) for (let d = p; d; d = dirOf(d)) out.add(d);
  for (const p of notes.keys()) for (let d = dirOf(p); d; d = dirOf(d)) out.add(d);
  return [...out].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
};
const folderName = (s) => s.split('/').map((x) => x.replace(/[\\:\x00-\x1f]/g, '').trim().replace(/^\.+/, '')).filter(Boolean).join('/');
/** The trash as it will be once the Mac has done what waits here */
function trashed() {
  const out = new Set(ops.flatMap((o) => (o.op === 'restore' ? [o.id] : o.op === 'remove' ? o.ids : [])));
  return [...ops.filter((o) => o.op === 'delete').reverse().map((o) => ({ id: o.key, path: o.path, text: o.show, study: o.files.length > 1, left: 30, op: o })), ...bin.filter((t) => !out.has(t.id))];
}
$('#views').onclick = e => {
  const tab = e.target.closest('[data-view]');
  if (!tab) return;
  buzz();
  collection = tab.dataset.view; folder = ''; loose = veiled = false; drawList(); $('#list').scrollTop = 0;
};
function drawFolders() {
  const views = ['', 'Pinned', 'Recent', 'Questions'];
  $('#views').style.setProperty('--slot', views.indexOf(collection));
  $('#views').innerHTML = views.map((v,i) => {
    const active = v === collection && folder !== null;
    return `<button type="button" class="${active ? 'on' : ''}" aria-pressed="${active}" data-view="${v}">${icon(['note','pin','clock','help'][i])}${v || 'Notes'}</button>`;
  }).join('');
  const all = folders(), n = trashed().length, veils = [...notes.keys()].filter(isHidden).length;
  while (folder && !all.includes(folder)) folder = dirOf(folder);
  // the way to the open folder; the ones in it are in the list
  const chip = (d, on) => `<button type="button" data-dir="${escHtml(d)}"${on ? ' class="on"' : ''}${on && d ? ` aria-label="${escHtml(d)}, folder menu"` : ''}>${on || !d ? icon('folder') : ''}<span>${escHtml(d ? leaf(d) : 'All')}</span>${on && d ? icon('settings') : ''}</button>`;
  const way = ['', ...(folder || '').split('/').filter(Boolean).map((_, i, x) => x.slice(0, i + 1).join('/'))];
  $('#folders').innerHTML = way.map((d) => chip(d, d === folder && !loose && !veiled)).join(icon('chevron'))
    + (loose ? `${icon('chevron')}<button type="button" class="on" data-loose>${icon('note')}<span>Not in a folder</span></button>` : '')
    + (veiled ? `${icon('chevron')}<button type="button" class="on" data-veiled>${icon('eye')}<span>Hidden</span></button>` : '')
    + `<button type="button" data-new>${icon('addFolder')}Folder</button>`
    + (folder || loose || veiled || folder === null || !veils ? '' : `<button type="button" data-veiled>${icon('eye')}Hidden ${veils}</button>`)
    + (folder || loose || veiled ? '' : `<button type="button" data-trash class="${folder === null ? 'on' : ''}">${icon('trash')}Trash${n ? ` ${n}` : ''}</button>`);
  $('#find').placeholder = veiled ? 'Search hidden notes' : loose ? 'Search notes not in a folder' : folder ? `Search in ${leaf(folder)}` : 'Search notes or verses';
}
$('#folders').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if ('new' in b.dataset) {
    return addFolder(folder || '');
  }
  if ('loose' in b.dataset) return;
  if ('veiled' in b.dataset) { collection = ''; return enter('', false, true); }
  if (folder && b.dataset.dir === folder) return folderMenu(folder);
  collection = '';
  enter('trash' in b.dataset ? null : b.dataset.dir);
};
function enter(d, none = false, veil = false) { doneChoosing(); folder = d; loose = none; veiled = veil; drawList(); $('#list').scrollTop = $('#folders').scrollLeft = 0; $('#folders .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
/** The folders in the open one, and in those: indented, with a line down from each to what it holds */
function tree() {
  const all = folders(), base = folder ? folder.split('/').length : 0, paths = [...notes.keys()].filter((p) => !isHidden(p));
  // the first time there are many folders they start closed, so that the notes below them are not far away
  if (!look.folded && all.length > 40) { look.folded = true; look.shut = all.filter((d) => all.some((x) => dirOf(x) === d)); prefs(); }
  const rows = all.filter((d) => (!folder || inDir(d, folder) && d !== folder) && !look.shut.some((x) => x !== d && x !== folder && inDir(d, x) && !inDir(folder, x)));
  // a folder, then what is in it
  const key = (d) => d.split('/'), order = (a, b) => { const x = key(a), y = key(b); for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i].localeCompare(y[i], undefined, { numeric: true }) || (x[i] < y[i] ? -1 : 1); return x.length - y.length; };
  const free = folder ? 0 : paths.filter((p) => !dirOf(p)).length;
  return rows.length ? `<div class="tree">${rows.sort(order).map((d) => {
    const deep = key(d).length - base - 1, more = all.some((x) => dirOf(x) === d), shut = look.shut.includes(d), n = paths.filter((p) => inDir(p, d)).length;
    return `<div class="dir">${'<i></i>'.repeat(deep)}${more ? `<button type="button" class="fold${shut ? '' : ' open'}" data-fold="${escHtml(d)}" aria-expanded="${!shut}" aria-label="Folders in ${escHtml(leaf(d))}">${icon('chevron')}</button>` : '<span class="fold"></span>'}<button type="button" class="name" data-dir="${escHtml(d)}">${icon('folder')}<b>${escHtml(leaf(d))}</b><small>${n || ''}</small></button></div>`;
  }).join('')}${free ? `<div class="dir"><span class="fold"></span><button type="button" class="name" data-loose>${icon('note')}<b>Not in a folder</b><small>${free}</small></button></div>` : ''}</div>` : '';
}
// holding a folder opens its menu
for (const el of [$('#folders'), $('#list')]) {
  let press, pressed = 0;
  el.addEventListener('pointerdown', (e) => {
    const d = e.target.closest('[data-dir]')?.dataset.dir;
    clearTimeout(press?.t);
    press = d ? { x: e.clientX, y: e.clientY, t: setTimeout(() => { pressed = Date.now(); buzz(); folderMenu(d); }, 500) } : null;
  });
  el.addEventListener('pointermove', (e) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) clearTimeout(press.t); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(t, () => clearTimeout(press?.t));
  el.addEventListener('click', (e) => { if (Date.now() - pressed < 700) e.stopImmediatePropagation(); }, true);
  el.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-dir]')) e.preventDefault(); });
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase(); // as the Mac's disk sees names
function addFolder(parent) {
  newFolder((name) => {
    const d = (parent ? parent + '/' : '') + name, had = folders().find((x) => same(x, d));
    if (d.length > 300) return say('Choose a shorter name');
    if (!had) { dirs = [...dirs, d]; save('kv', dirs, 'dirs'); queue({ op: 'mkdir', path: d }); }
    collection = ''; enter(had || d);
    if (had) say('There is already a folder with that name');
  }, parent);
}
function folderMenu(d) {
  const byName = look.byName.includes(d);
  menu(d, [
    ['New folder inside', () => addFolder(d)],
    ['Rename', () => renameFolder(d)],
    ['Move into another folder', () => moveSheet([], (to) => moveFolder(d, (to ? to + '/' : '') + leaf(d)), d)],
    [byName ? 'Sort as other folders' : 'Sort by name', () => { look.byName = byName ? look.byName.filter((x) => x !== d) : [...look.byName, d]; prefs(); if (folder !== d) collection = ''; enter(d); }],
    ['Move folder to Trash', () => trashFolder(d)],
  ]);
}
function renameFolder(d) {
  const panel = sheet('Rename folder', '<input name="d" autocomplete="off" autocapitalize="off"><div class="buttons"><button data-close type="button">Cancel</button><button class="main">Rename</button></div>', (f) => {
    const name = folderName(f.d.value);
    if (!name || name.includes('/')) { say('Enter a name without /'); return false; }
    moveFolder(d, (dirOf(d) ? dirOf(d) + '/' : '') + name);
  });
  panel.d.value = leaf(d); panel.d.focus({ preventScroll: true }); panel.d.select();
}
/** A folder goes with all that is in it, on the Mac in one step */
function moveFolder(from, to) {
  if (from === to) return;
  if (inDir(to, from)) return say('A folder cannot go into itself');
  if (folders().some((x) => same(x, to) && !same(x, from))) return say('There is already a folder with that name there');
  const at = (p) => to + p.slice(from.length), names = Object.fromEntries([...notes.keys()].filter((p) => inDir(p, from)).map((p) => [p, at(p)]));
  if (Object.values(names).some((p) => p.length > 390) || to.length > 300) return say('Choose a shorter name');
  relocate(names);
  dirs = [...new Set([...dirs.map((x) => (inDir(x, from) ? at(x) : x)), to])]; save('kv', dirs, 'dirs');
  for (const k of ['byName', 'shut']) look[k] = look[k].map((x) => (inDir(x, from) ? at(x) : x));
  prefs();
  queue({ op: 'movedir', path: from, to, names });
  if (inDir(folder, from)) folder = at(folder);
  drawList();
  say(dirOf(from) === dirOf(to) ? 'Renamed' : dirOf(to) ? `Moved into ${dirOf(to)}` : 'Moved out');
}
function trashFolder(d) {
  const list = [...notes.keys()].filter((p) => inDir(p, d)), all = folders().filter((x) => inDir(x, d)), more = all.length - 1;
  const go = () => {
    messagesFirst(list).forEach((p) => { if (notes.has(p)) discard(p); });
    // the innermost first; the Mac keeps a folder that has other files in it
    for (const x of all.sort((a, b) => b.length - a.length)) queue({ op: 'rmdir', path: x });
    dirs = dirs.filter((x) => !inDir(x, d)); save('kv', dirs, 'dirs');
    for (const k of ['byName', 'shut']) look[k] = look[k].filter((x) => !inDir(x, d));
    prefs();
    if (inDir(folder, d)) folder = dirOf(d);
    drawList(); say(list.length ? `${count(list.length)} in the trash for 30 days` : 'Folder removed');
  };
  if (!list.length && !more) return go();
  sheet(`Move “${leaf(d)}” to Trash?`, `<p>${count(list.length)}${more ? ` and ${more} folder${more === 1 ? '' : 's'} inside` : ''}. You can restore the notes from Trash for 30 days; each goes back to its folder.</p><div class="buttons"><button type="button" data-close>Cancel</button><button class="danger">Move to Trash</button></div>`, go);
}
/** Asks for a name */
function newFolder(done, parent = '') {
  sheet(parent ? `New folder in ${leaf(parent)}` : 'New folder', '<input name="d" placeholder="campus, or campus/fall" autocomplete="off" autocapitalize="off"><div class="buttons"><button type="button" data-close>Cancel</button><button class="main">OK</button></div>', (f) => {
    const d = folderName(f.d.value);
    if (!d) return false;
    closeSheet(); done(d);
  });
  form.d.focus({ preventScroll: true });
}
function queue(op) {
  ops.push({ key: Date.now() + '-' + Math.random().toString(36).slice(2), ...op });
  save('kv', ops, 'ops'); syncSoon(100);
}
const withStudy = (path) => [path, ...(isStudy(path) ? [] : [studyOf(path)])].filter((p) => notes.has(p));

$('#more').onclick = () => noteMenu(open);
/** moving: a folder that moves itself, so it and the ones in it cannot be chosen */
function moveSheet(paths, move, moving = '') {
  const at = moving ? dirOf(moving) : paths.every((p) => dirOf(p) === dirOf(paths[0])) ? dirOf(paths[0]) : null;
  sheet('Move to', `<div class="fields">${['', ...folders().filter((d) => !inDir(d, moving))].map((d) => `<div class="pick${d === at ? ' on' : ''}" data-d="${escHtml(d)}" style="margin-left:${d ? (d.split('/').length - 1) * 24 : 0}px">${d ? escHtml(leaf(d)) : moving ? 'Top level' : 'No folder'}</div>`).join('')}</div><div class="buttons"><button type="button" data-close>Cancel</button><button type="button" data-new>+ Folder</button></div>`);
  form.onclick = (e) => {
    const d = e.target.closest('[data-d]');
    if (d) { closeSheet(); move(d.dataset.d); }
    if (e.target.closest('[data-new]')) newFolder(move);
  };
}
/** Moves or renames a note with its study note; returns what stands in the way, if anything */
function place(path, dir, name = path.split('/').pop()) {
  const target = (dir ? dir + '/' : '') + name;
  const files = withStudy(path), to = p => p === path ? target : studyOf(target);
  if (target === path) return;
  if (target.length > 390 || isStudy(target)) return 'Choose a shorter name without .study';
  if (notes.has(studyOf(target))) return 'That name already has a study note';
  if (files.some((p) => notes.has(to(p)))) return 'There is already a note with that name there';
  const names = Object.fromEntries(files.map((p) => [p, to(p)]));
  relocate(names);
  queue({ op: 'move', path, to: to(path), names });
}
/** Gives notes other paths on the phone: {from: to} */
function relocate(names) {
  for (const [p, target] of Object.entries(names)) {
    if (!notes.has(p)) continue;
    const n = { ...notes.get(p), path: target };
    if (edits.has(p)) { const e = edits.get(p); edits.delete(p); edits.set(e.path = target, e); }
    for (const map of [look.positions, look.recent, versions]) if (Object.hasOwn(map, p)) { map[n.path] = map[p]; delete map[p]; }
    look.pins = look.pins.map(x => x === p ? n.path : x);
    notes.delete(p); drop('notes', p);
    notes.set(n.path, n); save('notes', { ...n });
  }
  // a new object, so that one being sent under the old name is not taken for it
  if (typed.some((t) => names[t.note])) { typed = typed.map((t) => (names[t.note] ? { ...t, note: names[t.note] } : t)); keepTyped(); }
  prefs(); save('kv', versions, 'versions');
}
function moveTo(path, dir, name = path.split('/').pop()) {
  const target = (dir ? dir + '/' : '') + name;
  if (target === path) return;
  const error = place(path, dir, name);
  if (error) return say(error);
  prefs();
  if (open === path) { open = target; history.replaceState({ open }, ''); drawNote(); }
  else drawList();
  say(dirOf(path) === dir ? 'Renamed' : dir ? `Moved to ${dir}` : 'Moved out of its folder');
}
function discard(path) {
  const files = withStudy(path).map((p) => { const n = notes.get(p); return { path: p, base: n.base, ...(n.dirty ? { text: n.text } : {}), kept: n.text, time: n.time }; });
  const start = (notes.get(path)?.text ?? '').slice(0, 3000);
  for (const { path: key } of files) {
    delete look.recent[key]; delete look.positions[key]; delete versions[key];
    look.pins = look.pins.filter(p => p !== key);
  }
  prefs(); save('kv', versions, 'versions');
  for (const f of files) { notes.delete(f.path); drop('notes', f.path); }
  queue({ op: 'delete', path, files, show: start });
}
function remove(path) {
  discard(path);
  say('In the trash for 30 days');
  if (history.state?.open) history.back(); else show('home');
}

function drawBin() {
  const all = trashed();
  $('#list').innerHTML = all.map((t) => `<div class="row" data-bin="${escHtml(String(t.id))}" role="button" tabindex="0"><div class="doc-symbol">${icon('note')}</div><div class="excerpt"><b>${escHtml(ed.titleOf(t.path, t.text).title)}</b><span>${escHtml(dirOf(t.path) ? dirOf(t.path) + '/ ' : '')}${t.left} day${t.left === 1 ? '' : 's'} left${t.study ? ' · with its study note' : ''}</span></div>${icon('chevron')}</div>`).join('')
    + (all.length ? '<div class="none">Notes here are deleted for good when their days run out.<br><br><button type="button" id="empty">Empty the trash</button></div>' : '<div class="none">The trash is empty. Deleted notes stay here for 30 days.</div>');
  if (all.length) $('#empty').onclick = () => sure(`Delete ${all.length === 1 ? 'this note' : `all ${all.length} notes`} for good?`, all);
}
/** Deletes that the Mac has not done yet cannot be removed for good until it has */
function sure(title, items, after) {
  if (items.some((t) => t.op)) { syncSoon(100); return say('Wait for the next sync with your Mac, then try again'); }
  sheet(title, '<p>This cannot be undone.</p><div class="buttons"><button type="button" data-close>Cancel</button><button class="danger">Delete for good</button></div>', () => { queue({ op: 'remove', ids: items.map((t) => t.id) }); after?.(); drawList(); });
}
function restore(t) {
  if (t.op) {
    if (!ops.includes(t.op) || flying.has(t.op.key)) return false;
    ops = ops.filter((o) => o !== t.op); save('kv', ops, 'ops');
    for (const f of t.op.files) { const n = { path: f.path, text: f.kept, base: f.base, dirty: f.text !== undefined, time: f.time }; notes.set(f.path, n); save('notes', { ...n }); }
    syncSoon(100);
  } else queue({ op: 'restore', id: t.id });
  return true;
}
const restored = (list) => (failed && list.some((t) => !t.op) ? (list.length > 1 ? 'They come' : 'It comes') + ' back at the next sync' : 'Restored');
function bringBack(t) {
  if (!restore(t)) return say('It is just being deleted; try again in a moment');
  say(restored([t])); drawList();
}
function binSheet(id) {
  const t = trashed().find((x) => String(x.id) === id);
  if (!t) return;
  sheet(ed.titleOf(t.path, t.text).title, '<div class="fields words"></div><div class="buttons"><button type="button" data-do="gone" class="danger">Delete for good</button><button type="button" data-do="back" class="main">Restore</button></div>');
  form.querySelector('.words').textContent = locked(t.text) ? 'This note is locked.' : t.text;
  form.onclick = (e) => {
    const what = e.target.closest('[data-do]')?.dataset.do;
    if (!what) return;
    closeSheet();
    if (what === 'gone') return sure('Delete this note for good?', [t]);
    bringBack(t);
  };
}

/* ── reading ── */
function drawNote() {
  const text = textOf(open), doc = $('#doc'), lines = text.split('\n');
  while (lines.length > 1 && !lines.at(-1).trim()) lines.pop();
  $('#where').textContent = (isLocked(open) ? '🔒 ' : '') + titleAt(open);
  const frag = document.createDocumentFragment();
  for (const b of render(lines)) {
    const el = document.createElement('div');
    el.className = 'ln ' + b.cls;
    el.style.setProperty('--in', b.indent);
    el.innerHTML = b.html;
    frag.append(el);
  }
  doc.replaceChildren(frag);
  showPdfs(doc.children);
  const study = isStudy(open), o = study ? overlay([], []) : overlay(lines, linesOf(studyOf(open)));
  const any = o.items.length + o.open.length + o.lost.length > 0;
  studyInto(doc, showStudy ? o : {});
  $('#study').hidden = !showStudy || !(o.open.length + o.lost.length + o.items.filter((q) => q.at === 0).length);
  $('#study').innerHTML = `<div class="lists">${looseHtml(o)}</div>`;
  for (const b of ['#ask', '#remark']) $(b).hidden = study;
  $('#hide').hidden = !study && !any;
  $('#hide').textContent = study ? 'Go to the message' : showStudy ? 'Hide study' : 'Show study';
  fold(lines);
  for (const r of doc.querySelectorAll('.cm-ref')) r.classList.toggle('marked', look.marks.includes(r.dataset.ref));
  for (const [i, el] of [...doc.children].entries()) if (expanded || single.has(i + 1)) expandRefs(el);
}
function fold(lines) {
  const pts = points(lines), ends = new Map(), stack = [];
  // Close each branch at the next sibling or heading, in a single pass.
  let next = 0;
  for (let i = 0; i <= lines.length; i++) {
    const p = pts[next]?.line === i + 1 ? pts[next++] : null;
    if (!p && i < lines.length && !/^#{1,6}\s/.test(lines[i]) && !SPEAKER.test(lines[i])) continue;
    let end = i;
    while (end && !lines[end - 1].trim()) end--;
    while (stack.length && (!p || stack.at(-1).depth >= p.depth)) ends.set(stack.pop().line, end);
    if (p && folded.has(p.line)) stack.push(p);
  }
  let hideThrough = 0;
  [...doc.children].forEach((el, i) => {
    el.hidden = i < hideThrough;
    const end = ends.get(i + 1) || 0;
    if (end > i + 1) el.dataset.fold = '⋯ ' + (end - i - 1);
    else delete el.dataset.fold;
    hideThrough = Math.max(hideThrough, end);
  });
}
$('#page').onclick = (e) => {
  const ref = e.target.closest('.cm-ref'), st = e.target.closest('[data-block]'), mk = e.target.closest('.pt > .mk'), ln = e.target.closest('.ln');
  const a = e.target.closest('a');
  if (a?.dataset.to) {
    const { note, file } = target(a.dataset.to), same = (p) => p.normalize() === note.normalize();
    if (note) { const path = [...notes.keys()].find(same); if (path) go(path); else say('That note is not here'); }
    if (file) say('That file is on your Mac: open this link there');
  }
  if (a || e.target.closest('.pdf')) return;
  if (ln) selectedLine = [...$('#doc').children].indexOf(ln) + 1;
  if (ref) return void verses(ref.dataset.ref || ref.textContent, selectedLine);
  if (st) return ask({ block: +st.dataset.block });
  if (!ln) return;
  const n = [...$('#doc').children].indexOf(ln) + 1;
  if (document.body.classList.contains('outline-only')) return;
  if (mk || ln.dataset.fold) { if (!folded.delete(n)) folded.add(n); return fold(linesOf(open)); }
  const hymn = /^\s*hymns?:\s*(.+)$/i.exec(linesOf(open)[n - 1]);
  if (hymn) words(hymn[1]);
};
$('#hide').onclick = () => { if (isStudy(open)) go(messageOf(open)); else { showStudy = !showStudy; drawNote(); } };
$('#edit').onclick = () => write();

// Without the Bible text on the phone, the Mac gets the verses: this page may only talk to the Mac
setWeb(async (ref) => {
  const r = await fetch('/api/verses', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jot': '1' }, body: JSON.stringify({ ref: ref.display }), signal: AbortSignal.timeout(40000) })
    .then((a) => (a.ok ? a.json() : { error: 'The Mac answered ' + a.status }), () => ({ error: 'This verse is not on the phone, and the Mac cannot be reached' }));
  if (r.error) throw new Error(r.error);
  return r;
});
async function verses(text, line) {
  const ref = parseQuery(text);
  if (!ref) return;
  sheet('', '<div class="fields v-body"><div class="v-load">loading…</div></div><div class="buttons"><button type="button" data-refmenu>Actions</button><button type="button" class="main" data-close>Close</button></div>');
  form.querySelector('[data-refmenu]').onclick = () => verseMenu(text, line);
  const box = form.querySelector('.v-body');
  try {
    const result = await fetchVerses(ref, { translation: 'kjv' });
    box.innerHTML = versesHtml(ref, result);
    box.querySelectorAll(':scope > p').forEach((p,i) => {
      const v = result.verses[i];
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'plain verseMark';
      const refresh = () => {
        const active = look.marks.includes(v.ref);
        b.textContent = active ? 'Unhighlight' : 'Highlight'; p.classList.toggle('marked', active);
      };
      b.onclick = () => { markVerse(v.ref); refresh(); };
      p.append(b); refresh();
    });
  } catch (e) { box.innerHTML = `<div class="v-err">${escHtml(e.message)}</div>`; }
}
let hymnList;
const allHymns = () => (hymnList ||= fetch('/hymns.json').then((r) => r.json()).catch(() => { hymnList = null; throw new Error('The hymns are not on this phone yet; open jot once near your Mac'); }));
const hymnHtml = (h) => stanzas(h[2]).map(({ label, lines }) => `<div class="stanza"><b>${label}</b><div>${lines.map((l) => `<p${l.deep ? ' class="deep"' : ''}>${escHtml(l.text)}</p>`).join('')}</div></div>`).join('');
async function words(text) {
  try {
    const h = hymnOnLine(await allHymns(), text.trim());
    if (h?.[2]) sheet(`${h[0] || ''} ${h[1]}`.trim(), `<div class="fields words">${hymnHtml(h)}</div><div class="buttons">${hymnUrl(h) ? `<a class="button" href="${hymnUrl(h)}" target="_blank" rel="noreferrer">Open in atlcs.app</a>` : ''}<button type="button" class="main" data-close>Close</button></div>`);
    else say('No words for that hymn');
  } catch (e) { say(e.message); }
}

/* ── study questions and notes ── */
function ask({ block, kind = 'q' }) {
  const note = open, file = studyOf(open), lines = linesOf(open), pts = places(lines);
  const old = block ? blocks(linesOf(file)).find((b) => b.line === block) : null;
  if (block && !old) return;
  kind = old?.kind || kind;
  const on = new Set(old ? old.links.map((l) => resolve(l, pts)).filter(Boolean) : []), lost = old ? old.links.filter((l) => !resolve(l, pts)) : [];
  sheet(old ? (kind === 'q' ? old.label : 'Study note') : kind === 'q' ? 'New question' : 'New study note',
    `<div class="fields">${kind === 'q' ? '<textarea name="t" placeholder="Question"></textarea>' : ''}<textarea name="b" placeholder="${kind === 'q' ? 'Answer (can wait)' : 'Study note'}"></textarea>
     <label>${kind === 'q' ? 'Answered at' : 'On'}${lost.length ? ` (was at ${escHtml(lost.join(' · '))})` : ''}</label>
     <div>${pts.map((p, i) => `<div class="pick${on.has(p) ? ' on' : ''}" data-p="${i}" style="padding-left:${(p.depth - 1) * 16 + 4}px"><span>${p.place ? `${p.path} <small>${p.place}</small>` : `${escHtml(p.marker)} ${escHtml(p.text)}`}</span></div>`).join('')}</div></div>
     <div class="buttons"><button type="button" data-close>Cancel</button><button class="main">Save</button></div>`, (f) => {
      const links = pts.filter((p) => on.has(p)).map(linkText);
      const text = f.t?.value.trim() || '', body = f.b.value;
      if (kind === 'q' ? !text : !body.trim()) { say(kind === 'q' ? 'Write the question first' : 'Write the note first'); return false; }
      if (kind === 's' && !links.length) { say('Tick where it goes: a point, Intro or End'); return false; }
      try {
        // while the sheet was open a sync may have moved things
        const cur = notes.has(file) ? linesOf(file) : [];
        let at = block;
        if (old) at = blocks(cur).find((b) => b.kind === old.kind && b.label === old.label && b.text === old.text && b.body.join('\n') === old.body.join('\n') && b.links.join() === old.links.join())?.line;
        if (old && !at) throw new Error('That question just changed on the Mac; try again');
        setText(file, saveBlock(cur, { at, kind, text, links: links.length ? links : lost, body }, titleAt(note), now()).join('\n'));
        drawNote();
      } catch (e) { say(e.message); return false; }
    });
  if (form.t) form.t.value = old?.text || '';
  form.b.value = old?.body.join('\n') || '';
  form.onclick = (e) => { const p = e.target.closest('[data-p]'); if (!p) return; const x = pts[p.dataset.p]; if (!on.delete(x)) on.add(x); p.classList.toggle('on', on.has(x)); };
  if (!old) (form.t || form.b).focus({ preventScroll: true });
}
$('#ask').onclick = () => ask({ kind: 'q' });
$('#remark').onclick = () => ask({ kind: 's' });

/* ── writing ── */
const box = $('#text'), past = [], future = []; // undo steps
let lastPast = 0;
const state = () => ({ text: box.value, at: box.selectionStart });
function remember(s, force) {
  future.length = 0;
  if (past.at(-1)?.text === s.text) return;
  if (force || Date.now() - lastPast > 1500) { past.push(s); if (past.length > 200) past.shift(); }
  lastPast = Date.now();
}
function put(s) {
  if (!s) return false;
  remember(state(), true);
  box.value = s.text;
  box.setSelectionRange(s.at, s.at);
  before = s;
  keep();
  refreshEditor();
  return true;
}
let before = { text: '', at: 0 };
const keep = () => { if (writing && (box.value.trim() || notes.has(writing))) setText(writing, box.value); };
function write(at) {
  writing = open;
  snapshot(open);
  look.recent[open] = Date.now(); prefs();
  document.body.classList.remove('focus'); $('#leaveFocus').hidden = true;
  for (const s of ['home', 'read', 'write']) $('#' + s).hidden = s !== 'write';
  box.value = textOf(open); past.length = future.length = 0; lastPast = 0;
  before = state();
  box.focus({ preventScroll: true });
  const pos = at ?? box.value.length;
  box.setSelectionRange(pos, pos); before = state();
  $('#mini').hidden = !look.preview; refreshEditor();
  fit();
}
function finish() { typing.end(); keep(); box.blur(); writing = null; }
$('#done').onclick = () => {
  const n = box.value.slice(0, box.selectionStart).split('\n').length;
  finish();
  if (!notes.has(open)) return history.back();
  show('read'); jumpTo(Math.min(n,lineCount()));
  const row = doc.children[n-1], line = linesOf(open)[n-1];
  if (row && line && row.offsetHeight > page.clientHeight) {
    const fraction = 1 - (lineEnd(box.value,n) - box.selectionStart) / line.length;
    page.scrollTop += Math.max(0, row.offsetHeight * fraction - page.clientHeight * .55);
  }
};
function undo(from, to) {
  const s = from.pop();
  if (!s) return say('No more changes');
  to.push(state()); box.value = s.text; box.setSelectionRange(s.at, s.at); before = s; lastPast = 0; keep(); box.focus({ preventScroll: true }); refreshEditor();
}
$('#undo').onclick = () => undo(past, future);
$('#redo').onclick = () => undo(future, past);
$('#previewToggle').onclick = () => {
  look.preview = !look.preview; prefs(); $('#mini').hidden = !look.preview;
  box.focus({ preventScroll: true }); refreshEditor();
};
let frame;
function refreshEditor() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    if (!writing || !$('#sheet').hidden) return;
    $('#previewToggle').setAttribute('aria-pressed', !!look.preview);
    if (look.preview) previewAt($('#mini'), box.value, box.selectionStart);
    followCaret(box);
  });
}
// one character is typed; more at once is the keyboard's correction, a suggestion, a swipe or dictation
function countTyped(e) {
  if (!writing || !/^insert(Text|CompositionText|FromComposition|ReplacementText|DictationResult)$/.test(e.inputType)) return;
  const t = typedIn(before.text, box.value);
  if (t) typing.typed({ note: writing, ...t });
}
box.addEventListener('beforeinput', (e) => {
  if ((e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') && box.selectionStart === box.selectionEnd && !isStudy(writing)) {
    e.preventDefault();
    before = state();
    put(ed.enter(before));
  }
});
box.addEventListener('input', (e) => { countTyped(e); remember(before); before = state(); keep(); refreshEditor(); });
document.addEventListener('selectionchange', () => { if (writing && document.activeElement === box && box.value === before.text) { before = state(); refreshEditor(); } });

function nextQuestion() {
  const questions = blocks(box.value.split('\n')).filter(b => b.kind === 'q');
  const num = Math.max(0, ...questions.map(b => parseInt(b.label.slice(1),10) || 0)) + 1;
  const text = box.value.trimEnd() + '\n\nQ' + num + ': ';
  put({ text, at:text.length });
}
const keys = [
  ['Highlight', () => put(ed.highlight(state(), box.selectionEnd)) || say('Select words on one line first')],
  ['Margin', () => put(ed.margin(state())) || say('Use on an ordinary paragraph')],
  ['Quote', () => insertQuote()],
  ['Next', () => isStudy(writing) ? nextQuestion() : put(ed.next(state())) || say('No outline point above')],
  ['⇤', () => put(ed.shift(state(), false) || ed.shiftPoint(state(), false)) || say('Works on an empty point')],
  ['⇥', () => put(ed.shift(state(), true) || ed.shiftPoint(state(), true)) || say('Works on an empty point')],
  ['Note ¹', () => put(ed.note(state())) || say('Put the cursor after a word')],
  ['Verse', () => insertVerse()],
  ['Find later', () => findLater()],
  ['Time', () => { const s = state(), t = now(); put({ text: s.text.slice(0, s.at) + t + s.text.slice(s.at), at: s.at + t.length }); }],
  ['Speaker', () => insertSpeaker()],
  ['Hymn', () => insertHymn()],
  ['Reading', () => insertReading()],
  ['Date', () => put(ed.addDate(state(), now())) || say('This note already has a date')],
];
function toolbar() {
  $('#keys').innerHTML = look.toolbar.map(k => `<button type="button" data-key="${k}">${k}</button>`).join('') + '<button type="button" aria-label="More writing tools">•••</button>';
}
$('#keys').addEventListener('pointerdown', e => e.preventDefault());
$('#keys').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  buzz();
  if (b.dataset.key) return runKey(b.dataset.key);
  const a = box.selectionStart, z = box.selectionEnd;
  const back = () => { box.focus({ preventScroll: true }); box.setSelectionRange(a,z); };
  menu('Writing tools', [...keys.map(([k]) => [k, () => { back(); runKey(k); }]), ['Customize toolbar', customize]], back);
};
function runKey(name) { before = state(); keys.find(([k]) => k === name)?.[1](); }
function customize() {
  const list = new Set(look.toolbar);
  sheet('Choose up to five keys', '<div class="fields">' + keys.map(([name]) => `<button type="button" class="pick ${list.has(name) ? 'on' : ''}">${name}</button>`).join('') + '</div><div class="buttons"><button type="button" data-close>Cancel</button><button class="main">Save</button></div>', () => {
    look.toolbar = [...list]; prefs(); toolbar(); closeSheet(); box.focus({ preventScroll: true });
  });
  form.onclick = e => {
    const b = e.target.closest('.pick');
    if (!b) return;
    if (!list.delete(b.textContent)) {
      if (list.size >= 5) return say('Remove a key first');
      list.add(b.textContent);
    }
    b.classList.toggle('on');
  };
}

/** A sheet with a search box and a list; done(chosen values) */
function choose(title, hint, first, find, done, many = false) {
  const s = state(), on = new Map();
  let shown = [];
  sheet(title, `<input name="q" placeholder="${hint}" autocomplete="off" autocapitalize="off" autocorrect="off"><div class="fields"></div><div class="buttons"><button type="button" data-close>Cancel</button><button class="main">Insert</button></div>`, () => {
    if (box.value !== s.text) { say('This note changed while the picker was open. Please try again.'); return; }
    const got = on.size ? [...on.values()] : shown.length === 1 ? [shown[0].value] : [];
    if (!got.length) { say('Pick one first'); return false; }
    closeSheet(); box.focus({ preventScroll: true }); box.setSelectionRange(s.at, s.at); before = s;
    done(got, s);
  }, () => { box.focus({ preventScroll: true }); box.setSelectionRange(s.at, s.at); });
  const list = form.querySelector('.fields');
  let turn = 0;
  const draw = async () => {
    const t = ++turn;
    on.clear(); shown = []; list.textContent = 'Looking…';
    let r;
    try { r = await find(form.q.value.trim()); } catch (e) { r = e.message; }
    if (t !== turn || $('#sheet').hidden || !list.isConnected) return;
    shown = Array.isArray(r) ? r : []; on.clear();
    shown.forEach((x, i) => { if (x.on) on.set(i, x.value); });
    list.innerHTML = shown.map((x, i) => `<div class="pick${x.on ? ' on' : ''}" data-i="${i}"><span>${escHtml(x.label)}${x.more ? `<small>${escHtml(x.more)}</small>` : ''}</span></div>`).join('') || `<div class="none">${escHtml(typeof r === 'string' ? r : '')}</div>`;
  };
  let timer;
  form.q.oninput = () => { ++turn; on.clear(); shown = []; list.textContent = ''; clearTimeout(timer); timer = setTimeout(() => { if (list.isConnected) draw(); }, 180); };
  list.onclick = (e) => {
    const p = e.target.closest('[data-i]');
    if (!p) return;
    const i = +p.dataset.i;
    if (!many) { on.clear(); on.set(i, shown[i].value); return form.requestSubmit(); }
    if (!on.delete(i)) on.set(i, shown[i].value);
    p.classList.toggle('on', on.has(i));
  };
  form.q.value = first; draw();
  // with something to pick already, the list gets the room of the keyboard on the screen
  if (first && document.body.classList.contains('keyboard')) document.activeElement?.blur();
  else { form.q.focus({ preventScroll: true }); form.q.select(); }
}
function insertVerse(query = '') {
  const s = state(), n = s.text.slice(0, s.at).split('\n').length, lines = s.text.split('\n').slice(0, n), line = lines[n - 1], here = noteRefs(lines)[n - 1].at(-1);
  const ref0 = here ? line.slice(here.from, here.to) : '';
  choose('Insert verses', 'Reference or words from a verse', query || here?.display || '', async (q) => {
    const ref = verseQuery(q);
    if (!ref) {
      if (q.length < 2) return 'Type a reference or a phrase';
      const r = await searchVerseText(q);
      return r.error || r.verses.map(v => ({ label: v.ref + ' ' + v.text, value: [v.ref + ' ' + v.text] }));
    }
    const { verses } = await fetchVerses(ref, { translation: 'kjv' });
    return verses.flatMap((v) => [{ label: `${v.ref} ${v.text}`, value: [`${v.ref} ${v.text}`], on: true },
      ...(v.notes || []).map(([mark, word, paras]) => ({ label: `Note ${mark} ${word}`, more: paras[0].slice(0, 140), value: [`${v.ref}, note ${mark}${word ? ` (${word})` : ''}: ${paras[0]}`, ...paras.slice(1)] }))]);
  }, (got, at) => put(ed.insertBelow(at, got.flat().map((l) => '> ' + l), ref0)), true);
}
function findLater() {
  const s = state(), back = () => { box.focus({ preventScroll: true }); box.setSelectionRange(s.at, s.at); };
  sheet('Quote to find later', '<div class="fields"><input name="q" placeholder="Words to look for" autocomplete="off" autocapitalize="off"><input name="where" placeholder="Where: lee; cwwl 1958; romans (can be empty)" autocomplete="off" autocapitalize="off"></div><div class="buttons"><button type="button" data-close>Cancel</button><button class="main">Add</button></div>', (f) => {
    const q = f.q.value.trim(), where = f.where.value.trim();
    if (!q) { say('Write what to look for'); return false; }
    closeSheet(); back(); before = s;
    put(ed.insertBelow(s, [`Find: ${q}${where ? ` / ${where}` : ''}`]));
  }, back);
  form.q.focus({ preventScroll: true });
}
const initials = (name) => { const p = name.toLowerCase().split(/[ .-]+/).filter(Boolean).map((w) => w[0]); return p.length < 2 ? [] : [p.join(''), p[0] + p.at(-1)]; };
function insertSpeaker() {
  choose('Speaker', 'Name or initials', '', (q) => {
    const t = q.toLowerCase(), all = speakers.map((l) => l.split(/\s*=\s*/)), out = [];
    for (const test of [(n, own) => own?.toLowerCase() === t || initials(n).includes(t), (n) => n.toLowerCase().split(/[ .-]+/).some((w) => w.startsWith(t))])
      for (const [n, own] of all) if ((!t || test(n, own)) && !out.includes(n)) out.push(n);
    const list = out.map((n) => ({ label: n, value: n }));
    if (q && !out.some((n) => n.toLowerCase() === t)) list.push({ label: `“${q}”`, more: 'a new name', value: q });
    return list;
  }, ([name], at) => put(ed.speaker(at, name, clock())));
}
function insertHymn() {
  choose('Hymns', '499, or words from it', '', async (q) => {
    if (!q) return '';
    const { exact, hymns } = findHymns(await allHymns(), q);
    return hymns.length ? hymns.map((h) => ({ label: `${h[0] || ''} ${h[1]}`.trim(), more: h[4], value: `${h[0] || ''} ${h[1]}`.trim(), on: exact })) : 'No hymn has those words';
  }, (got, at) => put(ed.hymns(at, got)), true);
}
function insertReading() {
  const s = state(), back = () => { box.focus({ preventScroll: true }); box.setSelectionRange(s.at, s.at); };
  if (isStudy(writing)) return say('The scripture reading goes in the message note');
  sheet('Scripture reading', '<div class="fields"><input name="q" placeholder="eph 1:3-6; rom 8:29" autocomplete="off" autocapitalize="off" autocorrect="off"></div><div class="buttons"><button type="button" data-close>Cancel</button><button class="main">Save</button></div>', (f) => {
    const text = f.q.value.trim();
    if (!text) { say('Write the references'); return false; }
    closeSheet(); back(); before = s;
    put(ed.reading(s, tidyRefs(text)));
  }, back);
  form.q.value = s.text.split('\n').find((l) => READING.test(l))?.replace(READING, '').trim() || '';
  form.q.focus({ preventScroll: true });
}

/* the visible part above the keyboard */
function fit() {
  // an icon added while the page still asked for black-translucent: iOS keeps a strip below the page
  const top = parseFloat(getComputedStyle(document.body).getPropertyValue('padding-top')) || 0;
  document.body.classList.toggle('strip', !!navigator.standalone && innerHeight > innerWidth && top > 20 && screen.height - innerHeight > 20);
  const v = window.visualViewport, w = $('#write'), sh = $('#sheet');
  document.body.classList.toggle('keyboard', !!v && innerHeight - v.height > 120);
  for (const el of [w, sh]) { el.style.top = (v?.offsetTop || 0) + 'px'; el.style.height = (v?.height || innerHeight) + 'px'; }
}
visualViewport?.addEventListener('resize', () => { fit(); refreshEditor(); });
visualViewport?.addEventListener('scroll', fit);
// iOS pushes the page up to show the field that gets the keyboard. Everything here is already
// sized to what is visible, so that only puts the page and the sheet out of step: undo it.
let settling = [];
function settle() {
  settling.forEach(clearTimeout);
  settling = [60, 350, 700].map((ms) => setTimeout(() => {
    if (!touching && (scrollY || visualViewport?.offsetTop)) scrollTo(0, 0);
    fit();
  }, ms));
}
addEventListener('focusin', settle);
addEventListener('focusout', settle);
holdPage(() => !$('#sheet').hidden || document.body.classList.contains('keyboard'));

/* ── sheets ── */
let form = $('#sheet form'), onCancel = null;
function sheet(title, html, submit, cancel) {
  const fresh = document.createElement('form'); // drops the last sheet's handlers
  form.replaceWith(fresh); form = fresh;
  onCancel = cancel || null;
  form.innerHTML = (title ? `<h2>${escHtml(title)}</h2>` : '') + html;
  form.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) cancelSheet(); });
  form.onsubmit = (e) => {
    e.preventDefault();
    const current = form;
    if (submit?.(current) !== false && current === form) closeSheet();
  };
  $('#sheet').hidden = false;
  held = touching;
  if (held) holdStill();
  for (const screen of document.querySelectorAll('body > section')) screen.inert = true;
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-modal', 'true');
  form.setAttribute('aria-label', title || 'Verses');
  // A drag beginning on the sheet handle or title can be cancelled by sliding back.
  const handle = document.createElement('div');
  handle.className = 'handle';
  form.prepend(handle);
  let touch;
  const panel = form;
  panel.addEventListener('pointerdown', e => {
    if (!e.target.matches('.handle, h2') || e.button !== 0) return;
    touch = e.clientY; panel.setPointerCapture(e.pointerId);
  });
  panel.addEventListener('pointermove', e => {
    if (touch !== undefined) panel.style.transform = 'translateY(' + Math.max(0, e.clientY - touch) + 'px)';
  });
  function finishDrag(e) {
    if (touch === undefined) return;
    const distance = e.clientY - touch;
    touch = undefined;
    panel.style.transform = '';
    if (e.type === 'pointerup' && distance > Math.min(100,panel.clientHeight * .28)) cancelSheet();
  }
  panel.addEventListener('pointerup', finishDrag);
  panel.addEventListener('pointercancel', finishDrag);
  fit(); return form;
}
function closeSheet() {
  $('#sheet').hidden = true; onCancel = null;
  for (const screen of document.querySelectorAll('body > section')) screen.inert = false;
}
function cancelSheet() { const c = onCancel; closeSheet(); c?.(); }
$('#sheet').onclick = (e) => { if (e.target === $('#sheet')) cancelSheet(); };
// Holding a note opens its menu under the finger: lifting it must not press what is there
let touching = false, held = false;
document.addEventListener('pointerdown', () => { touching = true; held = false; }, true);
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => { touching = false; }, true);
// iOS would also select the word that is now under that finger: nothing can be selected until it lifts.
// iOS may report the lift late, or only as cancelled, so what it selected goes away then too
function holdStill() {
  const body = document.body, ends = ['pointerup', 'pointercancel', 'touchend', 'touchcancel'];
  const clear = () => { const s = window.getSelection(); if (s?.rangeCount && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)) s.removeAllRanges(); };
  let timer;
  const done = () => {
    clear(); body.classList.remove('held'); clearTimeout(timer);
    document.removeEventListener('selectionchange', clear);
    document.removeEventListener('pointerdown', done, true);
    for (const t of ends) document.removeEventListener(t, lift, true);
  };
  const lift = () => { clearTimeout(timer); timer = setTimeout(done, 400); };
  clear(); body.classList.add('held');
  document.addEventListener('selectionchange', clear);
  document.addEventListener('pointerdown', done, true);
  for (const t of ends) document.addEventListener(t, lift, true);
}
$('#sheet').addEventListener('click', (e) => { if (held && e.detail) { e.preventDefault(); e.stopPropagation(); } held = false; }, true);

// A menu always closes before the selected action can open a new sheet.
function menu(title, entries, cancel) {
  const items = entries.filter(Boolean);
  const panel = sheet(title, '<div class="fields actions">' + items.map(([label], i) =>
    `<button type="button" data-action="${i}">${escHtml(label)}</button>`).join('') +
    '</div><button type="button" data-close>Cancel</button>', undefined, cancel);
  for (const button of panel.querySelectorAll('[data-action]')) {
    const label = button.textContent;
    const symbol = [['check','^Select'],['trash','Trash'],['share','Share|Export|Copy'],['pin','[Pp]in'],['clock','history'],['find','Find|related'],['lock','[Ll]ock'],['eye','Hide|Show in lists'],['folder','Move|folder'],['list','[Oo]utline|Jump|^Sort'],['book','verse|footnote'],['expand','[Ff]ocus|Expand'],['compose','Edit|Rename'],['settings','Customize|controls']].find(([,pattern]) => new RegExp(pattern).test(label));
    if (/^Move.* to Trash$/.test(label)) button.classList.add('danger');
    if (symbol) button.insertAdjacentHTML('afterbegin', icon(symbol[0]));
  }
  panel.onclick = e => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    closeSheet(); buzz(); items[b.dataset.action][1]();
  };
}
const page = $('#page'), doc = $('#doc');
let scrollTimer;
page.onscroll = () => {
  if (!open || writing || $('#read').hidden) return;
  look.positions[open] = page.scrollTop;
  clearTimeout(scrollTimer); scrollTimer = setTimeout(prefs, 250);
};
const lineCount = () => doc.querySelectorAll(':scope > .ln').length; // study on the end comes after them
function jumpTo(n) {
  selectedLine = n;
  const target = doc.children[n - 1];
  if (!target) return;
  if (!target.getClientRects().length) {
    document.body.classList.remove('outline-only');
    folded.clear(); fold(linesOf(open));
  }
  page.scrollTop += target.getBoundingClientRect().top - page.getBoundingClientRect().top - 10;
  target.animate?.([{ backgroundColor: 'var(--sel)' }, { backgroundColor: 'transparent' }], 1100);
}
function focusMode() {
  $('#leaveFocus').hidden = !document.body.classList.toggle('focus');
}
$('#leaveFocus').onclick = focusMode;
function outlineMode() {
  if (!doc.querySelector('.pt,.h')) return say('No outline points in this note');
  document.body.classList.toggle('outline-only');
}
function foldAll(collapse) {
  document.body.classList.remove('outline-only');
  folded.clear();
  const lines = linesOf(open);
  if (collapse) for (const p of points(lines)) folded.add(p.line);
  fold(lines);
}
async function expandRefs(el) {
  const refs = [...el.querySelectorAll('.cm-ref')].filter(r => !r.closest('.st,.vs')).map(r => parseQuery(r.dataset.ref || r.textContent)).filter(Boolean);
  if (!refs.length) return;
  const div = document.createElement('div');
  div.className = 'vs'; el.insertBefore(div, el.querySelector('.st'));
  div.textContent = 'Loading verses…';
  const seen = new Set();
  const results = await Promise.all(refs.map(r => fetchVerses(r, { translation: 'kjv' }).catch(() => null)));
  div.innerHTML = results.map(r => r ? r.verses.filter(v => !seen.has(v.ref) && seen.add(v.ref)).map(v =>
    `<p class="${look.marks.includes(v.ref) ? 'marked' : ''}"><b>${escHtml(v.ref)}${r.version === 'RcV' ? '' : ' ' + escHtml(r.version)}</b> ${escHtml(v.text)}</p>`).join('') : 'Verse unavailable').join('');
}
function toggleVerses(n) {
  document.body.classList.remove('outline-only');
  if (n && !doc.children[n-1]?.querySelector('.cm-ref')) {
    const p = points(linesOf(open)).find(p => p.line <= n && n <= p.last);
    if (!p || !doc.children[p.line-1]?.querySelector('.cm-ref')) return say('No references in this point');
    n = p.line;
  }
  if (!n) {
    expanded = !expanded && !single.size; single.clear();
    if (expanded) folded.clear();
  }
  else {
    if (expanded) {
      expanded = false;
      for (const el of doc.querySelectorAll('.vs')) single.add([...doc.children].indexOf(el.parentElement) + 1);
    }
    if (!single.delete(n)) single.add(n);
  }
  drawNote();
}
function navigate(search = false) {
  const lines = linesOf(open);
  const list = points(lines);
  const panel = sheet(search ? 'Find in note' : 'Jump to a point',
    '<input name="term" type="search" placeholder="Search this note" autocomplete="off"><div class="fields"></div><button type="button" data-close>Close</button>');
  const redraw = () => {
    const q = panel.term.value.trim();
    const rows = q ? rank(lines.map((text,i) => ({ line: i+1, text })), q, (l) => prepare([], l.text), true)
      .sort((a,b) => Math.floor(b.score / 1e6) - Math.floor(a.score / 1e6) || a.item.line - b.item.line).map((r) => r.item) : // alike: from the top down
      [...list, ...lines.flatMap((text,i) => /^#+\s/.test(text) ? [{ line:i+1, text }] : [])].sort((a,b) => a.line - b.line);
    // the label of the point in front of its text; a line found in the notes gets that of the point it is under
    panel.querySelector('.fields').innerHTML = `<div class="jumps">${rows.map(({line,text}) => {
      const p = list.find(p => p.line <= line && line <= p.last), own = p?.line === line, head = !own && /^#+\s+(.*)/.exec(text);
      return `<button type="button" data-line="${line}"${head ? ' class="head"' : own && p.depth === 1 ? ' class="top"' : ''}>${p && !head ? `<b>${escHtml(p.path)}</b>` : ''}<span>${escHtml((head ? head[1] : own ? p.text : text.trim()).replace(/\*\*/g, ''))}</span></button>`;
    }).join('')}</div>`;
    if (!rows.length) panel.querySelector('.fields').innerHTML = '<p>No matches</p>';
  };
  panel.onclick = e => { const b = e.target.closest('[data-line]'); if (b) { closeSheet(); jumpTo(+b.dataset.line); } };
  panel.term.oninput = redraw; redraw();
  panel.onsubmit = e => { e.preventDefault(); panel.querySelector('[data-line]')?.click(); };
  if (search) panel.term.focus({ preventScroll: true });
}
$('#jump').onclick = () => menu('Reading', [
  ['Jump to a point', () => navigate()], ['Find in note', () => navigate(true)],
  [document.body.classList.contains('outline-only') ? 'Show notes' : 'Outline only', outlineMode],
  [expanded || single.size ? 'Hide verses' : 'Show all verses', () => toggleVerses()],
  ['Collapse all', () => foldAll(true)], ['Expand all', () => foldAll(false)],
  [$('#leaveFocus').hidden ? 'Focus mode' : 'Exit focus', focusMode],
]);
function markVerse(text) {
  look.marks = look.marks.includes(text) ? look.marks.filter(x => x !== text) : [...look.marks, text];
  prefs(); drawNote();
}
function verseMenu(text, line) {
  const ref = parseQuery(text);
  if (!ref) return;
  const path = open;
  const read = () => fetchVerses(ref, { translation: 'kjv' });
  menu(ref.display, [
    ['Read and see footnotes', () => verses(text, line)],
    ['Insert below', () => { write(lineEnd(textOf(path), line)); insertVerse(text); }],
    ['Copy verse text', async () => {
      try {
        const copy = read().then(r => r.verses.map(v => v.ref + ' ' + v.text).join('\n'));
        if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': copy.then(t => new Blob([t], {type:'text/plain'})) })]);
        else await navigator.clipboard.writeText(await copy);
        say('Copied');
      } catch { say('Could not copy this verse'); }
    }],
    [look.marks.includes(text) ? 'Remove highlight' : 'Highlight reference', () => markVerse(text)],
    ['Find related notes', () => {
      const rows = [...notes.values()].filter((n) => !isHidden(n.path)).flatMap(n => {
        const hit = refLines(about(n, 'refs'), ref)[0];
        return hit ? [[about(n, 'head').title, () => { if (n.path !== open) go(n.path); jumpTo(hit); }]] : [];
      });
      menu(rows.length + ' related notes', rows);
    }],
  ]);
}

function lineNumber(target) { return [...doc.children].indexOf(target.closest('.ln')) + 1; }
function editLine({target, x, y}) {
  const n = lineNumber(target);
  if (!n || target.closest('a,.cm-ref,.st,.vs,.pdf,.mk')) return false;
  const row = doc.children[n-1], src = linesOf(open)[n-1];
  let at = lineEnd(textOf(open), n);
  const pos = document.caretPositionFromPoint?.(x, y), range = document.caretRangeFromPoint?.(x, y);
  const node = pos?.offsetNode || range?.startContainer;
  if (node?.nodeType === Node.TEXT_NODE && row.contains(node)) {
    const offset = pos?.offset ?? range.startOffset;
    const prefix = document.createRange();
    prefix.selectNodeContents(row); prefix.setEnd(node, offset);
    const visible = prefix.toString().length;
    let length = row.textContent.length;
    for (const extra of row.querySelectorAll(':scope > .vs,:scope > .st,:scope > .pdf')) length -= extra.textContent.length;
    at -= src.length - Math.min(src.length, Math.round(src.length * visible / Math.max(length, 1)));
  }
  window.getSelection()?.removeAllRanges(); write(at);
  return true;
}
function level(n, deeper) {
  const text = textOf(open), s = ed.shiftPoint({ text, at: lineEnd(text,n) }, deeper);
  if (!s) return say('Cannot move this point any further');
  snapshot(open); setText(open,s.text); drawNote(); buzz();
}
function paragraphMenu(n) {
  const point = doc.children[n - 1]?.classList.contains('pt');
  menu('Paragraph', [
    ['Edit here', () => write(lineEnd(textOf(open),n))],
    point && ['Indent point', () => level(n,true)],
    point && ['Promote point', () => level(n,false)],
    ['Highlight words', () => { write(lineEnd(textOf(open),n)); say('Select words, then tap ••• → Highlight'); }],
    ['Copy paragraph', () => copyText(linesOf(open)[n-1])],
  ]);
}

/* text selected in a note that is read: buttons for it take the place of those below the note */
const copyText = (text) => navigator.clipboard.writeText(text).then(() => { say('Copied'); return true; }, () => { say('Copy unavailable'); return false; });
let picked = null, unpick; // {text, line} of what is selected
function selection() {
  const s = window.getSelection();
  if (!s?.rangeCount || s.isCollapsed || $('#read').hidden || !$('#sheet').hidden || document.body.classList.contains('held')) return null;
  const range = s.getRangeAt(0);
  if (!$('#page').contains(range.commonAncestorContainer)) return null;
  const text = pickedText(doc, range) || s.toString();
  return text.trim() ? { text, line: [...doc.children].findIndex((el) => range.intersectsNode(el)) + 1 } : null;
}
document.addEventListener('selectionchange', () => {
  const now = selection();
  clearTimeout(unpick);
  if (now) { picked = now; showPicked(); }
  // a tap on a button may take the selection away just before its click
  else if (picked) unpick = setTimeout(() => { picked = null; showPicked(); }, 350);
});
function showPicked() {
  document.body.classList.toggle('picked', !!picked);
  $('#picked').hidden = !picked;
  $('#paragraph').hidden = $('#whole').hidden = !picked?.line;
}
const letGo = () => { clearTimeout(unpick); window.getSelection()?.removeAllRanges(); picked = null; showPicked(); };
$('#picked').addEventListener('pointerdown', (e) => e.preventDefault());
$('#copy').onclick = async () => { if (picked && await copyText(picked.text)) letGo(); };
$('#everything').onclick = () => { clearTimeout(unpick); window.getSelection().selectAllChildren(doc); };
$('#whole').onclick = () => {
  const el = doc.children[picked?.line - 1], s = window.getSelection();
  if (el) { clearTimeout(unpick); s.selectAllChildren(el); }
};
$('#paragraph').onclick = () => { const n = picked?.line; letGo(); if (n) paragraphMenu(n); };
// the phone's own Copy gives the same text
$('#page').addEventListener('copy', (e) => { const now = selection(); if (now) { e.clipboardData.setData('text/plain', now.text); e.preventDefault(); } });
gestures(doc, {
  busy: () => !!picked,
  double: editLine,
  // anywhere else the phone itself selects the words that are held
  hold(target) {
    const n = lineNumber(target), ref = target.closest('.cm-ref');
    if (!n || target.closest('.st,.vs,.pdf') || !ref && !target.closest('.mk')) return false;
    if (ref) verseMenu(ref.dataset.ref || ref.textContent,n); else paragraphMenu(n);
    buzz(); return true;
  },
  swipe({target,x}, dx) {
    if (dx > 0 && (x < 38 || !target.closest('.pt'))) { $('.back').click(); return true; }
    if (!target.closest('.pt') || target.closest('.st,.vs,.pdf')) return false;
    level(lineNumber(target),dx > 0); return true;
  },
});
let first, before0, off; // the drag's first note, what was chosen before it, and whether it lets go instead
holdRows($('#list'), {
  can: (row) => !row.dataset.question && (collection !== 'Questions' || folder === null),
  tap(row) {
    buzz();
    if (choosing) pickRow(row); else if (row.dataset.bin) binSheet(row.dataset.bin); else noteMenu(row.dataset.path);
    held = true; // the click of this finger is not for the menu
  },
  start(row) {
    first = keyOf(row); off = choosing && chosen.has(first);
    if (!choosing) { choosing = true; chosen.clear(); }
    before0 = new Set(chosen);
  },
  over(row) {
    const keys = rowsNow().map(keyOf), [a, z] = [keys.indexOf(first), keys.indexOf(keyOf(row))].sort((m, n) => m - n);
    if (a < 0) return;
    chosen.clear();
    for (const k of before0) chosen.add(k);
    for (const k of keys.slice(a, z + 1)) if (off) chosen.delete(k); else chosen.add(k);
    buzz(); drawChosen();
  },
});

function questions(q) {
  const all = [];
  for (const n of notes.values()) {
    if (!isStudy(n.path) || isShut(n.path) || isHidden(n.path)) continue;
    const path = messageOf(n.path), title = titleAt(path);
    for (const b of blocks(linesOf(n.path))) {
      if (b.kind !== 'q' || b.body.join('').trim()) continue;
      const attr = notes.has(path) ? `data-path="${escHtml(path)}" data-question="${b.line}"` : `data-path="${escHtml(n.path)}"`;
      all.push({ b, path, title, html: `<div class="row" ${attr}><b>${escHtml(b.text || b.label)}</b><span>${escHtml(title)}</span></div>` });
    }
  }
  const results = q ? rank(all, q, ({ b, path, title }) => prepare(b.text, `${title}\n${path}`), true).map((r) => r.item) : all;
  $('#list').innerHTML = results.map((r) => r.html).join('') || '<div class="none">No unanswered questions here.</div>';
}

function noteMenu(path) {
  if (!notes.has(path)) return;
  const pinned = look.pins.includes(path);
  menu(titleAt(path), [
    !open && collection !== 'Questions' && ['Select notes', () => choose1(rowsNow().find(r => keyOf(r) === path))],
    [pinned ? 'Unpin' : 'Pin note', () => pin([path], !pinned)],
    !isStudy(path) && ['Rename', () => renameNote(path)],
    !isStudy(path) && ['Move to a folder', () => moveSheet([path], d => moveTo(path, d))],
    ['Version history', () => unlocked(path, () => historySheet(path))],
    ['Share or export', () => unlocked(path, () => shareSheet(path))],
    [isHidden(path) ? 'Show in lists again' : 'Hide from lists and searches', () => hideNote(path)],
    !isLocked(path) && ['Lock with a password or PIN', () => lockNote(path)],
    isLocked(path) && !isShut(path) && ['Close locked notes', closeLocked],
    isLocked(path) && ['Take the lock off', () => freeNote(path)],
    open && ['Find in note', () => navigate(true)],
    open && ['Reading controls', () => $('#jump').click()],
    ['Move to Trash', () => sheet('Move to Trash?', '<p>You can restore this note from Trash.</p><div class="buttons"><button type="button" data-close>Cancel</button><button class="danger">Move to Trash</button></div>', () => remove(path))],
  ]);
}
function renameNote(path) {
  const panel = sheet('Rename note', '<input name="filename" autocomplete="off"><p>The study note follows the new filename.</p><div class="buttons"><button data-close type="button">Cancel</button><button class="main">Rename</button></div>', f => {
    const name = f.filename.value.trim().replace(/\.md$/i,'');
    if (!name || name !== folderName(name) || name.includes('/') || /\.study$/i.test(name)) { say('Enter a valid filename'); return false; }
    moveTo(path,dirOf(path),name + '.md');
  });
  panel.filename.value = path.split('/').pop().slice(0,-3);
  panel.filename.select();
}
async function api(path, body = {}) {
  const r = await fetch('/api/' + path, { method: 'POST', headers: { 'X-Jot': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(path === 'pdf' ? 70000 : 15000) });
  if (!r.ok) throw new Error('Cannot retrieve ' + path);
  return path === 'pdf' ? r.blob() : r.json();
}

let loadingQuotes = false;
async function updateQuotes(stamp) {
  if (loadingQuotes) return;
  loadingQuotes = true;
  try {
    const rows = await api('quotes');
    library = { stamp, rows };
    await save('kv', library, 'library');
  } catch { /* keep the previous library and retry next sync */ }
  finally { loadingQuotes = false; }
}
function insertQuote() {
  const rows = [...(library.rows || [])];
  // Include excerpts already inserted into local notes.
  for (const { text, path } of notes.values()) {
    if (locked(text) || isHidden(path)) continue;
    let paras = [];
    for (const line of text.split('\n')) {
      const q = /^\s*>\s?(.*)/.exec(line)?.[1];
      if (!q) paras = [];
      else if (q.startsWith('— ') && paras.length) { rows.push({ paras, cite: q.slice(2) }); paras = []; }
      else paras.push(q);
    }
  }
  choose('Offline quotes', 'Words, or lee / nee / ls + words', '', async q => {
    if (q.length < 2) return 'Search saved excerpts and downloaded footnotes';
    const panel = form;
    const own = quoteMatches(rows,q);
    const more = await offlineFootnotes(q, 60 - own.length, () => panel === form && !$('#sheet').hidden && panel.q.value.trim() === q);
    return own.length || more.length ? [...own, ...more] : 'No matches in downloaded material';
  }, (got,s) => put(ed.insertBelow(s, got.flat().map(l => '> ' + l))), true);
}

function snapshot(path) {
  const n = notes.get(path);
  if (!n?.text || locked(n.text) || versions[path]?.[0]?.text === n.text) return;
  const saved = versions[path] ||= [];
  saved.unshift({ text: n.text, time: Date.now() });
  saved.length = Math.min(saved.length,12);
  // Bound local history independently of the Mac's git history.
  const all = Object.entries(versions).flatMap(([key, rows]) => rows.map(r => ({ key, ...r }))).sort((a,b) => b.time - a.time);
  let size = 0;
  for (const { key, text } of all) if ((size += text.length) > 8000000) versions[key].pop();
  save('kv', versions, 'versions');
}
async function historySheet(path) {
  const original = textOf(path);
  const panel = sheet('Version history', '<p>Checking the Mac…</p><div class="fields actions"></div><button type="button" data-close>Close</button>');
  const seen = new Set([original]);
  const append = async (rows, label) => {
    for (const { time, text: kept } of rows) {
      const text = await ring.open(kept).catch(() => null);
      if (text === null) continue; // locked with another password
      if (seen.has(text)) continue;
      seen.add(text);
      const button = document.createElement('button');
      button.textContent = label + ' · ' + new Date(time).toLocaleString() + ' · ' + text.length + ' characters';
      button.onclick = () => {
        const preview = sheet('Earlier version', '<div class="fields words"></div><p>The current text will be saved in local history.</p><div class="buttons"><button type="button" data-close>Cancel</button><button class="main">Restore version</button></div>', () => {
          if (!notes.has(path) || textOf(path) !== original) { say('This note changed. Reopen history.'); return; }
          snapshot(path); setText(path,text);
          if (open === path) drawNote(); else drawList();
          say('Version restored');
        });
        preview.querySelector('.words').textContent = text;
      };
      button.type = 'button'; panel.querySelector('.fields').append(button);
    }
  };
  await append(versions[path] || [],'Phone');
  try {
    await append(await api('history',{path}), 'Mac');
    panel.querySelector('p').textContent = seen.size > 1 ? 'Choose a version to preview.' : 'No earlier versions yet.';
  } catch { panel.querySelector('p').textContent = 'Only phone history is available offline.'; }
}

async function sendFile(file) {
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function shareSheet(path) {
  const lines = linesOf(path).filter(l => !PRIVATE.test(l)), title = titleAt(path);
  const filename = title.replace(/[/\\:]/g, '-').slice(0,80);
  const share = file => sendFile(file).catch(e => { if (e.name !== 'AbortError') say('Sharing unavailable'); });
  menu('Share or export', [
    ['Copy formatted note', async () => {
      try {
        if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([formatted(lines)], { type:'text/html' }),
          'text/plain': new Blob([plain(lines)], { type:'text/plain' }),
        })]);
        else await navigator.clipboard.writeText(plain(lines));
        say('Copied');
      } catch { say('Could not copy. Try sharing the HTML file.'); }
    }],
    ['Share formatted HTML', () => share(new File([webPage([{ lines }], title)],filename+'.html',{type:'text/html'}))],
    ['Export PDF via Mac', async () => {
      const panel = sheet('Creating PDF', '<p>Preparing a PDF on your Mac…</p><button type="button" data-close>Cancel</button>');
      try {
        const data = await api('pdf',{text:lines.join('\n'),title});
        if (panel === form && !$('#sheet').hidden) menu('PDF ready', [['Share or save PDF', () => share(new File([data],filename+'.pdf',{type:'application/pdf'}))]]);
      } catch { panel.querySelector('p').textContent = 'The Mac could not create a PDF. Try Print / Save PDF on this device.'; }
    }],
    ['Print / Save PDF on device', () => {
      $('#printNote')?.remove();
      const view = document.createElement('div');
      view.id = 'printNote';
      view.innerHTML = new DOMParser().parseFromString(formatted(lines),'text/html').body.innerHTML;
      document.body.append(view);
      window.addEventListener('afterprint', () => view.remove(), { once:true });
      window.print();
    }],
  ]);
}

function tutorial() {
  look.tourDismissed = true; prefs();
  mobileTour({ sheet, close:closeSheet, step:look.tourStep || 0, save: step => { look.tourStep = step; prefs(); } });
}
function invite() {
  const panel = sheet('Welcome to Jot', '<p>Try a short touch tutorial? Practice with examples, then return anytime using ? on the Notes screen.</p><label><input type="checkbox" name="skip"> Don’t ask again</label><div class="buttons"><button type="button" data-close>Not now</button><button type="button" class="main">Start tutorial</button></div>', undefined, () => {
    if (panel.skip.checked) { look.tourDismissed = true; prefs(); }
  });
  panel.querySelector('.main').onclick = tutorial;
}
$('#help').onclick = tutorial;

// Hardware keyboards use normal-mode sequences in the reader and insert keys in the editor.
let prefix = '', prefixTimer;
document.addEventListener('keydown', e => {
  if ($('#sheet').hidden && e.target.matches('.row') && ['Enter',' '].includes(e.key)) {
    e.preventDefault(); e.target.click(); return;
  }
  if (e.isComposing || e.altKey || e.key === 'Shift' || e.key === 'Control') return;
  if (!$('#sheet').hidden) {
    if (e.key === 'Escape') { e.preventDefault(); cancelSheet(); }
    return;
  }
  const key = e.ctrlKey ? 'Ctrl-' + e.key.toUpperCase() : e.metaKey ? 'Cmd-' + e.key.toLowerCase() : e.shiftKey && e.key === 'Tab' ? 'Shift-Tab' : e.key;
  const click = id => () => $(id).click();
  const action = fn => { e.preventDefault(); fn(); };
  if (writing) {
    if (isStudy(writing) && key === 'Ctrl-J') return action(nextQuestion);
    const commands = { 'Ctrl-J':'Next', 'Ctrl-L':'Verse','Ctrl-F':'Note ¹','Ctrl-D':'Margin','Ctrl-T':'Time','Ctrl-Q':'Quote', Tab:'⇥', 'Shift-Tab':'⇤' };
    if (Object.hasOwn(commands,key)) return action(() => runKey(commands[key]));
    if (key === 'Escape') return action(click('#done'));
    if (key === 'Cmd-z' || key === 'Ctrl-Z') return action(click(e.shiftKey ? '#redo' : '#undo'));
    return;
  }
  if (key === 'Escape' && choosing) return action(doneChoosing);
  if (key === 'Cmd-n') return action(click('#new'));
  if (!open || e.target.closest('input,textarea')) return;
  if (!prefix && ['g','z'].includes(key)) {
    prefix = key; clearTimeout(prefixTimer); prefixTimer = setTimeout(() => { prefix = ''; }, 1200);
    e.preventDefault(); return;
  }
  const cmd = prefix + key; prefix = '';
  const ref = () => doc.children[selectedLine-1]?.querySelector('.cm-ref')?.dataset.ref;
  const edit = () => write(lineEnd(textOf(open),selectedLine));
  const study = () => {
    const target = isStudy(open) ? messageOf(open) : studyOf(open);
    if (notes.has(target)) go(target);
    else if (!isStudy(open)) ask({ kind:'q' });
    else say('The message is not on this phone');
  };
  const tool = k => () => { edit(); if (k === 'Next' && isStudy(open)) nextQuestion(); else runKey(k); };
  const visit = kind => {
    if (!isStudy(open)) return ask({ kind });
    const target = messageOf(open);
    if (!notes.has(target)) return say('The message is not on this phone');
    const current = blocks(linesOf(open)).filter(b => b.line <= selectedLine).at(-1);
    go(target);
    ask({ kind, block: current?.kind === kind ? current.line : undefined });
  };
  const map = {
    gO:outlineMode, gB:() => toggleVerses(), gb:() => toggleVerses(selectedLine),
    zM:() => foldAll(true), zR:() => foldAll(false), za:() => {
      if (!folded.delete(selectedLine)) folded.add(selectedLine);
      fold(linesOf(open));
    },
    j:() => jumpTo(Math.min(lineCount(), selectedLine + 1)), k:() => jumpTo(Math.max(1, selectedLine - 1)),
    gg:() => jumpTo(1), G:() => jumpTo(lineCount()),
    '/':() => navigate(true), 'Cmd-f':() => navigate(true), i:edit, A:edit, 'Cmd-o':click('.back'), gl:click('.back'),
    go:study, gr:() => {
      if (!ref()) return say('Select a line with a reference');
      collection = ''; folder = ''; loose = veiled = false; $('#find').value = ref(); $('.back').click();
    },
    ga:() => visit('q'), gA:() => visit('s'), gy:() => shareSheet(open), 'g?':tutorial,
    gs:tool('Speaker'), gS:tool('Speaker'), gh:tool('Hymn'), gR:tool('Reading'), gn:tool('Note ¹'), gd:tool('Date'), Q:tool('Quote'),
    K:() => ref() ? verses(ref(),selectedLine) : tool('Verse')(), 'Ctrl-L':tool('Verse'), 'Ctrl-J':tool('Next'),
    Escape:() => document.body.classList.contains('focus') ? focusMode() : $('.back').click(),
  };
  if (Object.hasOwn(map,cmd)) action(map[cmd]);
});

/* ── start ── */
// a copy that is still there was not saved in time, so it is the newest
await recover(localStorage, { get: async () => null, put: (_, { store, v, k }) => store1(store, v, k) }).catch((e) => console.error(e));
const [n0, i0, sp, th, lk, op0, bin0, dirs0, lib, history0, opened0] = await Promise.all([tx('notes', 'readonly', (s) => s.getAll()), tx('ideas', 'readonly', (s) => s.getAll()), ...['speakers', 'themes', 'look', 'ops', 'bin', 'dirs', 'library', 'versions', 'opened'].map((k) => tx('kv', 'readonly', (s) => s.get(k)))]);
for (const n of n0) notes.set(n.path, n);
ideas = i0; speakers = sp || speakers; themes = th || themes; look = { ...look, ...lk }; ops = op0 || ops; bin = bin0 || bin; dirs = dirs0 || dirs;
opened = opened0 || opened; library = lib || {}; versions = history0 || {};
toolbar();
history.replaceState(null, '');
loaded = true;
fit(); dress(); show('home'); sync();
if (!look.tourDismissed) invite();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  let had = !!sw.controller, newer = false;
  sw.register('/sw.js').then(() => sw.ready).then((r) => {
    r.active.postMessage('fill');
    // iOS keeps the app as it was for days, so look for a new version each time it comes back
    let looked = Date.now();
    const look = () => { if (!document.hidden && Date.now() - looked > 5000) { looked = Date.now(); r.update().catch(() => {}); } };
    document.addEventListener('visibilitychange', look);
    setInterval(() => { if (Date.now() - looked > 300000) look(); }, 30000);
  }).catch(() => {});
  sw.addEventListener('controllerchange', () => { if (had) newer = true; had = true; });
  // the new version starts at the notes list, when nothing is being done there
  setInterval(() => {
    if (!newer || document.hidden || touching || choosing || $('#home').hidden || !$('#sheet').hidden || $('#find').value) return;
    newer = false;
    sessionStorage.setItem('jot-updated', '1');
    location.reload();
  }, 700);
  if (sessionStorage.getItem('jot-updated')) { sessionStorage.removeItem('jot-updated'); say('jot was updated'); }
}
