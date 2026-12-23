// The lines of a PDF, with where and how they are printed: [{page, x, x1, y, size, color, bold, text, spans}]
import { writeFileSync } from 'node:fs';
import * as mupdf from 'mupdf';

export function pdfRows(bytes) {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf');
  if (doc.needsPassword()) throw new Error('this PDF needs a password');
  const out = [];
  for (let page = 0; page < doc.countPages(); page++) {
    const chars = [], p = doc.loadPage(page), [, , width, height] = p.getBounds();
    p.toStructuredText('preserve-whitespace,preserve-ligatures').walk({
      onChar(c, origin, font, size, quad, color) {
        if (c.trim() || c === ' ') chars.push({ c, x: Math.min(quad[0], quad[4]), x1: Math.max(quad[2], quad[6]), y: origin[1], size, color: color.map((v) => Math.round(v * 9)).join(), bold: font.isBold(), italic: font.isItalic() });
      },
    });
    // one row = what stands on one baseline; raised verse numbers belong to the line they are in
    const rows = [];
    for (const ch of chars.filter((c) => c.c !== ' ').sort((a, b) => a.y - b.y)) {
      const r = rows.at(-1);
      if (r && Math.abs(r.y - ch.y) < 0.43 * Math.max(r.size, ch.size)) { r.chars.push(ch); if (ch.size > r.size) { r.size = ch.size; r.y = ch.y; } } else rows.push({ y: ch.y, size: ch.size, chars: [ch] });
    }
    for (const { y, size, chars: cs } of rows) {
      cs.sort((a, b) => a.x - b.x);
      const spans = [];
      let last;
      for (const c of cs) {
        const gap = last && c.x - last.x1 > 0.12 * size, s = spans.at(-1);
        // the space goes with the text after it
        if (s && s.italic === c.italic && s.color === c.color) s.text += (gap ? ' ' : '') + c.c;
        else spans.push({ text: (gap ? ' ' : '') + c.c, italic: c.italic, color: c.color });
        last = c;
      }
      const n = (f) => cs.filter(f).length;
      out.push({ page: page + 1, width, height, x: cs[0].x, x1: last.x1, y, size, color: spans[0].color, bold: n((c) => c.bold) > cs.length / 2, text: spans.map((s) => s.text).join(''), spans });
    }
  }
  return out;
}

/** Every page as a picture in dir: [{file, width, height}] */
export function pdfPages(bytes, dir) {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf');
  return Array.from({ length: doc.countPages() }, (_, i) => {
    const p = doc.loadPage(i), [x, y, x1, y1] = p.getBounds(), file = `${dir}/${i}.png`;
    writeFileSync(file, p.toPixmap(mupdf.Matrix.scale(2.5, 2.5), mupdf.ColorSpace.DeviceGray, false).asPNG());
    return { file, width: x1 - x, height: y1 - y };
  });
}
