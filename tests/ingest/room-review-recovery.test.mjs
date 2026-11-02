import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';

const context = () => ({ roomId: 'review-recovery', roomRound: 1, gameUuid: 'game', revision: 1,
  players: Array.from({ length: 8 }, (_, index) => ({ playerId: `p${index + 1}`, accountId: `a${index + 1}`, gamePlayerId: index + 1 })) });
const source = (id, value, seq, kind) => ({ sourceId: `s${id}`, accountId: `a${id}`, summary: { captureId: `s${id}`, throughSeq: seq,
  context: { gameUuid: 'game', gameType: 'friendly', localRole: 'spectator', localPlayerId: null, perspectiveOwner: 1 }, claims: [
    { kind, subjectPlayerId: 1, gameRound: 5, value, seq, visibility: 'public', quality: 'observed', completeness: true,
      evidenceRefs: [{ eventId: `s${id}:${seq}`, seq }] }] } });

for (const kind of ['player.health_observed', 'placement.final', 'elimination.round']) test(`${kind} closes a transient review by reaffirming the same accepted value once`, () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(1, 7, 1, kind)); room.updateSource(source(2, 7, 1, kind));
  assert.equal(room.claims()[0].priority, 2, 'both in-room target spectators are eligible peers');
  assert.equal(room.seal({ sealId: 'initial' }).events.filter(event => event.type === 'fact').length, 1);
  room.updateSource(source(2, 8, 2, kind));
  assert.ok(room.seal({ sealId: 'conflict' }).events.some(event => event.type === 'review'
    && event.value.reason === 'source_conflict'));
  assert.ok(room.status().reviews.length > 0);
  room.updateSource(source(2, 7, 3, kind));
  const restored = createRoomAggregator({ context: context(), state: room.snapshot() });
  const accepted = restored.seal({ sealId: 'recovered' }).events;
  assert.equal(accepted.length, 1); assert.equal(accepted[0].type, 'fact'); assert.equal(accepted[0].value, 7);
  assert.equal(restored.status().reviews.length, 0);
  assert.equal(restored.seal({ sealId: 'idle' }).events.length, 0);
  const again = createRoomAggregator({ context: context(), state: restored.snapshot() });
  assert.equal(again.seal({ sealId: 'restart-idle' }).events.length, 0);
  assert.equal(again.seal({ sealId: 'recovered' }).duplicate, true);
});

test('a formerly unresolved initial conflict emits one accepted value and does not recover it again after restart', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(1, 7, 1, 'placement.final')); room.updateSource(source(2, 8, 1, 'placement.final'));
  assert.equal(room.seal({ sealId: 'initial-conflict' }).events.filter(event => event.type === 'fact').length, 0);
  room.updateSource(source(2, 7, 2, 'placement.final'));
  assert.equal(room.seal({ sealId: 'initial-resolved' }).events.filter(event => event.type === 'fact').length, 1);
  const restored = createRoomAggregator({ context: context(), state: room.snapshot() });
  assert.equal(restored.status().reviews.length, 0); assert.equal(restored.seal({ sealId: 'restart' }).events.length, 0);
});

test('a valid changed live value clears its prior reviews while changed settlement ranks remain under review', () => {
  for (const kind of ['player.health_observed', 'placement.final']) {
    const room = createRoomAggregator({ context: context() });
    room.updateSource(source(1, 7, 1, kind)); room.updateSource(source(2, 7, 1, kind)); room.seal({ sealId: 'initial' });
    room.updateSource(source(2, 8, 2, kind)); room.seal({ sealId: 'conflict' });
    room.updateSource(source(1, 8, 2, kind)); const events = room.seal({ sealId: 'agreed-new' }).events;
    if (kind === 'player.health_observed') {
      assert.equal(events.filter(event => event.type === 'fact').length, 1); assert.equal(room.status().reviews.length, 0);
    } else {
      assert.equal(events.filter(event => event.type === 'fact').length, 0); assert.ok(events.some(event => event.type === 'review'));
      assert.equal(room.snapshot().applied[0][1].value, 7);
    }
  }
});

test('manual corrections and persisted manual ownership cannot be overwritten by a recovered source value', () => {
  const initial = context(), room = createRoomAggregator({ context: initial });
  room.updateSource(source(1, 7, 1, 'placement.final')); const first = room.seal({ sealId: 'initial' });
  const key = first.events[0].key;
  room.updateSource(source(2, 8, 2, 'placement.final')); room.seal({ sealId: 'conflict' });
  room.updateContext({ ...initial, revision: 2, manualCorrections: { [key]: 6 } });
  const manual = room.seal({ sealId: 'manual' }).events; assert.equal(manual[0].type, 'manual'); assert.equal(manual[0].value, 6);
  room.updateSource(source(2, 7, 3, 'placement.final')); assert.equal(room.seal({ sealId: 'recover' }).events.length, 0);
  room.updateContext({ ...initial, revision: 3 });
  assert.equal(room.seal({ sealId: 'manual-removed' }).events.length, 0); assert.equal(room.snapshot().applied[0][1].value, 6);
});
