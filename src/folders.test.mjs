import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const top = await mkdtemp(join(tmpdir(), 'jot-folders-')), away = await mkdtemp(join(tmpdir(), 'jot-away-'));
process.env.JOT_NOTES = top;
const { dirs, makeDir, moveDir, removeDir } = await import('../trash.mjs');
test.after(() => Promise.all([top, away].map((d) => rm(d, { recursive: true, force: true }))));
const there = (p) => access(join(top, p)).then(() => true, () => false);

test('folders are made with the ones they are in, inside the notes folder only', async () => {
  await makeDir('campus/fall'); await makeDir('campus/fall');
  assert.deepEqual((await dirs()).sort(), ['campus', 'campus/fall']);
  await symlink(away, join(top, 'link'));
  for (const bad of ['../x', '.git/x', 'link/x', '']) await assert.rejects(makeDir(bad));
});

test('a folder moves with all that is in it, and never over another', async () => {
  await writeFile(join(top, 'campus/fall/01.md'), 'one'); await writeFile(join(top, 'campus/fall/plan.pdf'), 'x');
  await makeDir('other');
  await assert.rejects(moveDir('campus', 'other'), /already a folder/);
  await assert.rejects(moveDir('campus', 'campus/fall/x'));
  await assert.rejects(moveDir('campus', '../campus'));
  assert.equal(await moveDir('nowhere', 'x'), false);
  assert.equal(await moveDir('campus/fall', 'talks/2026'), true);
  assert.equal(await readFile(join(top, 'talks/2026/01.md'), 'utf8'), 'one');
  assert.ok(await there('talks/2026/plan.pdf') && !await there('campus/fall'));
  await moveDir('talks', 'Talks');
  assert.ok((await dirs()).includes('Talks/2026'));
});

test('a folder with a note open in Vim, or with other files, stays', async () => {
  await writeFile(join(top, 'Talks/2026/.01.md.swp'), '');
  await assert.rejects(moveDir('Talks', 'x'), /open in Vim/);
  await assert.rejects(removeDir('Talks/2026'), /not empty/);
  await removeDir('campus');
  assert.ok(!await there('campus'));
});
