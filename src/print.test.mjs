import test from 'node:test';
import assert from 'node:assert/strict';
import { article, toPrint } from '../print.mjs';
import { noteRefs, rangesOf, setLoader } from './bible.js';
import { groupVolumes, readFind } from '../volumes.mjs';
import { render } from './render.js';

setLoader(async (path) => ({ ok: path === 'rcv.txt', text: async () => '', json: async () => ({}) }));
const NOTE = `# God in Romans
Message Two (© 2026 Someone)
Speaker: Sam Carter
Scripture Reading: Rom. 1:1

I. Romans reveals¹ God:
Note 1: mine
Find: wrath / lee
    A. Seen—1:19-20.
    > a quote`.split('\n');

test('the printed page: heading, points, notes, nothing still to be found', async () => {
  const html = await article(NOTE, 'x');
  assert.match(html, /<header><p>Message Two<\/p><h1>God in Romans<\/h1><p>Scripture Reading: Rom\.\u00a01:1<\/p><p class="meta">Speaker: Sam Carter/);
  assert.match(html, /<p class="pt main" style="--in:40pt"><span class="mk">I\.<\/span>/);
  assert.match(html, /mine/); assert.match(html, /a quote/); assert.match(html, /© 2026 Someone<\/p><\/article>$/);
  assert.doesNotMatch(html, /wrath|cm-ref/);
  const bare = await article(NOTE, 'x', { notes: false });
  assert.doesNotMatch(bare, /mine|a quote|Sam Carter|<sup>/);
});

test('verses written out: not "cf.", not the one a point quotes, whole ranges before a colon', () => {
  const of = (l) => toPrint(l, noteRefs([l])[0]).map((x) => x.range.join('-'));
  assert.deepEqual(of('A. God blessed us—Eph. 1:3-6:'), ['1003-1006']);
  assert.deepEqual(of('B. “The wrath of God”—Rom. 1:18; 2:2-3, 16; cf. John 3:16; Acts 1:1.'), ['2002-2003', '2016-2016']);
  assert.deepEqual(rangesOf(noteRefs(['see 2 John 9: so'])[0][0]), [[1009, 1009]]);
});

test('Find: lines', () => {
  const list = groupVolumes([{ title: 'Basis, The (Witness Lee)', sec_name: 'a', source_root: 'WL58-01-02' }, { title: 'Life-Study of Romans', sec_name: 'b', source_root: 'LSROM' }]);
  const f = (t) => { const r = readFind(list, t); return [r.q, r.who, r.picked.map((v) => v.name).join('+')]; };
  assert.deepEqual(f('either/or love'), ['either/or love', '', '']);
  assert.deepEqual(f('love / lee, romans'), ['love', 'lee', 'Life-Study of Romans']);
  assert.deepEqual(f('love / lee; CWWL, 1958, vol. 1'), ['love', 'lee', 'CWWL, 1958, vol. 1']);
  assert.throws(() => f('love / zzz'), /no volume/);
  assert.equal(render(['Find: Eph. 1:3 & love'])[0].cls, 'find');
});

test('a left-margin note affects one paragraph and hides its marker in exports', async () => {
  const lines = ['I. Main', 'A. Point', 'Before', '  < At the margin', 'After'];
  const blocks = render(lines);
  assert.deepEqual(blocks.slice(2).map(b => b.indent), [2, 0, 2]);
  assert.equal(blocks[3].html, 'At the margin');
  assert.match(await article(lines, 'Title'), /class="note top"[^>]*>At the margin<\/p>/);
  const { plain } = await import('../share.mjs');
  assert.match(plain(lines), /\nAt the margin\n   After/);
  assert.equal(render(['```', '< literal', '```'])[1].html, '&lt; literal');
});

