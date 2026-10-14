import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { validateSkillRequest, applySkill, calcSettlement, ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

function game() {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '互换裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '鼠鼠互换条件验证', plannedRounds: 1 });
  const action = (actor, type, payload = {}) => {
    room = engine.action(room.id, actor.token, { ...payload, type, revision: room.revision });
    return room;
  };
  for (const [index, player] of players.entries()) action(player, 'join', { seat: index + 1 });
  return { engine, judge, players, action, get room() { return room; }, get ids() { return room.players.map(player => player.id); } };
}

function pregame(g, bannedRoles = [9, 10, 11, 12, 13, 14, 15, 16], selectedRoles = [17, 2, 3, 4, 5, 6, 7, 8]) {
  g.action(g.judge, 'begin_ban');
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId, roles: [bannedRoles[index]] });
  // Control only the legal draw order so mouse/parrot score fixtures do not
  // accidentally acquire elephant bonuses when lion leaves the first pool.
  const available = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(id => !bannedRoles.includes(id) && ![1, 14].includes(id));
  assert.equal(selectedRoles.length, 8);
  assert.equal(new Set(selectedRoles).size, 8);
  assert.ok(selectedRoles.every(id => available.includes(id)));
  const desired = [...selectedRoles, ...available.filter(id => !selectedRoles.includes(id))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]);
    stream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  g.engine.randomInt = max => {
    const value = stream.shift();
    assert.ok(Number.isInteger(value) && value >= 0 && value < max, 'fixture supplies valid random draws');
    return value;
  };
  g.action(g.judge, 'advance');
  assert.equal(stream.length, 0);
  assert.deepEqual(Object.values(g.room.current.picks), selectedRoles);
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

for (const actorType of ['鼠鼠', '鹦鹉', '上帝']) {
  for (const [sourceRank, targetRank] of [[8, 1], [4, 1], [4, 8]]) {
    test(`${actorType}互换的真实结算：主体第 ${sourceRank} 名，目标第 ${targetRank} 名`, () => {
      const g = game();
      if (actorType === '上帝') {
        const banned = [1, 2, 4, 5, 6, 7, 8, 9];
        const available = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(id => !banned.includes(id) && ![1, 14].includes(id));
        // Keep the native panda as the winner fixture and leave mouse unused,
        // independently of additional animals at the end of the role pool.
        pregame(g, banned, [20, ...available.filter(role => ![20, 3, 15].includes(role))].slice(0, 8));
        assert.equal(g.room.current.picks[g.ids[0]], 20);
        assert.equal(Object.values(g.room.current.picks).includes(3), false);
        g.action(g.judge, 'choose_god_role', { roleId: 3 });
      } else pregame(g);
      const targetId = g.ids[0];
      const sourceId = actorType === '上帝' ? g.ids[7] : g.ids.find(id => g.room.current.picks[id] === (actorType === '鹦鹉' ? 7 : 3));
      const originalMouseId = actorType === '鹦鹉' ? g.ids.find(id => g.room.current.picks[id] === 3) : undefined;
      if (actorType === '鹦鹉') approve(g, sourceId, { mode: 'copy', targetId: originalMouseId });
      const request = approve(g, sourceId, { targetId, ...(actorType === '鹦鹉' ? { mode: 'use' } : {}) }, actorType === '上帝');
      assert.equal(request.status, 'approved', 'the final rank never blocks the pregame declaration');
      assert.match(request.summary, /本人不是第 8 名/);
      if (actorType === '上帝') {
        assert.equal(request.playerId, null);
        assert.equal(request.awaitingBinding, true);
      }
      g.action(g.judge, 'start_game');
      if (actorType === '上帝') g.action(g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: g.ids });
      // A copied mouse finishing eighth does not disable its non-eighth parrot.
      const lastId = targetRank === 8 ? targetId : actorType === '鹦鹉' && sourceRank !== 8 ? originalMouseId : undefined;
      finish(g, placements(g, sourceId, sourceRank, lastId));
      const round = settle(g);
      const source = round.results.find(item => item.playerId === sourceId);
      const target = round.results.find(item => item.playerId === targetId);
      const sourceBase = sourceRank === 8 ? 1 : 5;
      const targetBase = targetRank === 8 ? 1 : 9;
      const active = sourceRank !== 8 && targetRank !== 1;
      assert.equal(source.rank, sourceRank);
      assert.equal(target.rank, targetRank);
      assert.equal(source.baseScore, sourceBase);
      assert.equal(target.baseScore, targetBase);
      const sourcePassive = actorType === '上帝' ? targetRank === 1 ? 1 : -1 : 0;
      const targetPassive = actorType === '上帝' && targetRank === 1 ? 1 : 0;
      assert.equal(source.skillScore, (active ? targetBase - sourceBase : 0) + sourcePassive, 'automatic panda is independent of the mouse swap');
      assert.equal(target.skillScore, (active ? sourceBase - targetBase : 0) + targetPassive, 'inactive swap preserves base; native panda keeps its own bonus');
      assert.equal(source.finalScore, (active ? targetBase : sourceBase) + sourcePassive);
      assert.equal(target.finalScore, (active ? sourceBase : targetBase) + targetPassive);
      assert.equal(source.finalScore + target.finalScore, sourceBase + targetBase + sourcePassive + targetPassive);
      assert.equal(g.room.totals[sourceId], source.finalScore);
      assert.equal(g.room.totals[targetId], target.finalScore);
      const swapTrace = round.skillTrace.filter(item => item.requestId === request.id);
      assert.equal(swapTrace.length, 2, 'both sides of the swap have an auditable trace');
      if (!active) {
        assert.ok(swapTrace.every(item => item.delta === 0));
        assert.match(source.trace.find(item => item.requestId === request.id).label, targetRank === 1 ? /最终吃鸡，免疫绑定效果/ : /第 8 名出局/);
      }
      assert.equal(round.skills.find(item => item.id === request.id).status, 'approved');
      if (actorType === '鹦鹉') assert.equal(round.skills.find(item => item.id === request.id).payload.copiedRoleId, 3);
      if (actorType === '上帝') {
        assert.equal(round.god.boundPlayerId, sourceId);
        assert.equal(round.skills.find(item => item.id === request.id).playerId, sourceId);
        assert.equal(round.godResult.finalScore, source.finalScore);
        assert.equal(g.room.totals[g.room.god.id], source.finalScore);
        assert.ok(swapTrace.every(item => item.actorType === 'god' && item.ownerId === g.room.god.id));
      }
      assert.deepEqual(new TournamentEngine(g.engine.serialize()).getRoom(g.room.id).rounds, g.room.rounds);
    });
  }
}

