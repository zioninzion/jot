// Local Recovery Version sources. The build copies both into dist/, which is gitignored,
// so the copyrighted text stays out of the repo.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { local } from './local.mjs';

// One "Gen. 1:1 In the beginning..." line per verse.
const RCV = local('rcv', 'JOT_RCV');
// Folder holding GenN.htm ... RevN.htm.
const NOTES = local('footnotes', 'JOT_NOTES_HTML');

// File codes in the order of BOOKS in src/bible.js
const CODES = ('Gen Exo Lev Num Deu Jos Jdg Rut 1Sa 2Sa 1Ki 2Ki 1Ch 2Ch Ezr Neh Est Job Psa Prv Ecc SoS Isa Jer Lam '
  + 'Ezk Dan Hos Joe Amo Oba Jon Mic Nah Hab Zep Hag Zec Mal Mat Mrk Luk Joh Act Rom 1Co 2Co Gal Eph Phi Col 1Th 2Th '
  + '1Ti 2Ti Tit Phm Heb Jam 1Pe 2Pe 1Jo 2Jo 3Jo Jud Rev').split(' ');

const ENT = { nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', eacute: 'é', amp: '&', lt: '<', gt: '>', quot: '"' };
const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&(\w+);/g, (m, e) => ENT[e] ?? m).replace(/\s+/g, ' ').trim();

const ENTRY = /^<b><a href=\w+\.htm#v(?:(\d+)_)?(\d+|Title)><u>[^<]*<s>(\d+|\*+)?[a-z]*<\/s><\/u><\/a>(.*?)<\/b>(.*)$/s;

/** Footnotes of one book: {"1:7": [[mark, word, [paragraph, ...]], ...]}. Psalm titles are verse 0.
 *  Entries with only a letter are cross-references and are left out. */
export function parseNotes(html) {
  const out = {};
  for (const [, p] of html.matchAll(/<p>(.*?)<\/p>/gs)) {
    const m = ENTRY.exec(p);
    if (!m || !m[3]) continue;
    // before the first <br> are cross-references; "[ par. 1 2 ]" is a jump menu
    const paras = m[5].split('<br>').slice(1)
      .filter((s) => !s.includes('<b>par.</b>'))
      .map((s) => plain(s.replace(/^\s*<b><a name=.*?<\/b>/s, '')))
      .filter(Boolean);
    if (!paras.length) continue;
    (out[`${m[1] || 1}:${m[2] === 'Title' ? 0 : m[2]}`] ||= []).push([m[3], plain(m[4]), paras]);
  }
  return out;
}

/** Everything to serve, as {path: contents} */
export async function rcvFiles(warn) {
  const files = {};
  if (!RCV) { warn('no Recovery Version text in local.json; verses will come from the web'); return files; }
  try { files['rcv.txt'] = await readFile(RCV); }
  catch (e) { warn(`Recovery Version text not included (${e.message}); verses will come from the web`); return files; }
  if (!NOTES) { warn('no footnotes in local.json'); return files; }
  try {
    const have = new Set(await readdir(NOTES));
    for (const [i, code] of CODES.entries()) {
      if (!have.has(code + 'N.htm')) { warn(`no footnotes for ${code}`); continue; }
      files[`notes/${i}.json`] = JSON.stringify(parseNotes(await readFile(join(NOTES, code + 'N.htm'), 'utf8')));
    }
  } catch (e) { warn(`footnotes not included (${e.message})`); }
  return files;
}
