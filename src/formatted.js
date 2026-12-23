import { FIND, escHtml, render } from './render.js';

/** One line of the note. Styles are inline because mail programs drop style sheets */
function para(b, tag = 'p') {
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
  html = html.replace(/<span class="mk">(.*?)<\/span>/, tag === 'p' ? '$1&nbsp; ' : '<span class="m">$1</span>&nbsp; ');
  return `<${tag} style="${css.join(';')}">${html}</${tag}>`;
}

export function page(lines) {
  const body = render(lines).map((b) => para(b)).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><style>sup{line-height:0}</style></head><body style="font-family:Georgia,serif;font-size:16px;line-height:1.4;color:#000">\n${body}\n</body></html>`;
}

/** The same outline as plain text, for apps that take nothing else */
export function plain(lines) {
  return render(lines).map((b, i) => {
    const text = (b.flush ? lines[i].replace(/^\s*< /, '') : lines[i]).trim().replace(/^#{1,6}\s+/, '').replace(/^>\s?/, '').replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '$1');
    return text && '   '.repeat(Math.max(0, b.indent - 1)) + (b.cls === 'code' ? text : text.replace(/==([^=]+)==/g, '$1'));
  }).join('\n').trim() + '\n';
}


/** What a line closes and opens: headings 1–6, points 10–16, then the questions of a study note */
const rankOf = (b) => +(/^(?:h|pt) cm-ol(\d+)/.exec(b.cls)?.[1] || (b.cls === 'q' ? 20 : 0));

/** Every heading, point and question that has something under it opens and closes.
 *  The title does only with `top`: for a page with one note it would hide everything */
function folded(lines, top) {
  const blocks = render(lines), out = [], open = [];
  const close = (rank) => { while (open.length && open.at(-1) >= rank) { open.pop(); out.push('</details>'); } };
  blocks.forEach((b, i) => {
    const rank = rankOf(b);
    if (b.cls === 'speaker') close(10); // someone else takes over: back to the margin
    if (!rank) return out.push(para(b));
    close(rank);
    const next = blocks.slice(i + 1).find((x) => !['blank', 'fence'].includes(x.cls));
    const under = next && next.cls !== 'speaker' && (!rankOf(next) || rankOf(next) > rank);
    if (!(rank === 1 ? top && next : under)) return out.push(para(b));
    out.push('<details open>' + para(b, 'summary')); open.push(rank);
  });
  close(0);
  return out.join('\n');
}

const FOLD_CSS = `sup{line-height:0}hr{margin:2em 0}
summary{cursor:pointer;list-style:none;position:relative}summary::-webkit-details-marker{display:none}
summary::before{content:"";position:absolute;left:-17px;top:.42em;border:solid transparent;border-width:.28em 0 .28em .42em;border-left-color:#999}
summary:has(>.m)::before{left:-41px}details[open]>summary::before{transform:rotate(90deg)}
summary:hover::before{border-left-color:#000}
nav{text-align:right;margin-bottom:1em}nav button{font:13px system-ui,sans-serif;margin-left:6px;padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;color:#333;cursor:pointer}
@media print{nav,summary::before{display:none}}`;
// the buttons come from the script, so a viewer that runs none shows no dead ones; paper gets everything
const FOLD_JS = `const all=[...document.querySelectorAll('details')],set=v=>all.forEach(d=>d.open=v);let was;
if(all.length){const nav=document.createElement('nav');for(const[t,v]of[['Collapse all',false],['Expand all',true]]){const b=document.createElement('button');b.type='button';b.textContent=t;b.onclick=()=>set(v);nav.append(b)}document.body.prepend(nav)}
addEventListener('beforeprint',()=>{was=all.map(d=>d.open);set(true)});addEventListener('afterprint',()=>was&&all.forEach((d,i)=>d.open=was[i]));`;

/** One HTML page of all the notes [{lines, title}], a line between them, whose points open and close.
 *  A note without a heading gets its file name */
export function webPage(list, name) {
  const bodies = list.map(({ lines, title }) => {
    lines = lines.filter((l) => !FIND.test(l));
    const named = !title || /^\d{4}-\d\d-\d\d-\d{6}$/.test(title) || lines.some((l) => /^#\s/.test(l) || l.trim().toLowerCase() === title.toLowerCase());
    return folded(named ? lines : ['# ' + title, '', ...lines], list.length > 1);
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escHtml(name)}</title><style>${FOLD_CSS}</style></head>
<body style="font-family:Georgia,serif;font-size:16px;line-height:1.4;color:#000;background:#fff;max-width:44em;margin:2em auto;padding:0 1.5em">
${bodies.join('\n<hr>\n')}
<script>${FOLD_JS}</script>
</body></html>
`;
}