test('an HTML file holds every note, names the untitled ones and leaves out Find lines', async () => {
  const { webPage } = await import('../share.mjs');
  const out = webPage([{ lines: ['# Grace', 'I. One', 'Find: a quote'], title: 'grace' }, { lines: ['I. Two <b>'], title: 'faith' }, { lines: ['I. Three'], title: '2026-01-02-030405' }], 'A & B');
  assert.match(out, /<title>A &amp; B<\/title>/);
  assert.equal(out.match(/<hr>/g).length, 2);
  assert.match(out, /font-weight:bold">faith<\/summary>/);
  assert.match(out, /Two &lt;b&gt;/);
  assert.doesNotMatch(out, /Find:|a quote|>grace<|2026-01-02/);
});

test('points with something under them open and close in the HTML file', async () => {
  const { webPage } = await import('../share.mjs');
  const one = webPage([{ lines: ['# T', 'I. One', '    A. Sub', '        a note', '    B. Bare', 'II. Two', 'Speaker: Al', 'words'], title: 't' }], 'T');
  assert.deepEqual([...one.matchAll(/<summary[^>]*>(.*?)<\/summary>/g)].map((m) => m[1].replace(/<[^>]+>|&nbsp;/g, '').trim()), ['I. One', 'A. Sub']);
  assert.match(one, /<\/details>\n<p[^>]*>B\.&nbsp; Bare<\/p>\n<\/details>\n<p[^>]*>II\./);
  const two = webPage([{ lines: ['# T', 'I. One'] }, { lines: ['## 1/2/2027', 'Q1: Why?', 'Because', 'Q2: How?'] }], 'x');
  assert.equal(two.match(/<details open>/g).length, 3);
  assert.equal(two.match(/<\/details>/g).length, 3);
});

test('notes, speaker and hymns can be hidden, the scripture reading cannot', async () => {
  const { webPage, page } = await import('../share.mjs');
  const lines = ['# T', 'Speaker: Al', 'Hymn: 1 x', 'Scripture Reading: Eph. 1:3', 'I. One', 'a note', 'Scripture Reading: Rom. 8:1', '    A. Sub'];
  const out = webPage([{ lines }], 'T');
  assert.match(out, /<p class="n"[^>]*>a note/);
  assert.match(out, /<p class="t"[^>]*>Speaker: Al/);
  assert.match(out, /<p class="t"[^>]*>Hymn: 1/);
  assert.match(out, /<p style[^>]*>Scripture Reading: Eph/);
  const intro = webPage([{ lines: ['# T', '12/23/2026', 'Opening words', '> a verse', '', 'I. One'] }], 'T');
  for (const t of ['12/23/2026', 'Opening words', 'a verse']) assert.match(intro, new RegExp(`<p class="t"[^>]*>${t}`));
  // without an outline there is nothing to leave
  assert.doesNotMatch(webPage([{ lines: ['# T', 'Only words'] }], 'T'), /<p class="t"/);
  assert.match(out, /<p class="s"[^>]*>Scripture Reading: Rom/);
  assert.match(out, /<p class="i" tabindex="-1"[^>]*>A\./);
  new Function(/<script>([^]*)<\/script>/.exec(out)[1]); // it parses
  assert.doesNotMatch(page(lines), /class="[inst]"|tabindex/);
});

test('who took the notes stands at the top, unless only the outline is printed or the note says it', async () => {
  assert.match(await article(NOTE, 'x', { by: 'Ann & Bo' }), /<p class="meta">Notes by Ann &amp; Bo<\/p><\/header>/);
  assert.doesNotMatch(await article(NOTE, 'x', { by: 'Ann', notes: false }), /Ann/);
  const own = await article(['# T', 'Notes by: Sam', '', 'I. One'], 'x', { by: 'Ann' });
  assert.match(own, /<p class="meta">Notes by: Sam/); assert.doesNotMatch(own, /Ann/);
  assert.match(await article(['some text'], '', { by: 'Ann' }), /<header>.*Notes by Ann/);
});

test('a numbered note begins where other notes do, and has no space at its end that would not show', () => {
  const [, note, fn] = render(['I. One¹', '    a note', '    Note 1: mine ']);
  assert.equal(fn.indent, note.indent);
  assert.match(fn.html, /mine$/);
});
