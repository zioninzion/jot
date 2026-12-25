// bvim-style ":" command line: faint inline completion as you type (recently used commands
// first), Tab / Ctrl-F / Ctrl-B to cycle, Enter accepts the completion, and Up/Ctrl-P,
// Down/Ctrl-N recall the last 100 distinct commands across sessions.

const KEY = 'lw.cmdhist';
export const history = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
export function remember(text) {
  text = text.trim();
  if (!text) return;
  localStorage.setItem(KEY, JSON.stringify([text, ...history().filter((t) => t !== text)].slice(0, 100)));
}

// [name, takesArgument]. Order = default rank when you have no history yet.
const COMMANDS = [
  ['notes', 0], ['enew', 0], ['edit', 1], ['ls', 0], ['outline', 0], ['quote', 0], ['addquote', 0],
  ['bible', 1], ['verse', 1], ['fs', 0], ['fullscreen', 0], ['settings', 0], ['font', 1], ['theme', 1],
  ['sample', 0], ['plain', 0], ['help', 0], ['tutorial', 0], ['saveas', 1], ['export', 0], ['import', 0], ['importbook', 0], ['rmnote', 0],
  ['source', 0], ['T', 0], ['NT', 0], ['iabbrev', 1], ['iabclear', 0], ['unabbreviate', 1],
  ['write', 0], ['quit', 0], ['wq', 0], ['nohlsearch', 0], ['sort', 0], ['set', 1], ['global', 1],
  ['substitute', 1], ['prefs', 0], ['new', 0],
];
const ALIAS = { e: 'edit', w: 'write', q: 'quit', x: 'x', wq: 'wq', se: 'set', u: 'undo', d: 'delete', m: 'move', t: 't', j: 'join', y: 'yank', r: 'read', n: 'n', so: 'source', ab: 'iabbrev', iab: 'iabbrev', bi: 'bible', h: 'help', noh: 'nohlsearch', s: 'substitute', g: 'global', full: 'fullscreen', ene: 'enew' };
const canon = (name) => ALIAS[name] || name;

/** @param ctx {{ args: { [cmd]: (argPrefix) => string[] } }} */
export function completions(buf, ctx) {
  const sp = buf.indexOf(' ');
  if (sp > 0) {
    const cmd = canon(buf.slice(0, sp));
    const arg = buf.slice(sp + 1);
    const src = ctx.args[cmd];
    if (!src) return [];
    const a = arg.toLowerCase();
    const opts = src(arg).filter((o) => o.toLowerCase().startsWith(a) && o.toLowerCase() !== a);
    // recently used arguments for this command first
    const rec = new Map();
    history().forEach((h, i) => { const s = h.indexOf(' '); if (s > 0 && canon(h.slice(0, s)) === cmd) { const v = h.slice(s + 1).toLowerCase(); if (!rec.has(v)) rec.set(v, i); } });
    opts.sort((x, y) => (rec.get(x.toLowerCase()) ?? 1e6) - (rec.get(y.toLowerCase()) ?? 1e6));
    return opts.slice(0, 50).map((o) => buf.slice(0, sp + 1) + o);
  }
  if (!buf || !/^[A-Za-z]/.test(buf)) return []; // ranges, line numbers, %s…
  const b = buf.toLowerCase();
  const rec = new Map();
  history().forEach((h, i) => { const n = canon(h.split(' ')[0]); if (!rec.has(n)) rec.set(n, i); });
  const out = COMMANDS.filter(([n]) => n.toLowerCase().startsWith(b))
    .map(([n, arg], i) => ({ text: n + (arg ? ' ' : ''), n, i }));
  out.sort((x, y) => (x.n.toLowerCase() !== b) - (y.n.toLowerCase() !== b)
    || (rec.get(x.n) ?? 1e6 + x.i) - (rec.get(y.n) ?? 1e6 + y.i));
  // a vim abbreviation (q, w, e, s, se…) keeps its meaning: its own command ranks first
  if (ALIAS[buf] !== undefined) {
    const i = out.findIndex((o) => o.n === ALIAS[buf]);
    if (i >= 0) out.unshift(...out.splice(i, 1)); else out.unshift({ text: buf, n: buf });
  }
  return out.map((o) => o.text);
}

