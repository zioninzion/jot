// The parts of `jot setup` that do not ask anything (bin/setup.mjs asks).
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';

/** A path as typed, pasted or dragged into Terminal: quotes, "\ " and ~ */
export function cleanPath(typed) {
  let p = typed.trim();
  if (!p) return '';
  if (/^(['"]).*\1$/.test(p)) p = p.slice(1, -1);
  else p = p.replace(/\\(.)/g, '$1');
  return resolve(p.replace(/^~(?=\/|$)/, homedir()));
}

/** The same path with ~ for the home folder, as local.json keeps it */
export const tidy = (p) => (p.startsWith(homedir() + sep) ? '~' + p.slice(homedir().length) : p);

/** What is wrong with a Bible text file, or '' */
export async function bibleProblem(path) {
  const text = await readFile(path, 'utf8').catch(() => null);
  if (text === null) return 'that file cannot be read';
  const verses = text.split('\n').filter((l) => /^\S.*?\s\d+:\d+\s+\S/.test(l)).length;
  return verses ? '' : 'it needs one verse on each line, like "Gen. 1:1 In the beginning..."';
}

/** What is wrong with a footnotes folder, or '' */
export async function notesProblem(path) {
  const names = await readdir(path).catch(() => null);
  if (!names) return 'that folder cannot be read';
  return names.some((n) => /^[1-3]?[A-Z][A-Za-z]{1,2}N\.htm$/.test(n)) ? '' : 'it needs files named GenN.htm to RevN.htm';
}

/** Copies .txt and .md files (a file, or a folder with everything in it) into the quote folder.
 *  jot searches only the top of that folder, so subfolders become part of the name. Files
 *  that are already there are kept. */
export async function addBooks(from, quotes) {
  const found = (await stat(from)).isDirectory()
    ? (await readdir(from, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))
    : [from];
  const root = found[0] === from ? dirname(from) : from, done = { added: 0, kept: 0 };
  await mkdir(quotes, { recursive: true });
  for (const file of found.sort()) {
    const parts = relative(root, file).split(sep);
    if (!/^\.(txt|md)$/i.test(extname(file)) || parts.some((p) => p.startsWith('.') || p === 'node_modules')) continue;
    const name = [...parts.slice(0, -1), basename(file)].join(', ');
    try { await copyFile(file, join(quotes, name), constants.COPYFILE_EXCL); done.added++; }
    catch (e) { if (e.code !== 'EEXIST') throw e; done.kept++; }
  }
  return done;
}
