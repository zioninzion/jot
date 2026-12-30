// A PDF or a picture shown in a note, "![Outline](~/Documents/outline.pdf)": a box under the line. The pages of a PDF
// come one by one as pictures (pdf-view.mjs) when they are scrolled to. A click on a page or a picture makes it larger.
import { SHOWN } from './links.js';
const EMBED = /!\[[^\]]+\]\((~\/[^\s)]+)\)/g;
/** What a line shows: the links */
export const embeds = (line) => (line.includes('![') ? [...line.replace(/`[^`]+`/g, '').matchAll(EMBED)].map((m) => m[1]).filter((to) => SHOWN.test(to)) : []);

/** From the server of the preview or of the phone */
export const served = {
  async info(to) {
    let r;
    try { r = await fetch('/pdf?to=' + encodeURIComponent(to)); } catch { throw new Error('the Mac cannot be reached'); }
    const got = await r.json().catch(() => ({ error: 'jot on the Mac has to be started again' }));
    if (got.error) throw new Error(got.error);
    return got;
  },
  page: (to, n, w, stamp) => `/pdf?${new URLSearchParams({ to, n, w, v: stamp })}`,
};

/** Larger or smaller; what was clicked stays in view */
function zoom(box, el, inner, e) {
  const r = el.getBoundingClientRect(), x = e.detail ? (e.clientX - r.left) / r.width : .5, y = e.detail ? (e.clientY - r.top) / r.height : 0;
  inner.classList.toggle('large');
  box.scrollTo(el.offsetLeft + x * el.offsetWidth - box.clientWidth / 2, el.offsetTop + y * el.offsetHeight - box.clientHeight / 2);
}
async function picture(box, to, from, stamp) {
  const b = document.createElement('button'), img = new Image(), inner = document.createElement('div');
  img.alt = '';
  img.src = await from.page(to, 0, 0, stamp);
  await img.decode().catch(() => { throw new Error('this picture could not be shown'); });
  b.type = 'button'; b.setAttribute('aria-label', 'Picture: larger or smaller');
  b.onclick = (e) => zoom(box, b, inner, e);
  b.append(img); inner.append(b);
  box.classList.add('picture');
  box.replaceChildren(inner);
}

function make(to, from) {
  const box = document.createElement('div');
  box.className = 'pdf';
  box.textContent = 'Opening…';
  from.info(to).then(({ stamp, pages, picture: one }) => {
    if (one) return picture(box, to, from, stamp);
    const inner = document.createElement('div');
    const load = async (b) => {
      const w = Math.min(2400, Math.ceil(b.clientWidth * devicePixelRatio / 400) * 400), n = +b.dataset.n;
      if (!w || w <= (b.wide || 0)) return;
      b.wide = w;
      try {
        const img = new Image();
        img.alt = `Page ${n + 1} of ${pages.length}`;
        img.src = await from.page(to, n, w, stamp);
        await img.decode();
        b.replaceChildren(img);
      } catch { b.wide = 0; if (!b.firstChild) b.textContent = `Page ${n + 1} could not be shown`; }
    };
    const seen = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) load(e.target); }, { root: box, rootMargin: '400px 0px' });
    for (const [n, [w, h]] of pages.entries()) {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.n = n; b.style.aspectRatio = `${w} / ${h}`;
      b.setAttribute('aria-label', `Page ${n + 1} of ${pages.length}: larger or smaller`);
      b.onclick = (e) => {
        zoom(box, b, inner, e);
        seen.disconnect();
        for (const p of inner.children) seen.observe(p); // sharper, for those in view
      };
      inner.append(b);
      seen.observe(b);
    }
    box.replaceChildren(inner);
  }).catch((e) => { box.textContent = decodeURIComponent(to.split('/').at(-1)) + ': ' + e.message; box.classList.add('failed'); });
  box.addEventListener('scroll', () => { if (box.isConnected) box.at = [box.scrollLeft, box.scrollTop]; });
  return box;
}

let made = []; // [link, box]: a line that is drawn again gets the box it had
export function pdfBox(to, from) {
  made = made.filter(([, b]) => !b.classList.contains('failed'));
  const had = made.find(([t, b]) => t === to && !b.isConnected);
  if (had) { requestAnimationFrame(() => { if (had[1].at) had[1].scrollTo(...had[1].at); }); return had[1]; }
  const box = make(to, from);
  made.push([to, box]);
  if (made.length > 30) made = made.filter(([, b], i) => b.isConnected || i > made.length - 10);
  return box;
}

/** Puts the boxes into lines that were just drawn and are in the page */
export function showPdfs(lines, from = served) {
  for (const el of lines) for (const a of el.querySelectorAll('a[data-show]')) {
    if (!a.closest('.st')) el.insertBefore(pdfBox(a.dataset.to, from), el.querySelector('.vs, .st'));
  }
}