test('第8名鼠鼠的整项互换无效后，双方其他技能与裁判调整仍独立结算', () => {
  const g = game();
  pregame(g);
  const sourceId = g.ids.find(id => g.room.current.picks[id] === 3);
  const thiefId = g.ids.find(id => g.room.current.picks[id] === 6);
  const targetId = g.ids[0];
  const request = approve(g, sourceId, { targetId });
  g.action(g.judge, 'start_game');
  finish(g, placements(g, sourceId, 8));
  approve(g, thiefId, { targetId: sourceId });
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'adjust', { playerId: sourceId, value: 3 });
  g.action(g.judge, 'adjust', { playerId: targetId, value: -2 });
  g.action(g.judge, 'confirm_settlement');
  const results = g.room.rounds[0].results;
  const source = results.find(item => item.playerId === sourceId);
  const target = results.find(item => item.playerId === targetId);
  assert.equal(source.baseScore, 1);
  assert.equal(source.trace.find(item => item.requestId === request.id).delta, 0);
  assert.equal(target.trace.find(item => item.requestId === request.id).delta, 0);
  assert.equal(source.skillScore, -1);
  assert.equal(source.adjustment, 3);
  assert.equal(source.finalScore, 3);
  assert.equal(target.baseScore, 9);
  assert.equal(target.skillScore, 0);
  assert.equal(target.adjustment, -2);
  assert.equal(target.finalScore, 7);
});

for (const nativeFirst of [true, false]) test(`真实赛事同目标结算与履历：${nativeFirst ? '鼠鼠' : '鹦鹉'}先获准`, () => {
  const g = game();
  pregame(g);
  const mouse = g.ids.find(id => g.room.current.picks[id] === 3);
  const parrot = g.ids.find(id => g.room.current.picks[id] === 7);
  const targetId = g.ids[1];
  approve(g, parrot, { mode: 'copy', targetId: mouse });
  const calls = [() => approve(g, mouse, { targetId }), () => approve(g, parrot, { mode: 'use', targetId })];
  if (!nativeFirst) calls.reverse();
  calls.forEach(run => run());
  g.action(g.judge, 'start_game');
  finish(g, g.ids);
  const round = settle(g);
  const byId = Object.fromEntries(round.results.map(r => [r.playerId, r]));
  assert.equal(byId[mouse].finalScore, 7);
  assert.equal(byId[parrot].finalScore, 7);
  assert.equal(byId[targetId].finalScore, 6);
  assert.equal(g.room.totals[targetId], 6);
  assert.ok(byId[targetId].trace.some(r => r.delta === 0 && /目标仅按鼠鼠互换结算/.test(r.label)));
  assert.deepEqual(new TournamentEngine(g.engine.serialize()).getRoom(g.room.id).rounds, g.room.rounds);
});

test('已登记第8名仍可赛前申报，最终排名更正后按自定义初始积分完整互换', () => {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}` }));
  const room = { workflowVersion: 2, phase: 'pregame', players, roundNumber: 1, rounds: [], baseScores: [90, 70, 60, 50, 40, 30, 20, 10], current: { picks: { p8: 3 }, rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {} } };
  const normalized = validateSkillRequest(room, { playerId: 'p8', payload: { targetId: 'p2' } });
  const request = { ...normalized, id: 'declaration', playerId: 'p8', status: 'approved' };
  room.current.skills.push(request);
  assert.doesNotThrow(() => applySkill(room, request));
  const inactive = calcSettlement(room).results;
  assert.equal(inactive.find(item => item.playerId === 'p8').finalScore, 10);
  assert.equal(inactive.find(item => item.playerId === 'p2').finalScore, 70);
  [room.current.rankings[3], room.current.rankings[7]] = [room.current.rankings[7], room.current.rankings[3]];
  const active = calcSettlement(room).results;
  const source = active.find(item => item.playerId === 'p8');
  const target = active.find(item => item.playerId === 'p2');
  assert.equal(source.rank, 4);
  assert.equal(source.skillScore, 20);
  assert.equal(source.finalScore, 70);
  assert.equal(target.skillScore, -20);
  assert.equal(target.finalScore, 50);
  assert.equal(request.id, 'declaration');
  assert.equal(request.status, 'approved');
});
