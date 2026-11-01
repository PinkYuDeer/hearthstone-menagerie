import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { formalExecutionPenaltyScore, formalFoxPenaltyScore, runtimeSkillEffect } from '../lib/skills.mjs';

function fixture(roleId) {
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, autoConfirmScoreSkills: false });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `罚分${roleId}选手${i}`, role: 'player' }));
  const id = engine.createRoom(actors[0].token, { title: '自动执行违规账本' }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (i, type, payload = {}) => engine.action(id, actors[i].token, { type, ...payload, revision: room().revision });
  actors.forEach((_, i) => act(i, 'join', { seat: i + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = [15,16].includes(roleId) ? 'pregame' : 'playing';
  room().current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, i ? 3 : roleId]));
  if (roleId === 15) act(0, 'rename', { name: actors[0].name });
  else act(0, 'request_skill', { payload: roleId === 16
    ? { initialArmorByPlayer: Object.fromEntries(ids.map((playerId, i) => [playerId, i ? 10 : 0])) }
    : { gameRound: 2, effectiveRound: 3 } });
  assert.deepEqual(engine.acceptFormalDeclarations(id).waiting, []);
  room().phase = 'playing';
  const requestId = room().current.skills.find(request => request.playerId === ids[0]).id;
  const internal = (type, payload = {}) => engine.applyCompanionAction(id, { type,
    ...(type.startsWith('review_') ? {} : { requestId }), ...payload });
  return { engine, actors, ids, id, act, internal, requestId,
    get room() { return room(); }, get request() { return room().current.skills.find(item => item.id === requestId); } };
}
const record = (g, requirement, overrides = {}) => g.internal('record_formal_execution_evidence', {
  playerId: g.ids[1], gameRound: 3, requirement, verdict: 'violation', details: { windowClosed: true }, ...overrides,
});

for (const [roleId, requirement, gameRound, details] of [[8,'do_not_upgrade_tavern',3,{ fromTier: 1, toTier: 2, windowClosed:true }],
  [9,'upgrade_tavern',3,{ windowClosed: true }], [15,'do_not_play_minion',1,{ windowClosed: true, boardComplete: true, observedCount: 1 }],
  [16,'maximum_two_dark_gifts',3,{ used: 3, windowClosed: false }]]) {
  test(`role ${roleId} verified violation creates a dedicated reviewed -3 ledger outside manual adjustments`, () => {
    const g = fixture(roleId), acknowledgements=[...g.request.collaboration.acknowledgedPlayerIds];
    g.room.current.adjustments[g.ids[1]] = 6;
    record(g, requirement, { gameRound, details });
    const penalty = g.room.current.formalExecutionPenalties[0];
    assert.equal(penalty.playerId, g.ids[1]); assert.equal(penalty.roleId, roleId);
    assert.deepEqual(penalty.sourceRoleIds, [roleId]); assert.equal(penalty.delta, -3);
    assert.equal(formalExecutionPenaltyScore(g.room,g.ids[1]), -3);
    assert.equal(formalFoxPenaltyScore(g.room,g.ids[1]), -3);
    assert.equal(g.room.current.adjustments[g.ids[1]], 6);
    assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, acknowledgements);
    g.internal('review_formal_execution_penalty', { penaltyId: penalty.id, active: false, note: '完整证据复核撤销' });
    record(g, requirement, { gameRound, details });
    assert.equal(formalExecutionPenaltyScore(g.room,g.ids[1]), 0);
    assert.equal(g.room.current.formalExecutionPenalties.length, 1);
    g.internal('review_formal_fox_penalty', { penaltyId: penalty.id, active: true, note: '兼容旧动作恢复' });
    assert.equal(formalExecutionPenaltyScore(g.room,g.ids[1]), -3);
    assert.deepEqual(g.room.current.formalExecutionPenalties[0].reviews.map(review => review.active), [false,true]);
  });
}

