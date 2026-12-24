// Hymn numbers, titles and words for the Vim picker. The build copies them into dist/hymns.json.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { local } from './local.mjs';

// Everything, from `npm run songs`
const SONGS = new URL('data/songs.json', import.meta.url);
// Titles only, to fill gaps: a folder holding the Songbase indexes, song-index.json (id, title, lang) and
// english-hymnal-index.json (song id -> hymnal number).
const DIR = local('hymns', 'JOT_HYMNS');

/** Chords, capo markings and markup out of Songbase's lyrics */
export const words = (s) => s.replace(/^(?:(\W*(?:new|original) tune)\b)?.*\bcapo ?(?:\d|five\b).*$\n?/gim, (_, tune) => (tune ? tune + '\n' : '')).replace(/\[[^\]\n]*\]/g, '').replace(/^#+\s*/gm, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

/** {'hymns.json': [[number or 0, title, words, Songbase id], ...]}: the hymnal in order, then other English songs */
export async function hymnFiles(warn) {
  try {
    let list = JSON.parse(await readFile(SONGS, 'utf8').catch(() => 'null'));
    if (!list) warn('no hymn words; run `npm run songs` first to include them');
    if (!list && !DIR) return {};
    if (DIR) try {
      const read = async (f) => JSON.parse(await readFile(join(DIR, f), 'utf8'));
      const [songs, { songs: numbers }] = await Promise.all([read('song-index.json'), read('english-hymnal-index.json')]);
      const titles = songs.filter((s) => s.lang === 'english' || numbers[s.id]).map((s) => [+numbers[s.id] || 0, s.title, '', s.id]);
      // Songbase itself sometimes lacks a number; its title is better than nothing
      const have = new Set(list?.map((s) => s[0]));
      list = list ? list.concat(titles.filter((s) => s[0] && !have.has(s[0]))) : titles;
    } catch (e) { if (!list) throw e; }
    list = list.map(([n, title, lyrics, id]) => [n, title.replace(/\s+/g, ' ').trim(), words(lyrics), id])
      .sort((a, b) => (a[0] || 1e9) - (b[0] || 1e9) || a[1].localeCompare(b[1]));
    return { 'hymns.json': JSON.stringify(list) };
  } catch (e) { warn(`hymns not included (${e.message})`); return {}; }
}
