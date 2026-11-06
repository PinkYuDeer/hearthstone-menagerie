import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, whole } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const capture = frames => ({ next: false, actual: false, frames });
const board = (round, health = 30, player = 8) => ({ seq: round, kind: 'player_snapshot', gameRound: round, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, health: index + 1 === player ? health : 30, placement: index + 1,
  })) } });
const proof = (round = 4) => ({ heroEntityId: 100, transitionRound: round, transitionLine: 30,
  healthBefore: 10, healthAfter: -2, transitionTag: 'DAMAGE', confirmationRound: round + 1,
  confirmationLine: 50, confirmationBoundary: 'next_recruitment_boundary' });
const outcome = (value = {}) => ({ seq: 6, kind: 'player_outcome', gameRound: 5, phase: 'recruit',
  payload: { playerId: 8, playState: 'LOST', eliminated: true, placementStatus: 'unknown',
    eliminationRound: 4, eliminationEvidence: proof(), ...value } });
const apply = (s, frames, options = {}) => s.engine.applyIngestFactEvidence(s.room.id,
  opponentFactSnapshot(s, { captures: [{ ...capture(frames), ...options }] }));
const fact = (s, player = 7) => createRoomFacts(s.room).get('eliminationRound', { playerId: s.id(player) });

test('R1.5 淘汰回合：完整相邻招募榜确认上一回合死亡，旧尸体不重复死亡', () => {
  const s = setup(); apply(s, [board(4), board(5, -2), board(6, -2)]);
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value, 4);
  assert.equal(fact(s).refs.length, 2);
  assert.equal(fact(s, 0).state, 'unknown');
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(createRoomFacts(s.room).restrict(['eliminationRound'], { requestId })
      .get('eliminationRound', { playerId: s.id(7), requestId }), fact(s));
  apply(s, [board(4, -2), board(5, -2)]);
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 淘汰回合：断流、跨来源/区间、隔回合与逆序榜不能补出死亡时间', () => {
  const cases = [
    [board(3), board(5, -2)],
    [{ ...board(4), seq: 6 }, board(5, -2)],
    [board(4), board(5, -2), { seq: 5, kind: 'coverage_gap', gameRound: 5, phase: 'recruit',
      payload: { reason: 'capture_gap', appliesFromSeq: 4, appliesThroughSeq: 5 } }],
  ];
  for (const frames of cases) { const s = setup(); apply(s, frames); assert.equal(fact(s).state, 'unknown'); }
  const s = setup();
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [capture([board(4)]), capture([board(5, -2)])] }));
  assert.equal(fact(s).state, 'unknown');
  apply(s, [], { events: [
    { seq: 4, round: 4, phase: 'recruit', section: 'players', value: { playerId: 8, health: 30 } },
    { seq: 5, round: 5, phase: 'recruit', section: 'players', sourceContext: { intervalId: 'other-interval' }, value: { playerId: 8, health: -2 } },
  ] });
  assert.equal(fact(s).state, 'unknown');
  apply(s, [board(4), { ...board(5, -2), seq: 7 }], { events: [
    { seq: 6, round: 4, section: 'players', sourceContext: { intervalId: 'temporary-other-interval' },
      value: { playerId: 8, kind: 'player_changed', health: 10 } },
  ] });
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 明确淘汰证明：无最终名次也可确认历史死亡回合，不用观察回合代替', () => {
  const s = setup(); apply(s, [outcome()]);
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value, 4);
  assert.equal(createRoomFacts(s.room).get('placement.final', { playerId: s.id(7) }).state, 'unknown');
  for (const eliminationEvidence of [null, proof(5), { ...proof(), healthBefore: 0 }, { ...proof(), healthAfter: 2 },
    { ...proof(), heroEntityId: 0 }, { ...proof(), transitionTag: 'ARMOR' }, { ...proof(), confirmationLine: 29 },
    { ...proof(), confirmationBoundary: 'game_end' }, { ...proof(), confirmationRound: 6 }]) {
    apply(s, [outcome({ eliminationEvidence })]); assert.equal(fact(s).state, 'unknown');
  }
  apply(s, [outcome({ eliminationEvidence: null, eliminationRound: 5 })]);
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 无战斗投降：本人网络日志确认实际回合，不补战果；他人退场或旧尸体不推时点', () => {
  const s = setup();
  const conceded = outcome({ playerId: 1, playState: 'CONCEDED', eliminationRound: 5, eliminationEvidence: null,
    evidence: ['game_net_log:player_conceded'] });
  apply(s, [conceded]);
  assert.equal(fact(s, 0).state, 'known');
  assert.equal(fact(s, 0).value, 5);
  const facts = createRoomFacts(s.room);
  assert.equal(facts.observe('battle.result', whole(), { playerId: s.id(0) }).state, 'unknown');
  assert.equal(facts.observe('kill', whole()).state, 'unknown');
  assert.equal(facts.observe('damage', whole(), { playerId: s.id(0) }).state, 'unknown',
    'no battle facts may be fabricated for a recruit-phase concession');
  for (const payload of [{ ...conceded.payload, playerId: 8 }, { ...conceded.payload, evidence: [] },
    { ...conceded.payload, eliminationRound: 4 }, { ...conceded.payload, eliminated: false }]) {
    apply(s, [{ ...conceded, payload }]); assert.equal(fact(s, payload.playerId - 1).state, 'unknown');
  }
});

test('R1.5 淘汰回合冲突及人工优先：独立死亡时间矛盾保留，更正撤回恢复自动来源', () => {
  const s = setup();
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [capture([outcome()]), capture([
    { ...outcome({ eliminationRound: 3, eliminationEvidence: proof(3) }), gameRound: 4 },
  ])] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'eliminationRound', key: { playerId: s.id(7) }, value: { gameRound: 4 }, operationId: 'elimination-death-correct' });
  assert.equal(fact(s).value, 4);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回淘汰更正', operationId: 'elimination-death-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 明确死亡证明：中间已知断流或缺区间不能确认，后续旧证明不新增死亡', () => {
  const s = setup();
  apply(s, [outcome(), { seq: 3, kind: 'coverage_gap', gameRound: 4, phase: 'combat',
    payload: { reason: 'capture_gap', appliesFromSeq: 3, appliesThroughSeq: 3 } }]);
  assert.equal(fact(s).state, 'unknown');
  apply(s, [outcome()], { sourceContext: { intervalId: null } });
  assert.equal(fact(s).state, 'unknown');
  apply(s, [{ ...outcome(), gameRound: 6 }]);
  assert.equal(fact(s).state, 'unknown');
  apply(s, [{ ...outcome(), phase: 'combat' }]);
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 死亡确认：有已知区间切换时不得跨区间复用结构化证明', () => {
  const s = setup();
  apply(s, [], { events: [
    { seq: 4, round: 4, section: 'players', value: { playerId: 8, kind: 'player_changed', health: 10 } },
    { seq: 6, round: 5, phase: 'recruit', section: 'players', sourceContext: { intervalId: 'new-confirmation-interval' },
      value: { ...outcome().payload, kind: 'player_outcome' } },
  ] });
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 死亡与存活证据冲突：同一招募开始既存活又死亡时不能挑一份定淘汰', () => {
  const s = setup();
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [
    capture([board(4), board(5, -2)]), capture([board(4), board(5, 10)]),
  ] }));
  assert.equal(fact(s).state, 'conflict');
  apply(s, [outcome(), board(6, 10)]);
  assert.equal(fact(s).state, 'conflict');
  apply(s, [outcome({ playState: 'WON' })]);
  assert.equal(fact(s).state, 'conflict');
});
