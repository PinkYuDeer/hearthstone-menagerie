import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const capture = frames => ({ next: false, actual: false, frames });
const outcome = (playerId = 8, rank = 8, seq = 2, extra = {}) => ({ seq, kind: 'player_outcome', gameRound: 5, phase: 'recruit',
  payload: { playerId, placement: rank, finalPlacement: rank, placementStatus: 'final', eliminated: true,
    evidence: ['stable_outcome_boundary:elimination_rank', 'persistent_hero_lethal_transition',
      `entity:${playerId + 100}:persistent_nonpositive_health`], ...extra } });
const apply = (s, frames, options = {}) => s.engine.applyIngestFactEvidence(s.room.id,
  opponentFactSnapshot(s, { throughSeq: 100, captures: [{ ...capture(frames), ...options }] }));
const fact = (s, index = 7) => createRoomFacts(s.room).get('placement.final', { playerId: s.id(index) });
const transition = (id, players, seq = 10) => players.map((player, index) => outcome(player.playerId, player.rank, seq + index,
  { eliminationRound: player.eliminationRound, settlement: { id, observationRound: 5, players },
    evidence: ['stable_outcome_boundary:recruit_settlement', 'complete_eight_player_settled_eliminations'] }));
const swap = [{ playerId: 7, previousRank: 7, rank: 8, eliminationRound: 4 },
  { playerId: 8, previousRank: 8, rank: 7, eliminationRound: 4 }];

test('R1.5 自动最终名次：独立已淘汰结果无需全房结束或淘汰回合，三种来源共享', () => {
  const s = setup(); apply(s, [outcome()]);
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value, 8);
  assert.equal(createRoomFacts(s.room).get('eliminationRound', { playerId: s.id(7) }).state, 'unknown');
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(createRoomFacts(s.room).restrict(['placement.final'], { requestId })
      .get('placement.final', { playerId: s.id(7), requestId }), fact(s));
});

test('R1.5 名次资格：退场临时榜、裸final标志、无死亡证明或错误来源不能充当最终结果', () => {
  const s = setup();
  const variants = [
    { placementStatus: 'leaderboard_with_terminal_playstate', playState: 'LOST' },
    { placementStatus: 'observed_leaderboard', playState: 'CONCEDED' },
    { evidence: [], final: true, playState: 'LOST' }, { eliminated: false }, { playState: 'WON' },
    { evidence: ['stable_outcome_boundary:unknown'] },
  ];
  for (const extra of variants) { apply(s, [outcome(8, 8, 2, extra)]); assert.equal(fact(s).state, 'unknown'); }
  for (const options of [{ interrupted: true }, { accountId: 'wrong-final-account' }, { sourceContext: { localRole: 'spectator' } },
    { sourceContext: { intervalId: null } }]) {
    apply(s, [outcome()], options); assert.equal(fact(s).state, 'unknown');
  }
});

test('R1.5 投降名次：本人完整八人可用最差空位证明，裸CONCEDED或他人冒用仍缺证', () => {
  const s = setup();
  const extra = { playState: 'CONCEDED', evidence: ['game_net_log:player_conceded', 'complete_eight_player_roster_worst_open_place'] };
  apply(s, [outcome(1, 8, 2, extra)]);
  assert.equal(fact(s, 0).value, 8);
  apply(s, [outcome(8, 8, 2, extra)]); assert.equal(fact(s).state, 'unknown');
  apply(s, [outcome(1, 8, 2, { ...extra, evidence: ['game_net_log:player_conceded'] })]);
  assert.equal(fact(s, 0).state, 'unknown');
});

test('R1.5 原子名次修订：同源完整组和真实旧名次锚点，允许因果链但不按最新覆盖', () => {
  const s = setup(), initial = [outcome(7, 7, 2), outcome(8, 8, 3)];
  const swapped = transition('placement-swap-first', swap);
  apply(s, [...initial, ...swapped]);
  assert.equal(fact(s, 6).value, 8);
  assert.equal(fact(s).value, 7);
  assert.ok(fact(s).refs.length >= 3);
  const restored = transition('placement-swap-second', swap.map(row => ({ ...row, rank: row.previousRank, previousRank: row.rank })), 20);
  apply(s, [...initial, ...swapped, ...restored]);
  assert.equal(fact(s, 6).value, 7);
  assert.equal(fact(s).value, 8);
  apply(s, [...initial, swapped[0]]);
  assert.notEqual(fact(s, 6).state, 'known');
  apply(s, [...swapped]);
  assert.notEqual(fact(s).state, 'known');
  apply(s, [...initial, ...transition('bad-death-round-permutation', swap.map((row, index) => ({ ...row, eliminationRound: 3 + index })))]);
  assert.notEqual(fact(s).state, 'known');
});

test('R1.5 独立名次矛盾：别的来源较晚或多数票不覆盖，人工更正与撤回保留冲突', () => {
  const s = setup();
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { throughSeq: 100, captures: [
    capture([outcome(8, 8)]), capture([{ ...outcome(8, 7, 50), gameRound: 6 }]), capture([outcome(8, 7, 70)]),
  ] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'placement.final', key: { playerId: s.id(7) }, value: { rank: 8 }, operationId: 'placement-manual-correct' });
  assert.equal(fact(s).value, 8);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回名次更正', operationId: 'placement-manual-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});

