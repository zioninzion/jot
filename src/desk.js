// The notes folder, for this editor inside the Mac app (app/jot.swift, desk.mjs). In a browser
// there is none, and db.js keeps the notes. A note's id is its path in the folder.
const handlers = globalThis.window?.webkit?.messageHandlers;
export const mac = !!handlers?.desk;
/** Something for the window itself: its title, its color, text to copy, or a change to Vim */
export const tell = (m) => handlers?.window?.postMessage(m);

async function ask(op, more = {}) {
  const r = JSON.parse(await handlers.desk.postMessage(JSON.stringify({ op, ...more })));
  if (r.error) throw new Error(r.error);
  return r.value;
}

// A file ends with a line break, which the editor would show as an empty last line
export const unpack = (s) => s.replace(/\r\n/g, '\n').replace(/\n$/, '');
export const pack = (s) => (s ? s + '\n' : s);

/** What this page has of each note: path -> {rev, text}, the version its changes are made to */
export function keeper(ask) {
  const known = new Map();
  let last = Promise.resolve();
  const inTurn = (fn) => { const p = last.then(fn); last = p.catch(() => {}); return p; };
  const note = (n) => ({ id: n.path, title: n.title, text: unpack(n.text), created: n.created, updated: n.updated, locked: !!n.locked, shut: !!n.shut, hidden: !!n.hidden });
  return {
    idle: () => last,
    all: async () => (await ask('all')).map(note),
    find: async (q, most) => (await ask('find', { q, most })).map(({ path, ...n }) => ({ id: path, ...n })),
    count: () => ask('count'),
    get: (id) => inTurn(async () => {
      const n = await ask('get', { path: id });
      if (!n) return undefined;
      if (!n.shut) known.set(id, { rev: n.rev, text: n.text });
      return note(n);
    }),
    /** Returns {theirs, was, accept} when others' changes are in the file too, {copy} when this version had to go
     *  beside it under that name, else {} */
    put: ({ id, text }) => inTurn(async () => {
      const had = known.get(id), full = pack(text);
      if (had && unpack(had.text) === text) return {};
      const r = await ask('put', { path: id, base: had?.rev ?? null, was: had?.text, text: full });
      if (r.copy) {
        // the note itself was not taken in; this goes on in the copy
        known.delete(id);
        const n = await ask('get', { path: r.copy });
        known.set(r.copy, { rev: n.rev, text: n.text });
        return { copy: r.copy };
      }
      known.set(id, { rev: r.sent || r.rev, text: full });
      const is = r.locked ? { locked: true } : {};
      if (!r.sent) return is;
      // until the editor has them, its version is still the one it sent
      return { ...is, was: text, theirs: unpack(r.text), accept: () => known.set(id, { rev: r.rev, text: r.text }) };
    }),
    del: (id) => inTurn(async () => { known.delete(id); await ask('del', { path: id }); }),
    /** What changed elsewhere since: null, {gone}, {shut} when it was locked, or as put does */
    look: (id) => inTurn(async () => {
      const had = known.get(id);
      if (!had) return null;
      const n = await ask('look', { path: id, rev: had.rev });
      if (!n || n.gone || n.shut) return n;
      return { was: unpack(had.text), theirs: unpack(n.text), accept: () => known.set(id, { rev: n.rev, text: n.text }) };
    }),
    forget: (id) => known.delete(id),
  };
}
export const notes = mac ? keeper(ask) : null;

const pad = (n) => String(n).padStart(2, '0');
/** The name jot gives a new note */
export const newName = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.md`;

export const open = (args) => ask('open', { args });
export const abbrev = () => ask('abbrev');
export const quotes = async (q) => (await ask('quotes', { q })).map((x, i) => ({ id: String(i), text: x.paras.join('\n'), cite: x.cite }));
export const addQuote = (text, cite) => ask('addQuote', { paras: text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean), cite });
export const ministry = (q) => ask('ministry', { q });
export const storage = () => ask('storage');
export async function verses(ref, { translation }) {
  const r = await ask('verses', { ref: ref.display, translation });
  if (r.error) throw new Error(r.error);
  return r;
}
export const login = () => ask('login');
export const setLogin = (id, token) => ask('setLogin', { id, token });
export const opened = (path) => ask('opened', { path });
export const typed = (runs) => ask('typed', { runs });
export const reveal = (path) => ask('reveal', { path });
/* locking and hiding (lock.mjs). A note is read again after each, since its file is another one */
export const state = (path) => ask('state', { path });
export const unlock = (path, password) => ask('unlock', { path, password });
export const close = () => ask('close');
export const lock = (path) => ask('lock', { path });
export const free = (path) => ask('free', { path });
export const erase = (path) => ask('erase', { path });
export const hide = (path, on) => ask('hide', { path, on });
export const link = (to) => ask('link', { to });
/** As `served` in pdf.js */
export const pdf = { info: (to) => ask('pdf', { to }), page: (to, n, w) => ask('pdfPage', { to, n, w }) };
export const embed = (files) => ask('embed', { files });
