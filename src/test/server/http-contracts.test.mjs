import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { httpFixture } from '#test/server/support/http.mjs';
import { roleId } from '#test/server/support/animals.mjs';

test('G19/G20/G21 HTTP four views: hidden targets and private coin caps; changed fact needs new review', async t => {
  const s = sourceScenario('flamingo', 'native');
  const q = declare(s, { targetId: s.id(3) });
  const h = await httpFixture(t, s);
  const judgeView = await h.view(s.judge), ownView = await h.view(s.players[0]);
  const otherView = await h.view(s.players[2]), spectatorView = await h.view();
  assert.equal(judgeView.current.skills.find(x => x.id === q.id).payload.targetId, s.id(3));
  assert.equal(ownView.current.skills.find(x => x.id === q.id).payload.targetId, s.id(3));
  for (const view of [otherView, spectatorView]) {
    assert.equal(view.current.skills.find(x => x.id === q.id)?.payload, undefined);
    assert.equal(view.current.god.borrowedRoleId, undefined);
    assert.equal(view.judgeSessionToken, undefined);
    assert.ok(view.players.every(p => !p.sessionToken));
  }
  assert.equal((await h.act('start_game')).status, 200);
  for (const [index, seat] of [1, 3, 2, 0, 4, 5, 6, 7].entries()) {
    assert.equal((await h.act('rank', { rank: index + 1, playerId: s.id(seat) })).status, 200);
    if (index) assert.equal((await h.act('set_elimination_round', { playerId: s.id(seat), gameRound: 20 })).status, 200);
  }
  assert.equal((await h.act('finish_game')).status, 200);
  for (const [seat, coinCap] of [[0, 18], [1, 99]]) assert.equal((await h.act('report_achievement', { playerId: s.id(seat), coinCap })).status, 200);
  assert.equal((await h.view(s.judge)).current.achievementReports.length, 2);
  assert.deepEqual((await h.view(s.players[0])).current.achievementReports.map(r => r.coinCap), [18]);
  assert.deepEqual((await h.view(s.players[2])).current.achievementReports, []);
  assert.deepEqual((await h.view()).current.achievementReports, []);
  assert.equal((await h.act('report_achievement', { coinCap: 19 }, s.players[0])).status, 200);
  const changed = (await h.view(s.judge)).current.achievementReports.find(r => r.playerId === s.id(0));
  assert.equal(changed.status, 'pending');
  assert.equal((await h.act('resolve_achievement_report', { reportId: changed.id, reportRevision: changed.revision - 1, approved: true })).status, 409);
  assert.equal((await h.act('resolve_achievement_report', { reportId: changed.id, reportRevision: changed.revision, approved: true })).status, 200);
});

test('G22 HTTP helper judge cannot impersonate God owner to declare borrowed ability', async t => {
  const s = sourceScenario('flamingo', 'native');
  const helper = s.engine.createSession({ name: 'GuardHelper#1001', role: 'judge' });
  s.act('join_judge', {}, helper);
  const h = await httpFixture(t, s);
  const result = await h.act('request_god_skill', { payload: { gameRounds: [10, 12, 14], tribes: ['野兽'] } }, helper);
  assert.equal(result.status, 403);
});

test('G19/G16 HTTP confirmed real rooster round grants five-virtues and golden-miner achievements', async t => {
  const s = sourceScenario('rooster', 'native'); s.act('start_game');
  // Passive rooster has no skills[] row; the public judge view exposes the
  // synthetic execution root used by the postgame attestation commands.
  const q = { id: s.room.current.postgamePreparation.combatChecks
    .find(check => check.playerId === s.id(0) && check.roleId === roleId('rooster')).skillRequestId };
  s.act('record_combat', { killerId: s.id(0), victimId: s.id(7), gameRound: 10, alivePlayerIds: s.room.players.filter(p => p.id !== s.id(7)).map(p => p.id) });
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'courage', gameRound: 9, opponentId: s.id(1), selfHealth: 10, opponentHealth: 20, damage: 10 });
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7]); s.act('set_elimination_round', { playerId: s.id(7), gameRound: 10 });
  s.act('finish_game');
  // Facts guard 14: reviewing a skill does not prove the complete first-kill prefix.
  s.act('record_rule_fact', { operationId: 'G16-first-kill-prefix', kind: 'kill.coverage', key: { playerId: s.id(0), metric: 'kills', fromRound: 1, throughRound: 10 },
    value: { closed: true, complete: true, noTrigger: false } });
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: false });
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'armored_win', gameRound: 20, armor: 1 });
  s.act('report_achievement', { playerId: s.id(0), coinCap: 18 });
  s.act('prepare_settlement');
  const h = await httpFixture(t, s, { authenticated: true });
  const judgeAccount = await h.register(s.judge);
  h.server.accounts.grantTutorialAchievement(judgeAccount.id, 'judge');
  const invite = h.server.accounts.createInvite(judgeAccount.id, { tier: 'ordinary' });
  await h.register(s.players[0], invite.code);
  const profile = async () => (await h.request('/api/auth/me', { actor: s.players[0] })).data.account;
  assert.ok(!(await profile()).achievements.some(a => a.id === 'true_five_virtues_rooster'));
  // 阶段08 TODO：server.mjs 目前仍用旧 TournamentEngine，它在局后动作时才物化被动
  // 雄鸡的 skills[] 行。这里先触发一次旧引擎动作，再按旧技能行补交局后核对与夺冠
  // 护甲；阶段08切新引擎后改回统一引擎并删除这三步，断言不变。
  assert.equal((await h.act('adjust', { playerId: s.id(0), value: 0 })).status, 200);
  const legacyRooster = (await h.view(s.judge)).current.skills.find(skill => skill.roleId === roleId('rooster') && skill.automatic);
  assert.ok(legacyRooster);
  assert.equal((await h.act('submit_postgame_combat_check', { skillRequestId: legacyRooster.id, noTrigger: false })).status, 200);
  assert.equal((await h.act('record_skill_battle', { skillRequestId: legacyRooster.id, metric: 'armored_win', gameRound: 20, armor: 1 })).status, 200);
  assert.equal((await h.act('confirm_settlement')).status, 200);
  const achievements = (await profile()).achievements.map(a => a.id);
  assert.ok(achievements.includes('true_five_virtues_rooster'));
  assert.ok(achievements.includes('golden_miner'));
});
