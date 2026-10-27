import test from 'node:test';
import assert from 'node:assert/strict';
import { projectIngestRoomStatus, resolveIngestCapture } from '../../lib/ingest-authority.mjs';

const account = { id: 'account-1', name: 'Player#1001' };
const room = (extra = {}) => ({ id: 'room-1', phase: 'playing', roundNumber: 4, revision: 9,
  players: [{ id: 'p1', seat: 1, name: account.name, membership: 'active' },
    { id: 'p2', seat: 2, name: 'Other#1002', membership: 'active' }], ...extra });

test('website authority resolves exactly one active room and returns a source context', () => {
  const result = resolveIngestCapture({ rooms: { a: room() }, account, capture: { gameUuid: 'game-1', deviceId: 'device-1' } });
  assert.deepEqual(result.webState, { state: 'in_room', roomId: 'room-1', playerId: 'p1', accountId: 'account-1' });
  assert.equal(result.context.players.length, 2);
  assert.equal(result.context.bindings['device-1'], 'p1');
});

test('authority fails closed for idle, ambiguous and unknown identities', () => {
  assert.equal(resolveIngestCapture({ rooms: {}, account }).webState.state, 'paired_idle');
  assert.equal(resolveIngestCapture({ rooms: { a: room(), b: room({ id: 'room-2' }) }, account }).webState.state, 'ambiguous_room');
  assert.equal(resolveIngestCapture({ rooms: { a: room() }, account: { id: 'other', name: 'Nobody#9999' } }).webState.state, 'paired_idle');
  assert.deepEqual(resolveIngestCapture({ rooms: {}, account: null }), { webState: { state: 'unpaired' }, classification: 'unknown' });
});

test('room status hides player and capture details', () => {
  assert.deepEqual(projectIngestRoomStatus(room()), { state: 'in_room', roomId: 'room-1', roomRound: 4, phase: 'playing' });
  assert.equal(projectIngestRoomStatus(null).state, 'paired_idle');
});

