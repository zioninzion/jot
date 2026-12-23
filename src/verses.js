// Verse popup contents, shared by the web app and the Vim preview.
import { escHtml } from './render.js';

const note = ([mark, word, paras], open) => `<details class="fn"${open ? ' open' : ''}><summary><sup>${escHtml(mark)}</sup>${escHtml(word)}</summary>`
  + paras.map((p) => `<p>${escHtml(p)}</p>`).join('') + '</details>';

export function versesHtml(ref, r) {
  const one = r.verses.length === 1; // a single verse shows its notes opened
  return `<div class="v-head">${escHtml(ref.display)} <span class="v-ver">${escHtml(r.version)}</span></div>`
    + r.verses.map((v) => `<p><b>${escHtml(v.ref.replace(/^.* (?=\d+:)/, ''))}</b> ${escHtml(v.text).replace(/ \/ /g, '<br>')}</p>`
      + (v.notes?.length ? `<div class="fns">${v.notes.map((n) => note(n, one)).join('')}</div>` : '')).join('')
    + `<div class="v-copy">${escHtml(r.copyright || '')}</div>`;
}
