import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { openingSnapshot } from '#test/server/support/opening.mjs';
import { applyIngestRoomEvents } from '#server/ingest/integration/ingest-room-projection.mjs';

test('G05/G09 fox complete opening: actual target only, -3 once, closed window rejects late personal receipt', () => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const q = declare(s, { effectiveRound: 4 });
  applyIngestRoomEvents(s.engine, [{ cursor: 1, roomRev: 1, roomId: s.room.id, contextRevision: s.room.revision,
    eventId: 'guard-clock', sealId: 'guard-seal', key: [s.room.id, s.room.roundNumber, 'guard-public-game', 'game', 'game.clock', 'all'].join('/'),
    value: { available: true, gameRound: 4, phase: 'recruit', evidenceFactId: 'guard-clock' } }]);
  const open = openingSnapshot(s, { close: false });
  s.engine.applyIngestFactEvidence(s.room.id, open);
  s.engine.applyIngestOpeningEvidence(s.room.id, open);
  assert.deepEqual(s.skill(q.id).collaboration.playerIds, [s.id(3)]);
  applyIngestRoomEvents(s.engine, [{ cursor: 2, roomRev: 2, roomId: s.room.id, contextRevision: s.room.revision,
    eventId: 'guard-clock-closed', sealId: 'guard-seal-closed', key: [s.room.id, s.room.roundNumber, 'guard-public-game', 'game', 'game.clock', 'all'].join('/'),
    value: { available: true, gameRound: 5, phase: 'recruit', evidenceFactId: 'guard-clock-closed' } }]);
  const snapshot = openingSnapshot(s);
  s.engine.applyIngestFactEvidence(s.room.id, snapshot);
  s.engine.applyIngestOpeningEvidence(s.room.id, snapshot);
  assert.equal(s.skill(q.id).payload.targetId, s.id(3));
  assert.deepEqual(s.skill(q.id).collaboration.playerIds, [s.id(3)]);
  assert.ok(s.skill(q.id).foxWindow.closedAt);
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[3]), { status: 409 });
  s.engine.applyIngestOpeningEvidence(s.room.id, snapshot);
  assert.equal(s.room.current.formalExecutionPenalties.length, 1);
  rank(s); s.act('finish_game');
  if (s.room.phase === 'postgame') s.act('prepare_settlement');
  const scores = s.room.current.skillResults;
  assert.equal(scores.find(result => result.playerId === s.id(3)).penaltyScore, -3);
  assert.equal(scores.find(result => result.playerId === s.id(3)).finalScore, 4);
  assert.equal(scores.find(result => result.playerId === s.id(0)).finalScore, 5);
});
