// Touch and keyboard helpers for the phone. Keep gestures off text selections and controls.
import { render, escHtml } from './render.js';
import { BOOK_ABBR } from './bible.js';
import { prepare, rank } from './rank.js';

/** The text of a selection in a note, line by line as it is read: with the markers and what is
 *  folded, without the study notes */
export function pickedText(doc, range) {
  const out = [];
  for (const el of doc.children) {
    if (!range.intersectsNode(el)) continue;
    const r = document.createRange();
    r.selectNodeContents(el);
    if (r.comparePoint(range.startContainer, range.startOffset) === 0) r.setStart(range.startContainer, range.startOffset);
    if (r.comparePoint(range.endContainer, range.endOffset) === 0) r.setEnd(range.endContainer, range.endOffset);
    const part = r.cloneContents();
    for (const mk of part.querySelectorAll('.mk')) if (mk.textContent) mk.append(' ');
    for (const x of part.querySelectorAll('.st, .pdf')) x.remove();
    for (const x of part.querySelectorAll('.vs, .vs > *, br')) x.before('\n');
    out.push(part.textContent.replace(/\u2060/g, '').replace(/\n{2,}/g, '\n').replace(/^\n|\s+$/g, ''));
  }
  return out.join('\n').replace(/^\n+|\n+$/g, '');
}

/** busy(): text is selected, so a finger that goes down now is about that and nothing else */
export function gestures(el, { hold, swipe, double, busy }) {
  let start, timer, last, suppress = 0;
  function cancel() { clearTimeout(timer); start = null; }
  el.addEventListener('pointerdown', e => {
    cancel();
    if (busy?.()) { suppress = Date.now() + 900; last = null; return; }
    if (!e.isPrimary || e.button !== 0 || e.target.closest('a,button,input')) return;
    start = { x: e.clientX, y: e.clientY, target: e.target };
    if (hold) timer = setTimeout(() => {
      if (start && hold(start.target)) { suppress = Date.now() + 650; cancel(); }
    }, 510);
  });
  el.addEventListener('pointermove', e => {
    if (!start) return;
    if (Math.abs(e.clientY - start.y) > 16) cancel();
    else if (Math.abs(e.clientX - start.x) > 10) clearTimeout(timer);
  });
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('pointerup', e => {
    const origin = start;
    cancel();
    if (!origin || busy?.() || Math.abs(e.clientY - origin.y) > 20) return;
    const dx = e.clientX - origin.x;
    if (Math.abs(dx) > 65 && swipe?.(origin, dx)) { suppress = Date.now() + 500; return; }
    if (!double || Math.abs(dx) > 12) return;
    if (last && Date.now() - last.time < 350 && Math.hypot(last.x - origin.x, last.y - origin.y) < 24) {
      if (double(origin)) suppress = Date.now() + 500;
      last = null;
    } else last = { ...origin, time: Date.now() };
  });
  el.addEventListener('click', e => {
    if (Date.now() < suppress) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  el.addEventListener('contextmenu', e => {
    if (e.target.closest('.row,.cm-ref,.mk') && !window.getSelection().toString()) e.preventDefault();
  });
}

/** Two fingers moving apart or together. start(target) returns the size to begin with, or 0 for nothing to
 *  change there; move(size, y) gets the new one and the height between the fingers. The page itself never zooms */
export function pinch(el, { start, move, end }) {
  let from = 0, size = 0;
  const apart = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  el.addEventListener('touchstart', e => {
    if (e.touches.length !== 2) return;
    from = apart(e.touches); size = from && start(e.touches[0].target);
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (e.touches.length < 2) return;
    if (e.cancelable) e.preventDefault();
    if (size) move(size * apart(e.touches) / from, (e.touches[0].clientY + e.touches[1].clientY) / 2);
  }, { passive: false });
  for (const t of ['touchend', 'touchcancel']) el.addEventListener(t, e => {
    if (size && e.touches.length < 2) { size = 0; end(); }
  });
  // Safari's own zoom
  for (const t of ['gesturestart', 'gesturechange']) el.addEventListener(t, e => e.preventDefault(), { passive: false });
}

/** Rows that slide aside for buttons. sides(row) gives { left, right }: lists of { label, icon, cls, run };
 *  a swipe to the right uncovers the left ones. Falsy: this row stays put */
export function swipeRows(el, sides) {
  let drag, shown, suppress = 0;
  // the row stays where it is and cuts off what leaves it; all that is in it moves (phone.css)
  const slide = (row, x) => row.style.setProperty('--slid', x + 'px');
  function shut() {
    const row = shown; shown = null;
    if (!row) return;
    slide(row, 0); row.classList.remove('sliding');
    setTimeout(() => { if (shown !== row && drag?.row !== row) row.querySelectorAll('.slot').forEach(s => s.remove()); }, 260);
  }
  function fill(row, lists) {
    row.querySelectorAll('.slot').forEach(s => s.remove());
    const width = {};
    for (const side of ['left', 'right']) {
      const list = lists[side] || [], slot = document.createElement('div');
      width[side] = list.length * 74;
      if (!list.length) continue;
      slot.className = 'slot ' + side;
      for (const a of list) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = a.cls || ''; b.innerHTML = a.icon + escHtml(a.label);
        b.onclick = e => { e.stopPropagation(); shut(); a.run(); };
        slot.append(b);
      }
      row.append(slot);
    }
    return width;
  }
  el.addEventListener('pointerdown', e => {
    drag = null; suppress = 0;
    if (!e.isPrimary || e.button !== 0) return;
    if (shown && !shown.isConnected) shown = null;
    if (shown && !shown.contains(e.target)) { shut(); suppress = Date.now() + 500; return; }
    const row = e.target.closest('.row');
    if (row && (e.target.closest('.slot') || !e.target.closest('button'))) drag = { row, x: e.clientX, y: e.clientY, base: 0, at: 0 };
  });
  el.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { drag = null; return; }
      if (Math.abs(dx) < 11) return;
      const lists = sides(drag.row);
      if (!lists) { drag = null; return; }
      // already aside: keep its buttons, the finger may be on one of them
      if (shown === drag.row) drag.base = drag.at = shown.offset;
      else { shut(); drag.row.widths = fill(drag.row, lists); }
      drag.width = drag.row.widths;
      drag.on = true; shown = drag.row;
      drag.row.classList.add('sliding', 'dragged');
      try { el.setPointerCapture(e.pointerId); } catch { /* the finger is already up */ }
    }
    const x = drag.base + dx;
    drag.way = e.clientX - (drag.last ?? drag.x); drag.last = e.clientX;
    // it stops where the buttons end, and comes back as soon as the finger does
    drag.at = Math.max(-drag.width.right, Math.min(drag.width.left, x));
    drag.base += drag.at - x;
    slide(drag.row, drag.at);
  });
  function end(e) {
    const d = drag; drag = null;
    if (!d?.on) return;
    suppress = Date.now() + 400;
    d.row.classList.remove('dragged');
    const width = d.width[d.at > 0 ? 'left' : 'right'], outward = d.way * d.at >= 0;
    if (e.type === 'pointercancel' || !width || Math.abs(d.at) < width * (outward ? .3 : .8)) { shown = d.row; return shut(); }
    shown.offset = Math.sign(d.at) * width;
    slide(d.row, shown.offset);
  }
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('scroll', () => { if (!drag?.on) shut(); }, { passive: true });
  el.addEventListener('click', e => {
    const late = Date.now() < suppress; // the click that ends a swipe
    if (!late && (e.target.closest('.slot') || !shown?.contains(e.target))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!late) shut();
  }, true);
}

