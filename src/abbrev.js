// Vim-style insert-mode abbreviations (:iabbrev) for CodeMirror 6 + codemirror-vim.
import { EditorView, showPanel } from '@codemirror/view';
import { Annotation, Prec, StateField, StateEffect, RangeSet, RangeValue } from '@codemirror/state';
import { getCM, Vim } from '@replit/codemirror-vim';
import { plain } from './plain.js';

export const abbrevs = new Map();
const KW = /[A-Za-z0-9_\u00C0-\u00FF]/; // vim default 'iskeyword'
const ABCMD = /^(i)?(nore)?ab(b(r(e(v(i(a(t(e)?)?)?)?)?)?)?)?!?$/;
const KEYS = { cr: '\n', tab: '\t', space: ' ', lt: '<', bar: '|', bslash: '\\', gt: '>' };

function unescapeRhs(s) {
  return s
    .replace(/<(cr|tab|space|lt|bar|bslash|gt)>/gi, (_, k) => KEYS[k.toLowerCase()])
    .replace(/\\(.)/g, '$1');
}

/** Parse a .abbrev.vim / vimrc-ish file. Returns {count, other: [lines to pass to Vim.handleEx]} */
export function loadAbbrevText(text, { clear = true } = {}) {
  if (clear) abbrevs.clear();
  const other = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line[0] === '"') continue;
    const sp = line.search(/\s/);
    const cmd = sp < 0 ? line : line.slice(0, sp);
    if (ABCMD.test(cmd)) {
      let rest = line.slice(sp).trim().replace(/^(<buffer>|<expr>|<silent>)\s+/i, '');
      const m = rest.match(/^(\S+)\s+(.*)$/);
      if (m) abbrevs.set(m[1], unescapeRhs(m[2]));
    } else if (/^(iabc|iabclear|abc|abclear)$/.test(cmd)) abbrevs.clear();
    else if (/^(iuna|iunab|iunabbrev|una|unab|unabbrev|unabbreviate)$/.test(cmd)) abbrevs.delete(line.slice(sp).trim());
    else if (/^([nvxoi]?(nore)?map|[nvxi]?noremap|set|let)$/.test(cmd)) other.push(line);
  }
  return { count: abbrevs.size, other };
}

/** Find an abbreviation ending at `pos`; returns {from, rhs} or null. */
function match(state, pos) {
  if (!abbrevs.size) return null;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  if (!before) return null;
  // whole whitespace-delimited token (like macOS text replacement; prefixed variants such as
  // "(x" or "*s" are listed explicitly in .abbrev.vim, and this avoids "don't" -> "don'the")
  const tok = before.match(/\S+$/);
  if (!tok) return null;
  if (abbrevs.has(tok[0])) return { from: pos - tok[0].length, rhs: abbrevs.get(tok[0]) };
  return null;
}

// ── raw input: every expansion is remembered (mapped through edits) so a line can be shown
// exactly as typed: "II. Christ is the preeminent one." <- "r2. x is t pree one."
class Exp extends RangeValue {
  constructor(lhs, rhs) { super(); this.lhs = lhs; this.rhs = rhs; }
  eq(o) { return o.lhs === this.lhs && o.rhs === this.rhs; }
}
const addExp = StateEffect.define({ map: (v, ch) => ({ ...v, from: ch.mapPos(v.from, 1), to: ch.mapPos(v.to, -1) }) });
const expField = StateField.define({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) if (e.is(addExp)) set = set.update({ add: [new Exp(e.value.lhs, e.value.rhs).range(e.value.from, e.value.to)] });
    if (tr.docChanged) set = set.update({ filter: (f, t, v) => t > f && tr.state.doc.sliceString(f, t) === v.rhs }); // edited inside -> forget
    return set;
  },
});

/** The line at `pos` with every still-intact expansion turned back into what was typed. */
export function rawLineAt(state, pos) {
  const line = state.doc.lineAt(pos);
  let out = '', at = line.from;
  state.field(expField, false)?.between(line.from, line.to, (f, t, v) => {
    if (f < at || t > line.to) return;
    out += state.doc.sliceString(at, f) + v.lhs;
    at = t;
  });
  return out + state.doc.sliceString(at, line.to);
}

