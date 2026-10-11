import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanBattleTag, isBattleTag, requireBattleTag } from '../../lib/battletag.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';

test('BattleTag accepts trimmed Unicode names and requires a single hash with ASCII digits', () => {
  for (const name of ['A#1', '小鹿#5558', '名字 内含空格#0001', '🦚孔雀#123']) assert.equal(cleanBattleTag(` ${name} `), name);
  assert.equal(cleanBattleTag(`${'鹿'.repeat(22)}#1`).length, 24);
  for (const name of ['', '小鹿', '#123', ' #123', '小鹿#', '小鹿#12x', '小鹿##123', '小鹿#１２３', '小鹿 #123', '小\n鹿#123', '小\u200B鹿#123', `${'鹿'.repeat(23)}#1`, null, 123]) {
    assert.equal(isBattleTag(name), false, String(name));
    assert.throws(() => cleanBattleTag(name), error => error.status === 400 && error.code === 'BATTLETAG_INVALID');
  }
  assert.throws(() => requireBattleTag({ name: '旧昵称' }), error => error.status === 428 && error.code === 'BATTLETAG_REQUIRED');
  assert.equal(requireBattleTag({ name: '小鹿#5558' }).name, '小鹿#5558');
});

test('identity correction preserves tokens, roles, judge authority and all round IDs', () => {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '旧裁判', role: 'judge' });
  const secondTab = engine.createSession({ name: '旧裁判', role: 'player' });
  const room = engine.createRoom(judge.token, { title: '身份补全' });
  const godId = room.god.id;
  const before = engine.serialize();
  const updated = engine.updateSessionIdentity(judge.token, { name: '新裁判#123' });
  assert.deepEqual(updated.session, { token: judge.token, name: '新裁判#123', role: 'judge', requiresBattleTag: false });
  assert.equal(engine.session(secondTab.token).name, '新裁判#123');
  assert.equal(engine.session(secondTab.token).role, 'player');
  assert.equal(engine.rooms[room.id].god.id, godId);
  assert.equal(engine.rooms[room.id].judgeSessionToken, before.rooms[room.id].judgeSessionToken);
  assert.equal(engine.isJudge(engine.rooms[room.id], engine.session(judge.token)), true);
  assert.deepEqual(engine.rooms[room.id].current, before.rooms[room.id].current);
  assert.deepEqual(engine.rooms[room.id].totals, before.rooms[room.id].totals);
});

test('identity collision in any room leaves all memberships and sessions unchanged', () => {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '旧裁判', role: 'judge' });
  const player = engine.createSession({ name: '已登记#123', role: 'player' });
  const first = engine.createRoom(judge.token, { title: '第一个' });
  const second = engine.createRoom(judge.token, { title: '第二个' });
  engine.action(second.id, player.token, { type: 'join', seat: 1, revision: second.revision });
  const before = engine.serialize();
  assert.throws(() => engine.updateSessionIdentity(judge.token, { name: player.name }), error => error.status === 409);
  assert.deepEqual(engine.serialize(), before);
  assert.equal(engine.rooms[first.id].judgeName, '旧裁判');
});

test('finished room judge authority survives correction without rewriting settled rounds', () => {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '旧裁判', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: '可重启加赛' });
  const savedRoom = engine.rooms[room.id];
  savedRoom.phase = 'finished';
  savedRoom.rounds = [{ roundNumber: 1, godResult: { judgeName: '旧裁判', finalScore: 2 }, results: [] }];
  const history = structuredClone(savedRoom.rounds);
  engine.updateSessionIdentity(judge.token, { name: '旧裁判#123' });
  assert.equal(engine.isJudge(engine.rooms[room.id], engine.session(judge.token)), true);
  assert.deepEqual(engine.rooms[room.id].rounds, history);
});
