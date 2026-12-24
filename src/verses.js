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

/** Puts the card beside a reference (r: its rectangle), on the side with room for it. It is as wide as its text
 *  size asks for, and never taller than that side: a longer one scrolls */
export function placeCard(pop, r) {
  const room = document.documentElement.clientWidth; // beside the scrollbar, if it takes up space
  const w = Math.min(Math.max(560, parseFloat(getComputedStyle(pop).fontSize) * 34), room - 24);
  pop.style.width = w + 'px';
  pop.style.left = Math.max(12, Math.min(r.left, room - w - 12)) + 'px';
  pop.style.maxHeight = 'none';
  const below = innerHeight - r.bottom - 20, above = r.top - 20, under = pop.offsetHeight <= below || below >= above;
  pop.style.maxHeight = Math.max(120, under ? below : above) + 'px';
  pop.style.top = under ? Math.min(r.bottom + 8, innerHeight - 132) + 'px' : '';
  pop.style.bottom = under ? '' : Math.min(innerHeight - r.top + 8, innerHeight - 132) + 'px';
}