// must come after vim() in the extensions: the panel host is created by the first showPanel,
// and vim's own status panel crashes if it is built before vim's plugin exists
export const rawPanel = showPanel.of((view) => {
  const dom = document.createElement('div');
  dom.className = 'cm-rawline';
  const render = (state) => {
    const t = rawLineAt(state, state.selection.main.head);
    if (dom.textContent !== t) { dom.textContent = t; dom.scrollLeft = dom.scrollWidth; }
  };
  render(view.state);
  return { dom, update: (u) => { if (u.docChanged || u.selectionSet) render(u.state); } };
});

/** On an expansion: how many characters of it were typed (what ended the abbreviation) */
export const byKey = Annotation.define();

let literalNext = false;
const insertMode = (view) => {
  if (view.state.facet(plain)) return true;
  const cm = getCM(view);
  return !!(cm && cm.state.vim && cm.state.vim.insertMode);
};

/** Expand at the cursor (if any). Returns true if something changed. */
export function expandAtCursor(view, suffix = '') {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const m = match(view.state, sel.head);
  if (!m) return false;
  const lhs = view.state.sliceDoc(m.from, sel.head);
  view.dispatch({
    changes: { from: m.from, to: sel.head, insert: m.rhs + suffix },
    effects: m.rhs ? addExp.of({ from: m.from, to: m.from + m.rhs.length, lhs, rhs: m.rhs }) : [], // positions in the new doc
    selection: { anchor: m.from + m.rhs.length + suffix.length },
    annotations: byKey.of(suffix.length),
    userEvent: 'input.type.abbrev', // joinable: stays in the same undo step as the insert session
  });
  return true;
}

export const abbrevExtension = [
  expField,
  EditorView.inputHandler.of((view, from, to, text) => {
    if (literalNext) { literalNext = false; return false; }
    if (text.length !== 1 || KW.test(text) || from !== to || !insertMode(view)) return false;
    return expandAtCursor(view, text);
  }),
  Prec.highest(
    EditorView.domEventHandlers({
      keydown(e, view) {
        if (!insertMode(view)) return false;
        const noVim = view.state.facet(plain); // there Ctrl-V pastes, and Enter is plain.js's
        if (noVim && e.isComposing) return false;
        // CTRL-V: insert next char literally (skip expansion), like Vim
        if (!noVim && e.ctrlKey && !e.metaKey && (e.key === 'v' || e.key === 'q')) {
          literalNext = true; e.preventDefault(); return true;
        }
        if (literalNext) { if (e.key === 'Enter' || e.key === 'Escape') literalNext = false; return false; }
        // space/punctuation ending an abbreviation: expand + insert it here and swallow the key, so
        // the OS never sees a typed delimiter. Otherwise macOS Text Replacement (case-insensitive,
        // same list) re-expands our output: r2 -> II -> I'm. inputHandler stays as the fallback.
        if (e.key.length === 1 && !KW.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing
            && expandAtCursor(view, e.key)) {
          e.preventDefault();
          return true;
        }
        const isEsc = e.key === 'Escape' || (e.ctrlKey && (e.key === '[' || e.key === 'c'));
        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          // expand, then newline with autoindent — as one 'input.type' so u undoes the whole insert
          expandAtCursor(view);
          if (noVim) return false;
          const { state } = view, sel = state.selection.main, line = state.doc.lineAt(sel.head);
          const indent = /^[ \t]*/.exec(line.text)[0].slice(0, sel.head - line.from);
          const ins = '\n' + indent;
          view.dispatch({ changes: { from: sel.from, to: sel.to, insert: ins }, selection: { anchor: sel.from + ins.length }, scrollIntoView: true, userEvent: 'input.type.newline' });
          e.preventDefault();
          return true;
        }
        if (e.key === 'Tab' || (isEsc && !noVim)) expandAtCursor(view);
        return false; // let vim / default handling continue
      },
    })
  ),
];

export function runVimLines(view, lines) {
  const cm = getCM(view);
  let ok = 0;
  for (const l of lines) {
    try { Vim.handleEx(cm, l); ok++; } catch (e) { /* unsupported in emulation */ }
  }
  return ok;
}