test('observations, affordability and successful execution never create animal execution penalties', () => {
  const g = fixture(9);
  record(g,'upgrade_affordability',{ verdict:'affordable', details:{ availableCoins:7,upgradeCost:6 } });
  record(g,'upgrade_tavern',{ verdict:'satisfied', details:{ windowClosed:true } });
  assert.equal(g.room.current.formalExecutionPenalties, undefined);
  const h = fixture(16);
  record(h,'maximum_two_dark_gifts',{ verdict:'observed_use', details:{ choiceId:1 } });
  record(h,'maximum_two_dark_gifts',{ verdict:'satisfied', gameRound:4, details:{used:2,windowClosed:true} });
  assert.equal(h.room.current.formalExecutionPenalties, undefined);
});

test('a complete actual game conclusion permits finish without fabricating the missing personal notifications', () => {
  const g = fixture(8);
  for (const playerId of runtimeSkillEffect(g.room,g.request).targetIds) record(g,'do_not_upgrade_tavern', {
    playerId, verdict: playerId===g.ids[1]?'violation':'satisfied', details:{windowClosed:true},
  });
  assert.equal(g.request.executionStatus,'violation');
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds,[]);
  assert.deepEqual(g.request.collaboration.completedPlayerIds,[]);
  assert.equal(g.request.collaboration.completedAt,null);
  g.room.current.rankings=[...g.ids];
  g.internal('finish_game');
  assert.equal(g.room.phase,'postgame');
});

test('partial target coverage and explicit screenshot requirements still block game progression', () => {
  for (const requireEvidence of [false,true]) {
    const g=fixture(8);
    g.request.evidenceRequired=requireEvidence;
    for (const playerId of (requireEvidence?g.ids:[g.ids[1]])) record(g,'do_not_upgrade_tavern', {
      playerId, verdict:'satisfied', details:{windowClosed:true},
    });
    g.room.current.rankings=[...g.ids];
    assert.throws(()=>g.internal('finish_game'),/完成已通知选手的技能要求/);
    assert.equal(g.request.collaboration.completedAt,null);
  }
});

test('pangolin needs both opening rounds for every actual target before its game conclusion is final', () => {
  const g=fixture(15), targets=runtimeSkillEffect(g.room,g.request).targetIds;
  for (const playerId of targets) record(g,'do_not_play_minion',{playerId,gameRound:1,verdict:'satisfied',details:{windowClosed:true,boardComplete:true,observedCount:0}});
  g.room.current.rankings=[...g.ids];
  assert.throws(()=>g.internal('finish_game'),/完成已通知选手的技能要求/);
  for (const playerId of targets) record(g,'do_not_play_minion',{playerId,gameRound:2,verdict:'satisfied',details:{windowClosed:true,boardComplete:true,observedCount:0}});
  g.internal('finish_game'); assert.equal(g.room.phase,'postgame');
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds,[]);
  assert.equal(g.request.collaboration.completedAt,null);
});

test('the generic ledger merges repeated sources while enforcing the actual reflected instruction', () => {
  const g=fixture(8);
  const cat={...structuredClone(g.request),id:'second-cat',playerId:g.ids[2],collaboration:undefined,runtimeEffectSignature:undefined};
  g.room.current.picks[g.ids[2]]=8;
  g.room.current.picks[g.ids[3]]=12;
  g.room.current.skills.push(cat,{id:'reflect-target',roleId:12,playerId:g.ids[3],kind:'use',status:'approved',payload:{targetId:g.ids[1]}});
  record(g,'do_not_upgrade_tavern',{playerId:g.ids[4]});
  record(g,'do_not_upgrade_tavern',{requestId:cat.id,playerId:g.ids[4]});
  const before=g.engine.serialize();
  assert.throws(()=>record(g,'do_not_upgrade_tavern',{requestId:g.requestId}),/反弹方向不一致/);
  assert.deepEqual(g.engine.serialize(),before);
  record(g,'upgrade_tavern');
  const shared=g.room.current.formalExecutionPenalties.find(item=>item.playerId===g.ids[4]);
  assert.deepEqual(shared.sourceRoleIds,[8]);
  assert.deepEqual(shared.sourceRequestIds,[g.requestId,cat.id]);
  assert.equal(formalExecutionPenaltyScore(g.room,g.ids[4]),-3);
});
