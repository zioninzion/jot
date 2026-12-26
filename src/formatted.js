import { PRIVATE, escHtml, render } from './render.js';

/** One line of the note. Styles are inline because mail programs drop style sheets */
function para(b, tag = 'p', cls = '') {
  const as = cls && ` class="${cls}"${cls === 'i' && tag === 'p' ? ' tabindex="-1"' : ''}`;
  if (b.cls === 'blank') return `<p${as} style="margin:0">&nbsp;</p>`;
  if (b.cls === 'fence') return '';
  if (b.cls === 'rule') return `<hr${as}>`;
  const css = [`margin:0 0 4px ${b.indent * 24}px`];
  // a link that only works in jot is just its name to others
  let html = b.html.replace(/<a data-to=[^>]*>(.*?)<\/a>/g, '$1').replace(/<span class="cm-ref"[^>]*>([^<]*)<\/span>/g, '$1');
  if (b.cls === 'h cm-ol1') css.push('font-size:20px', 'font-weight:bold');
  else if (/^h |cm-ol10\b|^speaker|^q$/.test(b.cls)) css.push('font-weight:bold');
  if (b.cls === 'quote') css.push('font-style:italic', 'color:#444');
  if (b.cls === 'note fn') css.push('font-size:14px', 'color:#444');
  if (b.cls === 'code') css.push('font-family:monospace', 'white-space:pre-wrap');
  // the marker hangs to the left of the text
  if (html.startsWith('<span class="mk">')) css.push('text-indent:-24px');
  html = html.replace(/<span class="mk">(.*?)<\/span>/, tag === 'p' ? '$1&nbsp; ' : '<span class="m">$1</span>&nbsp; ');
  return `<${tag}${as} style="${css.join(';')}">${html}</${tag}>`;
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
  // what stands above the first point is hidden with the notes, if there is an outline to leave
  const points = blocks.some((b) => rankOf(b) > 1);
  const close = (rank) => { while (open.length && open.at(-1) >= rank) { open.pop(); out.push('</details>'); } };
  blocks.forEach((b, i) => {
    const rank = rankOf(b);
    if (b.cls === 'speaker') close(10); // someone else takes over: back to the margin
    if (!rank) return out.push(para(b, 'p', b.cls === 'note sr' ? (open.some((r) => r > 1) ? 's' : '') : open.some((r) => r > 1) ? 'n' : points ? 't' : ''));
    close(rank);
    const next = blocks.slice(i + 1).find((x) => !['blank', 'fence'].includes(x.cls));
    const under = next && next.cls !== 'speaker' && (!rankOf(next) || rankOf(next) > rank);
    if (!(rank === 1 ? top && next : under)) return out.push(para(b, 'p', 'i'));
    out.push('<details open>' + para(b, 'summary', 'i')); open.push(rank);
  });
  close(0);
  return out.join('\n');
}

