// Draws a study session on top of a rendered message: each question under the point that
// answers it. Shared by the Vim preview and the phone.
import { inline, escHtml } from './render.js';

const line = (q) => `<div><b>${escHtml(q.label)}</b> ${inline(q.text)}`;
const body = (lines) => (lines || []).filter((l) => l.trim()).map((l) => `<div class="a">${inline(l.trim())}</div>`).join('');
const tag = (q) => (q.block ? ` data-block="${q.block}"` : '');

export function studyInto(doc, { items = [] }) {
  doc.querySelectorAll('.st').forEach((el) => el.remove());
  for (const q of items) {
    const host = doc.children[q.at - 1], point = doc.children[q.point - 1];
    if (!host || !point) continue;
    const el = document.createElement('div');
    el.className = 'st';
    if (q.block) el.dataset.block = q.block;
    el.style.setProperty('--shift', point.style.getPropertyValue('--in') - host.style.getPropertyValue('--in'));
    // a study note has no question; its first line goes beside the label
    const [first = '', ...rest] = (q.body || []).filter((l) => l.trim());
    el.innerHTML = q.kind === 's' ? line({ label: q.label, text: first.trim() }) + '</div>' + body(rest) : line(q) + '</div>' + body(q.body);
    host.append(el);
  }
}

/** The questions that have no place in the outline */
export function looseHtml({ open = [], lost = [] }) {
  const list = (title, qs, more) => (qs.length ? `<h6>${title}</h6>` + qs.map((q) => `<div${tag(q)}>${line(q)}${more(q)}</div></div>`).join('') : '');
  return list('Still open', open, (q) => body(q.body)) + list('Lost its place in the outline', lost, (q) => ` <i>was at ${escHtml(q.link)}</i>`);
}
