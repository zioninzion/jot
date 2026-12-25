// The terminal half of the Mac app (app/jot.swift), which runs Vim and passes its bytes here.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './term.css';

const tell = (m) => window.webkit.messageHandlers.jot.postMessage(m);
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
let term, fit;

// {theme, font, size, meta}: taken from the profile Terminal uses
window.start = ({ theme, font, size, meta }) => {
  document.body.style.background = theme.background;
  term = new Terminal({ theme, fontFamily: `${font === "ui-monospace" ? "" : `"${font}", `}ui-monospace, Menlo, monospace`, fontSize: size, macOptionIsMeta: meta, scrollback: 1000, cursorBlink: false });
  fit = new FitAddon();
  term.loadAddon(fit);
  term.open(document.getElementById('term'));
  term.onData((data) => tell({ data }));
  term.onBinary((s) => tell({ binary: btoa(s) }));
  // from s:Room() in vim/plugin/jot.vim: "tall", or how many windows and how many other rows
  term.parser.registerOscHandler(5379, (room) => { tell({ room }); return true; });
  // the note that is open, for the same note without Vim
  term.parser.registerOscHandler(5380, (path) => { tell({ path }); return true; });
  term.onResize(({ cols, rows }) => tell({ cols, rows }));
  new ResizeObserver(() => fit.fit()).observe(document.getElementById('term'));
  fit.fit();
  term.focus();
  tell({ ready: true, cols: term.cols, rows: term.rows, cell: cell() });
};
const cell = () => document.querySelector('.xterm-screen').getBoundingClientRect().height / term.rows;
// resolves once drawn, so a flood of output waits its turn
window.put = (b64) => new Promise((done) => term.write(bytes(b64), done));
window.paste = (text) => term.paste(text);
window.picked = () => term.getSelection();
window.size = (n) => { term.options.fontSize = n; fit.fit(); tell({ cell: cell() }); };
window.focusTerm = () => term?.focus();
tell({ loaded: true });
