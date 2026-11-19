import test from 'node:test';
import assert from 'node:assert/strict';
import { whole } from '#server/engine/rules/shared/windows.mjs';
import { roomFacts } from '#test/server/support/opponent-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { frame, apply, fact } from '#test/server/support/ingest-cases/ingest-initial-armor.mjs';

const setup = () => extractionScenario('deer-playing');

test('R1.5 全员初甲：只取真实第一招募原子帧，不依赖苍鹰或其他能力声明', () => {
  const s = setup(); apply(s, [frame()]);
  assert.equal(fact(s).state, 'known');
  assert.deepEqual(fact(s).value, Object.fromEntries(s.stored().players.map((player, index) => [player.id, index])));
  assert.equal(fact(s, { playerId: s.id(0) }).value, 0);
  assert.equal(fact(s).refs.length, 1);
  assert.equal(roomFacts(s).observe('armor.initial', whole()).value.length, 1);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(roomFacts(s).restrict(['armor.initial'], { requestId }).get('armor.initial', { requestId }), fact(s));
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