const terminal = (seq = 30, ranks = Array.from({ length: 8 }, (_, index) => index + 1)) => [
  ...ranks.map((rank, index) => ({ ...outcome(index + 1, rank, seq + index, { eliminated: rank > 1,
    playState: rank === 1 ? 'WON' : 'LOST', evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }), phase: 'combat' })),
  { seq: seq + 8, kind: 'player_snapshot', gameRound: 5, phase: 'combat', payload: { boundary: 'game_end', quality: 'observed',
    players: ranks.map((rank, index) => ({ playerId: index + 1, placement: rank, health: rank === 1 ? 20 : -1 })) } },
  { seq: seq + 9, kind: 'game_ended', gameRound: 5, phase: 'combat', payload: { gameUuid: 'facts-public-game' } },
];

test('R1.5 完整终局名次：八人原子榜、八项结果及独立结束边界覆盖旧淘汰榜', () => {
  const s = setup(); apply(s, [outcome(8, 7), ...terminal()]);
  for (let index = 0; index < 8; index++) {
    assert.equal(fact(s, index).state, 'known');
    assert.equal(fact(s, index).value, index + 1);
  }
  const all = terminal();
  for (const frames of [all.slice(1), all.slice(0, -1), all.filter(row => row.kind !== 'player_snapshot')]) {
    apply(s, frames); assert.equal(fact(s, 0).state, 'unknown');
  }
  const malformed = structuredClone(all); malformed.at(-2).payload.players.push(malformed.at(-2).payload.players[0]);
  apply(s, malformed); assert.equal(fact(s, 0).state, 'unknown');
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { throughSeq: 100, captures: [capture(all),
    capture(terminal(50, [2, 1, 3, 4, 5, 6, 7, 8]))] }));
  assert.equal(fact(s, 0).state, 'conflict');
});

test('R1.5 终局证明边界：错阶段、帧字段损坏、榜位别名矛盾与错局结束不生效', () => {
  const s = setup();
  const mutations = [
    rows => { rows[0].phase = 'recruit'; },
    rows => { rows.at(-2).payload.complete = 'invalid'; },
    rows => { rows.at(-2).payload.players[0].leaderboardPlace = 2; },
    rows => { rows.at(-2).payload.players[0].quality = 'coverage_gap'; },
    rows => { rows.at(-1).payload.gameUuid = 'unrelated-game'; },
    rows => { rows[0].payload.playState = 'LOST'; },
    rows => { rows[7].payload.playState = 'WON'; },
  ];
  for (const mutate of mutations) {
    const rows = terminal(); mutate(rows); apply(s, rows);
    assert.equal(fact(s, 0).state, 'unknown');
  }
});

test('R1.5 修订证明不得经sanitize消除坏字段变成合法组', () => {
  const s = setup();
  const revised = transition('malformed-settlement', swap);
  for (const row of revised) row.payload.settlement.unexpected = true;
  apply(s, [outcome(7, 7, 2), outcome(8, 8, 3), ...revised]);
  assert.notEqual(fact(s).state, 'known');
});

test('R1.5 修订锚点必须属于同一选手，未来回合记录也不能作为旧名次', () => {
  const s = setup();
  apply(s, [outcome(5, 7, 2), outcome(6, 8, 3), ...transition('unrelated-player-anchor', swap)]);
  assert.notEqual(fact(s, 6).state, 'known');
  assert.notEqual(fact(s).state, 'known');
  apply(s, [{ ...outcome(7, 7, 2), gameRound: 6 }, { ...outcome(8, 8, 3), gameRound: 6 },
    ...transition('future-round-anchor', swap)]);
  assert.notEqual(fact(s).state, 'known');
});

test('R1.5 修订链不能跨断流退休上一组，整组证明与旧锚点都要连续', () => {
  const s = setup();
  const restored = swap.map(row => ({ ...row, rank: row.previousRank, previousRank: row.rank }));
  apply(s, [outcome(7, 7, 2), outcome(8, 8, 3), ...transition('before-gap', swap),
    { seq: 15, kind: 'coverage_gap', gameRound: 5, phase: 'recruit', payload: { reason: 'capture_gap' } },
    ...transition('after-gap', restored, 20)]);
  assert.notEqual(fact(s).state, 'known');
});

test('R1.5 终局必须使用最新八个独立结果，不能挑旧匹配值或忽略榜后矛盾', () => {
  const s = setup();
  for (const afterBoard of [false, true]) {
    const rows = terminal(); rows.at(-2).seq = 40; rows.at(-1).seq = 42;
    rows.push({ ...outcome(1, 2, afterBoard ? 41 : 39, { playState: 'LOST',
      evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }), phase: 'combat' });
    apply(s, rows); assert.notEqual(fact(s, 0).state, 'known');
  }
  const repeated = terminal();
  for (const row of repeated.slice(0, 8)) row.seq = 30;
  apply(s, repeated); assert.equal(fact(s, 0).state, 'unknown');
});

test('R1.5 后续携带的相同修订缓存不抹掉原始整组证明，结构变化仍保留冲突', () => {
  const s = setup(), initial = [outcome(7, 7, 2), outcome(8, 8, 3)];
  const revised = transition('carried-settlement', swap);
  const carried = structuredClone(revised[0]); carried.gameRound = 6; carried.seq = 30; carried.payload.playState = 'LOST';
  apply(s, [...initial, ...revised, carried]);
  assert.equal(fact(s).state, 'known'); assert.equal(fact(s).value, 7);
  carried.payload.settlement.players[0].eliminationRound = 3;
  apply(s, [...initial, ...revised, carried]);
  assert.notEqual(fact(s).state, 'known');
});
