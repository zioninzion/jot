#!/usr/bin/env node
// Puts two versions of a note together, keeping the changes of each (src/merge.js).
//   merge.mjs text    for Vim: {base, ours, theirs, line, ideas: is it ideas.md} on stdin; prints {text, line}, or null
//   merge.mjs notes   for bin/backup: the "sync-conflict" copies Syncthing makes when two Macs changed a note
//
// The version both came from has to be known, not guessed: with a wrong one, what one Mac wrote would look like
// something the other took out. So each Mac lists the versions it has had, from its own history, in .versions-MAC
// in the notes folder, which is synced. The newest version on all the lists, from before the copy was last typed
// in, is one that both have built on. Without one, or when both changed the same words, the copy stays; but for
// ideas.md, which then gets every idea of both. The typing log gets every run of both (typing.mjs).
import { execFile } from 'node:child_process';
import { readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { follow, gather, isIdeas, merge } from './src/merge.js';
import { NOTES, inside, isNote, put } from './trash.mjs';
import { gatherRuns } from './typing.mjs';

const COPY = /\.sync-conflict-\d{8}-\d{6}(?:-[A-Z0-9]+)?(?=\.md$)/;
const KEEP = 12, IDEAS = 300; // versions listed for each note; ideas.md changes often, and one that both Macs had must be among them
const run = promisify(execFile);
const git = async (...args) => (await run('git', args, { cwd: NOTES, maxBuffer: 1 << 28 })).stdout;

/** {path: [[version, epoch seconds], ...]} of this Mac's history, newest first */
async function history() {
  const out = {};
  let time = 0, blob = null;
  for (const part of (await git('log', '--raw', '-z', '--no-abbrev', '--no-renames', '--format=%x01%ct')).split('\0')) {
    const head = /^\s*\x01(\d+)/.exec(part), change = /:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [A-Z]\d*$/.exec(part);
    if (head) time = +head[1];
    if (change) blob = change[1];
    else if (blob && !head) {
      if (isNote(part) && !COPY.test(part) && !/^0+$/.test(blob) && (out[part] ||= []).length < (isIdeas(part) ? IDEAS : KEEP)) out[part].push([blob, time]);
      blob = null;
    }
  }
  return out;
}

async function lists() {
  const mine = `.versions-${hostname().replace(/\..*|[^a-z0-9-]/gi, '')}`, file = join(NOTES, mine);
  const own = await history(), text = JSON.stringify(own);
  if (await readFile(file, 'utf8').catch(() => '') !== text) {
    const part = join(NOTES, `.versions-${process.pid}.swx`);
    await writeFile(part, text);
    await rename(part, file);
  }
  const all = [own];
  for (const f of await readdir(NOTES)) {
    if (!/^\.versions-[a-z0-9-]+$/i.test(f) || f === mine) continue;
    const got = await readFile(join(NOTES, f), 'utf8').then(JSON.parse).catch(() => null);
    if (got) all.push(got);
  }
  return all;
}

/** The newest version that every Mac had before then, or null */
export function shared(all, path, before) {
  if (all.length < 2) return null;
  const had = all.map((l) => new Map((l[path] || []).filter(([, t]) => t < before).reverse()));
  const both = [...had[0].keys()].filter((v) => had.every((h) => h.has(v)));
  const time = (v) => Math.max(...had.map((h) => h.get(v)));
  return both.sort((a, b) => time(b) - time(a) || (a < b ? -1 : 1))[0] || null;
}

async function notes() {
  const all = await lists();
  for (const copy of await readdir(NOTES, { recursive: true })) {
    const path = copy.replace(COPY, '');
    if (path === copy || !isNote(copy) || !await inside(copy)) continue;
    try {
      const read = (p) => readFile(join(NOTES, p), 'utf8');
      const now = await read(path).catch(() => null), theirs = await read(copy);
      if (now === null) continue; // deleted or moved on one side: for a person to say
      let text = now;
      if (now !== theirs) {
        const base = shared(all, path, (await stat(join(NOTES, copy))).mtimeMs / 1000);
        text = base && merge(await git('cat-file', 'blob', base), now, theirs);
        if (typeof text !== 'string' && isIdeas(path)) text = gather(now, theirs);
        if (typeof text !== 'string') continue;
      }
      if (text !== now) {
        const part = join(dirname(join(NOTES, path)), `.merge-${process.pid}.swx`);
        await writeFile(part, text);
        if (await read(path) !== now) { await rm(part); continue; } // being typed in: next time
        await rename(part, join(NOTES, path));
      }
      await put(copy); // to the trash, for 30 days
    } catch (e) { console.error(`${copy}: ${e.message}`); }
  }
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => '') === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'text') {
    const parts = [];
    for await (const c of process.stdin) parts.push(c);
    const { base, ours, theirs, line = 0, ideas } = JSON.parse(Buffer.concat(parts).toString('utf8')), text = merge(base, ours, theirs) ?? (ideas ? gather(ours, theirs) : null);
    console.log(JSON.stringify(text === null ? null : { text, line: follow(ours, text, line) }));
  } else if (process.argv[2] === 'notes') {
    await gatherRuns().catch((e) => console.error('.typing: ' + e.message));
    await notes();
  }
  else { console.error('merge.mjs text | notes'); process.exit(1); }
}
