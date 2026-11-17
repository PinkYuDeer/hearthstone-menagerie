import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

const at = '2026-11-08T12:00:00.000Z';
function setup() {
  let ids = 0, derives = 0;
  const engine = new RoomEngine({}, { now: () => at, id: () => `playing-event-${++ids}`, randomInt: max => max - 1,
    derive: (set, room) => { derives++; return deriveScores(set, room); } });
  const judge = engine.createSession({ role: 'judge', name: 'PlayingJudge#1' });
  const room = engine.createRoom(judge.token, { title: 'Synthetic physical playing' });
  const players = [], act = (type, payload = {}, actor = judge) => engine.action(room.id, actor.token,
    { type, revision: engine.roomRevision(room.id), ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ role: 'player', name: `Player${seat}#${seat}` }); players.push(session);
    act('join', { seat }, session);
  }
  const saved = engine.serialize(), raw = saved.rooms[room.id]; setStored(raw, 'phase', 'playing');
  stored(raw).players.forEach(player => { stored(raw).draft.picks[player.id] = 'turtle'; });
  stored(raw).draft.godAnimalKey = 'bear'; engine.restore(saved);
  return { engine, room, judge, players, act, count: () => derives, raw: () => engine.getPrivateRoom(room.id),
    ids: () => stored(engine.getPrivateRoom(room.id)).players.map(player => player.id) };
}

