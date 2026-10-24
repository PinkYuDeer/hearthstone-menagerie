import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { validateSkillRequest, applySkill, calcSettlement, ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

function game() {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '联动裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '小鹿联动条件验证', plannedRounds: 1 });
  const action = (actor, type, payload = {}) => {
    room = engine.action(room.id, actor.token, { ...payload, type, revision: room.revision });
    return room;
  };
  for (const [index, player] of players.entries()) action(player, 'join', { seat: index + 1 });
  return { engine, judge, players, action, get room() { return room; }, get ids() { return room.players.map(player => player.id); } };
}

function pregame(g, bannedRoles = [9, 10, 11, 12, 13, 14, 15, 16]) {
  g.action(g.judge, 'begin_ban');
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId, roles: [bannedRoles[index]] });
  g.action(g.judge, 'advance');
  g.action(g.judge, 'draw');
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
}

function approve(g, playerId, payload, god = false) {
  const actor = god ? g.judge : g.players[g.ids.indexOf(playerId)];
  g.action(actor, god ? 'request_god_skill' : 'request_skill', { payload });
  const requestId = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'resolve_skill', { requestId, approved: true });
  return g.room.current.skills.find(request => request.id === requestId);
}

function placements(g, sourceId, sourceRank, lastId) {
  const rankings = g.ids.filter(id => id !== sourceId && id !== lastId);
  rankings.splice(sourceRank - 1, 0, sourceId);
  if (lastId) rankings.push(lastId);
  return rankings;
}

function finish(g, rankings) {
  for (const [index, playerId] of rankings.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId });
  for (const playerId of g.room.current.timingMissingPlayerIds) g.action(g.judge, 'set_elimination_round', { playerId, gameRound: 20 - rankings.indexOf(playerId) });
  g.action(g.judge, 'finish_game');
}

function settle(g) {
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'finished');
  return g.room.rounds[0];
}

for (const actorType of ['小鹿', '鹦鹉', '上帝']) {
  for (const sourceRank of [8, 4]) {
    test(`${actorType}联动的真实结算：技能主体最终第 ${sourceRank} 名`, () => {
      const g = game();
      if (actorType === '上帝') {
        const banned = [1, 2, 3, 5, 6, 7, 8, 9];
        const available = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(id => id !== 1 && id !== 14 && !banned.includes(id));
        // Keep the native panda as the winner fixture and leave deer unused,
        // independently of additional animals at the end of the role pool.
        const shuffle = g.engine.shuffle.bind(g.engine);
        g.engine.shuffle = values => values.length === available.length ? [20, ...values.filter(role => ![20, 4, 15].includes(role)), 15, 4] : shuffle(values);
        pregame(g, banned);
        assert.equal(g.room.current.picks[g.ids[0]], 20);
        assert.equal(Object.values(g.room.current.picks).includes(4), false);
        g.action(g.judge, 'choose_god_role', { roleId: 4 });
      } else pregame(g);
      const targetId = g.ids[0];
      const sourceId = actorType === '上帝' ? g.ids[7] : g.ids.find(id => g.room.current.picks[id] === (actorType === '鹦鹉' ? 7 : 4));
      const originalDeerId = actorType === '鹦鹉' ? g.ids.find(id => g.room.current.picks[id] === 4) : undefined;
      if (actorType === '鹦鹉') approve(g, sourceId, { mode: 'copy', targetId: originalDeerId });
      const request = approve(g, sourceId, { targetId, ...(actorType === '鹦鹉' ? { mode: 'use' } : {}) }, actorType === '上帝');
      assert.equal(request.status, 'approved', 'the declaration is approved before the final rank is known');
      assert.match(request.summary, /本人不是第 8 名/);
      if (actorType === '上帝') {
        assert.equal(request.playerId, null, 'the first-game God declaration precedes host binding');
        assert.equal(request.awaitingBinding, true);
      }
      g.action(g.judge, 'start_game');
      if (actorType === '上帝') g.action(g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: g.ids });
      // A copied deer finishing eighth must not disable its non-eighth parrot.
      finish(g, placements(g, sourceId, sourceRank, actorType === '鹦鹉' && sourceRank !== 8 ? originalDeerId : undefined));
      const round = settle(g);
      const result = round.results.find(item => item.playerId === sourceId);
      assert.equal(result.rank, sourceRank);
      assert.equal(result.baseScore, sourceRank === 8 ? 1 : 5);
      const passiveDelta = actorType === '上帝' ? 1 : 0;
      assert.equal(result.skillScore, (sourceRank === 8 ? 0 : 4) + passiveDelta, 'automatic panda stays independent of deer linkage');
      assert.equal(result.finalScore, (sourceRank === 8 ? 1 : 9) + passiveDelta);
      assert.equal(g.room.totals[sourceId], result.finalScore);
      assert.equal(round.results.find(item => item.playerId === targetId).finalScore, 9 + passiveDelta, 'the native panda winner earns its own independent bonus');
      assert.equal(round.skills.find(item => item.id === request.id).status, 'approved');
      const linkageTrace = result.trace.find(item => item.requestId === request.id);
      if (sourceRank === 8) assert.match(linkageTrace.label, /第 8 名出局.*不生效.*保留自身初始/);
      else assert.match(linkageTrace.label, /采用.*初始名次积分/);
      if (actorType === '鹦鹉') assert.equal(round.skills.find(item => item.id === request.id).payload.copiedRoleId, 4);
      if (actorType === '上帝') {
        assert.equal(round.god.boundPlayerId, sourceId);
        assert.equal(round.skills.find(item => item.id === request.id).playerId, sourceId);
        assert.equal(round.godResult.finalScore, result.finalScore, 'God shares the actual host settlement');
        assert.equal(g.room.totals[g.room.god.id], result.finalScore);
        assert.equal(result.trace.find(entry => entry.requestId === request.id).actorType, 'god');
      }
      assert.deepEqual(new TournamentEngine(g.engine.serialize()).getRoom(g.room.id).rounds, g.room.rounds);
    });
  }
}

