import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { restoreJudgeTutorial } from '../../scripts/restore-judge-tutorial.mjs';

test('verified legacy passes preview without writes, persist below threshold, and recover idempotently', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-judge-recovery-'));
  const path = join(directory, 'rooms.sqlite'), db = new DatabaseSync(path);
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });
  const accounts = new AccountStore(db), invite = accounts.bootstrapInvite();
  const user = await accounts.register({ name: '旧教程学员#12345', password: 'Test-Password-2026', inviteCode: invite.code });
  db.exec('CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL)');
  const history = { id: 'old-games', players: [{ id: 'p1', name: user.account.name }], phase: 'settlement',
    rounds: [1, 2].map(number => ({ number, confirmedAt: '2026-10-12T00:00:00Z', picks: { p1: 1 }, results: [{ playerId: 'p1', rank: 1, finalScore: 10 }] })) };
  db.prepare('INSERT INTO account_match_history VALUES(?,?)').run(history.id, JSON.stringify(history));
  // A duplicate active copy is counted once, and overrides its archive.
  db.prepare('INSERT INTO rooms VALUES(?,?)').run(history.id, JSON.stringify(history));
  const args = ['--db', path, '--name', user.account.name, '--reason', '管理核实旧版教程通过记录'];
  const run = (...extra) => restoreJudgeTutorial([...args, ...extra], { print() {} });
  const before = await readFile(path);
  const preview = await run();
  assert.equal(preview.completedPlayerRounds, 2);
  assert.equal(preview.canJudge, false);
  assert.deepEqual(await readFile(path), before);
  assert.equal(accounts.hasTutorialCompletion(user.account.id, 'judge'), false);
  const pending = await run('--apply');
  assert.equal(pending.canJudge, false);
  assert.equal(accounts.hasTutorialCompletion(user.account.id, 'judge'), true);
  const originalCompletion = db.prepare('SELECT completed_at FROM account_tutorial_completions').get().completed_at;
  const backup = new DatabaseSync(join(pending.backupDirectory, 'before.sqlite'), { readOnly: true });
  try { assert.equal(backup.prepare('SELECT count(*) AS n FROM account_tutorial_completions').get().n, 0); }
  finally { backup.close(); }
  history.rounds.push({ ...history.rounds[0], number: 3 });
  db.prepare('UPDATE rooms SET state=? WHERE id=?').run(JSON.stringify(history), history.id);
  const applied = await run('--apply');
  assert.equal(applied.completedPlayerRounds, 3);
  assert.equal(applied.canJudge, true);
  assert.equal(accounts.profile(user.account.id).canJudge, true);
  assert.equal(db.prepare('SELECT completed_at FROM account_tutorial_completions').get().completed_at, originalCompletion);
  await run('--apply');
  assert.equal(accounts.profile(user.account.id).achievements.filter(item => item.id === 'judge_tutorial').length, 1);
  assert.equal(JSON.parse(await readFile(join(applied.backupDirectory, 'recovery.json'))).reason, '管理核实旧版教程通过记录');
  await assert.rejects(restoreJudgeTutorial(['--db', path, '--name', '不存在#1234', '--reason', '测试'], { print() {} }), /未找到/);
});
