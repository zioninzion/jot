#!/usr/bin/env node
// Downloads the list of publications that ministrybooks.org's advanced search can be limited
// to (titles only, two requests) into data/volumes.json. Run `npm run volumes`.
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { groupVolumes } from '../volumes.mjs';

async function titles(pubs) {
  const res = await fetch(`https://www.ministrybooks.org/search/utils/search_ajax_book_titles.php?pubs=${pubs}&year_start=1922&year_end=1997`);
  if (!res.ok) throw new Error(`ministrybooks.org answered ${res.status}`);
  return res.json().catch(() => []);
}
const books = await titles('all'), highPeak = await titles('HP');
if (!(books.length > 500 && highPeak.length)) throw new Error('ministrybooks.org sent something unexpected; nothing was changed');
const list = groupVolumes(books, highPeak);
const dir = fileURLToPath(new URL('../data/', import.meta.url));
await mkdir(dir, { recursive: true });
await writeFile(dir + 'volumes.json.new', JSON.stringify(list));
await rename(dir + 'volumes.json.new', dir + 'volumes.json');
console.log(`${list.filter((v) => v.kind === 'volume').length} volumes, ${list.filter((v) => v.kind === 'book').length} books`);