const FOLD_CSS = `sup{line-height:0}hr{margin:2em 0}
summary{cursor:pointer;list-style:none;position:relative}summary::-webkit-details-marker{display:none}
summary::before{content:"";position:absolute;left:-17px;top:.42em;border:solid transparent;border-width:.28em 0 .28em .42em;border-left-color:#999}
summary:has(>.m)::before{left:-41px}details[open]>summary::before{transform:rotate(90deg)}
summary:hover::before{border-left-color:#000}
details.b>.n,.z .t{display:none}details.b>summary::after{content:" …";color:#999}
.i{scroll-margin:4em 0 25vh;border-radius:4px}.i:focus{outline:none}.i:focus-visible{background:#e8effb;box-shadow:0 0 0 3px #e8effb}.i[style*=text-indent]:focus-visible{box-shadow:0 0 0 3px #e8effb,-24px 0 0 3px #e8effb}
nav{text-align:right;margin-bottom:1em}nav span{float:left;font:12px/28px system-ui,sans-serif;color:#777}@media(hover:none),(max-width:640px){nav span{display:none}}
nav button{font:13px system-ui,sans-serif;margin-left:6px;padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;color:#333;cursor:pointer}
@media print{nav,summary::before{display:none}}`;
// The buttons come from the script, so a viewer that runs none shows no dead ones; paper gets everything.
// Classes: i = a heading, point or question; n = a note under one; t = one above the first, or after a new speaker; b = its notes are hidden, its points are not
const FOLD_JS = `const D=document,all=[...D.querySelectorAll('details')],noted=all.filter(d=>d.querySelector(':scope>.n'));
const points=d=>d.querySelector(':scope>details,:scope>p.i,:scope>p.s'),shown=d=>d.open&&!d.classList.contains('b');
// without points of its own, hiding the notes is the same as closing it
const notes=(d,v)=>{if(points(d))d.classList.toggle('b',!v);if(v||!points(d))d.open=v};
const tops=D.querySelector('.t'),B=D.body.classList,some=()=>noted.some(noteState)||(tops&&!B.contains('z'));
const noteState=d=>points(d)?!d.classList.contains('b'):d.open;
let cur,was,button;const label=()=>{if(button)button.textContent=some()?'Hide notes':'Show notes'};
const allNotes=()=>{const v=!some();B.toggle('z',!v);noted.forEach(d=>points(d)&&v?d.classList.remove('b'):notes(d,v));label()};
const set=v=>{B.toggle('z',!v);all.forEach(d=>{d.open=v;if(v)d.classList.remove('b')})};
const go=e=>{if(!e)return false;cur=e;e.focus({preventScroll:true});e.scrollIntoView({block:'nearest'});return true};
const own=e=>e.matches('summary')?e.parentElement:null,head=d=>d&&d.querySelector(':scope>summary');
const over=e=>(own(e)||e).parentElement.closest('details'),up=e=>head(over(e));
// asked of the details: a browser still measures what is inside a closed one
const seen=e=>{for(let d=over(e);d;d=d.parentElement.closest('details'))if(!d.open)return false;return true},items=()=>[...D.querySelectorAll('.i')].filter(seen);
if(all.length||tops){const nav=D.createElement('nav'),keys=D.createElement('span');keys.textContent='j k move \u00b7 h l close, open \u00b7 n notes \u00b7 N all notes';nav.append(keys);
for(const[t,f]of[['Collapse all',()=>set(false)],['Expand all',()=>set(true)],['Hide notes',allNotes]]){if(f===allNotes&&!noted.length&&!tops)continue;const b=D.createElement('button');b.type='button';b.textContent=t;b.onclick=()=>{f();label()};nav.append(b);if(f===allNotes)button=b}D.body.prepend(nav)}
D.addEventListener('toggle',label,true);D.addEventListener('focusin',e=>{const i=e.target.closest('.i');if(i)cur=i});
D.addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey||e.altKey)return;
const k={ArrowDown:'j',ArrowUp:'k',ArrowLeft:'h',ArrowRight:'l'}[e.key]||e.key;if(!/^[jkhlgGnN]$/.test(k))return;
while(cur&&!seen(cur))cur=up(cur);
const list=items(),at=list.indexOf(cur),d=cur&&own(cur);let did=true;
if(k==='j')did=go(list[at+1]);else if(k==='k')did=at>0&&go(list[at-1]);else if(k==='g')did=go(list[0]);else if(k==='G')did=go(list.at(-1));
else if(k==='N'||(k==='n'&&!cur))allNotes();
else if(k==='n')d&&noted.includes(d)&&notes(d,!shown(d));
else if(!cur)did=go(list[0]);
else if(k==='h')d&&d.open?d.open=false:did=go(up(cur));
else if(d)d.open?points(d)&&go(list[at+1]):d.open=true;
label();if(did)e.preventDefault()});
let hid;addEventListener('beforeprint',()=>{hid=B.contains('z');was=all.map(d=>[d.open,d.className]);set(true)});addEventListener('afterprint',()=>{if(!was)return;all.forEach((d,i)=>[d.open,d.className]=was[i]);B.toggle('z',hid)});`;

/** One HTML page of all the notes [{lines, title}], a line between them, whose points open and close.
 *  A note without a heading gets its file name */
export function webPage(list, name) {
  const bodies = list.map(({ lines, title }) => {
    lines = lines.filter((l) => !PRIVATE.test(l));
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