/** Hold a row, then drag up or down over the others: over(first row, row now). Lifted without a drag: tap(row).
 *  Near the top or bottom the list scrolls along */
export function holdRows(el, { can, tap, start, over }) {
  let down, timer, held, on, y = 0, last, frame, suppress = 0;
  const rows = () => [...el.querySelectorAll('.row')];
  function stop() {
    clearTimeout(timer); cancelAnimationFrame(frame);
    held?.classList.remove('held');
    down = held = on = last = null;
  }
  function reach() {
    const list = rows(), box = el.getBoundingClientRect(), at = Math.max(box.top + 1, Math.min(box.bottom - 1, y));
    let i = list.findIndex(r => r.getBoundingClientRect().bottom > at);
    if (i < 0) i = list.length - 1;
    if (list[i] && i !== last) { last = i; over(list[i]); }
  }
  function roll() {
    const box = el.getBoundingClientRect(), up = box.top + 60 - y, dn = y - (box.bottom - 130);
    const by = up > 0 ? -Math.min(12, 2 + up / 6) : dn > 0 ? Math.min(12, 2 + dn / 8) : 0;
    if (by) { el.scrollTop += by; reach(); }
    frame = requestAnimationFrame(roll);
  }
  el.addEventListener('pointerdown', e => {
    stop();
    const row = e.target.closest('.row');
    if (!e.isPrimary || e.button !== 0 || !row || e.target.closest('a,button,input') || row.classList.contains('sliding') || !can(row)) return;
    down = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => { held = row; row.classList.add('held'); }, 420);
  });
  el.addEventListener('pointermove', e => {
    if (!down) return;
    const dx = Math.abs(e.clientX - down.x), dy = Math.abs(e.clientY - down.y);
    y = e.clientY;
    if (on) return reach();
    if (!held) { if (dx > 10 || dy > 10) stop(); return; }
    if (dx > 10 && dx > dy) return stop(); // a swipe
    if (dy <= 10) return;
    on = true;
    try { el.setPointerCapture(e.pointerId); } catch { /* the finger is already up */ }
    start(held); held.classList.remove('held');
    reach(); roll();
  });
  // once held, the finger chooses and does not scroll
  el.addEventListener('touchmove', e => { if (held && e.cancelable) e.preventDefault(); }, { passive: false });
  el.addEventListener('pointercancel', stop);
  el.addEventListener('pointerup', () => {
    const row = held, dragged = on;
    stop();
    if (!row) return;
    suppress = Date.now() + 500;
    if (!dragged) tap(row);
  });
  el.addEventListener('click', e => { if (Date.now() < suppress) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  el.addEventListener('contextmenu', e => { if (e.target.closest('.row')) e.preventDefault(); });
}

/** While on() holds, a drag up or down scrolls the list it is in or nothing: never the page itself */
export function holdPage(on) {
  let from, verdict;
  document.addEventListener('touchstart', e => {
    const t = e.touches[0];
    from = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null; verdict = '';
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!from || e.touches.length > 1 || !e.cancelable || !on()) return;
    if (!verdict) {
      const dx = e.touches[0].clientX - from.x, dy = e.touches[0].clientY - from.y;
      if (!dx && !dy) return;
      verdict = Math.abs(dx) > Math.abs(dy) || canScroll(e.target, dy) ? 'let' : 'hold';
    }
    if (verdict === 'hold') e.preventDefault();
  }, { passive: false });
}
function canScroll(el, dy) {
  for (; el && el !== document.body; el = el.parentElement) {
    const room = el.scrollHeight - el.clientHeight;
    if (room < 1 || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    if (dy > 0 ? el.scrollTop > 0 : el.scrollTop < room - 1) return true;
  }
  return false;
}

export function lineEnd(text, n) {
  return text.split('\n', n).join('\n').length;
}

// Mirror the textarea's actual line wrapping, including long paragraphs.
export function followCaret(box) {
  if (!box.clientWidth || box.selectionStart !== box.selectionEnd) return;
  const mirror = document.createElement('div'), style = getComputedStyle(box);
  for (const key of ['font', 'lineHeight', 'padding', 'letterSpacing', 'whiteSpace', 'wordBreak', 'overflowWrap', 'tabSize'])
    mirror.style[key] = style[key];
  Object.assign(mirror.style, { position: 'fixed', visibility: 'hidden', width: box.clientWidth + 'px', top: '0' });
  const caret = document.createElement('span');
  caret.textContent = '\u200b';
  mirror.append(box.value.slice(0, box.selectionStart), caret, box.value.slice(box.selectionStart).split('\n', 1)[0]);
  document.body.append(mirror);
  const y = caret.offsetTop, line = parseFloat(style.lineHeight);
  mirror.remove();
  if (y < box.scrollTop + 4 || y + line > box.scrollTop + box.clientHeight - 10)
    box.scrollTop = Math.max(0, y - box.clientHeight * .48);
}

export function previewAt(el, text, at) {
  const lines = text.split('\n'), i = text.slice(0, at).split('\n').length - 1;
  const blocks = render(lines.slice(0, i + 2));
  el.innerHTML = blocks.slice(Math.max(0, i - 2)).map((b, j) =>
    `<div class="ln ${b.cls}${j === Math.min(i, 2) ? ' cur' : ''}" style="--in:${b.indent}">${b.html}</div>`).join('');
  const row = el.querySelector('.cur'), fraction = 1 - (lineEnd(text, i + 1) - at) / Math.max(1, lines[i].length);
  el.scrollTop = row.offsetTop + row.offsetHeight * fraction - el.clientHeight * .55;
}

/** Best first (see rank.js); a match has its score, to go among those of other rows */
export function quoteMatches(rows, query, limit = 60) {
  const [first, ...rest] = query.trim().split(/\s+/);
  const filter = rest.length && { lee: /witness lee|cwwl|life-study/i, nee: /watchman nee|cwwn/i, ls: /life-study/i }[first.toLowerCase()];
  const found = rank(filter instanceof RegExp ? rows.filter((r) => filter.test(r.cite)) : rows, filter instanceof RegExp ? rest.join(' ') : query,
    ({ word, cite, paras }) => (word === undefined ? prepare(cite, paras.join('\n')) : prepare(word, [...paras, cite].join('\n'))), true);
  return found.slice(0, limit).map(({ item: { cite, paras }, score }) => ({ label: paras.join(' '), more: cite, value: [...paras, '— ' + cite], score }));
}

/** The best matches in the cached footnotes. Books are read one at a time: no need to keep all of them in memory. */
export async function offlineFootnotes(q, limit, current) {
  let out = [];
  if (!('caches' in window) || limit <= 0) return out;
  for (const [i, book] of BOOK_ABBR.entries()) {
    if (!current()) break;
    const response = await caches.match('/notes/' + i + '.json');
    if (!response) continue;
    const rows = Object.entries(await response.json()).flatMap(([cv, notes]) =>
      notes.map(([mark, word, paras]) => ({ word: word || '', cite: 'Witness Lee, ' + book + ' ' + cv + ', note ' + mark, paras })));
    out = [...out, ...quoteMatches(rows, q, limit)].sort((a, b) => b.score - a.score).slice(0, limit);
  }
  return out;
}

export function mobileTour({ sheet, close, save, step = 0 }) {
  const lessons = [
    ['Find your way', 'Use the pencil to start a note and the lightbulb to save an idea. Tap Recent to see notes you opened. Swipe a note left to move or delete it, or right to pin it. Hold it for everything else, or hold and drag over several to choose them. Tap Select to choose several. Tap Questions to revisit unanswered study questions.', 'Recent', 'Recent notes are sorted by when you opened them on this phone.'],
    ['Read an outline', 'Tap a marker to fold one point. Tap the list icon to jump to a heading, search the note, show only the outline, expand all verses or enter focus mode.', 'I.  Faith', 'I.  Faith   ⋯ 3 lines'],
    ['Make it comfortable', 'Tap Aa in a note for size, spacing, margins and optional vibration. Your phone remembers where you stopped reading.', 'Aa', 'Text size   •   Margins   •   Line spacing'],
    ['Edit in place', 'Double-tap the paragraph below. Hold words to select and copy them without editing. In your note, swipe right on a point to nest it or left to promote it. Swipe right from the edge to go back.', 'A. Hearing', 'Editing   A. Hearing│', 2],
    ['Write a point', 'Enter continues an outline. Another Enter clears the marker for notes. Use the toolbar arrows to change levels. Tap the eye for a live preview and the checkmark to finish.', 'Next', 'I. Faith\nII. │'],
    ['Look up a verse', 'Tap a reference to read. Hold to copy, insert, highlight or find related notes. In the editor choose Verse and enter a reference or phrase. Tick several results before inserting.', 'Verse', 'in the beginning   →   Gen. 1:1'],
    ['Choose your tools', 'Tap ••• above the keyboard to insert a quote, speaker, date or hymn. Select words in the editor and use Highlight. Customize which keys stay visible.', '•••', 'Highlight   •   Quote   •   Customize toolbar'],
    ['Study and share', 'Use + Question or + Study note to link an idea to a point. The note menu ••• has version history and export. Tap the sync status at home to retry when your Mac is available.', '+ Question', 'Question   →   Choose a point   →   Save'],
    ['Use a keyboard', 'Reading shortcuts include gO for outline, gB for verses, zM and zR for folds, / to find, and i to edit. While typing, Tab changes levels, Ctrl-J starts a point, Ctrl-L inserts a verse, Ctrl-F adds a note and Esc finishes.', 'gO', 'Outline only'],
  ];
  const [title, text, key, result, taps = 1] = lessons[step];
  const form = sheet(title, `<div class="fields tour"><small>Practice · ${step + 1} / ${lessons.length}</small><p>${escHtml(text)}</p>
    <button type="button" class="demo">${escHtml(key)}</button><p role="status">Try it here. Your notes won’t change.</p></div>
    <div class="buttons"><button type="button" data-close>Exit</button><button type="button" data-prev ${step ? '' : 'disabled'}>Back</button><button class="main">${step + 1 === lessons.length ? 'Finish' : 'Next'}</button></div>`, () => {
      if (step + 1 === lessons.length) { save(0); close(); }
      else show(step + 1);
      return false;
    });
  function show(i) { save(i); mobileTour({ sheet, close, save, step: i }); }
  form.querySelector('[data-prev]').onclick = () => show(step - 1);
  let last = 0;
  form.querySelector('.demo').onclick = () => {
    form.querySelector('[role=status]').textContent = taps === 1 || Date.now() - last < 500 ? result : 'Tap twice quickly';
    last = Date.now();
  };
}
