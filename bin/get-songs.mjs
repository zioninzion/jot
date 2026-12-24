#!/usr/bin/env node
// Downloads hymn numbers, titles and words from Songbase into data/songs.json, for the build.
// Run `npm run songs`, then `npm run build`. data/ is gitignored: many of the songs are copyrighted.
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const res = await fetch('https://songbase.life/api/v2/app_data?language=english');
if (!res.ok) throw new Error(`songbase.life answered ${res.status}`);
const { songs, books } = await res.json();
const numbers = books?.find((b) => b.slug === 'english_hymnal')?.songs;
if (!(songs?.length > 1000) || !numbers) throw new Error('songbase.life sent something unexpected; nothing was changed');
const list = songs.filter((s) => s.lang === 'english' || numbers[s.id]).map((s) => [+numbers[s.id] || 0, s.title, s.lyrics || '', s.id]);
const dir = fileURLToPath(new URL('../data/', import.meta.url));
await mkdir(dir, { recursive: true });
await writeFile(dir + 'songs.json.new', JSON.stringify(list));
await rename(dir + 'songs.json.new', dir + 'songs.json');
console.log(`${list.length} songs, ${list.filter((s) => s[0]).length} of them hymnal numbers`);
