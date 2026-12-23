// The browser does not wait for IndexedDB when a page is closed, but it does for localStorage.
// So a note that is not saved yet is also kept there, and put in its place the next time jot opens.
// A record is {note, state}, as saveNow in main.js writes them; the phone has its own kind of note.
const KEY = 'jot-rescue:';

export function keep(storage, rec) {
  const key = KEY + rec.note.id;
  try { storage.setItem(key, JSON.stringify(rec)); }
  catch { try { storage.setItem(key, JSON.stringify({ note: rec.note })); } catch {} } // too big with its undo history
}

/** Once a note is saved, unless a newer version of it was kept meanwhile */
export function forget(storage, { id, updated }) {
  try {
    const kept = storage.getItem(KEY + id);
    if (kept && JSON.parse(kept).note.updated <= updated) storage.removeItem(KEY + id);
  } catch {}
}

export async function recover(storage, { get, put }) {
  let keys = [];
  try { keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k) => k?.startsWith(KEY)); } catch {}
  for (const key of keys) {
    let rec;
    try { rec = JSON.parse(storage.getItem(key)); } catch {}
    if (!rec?.note?.id) { storage.removeItem(key); continue; }
    const saved = await get('notes', rec.note.id);
    if (!saved || saved.updated < rec.note.updated) {
      await put('notes', rec.note);
      if (rec.state) await put('kv', rec.state, 'state:' + rec.note.id);
    }
    forget(storage, rec.note);
  }
}
