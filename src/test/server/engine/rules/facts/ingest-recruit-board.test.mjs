import test from 'node:test';
import assert from 'node:assert/strict';
import { at } from '#server/engine/rules/shared/windows.mjs';
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { board, capture, apply, fact } from '#test/server/support/ingest-cases/ingest-recruit-board.mjs';

const setup = () => extractionScenario('deer-playing');

test('R1.5 自动招募榜：同一真实事件还原八人原子榜，不依赖狮子或其他动物声明', () => {
  const s = setup(); apply(s, board());
  const row = fact(s), facts = roomFacts(s);
  assert.equal(row.state, 'known');
  assert.equal(row.value.players.length, 8);
  assert.equal(row.value.players.find(player => player.playerId === s.id(7)).health, 0);
  assert.equal(row.value.phase, 'recruit');
  assert.equal(row.refs.length, 1);
  assert.equal(facts.observe('board.recruitStart', at(4)).value.length, 1);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(facts.restrict(['board.recruitStart'], { requestId }).get('board.recruitStart', { gameRound: 4, requestId }), row);
  applyEvidence(s, opponentFactSnapshot(s, { captures: [capture(board()), capture(board().reverse())] }));
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).refs.length, 2);
});

test('R1.5 原子性：跨序号、事件、区间、回合或来源的半榜不能拼成完整榜', () => {
  const base = board();
  const splits = [
    base.map((row, index) => index < 4 ? row : { ...row, seq: 2 }),
    base.map((row, index) => ({ ...row, eventId: index < 4 ? 'first-event' : 'second-event' })),
    base.map((row, index) => index < 4 ? row : { ...row, sourceContext: { intervalId: 'second-interval' } }),
    base.map((row, index) => index < 4 ? row : { ...row, round: 5 }),
  ];
  for (const events of splits) { const s = setup(); apply(s, events); assert.equal(fact(s).state, 'unknown'); }
  const s = setup();
  applyEvidence(s, opponentFactSnapshot(s, { captures: [capture(base.slice(0, 4)), capture(base.slice(4))] }));
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 自动招募榜：缺人、生命、真实榜位或正确时点与可信来源时保持缺证', () => {
  const invalid = [board().slice(0, 7), board().map(row => ({ ...row, phase: 'combat' })),
    board().map(row => ({ ...row, value: { ...row.value, boundary: 'intra_round_change' } })),
    board().map(row => ({ ...row, value: { ...row.value, kind: 'player_state' } })),
    board().map(row => ({ ...row, value: { ...row.value, quality: 'coverage_gap' } })),
    board().map((row, index) => index ? row : { ...row, value: { ...row.value, health: null } }),
  ];
  for (const events of invalid) { const s = setup(); apply(s, events); assert.equal(fact(s).state, 'unknown'); }
  for (const options of [{ interrupted: true }, { accountId: 'wrong-board-account' }, { sourceContext: { localRole: 'spectator' } }]) {
    const s = setup(); apply(s, board(), options); assert.equal(fact(s).state, 'unknown');
  }
});

test('R1.5 原始帧证明：真实提取器在去重前拒绝九人重复坏帧，客户端自报证明无效', () => {
  const s = setup();
  const players = board().map(row => ({ playerId: row.value.playerId, placement: row.value.leaderboardPlace, health: row.value.health,
    framePlayerCount: 8, framePlayerIdsUnique: true }));
  const applyFrame = (values, frame = {}) => applyEvidence(s, opponentFactSnapshot(s, { captures: [{
    next: false, actual: false, frames: [{ seq: 1, kind: 'player_snapshot', gameRound: 4, phase: 'recruit',
      payload: { boundary: 'round_start', quality: 'observed_partial', players: values, ...frame } }],
  }] }));
  applyFrame(players);
  assert.equal(fact(s).state, 'known');
  applyFrame([...players, players[0]]);
  assert.equal(fact(s).state, 'unknown');
  applyFrame([...players.slice(0, 7), players[0]]);
  assert.equal(fact(s).state, 'unknown');
  applyFrame(players.map(player => ({ ...player, boundary: 'round_start' })), { boundary: 'intra_round_change' });
  assert.equal(fact(s).state, 'unknown');
  applyFrame(players.map(player => ({ ...player, quality: 'observed' })), { quality: 'coverage_gap' });
  assert.equal(fact(s).state, 'unknown');
  applyFrame(players, { complete: false });
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 初始化榜：开局全员并列第 1 的榜只是缺证，同回合之后排好序的榜照常成立', () => {
  const tied = board().map(row => ({ ...row, value: { ...row.value, leaderboardPlace: 1 } }));
  const alone = setup();
  apply(alone, tied);
  assert.equal(fact(alone).state, 'unknown');
  assert.equal(fact(alone).reason, 'leaderboard_initialising');
  const sorted = setup();
  apply(sorted, [...tied, ...board().map(row => ({ ...row, seq: 2 }))]);
  assert.equal(fact(sorted).state, 'known');
});
