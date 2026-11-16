import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { planIngestRoomAdmission, ingestRoomEventRound } from '#server/ingest/integration/ingest-room-batch.mjs';

const digest = 'a'.repeat(64);
const key = (roomId, roomRound, kind = 'player.health_observed') =>
  [roomId, String(roomRound), 'game-uuid', 'game', kind, 'all'].map(encodeURIComponent).join('/');
const event = (eventId, { roomId = 'room', roomRound = 2, contextRevision = 10, cursor = 1 } = {}) => ({
  eventId, roomId, roomRound, cursor, roomRev: 1, contextRevision, sealId: `seal-${eventId}`, key: key(roomId, roomRound) });
const snapshot = gameUuid => ({ digest, gameUuid, roomRound: 2 });
const prepared = (eventId, value) => new Map([[eventId, { snapshot: value }]]);
const room = (formal = null) => ({ id: 'room', roundNumber: 2, meta: { revision: 10 }, players: [], current: { records: { observations: { ...createObservationRecords(), scope: formal ? { roomId: 'room', roomRound: formal.roomRound, attemptId: null, gameUuid: formal.gameUuid } : null }, decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() } } });

test('a stale room-round batch is skipped without cursor writes, derivations or errors', () => {
  const value = room(), stale = event('evt-stale', { roomRound: 1 }), before = JSON.stringify(value);
  const plan = planIngestRoomAdmission({ room: value, events: [stale], snapshot: snapshot('game-uuid'),
    prepared: prepared('evt-stale', snapshot('game-uuid')) });
  assert.deepEqual(plan.admitted, []);
  assert.equal(plan.skipped[0].reason, 'stale_room_round');
  assert.equal(JSON.stringify(value), before);
  assert.equal(value.current.ingestEvidence, undefined);
  assert.equal(ingestRoomEventRound(stale), 1);
});

test("an already-bound game UUID is never cleared by another game's batch", () => {
  const bound = room({ roomRound: 2, gameUuid: 'bound-game' }), before = JSON.stringify(bound);
  const other = event('evt-other');
  const plan = planIngestRoomAdmission({ room: bound, events: [other],
    snapshot: snapshot('other-game'), prepared: prepared('evt-other', snapshot('other-game')) });
  assert.deepEqual(plan.admitted, []);
  assert.equal(plan.skipped[0].reason, 'other_game_uuid');
  assert.equal(JSON.stringify(bound), before);
  assert.equal(bound.current.records.observations.scope.gameUuid, 'bound-game');
  // The same bound game still admits the next sealed batch.
  const same = planIngestRoomAdmission({ room: bound, events: [other],
    snapshot: snapshot('bound-game'), prepared: prepared('evt-other', snapshot('bound-game')) });
  assert.deepEqual(same.admitted.map(item => item.eventId), ['evt-other']);
});

test('an ahead room-event contextRevision is rejected with 409 before admission', () => {
  const value = room(), ahead = event('evt-ahead', { contextRevision: 99 });
  assert.throws(() => planIngestRoomAdmission({ room: value, events: [ahead],
    snapshot: snapshot('game-uuid'), prepared: prepared('evt-ahead', snapshot('game-uuid')) }),
  error => error.status === 409);
});
