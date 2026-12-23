// Draws a study session on top of a rendered message: each question under the point that
// answers it. Shared by the Vim preview and the phone.
import { inline, escHtml } from './render.js';

const line = (q) => `<div><b>${escHtml(q.label)}</b> ${inline(q.text)}`;
const body = (lines) => (lines || []).filter((l) => l.trim()).map((l) => `<div class="a">${inline(l.trim())}</div>`).join('');
const tag = (q) => (q.block ? ` data-block="${q.block}"` : '');

function whole(q) {
  // a study note has no question; its first line goes beside the label
  const [first = '', ...rest] = (q.body || []).filter((l) => l.trim());
  return q.kind === 's' ? line({ label: q.label, text: first.trim() }) + '</div>' + body(rest) : line(q) + '</div>' + body(q.body);
}

export function studyInto(doc, { items = [] }) {
  doc.querySelectorAll('.st').forEach((el) => el.remove());
  for (const q of items) {
    // point 0 is the left margin: study on the whole message, before or after its outline
    const end = q.at === -1, host = end ? doc : doc.children[q.at - 1], point = q.point ? doc.children[q.point - 1] : null;
    if (!host || (q.point && !point)) continue; // at 0, above the note: see looseHtml
    const el = document.createElement('div');
    el.className = end ? 'st end' : 'st';
    if (q.block) el.dataset.block = q.block;
    el.style.setProperty('--shift', (point ? point.style.getPropertyValue('--in') : 0) - host.style.getPropertyValue('--in'));
    el.innerHTML = whole(q);
    host.append(el);
  }
}

/** The questions that have no place in the outline, and the intro of a note that begins with its first point */
export function looseHtml({ items = [], open = [], lost = [] }) {
  const list = (title, qs, more) => (qs.length ? `<h6>${title}</h6>` + qs.map((q) => `<div${tag(q)}>${line(q)}${more(q)}</div></div>`).join('') : '');
  return list('Still open', open, (q) => body(q.body)) + list('Lost its place in the outline', lost, (q) => ` <i>was at ${escHtml(q.link)}</i>`)
    + items.filter((q) => q.at === 0).map((q) => `<div${tag(q)}>${whole(q)}</div>`).join('');
}
