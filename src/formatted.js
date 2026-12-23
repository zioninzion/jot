import { render } from './render.js';

/** Styles are inline because mail programs drop style sheets */
export function page(lines) {
  const body = render(lines).map((b) => {
    if (b.cls === 'blank') return '<p style="margin:0">&nbsp;</p>';
    if (b.cls === 'fence') return '';
    if (b.cls === 'rule') return '<hr>';
    const css = [`margin:0 0 4px ${b.indent * 24}px`];
    let html = b.html.replace(/<span class="cm-ref"[^>]*>([^<]*)<\/span>/g, '$1');
    if (b.cls === 'h cm-ol1') css.push('font-size:20px', 'font-weight:bold');
    else if (/^h |cm-ol10\b|^speaker|^q$/.test(b.cls)) css.push('font-weight:bold');
    if (b.cls === 'quote') css.push('font-style:italic', 'color:#444');
    if (b.cls === 'note fn') css.push('font-size:14px', 'color:#444');
    if (b.cls === 'code') css.push('font-family:monospace', 'white-space:pre-wrap');
    // the marker hangs to the left of the text
    if (html.startsWith('<span class="mk">')) css.push('text-indent:-24px');
    html = html.replace(/<span class="mk">(.*?)<\/span>/, '$1&nbsp; ');
    return `<p style="${css.join(';')}">${html}</p>`;
  }).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><style>sup{line-height:0}</style></head><body style="font-family:Georgia,serif;font-size:16px;line-height:1.4;color:#000">\n${body}\n</body></html>`;
}

/** The same outline as plain text, for apps that take nothing else */
export function plain(lines) {
  return render(lines).map((b, i) => {
    const text = (b.flush ? lines[i].replace(/^\s*< /, '') : lines[i]).trim().replace(/^#{1,6}\s+/, '').replace(/^>\s?/, '').replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '$1');
    return text && '   '.repeat(Math.max(0, b.indent - 1)) + (b.cls === 'code' ? text : text.replace(/==([^=]+)==/g, '$1'));
  }).join('\n').trim() + '\n';
}