/** Attach to codemirror-vim's prompt input whenever it appears. */
export function installCmdline(ctx) {
  const attach = (input) => {
    if (input._lw) return;
    const prefix = input.previousSibling && input.previousSibling.textContent;
    if (prefix !== ':') return;
    input._lw = true;
    const wrap = input.parentElement;
    wrap.style.position = 'relative';
    const ghost = document.createElement('span');
    ghost.className = 'cm-ghost';
    wrap.appendChild(ghost);
    const msg = document.createElement('span');
    msg.className = 'cm-ghost-msg';
    wrap.appendChild(msg);

    let opts = [], idx = 0, hist = null, hpos = 0;
    const place = () => { Object.assign(ghost.style, { left: input.offsetLeft + 'px', top: input.offsetTop + 'px', height: input.offsetHeight + 'px', lineHeight: input.offsetHeight + 'px' }); };
    const show = () => {
      place();
      const buf = input.value, o = opts[idx];
      const atEnd = input.selectionStart === buf.length;
      if (o && atEnd && o.toLowerCase().startsWith(buf.toLowerCase())) {
        ghost.innerHTML = '';
        const h = document.createElement('span'); h.style.visibility = 'hidden'; h.textContent = buf;
        const g = document.createElement('span'); g.textContent = o.slice(buf.length);
        ghost.append(h, g);
      } else ghost.textContent = '';
      msg.textContent = opts.length > 1 ? `${idx + 1}/${opts.length}` : '';
    };
    const refresh = () => { opts = completions(input.value, ctx); idx = 0; show(); };
    input.addEventListener('input', () => { hist = null; refresh(); });
    input.addEventListener('keydown', (e) => {
      const k = e.key, c = e.ctrlKey && !e.metaKey;
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (k === 'Tab') {
        stop();
        if (opts.length === 1) { input.value = opts[0]; refresh(); }
        else if (opts.length) { idx = (idx + (e.shiftKey ? -1 : 1) + opts.length) % opts.length; show(); }
      } else if (c && (k === 'f' || k === 'b')) {
        stop();
        if (!opts.length) return;
        idx = (idx + (k === 'f' ? 1 : -1) + opts.length) % opts.length;
        const keep = opts;
        input.value = opts[idx];
        opts = keep; show();
      } else if (k === 'ArrowUp' || k === 'ArrowDown' || (c && (k === 'p' || k === 'n'))) {
        stop();
        if (!hist) { hist = [input.value, ...history().filter((t) => t !== input.value)]; hpos = 0; }
        hpos = Math.max(0, Math.min(hist.length - 1, hpos + (k === 'ArrowUp' || k === 'p' ? 1 : -1)));
        input.value = hist[hpos];
        opts = []; show();
      } else if (c && k === 'u') { stop(); input.value = ''; refresh(); }
      else if (c && k === 'w') {
        stop();
        const pos = input.selectionStart;
        const left = input.value.slice(0, pos).replace(/\S+\s*$|\s+$/, '');
        input.value = left + input.value.slice(pos);
        input.setSelectionRange(left.length, left.length);
        refresh();
      } else if (k === 'Enter') {
        // accept the inline completion, then let vim run it
        const o = opts[idx];
        if (o && ghost.textContent) input.value = o.trimEnd();
        remember(input.value);
        ghost.textContent = ''; msg.textContent = '';
      } else if (k === 'Escape' || (c && k === '[') || (c && k === 'c')) {
        ghost.textContent = ''; msg.textContent = '';
      } else if (k === 'ArrowRight' && ghost.textContent && input.selectionStart === input.value.length) {
        stop(); input.value = opts[idx]; refresh(); // → accepts like a shell
      }
    }, true);
    if (ctx.onOpen) ctx.onOpen();
    refresh();
  };
  new MutationObserver(() => {
    for (const i of document.querySelectorAll('.cm-vim-panel input')) attach(i);
  }).observe(document.body, { childList: true, subtree: true });
}