test('physical rank is a record and the unique last survivor is projected without autoWinnerId or a false winner input', () => {
  const f = setup(), count = f.count();
  for (let rank = 8; rank >= 2; rank--) f.act('rank', { playerId: f.ids()[rank - 1], rank });
  const raw = f.raw();
  assert.equal(stored(raw).facts.physicalPlacements[0], null);
  assert.equal(stored(raw).live.rankings[0], f.ids()[0]);
  assert.equal(stored(raw).live.autoWinnerId, undefined);
  assert.equal(f.count() - count, 7);
  const before = f.engine.serialize();
  assert.throws(() => f.act('rank', { playerId: f.ids()[1], rank: 1 }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
});

test('physical elimination order, move and undo retain raw combat, clear only owned timing and withdraw winner inference', () => {
  const f = setup();
  for (let index = 7; index >= 1; index--) f.act('record_elimination', { playerId: f.ids()[index] }, f.players[0]);
  assert.equal(stored(f.raw()).live.rankings[0], f.ids()[0]);
  f.act('set_elimination_round', { playerId: f.ids()[7], gameRound: 8 });
  f.act('move_elimination', { playerId: f.ids()[7], rank: 2 });
  assert.equal(stored(f.raw()).facts.physicalPlacements[1], f.ids()[7]);
  f.act('undo_elimination', { playerId: f.ids()[7] });
  assert.equal(stored(f.raw()).facts.eliminationRounds[f.ids()[7]], undefined);
  assert.equal(stored(f.raw()).live.rankings[0], null);
  assert.deepEqual(stored(f.raw()).facts.combatEvents, []);
  assert.ok(stored(f.raw()).decisions.ruleHistory.length >= 10);
});

test('death timing requires current judge, preserves zero-vs-missing validation and never mutates declaration inputs', () => {
  const f = setup(), before = f.engine.serialize();
  for (const gameRound of [0, 101, '8']) assert.throws(() => f.act('set_elimination_round', { playerId: f.ids()[2], gameRound }), { status: 400 });
  assert.throws(() => f.act('set_elimination_round', { playerId: f.ids()[2], gameRound: 8 }, f.players[2]), { status: 403 });
  assert.deepEqual(f.engine.serialize(), before);
  f.act('set_elimination_round', { playerId: f.ids()[2], gameRound: 8 });
  const row = stored(f.raw()).live.ruleProjection.physicalEliminations.find(row => row.playerId === f.ids()[2]);
  assert.equal(row.outcome.value, 8); assert.equal(stored(f.raw()).decisions.declarationReviews.length, 0);
  f.act('set_elimination_round', { playerId: f.ids()[2], gameRound: null });
  assert.equal(stored(f.raw()).facts.eliminationRounds[f.ids()[2]], undefined);
});

test('specific rank/death corrections supersede older generic facts and explicit clears do not revive accepted automatic sources', () => {
  const f = setup(), playerId = f.ids()[0], deadId = f.ids()[1];
  f.act('record_rule_fact', { kind: 'placement.final', key: { playerId }, value: { rank: 8 }, operationId: 'playing-generic-rank-0001' });
  const original = stored(f.raw()).facts.entries[0];
  f.act('rank', { playerId, rank: 7 });
  assert.equal(stored(f.raw()).live.rankings[6], playerId);
  assert.equal(createRoomFacts(f.raw()).get('placement.final', { playerId }).value, 7);
  assert.equal(stored(f.raw()).facts.entries.find(row => row.id === original.id).history[0].value.rank, 8);
  f.act('rank', { playerId: null, rank: 7 });
  assert.equal(createRoomFacts(f.raw()).get('placement.final', { playerId }).state, 'unknown');
  f.act('record_rule_fact', { kind: 'eliminationRound', key: { playerId: deadId }, value: { gameRound: 10 }, operationId: 'playing-generic-death-0001' });
  f.act('set_elimination_round', { playerId: deadId, gameRound: 12 });
  assert.equal(createRoomFacts(f.raw()).get('eliminationRound', { playerId: deadId }).value, 12);
  f.act('set_elimination_round', { playerId: deadId, gameRound: null });
  const saved = f.engine.serialize(), raw = saved.rooms[f.room.id];
  const scope = { ...stored(raw).facts.settlementOwnership.scope, gameUuid: null };
  Object.assign(raw, observationInputRoom(raw, { scope, automatic: {
    ingestSettlementLedger: { scope: structuredClone(scope), acceptedFacts: { placements: { [playerId]: { scope: structuredClone(scope),
      status: 'accepted', authority: 'ingest_auto', value: 5, eventId: 'old', sealId: 'seal', cursor: 1, roomRev: 1, contextRevision: 1 } } } },
    combatEvents: [{ id: 'auto-death', killerId: f.ids()[2], victimId: deadId, gameRound: 10,
      authority: 'ingest_auto', ingestCombat: { state: 'active', authority: 'ingest_auto' } }],
  } }, f.engine.options.observationRepository));
  f.engine.restore(saved);
  assert.equal(createRoomFacts(f.raw()).get('placement.final', { playerId }).state, 'unknown');
  assert.equal(createRoomFacts(f.raw()).get('eliminationRound', { playerId: deadId }).state, 'unknown');
});

test('first-game binding writes only the manual observation, validates full roster, and replay does not derive again', () => {
  const f = setup(), order = f.ids().toReversed(), before = f.engine.serialize();
  assert.throws(() => f.act('bind_god', { gameRound: 7, rankings: order }), { status: 409 });
  assert.throws(() => f.act('bind_god', { gameRound: 8, rankings: order.slice(1) }), { status: 409 });
  assert.throws(() => f.act('bind_god', { gameRound: 8, rankings: order }, f.players[0]), { status: 403 });
  assert.deepEqual(f.engine.serialize(), before);
  const operationId = 'playing-bind-operation-0001', count = f.count();
  const result = f.act('bind_god', { gameRound: 8, rankings: order, operationId });
  const raw = f.raw();
  assert.equal(stored(raw).decisions.godBinding.playerId, order.at(-1));
  assert.deepEqual(stored(raw).decisions.godBinding.rankings, order);
  assert.equal(result.current.god.boundPlayerId, order.at(-1));
  assert.equal(f.count() - count, 1);
  f.act('bind_god', { gameRound: 8, rankings: order, operationId });
  assert.equal(f.count() - count, 1);
  assert.throws(() => f.act('bind_god', { gameRound: 8, rankings: order }), { status: 409 });
});
