import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, whole } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const frame = (players = Array.from({ length: 8 }, (_, index) => ({ playerId: index + 1, armor: index }))) => ({
  seq: 1, kind: 'player_snapshot', gameRound: 1, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players },
});
const capture = frames => ({ next: false, actual: false, frames });
const apply = (s, frames, options = {}) => s.engine.applyIngestFactEvidence(s.room.id,
  opponentFactSnapshot(s, { captures: [{ ...capture(frames), ...options }] }));
const fact = (s, query = {}) => createRoomFacts(s.room).get('armor.initial', query);

test('R1.5 全员初甲：只取真实第一招募原子帧，不依赖苍鹰或其他能力声明', () => {
  const s = setup(); apply(s, [frame()]);
  assert.equal(fact(s).state, 'known');
  assert.deepEqual(fact(s).value, Object.fromEntries(s.room.players.map((player, index) => [player.id, index])));
  assert.equal(fact(s, { playerId: s.id(0) }).value, 0);
  assert.equal(fact(s).refs.length, 1);
  assert.equal(createRoomFacts(s.room).observe('armor.initial', whole()).value.length, 1);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(createRoomFacts(s.room).restrict(['armor.initial'], { requestId }).get('armor.initial', { requestId }), fact(s));
});

test('R1.5 初甲时点：中途初见、错误时点/帧质量、缺选手或护甲均不制造初始值', () => {
  const s = setup();
  const invalid = [
    { ...frame(), gameRound: 4 }, { ...frame(), gameRound: 0 }, { ...frame(), phase: 'combat' },
    { ...frame(), payload: { ...frame().payload, boundary: 'intra_round_change' } },
    { ...frame(), payload: { ...frame().payload, quality: 'coverage_gap' } },
    { ...frame(), payload: { ...frame().payload, complete: false } },
    frame(frame().payload.players.slice(0, 7)),
    frame(frame().payload.players.map((row, index) => index ? row : { ...row, armor: null })),
    frame(frame().payload.players.map((row, index) => index ? row : { ...row, armor: '0' })),
  ];
  for (const value of invalid) { apply(s, [value]); assert.equal(fact(s).state, 'unknown'); }
  for (const options of [{ interrupted: true }, { accountId: 'wrong-armor-account' }, { sourceContext: { intervalId: null } },
    { sourceContext: { localRole: 'spectator' } }]) {
    apply(s, [frame()], options); assert.equal(fact(s).state, 'unknown');
  }
});

test('R1.5 初甲原子性：半帧、重复坏帧和客户端自报人数不能拼成八人', () => {
  const s = setup(), players = frame().payload.players;
  apply(s, [frame(players.slice(0, 4)), { ...frame(players.slice(4)), seq: 2 }]);
  assert.equal(fact(s).state, 'unknown');
  apply(s, [frame([...players, players[0]])]); assert.equal(fact(s).state, 'unknown');
  apply(s, [frame([...players.slice(0, 7), players[0]].map(row => ({ ...row, framePlayerCount: 8, framePlayerIdsUnique: true })))]);
  assert.equal(fact(s).state, 'unknown');
  const spoofed = frame(players.map(row => ({ ...row, boundary: 'round_start', quality: 'observed' })));
  spoofed.payload.boundary = 'intra_round_change';
  apply(s, [spoofed]); assert.equal(fact(s).state, 'unknown');
});

test('R1.5 初甲跨源矛盾保留；通用人工更正及撤回在全图与单人查询一致生效', () => {
  const s = setup(), different = frame(); different.payload.players[0].armor = 10;
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [capture([frame()]), capture([different])] }));
  assert.equal(fact(s).state, 'conflict');
  const initialArmorByPlayer = Object.fromEntries(s.room.players.map(player => [player.id, 0]));
  s.act('record_rule_fact', { kind: 'armor.initial', key: {}, value: { initialArmorByPlayer }, operationId: 'initial-armor-correct' });
  assert.deepEqual(fact(s).value, initialArmorByPlayer);
  assert.equal(fact(s, { playerId: s.id(0) }).value, 0);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回初甲更正', operationId: 'initial-armor-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});
