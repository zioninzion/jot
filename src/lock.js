// Locked and hidden notes, for the Mac (lock.mjs) and the phone alike.
//
// A locked note is still a file of text: its title, a line that says what it is, and the note itself
// encrypted (AES-256-GCM, with a key made from the password by PBKDF2). All that is needed to open it but the
// password is in the file, so no other file can be lost. The same password, and so the same key, opens every note:
//   🔒 The title
//   This note is locked. ...
//   jot-lock:1:ROUNDS:SALT:IV:DATA
// Every save writes all of it anew, so two versions of it cannot be merged as text (merge.js does not try).
//
// A hidden note has the line "Hidden: yes" in it; when it is locked, that line is also outside the encrypted part.
const LINE = /^jot-lock:1:(\d+):([\w+/=]+):([\w+/=]+):([\w+/=]+)[ \t]*\r?$/m;
const says = (word) => `This note is locked. Open it in jot with your ${word}; what is changed here by hand cannot be opened again.`;
const ROUNDS = 600000, FEWEST = 100000, MOST = 10000000;
// A PIN is a password of digits only. There are few of them to try, so its key takes longer to make. This number
// of rounds is also how a locked note says that its password is a PIN, for the number pad on the phone.
const PIN_ROUNDS = 3000000;
export const SHORTEST = 6; // characters of a password, digits of a PIN
const isPin = (password) => /^\d+$/.test(password);
/** Why it cannot be the password, or '' */
export const tooShort = (password) => (password.length >= SHORTEST ? '' : isPin(password) ? `a PIN needs at least ${SHORTEST} digits` : `a password needs at least ${SHORTEST} characters`);
/** Is this locked note opened with a PIN */
export const byPin = (text) => LINE.exec(text)?.[1] === String(PIN_ROUNDS);

export const locked = (text) => /^jot-lock:1:/m.test(text);
const HIDDEN = /^[ \t]*hidden:[ \t]*yes[ \t]*\r?$/i;
export const isHiddenLine = (line) => HIDDEN.test(line);
export const hidden = (text) => /hidden:/i.test(text) && text.split('\n').some(isHiddenLine);
/** The text with the line that hides it at its end, or without it */
export function hide(text, on) {
  if (hidden(text) === on) return text;
  if (!on) {
    const rest = text.split('\n').filter((l) => !isHiddenLine(l)).join('\n');
    return /hidden:[ \t]*yes\s*$/i.test(text) ? rest.replace(/\n+$/, '\n') : rest; // with the empty line before it
  }
  return `${text.replace(/\n*$/, '')}\n\nHidden: yes\n`;
}
/** What may be shown and searched of a note that is not open: of a locked one, its title */
export const shown = (text) => (locked(text) ? text.split('\n', 1)[0] + '\n' : text);

const { subtle } = globalThis.crypto ?? {};
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const raw = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function parse(text) {
  const m = LINE.exec(text);
  if (!m) return null;
  const rounds = +m[1];
  // no note may ask for a key that is easy to guess, or for one that takes minutes
  if (rounds < FEWEST || rounds > MOST) return null;
  try { return { id: `${rounds}:${m[2]}`, rounds, salt: raw(m[2]), iv: raw(m[3]), data: raw(m[4]) }; } catch { return null; }
}
async function derive(password, salt, rounds) {
  const from = await subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, from, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const decrypt = async (key, { iv, data }) => new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv }, key, data));

/** The keys of the notes that are unlocked, in memory only, until clear() */
export function keyring() {
  const keys = new Map(); // `rounds:salt` -> key; more than one only if two devices each made a password
  let main = null;
  const add = (id, key) => { keys.set(id, key); main ||= id; };
  return {
    /** Can this locked note be opened now; without one: is there a password to lock with */
    ready: (text) => (text === undefined ? !!main : keys.has(parse(text)?.id)),
    /** Tries the password on a locked note */
    async unlock(password, text) {
      const p = parse(text);
      if (!p) throw new Error('this locked note is damaged; look for an earlier version of it');
      const key = await derive(password, p.salt, p.rounds);
      try { await decrypt(key, p); } catch { return false; }
      add(p.id, key);
      return true;
    },
    /** The first password, when no note is locked yet */
    async start(password) {
      const salt = crypto.getRandomValues(new Uint8Array(16)), rounds = isPin(password) ? PIN_ROUNDS : ROUNDS;
      add(`${rounds}:${b64(salt)}`, await derive(password, salt, rounds));
    },
    /** The text of a locked note, or null while it is not unlocked. Other text as it is */
    async open(text) {
      if (!locked(text)) return text;
      const p = parse(text), key = p && keys.get(p.id);
      if (!p) throw new Error('this locked note is damaged; look for an earlier version of it');
      if (!key) return null;
      try { return await decrypt(key, p); } catch { throw new Error('this locked note is damaged; look for an earlier version of it'); }
    },
    /** What to write for this text. was: the locked note as it is now, which keeps its key */
    async seal(title, text, was) {
      const p = was && locked(was) ? parse(was) : null, id = p ? p.id : main, key = keys.get(id);
      if (!key) throw new Error('the note is locked; unlock it first');
      const [rounds, salt] = id.split(':'), iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
      return `🔒 ${title.replace(/^(?:🔒 )+/u, '').replace(/\s+/g, ' ')}\n${hidden(text) ? 'Hidden: yes\n' : ''}${says(+rounds === PIN_ROUNDS ? 'PIN' : 'password')}\njot-lock:1:${rounds}:${salt}:${b64(iv)}:${b64(data)}\n`;
    },
    clear() { keys.clear(); main = null; },
  };
}
