#!/usr/bin/env node
// jot setup           install and build jot, and add your own library, one question at a time
// jot setup --check   only show what is there
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { login, setLogin } from '../web-verses.mjs';
import { addBooks, bibleProblem, cleanPath, notesProblem, tidy } from '../setup.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), at = (...p) => join(root, ...p);
const quotes = process.env.JOT_QUOTES || join(homedir(), 'jot-quotes');
const readJson = (f) => readFile(f, 'utf8').then(JSON.parse, (e) => { if (e.code === 'ENOENT') return null; throw new Error(`${f}: ${e.message}`); });
const say = (t = '') => console.log(t);

async function status() {
  const songs = await readJson(at('data/songs.json')), volumes = await readJson(at('data/volumes.json'));
  const notes = (await readdir(at('dist/notes')).catch(() => [])).length;
  const books = (await readdir(quotes).catch(() => [])).filter((f) => /\.(txt|md)$/i.test(f)).length;
  const row = (ok, name, yes, no) => say(`  ${ok ? '✓' : '·'} ${name.padEnd(15)}${ok ? yes : no}`);
  say('\nYour library');
  row(existsSync(at('dist/index.html')), 'jot', 'built', 'not built yet: jot setup');
  row(existsSync(at('dist/rcv.txt')), 'Bible text', 'on this computer, works offline', 'from the web (King James Version)');
  row(notes, 'Footnotes', `${notes} books of the Bible`, 'none');
  row(songs, 'Hymns', `${songs?.length} songs`, 'none');
  row(volumes, 'Volume list', `${volumes?.length} titles to search on ministrybooks.org`, 'none');
  row(books, 'Quotes, books', `${books} ${books === 1 ? 'file' : 'files'} in ${tidy(quotes)}`, `none in ${tidy(quotes)}`);
}

if (process.argv.includes('--check')) { await status(); process.exit(); }

// Lines are queued, so that answers can be piped in too; at the end of them every answer is Enter.
const rl = createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
async function ask(question) {
  process.stdout.write(question + ' ');
  const { value, done } = await lines.next();
  if (done) say();
  return (value || '').trim();
}
const yes = async (question, usual) => { const a = await ask(`${question} ${usual ? '[Y/n]' : '[y/N]'}`); return a ? /^y/i.test(a) : usual; };
/** Asks until the path is good or the answer is empty */
async function path(question, problem) {
  for (;;) {
    const p = cleanPath(await ask(question));
    if (!p) return '';
    const wrong = await problem(p);
    if (!wrong) return p;
    say(`  Not used: ${wrong}. Try again, or press Enter to skip.`);
  }
}
const npm = (...args) => spawnSync('npm', ['--no-update-notifier', ...args], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] }).status === 0;
const problems = [];

try {
  say('This sets up jot and your own library. Press Enter to take the answer in capitals, or to skip.');
  if (!existsSync(at('node_modules/vite'))) {
    say('\nInstalling what jot needs…');
    if (!npm('install', '--no-fund', '--no-audit')) throw new Error('npm install did not work; its message is above');
  }

  say('\n1. Hymns, from songbase.life. Many are copyrighted: they are for your own use.');
  if (await yes(existsSync(at('data/songs.json')) ? '   You have them. Download them again?' : '   Download them?', !existsSync(at('data/songs.json')))) {
    if (!npm('run', '--silent', 'songs')) problems.push('The hymns were not downloaded. Try later: npm run songs && npm run build');
  }

  say('\n2. The list of ministry volumes, to choose where to search on ministrybooks.org (titles only).');
  if (await yes(existsSync(at('data/volumes.json')) ? '   You have it. Download it again?' : '   Download it?', !existsSync(at('data/volumes.json')))) {
    if (!npm('run', '--silent', 'volumes')) problems.push('The volume list was not downloaded. Try later: npm run volumes');
  }

  const local = (await readJson(at('local.json'))) || {}, before = JSON.stringify(local);
  say('\n3. Bible text. If you have the Recovery Version as a text file, jot can use it offline.');
  if (local.rcv) say(`   Now: ${local.rcv}`);
  const bible = await path('   Drag the file here, or press Enter to skip:', bibleProblem);
  if (bible) local.rcv = tidy(bible);
  if (local.rcv) {
    if (local.footnotes) say(`   Footnotes now: ${local.footnotes}`);
    const notes = await path('   A folder with its footnotes (GenN.htm to RevN.htm), or Enter to skip:', notesProblem);
    if (notes) local.footnotes = tidy(notes);
  }
  if (!local.rcv && !process.env.JOT_RCV) {
    const had = await login();
    say('   Without it, Recovery Version verses can come from api.lsm.org, with a free app id and token from there.');
    const id = await ask(had.id ? '   You have a login. Enter keeps it; another app id:' : '   App id, or press Enter to skip:');
    const token = id && await ask('   Token:');
    if (id && token) await setLogin({ id, token });
    else if (id) say('  Not used: it needs the token too.');
  }
  if (JSON.stringify(local) !== before) {
    await writeFile(at('local.json.new'), JSON.stringify(local, null, 2) + '\n');
    await rename(at('local.json.new'), at('local.json'));
  }

  say(`\n4. Books and quotes you own, as .txt or .md. They are copied to ${tidy(quotes)}, where jot searches.`);
  await mkdir(quotes, { recursive: true });
  for (let more = ''; ; more = 'another ') {
    const from = await path(`   Drag ${more || 'a '}file or folder here, or press Enter to go on:`, async (p) => (existsSync(p) ? '' : 'nothing is there'));
    if (!from) break;
    const { added, kept } = await addBooks(from, quotes);
    say(`   ${added} added${kept ? `, ${kept} already there and left alone` : ''}`);
  }

  say('\nBuilding…');
  if (!npm('run', '--silent', 'build', '--', '--logLevel', 'error')) throw new Error('the build did not work; its message is above');
  await status();
  if (problems.length) say('\n' + problems.join('\n'));
  if (!existsSync(at('dist/rcv.txt'))) say('\nFor Recovery Version verses in the web app (npm start), enter the app id and token\nfrom api.lsm.org in :settings. The Mac app, PDFs and the phone use the login given here.');
  say('\nThe text of others stays on this computer: do not share dist/, data/ or local.json.');
  say('Try it:   npm start    opens jot in your browser, which keeps those notes');
  say('Keep it:  bin/jot app  on a Mac, uses your own Vim and saves notes as files in ~/jot-notes, with backups');
  say('The two do not share notes, so on a Mac, move to bin/jot app before you have many.');
  say('Learn:    type  :tutorial  in the web app, or choose Help → Jot Tutorial in the Mac app (bin/jot app).');
} catch (e) {
  console.error(`jot: ${e.message}`);
  process.exitCode = 1;
}
rl.close();