test('小鹿第8名联动无效后，其他技能与裁判调整仍独立结算', () => {
  const g = game();
  pregame(g);
  const sourceId = g.ids.find(id => g.room.current.picks[id] === 4);
  const thiefId = g.ids.find(id => g.room.current.picks[id] === 6);
  approve(g, sourceId, { targetId: g.ids[0] });
  g.action(g.judge, 'start_game');
  finish(g, placements(g, sourceId, 8));
  approve(g, thiefId, { targetId: sourceId });
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'adjust', { playerId: sourceId, value: 3, note: '独立裁判调整' });
  g.action(g.judge, 'confirm_settlement');
  const result = g.room.rounds[0].results.find(item => item.playerId === sourceId);
  assert.equal(result.baseScore, 1);
  assert.equal(result.trace.find(item => item.roleId === 4).delta, 0);
  assert.equal(result.trace.find(item => item.roleId === 6).delta, -1);
  assert.equal(result.skillScore, -1);
  assert.equal(result.adjustment, 3);
  assert.equal(result.finalScore, 3);
});

test('有效联动读取绑定目标初始名次积分，目标吃鸡免疫鼠鼠而窃取与修正独立结算', () => {
  const g = game();
  pregame(g);
  const sourceId = g.ids.find(id => g.room.current.picks[id] === 4);
  const mouseId = g.ids.find(id => g.room.current.picks[id] === 3);
  const thiefId = g.ids.find(id => g.room.current.picks[id] === 6);
  const targetId = g.ids[0];
  approve(g, sourceId, { targetId });
  approve(g, mouseId, { targetId });
  g.action(g.judge, 'start_game');
  finish(g, placements(g, sourceId, 4));
  approve(g, thiefId, { targetId });
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'adjust', { playerId: targetId, value: 2 });
  g.action(g.judge, 'confirm_settlement');
  const results = g.room.rounds[0].results;
  assert.equal(results.find(item => item.playerId === targetId).baseScore, 9);
  assert.equal(results.find(item => item.playerId === targetId).finalScore, 10);
  assert.equal(results.find(item => item.playerId === sourceId).finalScore, 9);
});

test('赛前声明不因已登记第8名而拒绝，最终排名更正会重新判定联动', () => {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}` }));
  const room = { workflowVersion: 2, phase: 'pregame', players, roundNumber: 1, rounds: [], baseScores: [90, 70, 60, 50, 40, 30, 20, 10], current: { picks: { p8: 4 }, rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {} } };
  const normalized = validateSkillRequest(room, { playerId: 'p8', payload: { targetId: 'p1' } });
  const request = { ...normalized, id: 'declaration', playerId: 'p8', status: 'approved' };
  room.current.skills.push(request);
  assert.doesNotThrow(() => applySkill(room, request));
  assert.equal(calcSettlement(room).results.find(item => item.playerId === 'p8').finalScore, 10);
  [room.current.rankings[3], room.current.rankings[7]] = [room.current.rankings[7], room.current.rankings[3]];
  const result = calcSettlement(room).results.find(item => item.playerId === 'p8');
  assert.equal(result.rank, 4);
  assert.equal(result.skillScore, 40);
  assert.equal(result.finalScore, 90);
  assert.equal(request.id, 'declaration');
  assert.equal(request.status, 'approved');
});
