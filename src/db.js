// Minimal promise wrapper around IndexedDB. In the Mac app the notes are files instead (desk.js).
import { notes as desk } from './desk.js';
const filed = (store) => desk && store === 'notes';
let dbp;
export const db = () => (dbp ||= open('jot').then(bringOver));
function open(name) {
  return new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('notes', { keyPath: 'id' });
      d.createObjectStore('quotes', { keyPath: 'id' });
      d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const done = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/** The app used to be called lifeword: copy what was saved under that name, once. The old copy stays. */
async function bringOver(d) {
  if (await done(d.transaction('kv').objectStore('kv').get('broughtOver'))) return d;
  const old = (await indexedDB.databases()).some((x) => x.name === 'lifeword') && await open('lifeword');
  const rows = [];
  if (old) {
    for (const store of ['notes', 'quotes', 'kv']) {
      const s = old.transaction(store).objectStore(store);
      const [vals, keys] = await Promise.all([done(s.getAll()), done(s.getAllKeys())]);
      vals.forEach((v, i) => rows.push([store, v, store === 'kv' ? keys[i] : undefined]));
    }
    old.close();
  }
  await new Promise((res, rej) => { // all or nothing
    const t = d.transaction(['notes', 'quotes', 'kv'], 'readwrite');
    for (const [store, v, k] of rows) { const s = t.objectStore(store); k === undefined ? s.put(v) : s.put(v, k); }
    t.objectStore('kv').put(true, 'broughtOver');
    t.oncomplete = res;
    t.onerror = t.onabort = () => rej(t.error);
  });
  return d;
}
const tx = async (store, mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    const req = fn(s);
    if (req) req.onsuccess = () => (out = req.result);
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
  });
};
export const get = (store, key) => filed(store) ? desk.get(key) : tx(store, 'readonly', (s) => s.get(key));
export const put = (store, val, key) => filed(store) ? desk.put(val) : tx(store, 'readwrite', (s) => (key === undefined ? s.put(val) : s.put(val, key)));
export const del = (store, key) => filed(store) ? desk.del(key) : tx(store, 'readwrite', (s) => s.delete(key));
export const all = (store) => filed(store) ? desk.all() : tx(store, 'readonly', (s) => s.getAll());
export const count = (store) => filed(store) ? desk.count() : tx(store, 'readonly', (s) => s.count());
export const putMany = (store, vals) => tx(store, 'readwrite', (s) => { for (const v of vals) s.put(v); });
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
