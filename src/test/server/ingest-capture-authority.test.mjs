import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveIngestCapture } from '#server/ingest/integration/ingest-authority.mjs';

// Live capture resolution must not read the retired pufferfish display cache:
// the website's webState no longer carries a pufferfish upload-stop flag.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const room = { id: 'live-capture-room', roundNumber: 2, phase: 'playing',
  players: [{ id: 'p1', name: 'Live#1234', seat: 1, membership: 'active', accountId: 'account-live' }],
  current: { pufferfishPreRankings: [...ids], pufferfishAutomaticEliminations: { p2: 1 },
    rankings: [...ids], companionAttemptId: 'attempt-live' } };
const account = { id: 'account-live', name: 'Live#1234' };
const capture = { captureId: 'capture-live', context: { gameUuid: 'game-live', localRole: 'player',
  localPlayerId: 1, perspectiveOwner: 1 } };

test('live capture authority: retired pufferfish fields never stop uploads', () => {
  const result = resolveIngestCapture({ rooms: { [room.id]: room }, account, capture });
  assert.equal(result.webState.state, 'in_room');
  assert.equal(result.webState.roomId, room.id);
  assert.equal(Object.hasOwn(result.webState, 'uploadRequired'), false);
  assert.equal(Object.hasOwn(result.webState, 'uploadReason'), false);
});
