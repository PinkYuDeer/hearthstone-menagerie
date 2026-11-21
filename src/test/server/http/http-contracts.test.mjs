import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { httpFixture } from '#test/server/support/http.mjs';


test('G19/G20/G21 HTTP four views: hidden targets and private coin caps; changed fact needs new review', async t => {
  const s = sourceScenario('flamingo', 'native');
  const q = declare(s, { targetId: s.id(3) });
  const h = await httpFixture(t, s);
  const judgeView = await h.view(s.judge), ownView = await h.view(s.players[0]);
  const otherView = await h.view(s.players[2]), spectatorView = await h.view();
  // The declared target appears only in the declaration rows of its owner and the judge.
  const target = view => JSON.stringify(view.registrations.filter(row => row.subject.useId === q.id)).includes(`"targetId":"${s.id(3)}"`);
  assert.equal(target(judgeView), true);
  assert.equal(target(ownView), true);
  for (const view of [otherView, spectatorView]) {
    assert.equal(target(view), false);
    assert.equal(view.display.symbiosis?.animalKey ?? null, null);
    assert.equal(JSON.stringify(view).includes('sessionToken'), false);
  }
  assert.equal((await h.act('start_game', { skipPregamePlayerIds: s.stored().live.preparation.waitingIds })).status, 200);
  for (const [index, seat] of [1, 3, 2, 0, 4, 5, 6, 7].entries()) {
    assert.equal((await h.act('rank', { rank: index + 1, playerId: s.id(seat) })).status, 200);
    if (index) assert.equal((await h.act('set_elimination_round', { playerId: s.id(seat), gameRound: 20 })).status, 200);
  }
  assert.equal((await h.act('finish_game')).status, 200);
  for (const [seat, coinCap] of [[0, 18], [1, 99]]) assert.equal((await h.act('report_achievement', { playerId: s.id(seat), coinCap })).status, 200);
  // A coin cap is shown only to its own player and the judge.
  const caps = view => view.registrations.filter(row => row.id.startsWith('settle:cap:') && !row.id.endsWith(':review'))
    .flatMap(row => row.values ? [row.values.coinCap] : []);
  assert.equal(caps(await h.view(s.judge)).length, 2);
  assert.deepEqual(caps(await h.view(s.players[0])), [18]);
  assert.deepEqual(caps(await h.view(s.players[2])), []);
  assert.deepEqual(caps(await h.view()), []);
  assert.equal((await h.act('report_achievement', { coinCap: 19 }, s.players[0])).status, 200);
  const judgePage = await h.view(s.judge), cap = `settle:cap:${judgePage.display.gameNumber}:${s.id(0)}`;
  assert.equal(judgePage.registrations.find(row => row.id === cap).status, 'waiting');
  const changed = judgePage.registrations.find(row => row.id === `${cap}:review`).command.payload;
  const stale = { ...changed, reportRevision: changed.reportRevision - 1, approved: true };
  assert.equal((await h.act('resolve_achievement_report', stale)).status, 409);
  assert.equal((await h.act('resolve_achievement_report', { ...changed, approved: true })).status, 200);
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
  const s = sourceScenario('rooster', 'native'); s.start();
  // Passive rooster has no skills[] row; the public judge view exposes the
  // synthetic execution root used by the postgame attestation commands.
  const q = { id: s.stored().live.postgamePreparation.combatChecks
    .find(check => check.playerId === s.id(0) && check.animalKey === 'rooster').skillRequestId };
  const alivePlayerIds = s.stored().players.filter(p => p.id !== s.id(7)).map(p => p.id);
  s.act('record_combat', { killerId: s.id(0), victimId: s.id(7), gameRound: 10, alivePlayerIds });
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'courage', gameRound: 9, opponentId: s.id(1), selfHealth: 10, opponentHealth: 20, damage: 10 });
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7]); s.act('set_elimination_round', { playerId: s.id(7), gameRound: 10 });
  s.act('finish_game');
  // Facts guard 14: reviewing a skill does not prove the complete first-kill prefix.
  s.act('record_rule_fact', { operationId: 'G16-first-kill-prefix', kind: 'kill.coverage', key: { playerId: s.id(0), metric: 'kills', fromRound: 1, throughRound: 10 },
    value: { closed: true, complete: true, noTrigger: false } });
  s.act('submit_postgame_combat_check', { skillRequestId: q.id, noTrigger: false });
  s.act('record_skill_battle', { playerId: s.id(0), metric: 'armored_win', gameRound: 20, armor: 1 });
  s.act('report_achievement', { playerId: s.id(0), coinCap: 18 });
  s.prepare();
  const h = await httpFixture(t, s, { authenticated: true });
  const judgeAccount = await h.register(s.judge);
  h.server.accounts.grantTutorialAchievement(judgeAccount.id, 'judge');
  const invite = h.server.accounts.createInvite(judgeAccount.id, { tier: 'ordinary' });
  await h.register(s.players[0], invite.code);
  const profile = async () => (await h.request('/api/auth/me', { actor: s.players[0] })).data.account;
  assert.ok(!(await profile()).achievements.some(a => a.id === 'true_five_virtues_rooster'));
  assert.equal((await h.act('confirm_settlement')).status, 200);
  const achievements = (await profile()).achievements.map(a => a.id);
  assert.ok(achievements.includes('true_five_virtues_rooster'));
  assert.ok(achievements.includes('golden_miner'));
});
