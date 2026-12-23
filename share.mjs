// Sharing a note: the clipboard (rich text), an HTML file, and PDF, which print.mjs lays out.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm, access, mkdir } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { FIND, escHtml } from './src/render.js';
import { page, plain } from './src/formatted.js';
export { page, plain };
import { printPage } from './print.mjs';

const run = promisify(execFile);
const CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'];

const COPY = `ObjC.import('AppKit');function run([html,rtf,txt,name]){
const read=p=>$.NSData.dataWithContentsOfFile(p);
const pb=name?$.NSPasteboard.pasteboardWithName(name):$.NSPasteboard.generalPasteboard;pb.clearContents;
return [[rtf,'public.rtf'],[html,'public.html'],[txt,'public.utf8-plain-text']].every(([p,t])=>pb.setDataForType(read(p),t))}`;

export async function share(kind, lines) {
  const dir = await mkdtemp(join(tmpdir(), 'jot-'));
  const at = (f) => join(dir, f);
  try {
    lines = lines.filter((l) => !FIND.test(l)); // quotes still to be found
    await writeFile(at('n.html'), page(lines));
    await writeFile(at('n.txt'), plain(lines));
    await run('/usr/bin/textutil', ['-convert', 'rtf', '-output', at('n.rtf'), at('n.html')]);
    const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', COPY, at('n.html'), at('n.rtf'), at('n.txt'), process.env.JOT_PASTEBOARD || '']);
    if (stdout.trim() !== 'true') throw new Error('the clipboard did not take the note');
    return { said: 'note copied; paste it anywhere' };
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
}

/** A path in Downloads that no file has yet */
async function freePath(name, ext, out = process.env.JOT_PDF || join(homedir(), 'Downloads')) {
  await mkdir(out, { recursive: true });
  name = name.replace(/[/:\\]/g, '-').slice(0, 80).trim() || 'note';
  let file = join(out, name + ext);
  for (let n = 2; await access(file).then(() => 1, () => 0); n++) file = join(out, `${name} ${n}${ext}`);
  return file;
}
const saved = (file) => ({ said: 'saved ' + file.replace(homedir(), '~'), reveal: file });

/** One HTML page of all the notes, a line between them. A note without a heading gets its file name */
export function webPage(list, name) {
  const bodies = list.map(({ lines, title }) => {
    lines = lines.filter((l) => !FIND.test(l));
    const named = !title || /^\d{4}-\d\d-\d\d-\d{6}$/.test(title) || lines.some((l) => /^#\s/.test(l) || l.trim().toLowerCase() === title.toLowerCase());
    return /<body[^>]*>\n([^]*)\n<\/body>/.exec(page(named ? lines : ['# ' + title, '', ...lines]))[1];
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escHtml(name)}</title><style>sup{line-height:0}hr{margin:2em 0}</style></head>
<body style="font-family:Georgia,serif;font-size:16px;line-height:1.4;color:#000;background:#fff;max-width:44em;margin:2em auto;padding:0 1.5em">
${bodies.join('\n<hr>\n')}
</body></html>
`;
}
/** list: [{lines, title}]; saved in Downloads under `name`, never over another file */
export async function html(list, name) {
  const file = await freePath(name, '.html');
  await writeFile(file, webPage(list, name), { flag: 'wx' });
  return saved(file);
}

/** The same for a PDF; `download` returns its bytes instead */
export async function pdf(list, name, options, download = false) {
  let chrome;
  for (const c of CHROME) if (!chrome && await access(c).then(() => 1, () => 0)) chrome = c;
  if (!chrome) throw new Error('making a PDF needs Chrome, Edge or Brave');
  const dir = await mkdtemp(join(tmpdir(), 'jot-'));
  const at = (f) => join(dir, f);
  try {
    await writeFile(at('n.html'), await printPage(list, options));
    const file = await freePath(name, '.pdf', download ? dir : undefined);
    await run(chrome, ['--headless', '--no-first-run', `--user-data-dir=${at('chrome')}`, '--no-pdf-header-footer', `--print-to-pdf=${file}`, 'file://' + at('n.html')], { timeout: 60000 });
    if (download) return await readFile(file);
    await access(file);
    return saved(file);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
}
