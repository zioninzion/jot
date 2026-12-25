// How much, how fast and under which speaker, as Vim counts it (s:Typed in vim/plugin/jot.vim;
// change them together), for the phone and the Mac app without Vim. Only numbers are kept, never the
// text. A run ends when the note or the speaker changes, after five minutes without typing, and when
// the editor says so; typing.mjs writes it down.
import { change, topEnd } from './edit.js';
import { SPEAKER } from './study.js';

const PAUSE = 5, BREAK = 300;
const TIME = /\s*\(\d{1,2}:\d\d[^()]*\)\s*$/;
const size = (s) => [...s].length;

/** The Speaker: line in effect on line n (from 0): the one above it, else the one at the top; {name, top} */
export function speakerAt(lines, n) {
  let at = Math.min(n, lines.length - 1);
  while (at >= 0 && !SPEAKER.test(lines[at])) at--;
  const end = topEnd(lines);
  if (at < 0) at = lines.slice(0, end).findIndex((l) => SPEAKER.test(l));
  return { name: at < 0 ? '' : lines[at].replace(SPEAKER, '').replace(TIME, '').trim(), top: at >= 0 && at < end };
}

/** What an edit put into one line, or null: for a text box, from its text before and after */
export function typedIn(old, now) {
  const { from, to, insert } = change(old, now), start = old.lastIndexOf('\n', from - 1) + 1, end = old.indexOf('\n', to);
  if (!insert || insert.includes('\n')) return null;
  const line = old.slice(0, start).split('\n').length - 1;
  return { line, before: old.slice(start, from), rest: old.slice(to, end < 0 ? old.length : end), text: insert };
}

/** done(run) gets each run that ended; linesOf(note) its lines as they are now, or null if it is not open */
export function counter(done, linesOf, clock = () => Date.now() / 1000) {
  let run = null, timer;
  const begin = (note, at) => { run = { note, line: -1, speaker: '', length: 0, began: at, at, active: 0, chars: 0, hand: 0, fixes: 0, before: '', byHand: false }; };
  function end() {
    clearTimeout(timer);
    const r = run;
    run = null;
    if (!r?.chars) return;
    const lines = !r.speaker && linesOf(r.note);
    // not the line itself: a speaker being typed there is not the one who spoke
    if (lines) r.speaker = speakerAt(lines, r.line - SPEAKER.test(lines[r.line] || '')).name;
    done({ began: Math.floor(r.began), last: Math.floor(r.at), active: Math.round(r.active * 10) / 10, chars: r.chars, speaker: r.speaker, note: r.note, hand: r.hand, fixes: r.fixes });
  }
  /** text went into a line between before and rest. hand: how many characters of it were typed; an abbreviation or
   *  the keyboard's own corrections write more than that */
  function typed({ note, line, before, rest, text, hand = size(text) === 1 ? 1 : 0 }) {
    const now = clock();
    if (run && (run.note !== note || now - run.at > BREAK)) end();
    if (!run) begin(note, now);
    if (run.line !== line) {
      const { name, top } = speakerAt(linesOf(note) || [''], line);
      // what was typed before a speaker is entered at the top belongs to that speaker
      if (name !== run.speaker && run.chars && !(!run.speaker && top)) { end(); begin(note, now); }
      Object.assign(run, { speaker: name, line, length: 0, before: '', byHand: false });
    }
    const gap = now - run.at, had = size(before + rest), more = size(text);
    if (gap <= PAUSE) run.active += Math.max(0, gap);
    run.at = now;
    // what was taken away since the last character counts back
    run.chars = Math.max(0, run.chars + more - Math.max(0, run.length - had));
    run.length = had + more;
    run.hand += hand;
    const all = hand === more;
    if (all && run.byHand && before.length < run.before.length && run.before.startsWith(before)) run.fixes++;
    run.before = before + text;
    run.byHand = all;
    clearTimeout(timer);
    timer = setTimeout(end, BREAK * 1000);
    timer.unref?.(); // in tests
  }
  return { typed, end };
}
